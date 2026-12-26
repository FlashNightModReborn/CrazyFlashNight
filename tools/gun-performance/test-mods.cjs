'use strict';
// node tools/gun-performance/test-mods.cjs
// Source-level checks for the six-gun pilot. This exercises the actual static
// methods with drawing and shell sinks. It cannot test Flash load order, asset
// linkage, pixels, actual AVM1 timing, or whether a loadout can be installed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const atlas = require('../../data/gun-atlas/atlas.v1.json');
const scripts = path.resolve(__dirname, '../../scripts');
const arki = path.join(scripts, '类定义/org/flashNight/arki');

// This small reader only handles the syntax used by these three static classes.
// Keep the macro in sync with production. Fail if unfamiliar includes appear.
function source(name) {
    const folder = name === 'ShellSystem' ? 'bullet/BulletComponent/Shell' : 'unit/Action/Shoot';
    const bytes = fs.readFileSync(path.join(arki, folder, name + '.as'));
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf', name + ' missing BOM');
    assert.notEqual(bytes.subarray(3, 6).toString('hex'), 'efbbbf', name + ' double BOM');
    const text = bytes.toString('utf8');
    const declaration = text.indexOf('class org.');
    assert(declaration >= 0, name + ' class declaration missing');
    const body = text.slice(text.indexOf('{', declaration) + 1, text.lastIndexOf('}'))
        .replace(/#include "\.\.\/macros\/FLAG_VERTICAL.as"/g,
            () => fs.readFileSync(path.join(scripts, 'macros/FLAG_VERTICAL.as'), 'utf8'))
        .replace(/\b(private|public) static /g, '')
        .replace(/:(Number|Void|Boolean|Object|String|Function|MovieClip|Array|ObjectPool|EnhancedCooldownWheel|BaseRandomNumberEngine)\b/g, '');
    assert(!body.includes('#include'), name + ' macro needs a fixture');
    return body;
}

let vertices = 0;
class Clip {
    constructor(parent, name) {
        this._parent = parent;
        this._name = name;
        this.depth = this._x = this._y = 0;
        this._xscale = this._yscale = 100;
        this._visible = true;
    }
    getNextHighestDepth() { return this.depth + 1; }
    createEmptyMovieClip(name, depth) {
        assert(depth > this.depth, 'mod layers must not replace an existing child');
        this.depth = depth;
        return this[name] = new Clip(this, name);
    }
    removeMovieClip() {
        this._parent[this._name] = {}; // AVM1 permits a missing child to be probed.
        this._parent = null;
    }
    beginFill(color) { assert(Number.isFinite(color)); }
    endFill() {}
    lineStyle() {}
    moveTo(x, y) { this.lineTo(x, y); }
    lineTo(x, y) {
        assert(Number.isFinite(x) && Number.isFinite(y), this._name + ' non-finite vertex');
        vertices++;
    }
    localToGlobal(point) {
        point.x = this._x + point.x * this._xscale / 100;
        point.y = this._y + point.y * this._yscale / 100;
    }
    globalToLocal(point) {
        point.x = (point.x - this._x) * 100 / this._xscale;
        point.y = (point.y - this._y) * 100 / this._yscale;
    }
}

const records = Object.fromEntries(atlas.visualMods.map(m => [m.name, {tagValue: m.tag}]));
const registry = {getModDict: () => records, activeMods: (_, mods) => mods};
const mods = new Function('BaseItem', 'ModRegistry', source('GunAtlasMods') + '\nreturn {sync, release};')(
    {readInstalledMods: Object.values}, registry);
const pilot = new Function(source('GunAtlasPilot') + '\nreturn {get};')();
const world = new Clip({}, 'gameworld');
const nativeCalls = [];
const pending = [];
const clock = {
    I() { return this; },
    addGameFrameTask(fn, delay, args) {
        pending.push({fn, delay, args});
        return 1;
    }
};
const render = {
    CombatFxBridge: {
        consumeShellWithoutProjection: () => false,
        tryShell(...args) { nativeCalls.push(args); return true; }
    },
    VisualRandom: {
        eventSeed: () => 1,
        getEngine: () => ({randomFloat: (a, b) => (a + b) / 2, randomFloatOffset: () => 0})
    },
    WorkerProjectionPolicy: {isNone: () => false}
};
const shell = new Function('org', 'EnhancedCooldownWheel', '_root', 'Stage', source('ShellSystem') + '\n' +
    'shellMap = {普通: {弹壳: "标准壳", myX: 60, myY: 0}};\n' +
    'shellPools = {标准壳: {getObject: () => ({swapDepths() {}})}};\n' +
    'initialized = true; isUpdateLoopRunning = true;\n' +
    'return {locateSkin, launchShell, activeShells};')(
    {flashNight: {arki: {render}}}, clock, {gameworld: world}, {width: 1600, height: 1000});

function setup(name, slot, installed, fire = false, scale = -80) {
    const item = atlas.itemsIndex[name];
    const id = fire ? item.variants.data_fire : item.baseDressup;
    const profile = pilot.get(id);
    assert.equal(profile.dressupId, id);
    const unit = new Clip(world, 'actor');
    const skin = new Clip(unit, 'skin');
    skin._x = 500;
    skin._y = 350;
    skin._xscale = scale;
    skin.手电口 = {};
    skin.激光发射器 = {};
    const parts = skin.__gunParts = {profile, owner: {}, root: new Clip(unit, 'parts'), mag: {}, cover: {}};
    skin.__dressupPlacementIdentity = parts.owner;
    for (const [role, x, y] of profile.cuts) {
        const piece = parts[role] = new Clip(parts.root, role);
        piece._x = x;
        piece._y = y;
    }
    const second = slot === '手枪2';
    unit[slot] = {name, value: {mods: installed.slice()}};
    unit[slot + '_引用'] = skin;
    unit.攻击模式 = second ? '双枪' : slot;
    const other = new Clip(unit, 'other');
    const man = unit.man = {
        _parent: unit, 枪: {枪: {装扮: second ? other : skin}}, 枪2: {枪: {装扮: second ? skin : other}},
        子弹属性: {}, 子弹属性2: {}, __gunPoseToken: {手枪: {}, 长枪: {}, 手枪2: {}}
    };
    unit[second ? '手枪_引用' : '手枪2_引用'] = other;
    const props = second ? man.子弹属性2 : man.子弹属性;
    const sync = () => mods.sync(unit, slot, skin, profile);
    const shoot = (extra = {}) => shell.launchShell(
        {子弹种类: '普通', flags: 0, ...extra}, 5, 12, 100, false, unit, props, null);
    sync();
    return {unit, skin, parts, props, sync, shoot, installed: unit[slot].value.mods};
}

function flushPump() {
    assert.equal(pending.length, 1);
    const {fn, delay, args} = pending.shift();
    assert.equal(delay, 3);
    fn(...args);
}

// Test placement ownership, changes made to the same array, and stale tasks.
{
    const f = setup('M4A1', '长枪', ['战术手电', '加长弹匣', '透镜']);
    assert.equal(f.skin.手电口._parent, f.skin);
    f.installed[0] = '镭射瞄准具';
    f.sync();
    assert(!f.skin.手电口._parent && f.skin.激光发射器._parent);
}
{
    const f = setup('AK47', '长枪', ['战术导轨', '镭射瞄准具', '战术握把']);
    assert(f.skin.激光发射器._parent && f.parts.grip);
    f.installed[0] = '透镜';
    f.sync();
    assert(!f.skin.激光发射器._parent, 'laser must not float after the enabling rail is removed');
}
{
    const {parts} = setup('M249', '长枪', ['战术鱼骨零件', '透镜', '加长弹匣']);
    assert.equal(parts.modCover._parent, parts.cover);
    assert.equal(parts.modExtra._parent, parts.mag);
}
{
    const {parts} = setup('P90', '手枪', ['透镜', '加长弹匣']);
    assert(!parts.modLayer.sight, 'no second optic over the built-in sight');
    assert.equal(parts.modExtra._parent, parts.mag);
}
{
    const f = setup('Mossberg500', '手枪', ['加长弹匣', '霰弹枪口收束器']);
    f.shoot();
    f.skin.__gunParts = {};
    flushPump();
    assert.equal(nativeCalls.length, 0, 'dropped the stale ejection after a placement change');
}

// Deliberately exercise drawing paths outside normal installation rules.
// The equipment system is still the sole authority for installation.
const drawingCases = [
    ['战术鱼骨零件', '透镜', '战术握把'],
    ['KM型消声器', '加长弹匣', '小型液晶屏'],
    ['战术导轨', 'M203榴弹发射器', '战术手电'],
    ['战术导轨', '镭射瞄准具', '突击型光学瞄具'],
    ['骨誓铭牌', '水冷机构', '脉冲式惯性阻尼器'],
    ['霰弹枪口收束器', '下挂霰弹枪', '骨芯颅印']
];
function checkDrawing(name, slot, fire, installed, scale) {
    const {unit, skin, parts, props, sync, shoot} = setup(name, slot, installed, fire, scale);
    const initial = vertices;
    sync();
    assert.equal(vertices, initial, 'unchanged equipment must not redraw');
    if (installed.includes('加长弹匣') && name !== 'Mossberg500') assert.equal(parts.modExtra._parent, parts.mag);
    if (installed.includes('M203榴弹发射器')) assert(parts.grip && parts.modLayer.lower && skin.手电口.__gunAtlasOutlet);
    if (installed.includes('镭射瞄准具')) assert.equal(skin.激光发射器.出光位置._parent, skin.激光发射器);
    assert.equal(shell.locateSkin(unit, props, null), skin);
    assert.equal(shell.locateSkin(unit, {}, unit.man.__gunPoseToken[slot]), skin);
    assert.equal(shell.locateSkin(unit, {}, null), null);
    if (slot === '手枪2') assert.equal(shell.locateSkin(unit, unit.man.子弹属性, null), null);

    const before = nativeCalls.length;
    const pooled = shell.activeShells.length;
    shoot({noShell: true});
    shoot({子弹种类: '未配置弹壳'});
    assert.equal(pending.length, 0);
    assert.equal(nativeCalls.length, before);
    assert.equal(shell.activeShells.length, pooled);
    shoot();
    const port = atlas.dressups[parts.profile.dressupId].anchors.ejectionPort;
    if (name === 'Mossberg500') {
        assert.equal(nativeCalls.length, before);
        skin._x += 10; // sample the live position on the pump peak
        flushPump();
    }
    const expectedX = skin._x + port.x * scale / 100;
    const expectedY = skin._y + port.y;
    if (name === 'P90') {
        assert.equal(nativeCalls.length, before);
        assert.equal(shell.activeShells.length, pooled + 1);
        const casing = shell.activeShells.at(-1);
        assert(casing.垂直速度 > 0);
        assert.equal(casing._x, expectedX);
        assert.equal(casing._y, expectedY);
    } else {
        assert.equal(nativeCalls.length, before + 1);
        assert.deepEqual(nativeCalls.at(-1), ['标准壳', expectedX, expectedY, 100, 1, expectedY + 100]);
    }
    mods.release(skin);
    assert(!skin.手电口.__gunAtlasOutlet && !skin.激光发射器.__gunAtlasOutlet);
    assert.equal(parts.modOwner, null);
}

let samples = 0;
for (const name of ['M4A1', 'AK47', 'Glock 18', 'P90', 'Mossberg500', 'M249']) {
    const handgun = atlas.itemsIndex[name].baseDressup.startsWith('枪-手枪-');
    for (const fire of name === 'M4A1' ? [false, true] : [false]) {
        for (const slot of handgun ? ['手枪', '手枪2'] : ['长枪']) {
            for (const installed of drawingCases) {
                checkDrawing(name, slot, fire, installed, samples % 2 ? 80 : -80);
                samples++;
            }
        }
    }
}
// Legacy shot/skill with no skin. Preserve the XML offset and vertical count.
shell.launchShell({子弹种类: '普通', flags: 128, 霰弹值: 4}, 500, 100, -100, false, {man: {}}, {}, null);
assert.deepEqual(nativeCalls.at(-1), ['标准壳', 560, 100, -100, 4, 200]);
assert.equal(samples, 60);
assert.equal(pending.length, 0);
console.log(JSON.stringify({scope: 'source-mock', samples, vertices, nativeCalls: nativeCalls.length,
    p90Downward: shell.activeShells.length, result: 'PASS'}));
