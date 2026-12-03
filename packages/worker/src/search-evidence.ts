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

  /** Run only after the structural check. An omitted or truncated line is not evidence. */
  validate(result: unknown): string[] {
    const files = (result as { files: Record<string, unknown>[] }).files;
    const errors: string[] = [];
    for (const [i, file] of files.entries()) {
      const start = file.start_line;
      const end = file.end_line;
      const lines = typeof file.path === 'string' && this.seen.get(file.path);
      const prefix = `files[${i}]`;
      if (typeof start !== 'number' || typeof end !== 'number') {
        errors.push(`${prefix} must cite numeric start_line and end_line`);
      } else if (!lines || end - start >= lines.size) {
        errors.push(`${prefix} must cite a path and line range shown by grep_search or read_file`);
      } else {
        for (let delta = 0; delta <= end - start; delta++) {
          if (lines.has(start + delta)) continue;
          errors.push(`${prefix} includes a line not shown by grep_search or read_file`);
          break;
        }
      }
      if (errors.length >= 5) break;
    }
    return errors;
  }
}
