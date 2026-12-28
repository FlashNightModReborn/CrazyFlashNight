'use strict';
// node tools/gun-performance/test-mods.cjs
// The six-gun pilot and the 32 R3 profiles use their production static
// methods with drawing and shell sinks. It cannot test Flash load order, asset
// linkage, pixels, actual AVM1 timing, or whether a loadout can be installed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const atlas = require('../../data/gun-atlas/atlas.v1.json');
const batch = require('./batch32.json');
const scripts = path.resolve(__dirname, '../../scripts');
const arki = path.join(scripts, '类定义/org/flashNight/arki');

// This small reader only handles the syntax used by the static classes below.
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
        this.depth = this._x = this._y = this._rotation = 0;
        this.minX = Infinity;
        this.maxX = -Infinity;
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
        this.minX = Math.min(this.minX, x);
        this.maxX = Math.max(this.maxX, x);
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
const {GunModSockets:sockets, GunAtlasPilot:pilot} = require('./test-visual-fixture.cjs').loadVisuals();
const mods = new Function('BaseItem', 'ModRegistry','GunModSockets',source('GunAtlasMods') + '\nreturn {sync, release, follow};')(
    {readInstalledMods: Object.values}, registry, sockets);
for (const wave of batch.waves) assert.equal(wave.length, 8);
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

// A placement may arrive before the final registry entry. Do not redraw
// known geometry every frame while a missing mod is still unresolved.
{
    const known=records['透镜'];
    delete records['透镜'];
    try {
        const f=setup('M4A1','长枪',['透镜','加长弹匣']);
        const base=f.parts.modLayer;
        assert(base && !base.sight && f.parts.modExtra);
        const count=vertices;
        f.sync();
        assert.equal(f.parts.modLayer,base);
        assert.equal(vertices,count,'unknown mod cannot schedule a full rebuild');
        records['透镜']=known;
        f.sync();
        assert(f.parts.modLayer.sight && !base._parent && !f.parts.unresolvedMods);
        const loaded=f.parts.modLayer;
        f.sync();
        assert.equal(f.parts.modLayer,loaded);
    } finally { records['透镜']=known; }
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
// Every R3 profile uses its own calibrated contour, foot and local width.
// These checks exercise live rendering methods with both pistol slots; they
// do not grant the synthetic conflict cases any in-game installation rights.
const fixedGrips = new Set(['UMP', 'KRISS突击版', 'MK17', 'Mp5 pdw', 'TMP']);
const near = (v, expected) => assert(Math.abs(v-expected) < 1e-6, v + ' vs ' + expected);
// The lens stays on the fixed front shoe. Only the extension travels with the cassette.
for (const [item, slot] of [['OPDW17EXS','手枪'],['OPDW17EXS','手枪2'],['OPDW17EXL','长枪']]) {
    for (const model of ['透镜','小型液晶屏','突击型光学瞄具']) {
        const {parts,skin} = setup(item,slot,[model,'加长弹匣']);
        const sight = parts.modLayer.sight;
        assert.equal(sight._parent._parent,parts.root,item+' fixed sight');
        assert.equal(parts.modExtra._parent,parts.mag,item+' magazine extension');
        const pose=[sight._x,sight._y,sight._xscale];
        parts.mag._x-=29;
        parts.mag._y-=37;
        parts.mag._rotation=16;
        parts.mag._visible=false;
        mods.follow(parts);
        assert.deepEqual([sight._x,sight._y,sight._xscale],pose,item+' sight during release');
        assert.equal(sight._parent._parent,parts.root);
        mods.release(skin);
        assert(!sight._parent._parent);
    }
}
{
    const name=atlas.dressups['枪-长枪-MP40BLACK'].identity.primaryItem;
    const {parts}=setup(name,'长枪',['战术导轨','战术握把']);
    near(parts.modLayer.lower._y,parts.profile.anchors.modSockets.underbarrelRail.mountPoint.y+1);
    for (const model of ['M203榴弹发射器','下挂霰弹枪','下挂冲锋枪']) {
        const attach=setup(name,'长枪',['战术导轨',model]).parts;
        assert(attach.modLayer.lower._y<parts.modLayer.lower._y,model+' mounted at barrel height');
        const palm=attach.profile.anchors.hands.offHandSupport;
        near(attach.grip.x,palm.x);
        near(attach.grip.y,palm.y);
        assert(attach.grip.x<attach.profile.anchors.magazine.topSeat.x,model+' support behind magazine');
    }
}
function checkGrip(parts, support) {
    assert(parts.grip);
    near(parts.grip.x, support.x);
    near(parts.grip.y, support.y);
    assert(!parts.modLayer?.lower?._parent, 'must not stack a second grip or launcher');
}
function checkProfile(id, slot, spec) {
    const entry = atlas.dressups[id];
    const name = entry.identity.primaryItem;
    const profile = pilot.get(id);
    const {anchors, extensionHalfWidth, mechanism} = profile;
    const {modSockets, hands, magazine} = anchors;
    const authored = fixedGrips.has(name);
    assert.equal(profile.dressupId, id);
    assert.equal(profile.mechanism, spec.mechanism);
    assert.equal(mechanism === 'grip', entry.classification.feedMechanism === 'detachable_pistol_grip_mag');
    assert.equal(hands.offHandSupport.role === 'foregrip', authored);
    assert.equal(extensionHalfWidth, spec.extensionHalfWidth);
    assert(extensionHalfWidth >= 6 && extensionHalfWidth <= 18);
    assert.equal(spec.sampleMods.length, 1);
    assert(spec.sampleMods.length <= entry.gameplayFlags.effectiveModslot);
    const example = spec.sampleMods[0];
    const kind = records[example].tagValue;
    const f = setup(name, slot, spec.sampleMods, false, slot === '手枪2' ? -80 : 80);
    const {parts, skin, unit, props, installed, sync, shoot} = f;
    assert.equal(parts.profile, profile);
    assert.equal(parts.modOwner, unit[slot]);
    assert.equal(parts.modSlot, slot);
    if (authored) checkGrip(parts, hands.offHandSupport);
    const main = parts.modLayer;
    const previous = vertices;
    sync();
    assert.equal(parts.modLayer, main);
    assert.equal(vertices, previous);
    const before = nativeCalls.length;
    assert.equal(shell.locateSkin(unit, props, null), skin);
    shoot();
    assert.equal(nativeCalls.length, before + 1);
    near(nativeCalls.at(-1)[1], skin._x + anchors.ejectionPort.x * skin._xscale / 100);
    near(nativeCalls.at(-1)[2], skin._y + anchors.ejectionPort.y);
    switch (kind) {
        case '枪口': {
            const device = main.muzzleDevice;
            assert(device && modSockets.muzzleDevice.supported && !modSockets.muzzleDevice.builtInSuppressor);
            near(device._x, anchors.muzzle.visualTip.x);
            near(device._y, anchors.muzzle.visualTip.y);
            near(device._rotation, modSockets.muzzleDevice.angleDeg);
            if (example === '霰弹枪口收束器') assert.equal(entry.identity.weaponType, '霰弹枪');
            break;
        }
        case '侧导轨': {
            assert(entry.gameplayFlags.inherentTags.includes('侧导轨挂点'));
            const laser = example === '镭射瞄准具';
            const pin = laser ? skin.激光发射器 : skin.手电口;
            const lamp = main.illuminator;
            assert(pin.__gunAtlasOutlet && lamp && modSockets.sideRail.supported);
            near(lamp._x, modSockets.sideRail.mountPoint.x);
            near(lamp._y, modSockets.sideRail.mountPoint.y);
            near(Math.hypot(pin._x-lamp._x,pin._y-lamp._y), laser ? 16 : 20);
            if (laser) assert.equal(pin.出光位置._parent, pin);
            break;
        }
        case '下导轨':
            assert.equal(example, '战术握把');
            assert(entry.gameplayFlags.inherentTags.includes('下导轨挂点') && !authored);
            assert(main.lower && parts.grip);
            near(parts.grip.x, main.lower._x-2);
            near(parts.grip.y, main.lower._y+22);
            break;
        case '弹匣':
            assert.equal(parts.modExtra._parent, parts.mag);
            break;
        default: assert.fail('missing check for ' + example);
    }
    // Switch the mod without reallocating the item or replacing its array.
    // The magazine is in flight, so a rebind cannot use its live pose as pivot.
    installed.length = 0;
    sync();
    if (authored) checkGrip(parts, hands.offHandSupport);
    else assert.equal(parts.grip, null);
    assert(!skin.手电口._parent && !skin.激光发射器._parent);
    near(parts.mag._x, magazine.topSeat.x);
    near(parts.mag._y, magazine.topSeat.y);
    parts.mag._x += 13;
    parts.mag._y += 47;
    parts.mag._rotation = 24;
    installed.push('加长弹匣');
    sync();
    const extension = parts.modExtra;
    const socket = modSockets.magExtension;
    assert.equal(extension._parent, parts.mag);
    near(extension._x + magazine.topSeat.x, socket.mountPoint.x);
    near(extension._y + magazine.topSeat.y, socket.mountPoint.y);
    near(extension._rotation, socket.extendDirDeg-90);
    near(extension.minX, -extensionHalfWidth-1);
    near(extension.maxX,  extensionHalfWidth+1);
    // Stress the visual fallback even when normal install rules would reject it.
    installed[0] = 'KM型消声器';
    sync();
    assert(!extension._parent);
    const muzzle = modSockets.muzzleDevice;
    const device = parts.modLayer.muzzleDevice;
    assert.equal(Boolean(device), muzzle.supported && !muzzle.builtInSuppressor);
    if (device && mechanism === 'grip') assert(device._xscale < 100);
    if (authored) {
        for (const lower of ['战术握把', 'M203榴弹发射器']) {
            installed.splice(0, installed.length, '战术鱼骨零件', lower);
            sync();
            checkGrip(parts, hands.offHandSupport);
        }
    }
    installed.splice(0, installed.length, '透镜');
    sync();
    if (name === 'WaltherP99C') {
        assert.equal(parts.modCover._parent, parts.bolt);
        near(parts.modCover._x + anchors.chargingHandle.x, 0);
        near(parts.modCover._y + anchors.chargingHandle.y, 0);
        assert.equal(parts.modCover.sight._xscale, 72);
    } else if (modSockets.opticRail.builtInOptic) {
        assert(!parts.modLayer.sight);
    }
    const movingSight = parts.modCover;
    mods.release(skin);
    assert(!movingSight?._parent);
    assert.equal(parts.modOwner, null);
    assert.equal(parts.grip, null);
    assert.deepEqual(unit[slot].value.mods, ['透镜'], 'visual release must not edit installation');
}
const waveIds = batch.waves.flat();
assert.equal(new Set(waveIds).size, 32);
assert.equal(batch.waves.length, 4);
let waveSlots = 0;
for (const id of waveIds) {
    const slot = atlas.dressups[id].identity.slotUse;
    for (const hand of slot === '手枪' ? [slot, '手枪2'] : [slot]) {
        checkProfile(id, hand, batch.profiles[id]);
        waveSlots++;
    }
}
assert.equal(waveSlots, 40);
assert.equal(pending.length, 0);
console.log(JSON.stringify({scope: 'source-mock', samples, waveProfiles: waveIds.length, waveSlots, vertices, nativeCalls: nativeCalls.length,
    p90Downward: shell.activeShells.length, result: 'PASS'}));
