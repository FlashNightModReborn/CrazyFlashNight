'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

// The ledger covers the complete phase. Only the last four same-shot snapshots
// can establish bore, first real proxy and settlement for a particular shot.
function verifyContact(report) {
  assert.equal(report.profile, 'contact');
  assert(report.passed && report.exitedCleanly && report.cloneDisposed, 'incomplete session');
  assert(['normal', 'pierce'].includes(report.variant));
  const kind = '纵向机枪联弹-' + (report.variant === 'pierce' ? '次级穿刺子弹' : '加强普通子弹');
  const summary = {};
  for (const name of ['control', 'near']) {
    const phase = report.phases.find((p) => p.name === name);
    const near = name === 'near';
    assert(phase.ledger.segments > 0 && phase.ledger.damage > 0, name + ' missing bag damage');
    assert(phase.shots?.length > 0 && phase.shots.length <= 4, name + ' missing shot evidence');
    let last = phase.startFrame;
    let confirmed = 0;
    for (const s of phase.shots) {
      assert(s.frame > last && s.firstFrame >= s.frame && s.firstFrame <= phase.observedFrame, 'stale shot');
      last = s.frame;
      assert.equal(s.kind, kind);
      assert(s.rounds > 0 && s.born > 0);
      assert([s.mx, s.my, s.mz, s.px, s.py, s.fx, s.fy, s.fz, s.top, s.bottom, s.left, s.right,
        s.launchX, s.launchY, s.vx, s.vy, s.axisX, s.axisY].every(Number.isFinite), 'missing geometry');
      assert(s.left <= s.right && s.top <= s.bottom);
      assert(Math.abs(s.launchX - s.vx) < 0.01 && Math.abs(s.launchY - s.vy) < 0.01, 'factory changed velocity');
      const dot = s.axisX * s.launchX + s.axisY * s.launchY;
      assert(dot > 0, 'backwards launch');
      assert.equal(s.corrected, near);
      assert.equal(s.side, near ? -1 : 1);
      if (near) {
        assert(s.inside && s.finalSide === -1 && s.ux === 0 && s.start === 0 && s.width === 0, 'not at muzzle');
        assert(Math.abs(s.axisX * s.launchY - s.axisY * s.launchX) < 0.001 * dot, 'off bore');
        // The shared clock can advance between ChainUnitManager.tick and frameEnd.
        // The update count belongs to this group and stops on actual settlement.
        if (s.updatesToHit === 1 && s.hitFrame >= s.firstFrame && s.hitFrame <= phase.observedFrame &&
            s.damage > 0 && s.firstTarget === '沙袋' && s.used > 0) confirmed++;
      } else {
        assert(s.ux > 0 && s.finalSide === 1, 'control did not advance');
        if (s.updatesToHit > 1 && s.damage > 0 && s.firstTarget === '沙袋') confirmed++;
      }
    }
    assert(confirmed > 0, name + ' missing same-shot contact');
    summary[name] = { shots: phase.shots.length, confirmed, ledger: phase.ledger };
  }
  return summary;
}

module.exports = { verifyContact };
if (require.main === module) {
  const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  console.log(JSON.stringify(verifyContact(report)));
}
