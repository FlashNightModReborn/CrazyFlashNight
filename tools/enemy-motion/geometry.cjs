/* Independent continuous, closed-rectangle geometry oracle.
 * No production samples, paths, or helpers are reused here.
 * The production contract remains registration-point collision, not body sweep.
 */
function pointInsideRect(x, z, r) {
  return x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3];
}
function onMap(x, z, bounds) {
  return Number.isFinite(x) && Number.isFinite(z) && pointInsideRect(x,z,bounds);
}
function pointOpen(x, z, bounds, walls) {
  return onMap(x,z,bounds) && !walls.some(r=>pointInsideRect(x,z,r));
}
function segmentIntersectsRect(a, b, r) {
  // Slab intersection against a continuous segment, independent of sample phase.
  let lo = 0, hi = 1;
  for (let axis = 0; axis < 2; axis++) {
    const delta = b[axis] - a[axis];
    if (delta === 0) { if (a[axis] < r[axis] || a[axis] > r[axis+2]) return false; }
    else {
      const v1 = (r[axis] - a[axis]) / delta, v2 = (r[axis+2] - a[axis]) / delta;
      lo = Math.max(lo, Math.min(v1,v2)); hi = Math.min(hi, Math.max(v1,v2));
      if (lo > hi) return false;
    }
  }
  return true;
}
function continuousPath({start,end,xFirst,bounds,walls,maxAxis=768}) {
  if (![...start,...end].every(Number.isFinite)) return {ok:false,reason:'non-finite'};
  if (!pointOpen(...start,bounds,walls)) return {ok:false,reason:'invalid-origin'};
  if (!pointOpen(...end,bounds,walls)) return {ok:false,reason:'invalid-end'};
  if (Math.abs(end[0]-start[0])>maxAxis || Math.abs(end[1]-start[1])>maxAxis)
    return {ok:false,reason:'axis-budget'};
  const mid = xFirst ? [end[0],start[1]] : [start[0],end[1]];
  for (const wall of walls) {
    if (segmentIntersectsRect(start,mid,wall) || segmentIntersectsRect(mid,end,wall))
      return {ok:false,reason:'continuous-obstacle'};
  }
  return {ok:true,reason:'open'};
}
function followEnd(actor,target,facing,keep) {
  // Solve target.x - actorEnd.x = facing*keep directly; no production distance formula.
  return [target[0]-facing*keep,target[1]];
}
function rng(seed) {
  let state=seed>>>0;
  return () => {state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
}
module.exports={pointInsideRect,onMap,pointOpen,segmentIntersectsRect,continuousPath,followEnd,rng};
