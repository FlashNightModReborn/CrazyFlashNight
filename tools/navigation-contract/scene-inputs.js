// First-frame XFL/environment inputs for the source-only navigation contract.
// No production planner is used to choose expected coordinates or door identities.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const mapDirectory = 'flashswf/levels/基地场景合集/LIBRARY/地图';
const environmentPath = 'data/environment/scene_environment.xml';
const documentPath = 'flashswf/levels/基地场景合集/DOMDocument.xml';

function inPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}
function withGeometry(scene) {
  return {...scene, block: (x, z) => scene.walls.some(poly => inPolygon(x, z, poly))};
}
function attribute(text, name, fallback) {
  return text.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1] ?? fallback;
}
function actionsWithoutComments(text) {
  return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    token => token.startsWith('/') ? ' ' : token);
}
function loadScenes(repo, read = rel => fs.readFileSync(path.join(repo, rel), 'utf8')) {
  const environments = new Map();
  const env = read(environmentPath).replace(/<!--[\s\S]*?-->/g, '');
  for (const [, body] of env.matchAll(/<Environment>([\s\S]*?)<\/Environment>/g)) {
    const id = body.match(/<BackgroundURL>([^<]+)<\/BackgroundURL>/)?.[1];
    if (!id) continue;
    assert(!environments.has(id), `[navigation] ${environmentPath}: duplicate environment ${id}`);
    environments.set(id, body);
  }
  const document = read(documentPath).replace(/<!--[\s\S]*?-->/g, '');
  const registered = [...document.matchAll(/<Include\b[^>]*>/g)].map(([tag]) => attribute(tag, 'href', '').replaceAll('\\', '/'))
    .filter(href => href.startsWith('地图/') && href.endsWith('.xml'));
  assert(registered.length && new Set(registered).size === registered.length,
    `[navigation] ${documentPath}: missing or duplicate registered map sources`);
  const scenes = {};
  for (const href of registered.sort()) {
    assert(path.posix.normalize(href) === href, `[navigation] ${documentPath}: noncanonical map Include ${href}`);
    const source = 'flashswf/levels/基地场景合集/LIBRARY/' + href;
    let xml;
    try { xml = read(source).replace(/<!--[\s\S]*?-->/g, ''); }
    catch (error) {
      if (error.code === 'ENOENT') throw new Error(`[navigation] ${documentPath}: registered map source missing: ${source}`);
      throw error;
    }
    const id = xml.match(/linkageIdentifier="基地场景-([^"]+)"/)?.[1];
    if (!id) continue; // A non-exported library symbol is not a shipped base scene.
    assert(!scenes[id], `[navigation] ${source}: duplicate scene linkage ${id}`);
    const environment = environments.get(id);
    assert(environment, `[navigation] ${source}: missing ${environmentPath} environment ${id}`);
    const bounds = ['Xmin', 'Ymin', 'Xmax', 'Ymax'].map(tag => Number(environment.match(new RegExp('<' + tag + '>([^<]+)'))?.[1]));
    assert(bounds.every(Number.isFinite) && bounds[2] > bounds[0] && bounds[3] > bounds[1],
      `[navigation] ${source}: ${id} has invalid environment bounds ${bounds}`);
    const walls = [...environment.matchAll(/<Collision>([\s\S]*?)<\/Collision>/g)]
      .map(([, body]) => [...body.matchAll(/<Point>([^<]+)<\/Point>/g)].map(([, point]) => point.split(',').map(Number)));
    assert(walls.every(poly => poly.length >= 3 && poly.every(p => p.length === 2 && p.every(Number.isFinite))),
      `[navigation] ${environmentPath}: ${id} has invalid collision geometry`);
    const doors = {}, references = [];
    for (const [, attrs, body] of xml.matchAll(/<DOMFrame\b([^>]*)>([\s\S]*?)<\/DOMFrame>/g)) {
      if (Number(attribute(attrs, 'index', 0)) !== 0) continue;
      for (const [instance] of body.matchAll(/<DOMSymbolInstance\b[^>]*>[\s\S]*?<\/DOMSymbolInstance>/g)) {
        if (attribute(instance, 'libraryItemName') !== 'sprite/场景门') continue;
        const action = actionsWithoutComments([...instance.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(m => m[1]).join('\n'));
        if (!/是否从门加载主角\s*=\s*true\b/.test(action)) continue;
        const name = attribute(instance, 'name');
        assert(name, `[navigation] ${source}: enabled door is missing its instance name`);
        const matrix = instance.match(/<Matrix\b[^>]*\/?>/)?.[0] || '';
        const point = ['tx', 'ty'].map(k => Number(attribute(matrix, k, 0)));
        assert(point.every(Number.isFinite), `[navigation] ${source}: ${name} has a non-finite position ${point}`);
        if (name !== '出生地') {
          assert(!Object.hasOwn(doors, name), `[navigation] ${source}: duplicate enabled door ${name}`);
          doors[name] = point;
        }
        for (const [, targetDoor, targetScene] of action.matchAll(/切换场景\s*\(\s*["']([^"']*)["']\s*,\s*["']([^"']*)["']/g)) {
          if (targetDoor && targetScene) references.push({from: name, targetDoor, targetScene});
        }
      }
    }
    const refresh = environment.match(/<MercenaryRefresh>([\s\S]*?)<\/MercenaryRefresh>/)?.[1] || '';
    const initial = Number(refresh.match(/<Initial>([^<]*)<\/Initial>/)?.[1]);
    const entrance = Number(refresh.match(/<Entrance>([^<]*)<\/Entrance>/)?.[1]);
    // Match the actual loader's positive spawn count and configureGate admission.
    // An authored explicit 0 is disabled, not a requirement to retain old doors.
    const spawnsMercenaries = initial > 0 || (Number.isFinite(entrance) && entrance >= 1 && Number.isInteger(entrance));
    scenes[id] = withGeometry({id, source, bounds, walls, doors, references, spawnsMercenaries});
  }
  assert(Object.keys(scenes).length, `[navigation] ${mapDirectory}: no exported base scenes found`);
  for (const scene of Object.values(scenes)) {
    if (scene.spawnsMercenaries) assert(Object.keys(scene.doors).length,
      `[navigation] ${scene.source}: ${scene.id} spawns mercenaries but has no enabled exit door`);
    for (const ref of scene.references) {
      const target = scenes[ref.targetScene];
      // Other map libraries have separate consumers; never invent a whitelist here.
      if (target && ref.targetDoor !== '出生地') assert(Object.hasOwn(target.doors, ref.targetDoor),
        `[navigation] ${scene.source}: ${scene.id}/${ref.from} references missing door ${ref.targetScene}/${ref.targetDoor} in ${target.source}`);
    }
  }
  return scenes;
}

// Court spawning samples the current legal rectangle. These stratified points cover
// distant floor regions without encoding any historical coordinates or door order.
function courtSamples(scene) {
  const [left, top, right, bottom] = scene.bounds, samples = [];
  for (const xPart of [0.25, 0.5, 0.75]) for (const zPart of [0.25, 0.5, 0.75]) {
    const point = [left + (right - left) * xPart, top + (bottom - top) * zPart];
    if (!scene.block(...point)) samples.push(point);
  }
  if (samples.length) return samples;
  // A central authored obstacle can cover all nine probes while leaving a
  // usable perimeter corridor. Probe intervals defined by the current geometry
  // instead of treating that finite grid as proof that no floor exists.
  const intervals = (axis, low, high) => {
    const cuts = [...new Set([low, high, ...scene.walls.flatMap(poly => poly.map(point => point[axis]))])]
      .filter(value => value >= low && value <= high).sort((a, b) => a - b);
    return cuts.slice(1).map((value, index) => (cuts[index] + value) / 2);
  };
  const candidates = [];
  for (const z of intervals(1, top, bottom)) for (const x of intervals(0, left, right))
    if (!scene.block(x, z)) candidates.push([x, z]);
  assert(candidates.length, `[navigation] ${scene.source}: ${scene.id} court probe coverage unavailable; ` +
    'no sample was found, which does not establish that the authored floor is empty');
  // Keep the existing bounded replay cost and spread probes across the geometry,
  // rather than keeping only the first (possibly near-door) free interval.
  return candidates.length <= 9 ? candidates
    : Array.from({length:9}, (_, index) => candidates[Math.round(index * (candidates.length - 1) / 8)]);
}

module.exports = {mapDirectory, environmentPath, documentPath, inPolygon, withGeometry, loadScenes, courtSamples};
