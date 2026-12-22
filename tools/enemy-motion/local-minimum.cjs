/* Explicit A1 counterfactual for offline/native qualification only.
 * Input/output are the INSIDE of a legacy onClipEvent(load) body.
 * The emitted AS2 contains no return at event scope and no replacement mover.
 * cfnA1Admitted means the frozen write chain was attempted, not atomic success.
 */
function buildSignedFormulaBody(legacyBody) {
  const body=legacyBody.replaceAll(
    'Math.abs(_parent._parent._x - _root.gameworld[_parent._parent.攻击目标]._x)',
    '(_parent._parent.方向 === "右" ? 1 : -1) * (_root.gameworld[_parent._parent.攻击目标]._x - _parent._parent._x)');
  if(body===legacyBody)throw new Error('A1 expects the frozen legacy enemy-follow distance expression');
  return body;
}

function buildLocalMinimumBody(legacyBody) {
  const signed=buildSignedFormulaBody(legacyBody);
  const finite=expression=>'typeof '+expression+' == "number" && isFinite('+expression+')';
  const liveFields=['cfnA1Unit._x','cfnA1Unit.Z轴坐标','cfnA1Unit._y','cfnA1Unit.hp',
    'cfnA1Target._x','cfnA1Target.Z轴坐标','cfnA1Target._y','cfnA1Target.hp'];
  return `var cfnA1Unit:MovieClip = _parent._parent;
var cfnA1Target:MovieClip = _root.gameworld[cfnA1Unit.攻击目标];
var cfnA1Admitted:Boolean = false;
if (cfnA1Unit != undefined && cfnA1Target != undefined
        && ${liveFields.map(finite).join('\n        && ')}
        && cfnA1Unit.hp > 0 && cfnA1Target.hp > 0
        && (cfnA1Unit.方向 == "右" || cfnA1Unit.方向 == "左")) {
    var cfnA1XMin:Number = _root.Xmin;
    var cfnA1XMax:Number = _root.Xmax;
    var cfnA1ZMin:Number = _root.Ymin;
    var cfnA1ZMax:Number = _root.Ymax;
    if (${['cfnA1XMin','cfnA1XMax','cfnA1ZMin','cfnA1ZMax'].map(finite).join('\n            && ')}
            && cfnA1XMin <= cfnA1XMax && cfnA1ZMin <= cfnA1ZMax) {
        var cfnA1EndX:Number = cfnA1Target._x - (cfnA1Unit.方向 == "右" ? 160 : -160);
        var cfnA1EndZ:Number = cfnA1Target.Z轴坐标;
        var cfnA1DX:Number = cfnA1EndX - cfnA1Unit._x;
        var cfnA1DZ:Number = cfnA1EndZ - cfnA1Unit.Z轴坐标;
        if (${['cfnA1EndX','cfnA1EndZ','cfnA1DX','cfnA1DZ'].map(finite).join('\n                && ')}
                && Math.abs(cfnA1DX) <= 768 && Math.abs(cfnA1DZ) <= 768
                && cfnA1Unit._x >= cfnA1XMin && cfnA1Unit._x <= cfnA1XMax
                && cfnA1Unit.Z轴坐标 >= cfnA1ZMin && cfnA1Unit.Z轴坐标 <= cfnA1ZMax
                && cfnA1Target._x >= cfnA1XMin && cfnA1Target._x <= cfnA1XMax
                && cfnA1Target.Z轴坐标 >= cfnA1ZMin && cfnA1Target.Z轴坐标 <= cfnA1ZMax
                && cfnA1EndX >= cfnA1XMin && cfnA1EndX <= cfnA1XMax
                && cfnA1EndZ >= cfnA1ZMin && cfnA1EndZ <= cfnA1ZMax) {
            cfnA1Admitted = true;
${signed}
        }
    }
}
`;
}

module.exports={buildLocalMinimumBody,buildSignedFormulaBody};
