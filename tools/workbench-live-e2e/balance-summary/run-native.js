#!/usr/bin/env node
"use strict";

// Real Windows candidate route. No business API is invoked by eval: eval only
// installs a passive listener or reads DOM/state. Mutations use observed UI refs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Plan = require("./native-plan");

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (["--execute", "--plan-only"].includes(key)) result[key.slice(2)] = true;
    else if (["--corpus", "--seed-slot", "--slot", "--candidate-root", "--out"].includes(key)) {
      assert.ok(argv[i + 1] && !argv[i + 1].startsWith("--"), "missing value: " + key);
      result[key.slice(2)] = argv[++i];
    } else throw new Error("unknown argument: " + key);
  }
  assert.ok(result.corpus, "--corpus is required (generate weapon-summary-consumers corpus first)");
  assert.ok(!(result.execute && result["plan-only"]), "choose --execute or --plan-only");
  return result;
}

function ok(result, label) {
  assert.ok(result && (result.success === true || result.ok === true),
    label + ": " + JSON.stringify(result));
  return result;
}

function parseFrozenCoherence(text) {
  // The existing verifier writes its JSON followed by one human-readable OK line.
  const footer = text.lastIndexOf("\n[RuntimeBundleV2] OK ");
  assert.ok(footer >= 0, "full v2 verifier completion line missing");
  const value = JSON.parse(text.slice(0, footer).replace(/^\uFEFF/, "").trim());
  assert.equal(value.schema, "cf7-runtime-bundle-verification.v2");
  assert.equal(value.passed, true);
  assert.equal(value.state, "frozen-source", "candidate must bind the specified frozen source HEAD");
  assert.deepEqual(value.errors, []);
  return value;
}

const INSTALL_CAPTURE = `(function () {
  if (window.__cfn428Capture) return {installed:true};
  var state = {sequence:0, messages:[]};
  state.listener = function (event) {
    var data = event.data;
    if (typeof data === 'string') { try { data=JSON.parse(data); } catch (_) { return; } }
    if (!data || data.type !== 'panel_resp' || ['crafting','inventory'].indexOf(data.domain) < 0) return;
    state.messages.push({sequence:++state.sequence, data:JSON.parse(JSON.stringify(data))});
    if (state.messages.length > 512) state.messages.shift();
  };
  if (!window.chrome || !window.chrome.webview) throw new Error('native_webview_required');
  window.chrome.webview.addEventListener('message',state.listener);
  window.__cfn428Capture=state;
  return {installed:true};
})()`;

async function runNative(root, args, plan) {
  assert.equal(process.platform, "win32", "native execution requires Windows Host/WebView2/AVM1; plan-only works in cloud");
  assert.ok(args["seed-slot"] && args.slot && args["candidate-root"],
    "--execute requires --seed-slot, --slot and exact --candidate-root");
  assert.ok(process.env.APPDATA, "APPDATA is required for owned SOL protection");
  const CloneGuard = require("../lib/clone-save-guard");
  const Generic = require("../kshop/generic-opener");
  const RuntimeGuard = require("../lib/runtime-guard");
  const Identity = require("../../lib/runtime-process-identity");
  const Observation = require("../lib/launcher-observation");
  const { assertAgentSlot } = require("../../cf7-agent/player-save-guard");
  const { HarnessOrchestrator, resolveRuntimeExecutable } = require("../../cf7-agent/harness-orchestrator");
  const Crafting = require("../../../launcher/web/modules/crafting-runtime");
  const Inventory = require("../../../launcher/web/modules/inventory-runtime");
  assertAgentSlot(args.slot);
  const candidateRoot = fs.realpathSync(path.resolve(args["candidate-root"]));
  const appData = fs.realpathSync(process.env.APPDATA);
  const sourceStatus = execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--",
    "launcher/src", "launcher/web", "data", "scripts"], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(sourceStatus, "", "commit/isolate candidate sources before native evidence: " + sourceStatus);
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const runDir = path.join(root, "tmp", "workbench-live-e2e", "balance-summary",
    args.slot + "-" + new Date().toISOString().replace(/[:.]/g, "-"));
  fs.mkdirSync(runDir, { recursive: true });
  const write = (name, value) => fs.writeFileSync(path.join(runDir, name), JSON.stringify(value, null, 2) + "\n");
  const result = { schema: "cfn428.native-core-result.v1", status: "RUNNING",
    sourceCommit, candidateRoot, slot: args.slot, runDir, commitAttempts: 0,
    manualRemaining: plan.manualRemaining, evidenceKind: "native_candidate_route" };
  write("plan.json", plan); write("result.json", result);
  const orchestrator = new HarnessOrchestrator(root);
  let lock, preparation, collateralBefore, identity, panelOwner, activeCraftCategory;
  const expectedCandidate = () => {
    const resolved = resolveRuntimeExecutable(root, "isolated_candidate");
    assert.equal(fs.realpathSync(resolved.deploymentRoot).toLowerCase(), candidateRoot.toLowerCase(),
      "active/latest runtime resolver drifted; select this exact candidate using existing dev tooling");
    return resolved;
  };
  async function evaluate(script, action = "eval_readonly") {
    return ok(await orchestrator.webAct({ action, script }), "passive WebView observation").result;
  }
  async function messages() {
    return evaluate("(window.__cfn428Capture ? window.__cfn428Capture.messages : [])");
  }
  async function cursor() {
    return evaluate("(window.__cfn428Capture ? window.__cfn428Capture.sequence : 0)");
  }
  async function waitMessage(after, predicate, label) {
    assert.ok(typeof panelOwner === "string" && panelOwner.length, "exact active panel owner required");
    const expectedOwner = panelOwner;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const rows = await messages();
      const found = rows.find((row) => row.sequence > after
        && row.data.panelInstanceId === expectedOwner && predicate(row.data));
      if (found) {
        write("latest-responses.json", rows);
        return found.data;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("timed out awaiting real " + label + "; no action is retried");
  }
  async function openCraft(recipe) {
    if (activeCraftCategory === recipe.category) return;
    ok(await orchestrator.status(), "session status");
    await closeSettled();
    panelOwner = ok(await orchestrator.panelOpen({ panel: "crafting", category: recipe.category }), "open crafting").panelInstanceId;
    activeCraftCategory = recipe.category;
    await evaluate(INSTALL_CAPTURE, "eval");
  }
  async function closeSettled() {
    if (activeCraftCategory) {
      // Escape can be consumed by the recipe search. Use the actual category header close button.
      await clickObserved(`(function(){
        var el = document.querySelector('.arm-close,.isp-close');
        return el ? {ref:el.getAttribute('data-cf7-harness-ref'),disabled:!!el.disabled} : null;
      })()`, "crafting header close");
      activeCraftCategory = null;
    }
    ok(await orchestrator.panelClose({ force: false }), "close settled panel");
  }
  async function clickObserved(script, label) {
    const deadline = Date.now() + 15000;
    let snapshot;
    do {
      snapshot = ok(await orchestrator.webSnapshot({ maxElements: 500 }), "observe controls");
      const target = await evaluate(script);
      if (target && target.ref && target.disabled === false) {
        // Catalogue and preview load asynchronously. Only the observation is retried.
        ok(await orchestrator.webAct({ action: "click", ref: target.ref }), label);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
    write("missing-control-snapshot.json", snapshot);
    throw new Error("no unique enabled " + label);
  }
  async function previewRecipe(recipe) {
    await openCraft(recipe);
    const after = await cursor();
    const prefix = recipe.category === "铁枪会" ? "isp" : "arm";
    const indexClass = prefix === "isp" ? "isp-item-num" : "arm-item-idx";
    await clickObserved(`(function(){ var rows=Array.from(document.querySelectorAll('.${prefix}-item')).filter(function(el){
      var index=el.querySelector('.${indexClass}'), name=el.querySelector('.${prefix}-item-name');
      return index && Number(index.textContent)===${recipe.recipeIndex + 1} && name && name.textContent===${JSON.stringify(recipe.metadata.displayName || recipe.name)};
    }); return rows.length===1 ? {ref:rows[0].getAttribute('data-cf7-harness-ref'),disabled:!!rows[0].disabled} : null; })()`, "recipe " + recipe.name);
    const preview = await waitMessage(after, (data) => data.domain === "crafting" && data.cmd === "preview"
      && (data.success === false || data.category === recipe.category && data.recipeIndex === recipe.recipeIndex), recipe.name + " preview");
    validatePreview(preview, recipe);
    write(recipe.name + "-preview.json", preview);
    return preview;
  }
  function validatePreview(preview, recipe) {
    ok(preview, "preview");
    const payload = {};
    if (preview.useBattleBox === true) payload.useBattleBox = true;
    if (preview.technique !== undefined) payload.technique = preview.technique;
    assert.ok(Crafting.validateBusinessResponse(preview, { cmd: "preview", metadata: { payload } }),
      "actual CraftingRuntime rejected native preview");
    assert.equal(preview.output.name, recipe.name);
    if (preview.canCommit === true) {
      assert.deepEqual(preview.acceptedPlan.outputPrototype.item.balanceSummary, recipe.summary);
    } else {
      assert.equal(Object.prototype.hasOwnProperty.call(preview, "acceptedPlan"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(preview, "craftToken"), false);
    }
    assert.equal(preview.craftCount, 1);
  }
  async function start(label) {
    expectedCandidate();
    // Re-resolve identity before every launch; the build must remain immutable.
    Identity.assertRuntimeIdentity(identity, Identity.resolveExpectedRuntimeIdentity(root, candidateRoot));
    const started = ok(await orchestrator.startSession({ slot: args.slot, runtimeMode: "isolated_candidate",
      allowHeadlessFallback: false }), label);
    Identity.assertRuntimeIdentity(identity, started.runtimeIdentity);
    Observation.assertExclusiveLauncherProcess(Observation.queryLauncherCoreProcesses(), started.corePid);
    write(label + ".json", started);
  }
  async function inventoryReadback(label, commit) {
    await closeSettled();
    ok(await orchestrator.panelOpen({ panel: "workbench", profile: "battlebox", view: "storage" }), "open inventory");
    await evaluate(INSTALL_CAPTURE, "eval");
    // Reopen after listener installation so evidence is from the current query.
    ok(await orchestrator.panelClose({ force: false }), "close read-only inventory");
    const after = await cursor();
    panelOwner = ok(await orchestrator.panelOpen({ panel: "workbench", profile: "battlebox", view: "storage" }), "reopen inventory").panelInstanceId;
    const response = await waitMessage(after, (data) => data.domain === "inventory" && data.success === true
      && JSON.stringify(data).includes('"HSR10tac"'), "persisted inventory projection");
    const matches = [];
    const outputSlot = commit.acceptedPlan.outputDelivery.physicalSlot;
    function find(value) {
      if (!value || typeof value !== "object") return;
      if (value.containerId === "背包" && Array.isArray(value.slots)
          && Inventory.isValidSnapshot(value)) {
        const slot = value.slots.find((entry) => entry.physicalSlot === outputSlot && entry.occupied === true);
        if (slot && slot.item.name === plan.primary) matches.push(slot);
      }
      Object.values(value).forEach(find);
    }
    find(response);
    assert.ok(matches.length > 0, "receipt slot missing from current strict inventory snapshot");
    for (const slot of matches) {
      assert.deepEqual(slot.item, commit.outputReceipt.item);
      assert.deepEqual(slot.confirmProjection, commit.outputReceipt.confirmProjection);
    }
    const cardBadge = await evaluate(`(function(){var cards=Array.from(document.querySelectorAll(
      '.inventory-slot-card[data-container-id="背包"][data-physical-slot="${outputSlot}"]')).filter(function(card){
        return card.getBoundingClientRect().width>0 && card.getBoundingClientRect().height>0;
      });if(cards.length!==1)return null;var card=cards[0],badge=card.querySelector('[data-balance-state="confirmed"]'),
        name=card.querySelector('.item-card-body b');
      return badge && name ? {slot:card.getAttribute('data-physical-slot'),name:name.textContent,
        weight:badge.getAttribute('data-balance-weight'),text:badge.textContent,title:badge.getAttribute('title')}:null;})()`);
    assert.ok(cardBadge, "receipt-bound inventory card badge missing");
    assert.equal(cardBadge.name, commit.outputReceipt.item.displayName);
    assert.equal(cardBadge.weight, String(plan.crafting[0].summary.weightLayers));
    write(label + ".json", { response, cardBadge, dom: await orchestrator.webSnapshot({ maxElements: 500 }) });
    ok(await orchestrator.webScreenshot({ outputPath: path.join(runDir, label + ".png") }), "native inventory screenshot");
  }
  try {
    expectedCandidate();
    // RuntimeIdentity alone binds bytes to a manifest, not the candidate to HEAD.
    // The existing full v2 verifier performs that source/recipe/toolchain binding.
    // Never replace this with IntegrityOnly or infer coherence from a path/hash.
    const coherenceText = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-File",
      path.join(root, "tools", "verify-runtime-bundle-v2.ps1"), "-ProjectRoot", root,
      "-DeploymentRoot", candidateRoot, "-FrozenSourceCommitOid", sourceCommit, "-Json"],
    { cwd: root, encoding: "utf8", timeout: 180000, maxBuffer: 16 * 1024 * 1024 });
    fs.writeFileSync(path.join(runDir, "source-runtime-coherence.log"), coherenceText);
    write("source-runtime-coherence.json", parseFrozenCoherence(coherenceText));
    const resolved = RuntimeGuard.resolveCandidateIdentityBeforeMutation({ root, candidateRoot,
      assertNoRuntime() {
        Observation.assertExclusiveLauncherProcess(Observation.queryLauncherCoreProcesses(), null);
      },
      prepareClone(expectedIdentity) {
        identity = expectedIdentity;
        const existing = CloneGuard.captureSlotArtifactSet({ root, appData, slot: args.slot, requireJson: false });
        assert.equal(existing.artifacts.length, 0, "use a fresh dedicated target; do not overwrite a prior acceptance slot");
        lock = CloneGuard.acquireCloneLock({ root, slot: args.slot, runDir });
        collateralBefore = Generic.captureSaveUniverse(root, appData, args.slot);
        preparation = CloneGuard.prepareDedicatedClone({ root, appData, runDir, lock,
          seedSlot: args["seed-slot"], targetSlot: args.slot,
          validateSeed: Generic.isValidSaveData, validateTarget: Generic.isValidSaveData,
          transformId: "cfn428-native-fixture-v1", transformJson: (seed) => Plan.transformFixture(seed, plan) });
        assert.equal(preparation.targetBefore.artifacts.length, 0);
        return preparation;
      } });
    write("candidate-and-clone.json", resolved);
    write("protected-saves-before.json", collateralBefore);
    const prepared = CloneGuard.readExactSlot(root, args.slot).data;
    assert(!prepared._store, "expected a fresh unbound seed");
    write("target-prepared.json", prepared);
    await start("first-start");
    const primary = plan.crafting[0];
    let preview = await previewRecipe(primary);
    assert.equal(preview.canCommit, false); assert.equal(preview.enoughMaterials, false);
    assert.equal(preview.useBattleBox === true, false);
    assert.ok(preview.materials.some((item) => item.name === plan.fixture.missingIngredient && item.enough === false));
    const after = await cursor();
    await clickObserved(`(function(){ var rows=Array.from(document.querySelectorAll('.crafting-battlebox-toggle')).filter(function(el){
      return (el.getAttribute('data-crafting-battlebox-toggle')==='1' && el.getAttribute('aria-pressed')==='false')
        || (el.getAttribute('role')==='switch' && el.getAttribute('aria-checked')==='false');
    });return rows.length===1 ? {ref:rows[0].getAttribute('data-cf7-harness-ref'),disabled:!!rows[0].disabled}:null;})()`, "battle-box material toggle");
    preview = await waitMessage(after, (data) => data.domain === "crafting" && data.cmd === "preview"
      && (data.success === false || data.recipeIndex === primary.recipeIndex && data.useBattleBox === true), "ready HSR10tac preview");
    validatePreview(preview, primary);
    assert.equal(preview.canCommit, true); assert.equal(preview.skills.smithEnabled, true);
    assert.equal(preview.output.enhancementLevel, plan.fixture.enhancement);
    write("HSR10tac-ready.json", preview);
    ok(await orchestrator.webScreenshot({ outputPath: path.join(runDir, "HSR10tac-ready.png") }), "native ready screenshot");
    const commitAfter = await cursor();
    result.commitAttempts += 1; write("result.json", result);
    await clickObserved(`(function(){var rows=Array.from(document.querySelectorAll('.arm-confirm'));return rows.length===1 ?
      {ref:rows[0].getAttribute('data-cf7-harness-ref'),disabled:!!rows[0].disabled}:null;})()`, "one HSR10tac commit");
    const commit = await waitMessage(commitAfter, (data) => data.domain === "crafting" && data.cmd === "commit", "single commit receipt");
    write("HSR10tac-commit.json", commit);
    assert.ok(Crafting.validateBusinessResponse(commit, { cmd: "commit" }) && commit.success === true,
      "unknown/malformed/failed write: preserve state; reconcile, never retry");
    assert.deepEqual(commit.acceptedPlan, preview.acceptedPlan);
    assert.deepEqual(commit.outputReceipt.item.balanceSummary, primary.summary);
    for (const recipe of plan.crafting.slice(1)) {
      const alternative = await previewRecipe(recipe);
      assert.equal(alternative.canCommit, true, "representative preview must be actually ready: " + recipe.name);
      ok(await orchestrator.webScreenshot({ outputPath: path.join(runDir, recipe.name + "-preview.png") }), "native preview screenshot");
    }
    await inventoryReadback("inventory-before-restart", commit);
    write("first-responses.json", await messages());
    const firstExit = ok(await orchestrator.saveAndExit(), "durable save and exit before restart");
    write("first-exit.json", firstExit);
    const saved = CloneGuard.readExactSlot(root, args.slot).data;
    assert(saved._store, "expected a bound Host commit after exit");
    write("target-after-commit.json", saved);
    write("commit-save-check.json", Plan.verifyCraftSave(prepared, saved, preview, commit));
    await start("restart");
    await inventoryReadback("inventory-after-restart", commit);
    write("second-exit.json", ok(await orchestrator.saveAndExit(), "readback save and exit"));
    const restarted = CloneGuard.readExactSlot(root, args.slot).data;
    assert(restarted._store?.saveId === saved._store.saveId && restarted._store.rev > saved._store.rev,
      "restart must commit a new revision of the same role");
    write("target-after-restart.json", restarted);
    Plan.assertRestartInventory(saved, restarted);
    const collateralAfter = Generic.captureSaveUniverse(root, appData, args.slot);
    write("protected-saves-after.json", collateralAfter);
    result.protectedSaves = Generic.assertSaveUniverseInvariant(collateralBefore, collateralAfter);
    write("clone-release.json", CloneGuard.releaseDedicatedClone({ lock, preparation, appData }));
    result.status = "CORE_ROUTE_PASSED_PENDING_LOCAL_CASES";
    result.nativeRestarts = 1;
    result.previewNames = plan.crafting.map((row) => row.name);
    result.output = commit.outputReceipt;
  } catch (error) {
    result.status = "BLOCKED_OR_FAILED_RECONCILIATION_REQUIRED";
    result.error = { message: error.message, code: error.code || null, stack: error.stack };
    result.session = orchestrator.activeSession ? { corePid: orchestrator.activeSession.corePid,
      sessionEpoch: orchestrator.activeSession.sessionEpoch, sessionDir: orchestrator.activeSession.sessionDir } : null;
    // Never force-close/rebind/retry after a possibly delivered write. Existing
    // clone recovery and the isolated process are kept for an explicit local audit.
    if (orchestrator.activeSession) orchestrator.activeSession.client.close();
    write("result.json", result);
    throw Object.assign(error, { runDir });
  }
  write("result.json", result);
  return result;
}

async function main(argv) {
  const args = parseArgs(argv);
  const root = path.resolve(__dirname, "..", "..", "..");
  const plan = Plan.buildPlan(root, path.resolve(args.corpus));
  if (!args.execute) {
    if (args.out) { fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(path.resolve(args.out), JSON.stringify(plan, null, 2) + "\n"); }
    console.log(JSON.stringify({ status: "PLAN_ONLY_NATIVE_NOT_RUN", output: args.out || null,
      recipes: plan.crafting.map((row) => ({ name: row.name, category: row.category, recipeIndex: row.recipeIndex })),
      fractionalInventoryCount: plan.fractionalInventory.length }));
    return;
  }
  const result = await runNative(root, args, plan);
  console.log(JSON.stringify({ status: result.status, runDir: result.runDir, manualRemaining: result.manualRemaining }));
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", error: error.message, runDir: error.runDir || null }));
  process.exitCode = 1;
});
module.exports = { parseArgs, parseFrozenCoherence, runNative };
