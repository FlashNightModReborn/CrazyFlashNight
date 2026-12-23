"use strict";
const assert = require("assert");
const { createLifecycleOwnership, startLifecycle, completePrecommitCleanup } = require("./shared-adapter");
const tests = [];
function test(name, body) { tests.push({ name, body }); }

test("shared adapter retains exact ownership when readiness fails after spawn", async () => {
  const owner = createLifecycleOwnership("first");
  const calls = [];
  const identity = { pid: 32048 };
  const http = { evidence: { pid: identity.pid, httpPort: 1192 },
    verifyRuntimeIdentity() { calls.push("identity"); return identity; },
    async readTerminalLogSnapshot() { calls.push("boundary"); return { records: [] }; },
    async agentControl(action) { calls.push(action); return { ok: true }; } };
  let thrown = null;
  try {
    await startLifecycle("C:\\repo", "C:\\candidate", "cf7_agent_test", {},
      { readyTimeoutMs: 10, pollMs: 1 }, owner, {
        async allocateLoopbackCdpPort() { calls.push("cdp"); return { port: 52151 }; },
        startLauncherCandidate() { calls.push("spawn"); return { startedAt: "now" }; },
        async waitForAuthenticatedLegacyHttp() { calls.push("http"); return http; },
        queryLauncherCoreProcesses() { return [{ pid: identity.pid }]; },
        assertExclusiveLauncherProcess(_processes, pid) { assert.strictEqual(pid, identity.pid); },
        attestAuthenticatedLauncherProcess() { return { pid: identity.pid, exact: true }; },
        createTerminalLogBoundary() { return { boundary: true }; },
        async waitForAgentControl() { calls.push("agent-ready"); },
        assertResponseSucceeded(response) { assert.strictEqual(response.ok, true); },
        async waitForRuntimeReady() {
          calls.push("ready-failed");
          const error = new Error("reveal watchdog fired before title-frame receipt");
          error.code = "runtime_title_frame_missing";
          throw error;
        },
      });
  } catch (error) { thrown = error; }
  assert(thrown);
  assert.strictEqual(thrown.code, "runtime_title_frame_missing");
  assert.deepStrictEqual({ launchAttempted: owner.launchAttempted,
    launchAccepted: owner.launchAccepted, runtimeReady: owner.runtimeReady,
    phase: owner.phase, pid: owner.identity.pid, cdpPid: owner.cdpBinding.runtimePid },
  { launchAttempted: true, launchAccepted: true, runtimeReady: false,
    phase: "waiting_runtime_ready", pid: 32048, cdpPid: 32048 });
  assert.deepStrictEqual(calls.slice(0, 4), ["cdp", "spawn", "http", "identity"]);
});
test("partial-start cleanup shuts down, proves residue, then releases clone", async () => {
  const calls = [];
  const identity = { pid: 32048 };
  const lifecycle = Object.assign(createLifecycleOwnership("first"), {
    launchAttempted: true, launchAccepted: true, identity,
    processContract: { pid: identity.pid }, cdpBinding: { port: 52151, runtimePid: identity.pid },
    http: { evidence: { pid: identity.pid }, async agentControl(action) {
      calls.push(action); return { success: true };
    } },
  });
  const result = await completePrecommitCleanup({ root: "C:\\repo", lifecycle,
    runtimeOptions: { timeoutMs: 10, pollMs: 1 },
    lifecycleDependencies: {
      assertResponseSucceeded(response) { calls.push("shutdown-accepted");
        assert.strictEqual(response.success, true); },
      async waitForCleanResidue(options) { calls.push("residue");
        assert.strictEqual(options.runtimeIdentity.pid, identity.pid);
        return { observedAt: "now", stableSamples: 3 }; },
    },
    inspectClone() { throw new Error("successful cleanup must not inspect preservation"); },
    releaseClone() { calls.push("clone-release"); return { releasedAt: "now" }; },
  });
  assert.deepStrictEqual(calls,
    ["shutdown", "shutdown-accepted", "residue", "clone-release"]);
  assert.strictEqual(result.runtimeCleanupVerified, true);
  assert.strictEqual(result.shutdownSucceeded, true);
  assert.strictEqual(result.releasedBeforeCommit, true);
  assert.strictEqual(result.cloneAlreadyReleased, true);
});
test("partial-start shutdown failure preserves clone and blocks release", async () => {
  let releases = 0;
  const identity = { pid: 32048 };
  const lifecycle = Object.assign(createLifecycleOwnership("first"), {
    launchAttempted: true, launchAccepted: true, identity,
    processContract: { pid: identity.pid }, cdpBinding: { port: 52151, runtimePid: identity.pid },
    http: { evidence: { pid: identity.pid }, async agentControl() {
      const error = new Error("shutdown unavailable"); error.code = "shutdown_unavailable";
      throw error;
    } },
  });
  const result = await completePrecommitCleanup({ root: "C:\\repo", lifecycle,
    runtimeOptions: { timeoutMs: 10, pollMs: 1 },
    lifecycleDependencies: { async waitForCleanResidue() {
      throw new Error("residue must not run after failed shutdown");
    } },
    inspectClone() { return { lockPresent: true, recoveryPresent: true }; },
    releaseClone() { releases += 1; },
  });
  assert.strictEqual(releases, 0);
  assert.strictEqual(result.reason, "authenticated_shutdown_failed");
  assert.strictEqual(result.preservedForManualRecovery, true);
  assert.strictEqual(result.releasedBeforeCommit, undefined);
});
test("partial-start residue failure preserves clone after accepted shutdown", async () => {
  let releases = 0;
  const identity = { pid: 32048 };
  const lifecycle = Object.assign(createLifecycleOwnership("first"), {
    launchAttempted: true, launchAccepted: true, identity,
    processContract: { pid: identity.pid }, cdpBinding: { port: 52151, runtimePid: identity.pid },
    http: { evidence: { pid: identity.pid }, async agentControl() { return { ok: true }; } },
  });
  const result = await completePrecommitCleanup({ root: "C:\\repo", lifecycle,
    runtimeOptions: { timeoutMs: 10, pollMs: 1 },
    lifecycleDependencies: {
      assertResponseSucceeded(response) { assert.strictEqual(response.ok, true); },
      async waitForCleanResidue() {
        const error = new Error("candidate residue remains"); error.code = "runtime_residue_timeout";
        throw error;
      },
    },
    inspectClone() { return { lockPresent: true, recoveryPresent: true }; },
    releaseClone() { releases += 1; },
  });
  assert.strictEqual(releases, 0);
  assert.strictEqual(result.shutdownSucceeded, true);
  assert.strictEqual(result.reason, "runtime_residue_unverified");
  assert.strictEqual(result.preservedForManualRecovery, true);
});
test("unbound partial start cannot release clone", async () => {
  let releases = 0;
  const lifecycle = Object.assign(createLifecycleOwnership("first"), {
    launchAttempted: true, launchAccepted: true,
  });
  const result = await completePrecommitCleanup({ root: "C:\\repo", lifecycle,
    runtimeOptions: { timeoutMs: 10, pollMs: 1 },
    inspectClone() { return { lockPresent: true, recoveryPresent: true }; },
    releaseClone() { releases += 1; },
  });
  assert.strictEqual(releases, 0);
  assert.strictEqual(result.reason, "partial_start_identity_unavailable");
  assert.strictEqual(result.preservedForManualRecovery, true);
});
async function run() {
  for (const t of tests) await t.body();
  return { passed: tests.length, total: tests.length };
}
module.exports = { run };
if (require.main === module) run().then(r => console.log(JSON.stringify(r))).catch(e => {
  console.error(e);
  process.exitCode = 1;
});
