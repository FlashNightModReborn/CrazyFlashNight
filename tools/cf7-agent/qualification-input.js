"use strict";
// Keep this list equal to Contracts/GameQualificationInput.cs. These are test
// gestures, not arbitrary native key chords. The Host separately admits only
// the candidate-bound qualification slots and the Launcher surface.
const GESTURES = Object.freeze(["w","a","s","d","j","k","r","1","2","3","4","5","space",
  "shift+a","shift+d","a+j","d+j","w+j","s+j","shift+a+j","shift+d+j","a+r","d+r",
  "e","shift","shift+e","shift+r","e+r","shift+e+r","a+e","d+e","s+a+j","s+d+j",
  "shift+1","e+1","shift+e+1","shift+2","e+2","shift+e+2","shift+3","e+3","shift+e+3",
  "shift+4","e+4","shift+e+4","shift+5","e+5","shift+e+5"]);
const COMBAT_KEYS = Object.freeze([
  "shift", "w", "a", "s", "d", "j", "k", "r", "e", "1", "2", "3", "4", "5", "space", "f",
]);
const SEQUENCE_PREFIX = "qseq:";
const MAX_SEQUENCE_LENGTH = 128;

function isGesture(token) {
  return typeof token === "string" && token.startsWith("q205:")
    && GESTURES.includes(token.slice(5));
}

function isSequenceToken(token) {
  return typeof token === "string" && token.startsWith(SEQUENCE_PREFIX);
}

function parseSequence(token) {
  if (!isSequenceToken(token) || token.length > MAX_SEQUENCE_LENGTH) return null;
  const segments = token.slice(SEQUENCE_PREFIX.length).split(";");
  if (segments.length > 6) return null;

  const steps = [];
  let totalDuration = 0;
  for (const segment of segments) {
    const parts = segment.split("@");
    if (parts.length !== 2 || !parts[1] || /[^0-9]/u.test(parts[1])) return null;
    const [chord, milliseconds] = parts;
    const durationMs = Number(milliseconds);
    if (durationMs < 1 || durationMs > 2000) return null;
    totalDuration += durationMs;
    if (totalDuration > 2000) return null;

    const keys = chord === "-" ? [] : chord.split("+");
    if (keys.length > 3) return null;
    let previous = -1;
    for (const key of keys) {
      const position = COMBAT_KEYS.indexOf(key);
      if (position <= previous) return null;
      previous = position;
    }
    steps.push({ keys, durationMs });
  }
  return steps;
}

function isSequence(token, durationMs) {
  const steps = parseSequence(token);
  return steps !== null
    && steps.reduce((total, step) => total + step.durationMs, 0) === durationMs;
}

module.exports = { GESTURES, MAX_SEQUENCE_LENGTH, isGesture, isSequenceToken, parseSequence, isSequence };
