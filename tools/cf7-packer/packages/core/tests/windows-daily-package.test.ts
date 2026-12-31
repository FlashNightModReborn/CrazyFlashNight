import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { stageFixture } from "./stage-motion-fixture.js";

// @ts-expect-error Same JavaScript parser as the shipping payload check.
import { verifyThings0Runtime } from "../../../scripts/things0-runtime.mjs";

const tool = path.resolve(import.meta.dirname, "../../..");
const repo = path.resolve(tool, "../..");
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex").toUpperCase();
const q = (s: string) => "'" + s.replace(/'/g, "''") + "'";
let scratch: string;
let bootstrap: Buffer;
let managedCore: Buffer;
function write(root: string, name: string, content: string | Buffer) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}
function ps(command: string, timeout = 60_000) {
  return spawnSync("powershell.exe", ["-NoProfile", "-InputFormat", "None", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
    Buffer.from("chcp.com 65001 > $null; $ErrorActionPreference='Stop'; " + command, "utf16le").toString("base64")],
  { encoding: "utf8", timeout, maxBuffer: 4 * 1024 * 1024 });
}
function text(result: ReturnType<typeof ps>) { return result.stdout + result.stderr + (result.error?.message ?? ""); }
function ok(result: ReturnType<typeof ps>) { expect(result.status, text(result)).toBe(0); }
function fixture() { return fs.mkdtempSync(path.join(scratch, "case-")); }

const required = [
  "CRAZYFLASHER7MercenaryEmpire.swf", "CRAZYFLASHER7MercenaryEmpire.bat", "Adobe Flash Player 20.exe",
  "config.toml", "config.xml", "crossdomain.xml", "hotkey_guard.exe",
  "scripts/asLoader.swf", "scripts/asLoaderShared.swf", "scripts/asLoaderLogic.swf", "scripts/asLoader.settings-compat.json",
  "data/rewards/choice-rewards.runtime.json", "fscommand/launch_rag.bat",
  "launcher/web/bootstrap.html", "launcher/web/bootstrap-main.js", "launcher/web/overlay.html",
  "launcher/web/scene-transition.html", "launcher/web/composition-help.html", "launcher/web/composition-intelligence.html",
  "launcher/scripts/dist/tooltip-bundle.js", "launcher/scripts/dist/tooltip-catalog-compiler.js",
  "data/combat_visuals/bullet_styles.v2.json", "data/combat_visuals/bullets-atlas.v2.png", "data/combat_visuals/effects.v1.json",
  "launcher/web/modules/minigames/warlord/runtime/main.js",
  "launcher/data/save_repair_dict.json", "launcher/data/guidance-catalog.json",
  "launcher/data/tutorial-journeys.json", "launcher/data/scene-transition/catalog.manifest.json",
  "launcher/data/world-lighting/preset.json", "launcher/data/world-lighting/render-schedule.json",
  "launcher/agent-assets/lore/public-companion.v1.json", "fonts/fonts.xml", "fonts/fonts.xsd", "sounds/bgm_list.xml",
  "flashswf/portraits/list.xml", "launcher/scripts/dist/test.js", "tools/dotnet-runtime/installer.exe",
  "tools/rapfi/pbrain-rapfi-windows-avx2.exe", "tools/rapfi/pbrain-rapfi-windows-sse.exe", "data/中文目录/中文数据.xml"
];
function runtime(root: string, extra = false) {
  write(root, "CRAZYFLASHER7MercenaryEmpire.exe", bootstrap);
  write(root, "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", managedCore);
  write(root, "runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe", "never-executed");
  if (extra) write(root, "runtime/old.dll", "retired-runtime");
  const names = ["CRAZYFLASHER7MercenaryEmpire.exe", "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", "runtime/CRAZYFLASHER7MercenaryEmpire.Core.exe", ...(extra ? ["runtime/old.dll"] : [])].sort();
  const rows = names.map(name => {
    const bytes = fs.readFileSync(path.join(root, name));
    return `${name}\t${bytes.length}\t${sha(bytes)}`;
  });
  const identity = { artifactSourceHash: "A".repeat(64), producerRecipeHash: "B".repeat(64), toolchainLockHash: "C".repeat(64) };
  const metadata = { publishMode: "framework-dependent", ...identity, toolchainBaseline: "fixture",
    buildIdentityHash: sha(Object.entries(identity).map(([k, v]) => `${k}\t${v}\n`).join("")),
    payloadClosureHash: sha(rows.join("\n") + "\n") };
  const manifest = "cf7-runtime-manifest-v2\n" + Object.entries(metadata).map(([k, v]) => `${k}\t${v}\n`).join("") + rows.map(r => `file\t${r}\n`).join("");
  write(root, "runtime/cf7-runtime-manifest.tsv", manifest);
  write(root, "config/build/runtime-release-consensus.json", JSON.stringify({ schema: "cf7-runtime-release-consensus.v2", ...metadata, manifestSha256: sha(manifest) }));
}
function payload(root: string) {
  for (const name of required) write(root, name, name.endsWith(".json") ? "{}" : name.endsWith(".xml") ? "<root/>" : "fixture");
  write(root, "data/stages/list.xml", "<root><stages>fixture</stages></root>");
  write(root, "data/stages/fixture/__list__.xml", "<Stages><StageInfo><Name>stage</Name><Type>无限过图</Type></StageInfo></Stages>");
  write(root, "data/stages/fixture/stage.xml", "<StageInfo/>");
  runtime(root);
  // Real managed metadata, synthetic CS6-origin records: this fixture exercises
  // packaging admission and never claims a native Flash compilation.
  const schema = fs.readFileSync(path.join(repo, "launcher/src/Save/SettingsCanonical.Schema.cs"), "utf8");
  const contract: Record<string, string | number> = {};
  for (const name of ["Protocol", "CanonicalSchema", "ReceiptSchema", "DigestSchema", "KeySchema"]) {
    contract[name[0].toLowerCase() + name.slice(1)] = Number(schema.match(new RegExp(`const int ${name} = (\\d+);`))![1]);
  }
  contract.contractFingerprint = schema.match(/const string ContractFingerprint = "([0-9a-f]{64})"/)![1];
  const modules = Object.fromEntries(Object.entries({resident: "asLoader.swf", shared: "asLoaderShared.swf", boot: "asLoaderLogic.swf"}).map(([name, file]) => {
    const hash = sha(fs.readFileSync(path.join(root, "scripts", file))).toLowerCase();
    return [name, {sha256: hash, compileOrigin: {run: "20261219T000000Z-" + "e".repeat(32), module: name,
      sha256: hash, buildKey: "b".repeat(64), compilerErrors: 0, compilerWarnings: 0, retry32K: 0,
      compilerSha256: "c".repeat(64), outputSha256: "d".repeat(64), consoleSha256: "e".repeat(64), effectiveInputsSha256: "f".repeat(64)}}];
  }));
  const compiledInput = (module: string, name: string) => {
    const bytes = fs.readFileSync(path.join(repo, name));
    return {module, path: name, sha256: sha(bytes).toLowerCase(),
      textSha256: sha(bytes.toString("utf8").replace(/\r\n/g, "\n")).toLowerCase()};
  };
  write(root, "scripts/asLoader.settings-compat.json", JSON.stringify({schema: "cf7-asloader-settings-compatibility.v1", state: "compiled",
    sourceSnapshotId: "a".repeat(64), contract, modules, compiledInputs: {
      schema: compiledInput("shared", "scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as"),
      bootstrap: compiledInput("boot", "scripts/通信/通信_fs_bootstrap.as")
    }}));
  write(root, "launcher/web/modules/panels-lazy-registry.js", "Panels.registerLazy('settings',['modules/settings-runtime.js'],noop);");
  write(root, "launcher/web/modules/settings-runtime.js", "// fixture settings Web");
  const catalog = Buffer.from('{"books":[]}\n');
  const original = Buffer.from("fixture-original-swf");
  write(root, "launcher/web/assets/bookshelf/catalog.json", catalog);
  write(root, "flashswf/originals/crazy-flasher-1.swf", original);
  const warlordRoot = "launcher/web/modules/minigames/warlord/";
  const warlordPaths = ["runtime/main.js", "vendor/three.module.min.js", "vendor/three.core.min.js", "vendor/three-LICENSE.txt"];
  const warlord = JSON.parse(fs.readFileSync(path.join(repo, warlordRoot, "runtime-manifest.json"), "utf8"));
  warlord.files = warlordPaths.map(name => {
    write(root, warlordRoot + name, "fixture-warlord");
    const bytes = fs.readFileSync(path.join(root, warlordRoot + name));
    return { path: name, bytes: bytes.length, sha256: sha(bytes) };
  });
  write(root, warlordRoot + "runtime-manifest.json", JSON.stringify(warlord));
  const tooltipSource = "data/rewards/choice-rewards.runtime.json";
  const tooltip = JSON.stringify({ contentVersion: "sha256:" + "d".repeat(64), items: [] });
  write(root, "data/tooltip/tooltip-catalog.json", tooltip);
  write(root, "data/tooltip/tooltip-catalog.manifest.json", JSON.stringify({
    version: 1, output: "data/tooltip/tooltip-catalog.json", contentVersion: "sha256:" + "d".repeat(64),
    outputSha256: sha(tooltip).toLowerCase(), sourceFiles: { [tooltipSource]: sha(fs.readFileSync(path.join(root, tooltipSource))).toLowerCase() }
  }));
  write(root, "launcher/web/generated/archive-equipment.json", "{}");
  write(root, "launcher/web/assets/bookshelf/library-manifest.json", JSON.stringify({
    schema: "bookshelf-library.v1", files: { "catalog.json": { bytes: catalog.length, sha256: sha(catalog).toLowerCase() } },
    totalBytes: catalog.length, originalMovie: { file: "flashswf/originals/crazy-flasher-1.swf", bytes: original.length, sha256: sha(original).toLowerCase() }
  }));
}
function copyOfficial(root: string) {
  for (const name of ["verify-runtime-bundle-v2.ps1", "runtime-build-common.ps1", "runtime-build-v2-common.ps1", "asloader-module-catalog.js", "asloader-modules.json", "assert-settings-compat.cs", "generate-settings-authority-schema.js"]) {
    write(root, "tools/" + name, fs.readFileSync(path.join(repo, "tools", name)));
  }
  for (const name of ["launcher/contracts/settings-authority.v2.json", "launcher/src/Save/SettingsCanonical.Schema.cs",
    "launcher/src/Guardian/GameLaunchFlow.SettingsRecovery.cs",
    "scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as", "scripts/通信/通信_fs_bootstrap.as"]) write(root, name, fs.readFileSync(path.join(repo, name)));
}
function fixtureGit(source: string, args: string[]) {
  const result = spawnSync("git", ["-C", source, ...args], { encoding: "utf8", timeout: 15_000 });
  expect(result.status, result.stderr + (result.error?.message ?? "")).toBe(0);
}
function commitFixture(source: string) {
  fixtureGit(source, ["add", "."]);
  fixtureGit(source, ["-c", "user.name=CF7 fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "fixture"]);
}
// The two-hop RSL test needs valid SWFs. Discover the real dependency set
// once, then copy it only into closure fixtures. Installer tests stay tiny.
const playerFiles = new Set<string>();
function copyPlayerFiles(source: string) {
  if (!playerFiles.size) {
    verifyThings0Runtime((file: string) => {
      playerFiles.add(file);
      return fs.readFileSync(path.join(repo, file));
    });
  }
  for (const file of playerFiles) {
    const dst = path.join(source, file);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(repo, file), dst);
  }
}
function auditFixture() {
  const root = fixture();
  const source = path.join(root, "repo");
  const target = path.join(root, "payload");
  payload(source);
  copyPlayerFiles(source);
  fs.cpSync(source, target, { recursive: true });
  stageFixture(source, target);
  copyOfficial(source);
  // 生产审计必须在真实冻结 Git 输入上工作；fixture 同样建立完整小树，不按缺 .git 放宽门。
  fixtureGit(source, ["init", "--quiet"]);
  fixtureGit(source, ["config", "core.autocrlf", "false"]);
  commitFixture(source);
  return { root, source, target };
}
function audit(source: string, target: string) {
  return spawnSync(process.execPath, [path.join(tool, "scripts/audit-runtime-closure.mjs"), "--repo", source, "--payload", target],
    { encoding: "utf8", timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
}
function installFixture() {
  const root = fixture();
  const bundle = path.join(root, "bundle");
  const game = path.join(root, "sandbox-game");
  payload(path.join(bundle, "resources"));
  write(bundle, "install.ps1", fs.readFileSync(path.join(tool, "sfx/install.ps1")));
  write(bundle, "CFN-RAG-v3.0.1.exe", bootstrap);
  write(bundle, "CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll", "new-unity");
  write(game, "CrazyFlasher7StandAloneStarter.exe", "original-shell");
  runtime(path.join(game, "resources"), true);
  write(game, "resources/config.xml", "old-config");
  write(game, "CFN-RAG-v3.0.0.exe", "old-rag");
  write(game, "CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll", "old-unity");
  const protectedFiles = ["resources/data/rag/agent_saves/slot/agent_tasks.json", "resources/data/task/agent_tasks.json", "resources/saves/player.json", "resources/launcher_user_prefs.json", "resources/original/base.swf", "personal.txt"];
  for (const name of protectedFiles) write(game, name, "player:" + name);
  return { root, bundle, game, protectedFiles };
}
function install(f: ReturnType<typeof installFixture>) {
  return ps(`& ${q(path.join(f.bundle, "install.ps1"))} -GamePath ${q(f.game)} -NoPause -VerifyTimeoutSeconds 1`);
}
function checkPlayers(f: ReturnType<typeof installFixture>) {
  for (const name of f.protectedFiles) expect(fs.readFileSync(path.join(f.game, name), "utf8")).toBe("player:" + name);
}
function buildFixture(mutateProducerDuringPack = false) {
  const f = auditFixture();
  const fixtureTool = path.join(f.source, "tools/cf7-packer");
  for (const name of ["sfx/install.ps1", "sfx/DailyWindow.cs", "sfx/build-windows-zip.ps1", "sfx/prepare-player-acceptance.ps1"]) {
    write(fixtureTool, name, fs.readFileSync(path.join(tool, name)));
  }
  // 审计仍执行生产模块（含真实 selector/config/字节合同）；避免复制依赖树进入 fixture。
  write(fixtureTool, "scripts/audit-runtime-closure.mjs", `import ${JSON.stringify(pathToFileURL(path.join(tool, "scripts/audit-runtime-closure.mjs")).href)};`);
  write(fixtureTool, "assets/CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll", "unity");
  // 只替代昂贵的 npm 上游采集；构建、官方校验、ZipFile、解压和安装均执行生产脚本。
  write(fixtureTool, "package.json", JSON.stringify({ scripts: { pack: "node fixture-pack.cjs" } }));
  write(fixtureTool, "pack.config.yaml", fs.readFileSync(path.join(tool, "pack.config.yaml")));
  const mutation = mutateProducerDuringPack ? "fs.appendFileSync('sfx/install.ps1','\\n# fixture concurrent producer edit\\n');" : "";
  write(fixtureTool, "fixture-pack.cjs", `const fs=require('fs'); const a=process.argv; if(!a.includes('--require-worktree')) process.exit(7); const out=a[a.indexOf('--output')+1]; fs.cpSync(${JSON.stringify(f.target)},out,{recursive:true}); fs.writeFileSync('pack-called',out);${mutation}`);
  commitFixture(f.source);
  const rag = write(f.root, "CFN-RAG-v3.0.1.exe", bootstrap);
  const out = path.join(f.root, "zip-output");
  return { ...f, fixtureTool, rag, out };
}
function build(f: ReturnType<typeof buildFixture>, args = `-RagExe ${q(f.rag)}`) {
  return ps(`& ${q(path.join(f.fixtureTool, "sfx/build-windows-zip.ps1"))} -Version fixture -OutDir ${q(f.out)} ${args}`, 90_000);
}

describe.skipIf(process.platform !== "win32")("Windows 每日 ZIP 与局部升级（隔离 fixture，不运行游戏）", () => {
  beforeAll(() => {
    const base = fs.existsSync("E:\\") ? "E:\\cf7-daily-tests" : path.join(os.tmpdir(), "cf7-daily-tests");
    fs.mkdirSync(base, { recursive: true });
    scratch = fs.mkdtempSync(path.join(base, "case-"));
    const exe = path.join(scratch, "fixture-bootstrap.exe");
    const code = `using System; using System.IO; using System.Threading; public class Probe { public static int Main(string[] a) { if(a.Length!=1 || a[0]!="--verify-only") return 64; if(File.Exists("fixture-timeout")) Thread.Sleep(10000); if(File.Exists("fixture-fail")) return 23; Console.WriteLine("fixture verify-only executed"); return 0; } }`;
    ok(ps(`Add-Type -TypeDefinition ${q(code)} -OutputAssembly ${q(exe)} -OutputType ConsoleApplication`));
    bootstrap = fs.readFileSync(exe);
    const dll = path.join(scratch, "fixture-core.dll");
    const settingsSchema = fs.readFileSync(path.join(repo, "launcher/src/Save/SettingsCanonical.Schema.cs"), "utf8");
    const handshake = fs.readFileSync(path.join(repo, "launcher/src/Guardian/GameLaunchFlow.SettingsRecovery.cs"), "utf8");
    const constant = handshake.match(/internal\s+const\s+int\s+SaveStoreProtocol\s*=\s*[1-9]\d*\s*;/g);
    expect(constant).toHaveLength(1);
    const core = settingsSchema + "\nnamespace CF7Launcher.Guardian { internal class GameLaunchFlow { " + constant![0] + " } }";
    ok(ps(`Add-Type -TypeDefinition ${q(core)} -OutputAssembly ${q(dll)} -OutputType Library`));
    managedCore = fs.readFileSync(dll);
  }, 60_000);
  // 同步 PowerShell 探针连续阻塞事件循环时，给 Vitest 留出处理 worker 回执的机会。
  afterEach(() => new Promise<void>(resolve => setImmediate(resolve)));
  afterAll(() => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); });

  it("官方 v2 校验通过；runtime、bootstrap、consensus 均与当前仓库一致", () => {
    const f = auditFixture();
    const result = audit(f.source, f.target);
    ok(result);
    expect(text(result)).toContain("RuntimeBundleV2] OK");
    expect(text(result)).toContain("SettingsCompatibility] OK");
  }, 30_000);
  it("源和成品同时缺少动作库或声音时仍拒绝", () => {
    const f = auditFixture();
    const missing = [
      "flashswf/arts/new/things0_skills.swf", "sounds/export/特效/things0_收刀.wav",
      "sounds/export/武器/things0_换弹_05.wav", "sounds/export/特效/子弹上膛.wav"
    ];
    for (const file of missing) {
      for (const dir of [f.source, f.target]) fs.unlinkSync(path.join(dir, file));
    }
    commitFixture(f.source);
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0);
    for (const file of missing) expect(text(result)).toContain(file);
  }, 30_000);
  it("拒绝实际旧 SWF，不允许现有 manifest 代签协议", () => {
    const f = auditFixture();
    write(f.target, "scripts/asLoaderLogic.swf", "old-swf");
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("Actual SWF differs");
  }, 30_000);
  it.each(["runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", "CRAZYFLASHER7MercenaryEmpire.exe"])("拒绝同大小损坏 %s", name => {
    const f = auditFixture();
    const bytes = fs.readFileSync(path.join(f.target, name)); bytes[bytes.length - 1] ^= 1;
    write(f.target, name, bytes);
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("sha256");
  }, 30_000);
  it("拒绝大小错误与多余 runtime 文件", () => {
    const f = auditFixture();
    write(f.target, "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", "short");
    write(f.target, "runtime/undeclared.dll", "bad");
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("size");
    expect(text(result)).toContain("undeclared deployment file");
  }, 30_000);
  it("即使包内清单自洽，也拒绝与当前仓库不同的旧 runtime", () => {
    const f = auditFixture(); runtime(f.target, true);
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("字节不同");
  }, 30_000);
  it("拒绝 consensus 与 manifest 脱钩", () => {
    const f = auditFixture();
    const name = "config/build/runtime-release-consensus.json";
    const record = JSON.parse(fs.readFileSync(path.join(f.target, name), "utf8")); record.manifestSha256 = "0".repeat(64);
    write(f.target, name, JSON.stringify(record));
    expect(text(audit(f.source, f.target))).toContain("manifestSha256 不符");
  }, 30_000);
  it("审计拒绝玩家状态与凭据", () => {
    const f = auditFixture(); write(f.target, "data/rag/player.json", "{}"); write(f.target, "config/.env", "fixture-only");
    const result = audit(f.source, f.target);
    expect(result.status).not.toBe(0); expect(text(result)).toContain("个人数据或凭据");
  }, 30_000);
  function interactive(f: ReturnType<typeof installFixture>, input: string) {
    return spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
      path.join(f.bundle, "install.ps1"), "-FromBatch", "-GamePath", f.game],
    { input, encoding:"utf8", timeout:60_000, maxBuffer:4*1024*1024 });
  }
  it("回车确认立即给出回执，五步完成，日志保留计数，不二次暂停", () => {
    const f=installFixture();
    const r=interactive(f,"\r\n"); ok(r);
    const output=text(r);
    expect(output).toMatch(/已确认[\s\S]*\[1\/5\][\s\S]*\[2\/5\][\s\S]*\[3\/5\][\s\S]*\[4\/5\][\s\S]*\[5\/5\][\s\S]*安装完成/);
    expect(output).not.toContain("按 Enter 退出");
    const log=output.match(/日志：([^\r\n]+)/)?.[1];
    expect(log).toBeTruthy();
    expect(fs.readFileSync(log!.trim(),"utf8")).toMatch(/复核文件.*100%[\s\S]*verify-only exit code=0/);
    checkPlayers(f);
  }, 60_000);
  it("误输入不确认，N 取消不写入，M 换目标后 Y 只安装到新目录", () => {
    const a=installFixture(), b=installFixture();
    const cancel=interactive(a,"x\r\nN\r\n");
    expect(text(cancel)).toMatch(/未识别输入[\s\S]*已取消/);
    expect(text(cancel)).not.toContain("已确认");
    ok(interactive(a,`m\r\n"${b.game}"\r\nY\r\n`));
    expect(fs.readFileSync(path.join(a.game,"resources/config.xml"),"utf8")).toBe("old-config");
    expect(fs.readFileSync(path.join(b.game,"resources/config.xml"))).toEqual(fs.readFileSync(path.join(a.bundle,"resources/config.xml")));
    checkPlayers(a); checkPlayers(b);
  }, 60_000);
  it("图形组件与 BAT 固定摘要不同则拒绝启动和写入", () => {
    const f=installFixture();
    write(f.bundle,"installer/CF7Daily.exe","invalid");
    const run=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-File",
      path.join(f.bundle,"install.ps1"),"-FromBatch","-WindowSha256","A".repeat(64),"-GamePath",f.game],
      {encoding:"utf8",timeout:15_000});
    expect(run.status).not.toBe(0);expect(text(run)).toContain("安装界面缺失或已损坏");
    expect(fs.readFileSync(path.join(f.game,"resources/config.xml"),"utf8")).toBe("old-config");
    checkPlayers(f);
  }, 25_000);
  it("重复启动被拒绝，游戏进程在写入前二次检查", () => {
    const f=installFixture();
    const script=q(path.join(f.bundle,"install.ps1"));
    const busy=ps(`$m=[Threading.Mutex]::new($true,'Global\\CF7-Daily-Installer-2402310');
      try { & powershell.exe -NoProfile -NonInteractive -File ${script} -NoPause -GamePath ${q(f.game)}; exit $LASTEXITCODE }
      finally { $m.ReleaseMutex(); $m.Dispose() }`);
    expect(busy.status).not.toBe(0); expect(text(busy)).toContain("已有安装程序");
    const running=ps(`. ${script}; $script:calls=0
      function Get-Process { if (++$script:calls -eq 2) { [pscustomobject]@{ProcessName='CRAZYFLASHER7MercenaryEmpire.Core'; Id=27} } }
      Install-Update -GamePath ${q(f.game)}`);
    expect(running.status).not.toBe(0); expect(text(running)).toContain("正在运行");
    expect(fs.readFileSync(path.join(f.game,"resources/config.xml"),"utf8")).toBe("old-config");
    expect(fs.readdirSync(f.game).filter(n=>n.startsWith(".cf7-update-backup-"))).toEqual([]);
    checkPlayers(f);
  }, 60_000);
  it("重复安装不重写相同文件，时间和长度相同但字节不同仍须更新", () => {
    const f=installFixture(); ok(install(f));
    const dest=path.join(f.game,"resources/config.xml");
    const old=new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(dest,old,old);
    const same=install(f); ok(same); expect(text(same)).toContain("需处理 0 项");
    expect(fs.statSync(dest).mtimeMs).toBe(+old);
    const src=path.join(f.bundle,"resources/config.xml");
    const bytes=fs.readFileSync(src); bytes[0]^=1;fs.writeFileSync(dest,bytes);
    fs.utimesSync(dest,fs.statSync(src).mtime,fs.statSync(src).mtime);
    const corrected=install(f);ok(corrected);
    expect(text(corrected)).toContain("需处理 1 项");
    expect(fs.readFileSync(dest)).toEqual(fs.readFileSync(src));
    checkPlayers(f);
  }, 60_000);
  it("未写入的同内容文件也必须通过最终 SHA256 复核", () => {
    const f=installFixture();
    // 同一份真实检查代码，强制进入大包的并行分支。
    for (let i=0;i<262;i++) write(f.bundle,"resources/parallel/"+i+".bin",String(i));
    const dest=path.join(f.game,"resources/config.xml");
    fs.copyFileSync(path.join(f.bundle,"resources/config.xml"),dest);
    const result=ps(`. ${q(path.join(f.bundle,"install.ps1"))}
      $script:done=$false
      function Copy-Cf7Payload([string]$Source,[string]$Destination) {
        [IO.File]::Copy($Source,$Destination,$false)
        if (!$script:done) {
          $script:done=$true; $p=${q(dest)}
          $b=[IO.File]::ReadAllBytes($p); $b[0]=$b[0] -bxor 1; [IO.File]::WriteAllBytes($p,$b)
        }
      }; Install-Update -GamePath ${q(f.game)}`);
    expect(result.status).not.toBe(0);expect(text(result)).toContain("安装后字节不一致：resources/config.xml");
    expect(text(result)).toContain("已回滚"); checkPlayers(f);
  },60_000);
  it("大包复核覆盖全部条目且重装仍全量核对", () => {
    const f=installFixture();
    for (let i=0;i<270;i++) write(f.bundle,"resources/parallel/"+i+".bin",String(i));
    ok(install(f));
    const r=install(f);ok(r);
    expect(text(r)).toContain("需处理 0 项");
    const count=Number(text(r).match(/全量复核 (\d+) 项/)?.[1]);
    expect(count).toBeGreaterThan(270);
    expect(text(r)).toContain("已复核 "+count+" 个文件");
    expect(fs.readFileSync(path.join(f.game,"resources/parallel/269.bin"),"utf8")).toBe("269");
    checkPlayers(f);
  },60_000);
  it("恢复受阻时保留备份，禁止报成功", () => {
    const f=installFixture();
    const r=ps(`. ${q(path.join(f.bundle,"install.ps1"))}
      function Copy-Cf7Payload([string]$Source,[string]$Destination) {
        [IO.File]::Copy($Source,$Destination,$false)
        if ($Destination -eq ${q(path.join(f.game,"resources/config.xml"))}) {
          $script:lock=[IO.File]::OpenRead($Destination); throw 'fixture blocked'
        }
      }; try { Install-Update -GamePath ${q(f.game)} } finally { if ($script:lock) { $script:lock.Dispose() } }`);
    expect(r.status).not.toBe(0);expect(text(r)).toContain("回滚未完成");
    expect(text(r)).not.toContain("[OK] 安装完成");
    const backup=fs.readdirSync(f.game).find(n=>n.startsWith(".cf7-update-backup-"))!;
    expect(fs.readFileSync(path.join(f.game,backup,"resources/config.xml"),"utf8")).toBe("old-config");
    checkPlayers(f);
  },60_000);
  it("移除清单内旧 runtime/旧终端，保留玩家文件与原版底座", () => {
    const f = installFixture(); const result = install(f); ok(result);
    expect(text(result)).toContain("exit code=0");
    expect(fs.existsSync(path.join(f.game, "resources/runtime/old.dll"))).toBe(false);
    expect(fs.existsSync(path.join(f.game, "CFN-RAG-v3.0.0.exe"))).toBe(false);
    expect(fs.readFileSync(path.join(f.game, "CFN-RAG-v3.0.1.exe"))).toEqual(bootstrap);
    checkPlayers(f);
  });
  it.each(["fixture-fail", "fixture-timeout"])("bootstrap %s 时拒绝成功并恢复所有覆盖项", flag => {
    const f = installFixture(); write(f.game, "resources/" + flag, "fixture");
    const result = install(f); expect(result.status).not.toBe(0);
    expect(text(result)).not.toContain("[OK] 安装完成");
    expect(text(result)).toContain(flag === "fixture-fail" ? "exit code=23" : "超时");
    expect(fs.readFileSync(path.join(f.game, "resources/runtime/old.dll"), "utf8")).toBe("retired-runtime");
    expect(fs.readFileSync(path.join(f.game, "resources/config.xml"), "utf8")).toBe("old-config");
    expect(fs.readFileSync(path.join(f.game, "CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll"), "utf8")).toBe("old-unity");
    expect(fs.readFileSync(path.join(f.game, "CFN-RAG-v3.0.0.exe"), "utf8")).toBe("old-rag");
    expect(fs.existsSync(path.join(f.game, "CFN-RAG-v3.0.1.exe"))).toBe(false);
    checkPlayers(f);
    expect(text(install(f))).toContain("上轮安装备份");
  });
  it("普通资源发生同大小复制损坏时拒绝成功并回滚", () => {
    const f = installFixture();
    const result = ps(`. ${q(path.join(f.bundle, "install.ps1"))};
      function Copy-Cf7Payload { param([string]$LiteralPath, [string]$Destination)
        [IO.File]::Copy($LiteralPath,$Destination,$false)
        if ($Destination -eq ${q(path.join(f.game, "resources/config.xml"))}) {
          $bytes=[IO.File]::ReadAllBytes($Destination); $bytes[0]=$bytes[0] -bxor 1; [IO.File]::WriteAllBytes($Destination,$bytes)
        }
      }; Install-Update -GamePath ${q(f.game)}`);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("安装后字节不一致：resources/config.xml");
    expect(text(result)).not.toContain("[OK] 安装完成");
    expect(fs.readFileSync(path.join(f.game, "resources/config.xml"), "utf8")).toBe("old-config");
    expect(fs.readFileSync(path.join(f.game, "resources/runtime/old.dll"), "utf8")).toBe("retired-runtime");
    checkPlayers(f);
  });
  it("目标父目录是 junction 时拒绝写入外部位置", () => {
    const f = installFixture();
    const outside=path.join(f.root,"outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside,path.join(f.game,"resources","linked"),"junction");
    write(f.bundle,"resources/linked/asset.txt","asset");
    const r=install(f);
    expect(r.status).not.toBe(0); expect(text(r)).toContain("目标含链接");
    expect(fs.readdirSync(outside)).toEqual([]); checkPlayers(f);
  },60_000);
  it("未知 runtime 文件阻止升级且不删除玩家文件", () => {
    const f = installFixture(); write(f.game, "resources/runtime/personal.txt", "keep");
    const result = install(f); expect(result.status).not.toBe(0);
    expect(text(result)).toContain("未声明文件"); checkPlayers(f);
    expect(fs.readFileSync(path.join(f.game, "resources/runtime/personal.txt"), "utf8")).toBe("keep");
  });
  it("实际事务备份路径超长时在写入前拒绝", () => {
    const f = installFixture();
    const deepGame = path.join(f.root, "p".repeat(Math.max(1, 180 - f.root.length)), "game");
    fs.mkdirSync(path.dirname(deepGame), { recursive: true });
    fs.renameSync(f.game, deepGame); f.game = deepGame;
    const result = install(f);
    expect(result.status).not.toBe(0);
    expect(text(result)).toContain("事务备份路径超过");
    expect(fs.readFileSync(path.join(f.game, "resources/config.xml"), "utf8")).toBe("old-config");
    expect(fs.readdirSync(f.game).filter(n => n.startsWith(".cf7-update-backup-"))).toEqual([]);
    checkPlayers(f);
  });
  it("损坏安装源在任何覆盖发生前被拒绝", () => {
    const f = installFixture(); write(f.bundle, "resources/runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll", "bad");
    expect(install(f).status).not.toBe(0); checkPlayers(f);
    expect(fs.readFileSync(path.join(f.game, "resources/config.xml"), "utf8")).toBe("old-config");
  });
  it("issue #547: 双向目录重叠拆分为 3 种具体原因并给出双路径与建议独立目录", () => {
    const f = installFixture();
    const script = q(path.join(f.bundle, "install.ps1"));
    const game = f.game;
    const parent = path.dirname(game);
    const inside = path.join(game, "subpkg");
    const checkKind = (pkg: string, expectedKind: string, expectedPhrase: string) => {
      const r = ps(`. ${script}
        $k = Get-Cf7PathOverlapKind ${q(pkg)} ${q(game)}
        Write-Output "KIND=$k"
        try { Assert-Cf7InstallDirectoryRelation ${q(pkg)} ${q(game)}; exit 0 }
        catch { Write-Output $_.Exception.Message; exit 42 }`);
      expect(r.status).toBe(42);
      const out = text(r);
      expect(out).toContain("KIND=" + expectedKind);
      expect(out).toContain(expectedPhrase);
      expect(out).toContain("当前安装包路径：" + path.resolve(pkg));
      expect(out).toContain("目标游戏目录：" + path.resolve(game));
      expect(out).toContain("CF7Install");
    };
    checkKind(game, "same", "安装包目录与游戏根目录相同");
    checkKind(inside, "inside_game", "安装包位于游戏目录内部");
    checkKind(parent, "parent_of_game", "安装包位于游戏目录的上级目录");
    const independent = ps(`. ${script}; Write-Output (Get-Cf7PathOverlapKind ${q(f.bundle)} ${q(game)})`);
    ok(independent);
    expect(text(independent).trim()).toBe("none");
  }, 60_000);
  it("issue #547: 从压缩软件临时预览目录运行且缺失资源时给出未完整解压提示", () => {
    const f = installFixture();
    const previewDir = fs.mkdtempSync(path.join(os.tmpdir(), "Rar$DRa0."));
    try {
      const previewScript = write(previewDir, "install.ps1", fs.readFileSync(path.join(tool, "sfx/install.ps1")));
      const r = ps(`& ${q(previewScript)} -GamePath ${q(f.game)} -NoPause`);
      expect(r.status).not.toBe(0);
      const out = text(r);
      expect(out).toContain("尚未完整解压");
      expect(out).toContain("解压到独立文件夹");
      expect(out).toContain("CF7Install");
    } finally {
      fs.rmSync(previewDir, { recursive: true, force: true });
    }
  }, 60_000);
  it("真正生成并解压小 ZIP：中文路径、RAG 字节、闭包与 BAT/PS1 编码通过", () => {
    const f = buildFixture();
    write(f.source, "docs/unrelated-task.md", "uncommitted unrelated documentation must not block release");
    ok(build(f));
    const zip = path.join(f.out, "CF7-每日包-fixture.zip");
    const extracted = path.join(f.root, "独立解压");
    ok(ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory(${q(zip)},${q(extracted)})`));
    expect(fs.existsSync(path.join(f.fixtureTool, "pack-called"))).toBe(true);
    expect(fs.readFileSync(path.join(extracted, "CFN-RAG-v3.0.1.exe"))).toEqual(bootstrap);
    expect(fs.readFileSync(path.join(extracted, "resources/data/中文目录/中文数据.xml"), "utf8")).toBe("<root/>");
    const listing = ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead(${q(zip)}); try { $z.Entries | ForEach-Object { $_.FullName } } finally { $z.Dispose() }`);
    ok(listing);
    const entryNames = listing.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    expect(entryNames).toContain("resources/data/中文目录/中文数据.xml");
    expect(entryNames.filter(name => name.includes("\\"))).toEqual([]);
    const bat = fs.readFileSync(path.join(extracted, "安装更新.bat"));
    expect([...bat].every(b => b < 128)).toBe(true);
    expect(bat.toString()).toContain('install.ps1" -FromBatch');
    const view=fs.readFileSync(path.join(extracted,"installer/CF7Daily.exe"));
    expect(bat.toString()).toContain("-WindowSha256 "+sha(view)+"\r\nexit /b %errorlevel%");
    expect(entryNames).toContain("installer/CF7Daily.exe");
    expect(bat.toString().replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect([...fs.readFileSync(path.join(extracted, "install.ps1")).subarray(0, 3)]).toEqual([239, 187, 191]);
    const zipReceipt = JSON.parse(fs.readFileSync(zip + ".receipt.json", "utf8").replace(/^\uFEFF/, ""));
    expect(zipReceipt.zipSha256).toBe(sha(fs.readFileSync(zip)));
    expect(zipReceipt.installerViewSha256).toBe(sha(view));
    expect(zipReceipt.producerInputs).toBe("CLEAN_AT_START_AND_FINISH");
    expect(zipReceipt.sourceCommit).toMatch(/^[a-f\d]{40}$/);
    expect(zipReceipt.installedGameRuntime).toBe("NOT_RUN");
    const base = path.join(f.root, "steam-base");
    write(base, "CrazyFlasher7StandAloneStarter.exe", "steam-shell-not-executed");
    write(base, "resources/original/base.swf", "original-base");
    const prior = installFixture();
    const sandbox = path.join(f.root, "player-check");
    const prepareCommand = `& ${q(path.join(f.fixtureTool, "sfx/prepare-player-acceptance.ps1"))} -ZipPath ${q(zip)} -CleanSteamRoot ${q(base)} -OldDailyRoot ${q(prior.game)} -SandboxRoot ${q(sandbox)}`;
    const unknownPlayer = write(base, "resources/CRAZYFLASHER7MercenaryEmpire.exe", Buffer.alloc(18_398_776, 0x41));
    const refused = ps(prepareCommand);
    expect(refused.status).not.toBe(0);
    expect(text(refused)).toContain("同名播放器");
    expect(fs.existsSync(sandbox)).toBe(false);
    fs.unlinkSync(unknownPlayer);
    ok(ps(prepareCommand, 90_000));
    const acceptance = JSON.parse(fs.readFileSync(path.join(sandbox, "acceptance.json"), "utf8").replace(/^\uFEFF/, ""));
    expect(acceptance.state).toBe("INSTALLED_AWAITING_GAME");
    expect(acceptance.zipSha256).toBe(zipReceipt.zipSha256);
    expect(acceptance.gameRuntime).toBe("NOT_RUN");
    expect(acceptance.cases.map((c: { name: string }) => c.name)).toEqual(["clean", "upgrade"]);
    expect(fs.readFileSync(path.join(sandbox, "upgrade/resources/saves/player.json"), "utf8")).toBe("player:resources/saves/player.json");
    expect(fs.existsSync(path.join(sandbox, "upgrade/resources/runtime/old.dll"))).toBe(false);
    expect(fs.existsSync(path.join(sandbox, "clean/resources/tools/tooltip-catalog.cjs"))).toBe(false);
    expect(text(ps(prepareCommand))).toContain("全新目录");
    checkPlayers(prior);

  }, 120_000);
  it.each(["tools/cf7-packer/pack.config.yaml", "tools/cf7-packer/sfx/install.ps1", "tools/cf7-packer/sfx/DailyWindow.cs", "tools/tooltip-catalog.cjs"])("拒绝未提交 producer 控制输入 %s", name => {
    const f = buildFixture();
    fs.appendFileSync(path.join(f.source, name), "\n# fixture dirty producer\n");
    const result = build(f);
    expect(result.status, text(result)).not.toBe(0);
    expect(text(result)).toContain("producer 控制输入存在未提交改动");
    expect(fs.existsSync(path.join(f.fixtureTool, "pack-called"))).toBe(false);
    expect(fs.existsSync(path.join(f.out, "CF7-每日包-fixture.zip"))).toBe(false);
  });
  it("构建期间 producer 改变时拒绝最终 ZIP 与回执", () => {
    const f = buildFixture(true);
    const result = build(f);
    expect(result.status, text(result)).not.toBe(0);
    expect(text(result)).toContain("producer 控制输入存在未提交改动");
    expect(fs.existsSync(path.join(f.fixtureTool, "pack-called"))).toBe(true);
    const zip = path.join(f.out, "CF7-每日包-fixture.zip");
    expect(fs.existsSync(zip)).toBe(false);
    expect(fs.existsSync(zip + ".receipt.json")).toBe(false);
  }, 120_000);
  it.each(["missing", "bad-name", "missing-audit", "missing-unity", "missing-official"])("ZIP 前置缺失 %s 必须失败，不调用 pack", kind => {
    const f = buildFixture();
    let args = `-RagExe ${q(f.rag)}`;
    if (kind === "missing") args = "";
    if (kind === "bad-name") { const bad = write(f.root, "terminal.exe", bootstrap); args = `-RagExe ${q(bad)}`; }
    if (kind === "missing-audit") fs.unlinkSync(path.join(f.fixtureTool, "scripts/audit-runtime-closure.mjs"));
    if (kind === "missing-unity") fs.unlinkSync(path.join(f.fixtureTool, "assets/CrazyFlasher7StandAloneStarter_Data/Managed/Assembly-CSharp.dll"));
    if (kind === "missing-official") fs.unlinkSync(path.join(f.source, "tools/verify-runtime-bundle-v2.ps1"));
    const result = build(f, args);
    expect(result.status, text(result)).not.toBe(0);
    expect(fs.existsSync(path.join(f.fixtureTool, "pack-called"))).toBe(false);
    expect(fs.existsSync(path.join(f.out, "CF7-每日包-fixture.zip"))).toBe(false);
  });
  it("不再接受 PackOutput 复用旧目录", () => {
    const f = buildFixture();
    expect(build(f, `-RagExe ${q(f.rag)} -PackOutput ${q(f.target)}`).status).not.toBe(0);
    expect(fs.existsSync(path.join(f.fixtureTool, "pack-called"))).toBe(false);
  });
});
