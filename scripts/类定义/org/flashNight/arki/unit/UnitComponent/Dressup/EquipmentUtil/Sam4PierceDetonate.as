class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate {
    private static var DEVASTATOR_BULLET:String = "毁灭者穿刺榴弹";

    private static var _hitCallback:Function;
    private static var _mapCallback:Function;
    private static var _flightFrame:Function;

    private static function getHitCallback():Function {
        if (_hitCallback == null) {
            _hitCallback = function():Boolean {
                return Sam4PierceDetonate.handleHit(this);
            };
        }
        return _hitCallback;
    }

    private static function getMapCallback():Function {
        if (_mapCallback == null) {
            _mapCallback = function():Boolean {
                return Sam4PierceDetonate.handleMapHit(this);
            };
        }
        return _mapCallback;
    }

    private static function getFlightFrame():Function {
        if (_flightFrame == null) {
            _flightFrame = function():Boolean {
                if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true
                        || this._samDetonated === true || Sam4PierceDetonate.advanceTimeout(this)) return false;
                return this.__sam4Precheck();
            };
        }
        return _flightFrame;
    }

    /** Call on a single shot's props before BulletFactory prepares or attaches the projectile. */
    public static function attachToProps(prop:Object, pierceLimit:Number, timeoutMs:Number, chargeStage:Number):Void {
        prop.sam4PierceLimit = pierceLimit > 0 && isFinite(pierceLimit) ? Math.floor(pierceLimit) : 0;
        prop.pierceLimit = prop.sam4PierceLimit;
        prop.sam4TimeoutMs = timeoutMs > 0 && isFinite(timeoutMs) ? timeoutMs : 0;
        prop.samChargeStage = chargeStage >= 1 && isFinite(chargeStage) ? Math.min(3, Math.floor(chargeStage)) : 1;
        prop.击中时触发函数 = getHitCallback();
        prop.击中地图时触发函数 = getMapCallback();
    }

    /** Factory seam after attachMovie and bindLifecycle. XML may have supplied its own pierceLimit. */
    public static function bindFlight(bullet:Object):Void {
        if (bullet.__sam4PierceFlight === true) return;
        bullet.__sam4PierceFlight = true;
        bullet.pierceLimit = bullet.sam4PierceLimit;
        bullet.__sam4HitsRemaining = bullet.sam4PierceLimit;
        if (bullet.子弹种类 == "SBC穿刺铀制炮弹") {
            org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile.bind(bullet);
            return;
        }
        if (!(bullet.sam4TimeoutMs > 0)) return;

        #include "../macros/STATE_LONG_RANGE.as"
        bullet.stateFlags |= STATE_LONG_RANGE;
        var fps:Number = _root.帧计时器.帧率;
        if (!(fps > 0) || !isFinite(fps)) fps = 30;
        bullet.__sam4FramesLeft = Math.ceil(bullet.sam4TimeoutMs * (fps / 1000));
        bullet.__sam4Precheck = bullet.onEnterFrame;
        bullet.onEnterFrame = getFlightFrame();
    }

    public static function advanceTimeout(bullet:Object):Boolean {
        if (_root.暂停 || bullet._samDetonated === true || !(bullet.__sam4FramesLeft > 0)) return false;
        bullet.__sam4FramesLeft--;
        return bullet.__sam4FramesLeft == 0 && triggerVanish(bullet);
    }

    public static function handleHit(bullet:Object):Boolean {
        if (bullet._samDetonated === true) return false;
        // The queue also increments hitCount on MISS/NULL. Only actual hits reach this callback.
        if (bullet.__sam4HitsRemaining > 0) {
            bullet.__sam4HitsRemaining--;
            if (bullet.__sam4HitsRemaining == 0) return triggerVanish(bullet);
        }
        return bullet.hitTarget.hp > 0 && triggerVanish(bullet);
    }

    public static function handleMapHit(bullet:Object):Boolean {
        return triggerVanish(bullet);
    }

    /** Claim the transition before jumping. The XFL's 消失 frame owns the blast and removal. */
    public static function triggerVanish(bullet:Object):Boolean {
        if (bullet == null || bullet._samDetonated === true || typeof bullet.gotoAndPlay != "function") return false;
        bullet._samDetonated = true;
        bullet.击中时触发函数 = false;
        bullet.击中地图时触发函数 = false;
        delete bullet.onEnterFrame;
        delete bullet.__sam4Precheck;
        bullet.gotoAndPlay("消失");
        return true;
    }

    public static function initDevastator(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.devastatorSlot = ref.装备类型 || "长枪";
        ref.item = unit[ref.devastatorSlot];
        ref.pierceLimit = param.pierceLimit !== undefined ? Number(param.pierceLimit) : 3;
        ref.kickUntil = 0;
        if (ref.devastatorSlot != "长枪") {
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, prepareDualDevastator, commitDualDevastator);
            return;
        }
        if (unit.__sam4A24 != null) disposeDevastator(unit.__sam4A24);
        ref.originalFire = unit.长枪射击;
        ref.fire = createDevastatorFire(ref);
        unit.__sam4A24 = ref;
        unit.长枪射击 = ref.fire;
        ref.生命周期函数列表.push({动作:disposeDevastator, 额外参数:ref});
    }

    private static function prepareDualDevastator(ref:Object, muzzle:MovieClip, props:Object):Object {
        if (props.子弹种类 != DEVASTATOR_BULLET) return null;
        var shot:Object = _root.对象浅拷贝(props);
        attachToProps(shot, ref.pierceLimit, 0, 1);
        return {props:shot};
    }

    private static function commitDualDevastator(ref:Object, shot:Object):Void {
        ref.kickUntil = _root.帧计时器.当前帧数 + 2;
        tickDevastator(ref);
    }

    private static function createDevastatorFire(ref:Object):Function {
        return function(muzzle:MovieClip, props:Object):Boolean {
            var unit:MovieClip = ref.自机;
            if (!Sam4PierceDetonate.ownsDevastator(ref) || unit.攻击模式 != "长枪"
                    || props.子弹种类 != Sam4PierceDetonate.DEVASTATOR_BULLET) return ref.originalFire.call(this, muzzle, props);
            var shot:Object = _root.对象浅拷贝(props);
            Sam4PierceDetonate.attachToProps(shot, ref.pierceLimit, 0, 1);
            var fired:Boolean = ref.originalFire.call(this, muzzle, shot);
            if (fired && Sam4PierceDetonate.ownsDevastator(ref)) {
                ref.kickUntil = _root.帧计时器.当前帧数 + 2;
                Sam4PierceDetonate.tickDevastator(ref);
            }
            return fired;
        };
    }

    private static function ownsDevastator(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        if (ref.devastatorSlot != "长枪") return org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(ref.gunBinding);
        return unit.__sam4A24 === ref && unit.长枪 === ref.item && unit.version === ref.版本号;
    }

    public static function tickDevastator(ref:Object):Void {
        if (!ownsDevastator(ref)) {
            disposeDevastator(ref);
            return;
        }
        var unit:MovieClip = ref.自机;
        if (_root.暂停 || !(unit.hp > 0) || !org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isHeld(unit, ref.devastatorSlot)) ref.kickUntil = 0;
        poseDevastator(ref, _root.帧计时器.当前帧数 < ref.kickUntil ? 2 : 1);
    }

    private static function poseDevastator(ref:Object, frame:Number):Void {
        var animation:MovieClip = ref.自机[ref.devastatorSlot + "_引用"].动画;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    public static function disposeDevastator(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.kickUntil = 0;
        if (unit.__sam4A24 !== ref) return;
        if (unit.长枪射击 === ref.fire) unit.长枪射击 = ref.originalFire;
        if (unit.长枪 === ref.item) poseDevastator(ref, 1);
        delete unit.__sam4A24;
    }
}
