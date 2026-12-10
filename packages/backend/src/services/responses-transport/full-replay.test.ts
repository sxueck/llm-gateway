import { expect, it } from 'vitest';
import { completedReplay, fullReplayRequest, matchesReplay } from './full-replay.js';

const user = { role: 'user', content: 'first' };
const answer = { type: 'message', role: 'assistant', id: 'msg_test', content: [] };
const input = [user];
const first = fullReplayRequest({ input })!;

it('does not treat stateful contexts as full history', () => {
  for (const extra of [{ previous_response_id: 'prior' }, { conversation: 'thread' }, { context_management: [] }]) {
    expect(fullReplayRequest({ input, ...extra })).toBeUndefined();
  }
});

it('declines a partial terminal output when the remaining prefix still contains an assistant item', () => {
  const baseline = completedReplay(first, { output: [answer] })!;
  const omitted = { ...answer, id: 'msg_second' };
  const next = fullReplayRequest({ input: [user, answer, omitted, { role: 'user', content: 'next' }] })!;
  expect(matchesReplay(next, baseline)).toBe(false);
});
