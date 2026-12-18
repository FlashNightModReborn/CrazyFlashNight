import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const shelfRoot = "launcher/web/assets/bookshelf";
export const bookshelfManifest = shelfRoot + "/library-manifest.json";

// Mirrors import-bookshelf-library.py's safe_path; this is a local asset path,
// never a URL or a path to an upstream source archive.
function safePath(value) {
    return typeof value === "string" && /^[A-Za-z0-9_./-]+$/.test(value)
        && !value.startsWith("/") && value.split("/").every(part => part && part !== "." && part !== "..");
}

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function regularFile(root, relative) {
    let current = path.resolve(root);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error("payload 根不能是链接");
    const parts = relative.split("/");
    for (const [index, part] of parts.entries()) {
        current = path.join(current, part);
        const stat = fs.lstatSync(current);
        if (stat.isSymbolicLink()) throw new Error("发行引用不能经过链接");
        if (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile()) {
            throw new Error("发行引用必须指向普通文件");
        }
    }
    return current;
}

/**
 * Validate bookshelf-library.v1's distributed byte contracts in the payload.
 * The importer remains the source/generator freshness authority. This gate runs
 * again on the package bytes, where minification or damage can invalidate it.
 * comicImport.sourceArchive and originalMovie.sourceFile are provenance only;
 * they deliberately do not become runtime dependencies.
 */
export function auditBookshelfLibrary(payloadRoot) {
    const failures = [];
    let checkedFiles = 0;
    let manifest;
    try {
        const source = regularFile(payloadRoot, bookshelfManifest);
        manifest = JSON.parse(fs.readFileSync(source, "utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
        return { checkedFiles, failures: [bookshelfManifest + ": " + error.message] };
    }
    if (manifest?.schema !== "bookshelf-library.v1" || !object(manifest.files)
        || Object.keys(manifest.files).length === 0) {
        return { checkedFiles, failures: [bookshelfManifest + ": 无效 bookshelf-library.v1 files"] };
    }

    function verify(relative, expected) {
        if (!object(expected) || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0
            || typeof expected.sha256 !== "string" || !/^[a-f\d]{64}$/i.test(expected.sha256)) {
            failures.push(relative + ": 无效 bytes/SHA256 记录");
            return;
        }
        try {
            const file = regularFile(payloadRoot, relative);
            const bytes = fs.readFileSync(file);
            const hash = createHash("sha256").update(bytes).digest("hex");
            checkedFiles++;
            if (bytes.length !== expected.bytes) {
                failures.push(`${relative}: bytes 不符 (${bytes.length} != ${expected.bytes})`);
            }
            if (hash !== expected.sha256.toLowerCase()) failures.push(relative + ": SHA256 不符");
        } catch (error) {
            failures.push(relative + ": " + error.message);
        }
    }

    let totalBytes = 0;
    const seen = new Set();
    for (const [name, expected] of Object.entries(manifest.files)) {
        if (!safePath(name) || seen.has(name.toLowerCase())) {
            failures.push(bookshelfManifest + ": 无效或重复发行路径 " + name);
            continue;
        }
        seen.add(name.toLowerCase());
        verify(shelfRoot + "/" + name, expected);
        totalBytes += Number.isSafeInteger(expected?.bytes) ? expected.bytes : NaN;
    }
    if (!Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes !== totalBytes) {
        failures.push(bookshelfManifest + ": totalBytes 与 files 不符");
    }
    if (!object(manifest.originalMovie) || !safePath(manifest.originalMovie.file)) {
        failures.push(bookshelfManifest + ": 无效 originalMovie.file");
    } else {
        verify(manifest.originalMovie.file, manifest.originalMovie);
    }
    return { checkedFiles, failures };
}

/** Verify preparePackage's receipt against package bytes; never compile again. */
export function auditTooltipPackage(payloadRoot) {
    const catalogPath = "data/tooltip/tooltip-catalog.json";
    const receiptPath = "data/tooltip/tooltip-catalog.manifest.json";
    const failures = [];
    let checkedFiles = 0;
    let receipt;
    let catalog;
    let bytes;
    try {
        receipt = JSON.parse(fs.readFileSync(regularFile(payloadRoot, receiptPath), "utf8").replace(/^\uFEFF/, ""));
        bytes = fs.readFileSync(regularFile(payloadRoot, catalogPath));
        catalog = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
        return { checkedFiles, failures: ["Tooltip package: " + error.message] };
    }
    if (!object(receipt) || ![1, 2].includes(receipt.version) || receipt.output !== catalogPath
        || typeof catalog?.contentVersion !== "string" || !catalog.contentVersion
        || receipt.contentVersion !== catalog.contentVersion) {
        return { checkedFiles, failures: [receiptPath + ": version/output/contentVersion 不符"] };
    }
    function verifyHash(relative, expected, data) {
        if (typeof expected !== "string" || !/^[a-f\d]{64}$/i.test(expected)) {
            failures.push(relative + ": 无效 SHA256 记录");
            return;
        }
        try {
            const hash = createHash("sha256").update(data ?? fs.readFileSync(regularFile(payloadRoot, relative))).digest("hex");
            checkedFiles++;
            if (hash !== expected.toLowerCase()) failures.push(relative + ": SHA256 不符");
        } catch (error) {
            failures.push(relative + ": " + error.message);
        }
    }
    const outputHash = typeof receipt.outputSha256 === "string" ? receipt.outputSha256.replace(/^sha256:/, "") : null;
    verifyHash(catalogPath, outputHash, bytes);
    // The daily producer records exact selected input bytes. This is separate
    // from ReadPackage, which needs only the prepared snapshot, not authoring tools.
    if (!object(receipt.sourceFiles) || Object.keys(receipt.sourceFiles).length === 0
        || Object.keys(receipt.sourceFiles).length > 4096) {
        failures.push(receiptPath + ": 缺少有效 sourceFiles 字节凭据");
    } else {
        for (const [relative, hash] of Object.entries(receipt.sourceFiles)) {
            if (!relative.startsWith("data/") || /[\\:\x00-\x1f]/.test(relative)
                || relative.split("/").some(part => !part || part === "." || part === "..")) {
                failures.push(receiptPath + ": 非法 sourceFiles 路径 " + relative);
            } else {
                verifyHash(relative, hash);
            }
        }
    }
    return { checkedFiles, failures };
}
