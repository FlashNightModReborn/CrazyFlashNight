// Shared by the artist CLI and the stage-motion consumer tests. No browser or file host.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { actionsKey, createCodegen } from '@swf2es/codegen';
import { isAs3, readActions, readSwf } from '@swf2es/format';
import { Avm1, Player } from '@swf2es/player';
import { cpuDrawer } from '@swf2es/player/cpu';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const local = name => readFileSync(new URL(name, import.meta.url));
const lock = local('package-lock.json');
const playerVersion = JSON.parse(lock).packages['node_modules/@swf2es/player'].version;
const wasmBytes = readFileSync(new URL(import.meta.resolve('@swf2es/codegen/codegen.wasm')));
export const engine = {
    player: playerVersion, node: process.version, lockSha256: hash(lock), wasmSha256: hash(wasmBytes)
};

export function verifyInstallation() {
    for (const [name, pkg] of Object.entries(JSON.parse(lock).packages)) {
        if (!name) continue;
        const installed = JSON.parse(local(name + '/package.json'));
        if (pkg.version !== playerVersion || installed.version !== pkg.version) {
            throw Error(name + ' 版本与精确锁不一致，请在工具目录重新执行 npm ci');
        }
    }
}

function precompile(codegen, swf) {
    const actions = readActions(swf);
    if (!actions.blocks.length) return null;
    if (!codegen.identity) throw Error('编译器缺少身份');
    const key = hash(actionsKey(codegen, hash(swf.bytes), actions));
    const module = codegen.compileActionsModule(swf.bytes, actions);
    // Node can evaluate text. A strict browser would need validated module URLs instead.
    return {
        holdsAvm1: true, hits: 0,
        async get(wanted) {
            if (wanted !== key) return undefined;
            this.hits++;
            return { module, log: '', lengths: [module.length, 0] };
        },
        async put() {},
        async delete() { throw Error('预编译模块失效'); }
    };
}

let wasm;
export async function withMovie(bytes, { aot = false, storage, moduleCache = null } = {}, visit) {
    verifyInstallation();
    const swf = readSwf(bytes);
    if (isAs3(swf)) throw Error('仅支持 AVM1，不能将 AS3 当作无脚本动画');
    wasm ??= WebAssembly.compile(wasmBytes);
    const codegen = await createCodegen(await wasm);
    const cache = aot ? precompile(codegen, swf) : null;
    const denied = [], errors = [];
    const url = 'https://offline.invalid/main.swf';
    const vm = new Avm1(codegen, {
        url, base: url, realTime: null, audio: null, capture: null,
        fileHost: null, navigate: null, sendToUrl: false, moduleCache: cache ?? moduleCache,
        print() {},
        onUncaught(error) { errors.push(String(error)); },
        storage: storage ?? {
            get() { return null; },
            set() { throw Error('未启用存档'); },
            remove() { throw Error('未启用存档'); }
        },
        async fetch(req) {
            denied.push(req.url);
            return { status: 404, headers: [], bytes: null };
        }
    });
    const drawer = cpuDrawer();
    vm.drawer = drawer;
    let player;
    try {
        player = new Player(bytes, null, vm);
        await player.start();
        await vm.settled();
        const result = await visit({ player, vm, drawer, codegen, cache, denied, errors });
        if (cache && (!cache.hits || codegen.heldActions().held)) throw Error('AOT 未命中或发生 JIT 回退');
        return result;
    } finally {
        player?.destroy();
        drawer.destroy();
    }
}
