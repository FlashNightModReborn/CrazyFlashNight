#!/usr/bin/env node
/**
 * 每日包运行时闭包审计。
 *
 * 打包层多数是白名单，历史上漏过 launcher/data/world-lighting 与
 * launcher/web 的三个合成表面页面，导致装机后启动崩溃 / 转场卡死。
 * 本脚本在出 zip 之前核对：
 *   1. 关键运行时文件与 runtime manifest；
 *   2. 实际 selector 的应收未收 / 应拒误收（复用配置，不维护第二份 exclude）；
 *   3. 页面 / CSS / JS 里能静态解析出的资源引用；
 *   4. 字体、书架发行引用的原始字节哈希链与转场图片目录清单；
 *   5. flashswf / sounds 的运行时扩展名对比、list.xml 注册项、BGM 曲目与关卡
 *      <Path> 交叉引用；新增生产引用缺失均失败。
 *
 * 生产引用即使在源码目录也不存在仍失败；历史例外必须逐项记录，禁止全局吞警告。
 *
 * 用法：node scripts/audit-runtime-closure.mjs --payload <打包目录> [--repo <仓库根>]
 * 退出码：0 通过；1 有缺口；2 参数错误。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { collect, loadConfig } from "../packages/core/dist/index.js";
import { compareReleaseSelection, auditStageRegistrations, resolveListRegistration } from "./release-selection.mjs";
import { auditBookshelfLibrary, auditTooltipPackage } from "./release-byte-contracts.mjs";
import { things0Files, verifyThings0Runtime } from "./things0-runtime.mjs";
import { verifyStageMotion } from "../../stage-motion/catalog.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultRepo = path.resolve(here, "../../..");

function arg(name, fallback) {
    const i = process.argv.indexOf("--" + name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const repoRoot = path.resolve(arg("repo", defaultRepo));
const payloadArg = arg("payload", "");
if (!payloadArg) {
    console.error("用法: node scripts/audit-runtime-closure.mjs --payload <打包目录> [--repo <仓库根>]");
    process.exit(2);
}
const payloadRoot = path.resolve(payloadArg);
if (!fs.existsSync(payloadRoot)) {
    console.error("打包目录不存在: " + payloadRoot);
    process.exit(2);
}

const failures = new Map();
function fail(group, message) {
    if (!failures.has(group)) failures.set(group, []);
    failures.get(group).push(message);
}

const warnings = [];
function warn(group, message) {
    warnings.push(group + ": " + message);
}

function walk(root) {
    const out = [];
    if (!fs.existsSync(root)) return out;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const full = path.join(root, entry.name);
        if (entry.isSymbolicLink()) fail("资源树包含链接", full);
        else if (entry.isDirectory()) out.push(...walk(full));
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

function relFrom(root, file) {
    return path.relative(root, file).split(path.sep).join("/");
}

function sha256(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function existsInPayload(relative) {
    return fs.existsSync(path.join(payloadRoot, relative.split("/").join(path.sep)));
}

// ── 1. 关键运行时文件 ───────────────────────────────────────────────

const REQUIRED = [
    "CRAZYFLASHER7MercenaryEmpire.exe",
    "CRAZYFLASHER7MercenaryEmpire.swf",
    "CRAZYFLASHER7MercenaryEmpire.bat",
    "Adobe Flash Player 20.exe",
    "config.toml",
    "config.xml",
    "crossdomain.xml",
    "hotkey_guard.exe",
    "launcher/web/bootstrap.html",
    "launcher/web/bootstrap-main.js",
    "launcher/web/overlay.html",
    "launcher/web/scene-transition.html",
    "launcher/web/composition-help.html",
    "launcher/web/composition-intelligence.html",
    "launcher/data/save_repair_dict.json",
    "launcher/data/save_schema.json",
    "launcher/data/guidance-catalog.json",
    "launcher/data/tutorial-journeys.json",
    "launcher/data/scene-transition/catalog.manifest.json",
    "launcher/data/world-lighting/preset.json",
    "launcher/data/world-lighting/render-schedule.json",
    "launcher/agent-assets/lore/public-companion.v1.json",
    "fonts/fonts.xml",
    "fonts/fonts.xsd",
    "sounds/bgm_list.xml",
    "flashswf/portraits/list.xml",
    ...things0Files,
    "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll",
    "runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe",
    "runtime/cf7-runtime-manifest.tsv",
    "config/build/runtime-release-consensus.json",
    "scripts/asLoader.swf",
    "scripts/asLoaderShared.swf",
    "scripts/asLoaderLogic.swf",
    "data/rewards/choice-rewards.runtime.json",
    "fscommand/launch_rag.bat",
    "launcher/scripts/dist/tooltip-bundle.js",
    "launcher/scripts/dist/tooltip-catalog-compiler.js",
    "data/combat_visuals/bullet_styles.v2.json",
    "data/combat_visuals/bullets-atlas.v2.png",
    "data/combat_visuals/effects.v1.json",
    "launcher/web/modules/minigames/warlord/runtime/main.js",
];
for (const relative of REQUIRED) {
    if (!existsInPayload(relative)) fail("关键运行时文件缺失", relative);
}

try {
    const audit = verifyThings0Runtime(file => fs.readFileSync(path.join(payloadRoot, file)));
    console.log("[things0]", audit);
} catch (error) {
    fail("主角动作库或外置音效不完整", error.message);
}

// 运行时状态不得进包：这些文件由游戏/后端按玩家写入，打包会覆盖玩家自己的数据。
const FORBIDDEN = [
    "data/task/agent_tasks.json",
    "data/task/text/agent_text.json",
    "data/rag/npc_state_db.json",
    "data/rag/sync_state.json",
];
for (const relative of FORBIDDEN) {
    if (existsInPayload(relative)) fail("运行时状态不应进包", relative);
}
const ragDir = path.join(payloadRoot, "data", "rag");
if (fs.existsSync(ragDir)) fail("运行时状态不应进包", "data/rag/ 不得进包（包括空目录）");
// 与 install.ps1 的防覆盖边界一致：不收玩家状态、个人配置或凭据。
const privatePath = /^(?:data\/rag(?:\/|$)|saves(?:\/|$)|launcher\/webview2[^/]*userdata(?:\/|$))|(?:^|\/)(?:agent_tasks\.json|agent_text\.json|launcher_user_prefs\.json|\.env(?:\.[^/]*)?|credentials(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|id_rsa|id_ed25519)$|\.(?:sol|db(?:-wal|-shm|-journal)?|sqlite3?(?:-wal|-shm|-journal)?|pfx|p12|pem|key)$|\.(?:local|user)\.(?:json|toml|xml|ya?ml)$/i;
for (const file of walk(payloadRoot)) {
    const relative = relFrom(payloadRoot, file);
    if (privatePath.test(relative)) fail("个人数据或凭据不应进包", relative);
}

// 动态文件族：新增文件名不需要改审计，但不能整个族为空
function requireNonEmpty(group, relativeDir, filter) {
    const dir = path.join(payloadRoot, relativeDir.split("/").join(path.sep));
    const files = walk(dir).filter((f) => !filter || filter(f));
    if (files.length === 0) fail(group, relativeDir + "/ 为空或不存在");
}
requireNonEmpty("关键运行时文件缺失", "launcher/scripts/dist", (f) => f.endsWith(".js"));
requireNonEmpty("关键运行时文件缺失", "tools/dotnet-runtime", (f) => f.toLowerCase().endsWith(".exe"));
for (const exe of ["pbrain-rapfi-windows-avx2.exe", "pbrain-rapfi-windows-sse.exe"]) {
    if (!existsInPayload("tools/rapfi/" + exe)) fail("关键运行时文件缺失", "tools/rapfi/" + exe);
}

// ── 2. runtime 目录与 manifest ─────────────────────────────────────

const manifestPath = path.join(payloadRoot, "runtime", "cf7-runtime-manifest.tsv");
// 每日包搬运现役发布字节，不重新做发布、不要求 source-ahead 必须部署。
// 官方 IntegrityOnly 仍严格核每条 size/SHA256、精确文件集、identity 与 closure；
// 再用当前仓库逐字节对照绑定现役部署，不能把此结果冒充签名/发布资格。
const verifier = path.join(repoRoot, "tools", "verify-runtime-bundle-v2.ps1");
if (!fs.existsSync(verifier)) {
    fail("官方 runtime 校验", "缺 " + verifier);
} else {
    const checked = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", verifier, "-ProjectRoot", repoRoot, "-DeploymentRoot", payloadRoot, "-IntegrityOnly"],
        { encoding: "utf8", timeout: 180_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    if (checked.error || checked.status !== 0) {
        fail("官方 runtime 校验", checked.error?.message || checked.stdout + checked.stderr);
    } else {
        console.log(checked.stdout.trim());
    }
}

const deploymentRoots = ["CRAZYFLASHER7MercenaryEmpire.exe", "config/build/runtime-release-consensus.json"];
// Same actual-artifact gate used by production policy and npm pack. In
// particular, stale Core or a copied old Web tree cannot borrow current JSON.
const settingsSchema = spawnSync(process.execPath, [path.join(repoRoot, "tools/generate-settings-authority-schema.js"), "--check"],
    { encoding: "utf8", timeout: 30_000, windowsHide: true });
const settingsCompat = settingsSchema.status === 0 && !settingsSchema.error
    ? spawnSync(process.env.CF7_DOTNET_EXE || "dotnet", ["run", path.join(repoRoot, "tools/assert-settings-compat.cs"),
        "--", repoRoot, payloadRoot, payloadRoot],
        { encoding: "utf8", cwd: repoRoot, timeout: 180_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
    : settingsSchema;
if (settingsCompat.error || settingsCompat.status !== 0) {
    fail("设置实际产物兼容性", settingsCompat.error?.message || settingsCompat.stdout + settingsCompat.stderr);
} else console.log(settingsCompat.stdout.trim());

const repoRuntime = [...deploymentRoots, ...walk(path.join(repoRoot, "runtime")).map((f) => relFrom(repoRoot, f))];
const payloadRuntime = [...deploymentRoots, ...walk(path.join(payloadRoot, "runtime")).map((f) => relFrom(payloadRoot, f))];
const repoSet = new Set(repoRuntime);
const payloadSet = new Set(payloadRuntime);
for (const relative of repoRuntime) {
    const source = path.join(repoRoot, relative);
    const target = path.join(payloadRoot, relative);
    if (!payloadSet.has(relative) || !fs.existsSync(target)) fail("runtime 部署与仓库不一致", "缺 " + relative);
    else if (!fs.existsSync(source) || fs.statSync(source).size !== fs.statSync(target).size || sha256(source) !== sha256(target)) {
        fail("runtime 部署与仓库不一致", "字节不同 " + relative);
    }
}
for (const relative of payloadRuntime) {
    if (!repoSet.has(relative)) fail("runtime 部署与仓库不一致", "多 " + relative);
}
try {
    const consensus = JSON.parse(fs.readFileSync(path.join(payloadRoot, deploymentRoots[1]), "utf8").replace(/^\uFEFF/, ""));
    const metadata = Object.fromEntries(fs.readFileSync(manifestPath, "utf8").split(/\r?\n/)
        .map(line => line.split("\t")).filter(fields => fields.length === 2));
    if (consensus.schema !== "cf7-runtime-release-consensus.v2") throw new Error("需要 v2 consensus");
    for (const field of ["artifactSourceHash", "producerRecipeHash", "toolchainLockHash", "buildIdentityHash", "payloadClosureHash"]) {
        if (String(consensus[field]).toUpperCase() !== String(metadata[field]).toUpperCase()) throw new Error(field + " 与 manifest 不符");
    }
    if (String(consensus.manifestSha256).toLowerCase() !== sha256(manifestPath)) throw new Error("manifestSha256 不符");
} catch (error) {
    fail("consensus 与 manifest 绑定", error.message);
}

// ── 3. 用实际 selector 做双向集合审计，排除规则只在 pack.config.yaml 维护 ──
const config = loadConfig(path.join(here, "../pack.config.yaml"));
config.source = { ...config.source, mode: "worktree", tag: null, repoRoot,
    requireClean: true };
const collected = await collect(config);
const payloadPaths = walk(payloadRoot).map(file => relFrom(payloadRoot, file));
const producer = createRequire(import.meta.url)("../../tooltip-catalog.cjs");
const generated = payloadPaths.includes(producer.compilerPath)
    ? [producer.catalogPath, producer.receiptPath, producer.archivePath] : [];
const selection = compareReleaseSelection(config, collected.files, payloadPaths, generated);
for (const relative of selection.missing) fail("selector 应收未收", relative);
for (const relative of selection.unexpected) fail("selector 应拒误收", relative);
// A selector cannot detect a path absent from its own allowlist. The isolated
// runner lives outside launcher/web, so the Web reference scan misses it too.
try {
    verifyStageMotion(payloadRoot, repoRoot);
} catch (error) {
    fail("过场播放器或影片清单", error.message);
}
const bookshelf = auditBookshelfLibrary(payloadRoot);
for (const message of bookshelf.failures) fail("书架字节契约", message);
const tooltip = auditTooltipPackage(payloadRoot);
for (const message of tooltip.failures) fail("Tooltip 字节契约", message);
// Reuse the sandtable's own exact runtime/vendor manifest verifier on package bytes.
const warlordVerifier = path.join(defaultRepo, "launcher/web/modules/minigames/warlord/tools/verify-runtime.mjs");
const warlord = spawnSync(process.execPath, [warlordVerifier, "--root",
    path.join(payloadRoot, "launcher/web/modules/minigames/warlord")],
    { encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024 });
if (warlord.error || warlord.status !== 0) fail("军阀沙盘派生闭包", warlord.error?.message || warlord.stdout + warlord.stderr);

// ── 4. 页面 / CSS / JS 资源引用 ─────────────────────────────────────

function resolveWebRef(baseDir, webRootDir, ref) {
    // 以 / 开头是相对 Web 虚拟主机根，而不是磁盘根。
    return ref.startsWith("/")
        ? path.resolve(webRootDir, ref.slice(1))
        : path.resolve(baseDir, ref);
}

const webRoot = path.join(payloadRoot, "launcher", "web");
const pages = walk(webRoot).filter(
    (f) => f.endsWith(".html") && path.dirname(f) === webRoot
);
for (const page of pages) {
    const html = fs.readFileSync(page, "utf8");
    const refs = [];
    for (const m of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) refs.push(m[1]);
    for (const ref of refs) {
        if (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref)) continue;
        const clean = ref.split("?")[0].split("#")[0];
        if (!clean) continue;
        const target = resolveWebRef(path.dirname(page), webRoot, clean);
        if (!fs.existsSync(target)) fail("页面引用缺失", relFrom(payloadRoot, page) + " -> " + ref);
    }
}

for (const css of walk(webRoot).filter((f) => f.endsWith(".css"))) {
    const text = fs.readFileSync(css, "utf8");
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        const ref = m[1].trim();
        if (/^(?:[a-z]+:|\/\/|#|data:|%23)/i.test(ref)) continue;
        const clean = ref.split("?")[0].split("#")[0];
        if (!clean) continue;
        const target = resolveWebRef(path.dirname(css), webRoot, clean);
        if (!fs.existsSync(target)) fail("CSS 引用缺失", relFrom(payloadRoot, css) + " -> " + ref);
    }
}

const JS_PREFIXES = ["assets/", "content/", "generated/", "config/", "help/", "icons/", "lib/", "modules/"];
const JS_EXT = "json|md|js|css|png|webp|avif|webm|wasm|svg|html|xml|woff2?|ttf|otf|flv|swf|mp3|wav|ogg";
const jsRefRe = new RegExp("['\"]([^'\"\\s]{2,200}?\\.(?:" + JS_EXT + "))['\"]", "g");
for (const script of walk(webRoot).filter((f) => f.endsWith(".js"))) {
    const text = fs.readFileSync(script, "utf8");
    for (const m of text.matchAll(jsRefRe)) {
        const ref = m[1];
        if (!JS_PREFIXES.some((p) => ref.startsWith(p))) continue;
        if (ref.includes("${") || ref.includes("://")) continue;
        const clean = ref.split("?")[0].split("#")[0];
        const relativeToFile = resolveWebRef(path.dirname(script), webRoot, clean);
        const relativeToWeb = path.resolve(webRoot, clean);
        if (fs.existsSync(relativeToFile) || fs.existsSync(relativeToWeb)) continue;
        fail("JS 资源引用缺失", relFrom(payloadRoot, script) + " -> " + ref);
    }
}

// ── 5. 字体哈希链 ─────────────────────────────────────────────────

const repoFontsXml = path.join(repoRoot, "fonts", "fonts.xml");
const payloadFontsXml = path.join(payloadRoot, "fonts", "fonts.xml");
if (fs.existsSync(repoFontsXml) && fs.existsSync(payloadFontsXml)) {
    if (sha256(repoFontsXml) !== sha256(payloadFontsXml)) {
        fail("字体哈希链", "fonts/fonts.xml 与仓库字节不一致（压缩会破坏 sourceSha256 校验）");
    }
}
const projectionPath = path.join(payloadRoot, "launcher", "web", "generated", "font-catalog.json");
if (fs.existsSync(projectionPath) && fs.existsSync(payloadFontsXml)) {
    try {
        const projection = JSON.parse(fs.readFileSync(projectionPath, "utf8"));
        if (projection.sourceSha256 !== sha256(payloadFontsXml)) {
            fail("字体哈希链", "font-catalog.json 的 sourceSha256 与 fonts.xml 不一致");
        }
    } catch (error) {
        fail("字体哈希链", "font-catalog.json 解析失败: " + error.message);
    }
}

// ── 6. 转场图片目录清单 + world-lighting 引用 ──────────────────────

const transitionManifest = path.join(payloadRoot, "launcher", "data", "scene-transition", "catalog.manifest.json");
if (fs.existsSync(transitionManifest)) {
    try {
        const manifest = JSON.parse(fs.readFileSync(transitionManifest, "utf8"));
        for (const image of manifest.images || []) {
            if (!image.asset) continue;
            const target = path.join(webRoot, image.asset.split("/").join(path.sep));
            if (!fs.existsSync(target)) {
                fail("转场目录清单", "缺 " + image.asset);
            } else if (image.sha256 && sha256(target) !== image.sha256) {
                fail("转场目录清单", image.asset + " 的 sha256 与清单不一致");
            }
        }
    } catch (error) {
        fail("转场目录清单", "catalog.manifest.json 解析失败: " + error.message);
    }
}

const lightingPreset = path.join(payloadRoot, "launcher", "data", "world-lighting", "preset.json");
if (fs.existsSync(lightingPreset)) {
    try {
        const preset = JSON.parse(fs.readFileSync(lightingPreset, "utf8"));
        if (preset.file && !fs.existsSync(path.join(path.dirname(lightingPreset), preset.file))) {
            fail("world-lighting 引用", "preset.json 引用的 " + preset.file + " 不存在");
        }
    } catch (error) {
        fail("world-lighting 引用", "preset.json 解析失败: " + error.message);
    }
}

function existsInRepo(relative) {
    return fs.existsSync(path.join(repoRoot, relative.split("/").join(path.sep)));
}

// ── 8. list.xml 注册项 ────────────────────────────────────────────

function stripXmlComments(text) {
    return text.replace(/<!--[\s\S]*?-->/g, "");
}

// The daily target is Windows. boy/king/pig intentionally resolve to Boy/King/Pig.swf;
// do not turn Linux filesystem casing into three invented missing-asset exceptions.
const payloadReferenceFiles = new Set(payloadPaths.map(relative => relative.toLowerCase()));
const sourceReferenceFiles = new Set(collected.files.map(relative => relative.toLowerCase()));

// list.xml 中指向运行时状态的项：数据层已明确排除，加载器也支持文件缺失。
const INTENTIONALLY_ABSENT = new Set([
    "data/task/agent_tasks.json",
    "data/task/text/agent_text.json",
]);

for (const listFile of walk(payloadRoot).filter((f) => path.basename(f) === "list.xml")) {
    const rel = relFrom(payloadRoot, listFile);
    const text = stripXmlComments(fs.readFileSync(listFile, "utf8")).replace(/^\uFEFF/, "");
    for (const m of text.matchAll(/>([^<>]+)</g)) {
        const name = m[1].trim();
        if (!name || name.startsWith("<?") || name.includes("\n")) continue;
        const targetRel = path.posix.normalize(path.posix.join(path.posix.dirname(rel), name));
        if (INTENTIONALLY_ABSENT.has(targetRel)) continue;
        // StageAdmissionCatalog consumes each registered folder/ __list__.xml, not just an empty directory.
        const reference = rel === "data/stages/list.xml" ? name + "/__list__.xml" : name;
        const where = resolveListRegistration(rel, name, payloadReferenceFiles, sourceReferenceFiles);
        if (where === "payload") continue;
        if (where === "repo") fail("list.xml 注册项缺失", rel + " -> " + name);
        else fail("list.xml 无来源引用", rel + " -> " + reference);
    }
}

const stages = auditStageRegistrations(payloadRoot, repoRoot);
for (const message of stages.failures) fail("关卡注册闭包", message);
for (const message of stages.warnings) warn("已确认历史缺项", message);

// ── 9. BGM 曲目 ───────────────────────────────────────────────────

const bgmPath = path.join(payloadRoot, "sounds", "bgm_list.xml");
if (fs.existsSync(bgmPath)) {
    const text = stripXmlComments(fs.readFileSync(bgmPath, "utf8")).replace(/^\uFEFF/, "");
    for (const m of text.matchAll(/<url>([^<]+)<\/url>/g)) {
        const ref = m[1].trim();
        if (!ref || ref === "stop") continue;
        if (existsInPayload(ref)) continue;
        if (existsInRepo(ref)) fail("BGM 曲目缺失", ref);
        else fail("BGM 无来源引用", ref);
    }
}

// ── 10. 关卡 <Path> 等仓库相对路径引用 ────────────────────────────

const DATA_REF_PREFIX = /^(flashswf|sounds|fonts|launcher|data|config)\//;
for (const xml of walk(path.join(payloadRoot, "data")).filter((f) => f.endsWith(".xml"))) {
    const text = stripXmlComments(fs.readFileSync(xml, "utf8"));
    for (const m of text.matchAll(/<Path>([^<]+)<\/Path>/g)) {
        const ref = m[1].trim().replace(/\\/g, "/");
        if (!DATA_REF_PREFIX.test(ref)) continue;
        if (existsInPayload(ref)) continue;
        if (existsInRepo(ref)) fail("数据资源引用缺失", relFrom(payloadRoot, xml) + " -> " + ref);
        else fail("数据无来源引用", relFrom(payloadRoot, xml) + " -> " + ref);
    }
}

// ── 汇总 ──────────────────────────────────────────────────────────

if (warnings.length > 0) {
    console.warn("[闭包审计] 告警（不影响出包）：");
    for (const item of warnings) console.warn("  - " + item);
}

if (failures.size === 0) {
    console.log("[闭包审计] 通过：" + payloadRoot);
    process.exit(0);
}

let total = 0;
console.error("[闭包审计] 发现缺口：" + payloadRoot);
for (const [group, items] of failures) {
    console.error("  " + group + "（" + items.length + "）");
    for (const item of items) console.error("    - " + item);
    total += items.length;
}
console.error("总计 " + total + " 项。先修打包配置，再重出包。");
process.exit(1);
