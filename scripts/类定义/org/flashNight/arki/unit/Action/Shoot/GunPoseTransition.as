import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;

/**
 * Same-instance standing transitions. The rigs own the destination matrices.
 * Capture the last displayed ones only at an edge, before sampling a new end.
 * State 0 = immediate combat, 1 = lowering, 2 = breathing, 3 = raising.
 * No callbacks, input consumption, display-list reads, or per-frame allocation.
 */
class org.flashNight.arki.unit.Action.Shoot.GunPoseTransition {
    private var _mode:String;
    private var _probe:Object;
    private var _live:Array;
    private var _from:Array;
    private var _to:Array;
    private var _safe:Array;
    private var _safeValid:Boolean;
    private var _id:Object;
    private var _near:Object;
    private var _far:Object;
    private var _fit:Object;
    private var _lastBusy:Number;
    private var _start:Number;
    private var _duration:Number;
    private var _restAt:Number;
    private var _startWeight:Number;
    private var _weight:Number;
    private var _time:Number;
    private var _seen:Boolean;
    private var _down:Boolean;
    private var _hover:Boolean;
    private var _blending:Boolean;
    private var _reloadReturn:Number;
    private var _reloadEntry:Boolean;
    private var _recover:Boolean;
    private var _preview:Boolean;
    private var _history:Object;
    private var _other:Object;
    private var _guide:Boolean;
    public var breath:Number;

    public function GunPoseTransition(mode:String, probe:Object, names:Array, live:Array) {
        _mode=mode;_probe=probe;_live=live;_id={};
        _history={tick:-1};_other={tick:-1};
        _from=[];_to=[];_safe=[];_safeValid=false;_fit={};
        for (var i:Number=0;i<names.length;i++) {
            _id[names[i]]=i;
            _from.push(new Matrix());_to.push(new Matrix());_safe.push(new Matrix());
        }
        _probe.transitionFallbacks=0;
        _probe.transitionClamps=0;
        _near={u:_id.nearUpper,f:_id.nearFore,h:_id.nearHand,sol:{}};
        _far={u:_id.farUpper,f:_id.farFore,h:_id.farHand,sol:{}};
        reset();
    }

    public function reset():Void {
        _lastBusy=-1;_seen=false;_hover=false;_down=false;_blending=false;
        _reloadReturn=-1;_reloadEntry=false;_guide=false;_recover=false;_preview=false;
        _weight=0;breath=0;_probe.restPhase=0;
    }

    private function copyPose(dst:Array,src:Array):Void {
        for (var i:Number=0;i<src.length;i++) {
            var d:Matrix=dst[i];var s:Matrix=src[i];
            d.a=s.a;d.b=s.b;d.c=s.c;d.d=s.d;d.tx=s.tx;d.ty=s.ty;
        }
    }

    // The owning rig can reject its staging before apply() is reached. Restore
    // the shared write buffer too, so begin() cannot capture half a failed pose.
    public function restore():Void {
        if (_safeValid) copyPose(_live,_safe);
    }

    // An adapter can commit a complete authored pose without running a blend.
    // Keep it as the rollback/capture source too; this never grants firing rights.
    public function acceptAuthored():Boolean {
        return finish(true);
    }

    // A transition is one pose transaction. Never publish the first arm while
    // the second failed, or promote stale solver fields to a new valid pose.
    // The cache is allocated once; reset/prepare must not erase the last pose.
    private function finish(valid:Boolean):Boolean {
        if (valid) {
            for (var i:Number=0;i<_live.length;i++) {
                var m:Matrix=_live[i];
                if ((m.a-m.a)!=0 || (m.b-m.b)!=0 || (m.c-m.c)!=0
                        || (m.d-m.d)!=0 || (m.tx-m.tx)!=0 || (m.ty-m.ty)!=0) {
                    valid=false;break;
                }
            }
        }
        if (valid) {
            copyPose(_safe,_live);_safeValid=true;_seen=true;
        } else {
            _probe.transitionFallbacks++;
            restore();
        }
        return valid;
    }

    private function ease(t:Number):Number {
        if (t<=0) return 0;
        if (t>=1) return 1;
        return t*t*(3-2*t);
    }

    // The cowboy rifle drawing is mirrored even in the right-facing man.
    private function pitch(m:Matrix):Number {
        return m.a*m.d-m.b*m.c<0 ? Math.atan2(-m.b,-m.a) : Math.atan2(m.b,m.a);
    }

    /** Return true to request the relaxed destination. Preparation always wins,
     * even on the same tick as the first hover or an earlier rest sample. */
    public function begin(frame:Number, unit:Object, controlled:Boolean):Boolean {
        if (_reloadReturn>=0 && frame>=_reloadReturn && (_recover || (!controlled
                && !unit.动作A && !unit.动作B && !unit.主手射击中 && !unit.副手射击中
                && !unit.副武器射击中 && unit.__borrowedLongGunShot==null
                && unit.__手枪搓招输入==null && unit.__手枪搓招方向守卫==null))) {
            _preview=_recover && controlled;
            _time=(frame-_reloadReturn+1)/(_recover ? _duration : 8);
            if (_time<1) return false;
        }
        if (_reloadReturn>=0) reset();
        var session:Object=unit.__tacticalAimSession;
        var busy:Boolean=controlled || unit.状态!=_mode+"站立" || unit.动作A || unit.动作B
            || unit.主手射击中 || unit.副手射击中 || unit.副武器射击中 || unit.__borrowedLongGunShot!=null
            || unit.__手枪搓招方向守卫!=null || unit.__手枪搓招输入!=null
            || (session!=null && (session.scope!=null || session.trigger || session.secondary));
        if (busy || (frame-frame)!=0 || frame<_lastBusy || _lastBusy<0) {
            reset();
            if ((frame-frame)==0) _lastBusy=frame;
            return false;
        }
        var hover:Boolean=session!=null && (session.manualValid || session.mouseFacing);
        var lower:Boolean=!hover && frame-_lastBusy>=(_mode=="长枪" ? 44 : 43);
        var settle:Boolean=_hover && !hover && !lower;
        _hover=hover;
        if (lower!=_down || settle) {
            _down=lower;
            _start=frame;_startWeight=_weight;
            // Travel through the front half-plane, with a longer sweep from overhead.
            var span:Number=pitch(_live[_id["枪"]]) < -0.45 ? 18 : 14;
            _duration=settle ? 8 : Math.max(4,Math.round(lower ? span*(1-_weight) : 10*_weight));
            _restAt=frame+_duration-1;
            _blending=_seen;
            if (_blending) copyPose(_from,_live);
        }
        if (_blending && frame>=_restAt) _blending=false;
        breath=0;
        if (_blending) {
            _time=(frame-_start+1)/_duration;
            _weight=_startWeight+((_down ? 1 : 0)-_startWeight)*ease(_time);
            _probe.restPhase=_down ? 1 : 3;
        } else {
            _weight=_down ? 1 : 0;
            _probe.restPhase=_down ? 2 : 0;
            if (_down) breath=0.5-0.5*Math.cos((frame-_restAt)*0.09817477042468103);
        }
        return _down;
    }

    // Interpolate the two local bases in a common rotated frame. The two
    // endpoint rotations may be far apart; do not lerp raw matrix coefficients.
    private function orient(i:Number,p:Number,da:Number,db:Number):Void {
        var a:Matrix=_from[i];var b:Matrix=_to[i];var m:Matrix=_live[i];
        var ac:Number=(1-p)*Math.cos(da);var asn:Number=(1-p)*Math.sin(da);
        var bc:Number=p*Math.cos(db);var bs:Number=p*Math.sin(db);
        m.a=ac*a.a-asn*a.b+bc*b.a-bs*b.b;
        m.b=asn*a.a+ac*a.b+bs*b.a+bc*b.b;
        m.c=ac*a.c-asn*a.d+bc*b.c-bs*b.d;
        m.d=asn*a.c+ac*a.d+bs*b.c+bc*b.d;
    }

    private function part(i:Number,p:Number,barrel:Boolean):Void {
        var a:Matrix=_from[i];var b:Matrix=_to[i];var m:Matrix=_live[i];
        var theta:Number=barrel ? pitch(b)-pitch(a) : Math.atan2(a.a*b.b-a.b*b.a,a.a*b.a+a.b*b.b);
        // A wrist that holds, releases or takes a gun uses that gun's complete
        // turn as its reference. Only its relative adjustment is a short arc.
        // Independently wrapping the wrist flips that arc at +/-PI as a live
        // target moves. The cowboy's permanently empty arm stays independent.
        var gi:Number=-1;
        if (i==_near.h) gi=_id["枪"];
        else if (i==_far.h) {
            if (_mode=="双枪") gi=_id["枪2"];
            else if (_mode=="长枪" || _id.nearThigh!=undefined) gi=_id["枪"];
        }
        if (gi>=0) {
            var sweep:Number=pitch(_to[gi])-pitch(_from[gi]);
            var relative:Number=theta-sweep;
            theta=sweep+Math.atan2(Math.sin(relative),Math.cos(relative));
        }
        orient(i,p,p*theta,(p-1)*theta);
        m.tx=a.tx+(b.tx-a.tx)*p;m.ty=a.ty+(b.ty-a.ty)*p;
    }

    // Interpolate shoulder-to-wrist direction and signed elbow flexion.
    // Passing through a straight arm is continuous even if an authored rest
    // and a keyboard grip put the elbow on opposite sides of the wrist line.
    private function armPath(arm:Object,p:Number):Void {
        var a:Matrix=_from[arm.u];var b:Matrix=_from[arm.f];var c:Matrix=_from[arm.h];
        var d:Matrix=_to[arm.u];var e:Matrix=_to[arm.f];var f:Matrix=_to[arm.h];
        var ux:Number=b.tx-a.tx;var uy:Number=b.ty-a.ty;
        var vx:Number=c.tx-b.tx;var vy:Number=c.ty-b.ty;
        var rx:Number=e.tx-d.tx;var ry:Number=e.ty-d.ty;
        var lx:Number=f.tx-e.tx;var ly:Number=f.ty-e.ty;
        var u:Number=Math.sqrt(ux*ux+uy*uy)*(1-p)+Math.sqrt(rx*rx+ry*ry)*p;
        var v:Number=Math.sqrt(vx*vx+vy*vy)*(1-p)+Math.sqrt(lx*lx+ly*ly)*p;
        var flex:Number=Math.atan2(uy*vx-ux*vy,ux*vx+uy*vy)*(1-p)+Math.atan2(ry*lx-rx*ly,rx*lx+ry*ly)*p;
        var reach:Number=Math.sqrt(u*u+v*v+2*u*v*Math.cos(flex));
        // A signed bend may deliberately pass through straight. Keep that
        // path just inside the solver's open annulus, including held wrists.
        var minimum:Number=Math.abs(u-v)+0.0001;
        var maximum:Number=u+v-0.0001;
        if (reach<minimum) reach=minimum;
        else if (reach>maximum) reach=maximum;
        var axis:Number=Math.atan2(uy+vy,ux+vx)*(1-p)+Math.atan2(ry+ly,rx+lx)*p;
        var socket:Matrix=_live[arm.u];
        arm.sx=socket.tx;arm.sy=socket.ty;
        arm.upper=u;arm.lower=v;arm.bend=flex<0 ? -1 : 1;
        arm.wx=socket.tx+Math.cos(axis)*reach;
        arm.wy=socket.ty+Math.sin(axis)*reach;
    }

    private function segment(i:Number,j:Number,p:Number,x:Number,y:Number):Void {
        var a:Matrix=_from[i];var b:Matrix=_from[j];
        var c:Matrix=_to[i];var d:Matrix=_to[j];
        var angle:Number=Math.atan2(y,x);
        orient(i,p,angle-Math.atan2(b.ty-a.ty,b.tx-a.tx),angle-Math.atan2(d.ty-c.ty,d.tx-c.tx));
    }

    private function solve(arm:Object,p:Number,held:Boolean):Boolean {
        var s:Object=arm.sol;
        if (!GunPoseMath.solveTwoBone(s,arm.sx,arm.sy,arm.wx,arm.wy,arm.upper,arm.lower,arm.bend)) return false;
        // A clamped free hand may continue its authored release. A held hand
        // must reach the gun exactly; success alone does not prove reachability.
        if (!s.reachable) {
            if (held) return false;
            _probe.transitionClamps++;
        }
        var elbow:Matrix=_live[arm.f];var wrist:Matrix=_live[arm.h];
        elbow.tx=s.elbowX;elbow.ty=s.elbowY;
        wrist.tx=s.wristX;wrist.ty=s.wristY;
        segment(arm.u,arm.f,p,elbow.tx-arm.sx,elbow.ty-arm.sy);
        segment(arm.f,arm.h,p,wrist.tx-elbow.tx,wrist.ty-elbow.ty);
        return true;
    }

    // Reconstruct offsets in gun space. Stick with the trigger wrist on both
    // endpoints, and keep the second wrist on the same rigid foregrip.
    private function grip(i:Number,arm:Object,p:Number,anchor:Boolean):Void {
        var gun:Matrix=_live[i];var a:Matrix=_from[i];var b:Matrix=_to[i];
        var h:Matrix=_from[arm.h];var k:Matrix=_to[arm.h];
        // Use the actual local grip, including small authored scale/skew
        // differences. A rotation-only offset drifts during handover.
        var da:Number=a.a*a.d-a.b*a.c;var db:Number=b.a*b.d-b.b*b.c;
        var ax:Number=h.tx-a.tx;var ay:Number=h.ty-a.ty;
        var bx:Number=k.tx-b.tx;var by:Number=k.ty-b.ty;
        var gx:Number=(a.d*ax-a.c*ay)/da*(1-p)+(b.d*bx-b.c*by)/db*p;
        var gy:Number=(a.a*ay-a.b*ax)/da*(1-p)+(b.a*by-b.b*bx)/db*p;
        var dx:Number=gun.a*gx+gun.c*gy;
        var dy:Number=gun.b*gx+gun.d*gy;
        if (anchor) {
            gun.tx=arm.wx-dx;gun.ty=arm.wy-dy;
        } else {
            arm.wx=gun.tx+dx;arm.wy=gun.ty+dy;
        }
    }

    private function rifle(p:Number):Boolean {
        var i:Number=_id["枪"];
        grip(i,_near,p,true);
        grip(i,_far,p,false);
        return fitGrip();
    }

    private function fitGrip():Boolean {
        // A long gun can cross the support arm's reach boundary mid-sweep.
        // The same constraint holds while a pistol still has two hands on it.
        // Correct both wrists and the gun by ONE translation, exactly as in fire.
        if (!GunPoseMath.fitSharedGrip(_fit,_near,_far)) return false;
        var gun:Matrix=_live[_id["枪"]];
        gun.tx+=_fit.dx;gun.ty+=_fit.dy;
        _near.wx+=_fit.dx;_near.wy+=_fit.dy;
        _far.wx+=_fit.dx;_far.wy+=_fit.dy;
        return true;
    }

    // During single-pistol recovery the bracing hand lets go only after
    // the other hand has taken the weight. In 手枪2 the far hand keeps the
    // pistol. The original slot, gun instance and command owner never move.
    private function brace(arm:Object):Number {
        var release:Number=ease(((_down ? _time : 1-_time)-0.12)/0.44);
        if (release>=1) return release;
        var x:Number=arm.wx;var y:Number=arm.wy;
        grip(_id["枪"],arm,_down ? 0 : 1,false);
        arm.wx+=(x-arm.wx)*release;
        arm.wy+=(y-arm.wy)*release;
        return release;
    }

    // Transfer weight one foot at a time. Preserve each knee's signed
    // offset relative to the hip-to-ankle chord through the change of stance.
    private function leg(thigh:Number,shin:Number,foot:Number,p:Number,step:Number):Void {
        part(foot,step,false);
        var hip:Matrix=_live[thigh];var knee:Matrix=_live[shin];var ankle:Matrix=_live[foot];
        var a:Matrix=_from[thigh];var b:Matrix=_from[shin];var c:Matrix=_from[foot];
        var d:Matrix=_to[thigh];var e:Matrix=_to[shin];var f:Matrix=_to[foot];
        ankle.ty-=4*step*(1-step)*Math.min(8,Math.abs(f.tx-c.tx)*0.24);
        var angle:Number=Math.atan2(ankle.ty-hip.ty,ankle.tx-hip.tx);
        var da:Number=angle-Math.atan2(c.ty-a.ty,c.tx-a.tx);
        var db:Number=angle-Math.atan2(f.ty-d.ty,f.tx-d.tx);
        var x:Number=b.tx-(a.tx+c.tx)*0.5;var y:Number=b.ty-(a.ty+c.ty)*0.5;
        var u:Number=e.tx-(d.tx+f.tx)*0.5;var v:Number=e.ty-(d.ty+f.ty)*0.5;
        knee.tx=(hip.tx+ankle.tx)*0.5+(x*Math.cos(da)-y*Math.sin(da))*(1-p)+(u*Math.cos(db)-v*Math.sin(db))*p;
        knee.ty=(hip.ty+ankle.ty)*0.5+(x*Math.sin(da)+y*Math.cos(da))*(1-p)+(u*Math.sin(db)+v*Math.cos(db))*p;
        segment(thigh,shin,p,knee.tx-hip.tx,knee.ty-hip.ty);
        segment(shin,foot,p,ankle.tx-knee.tx,ankle.ty-knee.ty);
    }

    public function enterReload():Void {
        var seen:Boolean=_seen || _reloadReturn>=0;
        if (_preview) restore();
        reset();
        _reloadEntry=seen;
        _history.tick=_other.tick=-1;
        if (seen) copyPose(_from,_live);
    }

    public function leaveReload(frame:Number):Void {
        reset();
        copyPose(_from,_live);
        _reloadReturn=frame;
    }

    // Magazine changes release the support grip. Preserve the trigger wrist
    // and solve the other arm independently during the two short transitions.
    public function recoverAfterReload(frame:Number):Void {
        leaveReload(frame);
        _recover=true;
        var free:Matrix=_from[_far.h];
        var shoulder:Matrix=_from[_far.u];
        _duration=_mode!="双枪" && (free.tx<shoulder.tx-54 || free.ty<shoulder.ty-48) ? 12 : (_mode=="长枪" ? 9 : 8);
    }

    public function previewing():Boolean {
        return _preview;
    }

    public function projected(i:Number):Matrix {
        return _safe[i];
    }

    /** Restore the accepted presentation after the caller sampled the bore. */
    public function completePreview():Boolean {
        if (!_preview) return false;
        _preview=false;
        restore();
        return true;
    }

    private function reloadBlend(progress:Number):Boolean {
        var p:Number=ease(progress);
        copyPose(_to,_live);
        for (var i:Number=0;i<_live.length;i++) {
            part(i,p,i==_id["枪"] || i==_id["枪2"]);
        }
        armPath(_near,p);
        armPath(_far,p);
        var gun:Matrix=_from[_id["枪"]];
        var wrist:Matrix=_from[_near.h];
        var dx:Number=wrist.tx-gun.tx;var dy:Number=wrist.ty-gun.ty;
        var nearHeld:Boolean=true;
        var farHeld:Boolean=_mode=="双枪";
        if (_mode=="手枪2" && _id.nearThigh!=undefined && dx*dx+dy*dy>1600) {
            // In the relaxed second-slot pose the far hand carries the gun.
            // Bring the near hand in before letting the magazine hand go.
            grip(_id["枪"],_far,p,true);
            var held:Matrix=_live[_id["枪"]];
            var x:Number=held.tx;var y:Number=held.ty;
            grip(_id["枪"],_near,p,true);
            var transfer:Number=ease((p-0.40)/0.56);
            held.tx=x+(held.tx-x)*transfer;held.ty=y+(held.ty-y)*transfer;
            // Only the authored transfer interval releases both carrier
            // constraints. Before/after it the actual carrier stays exact.
            nearHeld=transfer==1;farHeld=transfer==0;
        } else grip(_id["枪"],_near,p,true);
        if (_mode=="双枪") grip(_id["枪2"],_far,p,true);
        // The magazine arm is explicitly free here; the pistol2 handoff also
        // transfers the carrier. Both must still produce fresh finite solutions.
        if (!solve(_near,p,nearHeld) || !solve(_far,p,farHeld)) return finish(false);
        if (_guide && (!farHeld || _mode=="双枪")) limitReach(_live);
        return finish(true);
    }

    /**
     * Cache the last accepted links, never a pending sample. Replaying the same
     * frame (including a rejected attempt) must not advance the visual reach.
     * The authored shoulder is fixed. We rotate both segments in their own
     * bases, so even a clipped tube-loop seek keeps the original joint seams.
     */
    public function guideReload(rows:Array,elapsed:Number,free:Boolean,burden:Number,carrier:Number):Void {
        _guide=free && _safeValid;
        if (!_guide) return;
        var dual:Boolean=_mode=="双枪";
        remember(_history,_far,elapsed,burden,dual && carrier!=0 ? _id["枪2"] : -1);
        remember(_other,_near,elapsed,burden,carrier!=1 ? _id["枪"] : -1);
        if (!_reloadEntry || elapsed>=8) limitReach(rows);
    }

    private function remember(h:Object,arm:Object,elapsed:Number,burden:Number,gun:Number):Void {
        h.gun=gun;
        if (h.tick!=elapsed) {
            var u:Matrix=_safe[arm.u];var e:Matrix=_safe[arm.f];var w:Matrix=_safe[arm.h];
            h.tick=elapsed;h.ex=e.tx;h.ey=e.ty;h.wx=w.tx;h.wy=w.ty;
            h.ax=e.tx-u.tx;h.ay=e.ty-u.ty;h.bx=w.tx-e.tx;h.by=w.ty-e.ty;
            h.m=w.a;h.n=w.b;
            h.pace=burden>100 ? 100/burden : 1;
        }
    }

    private function limitReach(rows:Array):Void {
        guideArm(rows,_history,_far);
        guideArm(rows,_other,_near);
    }

    private function guideArm(rows:Array,h:Object,arm:Object):Void {
        var u:Matrix=rows[arm.u];var e:Matrix=rows[arm.f];var w:Matrix=rows[arm.h];
        var x:Number=e.tx-h.ex;var y:Number=e.ty-h.ey;
        var dx:Number=w.tx-h.wx;var dy:Number=w.ty-h.wy;
        // The entrance traverses the idle grip in eight game ticks.
        // Decelerate at the handoff, then follow the authored timeline.
        var cap:Number=h.tick<8 ? Math.max(47,Math.min(54,84*h.pace)) : (h.tick==8 ? 38 : 46);
        var stride:Number=h.tick<8 ? 48 : Math.max(18,Math.min(36,46*h.pace));
        if (_mode=="双枪" || h.gun>=0) {cap=52;stride=43;}
        var elbow2:Number=stride*stride;
        var da:Number=0;var db:Number=0;
        var ex:Number=e.tx;var ey:Number=e.ty;var wx:Number=w.tx;var wy:Number=w.ty;
        if (x*x+y*y>elbow2 || dx*dx+dy*dy>cap*cap) {
            var ax:Number=e.tx-u.tx;var ay:Number=e.ty-u.ty;
            var bx:Number=w.tx-e.tx;var by:Number=w.ty-e.ty;
            var a:Number=Math.atan2(h.ax*ay-h.ay*ax,h.ax*ax+h.ay*ay);
            var b:Number=Math.atan2(h.bx*by-h.by*bx,h.bx*bx+h.by*by);
            var k:Number=1;
            for (var j:Number=0;j<3;j++) {
                var q:Number=Math.max((x*x+y*y)/elbow2,(dx*dx+dy*dy)/(cap*cap));
                if (!(q>1)) break;
                k*=0.97/Math.sqrt(q);
                da=a*(k-1);db=b*(k-1);
                var ca:Number=Math.cos(da);var sa:Number=Math.sin(da);
                var cb:Number=Math.cos(db);var sb:Number=Math.sin(db);
                ex=u.tx+ca*ax-sa*ay;ey=u.ty+sa*ax+ca*ay;
                wx=ex+cb*bx-sb*by;wy=ey+sb*bx+cb*by;
                x=ex-h.ex;y=ey-h.ey;dx=wx-h.wx;dy=wy-h.wy;
            }
            GunPoseMath.writeDelta(u,u,u.tx,u.ty,u.tx,u.ty,da);
            GunPoseMath.writeDelta(e,e,e.tx,e.ty,ex,ey,db);
        }
        var dw:Number=Math.atan2(h.m*w.b-h.n*w.a,h.m*w.a+h.n*w.b);
        dw=dw>0.95 ? 0.95-dw : (dw<-0.95 ? -0.95-dw : 0);
        if (da!=0 || db!=0 || dw!=0) {
            // A hand may leave the parked weapon, but the working wrist
            // and its receiver must keep a rigid grip on every sample.
            if (h.gun>=0) GunPoseMath.writeDelta(rows[h.gun],rows[h.gun],w.tx,w.ty,wx,wy,dw);
            GunPoseMath.writeDelta(w,w,w.tx,w.ty,wx,wy,dw);
        }
    }

    public function sampleReload(elapsed:Number):Boolean {
        if (_reloadEntry && elapsed<8) return reloadBlend(elapsed/8);
        return finish(true);
    }

    /** Both adapters call this before their single display-list commit. */
    public function apply():Boolean {
        if (_reloadReturn>=0) {
            if (!reloadBlend(_time)) return false;
            // _safe now contains the display pose. Only the synchronous
            // ballistic sample sees the unblended aim in _to.
            if (_preview) copyPose(_live,_to);
            return true;
        }
        if (!_blending) return finish(true);
        // Reversing after one tick can mean a completely different cursor
        // direction. Give that angular distance its own time budget.
        if (!_down && _duration<10 && _time*_duration<1.01) {
            var iGun:Number=_id["枪"];
            var sweep:Number=Math.abs(pitch(_live[iGun])-pitch(_from[iGun]));
            var ticks:Number=Math.min(10,Math.ceil(sweep*3.2));
            if (ticks>_duration) {
                _duration=ticks;_restAt=_start+ticks-1;
                _time=1/ticks;_weight=_startWeight*(1-ease(_time));
            }
        }
        copyPose(_to,_live);
        var body:Number=ease(_time);
        var lead:Number=ease(_time+0.24*_time*(1-_time));
        var p:Number=ease(_time-0.20*_time*(1-_time));
        var dual:Boolean=_mode=="双枪";
        var other:Number=dual ? ease(_time-0.42*_time*(1-_time)) : p;
        var legs:Boolean=_id.nearThigh!=undefined;
        var second:Boolean=legs && _mode=="手枪2";
        for (var i:Number=0;i<_live.length;i++) {
            if (i==_near.f || i==_far.f || i==_id.nearShin || i==_id.farShin
                    || i==_id.nearFoot || i==_id.farFoot) continue;
            var t:Number=body;
            if (i==_id.head) t=lead;
            else if (i==_id["枪"] || i==_near.h) t=p;
            else if (i==_id["枪2"] || i==_far.h) t=other;
            part(i,t,i==_id["枪"] || i==_id["枪2"]);
        }
        if (legs) {
            var firstStep:Number=ease(_time*2);
            var lastStep:Number=ease(_time*2-1);
            leg(_id.nearThigh,_id.nearShin,_id.nearFoot,body,_down ? lastStep : firstStep);
            leg(_id.farThigh,_id.farShin,_id.farFoot,body,_down ? firstStep : lastStep);
        }
        armPath(_near,p);
        armPath(_far,other);
        var nearHeld:Boolean=true;
        var farHeld:Boolean=dual;
        if (_mode=="长枪") {
            if (!rifle(p)) return finish(false);
            farHeld=true;
        } else {
            grip(_id["枪"],second ? _far : _near,p,true);
            if (dual) grip(_id["枪2"],_far,other,true);
            else if (legs) {
                var release:Number=brace(second ? _near : _far);
                nearHeld=!second || release==0;
                farHeld=second || release==0;
                if (release==0 && !fitGrip()) return finish(false);
            }
        }
        return finish(solve(_near,p,nearHeld) && solve(_far,other,farHeld));
    }
}
