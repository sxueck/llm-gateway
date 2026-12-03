import { mkdtemp, rename, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitForWarmDispatch } from './warm-dispatch.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'warm-dispatch-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('waitForWarmDispatch', () => {
  it('waits for dispatch.json to appear and returns the parsed payload', async () => {
    const target = path.join(dir, 'dispatch.json');
    const tmp = path.join(dir, 'dispatch.json.tmp');
    const payload = {
      run_id: 'asr_1',
      service_token: 'tok_1',
      gateway_internal_url: 'http://host.docker.internal:3000',
      plugin_file: '/slot/job/run/plugin.json',
      workspace_root: '/slot/job/repo',
    };

    setTimeout(async () => {
      await writeFile(tmp, JSON.stringify(payload));
      await rename(tmp, target);
    }, 30);

    const got = await waitForWarmDispatch(target, 10);
    expect(got).toEqual(payload);
  });

});
