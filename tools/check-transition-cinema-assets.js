#!/usr/bin/env node
'use strict';

const assert = require('assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'launcher/web');
const CINEMA_DIR = path.join(WEB, 'assets/transition-cinema');
const MANIFEST_PATH = path.join(CINEMA_DIR, 'manifest.json');
const PORTRAITS_MANIFEST_PATH = path.join(WEB, 'assets/dialogue-portraits/manifest.json');
const CATALOG_PATH = path.join(WEB, 'generated/scene-transition-catalog.js');

const EXPECTED_EXCLUDED = new Set([
    '武装JK', '女仆（白）', '女仆（黑）', '杰克霜精', '齐天大圣', '迷之盔甲君',
    '虎妙', '人修罗', '文天', '尾上世莉架', '诺艾尔', '歌留多',
    '阿卡', '清水结衣',
    '武器订购系统',
    '舞女',
    '∞天ㄙ★使的剪∞',
    'surveyor', 'gazer', 'Itinerant', 'director',
    'Badman', '前台', 'Lab Guard', 'The Hanged Man', 'The Scientist',
    'Scout', '侦察队队长', 'The Boss', 'The Worker', 'The Steel',
    'Bard',
    '假肢仙人', 'Bat', 'soldier',
    'researcher', '吸特乐', '调酒师',
    '黑仔',
    'Arius型', 'The Robot Girl', 'The Servent', '叉仔', '排骨', '阿波',
    'The Serpent',
    '冷兵器商人', 'Tomboy', '厨师',
    '小F', '酒保', '黑铁会外交部长',
    '室友-男', '室友-女', '理科教授', '文科老师', '体育老师',
    '剑道社长', '教导主任', 'Vanshuther', '程铮', '冯佑权'
]);

function readWebpDimensions(buf, relFile) {
    assert.ok(buf.length >= 30, `${relFile}: file too small for WebP`);
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${relFile}: missing RIFF header`);
    assert.equal(buf.toString('ascii', 8, 12), 'WEBP', `${relFile}: missing WEBP signature`);
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
    }
    if (chunk === 'VP8 ') {
        assert.equal(buf[23], 0x9d, `${relFile}: invalid VP8 keyframe byte 0`);
        assert.equal(buf[24], 0x01, `${relFile}: invalid VP8 keyframe byte 1`);
        assert.equal(buf[25], 0x2a, `${relFile}: invalid VP8 keyframe byte 2`);
        return {
            width: buf.readUInt16LE(26) & 0x3fff,
            height: buf.readUInt16LE(28) & 0x3fff
        };
    }
    if (chunk === 'VP8L') {
        assert.equal(buf[20], 0x2f, `${relFile}: invalid VP8L signature`);
        const bits = buf.readUInt32LE(21);
        return {
            width: (bits & 0x3fff) + 1,
            height: ((bits >> 14) & 0x3fff) + 1
        };
    }
    throw new Error(`${relFile}: unsupported WebP chunk ${chunk}`);
}

function loadCatalogIds() {
    const src = fs.readFileSync(CATALOG_PATH, 'utf8');
    const vm = require('vm');
    const ctx = {};
    vm.runInNewContext(src + '\nthis.__catalog = SceneTransitionCatalog;', ctx);
    return Object.keys(ctx.__catalog);
}

function main() {
    assert.ok(fs.existsSync(MANIFEST_PATH), 'Missing manifest: ' + MANIFEST_PATH);
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const portraitsDoc = JSON.parse(fs.readFileSync(PORTRAITS_MANIFEST_PATH, 'utf8'));
    const portraitEntries = portraitsDoc.entries || {};

    assert.equal(manifest.schema, 'cf7.transition-cinema.v2');
    assert.equal(manifest.version, 2);
    assert.equal(manifest.bgCount, 34);
    assert.equal(manifest.portraitCount, 24);
    assert.equal(EXPECTED_EXCLUDED.size, 62);

    const excludedList = manifest.excludedPortraits || [];
    assert.deepEqual(new Set(excludedList), EXPECTED_EXCLUDED, 'excludedPortraits must match exact 62-NPC exclusion list');

    const bgEntries = Object.entries(manifest.backgrounds || {});
    assert.equal(bgEntries.length, 34, 'Expected exactly 34 background entries');
    const sectorEntries = Object.entries(manifest.sectors || {});
    assert.equal(sectorEntries.length, 11, 'Expected exactly 11 sectors');
    const portraitList = Object.entries(manifest.portraits || {});
    assert.equal(portraitList.length, 24, 'Expected exactly 24 portrait entries');

    let actualTotalBytes = 0;
    const diskBgFiles = fs.readdirSync(path.join(CINEMA_DIR, 'bg')).filter(f => !f.startsWith('.')).sort();
    const manifestBgFiles = [];

    for (const [bgId, bg] of bgEntries) {
        assert.ok(typeof bg.title === 'string' && bg.title.length > 0, `${bgId}: empty title`);
        assert.ok(!/[A-Za-z]{3,}/.test(bg.title), `${bgId}: title must stay clean Chinese without English kicker: ${bg.title}`);
        assert.ok(Object.hasOwn(manifest.sectors, bg.sector), `${bgId}: unknown sector ${bg.sector}`);
        assert.equal(bg.file, `bg/${bgId}.webp`, `${bgId}: unexpected file path ${bg.file}`);
        manifestBgFiles.push(`${bgId}.webp`);

        const absFile = path.join(CINEMA_DIR, bg.file);
        assert.ok(fs.existsSync(absFile), `Missing bg WebP: ${absFile}`);
        const bytes = fs.readFileSync(absFile);
        const sha = crypto.createHash('sha256').update(bytes).digest('hex');
        const dims = readWebpDimensions(bytes, bg.file);

        assert.equal(dims.width, 1280, `${bgId}: width mismatch`);
        assert.equal(dims.height, 720, `${bgId}: height mismatch`);
        assert.equal(bg.width, 1280, `${bgId}: manifest width mismatch`);
        assert.equal(bg.height, 720, `${bgId}: manifest height mismatch`);
        assert.equal(bytes.length, bg.bytes, `${bgId}: bytes mismatch`);
        assert.equal(sha, bg.sha256, `${bgId}: sha256 mismatch`);
        actualTotalBytes += bytes.length;
    }

    manifestBgFiles.sort();
    assert.deepEqual(diskBgFiles, manifestBgFiles, 'Unreferenced or missing files in assets/transition-cinema/bg');
    assert.equal(actualTotalBytes, manifest.totalBgBytes, 'totalBgBytes mismatch');
    assert.ok(actualTotalBytes <= manifest.budgetBytes, `totalBgBytes ${actualTotalBytes} exceeds budgetBytes ${manifest.budgetBytes}`);

    const sectorPortraitCount = {};
    for (const secId of Object.keys(manifest.sectors)) sectorPortraitCount[secId] = 0;

    for (const [portraitKey, p] of portraitList) {
        assert.equal(EXPECTED_EXCLUDED.has(portraitKey), false, `${portraitKey}: excluded portrait must not exist in portraits`);
        assert.ok(Object.hasOwn(manifest.sectors, p.sector), `${portraitKey}: unknown sector ${p.sector}`);
        sectorPortraitCount[p.sector]++;

        assert.ok(p.uri && p.uri.startsWith('assets/dialogue-portraits/'), `${portraitKey}: invalid portrait URI ${p.uri}`);
        const relUnderDP = p.uri.slice('assets/dialogue-portraits/'.length);
        const absPortrait = path.join(WEB, p.uri);
        assert.ok(fs.existsSync(absPortrait), `${portraitKey}: missing portrait file ${absPortrait}`);

        const dpEntry = portraitEntries[portraitKey];
        assert.ok(dpEntry && dpEntry.expressions, `${portraitKey}: missing in dialogue-portraits/manifest.json`);
        const expr = dpEntry.expressions[dpEntry.defaultExpression] || Object.values(dpEntry.expressions)[0];
        assert.equal(relUnderDP, expr.uri, `${portraitKey}: URI mismatch vs dialogue-portraits/manifest.json`);

        assert.ok(p.crop && p.crop.w > 0 && p.crop.h > 0, `${portraitKey}: invalid crop`);
        assert.ok(p.layout && Number.isFinite(p.layout.targetHeight) && Number.isFinite(p.layout.right), `${portraitKey}: invalid layout`);
        assert.ok(Array.isArray(p.preferredBackgrounds) && p.preferredBackgrounds.length > 0, `${portraitKey}: missing preferredBackgrounds`);
        for (const bgId of p.preferredBackgrounds) {
            assert.ok(Object.hasOwn(manifest.backgrounds, bgId), `${portraitKey}: unknown preferredBackground ${bgId}`);
        }

        const enc = p.encounter;
        assert.ok(enc && typeof enc === 'object', `${portraitKey}: missing encounter metadata`);
        assert.ok(['always', 'hide', 'silhouette'].includes(enc.beforeMode), `${portraitKey}: invalid beforeMode ${enc.beforeMode}`);
        const hasMinMain = typeof enc.minMain === 'number' && Number.isInteger(enc.minMain) && enc.minMain >= 0;
        const hasMinChains = enc.minChains && typeof enc.minChains === 'object' && Object.keys(enc.minChains).length > 0;
        const hasAnyChains = enc.anyChains && typeof enc.anyChains === 'object' && Object.keys(enc.anyChains).length > 0;
        assert.ok(hasMinMain || hasMinChains || hasAnyChains, `${portraitKey}: encounter requires minMain, minChains, or anyChains`);
        if (enc.anyDefeated !== undefined) {
            assert.ok(Array.isArray(enc.anyDefeated) && enc.anyDefeated.length > 0, `${portraitKey}: encounter.anyDefeated must be a non-empty array when present`);
            for (const unitKey of enc.anyDefeated) {
                assert.ok(typeof unitKey === 'string' && unitKey.trim().length > 0, `${portraitKey}: invalid anyDefeated key ${unitKey}`);
            }
        }
        assert.ok(typeof enc.source === 'string' && enc.source.trim().length > 0, `${portraitKey}: missing encounter.source`);
    }

    for (const combatPortrait of ['Singer', 'Guitar', 'Keyboard', '牛仔', '翅虎', '火凤', '黑龙', '黑铁', 'general', '忍者BOSS', '前治安官']) {
        const enc = manifest.portraits[combatPortrait] && manifest.portraits[combatPortrait].encounter;
        assert.ok(enc && Array.isArray(enc.anyDefeated) && enc.anyDefeated.length > 0, `${combatPortrait}: expected non-empty encounter.anyDefeated backup unlock`);
    }

    let activeBgCount = 0;
    for (const [secId, sec] of sectorEntries) {
        assert.ok(Array.isArray(sec.backgrounds) && sec.backgrounds.length > 0, `Sector ${secId} has no backgrounds`);
        let secActiveBgCount = 0;
        for (const bgId of sec.backgrounds) {
            assert.ok(Object.hasOwn(manifest.backgrounds, bgId), `Sector ${secId}: unknown bg ${bgId}`);
            assert.equal(manifest.backgrounds[bgId].sector, secId, `Sector ${secId}: bg ${bgId} backlink mismatch`);
            if (manifest.backgrounds[bgId].disabled !== true) {
                secActiveBgCount++;
                activeBgCount++;
            }
        }
        for (const gk of (sec.guestPool || [])) {
            assert.equal(EXPECTED_EXCLUDED.has(gk), false, `Sector ${secId}: guestPool contains excluded portrait ${gk}`);
            assert.ok(Object.hasOwn(manifest.portraits, gk), `Sector ${secId}: guestPool missing portrait ${gk}`);
            if (secId !== 'a_corps') {
                assert.notEqual(manifest.portraits[gk].sector, 'a_corps', `Sector ${secId}: guestPool must not contain a_corps portrait ${gk}`);
            }
        }
        const totalAvailableForSector = sectorPortraitCount[secId] + (sec.guestPool ? sec.guestPool.length : 0);
        if (sec.disabled === true) {
            assert.equal(secActiveBgCount, 0, `Disabled sector ${secId} must mark all its backgrounds disabled`);
        } else {
            assert.ok(secActiveBgCount > 0, `Active sector ${secId} has no enabled backgrounds`);
            assert.ok(totalAvailableForSector > 0, `Sector ${secId} has zero primary and guest portraits`);
        }
    }
    assert.equal(activeBgCount, 34, 'Expected all 34 cinema backgrounds to be enabled');
    assert.notEqual(manifest.sectors.university.disabled, true, 'university sector must be enabled');
    assert.notEqual(manifest.backgrounds.university_campus.disabled, true, 'university_campus background must be enabled');
    assert.equal(manifest.portraits['学生妹'].sector, 'university', '学生妹 must belong to university sector');
    assert.equal(manifest.portraits['前治安官'].sector, 'wasteland_outbreak', '前治安官 must belong to wasteland_outbreak sector');
    assert.equal(manifest.portraits['丽丽丝'].sector, 'a_corps', '丽丽丝 must belong to a_corps sector');
    assert.equal(manifest.portraits['格格巫'].sector, 'a_corps', '格格巫 must belong to a_corps sector');
    assert.equal(manifest.backgrounds.commune_fort.sector, 'commune', 'commune_fort must belong to commune sector');
    assert.equal(manifest.portraits['幸存老兵'].sector, 'commune', '幸存老兵 must belong to commune sector');
    assert.ok(manifest.portraits['幸存老兵'].preferredBackgrounds.includes('commune_fort'), '幸存老兵 must prefer commune_fort');
    assert.equal((manifest.sectors.commune.guestPool || []).includes('general'), false, 'commune sector must not include general');
    assert.equal((manifest.sectors.desert_polities.guestPool || []).includes('general'), false, 'desert_polities sector must not include general');

    const catalogIds = loadCatalogIds();
    const routes = manifest.imageIdRoutes || {};
    for (const id of catalogIds) {
        assert.ok(Object.hasOwn(routes, id), `imageIdRoutes missing SceneTransitionCatalog key: ${id}`);
        const route = routes[id];
        if (route.mode === 'sector') {
            assert.ok(Object.hasOwn(manifest.sectors, route.sector), `Route ${id}: unknown sector ${route.sector}`);
        } else if (route.mode === 'character') {
            assert.ok(Object.hasOwn(manifest.portraits, route.portraitKey), `Route ${id}: unknown portrait ${route.portraitKey}`);
            assert.ok(Object.hasOwn(manifest.sectors, route.sector), `Route ${id}: unknown sector ${route.sector}`);
        } else {
            assert.equal(route.mode, 'all', `Route ${id}: invalid mode ${route.mode}`);
        }
    }

    console.log(
        `Transition cinema assets OK: v${manifest.version} (${manifest.schema}), ${bgEntries.length} backgrounds ` +
        `(${(actualTotalBytes / 1024 / 1024).toFixed(2)} MiB / ${(manifest.budgetBytes / 1024 / 1024).toFixed(2)} MiB), ` +
        `${portraitList.length} portraits (${excludedList.length} excluded), ${sectorEntries.length} sectors, ${catalogIds.length} catalog routes.`
    );
}

main();
