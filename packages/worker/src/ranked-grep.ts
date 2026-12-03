const MAX_RANKED_MATCHES = 24;
const MAX_RANKED_PER_FILE = 3;
const MAX_RANKED_CHARS = 12_000;
const MAX_SNIPPET_CHARS = 280;
export const RG_MATCHES_PER_FILE = 32;

interface RgText { text?: string }
interface RgEvent {
  type: string;
  data?: {
    path?: RgText;
    lines?: RgText;
    line_number?: number;
    submatches?: { start: number; match: RgText }[];
  };
}

interface SourceLine { number: number; text: string }
interface Candidate { line: SourceLine; score: number }
interface FileHits { path: string; lines: Map<number, SourceLine>; candidates: Candidate[] }

function rankPath(path: string, query: string, terms: readonly string[]): number {
  const lower = path.toLowerCase();
  const basename = lower.split('/').at(-1)!;
  const pathTerms = path.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/);
  let score = terms.reduce((sum, term) => sum + (basename.includes(term) ? 5 : pathTerms.includes(term) ? 2 : 0), 0);
  const test = /(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures?|specs?)(?:\/|$)|(?:[._-](?:test|spec))\.[^.\/]+$/.test(lower);
  const docs = /(?:^|\/)(?:docs?|examples?)\/|\.(?:mdx?|rst)$/.test(lower);
  const generated = /(?:^|\/)(?:generated|__generated__)\/|(?:\.min|\.generated|\.gen)\.[^./]+$/.test(lower);
  if (test) score += /\b(?:tests?|specs?|fixtures?)\b|测试|用例/.test(query) ? 12 : -10;
  if (docs) score += /\b(?:docs?|documentation|examples?|readme)\b|文档|示例/.test(query) ? 12 : -12;
  if (generated) score += /\bgenerated\b|生成/.test(query) ? 0 : -14;
  return score;
}

function rankMatch(content: string, submatches: NonNullable<NonNullable<RgEvent['data']>['submatches']>): number {
  if (/^\s*(?:\/\/|\/\*|\*|#\s|<!--)/.test(content)) return -9;
  let score = 0;
  // ripgrep reports byte offsets, not JavaScript string indices.
  const bytes = Buffer.byteLength(content) === content.length ? undefined : Buffer.from(content);
  for (const { match, start } of submatches.slice(0, 8)) {
    const symbol = match.text;
    if (!symbol || !/^[A-Za-z_$][\w$]*$/.test(symbol)) continue;
    const before = bytes ? bytes.subarray(0, start).toString('utf8') : content.slice(0, start);
    const after = content.slice(before.length + symbol.length);
    if (/[\w$]$/.test(before) || /^[\w$]/.test(after)) continue;
    if (/\b(?:function\s*\*?|class|interface|type|const|let|var|enum|def|fn|func|struct|trait)\s+$/.test(before)) return 12;
    score = Math.max(score, /^\s*\(/.test(after) ? 6 : 3);
  }
  return score;
}

function displayLine(text: string, start: number): string {
  if (text.length <= MAX_SNIPPET_CHARS) return text;
  const at = start > 0 ? Buffer.from(text).subarray(0, start).toString('utf8').length : 0;
  const from = Math.max(0, at - 80);
  const to = from + MAX_SNIPPET_CHARS;
  return `${from ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
}

export function formatRankedGrep(
  stdout: string,
  incomplete: boolean,
  query: string,
  context: number,
  record: (path: string, line: number) => void,
): string {
  const lowerQuery = query.toLowerCase();
  const terms = [...new Set(query.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z][a-z\d]{2,}/g) ?? [])]
    .filter((term) => !/^(?:the|and|for|find|where|what|how|which|code|does|from|with|this)$/.test(term));
  const files = new Map<string, FileHits>();
  for (const raw of stdout.split('\n')) {
    if (!raw) continue;
    let event: RgEvent;
    try {
      event = JSON.parse(raw) as RgEvent;
    } catch {
      // A bounded search can stop mid-record; nothing from that record was observed.
      incomplete = true;
      continue;
    }
    if (event.type !== 'match' && event.type !== 'context') continue;
    const data = event.data;
    const path = data?.path?.text?.replace(/^\.\//, '');
    const number = data?.line_number;
    const text = data?.lines?.text?.replace(/\r?\n$/, '');
    if (!path || /[\r\n]/.test(path) || number === undefined || text === undefined) {
      incomplete = true;
      continue;
    }
    let file = files.get(path);
    if (!file) {
      file = { path, lines: new Map(), candidates: [] };
      files.set(path, file);
    }
    const match = event.type === 'match';
    const line = { number, text: displayLine(text, data?.submatches?.[0]?.start ?? 0) };
    file.lines.set(number, line);
    if (match) file.candidates.push({ line, score: rankMatch(text, data?.submatches ?? []) });
  }

  const candidates = [...files.values()].flatMap((file) => {
    const pathScore = rankPath(file.path, lowerQuery, terms);
    if (file.candidates.length > MAX_RANKED_PER_FILE) incomplete = true;
    return file.candidates
      .sort((a, b) => b.score - a.score || a.line.number - b.line.number)
      .slice(0, MAX_RANKED_PER_FILE)
      .map((candidate) => ({ ...candidate, file, score: candidate.score + pathScore }));
  }).sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path, 'en') || a.line.number - b.line.number);

  const output: string[] = [];
  const shown = new Map<string, Set<number>>();
  let count = 0;
  let chars = 0;
  for (const { line, file } of candidates) {
    if (count >= MAX_RANKED_MATCHES) { incomplete = true; break; }
    const seen = shown.get(file.path) ?? new Set<number>();
    if (seen.has(line.number)) continue;
    const window = [];
    for (let n = line.number - context; n <= line.number + context; n++) {
      const entry = file.lines.get(n);
      if (!entry || seen.has(n)) continue;
      const separator = n === line.number ? ':' : '-';
      window.push({ n, text: `${file.path}${separator}${n}${separator} ${entry.text}` });
    }
    const size = window.reduce((sum, entry) => sum + entry.text.length + 1, 0);
    if (chars + size > MAX_RANKED_CHARS) { incomplete = true; continue; }
    chars += size;
    count++;
    shown.set(file.path, seen);
    for (const entry of window) {
      output.push(entry.text);
      seen.add(entry.n);
      record(file.path, entry.n);
    }
  }
  return [`${count} match(es)${incomplete ? ' (capped; narrow path or pattern if needed)' : ''}`, ...output].join('\n');
}
