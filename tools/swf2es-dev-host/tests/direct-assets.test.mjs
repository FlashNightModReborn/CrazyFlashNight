import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { packStyles } from '../player/direct-bullets.mjs';

test('real v2 atlas and ordering, triangle colors, sprite positions and UV', () => {
  const base = new URL('../../../data/combat_visuals/', import.meta.url);
  const raw = readFileSync(new URL('bullet_styles.v2.json', base), 'utf8');
  const catalog = JSON.parse(raw.replace(/^\uFEFF/, ''));
  const image = readFileSync(new URL('bullets-atlas.v2.png', base));
  assert.equal(catalog.atlas.sha256, createHash('sha256').update(image).digest('hex'));
  const data = packStyles(catalog);
  assert.equal(data.length, 17 * 24);
  assert.deepEqual(Array.from(data.subarray(6,9)), [1,1,Math.fround(0.8)]);
  assert.equal(data[24+14],1);
  for (let i = 2; i < 17; i++) {
    const s = catalog.styles[i].visual;
    const [x,y,w,h] = s.atlasRectPx;
    const offset = i * 24;
    assert.equal(data[offset + 15], 1);
    assert.deepEqual(Array.from(data.subarray(offset+16, offset+24)),
      [...s.offsetPx,...s.sizePx,x/catalog.atlas.width,y/catalog.atlas.height,
        (x+w)/catalog.atlas.width,(y+h)/catalog.atlas.height].map(Math.fround));
  }
  catalog.styles[0].id = 'moved';
  assert.throws(() => packStyles(catalog));
});
