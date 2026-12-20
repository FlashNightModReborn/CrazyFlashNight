import { afterEach, beforeEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
// The closure CLI is standalone Node and intentionally has no TypeScript build dependency.
// @ts-expect-error standalone audit module
import { auditBookshelfLibrary, bookshelfManifest } from "../../../scripts/release-byte-contracts.mjs";
import { minifyJson } from "../src/minify.js";

let root: string;
const catalog = "launcher/web/assets/bookshelf/catalog.json";
const movie = "flashswf/originals/crazy-flasher-1.swf";
const digest = (bytes: Buffer) => ({ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
const write = (relative: string, bytes: string | Buffer) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
};
function readManifest() { return JSON.parse(fs.readFileSync(path.join(root, bookshelfManifest), "utf8")); }
function writeManifest(value: unknown) { write(bookshelfManifest, JSON.stringify(value)); }

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-bookshelf-byte-test-"));
    const json = Buffer.from('{"books":[]}\n');
    const swf = Buffer.from("FWS-fixture");
    write(catalog, json);
    write(movie, swf);
    writeManifest({ schema: "bookshelf-library.v1", files: { "catalog.json": digest(json) },
        totalBytes: json.length, comicImport: { sourceArchive: "not-distributed.zip", bytes: 999, sha256: "upstream-only" },
        originalMovie: { file: movie, sourceFile: "upstream-only.swf", ...digest(swf) } });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("validates payload references without source archives, authoring tools or a checkout", () => {
    expect(auditBookshelfLibrary(root)).toEqual({ checkedFiles: 2, failures: [] });
    expect(fs.existsSync(path.join(root, ".git"))).toBe(false);
    expect(fs.existsSync(path.join(root, "tools"))).toBe(false);
});

it("rejects same-size corruption and the real JSON minifier's trailing-LF loss", () => {
    const original = fs.readFileSync(path.join(root, catalog), "utf8");
    write(catalog, original.replace("books", "boOks"));
    expect(auditBookshelfLibrary(root).failures).toEqual([catalog + ": SHA256 不符"]);
    write(catalog, minifyJson(original));
    expect(auditBookshelfLibrary(root).failures).toEqual([
        expect.stringContaining(catalog + ": bytes 不符"), catalog + ": SHA256 不符"
    ]);
});

it("rejects a missing reading asset, original movie, or manifest", () => {
    fs.unlinkSync(path.join(root, catalog));
    fs.unlinkSync(path.join(root, movie));
    expect(auditBookshelfLibrary(root).failures).toEqual([
        expect.stringContaining(catalog), expect.stringContaining(movie)
    ]);
    fs.unlinkSync(path.join(root, bookshelfManifest));
    expect(auditBookshelfLibrary(root).failures).toEqual([expect.stringContaining(bookshelfManifest)]);
});

it("rejects schema drift, malformed byte records and total size mismatch", () => {
    const manifest = readManifest();
    writeManifest({ ...manifest, schema: "other.v1" });
    expect(auditBookshelfLibrary(root).failures[0]).toContain("无效 bookshelf-library.v1");
    manifest.files["catalog.json"].sha256 = "bad";
    manifest.totalBytes++;
    writeManifest(manifest);
    expect(auditBookshelfLibrary(root).failures).toEqual([
        expect.stringContaining("无效 bytes/SHA256"), expect.stringContaining("totalBytes")
    ]);
});

it("rejects escaping paths and case-colliding names without following them", () => {
    const manifest = readManifest();
    manifest.files["../outside.json"] = manifest.files["catalog.json"];
    manifest.files["Catalog.json"] = manifest.files["catalog.json"];
    manifest.originalMovie.file = "C:/outside.swf";
    writeManifest(manifest);
    expect(auditBookshelfLibrary(root).failures).toEqual([
        expect.stringContaining("../outside.json"), expect.stringContaining("Catalog.json"),
        expect.stringContaining("originalMovie.file")
    ]);
});

it.skipIf(process.platform === "win32")("rejects linked payload assets", () => {
    const target = path.join(root, catalog);
    fs.renameSync(target, target + ".original");
    fs.symlinkSync(target + ".original", target);
    expect(auditBookshelfLibrary(root).failures).toEqual([expect.stringContaining("不能经过链接")]);
});
