import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const stageManifest = 'tools/stage-motion/runtime-manifest.json';
const bookRoot = 'launcher/web/modules/bookshelf/original/swf2es';
const stageFiles = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'];
const bookFiles = ['LICENSES.txt', 'backend.js', 'cf1-cn.mjs', 'codegen.wasm'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function safe(relative) {
    return typeof relative === 'string' && relative.length > 0 && !relative.includes('\\')
        && !relative.includes(':') && !relative.split('/').some(p => !p || p === '.' || p === '..');
}
function regular(root, relative) {
    if (!safe(relative)) throw new Error('非法相对路径');
    let current = path.resolve(root);
    for (const [index, part] of relative.split('/').entries()) {
        current = path.join(current, part);
        const stat = fs.lstatSync(current);
        if (stat.isSymbolicLink() || (index < relative.split('/').length - 1 ? !stat.isDirectory() : !stat.isFile()))
            throw new Error('必须为常规文件，路径不得含符号链接');
    }
    return current;
}

/** Post-copy admission: source manifests are trusted input, package bytes are not.
 * No npm dependency, rebuild, private AOT cache, or commercial SWF is required.
 * Missing consumers fail closed; daily builds cannot silently omit JS/WASM.
 */
export function auditSwf2esConsumers(payloadRoot, repoRoot) {
    const failures = [];
    let checkedFiles = 0;
    function verify(relative, expected) {
        try {
            if (!expected || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0
                || !/^[a-f0-9]{64}$/i.test(expected.sha256)) throw new Error('无效 bytes/SHA256 记录');
            const bytes = fs.readFileSync(regular(payloadRoot, relative));
            checkedFiles++;
            if (bytes.length !== expected.bytes || hash(bytes) !== expected.sha256.toLowerCase())
                throw new Error('bytes/SHA256 不符');
        } catch (error) { failures.push(relative + ': ' + error.message); }
    }
    function exact(directory, expected) {
        try {
            const actual = fs.readdirSync(path.join(payloadRoot, directory)).sort();
            if (JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
                throw new Error('运行目录含缺失或未审阅文件');
        } catch (error) { failures.push(directory + ': ' + error.message); }
    }
    try {
        const manifest = JSON.parse(fs.readFileSync(regular(repoRoot, stageManifest), 'utf8'));
        if (manifest.schema !== 2 || !Array.isArray(manifest.assets) || manifest.assets.length !== 21)
            throw new Error('预期 schema 2、4 个运行文件及 17 部影片');
        const names = manifest.assets.map(x => x.path);
        if (new Set(names.map(x => x.toLowerCase())).size !== names.length
            || !stageFiles.every(p => names.includes('_swf2es/' + p))
            || names.some(p => !safe(p) || !((p.startsWith('_swf2es/') && stageFiles.includes(p.slice('_swf2es/'.length)))
                || /^movies\/[^/]+\.swf$/.test(p)))) throw new Error('过场资源清册无效');
        for (const entry of manifest.assets) verify('flashswf/' + entry.path, entry);
        exact('flashswf/_swf2es', stageFiles);
    } catch (error) { failures.push(stageManifest + ': ' + error.message); }
    try {
        const manifestPath = bookRoot + '/manifest.json';
        const bytes = fs.readFileSync(regular(repoRoot, manifestPath));
        const manifest = JSON.parse(bytes);
        if (manifest.schema !== 'cf7.bookshelf.swf2es.v1' || !Array.isArray(manifest.files)
            || JSON.stringify(manifest.files.map(x => x.path).sort()) !== JSON.stringify([...bookFiles].sort()))
            throw new Error('预期只包含 CF1 已审阅生成闭包');
        verify(manifestPath, { bytes: bytes.length, sha256: hash(bytes) });
        for (const entry of manifest.files) verify(bookRoot + '/' + entry.path, entry);
        const original = 'flashswf/originals/crazy-flasher-1.swf';
        const originalBytes = fs.readFileSync(regular(payloadRoot, original));
        if (hash(originalBytes) !== manifest.movieSha256) throw new Error('CF1 源 SWF 与 AOT 派生产物不匹配');
        exact(bookRoot, [...bookFiles, 'manifest.json']);
    } catch (error) { failures.push(bookRoot + ': ' + error.message); }
    return { checkedFiles, failures };
}
