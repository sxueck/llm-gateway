import { describe, expect, test } from 'vitest';
import { getRetryAfterHeaders } from './retry-after-headers.js';

describe('upstream retry advice', () => {
  test('allows an HTTP date and zero milliseconds without copying unrelated headers', () => {
    const date = 'Wed, 21 Oct 2026 07:28:00 GMT';
    expect(getRetryAfterHeaders(new Headers({
      'Retry-After': date,
      'Retry-After-Ms': '0',
      'Set-Cookie': 'upstream-session=private',
    }))).toEqual({ 'retry-after': date, 'retry-after-ms': '0' });
  });

  test('preserves a fractional-seconds delay from an event header map', () => {
    expect(getRetryAfterHeaders({ 'Retry-After': ' 0.125 ', 'Retry-After-Ms': '-1' }))
      .toEqual({ 'retry-after': '0.125' });
  });

  test.each(['-2', '0x22', '1e3', '1, 2', '30 seconds', '2026-10-21', '9007199254740992', '1\r\nX-Forged: yes'])(
    'rejects invalid or ambiguous retry advice: %s',
    (value) => {
      expect(getRetryAfterHeaders({ 'retry-after': value, 'retry-after-ms': value })).toBeUndefined();
    },
  );
});
