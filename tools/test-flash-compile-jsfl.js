#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sourcePath = path.join(root, "scripts", "compile_action.jsfl");
const source = fs.readFileSync(sourcePath, "utf8");
const compileTestSource = fs.readFileSync(
  path.join(root, "scripts", "compile_test.ps1"),
  "utf8",
);

function uriToPlatformPath(uri) {
  const decoded = decodeURI(String(uri));
  return decoded
    .replace(/^file:\/\/\/([A-Za-z])\|\//, "$1:/")
    .replace(/\//g, "\\");
}

function platformPathToURI(platformPath) {
  const slashPath = String(platformPath).replace(/\\/g, "/");
  const driveUri = slashPath.replace(/^([A-Za-z]):\//, "$1|/");
  return `file:///${encodeURI(driveUri).replace(/^([a-z])%7c\//i, "$1|/")}`;
}

const token = "1".repeat(32);
const epoch = "321-133700000000000000-1";
const done = "ok\n" + token;
const loaderSource = fs.readFileSync(path.join(root,"scripts/flash-toolchain/cf7_compile_loader.jsfl"),"utf8");

function runHarness(options = {}) {
  const projectURI = options.projectURI || "file:///C|/Program Files (x86)/CF7/resources";
  const targetURI = options.targetURI || `${projectURI}/scripts/asLoader/asLoader.xfl`;
  const expectedOutput = options.outputURI || `${projectURI}/scripts/asLoaderLogic.swf`;
  const canonicalTargetURI = platformPathToURI(uriToPlatformPath(targetURI));
  const configPath = "file:///flash-config/Commands/flash_project_path.cfg";
  const targetCfg = `${projectURI}/scripts/compile_target.cfg`;
  const modeCfg = `${projectURI}/scripts/compile_mode.cfg`;
  const quitCfg = `${projectURI}/scripts/compile_quit_after_publish.cfg`;
  const doneMarker = `${projectURI}/scripts/publish_done.marker`;
  const errorMarker = `${projectURI}/scripts/publish_error.marker`;
  const reopenMarker = `${projectURI}/scripts/compile_reopen.marker`;
  const outputLog = `${projectURI}/scripts/compile_output.txt`;
  const compilerErrorsLog = `${projectURI}/scripts/compiler_errors.txt`;

  const files = new Map([
    [configPath, projectURI],
    [targetCfg, targetURI],
    [modeCfg, [options.compileMode || "publish", options.modeToken || token, options.coldStart ? "cold" : "shared", options.modeTarget || targetURI,expectedOutput,...(options.nativeFields || []),epoch].join("\n")],
    [projectURI + "/scripts/compile_state_uncertain.marker", "fixture | token=" + token + " | in-flight"],
    [projectURI + "/scripts/compile_action.jsfl", source],
    [projectURI + "/scripts/flash-toolchain/native-checks.tsv", fs.readFileSync(path.join(root,"scripts/flash-toolchain/native-checks.tsv"),"utf8")],
    [targetURI, "PROXY-CS5"],
    [canonicalTargetURI, "PROXY-CS5"],
  ]);
  if (options.quitAfterPublish) files.set(quitCfg, token);
  if (options.activeURI) files.delete(targetCfg);
  if (options.setMarker) files.set(projectURI + "/tmp/asloader-artifact-set/" + options.setMarker, "{}");
  const controlCfg = `${projectURI}/scripts/testplayer_control.cfg`;
  const controlReceipt = `${projectURI}/scripts/testplayer_control.receipt`;
  if (options.controlRequest) files.set(controlCfg, options.controlRequest + "\n" + (options.requestEpoch || epoch) + (options.controlSuffix ? "\n" + options.controlSuffix : ""));
  files.set(outputLog, "preserved prior diagnostics");
  files.set(compilerErrorsLog, "preserved prior compiler");
  if (options.preowned) files.set(`${projectURI}/scripts/testhost_ownership.marker`, `${"f".repeat(32)}\nexclusive=true`);
  if (options.tainted) files.set(`${projectURI}/scripts/testhost_foreign_document.marker`, "foreign");
  const traces = [];
  let outputClears = 0;
  const opened = [];
  const closed = [];
  const outputSaves = [];
  const published = [];
  const tested = [];
  const playerEvents = [];
  const quitCalls = [];
  let compilerSaveCount = 0;
  const eventListeners = new Map();

  const document = {
    name: "asLoader.xfl",
    id: 6,
    canRevert() { return !!options.dirty; },
    getSWFPathFromProfile() { return options.profilePath || expectedOutput; },
    pathURI: canonicalTargetURI,
    publish() {
      if (options.clearOutputOnPublish) traces.length = 0;
      published.push(this.name);
      if (options.onPublish) options.onPublish(published.length, files, outputLog);
    },
    testMovie() {
      playerEvents.push("test");
      tested.push(this.name);
    },
  };
  if (options.activeURI) document.pathURI = options.activeURI;
  if (options.testHostDocument) {
    document.name = "TestLoader.xfl";
    document.pathURI = `${projectURI}/scripts/TestLoader/TestLoader.xfl`;
  }

  if (options.focusedDocument) { document.name = path.basename(options.focusedDocument); document.pathURI = `${projectURI}/scripts/${options.focusedDocument}`; }

  const foreignDocument = {
    name: "素材库-物品技能图标.xfl*",
    pathURI: `${projectURI}/flashswf/arts/素材库-物品技能图标.xfl`,
  };

  const initialDocuments = options.initialDocuments === false ? [] : [document];
  if (options.includeForeignDocument) initialDocuments.unshift(foreignDocument);

  const fl = {
    configURI: "file:///flash-config/",
    documents: initialDocuments,
    addEventListener(event, callback) { eventListeners.set(event, callback); },
    outputPanel: {
      clear() { outputClears++; },
      save(uri) {
        outputSaves.push(uri);
        files.set(uri, traces.join("\n"));
      },
    },
    compilerErrors: {
      clear() {},
      save(uri) {
        const diagnostics = options.compilerDiagnostics || ["0 errors, 0 warnings"];
        files.set(uri, diagnostics[Math.min(compilerSaveCount++, diagnostics.length - 1)]);
      },
    },
    trace(message) {
      traces.push(String(message));
    },
    runScript(uri, method, target, input, report, run) {
      assert.equal(method,"verifyForPublish");
      assert.match(uri,/\/tools\/(weapon-animation|ak47-fire-kylin-assets)\/native_check\.jsfl$/);
      assert.match(input,/\/native-input\.txt$/);
      assert.equal(target,targetURI);
      if (!options.missingNativeReport) files.set(report,"RUN " + run + "\nCOMPLETE");
    },
    closeAllPlayerDocuments() {
      playerEvents.push("close-players");
      if (options.throwOnPlayerClose) throw new Error("simulated player close failure");
      return options.hadPlayers !== false;
    },
    closeDocument(doc, prompt) {
      assert.equal(prompt,true,"preserve the authoring application save prompt");
      closed.push(doc.pathURI);
      const index = this.documents.indexOf(doc);
      if (index >= 0) this.documents.splice(index, 1);
    },
    openDocument(uri) {
      opened.push(uri);
      if (options.throwOnOpen) throw new Error("simulated openDocument failure");
      if (/\s/.test(uri)) throw new Error(`raw whitespace in URI: ${uri}`);
      if (/^file:\/\/\/[a-z]%7c\//i.test(uri)) throw new Error(`encoded CS6 drive separator: ${uri}`);
      this.documents.push(document);
      return document;
    },
    getDocumentDOM() {
      return this.documents[0] || null;
    },
    quit(saveChanges) {
      quitCalls.push(saveChanges);
      if(options.quitFails) throw new Error("fixture quit failed");
    },
  };

  const hostDirectory = options.globalLedger
    ? "file:///flash-config/Commands/cf7-hosts/" + epoch
    : projectURI + "/tmp/flash-toolchain/hosts/" + epoch;
  files.set(hostDirectory, "D");
  if (options.registered || options.preowned) files.set(hostDirectory + "/document-6.uri", platformPathToURI(uriToPlatformPath(document.pathURI)).toLowerCase());
  if (options.coldHost) files.set(hostDirectory + "/cold.owner", token);
  if (options.ownedPlayer) files.set(hostDirectory + "/owned-player", "true");
  if (options.preowned) files.set(hostDirectory + "/exclusive.owner", "f".repeat(32));
  if (options.tainted) files.set(hostDirectory + "/tainted", "true");
  if (options.previous) {
    const prevHostDir = options.previous.hostDirectory || hostDirectory;
    for (const [key,value] of options.previous.files) {
      if (key.startsWith(prevHostDir + "/") || key === options.previous.ownershipMarker) files.set(key,value);
    }
  }
  let bindingReads = 0;
  const FLfile = {
    getAttributes() { return options.directory ? "D" : ""; },
    read(uri) {
      if (uri === configPath && ++bindingReads > 1 && options.rebind) return "file:///D|/other";
      return files.get(uri) || "";
    },
    write(uri, value) {
      files.set(uri, String(value));
      return true;
    },
    exists(uri) {
      return files.has(uri);
    },
    remove(uri) {
      return files.delete(uri);
    },
    uriToPlatformPath,
    platformPathToURI,
  };

  vm.runInNewContext(options.unbound ? source : loaderSource, {
    fl,
    FLfile,
    encodeURI,
    decodeURI,
    parseInt,
  }, { filename: sourcePath });

  return {
    bindingReads,
    files,
    traces,
    opened,
    closed,
    outputSaves,
    published,
    tested,
    playerEvents,
    quitCalls,
    canonicalTargetURI,
    doneMarker,
    errorMarker,
    reopenMarker,
    outputLog,
    compilerErrorsLog,
    controlCfg,
    controlReceipt,
    targetCfg,
    fl,
    eventListeners,
    outputClears,
    ownershipMarker: `${projectURI}/scripts/testhost_ownership.marker`,
    taintMarker: `${projectURI}/scripts/testhost_foreign_document.marker`,
    hostDirectory,
  };
}

function testTwoPhaseCanonicalOpenAndPublish() {
  const closePhase = runHarness({registered:true});
  assert.deepEqual(closePhase.opened, []);
  assert.equal(closePhase.closed.length, 1);
  assert.deepEqual(closePhase.published, []);
  assert.equal(closePhase.files.has(closePhase.doneMarker), false);
  assert.match(closePhase.files.get(closePhase.reopenMarker), /asLoader\.xfl\npublish\n1{32}$/);

  const publishPhase = runHarness({
    initialDocuments: false,
    includeForeignDocument: true,
  });
  assert.deepEqual(publishPhase.opened, [publishPhase.canonicalTargetURI]);
  assert.match(publishPhase.opened[0], /Program%20Files/);
  assert.doesNotMatch(publishPhase.opened[0], /\s/);
  assert.deepEqual(publishPhase.closed, [publishPhase.canonicalTargetURI]);
  assert.deepEqual(publishPhase.published, ["asLoader.xfl"]);
  assert.deepEqual(publishPhase.tested, []);
  assert.deepEqual(publishPhase.playerEvents, []);
  assert.deepEqual(publishPhase.quitCalls, []);
  assert.equal(publishPhase.files.get(publishPhase.doneMarker), done);
  assert.equal(publishPhase.files.has(publishPhase.errorMarker), false);
  assert.equal(publishPhase.files.get(publishPhase.compilerErrorsLog), "0 errors, 0 warnings");
  assert.ok(publishPhase.outputSaves.includes(publishPhase.outputLog));
}

function testExplicitQuitRunsAfterSuccessfulPublish() {
  const quitPhase = runHarness({
    initialDocuments: false,
    quitAfterPublish: true, coldStart:true,
  });
  assert.deepEqual(quitPhase.published, ["asLoader.xfl"]);
  assert.deepEqual(quitPhase.closed, [quitPhase.canonicalTargetURI]);
  assert.equal(quitPhase.files.get(quitPhase.doneMarker), done);
  assert.deepEqual(quitPhase.quitCalls, [true]);
  assert.deepEqual(quitPhase.playerEvents, []);
  assert.match(quitPhase.files.get(quitPhase.outputLog), /quit Flash after completed publish/);
}

function testMovieKeepsDebugTargetOpen() {
  const testPhase = runHarness({
    initialDocuments: false,
    compileMode: "test",
  });
  assert.deepEqual(testPhase.opened, [testPhase.canonicalTargetURI]);
  assert.deepEqual(testPhase.published, []);
  assert.deepEqual(testPhase.tested, ["asLoader.xfl"]);
  assert.deepEqual(testPhase.playerEvents, ["test"]);
  assert.deepEqual(testPhase.closed, []);
  assert.equal(testPhase.files.get(testPhase.doneMarker), done);
}

function testOpenFailureTerminatesImmediately() {
  const result = runHarness({ throwOnOpen: true, initialDocuments: false });
  assert.equal(result.files.has(result.doneMarker), false);
  assert.match(result.files.get(result.errorMarker), /phase=open_target_from_disk/);
  assert.match(result.files.get(result.errorMarker), /simulated openDocument failure/);
  assert.ok(result.outputSaves.includes(result.outputLog));
}

function testPowerShellHandshakeIsBounded() {
  assert.doesNotMatch(source, /FLfile\.uriToPlatformPath\s*\(/);
  assert.match(compileTestSource, /compile_reopen\.marker/);
  assert.match(compileTestSource, /\$reopenRequestCount -ge 1/);
  assert.match(compileTestSource, /\$reopenTargetUri -ceq \$targetUri/);
  assert.match(compileTestSource, /JSFL 已关闭目标；触发二阶段重开/);
  assert.match(compileTestSource, /QuitFlashAfterPublish/);
  assert.match(compileTestSource, /compile_quit_after_publish\.cfg/);
}

testTwoPhaseCanonicalOpenAndPublish();
testExplicitQuitRunsAfterSuccessfulPublish();
testMovieKeepsDebugTargetOpen();
testOpenFailureTerminatesImmediately();
testPowerShellHandshakeIsBounded();
function testPlayerControlDoesNotCompileOrTouchSources() {
  const nonce = "a".repeat(32);
  const result = runHarness({ controlRequest: `stop_test_players\n${nonce}`, includeForeignDocument: true });
  assert.match(result.files.get(result.controlReceipt), /\nERROR\n/);
  assert.deepEqual(result.playerEvents, []);
  assert.equal(result.files.has(result.controlCfg), false);
  assert.deepEqual(result.closed, []);
  assert.deepEqual(result.published, []);
  assert.deepEqual(result.tested, []);
  assert.deepEqual(result.quitCalls, []);
  assert.equal(result.files.has(result.targetCfg), true);
  assert.equal(result.files.get(result.outputLog), "preserved prior diagnostics");
  assert.equal(result.files.get(result.compilerErrorsLog), "preserved prior compiler");
  assert.equal(result.files.has(result.doneMarker), false);
}
function testNoPlayersAndPlayerCloseErrorReceipts() {
  const nonce = "b".repeat(32);
  const empty = runHarness({ controlRequest: `stop_test_players\n${nonce}`, hadPlayers: false, testHostDocument:true, preowned:true });
  assert.match(empty.files.get(empty.controlReceipt), /^b{32}\nclosed=false\ndocuments=1/);
  const failed = runHarness({ controlRequest: `stop_test_players\n${nonce}`, throwOnPlayerClose: true, testHostDocument:true, preowned:true });
  assert.match(failed.files.get(failed.controlReceipt), /^b{32}\nERROR\nError \| simulated player close failure/);
  assert.equal(failed.files.has(failed.doneMarker), false);
  assert.equal(failed.files.get(failed.compilerErrorsLog), "preserved prior compiler");
}
testPlayerControlDoesNotCompileOrTouchSources();
testNoPlayersAndPlayerCloseErrorReceipts();
function testOwnedHostControlProtectsForeignDocuments() {
  const nonce = "c".repeat(32);
  for (const operation of ["inspect_owned_test_host", "quit_owned_test_host"]) {
    const foreign = runHarness({ controlRequest: `${operation}\n${nonce}`, includeForeignDocument: true });
    assert.match(foreign.files.get(foreign.controlReceipt), /Foreign or unsaved document blocks|Host ownership unavailable|DOCUMENT_CONFLICT/);
    assert.deepEqual(foreign.quitCalls, []);
    assert.deepEqual(foreign.closed, []);
    assert.deepEqual(foreign.playerEvents, []);
    const empty = runHarness({ controlRequest: `${operation}\n${nonce}`, initialDocuments: false, preowned:operation === "quit_owned_test_host" });
    assert.match(empty.files.get(empty.controlReceipt), /\nowned=true(?:\n|$)/);
    assert.deepEqual(empty.quitCalls, operation === "quit_owned_test_host" ? [true] : []);
    assert.deepEqual(empty.published, []);
    assert.deepEqual(empty.tested, []);
  }
}
testOwnedHostControlProtectsForeignDocuments();
function testOwnedHostExitClosesDocumentsInSeparateInvocation() {
  const nonce = "d".repeat(32);
  const close = runHarness({controlRequest:`quit_owned_test_host\n${nonce}`,testHostDocument:true,preowned:true});
  assert.equal(close.closed.length,1);
  assert.deepEqual(close.quitCalls,[]);
  assert.match(close.files.get(close.controlReceipt),/\nexit_requested=false$/);
  const exit = runHarness({controlRequest:`quit_owned_test_host\n${nonce}`,initialDocuments:false,hadPlayers:false,preowned:true});
  assert.deepEqual(exit.quitCalls,[true]);
  assert.match(exit.files.get(exit.controlReceipt),/\nexit_requested=true$/);
}
testOwnedHostExitClosesDocumentsInSeparateInvocation();
function testReadinessAndIndependentCommandContexts() {
  const nonce="a".repeat(32);
  const probe=runHarness({controlRequest:`probe_compile_host\n${nonce}`,initialDocuments:false});
  assert.equal(probe.files.get(probe.controlReceipt),`${nonce}\nprobe=ready\nhost=${epoch}\ndocuments=0`);
  assert.ok(probe.files.has(probe.controlCfg));
  assert.equal(probe.outputClears,0);
  assert.deepEqual([probe.opened,probe.closed,probe.published,probe.tested,probe.playerEvents],[[],[],[],[],[]]);
  const first=runHarness({controlRequest:`inspect_owned_test_host\n${nonce}`,initialDocuments:false});
  const second=runHarness({previous:first,controlRequest:`quit_owned_test_host\n${nonce}`,initialDocuments:false});
  assert.deepEqual(second.quitCalls,[true]);
  const wrong=runHarness({previous:first,requestEpoch:"322-133700000000000000-1",controlRequest:`quit_owned_test_host\n${nonce}`,initialDocuments:false});
  assert.deepEqual(wrong.quitCalls,[]);
  assert.match(wrong.files.get(wrong.controlReceipt),/Missing editor identity/);
  const opened=runHarness({compileMode:"test",initialDocuments:false});
  const reopen=runHarness({previous:opened});
  assert.equal(reopen.closed.length,1);
  assert.ok(reopen.files.has(reopen.reopenMarker));
  const unknown=runHarness({previous:opened,controlRequest:`quit_owned_test_host\n${nonce}`,initialDocuments:false});
  assert.deepEqual(unknown.quitCalls,[]);
}
testReadinessAndIndependentCommandContexts();
function testForeignDocumentTaintsOwnedHostLease() {
  const nonce = "e".repeat(32);
  const result = runHarness({controlRequest:`inspect_owned_test_host\n${nonce}`,initialDocuments:false});
  assert.equal(result.files.get(result.ownershipMarker),`${nonce}\nexclusive=true`);
  for (const event of ["documentOpened","documentNew","documentChanged"]) assert.equal(typeof result.eventListeners.get(event),"function");
  result.fl.documents.push({name:"unsaved",pathURI:""});
  result.eventListeners.get("documentNew")();
  assert.equal(result.files.get(result.ownershipMarker),`${nonce}\nexclusive=false`);
  assert.match(result.files.get(result.taintMarker),/^e{32}\nforeign=/);
}
testForeignDocumentTaintsOwnedHostLease();
function testOwnedOutputClearPreservesEvidenceAndPlayer() {
  const request=`clear_owned_test_output\n${"f".repeat(32)}`;
  const good=runHarness({controlRequest:request,testHostDocument:true,preowned:true});
  assert.equal(good.outputClears,1);
  assert.match(good.files.get(good.controlReceipt),/closed=false[\s\S]*owned=true\noutput_cleared=true$/);
  assert.deepEqual(good.playerEvents,[]);
  assert.deepEqual(good.published,[]);
  assert.equal(good.files.get(good.outputLog),"preserved prior diagnostics");
  assert.equal(good.files.get(good.compilerErrorsLog),"preserved prior compiler");
  for (const extra of [{preowned:false},{tainted:true},{includeForeignDocument:true}]) {
    const refused=runHarness({controlRequest:request,testHostDocument:true,preowned:true,...extra});
    assert.equal(refused.outputClears,0);
    assert.match(refused.files.get(refused.controlReceipt),/\nERROR\n/);
  }
}
testOwnedOutputClearPreservesEvidenceAndPlayer();


function testFocusedConsumerExitKeepsOtherOperationsNarrow() {
  const nonce="a".repeat(32);
  for(const focusedDocument of ["Cf6FirepowerProjectileHost/Cf6FirepowerProjectileHost.xfl","Cf6SoldierLootHost/Cf6SoldierLootHost.xfl","tmp-cf6-loot-cold-host/Cf6SoldierLootColdProbe.xfl"]){
    const exited=runHarness({controlRequest:`quit_owned_test_host\n${nonce}`,focusedDocument, registered:true,preowned:true});
    assert.equal(exited.closed.length,1);assert.deepEqual(exited.quitCalls,[]);
    assert.match(exited.files.get(exited.controlReceipt),/owned=true\nexit_requested=false$/);
    const inspected=runHarness({controlRequest:`inspect_owned_test_host\n${nonce}`,focusedDocument});
    assert.match(inspected.files.get(inspected.controlReceipt),/Foreign or unsaved document blocks|Host ownership unavailable|DOCUMENT_CONFLICT/);
    const foreign=runHarness({controlRequest:`quit_owned_test_host\n${nonce}`,focusedDocument,includeForeignDocument:true});
    assert.equal(foreign.closed.length,0);assert.equal(foreign.quitCalls.length,0);
  }
}
testFocusedConsumerExitKeepsOtherOperationsNarrow();
console.log("[OK] finite generated CF6 consumers may exit; inspection and foreign-document boundaries remain closed");

function testFirst32KDiagnosticsAreSavedBeforeRetry() {
  const first = "**Error** branch exceeds 32K range\n1 errors, 0 warnings";
  let inspectedRetry = false;
  const result = runHarness({
    initialDocuments: false,
    compilerDiagnostics: [first, "0 errors, 0 warnings"],
    clearOutputOnPublish: true,
    onPublish(count, files, outputLog) {
      if (count === 2) {
        assert.ok(files.get(outputLog).includes(first), "first diagnostics must reach disk before the slow retry");
        inspectedRetry = true;
      }
    },
  });
  assert.equal(inspectedRetry, true);
  assert.equal(result.published.length, 2);
  assert.equal(result.files.get(result.compilerErrorsLog), "0 errors, 0 warnings");
  assert.equal(result.files.get(result.doneMarker), done);
  assert.ok(result.files.get(result.outputLog).includes(first), "first diagnostics must survive the second publish clearing Output");
  assert.equal((result.files.get(result.outputLog).match(/ASO 32K branch detected/g) || []).length, 1);
}
testFirst32KDiagnosticsAreSavedBeforeRetry();
console.log("[OK] first 32K diagnostics survive an in-progress retry");

function testMissingRequestNeverUsesActiveDocument() {
  const catalog = JSON.parse(fs.readFileSync(path.join(root,"tools/asloader-modules.json"),"utf8"));
  for (const relative of [...["resident","shared","boot"].map(k => catalog[k].xfl),"scripts/TestLoader/TestLoader.xfl"]) {
    const r = runHarness({activeURI:"file:///C|/project/"+relative});
    assert.deepEqual([r.opened,r.closed,r.tested,r.published,r.quitCalls],[[],[],[],[],[]]);
    assert.equal(r.files.get(r.outputLog),"preserved prior diagnostics");
  }
}
testMissingRequestNeverUsesActiveDocument();

function testTargetAndReceiptConflicts() {
  for (const options of [{},{registered:true,dirty:true},{quitAfterPublish:true,includeForeignDocument:true},
      {targetURI:"file:///C|/project/file.txt", initialDocuments:false},{directory:true, initialDocuments:false},
      {initialDocuments:false,modeToken:"9".repeat(32)}, {modeTarget:"file:///C|/unrelated.fla"}]) {
    const r=runHarness(options);
    assert.deepEqual([r.opened,r.closed,r.tested,r.published,r.quitCalls],[[],[],[],[],[]]);
    assert.match(r.files.get(r.errorMarker), options.modeToken || options.modeTarget ? /^unknown\n1{32}\n/ : /^rejected\n1{32}\n/);
    assert.equal(r.files.has(r.doneMarker),false);
  }
  const failed=runHarness({initialDocuments:false,coldStart:true,quitAfterPublish:true,quitFails:true});
  assert.equal(failed.files.get(failed.doneMarker),done);
  assert.match(failed.files.get(failed.errorMarker),/^unknown\n1{32}\n/);
  const bound=runHarness({rebind:true,initialDocuments:false});
  assert.equal(bound.bindingReads,1);
  assert.equal(bound.files.get(bound.doneMarker),done);
  const wrongOutput=runHarness({initialDocuments:false,profilePath:"C:\\other\\out.swf"});
  assert.deepEqual(wrongOutput.published,[]);
  assert.match(wrongOutput.files.get(wrongOutput.errorMarker),/PUBLISH_OUTPUT_MISMATCH/);
  assert.equal(runHarness({initialDocuments:false,profilePath:"C:\\Program Files (x86)\\CF7\\resources\\scripts\\asLoaderLogic.swf"}).files.get(bound.doneMarker),done);
  const unbound=runHarness({unbound:true,initialDocuments:false});
  assert.equal(unbound.bindingReads,0);
  assert.equal(unbound.files.get(unbound.outputLog),"preserved prior diagnostics");
  assert.deepEqual(unbound.published,[]);
}
testTargetAndReceiptConflicts();
function testFixedNativeOperations() {
  const rows=fs.readFileSync(path.join(root,"scripts/flash-toolchain/native-checks.tsv"),"utf8").trim().split(/\r?\n/).slice(1);
  const project="file:///C|/Program Files (x86)/CF7/resources/";
  for (const line of rows) {
    const [name,xfl,swf]=line.split("\t");
    const opts={initialDocuments:false, targetURI:project+xfl, outputURI:project+swf, nativeFields:[name,"a".repeat(32)]};
    assert.equal(runHarness(opts).published.length,1);
    for(const bad of [{targetURI:project+"wrong.fla"},{outputURI:project+"wrong.swf"},{missingNativeReport:true},
        {nativeFields:["arbitrary-jsfl","a".repeat(32)]}]) {
      const r=runHarness({...opts,...bad});
      assert.equal(r.published.length,0);
      assert.ok(r.files.has(r.errorMarker));
    }
  }
}
testFixedNativeOperations();

function testColdAutomationHostRotatesAcrossWorktreesWithoutSharedPoison() {
  const nonce = "e".repeat(32);
  const projectA = "file:///C|/CF7/main";
  const projectB = "file:///C|/CF7/worktree-b";
  const nonAllowlistedXfl = `${projectA}/scripts/BaseSiegeNativeHost/BaseSiegeNativeHost.xfl`;

  // 1. Cold-started automation host runs testMovie on a non-allowlisted XFL:
  //    records cold.owner + owned-player in machine-global ledger, NEVER shared-player.
  const coldTest = runHarness({
    projectURI: projectA,
    targetURI: nonAllowlistedXfl,
    outputURI: `${projectA}/scripts/BaseSiegeNativeHost.swf`,
    compileMode: "test",
    coldStart: true,
    initialDocuments: false,
    globalLedger: true,
  });
  assert.equal(coldTest.files.get(coldTest.doneMarker), done);
  assert.equal(coldTest.files.get(coldTest.hostDirectory + "/cold.owner"), token);
  assert.equal(coldTest.files.get(coldTest.hostDirectory + "/owned-player"), "true");
  assert.equal(coldTest.files.has(coldTest.hostDirectory + "/shared-player"), false);
  assert.deepEqual(coldTest.playerEvents, ["close-players", "test"]);

  // 2. From a DIFFERENT worktree (projectB), quit_owned_test_host sees the machine-global
  //    cold.owner + document-6.uri, closes players + clean non-allowlisted doc (phase 0),
  //    and quits cleanly (phase 1).
  const rotateClose = runHarness({
    projectURI: projectB,
    targetURI: nonAllowlistedXfl,
    previous: coldTest,
    globalLedger: true,
    controlRequest: `quit_owned_test_host\n${nonce}`,
  });
  assert.equal(rotateClose.closed.length, 1);
  assert.deepEqual(rotateClose.playerEvents, ["close-players"]);
  assert.deepEqual(rotateClose.quitCalls, []);
  assert.match(rotateClose.files.get(rotateClose.controlReceipt), /\nowned=true\nexit_requested=false$/);
  assert.equal(rotateClose.files.has(rotateClose.hostDirectory + "/owned-player"), false);

  const rotateExit = runHarness({
    projectURI: projectB,
    previous: rotateClose,
    globalLedger: true,
    initialDocuments: false,
    hadPlayers: false,
    controlRequest: `quit_owned_test_host\n${nonce}`,
  });
  assert.deepEqual(rotateExit.quitCalls, [true]);
  assert.match(rotateExit.files.get(rotateExit.controlReceipt), /\nowned=true\nexit_requested=true$/);

  // 3. Earlier cold-started automation host can also honor -QuitFlashAfterPublish cleanly,
  //    closing owned-player before quitting.
  const laterPublishQuit = runHarness({
    projectURI: projectB,
    previous: coldTest,
    globalLedger: true,
    initialDocuments: false,
    coldStart: false,
    quitAfterPublish: true,
  });
  assert.equal(laterPublishQuit.files.get(laterPublishQuit.doneMarker), done);
  assert.deepEqual(laterPublishQuit.playerEvents, ["close-players"]);
  assert.deepEqual(laterPublishQuit.quitCalls, [true]);

  // 4. Dirty document or foreign document in cold-started host STILL fail-closed!
  const dirtyRotate = runHarness({
    projectURI: projectA,
    targetURI: nonAllowlistedXfl,
    previous: coldTest,
    globalLedger: true,
    dirty: true,
    controlRequest: `quit_owned_test_host\n${nonce}`,
  });
  assert.match(dirtyRotate.files.get(dirtyRotate.controlReceipt), /\nERROR\n.*DOCUMENT_CONFLICT/);
  assert.deepEqual(dirtyRotate.closed, []);
  assert.deepEqual(dirtyRotate.quitCalls, []);
  assert.equal(dirtyRotate.files.get(dirtyRotate.hostDirectory + "/tainted"), "true");

  const foreignRotate = runHarness({
    projectURI: projectA,
    targetURI: nonAllowlistedXfl,
    previous: coldTest,
    globalLedger: true,
    includeForeignDocument: true,
    controlRequest: `quit_owned_test_host\n${nonce}`,
  });
  assert.match(foreignRotate.files.get(foreignRotate.controlReceipt), /\nERROR\n.*DOCUMENT_CONFLICT/);
  assert.deepEqual(foreignRotate.closed, []);
  assert.deepEqual(foreignRotate.quitCalls, []);

  // 5. Cross-worktree armHostGuard reads activeProject from 3-line opening record without false taint.
  coldTest.files.set(coldTest.hostDirectory + "/opening", `${token}\n${platformPathToURI(uriToPlatformPath(`${projectB}/scripts/asLoader/asLoader.xfl`)).toLowerCase()}\n${projectB}`);
  coldTest.files.set(`${projectB}/scripts/compile_state_uncertain.marker`, `fixture | token=${token} | in-flight`);
  coldTest.fl.documents.push({ name: "asLoader.xfl", id: 99, canRevert: () => false, pathURI: `${projectB}/scripts/asLoader/asLoader.xfl` });
  coldTest.eventListeners.get("documentOpened")();
  assert.equal(coldTest.files.has(coldTest.hostDirectory + "/tainted"), false);
  // Adding an unrelated foreign document STILL taints immediately.
  coldTest.fl.documents.push({ name: "manual.fla*", id: 100, canRevert: () => true, pathURI: `${projectB}/flashswf/manual.fla` });
  coldTest.eventListeners.get("documentOpened")();
  assert.equal(coldTest.files.get(coldTest.hostDirectory + "/tainted"), "true");

  // 6. Human-launched Flash (no cold.owner, no exclusive.owner) STILL marks shared-player and refuses quit.
  const humanTest = runHarness({
    projectURI: projectA,
    compileMode: "test",
    coldStart: false,
    initialDocuments: false,
    globalLedger: true,
  });
  assert.equal(humanTest.files.get(humanTest.hostDirectory + "/shared-player"), "true");
  assert.deepEqual(humanTest.playerEvents, ["test"]);
  const humanQuit = runHarness({
    projectURI: projectA,
    previous: humanTest,
    globalLedger: true,
    initialDocuments: false,
    controlRequest: `quit_owned_test_host\n${nonce}`,
  });
  assert.match(humanQuit.files.get(humanQuit.controlReceipt), /Host ownership unavailable/);
  assert.deepEqual(humanQuit.quitCalls, []);
}
testColdAutomationHostRotatesAcrossWorktreesWithoutSharedPoison();
console.log("[OK] machine-global automation host rotates cleanly across worktrees while protecting human/dirty docs");

function testColdProbeClaimsOwnershipAndAllowsSafeRecovery() {
  const probeNonce = "a".repeat(32);
  const quitNonce = "b".repeat(32);
  const projectA = "file:///C|/CF7/main";

  // 1. Cold readiness probe on an empty host claims cold.owner, arms host guard,
  //    preserves controlCfg, and returns cold_claimed=true.
  const coldProbe = runHarness({
    projectURI: projectA,
    controlRequest: `probe_compile_host\n${probeNonce}`,
    controlSuffix: "cold",
    initialDocuments: false,
    globalLedger: true,
  });
  assert.equal(coldProbe.files.get(coldProbe.controlReceipt), `${probeNonce}\nprobe=ready\nhost=${epoch}\ndocuments=0\ncold_claimed=true`);
  assert.equal(coldProbe.files.get(coldProbe.hostDirectory + "/cold.owner"), probeNonce);
  assert.ok(coldProbe.files.has(coldProbe.controlCfg));
  for (const event of ["documentOpened", "documentNew", "documentChanged"]) {
    assert.equal(typeof coldProbe.eventListeners.get(event), "function");
  }
  assert.deepEqual([coldProbe.opened, coldProbe.closed, coldProbe.published, coldProbe.tested], [[], [], [], []]);

  // Even if the first compile never finishes, quit_owned_test_host can safely quit this host.
  const coldQuit = runHarness({
    projectURI: projectA,
    previous: coldProbe,
    globalLedger: true,
    initialDocuments: false,
    hadPlayers: false,
    controlRequest: `quit_owned_test_host\n${quitNonce}`,
  });
  assert.deepEqual(coldQuit.quitCalls, [true]);
  assert.match(coldQuit.files.get(coldQuit.controlReceipt), /\nowned=true\nexit_requested=true$/);

  // 2. Cold probe on a non-empty (foreign document) host does NOT claim cold.owner.
  const dirtyProbe = runHarness({
    projectURI: projectA,
    controlRequest: `probe_compile_host\n${probeNonce}`,
    controlSuffix: "cold",
    initialDocuments: false,
    includeForeignDocument: true,
    globalLedger: true,
  });
  assert.equal(dirtyProbe.files.has(dirtyProbe.hostDirectory + "/cold.owner"), false);
  assert.equal(dirtyProbe.files.get(dirtyProbe.controlReceipt), `${probeNonce}\nprobe=ready\nhost=${epoch}\ndocuments=1`);

  // 3. Cold probe followed by a coldStart compile (with different compile token) must NOT throw
  //    "Conflicting editor record: cold.owner" and retains the probe's cold.owner.
  const followUpCompile = runHarness({
    projectURI: projectA,
    previous: coldProbe,
    globalLedger: true,
    initialDocuments: false,
    coldStart: true,
  });
  assert.equal(followUpCompile.files.get(followUpCompile.doneMarker), done);
  assert.deepEqual(followUpCompile.published, ["asLoader.xfl"]);
  assert.equal(followUpCompile.files.get(followUpCompile.hostDirectory + "/cold.owner"), probeNonce);

  // 4. Non-probe control request carrying a 4th line "cold" is rejected as invalid.
  const badControl = runHarness({
    projectURI: projectA,
    controlRequest: `quit_owned_test_host\n${quitNonce}`,
    controlSuffix: "cold",
    initialDocuments: false,
    globalLedger: true,
  });
  assert.equal(badControl.files.has(badControl.controlReceipt), false);
  assert.deepEqual(badControl.quitCalls, []);
  assert.ok(badControl.traces.some((line) => /Invalid test player control request/.test(line)));
}
testColdProbeClaimsOwnershipAndAllowsSafeRecovery();
console.log("[OK] cold readiness probe claims ownership safely without conflicting with follow-up cold compile");
console.log("[OK] explicit target, loader binding, authoring ownership and conflicting receipts");
