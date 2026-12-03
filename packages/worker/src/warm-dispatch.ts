import { readFile } from 'fs/promises';

export interface WarmDispatchPayload {
  run_id: string;
  service_token: string;
  gateway_internal_url: string;
  plugin_file: string;
  workspace_root: string;
}

export async function waitForWarmDispatch(
  filePath: string,
  pollMs = 50,
  signal?: AbortSignal,
): Promise<WarmDispatchPayload> {
  // Worker 先就绪，宿主机有任务时才会原子发布派发文件。
  while (!signal?.aborted) {
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WarmDispatchPayload>;
      if (
        parsed.run_id &&
        parsed.service_token &&
        parsed.gateway_internal_url &&
        parsed.plugin_file &&
        parsed.workspace_root
      ) {
        return parsed as WarmDispatchPayload;
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code !== 'ENOENT' && !(err instanceof SyntaxError)) {
        throw err;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error('warm dispatch aborted');
}
