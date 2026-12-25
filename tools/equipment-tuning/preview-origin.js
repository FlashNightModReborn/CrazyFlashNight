"use strict";

// Live format: AuthorityLogFormatter.TryFormatEquipmentTuningDebug retains
// references, not arbitrary JSON fields. Match the extra intent by recomputing
// the whole tuple, never by accepting "event=other" or absence of a click.
const { createHash } = require("crypto");
const REF = /^sha256_[a-f0-9]{24}$/;
const ID = /^[a-zA-Z0-9_.-]{1,96}$/;
const AUTO = "snapshot_initialization";
const USER = "user_selection";
const FLASH = "[EquipmentTuningTask] -> Flash: ";

function ref(value) {
  return "sha256_" + createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function check(ok, reason, item) {
  if (ok) return;
  const code = "tuning_origin_" + reason;
  throw Object.assign(new Error(code), {
    code, phase: "preview_origin", details: { lineNumber: item && item.lineNumber },
  });
}

function fields(body, record) {
  const data = Object.create(null);
  for (const m of body.matchAll(/(?:^|\s)(\w+)=([^\s]+)/g)) {
    check(!(m[1] in data), "duplicate_field", record);
    data[m[1]] = decodeURIComponent(m[2]);
  }
  return data;
}

function parse(record) {
  const body = record.line.replace(/^\d{2}:\d{2}:\d{2}\.\d{3}\s+/, "");
  if (body.startsWith("[WebDebug] ")) {
    if (!body.includes("equipment_tuning")) return null;
    const data = fields(body, record);
    check(data.scope === "equipment_tuning" && data.payload === "redacted"
      && data.event && !data.envelope, "invalid_web", record);
    const proof = data.event === "other" && data.cmd === "equipmentTuningPreview";
    return { kind: proof ? "origin" : data.event, data, lineNumber: record.lineNumber };
  }
  if (body.startsWith(FLASH)) {
    const data = JSON.parse(body.slice(FLASH.length));
    check(data?.task === "cmd" && data.v === 1, "invalid_request", record);
    if (data.action === "equipmentTuningTooltip") {
      return { kind: "tooltip", data, lineNumber: record.lineNumber };
    }
    return { kind: data.action, data, lineNumber: record.lineNumber };
  }
  if (body.startsWith("[XmlSocket:JSON] task=equipment_tuning_response command=tooltip ")) {
    return { kind: "tooltip_response", data: fields(body, record), lineNumber: record.lineNumber };
  }
  if (/^event=equipment_tuning_(panel_bound|snapshot_confirmed|preview_settled|commit_settled|reconcile\w*)\b/.test(body)) {
    const data = fields(body, record);
    return { kind: data.event.slice("equipment_tuning_".length), data, lineNumber: record.lineNumber };
  }
  if (body.startsWith("event=authority_flash_call_bound domain=inventory ")) {
    const data = fields(body, record);
    if (data.cmd === "tooltip") return null;
    return { kind: data.cmd === "snapshot" ? "inventory_snapshot" : "inventory_write",
      data, lineNumber: record.lineNumber };
  }
  if (/^event=inventory_(?:write|refresh|mutation|reconcile)/.test(body)) {
    return { kind: "inventory_write", lineNumber: record.lineNumber };
  }
  return null;
}

function sameSource(left, right) {
  return left && right && left.sourceKind === "inventory" && left.containerId === "背包"
    && left.sourceKind === right.sourceKind && left.containerId === right.containerId
    && left.slot === right.slot && Number.isInteger(left.slot) && left.slot >= 0
    && REF.test(left.expectedLeaseRef) && left.expectedLeaseRef === right.expectedLeaseRef;
}

function proof(item, snapshot, origin, phase, call, operation, intent) {
  const expected = ref(JSON.stringify(["tuning.origin.v1", phase, origin,
    snapshot.panelInstanceId, snapshot.viewSessionId, snapshot.callId,
    call, operation, intent, true]));
  check(item.kind === "origin" && item.data.callId === call
    && item.data.sourceKeyRef === snapshot.sourceKeyRef
    && item.data.intentKeyRef === expected, "invalid_" + phase, item);
}

function isSession(data, snapshot) {
  return data.panelInstanceId === snapshot.panelInstanceId
    && data.viewSessionId === snapshot.viewSessionId;
}

// Allow only a prefix while waiting. A missing event in the middle, a replay
// or any event outside the exact sequence is never fixed by polling longer.
function prefix(events, kinds) {
  for (const [i, item] of events.entries()) {
    check(item.kind === kinds[i], "unexpected_" + (kinds[i] || "extra_event"), item);
  }
  return events.length === kinds.length;
}

// Host counts read-only tooltips in remainingPending as well. Never grant an
// exception for an unexplained pending request. Require one exact Host request
// and one successful, later response per outstanding tooltip before adoption.
function pendingTooltips(settled, adopted, snapshot, preview, tooltips) {
  const count = settled.data.remainingPending;
  if (count === "0") return [];
  check(/^[1-9]\d*$/.test(count) && tooltips, "settled_mismatch", settled);
  const pairs = [];
  for (const request of tooltips.values()) {
    const { data, response } = request;
    if (request.lineNumber >= settled.lineNumber
        || (response && response.lineNumber < settled.lineNumber)) continue;
    check(response && response.lineNumber < adopted.lineNumber && response.data.success === "true"
      && response.data.payload === "redacted" && isSession(data, snapshot)
      && data.writeEpoch === snapshot.writeEpoch && sameSource(data.source, snapshot.source)
      && data.callId !== preview.callId && data.callId !== snapshot.flashCallId
      && ID.test(data.requestCallId || "") && data.requestCallId !== preview.requestCallId,
    "unproven_tooltip", request);
    pairs.push({ flashCallId: data.callId, issuedLine: request.lineNumber, settledLine: response.lineNumber });
  }
  check(String(pairs.length) === count, "settled_mismatch", settled);
  return pairs;
}

function readPreview(events, snapshot, origin, allowCommit, tooltips, retired) {
  const automatic = origin === AUTO;
  let editingLine;
  if (!automatic && events[0]?.kind === "origin") {
    proof(events[0], snapshot, USER, "editing", snapshot.callId, "enhance", "");
    editingLine = events[0].lineNumber;
    events = events.slice(1);
    if (!events.length) return null;
    check(events[0].kind === "origin", "editing_interrupted", events[0]);
  }
  const kinds = [
    automatic || events[0]?.kind === "origin" ? "origin" : "candidate_hit",
    "origin", "preview_issued", "equipmentTuningPreview",
    "preview_settled", "origin", "preview_adopted",
  ];
  // StampAndPost precedes the Host log. Either acknowledgement may reach disk
  // first; both must follow the request and precede an independent commit.
  if (events[4]?.kind === "origin") kinds.splice(4, 3, "origin", "preview_adopted", "preview_settled");
  if (allowCommit) kinds.push("origin", "commit_issued", "equipmentTuningCommit",
    "commit_settled", "origin", "commit_adopted", "inventory_refresh_settled");
  const complete = prefix(events, kinds);
  if (events.length < 4) return null;
  const [selection, issueProof, issued, request] = events;
  const req = request.data;
  const call = req.requestCallId;
  const operation = req.operation;
  const enhance = operation === "enhance";
  check(isSession(req, snapshot) && typeof call === "string" && ID.test(call) && call !== snapshot.callId
    && call !== snapshot.initialCallId && Number.isSafeInteger(req.callId) && req.callId > 0
    && req.callId !== snapshot.flashCallId && req.writeEpoch === snapshot.writeEpoch
    && sameSource(req.source, snapshot.source), "request_mismatch", request);
  check(!retired?.web.has(call) && !retired?.flash.has(req.callId), "reused_preview_call", request);
  let intent;
  if (enhance) {
    check((automatic || editingLine) && Number.isInteger(req.targetLevel) && req.targetLevel >= 1 && req.targetLevel <= 13
      && req.candidateKey == null && !allowCommit, "invalid_enhancement", request);
    intent = "enhance|" + req.targetLevel;
    proof(selection, snapshot, origin, "scheduled", snapshot.callId, operation, intent);
  } else {
    check(!automatic && /^(install_tier|install_mod|replace_mod|detach_mod)$/.test(operation)
      && selection.kind === "candidate_hit" && typeof req.candidateKey === "string"
      && req.candidateKey.length > 0 && req.candidateKey.length <= 128, "candidate_required", selection);
    intent = operation + "|" + req.candidateKey + "|" + (req.replaceCandidateKey || "");
    check(selection.data.sourceKeyRef === snapshot.sourceKeyRef
      && selection.data.intentKeyRef === ref(intent), "candidate_mismatch", selection);
  }
  proof(issueProof, snapshot, origin, "preview_issued", call, operation, intent);
  function matching(item, tokenPresent) {
    check(item.data.callId === call && item.data.sourceKeyRef === snapshot.sourceKeyRef
      && item.data.intentKeyRef === ref(intent) && item.data.tokenPresent === String(tokenPresent),
    "web_tuple", item);
  }
  matching(issued, false);
  if (events.length < 7) return null;
  const settled = events[kinds.indexOf("preview_settled")];
  const adopted = events[kinds.indexOf("preview_adopted")];
  proof(events[kinds.indexOf("preview_adopted") - 1], snapshot, origin,
    "preview_adopted", call, operation, intent);
  matching(adopted, true);
  const host = settled.data;
  check(isSession(host, snapshot) && host.webCallId === call && host.requestCallId === call
    && host.flashCallId === String(req.callId) && REF.test(host.tokenRef)
    && host.sourceKeyRef === snapshot.sourceKeyRef && host.intentKeyRef === ref(intent)
    && host.operation === operation && host.candidateKey === (enhance ? "-" : req.candidateKey)
    && host.outcome === "success", "settled_mismatch", settled);
  const tooltipEvidence = pendingTooltips(settled, adopted, snapshot, req, tooltips);
  if (!automatic && snapshot.initialTokenRef) {
    check(snapshot.initialTokenRef !== host.tokenRef && snapshot.initialFlashId !== req.callId,
      "replayed_preview", settled);
  }
  check(!retired?.tokens.has(host.tokenRef), "reused_preview_token", settled);
  if (allowCommit && events.length >= 9) {
    const commit = events[8].data.callId;
    check(ID.test(commit || "") && ![call, snapshot.callId, snapshot.initialCallId].includes(commit),
      "commit_call", events[8]);
    check(!retired.web.has(commit), "reused_commit_call", events[8]);
    proof(events[7], snapshot, USER, "commit_issued", commit, operation, intent);
    if (events.length >= 10) {
      const write = events[9].data;
      check(Number.isSafeInteger(write.callId) && write.callId > 0
        && write.requestCallId === commit && write.expectedTuningTokenRef === host.tokenRef
        && ![req.callId, snapshot.flashCallId, snapshot.initialFlashId].includes(write.callId)
        && !retired.flash.has(write.callId), "commit_not_latest", events[9]);
    }
    if (events.length >= 11) {
      const result = events[10].data;
      check(result.previewWebCallId === call && result.tokenRef === host.tokenRef,
        "commit_not_latest", events[10]);
    }
    if (events.length >= 12) proof(events[11], snapshot, USER, "commit_adopted", commit, operation, intent);
  }
  if (!complete) return null;
  return {
    origin, operation, ...(editingLine ? { editingLine } : {}), tooltipEvidence, webCallId: call, flashCallId: req.callId, tokenRef: host.tokenRef,
    panelInstanceId: host.panelInstanceId, viewSessionId: host.viewSessionId,
    sourceKey: host.sourceKeyRef, candidateKey: enhance ? "" : host.candidateKey,
    intentKey: host.intentKeyRef, snapshotCallId: snapshot.callId,
    lines: events.map(item => item.lineNumber),
    hostSettledLine: settled.lineNumber, adoptedLine: adopted.lineNumber,
  };
}

function initialization(records, gate) {
  // Loading the initial inventory is allowed before the first authoritative
  // snapshot. A refresh after that point cannot be part of initialization.
  const events = records.map(parse).filter(item => item
    && item.kind !== "tooltip" && item.kind !== "tooltip_response"
    && !(item.kind === "inventory_snapshot" && item.lineNumber < gate.tuningSnapshot.lineNumber));
  const [bound, request, confirmed, first] = events;
  check(bound?.kind === "panel_bound" && bound.lineNumber === gate.activeWorkbench.lineNumber
    && request?.kind === "equipmentTuningSnapshot" && !request.data.reconcileAfterCallId
    && confirmed?.kind === "snapshot_confirmed", "first_snapshot", bound);
  const snap = gate.tuningSnapshot;
  const req = request.data;
  check(confirmed.lineNumber === snap.lineNumber && isSession(confirmed.data, snap)
    && bound.data.panelInstanceId === snap.panelInstanceId && isSession(req, snap)
    && req.requestCallId === snap.callId && ID.test(snap.callId || "")
    && ID.test(snap.panelInstanceId || "") && ID.test(snap.viewSessionId || "")
    && !req.reconcileAfterCallIdRef && snap.sourceKey === snap.sourceKeyRef
    && Number.isSafeInteger(req.callId) && req.callId > 0
    && confirmed.data.callId === snap.callId && confirmed.data.stateRef === snap.stateRef
    && confirmed.data.writeEpoch === String(snap.writeEpoch) && req.writeEpoch === snap.writeEpoch
    && REF.test(snap.sourceKeyRef) && confirmed.data.sourceKeyRef === snap.sourceKeyRef
    && sameSource(req.source, req.source), "snapshot_mismatch", confirmed);
  const snapshot = {
    panelInstanceId: snap.panelInstanceId, viewSessionId: snap.viewSessionId,
    callId: snap.callId, flashCallId: req.callId, writeEpoch: snap.writeEpoch,
    sourceKeyRef: snap.sourceKeyRef, source: req.source,
  };
  if (!first) return null;
  check(first.kind === "origin", "preexisting_business", first);
  if (first.data.intentKeyRef === ref(JSON.stringify(["tuning.origin.v1", "idle", AUTO,
    snap.panelInstanceId, snap.viewSessionId, snap.callId, snap.callId, "enhance", "", true]))) {
    proof(first, snapshot, AUTO, "idle", snap.callId, "enhance", "");
    check(events.length === 4, "business_after_idle", events[4]);
    return { snapshot, preview: null };
  }
  const preview = readPreview(events.slice(3), snapshot, AUTO, false);
  if (!preview) return null;
  snapshot.initialCallId = preview.webCallId;
  snapshot.initialFlashId = preview.flashCallId;
  snapshot.initialTokenRef = preview.tokenRef;
  return { snapshot, preview };
}

function interaction(anchor) {
  const mark = anchor.watermark;
  check(mark?.generation && anchor.initialization?.snapshot, "interaction_missing");
  return {
    line: mark.total, offset: mark.byteOffset, events: [], transaction: [], tooltips: new Map(),
    superseded: [], retired: { web: new Set(), flash: new Set(), tokens: new Set() },
  };
}

function manual(records, anchor, commit, state = interaction(anchor)) {
  const { events, transaction } = state;
  for (const record of records) {
    check(record.generation === anchor.watermark.generation && record.lineNumber === ++state.line
      && record.byteStart === state.offset && record.byteEnd > state.offset, "discontinuous", record);
    state.offset = record.byteEnd;
    const item = parse(record);
    if (!item) continue;
    if (item.kind === "tooltip") {
      const id = item.data.callId;
      check(Number.isSafeInteger(id) && id > 0 && !state.tooltips.has(String(id)), "tooltip_call", item);
      state.tooltips.set(String(id), item);
      continue;
    }
    if (item.kind === "tooltip_response") {
      const request = state.tooltips.get(item.data.callId);
      if (request) {
        check(!request.response, "duplicate_tooltip", item);
        request.response = item;
      }
      continue;
    }
    if (item.kind === "inventory_snapshot" && commit) {
      check(events.at(-1)?.kind === "commit_adopted" && !state.refreshStarted,
        "premature_inventory_refresh", item);
      state.refreshStarted = true;
      continue;
    }
    if (item.kind === "candidate_hit" && events.length) {
      // A new click immediately disarms the previous preview. Never skip an
      // unfinished request, an intervening write, or a duplicate response.
      check(events[0].kind === "candidate_hit", "candidate_during_edit", item);
      const prior = readPreview(events, anchor.initialization.snapshot, USER, false,
        state.tooltips, state.retired);
      check(prior, "candidate_before_adoption", item);
      state.superseded.push(prior);
      state.retired.web.add(prior.webCallId);
      state.retired.flash.add(prior.flashCallId);
      state.retired.tokens.add(prior.tokenRef);
      // The global byte/line cursor and tooltip identities deliberately survive.
      events.length = transaction.length = 0;
    }
    events.push(item);
    if (item.kind !== "origin") transaction.push(record);
  }
  if (!commit && events.some(e => /commit|inventory|reconcile/i.test(e.kind))) {
    throw Object.assign(new Error("business_write_observed"), {
      code: "business_write_observed", phase: "preview",
    });
  }
  const preview = readPreview(events, anchor.initialization.snapshot, USER, commit, state.tooltips, state.retired);
  if (!preview) return { ok: false, code: "manual_preview_incomplete" };
  return { ok: true, preview, transaction, supersededPreviews: state.superseded.slice() };
}

module.exports = { initialization, interaction, manual };
