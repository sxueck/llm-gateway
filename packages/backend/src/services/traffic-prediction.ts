const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const SHANGHAI_OFFSET = 8 * HOUR_MS;
export interface HourlyPrediction {
  timestamp: number;
  predictedCount: number;
  isPeak: boolean;
  peakScore: number;
  isWorkday: boolean;
}

export interface PeakWindow {
  startTimestamp: number;
  endTimestamp: number;
  peakTimestamp: number;
  peakCount: number;
  avgBaseline: number;
  surgeRatio: number;
}

export interface TrainingData {
  timestampMs: number;
  count: number;
  isWorkday: boolean;
}

function getLocalHour(timestampMs: number): number {
  const normalized = ((timestampMs + SHANGHAI_OFFSET) % DAY_MS + DAY_MS) % DAY_MS;
  return Math.floor(normalized / HOUR_MS);
}

function getLocalDayOfWeek(timestampMs: number): number {
  return new Date(timestampMs + SHANGHAI_OFFSET).getUTCDay();
}

const DAY_TYPES = 2 as const; // index 0 = 非工作日, 1 = 工作日
const DAYS_OF_WEEK = 7 as const;
const HOURS_OF_DAY = 24 as const;
const DEFAULT_PRIOR_STRENGTH = 3;

export interface WeeklyEmpiricalModel {
  fineSum: number[][][]; // [dayType][dayOfWeek][hour]
  fineCount: number[][][];
  clusterSum: number[][]; // [dayType][hour]
  clusterCount: number[][];
  globalSum: number[]; // [hour]
  globalCount: number[];
  priorStrength: number;
  levelFactor: number;
  trainingSamples: number;
}

function zeros3(): number[][][] {
  return Array.from({ length: DAY_TYPES }, () =>
    Array.from({ length: DAYS_OF_WEEK }, () => Array(HOURS_OF_DAY).fill(0)));
}

function zeros2(): number[][] {
  return Array.from({ length: DAY_TYPES }, () => Array(HOURS_OF_DAY).fill(0));
}

/**
 * 收缩估计（经验贝叶斯）：把细粒度样本均值向更粗粒度的先验收缩。
 * 当样本数 count 较少时偏向先验，count 越大越相信自身均值。
 */
function shrink(sum: number, count: number, prior: number, k: number): number {
  if (count <= 0) {
    return prior;
  }
  return (sum + k * prior) / (count + k);
}

/**
 * 周节律经验模型：以 (星期几 × 小时) 为最细粒度直接从网关历史学习周期规律，
 * 不再硬编码“工作日=白天”这一语义先验——夜间工作者、周末重度、24/7 等节律都由数据自行呈现。
 *
 * 采用三层收缩(细→簇→全局)缓解 14 天窗口下每格样本稀疏的问题：
 *   细粒度 (dayType × 星期几 × 小时) → 簇 (dayType × 小时) → 全局 (小时)。
 * dayType 由 isWorkday(由地区节假日日历判定)给出，因此：
 *   - 区域感知天然继承；
 *   - 法定节假日(工作日历中的非工作日)会落入非工作日簇，按周末规律预测，而不会污染正常工作日的格子；
 *   - 调休补班日(周末但 isWorkday=true)则落入工作日簇，按工作日规律预测。
 *
 * 季节形状之外，若最近两个完整日相对该形状同向偏高或偏低，则按更保守的那个
 * 比值做阻尼修正。只持续一天的尖峰两日方向不一致，水平保持为 1。
 */
const LEVEL_WINDOW_MS = DAY_MS;
const LEVEL_MIN_HOURS = 18;
const LEVEL_DEADBAND = 0.02;
const LEVEL_DAMPING = 0.7;
const LEVEL_MIN = 0.6;
const LEVEL_MAX = 1.6;

function seasonalCount(model: WeeklyEmpiricalModel, timestampMs: number, isWorkday: boolean): number {
  const hour = getLocalHour(timestampMs);
  const dayOfWeek = getLocalDayOfWeek(timestampMs);
  const dayType = isWorkday ? 1 : 0;
  const k = model.priorStrength;

  const global = model.globalCount[hour] > 0 ? model.globalSum[hour] / model.globalCount[hour] : 0;
  const cluster = shrink(model.clusterSum[dayType][hour], model.clusterCount[dayType][hour], global, k);
  const fine = shrink(model.fineSum[dayType][dayOfWeek][hour], model.fineCount[dayType][dayOfWeek][hour], cluster, k);

  return Math.max(0, fine);
}

function windowLevelRatio(
  model: WeeklyEmpiricalModel,
  samples: TrainingData[],
  startExclusive: number,
  endInclusive: number,
): number | null {
  let actual = 0;
  let predicted = 0;
  let hours = 0;

  for (const sample of samples) {
    if (sample.timestampMs <= startExclusive || sample.timestampMs > endInclusive) {
      continue;
    }
    if (!Number.isFinite(sample.count) || sample.count < 0) {
      continue;
    }

    actual += sample.count;
    predicted += seasonalCount(model, sample.timestampMs, sample.isWorkday);
    hours += 1;
  }

  if (hours < LEVEL_MIN_HOURS || predicted <= 0) {
    return null;
  }

  const ratio = actual / predicted;
  if (!Number.isFinite(ratio)) {
    return null;
  }
  return Math.abs(ratio - 1) < LEVEL_DEADBAND ? 1 : ratio;
}

function estimateLevelFactor(model: WeeklyEmpiricalModel, samples: TrainingData[]): number {
  let latest = Number.NEGATIVE_INFINITY;
  for (const sample of samples) {
    if (!Number.isFinite(sample.count) || sample.count < 0) {
      continue;
    }
    if (sample.timestampMs > latest) {
      latest = sample.timestampMs;
    }
  }
  if (!Number.isFinite(latest)) {
    return 1;
  }

  const recent = windowLevelRatio(model, samples, latest - LEVEL_WINDOW_MS, latest);
  const previous = windowLevelRatio(
    model,
    samples,
    latest - 2 * LEVEL_WINDOW_MS,
    latest - LEVEL_WINDOW_MS,
  );
  if (recent == null || previous == null) {
    return 1;
  }
  if ((recent - 1) * (previous - 1) <= 0) {
    return 1;
  }

  const conservative = Math.abs(recent - 1) < Math.abs(previous - 1) ? recent : previous;
  const damped = 1 + (conservative - 1) * LEVEL_DAMPING;
  if (!Number.isFinite(damped)) {
    return 1;
  }
  return Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, damped));
}

export function trainWeeklyEmpirical(
  samples: TrainingData[],
  priorStrength: number = DEFAULT_PRIOR_STRENGTH
): WeeklyEmpiricalModel {
  const fineSum = zeros3();
  const fineCount = zeros3();
  const clusterSum = zeros2();
  const clusterCount = zeros2();
  const globalSum = Array(HOURS_OF_DAY).fill(0);
  const globalCount = Array(HOURS_OF_DAY).fill(0);
  let trainingSamples = 0;

  for (const sample of samples) {
    if (!Number.isFinite(sample.count) || sample.count < 0) {
      continue;
    }

    const hour = getLocalHour(sample.timestampMs);
    const dayOfWeek = getLocalDayOfWeek(sample.timestampMs);
    const dayType = sample.isWorkday ? 1 : 0;

    fineSum[dayType][dayOfWeek][hour] += sample.count;
    fineCount[dayType][dayOfWeek][hour] += 1;
    clusterSum[dayType][hour] += sample.count;
    clusterCount[dayType][hour] += 1;
    globalSum[hour] += sample.count;
    globalCount[hour] += 1;

    trainingSamples += 1;
  }

  const model: WeeklyEmpiricalModel = {
    fineSum,
    fineCount,
    clusterSum,
    clusterCount,
    globalSum,
    globalCount,
    priorStrength: Math.max(0, priorStrength),
    levelFactor: 1,
    trainingSamples,
  };
  model.levelFactor = estimateLevelFactor(model, samples);
  return model;
}

export function predictWeeklyEmpirical(
  model: WeeklyEmpiricalModel,
  timestampMs: number,
  isWorkday: boolean
): number {
  const level = model.levelFactor;
  const scale = Number.isFinite(level) && level > 0 ? level : 1;
  return seasonalCount(model, timestampMs, isWorkday) * scale;
}

/**
 * 导出某一 dayType 的簇级小时画像（向全局收缩后），用于展示/调试。
 */
export function clusterProfile(model: WeeklyEmpiricalModel, isWorkday: boolean): number[] {
  const dayType = isWorkday ? 1 : 0;
  const k = model.priorStrength;

  return Array.from({ length: HOURS_OF_DAY }, (_, hour) => {
    const global = model.globalCount[hour] > 0 ? model.globalSum[hour] / model.globalCount[hour] : 0;
    return Math.max(0, shrink(model.clusterSum[dayType][hour], model.clusterCount[dayType][hour], global, k));
  });
}

export function detectPeaks(predictions: HourlyPrediction[]): PeakWindow[] {
  if (predictions.length === 0) {
    return [];
  }

  const counts = predictions.map(item => item.predictedCount);
  const mean = counts.reduce((sum, value) => sum + value, 0) / counts.length;
  const threshold = mean * 1.2;
  const peakIndices: number[] = [];

  for (let index = 0; index < counts.length; index++) {
    const current = counts[index];
    const prev = counts[index - 1] ?? current;
    const next = counts[index + 1] ?? current;

    if (current > prev && current >= next && current > threshold) {
      peakIndices.push(index);
    }
  }

  if (peakIndices.length === 0) {
    return [];
  }

  const windows: PeakWindow[] = [];
  let groupStart = peakIndices[0];
  let groupEnd = peakIndices[0];
  let groupPeak = peakIndices[0];

  for (let index = 1; index < peakIndices.length; index++) {
    const candidate = peakIndices[index];
    const previous = peakIndices[index - 1];

    if (candidate - previous <= 2) {
      groupEnd = candidate;
      if (counts[candidate] > counts[groupPeak]) {
        groupPeak = candidate;
      }
      continue;
    }

    windows.push({
      startTimestamp: predictions[groupStart].timestamp,
      endTimestamp: predictions[groupEnd].timestamp,
      peakTimestamp: predictions[groupPeak].timestamp,
      peakCount: counts[groupPeak],
      avgBaseline: mean,
      surgeRatio: mean > 0 ? counts[groupPeak] / mean - 1 : 0,
    });

    groupStart = candidate;
    groupEnd = candidate;
    groupPeak = candidate;
  }

  windows.push({
    startTimestamp: predictions[groupStart].timestamp,
    endTimestamp: predictions[groupEnd].timestamp,
    peakTimestamp: predictions[groupPeak].timestamp,
    peakCount: counts[groupPeak],
    avgBaseline: mean,
    surgeRatio: mean > 0 ? counts[groupPeak] / mean - 1 : 0,
  });

  return windows;
}

export const trafficPredictionService = {
  trainWeeklyEmpirical,
  predictWeeklyEmpirical,
  clusterProfile,
  detectPeaks,
};
