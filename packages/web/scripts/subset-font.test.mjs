import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('generates the subset and copies the static fonts on a cold build', () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-fonts-'));
  try {
    const script = join(root, 'scripts', 'subset-font.cjs');
    mkdirSync(join(root, 'scripts'));
    copyFileSync(new URL('./subset-font.cjs', import.meta.url), script);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'example.html'), '<p>模型</p>');
    symlinkSync(fileURLToPath(new URL('../assets', import.meta.url)), join(root, 'assets'), 'dir');

    execFileSync(process.execPath, [script], {
      env: { ...process.env, NODE_PATH: createRequire(import.meta.url).resolve.paths('subset-font').join(delimiter) },
      stdio: 'pipe',
    });

    const output = join(root, 'public/assets/font');
    expect(readFileSync(join(output, 'MiSans-Medium.woff2')).toString('ascii', 0, 4)).toBe('wOF2');
    const source = join(root, 'assets/font');
    for (const name of readdirSync(source).filter(name => name.endsWith('.woff2'))) {
      expect(readFileSync(join(output, name)).equals(readFileSync(join(source, name))), name).toBe(true);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
