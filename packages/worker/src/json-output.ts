// 模型可能将 JSON 包在 Markdown 或说明文字中，不能只解析整段输出。
export function extractJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    const direct = tryParse(trimmed);
    if (direct !== undefined) return { ok: true, value: direct };
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  if (fenced) {
    const parsed = tryParse(fenced[1].trim());
    if (parsed !== undefined) return { ok: true, value: parsed };
  }
  const balanced = firstBalancedObject(trimmed);
  if (balanced !== null) {
    const parsed = tryParse(balanced);
    if (parsed !== undefined) return { ok: true, value: parsed };
  }
  return { ok: false, error: 'no JSON object found in model output' };
}

function tryParse(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function firstBalancedObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === '\\') {
      escaped = true;
      continue;
    }
    if (c === '"') inString = !inString;
    if (inString) continue;
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// 这里只做可修复的结构预检，网关侧 Zod 仍是最终校验闸门。基线契约：
// status/summary/files；文件项必项 path+reason，行号可选但出现即成对且有序。
export function lightValidateResult(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return ['result must be a JSON object'];
  }
  const obj = value as Record<string, unknown>;
  if (obj.status !== 'completed') errors.push('status must be "completed"');
  if (typeof obj.summary !== 'string' || obj.summary.trim().length === 0) {
    errors.push('summary must be a non-empty string');
  }
  if (!Array.isArray(obj.files)) {
    errors.push('files must be an array');
  } else {
    if (obj.files.length > 50) errors.push('files must have at most 50 entries');
    obj.files.forEach((file, i) => {
      if (!file || typeof file !== 'object') {
        errors.push(`files[${i}] must be an object`);
        return;
      }
      const f = file as Record<string, unknown>;
      if (typeof f.path !== 'string' || f.path.length === 0 || f.path.startsWith('/') || f.path.split('/').includes('..')) {
        errors.push(`files[${i}].path must be a workspace-relative path`);
      }
      const start = f.start_line === undefined ? undefined : Number(f.start_line);
      const end = f.end_line === undefined ? undefined : Number(f.end_line);
      if ((start !== undefined) !== (end !== undefined)) {
        errors.push(`files[${i}].start_line and end_line must be provided together`);
      }
      if (start !== undefined && (!Number.isInteger(start) || start < 1)) {
        errors.push(`files[${i}].start_line must be an integer >= 1`);
      }
      if (end !== undefined && (!Number.isInteger(end) || end < 1)) {
        errors.push(`files[${i}].end_line must be an integer >= 1`);
      }
      if (start !== undefined && end !== undefined && end < start) {
        errors.push(`files[${i}].end_line must be >= start_line`);
      }
      if (typeof f.reason !== 'string' || f.reason.trim().length === 0) {
        errors.push(`files[${i}].reason must be a non-empty string`);
      }
    });
  }
  return errors;
}

const TRUNCATION_SUFFIX = '… [truncated]';
const MAX_SUMMARY_CHARS = 4000;
const MAX_FILES_COUNT = 50;
const MAX_PATH_CHARS = 1024;
const MAX_REASON_CHARS = 2000;
const MAX_EVIDENCE_CHARS = 4000;
const MAX_LIST_ITEMS = 20;
const MAX_LIST_ITEM_CHARS = 1000;

function truncateString(value: string, max: number): string {
  if (value.length <= max) return value;
  const keep = Math.max(0, max - TRUNCATION_SUFFIX.length);
  return `${value.slice(0, keep)}${TRUNCATION_SUFFIX}`.slice(0, max);
}

function normalizeStringList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value
    .filter((item): item is string => typeof item === 'string')
    .slice(0, MAX_LIST_ITEMS)
    .map((item) => truncateString(item, MAX_LIST_ITEM_CHARS));
}

/**
 * Clamp string lengths and array sizes to the gateway's Zod ceilings so a
 * completed search run never gets rejected at report time over a verbose field.
 */
export function normalizeResult(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value };
  if (typeof out.summary === 'string') {
    out.summary = truncateString(out.summary, MAX_SUMMARY_CHARS);
  }
  if (Array.isArray(out.files)) {
    out.files = out.files.slice(0, MAX_FILES_COUNT).map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const f = { ...(entry as Record<string, unknown>) };
      if (typeof f.path === 'string') f.path = truncateString(f.path, MAX_PATH_CHARS);
      if (typeof f.reason === 'string') f.reason = truncateString(f.reason, MAX_REASON_CHARS);
      if (typeof f.evidence === 'string') f.evidence = truncateString(f.evidence, MAX_EVIDENCE_CHARS);
      return f;
    });
  }
  if ('uncertainties' in out) {
    out.uncertainties = normalizeStringList(out.uncertainties);
  }
  if ('next_questions' in out) {
    out.next_questions = normalizeStringList(out.next_questions);
  }
  return out;
}
