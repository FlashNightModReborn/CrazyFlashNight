'use strict';
// Load the two frozen test modules at their real filenames so their ordinary
// node:test runner and unchanged production dependencies remain intact.
// node --require ./docs/issue-552/foreground-baseline-loader.cjs --test tools/map-foreground/test.cjs tools/map-foreground/test-retained-order.cjs
// Optional CFN_FOREGROUND_BASELINE selects another historical test version.
const Module = require('node:module');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const base = process.env.CFN_FOREGROUND_BASELINE || '2065e89fcb9cc604909cf5cbd7c1443b0edd8b40';
const files = new Set(['tools/map-foreground/test.cjs', 'tools/map-foreground/test-retained-order.cjs']);
const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename, ...rest) {
  const relative = path.relative(root, filename).split(path.sep).join('/');
  if (files.has(relative)) content = execFileSync('git', ['show', `${base}:${relative}`], { cwd: root, encoding: 'utf8' });
  return compile.call(this, content, filename, ...rest);
};
