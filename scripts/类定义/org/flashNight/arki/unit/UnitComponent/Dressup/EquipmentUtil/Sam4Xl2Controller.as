import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent;
import org.flashNight.arki.render.Sam4DeathRayVisual;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** XL2 装备实例合同：准备一发独立 payload，标准射击成功后提交弹药/热量/音画。
 * 枪口偏移在当前装备包装器坐标内投影，不临时移动美术 MovieClip 或改写模板。
 * 世界/绑定是普通对象身份；迟到回调不得借同路径 MovieClip 恢复权利。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Controller {
    private static var PULSE:String = "XL2慢光脉冲弹";
    private static var DEATH_RAY:String = "XL2死亡激光射线";
    private static var HEAT_RAMP_MS:Number = 2000;
    private static var HEAT_DECAY_PER_FRAME:Number = 1 / 60;
    private static var SOUND_LOOP_FRAMES:Number = 12;
    private static var TAIL_FRAMES:Number = 4;
    private static var POSE_FRAMES:Number = 8;

    public static function init(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        var binding:Object = ref.gunBinding;
        if (ref.xl2Installed === true && ref.xl2Binding === binding && !ref.xl2Disposed) return;
        if (ref.xl2Installed === true) dispose(ref);
        ref.xl2Installed = true;
        ref.xl2Binding = binding;
        ref.xl2Slot = ref.装备类型 || "长枪";
        ref.item = ref.inputItem;
        ref.xl2World = _root.gameworld.__worldDepthSpace;
        ref.xl2Clock = _root.server;
        ref.xl2Disposed = false;
        ref.hasDeathRay = param.hasDeathRay === true || param.hasDeathRay === "true";
        if (ref.hasDeathRay) {
            // 100 ms 脉冲对应 50 ms 光束，保留实际武器的射速增益与减速。
            var factor:Number = Number(param.rayIntervalScale);
            ref.rayIntervalScale = factor > 0 && isFinite(factor) ? factor : 0.5;
            binding.intervalForShot = intervalForShot;
            WeaponFormIntent.bind(ref, "xl2", deathRayActive(ref) ? "ray" : "pulse");
        }
        ref.wasTransformKeyDown = ref.hasDeathRay && _root.按键输入检测(unit, _root.武器变形键);
        ref.rayHot = false;
        ref.raySoundAt = -1000;
        ref.lastRayFire = -1000;
        ref.lastRayStop = -1000;
        ref.lastTick = EnhancedCooldownWheel.nowGameFrame();
        ref.poseMan = null;
        ref.projectedMuzzle = null;
        resetPulse(ref);
        GunLifecycleBinding.configureShot(ref, prepareShot, commitShot);
        ref.gunBinding.sam4RayVisualEpoch = {active:true};
        var retirement:Function = retirementHandler(ref, binding);
        GunLifecycleBinding.subscribe(ref, "death", retirement, ref);
        GunLifecycleBinding.subscribe(ref, "unload", retirement, ref);
        ref.生命周期函数列表.push({动作:retirement, 额外参数:ref});
    }

    private static function retirementHandler(ref:Object, binding:Object):Function {
        return function():Void {
            if (ref.xl2Binding === binding) Sam4Xl2Controller.dispose(ref);
        };
    }

    public static function owns(ref:Object):Boolean {
        return ref != null && !ref.xl2Disposed && ref.xl2Binding === ref.gunBinding
            && GunLifecycleBinding.isLive(ref.xl2Binding)
            && ref.xl2Clock === _root.server && ref.xl2World != null
            && ref.xl2World === _root.gameworld.__worldDepthSpace && ref.xl2World.isOpen();
    }

    private static function active(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        return EquipmentFireIntent.isHeld(unit, ref.xl2Slot) && unit.hp > 0 && !unit.倒地
            && !_root.暂停 && _root.gameworld.__combatAdmitted !== false;
    }

    private static function deathRayActive(ref:Object):Boolean {
        return ref.hasDeathRay && ref.item.value.xl2DeathRayMode === true;
    }

    private static function intervalForShot(ref:Object, props:Object, interval:Number):Number {
        if (props == null || props.子弹种类 !== PULSE || !owns(ref) || !deathRayActive(ref) || !active(ref)) return interval;
        return interval * ref.rayIntervalScale;
    }

    private static function sampleKey(ref:Object, canSwitch:Boolean):Void {
        var unit:MovieClip = ref.自机;
        if (ref.xl2Slot != "长枪" || !ref.hasDeathRay || _root.控制目标 !== unit._name) return;
        var pressed:Boolean = KeyEdgeTrigger.onRise(ref, unit, _root.武器变形键, "wasTransformKeyDown");
        if (!pressed || !canSwitch || unit.倒地) return;
        endRay(ref, true);
        Sam4DeathRayVisual.retireSource(ref.gunBinding);
        ref.item.value.xl2DeathRayMode = !deathRayActive(ref);
        if (_root.存档系统 != null) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        WeaponFormIntent.commit(ref, deathRayActive(ref) ? "ray" : "pulse");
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
        if (!owns(ref)) { dispose(ref); return; }
        // 有效暂停冻结热量/声段期限/姿态，不消费按键上升沿。
        if (_root.暂停) return;
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if ((frame - frame) != 0) return;
        var elapsed:Number = frame - ref.lastTick;
        ref.lastTick = frame;
        var held:Boolean = active(ref);
        sampleKey(ref, held);
        if (!held) {
            endRay(ref, ref.自机.hp > 0);
            resetPulse(ref);
            pose(ref, 1);
            Sam4DeathRayVisual.retireSource(ref.gunBinding);
            return;
        }
        if (ref.rayHot && frame - ref.lastRayFire > TAIL_FRAMES) endRay(ref, true);
        if (ref.poseMan != null && frame - ref.lastRayFire > POSE_FRAMES) releasePose(ref);
        if (elapsed > 0 && frame > ref.coolAfter) {
            var decay:Number = frame - Math.max(ref.coolAfter, frame - elapsed);
            ref.heat = Math.max(0, ref.heat - HEAT_DECAY_PER_FRAME * decay);
        }
        syncPose(ref, frame);
    }

    /** GunLifecycleBinding invokes this only after the standard cadence/ammo rejection gates. */
    public static function prepareShot(ref:Object, muzzle:MovieClip, props:Object):Object {
        if (!owns(ref) || !active(ref) || props.子弹种类 != PULSE) return null;
        var ray:Boolean = deathRayActive(ref);
        var shot:Object = _root.对象浅拷贝(props);
        var dx:Number = ray ? -70.6 : (ref.nearUpperNext ? 0 : -20.2);
        var dy:Number = ray ? 8.2 : (ref.nearUpperNext ? 0 : 26.2);
        // One invisible endpoint per current gun wrapper preserves real MovieClip ancestry for
        // RayVisualBridge.captureShot. The authored marker is never modified, even on failure.
        var endpoint:MovieClip = ref.projectedMuzzle;
        if (endpoint == null || endpoint.__sam4Xl2MuzzleOwner !== ref || endpoint._parent !== muzzle._parent) {
            releaseMuzzle(ref);
            endpoint = muzzle._parent.createEmptyMovieClip("__sam4Xl2Muzzle", muzzle._parent.getNextHighestDepth());
            if (endpoint == null) endpoint = muzzle;
            else {
                endpoint.__sam4Xl2MuzzleOwner = ref;
                endpoint._visible = false;
                ref.projectedMuzzle = endpoint;
            }
        }
        if (endpoint !== muzzle) {
            endpoint._x = muzzle._x + dx;
            endpoint._y = muzzle._y + dy;
        }
        var cost:Number = 1;
        if (ray) {
            shot.子弹种类 = DEATH_RAY;
            shot.霰弹值 = 1;
            shot.子弹威力 *= 4;
            shot.声音 = ""; // voice starts only in the successful commit
            shot.发射效果 = ""; // bounded renderer owns its muzzle flare; native fallback keeps prism flare
            if (!isMoving(ref.自机)) {
                shot.子弹散射度 = 0;
                shot.站立子弹散射度 = 0;
            }
            shot.sam4RaySource = ref.gunBinding;
            shot.sam4RayWorld = ref.xl2World;
            shot.sam4RayShot = {}; // unique attempted dispatch, never a reused MC or shooter name
            var epoch:Object = ref.gunBinding.sam4RayVisualEpoch;
            shot.sam4RayEpoch = epoch.active ? epoch : {active:false};
            var remaining:Number = WeaponAmmoRuntime.capacity(ref.自机, ref.xl2Slot) - Number(ref.item.value.shot);
            cost = Math.max(1, Math.min(2, remaining));
        } else shot.子弹威力 *= 1 + 0.35 * ref.heat;
        return {props:shot, muzzle:endpoint, projected:endpoint !== muzzle, ray:ray, roundCost:cost, binding:ref.xl2Binding, committed:false};
    }

    public static function commitShot(ref:Object, shot:Object):Void {
        if (!owns(ref) || shot == null || shot.binding !== ref.xl2Binding || shot.committed === true) return;
        shot.committed = true;
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (shot.ray) {
            // The attempted dispatch gains local presentation authority only after creation.
            shot.props.sam4RayEpoch.active = true;
            ref.gunBinding.sam4RayVisualEpoch = shot.props.sam4RayEpoch;
            commitVoice(ref, frame);
            holdPose(ref, frame);
        } else commitPulse(ref, shot.props, frame);
        syncPose(ref, frame);
        // 端点没被投影替换时 WeaponFireCore 会自己提交那次后坐，这里只补它不提交的情况。
        if (shot.projected !== false) commitShotRecoil(ref);
    }

    /** prepareShot 用投影端点替换了枪口，WeaponFireCore 因此不会代交持枪后坐；
     *  弹体确实建成后在这里补交，让持枪手臂随每次发射抖动（脉冲与死亡激光一致）。 */
    private static function commitShotRecoil(ref:Object):Void {
        var slot:String = ref.xl2Slot || "长枪";
        if (slot != "长枪") return;
        var unit:MovieClip = ref.自机;
        var man:MovieClip = unit.man;
        if (man == null) return;
        var item:Object = unit[slot];
        if (item == null) return;
        var token:Object = man.__gunPoseToken;
        if (token == null || typeof man.commitGunPoseShot != "function") return;
        if (man.换弹标签) return;
        try {
            man.commitGunPoseShot(slot, item, token, 1);
        } catch (eRecoil:Error) {}
    }

    private static function commitPulse(ref:Object, props:Object, frame:Number):Void {
        var interval:Number = Number(props.发射间隔毫秒);
        if (!(interval > 0) || !isFinite(interval)) interval = 100;
        ref.heat = Math.min(1, ref.heat + interval / HEAT_RAMP_MS);
        ref.coolAfter = frame + Math.ceil(interval * 0.03);
        ref.kickFrame = ref.nearUpperNext ? 2 : 3;
        ref.nearUpperNext = !ref.nearUpperNext;
        ref.kickUntil = frame + 2;
    }

    private static function commitVoice(ref:Object, frame:Number):Void {
        var sound:String = null;
        if (!ref.rayHot || frame - ref.lastRayFire > TAIL_FRAMES) sound = "Laser_DeathRay_Start.wav";
        else if (frame - ref.raySoundAt > SOUND_LOOP_FRAMES - 1) sound = "Laser_DeathRay_Loop.wav";
        if (sound != null) {
            _root.soundEffectManager.playSound(sound);
            ref.raySoundAt = frame;
        }
        ref.rayHot = true;
        ref.lastRayFire = frame;
    }

    private static function endRay(ref:Object, tail:Boolean):Void {
        var wasHot:Boolean = ref.rayHot;
        ref.rayHot = false;
        releasePose(ref);
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (wasHot && tail && !_root.暂停 && frame - ref.lastRayStop > 9) {
            _root.soundEffectManager.playSound("Laser_Cooldown.wav");
            ref.lastRayStop = frame;
        }
    }

    private static function isMoving(unit:MovieClip):Boolean {
        return unit.standardShotMoving === true || unit.状态.indexOf("行走") > -1 || unit.状态.indexOf("移动") > -1;
    }

    private static function holdPose(ref:Object, frame:Number):Void {
        var unit:MovieClip = ref.自机;
        // Both hands share man: secondary/dual guns keep the host's normal action authority.
        if (ref.xl2Slot != "长枪" || isMoving(unit)) { releasePose(ref); return; }
        var man:MovieClip = unit.man;
        if (man.换弹标签 || typeof man.gotoAndStop != "function") return;
        var current:Number = man._currentframe;
        if (!(current > 0)) return;
        var key:String = unit.状态 + ":" + (_root.控制目标 === unit._name && !unit.上下移动射击
            ? (unit.下行 ? "d" : (unit.上行 ? "u" : "f")) : "f");
        var same:Boolean = man.__sam4Xl2PoseOwner === ref && ref.poseKey == key
            && (current == ref.poseBase || current == ref.poseBase + 1);
        if (!same) { releasePose(ref); ref.poseBase = current; ref.poseStep = 0; }
        ref.poseKey = key;
        ref.poseStep = 1 - ref.poseStep;
        ref.poseMan = man;
        man.__sam4Xl2PoseOwner = ref;
        man.gotoAndStop(ref.poseBase + ref.poseStep);
    }

    private static function releasePose(ref:Object):Void {
        var man:MovieClip = ref.poseMan;
        ref.poseMan = null;
        // The independent owner stamp prevents old MovieClip path rebinding from playing a new pose.
        if (man == null || man.__sam4Xl2PoseOwner !== ref) return;
        delete man.__sam4Xl2PoseOwner;
        if (man === ref.自机.man && typeof man.play == "function") man.play();
    }

    private static function releaseMuzzle(ref:Object):Void {
        var endpoint:MovieClip = ref.projectedMuzzle;
        ref.projectedMuzzle = null;
        if (endpoint != null && endpoint.__sam4Xl2MuzzleOwner === ref) endpoint.removeMovieClip();
    }

    private static function syncPose(ref:Object, frame:Number):Void {
        // 动画第 4 帧（死亡激光姿态）只比第 1 帧多两团枪口绿色光晕；激光模式保持第 1 帧，去掉枪管绿点。
        pose(ref, deathRayActive(ref) ? 1 : (frame < ref.kickUntil ? ref.kickFrame : 1));
    }

    private static function pose(ref:Object, frame:Number):Void {
        var animation:MovieClip = ref.自机[ref.xl2Slot + "_引用"].动画;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    public static function dispose(ref:Object):Void {
        if (ref == null || ref.xl2Disposed) return;
        var live:Boolean = owns(ref);
        ref.xl2Disposed = true;
        GunLifecycleBinding.retire(ref.xl2Binding);
        endRay(ref, false);
        releaseMuzzle(ref);
        Sam4DeathRayVisual.retireSource(ref.xl2Binding);
        if (live) pose(ref, 1);
        resetPulse(ref);
    }
}
