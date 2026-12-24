import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, classify, fixturePath, percentile, slope, hash, loadCorpus } from '../lib.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('HTTP order is not an oracle; multiplicity and contents remain strict', () => {
  const reference = { GET: ['/a', '/b'], lines: ['hello', 'world'] };
  assert.equal(compare({ GET: ['/b', '/a'], lines: ['world', 'hello'] }, reference).status, 'PASS');
  assert.equal(compare({ GET: ['/a', '/b'], lines: ['hello', 'hello'] }, reference).status, 'FAIL');
  assert.equal(compare({ GET: ['/a', '/b'], lines: ['hello', 'world', 'hello'] }, reference).status, 'FAIL');
});
test('lack of oracle and runtime error cannot become a semantic pass', () => {
  assert.equal(compare({}, null).status, 'BLOCKED');
  assert.equal(compare({ lines: [], GET: [], errors: ['injected'] }, {}).status, 'FAIL');
  assert.equal(classify({ status: 'PASS' }, { status: 'FAIL' }), 'regression');
  assert.equal(classify({ status: 'FAIL' }, { status: 'PASS' }), 'fixed');
  assert.equal(classify({ status: 'FAIL' }, { status: 'FAIL' }), 'still-divergent');
});
test('resource resolver rejects cross-case, network, query and encoded paths', () => {
  assert.equal(fixturePath('https://fixture.test/base/sub/child.swf', 'base'), '/sub/child.swf');
  for (const url of ['https://elsewhere.test/base/a.swf', 'https://fixture.test/other/a.swf', 'https://fixture.test/base/../other/a.swf', 'https://fixture.test/base/%2e%2e%2fother/a.swf', 'https://fixture.test/base/a.swf?account=x', 'https://name@fixture.test/base/a.swf']) {
    assert.throws(() => fixturePath(url, 'base'));
  }
});
test('sample statistics retain high water trends without implying leaks', () => {
  assert.equal(slope([5, 5, 5, 5]), 0);
  assert.equal(slope([2, 4, 6, 8]), 2);
  assert.equal(percentile([9, 3, 7, 1], .5), 3);
  assert.equal(percentile([], .95), null);
});

test('a changed input is rejected before the VM can run', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cf7-corpus-identity-'));
  try {
    const bytes = Buffer.from('reviewed bytes'), oracle = Buffer.from(JSON.stringify({ sample: { GET: [], lines: [] } }));
    await fs.mkdir(path.join(root, 'sample/cases/sample'), { recursive: true });
    await fs.writeFile(path.join(root, 'sample/cases/sample/main.swf'), bytes);
    await fs.writeFile(path.join(root, 'sample/fp20.json'), oracle);
    const manifest = { archives: [{ id: 'sample', issue: 0, reference: 'fp20.json', cases: ['sample'], files: [
      { path: 'cases/sample/main.swf', bytes: bytes.length, sha256: hash(bytes) }, { path: 'fp20.json', bytes: oracle.length, sha256: hash(oracle) },
    ] }] };
    assert.equal((await loadCorpus(root, manifest)).length, 1);
    await fs.writeFile(path.join(root, 'sample/cases/sample/main.swf'), Buffer.from('modified bytes'));
    await assert.rejects(loadCorpus(root, manifest), /Unreviewed fixture/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
