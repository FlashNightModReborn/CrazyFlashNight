import { filterFiles } from '../packages/core/dist/index.js';
import fs from 'node:fs';
import path from 'node:path';

/** Use the production selector in both directions; do not maintain a second exclude list. */
export function compareReleaseSelection(config, sourcePaths, payloadPaths, generatedPaths = []) {
    const expected = new Set(filterFiles(sourcePaths, config).included.map(entry => entry.path));
    const actual = new Set(payloadPaths);
    for (const relative of generatedPaths) expected.add(relative);
    return {
        expectedCount: expected.size,
        missing: [...expected].filter(relative => !actual.has(relative)),
        unexpected: [...actual].filter(relative => relative !== '.cf7-packer-output' && !expected.has(relative)),
    };
}

/** list.xml names are consumed on Windows; Git path enumeration retains casing. */
export function resolveListRegistration(listPath, name, payloadFiles, sourceFiles) {
    const base = path.posix.dirname(listPath);
    const reference = listPath === 'data/stages/list.xml' ? name + '/__list__.xml' : name;
    const candidates = [reference, reference + '.xml', reference + '.json', reference + '.swf', reference + '.txt']
        .map(candidate => path.posix.normalize(path.posix.join(base, candidate)).toLowerCase());
    if (candidates.some(candidate => payloadFiles.has(candidate))) return 'payload';
    if (candidates.some(candidate => sourceFiles.has(candidate))) return 'repo';
    return 'none';
}

/** StageAdmissionCatalog.Load: folder list -> __list__.xml -> non-diplomacy Name.xml. */
export function auditStageRegistrations(payloadRoot, repoRoot) {
    const failures = [], warnings = [];
    const stripComments = value => value.replace(/<!--[\s\S]*?-->/g, '');
    const read = relative => stripComments(fs.readFileSync(path.join(payloadRoot, relative), 'utf8'));
    const text = value => value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,
        entity => entity[1] === '#' ? String.fromCodePoint(entity[2] === 'x'
            ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10))
            : ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[entity]);
    const component = value => value.trim() && value.length <= 100 && !/[\\/<>:"|?*\x00-\x1f\x7f-\x9f]/.test(value) && value !== '.' && value !== '..';
    const regularFile = file => { try { return fs.lstatSync(file).isFile(); } catch { return false; } };
    try {
        const folders = [...read('data/stages/list.xml').matchAll(/<stages>([^<]+)<\/stages>/g)].map(m => text(m[1]).trim());
        if (!folders.length) throw new Error('data/stages/list.xml 没有 stages 注册项');
        for (const folder of new Set(folders)) {
            if (!component(folder)) { failures.push('非法 stages 目录: ' + folder); continue; }
            const registry = 'data/stages/' + folder + '/__list__.xml';
            let list;
            try { list = read(registry); } catch { failures.push('缺少关卡目录: ' + registry); continue; }
            for (const match of list.matchAll(/<StageInfo\b[^>]*>([\s\S]*?)<\/StageInfo>/g)) {
                const name = text(match[1].match(/<Name>([^<]+)<\/Name>/)?.[1] ?? '');
                const type = text(match[1].match(/<Type>([^<]+)<\/Type>/)?.[1] ?? '');
                const subtype = text(match[1].match(/<Subtype>([^<]+)<\/Subtype>/)?.[1] ?? '');
                if (!component(name)) { failures.push(registry + ': 缺失或非法 Name'); continue; }
                if (type === '外交地图') continue; // consumer uses scene entry, not Name.xml
                if (!['初期关卡', '无限过图'].includes(type)) { failures.push(registry + ': 未知 Type ' + type); continue; }
                const target = 'data/stages/' + folder + '/' + name + '.xml';
                if (regularFile(path.join(payloadRoot, target))) continue;
                // Deprecated entries that have no source XML are intentionally unavailable
                // and should not emit redundant release-audit warnings. If source XML exists,
                // packaging must still include it so test-mode access remains intact.
                if (subtype === '废弃关卡' && !fs.existsSync(path.join(repoRoot, target))) {
                    continue;
                }
                failures.push('关卡注册目标缺失: ' + target);
            }
        }
    } catch (error) { failures.push(error.message); }
    return { failures, warnings };
}
