import { describe, expect, test } from 'vitest';
import { IMPORT_ORDER, validateBusinessConfig, type BusinessTables } from './upgrade.js';

function tables(): BusinessTables {
  const result: BusinessTables = Object.fromEntries(IMPORT_ORDER.map(name => [name, []]));
  result.users = [{ id: 'u1', role: 'user' }, { id: 'u2', role: 'user' }];
  result.virtual_keys = [{ id: 'k1', personal_owner_id: 'u1' }];
  result.user_virtual_keys = [{ user_id: 'u1', virtual_key_id: 'k1' }];
  return result;
}

describe('upgrade personal ownership references', () => {
  test('preserves a valid owner and binding', () => {
    const data = tables();
    expect(() => validateBusinessConfig(data)).not.toThrow();
    expect(data.virtual_keys[0].personal_owner_id).toBe('u1');
  });
  test('rejects dangling owner and conflicting binding', () => {
    const dangling = tables();
    dangling.virtual_keys[0].personal_owner_id = 'missing';
    expect(() => validateBusinessConfig(dangling)).toThrow(/personal_owner_id/);
    const conflict = tables();
    conflict.user_virtual_keys[0].user_id = 'u2';
    expect(() => validateBusinessConfig(conflict)).toThrow(/personal_owner_id/);
  });
  test('accepts legacy null or absent ownership', () => {
    for (const owner of [null, undefined]) {
      const data = tables();
      data.virtual_keys[0].personal_owner_id = owner;
      data.user_virtual_keys[0].user_id = 'u2';
      expect(() => validateBusinessConfig(data)).not.toThrow();
    }
  });
});
