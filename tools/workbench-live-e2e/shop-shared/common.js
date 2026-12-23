"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const TRANSCRIPT_SCHEMA = "workbench-live-e2e.npc.transcript.v1";
const EVENT_SCHEMA = "workbench-live-e2e.npc.passive-event.v1";
const TOKEN_REF_RE = /^sha256:[a-f0-9]{64}$/;
const OPAQUE_ID_RE = /^[A-Za-z0-9._~-]{1,160}$/;
const TRADE_TOKEN_KEYS = new Set(["tradeToken", "expectedTradeToken", "batchToken", "expectedBatchToken"]);

class NpcJourneyError extends Error {
  constructor(code, phase, message, details) {
    super(message);
    this.name = "NpcJourneyError";
    this.code = String(code || "npc_journey_failed");
    this.phase = String(phase || "unknown");
    this.details = details || null;
  }
}

function fail(code, phase, message, details) {
  throw new NpcJourneyError(code, phase, message, details);
}

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireObject(value, code, phase, message) {
  if (!isPlainObject(value)) fail(code, phase, message);
  return value;
}

function requireArray(value, code, phase, message) {
  if (!Array.isArray(value)) fail(code, phase, message);
  return value;
}

function requireOne(values, code, phase, message, details) {
  if (!Array.isArray(values) || values.length !== 1) {
    fail(code, phase, message, Object.assign({ count: Array.isArray(values) ? values.length : -1 }, details || {}));
  }
  return values[0];
}

function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isPlainObject(value)) return value;
  const output = {};
  Object.keys(value).sort().forEach((key) => { output[key] = stableValue(value[key]); });
  return output;
}

function canonicalJson(value) {
  return JSON.stringify(stableValue(value));
}

function deepEqual(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

function sha256Bytes(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sha256Text(value) {
  return sha256Bytes(Buffer.from(String(value), "utf8"));
}

function tokenRef(value) {
  return "sha256:" + sha256Text(String(value == null ? "" : value));
}

function redactAuthorityTokens(value, keyHint) {
  if (Array.isArray(value)) return value.map((entry) => redactAuthorityTokens(entry, keyHint));
  if (!isPlainObject(value)) {
    if (TRADE_TOKEN_KEYS.has(String(keyHint || "")) && typeof value === "string") return tokenRef(value);
    return value;
  }
  const output = {};
  Object.keys(value).forEach((key) => {
    const child = value[key];
    output[key] = TRADE_TOKEN_KEYS.has(key) && typeof child === "string"
      ? (TOKEN_REF_RE.test(child) ? child : tokenRef(child))
      : redactAuthorityTokens(child, key);
  });
  return output;
}

function assertNoRawAuthorityTokens(value, label) {
  const rootLabel = label || "$";
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoRawAuthorityTokens(entry, rootLabel + "[" + index + "]"));
    return;
  }
  if (!isPlainObject(value)) return;
  Object.keys(value).forEach((key) => {
    const child = value[key];
    const childLabel = rootLabel + "." + key;
    if (TRADE_TOKEN_KEYS.has(key) && typeof child === "string" && !TOKEN_REF_RE.test(child)) {
      fail("raw_authority_token_present", "redaction", "authority token was not reduced to a digest reference", {
        path: childLabel,
      });
    }
    assertNoRawAuthorityTokens(child, childLabel);
  });
}

function nextEvent(previousHash, sequence, rawEvent) {
  const base = redactAuthorityTokens(deepClone(rawEvent));
  delete base.schema;
  delete base.sequence;
  delete base.previousHash;
  delete base.eventHash;
  const event = Object.assign({}, base, {
    schema: EVENT_SCHEMA,
    sequence,
    previousHash,
  });
  event.eventHash = sha256Text(previousHash + "\n" + canonicalJson(event));
  return event;
}

function sealEvents(rawEvents, observerId) {
  let previousHash = "0".repeat(64);
  const events = (rawEvents || []).map((rawEvent, index) => {
    const event = nextEvent(previousHash, index + 1, rawEvent);
    previousHash = event.eventHash;
    return event;
  });
  return {
    schema: TRANSCRIPT_SCHEMA,
    observerId: String(observerId || "npc.fixture.observer"),
    pageUrl: "https://overlay.local/overlay.html",
    eventCount: events.length,
    chainHead: previousHash,
    events,
  };
}

function verifyEventChain(transcript) {
  requireObject(transcript, "transcript_missing", "transcript", "passive transcript is missing");
  if (transcript.schema !== TRANSCRIPT_SCHEMA
      || !OPAQUE_ID_RE.test(String(transcript.observerId || ""))
      || transcript.pageUrl !== "https://overlay.local/overlay.html") {
    fail("transcript_contract_invalid", "transcript", "transcript schema or production URL is invalid");
  }
  const events = requireArray(transcript.events, "transcript_events_missing", "transcript", "transcript events are missing");
  if (Number(transcript.eventCount) !== events.length) {
    fail("transcript_count_mismatch", "transcript", "transcript event count does not match its event array");
  }
  let previousHash = "0".repeat(64);
  let previousObservedAt = null;
  events.forEach((event, index) => {
    requireObject(event, "transcript_event_invalid", "transcript", "transcript event is not an object");
    if (event.schema !== EVENT_SCHEMA || event.sequence !== index + 1 || event.previousHash !== previousHash) {
      fail("transcript_chain_invalid", "transcript", "transcript event ordering or previous hash is invalid", {
        sequence: index + 1,
      });
    }
    const copy = deepClone(event);
    delete copy.eventHash;
    const expected = sha256Text(previousHash + "\n" + canonicalJson(copy));
    if (event.eventHash !== expected) {
      fail("transcript_chain_invalid", "transcript", "transcript event hash is invalid", { sequence: index + 1 });
    }
    const observedAt = Date.parse(event.observedAt);
    if (!Number.isFinite(observedAt) || new Date(observedAt).toISOString() !== event.observedAt
        || (previousObservedAt !== null && observedAt < previousObservedAt)) {
      fail("transcript_timeline_invalid", "transcript",
        "transcript observedAt timestamps are missing, malformed, or non-monotonic", {
          sequence: index + 1,
        });
    }
    previousObservedAt = observedAt;
    previousHash = event.eventHash;
  });
  if (transcript.chainHead !== previousHash) {
    fail("transcript_head_mismatch", "transcript", "transcript chain head is invalid");
  }
  assertNoRawAuthorityTokens(transcript, "transcript");
  return events;
}

function atomicWriteJson(filePath, value) {
  const parent = path.dirname(filePath);
  fs.mkdirSync(parent, { recursive: true });
  const temporary = filePath + ".tmp-" + process.pid + "-" + crypto.randomBytes(6).toString("hex");
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
  fs.renameSync(temporary, filePath);
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

module.exports = {
  NpcJourneyError, TOKEN_REF_RE, atomicWriteJson, canonicalJson, deepClone, deepEqual,
  fail, isPlainObject, nextEvent, redactAuthorityTokens, requireOne, sealEvents,
  sha256Bytes, sha256Text, sleep, tokenRef, verifyEventChain
};
