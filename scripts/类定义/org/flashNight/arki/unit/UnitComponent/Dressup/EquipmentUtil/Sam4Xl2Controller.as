import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;

/**
 * 2026-12-13 运行时补丁（源码侧备忘，勿删）：
 * 线上 asLoaderLogic.swf 里有一段 MTASC 注入的补丁 CfxXl2Patch，它包装本类的 init()，并在每个
 * 实例的 fire 外层做四件事，重编源码模块（publish-asloader-modules.ps1）会把这些行为一起丢掉：
 *   1. 双枪管轮流开火：脉冲弹按 ref.nearUpperNext 把「枪口位置」临时平移 (-20.2, +26.2) 像素
 *      （dressup 包装器像素空间，美术缩放 0.491333），开火后立即复位；
 *   2. 死亡激光从两管中间的短枪口出：同法平移 (-70.6, +12.3)，清空 发射效果，并把
 *      子弹散射度 / 站立子弹散射度 置 0（激光是直线不是扇面），开火后原值还回模板；
 *   3. 死亡激光音效跟随扳机：引擎没有停止 SFX 的接口，所以用从 Laser_DeathRay.wav 切出的
 *      Laser_DeathRay_Start.wav（0.7s 起手）+ Laser_DeathRay_Loop.wav（0.42s 无缝循环）近似持续音：
 *      按下第一发播起手，之后每 380ms 补一次循环，松手后最多 0.42s 自然收尾；
 *   4. 死亡激光连射时不再让整段射击动作 10Hz 重播：记住引擎刚跳到的帧，每发只 `gotoAndStop`
 *      前进 1 帧（手臂小幅抽动、枪身几乎不动），停火 260ms 后 man.play() 收尾；行走/移动状态跳过。
 * 补丁源码：D:\cf7-jre-tmp\work\patch\{CfxXl2Patch.as, CfxBoot.as}，回归台 Xl2Harness.as。
 * 关于光束遮挡（2026-12-13 第二轮）：
 *   宿主是 Unity（UnityPlayer.dll），原生射线画在所有 SWF 之上，SWF 里的枪管永远压不住它。
 *   所以补丁把「原生只看不画、SWF 自己画」拆开：
 *     - bullets_cases.xml 的 XL2死亡激光射线 改成 thickness 0.1 / primaryColor 0x000000 /
 *       secondaryColor 0x000000（弹道参数 rayLength/rayMode/pierceLimit 不变），原生那层加色混合
 *       下等于不可见；**这两个文件必须同进同退**，只回滚其中一个会变成「有光束没伤害」或「没光束」。
 *     - 补丁在 _root.gameworld 里建 __cfxBeamLayer，深度取「角色所在容器深度 - 1」的空闲槽，
 *       于是两管（以及所有单位）都压在光束之上，真正实现枪管遮挡。
 *     - 每发在层里 createEmptyMovieClip 画三条 add 混合的色带（3px×4.5 外晕 / ×2 护套 / ×0.8 白核）
 *       + 枪口与端点耀斑，按 0/±30° 与角色 xscale 设 rotation，8 帧可视（86~100 闪烁）+3 帧淡出。
 *   美术侧：Antigravity专用素材.swf 的 death_ray 帧保留两条管口辉光（char 459 @922.5,161 与
 *   @880.5,214），中间短枪口处不放任何绿色贴图（就是"中间枪管有绿色东西"的来源，已删）。
 */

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
