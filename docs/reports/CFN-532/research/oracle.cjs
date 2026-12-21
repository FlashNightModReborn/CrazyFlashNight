'use strict';

/**
 * CFN-532 independent, OFFLINE geometry reference.
 *
 * No production code, candidate implementation or prior diagnosis is imported.
 * Boxes are the supplied closed regions; no padding, inferred hurtbox, unbounded
 * ray or tolerance-based intersection is introduced.
 *
 * Predicates and parameter ordering below use exact BigInt rational arithmetic
 * for the supplied finite binary64 input values. A box is evaluated through its
 * boundary edges and endpoint membership, independently of a float slab test.
 * A polygon uses its closed boundary and the even-odd interior rule; either
 * winding is supported, including repeated/degenerate edges.
 *
 * Public scalar outputs are rounded to binary64, nearest / ties-to-even. Exact
 * intersection classification does NOT make those rounded outputs a certificate
 * of strict event ordering: different exact parameters can round to the same
 * Number (including zero). Scalar overflow throws instead of returning Infinity.
 * This is an executable reference for supplied coordinates, not a formal proof
 * of production behavior or of an unknown real-valued/animated hurtbox.
 *
 * segmentBox: parameter interval within [0, 1]; a stationary point inside the
 * closed box occupies the full parameter interval [0, 1].
 * segmentPolygon: earliest parameter in [0, 1], or null. Empty polygons reject;
 * one/two-vertex polygons are accepted as degenerate closed boundaries.
 * rayBox: finite travel interval within [0, maxTravel]. dir is required to be
 * numerically unit length. It is not silently renormalized; the exact predicate
 * concerns origin + t * the supplied dir, not an ideal transcendental direction.
 * forwardRegion: maxMargin=max((corner-origin) dot bore); noForwardArea means
 * there is no point with margin > epsilon (not a 2D measure assertion). bore must
 * be nonzero; callers should supply a unit bore for a distance-valued epsilon.
 * axisInterval is deliberately null: the caller owns the finite axis query.
 *
 * Run: node docs/reports/CFN-532/research/oracle.cjs
 */

const ZERO = Object.freeze({ n: 0n, d: 1n });
const ONE = Object.freeze({ n: 1n, d: 1n });
const bitsView = new DataView(new ArrayBuffer(8));

function gcd(a, b) {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function rational(n, d = 1n) {
  if (d === 0n) throw new RangeError('Zero rational denominator');
  if (n === 0n) return ZERO;
  if (d < 0n) { n = -n; d = -d; }
  const factor = gcd(n < 0n ? -n : n, d);
  return { n: n / factor, d: d / factor };
}

function finiteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite Number`);
  }
  return value;
}

function fromNumber(value, label = 'coordinate') {
  finiteNumber(value, label);
  if (value === 0) return ZERO;
  bitsView.setFloat64(0, value, false);
  const word = bitsView.getBigUint64(0, false);
  const exponent = Number((word >> 52n) & 0x7ffn);
  let significand = word & ((1n << 52n) - 1n);
  if (exponent !== 0) significand |= 1n << 52n;
  if ((word >> 63n) !== 0n) significand = -significand;
  const shift = exponent === 0 ? -1074 : exponent - 1075;
  return shift >= 0
    ? rational(significand << BigInt(shift))
    : rational(significand, 1n << BigInt(-shift));
}

function add(a, b) { return rational(a.n * b.d + b.n * a.d, a.d * b.d); }
function sub(a, b) { return rational(a.n * b.d - b.n * a.d, a.d * b.d); }
function mul(a, b) { return rational(a.n * b.n, a.d * b.d); }
function div(a, b) { return rational(a.n * b.d, a.d * b.n); }
function compare(a, b) {
  const delta = a.n * b.d - b.n * a.d;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}
function minimum(a, b) { return compare(a, b) <= 0 ? a : b; }
function maximum(a, b) { return compare(a, b) >= 0 ? a : b; }
function inUnit(t) { return compare(t, ZERO) >= 0 && compare(t, ONE) <= 0; }

function roundedQuotient(numerator, denominator) {
  let quotient = numerator / denominator;
  const twiceRemainder = 2n * (numerator % denominator);
  if (twiceRemainder > denominator ||
      (twiceRemainder === denominator && (quotient & 1n) !== 0n)) quotient++;
  return quotient;
}

function toNumber(value) {
  if (value.n === 0n) return 0;
  const negative = value.n < 0n;
  const numerator = negative ? -value.n : value.n;
  const denominator = value.d;
  let exponent = numerator.toString(2).length - denominator.toString(2).length;
  if (exponent >= 0
    ? numerator < (denominator << BigInt(exponent))
    : (numerator << BigInt(-exponent)) < denominator) exponent--;
  const normal = exponent >= -1022;
  const shift = normal ? 52 - exponent : 1074;
  const scaledNumerator = shift >= 0 ? numerator << BigInt(shift) : numerator;
  const scaledDenominator = shift >= 0 ? denominator : denominator << BigInt(-shift);
  const significand = roundedQuotient(scaledNumerator, scaledDenominator);
  const result = normal
    ? Number(significand) * (2 ** (exponent - 52))
    : Number(significand) * Number.MIN_VALUE;
  if (!Number.isFinite(result)) throw new RangeError('Exact scalar exceeds finite binary64 output');
  return negative ? -result : result;
}

function readPoint(point, label) {
  if (!point || typeof point !== 'object') throw new TypeError(`${label} must be a point`);
  return { x: fromNumber(point.x, `${label}.x`), y: fromNumber(point.y, `${label}.y`) };
}

function readBox(box) {
  if (!box || typeof box !== 'object') throw new TypeError('box must be an object');
  const result = {};
  for (const key of ['left', 'right', 'top', 'bottom']) {
    result[key] = fromNumber(box[key], `box.${key}`);
  }
  if (compare(result.left, result.right) > 0 || compare(result.top, result.bottom) > 0) {
    throw new RangeError('Box endpoints must be ordered; the reference does not repair inputs');
  }
  return result;
}

function boxCorners(box) {
  return [
    { x: box.left, y: box.top }, { x: box.right, y: box.top },
    { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }
  ];
}

function vector(a, b) { return { x: sub(b.x, a.x), y: sub(b.y, a.y) }; }
function cross(a, b) { return sub(mul(a.x, b.y), mul(a.y, b.x)); }
function dot(a, b) { return add(mul(a.x, b.x), mul(a.y, b.y)); }
function isZero(v) { return v.x.n === 0n && v.y.n === 0n; }
function between(value, a, b) {
  return compare(value, minimum(a, b)) >= 0 && compare(value, maximum(a, b)) <= 0;
}

function pointOnEdge(point, a, b) {
  return cross(vector(a, b), vector(a, point)).n === 0n &&
    between(point.x, a.x, b.x) && between(point.y, a.y, b.y);
}

function insideBox(point, box) {
  return between(point.x, box.left, box.right) && between(point.y, box.top, box.bottom);
}

function edgeInterval(a, b, u, v) {
  const direction = vector(a, b);
  if (isZero(direction)) return pointOnEdge(a, u, v) ? { enter: ZERO, exit: ONE } : null;
  const edge = vector(u, v);
  const offset = vector(a, u);
  const denominator = cross(direction, edge);
  if (denominator.n !== 0n) {
    const t = div(cross(offset, edge), denominator);
    const s = div(cross(offset, direction), denominator);
    return inUnit(t) && inUnit(s) ? { enter: t, exit: t } : null;
  }
  if (cross(offset, direction).n !== 0n) return null;
  const axis = direction.x.n !== 0n ? 'x' : 'y';
  const first = div(sub(u[axis], a[axis]), direction[axis]);
  const second = div(sub(v[axis], a[axis]), direction[axis]);
  const enter = maximum(ZERO, minimum(first, second));
  const exit = minimum(ONE, maximum(first, second));
  return compare(enter, exit) <= 0 ? { enter, exit } : null;
}

function boxInterval(a, b, box) {
  let interval = null;
  function include(t) {
    interval = interval
      ? { enter: minimum(interval.enter, t), exit: maximum(interval.exit, t) }
      : { enter: t, exit: t };
  }
  if (insideBox(a, box)) include(ZERO);
  if (insideBox(b, box)) include(ONE);
  const corners = boxCorners(box);
  for (let i = 0; i < corners.length; i++) {
    const hit = edgeInterval(a, b, corners[i], corners[(i + 1) % corners.length]);
    if (hit) { include(hit.enter); include(hit.exit); }
  }
  return interval;
}

function insidePolygon(point, polygon) {
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    if (pointOnEdge(point, a, b)) return true;
    if ((compare(a.y, point.y) > 0) !== (compare(b.y, point.y) > 0)) {
      const edge = vector(a, b);
      const orientation = cross(edge, vector(a, point));
      if ((orientation.n > 0n && edge.y.n > 0n) ||
          (orientation.n < 0n && edge.y.n < 0n)) inside = !inside;
    }
  }
  return inside;
}

function numericInterval(interval, scale = ONE) {
  return interval
    ? { enter: toNumber(mul(interval.enter, scale)), exit: toNumber(mul(interval.exit, scale)) }
    : null;
}

function segmentBox(a, b, box) {
  return numericInterval(boxInterval(readPoint(a, 'a'), readPoint(b, 'b'), readBox(box)));
}

function segmentPolygon(a, b, polygon) {
  const start = readPoint(a, 'a'), end = readPoint(b, 'b');
  if (!Array.isArray(polygon) || polygon.length === 0) throw new TypeError('polygon must be nonempty');
  const vertices = polygon.map((point, index) => readPoint(point, `polygon[${index}]`));
  if (insidePolygon(start, vertices)) return 0;
  let first = null;
  for (let i = 0; i < vertices.length; i++) {
    const hit = edgeInterval(start, end, vertices[i], vertices[(i + 1) % vertices.length]);
    if (hit) first = first === null ? hit.enter : minimum(first, hit.enter);
  }
  return first === null ? null : toNumber(first);
}

function rayBox(origin, dir, box, maxTravel) {
  const start = readPoint(origin, 'origin'), direction = readPoint(dir, 'dir');
  const bound = readBox(box);
  const travel = fromNumber(maxTravel, 'maxTravel');
  if (compare(travel, ZERO) < 0) throw new RangeError('maxTravel must be nonnegative');
  if (Math.abs(Math.hypot(dir.x, dir.y) - 1) > 64 * Number.EPSILON) {
    throw new RangeError('rayBox requires a unit direction; no implicit normalization');
  }
  const end = { x: add(start.x, mul(direction.x, travel)), y: add(start.y, mul(direction.y, travel)) };
  return numericInterval(boxInterval(start, end, bound), travel);
}

function forwardRegion(origin, bore, box, epsilon = 0) {
  const start = readPoint(origin, 'origin'), direction = readPoint(bore, 'bore');
  const bound = readBox(box), threshold = fromNumber(epsilon, 'epsilon');
  if (isZero(direction)) throw new RangeError('bore must be nonzero');
  if (compare(threshold, ZERO) < 0) throw new RangeError('epsilon must be nonnegative');
  let largest = null;
  for (const corner of boxCorners(bound)) {
    const margin = dot(vector(start, corner), direction);
    largest = largest === null ? margin : maximum(largest, margin);
  }
  return { maxMargin: toNumber(largest), noForwardArea: compare(largest, threshold) <= 0, axisInterval: null };
}

module.exports = Object.freeze({ segmentBox, segmentPolygon, rayBox, forwardRegion });

function runSelfTests() {
  const assert = require('node:assert/strict');
  let passed = 0;
  function check(name, body) {
    try { body(); passed++; }
    catch (error) { error.message = `${name}: ${error.message}`; throw error; }
  }
  function near(actual, expected) {
    assert.equal(typeof actual, 'number');
    assert.ok(Math.abs(actual - expected) <= 8 * Number.EPSILON * Math.max(1, Math.abs(expected)));
  }
  const box = { left: -1, right: 1, top: -1, bottom: 1 };
  const square = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
  const zero = { x: 0, y: 0 }, east = { x: 1, y: 0 };
  const a = { x: -2, y: 0 }, b = { x: 2, y: 0 };
  check('box crossing', () => assert.deepEqual(segmentBox(a, b, box), { enter: 0.25, exit: 0.75 }));
  check('box endpoint contact', () => assert.deepEqual(segmentBox({ x: -2, y: 1 }, { x: -1, y: 1 }, box), { enter: 1, exit: 1 }));
  check('box collinear boundary', () => assert.deepEqual(segmentBox({ x: -2, y: 1 }, { x: 2, y: 1 }, box), { enter: 0.25, exit: 0.75 }));
  check('no one-ulp box expansion', () => assert.equal(segmentBox({ x: -2, y: 1 + Number.EPSILON }, { x: 2, y: 1 + Number.EPSILON }, box), null));
  check('box stationary inside', () => assert.deepEqual(segmentBox(zero, zero, box), { enter: 0, exit: 1 }));
  check('box stationary outside', () => assert.equal(segmentBox(a, a, box), null));
  check('degenerate vertical box', () => assert.deepEqual(segmentBox(a, b, { left: 0, right: 0, top: -1, bottom: 1 }), { enter: 0.5, exit: 0.5 }));
  check('degenerate point box', () => assert.deepEqual(segmentBox(a, b, { left: 0, right: 0, top: 0, bottom: 0 }), { enter: 0.5, exit: 0.5 }));
  check('polygon crossing', () => assert.equal(segmentPolygon(a, b, square), 0.25));
  check('polygon starts inside', () => assert.equal(segmentPolygon(zero, b, square), 0));
  check('polygon starts on boundary', () => assert.equal(segmentPolygon({ x: -1, y: 0 }, a, square), 0));
  check('polygon stationary inside', () => assert.equal(segmentPolygon(zero, zero, square), 0));
  check('polygon stationary outside', () => assert.equal(segmentPolygon(a, a, square), null));
  check('polygon collinear edge', () => assert.equal(segmentPolygon({ x: -2, y: 1 }, { x: 2, y: 1 }, square), 0.25));
  check('polygon vertex touch', () => assert.equal(segmentPolygon({ x: -2, y: 0 }, { x: 0, y: 2 }, square), 0.5));
  check('polygon winding reversal', () => assert.equal(segmentPolygon(a, b, [...square].reverse()), 0.25));
  check('polygon repeated closing point', () => assert.equal(segmentPolygon(a, b, [...square, square[0]]), 0.25));
  check('degenerate polygon point', () => assert.equal(segmentPolygon(a, b, [zero]), 0.5));
  check('degenerate polygon edge', () => assert.equal(segmentPolygon(a, b, [{ x: -1, y: 0 }, { x: 1, y: 0 }]), 0.25));
  const concave = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 4 }, { x: 0, y: 4 }];
  check('concave multiple crossings use earliest', () => near(segmentPolygon({ x: -1, y: 2 }, { x: 5, y: 2 }, concave), 1 / 6));
  check('concave notch is outside', () => assert.equal(segmentPolygon({ x: 2, y: 2 }, { x: 2, y: 2 }, concave), null));
  const thinWall = [{ x: 4, y: -2 }, { x: 4 + 1 / 1024, y: -2 }, { x: 6 + 1 / 1024, y: 2 }, { x: 6, y: 2 }];
  const pathA = zero, pathB = { x: 10, y: 0 };
  check('thin oblique wall blocks continuous path', () => assert.equal(segmentPolygon(pathA, pathB, thinWall), 0.5));
  check('both endpoints legal does not imply path legal', () => {
    assert.equal(segmentPolygon(pathA, pathA, thinWall), null);
    assert.equal(segmentPolygon(pathB, pathB, thinWall), null);
    assert.notEqual(segmentPolygon(pathA, pathB, thinWall), null);
  });
  const mirror = point => ({ x: -point.x, y: point.y });
  const mirroredBox = bounds => ({ left: -bounds.right, right: -bounds.left, top: bounds.top, bottom: bounds.bottom });
  check('thin wall reflection', () => assert.equal(segmentPolygon(mirror(pathA), mirror(pathB), thinWall.map(mirror)), 0.5));
  check('box reflection', () => assert.deepEqual(segmentBox(mirror(a), mirror(b), mirroredBox(box)), segmentBox(a, b, box)));
  check('ray finite range includes endpoint', () => assert.deepEqual(rayBox(zero, east, { left: 2, right: 4, top: -1, bottom: 1 }, 2), { enter: 2, exit: 2 }));
  check('ray rejects target beyond finite range', () => assert.equal(rayBox(zero, east, { left: 2, right: 4, top: -1, bottom: 1 }, 1), null));
  check('ray rejects negative extension', () => assert.equal(rayBox(zero, east, { left: -4, right: -2, top: -1, bottom: 1 }, 10), null));
  check('ray initial overlap clamps to legal domain', () => assert.deepEqual(rayBox(zero, east, box, 10), { enter: 0, exit: 1 }));
  check('zero range inside', () => assert.deepEqual(rayBox(zero, east, box, 0), { enter: 0, exit: 0 }));
  check('zero range outside', () => assert.equal(rayBox(a, east, box, 0), null));
  check('near face in range while center outside', () => assert.deepEqual(rayBox(zero, east, { left: 9, right: 12, top: -1, bottom: 1 }, 10), { enter: 9, exit: 10 }));
  const diagonal = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
  const behindCenterBox = { left: 1, right: 2, top: -6, bottom: 2 };
  check('center behind but forward box reachable without overlap', () => {
    assert.ok(1.5 * diagonal.x - 2 * diagonal.y < 0);
    assert.equal(segmentBox(zero, zero, behindCenterBox), null);
    assert.equal(forwardRegion(zero, diagonal, behindCenterBox, 1e-6).noForwardArea, false);
    const hit = rayBox(zero, diagonal, behindCenterBox, 10);
    near(hit.enter, 1 / diagonal.x); near(hit.exit, 2 / diagonal.x);
  });
  check('forward half-plane is not ray intersection', () => {
    const offAxis = { left: 1, right: 2, top: 2, bottom: 3 };
    assert.equal(forwardRegion(zero, east, offAxis, 1e-6).noForwardArea, false);
    assert.equal(rayBox(zero, east, offAxis, 10), null);
  });
  const epsilon = 1e-6;
  for (const margin of [0, -epsilon, epsilon, -1e-9, 1e-9, epsilon - 1e-9, epsilon + 1e-9]) {
    check(`strict EPS boundary ${margin}`, () => {
      const target = { left: margin, right: margin, top: -1, bottom: 1 };
      const result = forwardRegion(zero, east, target, epsilon);
      assert.equal(result.maxMargin, margin);
      assert.equal(result.noForwardArea, margin <= epsilon);
      assert.equal(result.axisInterval, null);
      assert.deepEqual(forwardRegion(mirror(zero), mirror(east), mirroredBox(target), epsilon), result);
    });
  }
  check('exact EPS predicate survives scalar rounding', () => {
    const result = forwardRegion({ x: -Number.MIN_VALUE, y: 0 }, east,
      { left: epsilon, right: epsilon, top: 0, bottom: 0 }, epsilon);
    assert.equal(result.maxMargin, epsilon);
    assert.equal(result.noForwardArea, false);
  });
  check('finite ray endpoint is not prematurely rounded', () => {
    assert.deepEqual(rayBox({ x: 1, y: 0 }, east,
      { left: 1, right: 1, top: 0, bottom: 0 }, Number.MIN_VALUE), { enter: 0, exit: 0 });
  });
  check('subnormal geometry is not erased', () => {
    const small = Number.MIN_VALUE;
    const tinyBox = { left: small, right: 2 * small, top: 0, bottom: 0 };
    assert.deepEqual(segmentBox(zero, { x: 4 * small, y: 0 }, tinyBox), { enter: 0.25, exit: 0.5 });
    assert.deepEqual(rayBox(zero, east, tinyBox, 4 * small), { enter: small, exit: 2 * small });
    assert.equal(segmentBox({ x: 0, y: small }, { x: 4 * small, y: small }, tinyBox), null);
  });
  check('finite extreme coordinates avoid intermediate float overflow', () => {
    const huge = Number.MAX_VALUE;
    assert.deepEqual(segmentBox({ x: -huge, y: 0 }, { x: huge, y: 0 }, box), { enter: 0.5, exit: 0.5 });
    // Distinct exact enter/exit values have rounded together here. This is why
    // the numeric return values must not certify strict ordering or thickness.
  });
  check('binary64 conversion round trips', () => {
    for (const value of [0, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE, Math.PI, 1e-6, 1 + Number.EPSILON]) {
      assert.equal(toNumber(fromNumber(value)), value);
    }
  });
  check('reject nonfinite inputs', () => assert.throws(() => rayBox(zero, east, box, Number.POSITIVE_INFINITY), TypeError));
  check('reject NaN point', () => assert.throws(() => segmentBox({ x: NaN, y: 0 }, b, box), TypeError));
  check('reject negative range', () => assert.throws(() => rayBox(zero, east, box, -1), RangeError));
  check('reject nonunit ray direction', () => assert.throws(() => rayBox(zero, { x: 2, y: 0 }, box, 10), RangeError));
  check('reject zero ray direction', () => assert.throws(() => rayBox(zero, zero, box, 10), RangeError));
  check('reject zero bore', () => assert.throws(() => forwardRegion(zero, zero, box, epsilon), RangeError));
  check('reject inverted box', () => assert.throws(() => segmentBox(a, b, { left: 1, right: -1, top: -1, bottom: 1 }), RangeError));
  check('reject empty polygon', () => assert.throws(() => segmentPolygon(a, b, []), TypeError));
  check('reject negative epsilon', () => assert.throws(() => forwardRegion(zero, east, box, -1), RangeError));
  process.stdout.write(`${JSON.stringify({ suite: 'CFN-532 independent exact geometry', passed, predicates: 'exact rational for supplied finite binary64 inputs', scalarOutputs: 'binary64 rounded; not strict-order certificates', finiteRaysOnly: true, paddedBoxes: false }, null, 2)}\n`);
}

if (require.main === module) runSelfTests();
