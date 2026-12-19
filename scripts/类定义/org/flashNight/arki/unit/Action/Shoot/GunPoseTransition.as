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
    public var breath:Number;

    public function GunPoseTransition(mode:String, probe:Object, names:Array, live:Array) {
        _mode=mode;_probe=probe;_live=live;_id={};
        _from=[];_to=[];_fit={};
        for (var i:Number=0;i<names.length;i++) {
            _id[names[i]]=i;
            _from.push(new Matrix());_to.push(new Matrix());
        }
        _probe.transitionFallbacks=0;
        _near={u:_id.nearUpper,f:_id.nearFore,h:_id.nearHand,sol:{}};
        _far={u:_id.farUpper,f:_id.farFore,h:_id.farHand,sol:{}};
        reset();
    }

    public function reset():Void {
        _lastBusy=-1;_seen=false;_hover=false;_down=false;_blending=false;
        _reloadReturn=-1;_reloadEntry=false;
        _weight=0;breath=0;_probe.restPhase=0;
    }

    private function copyPose(dst:Array,src:Array):Void {
        for (var i:Number=0;i<src.length;i++) {
            var d:Matrix=dst[i];var s:Matrix=src[i];
            d.a=s.a;d.b=s.b;d.c=s.c;d.d=s.d;d.tx=s.tx;d.ty=s.ty;
        }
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
        if (_reloadReturn>=0 && frame>=_reloadReturn && !controlled
                && !unit.动作A && !unit.动作B && !unit.主手射击中 && !unit.副手射击中
                && !unit.副武器射击中 && unit.__borrowedLongGunShot==null
                && unit.__手枪搓招输入==null && unit.__手枪搓招方向守卫==null) {
            _time=(frame-_reloadReturn+1)/8;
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

    private function solve(arm:Object,p:Number):Void {
        var s:Object=arm.sol;
        GunPoseMath.solveTwoBone(s,arm.sx,arm.sy,arm.wx,arm.wy,arm.upper,arm.lower,arm.bend);
        var elbow:Matrix=_live[arm.f];var wrist:Matrix=_live[arm.h];
        elbow.tx=s.elbowX;elbow.ty=s.elbowY;
        wrist.tx=s.wristX;wrist.ty=s.wristY;
        segment(arm.u,arm.f,p,elbow.tx-arm.sx,elbow.ty-arm.sy);
        segment(arm.f,arm.h,p,wrist.tx-elbow.tx,wrist.ty-elbow.ty);
    }

    // Reconstruct offsets in gun space. Stick with the trigger wrist on both
    // endpoints, and keep the second wrist on the same rigid foregrip.
    private function grip(i:Number,arm:Object,p:Number,anchor:Boolean):Void {
        var gun:Matrix=_live[i];var a:Matrix=_from[i];var b:Matrix=_to[i];
        var h:Matrix=_from[arm.h];var k:Matrix=_to[arm.h];
        var theta:Number=Math.atan2(gun.b,gun.a);
        var da:Number=theta-Math.atan2(a.b,a.a);
        var db:Number=theta-Math.atan2(b.b,b.a);
        var ac:Number=(1-p)*Math.cos(da);var asn:Number=(1-p)*Math.sin(da);
        var bc:Number=p*Math.cos(db);var bs:Number=p*Math.sin(db);
        var dx:Number=ac*(h.tx-a.tx)-asn*(h.ty-a.ty)+bc*(k.tx-b.tx)-bs*(k.ty-b.ty);
        var dy:Number=asn*(h.tx-a.tx)+ac*(h.ty-a.ty)+bs*(k.tx-b.tx)+bc*(k.ty-b.ty);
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
        // A long gun can cross the support arm's reach boundary mid-sweep.
        // Correct the two positions by one translation, exactly as in fire.
        if (!GunPoseMath.fitSharedGrip(_fit,_near,_far)) return false;
        var gun:Matrix=_live[i];
        gun.tx+=_fit.dx;gun.ty+=_fit.dy;
        _near.wx+=_fit.dx;_near.wy+=_fit.dy;
        _far.wx+=_fit.dx;_far.wy+=_fit.dy;
        return true;
    }

    // During single-pistol recovery the bracing hand lets go only after
    // the other hand has taken the weight. In 手枪2 the far hand keeps the
    // pistol. The original slot, gun instance and command owner never move.
    private function brace(arm:Object):Void {
        var release:Number=ease(((_down ? _time : 1-_time)-0.12)/0.44);
        if (release>=1) return;
        var x:Number=arm.wx;var y:Number=arm.wy;
        grip(_id["枪"],arm,_down ? 0 : 1,false);
        arm.wx+=(x-arm.wx)*release;
        arm.wy+=(y-arm.wy)*release;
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
        reset();
        _reloadEntry=seen;
        if (seen) copyPose(_from,_live);
    }

    public function leaveReload(frame:Number):Void {
        reset();
        copyPose(_from,_live);
        _reloadReturn=frame;
    }

    // Magazine changes release the support grip. Preserve the trigger wrist
    // and solve the other arm independently during the two short transitions.
    private function reloadBlend(progress:Number):Void {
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
        if (_mode=="手枪2" && _id.nearThigh!=undefined && dx*dx+dy*dy>1600) {
            // In the relaxed second-slot pose the far hand carries the gun.
            // Bring the near hand in before letting the magazine hand go.
            grip(_id["枪"],_far,p,true);
            var held:Matrix=_live[_id["枪"]];
            var x:Number=held.tx;var y:Number=held.ty;
            grip(_id["枪"],_near,p,true);
            var transfer:Number=ease((p-0.40)/0.56);
            held.tx=x+(held.tx-x)*transfer;held.ty=y+(held.ty-y)*transfer;
        } else grip(_id["枪"],_near,p,true);
        if (_mode=="双枪") grip(_id["枪2"],_far,p,true);
        solve(_near,p);
        solve(_far,p);
    }

    public function sampleReload(elapsed:Number):Void {
        if (_reloadEntry && elapsed<8) reloadBlend(elapsed/8);
        _seen=true;
    }

    /** Both adapters call this before their single display-list commit. */
    public function apply():Void {
        _seen=true;
        if (_reloadReturn>=0) {reloadBlend(_time);return;}
        if (!_blending) return;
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
        if (_mode=="长枪") {
            if (!rifle(p)) {
                // Keep the complete, already validated target on impossible
                // grip geometry. Do not display an arm detached from its gun.
                _probe.transitionFallbacks++;
                copyPose(_live,_to);
                _blending=false;_weight=_down ? 1 : 0;
                return;
            }
        } else {
            grip(_id["枪"],second ? _far : _near,p,true);
            if (dual) grip(_id["枪2"],_far,other,true);
            else if (legs) brace(second ? _near : _far);
        }
        solve(_near,p);
        solve(_far,other);
    }
}
