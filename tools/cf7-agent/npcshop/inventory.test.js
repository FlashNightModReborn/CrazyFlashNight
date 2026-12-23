'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const InventoryRuntime = require('../../../launcher/web/modules/inventory-runtime');
const Protocol = require('../../workbench-live-e2e/shop-shared/protocol');
const { deepClone } = require('../../workbench-live-e2e/shop-shared/common');

test("v10 production physical reader executes every allowed battle-access boundary", () => {
  const capacities = [0, 40, 80, 120, 160, 200, 240];
  function expectedBatches(accessibleCapacity) {
    const batches = [[
      { containerId:"背包", offset:0, limit:50, filterKey:"all" },
      { containerId:"战备箱", offset:0, limit:100, filterKey:"all" },
    ]];
    if (accessibleCapacity > 100) batches.push([
      { containerId:"战备箱", offset:100, limit:100, filterKey:"all" },
    ]);
    if (accessibleCapacity > 200) batches.push([
      { containerId:"战备箱", offset:200, limit:accessibleCapacity - 200, filterKey:"all" },
    ]);
    return batches;
  }
  function snapshot(request, accessibleCapacity, sequence) {
    const bag = request.containerId === "背包";
    const access = bag ? 50 : accessibleCapacity;
    const limit = Math.min(request.limit, Math.max(0, access - request.offset));
    return {
      containerId:request.containerId, capacity:bag ? 50 : 400,
      accessibleCapacity:access, viewCapacity:access, filterKey:"all",
      pageSizeHint:bag ? 50 : 40, locked:!bag && access === 0,
      snapshotSeq:sequence, containerEpoch:bag ? 10 : 20, containerVersion:1,
      offset:request.offset, limit,
      slots:Array.from({ length:limit }, (_unused, index) => ({
        physicalSlot:request.offset + index, occupied:false,
        slotLease:"npc.boundary." + (bag ? "bag." : "battle.") + (request.offset + index),
      })),
      filterFacets:[], filterItemCount:0, setFacets:[], setFilterItemCount:0,
    };
  }
  capacities.forEach((accessibleCapacity) => {
    const batches = expectedBatches(accessibleCapacity);
    const calls = [], pairs = [];
    let completion = null;
    let completionCount = 0;
    const started = InventoryRuntime.readPhysicalInventorySurface(
      (cmd, payload, callback) => {
        const ordinal = calls.length;
        const callId = "npc.boundary." + accessibleCapacity + "." + ordinal;
        calls.push({ cmd, requests:deepClone(payload.requests) });
        const reply = {
          success:true, v:1, sessionNonce:"npc.boundary.session." + accessibleCapacity,
          snapshots:payload.requests.map((request, index) =>
            snapshot(request, accessibleCapacity, 10 + ordinal * 3 + index)),
          type:"panel_resp", domain:"inventory", cmd:"snapshot", callId,
          panel:"npcshop", panelInstanceId:"npc.boundary.owner",
        };
        pairs.push({
          request:{message:{type:'panel',domain:'inventory',cmd,callId,panel:'npcshop',
            panelInstanceId:reply.panelInstanceId,payload},event:{sequence:ordinal*2,ms:ordinal*2}},
          response:{message:reply,event:{sequence:ordinal*2+1,ms:ordinal*2+1}}
        });
        callback(reply);
        return callId;
      },
      { isActive:() => true, expectedPanel:"npcshop",
        expectedPanelInstanceId:"npc.boundary.owner" },
      (result) => { completionCount += 1; completion = result; });
    const verify = require('./verify').inventory;
    assert.equal(verify(pairs).snapshots[1].slots.length, accessibleCapacity);
    if (pairs.length > 1) {
      assert.throws(() => verify(pairs.slice(0,-1)), /supplement count/);
      for (const mutate of [
        x => x.response.message.snapshots[0].containerVersion++,
        x => x.response.message.sessionNonce = 'wrong',
        x => x.response.message.panelInstanceId = 'stale',
        x => x.response.message.snapshots[0].slots.pop(),
        x => x.request.event.ms = pairs[0].response.event.ms
      ]) {
        const copy = deepClone(pairs);
        mutate(copy[1]);
        assert.throws(() => verify(copy));
      }
    }
    assert.strictEqual(started, true, "A=" + accessibleCapacity + " start");
    assert.strictEqual(completionCount, 1, "A=" + accessibleCapacity + " completion");
    assert.strictEqual(completion && completion.success, true,
      "A=" + accessibleCapacity + " result " + JSON.stringify(completion));
    assert.deepStrictEqual(calls.map((call) => call.requests), batches,
      "A=" + accessibleCapacity + " request batches");
    assert.strictEqual(completion.surface.responseCount, batches.length,
      "A=" + accessibleCapacity + " response count");
    assert.strictEqual(completion.surface.windows.length, batches.length + 1,
      "A=" + accessibleCapacity + " raw windows");
    assert.strictEqual(completion.surface.snapshots.length, 2,
      "A=" + accessibleCapacity + " merged snapshots");
    const bag = completion.surface.snapshots[0];
    const battle = completion.surface.snapshots[1];
    assert.deepStrictEqual([bag.containerId, bag.slots.length, battle.containerId,
      battle.offset, battle.limit, battle.slots.length, battle.accessibleCapacity,
      battle.pageSizeHint, battle.locked],
    ["背包", 50, "战备箱", 0, accessibleCapacity, accessibleCapacity,
      accessibleCapacity, 40, accessibleCapacity === 0], "A=" + accessibleCapacity + " merge");
    assert.strictEqual(completion.snapshots[1].limit, Math.min(40, accessibleCapacity),
      "A=" + accessibleCapacity + " visible limit");
    assert.strictEqual(completion.snapshots[1].slots.length, Math.min(40, accessibleCapacity),
      "A=" + accessibleCapacity + " visible slots");
    if (accessibleCapacity === 0) {
      assert.strictEqual(calls.length, 1, "A=0 no supplement");
      assert.strictEqual(calls[0].requests[1].limit, 100, "A=0 exact first probe");
      assert.strictEqual(completion.surface.windows[1].limit, 0, "A=0 authority empty limit");
    }
  });
});
test("permille prices preserve exact floor semantics across known drift vectors", () => {
  assert.strictEqual(Protocol.applyPermilleFloor(18900, 1, 820, "self_test"), 15498);
  assert.strictEqual(Protocol.applyPermilleFloor(300, 1, 820, "self_test"), 246);
  assert.strictEqual(Protocol.applyPermilleFloor(1001, 1, 850, "self_test"), 850);
  assert.strictEqual(Protocol.applyPermilleFloor(17100, 1, 940, "self_test"), 16074);
  assert.strictEqual(Protocol.applyPermilleFloor(2700, 1, 700, "self_test"), 1890);
  assert.strictEqual(Protocol.applyPermilleFloor(1001, 3, 850, "self_test"), 2552);
});
test("permille prices reject fractional, negative, and unsafe intermediates", () => {
  assert.throws(() => Protocol.applyPermilleFloor(100, 1, 819.5, "self_test"),
    /exact integer domain/);
  assert.throws(() => Protocol.applyPermilleFloor(-1, 1, 820, "self_test"),
    /exact integer domain/);
  assert.throws(() => Protocol.applyPermilleFloor(Number.MAX_SAFE_INTEGER, 2, 1000,
    "self_test"), /subtotal exceeds/);
  assert.throws(() => Protocol.applyPermilleFloor(Number.MAX_SAFE_INTEGER, 1, 1000,
    "self_test"), /product exceeds/);
});
