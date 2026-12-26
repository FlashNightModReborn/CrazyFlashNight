import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;
import org.flashNight.arki.unit.Action.Shoot.GunSeriesAction;
import org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;

/**
 * Visual actuator for one live placement. All strokes are offsets from the
 * authored pivots in dressup pixels, never cumulative MovieClip deltas.
 * Driver.position owns reload time, a successful rig commit owns fire time.
 * There is no ammo, sound, scheduling, muzzle or projectile authority here.
 */
class org.flashNight.arki.unit.Action.Shoot.GunMechanismPose {
    private var _series:GunSeriesAction;
    private var _kind:String;
    private var _column:Number;
    private var _rawArt:Boolean;
    private var _skin:MovieClip;
    private var _identity:Object;
    private var _parts:Object;
    private var _id:Object;
    private var _anchor:Object;
    private var _toGun:Matrix;
    private var _dual:Boolean;
    private var _ak:Boolean;
    private var _top:Boolean;
    private var _belt:Boolean;
    private var _pump:Boolean;
    private var _slide:Boolean;
    private var _cycle:Boolean;
    private var _front:Boolean;
    private var _empty:Boolean;
    private var _travel:Number;
    private var _shot:Number;
    private var _active:Boolean;
    private var _solution:Object;
    private var _mag:Object;
    private var _bolt:Object;
    private var _port:Object;
    private var _lid:Object;
    private var _links:Object;
    private var _slideGrip:Object;
    private var _round:Object;
    private var _targetX:Number;
    private var _targetY:Number;
    private var _reach:Number;
    private var _motion:Array;
    private var _preparedAt:Number;
    private var _rawBack:Number;
    private var _rawPitch:Number;
    private var _soft:Boolean;
    private var _trigger:Object;
    private var _brace:Object;
    private var _fit:Object;
    private var _pulses:Array;
    private var _curve:Array;

    public static function attach(unit:MovieClip,slot:String,skin:MovieClip,index:Object,
                                  hand:Number,mode:String):GunMechanismPose {
        var parts:Object=GunPartRig.bind(unit,slot,skin);
        if (parts==null || parts.profile==null || parts.profile.anchors==null) return null;
        return new GunMechanismPose(skin,parts,index,hand,mode);
    }

    public function GunMechanismPose(skin:MovieClip,parts:Object,index:Object,hand:Number,mode:String) {
        _skin=skin;_identity=skin.__dressupPlacementIdentity;_parts=parts;
        _anchor=parts.profile.anchors;
        _id={pelvis:index.pelvis,other:index[hand==0 ? "枪2" : "枪"],first:hand==0,
            gun:index[hand==0 ? "枪" : "枪2"],nearUpper:index.nearUpper,nearFore:index.nearFore,
            nearHand:index.nearHand,farUpper:index.farUpper,farFore:index.farFore,farHand:index.farHand};
        _kind=parts.profile.mechanism;
        _rawArt=parts.profile.nativeFire==true;
        _column=parts.profile.hiddenLength>0 ? parts.profile.hiddenLength : 0;
        _dual=mode=="双枪"; _ak=parts.id=="枪-长枪-AK47" || parts.profile.mechanism=="rock";
        _top=parts.id=="枪-手枪-P90"; _belt=parts.id=="枪-长枪-M249";
        _pump=parts.id=="枪-手枪-Mossberg500"; _slide=parts.id=="枪-手枪-Glock 18" || parts.profile.mechanism=="grip";
        _front=_dual && parts.profile.series==true && !_slide;
        if (_kind=="top" || _kind=="up") _top=true;
        _cycle=parts.profile.reciprocates==true || parts.id=="枪-长枪-AK47" || _belt || parts.id=="枪-手枪-Glock 18";
        _travel=_anchor.chargingHandle.pullTravelPx;
        _solution={}; _motion=[]; _shot=-1; _active=false;
        _preparedAt=-1;_soft=false;
        _parts.displayDx=_parts.displayDy=0;
        if (_pump || _belt) {_trigger={};_brace={};_fit={};}
        if (_belt) {
            _pulses=[];
            _curve=[0,0.58,0.92,1,0.97,0.89,0.78,0.66,0.54,0.43,0.33,0.24,0.16,0.09,0.04,0.01];
        }
        _mag=part(parts.mag); _bolt=part(parts.bolt); _port=part(parts.port);
        _lid=part(parts.cover); _links=part(parts.belt);
        _slideGrip=part(parts.pump); _round=part(parts.shell);
        if (parts.profile.series && parts.profile.noDrop) {
            _series=new GunSeriesAction(parts,{shell:_round,bolt:_bolt,port:_port,pump:_slideGrip,mag:_mag,cover:_lid,
                lever:part(parts.lever),cylinder:part(parts.cylinder),secondary:part(parts.cylinder2),hammer:part(parts.hammer),barrel:part(parts.barrel)});
        }
        // One calibrated affine for each placement. Handgun 1 and handgun 2
        // have DIFFERENT holders. World facing/zoom cancel in this mapping.
        var gun:MovieClip=skin._parent._parent;
        var p:Object={x:0,y:0}; var u:Object={x:256,y:0}; var v:Object={x:0,y:256};
        skin.localToGlobal(p); gun.globalToLocal(p);
        skin.localToGlobal(u); gun.globalToLocal(u);
        skin.localToGlobal(v); gun.globalToLocal(v);
        _toGun=new Matrix((u.x-p.x)/256,(u.y-p.y)/256,(v.x-p.x)/256,(v.y-p.y)/256,p.x,p.y);
    }

    private function part(clip:MovieClip):Object {
        var item:Object={clip:clip,x:0,y:0,angle:0,visible:true,ox:0,oy:0};
        if (clip!=null) {
            item.ox=clip._x;item.oy=clip._y;
            _motion.push(item);
        }
        return item;
    }

    private function live():Boolean {
        return _skin!=null && _identity!=null && _skin.__dressupPlacementIdentity===_identity
            && _skin.__gunParts===_parts;
    }

    private function clearOffsets():Void {
        for (var i:Number=0;i<_motion.length;i++) {
            var m:Object=_motion[i];
            m.x=m.y=m.angle=0;
            m.visible=true;
        }
        _round.visible=false;
        _reach=0;
    }

    private function show(enabled:Boolean):Void {
        if (!live()) return;
        GunPartRig.pose(_parts,enabled);
        for (var i:Number=0;i<_motion.length;i++) {
            var m:Object=_motion[i]; var clip:MovieClip=m.clip;
            clip._x=m.ox+m.x;clip._y=m.oy+m.y;clip._rotation=m.angle;
            clip._visible=m.visible;
        }
        if (_parts.lips!=null) _parts.lips._visible=enabled && _mag.visible && (Math.abs(_mag.x)+Math.abs(_mag.y)>2);
        if (_parts.column!=null) {
            var exposed:Number=Math.min(_column,Math.sqrt(_mag.x*_mag.x+_mag.y*_mag.y));
            _parts.column._visible=enabled && _mag.visible && exposed>0.3;
            _parts.column._yscale=100*exposed/_column;
        }
        if (_parts.beltArt!=null && _skin.动画===_parts.beltArt) {
            // The native ammo timeline keeps its own visibility, frame and scale.
            // Only offset the live strip around its original registration point.
            var bm:Matrix=_parts.beltBind;
            var amount:Number=enabled ? Math.min(1,Math.abs(_lid.angle)/40) : 0;
            var ang:Number=amount*0.23;
            var c:Number=Math.cos(ang);var s:Number=Math.sin(ang);
            _parts.beltArt.transform.matrix=new Matrix(c*bm.a-s*bm.b,s*bm.a+c*bm.b,
                c*bm.c-s*bm.d,s*bm.c+c*bm.d,bm.tx-amount*4,bm.ty-amount*9);
        }
        _active=enabled;
    }

    public function reset():Void {
        _preparedAt=-1;
        if (_belt) _pulses.length=0;
        if (live()) _parts.displayDx=_parts.displayDy=0;
        clearMechanics();
    }

    private function clearMechanics():Void {
        _shot=-1;
        if (!_active) return;
        clearOffsets();
        show(false);
        _active=false;
    }

    private function ease(t:Number):Number {
        if (t<0) return 0;
        if (t>1) return 1;
        return t*t*(3-2*t);
    }

    private function stroke(t:Number,start:Number,peak:Number,end:Number):Number {
        return t<peak ? ease((t-start)/(peak-start)) : 1-ease((t-peak)/(end-peak));
    }

    public function fire(frame:Number):Void {
        _shot=frame;
        if (_belt && (_pulses.length==0 || _pulses[_pulses.length-1]!=frame)) {
            if (_pulses.length==16) _pulses.shift();
            _pulses.push(frame);
        }
        showFire(frame);
    }

    public function showFire(frame:Number):Void {
        if (_shot<0) return;
        var age:Number=frame-_shot;
        if (age<0 || age>=(_kind=="bolt" ? 13 : (_pump || _series!=null ? 7 : 3))
            || _rawArt || _parts.profile.reloadOnly || (_top && !_parts.profile.series)) {clearMechanics();return;}
        clearOffsets();
        if (_series!=null) {
            _series.cycle(age);
        } else if (_kind=="bolt") {
            // Unlock, straight pull, forward stroke and lock. Offset from the
            // original pivot; the hand does not oscillate with the bolt.
            _bolt.angle=-20*stroke(age,1,3,10);
            _bolt.x=-_travel*stroke(age,2,5,9);
            _port.x=-12*stroke(age,2,5,9);
        } else if (_pump) {
            _slideGrip.x=-_anchor.chargingHandle.pullTravelPx*stroke(age,0,3,7);
        } else {
            // Non-reciprocating T-handle stays in place. The port, not the
            // handle, travels on a fired M4. P90 keeps its original live clip.
            var kick:Number=age<1 ? 1 : (age<2 ? 0.48 : 0.1);
            if (_cycle) _bolt.x=-_travel*kick;
            _port.x=-14*kick;
            if (_belt || _kind=="belt" || _kind=="rotary") {
                _links.x=age<1 ? -2 : 1;
                _links.y=-5*kick;
                _links.angle=-4*kick;
            }
        }
        show(true);
    }

    // Signed shortest turn between two segment directions.
    private function turn(angle:Number):Number {
        return Math.atan2(Math.sin(angle),Math.cos(angle));
    }

    /**
     * Solve for a wrist, then interpolate the two link angles independently.
     * Never stretch the arm or reflect its basis to close a missed contact.
     * The near wrist carries the authored gun and may not be clamped.
     */
    private function reachArm(rows:Array,near:Boolean,tx:Number,ty:Number,pitch:Number,weight:Number):Boolean {
        var u:Matrix=rows[near ? _id.nearUpper : _id.farUpper];
        var f:Matrix=rows[near ? _id.nearFore : _id.farFore];
        var w:Matrix=rows[near ? _id.nearHand : _id.farHand];
        var ux:Number=f.tx-u.tx; var uy:Number=f.ty-u.ty;
        var vx:Number=w.tx-f.tx; var vy:Number=w.ty-f.ty;
        var up:Number=Math.sqrt(ux*ux+uy*uy);
        var fore:Number=Math.sqrt(vx*vx+vy*vy);
        if (_soft && !near) {
            // d(elbow)/d(reach) diverges at straight extension. Approach the
            // last 7.5 local pixels continuously while keeping 2.5 in reserve.
            var dx:Number=tx-u.tx;var dy:Number=ty-u.ty;
            var distance:Number=Math.sqrt(dx*dx+dy*dy);
            var cap:Number=up+fore-7.5;
            var extra:Number=distance-cap;
            if (extra>0 && cap>0) {
                var scale:Number=(cap+extra/(1+0.2*extra))/distance;
                tx=u.tx+dx*scale;ty=u.ty+dy*scale;
            }
        }
        var s:Object=_solution;
        if (!GunPoseMath.solveTwoBone(s,u.tx,u.ty,tx,ty,up,fore,near && uy*vx<ux*vy ? -1 : 1)
                || (near && !_dual && !s.reachable)) return false;
        var ua:Number=Math.atan2(uy,ux);var fa:Number=Math.atan2(vy,vx);
        var du:Number=weight*turn(s.upperAngle-ua);
        var df:Number=weight*turn(s.lowerAngle-fa);
        var dw:Number=near ? 0 : weight*turn(pitch-Math.atan2(w.b,w.a));
        var ex:Number=u.tx+up*Math.cos(ua+du);var ey:Number=u.ty+up*Math.sin(ua+du);
        var wx:Number=ex+fore*Math.cos(fa+df);var wy:Number=ey+fore*Math.sin(fa+df);
        if (!isFinite(ex+ey+wx+wy+dw)) return false;
        GunPoseMath.writeDelta(u,u,u.tx,u.ty,u.tx,u.ty,du);
        GunPoseMath.writeDelta(f,f,f.tx,f.ty,ex,ey,df);
        GunPoseMath.writeDelta(w,w,w.tx,w.ty,wx,wy,dw);
        return true;
    }

    private function contact(rows:Array):Void {
        if (_dual || !(_reach>0)) return;
        var gun:Matrix=rows[_id.gun];var m:Matrix=_toGun;
        var x:Number=m.a*_targetX+m.c*_targetY+m.tx;
        var y:Number=m.b*_targetX+m.d*_targetY+m.ty;
        var cx:Number=gun.a*x+gun.c*y+gun.tx;
        var cy:Number=gun.b*x+gun.d*y+gun.ty;
        var shoulder:Matrix=rows[_id.farUpper];
        var hand:Matrix=rows[_id.farHand];
        // 左手.xml offsets the palm carrier by 20. Fingers wrap the
        // target just beyond it. Aim the heel from the shoulder to the part.
        var pitch:Number=Math.atan2(cy-shoulder.ty,cx-shoulder.tx)-0.23;
        // Reach over a high latch without folding through the shoulder.
        if (_series!=null && _parts.profile.latchPitch>0)
            pitch+=_parts.profile.latchPitch*ease((_series.transfer-0.57)/0.16);
        var grip:Number=34*Math.sqrt(hand.a*hand.a+hand.b*hand.b);
        reachArm(rows,false,cx-grip*Math.cos(pitch),cy-grip*Math.sin(pitch),pitch,_reach);
    }

    // A shot samples the original solved gun and trigger wrist first. Keep the
    // secondary grip through that sample. A confirmed receipt may then restore
    // the visible stock pose without another input, aim or recoil integration.
    public function support(rows:Array,frame:Number,preparing:Boolean,back:Number,pitch:Number):Void {
        if (_dual || !live()) return;
        _preparedAt=preparing ? frame : -1;
        _rawBack=back; _rawPitch=pitch;
        _parts.displayDx=_parts.displayDy=0;
        // The calibrated sight, projectile and visible stock use the same
        // solved gun. Legacy owners keep the original post-shot preview.
        if (_parts.outlet!=null) _preparedAt=-1;
        if ((_belt || _pump) && preparing && _parts.outlet==null) {
            displacement(rows,frame,true);
            return;
        }
        display(rows,frame);
    }

    public function afterFire(rows:Array,frame:Number):Boolean {
        if (_dual || !(_belt || _pump) || _preparedAt!=frame || !live()) return false;
        _preparedAt=-1;
        _parts.displayDx=_parts.displayDy=0;
        return display(rows,frame);
    }

    // Keep just the last 16 frame stamps. A stamped envelope is independent
    // of how often the game asks for a pose in one tick and of pellet count.
    private function beltLoad(frame:Number):Number {
        var load:Number=0;
        var stamps:Array=_pulses;
        for (var i:Number=stamps.length-1;i>=0;i--) {
            var age:Number=frame-stamps[i];
            if (age>=16) break;
            if (age>0) load+=_curve[age];
        }
        return load/(1+0.19*load);
    }

    private function joint(out:Object,u:Matrix,f:Matrix,w:Matrix,px:Number,py:Number,
                           c:Number,s:Number,x:Number,y:Number):Void {
        var ux:Number=f.tx-u.tx;var uy:Number=f.ty-u.ty;
        var vx:Number=w.tx-f.tx;var vy:Number=w.ty-f.ty;
        out.sx=u.tx;out.sy=u.ty;
        out.upper=Math.sqrt(ux*ux+uy*uy);out.lower=Math.sqrt(vx*vx+vy*vy);
        out.wx=px+(w.tx-px)*c-(w.ty-py)*s+x;
        out.wy=py+(w.tx-px)*s+(w.ty-py)*c+y;
    }

    // Rigid translation/rotation for both grips. At the reach boundary one
    // shared correction protects the bore line and both authored bone lengths.
    private function stock(rows:Array,travel:Number,delta:Number,preview:Boolean):Boolean {
        var gun:Matrix=rows[_id.gun];
        var shoulder:Matrix=rows[_id.nearUpper];
        var wrist:Matrix=rows[_id.nearHand];
        var far:Matrix=rows[_id.farHand];
        var px:Number=shoulder.tx;var py:Number=shoulder.ty;
        var c:Number=Math.cos(delta);var s:Number=Math.sin(delta);
        var x:Number=travel*(gun.a*c-gun.b*s);
        var y:Number=travel*(gun.b*c+gun.a*s);
        var a:Object=_trigger;var b:Object=_brace;
        joint(a,shoulder,rows[_id.nearFore],wrist,px,py,c,s,x,y);
        joint(b,rows[_id.farUpper],rows[_id.farFore],far,px,py,c,s,x,y);
        if (!GunPoseMath.fitSharedGrip(_fit,a,b)) return false;
        var dx:Number=_fit.dx;var dy:Number=_fit.dy;
        if (preview) {
            // Project only a local visual offset for the muzzle flash. No
            // writes to the gun, trigger hand, shot basis or live markers.
            var tip:Object=_anchor.muzzle.visualTip;
            var m:Matrix=_toGun;
            var ma:Number=gun.a*m.a+gun.c*m.b;
            var mb:Number=gun.b*m.a+gun.d*m.b;
            var mc:Number=gun.a*m.c+gun.c*m.d;
            var md:Number=gun.b*m.c+gun.d*m.d;
            var det:Number=ma*md-mb*mc;
            if (tip!=null && Math.abs(det)>0.00001) {
                var rx:Number=ma*tip.x+mc*tip.y+gun.a*m.tx+gun.c*m.ty+gun.tx-px;
                var ry:Number=mb*tip.x+md*tip.y+gun.b*m.tx+gun.d*m.ty+gun.ty-py;
                var hx:Number=(c-1)*rx-s*ry+x+dx;var hy:Number=s*rx+(c-1)*ry+y+dy;
                _parts.displayDx=(hx*md-hy*mc)/det;
                _parts.displayDy=(hy*ma-hx*mb)/det;
            }
            return false;
        }
        if (!reachArm(rows,true,a.wx+dx,a.wy+dy,0,1)) return false;
        GunPoseMath.writeDelta(wrist,wrist,wrist.tx,wrist.ty,wrist.tx,wrist.ty,delta);
        reachArm(rows,false,b.wx+dx,b.wy+dy,Math.atan2(far.b,far.a)+delta,1);
        return GunPoseMath.writeDelta(gun,gun,px,py,px+x+dx,py+y+dy,delta);
    }

    private function displacement(rows:Array,frame:Number,preview:Boolean):Boolean {
        if (_pump) return stock(rows,-32,0,preview);
        if (_belt && _pulses.length>0 && frame-_pulses[_pulses.length-1]<16) {
            var load:Number=beltLoad(frame);
            return stock(rows,_rawBack-3.8*load,(-0.54*load-_rawPitch)*0.0174532925199433,preview);
        }
        return false;
    }

    private function display(rows:Array,frame:Number):Boolean {
        var moved:Boolean=displacement(rows,frame,false);
        if (_kind=="bolt" && !_dual && _shot>=0 && frame-_shot<13) {
            _targetX=_bolt.ox-_travel*stroke(frame-_shot,2,5,9);
            _targetY=_bolt.oy;
            _reach=ease((frame-_shot)/3)*(1-ease((frame-_shot-8)/5));
            _soft=true;contact(rows);_soft=false;
            return true;
        } else if (_kind=="pump" && _parts.pump!=null) {
            _targetX=_slideGrip.ox-_travel*(_shot<0 ? 0 : stroke(frame-_shot,0,3,7));
            _targetY=_slideGrip.oy;
        } else if (_pump) {
            // Keep the single pistol-slot shotgun shouldered BETWEEN shots.
            // At frame 3 the hand is at the rear stop, then rides the return.
            var phase:Number=_shot<0 ? 0 : stroke(frame-_shot,0,3,7);
            _targetX=_anchor.chargingHandle.x-31-_anchor.chargingHandle.pullTravelPx*phase;
            _targetY=_anchor.chargingHandle.y;
        } else {
            var grip:Object=_parts.grip;
            if (grip==null) return moved;
            _targetX=grip.x;_targetY=grip.y;
        }
        _reach=1;_soft=true;
        contact(rows);
        _soft=false;
        return true;
    }

    // The old clip is sampled exactly once at the release point. The spare
    // starts at the waist, with its own path and a positively seated end.
    private var _releaseAt:Number;
    private var _takeAt:Number;
    private var _reloadT:Number;
    private var _outX:Number;
    private var _outY:Number;
    private var _outAngle:Number;
    private var _dockX:Number;
    private var _dockY:Number;
    private var _dockAngle:Number;
    private var _pouch:Boolean;

    private function follow(item:Object,x:Number,y:Number):Void {
        var a:Number=item.angle*0.0174532925199433;
        var c:Number=Math.cos(a);var s:Number=Math.sin(a);
        var u:Number=x-item.ox;var v:Number=y-item.oy;
        _targetX=item.ox+item.x+c*u-s*v;
        _targetY=item.oy+item.y+s*u+c*v;
    }

    // A rigid wrist-gun pair. Solve the elbow first, then carry the gun with
    // the actual wrist rather than translating the forearm away from its joint.
    private function hold(rows:Array,near:Boolean,gun:Matrix,tx:Number,ty:Number,pitch:Number,amount:Number):Void {
        if (!(amount>0)) return;
        var w:Matrix=rows[near ? _id.nearHand : _id.farHand];
        var x:Number=w.tx;var y:Number=w.ty;
        var angle:Number=turn(pitch-Math.atan2(gun.b,gun.a));
        var ca:Number=Math.cos(angle);var sa:Number=Math.sin(angle);
        var dx:Number=x-gun.tx;var dy:Number=y-gun.ty;
        var wx:Number=tx+dx*ca-dy*sa;var wy:Number=ty+dx*sa+dy*ca;
        var facing:Number=Math.atan2(w.b,w.a);
        if (!reachArm(rows,near,wx,wy,facing,amount)) return;
        GunPoseMath.writeDelta(gun,gun,x,y,w.tx,w.ty,amount*angle);
        GunPoseMath.writeDelta(w,w,w.tx,w.ty,w.tx,w.ty,amount*angle);
    }

    // Convert a torso-space point into the adjusted gun's local skin coordinates.
    private function rackPoint(gun:Matrix,tx:Number,ty:Number):Void {
        var m:Matrix=_toGun;
        var a:Number=gun.a*m.a+gun.c*m.b;var b:Number=gun.b*m.a+gun.d*m.b;
        var c:Number=gun.a*m.c+gun.c*m.d;var d:Number=gun.b*m.c+gun.d*m.d;
        var x:Number=tx-gun.tx-gun.a*m.tx-gun.c*m.ty;
        var y:Number=ty-gun.ty-gun.b*m.tx-gun.d*m.ty;
        var det:Number=a*d-b*c;
        _dockX=(x*d-y*c)/det;
        _dockY=(y*a-x*b)/det;
        _dockAngle=(-0.17-Math.atan2(b,a))*57.29577951308232;
    }

    // The leading and trailing hands share one common return pose, including
    // one-sided and early exits. Layer the two silhouettes in depth: only the
    // working wrist comes down. Keep all offsets in the moving pelvis frame.
    private function guardPair(rows:Array):Void {
        var waist:Matrix=rows[_id.pelvis];
        if (waist==null || _id.other==undefined) return;
        var nearGun:Matrix=rows[_id.first ? _id.gun : _id.other];
        var farGun:Matrix=rows[_id.first ? _id.other : _id.gun];
        hold(rows,true,nearGun,waist.tx+112,waist.ty-103,0.055,1);
        hold(rows,false,farGun,waist.tx+171,waist.ty-128,-0.025,1);
    }

    private function dualDock(rows:Array,t:Number):Void {
        var waist:Matrix=rows[_id.pelvis];
        if (waist==null || _id.other==undefined) return;
        var gun:Matrix=rows[_id.gun];
        var near:Boolean=_id.first;
        var x:Number=waist.tx+(near ? 27 : 56);
        var y:Number=waist.ty-3;
        var m:Matrix=_toGun;
        var ax:Number=m.a*_mag.ox+m.c*_mag.oy+m.tx;
        var ay:Number=m.b*_mag.ox+m.d*_mag.oy+m.ty;
        // Tip out to clear the old box. Pull in, press once and lift directly
        // to guard, keeping the spare fixed in space through the seating beat.
        var sink:Number=ease((t-0.43)/0.20);
        var lift:Number=36*(1-sink)-1.6*stroke(t,0.595,0.64,0.68);
        var pitch:Number=-0.17+0.30*stroke(t,0,0.175,0.425);
        var ca:Number=Math.cos(pitch);var sa:Number=Math.sin(pitch);
        var weight:Number=ease(t/0.43)*(1-ease((t-0.64)/0.36));
        hold(rows,near,gun,x-ca*ax+sa*ay,y-lift-sa*ax-ca*ay,pitch,weight);
        rackPoint(gun,x,y);
        _pouch=t>=0.18 && t<0.78;
        if (t>=_takeAt && t<0.65) {
            var join:Number=1-ease((t-0.612)/0.038);
            _mag.x=(_dockX-_mag.ox)*join;
            _mag.y=(_dockY-_mag.oy)*join;
            _mag.angle=_dockAngle*join;
        }
    }

    // Place the inactive piece low with its muzzle forward. A near-vertical
    // sling would sweep a shotgun barrel through the knee. Follow the spare
    // with a released hand, leaving the *gun* parked until the hand returns.
    private function twoHandLoad(rows:Array,t:Number):Void {
        var waist:Matrix=rows[_id.pelvis];
        if (waist==null || _id.other==undefined) return;
        var near:Boolean=_id.first;
        var busy:Number=ease(t/0.315)*(1-ease((t-0.70)/0.30));
        var parked:Matrix=rows[_id.other];
        var gun:Matrix=rows[_id.gun];
        hold(rows,!near,parked,waist.tx+(near ? 76 : 31),waist.ty-48,0.54,busy);
        hold(rows,near,gun,waist.tx+(near ? 114 : 128),waist.ty-(_top ? 43 : (_pump ? 75 : 98)),_top ? 0.055 : -0.105,busy);
        var handoff:Number=ease((t-0.135)/0.23)*(1-ease((t-0.615)/0.235));
        if (!(handoff>0)) return;
        var m:Matrix=_toGun;
        var sx:Number=m.a*_targetX+m.c*_targetY+m.tx;
        var sy:Number=m.b*_targetX+m.d*_targetY+m.ty;
        var tx:Number=gun.a*sx+gun.c*sy+gun.tx;
        var ty:Number=gun.b*sx+gun.d*sy+gun.ty;
        var w:Matrix=rows[near ? _id.farHand : _id.nearHand];
        var u:Matrix=rows[near ? _id.farUpper : _id.nearUpper];
        var dx:Number=tx-u.tx;
        var dy:Number=ty-u.ty;
        var r:Number=Math.atan2(dy,Math.max(45,dx))-0.19;
        var span:Number=34*Math.sqrt(w.a*w.a+w.b*w.b);
        var da:Number=turn(r-Math.atan2(w.b,w.a));
        // Keep the elbow on its side of the body as the thumb crosses
        // behind the top-feed window. The wrist cannot fold onto the shoulder.
        var wx:Number=Math.max(u.tx+35,tx-span*Math.cos(r));
        var wy:Number=Math.max(u.ty+16,ty-span*Math.sin(r));
        if (reachArm(rows,!near,wx,wy,r,handoff) && !near)
            GunPoseMath.writeDelta(w,w,w.tx,w.ty,w.tx,w.ty,da*handoff);
    }

    private function magazine(rows:Array,t:Number):Void {
        var gate:Number=_belt ? 0.335 : (_top ? 0.32 : (_ak ? 0.30 : 0.245));
        _releaseAt=gate;
        _takeAt=_belt ? 0.445 : (_dual && _slide ? 0.325 : 0.405);
        var draw:Number=ease((t-(_belt ? 0.225 : 0.145))/(gate-(_belt ? 0.225 : 0.145)));
        var enter:Number=ease((t-_takeAt)/(0.685-_takeAt));
        var seat:Number=stroke(t,0.635,0.695,0.75);
        var target:Object=_anchor.hands.reloadHandTarget;
        var direction:Number=_anchor.magazine.insertDirDeg*0.0174532925199433;
        _outX=_top ? -29 : (_ak ? 12 : (_belt ? 0 : -Math.cos(direction)*15));
        _outY=_top ? -37 : (_ak ? 23 : (_belt ? 14 : -Math.sin(direction)*15));
        _outAngle=_top ? 16 : (_ak ? -24 : (_belt ? 4 : 0));
        if (_column>0) {
            _outX=-Math.cos(direction)*(_column+5);
            _outY=-Math.sin(direction)*(_column+5);
        }
        if (_kind=="up") {_outX=0;_outY=-27;_outAngle=-6;}
        if (_kind=="top" && _anchor.magazine.insertDirDeg==180) {_outX=36;_outY=-5;_outAngle=0;}
        if (_kind=="drum") {_outX=-4;_outY=24;_outAngle=12;}
        if (_kind=="rear") {_outX=-10;_outY=20;_outAngle=8;}
        _mag.visible=t<gate || t>=_takeAt;
        // Inspecting an interpolated pose has no side effects. Birth is
        // deferred until the owner accepts and writes all display matrices.
        var empty:Number=ease((t-gate)/(_takeAt-gate));
        var toSpare:Number=t<gate ? 0 : empty;
        var loose:Number=1-enter;
        var inX:Number=_top ? -35 : (_ak ? -41 : (_belt ? -27 : (_slide ? -44 : -34)));
        var inY:Number=_top ? -46 : (_ak ? 61 : (_belt ? 48 : (_slide ? 51 : 63)));
        var inAngle:Number=_top ? -13 : (_ak ? -24 : (_belt ? 6 : 16));
        if (_kind=="up") {inX=-16;inY=-57;inAngle=-6;}
        if (_kind=="top" && _anchor.magazine.insertDirDeg==180) {inX=51;inY=-9;inAngle=3;}
        if (_kind=="drum") {inX=18;inY=71;inAngle=12;}
        if (_kind=="rear") {inX=-22;inY=49;inAngle=-7;}
        var curve:Number=stroke(t,_takeAt,0.555,0.685);
        var newX:Number=inX*loose+(_top ? 29 : (_slide ? 9 : 21))*curve;
        var newY:Number=inY*loose+(_top ? -14 : 6)*curve+(_top ? 2 : -2)*seat;
        _mag.x=_outX*draw*(1-toSpare)+toSpare*newX;
        _mag.y=_outY*draw*(1-toSpare)+toSpare*newY;
        _mag.angle=_outAngle*draw*(1-toSpare)+toSpare*(inAngle*loose+(_ak ? -9 : 0)*curve);
        if (_kind=="top" && _anchor.magazine.insertDirDeg==180) {
            _mag.x-=29*curve;
            _mag.y+=14*curve;
        }
        if (_kind=="rear") _mag.x-=20*curve;
        if (_kind=="up") _mag.x-=28*curve;
        if (_dual && _slide) dualDock(rows,t);
        follow(_mag,target.x,target.y);
        if (_column>0) {
            var stem:Number=0.38*Math.min(_column,Math.sqrt(_mag.x*_mag.x+_mag.y*_mag.y));
            _targetX+=Math.cos(direction)*stem;_targetY+=Math.sin(direction)*stem;
        }
        if (_kind=="belt" || _kind=="rotary") {
            var open:Number=ease((t-0.04)/0.15)-ease((t-0.72)/0.12);
            _lid.angle=_parts.profile.coverAngle*open;
            _links.x=_mag.x;_links.y=_mag.y+11*open;_links.angle=_mag.angle;
            _links.visible=_mag.visible;
            if (_parts.cover!=null) {
                var lidBlend:Number=1-ease((t-0.11)/0.15)+ease((t-0.60)/0.14);
                var slotX:Number=_targetX;var slotY:Number=_targetY;
                follow(_lid,_lid.ox+(_parts.profile.coverAngle>0 ? -16 : 16),_lid.oy);
                _targetX=slotX+(_targetX-slotX)*lidBlend;
                _targetY=slotY+(_targetY-slotY)*lidBlend;
            }
        }
        if (_belt) {
            var opened:Number=ease((t-0.08)/0.13)-ease((t-0.765)/0.095);
            _lid.angle=57*opened;
            _links.x=_mag.x;
            _links.y=_mag.y+17*ease((t-0.17)/0.09)-17*ease((t-0.64)/0.12);
            _links.angle=_mag.angle+14*stroke(t,0.61,0.70,0.76);
            _links.visible=_mag.visible;
            var mx:Number=_targetX;var my:Number=_targetY;
            if (t<0.32) {
                follow(_lid,_lid.ox-36,_lid.oy);
                var lower:Number=ease((t-0.19)/0.13);
                _targetX+=(mx-_targetX)*lower;
                _targetY+=(my-_targetY)*lower;
            } else if (t>0.60) {
                var lift:Number=ease((t-0.60)/0.13);
                follow(_lid,_lid.ox-20,_lid.oy);
                _targetX=mx+(_targetX-mx)*lift;
                _targetY=my+(_targetY-my)*lift;
            }
        }
        var pull:Number=_belt ? stroke(t,0.86,0.92,0.96) : stroke(t,0.76,0.85,0.91);
        // With a round left, a paired gun can lift straight back to guard.
        if (_dual && !_empty) pull=0;
        if (_kind=="bolt") _bolt.angle=-16*pull;
        _bolt.x=-_travel*pull;
        _port.x=-14*pull;
        var grab:Number=_belt ? ease((t-0.82)/0.06) : ease((t-0.69)/0.09);
        _targetX+=(_anchor.chargingHandle.x+_bolt.x-_targetX)*grab;
        _targetY+=(_anchor.chargingHandle.y-_targetY)*grab;
        _reach=ease(t/(_belt ? 0.13 : 0.22))*(1-ease((t-(_belt ? 0.90 : 0.87))/(_belt ? 0.10 : 0.13)));
    }

    private function loadRound(progress:Number):Void {
        // Release the seated shell, then return the EMPTY palm to the
        // pickup point. Loop and gate have exactly the same hand target.
        var slide:Number=ease((progress-0.05)/0.65)-ease((progress-0.7)/0.30);
        _round.visible=progress>0.04 && progress<0.74;
        _round.x=-36+43*slide;
        _round.y=41*(1-slide);
        _round.angle=-28*(1-slide);
        _targetX=_round.ox+_round.x-6;
        _targetY=_round.oy+_round.y+4;
        _reach=1;
    }

    private function tube(rows:Array,p:Number,section:Object,perRound:Boolean,allowHands:Boolean):Void {
        if (p<section.gate) {
            // A gate can redirect to loop any number of times. The time of the
            // physical shell seating must always precede that gate.
            loadRound((p-section.loop)/(section.gate-section.loop));
            return;
        }
        if (perRound) {
            // A finished gate seeks to the tail without the full-magazine pump.
            loadRound(1);
            _reach=1-ease((p-section.limit)/(section.commit-section.limit));
            return;
        }
        var t:Number=(p-section.gate)/(section.commit-section.gate);
        if (t<0.60) {
            // Empty, whole-magazine path: show the feed strokes as a montage.
            // They are visual samples, not a count or an extra gameplay loop.
            loadRound(t<0.3 ? t/0.3 : (t-0.3)/0.3);
        } else {
            var grab:Number=ease((t-0.60)/0.13);
            var withdraw:Number=1-ease((t-0.89)/0.11);
            var gun:Matrix=rows[_id.gun];
            var wrist:Matrix=rows[_id.nearHand];
            var dx:Number=-40*gun.a*grab*withdraw;
            var dy:Number=-40*gun.b*grab*withdraw;
            if (allowHands && !_dual && reachArm(rows,true,wrist.tx+dx,wrist.ty+dy,0,1)) {
                gun.tx+=dx;gun.ty+=dy;
            }
            _slideGrip.x=-_anchor.chargingHandle.pullTravelPx*stroke(t,0.73,0.81,0.91);
            loadRound(1);
            _targetX+=(_anchor.chargingHandle.x-19+_slideGrip.x-_targetX)*grab;
            _targetY+=(_anchor.chargingHandle.y-_targetY)*grab;
            _reach=withdraw;
        }
    }

    public function sampleReload(rows:Array,p:Number,section:Object,perRound:Boolean,allowHands:Boolean,empty:Boolean,ticket:Object):Void {
        clearOffsets();
        _reloadT=-1;_pouch=false;
        if (!live()) return;
        if (_dual) guardPair(rows);
        if (_parts.profile.series && _parts.profile.tube && _series==null && perRound) {
            // XM25 / TTI: a paid round gate is not a box swap. Never issue a
            // drop on the jump straight to the shared tail, including empty holds.
            if (p<section.gate) {
                loadRound((p-section.loop)/(section.gate-section.loop));
                if (_dual) twoHandLoad(rows,0.45);
                else contact(rows);
            } else if (_dual && p>=101 && p<107) {
                loadRound(1);
                twoHandLoad(rows,0.45+0.55*(p-101)/6);
            } else if (!_dual && p>=section.limit) {
                _targetX=_round.ox;_targetY=_round.oy;
                _reach=1-ease((p-section.limit+1)*0.25);
                contact(rows);
            }
            return;
        }
        if (_series!=null) {
            _series.reload(p,section,perRound,ticket);
            _targetX=_series.tx;_targetY=_series.ty;_reach=_series.reach;
            if (_dual) twoHandLoad(rows,_series.transfer);
            else if (allowHands || perRound) contact(rows);
            return;
        }
        if (p<section.start || !(p<section.commit)) {
            // Tube replenishment can jump straight from its last insertion
            // to the shared return track. Keep the shell hidden and unwind the
            // borrowed hand there, without going back through the feed gate.
            if (_dual && _pump && perRound && p>=101 && p<107) {
                loadRound(1);
                twoHandLoad(rows,0.45+0.55*(p-101)/6);
            }
            return;
        }
        _empty=empty==true;
        var t:Number=(p-section.start)/(section.commit-section.start);
        _reloadT=t;
        if (_pump) tube(rows,p,section,perRound,allowHands);
        else magazine(rows,t);
        if (_dual && (_top || _pump || _front)) {
            if (_pump && perRound && p<section.gate) {
                // Keep the supporting gun parked while individual rounds
                // cross the same authored gate repeatedly.
                t=0.45;
            }
            twoHandLoad(rows,t);
        }
        if (allowHands) contact(rows);
    }

    /** Called once the owning rig has accepted its final matrices. The
     * release ticket belongs to the hand's section, not the transient skin.
     * Re-sampling an authored track cannot mint an extra magazine. */
    public function allowReload(unit:MovieClip,slot:String):Boolean {
        return live() && (!_rawArt || GunSeriesAction.permitted(unit,slot,_parts));
    }

    private function observe():Void {
        if (!_root._agentHarnessActive) return;
        var p:Object=_parts;
        if (_round.visible && _round.clip!=null) p.loadedFrames=(p.loadedFrames|0)+1;
        if (_mag.clip!=null && !_mag.visible) p.unseatedFrames=(p.unseatedFrames|0)+1;
        if (p.newMag) p.entryFrames=(p.entryFrames|0)+1;
        if (Math.abs(_lid.angle)>3 || Math.abs(p.barrel._rotation)>3 || Math.abs(p.lever._rotation)>3)
            p.hingeFrames=(p.hingeFrames|0)+1;
        for (var n:Number=0;n<_motion.length;n++) {
            var step:Object=_motion[n];
            if (step.visible && (Math.abs(step.x)+Math.abs(step.y)+Math.abs(step.angle)>0.25 || step===_round)) {
                p.shiftFrames=(p.shiftFrames|0)+1;
                break;
            }
        }
    }

    public function showReload(unit:MovieClip,slot:String,ticket:Object):Void {
        if (!live()) return;
        _shot=-1;
        if (_rawArt && !GunSeriesAction.permitted(unit,slot,_parts)) {
            clearMechanics();return;
        }
        if (_series!=null) {
            show(true);
            _series.approved(unit,ticket);
            observe();
            return;
        }
        var t:Number=_reloadT;
        if (!_pump && t>=0 && t>=_releaseAt && ticket!=null && !ticket.consumed) {
            ticket.consumed=true;
            if (ticket.value===unit[slot].value && unit[slot+"_引用"]===_skin) {
                GunPartRig.pose(_parts,true);
                var old:MovieClip=_parts.mag;
                old._visible=true;old._x=_mag.ox+_outX;old._y=_mag.oy+_outY;old._rotation=_outAngle;
                if (_top && _parts.window!=null) GunPartRig.windowLoad(_parts,unit,slot,false);
                if (_parts.follower!=null) _parts.follower._visible=false;
                if (_parts.lips!=null) _parts.lips._visible=true;
                if (_parts.column!=null) {_parts.column._yscale=100;_parts.column._visible=true;}
                GunMagazineDrop.release(unit,_parts,slot);
            }
        }
        show(true);
        if (_parts.caddy!=null) {
            var rack:MovieClip=_parts.caddy;
            rack._visible=_pouch;
            if (_pouch) {
                var offset:Number=_column>0 ? -22 : 0;
                rack._x=_dockX-offset*Math.sin(_dockAngle*0.01745329252);
                rack._y=_dockY+offset*Math.cos(_dockAngle*0.01745329252);
                rack._rotation=_dockAngle;
            }
        }
        if (_parts.follower!=null) _parts.follower._visible=t>=_takeAt && t<0.635
                && (_column==0 || _parts.column._yscale>94);
        if (_top && _parts.window!=null) {
            if (t>=_takeAt && t<0.73) GunPartRig.windowLoad(_parts,unit,slot,true);
            else _parts.window._visible=false;
        }
        _parts.atWaist=_pouch && t>=_takeAt && t<=0.65;
        _parts.newMag=t>=_takeAt && !_pump && t<0.695;
        _parts.discarded=ticket!=null && ticket.consumed;
        observe();
    }
}
