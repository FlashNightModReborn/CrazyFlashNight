import { afterEach, beforeEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
// @ts-expect-error standalone Node audit module
import { auditTooltipPackage } from "../../../scripts/release-byte-contracts.mjs";

let root: string;
const catalog = "data/tooltip/tooltip-catalog.json";
const receiptPath = "data/tooltip/tooltip-catalog.manifest.json";
const source = "data/items/测试物品.xml";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const write = (relative: string, bytes: string | Buffer) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
};
function receipt() { return JSON.parse(fs.readFileSync(path.join(root, receiptPath), "utf8")); }
function setReceipt(value: unknown) { write(receiptPath, JSON.stringify(value)); }

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-tooltip-byte-test-"));
    const input = Buffer.from("\uFEFF<root> 物品 </root>\r\n");
    const contentVersion = "sha256:" + hash("fixture payload");
    const output = JSON.stringify({ contentVersion, items: {} });
    write(source, input);
    write(catalog, output);
    setReceipt({ version: 1, output: catalog, outputSha256: hash(output), contentVersion,
        sourceFiles: { [source]: hash(input) } });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("validates prepared Tooltip bytes with Unicode/BOM/CRLF inputs and no authoring tools", () => {
    expect(auditTooltipPackage(root)).toEqual({ checkedFiles: 2, failures: [] });
    expect(fs.existsSync(path.join(root, "tools"))).toBe(false);
});

it("rejects output or selected source mutation after preparePackage", () => {
    fs.appendFileSync(path.join(root, catalog), " ");
    write(source, "<root> 物品 </root>\n");
    expect(auditTooltipPackage(root).failures).toEqual([catalog + ": SHA256 不符", source + ": SHA256 不符"]);
});

it("rejects missing source bytes, bad identity and absent provenance", () => {
    fs.unlinkSync(path.join(root, source));
    expect(auditTooltipPackage(root).failures[0]).toContain(source);
    const value = receipt();
    setReceipt({ ...value, contentVersion: "other" });
    expect(auditTooltipPackage(root).failures[0]).toContain("contentVersion");
    delete value.sourceFiles;
    setReceipt(value);
    expect(auditTooltipPackage(root).failures[0]).toContain("sourceFiles");
});

it("accepts consumer-compatible prefixed output hash and refuses escaping input references", () => {
    const value = receipt();
    value.version = 2;
    value.outputSha256 = "sha256:" + value.outputSha256;
    setReceipt(value);
    expect(auditTooltipPackage(root).failures).toEqual([]);
    value.sourceFiles = { "data/../outside.json": hash("outside") };
    setReceipt(value);
    expect(auditTooltipPackage(root).failures[0]).toContain("非法 sourceFiles 路径");
});
