#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'launcher', 'web', 'assets', 'enemy-fullbody', 'manifest.json');
const resolver = require(path.join(ROOT, 'launcher', 'web', 'modules', 'enemy-fullbody-resolver.js'));

function createMockContainer() {
    const attrs = {};
    return {
        isConnected: true,
        attrs,
        setAttribute: function(k, v) { attrs[k] = String(v); },
        getAttribute: function(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        removeAttribute: function(k) { delete attrs[k]; }
    };
}

function createMockImg(behavior) {
    const attrs = {};
    let _src = '';
    return {
        hidden: true,
        complete: false,
        naturalWidth: 0,
        onload: null,
        onerror: null,
        get src() { return _src; },
        set src(v) {
            _src = String(v);
            attrs.src = _src;
            const self = this;
            setImmediate(function() {
                if (behavior === 'error') {
                    self.complete = true;
                    self.naturalWidth = 0;
                    if (typeof self.onerror === 'function') self.onerror();
                } else {
                    self.complete = true;
                    self.naturalWidth = 128;
                    if (typeof self.onload === 'function') self.onload();
                }
            });
        },
        removeAttribute: function(k) {
            delete attrs[k];
            if (k === 'src') _src = '';
        }
    };
}

(async function main() {
    const realManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

    // 1. 纯函数别名与防环校验 + 实际高度比例不变量
    const t800 = resolver.resolveEntry(realManifest, '敌人-终结者T800');
    assert(t800 && t800.portraitRef === '敌人-终结者T800', 'should resolve direct entry');
    const mimic = resolver.resolveEntry(realManifest, '敌人-拟态投影');
    assert(mimic && mimic.portraitRef === '敌人-方舟妖姬', 'should resolve alias to canonical target');
    const beast = resolver.resolveEntry(realManifest, '敌人-兽化僵尸1');
    const bigBoss = resolver.resolveEntry(realManifest, '敌人-boss大僵尸');
    assert(beast && beast.nativeHeight > 0 && beast.inGameHeight > 0, 'beast entry must carry SWF dimensions');
    assert(bigBoss && bigBoss.inGameHeight > beast.inGameHeight * 2,
        'giant zombie inGameHeight must exceed beast zombie by >2x');

    const cycleManifest = {
        schema: resolver.MANIFEST_SCHEMA,
        aliases: {
            A: { targetPortraitRef: 'B' },
            B: { targetPortraitRef: 'A' }
        },
        entries: { A: { url: 'assets/enemy-fullbody/sprites/fake.png' } }
    };
    assert.strictEqual(resolver.resolveEntry(cycleManifest, 'A'), null, 'cyclic alias must fail soft to null');
    assert.strictEqual(resolver.resolveEntry(realManifest, '敌人-不存在占位'), null, 'missing entry must return null');

    // 1b. 主角模板（主角-男）按 unitKey 精确分流与 fallback
    assert(realManifest.unitEntries && Object.keys(realManifest.unitEntries).length === 78,
        'manifest unitEntries must cover all 78 protagonist units');
    const pigEntry = resolver.resolveEntry(realManifest, '主角-男', '联合军.Pig.地铁站NPC');
    const ancientEntry = resolver.resolveEntry(realManifest, '主角-男', '彩蛋.远古流年.友军');
    assert(pigEntry && pigEntry.unitKey === '联合军.Pig.地铁站NPC' && pigEntry.url,
        'should resolve protagonist unit by unitKey (Pig)');
    assert(ancientEntry && ancientEntry.unitKey === '彩蛋.远古流年.友军' && ancientEntry.url,
        'should resolve protagonist unit by unitKey (远古流年)');
    assert.notStrictEqual(pigEntry.url, ancientEntry.url,
        'distinct protagonist appearances must resolve to distinct PNGs');
    const fallbackToSprite = resolver.resolveEntry(realManifest, '敌人-终结者T800', '不存在的单位key');
    assert(fallbackToSprite && fallbackToSprite.portraitRef === '敌人-终结者T800',
        'unknown unitKey must fall back to portraitRef entries lookup');

    // 2. 相对路径计算
    assert.strictEqual(
        resolver.resolveAssetUrl('assets/enemy-fullbody/sprites/abc.png', '../../../assets/enemy-fullbody/manifest.json'),
        '../../../assets/enemy-fullbody/sprites/abc.png',
        'must remap relative harness manifest URL prefix'
    );
    assert.strictEqual(
        resolver.resolveAssetUrl('assets/enemy-fullbody/sprites/abc.png', 'assets/enemy-fullbody/manifest.json'),
        'assets/enemy-fullbody/sprites/abc.png',
        'must preserve default root prefix'
    );

    // 3. 挂载、preload/peek、竞态令牌与回退测试（mock fetch）
    const origFetch = global.fetch;
    try {
        resolver._resetForTests();
        assert.strictEqual(resolver.peek('敌人-终结者T800'), null, 'peek must return null before manifest load');
        global.fetch = async () => ({ ok: true, json: async () => realManifest });

        const c1 = createMockContainer();
        const img1 = createMockImg('ok');
        let readyCalled = null;
        const res1 = await resolver.mount(c1, img1, {
            portraitRef: '敌人-拟态投影',
            onReady: (entry) => { readyCalled = entry.portraitRef; }
        });
        assert(res1 && res1.source === 'enemy-fullbody', 'mount should resolve source metadata');
        assert.strictEqual(readyCalled, '敌人-方舟妖姬', 'onReady receives canonical entry');
        const peekMimic = resolver.peek('敌人-拟态投影');
        assert(peekMimic && peekMimic.portraitRef === '敌人-方舟妖姬' && peekMimic.inGameHeight > 0,
            'peek after load must synchronously resolve canonical entry through alias');
        assert.strictEqual(c1.attrs['data-fullbody-source'], 'enemy-fullbody');
        assert.strictEqual(c1.attrs['data-fullbody-facing'], 'right');
        assert.strictEqual(img1.hidden, false);

        // 主角模板（主角-男）mount / peek 支持 unitKey 挂载并正确设置 data-fullbody-ref
        const cPig = createMockContainer();
        const imgPig = createMockImg('ok');
        let pigReadyKey = null;
        const resPig = await resolver.mount(cPig, imgPig, {
            portraitRef: '主角-男',
            unitKey: '联合军.Pig.地铁站NPC',
            onReady: (entry) => { pigReadyKey = entry.unitKey; }
        });
        assert(resPig && resPig.source === 'enemy-fullbody', 'protagonist unit mount should resolve via unitEntries');
        assert.strictEqual(pigReadyKey, '联合军.Pig.地铁站NPC');
        assert.strictEqual(cPig.attrs['data-fullbody-ref'], '联合军.Pig.地铁站NPC');
        const peekPig = resolver.peek('主角-男', '联合军.Pig.地铁站NPC');
        assert(peekPig && peekPig.url === pigEntry.url, 'peek should support unitKey resolution');

        // 图片加载失败应清理属性并调用 onFallback
        const cErr = createMockContainer();
        const imgErr = createMockImg('error');
        let fallbackReason = '';
        const resErr = await resolver.mount(cErr, imgErr, {
            portraitRef: '敌人-终结者T800',
            onFallback: (reason) => { fallbackReason = reason; }
        });
        assert.strictEqual(resErr, null);
        assert.strictEqual(fallbackReason, 'load_error');
        assert.strictEqual(cErr.getAttribute('data-fullbody-source'), null);

        // 并发竞态取消：第一次 mount 在第二次 mount 后不得覆写容器
        const cRace = createMockContainer();
        const imgRace = createMockImg('ok');
        let firstReady = 0;
        let secondReady = 0;
        const p1 = resolver.mount(cRace, imgRace, {
            portraitRef: '敌人-黄色衣服男僵尸1',
            onReady: () => { firstReady++; }
        });
        const p2 = resolver.mount(cRace, imgRace, {
            portraitRef: '敌人-终结者T800',
            onReady: () => { secondReady++; }
        });
        await Promise.all([p1, p2]);
        assert.strictEqual(firstReady, 0, 'superseded mount must not fire onReady');
        assert.strictEqual(secondReady, 1, 'latest mount must fire onReady');
        assert.strictEqual(cRace.attrs['data-fullbody-ref'], '敌人-终结者T800');
    } finally {
        global.fetch = origFetch;
        resolver._resetForTests();
    }

    console.log('test-enemy-fullbody-resolver: all checks passed');
})().catch(err => {
    console.error(err);
    process.exit(1);
});
