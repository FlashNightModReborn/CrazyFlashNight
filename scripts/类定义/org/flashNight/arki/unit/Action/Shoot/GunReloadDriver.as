import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.*;

/**
 * One clock per live gun container. Progress is in the source artist's frames.
 * Only ReloadManager may decide a reload, spend ammo, switch hands or interrupt.
 * The render path never advances the clock or calls an ammunition callback.
 */
class org.flashNight.arki.unit.Action.Shoot.GunReloadDriver {
    private var _man:MovieClip;
    private var _token:Object;
    private var _mode:String;
    private var _plan:Object;
    private var _section:Object;
    private var _tracks:Array;
    private var _mechanisms:Array;
    private var _transition:GunPoseTransition;
    private var _carrier:Number;
    private var _cowboyRifle:Boolean;
    private var _dual:Boolean;
    private var _hand:Number;
    private var _magTicket:Object;
    private var _last:Number;
    private var _serial:Number;
    private var _priming:Boolean;
    private var _carry:Number;
    private var _limited:Boolean;
    private var _active:Boolean;
    private var _identity:Object;
    private var _held:Number;
    private var _release:Number;
    public var frameIndex:Number;
    public var position:Number;
    public var elapsed:Number;

    public function GunReloadDriver(man:MovieClip, mode:String, cowboy:Boolean, cfg:Object) {
        _man=man; _mode=mode; _token=man.__gunPoseToken;
        _dual=mode=="双枪";
        _cowboyRifle=cfg!=null;
        _serial=0; _active=false;
        _plan=GunReloadData.schedule(mode);
        if (_cowboyRifle) {
            // Existing cowboy poses are zero-based shoulder-relative samples.
            // The final pose is displayed for one tick before the return.
            var s:Number=cfg.reloadStart;
            _plan={sections:[{start:s,loop:s+1,gate:s+8,limit:cfg.reloadCommit,
                commit:cfg.reloadCommit,audio:[]}],finish:cfg.reloadEnd+1,tail:0,sounds:[]};
        } else {
            _tracks=GunReloadData.tracks(mode,cowboy);
        }
        man.__reloadDriver=this;
    }

    // The persistent rig owns these two slots. Cowboy rifle/legacy paths leave them absent.
    public function useMechanisms(slots:Array,transition:GunPoseTransition):Void {
        _transition=transition;
        _mechanisms=slots;
    }

    public function owns():Boolean {
        return _man!=null && _man.__reloadDriver===this && _man.__gunPoseToken===_token
            && _man._parent.man===_man && _man._parent.攻击模式==_mode && !_token.retired;
    }

    public function active():Boolean {
        return _active && owns() && _man.换弹标签 && _man.__reloadIdentity===_identity;
    }

    // A flying magazine is cosmetic. Only a successful commit may stamp it on the ground.
    private function discardPending():Void {
        if (_magTicket!=null && _magTicket.decal!=null && _magTicket.decal.state===0)
            _magTicket.decal.state=-1;
    }

    // ReloadManager stops this driver before calling the pose cancellation
    // hook. Position survives stop(), unlike the active flag and the ticket.
    public function betweenGrips():Boolean {
        return _section!=null && elapsed>0 && position<_section.commit;
    }

    public function stop():Void {
        discardPending();
        _serial++;
        _active=false;
        _magTicket=null;
        _identity=null;
    }

    public function dispose():Void {
        stop();
        if (_man.__reloadDriver===this) delete _man.__reloadDriver;
        _mechanisms=null;
        _transition=null;
        _man=null;
    }

    public function start(label:String):Void {
        if (!owns() || !_man.换弹标签) return;
        _active=true; elapsed=0;
        var session:Object=_man._parent.__tacticalAimSession;
        _held=0;
        if (session!=null) {
            _held=(session.trigger ? 1 : 0) | (session.secondary ? 2 : 0);
            _release=session.pointer.lastReleaseSequence;
            session.trigger=session.secondary=session.mouseFacing=session.manualValid=false;
        }
        _last=Number(_root.帧计时器.当前帧数);
        if (_dual && _man.dualReloadStartHand==undefined) {
            _man.dualReloadStartHand=label=="副手换弹匣" ? "副手" : "主手";
            delete _man._dualReloadFirstInitStartFrame;
        }
        section(_dual && label=="副手换弹匣" ? 1 : 0);
        _identity=_man.__reloadIdentity;
        _man.__gunPoseProbe.reloadPosition=position;
    }

    private function section(index:Number):Void {
        discardPending();
        _hand=index;
        _section=_plan.sections[index];
        _serial++;
        _limited=true;
        _priming=!_cowboyRifle;
        _carry=0;
        position=frameIndex=_section.start;
        if (_dual) {
            ReloadManager.initDualGunReloadBurden(_man,position,_section.gate,_section.loop,_section.limit,_section.audio);
        } else {
            ReloadManager.initReloadBurden(_man,position,_section.gate,_section.loop,_section.limit,_section.audio);
        }
        // New only on a real hand boundary, never on a seek or a visual
        // refresh. Tactical and empty magazine changes use the same path.
        var slot:String=_dual ? (index==0 ? "手枪" : "手枪2") : _mode;
        var item:Object=_man._parent[slot].value;
        var skin:MovieClip=_man._parent[slot+"_引用"];
        _magTicket={value:item,slot:slot,consumed:false,loops:0,casesDone:false,gatePassed:false,
            spent:item!=null ? Math.max(0,item.shot|0) : 0,
            rearFirst:skin.枪口位置1!=null && skin.枪口位置===skin.枪口位置1,
            empty:item!=null && item.shot>=_man._parent[slot+"弹匣容量"]};
    }

    /** Synchronous destinations selected by the existing ammo rules. No target
     * frame is replayed and no remainder from a previous loop can escape. */
    public function redirect(destination:Object):Void {
        if (!active()) return;
        _serial++;
        _carry=0;
        _priming=false;
        _limited=destination==_section.loop;
        if (_limited && _magTicket!=null) _magTicket.loops++;
        position=frameIndex=destination=="换弹结束" ? _plan.tail : Number(destination);
        _man.__gunPoseProbe.reloadPosition=position;
    }

    // Filter only the designated rack sample on a live visual mechanism.
    // Keep the XFL cursor, time pins and native/manual subweapon owners.
    private function allowCue(frame:Number):Boolean {
        if (_mechanisms==null || _magTicket==null) return true;
        var motion:GunMechanismPose=_mechanisms[_hand];
        if (motion==null || (_mode=="长枪" && LongGunSubWeaponCore.isManualReloadRequest(_man))) return true;
        var unit:MovieClip=_man._parent;
        var slot:String=_magTicket.slot;
        var skin:MovieClip=unit[slot+"_引用"];
        if (skin==null || skin.__gunParts==null || !motion.allowReload(unit,slot)) return true;
        var rule:Object=skin.__gunParts.visualTuning;
        if (rule==null || frame!=(_dual ? rule.dualRack : rule.rack)) return true;
        var sound:Boolean=motion.rackCue(_magTicket.empty);
        if (_root._agentHarnessActive) {
            var p:Object=_man.__gunPoseProbe;
            if (sound) p.rackSounds=(p.rackSounds|0)+1;
            else p.rackSkips=(p.rackSkips|0)+1;
        }
        return sound;
    }

    private function eventAt(n:Number):Void {
        var man:MovieClip=_man;
        var probe:Object=man.__gunPoseProbe;
        probe.reloadPosition=n;
        if (n==_section.gate) {
            // Only this event can choose the paid insert loop on a hybrid
            // feed. Interpolated poses can be a fraction of a frame ahead.
            if (_magTicket!=null) _magTicket.gatePassed=true;
            if (_dual) ReloadManager.handleDualGunReloadGate(man);
            else ReloadManager.handleReloadGate(man);
            return;
        }
        if (n==_section.commit) {
            // The callback can redirect, retire the pose or advance to another hand.
            var op:Object=_magTicket;
            var oldSpent:Number=op.value.shot;
            var actor:MovieClip=man._parent;
            if (!_dual) man.换弹匣();
            else if (_hand==0) man.主手换弹匣();
            else man.副手换弹匣();
            if (op.decal!=null) op.decal.state=actor!=null && actor[op.slot]!=null
                && op.value!=null && op.value===actor[op.slot].value && op.value.shot<oldSpent ? 1 : -1;
            return;
        }
        if (_dual && _hand==0 && n==_plan.sections[1].start) {
            section(1);
            return;
        }
        if (n==_plan.finish) {
            stop();
            man.结束换弹();
            return;
        }
        var sounds:Array=_plan.sounds;
        for (var i:Number=0;i<sounds.length;i++) {
            if (n==sounds[i][0] && man.__reloadSounds!=null) {
                // A stopped, audio-only subclip. It never moves the firing container.
                var cue:Number=sounds[i][1];
                if (!allowCue(cue)) return;
                var bank:MovieClip=man.__reloadSounds;
                // A cancelled reload can leave the bank on the first cue of
                // the next reload. AVM1 will not re-enter a stopped frame.
                // Frame 1 is silent. Never seek the gun body or ammo clock.
                if (bank._currentframe==cue) bank.gotoAndStop(1);
                bank.gotoAndStop(cue);
                probe.reloadCue=n;
                return;
            }
        }
    }

    // An inherited automatic trigger must not abort its own empty reload.
    // Only poll admitted buttons. The regular shot entry still re-solves aim,
    // validates muzzle identity, rate, resources and the semi-auto release.
    private function interruptPointer():Boolean {
        var unit:Object=_man._parent;
        if (unit.__tacticalAimSession==null) return false;
        var p:Object=TacticalAimController.reloadPointer(unit,_man);
        if (p==null) return false;
        if (_release!==p.lastReleaseSequence) _held=0;
        _release=p.lastReleaseSequence;
        var down:Number=((p.trigger==1 || p.trigger==2) ? 1 : 0) | ((p.secondary==1 || p.secondary==2) ? 2 : 0);
        var fresh:Number=down & ~_held;
        _held=down;
        if ((fresh & 1) && !unit.动作A && ReloadManager.tryCancelForFire(_man,unit,_dual ? "手枪" : _mode)) return true;
        if ((fresh & 2) && !unit.动作B && (_dual || (_mode=="长枪" && LongGunSubWeaponCore.hasSubweapon(unit))))
            return ReloadManager.tryCancelForFire(_man,unit,_dual ? "手枪2" : "长枪副武器");
        return false;
    }

    /** Invoked once from the owning rig, after movement and pistol commands. */
    public function advance(frame:Number):Void {
        if (!active() || _root.暂停 || !(frame>_last)) return;
        _last=frame;
        if (_man.reloadWeaponValue!=null &&
            _man.reloadWeaponValue!==_man._parent[_dual ? _man.dualReloadWeaponType : _mode].value) {
            ReloadManager.cancelReload(_man,true);
            return;
        }
        if (ReloadManager.handleReloadInput(_man,_man._parent) || !active() || interruptPointer()) return;
        elapsed++;
        if (_priming) {_priming=false;return;}
        var amount:Number=_man.reloadBurden;
        if (!(amount>0) || !isFinite(amount)) amount=100;
        // Keep the old controller's exact order of floating point operations.
        // A rounded display position must never advance the ammunition clock.
        var progress:Number=_limited ? _carry+100/amount : 1;
        var steps:Number=Math.floor(progress);
        _carry=progress-steps;
        var until:Number=frameIndex+steps;
        if (_limited) {
            until=Math.min(until,_section.limit);
            var pins:Array=_man.reloadAudioFrames;
            for (var i:Number=0;pins!=null && i<pins.length;i++) {
                var pin:Number=pins[i];
                if (pin>frameIndex && pin<until) {
                    _carry+=until-pin;
                    until=pin;
                    break;
                }
            }
        }
        var id:Number=_serial;
        for (var n:Number=frameIndex+1;n<=until;n++) {
            position=frameIndex=n;
            if (n==_section.limit) {_limited=false;_carry=0;}
            eventAt(n);
            if (_serial!=id || !active()) return;
        }
        position=frameIndex+(_carry<1 ? _carry : 0);
        _man.__gunPoseProbe.reloadPosition=position;
    }

    /** Keys are [frame,easing,a,b,c,d,tx,ty]. Interpolate in a rotating
     * basis so a mirrored or skewed arm cannot collapse mid-turn. */
    public function sample(out:Array,dx:Number,dy:Number):Boolean {
        if (_tracks==null || _tracks.length!=out.length || !active()) return false;
        // One guard pose for both hands. The original two-arm dip would
        // otherwise play a second time underneath the individual hand motion.
        // Gate the arm target as well as the moving artwork. A transformed
        // or skill-owned native gun must retain its own authored body track.
        var motion:GunMechanismPose=_mechanisms==null ? null : _mechanisms[_hand];
        var activeHand:Boolean=motion!=null && motion.allowReload(_man._parent,_magTicket.slot)
            && !(_mode=="长枪" && LongGunSubWeaponCore.isManualReloadRequest(_man));
        var paired:Boolean=_dual && activeHand;
        var poseAt:Number=paired ? _plan.sections[0].start : position;
        for (var i:Number=0;i<out.length;i++) {
            var r:Array=_tracks[i];
            var a:Number=0;
            while (a+8<r.length && r[a+8]<=poseAt) a+=8;
            var b:Number=a+8;
            var m:Matrix=out[i];
            if (b>=r.length || poseAt<=r[a] || r[a+1]==2) {
                m.a=r[a+2]; m.b=r[a+3]; m.c=r[a+4]; m.d=r[a+5];
                m.tx=dx+r[a+6]; m.ty=dy+r[a+7];
                continue;
            }
            var t:Number=(poseAt-r[a])/(r[b]-r[a]);
            t+=r[a+1]*t*(1-t);
            var k:Number=1-t;
            var delta:Number=Math.atan2(r[a+2]*r[b+3]-r[a+3]*r[b+2],r[a+2]*r[b+2]+r[a+3]*r[b+3]);
            var ca:Number=k*Math.cos(delta*t);var sa:Number=k*Math.sin(delta*t);
            var cb:Number=t*Math.cos(-delta*k);var sb:Number=t*Math.sin(-delta*k);
            m.a=ca*r[a+2]-sa*r[a+3]+cb*r[b+2]-sb*r[b+3];
            m.b=sa*r[a+2]+ca*r[a+3]+sb*r[b+2]+cb*r[b+3];
            m.c=ca*r[a+4]-sa*r[a+5]+cb*r[b+4]-sb*r[b+5];
            m.d=sa*r[a+4]+ca*r[a+5]+sb*r[b+4]+cb*r[b+5];
            m.tx=dx+k*r[a+6]+t*r[b+6];m.ty=dy+k*r[a+7]+t*r[b+7];
        }
        // Keep sampling repeatable, including the guide-track oracle. The render
        // owner publishes the parts only after approving the whole upper pose.
        // Blend towards the final working wrist from the entry frame.
        // Delaying IK until the blend expires creates a large one-frame jump.
        if (activeHand) motion.sampleReload(out,position,_section,_man.perRoundReload==true,true,_magTicket.empty,_magTicket);
        _carrier=paired && motion.braced() ? _hand : -1;
        if (_transition!=null) _transition.guideReload(out,elapsed,activeHand,_man.reloadBurden,_carrier);
        return true;
    }

    public function showMechanisms(rows:Array):Void {
        if (_mechanisms==null) return;
        for (var i:Number=0;i<_mechanisms.length;i++) {
            var motion:GunMechanismPose=_mechanisms[i];
            if (motion==null) continue;
            if (i==_hand && !(_mode=="长枪" && LongGunSubWeaponCore.isManualReloadRequest(_man))) {
                if (_dual) motion.alignBelt(rows,false);
                motion.showReload(_man._parent,_magTicket.slot,_magTicket);
            } else {
                motion.reset();
                if (_dual && _carrier==_hand) motion.alignBelt(rows,true);
            }
        }
    }
}
