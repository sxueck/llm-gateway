import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPORT_ORDER, UPGRADE_BACKUP_FORMAT, computeTablesDigest, loadBackupFile, type BusinessTables } from './upgrade.js';

describe('owner digest compatibility', () => {
  it('accepts legacy missing owner as null while authenticating non-null owners', async () => {
    const tables: BusinessTables = Object.fromEntries(IMPORT_ORDER.map(table => [table, []]));
    tables.users = [{ id: 'u1', role: 'user' }, { id: 'u2', role: 'user' }];
    tables.virtual_keys = [{ id: 'k1' }];
    const legacy = computeTablesDigest(tables);
    tables.virtual_keys[0].personal_owner_id = null;
    expect(computeTablesDigest(tables)).toBe(legacy);
    delete tables.virtual_keys[0].personal_owner_id;
    const path = join(await fs.mkdtemp(join(tmpdir(), 'owner-digest-')), 'backup.json');
    const backup = { format: UPGRADE_BACKUP_FORMAT, meta: { host: 'h', port: '1', database: 'd', exportedAt: 1, counts: {} }, tables, digest: legacy };
    try {
      await fs.writeFile(path, JSON.stringify(backup));
      const loaded = await loadBackupFile(path);
      expect(loaded.tables.virtual_keys[0].personal_owner_id).toBeNull();
      expect(loaded.digest).toBe(legacy);
      tables.virtual_keys[0].personal_owner_id = 'u1';
      backup.digest = computeTablesDigest(tables);
      await fs.writeFile(path, JSON.stringify(backup));
      expect((await loadBackupFile(path)).tables.virtual_keys[0].personal_owner_id).toBe('u1');
      tables.virtual_keys[0].personal_owner_id = 'u2';
      await fs.writeFile(path, JSON.stringify(backup));
      await expect(loadBackupFile(path)).rejects.toThrow(/digest/);
      delete tables.virtual_keys[0].personal_owner_id;
      await fs.writeFile(path, JSON.stringify(backup));
      await expect(loadBackupFile(path)).rejects.toThrow(/digest/);
    } finally {
      await fs.rm(join(path, '..'), { recursive: true, force: true });
    }
  });
});
