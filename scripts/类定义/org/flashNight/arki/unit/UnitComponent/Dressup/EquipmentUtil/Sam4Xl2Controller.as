import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;

class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Controller {
    private static var PULSE:String = "XL2慢光脉冲弹";
    private static var DEATH_RAY:String = "XL2死亡激光射线";
    private static var HEAT_RAMP_MS:Number = 2000;
    private static var HEAT_DECAY_PER_FRAME:Number = 1 / 60;

    public static function init(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.xl2Slot = ref.装备类型 || "长枪";
        ref.item = unit[ref.xl2Slot];
        ref.hasDeathRay = param.hasDeathRay === true || param.hasDeathRay === "true";
        ref.wasTransformKeyDown = ref.hasDeathRay && _root.按键输入检测(unit, _root.武器变形键);
        resetPulse(ref);
        if (ref.xl2Slot != "长枪") {
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, prepareDualPulse, commitDualPulse);
            return;
        }
        if (unit.__sam4Xl2 != null) dispose(unit.__sam4Xl2);
        ref.originalFire = unit.长枪射击;
        ref.fire = createFire(ref);
        unit.__sam4Xl2 = ref;
        unit.长枪射击 = ref.fire;
        ref.生命周期函数列表.push({动作:dispose, 额外参数:ref});
    }

    private static function createFire(ref:Object):Function {
        return function(muzzle:MovieClip, props:Object):Boolean {
            return Sam4Xl2Controller.processShot(ref, muzzle, props);
        };
    }

    private static function owns(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        if (ref.xl2Slot != "长枪") return org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(ref.gunBinding);
        return unit.__sam4Xl2 === ref && unit.长枪 === ref.item && unit.version === ref.版本号;
    }

    private static function active(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        return org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isHeld(unit, ref.xl2Slot) && unit.hp > 0 && !_root.暂停
            && _root.gameworld.__combatAdmitted !== false;
    }

    private static function deathRayActive(ref:Object):Boolean {
        return ref.hasDeathRay && ref.item.value.xl2DeathRayMode === true;
    }

    private static function sampleKey(ref:Object, canSwitch:Boolean):Void {
        var unit:MovieClip = ref.自机;
        if (ref.xl2Slot != "长枪" || !ref.hasDeathRay || _root.控制目标 !== unit._name) return;
        var pressed:Boolean = KeyEdgeTrigger.onRise(ref, unit, _root.武器变形键, "wasTransformKeyDown");
        if (!pressed || !canSwitch || unit.倒地) return;
        ref.item.value.xl2DeathRayMode = !deathRayActive(ref);
        if (_root.存档系统 != null) _root.存档系统.dirtyMark = true;
        resetPulse(ref);
    }

    private static function resetPulse(ref:Object):Void {
        ref.heat = 0;
        ref.nearUpperNext = true;
        ref.kickFrame = 1;
        ref.kickUntil = 0;
        ref.coolAfter = 0;
    }

    public static function tick(ref:Object):Void {
        if (!owns(ref)) {
            dispose(ref);
            return;
        }
        var unit:MovieClip = ref.自机;
        var frame:Number = _root.帧计时器.当前帧数;
        var held:Boolean = active(ref);
        sampleKey(ref, held);
        if (!held) {
            resetPulse(ref);
            pose(ref, 1);
            return;
        }
        if (frame > ref.coolAfter) ref.heat = Math.max(0, ref.heat - HEAT_DECAY_PER_FRAME);
        syncPose(ref, frame);
    }

    /** Wrap the standard fire call to give each pulse its own properties and commit extra rounds on success. */
    public static function processShot(ref:Object, muzzle:MovieClip, props:Object):Boolean {
        var unit:MovieClip = ref.自机;
        if (!owns(ref) || !active(ref) || props.子弹种类 != PULSE) {
            return ref.originalFire.call(unit, muzzle, props);
        }
        sampleKey(ref, true);
        var ray:Boolean = deathRayActive(ref);
        var shot:Object = pulsePayload(ref, props, ray);
        var fired:Boolean = ref.originalFire.call(unit, muzzle, shot);
        if (!fired || !owns(ref)) return fired;

        var frame:Number = _root.帧计时器.当前帧数;
        if (ray) {
            consumeExtraRounds(unit);
        } else {
            commitPulse(ref, shot, frame);
        }
        syncPose(ref, frame);
        return true;
    }

    private static function pulsePayload(ref:Object, props:Object, ray:Boolean):Object {
        var shot:Object = _root.对象浅拷贝(props);
        if (ray) {
            shot.子弹种类 = DEATH_RAY;
            shot.霰弹值 = 1;
            shot.子弹威力 *= 4;
        } else shot.子弹威力 *= 1 + 0.35 * ref.heat;
        return shot;
    }

    private static function prepareDualPulse(ref:Object, muzzle:MovieClip, props:Object):Object {
        if (!active(ref) || props.子弹种类 != PULSE) return null;
        var ray:Boolean = deathRayActive(ref);
        var cost:Number = ray ? Math.max(1, Math.min(3, WeaponAmmoRuntime.capacity(ref.自机, ref.xl2Slot)
            - Number(ref.item.value.shot))) : 1;
        return {props:pulsePayload(ref, props, ray), ray:ray, roundCost:cost};
    }

    private static function commitDualPulse(ref:Object, shot:Object):Void {
        var frame:Number = _root.帧计时器.当前帧数;
        if (!shot.ray) commitPulse(ref, shot.props, frame);
        syncPose(ref, frame);
    }

    private static function commitPulse(ref:Object, props:Object, frame:Number):Void {
        var interval:Number = Number(props.发射间隔毫秒);
        if (!(interval > 0) || !isFinite(interval)) interval = 100;
        ref.heat = Math.min(1, ref.heat + interval / HEAT_RAMP_MS);
        var fps:Number = Number(_root.帧计时器.帧率);
        if (!(fps > 0) || !isFinite(fps)) fps = 30;
        ref.coolAfter = frame + Math.ceil(interval * (fps / 1000));
        ref.kickFrame = ref.nearUpperNext ? 2 : 3;
        ref.nearUpperNext = !ref.nearUpperNext;
        ref.kickUntil = frame + 2;
    }

    private static function consumeExtraRounds(unit:MovieClip):Void {
        // FireEventComponent has committed the standard round. Consume the rest before ShootCore publishes updateBullet.
        var cap:Number = WeaponAmmoRuntime.capacity(unit, "长枪");
        var remaining:Number = WeaponAmmoRuntime.count(cap - Number(unit.长枪.value.shot));
        var extra:Number = Math.min(2, remaining);
        for (var i:Number = 0; i < extra; i++) WeaponAmmoRuntime.consume(unit, "长枪");
        if (_root.控制目标 === unit._name && _root.存档系统 != null) _root.存档系统.dirtyMark = true;
    }

    private static function syncPose(ref:Object, frame:Number):Void {
        var poseFrame:Number = deathRayActive(ref) ? 4 : (frame < ref.kickUntil ? ref.kickFrame : 1);
        pose(ref, poseFrame);
    }

    private static function pose(ref:Object, frame:Number):Void {
        var animation:MovieClip = ref.自机[ref.xl2Slot + "_引用"].动画;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    public static function dispose(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        resetPulse(ref);
        if (unit.__sam4Xl2 !== ref) return;
        if (unit.长枪射击 === ref.fire) unit.长枪射击 = ref.originalFire;
        if (unit.长枪 === ref.item) pose(ref, 1);
        delete unit.__sam4Xl2;
    }
}
