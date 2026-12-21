'use strict';
const assert = require('node:assert/strict');

// Ledger pages are newest burst first. Track segments, not total damage across
// two pages: the bag resets its own HP, and bursts may grow or leave a page.
function mark(page) {
  assert.equal(page.v, 1);
  assert.equal(page.offset, 0);
  assert.equal(page.droppedSegments, 0, 'ledger has dropped evidence');
  assert(Number.isSafeInteger(page.generation));
  assert(Number.isSafeInteger(page.retainedSegments) && page.retainedSegments >= 0);
  let tip = -1;
  for (const { segments } of page.bursts) {
    for (const { sequence } of segments) {
      assert(Number.isSafeInteger(sequence) && sequence >= 0);
      tip = Math.max(tip, sequence);
    }
  }
  assert.equal(tip < 0, page.retainedSegments === 0);
  return { generation: page.generation, tip, retained: page.retainedSegments };
}

function since(before, page) {
  const end = mark(page);
  assert.equal(end.generation, before.generation, 'scene ledger changed');
  assert(end.tip >= before.tip && end.retained >= before.retained, 'ledger rewound');
  const seen = new Set();
  let damage = 0,
    segments = 0,
    bursts = 0;
  for (const burst of page.bursts) {
    let hit = false;
    for (const q of burst.segments) {
      if (q.sequence <= before.tip) continue;
      assert(!seen.has(q.sequence), 'duplicate segment');
      seen.add(q.sequence);
      assert(Number.isFinite(q.damage) && q.damage >= 0);
      if (burst.targetId !== '沙袋' || q.damage === 0) continue;
      damage += q.damage;
      segments++;
      hit = true;
    }
    if (hit) bursts++;
  }
  // Never accept a partial interval.
  assert.equal(seen.size, end.retained - before.retained, 'incomplete ledger interval');
  return { segments, bursts, damage, added: seen.size };
}

// Poll only after releasing the input. The ledger is newest first and each
// page has at most 100 bursts. Never combine pages from a moving window.
async function collect(before, read) {
  const first = await read(0);
  const end = mark(first);
  assert.equal(end.generation, before.generation, 'scene ledger changed');
  const merged = { ...first, bursts: [...first.bursts] };
  let last = first;
  for (let pages = 1; pages < 4 && last.hasOlder; pages++) {
    const count = merged.bursts.reduce(
      (n, b) => n + b.segments.filter((s) => s.sequence > before.tip).length,
      0
    );
    if (count >= end.retained - before.retained) break;
    const offset = merged.bursts.length;
    last = await read(offset);
    assert.equal(last.offset, offset);
    for (const k of ['generation', 'v', 'retainedSegments', 'totalBursts', 'droppedSegments'])
      assert.equal(last[k], first[k], 'unstable ledger ' + k);
    assert(last.bursts.length > 0, 'empty continuation');
    merged.bursts.push(...last.bursts);
  }
  return since(before, merged);
}
module.exports = { mark, since, collect };
