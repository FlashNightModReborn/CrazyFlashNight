import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/**
 * Four opt-in player firearm samples share this flat, bounded pose adapter.
 * One static native placement for both matrix-driven fire and reload.
 * GunReloadDriver consumes the original animation curves and event positions.
 * No ammunition, RNG, cadence, inventory or independent gameplay timer lives here.
 */
class org.flashNight.arki.unit.Action.Shoot.PersistentGunRig {
    private var _unit:MovieClip;
    private var _man:MovieClip;
    private var _token:Object;
    private var _mode:String;
    private var _transition:GunPoseTransition;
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
    // The pose clip angles and the keyboard shot angles have different origins.
    private var _keyBore:Number=0;
    private var _keySample:Boolean;
    private var _followUntil:Number=-1;
    private var _returnAt:Number=-1;
    private var _heldPose:Number;
    private var _heldAxis:Number;
    private var _fit:Object;
    private var _solveFrame:Number;
    private var _parts:Array;
    private var _reload:GunReloadDriver;
    private var _skins:Array;
    private var _skinTokens:Array;
    private var _mechanisms:Array;
    private var _mouth:Object;
    private var _front:Object;
    private var _basis:Object;
    private var _probe:Object;
    private var _lastFrame:Number;
    private var _walkFrame:Number;
    private var _wasReloading:Boolean;
    private var _disposed:Boolean;
    private var _samplePending:Boolean;
    private var _legSolve:Object;
    public var solves:Number;
    public var samples:Number;
    public var rejected:Number;

    public function PersistentGunRig(unit:MovieClip, man:MovieClip, mode:String, token:Object) {
        _unit=unit; _man=man; _mode=mode; _token=token;
        _profile=PlayerGunPoseProfile.get(mode);
        if (token.cowboy) {
            var parts:Array=["nearHand","nearUpper","nearFore","枪","head","body","farHand","farFore","farUpper"];
            if (mode=="双枪") parts.push("枪2");
            var rack:Array=[];
            for (var n:Number=0;n<parts.length;n++) {
                var fixed:Matrix=man[parts[n]].transform.matrix;
                rack.push([fixed.a,fixed.b,fixed.c,fixed.d,fixed.tx,fixed.ty]);
            }
            _profile={names:parts,bind:rack,keyboardAngles:_profile.keyboardAngles,
                minAuthoredAngle:_profile.minAuthoredAngle,maxAuthoredAngle:_profile.maxAuthoredAngle,walkOffset:[0,0]};
        }
        _posture=PlayerGunPoseProfile.posture(unit.__gunPoseProfile);
        // ShootCore's +/-30 projectile offset is not the artist's rack angle.
        // Retain each authored keyboard label, including dual off-hand asymmetry.
        if (_profile.minAuthoredAngle<_posture.minAngle) _posture.minAngle=_profile.minAuthoredAngle;
        if (_profile.maxAuthoredAngle>_posture.maxAngle) _posture.maxAngle=_profile.maxAuthoredAngle;
        _lower=PlayerGunPoseProfile.lower();
        _legSolve={};
        _names=_profile.names; _bind=[]; _write=[]; _index={}; _lowerWrite=[];
        _angles=[0,0]; _arms=[]; _fit={}; _parts=[]; _skins=[]; _skinTokens=[];
        _mouth={x:0,y:0}; _front={x:0,y:0}; _lastFrame=-1; _walkFrame=0;
        _wasReloading=false; _disposed=false; solves=samples=rejected=0;
        var i:Number; var row:Array;
        for (i=0;i<_names.length;i++) {
            row=_profile.bind[i];
            _bind[i]=new Matrix(row[0],row[1],row[2],row[3],row[4],row[5]);
            _write[i]=new Matrix(); _index[_names[i]]=i;
        }
        for (i=0;i<_lower.names.length;i++) _lowerWrite[i]=new Matrix();
        // 主角四态、牛仔三种手枪态的两臂在局部空间均向 +1 侧屈曲。
        // 默认侧逐臂明确给出，只处理近共线；显著负叉积仍保留原画侧。
        _arms[0]=makeArm("nearUpper","nearFore","nearHand",1);
        _arms[1]=makeArm("farUpper","farFore","farHand",1);
        var recoilProfile:Object = mode=="长枪"
            ? {kickBack:7,kickPitch:-1.2,maxBack:20,maxPitch:5,spring:0.25,damping:0.52}
            : {kickBack:5,kickPitch:-2,maxBack:15,maxPitch:7,spring:0.28,damping:0.5};
        if (token.cowboy) recoilProfile={kickBack:1.6,kickPitch:-2,maxBack:4.5,maxPitch:7,spring:0.28,damping:0.5};
        _recoil=[new GunRecoilState(recoilProfile),new GunRecoilState(recoilProfile)];
        _basis={valid:false,token:token,item:null,pivotX:0,pivotY:0,boreOffset:0,bindBoreAngle:0,
            minAngle:_posture.minAngle,maxAngle:_posture.maxAngle};
        _probe={ready:false,token:token,advances:0,samples:0,solves:0,rejected:0,
            commits:0,projectiles:0,commitsMain:0,commitsSub:0,
            reloadSamples:0,fallbacks:0,lastAdvanceFrame:-1,
            profileName:unit.__gunPoseProfile=="compact" ? "compact" : "default",
            profileMinAngle:_posture.minAngle,profileMaxAngle:_posture.maxAngle};
        var spanX:Number=_arms[1].sx-_arms[0].sx;
        var spanY:Number=_arms[1].sy-_arms[0].sy;
        _basis.span=Math.sqrt(spanX*spanX+spanY*spanY);
        _basis.pistol=mode!="长枪";
        _basis.independent=mode=="双枪" || token.cowboy===true;
        if (mode=="双枪") _basis.second={valid:false,token:token,item:null,span:_basis.span};
        _transition=new GunPoseTransition(mode,_probe,token.cowboy ? _names : _names.concat(_lower.names),
            token.cowboy ? _write : _write.concat(_lowerWrite));
        man.__gunAimBasis=_basis; man.__gunPoseProbe=_probe;
        _reload=new GunReloadDriver(man,mode,token.cowboy===true,null);
        _mechanisms=[];
        _reload.useMechanisms(_mechanisms,_transition);
        man.射击许可标签=true;
        man.__unifiedGunRig=true;
        man.__persistentMovement = mode=="双枪" ? _root.主角函数.双枪行走状态机 : _root.主角函数.持枪行走状态机;
        var self:PersistentGunRig=this;
        man.prepareStandardShotPose=function(label:String):Void {self.prepare(label);};
        man.restoreGunPresentation=function():Void {self.restorePresentation();};
        man.commitGunPoseShot=function(slot:String,item:Object,token:Object,count:Number):Void {self.commit(slot,item,token,count);};
        man.startReloadPose=function(label:String):Void {self.startReload(label);};
        man.cancelReloadPose=function():Void {self.cancelReload();};
        man.onEnterFrame=function():Void {self.tick();};
        man.onUnload=function():Void {self.dispose();};
    }

    private function makeArm(upperName:String, foreName:String, handName:String, defaultBend:Number):Object {
        var upper:Matrix=_bind[_index[upperName]];
        var fore:Matrix=_bind[_index[foreName]];
        var hand:Matrix=_bind[_index[handName]];
        var ux:Number=fore.tx-upper.tx; var uy:Number=fore.ty-upper.ty;
        var lx:Number=hand.tx-fore.tx; var ly:Number=hand.ty-fore.ty;
        var upperLength:Number=Math.sqrt(ux*ux+uy*uy);
        var lowerLength:Number=Math.sqrt(lx*lx+ly*ly);
        // (肩→腕) × (肩→肘)。|sin| < 0.01 时不由近伸直原画的微小误差决定重屈侧。
        // 父容器镜像、枪态和输入计划均不改变已缓存的局部侧。
        var bendSide:Number=uy*lx-ux*ly;
        var straight:Number=upperLength*lowerLength*0.01;
        return {sx:upper.tx,sy:upper.ty,wx:hand.tx,wy:hand.ty,
            upper:upperLength,lower:lowerLength,
            upperAngle:Math.atan2(uy,ux),lowerAngle:Math.atan2(ly,lx),
            bend:bendSide < -straight ? -1 : (bendSide > straight ? 1 : defaultBend),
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
        resetMechanisms();
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var motion:GunMechanismPose=_mechanisms[i];
            if (motion!=null) motion.retire();
        }
        _reload.dispose();
        // A late old onUnload must not remove hooks or refs installed by a new man.
        if (_unit.__tacticalAimSession!=null && _unit.__tacticalAimSession.poseToken===_token)
            TacticalAimController.suspend(_unit);
        if (_man.__gunPoseToken === _token) {
            delete _man.prepareStandardShotPose; delete _man.commitGunPoseShot;
            delete _man.restoreGunPresentation;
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

    // Only a committed, discrete shoulder shot may outlive a key release.
    // Hold through the flash, then relax both the authored pose and its
    // visual correction together. A new prepare never waits for this tail.
    private function relaxShoulder(frame:Number):Void {
        if (_followUntil>=0 && !_man.换弹标签 && !_unit.副武器射击中
                && _unit.长枪_引用===_skins[0] && _skins[0].__dressupPlacementIdentity===_skinTokens[0]) {
            if (_returnAt<0) _returnAt=Math.max(_followUntil,frame-1);
            var t:Number=(frame-_returnAt)/6;
            if (t<1) {
                var w:Number=t<=0 ? 1 : 1-t*t*(3-2*t);
                _angles[0]=_heldPose*w;
                _keyBore=_heldAxis*w;
                return;
            }
        }
        _followUntil=-1;
        _angles[0]=0;_keyBore=0;
    }

    public function tick():Void {
        if (!live() || _root.暂停 === true || _root.gameworld.__combatAdmitted === false) return;
        var frame:Number=Number(_root.帧计时器.当前帧数);
        if ((frame-frame)!=0 || !(frame>_lastFrame)) return;
        _lastFrame=frame;
        // Existing player control authority is invoked with its original receiver
        // shape: this._parent is the unit. An accepted transition may retire us.
        if (_token.cowboy) PersistentGunMan.readCowboyInput(_unit,_man);
        if (typeof _man.__persistentMovement=="function") _man.__persistentMovement();
        if (!live()) return;
        if (_man.换弹标签) {
            _reload.advance(frame);
            if (!live()) return;
        }
        if (_unit.状态==_mode+"行走") _walkFrame=(_walkFrame+(_unit.移动射击倒退 ? 21 : 1))%22;
        else _walkFrame=0;
        GunRecoilState(_recoil[0]).advance(frame,false);
        GunRecoilState(_recoil[1]).advance(frame,false);
        _probe.advances++;
        _probe.lastAdvanceFrame=frame;
        if (!_unit.动作A && !_unit.主手射击中) {
            if (_followUntil>=0) relaxShoulder(frame);
            else {_angles[0]=0;_keyBore=0;}
        }
        if (!_unit.动作B && !_unit.副手射击中) _angles[1]=0;
        syncPose();
        if (_unit.__tacticalAimSession!=null && (_unit.__tacticalAimSession.trigger || _unit.__tacticalAimSession.secondary) && _probe.ready)
            TacticalAimController.driveMouse(_unit,_man);
    }

    public function prepare(label:String):Void {
        _samplePending=false;
        if (!live() || _root.暂停 === true || _man.换弹标签) {
            _basis.valid=false;_probe.ready=false;rejected++;return;
        }
        var hand:Number = label.charAt(length(label)-1)=="2" && _mode=="双枪" ? 1 : 0;
        var direction:Number=label.indexOf("上")==0 ? 1 : (label.indexOf("下")==0 ? 2 : 0);
        _followUntil=-1;_keySample=false;
        _angles[hand]=_profile.keyboardAngles[hand][direction];
        if (_mode=="长枪") _keyBore=direction==0 ? 0 : (direction==1 ? -30 : 30);
        samples++;
        _probe.samples=samples;
        // Resample the final muzzle every shot; no recoil/stride integration here.
        _basis.preparing=true;
        syncPose();
        _basis.preparing=false;
        _samplePending=_probe.ready && (_mechanisms[0]!=null || (_mode=="双枪" && _mechanisms[1]!=null));
        var action:GunMechanismPose=_mechanisms[hand];
        if (_probe.ready && action!=null) {
            var slot:String=_mode=="双枪" ? (hand==0 ? "手枪" : "手枪2") : _mode;
            action.stageChamber(_unit[slot],_unit[slot+"弹匣容量"]);
        }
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
            var motion:GunMechanismPose=_mechanisms[hand];
            var now:Number=Number(_root.帧计时器.当前帧数);
            if (_keySample && _keyBore!=0 && _mode=="长枪" && motion!=null && _samplePending) {
                var art:Object=skin.__gunParts;
                if (art!=null && !art.profile.nativeBore && art.outlet!=null &&
                        GunAtlasPilot.tuning(art.id).family=="shoulder") {
                    _heldPose=_angles[0];_heldAxis=_keyBore;
                    _followUntil=now+5;_returnAt=-1;
                }
            }
            if (motion!=null) motion.fire(now);
            if (_samplePending) finishPresentation(now);
            if (_root.__gunReplaySlot && _root.__gunReplaySlot===_root.savePath) GunReplayProbe.painted(skin);
            _probe.commits++;_probe.projectiles+=count;
            if (hand==0) _probe.commitsMain++;else _probe.commitsSub++;
        }
    }

    /** The caller may veto emission after prepare. Do not resample aim,
     * advance springs or infer a shot from the attempted presentation. */
    public function restorePresentation():Void {
        if (!_samplePending || !live() || !_probe.ready || _man.换弹标签) return;
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var slot:String=_mode=="双枪" ? (i==0 ? "手枪" : "手枪2") : _mode;
            if (_skins[i]==null || _unit[slot+"_引用"]!==_skins[i]
                    || _skins[i].__dressupPlacementIdentity!==_skinTokens[i]) return;
        }
        for (var j:Number=0;j<_names.length;j++) {
            if (_parts[j]!==_man[_names[j]] || _parts[j]._parent!==_man) return;
        }
        finishPresentation(Number(_root.帧计时器.当前帧数));
    }

    private function finishPresentation(frame:Number):Void {
        _samplePending=false;
        var returning:Boolean=_transition.completePreview();
        var changed:Boolean=false;
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var actuator:GunMechanismPose=_mechanisms[i];
            if (actuator==null) continue;
            if (!returning && actuator.afterFire(_write,frame)) changed=true;
            actuator.releaseSample();
        }
        if (returning) previewEffects(false);
        if (returning || (changed && _transition.acceptAuthored())) {
            for (var j:Number=0;j<_names.length;j++) _parts[j].transform.matrix=_write[j];
        }
    }

    public function startReload(label:String):Void {
        _samplePending=false;
        if (!live()) return;
        resetMechanisms();
        _wasReloading=true;
        _transition.enterReload();
        _basis.valid=false; _probe.ready=false;
        GunRecoilState(_recoil[0]).reset(); GunRecoilState(_recoil[1]).reset();
        _reload.start(label);
    }

    public function cancelReload():Void {
        if (!live()) return;
        resetMechanisms();
        _reload.stop();
        _wasReloading=false;
        _angles[0]=_angles[1]=0;_keyBore=0;
        var frame:Number=Number(_root.帧计时器.当前帧数);
        if (_reload.betweenGrips() && (_mechanisms[0]!=null || _mechanisms[1]!=null)) _transition.recoverAfterReload(frame);
        else _transition.leaveReload(frame);
    }

    private function stagePart(index:Number,originX:Number,originY:Number,targetX:Number,targetY:Number,angle:Number):Boolean {
        var out:Matrix=_write[index];
        return GunPoseMath.writeDelta(out,_bind[index],originX,originY,targetX,targetY,angle);
    }

    private function rejectPose():Void {
        // _write 也是过渡下一次捕获的源；拒绝未提交的半套 staging，不能只保住显示列表。
        _transition.restore();
        _basis.valid=false;_probe.ready=false;rejected++;_probe.rejected=rejected;
        if (_basis.second!=null) _basis.second.valid=false;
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
        var wx:Number=t.wx+shiftX;var wy:Number=t.wy+shiftY;
        // Each arm owns its output. Reuse only identical, nonzero arguments
        // (atan2 distinguishes signed zero). Staging and reach checks still run.
        if (!(out.valid && out.reachable && out.frame===_solveFrame && _solveFrame>=0 &&
              out.sx===t.sx && out.sy===t.sy && out.wx===wx && out.wy===wy &&
              out.upper===arm.upper && out.lower===arm.lower && out.bend===arm.bend &&
              t.sx!=0 && t.sy!=0 && wx!=0 && wy!=0 && arm.bend!=0)) {
            out.frame=-1;
            if (!GunPoseMath.solveTwoBone(out,t.sx,t.sy,wx,wy,arm.upper,arm.lower,arm.bend)) return false;
            out.sx=t.sx;out.sy=t.sy;out.wx=wx;out.wy=wy;
            out.upper=arm.upper;out.lower=arm.lower;out.bend=arm.bend;
            out.frame=_solveFrame;
        }
        if (!out.reachable) return false;
        return stagePart(arm.upperIndex,arm.sx,arm.sy,t.sx,t.sy,out.upperAngle-arm.upperAngle)
            && stagePart(arm.foreIndex,_bind[arm.foreIndex].tx,_bind[arm.foreIndex].ty,out.elbowX,out.elbowY,out.lowerAngle-arm.lowerAngle)
            && stagePart(arm.handIndex,_bind[arm.handIndex].tx,_bind[arm.handIndex].ty,out.wristX,out.wristY,arm.angle);
    }

    private function fitArms(a:Object,b:Object):Boolean {
        var f:Object=_fit;
        if (f.valid && f.frame===_solveFrame && _solveFrame>=0 &&
            f.ax===a.sx && f.ay===a.sy && f.awx===a.wx && f.awy===a.wy && f.au===a.upper && f.al===a.lower &&
            f.bx===b.sx && f.by===b.sy && f.bwx===b.wx && f.bwy===b.wy && f.bu===b.upper && f.bl===b.lower &&
            a.sx!=0 && a.sy!=0 && a.wx!=0 && a.wy!=0 && b.sx!=0 && b.sy!=0 && b.wx!=0 && b.wy!=0) return true;
        f.frame=-1;
        if (!GunPoseMath.fitSharedGrip(f,a,b)) return false;
        f.ax=a.sx;f.ay=a.sy;f.awx=a.wx;f.awy=a.wy;f.au=a.upper;f.al=a.lower;
        f.bx=b.sx;f.by=b.sy;f.bwx=b.wx;f.bwy=b.wy;f.bu=b.upper;f.bl=b.lower;
        f.frame=_solveFrame;
        return true;
    }

    private function resetMechanisms():Void {
        _followUntil=-1;_keySample=false;
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var motion:GunMechanismPose=_mechanisms[i];
            if (motion!=null) motion.reset();
        }
    }

    // Identity is captured before touching a replaced clip. AVM1 may rebind
    // an old MovieClip reference to another skin at the very same path.
    private function adoptSkin(i:Number,slot:String,skin:MovieClip):Void {
        if (i==0 && _followUntil>=0) {
            _followUntil=-1;_angles[0]=0;_keyBore=0;
        }
        var previous:GunMechanismPose=_mechanisms[i];
        if (previous!=null) {previous.reset();previous.retire();}
        _mechanisms[i]=null;
        _skins[i]=skin;
        _skinTokens[i]=skin==null ? null : skin.__dressupPlacementIdentity;
        GunRecoilState(_recoil[i]).reset();
        if (skin!=null && skin.__gunAtlasId!=null && skin.__gunAtlasId.indexOf("枪-")==0)
            _mechanisms[i]=GunMechanismPose.attach(_unit,slot,skin,_index,i,_mode);
    }

    // Native deployment may initially expose a different outlet. Retry a
    // missed admission at the next stable frame, without rebinding the hands.
    private function readySkin(i:Number,slot:String,skin:MovieClip):Void {
        if (_skins[i]!==skin || _skinTokens[i]!==skin.__dressupPlacementIdentity) {
            adoptSkin(i,slot,skin);
            return;
        }
        if (_mechanisms[i]!=null) return;
        var pending:Object=skin.__pendingGunArt;
        if (pending==null || pending.owner!==_skinTokens[i]) return;
        var clock:MovieClip=pending.profile.childClock ? skin.动画 : skin;
        if (clock==null || clock._currentframe==pending.frame) return;
        pending.frame=clock._currentframe;
        if (pending.frame==pending.profile.idleFrame || pending.frame==pending.profile.otherFrame)
            _mechanisms[i]=GunMechanismPose.attach(_unit,slot,skin,_index,i,_mode);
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
        if (hands==2) _basis.second.valid=false;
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
            readySkin(i,slot,skin);
            {
                var basis:Object=i==0 ? _basis : _basis.second;
                _mouth.x=0;_mouth.y=0;
                tip.localToGlobal(_mouth);gun.globalToLocal(_mouth);
                _front.x=tip._x+256;_front.y=tip._y;
                skin.localToGlobal(_front);gun.globalToLocal(_front);
                var bind:Matrix=_bind[_index[i==0 ? "枪" : "枪2"]];
                var mx:Number=bind.a*_mouth.x+bind.c*_mouth.y+bind.tx;
                var my:Number=bind.b*_mouth.x+bind.d*_mouth.y+bind.ty;
                var bx:Number=bind.a*(_front.x-_mouth.x)+bind.c*(_front.y-_mouth.y);
                var by:Number=bind.b*(_front.x-_mouth.x)+bind.d*(_front.y-_mouth.y);
                var norm:Number=Math.sqrt(bx*bx+by*by);
                if (!(norm>0.00001) || (mx-mx)!=0 || (my-my)!=0 || (norm-norm)!=0) return false;
                basis.pivotX=_arms[i].sx+dx;basis.pivotY=_arms[i].sy+dy;
                basis.boreOffset=(bx*(my-_arms[i].sy)-by*(mx-_arms[i].sx))/norm;
                basis.bindBoreAngle=Math.atan2(by,bx);
                basis.lengthAlong=(bx*(mx-_arms[i].sx)+by*(my-_arms[i].sy))/norm;
                basis.recoilBack=_recoil[i].back;
                basis.item=_unit[slot];basis.valid=true;
            }
        }
        return true;
    }

    private function stageLower(stance:Array):Void {
        var walk:Boolean=_unit.状态==_mode+"行走";
        var count:Number=_lower.names.length;
        for (var i:Number=0;i<count;i++) {
            var row:Array=walk ? _lower.walk[i][_walkFrame]
                : (stance!=null ? stance[i] : _lower.bind[i]);
            var out:Matrix=_lowerWrite[i];
            out.a=row[0];out.b=row[1];out.c=row[2];out.d=row[3];out.tx=row[4];out.ty=row[5];
        }
    }

    private function commitLower():Void {
        for (var i:Number=0;i<_lower.names.length;i++) {
            var clip:MovieClip=_man[_lower.names[i]];
            if (clip!=null && clip._parent===_man) clip.transform.matrix=_lowerWrite[i];
        }
    }

    private function previewEffects(project:Boolean):Void {
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var actuator:GunMechanismPose=_mechanisms[i];
            if (actuator==null) continue;
            var key:Number=_index[i==0 ? "枪" : "枪2"];
            if (project) actuator.stageBore(_write[key],_transition.projected(key),_transition.previewing());
            else actuator.projectEffect(_write[key],null);
        }
    }

    private function commitPose():Boolean {
        if (!_transition.apply()) return false;
        if (_basis.preparing) previewEffects(true);
        if (!_token.cowboy) commitLower();
        for (var i:Number=0;i<_names.length;i++) _parts[i].transform.matrix=_write[i];
        _probe.ready=true;
        return true;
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
                sqrt(ux*ux+uy*uy),sqrt(lx*lx+ly*ly),uy*lx-ux*ly<0 ? -1 : 1) || !solved.reachable) return;
        GunPoseMath.writeDelta(thigh,thigh,thigh.tx,thigh.ty,thigh.tx,thigh.ty+drop,solved.upperAngle-atan(uy,ux));
        GunPoseMath.writeDelta(shin,shin,shin.tx,shin.ty,solved.elbowX,solved.elbowY,solved.lowerAngle-atan(ly,lx));
    }

    private function renderReload():Boolean {
        var moving:Boolean=_unit.状态==_mode+"行走";
        var dx:Number=moving ? _profile.walkOffset[0] : 0;
        var dy:Number=moving ? _profile.walkOffset[1] : 0;
        // A reload may win before the first normal aim, or overlap a skin refresh.
        for (var n:Number=0;n<(_mode=="双枪" ? 2 : 1);n++) {
            var slot:String=_mode=="双枪" ? (n==0 ? "手枪" : "手枪2") : _mode;
            var gunClip:MovieClip=_man[n==0 ? "枪" : "枪2"];
            var skin:MovieClip=gunClip.枪.装扮;
            if (skin==null || skin!==_unit[slot+"_引用"] || skin.__dressupPlacementIdentity==null) {
                if (_skinTokens[n]!=null) adoptSkin(n,slot,null);
            } else readySkin(n,slot,skin);
        }
        if (!_reload.sample(_write,dx,dy)) return false;
        for (var i:Number=0;i<_names.length;i++) {
            var part:MovieClip=_man[_names[i]];
            if (part==null || part._parent!==_man) return false;
            _parts[i]=part;
        }
        if (_token.cowboy) {
            // The revolvers turn about their wrists, including fractional turns.
            for (var h:Number=0;h<(_mode=="双枪" ? 2 : 1);h++) {
                var gun:Matrix=_write[_index[h==0 ? "枪" : "枪2"]];
                var wrist:Matrix=_write[h==0 ? _index.nearHand : _index.farHand];
                gun.tx=wrist.tx+6*gun.a;
                gun.ty=wrist.ty+6*gun.b;
            }
        } else stageLower(null);
        if (!_transition.sampleReload(_reload.elapsed)) {
            // 几何失败保留上帧整套显示与本实例，下一帧可重算。
            // true 仅表示本次输出已安全处理，不代表开火就绪；资源缺失仍走原 fallback。
            rejectPose();
            return true;
        }
        if (!_token.cowboy) commitLower();
        for (i=0;i<_names.length;i++) _parts[i].transform.matrix=_write[i];
        _reload.showMechanisms(_write);
        if (_root._agentHarnessActive===true && _root.__gunReplaySlot && typeof GunReplayProbe!="undefined")
            GunReplayProbe.record(_unit,_man,_index,_write);
        _probe.reloadSamples++;
        return true;
    }

    // The cowboy's own bind has a relaxed empty arm in single mode. Rotate
    // each occupied hand and its gun together about its own shoulder.
    private function relaxCowboyArm(hand:Number, angle:Number, lift:Number, armed:Boolean):Boolean {
        var arm:Object=_arms[hand];
        var x:Number=arm.sx;var y:Number=arm.sy;
        return stagePart(arm.upperIndex,x,y,x,y+lift,angle)
            && stagePart(arm.foreIndex,x,y,x,y+lift,angle)
            && stagePart(arm.handIndex,x,y,x,y+lift,angle)
            && (!armed || stagePart(_index[hand==0 ? "枪" : "枪2"],x,y,x,y+lift,angle));
    }

    private function renderStandingRest(breath:Number):Boolean {
        var i:Number;
        if (_token.cowboy) {
            var lift:Number=-0.85*breath;
            var dual:Boolean=_mode=="双枪";
            if (!relaxCowboyArm(0,1.45,lift,true)
                    || !relaxCowboyArm(1,dual ? 1.07 : 0,lift,dual)
                    || !stagePart(_index.body,0,0,0,lift,0)
                    || !stagePart(_index.head,0,0,0,lift*0.65,0)) return false;
        } else {
            // Read the intact stand, including the handoff to the far wrist
            // in 手枪2. Neither its equipped slot nor the live skin changes.
            var pose:Array=_profile.relax[1];
            var inhale:Array=_profile.relax[2][0];
            for (i=0;i<_names.length;i++) {
                var row:Array=pose[0][i];
                var m:Matrix=_write[i];
                m.a=row[0];m.b=row[1];m.c=row[2];m.d=row[3];m.tx=row[4];m.ty=row[5]+(inhale[i][5]-row[5])*breath;
            }
            _write[_index.head].ty-=1.4*breath;
            stageLower(pose[1]);
        }
        if (!commitPose()) return false;
        _basis.appliedAngle=0;
        if (_mode=="双枪") _basis.second.appliedAngle=0;
        _basis.reachShiftX=_basis.reachShiftY=0;
        return true;
    }

    public function syncPose():Void {
        if (!live() || _root.暂停 === true) {_basis.valid=false;_probe.ready=false;return;}
        if (_man.换弹标签) {
            _basis.valid=false;_probe.ready=false;
            if (_basis.second!=null) _basis.second.valid=false;
            if (!renderReload()) {
                rejectPose();_probe.fallbacks++;
                PersistentGunMan.fallback(_unit,_token);
            }
            return;
        }
        if (!_basis.preparing) _samplePending=false;
        if (_wasReloading) cancelReload();
        if (_transition.previewing()) previewEffects(false);
        var moving:Boolean=_unit.状态==_mode+"行走";
        var dx:Number=moving ? _profile.walkOffset[0] : 0;
        var dy:Number=moving ? _profile.walkOffset[1] : 0;
        if (!bindCurrentParts(dx,dy)) {rejectPose();return;}
        var mainAngle:Number=_angles[0]; var subAngle:Number=_angles[1];
        var dual:Boolean=_mode=="双枪";
        var sampled:Number=TacticalAimController.sampleAngle(_unit,_man,dual ? "手枪" : _mode);
        if (_transition.begin(Number(_root.帧计时器.当前帧数),_unit,_basis.preparing)) {
            if (!renderStandingRest(_transition.breath)) rejectPose();
            return;
        }
        if (!_token.cowboy) stageLower(null);
        if ((sampled-sampled)==0) mainAngle=sampled;
        // 独立手的失解显示只使用本手姿态袋；射击权仍只认本帧 plan 与实际枪口。
        var first:Object=_basis.independent ? (_basis.plan!=null ? _basis.plan : _basis.displayPlan) : null;
        var second:Object=dual ? (_basis.second.plan!=null ? _basis.second.plan : _basis.second.displayPlan) : null;
        var plan:Object=_basis.independent ? null : _basis.plan;
        if (first!=null) mainAngle=first.angle;
        if (second!=null) subAngle=second.angle;
        var drop:Number=plan!=null && plan.dy>0 && !moving ? plan.dy*0.8 : 0;
        if (plan==null && first==null) {
            if (mainAngle<_posture.minAngle) mainAngle=_posture.minAngle;
            else if (mainAngle>_posture.maxAngle) mainAngle=_posture.maxAngle;
        }
        if (second==null) {
            if (subAngle<_posture.minAngle) subAngle=_posture.minAngle;
            else if (subAngle>_posture.maxAngle) subAngle=_posture.maxAngle;
        }
        var r0:GunRecoilState=_recoil[0]; var r1:GunRecoilState=_recoil[1];
        var rad:Number=0.0174532925199433;
        var a0:Number=(mainAngle+((plan!=null || first!=null) && _basis.preparing ? 0 : r0.pitch))*rad;
        var a1:Number=_mode=="双枪" ? (subAngle+(second!=null && _basis.preparing ? 0 : r1.pitch))*rad : a0;
        var back:Number=r0.back;
        var bx:Number=0; var by:Number=0;
        var otherBack:Number=r1.back;
        var bx2:Number=0; var by2:Number=0;
        if (plan!=null) {
            dx+=plan.dx;dy+=plan.dy;
            // Kick and tuck travel along the bore. Both grips share this translation.
            bx=-(back+plan.tuck)*plan.cos;
            by=-(back+plan.tuck)*plan.sin;
            back=0;
        } else if (first!=null || second!=null) {
            if (first!=null) {
                bx=-(back+first.tuck)*first.cos; by=-(back+first.tuck)*first.sin; back=0;
            }
            if (second!=null) {
                bx2=-(otherBack+second.tuck)*second.cos; by2=-(otherBack+second.tuck)*second.sin; otherBack=0;
            }
        } else dx-=(dual ? r0.back+r1.back : r0.back)*_posture.bodyFollow;
        // Stage the complete upper pose before any display-list write. A failed
        // secondary arm retains the whole last pose and revokes firing readiness.
        for (var i:Number=0;i<_names.length;i++) {
            if (!stagePart(i,0,0,dx,dy,0)) {rejectPose();return;}
        }
        var near:Object=_arms[0]; var far:Object=_arms[1];
        var torsoLean:Number=plan==null ? 0 : plan.lean;
        if (_basis.pistol && torsoLean>0) {
            // A braced pistol can pull the shoulder back across the belt to
            // align a vertical bore. Follow that displacement with the torso
            // only. The two grip targets and muzzle keep their solved pose.
            var waist:Matrix=_bind[_index.pelvis];
            var follow:Number=Math.atan2(plan.dx,waist.ty-near.sy);
            torsoLean=Math.max(-torsoLean,Math.min(torsoLean,follow));
        }
        targetArm(0,a0,back,dx,dy,near.sx,near.sy);
        if (_token.cowboy && !dual) targetArm(1,0,0,dx,dy,far.sx,far.sy);
        else targetArm(1,a1,dual ? otherBack : back,dx,dy,
            _mode=="双枪" ? far.sx : near.sx,_mode=="双枪" ? far.sy : near.sy);
        if (plan!=null) {
            GunPoseMath.turnSocket(far.target,near.sx+dx,near.sy+dy,plan.turn);
            near.target.wx+=bx; near.target.wy+=by;
            far.target.wx+=bx; far.target.wy+=by;
            if (!stagePart(_index.body,near.sx,near.sy,near.sx+dx,near.sy+dy,torsoLean)
                    || !stagePart(_index.backBlade,near.sx,near.sy,near.sx+dx,near.sy+dy,torsoLean)
                    || !stagePart(_index.pelvis,0,0,dx-plan.dx,dy-plan.dy+drop,torsoLean*0.15)) {rejectPose();return;}
        }
        if (_basis.independent) {
            near.target.wx+=bx; near.target.wy+=by;
            far.target.wx+=bx2; far.target.wy+=by2;
        }
        var sx:Number=0;var sy:Number=0;
        _solveFrame=Number(_root.帧计时器.当前帧数);
        // One held long gun / braced pistol has one rigid transform and two grips.
        if (!_basis.independent) {
            if (!fitArms(near.target,far.target)) {rejectPose();return;}
            sx=_fit.dx;sy=_fit.dy;
        }
        if (!solveArm(0,sx,sy) || !solveArm(1,sx,sy)) {rejectPose();return;}
        var pivotX:Number=near.sx;var pivotY:Number=near.sy;
        if (!stagePart(_index["枪"],pivotX,pivotY,pivotX-back*Math.cos(a0)+dx+bx+sx,pivotY-back*Math.sin(a0)+dy+by+sy,a0)) {rejectPose();return;}
        if (_mode=="双枪") {
            if (!stagePart(_index["枪2"],far.sx,far.sy,far.sx-otherBack*Math.cos(a1)+dx+bx2,far.sy-otherBack*Math.sin(a1)+dy+by2,a1)) {rejectPose();return;}
        }
        var head:Matrix=_bind[_index.head];
        var hx:Number=head.tx+dx; var hy:Number=head.ty+dy;
        if (plan!=null) {
            if (!stagePart(_index.head,near.sx,near.sy,near.sx+dx,near.sy+dy,torsoLean)) {rejectPose();return;}
            hx=_write[_index.head].tx; hy=_write[_index.head].ty;
        }
        if (!stagePart(_index.head,head.tx,head.ty,hx,hy,mainAngle*rad*_posture.headFollow+torsoLean)) {rejectPose();return;}
        if (drop>0.001) {
            // PlayerGunPoseProfile.lower order: near shin/foot/thigh then far shin/foot/thigh.
            bendLeg(3,1,2,drop);
            bendLeg(6,4,5,drop);
        }
        var motion:GunMechanismPose=_mechanisms[0];
        var frame:Number=Number(_root.帧计时器.当前帧数);
        // A prepared sample owns the unmodified bore and trigger hand. Keep
        // the same accessory contact on the far arm in both paths, including
        // when a late mouse/cadence callback is this frame's last paint.
        var preparing:Boolean=_basis.preparing===true;
        // Supply the new destination before the transition blends it, or a
        // support grip would snap in one frame just after a raise/reload.
        if (motion!=null) {
            if (_mode=="长枪") {
                // Tactical solutions have their own projected vector. Never
                // substitute a discrete keyboard direction into these shots.
                var keyboard:Boolean=plan==null && first==null && (sampled-sampled)!=0;
                if (preparing) _keySample=keyboard;
                if (!keyboard) _followUntil=-1;
                motion.setBoreCorrection(_bind[_index["枪"]],keyboard ? (_keyBore-mainAngle)*rad : NaN);
            }
            motion.support(_write,frame,preparing,r0.back,(plan!=null || first!=null) && preparing ? 0 : r0.pitch);
        }
        if (dual && _mechanisms[1]!=null)
            _mechanisms[1].support(_write,frame,preparing,r1.back,second!=null && preparing ? 0 : r1.pitch);
        if (!commitPose()) {rejectPose();return;}
        if (motion!=null) motion.showFire(frame);
        if (dual && _mechanisms[1]!=null) _mechanisms[1].showFire(frame);
        // 只记录真正提交的姿态；失败的暂存不能更新实际枪口的描述。
        _basis.appliedAngle=a0/rad;
        if (dual) _basis.second.appliedAngle=a1/rad;
        _basis.reachShiftX=sx;_basis.reachShiftY=sy;
        solves++;
        _probe.solves=solves;_probe.rejected=rejected;
    }
}
