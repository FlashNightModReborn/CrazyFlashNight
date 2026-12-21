import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/** 负责持枪上身实例的挂载、复用和退役。武器时序仍由射击和换弹逻辑持有。 */
class org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan {
    public static function eligible(unit:Object):Boolean {
        return unit.兵种 == "主角-男" && GunRigPolicy.controls(unit);
    }

    public static function matches(unit:Object):Boolean {
        var token:Object = unit.__persistentGunToken;
        var man:Object = unit.man;
        if (token == null || token.retired || token.actor !== unit || token.mode != unit.攻击模式
                || man == null || man.__gunPoseToken !== token || man.__persistentGunMode != token.mode
                || man._parent !== unit) return false;
        if (token.mode == "双枪") return token.primary === unit.手枪 && token.secondary === unit.手枪2;
        return token.primary === unit[token.mode];
    }

    // #503 装备槽可能已写入新物品。先认当前身体，待装扮初始化完成后再比物品身份。
    private static function ownsReadyBody(unit:MovieClip, token:Object):Boolean {
        if (token == null || token.retired || token.ready !== true || token.actor !== unit
                || unit.__persistentGunToken !== token || !eligible(unit)
                || unit.__stateGotoLabel != "容器" || unit.__stateTransitionJob.callback != null
                || unit.__stateTransitionJob.gotoLabel != null || !(unit.hp > 0)) return false;
        var man:MovieClip = unit.man;
        return man._parent === unit && man._name == "man" && man.__isDynamicMan === true
            && man.__gunPoseToken === token && man.__persistentGunMode == token.mode
            && man.getDepth() == 0 && unit.getInstanceAtDepth(0).__gunPoseToken === token;
    }

    public static function captureEquipmentOwner(unit:MovieClip):Object {
        var token:Object = unit.__persistentGunToken;
        if (!ownsReadyBody(unit, token) || unit.攻击模式 != token.mode) return null;
        return unit.状态 == token.mode + "站立" || unit.状态 == token.mode + "行走" ? token : null;
    }

    private static function needsEquipmentExit(unit:MovieClip, token:Object):Boolean {
        if (!ownsReadyBody(unit, token)) return false;
        var equipped:Boolean = token.mode == "双枪" ? !!(unit.手枪 && unit.手枪2) : !!unit[token.mode];
        if (!equipped) return unit.攻击模式 == "空手" && unit.状态 == "空手站立";
        return unit.攻击模式 == token.mode && (unit.状态 == token.mode + "站立" || unit.状态 == token.mode + "行走")
            && !matches(unit);
    }

    /** 在完整属性事务的既有出口执行。由状态机统一取消装填、退役与重挂。 */
    public static function incompatibleEquipmentExit(unit:MovieClip, token:Object):Function {
        if (!needsEquipmentExit(unit, token)) return null;
        return function(man:MovieClip, target:MovieClip, interrupted:Boolean):Void {
            if (target === unit && man.__gunPoseToken === token && PersistentGunMan.needsEquipmentExit(target, token)) {
                StateTransition.apply(target, target.状态);
            }
        };
    }

    public static function enter(unit:MovieClip, mode:String):Boolean {
        if (!eligible(unit) || unit.攻击模式 != mode) return false;
        var profile:Object = PlayerGunPoseProfile.get(mode);
        if (profile == undefined) return false;
        var transform:Array = profile.unitBind;
        var token:Object = {actor:unit, mode:mode, retired:false, ready:false,
            primary:mode == "双枪" ? unit.手枪 : unit[mode], secondary:unit.手枪2};
        unit.__persistentGunToken = token;
        var init:Object = {__isDynamicMan:true, __gunPoseToken:token, __persistentGunMode:mode,
            _x:transform[4], _y:transform[5], _xscale:transform[0]*100, _yscale:transform[3]*100};
        var result:Object = ContainerAttachAction.attach(unit, ContainerSpec.KIND_FIREARM, mode, init);
        if (result.status != ContainerAttachAction.STATUS_OK) {
            token.retired = true;
            if (unit.__persistentGunToken === token) delete unit.__persistentGunToken;
            // 缺少链接元件只回退一次，记录原因以区分挂载、初始化和换弹失败。
            unit.__gunRigFault = "attach:"+mode+":"+result.status;
            unit.__gunRigUnavailable = true;
            return false;
        }
        unit.__persistentGunAttachCount = (Number(unit.__persistentGunAttachCount) || 0) + 1;
        return true;
    }

    /** 牛仔专用的静态上身。手枪装扮仍由与玩家相同的引用管理器注册。 */
    public static function initializeCowboy(man:MovieClip,mode:String):Void {
        var unit:MovieClip=man._parent;
        man.stop();
        if (unit.man!==man || unit.兵种!="主角-牛仔" || unit.攻击模式!=mode
                || !GunRigPolicy.controls(unit)
                || (mode!="手枪" && mode!="手枪2" && mode!="双枪")) return;
        var lower:MovieClip=unit.__pistolLower;
        lower.状态改变=function():Void {
            this._parent.状态改变(this._parent.攻击模式+"站立");
        };
        lower.动画完毕=function():Void {this._parent.动画完毕();};
        syncCowboyLower(unit);
        var dual:Boolean=mode=="双枪";
        var token:Object={actor:unit,mode:mode,retired:false,ready:false,cowboy:true,
            primary:dual ? unit.手枪 : unit[mode],secondary:unit.手枪2};
        unit.__persistentGunToken=token; man.__gunPoseToken=token; man.__persistentGunMode=mode;
        unit.__persistentGunAttachCount=(Number(unit.__persistentGunAttachCount)||0)+1;
        for (var h:Number=0;h<(dual ? 2 : 1);h++) {
            var slot:String=dual ? (h==0 ? "手枪" : "手枪2") : mode;
            var gun:MovieClip=man[h==0 ? "枪" : "枪2"];
            var holder:MovieClip=gun.createEmptyMovieClip("枪",1);
            DressupReferenceManager.attach(holder,unit[slot+"_装扮"],"装扮",slot+"_引用");
        }
        man.onEnterFrame=function():Void {
            delete this.onEnterFrame;
            org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan.initialize(this,this.__persistentGunMode);
        };
    }

    /** 这些标签没有旧版牛仔控制器。只读在役玩家键位，不把 K 同时写入下蹲。 */
    private static function syncCowboyLower(unit:MovieClip):Void {
        var mode:String=unit.攻击模式;
        var pose:Number=unit.状态==mode+"行走" ? 2 : (unit.状态==mode+"蹲" ? 3 : (unit.状态==mode+"跑" ? 4 : 1));
        unit.__pistolLower.gotoAndStop(pose);
    }
    public static function readCowboyInput(unit:MovieClip,man:MovieClip):Void {
        var anchor:MovieClip=unit.__pistolLower.man2.anchor;
        man._x=anchor==null ? 0 : anchor._x;
        man._y=anchor==null ? 0 : anchor._y;
        if (_root.控制目标全自动 || unit.操控编号==-1 || unit._name!=_root.控制目标) return;
        var input:Object=_root.GameInput;
        var passive:Boolean=input!=null && input.passiveActive===true;
        if (passive && (!input.isInputAdmitted() || !input.isCurrentActor(unit))) {
            unit.动作A=unit.动作B=unit.动作C=false;
            unit.左行=unit.右行=unit.上行=unit.下行=0;
            return;
        }
        var harness:Object=!passive && _root._agentHarnessActive===true ? _root._agentHarnessBridge : null;
        unit.下蹲=false;
        unit.动作A=PersistentGunMan.down(unit,unit.A键,passive,harness);
        unit.动作B=PersistentGunMan.down(unit,unit.B键,passive,harness);
        unit.动作C=PersistentGunMan.down(unit,unit.C键,passive,harness);
        unit.左行=PersistentGunMan.down(unit,unit.左键,passive,harness) ? 1 : 0;
        unit.右行=PersistentGunMan.down(unit,unit.右键,passive,harness) ? 1 : 0;
        unit.上行=PersistentGunMan.down(unit,unit.上键,passive,harness) ? 1 : 0;
        unit.下行=PersistentGunMan.down(unit,unit.下键,passive,harness) ? 1 : 0;
    }

    private static function down(unit:MovieClip,code:Number,passive:Boolean,harness:Object):Boolean {
        if (passive) return _root.GameInput.getActorPress(unit,code)>0;
        return Key.isDown(code) || (harness!=null && harness.isKeyDown(code));
    }

    public static function initialize(man:MovieClip, mode:String):Void {
        var unit:MovieClip = man._parent;
        var token:Object = man.__gunPoseToken;
        if (token == null || token.retired || token.actor !== unit || unit.__persistentGunToken !== token
                || unit.man !== man || token.mode != mode || unit.攻击模式 != mode) return;
        if (token.ready) return;
        var initName:String = "初始化" + mode + "射击函数";
        var fn:Function = _root.主角函数[initName];
        if (typeof fn != "function") {token.failure="initializer:"+initName;fallback(unit,token);return;}
        man[initName] = fn;
        man[initName]();
        var ready:Boolean = typeof man.开始换弹 == "function";
        if (mode == "双枪") ready = ready && typeof man.主手开始射击 == "function" && typeof man.副手开始射击 == "function";
        else ready = ready && typeof man.开始射击 == "function";
        if (!ready || !matches(unit)) {
            token.failure="init:"+ready+":"+matches(unit)+":"+typeof(man.开始换弹)+":"+typeof(man.开始射击);
            fallback(unit,token);return;
        }
        token.ready = true;
        // Constructor hooks are class closures, not closures on a retiring frame.
        var rig:PersistentGunRig = new PersistentGunRig(unit, man, mode, token);
        man.__persistentGunRig = rig;
        rig.syncPose();
        if (token.retired || unit.__persistentGunToken !== token || man.__gunPoseToken !== token) return;
        man.gotoAndStop("空闲");
    }

    /** Missing initialization is a one-way fallback, never an attach retry loop. */
    public static function fallback(unit:MovieClip, token:Object):Void {
        if (unit.__persistentGunToken !== token || token.retired) return;
        unit.__gunRigFault=token.mode+":"+(token.failure==null ? "reload-pose" : token.failure);
        if (token.cowboy) {
            unit.__cowboyPistolFault=token.failure==null ? "missing-guide" : token.failure;
            unit.__gunRigUnavailable=true;
            StateTransition.apply(unit,"空手站立");
            return;
        }
        unit.__gunRigUnavailable=true;
        StateTransition.apply(unit,unit.状态);
    }

    public static function updatePose(unit:MovieClip):Void {
        if (!matches(unit)) return;
        if (unit.__persistentGunToken.cowboy) syncCowboyLower(unit);
        var rig:PersistentGunRig = unit.man.__persistentGunRig;
        if (rig != undefined) rig.syncPose();
    }

    public static function retire(unit:MovieClip, man:Object):Void {
        var token:Object = man.__gunPoseToken;
        if (token == null || man.__persistentGunMode == undefined) return;
        token.retired = true;
        token.ready = false;
        if (unit.__persistentGunToken === token) delete unit.__persistentGunToken;
        ShootCore.cleanup(unit, true);
        var rig:PersistentGunRig = man.__persistentGunRig;
        if (rig != undefined) rig.dispose();
        DressupReferenceManager.retirePersistentMan(unit, token);
    }
}
