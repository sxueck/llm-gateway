import { describe, expect, it, vi } from 'vitest';
import { validateApiKey } from '@/utils/provider-validation';

vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }));

describe('validateApiKey', () => {
  it.each(['0123456789', 'token-example', 'sk-example', 'sk-ant-example'])('accepts %s regardless of prefix', (key) => {
    expect(validateApiKey(key)).toEqual({ isValid: true });
  });

  it.each(['', '          '])('rejects an empty or whitespace-only key (%j)', (key) => {
    expect(validateApiKey(key)).toEqual({ isValid: false, message: 'providers.apiKeyEmpty' });
  });

  it('still rejects keys shorter than 10 characters', () => {
    expect(validateApiKey('123456789')).toEqual({ isValid: false, message: 'providers.apiKeyShort' });
  });
});
