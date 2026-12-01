/**
 * 前端颜色唯一来源（single source of truth）。
 *
 * 消费关系（由 color-tokens.test.ts 逐条锁定）：
 * - `packages/web/src/style.css` 的 `:root`：本模块的 CSS 镜像，全部 `--color-*`
 *   声明必须与 `cssColorVars` 一致（改色值必须先改这里）。
 * - `packages/web/src/styles/shadcn.css` 的 `:root`：只允许通过 `var(--color-*)`
 *   引用上面的镜像，不得再写裸 hex。
 * - `packages/web/src/styles/primevue-theme.ts`：PrimeVue 预设的 primary 色阶与
 *   surface 中性灰直接取自 `brandScale` / `neutralScale`，不另写色值。
 * - Canvas/ECharts 等拿不到 CSS 变量的场景直接 import 本模块的 JS 色值
 *   （见 `CHART_LINE_COLORS` / `chartPalette`）。
 *
 * 本文件全部为纯常量与纯函数，不访问 DOM，SSR 与单测环境安全。
 *
 * 深翡翠与孔雀绿构成主色阶，浅冷灰托住白色表面，熔岩橘只作点缀。
 * 测试检查色阶的明度、彩度和色相，以及品牌色和语义文字色对白底的对比度。
 */

// ---------------------------------------------------------------------------
// OKLCH ↔ sRGB 转换（Björn Ottosson 的 OKLab 公式；通道超出 sRGB 色域时钳制）
// ---------------------------------------------------------------------------

export interface Oklch {
  /** 明度 0–1 */
  L: number
  /** 彩度（约 0–0.4，本项目刻意压低） */
  C: number
  /** 色相角 0–360 */
  H: number
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`color-tokens: 期望 6 位 hex，收到 ${hex}`)
  }
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ]
}

const toHexChannel = (channel: number): string =>
  Math.round(clamp(channel, 0, 255))
    .toString(16)
    .padStart(2, '0')

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`
}

const srgbToLinear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

const linearToSrgb = (c: number): number =>
  255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325453 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const C = Math.sqrt(a * a + b2 * b2)
  let H = (Math.atan2(b2, a) * 180) / Math.PI
  if (H < 0) H += 360
  return { L, C, H }
}

export function oklchToHex(L: number, C: number, H: number): string {
  const rad = (H * Math.PI) / 180
  const a = C * Math.cos(rad)
  const b = Math.sin(rad) * C
  const lRoot = L + 0.3963377774 * a + 0.2158037573 * b
  const mRoot = L - 0.1055613459 * a - 0.0638541728 * b
  const sRoot = L - 0.0894841775 * a - 1.2914855485 * b
  const l = lRoot * lRoot * lRoot
  const m = mRoot * mRoot * mRoot
  const s = sRoot * sRoot * sRoot
  const r = linearToSrgb(
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, 0, 1)
  )
  const g = linearToSrgb(
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, 0, 1)
  )
  const b2 = linearToSrgb(
    clamp(-0.0041960863 * l - 0.7034186148 * m + 1.707614692 * s, 0, 1)
  )
  return rgbToHex(r, g, b2)
}

/** Canvas/PrimeVue 主题用的 rgba 字符串（逗号后带空格）。 */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** WCAG 2.x 相对亮度与对比度（1.4.3 / 1.4.11 核算用）。 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

// ---------------------------------------------------------------------------
// 字体：拉丁文 Geist（400/500/700 三个静态字重），等宽 GeistMono，
// 中文回退仓库自带的 MiSans 子集（只有 Medium 一个字重，粗体由浏览器合成）。
// ---------------------------------------------------------------------------

export const FONT_UI =
  'Geist, "MiSans", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif'
export const FONT_MONO =
  'GeistMono, ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'

// ---------------------------------------------------------------------------
// 品牌色阶 50–900（青绿；500/600/700 对应 hover/base/pressed）
// ---------------------------------------------------------------------------

export const BRAND_ANCHORS = {
  primary: '#0f524c', // 深翡翠
  peacock: '#1e7e74', // 孔雀绿
  lava: '#ff5a1f', // 熔岩橘；用于点缀和图表，不作为普通文字色
  deep: '#083e39',
  ink: '#052320'
} as const

export const BRAND_SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const
export type BrandStep = (typeof BRAND_SCALE_STEPS)[number]

export const brandScale: Readonly<Record<BrandStep, string>> = {
  50: '#f2f9f8',
  100: '#ddf0ed',
  200: '#bde0db',
  300: '#82bfb6',
  400: '#499d93',
  500: BRAND_ANCHORS.peacock,
  600: BRAND_ANCHORS.primary,
  700: BRAND_ANCHORS.deep,
  800: '#082f2b',
  900: BRAND_ANCHORS.ink
}

/** PrimeVue 预设需要 50–950 色阶；950 比 900 再深一档，只给主题用。 */
export const brandScale950 = '#021816'

// ---------------------------------------------------------------------------
// 石板灰中性色 0–950
// ---------------------------------------------------------------------------

export const NEUTRAL_SCALE_STEPS = [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
export type NeutralStep = (typeof NEUTRAL_SCALE_STEPS)[number]

/**
 * 0 步为纯白（卡片表面基色）。
 * 400 用于弱化信息，600 用于正文与次级文字，900 用于标题和指标。
 */
export const neutralScale: Readonly<Record<NeutralStep, string>> = {
  0: '#ffffff',
  50: '#f8fafc',
  100: '#f1f5f9',
  200: '#e2e8f0',
  300: '#cbd5e1',
  400: '#94a3b8',
  500: '#64748b',
  600: '#475569',
  700: '#334155',
  800: '#1e293b',
  900: '#0f172a',
  950: '#020617'
}

export const CANVAS_COLOR = neutralScale[50]
export const ROW_HOVER_COLOR = neutralScale[100]
export const FOCUS_RING_COLOR = brandScale[600]

// ---------------------------------------------------------------------------
// 语义交互色：base / hover / pressed / disabled / suppl
// ---------------------------------------------------------------------------

export interface StatefulColor {
  /** 常态 */
  base: string
  /** 悬停：品牌色提亮，其余语义色加深 */
  hover: string
  /** 按下：比 hover 更深 */
  pressed: string
  /** 禁用：提亮并降彩度至 base 的 ~40% 以下 */
  disabled: string
}

export const primaryColor: StatefulColor = {
  base: brandScale[600],
  hover: brandScale[500],
  pressed: brandScale[700],
  disabled: '#c9d7d4'
}

export const successColor: StatefulColor = {
  base: '#047857',
  hover: '#065f46',
  pressed: '#064e3b',
  disabled: '#bacfc5'
}

export const infoColor: StatefulColor = {
  base: '#245c59',
  hover: '#1c4947',
  pressed: '#153735',
  disabled: '#ccd9d8'
}

export const warningColor: StatefulColor = {
  base: '#a13a16',
  hover: '#853216',
  pressed: '#6b2b17',
  disabled: '#d9c6bf'
}

export const errorColor: StatefulColor = {
  base: '#b91c1c',
  hover: '#991b1b',
  pressed: '#7f1d1d',
  disabled: '#ddbdba'
}

export const primaryButtonColor = primaryColor

/** 浅底标签、提示横幅共用前景、背景和边框。 */
export const statusPalette = {
  info: { background: brandScale[50], borderColor: brandScale[200], color: infoColor.base, iconColor: primaryColor.base },
  success: { background: '#f3f7f5', borderColor: '#c8dad2', color: successColor.base, iconColor: successColor.base },
  warn: { background: '#fff4ee', borderColor: '#ffcbb6', color: warningColor.base, iconColor: warningColor.base },
  danger: { background: '#fef2f2', borderColor: '#fecaca', color: errorColor.base, iconColor: errorColor.base }
} as const

export const statefulColors = {
  primary: primaryColor,
  success: successColor,
  info: infoColor,
  warning: warningColor,
  error: errorColor
} as const

export type StatefulColorName = keyof typeof statefulColors

// ---------------------------------------------------------------------------
// CSS custom property 镜像（style.css :root 的唯一权威清单）
// ---------------------------------------------------------------------------

function scaleVars(
  prefix: 'brand' | 'neutral',
  scale: Readonly<Record<number, string>>
): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const step of Object.keys(scale)) {
    vars[`--color-${prefix}-${step}`] = scale[Number(step)]
  }
  return vars
}

function statefulVars(name: StatefulColorName, color: StatefulColor): Record<string, string> {
  return {
    [`--color-${name}`]: color.base,
    [`--color-${name}-hover`]: color.hover,
    [`--color-${name}-pressed`]: color.pressed,
    [`--color-${name}-disabled`]: color.disabled
  }
}

/**
 * `style.css :root` 必须逐条声明的 `--color-*` 清单（值必须一致；允许
 * `var(--color-brand-600)` 这类指向清单内其它键的别名引用，由测试解析比对）。
 * 后半部分是设计稿词汇的别名（ink/muted/line/edge/fog/surface/link/canvas），
 * 让页面 CSS 可以直接用设计稿的名字写颜色。
 */
export const cssColorVars: Readonly<Record<string, string>> = {
  ...scaleVars('brand', brandScale),
  ...scaleVars('neutral', neutralScale),
  ...statefulVars('primary', primaryColor),
  ...statefulVars('success', successColor),
  ...statefulVars('info', infoColor),
  ...statefulVars('warning', warningColor),
  ...statefulVars('error', errorColor),
  '--color-accent-lava': BRAND_ANCHORS.lava,
  '--color-primary-active': brandScale[700],
  '--color-primary-foreground': neutralScale[0],
  '--color-primary-subtle': brandScale[50],
  '--color-primary-subtle-border': brandScale[200],
  '--color-bg-canvas': neutralScale[50],
  '--color-bg-surface': neutralScale[0],
  '--color-bg-subtle': neutralScale[100],
  '--color-border-default': neutralScale[200],
  '--color-border-strong': neutralScale[300],
  '--color-text-primary': neutralScale[900],
  '--color-text-secondary': neutralScale[600],
  '--color-text-muted': neutralScale[400],
  '--color-info-bg': statusPalette.info.background,
  '--color-info-border': statusPalette.info.borderColor,
  '--color-info-icon': statusPalette.info.iconColor,
  '--color-success-bg': statusPalette.success.background,
  '--color-success-border': statusPalette.success.borderColor,
  '--color-warning-bg': statusPalette.warn.background,
  '--color-warning-border': statusPalette.warn.borderColor,
  '--color-protocol-anthropic': '#24556e',
  '--color-error-bg': statusPalette.danger.background,
  '--color-error-border': statusPalette.danger.borderColor,
  '--color-title': neutralScale[900],
  '--color-text': neutralScale[600],
  '--color-border': neutralScale[200],
  '--color-ink': neutralScale[900],
  '--color-muted': neutralScale[600],
  '--color-line': neutralScale[200],
  '--color-edge': neutralScale[200],
  '--color-fog': neutralScale[50],
  '--color-surface': neutralScale[0],
  '--color-link': brandScale[600],
  '--color-focus': FOCUS_RING_COLOR,
  '--color-canvas': CANVAS_COLOR,
  '--color-row-hover': ROW_HOVER_COLOR
}

// ---------------------------------------------------------------------------
// Canvas / ECharts 真实 JS 色值（CSS 变量在 Canvas 中不可用）
// ---------------------------------------------------------------------------

/** 首色用品牌绿，其余系列保留不同色相，便于区分。 */
export const CHART_LINE_COLORS = [
  BRAND_ANCHORS.primary,
  BRAND_ANCHORS.peacock,
  '#0284c7',
  BRAND_ANCHORS.lava,
  errorColor.base,
  '#7053a0',
  neutralScale[700],
  '#85a7c8'
] as const

export type ChartLineColor = (typeof CHART_LINE_COLORS)[number]

/** 面积渐变：线色 40% → 5%。 */
export function chartGradient(line: string): readonly [string, string] {
  return [withAlpha(line, 0.4), withAlpha(line, 0.05)]
}

export interface ChartPaletteEntry {
  line: string
  gradient: readonly [string, string]
}

export const chartPalette: readonly ChartPaletteEntry[] = CHART_LINE_COLORS.map((line) => ({
  line,
  gradient: chartGradient(line)
}))
