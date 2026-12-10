import { createHash } from 'node:crypto';

// Only these fixed-size fingerprints outlive a request, attached to its idle socket.
export interface ReplayBaseline {
  configDigest: string;
  historyDigest: string;
  length: number;
}

export interface FullReplay {
  configDigest: string;
  input: unknown[];
}

export function fullReplayRequest(event: Record<string, unknown>): FullReplay | undefined {
  const { input, ...config } = event;
  if (!Array.isArray(input) || 'previous_response_id' in config || 'conversation' in config || 'context_management' in config) return;
  // Keep exact wire configuration (including tool schema ordering) when continuing.
  return { input, configDigest: createHash('sha256').update(JSON.stringify(config)).digest('hex') };
}

export type ReplayMissReason = 'config_mismatch' | 'not_new_turn' | 'history_mismatch';

// Pi may serialize the same output item with a different object key order and omits
// empty logprobs / null phase returned on response.completed.response.output.
function historyDigest(first: unknown[], length: number, output: unknown[] = []): string {
  const hash = createHash('sha256');
  function append(item: unknown) {
    const json = JSON.stringify(item, (key, value) => {
      if (key === 'logprobs' && (value === null || (Array.isArray(value) && value.length === 0))) return undefined;
      if (key === 'phase' && value === null) return undefined;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
      }
      return value;
    });
    hash.update(json).update('\n');
  }
  for (let i = 0; i < length; i++) append(first[i]);
  for (const item of output) append(item);
  return hash.digest('hex');
}

export function completedReplay(request: FullReplay, response: Record<string, unknown>): ReplayBaseline | undefined {
  const { output } = response;
  if (!Array.isArray(output) || !output.length) return;
  return {
    configDigest: request.configDigest,
    length: request.input.length + output.length,
    historyDigest: historyDigest(request.input, request.input.length, output),
  };
}

export function matchReplay(request: FullReplay, baseline: ReplayBaseline): ReplayMissReason | undefined {
  if (request.configDigest !== baseline.configDigest) return 'config_mismatch';
  const next = request.input[baseline.length];
  // An assistant item here can mean the terminal output omitted part of the turn.
  const newTurn = !!next && typeof next === 'object' && (
    ('role' in next && next.role === 'user') ||
    ('type' in next && (next.type === 'function_call_output' || next.type === 'custom_tool_call_output'))
  );
  if (!newTurn) return 'not_new_turn';
  if (historyDigest(request.input, baseline.length) !== baseline.historyDigest) return 'history_mismatch';
  return undefined;
}
