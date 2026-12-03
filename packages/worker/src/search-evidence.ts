const MAX_ERRORS = 5;

export class SearchEvidence {
  private readonly seen = new Map<string, Set<number>>();

  record(path: string, line: number): void {
    let lines = this.seen.get(path);
    if (!lines) {
      lines = new Set();
      this.seen.set(path, lines);
    }
    lines.add(line);
  }

  /** Leave requiredness to the plugin schema so optional evidence lists can be omitted. */
  validate(result: unknown, extraFields: readonly string[] = []): string[] {
    const errors: string[] = [];
    const obj = result as Record<string, unknown>;
    for (const field of ['files', ...extraFields]) {
      const items = obj[field];
      if (items === undefined) continue;
      if (!Array.isArray(items)) {
        errors.push(`${field} must be an array`);
      } else {
        for (const [index, item] of items.entries()) {
          const error = this.rangeError(`${field}[${index}]`, item);
          if (error) errors.push(error);
          if (errors.length === MAX_ERRORS) return errors;
        }
      }
      if (errors.length === MAX_ERRORS) return errors;
    }
    return errors;
  }

  private rangeError(prefix: string, item: unknown): string | undefined {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return `${prefix} must be an object`;
    const { path, start_line: start, end_line: end } = item as Record<string, unknown>;
    if (typeof start !== 'number' || typeof end !== 'number') {
      return `${prefix} must cite numeric start_line and end_line`;
    }
    if (typeof path !== 'string' || path.length === 0 || path.startsWith('/') || path.split('/').includes('..')) {
      return `${prefix}.path must be a workspace-relative path`;
    }
    if (!Number.isInteger(start) || start < 1) return `${prefix}.start_line must be an integer >= 1`;
    if (!Number.isInteger(end) || end < 1) return `${prefix}.end_line must be an integer >= 1`;
    if (end < start) return `${prefix}.end_line must be >= start_line`;
    const lines = this.seen.get(path);
    // Reject impossible spans before iterating over model-supplied line numbers.
    if (!lines || end - start >= lines.size) {
      return `${prefix} must cite a path and line range shown by grep_search or read_file`;
    }
    for (let delta = 0; delta <= end - start; delta++) {
      if (!lines.has(start + delta)) return `${prefix} includes a line not shown by grep_search or read_file`;
    }
    return undefined;
  }
}
