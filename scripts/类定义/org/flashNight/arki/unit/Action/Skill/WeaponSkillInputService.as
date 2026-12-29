// 文件路径：org/flashNight/arki/unit/Action/Skill/WeaponSkillInputService.as

import org.flashNight.arki.unit.CombatLoad;
import org.flashNight.arki.unit.Action.Input.UnitActionIntentService;
import org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.Action.Skill.ContextControlService;
import org.flashNight.arki.skill.SkillResourceService;
import org.flashNight.arki.scene.StageReturnFlow;

/**
 * @class WeaponSkillInputService
 * @description 武器技能键输入语义服务
 *
 * 帧计时器负责把 F 键当前状态交给本服务；本服务持有按住锁存、触发门控与释放编排。
 * 共享冷却状态由 ManualCooldownService 持有；时长取战技描述符，旧界面只作可选渲染器。
 * 副武器快装不是普通主动战技，因此可绕过共享战技冷却，并且成功后不启动共享冷却。
 */
class org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService {

    private static var WEAPON_SKILL_PRIORITY:Number = 10;
    private static var SUBWEAPON_RELOAD_PRIORITY:Number = 20;
    // 输入通常在 n 帧提交、n+1 帧进入持枪状态机；跑姿归一化后的 man 到 n+2 才完成函数绑定。
    private static var SUBWEAPON_RELOAD_TTL_FRAMES:Number = 2;

    public static function installRootBridge(root:Object):Void {
        if (!root) return;

        var rootRef:Object = root;
        var cooldownPort:Object = {};
        cooldownPort.bindRenderer = function():Void {
            var bar:Object = rootRef.玩家信息界面.玩家必要信息界面.战技进度条;
            if (bar) ManualCooldownService.bindRenderer(ManualCooldownService.WEAPON_SKILL_KEY, bar);
        };
        cooldownPort.getCooldownTime = function(skill:Object):Number {
            return skill && Number(skill.冷却时间) > 0 ? Number(skill.冷却时间) : 0;
        };

        var bridge:Object = {};
        bridge.update = function(unit:Object, keyDown:Boolean):Object {
            var input:Object = rootRef.GameInput;
            if (input.passiveActive === true && input.gateOpen !== true) return null;
            var inputEnabled:Boolean = !rootRef.暂停 && rootRef.当前玩家总数 === 1;
            var inputFrame:Number = rootRef.帧计时器 ? Number(rootRef.帧计时器.当前帧数) : 0;
            var result:Object = WeaponSkillInputService.updateUnit(unit, keyDown, inputEnabled, cooldownPort, inputFrame);
            if (result.refreshMp && rootRef.玩家信息界面.刷新mp显示) {
                rootRef.玩家信息界面.刷新mp显示();
            }
            return result;
        };
        bridge.canTriggerUnit = function(unit:Object, sharedCooldownReady:Boolean):Boolean {
            return WeaponSkillInputService.canTriggerUnit(unit, sharedCooldownReady);
        };
        bridge.releaseUnit = function(unit:Object):Object {
            var inputFrame:Number = rootRef.帧计时器 ? Number(rootRef.帧计时器.当前帧数) : 0;
            return WeaponSkillInputService.releaseUnit(unit, inputFrame);
        };
        bridge.isCurrentSubweaponControl = function(unit:Object):Boolean {
            return WeaponSkillInputService.isCurrentSubweaponControl(unit);
        };

        root.武器技能输入控制器 = bridge;
    }

    public static function cancelPassiveInput(unit:Object):Void {
        if (unit == null) return;
        delete unit.__weaponSkillInputConsumed;
        UnitActionIntentService.cancelKind(unit, UnitActionIntentService.CHANNEL_COMBAT,
            UnitActionIntentService.KIND_WEAPON_SKILL);
        UnitActionIntentService.cancelKind(unit, UnitActionIntentService.CHANNEL_COMBAT,
            UnitActionIntentService.KIND_SUBWEAPON_RELOAD);
    }

    /**
     * 每帧输入更新。
     *
     * 当前语义不是严格按下沿：按住期间若冷却尚未结束，会在首次变为可触发时释放一次；
     * 一旦尝试释放（即使业务释放失败）便消费本次按住，直到松键后重新武装。
     */
    public static function updateUnit(unit:Object,
                                      keyDown:Boolean,
                                      inputEnabled:Boolean,
                                      cooldownPort:Object,
                                      inputFrame:Number):Object {
        if (!unit) return null;
        bindCooldownRenderer(cooldownPort);

        if (!keyDown) {
            unit.__weaponSkillInputConsumed = false;
            return null;
        }
        if (!inputEnabled && org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(unit)) unit.__weaponSkillInputConsumed = true;
        if (!inputEnabled || unit.__weaponSkillInputConsumed === true) {
            return null;
        }

        var sharedCooldownReady:Boolean = ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY);
        var mode:String = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        var skill:Object = ContextControlService.resolve(unit, mode);
        if (!canTriggerSelection(unit, sharedCooldownReady, skill, mode)) {
            if (org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(unit)) unit.__weaponSkillInputConsumed = true;
            return null;
        }

        // 必须在 release 前锁存；失败释放同样只允许本次按住尝试一次。
        unit.__weaponSkillInputConsumed = true;
        var loadFactor:Number = CombatLoad.factor(unit, CombatLoad.weapon);
        var earlier = unit.__weaponLoadFactor;
        var result:Object;
        unit.__weaponLoadFactor = loadFactor;
        try {
            result = releaseUnit(unit, inputFrame, skill, mode);
        } finally {
            if (earlier == undefined) delete unit.__weaponLoadFactor;
            else unit.__weaponLoadFactor = earlier;
        }
        if (result.startSharedCooldown) {
            // The descriptor duration was captured before this accepted release.
            // An optional UI port may override it, but cannot erase it by throwing.
            try { result.cooldownTime = getCooldownTimeFromPort(cooldownPort, result.skill, result.cooldownTime); }
            catch (durationError) { trace("[WeaponSkillInput] accepted cooldown query failed: " + durationError); }
            if (result.cooldownTime > 0) {
                result.cooldownTime *= loadFactor;
                var actions:Object = result.actions;
                var effect:Object = null;
                if (isReleaseOwner(unit, result)) {
                    try { effect = actions && actions.冷却效果 ? actions.冷却效果(unit) : null; }
                    catch (effectError) { trace("[WeaponSkillInput] accepted cooldown effect failed: " + effectError); }
                }
                if (!isReleaseOwner(unit, result)) effect = null;
                var onEnd:Function = effect != null ? effect.finish : null;
                if (ManualCooldownService.startWithCompletion(
                        ManualCooldownService.WEAPON_SKILL_KEY, result.cooldownTime, onEnd)
                        && effect != null && isReleaseOwner(unit, result)) effect.activate();
            }
        }
        if (result.refreshMp && !result.isSubweaponControl && !isReleaseOwner(unit, result)) result.refreshMp = false;
        return result;
    }

    public static function canTriggerUnit(unit:Object, sharedCooldownReady:Boolean):Boolean {
        if (!unit) return false;
        var mode:String = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        return canTriggerSelection(unit, sharedCooldownReady, ContextControlService.resolve(unit, mode), mode);
    }

    private static function canTriggerSelection(unit:Object, sharedCooldownReady:Boolean,
                                                skill:Object, mode:String):Boolean {
        if (org.flashNight.arki.unit.Action.Huofeng.HuofengInput.locked(unit)) return false;
        if (org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(unit) && !unit.__huofeng.canEnterSpin()) return false;
        if (!skill) {
            return false;
        }
        if (skill.isContextControl === true) return ContextControlService.canExecute(unit, skill, mode);
        if (isSubweaponControlSkill(skill)) {
            return true;
        }
        return sharedCooldownReady && unit.__weaponSkillUntilExit == null;
    }

    public static function releaseUnit(unit:Object, inputFrame:Number,
                                       selectedSkill:Object, selectedMode:String):Object {
        var mode:String = selectedMode ? selectedMode : (unit.攻击模式 ? unit.攻击模式 : _root.攻击模式);
        var skill:Object = selectedSkill === undefined ? ContextControlService.resolve(unit, mode) : selectedSkill;
        var isSubweapon:Boolean = isSubweaponControlSkill(skill);
        var result:Object = {
            released: false,
            refreshMp: false,
            startSharedCooldown: false,
            cooldownTime: 0,
            isSubweaponControl: isSubweapon,
            isContextControl: skill != null && skill.isContextControl === true,
            skill: skill
        };

        if (!unit || !skill || !ContextControlService.isCurrent(unit, skill, mode)) {
            return result;
        }

        var frame:Number = resolveInputFrame(inputFrame);
        if (isSubweapon) {
            var queued:Boolean = requestSubweaponControl(unit, frame);
            if (!queued) return result;
            result.released = true;
            result.refreshMp = true;
            return result;
        }

        if (skill.isContextControl !== true && !unit.释放主动战技) return result;
        var submitted:Boolean = UnitActionIntentService.submit(
            unit,
            UnitActionIntentService.CHANNEL_COMBAT,
            UnitActionIntentService.KIND_WEAPON_SKILL,
            frame,
            UnitActionIntentService.DEFAULT_TTL_FRAMES,
            {skill: skill, mode: mode},
            WEAPON_SKILL_PRIORITY
        );
        if (!submitted) return result;

        var intent:Object = UnitActionIntentService.take(
            unit,
            UnitActionIntentService.CHANNEL_COMBAT,
            UnitActionIntentService.KIND_WEAPON_SKILL,
            frame,
            false
        );
        if (!intent || intent.payload.skill !== skill || intent.payload.mode !== mode
                || (unit.攻击模式 ? unit.攻击模式 : _root.攻击模式) !== mode
                || !ContextControlService.isCurrent(unit, skill, mode)) return result;

        // 控制只提交自身业务，不进入普通战技付款、事件或共享冷却编排。
        if (skill.isContextControl === true) {
            result.released = ContextControlService.execute(unit, skill, mode);
            return result;
        }

        // Release attempts capture fields on the existing result object and
        // reuse the formal world identity; no new per-frame allocation is added.
        result.ownerVersion = unit.version;
        result.ownerDispatcher = unit.dispatcher;
        result.ownerInputIdentity = unit.__cf7InputIdentity;
        result.ownerName = unit._name;
        result.ownerWorld = StageReturnFlow.worldIdentity(_root.gameworld);
        result.actions = skill.战技函数;
        var descriptorCooldown:Number = Number(skill.冷却时间);
        if (!isFinite(descriptorCooldown) || descriptorCooldown < 0) descriptorCooldown = 0;
        SkillResourceService.begin(unit, "weapon", 0);
        var attempt:Object = unit.__skillResourceAttempt;
        var released:Boolean = false;
        try {
            released = unit.释放主动战技(skill, mode, intent);
        } finally {
            // 释放回调抛错仍结束本次资源反馈上下文；异常继续传播，不能伪造成功。
            // A nested release/successor owns its own attempt; never finish or restore that object.
            if (unit.__skillResourceAttempt === attempt) {
                if (isReleaseOwner(unit, result)) SkillResourceService.finish(unit);
                else delete unit.__skillResourceAttempt;
            }
        }
        if (!released) {
            return result;
        }

        result.released = true;
        result.refreshMp = isReleaseOwner(unit, result);
        // A held skill can reserve the shared slot and start its full CD on exit.
        // Other skills retain the normal release-time transaction.
        // A successor's held skill cannot suppress the old paid transaction's global CD.
        result.startSharedCooldown = !isSubweapon && (!result.refreshMp || unit.__weaponSkillUntilExit == null);
        result.cooldownTime = descriptorCooldown;
        return result;
    }

    private static function isReleaseOwner(unit:Object, result:Object):Boolean {
        return unit != null && unit._parent != undefined && unit.version === result.ownerVersion
            && unit.dispatcher === result.ownerDispatcher && unit.__cf7InputIdentity === result.ownerInputIdentity
            && StageReturnFlow.worldIdentity(_root.gameworld) === result.ownerWorld
            && _root.gameworld[result.ownerName] === unit;
    }

    /**
     * 副武器控制槽的兼容入口：业务校验后只提交通用 combat intent，不直接抢占 man 时间轴。
     */
    public static function requestSubweaponControl(unit:Object, inputFrame:Number):Boolean {
        if (!unit || !isSubweaponControlSkill(getCurrentSkill(unit))) return false;
        if (!LongGunSubWeaponCore.canReloadManual(unit)) return false;
        var frame:Number = resolveInputFrame(inputFrame);
        return UnitActionIntentService.submit(
            unit,
            UnitActionIntentService.CHANNEL_COMBAT,
            UnitActionIntentService.KIND_SUBWEAPON_RELOAD,
            frame,
            SUBWEAPON_RELOAD_TTL_FRAMES,
            null,
            SUBWEAPON_RELOAD_PRIORITY
        );
    }

    public static function isCurrentSubweaponControl(unit:Object):Boolean {
        return isSubweaponControlSkill(getCurrentSkill(unit));
    }

    private static function getCurrentSkill(unit:Object):Object {
        return ContextControlService.resolve(unit, null);
    }

    private static function isSubweaponControlSkill(skill:Object):Boolean {
        return skill && skill.isSubweaponControl === true;
    }

    private static function bindCooldownRenderer(cooldownPort:Object):Void {
        if (cooldownPort && cooldownPort.bindRenderer) cooldownPort.bindRenderer();
    }

    private static function getCooldownTimeFromPort(cooldownPort:Object, skill:Object, descriptorCooldown:Number):Number {
        if (cooldownPort && cooldownPort.getCooldownTime) {
            var portTime:Number = Number(cooldownPort.getCooldownTime(skill));
            if (isFinite(portTime) && portTime > 0) return portTime;
        }
        return descriptorCooldown;
    }

    private static function resolveInputFrame(inputFrame:Number):Number {
        if (!isNaN(inputFrame)) return inputFrame;
        var timer:Object = _root.帧计时器;
        var frame:Number = timer ? Number(timer.当前帧数) : 0;
        return isNaN(frame) ? 0 : frame;
    }
}
