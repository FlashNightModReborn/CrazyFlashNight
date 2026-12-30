// The selector cannot see a file that is missing from both source and payload.
// Read published bytes here, without needing the editor or the XFL tree.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const { parseSwf } = load("../../swf-metadata.js");
const layout = load("../../things0/modules.json");
const actions = load("../../things0/actions.json");
const audio = load("../../things0/audio-plan.json");
const main = "CRAZYFLASHER7MercenaryEmpire.swf";
const base = layout.base + ".swf";
const parent = layout.parent + ".swf";
const names = Object.keys(layout.modules);
if (!names.length || names.length !== Object.keys(actions.modules).length ||
        names.some(key => !Object.hasOwn(actions.modules, key))) {
    throw new Error("Player action module set does not match modules.json");
}
const movie = key => layout.modules[key].path + ".swf";
const externals = Object.entries(audio.external).map(([id, rec]) =>
    ["sounds/export/" + rec.pack + "/" + id, rec.sha256]);

export const things0Files = [base, parent, ...names.map(movie), ...externals.map(entry => entry[0])];

function requireLink(source, url, anchor, frame) {
    const found = source.imports.filter(row => row.url === url || row.names.includes(anchor));
    const row = found[0];
    if (found.length !== 1 || row.sprite !== null || row.frame !== frame ||
            row.url !== url || row.names.length !== 1 || row.names[0] !== anchor) {
        throw new Error("Expected one F" + frame + " import of " + anchor + " from " + url);
    }
}

function checkExports(swf, required, origin) {
    const ids = new Set(swf.exports.map(entry => entry.name));
    for (const id of required) {
        if (!ids.has(id)) throw new Error("Missing export " + id + " from " + origin);
    }
    if (ids.size !== swf.exports.length) throw new Error("Duplicate exports in " + origin);
}

// Validate the main document's two entry points and every things0 linkage.
// For other art packs follow URLs to ensure the payload can serve the entire
// dependency graph. Their independent public APIs are outside this contract.
export function verifyThings0Runtime(read) {
    const scan = file => parseSwf(read(file), { linkage: true });
    const root = scan(main);
    requireLink(root, base, "加载MC库-00", 48);
    requireLink(root, parent, "things-new", 51);
    const todo = [base, parent];
    const scanned = new Map();
    while (todo.length) {
        const file = todo.pop();
        if (scanned.has(file)) continue;
        const swf = scan(file);
        scanned.set(file, swf);
        for (const row of swf.imports) {
            const url = row.url.replaceAll("\\", "/");
            if (!/^flashswf\/[^:]+\.swf$/.test(url) ||
                    url.split("/").some(part => !part || part === "." || part === "..")) {
                throw new Error("Unexpected art dependency " + file + " → " + row.url);
            }
            todo.push(url);
        }
    }
    const entry = scanned.get(parent);
    checkExports(entry, ["things-new"], parent);
    checkExports(scanned.get(base), actions.baseExports, base);
    const owners = new Set(scanned.get(base).exports.map(row => row.name));
    for (const key of names) {
        const url = movie(key);
        const anchor = layout.modules[key].anchor;
        requireLink(entry, url, anchor, 1);
        const swf = scanned.get(url);
        checkExports(swf, [anchor, ...actions.modules[key].exports], url);
        if (swf.imports.length) throw new Error("Unexpected nested import in " + url);
        for (const { name } of swf.exports) {
            if (owners.has(name)) throw new Error("Duplicate player export " + name + " in " + url);
            owners.add(name);
        }
    }
    for (const [file, digest] of externals) {
        if (createHash("sha256").update(read(file)).digest("hex") !== digest) {
            throw new Error("Different audio payload " + file);
        }
    }
    return { libraries: names.length + 2, artFiles: scanned.size, exports: owners.size, sounds: externals.length };
}
