import { expect, it } from 'vitest';
import { completedReplay, fullReplayRequest, matchReplay } from './full-replay.js';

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
  expect(matchReplay(next, baseline)).toBe('not_new_turn');
});

it('ignores empty logprobs and null phase returned on terminal output, while rejecting non-empty logprobs or changed phase', () => {
  const upstreamAssistant = {
    type: 'message', role: 'assistant', id: 'msg_test', status: 'completed', phase: null,
    content: [{ type: 'output_text', text: 'ok', annotations: [], logprobs: [] }],
  };
  const replayedAssistant = {
    type: 'message', role: 'assistant', id: 'msg_test', status: 'completed',
    content: [{ type: 'output_text', text: 'ok', annotations: [] }],
  };
  const baseline = completedReplay(first, { output: [upstreamAssistant] })!;
  const matching = fullReplayRequest({ input: [user, replayedAssistant, { role: 'user', content: 'next' }] })!;
  expect(matchReplay(matching, baseline)).toBeUndefined();

  const withLogprobs = fullReplayRequest({
    input: [user, { ...replayedAssistant, content: [{ type: 'output_text', text: 'ok', annotations: [], logprobs: [{ token: 'ok' }] }] }, { role: 'user', content: 'next' }],
  })!;
  expect(matchReplay(withLogprobs, baseline)).toBe('history_mismatch');

  const withPhase = fullReplayRequest({
    input: [user, { ...replayedAssistant, phase: 'final_answer' }, { role: 'user', content: 'next' }],
  })!;
  expect(matchReplay(withPhase, baseline)).toBe('history_mismatch');
});
