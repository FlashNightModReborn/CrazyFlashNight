/* Limited AS2 source-body adapter, derived from tools/test-ground-navigation.js.
 * This runs extracted production method bodies in Node. It does NOT emulate
 * AVM1 MovieClip rebinding, native getters, hitTest geometry, scheduling or GC.
 * Input source and extracted method hashes are part of every result receipt.
 */
const vm = require('node:vm');
const crypto = require('node:crypto');

function sha256(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

function codeMask(source) {
  const out=source.split('');let quote='',comment='';
  for(let i=0;i<source.length;i++){
    const c=source[i],n=source[i+1];
    if(comment==='//'){if(c==='\n')comment='';else out[i]=' ';continue;}
    if(comment==='/*'){if(c!=='\n')out[i]=' ';if(c==='*'&&n==='/'){out[++i]=' ';comment='';}continue;}
    if(quote){if(c!=='\n')out[i]=' ';if(c==='\\'){if(i+1<out.length)out[++i]=' ';}else if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;out[i]=' ';continue;}
    if(c==='/'&&(n==='/'||n==='*')){comment=c+n;out[i]=' ';out[++i]=' ';}
  }
  return out.join('');
}

function closing(source, start, open, close) {
  if (source[start] !== open) throw new Error('Expected opening delimiter');
  let depth = 0, quote = '', comment = '';
  for (let i = start; i < source.length; i++) {
    const c = source[i], n = source[i + 1];
    if (comment === '//') { if (c === '\n') comment = ''; continue; }
    if (comment === '/*') { if (c === '*' && n === '/') { comment = ''; i++; } continue; }
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '/' && (n === '/' || n === '*')) { comment = c + n; i++; continue; }
    if (c === open) depth++;
    if (c === close && --depth === 0) return i;
  }
  throw new Error('Unclosed AS2 source block');
}

function eraseTypes(source) {
  // A colon followed by String(...) may be a ternary arm, not a type annotation.
  const mask=codeMask(source),re=/:\s*(MovieClip|Object|Number|String|Boolean|Void|Function|Array|Vector)\b(?=\s*(?:[,)=;{]|$))/g;
  let out='',last=0;
  for(const m of mask.matchAll(re)){out+=source.slice(last,m.index);last=m.index+m[0].length;}
  return out+source.slice(last);
}

function methodSources(source) {
  const methods = [], re = /(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g;
  let match;
  const mask=codeMask(source);
  while ((match = re.exec(mask))) {
    const p = source.indexOf('(', match.index), q = closing(source, p, '(', ')');
    const a = source.indexOf('{', q), b = closing(source, a, '{', '}');
    const raw = source.slice(match.index, b + 1);
    methods.push({name:match[1], params:eraseTypes(source.slice(p + 1, q)),
      body:eraseTypes(source.slice(a + 1, b)), sha256:sha256(raw)});
    re.lastIndex = b + 1;
  }
  if (!methods.length) throw new Error('No supported method declarations');
  return methods;
}

function compileStatic(source, scope, className, selected) {
  const api = {}, context = vm.createContext({...scope, api});
  context[className] = api;
  const stats = {calls:0, maxCallDepth:0, depth:0, methods:{}};
  const methods = methodSources(source).filter(m => !selected || selected.includes(m.name));
  for (const method of methods) {
    const fn = new vm.Script('(function(' + method.params + '){ with(api){' + method.body + '\n}})',
      {filename:className + '.' + method.name + '.source-body.js'}).runInContext(context);
    api[method.name] = function(...args) {
      stats.calls++; stats.depth++; stats.maxCallDepth = Math.max(stats.maxCallDepth, stats.depth);
      stats.methods[method.name] = (stats.methods[method.name] || 0) + 1;
      try { return fn.apply(api, args); } finally { stats.depth--; }
    };
  }
  // Static scalar state is copied from source, not reimplemented in the harness.
  // No production constructors or eager cross-service initialization is executed.
  const staticRe = /(?:public|private)\s+static\s+var\s+(\w+)\s*:\s*\w+(?:\s*=\s*([^;]+))?;/g;
  for (const match of source.matchAll(staticRe)) {
    if (selected) continue;
    api[match[1]] = match[2] === undefined ? undefined
      : new vm.Script('(function(){with(api){return (' + match[2] + ');}})()').runInContext(context);
  }
  return {api, context, stats, sourceSha256:sha256(source),
    methods:methods.map(({name,sha256}) => ({name,sha256}))};
}

function loadEventBody(xml, occurrence = 0) {
  const scripts = [...xml.matchAll(/<script><!\[CDATA\[([\s\S]*?)\]\]><\/script>/g)]
    .map(m => m[1]).filter(s => /移动距离\s*=\s*Math\.abs/.test(s) && /Z轴坐标\s*=/.test(s));
  const script = scripts[occurrence];
  if (!script) throw new Error('Expected legacy ground-follow load event not found');
  const at = script.indexOf('onClipEvent(load)');
  const a = script.indexOf('{', at), b = closing(script, a, '{', '}');
  return {body:script.slice(a + 1, b), sha256:sha256(script), count:scripts.length};
}

function compileAssignment(source, label, context) {
  const at = source.indexOf(label + ' = function');
  if (at < 0) throw new Error('Missing production assignment: ' + label);
  const p = source.indexOf('(',at), q = closing(source,p,'(',')');
  const a = source.indexOf('{',q), b = closing(source,a,'{','}');
  const params=eraseTypes(source.slice(p+1,q)), body=eraseTypes(source.slice(a+1,b));
  const fn = new vm.Script('(function('+params+'){with(this){'+body+'\n}})',{filename:label+'.source-body.js'})
    .runInContext(context);
  return {fn,sha256:sha256(source.slice(at,b+1))};
}

module.exports = {sha256, closing, codeMask, eraseTypes, methodSources, compileStatic, loadEventBody, compileAssignment};
