#!/usr/bin/env node
'use strict';

/**
 * 离线生成并审计敌方全身静帧资源（launcher/web/assets/enemy-fullbody/）。
 *
 * 数据真源（只读）：
 *   - launcher/web/assets/enemy-portraits/manifest.json（带原始全角色 SVG 的已审条目 + aliases）
 *   - tools/enemy-fullbody-sources/sources.json（Flash 原生采集的高清补充全身 PNG 真源）
 *   - data/units/units.json（仅读取 spritename -> height 作为参考身高元数据）
 *
 * 用法：
 *   node tools/bake-enemy-fullbody.js          # 使用 headless Edge + Python PIL 全量重烘并写 manifest
 *   node tools/bake-enemy-fullbody.js --check  # 纯 Node 校验 manifest / SHA / PNG IHDR / 孤儿文件 / 体积预算
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB_ROOT = path.join(ROOT, 'launcher', 'web');
const PORTRAIT_MANIFEST_PATH = path.join(WEB_ROOT, 'assets', 'enemy-portraits', 'manifest.json');
const SUPPLEMENT_MANIFEST_PATH = path.join(ROOT, 'tools', 'enemy-fullbody-sources', 'sources.json');
const DRESSUP_MANIFEST_PATH = path.join(WEB_ROOT, 'assets', 'dressup', 'manifest.json');
const UNITS_JSON_PATH = path.join(ROOT, 'data', 'units', 'units.json');
const OUTPUT_DIR = path.join(WEB_ROOT, 'assets', 'enemy-fullbody');
const SPRITES_DIR = path.join(OUTPUT_DIR, 'sprites');
const OUTPUT_MANIFEST_PATH = path.join(OUTPUT_DIR, 'manifest.json');
const PLAYWRIGHT_PATH = path.join(ROOT, 'launcher', 'perf', 'node_modules', 'playwright');

const SCHEMA = 'cf7.enemy-fullbody-manifest.v1';
const SUPPLEMENT_SCHEMA = 'cf7.enemy-fullbody-sources.v1';
const GENERATOR = 'tools/bake-enemy-fullbody.js';
const RENDER_LONG_EDGE = 640;
const PROTAGONIST_RENDER_SIZE = 768;
const MAX_DIMENSION = 384;
const MAX_SINGLE_BYTES = 280 * 1024;
const MAX_TOTAL_BYTES = 26 * 1024 * 1024;
const WORKER_COUNT = 4;

// data/units/units.json 中少数历史装备名与防具 XML / dressup manifest 存在别名/笔误差异，
// 在烘焙层做只读兼容映射，不改动 units.json 真源。
const UNIT_ITEM_ALIASES = {
    '远古诛神手套': '黄金骑士牙狼手套',
    'A兵团战术制式手套': 'A兵团制式战术手套',
    '三阶黑色皮手套': '黑色皮手套',
    '褐色圆头皮鞋': '棕色圆头皮鞋'
};

const WEB_MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg'
};

function sha256Hex(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function normalizedTextSha256(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    return crypto.createHash('sha256').update(Buffer.from(raw, 'utf8')).digest('hex').toUpperCase();
}

function findEdgeExecutable() {
    const candidates = [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        process.env.LOCALAPPDATA
            ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
            : null,
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ];
    return candidates.find(candidate => candidate && fs.existsSync(candidate)) || null;
}

function readUnitHeights() {
    const units = JSON.parse(fs.readFileSync(UNITS_JSON_PATH, 'utf8'));
    const bySprite = new Map();
    for (const unit of Array.isArray(units) ? units : []) {
        const ref = String(unit && unit.spritename || '').trim();
        const height = Number(unit && unit.height);
        if (!ref || !Number.isFinite(height) || height <= 0) continue;
        if (!bySprite.has(ref)) bySprite.set(ref, []);
        bySprite.get(ref).push(height);
    }
    const resolved = Object.create(null);
    for (const [ref, list] of bySprite.entries()) {
        list.sort((a, b) => a - b);
        resolved[ref] = Math.round(list[Math.floor(list.length / 2)]);
    }
    return resolved;
}

function collectSourceJobs() {
    const manifest = JSON.parse(fs.readFileSync(PORTRAIT_MANIFEST_PATH, 'utf8'));
    const heights = readUnitHeights();
    const entries = manifest.entries || {};
    const jobMap = new Map();
    for (const [portraitRef, entry] of Object.entries(entries)) {
        if (!entry || !entry.variants) continue;
        const variantKey = entry.defaultVariant || Object.keys(entry.variants)[0];
        const variant = entry.variants[variantKey];
        if (!variant || variant.status !== 'human_accepted' || !variant.subject) continue;
        const svgUrl = variant.subject.svg && variant.subject.svg.url;
        if (!svgUrl) continue;
        const svgPath = path.join(WEB_ROOT, ...svgUrl.replace(/^\/+/, '').split('/'));
        if (!fs.existsSync(svgPath)) continue;
        jobMap.set(portraitRef, {
            portraitRef,
            sourceKind: 'svg',
            svgUrl,
            svgPath,
            flipX: false,
            sourceSha256: normalizedTextSha256(svgPath),
            unitHeight: heights[portraitRef] || 175
        });
    }

    assert(fs.existsSync(SUPPLEMENT_MANIFEST_PATH),
        `Missing supplement manifest: ${path.relative(ROOT, SUPPLEMENT_MANIFEST_PATH)}`);
    const supplement = JSON.parse(fs.readFileSync(SUPPLEMENT_MANIFEST_PATH, 'utf8'));
    assert.strictEqual(supplement.schema, SUPPLEMENT_SCHEMA, `supplement schema mismatch: ${supplement.schema}`);
    const supplementManifestSha = normalizedTextSha256(SUPPLEMENT_MANIFEST_PATH);
    for (const item of Array.isArray(supplement.entries) ? supplement.entries : []) {
        const ref = String(item && item.portraitRef || '').trim();
        const relPng = String(item && item.png || '').trim();
        assert(ref && relPng && item.sha256, `invalid supplement entry: ${JSON.stringify(item)}`);
        const pngPath = path.join(ROOT, ...relPng.split('/'));
        assert(fs.existsSync(pngPath), `missing supplement PNG: ${relPng}`);
        const actualSha = sha256Hex(fs.readFileSync(pngPath));
        assert.strictEqual(actualSha, item.sha256, `supplement PNG sha256 mismatch for ${ref}`);
        if (jobMap.has(ref) && item.overridePortraitSvg !== true) {
            throw new Error(`Supplement entry ${ref} collides with portrait manifest without overridePortraitSvg=true`);
        }
        jobMap.set(ref, {
            portraitRef: ref,
            sourceKind: 'swf-png',
            pngPath,
            flipX: item.flipX === true,
            sourceSha256: actualSha,
            unitHeight: heights[ref] || 175
        });
    }

    const jobs = Array.from(jobMap.values());
    jobs.sort((a, b) => a.portraitRef.localeCompare(b.portraitRef, 'zh-CN'));

    const aliases = Object.create(null);
    const rawAliases = manifest.aliases || {};
    const jobRefs = new Set(jobs.map(item => item.portraitRef));
    for (const [aliasRef, aliasInfo] of Object.entries(rawAliases)) {
        const target = aliasInfo && aliasInfo.targetPortraitRef;
        if (target && jobRefs.has(target)) {
            aliases[aliasRef] = { targetPortraitRef: target };
        }
    }
    return { manifest, jobs, aliases, supplementManifestSha };
}

function collectProtagonistUnitJobs() {
    assert(fs.existsSync(DRESSUP_MANIFEST_PATH),
        `Missing dressup manifest: ${path.relative(ROOT, DRESSUP_MANIFEST_PATH)}`);
    const rawUnits = fs.readFileSync(UNITS_JSON_PATH, 'utf8').replace(/^\uFEFF/, '');
    const units = JSON.parse(rawUnits);
    const unitsSourceSha256 = normalizedTextSha256(UNITS_JSON_PATH);
    const dressupManifestSha256 = normalizedTextSha256(DRESSUP_MANIFEST_PATH);

    const stripEquip = (val) => {
        if (val === undefined || val === null) return '';
        const trimmed = String(val).trim();
        if (!trimmed) return '';
        const base = trimmed.split('#')[0].trim();
        if (!base) return '';
        return UNIT_ITEM_ALIASES[base] || base;
    };

    const slotPairs = [
        ['head', 'head'],
        ['body', 'body'],
        ['leg', 'leg'],
        ['hand', 'hand'],
        ['foot', 'foot'],
        ['neck', 'neck'],
        ['长枪', 'primary'],
        ['手枪', 'secondary'],
        ['手枪2', 'secondary2'],
        ['刀', 'melee'],
        ['手雷', 'grenade']
    ];

    const protagonistUnits = (Array.isArray(units) ? units : [])
        .filter(u => u && String(u.spritename || '').trim() === '主角-男' && String(u.key || '').trim())
        .sort((a, b) => String(a.key).trim().localeCompare(String(b.key).trim(), 'zh-CN'));

    const unitJobs = [];
    const uniqueMap = new Map();

    for (const unit of protagonistUnits) {
        const unitKey = String(unit.key).trim();
        const data = unit.data || {};
        const gender = data.gender === '女' ? '女' : '男';
        const face = String(data.face || '').trim() || (gender === '女' ? '女变装-基本脸型' : '男变装-基本脸型');
        const hair = String(data.hairstyle || '').trim();
        const equipment = Object.create(null);
        for (const [slotKey, dataKey] of slotPairs) {
            const mapped = stripEquip(data[dataKey]);
            if (mapped) equipment[slotKey] = mapped;
        }
        const merc = { gender, face, hair, equipment };
        const sourceDataSha256 = sha256Hex(Buffer.from(JSON.stringify(merc), 'utf8'));
        const heightNum = Number(unit.height);
        const unitHeight = (Number.isFinite(heightNum) && heightNum > 0) ? heightNum : 175;

        unitJobs.push({
            unitKey,
            portraitRef: '主角-男',
            unitHeight,
            sourceDataSha256,
            merc
        });
        if (!uniqueMap.has(sourceDataSha256)) {
            uniqueMap.set(sourceDataSha256, {
                sourceDataSha256,
                representativeKey: unitKey,
                merc
            });
        }
    }

    const uniqueRenderJobs = Array.from(uniqueMap.values());
    uniqueRenderJobs.sort((a, b) => a.representativeKey.localeCompare(b.representativeKey, 'zh-CN'));
    return { unitJobs, uniqueRenderJobs, unitsSourceSha256, dressupManifestSha256 };
}

function readPngDimensions(filePath) {
    const buffer = fs.readFileSync(filePath);
    if (buffer.length < 33 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        throw new Error(`Invalid PNG header: ${filePath}`);
    }
    const type = buffer.toString('ascii', 12, 16);
    if (type !== 'IHDR') {
        throw new Error(`Missing IHDR chunk: ${filePath}`);
    }
    return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
        bytes: buffer.length,
        sha256: sha256Hex(buffer)
    };
}

function validateManifestEntry(entry, label, expectedPortraitRef, referencedFiles, budgetStats) {
    assert(entry, `missing fullbody entry for ${label}`);
    assert.strictEqual(entry.portraitRef, expectedPortraitRef, `portraitRef mismatch for ${label}`);
    assert.strictEqual(entry.facing, 'right', `facing mismatch for ${label}`);
    assert(typeof entry.url === 'string' && entry.url.startsWith('assets/enemy-fullbody/sprites/'),
        `invalid url for ${label}: ${entry.url}`);
    assert(typeof entry.footAnchorX === 'number' && entry.footAnchorX >= 0 && entry.footAnchorX <= 1,
        `invalid footAnchorX for ${label}: ${entry.footAnchorX}`);
    assert.strictEqual(entry.footAnchorY, 1, `footAnchorY must be 1 for ${label}`);
    assert(typeof entry.nativeWidth === 'number' && Number.isFinite(entry.nativeWidth) && entry.nativeWidth > 0,
        `invalid nativeWidth for ${label}: ${entry.nativeWidth}`);
    assert(typeof entry.nativeHeight === 'number' && Number.isFinite(entry.nativeHeight) && entry.nativeHeight > 0,
        `invalid nativeHeight for ${label}: ${entry.nativeHeight}`);
    assert(typeof entry.inGameHeight === 'number' && Number.isFinite(entry.inGameHeight) && entry.inGameHeight > 0,
        `invalid inGameHeight for ${label}: ${entry.inGameHeight}`);

    const filePath = path.join(WEB_ROOT, ...entry.url.split('/'));
    assert(fs.existsSync(filePath), `missing PNG file: ${entry.url}`);
    const pngInfo = readPngDimensions(filePath);
    assert.strictEqual(pngInfo.width, entry.width, `width mismatch for ${label}`);
    assert.strictEqual(pngInfo.height, entry.height, `height mismatch for ${label}`);
    assert.strictEqual(pngInfo.bytes, entry.bytes, `bytes mismatch for ${label}`);
    assert.strictEqual(pngInfo.sha256, entry.sha256, `sha256 mismatch for ${label}`);
    assert(pngInfo.width >= 8 && pngInfo.height >= 8, `degenerate image size for ${label}`);
    assert(Math.max(pngInfo.width, pngInfo.height) <= MAX_DIMENSION,
        `image exceeds maxDimension ${MAX_DIMENSION}: ${label}`);
    assert(pngInfo.bytes <= MAX_SINGLE_BYTES,
        `single PNG exceeds ${MAX_SINGLE_BYTES} bytes: ${label} (${pngInfo.bytes})`);

    if (!referencedFiles.has(filePath)) {
        referencedFiles.add(filePath);
        budgetStats.totalBytes += pngInfo.bytes;
        if (pngInfo.bytes > budgetStats.maxSingleBytes) budgetStats.maxSingleBytes = pngInfo.bytes;
    }
}

function runCheck() {
    if (!fs.existsSync(OUTPUT_MANIFEST_PATH)) {
        throw new Error(`Missing manifest: ${path.relative(ROOT, OUTPUT_MANIFEST_PATH)}`);
    }
    const outManifest = JSON.parse(fs.readFileSync(OUTPUT_MANIFEST_PATH, 'utf8'));
    assert.strictEqual(outManifest.schema, SCHEMA, `schema mismatch: ${outManifest.schema}`);
    const expectedPortraitManifestSha = normalizedTextSha256(PORTRAIT_MANIFEST_PATH);
    assert.strictEqual(
        outManifest.sourceManifestSha256,
        expectedPortraitManifestSha,
        'sourceManifestSha256 mismatch with enemy-portraits/manifest.json'
    );

    const { jobs, aliases: expectedAliases, supplementManifestSha } = collectSourceJobs();
    assert.strictEqual(
        outManifest.supplementSourceManifestSha256,
        supplementManifestSha,
        'supplementSourceManifestSha256 mismatch with enemy-fullbody-sources/sources.json'
    );
    const { unitJobs, unitsSourceSha256, dressupManifestSha256 } = collectProtagonistUnitJobs();
    assert.strictEqual(
        outManifest.unitsSourceSha256,
        unitsSourceSha256,
        'unitsSourceSha256 mismatch with data/units/units.json'
    );
    assert.strictEqual(
        outManifest.dressupManifestSha256,
        dressupManifestSha256,
        'dressupManifestSha256 mismatch with dressup/manifest.json'
    );

    const entries = outManifest.entries || {};
    const unitEntries = outManifest.unitEntries || {};
    const outAliases = outManifest.aliases || {};

    assert.strictEqual(
        Object.keys(entries).length,
        jobs.length,
        `entryCount mismatch: expected ${jobs.length}, got ${Object.keys(entries).length}`
    );
    assert.strictEqual(
        Object.keys(unitEntries).length,
        unitJobs.length,
        `unitEntryCount mismatch: expected ${unitJobs.length}, got ${Object.keys(unitEntries).length}`
    );

    for (const aliasRef of Object.keys(expectedAliases)) {
        assert(outAliases[aliasRef], `missing alias: ${aliasRef}`);
        assert.strictEqual(
            outAliases[aliasRef].targetPortraitRef,
            expectedAliases[aliasRef].targetPortraitRef,
            `alias target mismatch for ${aliasRef}`
        );
    }

    for (const aliasRef of Object.keys(outAliases)) {
        const seen = new Set([aliasRef]);
        let current = outAliases[aliasRef].targetPortraitRef;
        while (outAliases[current]) {
            assert(!seen.has(current), `alias cycle at ${current}`);
            seen.add(current);
            current = outAliases[current].targetPortraitRef;
        }
        assert(entries[current], `alias ${aliasRef} points to missing entry ${current}`);
    }

    const referencedFiles = new Set();
    const budgetStats = { totalBytes: 0, maxSingleBytes: 0 };

    for (const job of jobs) {
        const entry = entries[job.portraitRef];
        validateManifestEntry(entry, job.portraitRef, job.portraitRef, referencedFiles, budgetStats);
        assert.strictEqual(entry.sourceSvgSha256, job.sourceSha256, `sourceSha256 stale for ${job.portraitRef}`);
        assert.strictEqual(entry.sourceKind, job.sourceKind, `sourceKind mismatch for ${job.portraitRef}`);
    }

    for (const ujob of unitJobs) {
        const uentry = unitEntries[ujob.unitKey];
        validateManifestEntry(uentry, ujob.unitKey, ujob.portraitRef, referencedFiles, budgetStats);
        assert.strictEqual(uentry.unitKey, ujob.unitKey, `unitKey mismatch for ${ujob.unitKey}`);
        assert.strictEqual(uentry.sourceKind, 'dressup-unit', `sourceKind mismatch for ${ujob.unitKey}`);
        assert.strictEqual(uentry.sourceDataSha256, ujob.sourceDataSha256, `sourceDataSha256 stale for ${ujob.unitKey}`);
    }

    assert(fs.existsSync(SPRITES_DIR), 'missing sprites directory');
    const diskFiles = fs.readdirSync(SPRITES_DIR).filter(name => !name.startsWith('.'));
    for (const fileName of diskFiles) {
        const fullPath = path.join(SPRITES_DIR, fileName);
        assert(referencedFiles.has(fullPath), `orphan file in sprites dir: ${fileName}`);
    }

    const { totalBytes, maxSingleBytes } = budgetStats;
    assert(totalBytes <= MAX_TOTAL_BYTES, `totalBytes ${totalBytes} exceeds budget ${MAX_TOTAL_BYTES}`);
    assert.strictEqual(outManifest.entryCount, jobs.length, 'manifest entryCount mismatch');
    assert.strictEqual(outManifest.unitEntryCount, unitJobs.length, 'manifest unitEntryCount mismatch');
    assert.strictEqual(outManifest.uniqueSpriteCount, referencedFiles.size, 'manifest uniqueSpriteCount mismatch');
    assert.strictEqual(outManifest.totalBytes, totalBytes, 'manifest totalBytes mismatch');
    assert(
        entries['敌人-boss大僵尸'] && entries['敌人-兽化僵尸1']
        && entries['敌人-boss大僵尸'].inGameHeight > entries['敌人-兽化僵尸1'].inGameHeight * 2.0,
        'inGameHeight sanity invariant failed: 敌人-boss大僵尸 must exceed 敌人-兽化僵尸1 by >2x'
    );

    console.log(JSON.stringify({
        status: 'check_passed',
        entryCount: jobs.length,
        unitEntryCount: unitJobs.length,
        aliasCount: Object.keys(outAliases).length,
        uniqueSpriteCount: referencedFiles.size,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        maxSingleKB: Number((maxSingleBytes / 1024).toFixed(1))
    }));
}

async function renderRawPngs(jobs, tempRawDir) {
    const records = new Array(jobs.length);
    const svgIndices = [];
    for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        if (job.sourceKind === 'swf-png') {
            records[i] = {
                index: i,
                portraitRef: job.portraitRef,
                unitHeight: job.unitHeight,
                sourceSha256: job.sourceSha256,
                sourceKind: 'swf-png',
                flipX: !!job.flipX,
                rawPngPath: job.pngPath
            };
        } else {
            svgIndices.push(i);
        }
    }
    if (svgIndices.length === 0) return records;

    if (!fs.existsSync(PLAYWRIGHT_PATH)) {
        throw new Error('Missing Playwright dependency at launcher/perf/node_modules/playwright');
    }
    const executablePath = findEdgeExecutable();
    if (!executablePath) {
        throw new Error('Microsoft Edge executable not found');
    }
    const { chromium } = require(PLAYWRIGHT_PATH);
    const browser = await chromium.launch({
        executablePath,
        headless: true,
        args: ['--disable-gpu', '--no-first-run', '--disable-extensions']
    });

    let cursor = 0;

    async function worker(workerId) {
        const context = await browser.newContext({
            viewport: { width: RENDER_LONG_EDGE + 64, height: RENDER_LONG_EDGE + 64 },
            deviceScaleFactor: 1
        });
        const page = await context.newPage();
        try {
            while (true) {
                const slot = cursor++;
                if (slot >= svgIndices.length) break;
                const index = svgIndices[slot];
                const job = jobs[index];
                const rawSvg = fs.readFileSync(job.svgPath, 'utf8');
                const html = '<!doctype html><html><head><meta charset="utf-8"><style>'
                    + 'html,body{margin:0;padding:0;background:transparent;overflow:hidden;}'
                    + 'svg{display:block;overflow:visible;}'
                    + '</style></head><body>'
                    + rawSvg
                    + '</body></html>';

                await page.setContent(html, { waitUntil: 'load' });
                const info = await page.evaluate(async (targetLongEdge) => {
                    const svg = document.querySelector('svg');
                    if (!svg) return { ok: false, reason: 'missing svg' };

                    // 剥离头像裁切遮罩，还原完整全身矢量范围（如 敌人-Codex黑仔 / 敌人-前治安官）
                    const cropClip = svg.querySelector('#approvedPortraitCrop');
                    if (cropClip) cropClip.remove();
                    for (const clipped of svg.querySelectorAll('[clip-path]')) {
                        if ((clipped.getAttribute('clip-path') || '').indexOf('#approvedPortraitCrop') >= 0) {
                            clipped.removeAttribute('clip-path');
                        }
                    }

                    // 剥离导致浏览器整组空白的无效 FFDec 滤镜（空 filter 或 divisor=0 / order 含 0 的 feConvolveMatrix）
                    const badFilterIds = new Set();
                    for (const filterNode of svg.querySelectorAll('filter[id]')) {
                        const fid = filterNode.getAttribute('id');
                        if (!fid) continue;
                        let isBlank = !filterNode.children || filterNode.children.length === 0;
                        if (!isBlank) {
                            for (const conv of filterNode.querySelectorAll('feConvolveMatrix')) {
                                const div = (conv.getAttribute('divisor') || '').trim();
                                const km = (conv.getAttribute('kernelMatrix') || '').trim();
                                const ord = (conv.getAttribute('order') || '').trim().split(/[\s,]+/);
                                if (div === '0' || div === '0.0' || !km || ord.indexOf('0') >= 0) {
                                    isBlank = true;
                                    break;
                                }
                            }
                        }
                        if (isBlank) {
                            badFilterIds.add(fid);
                            filterNode.remove();
                        }
                    }
                    if (badFilterIds.size > 0) {
                        for (const filtered of svg.querySelectorAll('[filter]')) {
                            const val = filtered.getAttribute('filter') || '';
                            for (const fid of badFilterIds) {
                                if (val.indexOf('#' + fid) >= 0) {
                                    filtered.removeAttribute('filter');
                                    break;
                                }
                            }
                        }
                    }

                    const ns = 'http://www.w3.org/2000/svg';
                    const root = document.createElementNS(ns, 'g');
                    root.setAttribute('id', '__fb_root');

                    const skipTags = new Set(['defs', 'style', 'title', 'desc', 'metadata']);
                    const children = Array.from(svg.childNodes);
                    for (const child of children) {
                        if (child.nodeType === 1 && !skipTags.has(child.tagName.toLowerCase())) {
                            root.appendChild(child);
                        }
                    }
                    svg.appendChild(root);

                    // 隐藏 Flash UI / 碰撞框 / 武器标点占位
                    const uiIds = [
                        'area', '人物文字信息', '头顶血槽', '血槽底', '血槽条',
                        '无敌标签', '攻击点', '兵器使用标签', '枪口位置',
                        '刀口位置1', '刀口位置2', '刀口位置3', '枪口'
                    ];
                    for (const uiId of uiIds) {
                        const nodes = svg.querySelectorAll('[id="' + uiId + '"]');
                        for (const node of nodes) node.style.display = 'none';
                    }

                    // 隐藏纯透明（fill-opacity="0" 且无可见描边）碰撞区域形状，防止撑大 getBBox
                    const shapes = svg.querySelectorAll('path,rect,circle,ellipse,polygon,polyline');
                    for (const sh of shapes) {
                        const fo = sh.getAttribute('fill-opacity');
                        const f = sh.getAttribute('fill');
                        const s = sh.getAttribute('stroke');
                        const so = sh.getAttribute('stroke-opacity');
                        const fillInvisible = (fo === '0' || fo === '0.0' || f === 'none');
                        const strokeInvisible = (!s || s === 'none' || so === '0' || so === '0.0');
                        if (fillInvisible && strokeInvisible && (!sh.closest || !sh.closest('clipPath, mask'))) {
                            sh.style.display = 'none';
                        }
                    }

                    // 等待内置 <image> data URI 解码完成
                    const imgs = Array.from(svg.querySelectorAll('image'));
                    await Promise.all(imgs.map(img => new Promise(resolve => {
                        const href = img.getAttribute('xlink:href') || img.getAttribute('href') || '';
                        if (!href) { resolve(); return; }
                        const probe = new Image();
                        probe.onload = () => resolve();
                        probe.onerror = () => resolve();
                        probe.src = href;
                    })));

                    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

                    let bbox = null;
                    try {
                        bbox = root.getBBox();
                    } catch (e) {
                        bbox = null;
                    }
                    if (!bbox || !isFinite(bbox.width) || !isFinite(bbox.height) || bbox.width <= 0.5 || bbox.height <= 0.5) {
                        const vbAttr = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
                        if (vbAttr.length === 4 && vbAttr[2] > 0 && vbAttr[3] > 0) {
                            bbox = { x: vbAttr[0], y: vbAttr[1], width: vbAttr[2], height: vbAttr[3] };
                        } else {
                            return { ok: false, reason: 'degenerate bbox' };
                        }
                    }

                    const padX = Math.max(8, bbox.width * 0.18);
                    const padY = Math.max(8, bbox.height * 0.18);
                    const vx = bbox.x - padX;
                    const vy = bbox.y - padY;
                    const vw = bbox.width + padX * 2;
                    const vh = bbox.height + padY * 2;

                    const scale = targetLongEdge / Math.max(vw, vh);
                    const pxW = Math.max(16, Math.round(vw * scale));
                    const pxH = Math.max(16, Math.round(vh * scale));

                    svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
                    svg.setAttribute('width', String(pxW));
                    svg.setAttribute('height', String(pxH));
                    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

                    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                    return { ok: true, pxW, pxH };
                }, RENDER_LONG_EDGE);

                if (!info || !info.ok) {
                    throw new Error(`Render failed for ${job.portraitRef}: ${info && info.reason}`);
                }

                const rawPngPath = path.join(tempRawDir, `${String(index).padStart(4, '0')}.png`);
                const svgLocator = page.locator('svg').first();
                await svgLocator.screenshot({ path: rawPngPath, omitBackground: true });
                records[index] = {
                    index,
                    portraitRef: job.portraitRef,
                    unitHeight: job.unitHeight,
                    sourceSha256: job.sourceSha256,
                    sourceKind: 'svg',
                    flipX: false,
                    rawPngPath
                };
            }
        } finally {
            await context.close();
        }
    }

    try {
        const workers = [];
        for (let w = 0; w < WORKER_COUNT; w++) workers.push(worker(w));
        await Promise.all(workers);
    } finally {
        await browser.close();
    }
    return records;
}

function startWebRootServer() {
    const webRootResolved = path.resolve(WEB_ROOT);
    const bakerHtml = '<!doctype html><html><head><meta charset="utf-8"></head><body>'
        + '<script src="/modules/asset-timeline.js"></script>'
        + '<script src="/modules/merc-data.js"></script>'
        + '<script src="/modules/dressup-doll-renderer.js"></script>'
        + '<script src="/modules/merc-portrait-renderer.js"></script>'
        + '</body></html>';

    const server = http.createServer((req, res) => {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
        if (reqPath === '/__protag_baker.html') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(bakerHtml);
            return;
        }
        const relPath = reqPath.replace(/^\/+/, '');
        const fullPath = path.resolve(webRootResolved, relPath);
        if (!fullPath.startsWith(webRootResolved + path.sep) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': WEB_MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(fullPath).pipe(res);
    });

    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, port: addr.port });
        });
    });
}

async function renderProtagonistPngs(uniqueRenderJobs, tempRawDir) {
    const renderedByHash = new Map();
    if (!uniqueRenderJobs.length) return renderedByHash;

    if (!fs.existsSync(PLAYWRIGHT_PATH)) {
        throw new Error('Missing Playwright dependency at launcher/perf/node_modules/playwright');
    }
    const executablePath = findEdgeExecutable();
    if (!executablePath) {
        throw new Error('Microsoft Edge executable not found');
    }

    const { server, port } = await startWebRootServer();
    const { chromium } = require(PLAYWRIGHT_PATH);
    let browser = null;
    try {
        browser = await chromium.launch({
            executablePath,
            headless: true,
            args: ['--disable-gpu', '--no-first-run', '--disable-extensions']
        });
        const context = await browser.newContext({
            viewport: { width: PROTAGONIST_RENDER_SIZE + 64, height: PROTAGONIST_RENDER_SIZE + 64 },
            deviceScaleFactor: 1
        });
        const page = await context.newPage();
        try {
            await page.goto(`http://127.0.0.1:${port}/__protag_baker.html`, { waitUntil: 'load' });
            await page.evaluate(() => window.MercPortraits.loadManifest());

            for (const job of uniqueRenderJobs) {
                const result = await page.evaluate(async ({ merc, size }) => {
                    const container = document.createElement('div');
                    const img = document.createElement('img');
                    container.appendChild(img);
                    document.body.appendChild(container);
                    try {
                        const res = await window.MercPortraits.mount(container, img, merc, {
                            variant: 'fullBody',
                            size,
                            zoom: 0.60,
                            margin: 16,
                            vAlign: 'center',
                            cropToAlpha: false
                        });
                        const dataUrl = img.getAttribute('src') || img.src || '';
                        if (res && dataUrl.startsWith('data:image/png;base64,')) {
                            return { ok: true, dataUrl };
                        }
                        let diag = null;
                        try {
                            const manifest = await window.MercPortraits.loadManifest();
                            const state = window.MercPortraits.buildState(merc, {
                                manifest,
                                fitFields: window.MercPortraits.FULLBODY_FIT_FIELDS,
                                strictFields: true,
                                zoom: 0.60,
                                margin: 16,
                                vAlign: 'center'
                            });
                            const canvas = document.createElement('canvas');
                            const r = window.DressupDollRenderer.create(canvas, {
                                manifest,
                                width: size,
                                height: size,
                                pixelRatio: 1,
                                animate: false
                            });
                            const meta = state ? r.render(state) : null;
                            r.destroy();
                            diag = {
                                mountResult: res,
                                srcPrefix: dataUrl.slice(0, 64),
                                missing: meta && meta.missing,
                                failedImages: meta && meta.failedImages,
                                pendingImages: meta && meta.pendingImages,
                                drawnImages: meta && meta.drawnImages,
                                keyMap: state && state.keyMap
                            };
                        } catch (diagErr) {
                            diag = { diagError: String(diagErr) };
                        }
                        return { ok: false, diag };
                    } finally {
                        window.MercPortraits.clear(container, img);
                        container.remove();
                        window.MercPortraits.clearCache();
                    }
                }, { merc: job.merc, size: PROTAGONIST_RENDER_SIZE });

                if (!result || !result.ok) {
                    throw new Error(`Protagonist render failed for ${job.representativeKey}: ${JSON.stringify(result && result.diag)}`);
                }
                const b64 = result.dataUrl.slice('data:image/png;base64,'.length);
                const rawPngPath = path.join(tempRawDir, `protag_${job.sourceDataSha256.slice(0, 16).toLowerCase()}.png`);
                fs.writeFileSync(rawPngPath, Buffer.from(b64, 'base64'));
                renderedByHash.set(job.sourceDataSha256, rawPngPath);
            }
        } finally {
            await context.close();
        }
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(() => resolve()));
    }
    return renderedByHash;
}

function postprocessWithPython(records, unitRecords, tempJsonPath) {
    fs.writeFileSync(tempJsonPath, JSON.stringify({
        records,
        unitRecords,
        spritesDir: SPRITES_DIR,
        projectRoot: ROOT,
        maxDimension: MAX_DIMENSION
    }), 'utf8');

    const pyScript = `
import glob, hashlib, json, math, os, struct, sys, zlib
from pathlib import Path
from PIL import Image

sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')

cfg = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
sprites_dir = Path(cfg['spritesDir'])
sprites_dir.mkdir(parents=True, exist_ok=True)
project_root = Path(cfg['projectRoot'])
max_dim = int(cfg['maxDimension'])

# Pure-Python SWF frame-1 man/area extractor for exact Flash-native pixel sizes
ZERO_BYTE = bytes([0])
UI_NAMES = {
    'area', '人物文字信息', '头顶血槽', '血槽底', '血槽条',
    '无敌标签', '攻击点', '兵器使用标签', '枪口位置',
    '刀口位置1', '刀口位置2', '刀口位置3', '枪口'
}
VARIANT_BASE_MAP = {
    '敌人-暴走兽化改造僵尸': '敌人-兽化改造僵尸',
    '敌人-暴走尸母': '敌人-普通尸母',
    '敌人-暴走改造僵尸': '敌人-普通改造僵尸',
    '敌人-暴走爆炸僵尸': '敌人-普通爆炸僵尸',
    '敌人-暴走重型改造僵尸': '敌人-重型改造僵尸',
}
CF6_NATIVE_BODY_HEIGHT = {
    '敌人-CF6普通男僵尸': 125.76746279166667,
    '敌人-CF6女僵尸': 123.54263131978324,
    '敌人-CF6Wings': 130.3736450718499,
    '敌人-CF6特种兵': 131.81280009898865,
    '敌人-CF6持盾特种兵': 131.81280009898865,
    '敌人-CF6特种精英': 131.81280009898865,
    '敌人-CF6持盾特种精英': 131.81280009898865,
    '敌人-CF6特种教官': 131.81280009898865,
    '敌人-CF6持盾特种教官': 131.81280009898865,
    '敌人-CF6光头保安': 128.02282395,
    '敌人-CF6变身光头保安': 128.02282395,
}

def read_bits(data, bitpos, n):
    val = 0
    for _ in range(n):
        byte_idx = bitpos >> 3
        bit_idx = 7 - (bitpos & 7)
        val = (val << 1) | ((data[byte_idx] >> bit_idx) & 1)
        bitpos += 1
    return val, bitpos

def read_sbits(data, bitpos, n):
    if n == 0:
        return 0, bitpos
    v, bitpos = read_bits(data, bitpos, n)
    if v & (1 << (n - 1)):
        v -= (1 << n)
    return v, bitpos

def read_rect(data, bitpos):
    nb, bitpos = read_bits(data, bitpos, 5)
    xmin, bitpos = read_sbits(data, bitpos, nb)
    xmax, bitpos = read_sbits(data, bitpos, nb)
    ymin, bitpos = read_sbits(data, bitpos, nb)
    ymax, bitpos = read_sbits(data, bitpos, nb)
    if bitpos & 7:
        bitpos += 8 - (bitpos & 7)
    return (xmin / 20.0, ymin / 20.0, xmax / 20.0, ymax / 20.0), bitpos

def read_matrix(data, bitpos):
    a, b, c, d, tx, ty = 1.0, 0.0, 0.0, 1.0, 0.0, 0.0
    has_scale, bitpos = read_bits(data, bitpos, 1)
    if has_scale:
        ns, bitpos = read_bits(data, bitpos, 5)
        sx, bitpos = read_sbits(data, bitpos, ns)
        sy, bitpos = read_sbits(data, bitpos, ns)
        a = sx / 65536.0
        d = sy / 65536.0
    has_rot, bitpos = read_bits(data, bitpos, 1)
    if has_rot:
        nr, bitpos = read_bits(data, bitpos, 5)
        r0, bitpos = read_sbits(data, bitpos, nr)
        r1, bitpos = read_sbits(data, bitpos, nr)
        b = r0 / 65536.0
        c = r1 / 65536.0
    nt, bitpos = read_bits(data, bitpos, 5)
    tx_t, bitpos = read_sbits(data, bitpos, nt)
    ty_t, bitpos = read_sbits(data, bitpos, nt)
    tx = tx_t / 20.0
    ty = ty_t / 20.0
    if bitpos & 7:
        bitpos += 8 - (bitpos & 7)
    return (a, b, c, d, tx, ty), bitpos

def mat_mul(m1, m2):
    a1, b1, c1, d1, tx1, ty1 = m1
    a2, b2, c2, d2, tx2, ty2 = m2
    return (
        a1 * a2 + c1 * b2,
        b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2,
        b1 * c2 + d1 * d2,
        a1 * tx2 + c1 * ty2 + tx1,
        b1 * tx2 + d1 * ty2 + ty1,
    )

def apply_rect(rect, m):
    x0, y0, x1, y1 = rect
    a, b, c, d, tx, ty = m
    pts = [
        (a * x + c * y + tx, b * x + d * y + ty)
        for x in (x0, x1) for y in (y0, y1)
    ]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))

def parse_swf(path):
    raw = Path(path).read_bytes()
    sig = raw[:3]
    if sig == b'CWS':
        body = zlib.decompress(raw[8:])
    elif sig == b'FWS':
        body = raw[8:]
    else:
        return {}, {}, {}
    _, bp = read_rect(body, 0)
    pos = (bp >> 3) + 4
    shapes = {}
    sprites = {}
    extra_man = {}
    exports = {}
    while pos + 2 <= len(body):
        hdr = struct.unpack_from('<H', body, pos)[0]
        pos += 2
        tag = hdr >> 6
        length = hdr & 0x3F
        if length == 0x3F:
            length = struct.unpack_from('<I', body, pos)[0]
            pos += 4
        if tag == 0:
            break
        t = body[pos:pos + length]
        pos += length
        if tag in (2, 22, 32, 83):
            cid = struct.unpack_from('<H', t, 0)[0]
            rect, _ = read_rect(t, 16)
            shapes[cid] = rect
        elif tag == 39:
            cid = struct.unpack_from('<H', t, 0)[0]
            spos = 4
            placed = []
            frame_idx = 1
            first_man = None
            while spos + 2 <= len(t) and frame_idx <= 4:
                sh = struct.unpack_from('<H', t, spos)[0]
                spos += 2
                stag = sh >> 6
                slen = sh & 0x3F
                if slen == 0x3F:
                    slen = struct.unpack_from('<I', t, spos)[0]
                    spos += 4
                if stag == 0:
                    break
                if stag == 1:
                    frame_idx += 1
                    continue
                st = t[spos:spos + slen]
                spos += slen
                if stag in (26, 70):
                    flags = st[0]
                    p = 1
                    flags2 = 0
                    if stag == 70:
                        flags2 = st[1]
                        p = 2
                    depth = struct.unpack_from('<H', st, p)[0]; p += 2
                    if flags2 & 0x08:
                        while p < len(st) and st[p] != 0:
                            p += 1
                        p += 1
                    ch = None
                    if flags & 0x02:
                        ch = struct.unpack_from('<H', st, p)[0]; p += 2
                    mat = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
                    if flags & 0x04:
                        mat, bp2 = read_matrix(st, p * 8)
                        p = bp2 >> 3
                    alpha_zero = False
                    if flags & 0x08:
                        bp2 = p * 8
                        has_add, bp2 = read_bits(st, bp2, 1)
                        has_mul, bp2 = read_bits(st, bp2, 1)
                        nbits, bp2 = read_bits(st, bp2, 4)
                        if has_mul:
                            r_m, bp2 = read_sbits(st, bp2, nbits)
                            g_m, bp2 = read_sbits(st, bp2, nbits)
                            b_m, bp2 = read_sbits(st, bp2, nbits)
                            a_m, bp2 = read_sbits(st, bp2, nbits)
                            if a_m == 0:
                                alpha_zero = True
                        if has_add:
                            r_a, bp2 = read_sbits(st, bp2, nbits)
                            g_a, bp2 = read_sbits(st, bp2, nbits)
                            b_a, bp2 = read_sbits(st, bp2, nbits)
                            a_a, bp2 = read_sbits(st, bp2, nbits)
                            if alpha_zero and a_a > 0:
                                alpha_zero = False
                        if bp2 & 7:
                            bp2 += 8 - (bp2 & 7)
                        p = bp2 >> 3
                    if flags & 0x10:
                        p += 2
                    name = ''
                    if flags & 0x20:
                        end = st.find(ZERO_BYTE, p)
                        if end != -1:
                            name = st[p:end].decode('utf-8', 'replace')
                            p = end + 1
                    clip_depth = 0
                    if flags & 0x40:
                        clip_depth = struct.unpack_from('<H', st, p)[0]; p += 2
                    if ch is not None:
                        entry_p = (depth, ch, mat, name, alpha_zero, clip_depth)
                        if frame_idx == 1:
                            placed.append(entry_p)
                        elif name == 'man' and not alpha_zero and first_man is None:
                            first_man = (ch, mat)
            sprites[cid] = placed
            if first_man is not None:
                extra_man[cid] = first_man
        elif tag == 56:
            cnt = struct.unpack_from('<H', t, 0)[0]
            p = 2
            for _ in range(cnt):
                cid = struct.unpack_from('<H', t, p)[0]; p += 2
                end = t.find(ZERO_BYTE, p)
                nm = t[p:end].decode('utf-8', 'replace')
                p = end + 1
                exports[nm] = cid
    return shapes, sprites, exports, extra_man

def compute_bounds(cid, shapes, sprites, mat, depth=0, skip_names=True):
    if depth > 24:
        return None
    if cid in shapes:
        return apply_rect(shapes[cid], mat)
    if cid not in sprites:
        return None
    acc = None
    for _, ch, cmat, name, alpha_zero, clip_depth in sprites[cid]:
        if alpha_zero or clip_depth > 0:
            continue
        if skip_names and name in UI_NAMES:
            continue
        b = compute_bounds(ch, shapes, sprites, mat_mul(mat, cmat), depth + 1, skip_names)
        if b is None:
            continue
        if acc is None:
            acc = b
        else:
            acc = (min(acc[0], b[0]), min(acc[1], b[1]), max(acc[2], b[2]), max(acc[3], b[3]))
    return acc

target_refs = {rec['portraitRef'] for rec in cfg['records']}
target_refs.update(VARIANT_BASE_MAP.values())
swf_files = []
main_swf = project_root / 'CRAZYFLASHER7MercenaryEmpire.swf'
if main_swf.exists():
    swf_files.append(str(main_swf))
swf_files.extend(sorted(glob.glob(str(project_root / 'flashswf/arts/**/*.swf'), recursive=True)))

swf_metrics = {}
for swf_path in swf_files:
    shapes, sprites, exports, extra_man = parse_swf(swf_path)
    for name, cid in exports.items():
        if name not in target_refs or name in swf_metrics:
            continue
        man_b = None
        area_b = None
        for _, ch, cmat, iname, az, cd in sprites.get(cid, []):
            if iname == 'man':
                man_b = compute_bounds(ch, shapes, sprites, cmat, 0, True)
            elif iname == 'area':
                area_b = compute_bounds(ch, shapes, sprites, cmat, 0, False)
        if man_b is None and cid in extra_man:
            ech, ecmat = extra_man[cid]
            man_b = compute_bounds(ech, shapes, sprites, ecmat, 0, True)
        if man_b is None:
            man_b = compute_bounds(cid, shapes, sprites, (1.0, 0.0, 0.0, 1.0, 0.0, 0.0), 0, True)
        if man_b:
            mw = man_b[2] - man_b[0]
            mh = man_b[3] - man_b[1]
            ah = (area_b[3] - area_b[1]) if area_b else None
            if mw > 1.0 and mh > 1.0:
                swf_metrics[name] = (mw, mh, ah)

def resolve_native_size(ref, png_w, png_h):
    png_ar = png_w / float(max(1, png_h))
    lookup = VARIANT_BASE_MAP.get(ref, ref)
    m = swf_metrics.get(lookup)
    if m:
        mw, mh, ah = m
        swf_ar = mw / max(1.0, mh)
        ar_ratio = png_ar / max(0.05, swf_ar)
        if ah and ah > 20.0 and mh > ah * 2.0 and ar_ratio > 1.8:
            nh = ah * 1.06
            nw = nh * png_ar
            return round(nw, 1), round(nh, 1)
        return round(mw, 1), round(mh, 1)
    nh = 145.19
    return round(nh * png_ar, 1), round(nh, 1)

def compute_in_game_height(ref, native_h, unit_h):
    body_h = CF6_NATIVE_BODY_HEIGHT.get(ref)
    if body_h:
        scale = (unit_h * 100.0 * 145.192765 / (175.0 * body_h)) / 100.0
    else:
        scale = math.floor(unit_h * 100.0 / 175.0) / 100.0
    return round(native_h * scale, 1)

# 清理已有 sprites/*.png 避免历史孤儿残留
for old in sprites_dir.glob('*.png'):
    old.unlink()

def process_png_to_sprite(raw_path, flip_x, key_seed):
    with Image.open(raw_path) as im:
        rgba = im.convert('RGBA')
        if flip_x:
            rgba = rgba.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        w, h = rgba.size
        alpha = rgba.getchannel('A')
        # 使用 alpha > 8 作为可见包围盒，避免滤镜超微弱 1/255 噪点撑框
        mask = alpha.point(lambda a: 255 if a > 8 else 0)
        bbox = mask.getbbox()
        if not bbox:
            return None, 'empty_alpha'
        pad = 2
        left = max(0, bbox[0] - pad)
        top = max(0, bbox[1] - pad)
        right = min(w, bbox[2] + pad)
        bottom = min(h, bbox[3] + pad)
        cropped = rgba.crop((left, top, right, bottom))
        cw, ch = cropped.size
        if max(cw, ch) > max_dim:
            scale = max_dim / float(max(cw, ch))
            nw = max(8, int(round(cw * scale)))
            nh = max(8, int(round(ch * scale)))
            cropped = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
        fw, fh = cropped.size
        if fw < 8 or fh < 8:
            return None, f'too_small_{fw}x{fh}'

        # 计算底部 10% 行可见像素质心作为归一化脚底锚点 X
        c_alpha = cropped.getchannel('A')
        px = c_alpha.load()
        y_start = max(0, int(fh * 0.90))
        sum_x = 0.0
        sum_w = 0.0
        non_zero = 0
        for yy in range(fh):
            for xx in range(fw):
                a = px[xx, yy]
                if a > 8:
                    non_zero += 1
                    if yy >= y_start and a > 24:
                        sum_x += (xx + 0.5) * a
                        sum_w += a
        if non_zero <= 20:
            return None, f'low_pixels_{non_zero}'
        foot_x = (sum_x / sum_w / fw) if sum_w > 0 else 0.5
        foot_x = round(max(0.20, min(0.80, foot_x)), 4)

        tmp_out = sprites_dir / ('.tmp_' + hashlib.md5(key_seed.encode('utf-8')).hexdigest() + '.png')
        cropped.save(tmp_out, format='PNG', optimize=True)
        raw_bytes = tmp_out.read_bytes()
        sha = hashlib.sha256(raw_bytes).hexdigest().upper()
        final_name = sha[:24].lower() + '.png'
        final_path = sprites_dir / final_name
        if final_path.exists():
            tmp_out.unlink()
        else:
            tmp_out.replace(final_path)

        return {
            'url': 'assets/enemy-fullbody/sprites/' + final_name,
            'width': fw,
            'height': fh,
            'bytes': len(raw_bytes),
            'sha256': sha,
            'footAnchorX': foot_x,
            'footAnchorY': 1.0,
            'facing': 'right',
        }, None

results = {}
unit_results = {}
failed = []

for rec in cfg['records']:
    ref = rec['portraitRef']
    sprite_info, err = process_png_to_sprite(Path(rec['rawPngPath']), bool(rec.get('flipX')), ref)
    if err:
        failed.append({'portraitRef': ref, 'reason': err})
        continue
    native_w, native_h = resolve_native_size(ref, sprite_info['width'], sprite_info['height'])
    in_game_h = compute_in_game_height(ref, native_h, rec['unitHeight'])
    results[ref] = {
        'portraitRef': ref,
        **sprite_info,
        'nativeWidth': native_w,
        'nativeHeight': native_h,
        'unitHeight': rec['unitHeight'],
        'inGameHeight': in_game_h,
        'sourceKind': rec['sourceKind'],
        'sourceSvgSha256': rec['sourceSha256']
    }

raw_unit_cache = {}
for urec in cfg.get('unitRecords', []):
    unit_key = urec['unitKey']
    raw_path_str = urec['rawPngPath']
    if raw_path_str in raw_unit_cache:
        sprite_info, err = raw_unit_cache[raw_path_str]
    else:
        sprite_info, err = process_png_to_sprite(Path(raw_path_str), False, unit_key)
        raw_unit_cache[raw_path_str] = (sprite_info, err)
    if err:
        failed.append({'unitKey': unit_key, 'reason': err})
        continue
    native_h = 145.19
    native_w = round(native_h * (sprite_info['width'] / float(max(1, sprite_info['height']))), 1)
    in_game_h = compute_in_game_height('主角-男', native_h, urec['unitHeight'])
    unit_results[unit_key] = {
        'unitKey': unit_key,
        'portraitRef': '主角-男',
        **sprite_info,
        'nativeWidth': native_w,
        'nativeHeight': native_h,
        'unitHeight': urec['unitHeight'],
        'inGameHeight': in_game_h,
        'sourceKind': 'dressup-unit',
        'sourceDataSha256': urec['sourceDataSha256']
    }

out_path = Path(sys.argv[1]).with_suffix('.out.json')
out_path.write_text(json.dumps({'results': results, 'unitResults': unit_results, 'failed': failed}, ensure_ascii=False), encoding='utf-8')
`;

    const proc = spawnSync('python', ['-c', pyScript, tempJsonPath], {
        encoding: 'utf8',
        stdio: 'inherit'
    });
    if (proc.status !== 0) {
        throw new Error(`Python postprocess failed with code ${proc.status}`);
    }
    const outPath = tempJsonPath.replace(/\.json$/, '.out.json');
    const payload = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    if (payload.failed && payload.failed.length > 0) {
        console.error('Failed entries:', JSON.stringify(payload.failed, null, 2));
        throw new Error(`${payload.failed.length} entries failed postprocess`);
    }
    return { entries: payload.results, unitEntries: payload.unitResults };
}

async function runBake() {
    const startMs = Date.now();
    const { jobs, aliases, supplementManifestSha } = collectSourceJobs();
    const { unitJobs, uniqueRenderJobs, unitsSourceSha256, dressupManifestSha256 } = collectProtagonistUnitJobs();
    console.log(`[bake-enemy-fullbody] Found ${jobs.length} fullbody jobs, ${Object.keys(aliases).length} aliases, ${unitJobs.length} protagonist units (${uniqueRenderJobs.length} unique).`);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-fullbody-'));
    const tempRawDir = path.join(tempDir, 'raw');
    fs.mkdirSync(tempRawDir, { recursive: true });
    fs.mkdirSync(SPRITES_DIR, { recursive: true });

    try {
        const records = await renderRawPngs(jobs, tempRawDir);
        const renderedByHash = await renderProtagonistPngs(uniqueRenderJobs, tempRawDir);
        const unitRecords = unitJobs.map(job => ({
            unitKey: job.unitKey,
            portraitRef: job.portraitRef,
            unitHeight: job.unitHeight,
            sourceDataSha256: job.sourceDataSha256,
            rawPngPath: renderedByHash.get(job.sourceDataSha256)
        }));
        const tempJsonPath = path.join(tempDir, 'jobs.json');
        const { entries, unitEntries } = postprocessWithPython(records, unitRecords, tempJsonPath);

        const uniqueMap = new Map();
        for (const entry of [...Object.values(entries), ...Object.values(unitEntries)]) {
            if (!uniqueMap.has(entry.url)) uniqueMap.set(entry.url, entry.bytes);
        }
        let totalBytes = 0;
        let maxSingleBytes = 0;
        for (const b of uniqueMap.values()) {
            totalBytes += b;
            if (b > maxSingleBytes) maxSingleBytes = b;
        }

        const outManifest = {
            schema: SCHEMA,
            generator: GENERATOR,
            sourceManifest: 'assets/enemy-portraits/manifest.json',
            sourceManifestSha256: normalizedTextSha256(PORTRAIT_MANIFEST_PATH),
            supplementSourceManifest: 'tools/enemy-fullbody-sources/sources.json',
            supplementSourceManifestSha256: supplementManifestSha,
            unitsSource: 'data/units/units.json',
            unitsSourceSha256,
            dressupSourceManifest: 'assets/dressup/manifest.json',
            dressupManifestSha256,
            maxDimension: MAX_DIMENSION,
            entryCount: Object.keys(entries).length,
            unitEntryCount: Object.keys(unitEntries).length,
            aliasCount: Object.keys(aliases).length,
            uniqueSpriteCount: uniqueMap.size,
            totalBytes,
            maxSingleBytes,
            aliases,
            entries,
            unitEntries
        };
        fs.writeFileSync(OUTPUT_MANIFEST_PATH, JSON.stringify(outManifest, null, 2) + '\n', 'utf8');
        console.log(`[bake-enemy-fullbody] Baked ${outManifest.entryCount} entries + ${outManifest.unitEntryCount} protagonist units (${outManifest.uniqueSpriteCount} unique PNGs, ${(totalBytes / 1024 / 1024).toFixed(2)} MB) in ${((Date.now() - startMs) / 1000).toFixed(1)}s.`);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}

(async function main() {
    const checkOnly = process.argv.includes('--check');
    if (checkOnly) {
        runCheck();
    } else {
        await runBake();
        runCheck();
    }
})().catch(error => {
    console.error('[bake-enemy-fullbody] ERROR:', error && error.stack ? error.stack : error);
    process.exit(1);
});
