'use strict';

// 只分析生产 AS2 与 XFL 的脚本 CDATA。位置用于诊断，语义键保留函数、实参和结果消费。
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '../..');
const MAIN = 'CRAZYFLASHER7MercenaryEmpire';
const MANAGER = 'scripts/类定义/org/flashNight/neur/Server/SaveManager.as';
const SHIM = 'scripts/通信/通信_lsy_原版存档系统.as';
// 旧全局门面与直调都已退役。宿主内部同样不得调用，不能由清单重新放行。
const retiredMethods = {
  强制存盘:'forceSave', 自动存盘:'autoSave', 本地存盘:'localSave', 删除存盘:'deleteSave',
  flushNow:'directFlushNow', saveAll:'directSaveAll', deleteSlot:'directDeleteSlot',
  保存购物车:'saveShopCart', 获取购物车信息:'loadShopCart',
  存盘商城已购买物品:'saveShopPurchased', 读盘商城已购买物品:'loadShopPurchased',
  saveShopCart:'directSaveShopCart', loadShopCart:'directLoadShopCart',
  saveShopPurchased:'directSaveShopPurchased', loadShopPurchased:'directLoadShopPurchased',
  flushDurableNow:'apiFlushDurableNow', flushBeforeTransition:'apiFlushBeforeTransition',
  flushStrongSaveNow:'flushStrongSaveNow',
  新建角色:'timelineCreation', newCharacter:'directTimelineCreation',
  mydata数据组包:'timelinePack', 初始化物品栏:'timelineInventory', 初始化收集品栏:'timelineCollection',
  存储设置:'timelinePackSettings', 读取设置:'timelineApplySettings'
};
const RETIRED = new Set(Object.values(retiredMethods));
const METHODS = new Map(Object.entries({
  ...retiredMethods, getLocal:'getLocal', markDirty:'apiMarkDirty', requestSave:'apiRequestSave',
  checkpoint:'apiCheckpoint', safeExit:'apiSafeExit', submitShop:'submitShop',
  commitRewardCandidate:'apiCommitRewardCandidate', end:'stashEnd',
  markDirtyRequired:'markDirtyRequired', 标记玩家物资存档脏:'markDirtyRequired', markDirtyForOwner:'markDirtyForOwner',
  requestStrongSave:'requestStrongSave', packGameState:'packGameState'
}));
const FAMILIES = [...new Set(METHODS.values()), 'savePathWrite', 'dirtyTrue', 'dirtyOther', 'deleteDirty'];
const NEEDLE = new RegExp(['dirtyMark','savePath','RewardStashService', ...[...METHODS.keys()].filter(k => k !== 'end')].join('|'));

function walk(dir, ext, files = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), {withFileTypes:true})) {
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) walk(file, ext, files);
    else if (file.endsWith(ext)) files.push(file);
  }
  return files;
}
function scriptFiles() {
  const production = [], tests = [];
  for (const file of walk('scripts', '.as')) {
    if (file.startsWith('scripts/unused/')) continue;
    const test = /(^|\/)tests?\/|Tests?\.as$|\/TestLoader\.as$/.test(file);
    (test ? tests : production).push(file);
  }
  return {production,tests};
}
function xflXmlFiles() {
  const roots = [MAIN, 'flashswf'];
  // 大部分 XML 只有图形。rg 仅预筛文件，脚本判定始终走同一分析器。
  // 禁用 ignore、用户配置与二进制跳过，读取错误不能降级成零命中。
  const result = spawnSync('rg', ['--no-config','--no-ignore','--hidden','--text','-l','-0',
    '--stats','-g','*.xml','-e',NEEDLE.source,'--',...roots],
    {cwd:ROOT, encoding:'utf8', windowsHide:true, maxBuffer:32*1024*1024});
  if (result.error?.code === 'ENOENT') {
    const all = roots.flatMap(dir => walk(dir, '.xml'));
    return {all, total:all.length};
  }
  if (result.error || ![0,1].includes(result.status)) {
    throw result.error || Error('XFL 预筛失败 ' + result.stderr);
  }
  const fields = result.stdout.split('\0');
  const stats = fields.pop().match(/^(\d+) files searched/m);
  if (!stats) throw Error('无法核对 XFL 扫描规模');
  return {all:fields.map(file => file.replaceAll('\\','/')).sort(), total:Number(stats[1])};
}

const blank = value => value.replace(/[^\r\n]/g, ' ');
const lines = value => (value.match(/\r\n?|\n/g) || []).length;
const LEX = /"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|[\p{L}\p{N}_$]+|&&|\|\||===|!==|==|!=|<=|>=|\+\+|--|[+\-*/%&|^]=|[^\s]/gu;

function* blocks(source, isXml) {
  if (!isXml) { yield {code:source, line:1, frame:''}; return; }
  let layer = '', frame = '', previous = 0, line = 1;
  const xml = /<!--[\s\S]*?-->|<DOMLayer\b[^>]*>|<DOMFrame\b[^>]*>|<script\b[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/script>/g;
  for (const m of source.matchAll(xml)) {
    if (m[0].startsWith('<DOMLayer')) layer = m[0].match(/\bname="([^"]*)"/)?.[1] || '';
    else if (m[0].startsWith('<DOMFrame')) frame = m[0].match(/\bindex="(\d+)"/)?.[1] || '';
    else if (m[1] !== undefined) {
      const start = m.index + m[0].indexOf('<![CDATA[') + 9;
      line += lines(source.slice(previous,start));
      previous = start;
      yield {code:m[1], line, frame:layer + '#' + frame};
    }
  }
}

// 兼容旧测试调用；字符位置和字符串保留，注释不能成为代码。
function effectiveCodeLines(source, isXml) {
  const result = new Map();
  for (const block of blocks(source, isXml)) {
    const clean = block.code.replace(LEX, token => token.startsWith('//') || token.startsWith('/*') ? blank(token) : token);
    clean.split(/\r\n?|\n/).forEach((line,i) => {
      const n = block.line + i;
      if (line.trim()) result.set(n, (result.get(n) || '') + line);
    });
  }
  return result;
}

function tokenize(code, line) {
  const words = [], numbers = [];
  let last = 0;
  for (const token of code.matchAll(LEX)) {
    if (token[0].startsWith('//') || token[0].startsWith('/*')) continue;
    line += lines(code.slice(last,token.index));
    last = token.index;
    words.push(token[0]);
    numbers.push(line);
  }
  return {words, numbers};
}

function receiverStart(t, i) {
  while (t[i-1] === '.') {
    i -= 2;
    if (t[i] === ')' && t[i-1] === '(') i -= 2;
  }
  return Math.max(0,i);
}

function scopeName(t, i) {
  if (t[i] !== 'function') return t[i] + t.slice(i+1,i+4).join(''); // on(release)
  if (t[i+1] !== '(') return t[i+1];
  if (t[i-1] === ':') return t[i-2];
  if (t[i-1] === '=') {
    const end = t[i-3] === ':' ? i-3 : i-1;
    const start = t[end-1] === ']' ? end-4 : end-1;
    return t.slice(receiverStart(t,start),end).join('');
  }
  if (t[i-1] === ',' && /^['"]/.test(t[i-2])) return t[i-4] + '(' + t[i-2] + ')';
  return '<callback>';
}

function operation(t, i, file) {
  const bracket = t[i-1] === '[' && t[i+1] === ']' && /^['"]/.test(t[i]);
  const name = bracket ? t[i].slice(1,-1) : t[i];
  if (!METHODS.has(name) && name !== 'dirtyMark' && name !== 'savePath') return;
  const member = bracket || t[i-1] === '.';
  let start = receiverStart(t, bracket ? i-2 : i);
  // Flash AS2 accepts both _root.savePath and (_root)["savePath"].
  if (name === 'savePath' && t[start] === ')' && t[start-1] === '_root' && t[start-2] === '(') start -= 2;
  const next = i + (bracket ? 2 : 1);
  const before = t[start-1];
  const owner = t.slice(start,i-1).join('');
  let end = next, family = METHODS.get(name);
  if (name === 'dirtyMark' || name === 'savePath') {
    const slot = name === 'savePath';
    if (slot && !['_root','(_root)','_global._root'].includes(owner)) return;
    if (!member) return;
    if (before === 'delete') {
      return {family:slot?'savePathWrite':'deleteDirty', expression:'delete ' + t.slice(start,end).join(''), consumed:false};
    }
    if (!/^(?:=|[+\-*/%&|^]=|\+\+|--)$/.test(t[next]) && !['++','--'].includes(before)) return;
    if (t[next] === '=') {
      while (end < t.length && ![';',',','}'].includes(t[end])) end++;
    } else if (!['++','--'].includes(before)) end++;
    if (slot) return {family:'savePathWrite', expression:t.slice(start,end).join(''), consumed:false};
    family = t[next] === '=' && t[next+1] === 'true' && end === next+2 ? 'dirtyTrue' : 'dirtyOther';
    return {family, expression:t.slice(start,end).join(''), consumed:false};
  }
  // Reading a reference can move a getLocal call behind an arbitrary alias.
  if (name === 'getLocal' && member && t[next] !== '(') {
    return {family, expression:t.slice(start,end).join(''), consumed:false};
  }
  if (t[next] !== '(' || before === 'function') return;
  // 本地 markDirty 函数包括动画/渲染的同名方法；检查成员调用及其真正写点。
  if (name === 'end' && !/(?:^|\.)RewardStashService$/.test(owner)
      && !(file.endsWith('/RewardStashService.as') && !member)) return;
  if (name === 'markDirty' && (!member || owner === 'CollisionLayerRenderer')) return;
  let depth = 0;
  do {
    if (t[end] === '(') depth++;
    if (t[end] === ')') depth--;
    end++;
  } while (depth && end < t.length);
  const consumed = ['=', 'return', '!', '(', '&&', '||', '?', ':', ','].includes(before)
    || ['===','==','!==','!=','&&','||','?'].includes(t[end]);
  let statement = start;
  while (statement > 0 && ![';','{','}'].includes(t[statement-1])) statement--;
  return {family, expression:t.slice(start,end).join(''), consumed,
    prefix:t.slice(statement,start).join(''), statement:t.slice(statement,end+1).join('')};
}

function scanSource(file, source, isXml = file.endsWith('.xml')) {
  const hits = [];
  if (!NEEDLE.test(source)) return hits;
  for (const {code, line, frame} of blocks(source,isXml)) {
    if (!NEEDLE.test(code)) continue;
    const {words:t, numbers} = tokenize(code,line);
    const scopes = [], rows = code.split(/\r\n?|\n/);
    const context = isXml ? t.join('') : undefined;
    let pending = '';
    for (let i = 0; i < t.length; i++) {
      if (t[i] === 'function' || (['on','onClipEvent'].includes(t[i]) && t[i+1] === '(')) {
        pending = scopeName(t,i);
      } else if (t[i] === '{') {
        scopes.push(pending);
        pending = '';
      } else if (t[i] === '}') scopes.pop();
      else if (t[i] === ';') pending = '';
      const op = operation(t,i,file);
      if (!op) continue;
      if ((file === MANAGER || file === SHIM) && !RETIRED.has(op.family)
          && op.family !== 'getLocal' && op.family !== 'savePathWrite') continue;
      const scope = [frame,...scopes].filter(Boolean).join('/') || '<script>';
      const binding = op.family === 'getLocal' || op.family === 'savePathWrite';
      const anchor = context ?? (binding ? t.slice(Math.max(0,i-100),i+1).join('') : undefined);
      hits.push({file, line:numbers[i], scope, context:anchor, ...op, snippet:rows[numbers[i]-line].trim().slice(0,160)});
    }
  }
  return hits;
}

function scanFiles(files, isXml, probesOnly = false) {
  const hits = Object.fromEntries(FAMILIES.map(name => [name,[]]));
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT,file),'utf8');
    if (probesOnly && !source.includes('getLocal')) continue;
    for (const hit of scanSource(file,source,isXml)) {
      if (!probesOnly || hit.family === 'getLocal') hits[hit.family].push(hit);
    }
  }
  return hits;
}

module.exports = {ROOT, MAIN, MANAGER, SHIM, FAMILIES, METHODS, RETIRED, effectiveCodeLines, tokenize,
  scanSource, scanFiles, scriptFiles, xflXmlFiles};
