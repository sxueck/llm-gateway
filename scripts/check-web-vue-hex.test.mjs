import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { findVueHex } from './check-web-vue-hex.mjs';

test('warns on Vue hex colors but not named slots', () => {
  assert.deepEqual(findVueHex('<template #add>\n<div style="color: #fff; background: #aabbcc" />\n</template>'), [
    { line: 2, value: '#fff' },
    { line: 2, value: '#aabbcc' },
  ]);
});

test('also warns about inline chart palette colors', () => {
  const source = "const COLOR_PALETTE = [\n  '#006241',\n]\nconst other = '#abcdef'";
  assert.deepEqual(findVueHex(source), [
    { line: 2, value: '#006241' },
    { line: 4, value: '#abcdef' },
  ]);
});
