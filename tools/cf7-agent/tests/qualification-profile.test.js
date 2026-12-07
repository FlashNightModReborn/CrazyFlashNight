"use strict";
const assert=require("node:assert/strict"),test=require("node:test"),fs=require("node:fs"),path=require("node:path");
const Profile=require("../regression-profile"),Input=require("../qualification-input");
const {parseUnattendedArguments}=require("../unattended");
const {TrustedRuntimeController}=require("../../workbench-live-e2e/material-shop/trusted-runtime-controller");
const {validateRequest}=require("../lib/contract");
const {bindWorkBudget}=require("../regression-session");
const root=path.resolve(__dirname,"../../.."),candidateId="c-0123456789ab-0123456789-i205";
test("qualification is closed, candidate-only and has no formal fallback",()=>{
 for(const slot of Profile.QUALIFICATION_SLOTS){
  const prep={schema:Profile.SCHEMA,resourcesRoot:root,candidateId,slots:{targetSlot:slot}};
  assert.equal(Profile.resolve(prep).slot,slot); assert(Profile.isQualification(prep));
  assert.throws(()=>Profile.resolve({...prep,candidateId:undefined}));
  assert.throws(()=>parseUnattendedArguments(["--adapter","jsonl","--slot",slot]));
  assert.equal(parseUnattendedArguments(["--adapter","jsonl","--slot",slot,"--candidate-id",candidateId]).slot,slot);
 }
 for(const slot of ["cf7_agent_i2051110_near","CF7_AGENT_I2051110","crazyflasher7_saves"])
  assert.throws(()=>Profile.resolve({schema:Profile.SCHEMA,resourcesRoot:root,candidateId,slots:{targetSlot:slot}}));
});
test("qualification gestures agree across native and client and exclude system shortcuts",()=>{
 const source=fs.readFileSync(path.join(root,"launcher/src/AgentRuntime/Contracts/GameQualificationInput.cs"),"utf8");
 const body=source.split("new[] {")[1].split("}, StringComparer.Ordinal")[0];
 const native=[...body.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(native,Input.GESTURES);
 assert.equal(native.length, 48);
 for(const key of Input.GESTURES)assert(Input.isGesture("q205:"+key));
 for(const key of ["q205:alt+f4","q205:ctrl+a","q205:escape","q205:d+j+k","q205:j+d","j"])
  assert(!Input.isGesture(key));
});

test("qualification sequences require canonical combat keys and an exact total", () => {
  assert.deepEqual(Input.parseSequence("qseq:shift+r+e@25;-@10;w+a+j@30"), [
    { keys: ["shift", "r", "e"], durationMs: 25 },
    { keys: [], durationMs: 10 },
    { keys: ["w", "a", "j"], durationMs: 30 },
  ]);
  assert(Input.isSequence("qseq:-@1;shift+e+space@0001;w+a+s@1998", 2000));
  assert(!Input.isSequence("qseq:e@25;-@15", 39));
  for (const invalid of [
    "", "j+shift@25", "r+r@25", "e+r@25", "w+a+s+d@25", "ctrl@25", "alt@25", "escape@25",
    "f4@25", "tab@25", "win@25", "e@+25", "e@-25", "e@ 25", "e@25\n", "e@25;", "e@0",
    "e@2000;-@1", "-@1;-@1;-@1;-@1;-@1;-@1;-@1",
  ]) {
    assert.equal(Input.parseSequence("qseq:" + invalid), null, invalid);
  }
});

test("the controller and wire validator admit bounded sequences only on the qualification path", async () => {
  const preparation = { schema: Profile.SCHEMA, resourcesRoot: root, candidateId,
    slots: { targetSlot: Profile.QUALIFICATION_SLOTS[0] } };
  const controller = new TrustedRuntimeController(preparation, {});
  let sent = 0;
  controller._withFreshActionCapture = async (kind, fn) => {
    assert.equal(kind, "launcher");
    return fn({});
  };
  controller._perform = async (method, capture, lease, args) => {
    sent++;
    return args;
  };

  const key = "qseq:shift+e+space@100;a+s+j@100;w+a+e@100;shift+r+1@100;d+j+k@100;shift+5+space@100";
  assert(key.length > 64);
  const options = { targetKind: "launcher", key, durationMs: 600 };
  const args = await controller.pressKey(options);
  assert.deepEqual(args, { key, durationMs: 600, repeat: 1, modifiers: [] });
  for (const invalid of [{ durationMs: 599 }, { targetKind: "web_overlay" }, { durationMs: undefined },
    { repeat: 2 }, { modifiers: ["shift"] }, { key: "qseq:shift+tab@600" }]) {
    await assert.rejects(controller.pressKey({ ...options, ...invalid }), { code: "trusted_runtime_key_invalid" });
  }
  assert.equal(sent, 1);
  const ordinary = new TrustedRuntimeController({ ...preparation, slots: { targetSlot: Profile.SLOTS[0] } }, {});
  await assert.rejects(ordinary.pressKey(options), { code: "trusted_runtime_key_invalid" });
  const formal = new TrustedRuntimeController({ ...preparation, candidateId: undefined }, {});
  await assert.rejects(formal.pressKey(options), /immutable candidate/);

  const id = "A".repeat(22);
  const wire = { jsonrpc: "2.0", id: "qualification-sequence", method: "input.press_key", params: {
    actionId: id, idempotencyKey: id, sessionId: id, observationGrantId: id, leaseId: id,
    observationId: id, targetId: id, expectedLifecycleGeneration: 1, expectedSurfaceEpoch: 1,
    expectedCoordinateSpaceVersion: 1, expectedFocusEpoch: 1, expectedModalEpoch: 1,
    deadlineMs: 1000, operation: "input.press_key", reason: "Qualification sequence", arguments: args,
  } };
  assert.doesNotThrow(() => validateRequest(wire));
  for (const invalid of [{ durationMs: 601 }, { modifiers: ["ctrl"] }, { repeat: 2 },
    { key: "qseq:alt@600" }, { key: "e".repeat(65) }]) {
    assert.throws(() => validateRequest({ ...wire, params: { ...wire.params, arguments: { ...args, ...invalid } } }));
  }
  const untimed = { key, repeat: 1, modifiers: [] };
  assert.throws(() => validateRequest({ ...wire, params: { ...wire.params, arguments: untimed } }));
});

test("the regression session reads telemetry in-band after the write budget expires", async () => {
  const preparation = { schema: Profile.SCHEMA, resourcesRoot: root, candidateId,
    slots: { targetSlot: Profile.QUALIFICATION_SLOTS[0] } };
  const snapshot = { schema: "cf7.combat-telemetry.v1", enabled: true, latestSeq: 0,
    receivedCount: 0, droppedCount: 0, hostInput: null, events: [] };
  const calls = [];
  const runner = { async call(...args) { calls.push(args); return snapshot; } };
  let now = 0;
  const session = bindWorkBudget(new TrustedRuntimeController(preparation, runner), () => now, 50);
  now = 50;
  assert.throws(() => session.pressKey(), { code: "regression_checkpoint_due" });
  assert.equal(await session.readCombatTelemetry(), snapshot);
  assert.equal(await session.readCombatTelemetry({ afterSeq: 3, limit: 2 }), snapshot);
  assert.deepEqual(calls, [
    ["qualification.telemetry.read", { afterSeq: 0, limit: 128 }, {}],
    ["qualification.telemetry.read", { afterSeq: 3, limit: 2 }, {}],
  ]);
  await assert.rejects(session.readCombatTelemetry({ limit: 257 }), { code: "arguments_invalid" });
  for (const denied of [
    { ...preparation, candidateId: undefined },
    { ...preparation, slots: { targetSlot: Profile.SLOTS[0] } },
    { ...preparation, slots: { targetSlot: "cf7_agent_a5_material_shop_run" } },
  ]) {
    await assert.rejects(new TrustedRuntimeController(denied, runner).readCombatTelemetry(),
      { code: "unsupported_for_surface" });
  }
  assert.equal(calls.length, 2);
});
test("controller admits gestures only on qualification Launcher and keeps the duration bound",async()=>{
 for(const qualified of [false,true]){
  const prep={schema:Profile.SCHEMA,resourcesRoot:root,candidateId,
    slots:{targetSlot:qualified?Profile.QUALIFICATION_SLOTS[0]:Profile.SLOTS[0]}};
  const controller=new TrustedRuntimeController(prep,{});
  let sent=0;
  controller._withFreshActionCapture=async(kind,fn)=>{assert.equal(kind,"launcher");return fn({});};
  controller._perform=async(method,capture,lease,args)=>{sent++;return args;};
  const options={targetKind:"launcher",key:"q205:shift+d+j",durationMs:500};
  if(qualified)assert.equal((await controller.pressKey(options)).key,options.key);
  else await assert.rejects(controller.pressKey(options),e=>e.code==="trusted_runtime_key_invalid");
  const before=sent;
  for(const patch of [{durationMs:2001},{modifiers:["ctrl"]},{repeat:2},{key:"q205:alt+f4"},{key:"j"}])
   await assert.rejects(controller.pressKey({...options,...patch}),e=>e.code==="trusted_runtime_key_invalid");
  assert.equal(sent,before);
 }
});
