import { constants } from 'fs';
import { access, readFile } from 'fs/promises';
import path from 'path';
import { runSearchAgent } from './agent.js';
import { Reporter } from './reporter.js';
import { waitForWarmDispatch } from './warm-dispatch.js';
import { WARM_WORKER_READY, type WorkerPluginManifest } from '@llm-gateway/shared';

interface PluginFile {
  run_id: string;
  query: string;
  model_profile: string;
  /** 创建时通过插件 role.params 声明校验的枚举参数；历史 run 可能缺省。 */
  params?: Record<string, string>;
  plugin: {
    id: string;
    version: string;
    digest: string;
    manifest: WorkerPluginManifest;
    files: Record<string, string>;
  };
}

async function main(): Promise<void> {
  const warmDispatchFile = process.env.AGENT_WARM_DISPATCH_FILE;
  let pluginFile = process.env.AGENT_PLUGIN_FILE;
  let runId = process.env.AGENT_RUN_ID;
  let baseUrl = process.env.AGENT_GATEWAY_INTERNAL_URL;
  let token = process.env.AGENT_SERVICE_TOKEN;
  let workspaceRoot = process.env.AGENT_WORKSPACE_ROOT || '/workspace/repo';

  if (warmDispatchFile) {
    const controller = new AbortController();
    const onIdleSignal = () => {
      controller.abort();
      process.exit(0);
    };
    process.once('SIGTERM', onIdleSignal);
    process.once('SIGINT', onIdleSignal);
    await access(path.dirname(warmDispatchFile), constants.R_OK | constants.X_OK);
    process.stdout.write(`${WARM_WORKER_READY}\n`);
    const dispatched = await waitForWarmDispatch(warmDispatchFile, 50, controller.signal);
    process.off('SIGTERM', onIdleSignal);
    process.off('SIGINT', onIdleSignal);
    runId = dispatched.run_id;
    token = dispatched.service_token;
    baseUrl = dispatched.gateway_internal_url;
    pluginFile = dispatched.plugin_file;
    workspaceRoot = dispatched.workspace_root;
  }

  if (!pluginFile || !runId || !baseUrl || !token) {
    console.error('missing required env: AGENT_PLUGIN_FILE/AGENT_RUN_ID/AGENT_GATEWAY_INTERNAL_URL/AGENT_SERVICE_TOKEN');
    process.exit(2);
  }

  let config: PluginFile;
  try {
    config = JSON.parse(await readFile(pluginFile, 'utf8')) as PluginFile;
  } catch {
    console.error(`cannot read plugin config ${pluginFile}`);
    process.exit(2);
  }

  try {
    await runSearchAgent({
      runId,
      query: config.query,
      modelProfile: config.model_profile,
      params: config.params,
      manifest: config.plugin.manifest,
      promptMd: config.plugin.files['prompt.md'] ?? '',
      outputSchemaJson: config.plugin.files['output.schema.json'] ?? '{}',
      workspaceRoot,
      baseUrl,
      serviceToken: token,
    });
    process.exit(0);
  } catch (e) {
    const reporter = new Reporter(baseUrl, runId, token);
    try {
      await reporter.report({
        kind: 'failed',
        error_code: 'worker_internal_error',
        error_message: e instanceof Error ? e.message : String(e),
        usage: { turns: 0, tool_calls: 0 },
      });
    } catch {
      // scheduler 会以 worker_exited_without_result 兜底
    }
    console.error(e);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
