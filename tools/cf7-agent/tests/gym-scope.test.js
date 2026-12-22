'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { mark, since, collect } = require('../gym-scope/ledger.cjs');
const { fixture } = require('../gym-scope/drive.cjs');
const burst = (targetId, ...seqs) => ({
  targetId,
  segments: seqs.map((sequence) => ({ sequence, damage: 3 })),
});
const page = (...bursts) => ({
  v: 1,
  offset: 0,
  droppedSegments: 0,
  generation: 3,
  retainedSegments: bursts.reduce((n, b) => n + b.segments.length, 0),
  bursts,
});
const before = mark(page(burst('沙袋', 0, 1)));
test('only count new positive target segments, including growth of a burst', () => {
  const end = page(burst('A', 5), burst('沙袋', 3, 4), burst('沙袋', 0, 1, 2));
  end.bursts[1].segments[0].damage = 0;
  assert.deepEqual(since(before, end), { added: 4, bursts: 2, segments: 2, damage: 6 });
});
test('old damage or another target cannot be accepted as a new bag hit', () => {
  assert.equal(since(before, page(burst('X', 2), burst('沙袋', 0, 1))).segments, 0);
  assert.equal(since(before, page(burst('沙袋', 0, 1))).damage, 0);
});
test('empty baseline accepts zero-based first segment', () => {
  assert.equal(since(mark(page()), page(burst('沙袋', 0))).segments, 1);
});
function reader(n, mutate = (entry) => entry) {
  const bursts = Array.from({ length: n }, (_, i) => burst('沙袋', n - i - 1));
  const all = page(...bursts);
  return async (offset) =>
    mutate({
      ...all,
      totalBursts: n,
      offset,
      hasOlder: n > offset + 100,
      bursts: bursts.slice(offset, offset + 100),
    });
}
test('more than one page, including partial older page', async () => {
  assert.equal((await collect(before, reader(251))).segments, 249);
});
test('stop reading if all new segments are already present', async () => {
  let count = 0;
  const head = { generation: 3, retained: 259, tip: 258 };
  const data = await collect(
    head,
    reader(261, (x) => {
      count++;
      return x;
    })
  );
  assert.equal(data.damage, 6);
  assert.equal(count, 1);
});
test('reject a changing page or missing newest entries', async () => {
  await assert.rejects(
    () =>
      collect(
        before,
        reader(252, (x) => (x.offset ? { ...x, retainedSegments: 253 } : x))
      ),
    /unstable/
  );
  await assert.rejects(
    () =>
      collect(
        before,
        reader(120, (x) => ({ ...x, hasOlder: false }))
      ),
    /incomplete/
  );
});
test('cap verification at four pages', async () => {
  let count = 0;
  await assert.rejects(
    () =>
      collect(
        before,
        reader(410, (x) => {
          count++;
          return x;
        })
      ),
    /incomplete/
  );
  assert.equal(count, 4);
});
for (const [name, change] of Object.entries({
  dropped: { droppedSegments: 1 },
  paged: { offset: 1 },
  missing: { retainedSegments: 9 },
  scene: { generation: 4 },
  duplicate: { bursts: [burst('沙袋', 2, 2)] },
  rewind: { bursts: [burst('沙袋', 0)] },
  nonNumeric: { bursts: [{ targetId: '沙袋', segments: [{ sequence: 2, damage: '9' }] }] },
})) {
  test('reject ' + name, () =>
    assert.throws(() => since(before, { ...page(burst('沙袋', 0, 1, 2)), ...change }))
  );
}
const seed = () => ({ 1: Array(19).fill(null), 5: [[''], ['']], inventory: { 装备栏: {}, 背包: {} } });
test('fixture only changes its dedicated input, with variant-specific ammo', () => {
  const a = fixture(seed(), 'pierce', 1),
    b = fixture(seed(), 'normal', 2),
    critical = fixture(seed(), 'pierce', 3, true);
  assert.deepEqual(a.inventory.装备栏.长枪.value.mods, ['磁稳贯穿弹']);
  assert.deepEqual(b.inventory.装备栏.长枪.value.mods, []);
  assert.deepEqual(critical.inventory.装备栏.长枪.value.mods, ['磁稳贯穿弹', '烈性火药', '小型液晶屏']);
  const leveled = seed();
  leveled[0] = [null, null, null, 60, 123];
  fixture(leveled, 'pierce', 4, true);
  assert.equal(leveled[0][3], 1);
  assert.equal(leveled[0][4], 0);
  assert.equal(a[1][18], '战术目镜');
  assert.equal(b.inventory.装备栏.手枪2.name, 'Glock 18');
});
test('refuse conflicting shortcuts, no bag space, or no skill slot', () => {
  const a = seed();
  a[1][18] = '其他';
  assert.throws(() => fixture(a, 'pierce', 0));
  const b = seed();
  b[5] = [];
  assert.throws(() => fixture(b, 'normal', 0));
  const c = seed();
  c.inventory.背包 = Array(32).fill({});
  assert.throws(() => fixture(c, 'normal', 0));
});

const { verifyContact } = require('../gym-scope/verify-contact.cjs');
test('birth verification ties a forward proxy and real settlement to the same emitted round', () => {
  const phase = (near, frame) => ({
    name: near ? 'near' : 'control',
    startFrame: frame - 5, observedFrame: frame + 30,
    ledger: { segments: 2, damage: 15 },
    shots: [{
      frame, firstFrame: frame + 1, hitFrame: frame + (near ? 2 : 6), firstTarget: '沙袋',
      updatesToHit: near ? 1 : 5,
      mx: 109, my: -77, mz: 0, px: 80, py: -78, fx: 80, fy: -78, fz: -3,
      kind: '纵向机枪联弹-加强普通子弹', rounds: 5, born: 1, used: 1, damage: 15,
      launchX: 50, launchY: 0, vx: 50, vy: 0, axisX: 256, axisY: 0,
      top: -77, bottom: -67, left: 109, right: 109, start: near ? 0 : 50, width: 0,
      ux: near ? 0 : 50, inside: near, side: near ? -1 : 1, finalSide: near ? -1 : 1, corrected: near,
    }],
  });
  const report = { profile: 'contact', passed: true, exitedCleanly: true, cloneDisposed: true,
    variant: 'normal', phases: [phase(false, 10), phase(true, 80)] };
  assert.equal(verifyContact(report).near.confirmed, 1);
  for (const mutation of [
    { launchX: -50, vx: -50 }, { launchY: 20, vy: 20 }, { frame: 10 },
    { start: 50 }, { damage: 0 }, { hitFrame: 79 }, { finalSide: 1 }, { firstTarget: 'other' },
    { updatesToHit: 2, hitFrame: 81 }, { updatesToHit: undefined },
  ]) {
    const copy = structuredClone(report);
    Object.assign(copy.phases[1].shots[0], mutation);
    assert.throws(() => verifyContact(copy));
  }
});
