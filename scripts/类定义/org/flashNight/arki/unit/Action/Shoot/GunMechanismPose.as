import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasMods;
import org.flashNight.arki.unit.Action.Shoot.GunSeriesAction;
import org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.GunRecoilState;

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
    private var _lockBolt:Boolean;
    private var _lockPort:Boolean;
    private var _emptyAction:String;
    private var _front:Boolean;
    private var _empty:Boolean;
    private var _hinged:Boolean;
    private var _rear:Boolean;
    private var _feedCover:Boolean;
    private var _canLock:Boolean;
    private var _preparedValue:Object;
    private var _heldOpen:Object;
    private var _capacity:Number;
    private var _travel:Number;
    private var _shot:Number;
    private var _active:Boolean;
    private var _solution:Object;
    private var _farSolution:Object;
    private var _solveFrame:Number;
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
    private var _boreTurn:Number;
    private var _restBore:Number;
    private var _shouldering:Boolean;
    private var _braceWeight:Number;
    private var _soft:Boolean;
    private var _trigger:Object;
    private var _brace:Object;
    private var _fit:Object;
    private var _pulses:Array;
    private var _stance:Object;
    private var _direct:Boolean;
    private var _deployed:Number;
    private var _socket:Object;
    private var _axis:Object;
    private var _shown:Matrix;
    private var _manual:Boolean;
    private var _handle:Object;
    private var _curve:Array;

    public static function attach(unit:MovieClip,slot:String,skin:MovieClip,index:Object,
                                  hand:Number,mode:String):GunMechanismPose {
        var parts:Object=GunPartRig.bind(unit,slot,skin);
        if (parts==null || parts.profile==null || parts.profile.anchors==null) return null;
        // The cowboy single-pistol XFL owns its extended and dangling
        // arm tracks. Keep its bind and recoil, even when the skin also
        // has a close-carry pose for ordinary player templates.
        parts.authoredArms=unit.兵种=="主角-牛仔" && (mode=="手枪" || mode=="手枪2");
        return new GunMechanismPose(skin,parts,index,hand,mode);
    }

    public function GunMechanismPose(skin:MovieClip,parts:Object,index:Object,hand:Number,mode:String) {
        _skin=skin;_identity=skin.__dressupPlacementIdentity;_parts=parts;
        _anchor=parts.profile.anchors;
        _id={body:index.body,backBlade:index.backBlade,pelvis:index.pelvis,head:index.head,other:index[hand==0 ? "枪2" : "枪"],first:hand==0,
            gun:index[hand==0 ? "枪" : "枪2"],nearUpper:index.nearUpper,nearFore:index.nearFore,
            nearHand:index.nearHand,farUpper:index.farUpper,farFore:index.farFore,farHand:index.farHand};
        _kind=parts.profile.mechanism;
        _rawArt=parts.profile.nativeFire==true;
        _column=parts.profile.hiddenLength>0 ? parts.profile.hiddenLength : 0;
        var config:Object=GunAtlasPilot.tuning(parts.id);
        if (config==null) config={};
        var legacy:String=config.legacy;
        _dual=mode=="双枪"; _ak=legacy=="rock" || _kind=="rock";
        _top=legacy=="top"; _belt=legacy=="belt";
        _pump=legacy=="pump"; _slide=legacy=="slide" || _kind=="grip";
        _front=_dual && !_slide && (parts.profile.series==true || _kind!=null);
        if (_kind=="top" || _kind=="up") _top=true;
        _hinged=_kind=="top" && parts.cover!=null;
        _rear=_kind=="rear" || parts.profile.rearFeed==true;
        _feedCover=_belt || _kind=="belt";
        // Grip-fed magazines keep their belt transfer even when the exposed
        // handle, breech window and empty stop move independently.
        var stopMode:String=config.lock;
        if (stopMode==null) stopMode=_slide ? "both" : (legacy=="boltCatch" ? "port" : "none");
        _emptyAction=config.emptyAction;
        if (_emptyAction==null) _emptyAction=_slide ? "release" : "pull";
        if (config.openBolt===true) {
            // Leave the action forward after the final round. Cock it only
            // after seating a fresh magazine on an empty reload.
            stopMode="none";
            _emptyAction="pull";
        }
        _lockBolt=parts.bolt!=null && (stopMode=="bolt" || stopMode=="both");
        _lockPort=parts.port!=null && (stopMode=="port" || stopMode=="both");
        _canLock=!_rawArt && !parts.profile.reloadOnly && (_lockBolt || _lockPort);
        _cycle=config.cycleMode!=null ? config.cycleMode=="reciprocating" :
            (parts.profile.reciprocates==true || legacy=="rock" || _belt || legacy=="slide");
        _travel=_anchor.chargingHandle.pullTravelPx;
        _solution={}; _farSolution={}; _solveFrame=-1; _motion=[]; _shot=-1; _active=false;
        _preparedAt=-1;_soft=false;
        _parts.displayDx=_parts.displayDy=0;
        _stance=parts.authoredArms ? null : GunRecoilState.handling(parts,mode);
        _manual=_kind=="bolt" || parts.profile.manualBolt==true || (_kind=="lever" && !parts.profile.flint);
        if (_pump || _belt || _stance!=null) {_trigger={};_brace={};_fit={};}
        if (_stance!=null) {
            _pulses=[];_curve=_stance.arc;
            if (parts.outlet!=null) {_axis={};_shown=new Matrix();}
        }
        if (_belt) {
            _pulses=[];
            _curve=config.arc;
        }
        _mag=part(parts.mag); _bolt=part(parts.bolt); _port=part(parts.port);
        _lid=part(parts.cover); _links=part(parts.belt);
        _slideGrip=part(parts.pump); _round=part(parts.shell);
        if (parts.profile.series && parts.profile.noDrop) {
            _handle=part(parts.lever);
            _series=new GunSeriesAction(parts,{shell:_round,bolt:_bolt,port:_port,pump:_slideGrip,mag:_mag,cover:_lid,belt:_links,
                lever:_handle,cylinder:part(parts.cylinder),secondary:part(parts.cylinder2),hammer:part(parts.hammer),barrel:part(parts.barrel)});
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
        if (_parts.brass!=null) _parts.brass._visible=_parts.tactical!==false || _reloadT>=_takeAt;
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
        if (_parts.modMoving) GunAtlasMods.follow(_parts);
        _active=enabled;
    }

    public function retire():Void {
        _heldOpen=_preparedValue=null;
        GunPartRig.releaseOwned(_parts,false);
    }

    public function reset():Void {
        releaseSample();
        if (_pulses!=null) _pulses.length=0;
        _park=false;
        if (live()) {
            _parts.displayDx=_parts.displayDy=0;
            if (_parts.holster!=null) _parts.holster._visible=false;
        }
        clearMechanics();
    }

    private function clearMechanics():Void {
        _shot=-1;
        if (live()) _parts.sampleReload=false;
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

    /** A valid last-round transition, not an arbitrary empty save or bind,
     * can latch the slide. WeaponFireCore consumes before the shot receipt. */
    public function stageChamber(item:Object,capacity:Number):Void {
        if (!_canLock) return;
        _capacity=capacity;
        _preparedValue=item!=null && item.value!=null && item.value.shot<capacity ? item.value : null;
    }

    public function fire(frame:Number):Void {
        _shot=frame;
        if (_canLock) {
            _heldOpen=_preparedValue!=null && _preparedValue.shot>=_capacity ? _preparedValue : null;
            _preparedValue=null;
        }
        if (_pulses!=null && (_pulses.length==0 || _pulses[_pulses.length-1]!=frame)) {
            if (_pulses.length==_curve.length) _pulses.shift();
            _pulses.push(frame);
        }
        showFire(frame);
    }

    public function showFire(frame:Number):Void {
        if (_heldOpen!=null && live()) {
            if (_heldOpen.shot<_capacity) {
                _heldOpen=null;
                clearMechanics();
                return;
            }
            if (_active && _shot!=frame) return;
            _parts.sampleReload=false;
            clearOffsets();
            if (_lockBolt) _bolt.x=-_travel;
            if (_lockPort) _port.x=-14;
            show(true);
            return;
        }
        if (_shot<0) return;
        if (live()) _parts.sampleReload=false;
        var age:Number=frame-_shot;
        if (age<0 || age>=(_kind=="bolt" || _parts.profile.manualBolt ? 13 : (_pump || _series!=null ? 7 : 3))
            || _rawArt || _parts.profile.reloadOnly || (_top && !_parts.profile.series)) {clearMechanics();return;}
        clearOffsets();
        if (_series!=null) {
            _series.cycle(age);
            _round.visible=false;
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
        if (_shouldering) {
            // At the end of a diagonal raise, allow a small translation of
            // the shoulder girdle before the two-link solver reaches its limit.
            var ax:Number=tx-u.tx;var ay:Number=ty-u.ty;
            var limit:Number=up+fore-(near ? 1 : 7.5);
            var sq:Number=ax*ax+ay*ay;
            if (limit>0 && sq>limit*limit) {
                var len:Number=Math.sqrt(sq);
                var drift:Number=Math.min(18,len-limit)/len;
                shiftLinks(u,f,w,ax*drift,ay*drift);
            }
        }
        if (!near && (_soft || !_dual)) {
            // d(elbow)/d(reach) diverges at straight extension. Approach the
            // last 7.5 local pixels continuously while keeping 2.5 in reserve.
            var dx:Number=tx-u.tx;var dy:Number=ty-u.ty;
            var distance:Number=Math.sqrt(dx*dx+dy*dy);
            var cap:Number=up+fore-(_soft ? 7.5 : 1.65);
            var extra:Number=distance-cap;
            if (extra>0 && cap>0) {
                var scale:Number=(cap+extra/(1+(_soft ? 0.2 : 0.75)*extra))/distance;
                tx=u.tx+dx*scale;ty=u.ty+dy*scale;
            }
        }
        // Keep the pure solve separate per arm. The soft target, blend,
        // wrist orientation and display matrices are still sampled every time.
        var s:Object=near ? _solution : _farSolution;
        var bend:Number=near && uy*vx<ux*vy ? -1 : 1;
        if (!(_solveFrame>=0 && s.valid && s.frame===_solveFrame &&
              s.sx===u.tx && s.sy===u.ty && s.tx===tx && s.ty===ty &&
              s.up===up && s.fore===fore && s.bend===bend &&
              u.tx!=0 && u.ty!=0 && tx!=0 && ty!=0)) {
            s.frame=-1;
            if (!GunPoseMath.solveTwoBone(s,u.tx,u.ty,tx,ty,up,fore,bend)) return false;
            if (_solveFrame>=0) {
                s.sx=u.tx;s.sy=u.ty;s.tx=tx;s.ty=ty;
                s.up=up;s.fore=fore;s.bend=bend;s.frame=_solveFrame;
            }
        }
        if (near && !_dual && !s.reachable) return false;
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
        // Near the shoulder a palm aimed radially inward places the wrist
        // on the elbow solver's inner circle. Curl under the handle before
        // the approach crosses that circle, keeping the palm on the part.
        if ((!_soft && _kind!="rocket" && _kind!="pod")
                || (_soft && _stance!=null && _stance.family=="shoulder")) {
            var hx:Number=cx-shoulder.tx; var hy:Number=cy-shoulder.ty;
            var radius:Number=Math.sqrt(hx*hx+hy*hy);
            if (radius<145) {
                var fold:Number=1-ease((radius-20)/125);
                pitch+=(_soft ? turn(Math.atan2(gun.b,gun.a)-1.20-pitch) : -1.20-pitch)*fold;
            }
        }
        if (_soft && _braceWeight>0 && _parts.grip==null) {
            var supportPitch:Number=Math.atan2(gun.b,gun.a)+_stance.brace.gripPitch*0.0174532925199433;
            pitch+=turn(supportPitch-pitch)*_braceWeight;
        }
        // Reach over a high latch without folding through the shoulder.
        if (!_soft && _series!=null && _parts.profile.latchPitch>0)
            pitch+=_parts.profile.latchPitch*ease((_series.transfer-0.57)/0.16);
        var grip:Number=34*Math.sqrt(hand.a*hand.a+hand.b*hand.b);
        reachArm(rows,false,cx-grip*Math.cos(pitch),cy-grip*Math.sin(pitch),pitch,_reach);
    }

    // A shot samples the original solved gun and trigger wrist first. Keep the
    // secondary grip through that sample. A confirmed receipt may then restore
    // the visible stock pose without another input, aim or recoil integration.
    public function support(rows:Array,frame:Number,preparing:Boolean,back:Number,pitch:Number):Void {
        if (!live() || (_dual && _stance==null)) return;
        _solveFrame=frame;
        _direct=false;
        _preparedAt=preparing ? frame : -1;
        _rawBack=back; _rawPitch=pitch;
        _parts.displayDx=_parts.displayDy=0;
        // The calibrated sight, projectile and visible stock use the same
        // solved gun. Legacy owners keep the original post-shot preview.
        _socket=_parts.outlet;
        _deployed=1;
        if (_stance!=null && _stance.rollRad!=undefined)
            _stance.carryAngle=carryAngle(frame,preparing);
        if (_stance!=null && _parts.profile.nativeBore) {
            // Multi-barrel and scripted shots retain the exact native launch
            // transform. The deployed RShG has one registered, stable socket.
            _socket=null;
            if (_stance.deployed) {
                var tip:MovieClip=_skin.枪口位置;
                var pin:Object=_parts.profile.idleMarker;
                var pose:Number=_skin._currentframe;
                if (pose>4 && pin!=null && tip!=null && tip._parent===_skin
                        && _skin.枪口位置0==null && _skin.枪口位置1==null
                        && Math.abs(tip._x-pin.x)<0.06 && Math.abs(tip._y-pin.y)<0.06) {
                    _socket=pin;
                    _deployed=ease((pose-4)/8);
                } else _deployed=0;
            }
            if (_socket==null) {
                _preparedAt=-1;
                if (_deployed>0) display(rows,frame);
                return;
            }
        }
        if (_stance!=null && preparing) {
            if (_socket!=null) {
                var gun:Matrix=rows[_id.gun];
                if (_axis==null) {_axis={};_shown=new Matrix();}
                _axis.a=gun.a;_axis.b=gun.b;_axis.c=gun.c;_axis.d=gun.d;
                _direct=true;
                display(rows,frame);
                return;
            }
            displacement(rows,frame,true);
            if (!_dual && _parts.grip!=null) {
                _targetX=_parts.grip.x+_parts.displayDx;_targetY=_parts.grip.y+_parts.displayDy;
                _reach=1;_soft=true;contact(rows);_soft=false;
            }
            return;
        }
        if (_parts.outlet!=null) _preparedAt=-1;
        if ((_belt || _pump) && preparing && _parts.outlet==null) {
            displacement(rows,frame,true);
            return;
        }
        display(rows,frame);
    }

    /** Display correction is expressed in skin coordinates, independent of
     * facing, zoom and camera. Only the transient flash and ejector use it. */
    public function projectEffect(raw:Matrix,view:Matrix):Void {
        if (!live()) return;
        _parts.displayDx=_parts.displayDy=0;
        var tip:Object=_parts.outlet!=null ? _parts.outlet : _anchor.muzzle.visualTip;
        if (view==null || tip==null) return;
        var m:Matrix=_toGun;
        var gx:Number=m.a*tip.x+m.c*tip.y+m.tx;
        var gy:Number=m.b*tip.x+m.d*tip.y+m.ty;
        var dx:Number=view.tx-raw.tx+(view.a-raw.a)*gx+(view.c-raw.c)*gy;
        var dy:Number=view.ty-raw.ty+(view.b-raw.b)*gx+(view.d-raw.d)*gy;
        var a:Number=raw.a*m.a+raw.c*m.b;var b:Number=raw.b*m.a+raw.d*m.b;
        var c:Number=raw.a*m.c+raw.c*m.d;var d:Number=raw.b*m.c+raw.d*m.d;
        var det:Number=a*d-b*c;
        if (Math.abs(det)>0.00001) {
            _parts.displayDx=(dx*d-dy*c)/det;
            _parts.displayDy=(dy*a-dx*b)/det;
        }
    }

    /**
     * For a calibrated outlet, keep the final displayed point fixed during
     * the shot sample. Only rotate the basis back to the admitted aim. The
     * marker itself is never changed and native timelines own their bore.
     */
    public function stageBore(raw:Matrix,view:Matrix,returning:Boolean):Void {
        if (!live() || (!_direct && !returning)) return;
        var tip:Object=_parts.outlet!=null ? _parts.outlet : _socket;
        if (tip==null) {
            if (returning) projectEffect(raw,view);
            return;
        }
        _parts.displayDx=_parts.displayDy=0;
        if (_direct) {
            _shown.a=view.a;_shown.b=view.b;_shown.c=view.c;_shown.d=view.d;
            _shown.tx=view.tx;_shown.ty=view.ty;
            raw.a=_axis.a;raw.b=_axis.b;raw.c=_axis.c;raw.d=_axis.d;
        }
        var m:Matrix=_toGun;
        var x:Number=m.a*tip.x+m.c*tip.y+m.tx;
        var y:Number=m.b*tip.x+m.d*tip.y+m.ty;
        raw.tx=view.tx+(view.a-raw.a)*x+(view.c-raw.c)*y;
        raw.ty=view.ty+(view.b-raw.b)*x+(view.d-raw.d)*y;
    }

    public function releaseSample():Void {
        _direct=false;
        _preparedValue=null;
        _preparedAt=-1;
    }

    public function afterFire(rows:Array,frame:Number):Boolean {
        if ((_stance==null && (_dual || !(_belt || _pump))) || _preparedAt!=frame || !live()) return false;
        _preparedAt=-1;
        _parts.displayDx=_parts.displayDy=0;
        if (_direct) {
            var gun:Matrix=rows[_id.gun];
            gun.a=_shown.a;gun.b=_shown.b;gun.c=_shown.c;gun.d=_shown.d;
            gun.tx=_shown.tx;gun.ty=_shown.ty;
            return true;
        }
        return display(rows,frame);
    }

    // Keep just the last 16 frame stamps. A stamped envelope is independent
    // of how often the game asks for a pose in one tick and of pellet count.
    private function beltLoad(frame:Number):Number {
        var load:Number=0;
        var stamps:Array=_pulses;
        for (var i:Number=stamps.length-1;i>=0;i--) {
            var age:Number=frame-stamps[i];
            if (age>=_curve.length) break;
            if (age>0) load+=_curve[age];
        }
        return load/(1+(_stance==null ? 0.19 : _stance.decay)*load);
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
    private function stock(rows:Array,travel:Number,delta:Number,preview:Boolean,lift:Number):Boolean {
        var gun:Matrix=rows[_id.gun];
        var primary:Boolean=!_dual || _id.first;
        var shoulder:Matrix=rows[primary ? _id.nearUpper : _id.farUpper];
        var wrist:Matrix=rows[primary ? _id.nearHand : _id.farHand];
        var far:Matrix=rows[_id.farHand];
        var px:Number=shoulder.tx;var py:Number=shoulder.ty;
        var c:Number=Math.cos(delta);var s:Number=Math.sin(delta);
        var x:Number=travel*(gun.a*c-gun.b*s)-lift*(gun.b*c+gun.a*s);
        var y:Number=travel*(gun.b*c+gun.a*s)+lift*(gun.a*c-gun.b*s);
        // A forward attachment can sit much farther out than the authored
        // palm. Bring the stock inward only by the unreachable remainder.
        // Include the elbow's soft zone, so the hand never stops short of a
        // valid grip. On pumps use the forward stop, not the moving stroke.
        var hold:Object=_parts.grip;
        if (!_dual && _stance!=null && hold!=null) {
            var g:Matrix=_toGun;
            var fx:Number=g.a*hold.x+g.c*hold.y+g.tx;
            var fy:Number=g.b*hold.x+g.d*hold.y+g.ty;
            var cx:Number=gun.a*fx+gun.c*fy+gun.tx-px;
            var cy:Number=gun.b*fx+gun.d*fy+gun.ty-py;
            var socket:Matrix=rows[_id.farUpper];
            var fore:Matrix=rows[_id.farFore];
            var rx:Number=px+c*cx-s*cy+x-socket.tx;
            var ry:Number=py+s*cx+c*cy+y-socket.ty;
            var ux0:Number=fore.tx-socket.tx;var uy0:Number=fore.ty-socket.ty;
            var vx0:Number=far.tx-fore.tx;var vy0:Number=far.ty-fore.ty;
            var armReach:Number=Math.sqrt(ux0*ux0+uy0*uy0)+Math.sqrt(vx0*vx0+vy0*vy0)
                +34*Math.sqrt(far.a*far.a+far.b*far.b)-9;
            var distance:Number=Math.sqrt(rx*rx+ry*ry);
            if (distance>armReach && armReach>0) {
                var excess:Number=1-armReach/distance;
                x-=rx*excess;y-=ry*excess;
            }
        }
        var a:Object=_trigger;var b:Object=_brace;
        joint(a,shoulder,rows[primary ? _id.nearFore : _id.farFore],wrist,px,py,c,s,x,y);
        var independent:Boolean=_dual || (_stance!=null && (_stance.grip!=null || _parts.grip!=null));
        var dx:Number=0;var dy:Number=0;
        if (independent) {
            var ux:Number=a.wx-px;var uy:Number=a.wy-py;
            var length2:Number=ux*ux+uy*uy;
            var reach:Number=a.upper+a.lower-0.65;
            if (length2>reach*reach) {
                var gain:Number=reach/Math.sqrt(length2)-1;
                dx=ux*gain;dy=uy*gain;
            }
        } else {
            joint(b,rows[_id.farUpper],rows[_id.farFore],far,px,py,c,s,x,y);
            if (!GunPoseMath.fitSharedGrip(_fit,a,b)) return false;
            dx=_fit.dx;dy=_fit.dy;
        }
        if (preview) {
            // Project only a local visual offset for the muzzle flash. No
            // writes to the gun, trigger hand, shot basis or live markers.
            var tip:Object=_parts.outlet!=null ? _parts.outlet : _anchor.muzzle.visualTip;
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
        if (!reachArm(rows,primary,a.wx+dx,a.wy+dy,Math.atan2(wrist.b,wrist.a)+delta,1)) return false;
        if (primary) GunPoseMath.writeDelta(wrist,wrist,wrist.tx,wrist.ty,wrist.tx,wrist.ty,delta);
        if (!independent) reachArm(rows,false,b.wx+dx,b.wy+dy,Math.atan2(far.b,far.a)+delta,1);
        return GunPoseMath.writeDelta(gun,gun,px,py,px+x+dx,py+y+dy,delta);
    }

    // Only the un-aimed carry pose may roll. Return immediately to the authored
    // axis before sampling, then settle the stock gradually after the shot.
    private function carryAngle(frame:Number,preparing:Boolean):Number {
        var man:MovieClip=_skin._parent._parent._parent;
        if (man==null || man._parent==null) return 0;
        var actor:MovieClip=man._parent;
        var session:Object=actor.__tacticalAimSession;
        var profile:Object=_parts.profile;
        var tip:MovieClip=_skin.枪口位置;
        var pin:Object=profile.nativeBore ? profile.pivotCheck : _parts.outlet;
        if (preparing || actor.man!==man || actor.长枪_引用!==_skin
                || actor.状态!="长枪站立" || actor.动作A || actor.动作B || actor.主手射击中
                || actor.副武器射击中 || actor.__borrowedLongGunShot!=null || man.__gunAimBasis==null
                || man.__gunAimBasis.plan!=null
                || (session!=null && (session.manualValid || session.mouseFacing || session.scope!=null
                    || session.trigger || session.secondary))
                || (_shot>=0 && frame-_shot<_curve.length)
                || (profile.nativeBore && (_skin._totalframes!=1 || !profile.childClock
                    || _skin.动画==null || _skin.动画._currentframe!=profile.idleFrame))
                || _skin._currentframe!=profile.idleFrame || pin==null || tip==null
                || tip._parent!==_skin || tip!==_parts.pin || _skin.枪口位置0!=null || _skin.枪口位置1!=null
                || !(Math.abs(tip._x-pin.x)<0.06 && Math.abs(tip._y-pin.y)<0.06)) {
            _stance.aimFrame=frame;
            return 0;
        }
        return _stance.rollRad*(_stance.aimFrame==undefined ? 1 : ease((frame-_stance.aimFrame)/10));
    }

    // Rotate around the current outlet without claiming a native firing socket.
    // Both hands follow the final display matrix in display().
    private function rollStock(gun:Matrix):Boolean {
        var m:Matrix=_toGun;
        var tip:MovieClip=_skin.枪口位置;
        var x:Number=m.a*tip._x+m.c*tip._y+m.tx;
        var y:Number=m.b*tip._x+m.d*tip._y+m.ty;
        var px:Number=gun.a*x+gun.c*y+gun.tx;
        var py:Number=gun.b*x+gun.d*y+gun.ty;
        return GunPoseMath.writeDelta(gun,gun,px,py,px,py,_stance.carryAngle);
    }

    private function displacement(rows:Array,frame:Number,preview:Boolean):Boolean {
        if (_stance!=null) {
            if (_parts.profile.nativeBore && _socket==null) {
                if (!preview && _stance.carryAngle) return rollStock(rows[_id.gun]);
                return false;
            }
            var loadNow:Number=_pulses.length==0 ? 0 : beltLoad(frame);
            var back:Number=_rawBack-_stance.rest-_stance.travel*loadNow;
            var lift:Number=_stance.lift;
            var rot:Number=(_stance.climb*loadNow-_rawPitch)*0.0174532925199433;
            var moved:Boolean=false;
            if (back!=0 || lift!=0 || rot!=0 || (!_dual && _parts.grip!=null))
                moved=stock(rows,back*_deployed,rot*_deployed,preview,lift*_deployed);
            if (!preview && _stance.carryAngle && _socket!=null)
                return rollStock(rows[_id.gun]) || moved;
            return moved;
        }
        if (_pump) return stock(rows,-32,0,preview,0);
        if (_belt && _pulses.length>0 && frame-_pulses[_pulses.length-1]<16) {
            var load:Number=beltLoad(frame);
            return stock(rows,_rawBack-3.8*load,(-0.54*load-_rawPitch)*0.0174532925199433,preview,0);
        }
        return false;
    }

    // The forward palm stays on the handguard. Only the trigger hand can
    // lift a manual bolt or rotate a lever, always on the same mechanical
    // phases as the cut artwork. A new aim request owns its full raw solve.
    private function workAction(rows:Array,age:Number):Void {
        var amount:Number;
        var x:Number;var y:Number;
        var lever:Boolean=_kind=="lever";
        if (lever) {
            if (age>=7 || _handle.clip==null) return;
            amount=stroke(age,0,3,7);
            var a:Number=-_travel*amount*0.0174532925199433;
            var dx:Number=_anchor.chargingHandle.x-_handle.ox;
            var dy:Number=_anchor.chargingHandle.y-_handle.oy;
            x=_handle.ox+Math.cos(a)*dx-Math.sin(a)*dy;
            y=_handle.oy+Math.sin(a)*dx+Math.cos(a)*dy;
        } else {
            amount=ease(age/3)*(1-ease((age-8)/5));
            x=_anchor.chargingHandle.x-_travel*stroke(age,2,5,9);
            y=_anchor.chargingHandle.y-3*stroke(age,1,3,10);
        }
        if (!(amount>0)) return;
        triggerContact(rows,x,y,amount,lever ? 0.12 : -0.32);
    }

    private function triggerContact(rows:Array,x:Number,y:Number,amount:Number,pitch:Number):Void {
        var gun:Matrix=rows[_id.gun];var m:Matrix=_toGun;
        var vx:Number=m.a*x+m.c*y+m.tx;
        var vy:Number=m.b*x+m.d*y+m.ty;
        var u:Matrix=rows[_id.nearUpper];var f:Matrix=rows[_id.nearFore];var w:Matrix=rows[_id.nearHand];
        var kx:Number=gun.a*vx+gun.c*vy+gun.tx-u.tx;
        var ky:Number=gun.b*vx+gun.d*vy+gun.ty-u.ty;
        var hinge:Number=ease((85-Math.sqrt(kx*kx+ky*ky))/60);
        var angle:Number=Math.atan2(gun.b,gun.a)+pitch-0.85*hinge;
        var span:Number=34*Math.sqrt(w.a*w.a+w.b*w.b);
        kx-=span*Math.cos(angle);ky-=span*Math.sin(angle);
        var spanNow:Number=Math.sqrt(kx*kx+ky*ky);
        var upperX:Number=f.tx-u.tx;var upperY:Number=f.ty-u.ty;
        var lowerX:Number=w.tx-f.tx;var lowerY:Number=w.ty-f.ty;
        var bound:Number=Math.sqrt(upperX*upperX+upperY*upperY)+Math.sqrt(lowerX*lowerX+lowerY*lowerY)-3;
        if (spanNow>bound && bound>0) {
            kx*=bound/spanNow;ky*=bound/spanNow;
        }
        var turnBy:Number=turn(angle-Math.atan2(w.b,w.a));
        if (reachArm(rows,true,u.tx+kx,u.ty+ky,angle,amount))
            GunPoseMath.writeDelta(w,w,w.tx,w.ty,w.tx,w.ty,turnBy*amount);
    }

    // The keyboard animation and projectile use different nominal angles.
    // Cache the authored skin axis independently of the mutable muzzle pin.
    public function setBoreCorrection(bind:Matrix,delta:Number):Void {
        if (_stance==null || _stance.family!="shoulder" || _parts.profile.nativeBore) return;
        if (_restBore==undefined) {
            var m:Matrix=_toGun;
            _restBore=Math.atan2(bind.b*m.a+bind.d*m.b,bind.a*m.a+bind.c*m.b);
        }
        _boreTurn=delta-_restBore;
    }

    private static function shiftLinks(u:Matrix,f:Matrix,w:Matrix,x:Number,y:Number):Void {
        u.tx+=x;u.ty+=y;f.tx+=x;f.ty+=y;w.tx+=x;w.ty+=y;
    }

    // Rotate the grip and tube together, then subtract the axial displacement
    // of the outlet. Algebraically one rotation about the live outlet. Keep
    // the firing transaction, marker, tactical projection and recoil intact.
    private function alignShoulder(rows:Array):Void {
        var d:Number=_boreTurn;
        if (!(Math.abs(d)<0.4) || _socket==null) return;
        var g:Matrix=rows[_id.gun];var m:Matrix=_toGun;
        var x:Number=m.a*_socket.x+m.c*_socket.y+m.tx;
        var y:Number=m.b*_socket.x+m.d*_socket.y+m.ty;
        var px:Number=g.a*x+g.c*y+g.tx;var py:Number=g.b*x+g.d*y+g.ty;
        if (_stance.trigger==null) {
            var wrist:Matrix=rows[_id.nearHand];
            var dx:Number=wrist.tx-px;var dy:Number=wrist.ty-py;
            var c:Number=Math.cos(d);var s:Number=Math.sin(d);
            if (!reachArm(rows,true,px+c*dx-s*dy,py+s*dx+c*dy,0,1)) return;
            GunPoseMath.writeDelta(wrist,wrist,wrist.tx,wrist.ty,wrist.tx,wrist.ty,d);
        }
        GunPoseMath.writeDelta(g,g,px,py,px,py,d);
        if (_direct) {
            // stageBore keeps the zero-recoil basis at exactly the same end.
            var co:Number=Math.cos(d);var si:Number=Math.sin(d);
            var a:Number=_axis.a;var b:Number=_axis.b;
            var h:Number=_axis.c;var j:Number=_axis.d;
            _axis.a=co*a-si*b;_axis.b=si*a+co*b;
            _axis.c=co*h-si*j;_axis.d=si*h+co*j;
        }
    }

    // The torso, head and shoulder sockets share the belt pivot. The hands
    // are solved afterwards from the two original contact points. Ease back
    // towards the authored reach near the steep limits of tactical aim.
    private function braceShoulder(rows:Array,fit:Object):Void {
        var gun:Matrix=rows[_id.gun];
        var weight:Number=1-ease((Math.abs(Math.atan2(gun.b,gun.a))-0.16)/0.51);
        _braceWeight=weight;
        if (!(weight>0)) return;
        var waist:Matrix=rows[_id.pelvis];var body:Matrix=rows[_id.body];
        var head:Matrix=rows[_id.head];
        var px:Number=waist.tx;var py:Number=waist.ty;
        var drop:Number=weight*fit.drop;
        var lean:Number=weight*fit.lean*0.0174532925199433;
        var c:Number=Math.cos(lean);var s:Number=Math.sin(lean);
        GunPoseMath.writeDelta(body,body,px,py,px,py+drop,lean);
        var blade:Matrix=rows[_id.backBlade];
        if (blade!=null) GunPoseMath.writeDelta(blade,blade,px,py,px,py+drop,lean);
        var x:Number=head.tx-px;var y:Number=head.ty-py;
        GunPoseMath.writeDelta(head,head,head.tx,head.ty,px+c*x-s*y,
            py+s*x+c*y-weight*fit.headLift,weight*fit.headPitch*0.0174532925199433);
        var u:Matrix=rows[_id.nearUpper];x=u.tx-px;y=u.ty-py;
        shiftLinks(u,rows[_id.nearFore],rows[_id.nearHand],(c-1)*x-s*y,
                   s*x+(c-1)*y+drop+weight*fit.nearDrop);
        u=rows[_id.farUpper];x=u.tx-px;y=u.ty-py;
        shiftLinks(u,rows[_id.farFore],rows[_id.farHand],(c-1)*x-s*y,s*x+(c-1)*y+drop);
    }

    // Stock points are authored in skin coordinates. The gun and outlet are
    // already solved. Fit the upper arm under the receiver without changing
    // its length, the aiming basis, or the native timeline.
    private function shoulderSeat(rows:Array,seat:Object):Void {
        var tip:MovieClip=_skin.枪口位置;
        if (tip==null || tip!==_parts.pin || tip._parent!==_skin ||
            _skin.枪口位置0!=null || _skin.枪口位置1!=null) return;
        var profile:Object=_parts.profile;
        if (_rawArt) {
            var pin:Object=profile.nativeBore ? profile.pivotCheck : _parts.outlet;
            if (pin==null || !(Math.abs(tip._x-pin.x)<0.06 && Math.abs(tip._y-pin.y)<0.06)
                    || _skin._currentframe!=profile.idleFrame
                    || (profile.childClock && (_skin.动画==null || _skin.动画._currentframe!=profile.idleFrame))) return;
        }
        var x:Number=seat.x;var y:Number=seat.y;
        var low:Number=0;
        if (seat.carry!=null && _stance.carryAngle && _stance.rollRad) {
            low=_stance.carryAngle/_stance.rollRad;
            x+=(seat.carry.x-x)*low;
            y+=(seat.carry.y-y)*low;
        }
        var lx:Number=_toGun.a*x+_toGun.c*y+_toGun.tx;
        var ly:Number=_toGun.b*x+_toGun.d*y+_toGun.ty;
        var g:Matrix=rows[_id.gun];
        var u:Matrix=rows[_id.nearUpper];var f:Matrix=rows[_id.nearFore];var w:Matrix=rows[_id.nearHand];
        var dx:Number=g.tx+g.a*lx+g.c*ly-u.tx;
        var dy:Number=g.ty+g.b*lx+g.d*ly-u.ty;
        var d2:Number=dx*dx+dy*dy;
        if (!isFinite(d2)) return;
        // A moving sight or a tucked cursor plan cannot pull the shoulder
        // arbitrarily far from its socket. Allow the stock to slide instead.
        if (d2>1600) {
            var scale:Number=40/Math.sqrt(d2);
            dx*=scale;dy*=scale;
        }
        var wx:Number=w.tx;var wy:Number=w.ty;
        u.tx+=dx;u.ty+=dy;f.tx+=dx;f.ty+=dy;w.tx+=dx;w.ty+=dy;
        // The ordinary trigger pose is solved immediately afterwards. An
        // unmodified grip keeps its exact wrist, including partial recoil.
        if (_stance.trigger==null && !reachArm(rows,true,wx,wy,0,1)) {
            u.tx-=dx;u.ty-=dy;f.tx-=dx;f.ty-=dy;w.tx=wx;w.ty=wy;
            return;
        }
        if (seat.headLift>0 && seat.headLift<=12) rows[_id.head].ty-=seat.headLift*(1-low);
    }

    private function display(rows:Array,frame:Number):Boolean {
        var moved:Boolean=displacement(rows,frame,false);
        var grip:Object=_parts.grip;
        if (_dual) return moved;
        _braceWeight=0;
        _shouldering=_stance!=null && _stance.family=="shoulder" && !_parts.profile.nativeBore && _socket!=null;
        if (_shouldering) {
            alignShoulder(rows);
            if (_stance.brace!=null) braceShoulder(rows,_stance.brace);
        }
        if (_stance!=null && _stance.stock!=null) shoulderSeat(rows,_stance.stock);
        if (_stance!=null && _stance.trigger!=null) {
            var pitch:Number=-0.08;
            if (_braceWeight>0) pitch+=(_stance.brace.triggerPitch*0.0174532925199433-pitch)*_braceWeight;
            triggerContact(rows,_stance.trigger.x,_stance.trigger.y,_deployed,pitch);
        }
        if (_manual && _shot>=0 && frame-_shot<13) {
            workAction(rows,frame-_shot);
            moved=true;
        }
        if (grip==null && _stance!=null && _kind!="pump") grip=_stance.grip;
        if (_kind=="pump" && _parts.pump!=null) {
            _targetX=_stance.heel-_travel*(_shot<0 ? 0 : stroke(frame-_shot,0,3,7));
            _targetY=_slideGrip.oy;
        } else if (_pump) {
            // Keep the single pistol-slot shotgun shouldered BETWEEN shots.
            // At frame 3 the hand is at the rear stop, then rides the return.
            var phase:Number=_shot<0 ? 0 : stroke(frame-_shot,0,3,7);
            _targetX=_anchor.chargingHandle.x-31-_anchor.chargingHandle.pullTravelPx*phase;
            _targetY=_anchor.chargingHandle.y;
        } else {
            if (grip==null) {_shouldering=false;return moved;}
            _targetX=grip.x;_targetY=grip.y;
        }
        if ((_pump || _kind=="pump") && grip!=null) {
            var action:Number=_shot<0 ? 0 : stroke(frame-_shot,0,3,7);
            _targetX=grip.x-_travel*action;_targetY=grip.y;
        }
        _reach=_deployed;_soft=true;
        contact(rows);
        _soft=false;_shouldering=false;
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
    private var _park:Boolean;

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
        _pouch=t>=0.18 && t<0.78;
    }

    // Place the inactive piece low with its muzzle forward. A near-vertical
    // sling would sweep a shotgun barrel through the knee. Follow the spare
    // with a released hand, leaving the *gun* parked until the hand returns.
    private function twoHandLoad(rows:Array,t:Number):Void {
        var waist:Matrix=rows[_id.pelvis];
        if (waist==null || _id.other==undefined) return;
        var near:Boolean=_id.first;
        _park=t>=0.205 && t<0.83;
        var busy:Number=ease(t/0.345)*(1-ease((t-0.675)/0.325));
        var parked:Matrix=rows[_id.other];
        var gun:Matrix=rows[_id.gun];
        // Grip the top of a heavy replacement where the latch meets the feed.
        // This also keeps the carrier clear when the box is lifted at speed.
        if (_kind=="rotary") _targetY-=27*busy;
        else if (_kind=="drum") _targetY-=6*busy;
        var staff:Matrix=rows[near ? _id.farUpper : _id.nearUpper];
        var lean:Number=_top ? 0.055 : -0.105;
        var gx:Number=waist.tx+(near ? 114 : 128);
        var gy:Number=waist.ty-(_top ? 43 : (_pump ? 75 : 98));
        // Move the working gun to the helper's reachable side of the belt.
        // Keeping it at the guard anchor leaves long magazines beyond the wrist.
        var m:Matrix=_toGun;
        var sx:Number=m.a*_targetX+m.c*_targetY+m.tx;
        var sy:Number=m.b*_targetX+m.d*_targetY+m.ty;
        var rot:Number=lean-Math.atan2(gun.b,gun.a);
        var fx:Number=gun.a*sx+gun.c*sy;
        var fy:Number=gun.b*sx+gun.d*sy;
        var qx:Number=gx+fx*Math.cos(rot)-fy*Math.sin(rot)-staff.tx;
        var qy:Number=gy+fy*Math.cos(rot)+fx*Math.sin(rot)-staff.ty;
        var radius:Number=Math.sqrt(qx*qx+qy*qy);
        var maxReach:Number=near ? 163 : 177;
        if (radius>maxReach) {
            var pull:Number=1-maxReach/radius;
            gx-=qx*pull;
            var baseY:Number=gy;
            gy=Math.max(waist.ty-114,gy-qy*pull);
            // Once the carrier runs into its own shoulder, slide inward
            // instead of lifting the receiver through the shoulder.
            var ey:Number=qy+gy-baseY;
            var ex:Number=qx*(1-pull);
            var fit:Number=maxReach+3;
            if (ex>0 && ex*ex+ey*ey>fit*fit)
                gx-=Math.min(32,ex-Math.sqrt(Math.max(0,fit*fit-ey*ey)));
        }
        hold(rows,!near,parked,waist.tx+(near ? 76 : 31),waist.ty-34,0.60,busy);
        hold(rows,near,gun,gx,gy,lean,busy);
        var handoff:Number=ease((t-0.135)/0.23)*(1-ease((t-0.615)/0.235));
        if (!(handoff>0)) return;
        var tx:Number=gun.a*sx+gun.c*sy+gun.tx;
        var ty:Number=gun.b*sx+gun.d*sy+gun.ty;
        var w:Matrix=rows[near ? _id.farHand : _id.nearHand];
        var u:Matrix=rows[near ? _id.farUpper : _id.nearUpper];
        var dx:Number=tx-u.tx;
        var dy:Number=ty-u.ty;
        var r:Number=Math.atan2(dy,Math.max(24,dx))-0.19;
        var close:Number=Math.sqrt(dx*dx+dy*dy);
        if (close<100) r+=(-1.12-r)*ease((100-close)/73);
        var span:Number=34*Math.sqrt(w.a*w.a+w.b*w.b);
        var da:Number=turn(r-Math.atan2(w.b,w.a));
        // Keep the elbow on its side of the body as the thumb crosses
        // behind the top-feed window. The wrist cannot fold onto the shoulder.
        var wx:Number=tx-span*Math.cos(r);
        var wy:Number=ty-span*Math.sin(r);
        if (reachArm(rows,!near,wx,wy,r,handoff) && !near)
            GunPoseMath.writeDelta(w,w,w.tx,w.ty,w.tx,w.ty,da*handoff);
    }

    /** A parked gun is carried by the belt, independently of the hand.
     * Project from the accepted actor pose, including the entrance blend. */
    public function braced():Boolean {
        return _park && live();
    }

    public function alignBelt(rows:Array,parked:Boolean):Void {
        if (!live()) return;
        if (!parked) {
            if (_parts.holster!=null) _parts.holster._visible=false;
            if (!_pouch) return;
        }
        var waist:Matrix=rows[_id.pelvis];
        var gun:Matrix=rows[_id.gun];
        if (waist==null || gun==null) return;
        if (parked) {
            var cup:MovieClip=_parts.holster;
            if (cup==null) return;
            rackPoint(gun,waist.tx+(_id.first ? 34 : 79),waist.ty-30);
            cup._x=_dockX;cup._y=_dockY;cup._rotation=_dockAngle+10;
            cup._visible=true;
            if (_root._agentHarnessActive && cup._visible===true) {
                var frame:Number=Number(_root.帧计时器.当前帧数);
                if (_parts.cupAt!=frame) {
                    _parts.cupAt=frame;
                    _parts.cupFrames=(_parts.cupFrames|0)+1;
                }
            }
            return;
        }
        rackPoint(gun,waist.tx+(_id.first ? 27 : 56),waist.ty-3);
        if (_reloadT>=_takeAt && _reloadT<0.65) {
            var join:Number=1-ease((_reloadT-0.612)/0.038);
            _mag.x=(_dockX-_mag.ox)*join;
            _mag.y=(_dockY-_mag.oy)*join;
            _mag.angle=_dockAngle*join;
        }
    }

    private function magazine(rows:Array,t:Number):Void {
        var gate:Number=_feedCover ? 0.335 : (_top ? 0.32 : (_ak ? 0.30 : 0.245));
        _releaseAt=gate;
        _takeAt=_feedCover ? 0.445 : (_dual && _slide ? 0.325 : 0.405);
        var beginDraw:Number=_feedCover ? 0.225 : (_hinged ? 0.19 : 0.145);
        var draw:Number=ease((t-beginDraw)/(gate-beginDraw));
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
        if (_rear) {_outX=-10;_outY=20;_outAngle=8;}
        _mag.visible=t<gate || t>=_takeAt;
        // Inspecting an interpolated pose has no side effects. Birth is
        // deferred until the owner accepts and writes all display matrices.
        var empty:Number=ease((t-gate)/(_takeAt-gate));
        var toSpare:Number=t<gate ? 0 : empty;
        var loose:Number=1-enter;
        var inX:Number=_top ? -35 : (_ak ? -41 : (_belt ? -27 : (_slide ? -44 : -34)));
        var inY:Number=_top ? -46 : (_ak ? 61 : (_belt ? 48 : (_slide ? 51 : 63)));
        var inAngle:Number=_top ? -13 : (_ak ? -24 : (_belt ? 6 : 16));
        if (_dual && !_slide && !_top) inY=39;
        if (_kind=="up") {inX=-16;inY=-57;inAngle=-6;}
        if (_kind=="top" && _anchor.magazine.insertDirDeg==180) {inX=51;inY=-9;inAngle=3;}
        if (_kind=="drum") {inX=18;inY=71;inAngle=12;}
        if (_rear) {inX=-22;inY=49;inAngle=-7;}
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
        if (_rear) _mag.x-=20*curve;
        else if (_dual && !_slide && !_top) _mag.x-=12*curve;
        if (_kind=="up") _mag.x-=28*curve;
        if (_hinged) {
            // The P50's top receiver is hinged at the front. Draw and seat
            // along one path without curling the nose back into the latch.
            _outX=-52;_outY=-32;_outAngle=12;
            var liftOut:Number=t<gate ? draw : loose;
            _mag.x=_outX*liftOut;_mag.y=_outY*liftOut;_mag.angle=_outAngle*liftOut;
            _lid.angle=_parts.profile.coverAngle*(ease((t-0.02)/0.155)-ease((t-0.694)/0.12));
        }
        if (_dual && _slide) dualDock(rows,t);
        follow(_mag,target.x,target.y);
        if (_column>0) {
            var stem:Number=0.38*Math.min(_column,Math.sqrt(_mag.x*_mag.x+_mag.y*_mag.y));
            _targetX+=Math.cos(direction)*stem;_targetY+=Math.sin(direction)*stem;
        }
        if (_kind=="belt" || _kind=="rotary") {
            var open:Number=ease((t-0.055)/0.145)-ease((t-0.713)/0.091);
            _lid.angle=_parts.profile.coverAngle*open;
            _links.x=_mag.x;
            _links.y=_mag.y+14*open-5*stroke(t,0.595,0.665,0.72);
            _links.angle=_mag.angle+12*stroke(t,0.585,0.655,0.715);
            _links.visible=_mag.visible;
            if (_parts.cover!=null) {
                var lidBlend:Number=1-ease((t-0.17)/0.15)+ease((t-0.575)/0.137);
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
        var late:Boolean=_feedCover || _hinged;
        var pull:Number=late ? stroke(t,0.865,0.92,0.974) : stroke(t,0.76,0.85,0.91);
        // Keep a chambered round. Hold an empty slide back through seating.
        var releaseStop:Boolean=_empty && (_emptyAction=="release" || _heldOpen!=null);
        if (!_empty || _emptyAction=="none") pull=0;
        else if (releaseStop) pull=1-ease((t-0.69)/0.08);
        if (_kind=="bolt") _bolt.angle=-16*pull;
        _bolt.x=releaseStop && !_lockBolt ? 0 : -_travel*pull;
        _port.x=releaseStop && !_lockPort ? 0 : -14*pull;
        var grab:Number=late ? ease((t-(_belt ? 0.82 : 0.805))/0.085) : ease((t-0.660)/0.137);
        if (_hinged) {
            var holdLid:Number=1-ease((t-0.164)/0.12)+ease((t-0.645)/0.055);
            var ax:Number=_targetX;var ay:Number=_targetY;
            follow(_lid,_lid.ox-52,_lid.oy);
            _targetX=ax+(_targetX-ax)*holdLid;
            _targetY=ay+(_targetY-ay)*holdLid;
            followBolt();
        }
        if (!_empty || _emptyAction!="pull" || releaseStop) grab=0;
        _targetX+=(_anchor.chargingHandle.x+_bolt.x-_targetX)*grab;
        _targetY+=(_anchor.chargingHandle.y-_targetY)*grab;
        var release:Number=late ? (_empty ? 0.90 : 0.82) : (!_empty || _emptyAction!="pull" ? 0.71 : 0.87);
        _reach=ease(t/(late ? 0.13 : 0.22))*(1-ease((t-release)/(1-release)));
    }

    private function followBolt():Void {
        var a:Number=_lid.angle*0.0174532925199433;
        var x:Number=_bolt.ox-_lid.ox+_bolt.x;
        var y:Number=_bolt.oy-_lid.oy;
        _bolt.x=_lid.ox-_bolt.ox+Math.cos(a)*x-Math.sin(a)*y;
        _bolt.y=_lid.oy-_bolt.oy+Math.sin(a)*x+Math.cos(a)*y;
        _bolt.angle=_lid.angle;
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

    // Tube-authority rifles with a captive box accept loose rounds through
    // the receiver. The inventory gate remains on the original timeline.
    private function portLoad():Void {
        var x:Number=_anchor.ejectionPort.x-_round.ox;
        var y:Number=_anchor.ejectionPort.y-_round.oy;
        _round.x+=x;_round.y+=y;
        _targetX+=x;_targetY+=y;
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

    // A front-loaded round can be farther out than a fully extended arm.
    // Bring the receiver back with its trigger wrist. Keep this local to
    // the authored reload sample, never move the marker or the launch pose.
    private function carryLoad(rows:Array,weight:Number):Void {
        var gun:Matrix=rows[_id.gun];
        var x:Number=_toGun.tx+_toGun.a*_targetX+_toGun.c*_targetY;
        var y:Number=_toGun.ty+_toGun.b*_targetX+_toGun.d*_targetY;
        var cx:Number=gun.tx+gun.a*x+gun.c*y;
        var cy:Number=gun.ty+gun.b*x+gun.d*y;
        var u:Matrix=rows[_id.farUpper];
        var f:Matrix=rows[_id.farFore];
        var w:Matrix=rows[_id.farHand];
        var dx:Number=cx-u.tx;var dy:Number=cy-u.ty;
        var d:Number=Math.sqrt(dx*dx+dy*dy);
        var ax:Number=f.tx-u.tx;var ay:Number=f.ty-u.ty;
        var bx:Number=w.tx-f.tx;var by:Number=w.ty-f.ty;
        var radius:Number=Math.sqrt(ax*ax+ay*ay)+Math.sqrt(bx*bx+by*by)
            +34*Math.sqrt(w.a*w.a+w.b*w.b)-6;
        if (!(radius>0 && d>radius)) return;
        // On long forward carries, tip the receiver up and let the free palm
        // dip. A straight pull would fold the wrist through its own shoulder.
        var tilt:Number=dx>0 ? 0.25*ease((d-radius)/130) : 0;
        var angle:Number=Math.atan2(dy,dx)+tilt;
        var tx:Number=u.tx+radius*Math.cos(angle);
        var ty:Number=u.ty+radius*Math.sin(angle);
        u=rows[_id.nearUpper];f=rows[_id.nearFore];w=rows[_id.nearHand];
        ax=f.tx-u.tx;ay=f.ty-u.ty;bx=w.tx-f.tx;by=w.ty-f.ty;
        var bound:Number=Math.sqrt(ax*ax+ay*ay)+Math.sqrt(bx*bx+by*by)-2;
        var ox:Number=w.tx;var oy:Number=w.ty;
        var c:Number=Math.cos(tilt);var s:Number=Math.sin(tilt);
        var px:Number=tx-c*(cx-ox)-s*(cy-oy)-u.tx;
        var py:Number=ty+s*(cx-ox)-c*(cy-oy)-u.ty;
        var span:Number=Math.sqrt(px*px+py*py);
        if (span>bound) {px*=bound/span;py*=bound/span;}
        if (!reachArm(rows,true,ox+weight*(u.tx+px-ox),oy+weight*(u.ty+py-oy),0,1)) return;
        GunPoseMath.writeDelta(w,w,w.tx,w.ty,w.tx,w.ty,-weight*tilt);
        GunPoseMath.writeDelta(gun,gun,ox,oy,w.tx,w.ty,-weight*tilt);
    }

    public function sampleReload(rows:Array,p:Number,section:Object,perRound:Boolean,allowHands:Boolean,empty:Boolean,ticket:Object):Void {
        _solveFrame=-1;
        clearOffsets();
        _reloadT=-1;_pouch=false;_park=false;
        if (!live()) return;
        if (_dual) guardPair(rows);
        else if (_stance!=null && _stance.trigger!=null)
            triggerContact(rows,_stance.trigger.x,_stance.trigger.y,1,-0.08);
        if (_parts.profile.series && _parts.profile.tube && _series==null && perRound) {
            // XM25 / TTI: a paid round gate is not a box swap. Never issue a
            // drop on the jump straight to the shared tail, including empty holds.
            if (p<section.gate) {
                loadRound((p-section.loop)/(section.gate-section.loop));
                portLoad();
                if (_dual) twoHandLoad(rows,0.45);
                else contact(rows);
            } else if (_dual && p>=101 && p<107) {
                loadRound(1);
                twoHandLoad(rows,0.45+0.55*(p-101)/6);
            } else if (!_dual && p>=section.limit) {
                _targetX=_anchor.ejectionPort.x;_targetY=_anchor.ejectionPort.y;
                _reach=1-ease((p-section.limit+1)*0.25);
                contact(rows);
            }
            return;
        }
        if (_series!=null) {
            _series.reload(p,section,perRound,ticket);
            _targetX=_series.tx;_targetY=_series.ty;_reach=_series.reach;
            if (_dual) twoHandLoad(rows,_series.transfer);
            else if (allowHands || perRound) {
                if (_series.carryWeight>0) carryLoad(rows,_series.carryWeight);
                contact(rows);
            }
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
        if (_parts.profile.series && _parts.profile.tube && !_pump) {
            // Keep the magazine seated through the undecided gate. After
            // the real whole-magazine decision, run a short pull stroke.
            if (ticket==null || ticket.gatePassed!==true) t=Math.min(t,0.14);
            else t=0.14+0.86*Math.max(0,p-section.gate)/Math.max(1,section.commit-section.gate);
        }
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

    /** Mechanical stroke only. The driver owns the hand, gate and actual cue time. */
    public function rackCue(empty:Boolean):Boolean {
        if (!live() || !(_travel>0)) return false;
        if (_series!=null && _kind=="internal") return _parts.bolt!=null;
        if (!empty) return false;
        if (_pump || _kind=="pump") return _parts.pump!=null;
        if (_series!=null) {
            if (_kind=="lever") return !_parts.profile.flint && _parts.lever!=null;
            return _kind=="tube" && _parts.bolt!=null;
        }
        return _emptyAction=="pull" && _heldOpen==null && _parts.bolt!=null;
    }

    private function observe():Void {
        if (!_root._agentHarnessActive) return;
        var p:Object=_parts;
        if (_round.visible && _round.clip!=null) p.loadedFrames=(p.loadedFrames|0)+1;
        if (_mag.clip!=null && !_mag.visible) p.unseatedFrames=(p.unseatedFrames|0)+1;
        if (p.newMag) p.entryFrames=(p.entryFrames|0)+1;
        if (p.atWaist && p.newMag && p.caddy!=null && p.caddy._visible) p.seats=(p.seats|0)+1;
        if (Math.abs(_lid.angle)>3 || (p.barrel!=null && Math.abs(p.barrel._rotation)>3) || (p.lever!=null && Math.abs(p.lever._rotation)>3))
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
        _parts.sampleReload=true;
        _parts.tactical=ticket!=null && !ticket.empty;
        if (_series!=null) {
            show(true);
            _series.approved(unit,ticket);
            observe();
            return;
        }
        var t:Number=_reloadT;
        if (!_pump && t>=0 && t>=_releaseAt && ticket!=null && !ticket.consumed &&
                (!_parts.profile.tube || ticket.gatePassed===true)) {
            ticket.consumed=true;
            if (ticket.value===unit[slot].value && unit[slot+"_引用"]===_skin) {
                GunPartRig.pose(_parts,true);
                var old:MovieClip=_parts.mag;
                old._visible=true;old._x=_mag.ox+_outX;old._y=_mag.oy+_outY;old._rotation=_outAngle;
                if (_top && _parts.window!=null) GunPartRig.windowLoad(_parts,unit,slot,false);
                if (_parts.follower!=null) _parts.follower._visible=false;
                if (_parts.lips!=null) _parts.lips._visible=true;
                if (_parts.brass!=null) _parts.brass._visible=_parts.tactical;
                if (_parts.column!=null) {_parts.column._yscale=100;_parts.column._visible=true;}
                GunMagazineDrop.release(unit,_parts,slot,ticket);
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
