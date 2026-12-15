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

    assert.equal(manifest.schema, 'cf7.transition-cinema.v1');
    assert.equal(manifest.version, 1);
    assert.equal(manifest.bgCount, 25);
    assert.equal(manifest.portraitCount, 86);

    const bgEntries = Object.entries(manifest.backgrounds || {});
    assert.equal(bgEntries.length, 25, 'Expected exactly 25 background entries');
    const sectorEntries = Object.entries(manifest.sectors || {});
    assert.equal(sectorEntries.length, 10, 'Expected exactly 10 sectors');
    const portraitList = Object.entries(manifest.portraits || {});
    assert.equal(portraitList.length, 86, 'Expected exactly 86 portrait entries');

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
    }

    for (const [secId, sec] of sectorEntries) {
        assert.ok(Array.isArray(sec.backgrounds) && sec.backgrounds.length > 0, `Sector ${secId} has no backgrounds`);
        for (const bgId of sec.backgrounds) {
            assert.ok(Object.hasOwn(manifest.backgrounds, bgId), `Sector ${secId}: unknown bg ${bgId}`);
            assert.equal(manifest.backgrounds[bgId].sector, secId, `Sector ${secId}: bg ${bgId} backlink mismatch`);
        }
        for (const gk of (sec.guestPool || [])) {
            assert.ok(Object.hasOwn(manifest.portraits, gk), `Sector ${secId}: guestPool missing portrait ${gk}`);
        }
        const totalAvailableForSector = sectorPortraitCount[secId] + (sec.guestPool ? sec.guestPool.length : 0);
        assert.ok(totalAvailableForSector > 0, `Sector ${secId} has zero primary and guest portraits`);
    }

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
        `Transition cinema assets OK: ${bgEntries.length} backgrounds (${(actualTotalBytes / 1024 / 1024).toFixed(2)} MiB / ${(manifest.budgetBytes / 1024 / 1024).toFixed(2)} MiB), ` +
        `${portraitList.length} portraits, ${sectorEntries.length} sectors, ${catalogIds.length} catalog routes.`
    );
}

main();
