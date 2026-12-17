'use strict';
// #462 thin source adapter: reuses the existing source executor. This is not an
// AVM1 emulator or compiler. Only includes, type erasure and Flash API ports are
// adapted; production method bodies and scheduler/damage implementations run.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const {createRuntime: createSourceRuntime, ROOT} = require('../cfn-396/as2-source-runtime');
// Only consume horizontal whitespace. A macro may end in a // comment
// without a final newline, so preserve the caller's entire line separator.
function expandIncludes(source, readMacro) {
  return source.replace(/^[ \t]*#include[ \t]+"([^"\r\n]+)"[ \t]*$/gm, (_, target) => readMacro(target));
}
function createRuntime(options = {}) {
  const includes = [];
  const sourceRef = options.sourceRef;
  const knownIncludes=new Map();
  function existsAtRef(input) {
    if (!sourceRef) return fs.existsSync(path.join(ROOT,input));
    if (!knownIncludes.has(input)) knownIncludes.set(input,
      cp.spawnSync('git',['cat-file','-e',sourceRef+':'+input],{cwd:ROOT,stdio:'ignore'}).status===0);
    return knownIncludes.get(input);
  }
  function expand(source, relative) {
    const expanded=expandIncludes(source, target => {
      // Resolve the source's literal ../macros path, then the configured
      // scripts/类定义 class-path root's ../macros. Never invent macro values.
      if (!/^\.\.\/macros\/[A-Za-z_][A-Za-z_0-9]*\.as$/.test(target))
        throw new Error('Unsupported source include in ' + relative + ': ' + target);
      const local=path.posix.normalize(path.posix.join(path.posix.dirname(relative),target));
      const input = existsAtRef(local) ? local : 'scripts/macros/' + path.basename(target);
      if (!input.startsWith('scripts/类定义/') && !input.startsWith('scripts/macros/'))
        throw new Error('Include escaped source roots: '+input);
      const bytes = sourceRef ? cp.execFileSync('git', ['show',sourceRef+':'+input],{cwd:ROOT})
        : fs.readFileSync(path.join(ROOT,input));
      includes.push(input);
      return bytes.toString('utf8').replace(/^\uFEFF/, '');
    });
    return options.transformSource ? options.transformSource(expanded,relative) : expanded;
  }
  const runtime=createSourceRuntime({...options,transformSource:expand});
  runtime.context.Object=vm.runInContext('Object',runtime.context);
  runtime.context.Object.__instanceNames=[];
  runtime.context.Object.__initialize=function(){};
  runtime.context.MovieClip=value=>value;
  runtime.context.getTimer=()=>0;
  runtime.includes=includes;
  return runtime;
}
module.exports={ROOT,createRuntime,expandIncludes};
