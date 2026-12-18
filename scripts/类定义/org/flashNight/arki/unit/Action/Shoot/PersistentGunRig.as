import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/**
 * Four opt-in player firearm samples share this flat, bounded pose adapter.
 * The authored man timeline retains reload gates/commits/audio. In ordinary fire
 * each hand writes its own matrices, using the same math/recoil as Cowboy.
 * No ammunition, RNG, cadence, inventory or independent gameplay timer lives here.
 */
class org.flashNight.arki.unit.Action.Shoot.PersistentGunRig {
    private var _unit:MovieClip;
    private var _man:MovieClip;
    private var _token:Object;
    private var _mode:String;
    private var _profile:Object;
    private var _posture:Object;
    private var _lower:Object;
    private var _names:Array;
    private var _bind:Array;
    private var _write:Array;
    private var _index:Object;
    private var _lowerWrite:Array;
    private var _arms:Array;
    private var _recoil:Array;
    private var _angles:Array;
    private var _fit:Object;
    private var _parts:Array;
    private var _guideNames:Array;
    private var _skins:Array;
    private var _skinTokens:Array;
    private var _mouth:Object;
    private var _front:Object;
    private var _basis:Object;
    private var _probe:Object;
    private var _lastFrame:Number;
    private var _walkFrame:Number;
    private var _wasReloading:Boolean;
    private var _disposed:Boolean;
    private var _legSolve:Object;
    public var solves:Number;
    public var samples:Number;
    public var rejected:Number;

    public function PersistentGunRig(unit:MovieClip, man:MovieClip, mode:String, token:Object) {
        _unit=unit; _man=man; _mode=mode; _token=token;
        _profile=PlayerGunPoseProfile.get(mode);
        _posture=PlayerGunPoseProfile.posture(unit.__gunPoseProfile);
        // ShootCore's +/-30 projectile offset is not the artist's rack angle.
        // Retain each authored keyboard label, including dual off-hand asymmetry.
        if (_profile.minAuthoredAngle<_posture.minAngle) _posture.minAngle=_profile.minAuthoredAngle;
        if (_profile.maxAuthoredAngle>_posture.maxAngle) _posture.maxAngle=_profile.maxAuthoredAngle;
        _lower=PlayerGunPoseProfile.lower();
        _legSolve={};
        _names=_profile.names; _bind=[]; _write=[]; _index={}; _lowerWrite=[];
        _angles=[0,0]; _arms=[]; _fit={}; _parts=[]; _guideNames=[]; _skins=[]; _skinTokens=[];
        _mouth={x:0,y:0}; _front={x:0,y:0}; _lastFrame=-1; _walkFrame=0;
        _wasReloading=false; _disposed=false; solves=samples=rejected=0;
        var i:Number; var row:Array;
        for (i=0;i<_names.length;i++) {
            row=_profile.bind[i];
            _bind[i]=new Matrix(row[0],row[1],row[2],row[3],row[4],row[5]);
            _write[i]=new Matrix(); _index[_names[i]]=i;
            _guideNames[i]="__author_"+_names[i];
        }
        for (i=0;i<_lower.names.length;i++) _lowerWrite[i]=new Matrix();
        _arms[0]=makeArm("nearUpper","nearFore","nearHand");
        _arms[1]=makeArm("farUpper","farFore","farHand");
        var recoilProfile:Object = mode=="长枪"
            ? {kickBack:7,kickPitch:-1.2,maxBack:20,maxPitch:5,spring:0.25,damping:0.52}
            : {kickBack:5,kickPitch:-2,maxBack:15,maxPitch:7,spring:0.28,damping:0.5};
        _recoil=[new GunRecoilState(recoilProfile),new GunRecoilState(recoilProfile)];
        _basis={valid:false,token:token,item:null,pivotX:0,pivotY:0,boreOffset:0,bindBoreAngle:0,
            minAngle:_posture.minAngle,maxAngle:_posture.maxAngle};
        _probe={ready:false,token:token,advances:0,samples:0,solves:0,rejected:0,
            commits:0,projectiles:0,commitsMain:0,commitsSub:0,
            guideCount:_names.length,guideReads:0,authorPoseWrites:0,fallbacks:0,lastAdvanceFrame:-1,
            profileName:unit.__gunPoseProfile=="compact" ? "compact" : "default",
            profileMinAngle:_posture.minAngle,profileMaxAngle:_posture.maxAngle};
        var spanX:Number=_arms[1].sx-_arms[0].sx;
        var spanY:Number=_arms[1].sy-_arms[0].sy;
        _basis.span=Math.sqrt(spanX*spanX+spanY*spanY);
        man.__gunAimBasis=_basis; man.__gunPoseProbe=_probe;
        man.__unifiedGunRig=true;
        man.__persistentMovement = mode=="双枪" ? _root.主角函数.双枪行走状态机 : _root.主角函数.持枪行走状态机;
        var self:PersistentGunRig=this;
        man.prepareStandardShotPose=function(label:String):Void {self.prepare(label);};
        man.commitGunPoseShot=function(slot:String,item:Object,token:Object,count:Number):Void {self.commit(slot,item,token,count);};
        man.startReloadPose=function(label:String):Void {self.startReload(label);};
        man.cancelReloadPose=function():Void {self.cancelReload();};
        man.onEnterFrame=function():Void {self.tick();};
        man.onUnload=function():Void {self.dispose();};
    }

    private function makeArm(upperName:String, foreName:String, handName:String):Object {
        var upper:Matrix=_bind[_index[upperName]];
        var fore:Matrix=_bind[_index[foreName]];
        var hand:Matrix=_bind[_index[handName]];
        var ux:Number=fore.tx-upper.tx; var uy:Number=fore.ty-upper.ty;
        var lx:Number=hand.tx-fore.tx; var ly:Number=hand.ty-fore.ty;
        return {sx:upper.tx,sy:upper.ty,wx:hand.tx,wy:hand.ty,
            upper:Math.sqrt(ux*ux+uy*uy),lower:Math.sqrt(lx*lx+ly*ly),
            upperAngle:Math.atan2(uy,ux),lowerAngle:Math.atan2(ly,lx),
            bend:ux*ly-uy*lx < 0 ? -1 : 1,
            upperIndex:_index[upperName],foreIndex:_index[foreName],handIndex:_index[handName],
            solution:{},target:{},gunX:0,gunY:0,angle:0};
    }

    private function live():Boolean {
        return !_disposed && !_token.retired && _token.ready
            && _unit.__persistentGunToken === _token && _man.__gunPoseToken === _token
            && _unit.man === _man && _man._parent === _unit && _unit.攻击模式 == _mode
            && PersistentGunMan.matches(_unit);
    }

    public function dispose():Void {
        if (_disposed) return;
        _disposed=true;
        // A late old onUnload must not remove hooks or refs installed by a new man.
        if (_man.__gunPoseToken === _token) {
            delete _man.prepareStandardShotPose; delete _man.commitGunPoseShot;
            delete _man.startReloadPose; delete _man.cancelReloadPose;
            delete _man.onEnterFrame; delete _man.__persistentMovement;
            delete _man.__gunAimBasis;
            // Keep an invalid probe tombstone until the old native man unloads.
            // A prepare-triggered fallback must not become a legacy/no-probe shot.
        }
        _basis.valid=false; _probe.ready=false;
        _token.retired=true; _token.ready=false;
        if (_unit.__persistentGunToken === _token) delete _unit.__persistentGunToken;
        DressupReferenceManager.retirePersistentMan(_unit,_token);
    }

    public function tick():Void {
        if (!live() || _root.暂停 === true || _root.gameworld.__combatAdmitted === false) return;
        var frame:Number=Number(_root.帧计时器.当前帧数);
        if ((frame-frame)!=0 || !(frame>_lastFrame)) return;
        _lastFrame=frame;
        // Existing player control authority is invoked with its original receiver
        // shape: this._parent is the unit. An accepted transition may retire us.
        if (typeof _man.__persistentMovement=="function") _man.__persistentMovement();
        if (!live()) return;
        if (_unit.状态==_mode+"行走") _walkFrame=(_walkFrame+(_unit.移动射击倒退 ? 21 : 1))%22;
        else _walkFrame=0;
        GunRecoilState(_recoil[0]).advance(frame,false);
        GunRecoilState(_recoil[1]).advance(frame,false);
        _probe.advances++;
        _probe.lastAdvanceFrame=frame;
        if (!_unit.动作A && !_unit.主手射击中) _angles[0]=0;
        if (!_unit.动作B && !_unit.副手射击中) _angles[1]=0;
        syncPose();
        if (_mode=="长枪" && _unit.__tacticalAimSession!=null && _unit.__tacticalAimSession.trigger && _probe.ready)
            TacticalAimController.driveMouse(_unit,_man);
    }

    public function prepare(label:String):Void {
        if (!live() || _root.暂停 === true || _man.换弹标签) {
            _basis.valid=false;_probe.ready=false;rejected++;return;
        }
        var hand:Number = label.charAt(length(label)-1)=="2" && _mode=="双枪" ? 1 : 0;
        var direction:Number=label.indexOf("上")==0 ? 1 : (label.indexOf("下")==0 ? 2 : 0);
        _angles[hand]=_profile.keyboardAngles[hand][direction];
        samples++;
        _probe.samples=samples;
        // Resample the final muzzle every shot; no recoil/stride integration here.
        _basis.preparing=true;
        syncPose();
        _basis.preparing=false;
    }

    public function commit(slot:String,item:Object,expected:Object,count:Number):Void {
        if (!live() || !_probe.ready || expected !== _token || _root.暂停 === true || _man.换弹标签
                || item == null || _unit[slot] !== item) {rejected++;return;}
        var hand:Number;
        if (_mode=="双枪" && slot=="手枪2") hand=1;
        else if (slot==(_mode=="双枪" ? "手枪" : _mode)) hand=0;
        else {rejected++;return;}
        var gun:MovieClip=_man[hand==0 ? "枪" : "枪2"];
        var skin:MovieClip=_skins[hand];
        if (gun._parent !== _man || skin !== _unit[slot+"_引用"]
                || skin._parent !== gun.枪 || gun.枪.装扮 !== skin
                || skin.__dressupPlacementIdentity !== _skinTokens[hand]) {rejectPose();return;}
        if (GunRecoilState(_recoil[hand]).commit(Number(_root.帧计时器.当前帧数),count)) {
            _probe.commits++;_probe.projectiles+=count;
            if (hand==0) _probe.commitsMain++;else _probe.commitsSub++;
        }
    }

    public function startReload(label:String):Void {
        if (!live()) return;
        _wasReloading=true;
        _basis.valid=false; _probe.ready=false;
        GunRecoilState(_recoil[0]).reset(); GunRecoilState(_recoil[1]).reset();
        _man.gotoAndPlay(label);
    }

    public function cancelReload():Void {
        if (!live()) return;
        _wasReloading=false; _angles[0]=_angles[1]=0;
        // The shared reload authority has already revoked its own generation.
        // Jump last; the next prepare/tick rebinds current named placements.
        _man.gotoAndStop("空闲");
    }

    private function stagePart(index:Number,originX:Number,originY:Number,targetX:Number,targetY:Number,angle:Number):Boolean {
        var out:Matrix=_write[index];
        return GunPoseMath.writeDelta(out,_bind[index],originX,originY,targetX,targetY,angle);
    }

    private function rejectPose():Void {
        _basis.valid=false;_probe.ready=false;rejected++;_probe.rejected=rejected;
    }

    private function targetArm(hand:Number,angle:Number,back:Number,dx:Number,dy:Number,pivotX:Number,pivotY:Number):Void {
        var arm:Object=_arms[hand];
        var bind:Matrix=_bind[arm.handIndex];
        var cosine:Number=Math.cos(angle); var sine:Number=Math.sin(angle);
        var x:Number=bind.tx-pivotX; var y:Number=bind.ty-pivotY;
        var target:Object=arm.target;
        target.sx=arm.sx+dx; target.sy=arm.sy+dy;
        target.wx=pivotX+x*cosine-y*sine-back*cosine+dx;
        target.wy=pivotY+x*sine+y*cosine-back*sine+dy;
        target.upper=arm.upper; target.lower=arm.lower;
        arm.angle=angle;
    }

    private function solveArm(hand:Number,shiftX:Number,shiftY:Number):Boolean {
        var arm:Object=_arms[hand]; var t:Object=arm.target; var out:Object=arm.solution;
        if (!GunPoseMath.solveTwoBone(out,t.sx,t.sy,t.wx+shiftX,t.wy+shiftY,arm.upper,arm.lower,arm.bend)) return false;
        if (!out.reachable) return false;
        return stagePart(arm.upperIndex,arm.sx,arm.sy,t.sx,t.sy,out.upperAngle-arm.upperAngle)
            && stagePart(arm.foreIndex,_bind[arm.foreIndex].tx,_bind[arm.foreIndex].ty,out.elbowX,out.elbowY,out.lowerAngle-arm.lowerAngle)
            && stagePart(arm.handIndex,_bind[arm.handIndex].tx,_bind[arm.handIndex].ty,out.wristX,out.wristY,arm.angle);
    }

    /** Exact flat paths and canonical slot refs, including same-path skin refresh. */
    private function bindCurrentParts(dx:Number,dy:Number):Boolean {
        _basis.valid=false; _probe.ready=false;
        var i:Number;
        for (i=0;i<_names.length;i++) {
            var part:MovieClip=_man[_names[i]];
            if (part == null || part._parent !== _man) return false;
            _parts[i]=part;
        }
        var hands:Number=_mode=="双枪" ? 2 : 1;
        for (i=0;i<hands;i++) {
            var slot:String=_mode=="双枪" ? (i==0 ? "手枪" : "手枪2") : _mode;
            var gun:MovieClip=_parts[_index[i==0 ? "枪" : "枪2"]];
            var holder:MovieClip=gun.枪;
            if (holder == null || holder._parent !== gun) return false;
            var skin:MovieClip=holder.装扮;
            if (skin == null || skin._parent !== holder || skin !== _unit[slot+"_引用"]) return false;
            var tip:MovieClip=skin.枪口位置;
            if (_unit[slot] == null || tip == null || tip._parent !== skin
                    || skin.__dressupPlacementIdentity == null) return false;
            if (_skins[i] !== skin || _skinTokens[i] !== skin.__dressupPlacementIdentity) {
                _skins[i]=skin; _skinTokens[i]=skin.__dressupPlacementIdentity;
                GunRecoilState(_recoil[i]).reset();
            }
            if (_mode=="长枪") {
                // Read current mechanical muzzle in gun-local coordinates, then
                // apply the immutable bind rack. Current aim/recoil is cancelled.
                _mouth.x=0;_mouth.y=0;
                tip.localToGlobal(_mouth);gun.globalToLocal(_mouth);
                _front.x=tip._x+256;_front.y=tip._y;
                skin.localToGlobal(_front);gun.globalToLocal(_front);
                var bind:Matrix=_bind[_index["枪"]];
                var mx:Number=bind.a*_mouth.x+bind.c*_mouth.y+bind.tx;
                var my:Number=bind.b*_mouth.x+bind.d*_mouth.y+bind.ty;
                var bx:Number=bind.a*(_front.x-_mouth.x)+bind.c*(_front.y-_mouth.y);
                var by:Number=bind.b*(_front.x-_mouth.x)+bind.d*(_front.y-_mouth.y);
                var norm:Number=Math.sqrt(bx*bx+by*by);
                if (!(norm>0.00001) || (mx-mx)!=0 || (my-my)!=0 || (norm-norm)!=0) return false;
                _basis.pivotX=_arms[0].sx+dx;_basis.pivotY=_arms[0].sy+dy;
                _basis.boreOffset=(bx*(my-_arms[0].sy)-by*(mx-_arms[0].sx))/norm;
                _basis.bindBoreAngle=Math.atan2(by,bx);
                _basis.lengthAlong=(bx*(mx-_arms[0].sx)+by*(my-_arms[0].sy))/norm;
                _basis.item=_unit.长枪;_basis.valid=true;
            }
        }
        return true;
    }

    private function renderLower():Void {
        var walk:Boolean=_unit.状态==_mode+"行走";
        var count:Number=_lower.names.length;
        for (var i:Number=0;i<count;i++) {
            var clip:MovieClip=_man[_lower.names[i]];
            if (clip == null || clip._parent !== _man) continue;
            var row:Array=walk ? _lower.walk[i][_walkFrame]
                : (_unit.格斗架势 === false ? _lower.rest[i] : _lower.bind[i]);
            var out:Matrix=_lowerWrite[i];
            out.a=row[0];out.b=row[1];out.c=row[2];out.d=row[3];out.tx=row[4];out.ty=row[5];
            clip.transform.matrix=out;
        }
    }

    /** Compress the standing stance from fresh authored leg rows. Keep both feet planted. */
    private function bendLeg(thighIndex:Number,shinIndex:Number,footIndex:Number,drop:Number):Void {
        var thigh:Matrix=_lowerWrite[thighIndex];
        var shin:Matrix=_lowerWrite[shinIndex];
        var foot:Matrix=_lowerWrite[footIndex];
        var ux:Number=shin.tx-thigh.tx; var uy:Number=shin.ty-thigh.ty;
        var lx:Number=foot.tx-shin.tx; var ly:Number=foot.ty-shin.ty;
        var sqrt:Function=Math.sqrt; var atan:Function=Math.atan2;
        var solved:Object=_legSolve;
        if (!GunPoseMath.solveTwoBone(solved,thigh.tx,thigh.ty+drop,foot.tx,foot.ty,
                sqrt(ux*ux+uy*uy),sqrt(lx*lx+ly*ly),ux*ly-uy*lx<0 ? -1 : 1) || !solved.reachable) return;
        GunPoseMath.writeDelta(thigh,thigh,thigh.tx,thigh.ty,thigh.tx,thigh.ty+drop,solved.upperAngle-atan(uy,ux));
        GunPoseMath.writeDelta(shin,shin,shin.tx,shin.ty,solved.elbowX,solved.elbowY,solved.lowerAngle-atan(ly,lx));
        _man[_lower.names[thighIndex]].transform.matrix=thigh;
        _man[_lower.names[shinIndex]].transform.matrix=shin;
    }

    /** Read only empty author guides; native frame scripts retain reload authority.
     * 11--13 native transform.matrix reads per reload sample; their allocation
     * and timing cost needs FP20 measurement rather than a JS-port estimate.
     * Stage every track before writing any part; missing guide safely exits pilot.
     */
    private function renderAuthorReload():Boolean {
        var moving:Boolean=_unit.状态==_mode+"行走";
        var dx:Number=moving ? _profile.walkOffset[0] : 0;
        var dy:Number=moving ? _profile.walkOffset[1] : 0;
        for (var i:Number=0;i<_names.length;i++) {
            var part:MovieClip=_man[_names[i]];
            var guide:MovieClip=_man[_guideNames[i]];
            if (part == null || part._parent !== _man || guide == null || guide._parent !== _man) return false;
            var authored:Matrix=guide.transform.matrix;
            _probe.guideReads++;
            if (!GunPoseMath.writeDelta(_write[i],authored,0,0,dx,dy,0)) return false;
            _parts[i]=part;
        }
        for (i=0;i<_names.length;i++) _parts[i].transform.matrix=_write[i];
        _probe.authorPoseWrites++;
        return true;
    }

    private function hasAuthorGuides():Boolean {
        for (var i:Number=0;i<_guideNames.length;i++) {
            var guide:MovieClip=_man[_guideNames[i]];
            if (guide == null || guide._parent !== _man) return false;
        }
        return true;
    }

    public function syncPose():Void {
        if (!live() || _root.暂停 === true) {_basis.valid=false;_probe.ready=false;return;}
        renderLower();
        var reload:Boolean=_man.换弹标签 || _man.reloadFrameControlActive || _man.reloadFrameControlRequest;
        if (reload) {
            if (!_wasReloading) {GunRecoilState(_recoil[0]).reset();GunRecoilState(_recoil[1]).reset();}
            _wasReloading=true;_basis.valid=false;_probe.ready=false;
            if (!renderAuthorReload()) {
                rejectPose();_probe.fallbacks++;
                PersistentGunMan.fallback(_unit,_token);
            }
            return;
        }
        if (_wasReloading) {_wasReloading=false;_angles[0]=_angles[1]=0;}
        var moving:Boolean=_unit.状态==_mode+"行走";
        var dx:Number=moving ? _profile.walkOffset[0] : 0;
        var dy:Number=moving ? _profile.walkOffset[1] : 0;
        if (!bindCurrentParts(dx,dy)) {rejectPose();return;}
        if (!hasAuthorGuides()) {
            rejectPose();_probe.fallbacks++;
            PersistentGunMan.fallback(_unit,_token);
            return;
        }
        var mainAngle:Number=_angles[0]; var subAngle:Number=_angles[1];
        if (_mode=="长枪") {
            var sampled:Number=TacticalAimController.sampleAngle(_unit,_man,"长枪");
            if ((sampled-sampled)==0) mainAngle=sampled;
        }
        var plan:Object=_basis.plan;
        var drop:Number=plan!=null && plan.dy>0 && !moving ? plan.dy*0.8 : 0;
        if (plan==null) {
            if (mainAngle<_posture.minAngle) mainAngle=_posture.minAngle;
            else if (mainAngle>_posture.maxAngle) mainAngle=_posture.maxAngle;
        }
        if (subAngle<_posture.minAngle) subAngle=_posture.minAngle;
        else if (subAngle>_posture.maxAngle) subAngle=_posture.maxAngle;
        var r0:GunRecoilState=_recoil[0]; var r1:GunRecoilState=_recoil[1];
        var rad:Number=0.0174532925199433;
        var a0:Number=(mainAngle+(plan!=null && _basis.preparing ? 0 : r0.pitch))*rad;
        var a1:Number=_mode=="双枪" ? (subAngle+r1.pitch)*rad : a0;
        var back:Number=r0.back;
        var bx:Number=0; var by:Number=0;
        if (plan!=null) {
            dx+=plan.dx;dy+=plan.dy;
            // Kick and tuck travel along the bore. Both grips share this translation.
            bx=-(back+plan.tuck)*plan.cos;
            by=-(back+plan.tuck)*plan.sin;
            back=0;
        } else dx-=(_mode=="双枪" ? r0.back+r1.back : r0.back)*_posture.bodyFollow;
        // Stage the complete upper pose before any display-list write. A failed
        // secondary arm retains the whole last pose and revokes firing readiness.
        for (var i:Number=0;i<_names.length;i++) {
            if (!stagePart(i,0,0,dx,dy,0)) {rejectPose();return;}
        }
        var near:Object=_arms[0]; var far:Object=_arms[1];
        targetArm(0,a0,back,dx,dy,near.sx,near.sy);
        targetArm(1,a1,_mode=="双枪" ? r1.back : back,dx,dy,
            _mode=="双枪" ? far.sx : near.sx,_mode=="双枪" ? far.sy : near.sy);
        if (plan!=null) {
            GunPoseMath.turnSocket(far.target,near.sx+dx,near.sy+dy,plan.turn);
            near.target.wx+=bx; near.target.wy+=by;
            far.target.wx+=bx; far.target.wy+=by;
            if (!stagePart(_index.body,near.sx,near.sy,near.sx+dx,near.sy+dy,plan.lean)
                    || !stagePart(_index.backBlade,near.sx,near.sy,near.sx+dx,near.sy+dy,plan.lean)
                    || !stagePart(_index.pelvis,0,0,dx-plan.dx,dy-plan.dy+drop,plan.lean*0.15)) {rejectPose();return;}
        }
        var sx:Number=0;var sy:Number=0;
        // One held long gun / braced pistol has one rigid transform and two grips.
        if (_mode!="双枪") {
            if (!GunPoseMath.fitSharedGrip(_fit,near.target,far.target)) {rejectPose();return;}
            sx=_fit.dx;sy=_fit.dy;
        }
        if (!solveArm(0,sx,sy) || !solveArm(1,sx,sy)) {rejectPose();return;}
        var pivotX:Number=near.sx;var pivotY:Number=near.sy;
        if (!stagePart(_index["枪"],pivotX,pivotY,pivotX-back*Math.cos(a0)+dx+bx+sx,pivotY-back*Math.sin(a0)+dy+by+sy,a0)) {rejectPose();return;}
        if (_mode=="双枪") {
            if (!stagePart(_index["枪2"],far.sx,far.sy,far.sx-r1.back*Math.cos(a1)+dx,far.sy-r1.back*Math.sin(a1)+dy,a1)) {rejectPose();return;}
        }
        var head:Matrix=_bind[_index.head];
        var hx:Number=head.tx+dx; var hy:Number=head.ty+dy;
        if (plan!=null) {
            if (!stagePart(_index.head,near.sx,near.sy,near.sx+dx,near.sy+dy,plan.lean)) {rejectPose();return;}
            hx=_write[_index.head].tx; hy=_write[_index.head].ty;
        }
        if (!stagePart(_index.head,head.tx,head.ty,hx,hy,mainAngle*rad*_posture.headFollow+(plan==null ? 0 : plan.lean))) {rejectPose();return;}
        if (drop>0.001) {
            // PlayerGunPoseProfile.lower order: near shin/foot/thigh then far shin/foot/thigh.
            bendLeg(3,1,2,drop);
            bendLeg(6,4,5,drop);
        }
        _basis.appliedAngle=a0/rad;
        _basis.reachShiftX=sx;_basis.reachShiftY=sy;
        for (i=0;i<_names.length;i++) _parts[i].transform.matrix=_write[i];
        _probe.ready=true;
        solves++;
        _probe.solves=solves;_probe.rejected=rejected;
    }
}
