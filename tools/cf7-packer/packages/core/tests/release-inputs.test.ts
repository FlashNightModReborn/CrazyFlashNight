import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { collect } from "../src/collector.js";
import { filterFiles } from "../src/filter.js";
import { pack } from "../src/packer.js";
import { PackerEngine } from "../src/engine.js";
import { parseConfig } from "../src/config-loader.js";
import { snapshotCleanInputs, verifyCleanInputs, validateReleasePaths } from "../src/release-inputs.js";
import type { PackConfig } from "../src/types.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env: gitEnv, timeout: 10_000 });
}
function put(root: string, file: string, content = "release\n"): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
}
function fixture(): { root: string; out: string; config: PackConfig; commit: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-release-inputs-")); roots.push(root);
  git(root, "init", "-q"); git(root, "config", "user.name", "fixture");
  git(root, "config", "user.email", "fixture@example.invalid"); git(root, "config", "core.autocrlf", "false");
  put(root, ".gitignore", "data/private.json\n**/node_modules/\nout/\n");
  put(root, "data/汉字 空格.json", '{ "ok": true }\n'); put(root, "docs/notes.md");
  const commit = () => { git(root, "add", "."); git(root, "commit", "-qm", "fixture"); };
  commit();
  return { root, out: path.join(root, "out"), commit, config: {
    version: 1, meta: { name: "fixture" }, source: { mode: "worktree", repoRoot: root, requireClean: true },
    output: { dir: "out", clean: true }, layers: [
      { name: "data", source: "data", include: ["**/*"], exclude: [] },
      { name: "web", source: "launcher/web", include: ["**/*"], exclude: [] }
    ], globalExclude: []
  } };
}
async function run(config: PackConfig, out: string, dryRun = true) {
  return pack(filterFiles((await collect(config)).files, config), config, { outputDir: out, clean: true, dryRun });
}

describe("release input boundary", () => {
  it("opts in without changing generic worktree mode, and accepts committed new runtime assets", async () => {
    const f = fixture(); put(f.root, "launcher/web/new-runtime/deep/asset.avif"); f.commit();
    put(f.root, "docs/notes.md", "unrelated unfinished work\n");
    put(f.root, "launcher/web/warlord/node_modules/dependency/private.json");
    const cfg = parseConfig(f.config, f.root); expect(cfg.source.requireClean).toBe(true);
    const files = (await collect(cfg)).files;
    expect(files.some(file => file.includes("node_modules"))).toBe(false);
    const result = await run(cfg, f.out, false); expect(result.errors).toEqual([]);
    expect(fs.existsSync(path.join(f.out, "launcher/web/new-runtime/deep/asset.avif"))).toBe(true);
    expect(fs.readFileSync(path.join(f.out, "data/汉字 空格.json"), "utf8")).toBe('{ "ok": true }\n');
  });

  it.each(["data/untracked.json", "data/private.json"])("refuses selected unreviewed input %s", async file => {
    const f = fixture(); put(f.root, file);
    await expect(run(f.config, f.out)).rejects.toThrow(/未提交或被忽略/);
    expect(fs.existsSync(f.out)).toBe(false);
  });

  it("rejects dirty input even with assume-unchanged and never cleans the previous output", async () => {
    const f = fixture(); put(f.out, ".cf7-packer-output"); put(f.out, "keep.txt");
    git(f.root, "update-index", "--assume-unchanged", "data/汉字 空格.json");
    put(f.root, "data/汉字 空格.json", '{ "ok": false }\n');
    await expect(run(f.config, f.out, false)).rejects.toThrow(/冻结 HEAD 不一致/);
    expect(fs.readFileSync(path.join(f.out, "keep.txt"), "utf8")).toBe("release\n");
  });

  it("keeps deleted tracked input in the selector and rejects a manually incomplete selection", async () => {
    const f = fixture(); fs.rmSync(path.join(f.root, "data/汉字 空格.json"));
    expect((await collect(f.config)).files).toContain("data/汉字 空格.json");
    await expect(run(f.config, f.out)).rejects.toThrow(/输入缺失或不安全/);
    await expect(pack(filterFiles([], f.config), f.config, { outputDir: f.out, clean: true, dryRun: true }))
      .rejects.toThrow(/选择漏掉 HEAD 输入/);
  });

  it("exempts only outputs actually regenerated inside the package", async () => {
    const f = fixture(); const generated = new Set(["data/tooltip/tooltip-catalog.json"]);
    put(f.root, "data/tooltip/tooltip-catalog.json"); f.commit();
    put(f.root, "data/tooltip/tooltip-catalog.json", "stale output never read");
    const filtered = filterFiles((await collect(f.config)).files, f.config);
    const snapshot = await snapshotCleanInputs(filtered, f.config, generated);
    expect(snapshot?.rawHashes.has("data/tooltip/tooltip-catalog.json")).toBe(false);
    await expect(snapshotCleanInputs(filtered, f.config, new Set())).rejects.toThrow(/冻结 HEAD 不一致/);
  });

  it("fails if source bytes change while copying, including an already copied input", async () => {
    const f = fixture();
    const filtered = filterFiles((await collect(f.config)).files, f.config);
    const result = await pack(filtered, f.config, { outputDir: f.out, clean: true, dryRun: false,
      onProgress: event => { if (event.current === 1) put(f.root, "data/汉字 空格.json", "concurrent edit\n"); } });
    expect(result.errors.some(error => /期间输入发生变化/.test(error.error))).toBe(true);
  });

  it("rejects a HEAD move during the asynchronous final verification pass", async () => {
    const f = fixture();
    const filtered = filterFiles((await collect(f.config)).files, f.config);
    const snapshot = await snapshotCleanInputs(filtered, f.config, new Set());
    expect(snapshot).toBeDefined();
    // verifyCleanInputs checks HEAD synchronously, then yields to hash-object.
    // The commit preserves every selected byte but changes the release identity
    // before the asynchronous child callback can complete the gate.
    const verifying = verifyCleanInputs(snapshot, f.root);
    git(f.root, "commit", "--allow-empty", "-qm", "concurrent identity change");
    await expect(verifying).rejects.toThrow(/HEAD 发生变化/);
  });

  it.skipIf(process.platform === "win32")("rejects a symlink replacing a tracked runtime input", async () => {
    const f = fixture(); const file = path.join(f.root, "data/汉字 空格.json");
    fs.rmSync(file); fs.symlinkSync(path.join(f.root, "docs/notes.md"), file);
    await expect(run(f.config, f.out)).rejects.toThrow(/输入缺失或不安全/);
  });

  it("preserves Chinese git paths and freezes a moving ref for all blob reads", async () => {
    const f = fixture(); f.config.source = { ...f.config.source, mode: "git-tag", tag: "HEAD" };
    const collected = await collect(f.config);
    expect(collected.files).toContain("data/汉字 空格.json");
    let changed = false;
    const result = await pack(filterFiles(collected.files, f.config), f.config, {
      outputDir: f.out, clean: true, dryRun: false, onProgress: () => {
        if (!changed) { changed = true; put(f.root, "data/汉字 空格.json", "new HEAD\n"); f.commit(); }
      }
    });
    expect(result.errors).toEqual([]);
    expect(fs.readFileSync(path.join(f.out, "data/汉字 空格.json"), "utf8")).toBe('{ "ok": true }\n');
  });

  it("freezes the CLI/GUI engine ref before collection as well as copying", async () => {
    const f = fixture(); f.config.source = { ...f.config.source, mode: "git-tag", tag: "HEAD" };
    const engine = new PackerEngine(f.config); let changed = false;
    engine.on("log", event => {
      if (!changed && event.layer === "collector") {
        changed = true; put(f.root, "data/new-in-later-head.json"); f.commit();
      }
    });
    const result = await engine.run({ outputDir: f.out, clean: true, dryRun: false });
    expect(result.errors).toEqual([]);
    expect(result.copiedFiles).toBe(1);
    expect(fs.existsSync(path.join(f.out, "data/new-in-later-head.json"))).toBe(false);
  });
});

describe("Windows release paths", () => {
  it.each([["data/Foo.json", "data/foo.json"], ["data/a", "data/A/file.json"], ["data/../file"],
    ["data/CON.txt"], ["data/file."], ["data/file:stream"], ["/absolute/file"], ["data/ok", "data/ok"]])(
    "rejects aliases and unsafe paths: %j", (...files) => {
      expect(() => validateReleasePaths(files, "C:\\out", false)).toThrow();
    }
  );
  it("uses the real Windows destination budget and does not invent one for Linux", () => {
    const relative = "data/" + "a".repeat(248);
    expect(() => validateReleasePaths([relative], "C:\\o", true)).not.toThrow(); // 258
    expect(() => validateReleasePaths([relative], "C:\\out", true)).toThrow(/MAX_PATH/);
    expect(() => validateReleasePaths([relative], "/a/long/linux/workspace", false)).not.toThrow();
    expect(() => validateReleasePaths(["data/合法目录/合法名称.json"], "C:\\out", true)).not.toThrow();
  });
});
