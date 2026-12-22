'use strict';

// Executes the actual production class body after removing AS2 declarations.
// JavaScript cannot model AVM1 MovieClip aliasing, rasterization or phase gates.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function loadProductionClass(root = path.resolve(__dirname, '../../..')) {
  const filename = path.join(root, 'scripts/类定义/org/flashNight/arki/scene/StaticForegroundCache.as');
  const source = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '');
  const methods = [...source.matchAll(/(?:public|private) static function (\w+)\(/g)].map(m => m[1]);
  let body = source.slice(source.indexOf('{') + 1, source.lastIndexOf('}'))
    .replace(/\b(?:public|private)\s+static\s+(?=var|function)/g, '')
    .replace(/:\s*(?:Void|Boolean|Number|String|Array|Object|MovieClip|Function|BaseJSONLoader)\b/g, '');
  const requests = [], rootObject = { cheatFlags: {}, savePath: 'cf7_agent_foreground_cache', gameworld: {} };
  function BaseJSONLoader(file, codec) { this.file = file; this.codec = codec; this.load = (ok, fail) => requests.push({ file, codec, ok, fail }); }
  const context = { Array, Object, Number, String, Boolean, Math, isFinite, isNaN,
    _root: rootObject, _global: { ASSetPropFlags() {} }, BaseJSONLoader,
    org: { flashNight: { arki: { scene: {} } } } };
  vm.createContext(context);
  const api = vm.runInContext(`(function(){${body}\nreturn {${methods.join(',')}};})()`, context, { filename });
  context.org.flashNight.arki.scene.StaticForegroundCache = api;
  return { api, requests, root: rootObject, source };
}
function clip(name, parent, depth = 1) {
  return { _name: name, _parent: parent, _currentframe: 1, _totalframes: 1, _framesloaded: 1,
    _x: 0, _y: 0, _xscale: 100, _yscale: 100, _rotation: 0, _width: 100, _height: 40,
    _visible: true, _alpha: 100, cacheAsBitmap: false, filters: [], blendMode: 'normal', getDepth: () => depth };
}
function cf6Fixture(env, c) {
  const world = { __stageReturnWorldIdentity: {}, 场景名: '外部地图', 效果: {} };
  env.root.gameworld = world;
  const holder = clip('holder', world.效果); holder._x = c.holder[0]; holder._y = c.holder[1];
  const art = holder.art = clip('art', holder); art._url = 'file:///isolated/resources/' + c.url; art._xscale = art._yscale = c.matrix[0] * 100;
  const spec = { id: c.layerId, role: 'foreground', url: c.url, depth: c.sourceDepth, x: holder._x, y: holder._y };
  const row = { holder, ready: true, remaining: 0, spec };
  row.loads = [{ target: art, ready: true, row }];
  const session = { world, owner: world.__stageReturnWorldIdentity, assetScale: c.matrix[0], mapId: c.map, runIdentity: { routeId: c.route }, layers: [row], failed: false };
  world.__cf6Mechanism = session;
  return { world, holder, art, row, session };
}
module.exports = { loadProductionClass, clip, cf6Fixture };
