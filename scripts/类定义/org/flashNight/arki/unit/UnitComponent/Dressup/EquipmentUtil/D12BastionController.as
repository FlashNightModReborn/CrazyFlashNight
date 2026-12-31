import org.flashNight.arki.unit.CombatLoad;
import org.flashNight.arki.component.Buff.BuffCalculationType;
import org.flashNight.arki.component.Buff.PodBuff;
import org.flashNight.arki.component.Shield.AdaptiveShield;
import org.flashNight.arki.component.Shield.Shield;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.PlacementVisual;

/**
 * D-12 棱堡链炮控制器（原序 Elementa 设计局 × 星际联盟 Astra 设计局）
 *
 * 三条正交状态维度：
 * 1. 常规射击暖机（warmup 0..1）：
 *    始终使用三联重管发射巴雷特子弹（不使用纵向联弹），射速 200ms → 100ms（300 → 600 RPM）；
 *    停火短暂保留后缓慢衰减，换枪/死亡/进入炮台战技时归零。
 * 2. 战技配置模式（skillMode，按变形键 Q 切换，不重置冷却）：
 *    SKILL_SHIELD (0) -> 主动战技「D12棱堡护盾」
 *    SKILL_TURRET (1) -> 主动战技「D12九管炮台」
 * 3. 当前战技生命周期（activeSkill + phase，二者共用 25s 完整退出后冷却）：
 *    - ACTIVE_SHIELD：保留常规巴雷特射击不变，11 帧滑门展开接入 AdaptiveShield + 50% 保守减伤
 *      (damageTakenMultiplier MULT_NEGATIVE=0.5) + +60 韧性（三者同生命周期），碎盾/到期/切模组/
 *      换枪立即同步撤销并进入 25s 共享冷却。
 *    - ACTIVE_TURRET：原地固定锁移（__d12TurretRooted=true，阻止走跑与常规射击），按住战技键 F
 *      展开蓄力 1.5s（45 帧）后以 6000 RPM（30 FPS 每帧 3/3/4 段纵向机枪联弹-加强普通子弹，避开
 *      穿刺毒伤折损，最终子弹威力继承 35%）倾泻固定 400 发战技预算；松键/打光/倒地/浮空/换枪
 *      立即收束释放锁移、作废剩余预算并进入 25s 共享冷却。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.D12BastionController {
    public static var SKILL_SHIELD:Number = 0;
    public static var SKILL_TURRET:Number = 1;

    public static var ACTIVE_NONE:Number = 0;
    public static var ACTIVE_SHIELD:Number = 1;
    public static var ACTIVE_TURRET:Number = 2;

    public static var PHASE_IDLE:Number = 0;
    public static var PHASE_DEPLOYING:Number = 1;
    public static var PHASE_HIT:Number = 2;
    public static var PHASE_SHATTER:Number = 3;
    public static var PHASE_RETRACTING:Number = 4;
    public static var PHASE_TURRET_CHARGE:Number = 5;
    public static var PHASE_TURRET_FIRE:Number = 6;
    public static var PHASE_FOLDING:Number = 7;

    // 动画时间轴锚点（严格对齐 tools/d12-bastion-assets/assembly.json，1-based Flash 帧）
    public static var FOLDED_START:Number = 1;
    public static var FOLDED_COUNT:Number = 6;
    public static var UNFOLD_START:Number = 7;
    public static var UNFOLD_END:Number = 15;
    public static var TURRET_START:Number = 16;
    public static var TURRET_COUNT:Number = 6;
    public static var DEPLOY_START:Number = 22;
    public static var DEPLOY_DARK_END:Number = 27;
    public static var DEPLOY_END:Number = 32;
    public static var CYCLE_START:Number = 33;
    public static var CYCLE_COUNT:Number = 4;
    public static var HIT_START:Number = 37;
    public static var HIT_END:Number = 39;
    public static var SHATTER_START:Number = 40;
    public static var SHATTER_END:Number = 44;

    public static var SKILL_NAME_SHIELD:String = "D12棱堡护盾";
    public static var SKILL_NAME_TURRET:String = "D12九管炮台";
    public static var SHIELD_NAME:String = "D12棱堡偏转盾";
    public static var DR_BUFF_PREFIX:String = "d12_bastion_dr:";
    public static var TOUGHNESS_BUFF_PREFIX:String = "d12_bastion_toughness:";
    private static var TURRET_BURST_CYCLE:Array = [3, 3, 4];
    // Axial travel in the source drawing. Rotation has its own clock.
    private static var RECOIL_X:Array = [0, -2.85, -2.3, -1.42, -0.68, -0.19];

    private static function numParam(param:Object, key:String, fallback:Number):Number {
        if (param == null || param[key] == undefined) return fallback;
        var v:Number = Number(param[key]);
        return isNaN(v) ? fallback : v;
    }

    private static function strParam(param:Object, key:String, fallback:String):String {
        if (param == null || param[key] == undefined || param[key] == "") return fallback;
        return String(param[key]);
    }

    private static function currentFrame():Number {
        var f:Number = Number(_root.帧计时器.当前帧数);
        return isNaN(f) ? 0 : f;
    }

    // 连射轮可能在帧计时器更新当前帧数之前派发。同次 frameUpdate 内
    // server.gameFrame 已稳定，枪焰和连射轮共用它。其余装备计时仍走原时钟。
    private static function flashFrame():Number {
        var server:Object = _root.server;
        if (server != null && typeof server.gameFrame == "number" && isFinite(server.gameFrame)) {
            return server.gameFrame;
        }
        return currentFrame();
    }

    private static function shallowCopy(src:Object):Object {
        if (typeof _root.对象浅拷贝 == "function") {
            return _root.对象浅拷贝(src);
        }
        var out:Object = {};
        for (var k:String in src) out[k] = src[k];
        return out;
    }

    private static function isPlayerControlled(unit:MovieClip):Boolean {
        return unit != null && _root.控制目标 === unit._name;
    }

    private static function isSkillKeyHeld(unit:MovieClip):Boolean {
        if (!isPlayerControlled(unit)) return true;
        var keyCode:Number = Number(_root.武器技能键);
        if (isNaN(keyCode) || keyCode <= 0) return true;
        if (typeof _root.按键输入检测 == "function") {
            return Boolean(_root.按键输入检测(unit, keyCode));
        }
        return Key.isDown(keyCode);
    }

    /**
     * 幂等登记两套长枪主动战技到 _root.主动战技函数.长枪。
     * 均采用原子释放，避免被拒绝时误消耗共享冷却或资源。
     */
    public static function registerSkills():Void {
        if (_root.主动战技函数 == null) {
            _root.主动战技函数 = {空手:{}, 兵器:{}, 长枪:{}, 手枪:{}, 手枪2:{}};
        }
        if (_root.主动战技函数.长枪 == null) {
            _root.主动战技函数.长枪 = {};
        }
        _root.主动战技函数.长枪[SKILL_NAME_SHIELD] = {
            原子释放:true,
            初始化:null,
            释放许可判定:function(unit:MovieClip):Boolean {
                return D12BastionController.canTriggerSkill(unit, D12BastionController.SKILL_SHIELD);
            },
            释放:function(unit:MovieClip):Boolean {
                return D12BastionController.triggerSkill(unit, D12BastionController.SKILL_SHIELD);
            }
        };
        _root.主动战技函数.长枪[SKILL_NAME_TURRET] = {
            原子释放:true,
            初始化:null,
            释放许可判定:function(unit:MovieClip):Boolean {
                return D12BastionController.canTriggerSkill(unit, D12BastionController.SKILL_TURRET);
            },
            释放:function(unit:MovieClip):Boolean {
                return D12BastionController.triggerSkill(unit, D12BastionController.SKILL_TURRET);
            }
        };
    }

    public static function getLiveRef(unit:MovieClip, slot:String):Object {
        if (unit == null || unit.__d12Bastion == null) return null;
        var ref:Object = unit.__d12Bastion[slot || "长枪"];
        return isLive(ref) ? ref : null;
    }

    public static function init(ref:Object, param:Object):Void {
        registerSkills();

        var unit:MovieClip = ref.自机;
        var slot:String = ref.装备类型 || "长枪";
        ref.d12Slot = slot;
        ref.gunString = slot + "_引用";
        ref.isLongGun = (slot == "长枪");
        ref.item = ref.inputItem != null ? ref.inputItem : unit[slot];

        // 1. 常规巴雷特重管暖机参数（300 → 600 RPM）
        ref.baseStartInterval = numParam(param, "baseStartInterval", 200);
        ref.baseMinInterval = numParam(param, "baseMinInterval", 100);
        ref.baseWarmupPerShot = Math.max(0.02, numParam(param, "baseWarmupPerShot", 0.125));
        ref.baseDecayDelayFrames = Math.max(1, numParam(param, "baseDecayDelayFrames", 15));
        ref.baseDecayPerFrame = Math.max(0.001, numParam(param, "baseDecayPerFrame", 0.02));

        // 2. 共用战技冷却（退出战技后计完整 25 秒）
        ref.skillCooldownMs = Math.max(1000, numParam(param, "skillCooldownMs", 25000));
        ref.skillCooldownFrames = Math.ceil(ref.skillCooldownMs / ManualCooldownService.FRAME_MS);

        // 3. 护盾战技参数（正交于常规射击；50% 保守减伤 + 偏转盾 + 韧性同生命周期）
        ref.shieldHpRatio = numParam(param, "shieldHpRatio", 0.30);
        ref.shieldMinCap = Math.max(100, numParam(param, "shieldMinCap", 1200));
        ref.shieldStrengthBonus = numParam(param, "shieldStrengthBonus", 160);
        ref.shieldDurationFrames = Math.max(30, numParam(param, "shieldDurationFrames", 240));
        ref.shieldDamageTakenMult = Math.max(0.1, Math.min(1.0, numParam(param, "shieldDamageTakenMult", 0.5)));
        ref.shieldToughness = numParam(param, "shieldToughness", 60);
        ref.drBuffId = DR_BUFF_PREFIX + slot;
        ref.toughnessBuffId = TOUGHNESS_BUFF_PREFIX + slot;

        // 4. 九管炮台战技参数（原地固定蓄力 1.5s，6000 RPM 纵向加强普通联弹，固定 400 发预算，最终威力继承 35%）
        ref.turretChargeFrames = Math.max(9, numParam(param, "turretChargeFrames", 45));
        ref.turretBudgetRounds = Math.max(10, Math.round(numParam(param, "turretBudgetRounds", 400)));
        ref.turretPowerMult = Math.max(0.05, numParam(param, "turretPowerMult", 0.35));
        ref.turretDiffusion = numParam(param, "turretDiffusion", 5);
        ref.turretVelocity = numParam(param, "turretVelocity", 55);
        ref.turretBulletSize = numParam(param, "turretBulletSize", 30);
        ref.turretBullet = strParam(param, "turretBullet", "纵向机枪联弹-加强普通子弹");
        ref.turretBulletRename = strParam(param, "turretBulletRename", "加强普通子弹");
        ref.turretSound = strParam(param, "turretSound", "m134_6连发_2.wav");
        ref.soundPeriod = Math.max(1, Math.round(numParam(param, "turretSoundIntervalFrames", 5)));
        ref.turretBulletHit = strParam(param, "turretBulletHit", "火花");

        // 5. 主动战技描述符（供 Q 切换时通过 装载主动战技 刷新战技栏）
        ref.skillShieldDef = (param != null && param.skill_shield != null) ? param.skill_shield : {
            skillname:SKILL_NAME_SHIELD,
            description:"按战技键展开光盾，仍可照常射击。护盾持续8秒，容量为生命上限的30%，最低1200。护盾存在时受到的伤害减半，韧性提高60点。换枪或切换战技会收盾。",
            cd:ref.skillCooldownMs,
            mp:0,
            skillLocked:true
        };
        ref.skillTurretDef = (param != null && param.skill_turret != null) ? param.skill_turret : {
            skillname:SKILL_NAME_TURRET,
            description:"按住战技键，在原地蓄力1.5秒后展开九管，4秒内打完400发加强普通子弹。松手或受打断即收起，余弹不保留。",
            cd:ref.skillCooldownMs,
            mp:0,
            skillLocked:true
        };

        // 清理旧实例（防止同槽重入残留）
        if (unit.__d12Bastion != null && unit.__d12Bastion[slot] != null) {
            dispose(unit.__d12Bastion[slot]);
        }
        if (unit.__d12Bastion == null) unit.__d12Bastion = {};
        unit.__d12Bastion[slot] = ref;

        // 恢复持久战技配置模式（仅记忆护盾/炮台槽选择，不跨图自动开启战技）
        var savedSkillMode:Number = SKILL_SHIELD;
        if (ref.isLongGun && ref.item != null && ref.item.value != null
                && Number(ref.item.value.d12SkillMode) == SKILL_TURRET) {
            savedSkillMode = SKILL_TURRET;
        }
        ref.skillMode = savedSkillMode;
        ref.activeSkill = ACTIVE_NONE;
        ref.phase = PHASE_IDLE;
        ref.phaseFrame = FOLDED_START;

        ref.warmup = 0;
        ref.foldedHeat = 0;
        ref.foldedRecoilIdx = 0;
        resetRotor(ref);
        ref.turretOwner = null;
        ref.lastFireFrame = -999;
        ref.lastFlashFrame = -999;

        ref.sharedCooldownUntilFrame = 0;
        ref.shieldToken = null;
        ref.drPod = null;
        ref.toughnessPod = null;
        ref.shieldMaxCap = ref.shieldMinCap;
        ref.cycleTick = 0;

        ref.turretChargeTick = 0;
        ref.turretRoundsLeft = 0;
        ref.turretBurstPhase = 0;
        ref.turretHeat = 0;

        ref.muzzleFxFrames = 0;
        ref.foldedFxFrame = 1;
        ref.shieldFlash = false;
        ref.turretFxFrame = 1;

        ref.wasTransformKeyDown = ref.isLongGun && typeof _root.按键输入检测 == "function"
            && _root.按键输入检测(unit, _root.武器变形键) ? true : false;
        ref.disposed = false;

        // 装载当前选择的主动战技到长枪槽
        if (ref.isLongGun) {
            equipActiveSkill(ref);
        }

        // 注册常规暖机射速提供器（独立 1 参工厂避免 CS6 StoreRegister 闭包隐患）
        var cadenceParams:Object = (slot == "手枪2" && unit.攻击模式 == "双枪")
            ? ShootCore.secondaryParams : ShootCore.primaryParams;
        ref.cadenceParams = cadenceParams;
        ref.intervalProvider = createIntervalProvider(ref);
        if (ref.item != null) {
            ShootCore.setIntervalProvider(unit, cadenceParams, ref.item, ref.intervalProvider);
        }

        GunLifecycleBinding.configureShot(ref, prepareShot, commitShot);
        PlacementVisual.hookVisualUpdate(unit, ref.gunString, ref, syncVisual);
        ref.生命周期函数列表.push({动作:dispose, 额外参数:ref});

        syncVisual(ref);
    }

    public static function isLive(ref:Object):Boolean {
        if (ref == null || ref.disposed) return false;
        var unit:MovieClip = ref.自机;
        if (unit == null || unit._parent == undefined || unit.version !== ref.版本号) return false;
        if (unit.__d12Bastion == null || unit.__d12Bastion[ref.d12Slot] !== ref) return false;
        if (ref.item != null && unit[ref.d12Slot] !== ref.item) return false;
        return true;
    }

    private static function isHeldActive(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        return EquipmentFireIntent.isHeld(unit, ref.d12Slot)
            && unit.hp > 0 && !_root.暂停
            && _root.gameworld.__combatAdmitted !== false;
    }

    private static function notifyPlayer(ref:Object, msg:String):Void {
        if (ref.是否为主角 && typeof _root.发布消息 == "function") {
            _root.发布消息(msg);
        }
    }

    private static function persistSkillMode(ref:Object, mode:Number):Void {
        if (!ref.isLongGun || ref.item == null || ref.item.value == null) return;
        var saved:Number = (mode == SKILL_TURRET) ? SKILL_TURRET : SKILL_SHIELD;
        if (ref.item.value.d12SkillMode != saved) {
            ref.item.value.d12SkillMode = saved;
            if (ref.是否为主角 && _root.存档系统 != null) {
                org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
            }
        }
    }

    private static function equipActiveSkill(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        if (unit == null || !ref.isLongGun) return;
        var skillDef:Object = (ref.skillMode == SKILL_TURRET) ? ref.skillTurretDef : ref.skillShieldDef;
        if (typeof unit.装载主动战技 == "function") {
            unit.装载主动战技(skillDef, "长枪", ref.item);
        }
        var bar:Object = _root.玩家信息界面.玩家必要信息界面.战技栏;
        if (ref.是否为主角 && bar != null && typeof bar.战技栏图标刷新 == "function") {
            bar.战技栏图标刷新();
        }
    }

    /**
     * 退出战技时提交完整共享冷却（25 秒），确保护盾与炮台共用冷却且退出后计全额。
     */
    public static function commitSharedCooldown(ref:Object, frame:Number):Void {
        var unit:MovieClip = ref.自机;
        if (unit.__weaponSkillUntilExit !== ref) return;
        delete unit.__weaponSkillUntilExit;
        var duration:Number = ref.skillCooldownMs;
        var frames:Number = ref.skillCooldownFrames;
        if (ref.castLoad > 1) {
            duration *= ref.castLoad;
            frames = Math.ceil(duration / ManualCooldownService.FRAME_MS);
        }
        delete ref.castLoad;
        ref.sharedCooldownUntilFrame = Math.max(ref.sharedCooldownUntilFrame, frame + frames);
        if (ref.是否为主角) {
            ManualCooldownService.start(ManualCooldownService.WEAPON_SKILL_KEY, duration);
        }
    }

    /**
     * Q 键切换战技配置模式（护盾 ↔ 炮台）。
     * - 绝不重置共享冷却；
     * - 若护盾正处于展开/在线/受击中，立即同步卸载护盾/减伤/韧性并进入完整共享冷却；
     * - 炮台蓄力/倾泻或碎盾收束期间禁止切模组，防止状态打架。
     */
    public static function toggleSkillMode(ref:Object, frame:Number):Boolean {
        if (!isLive(ref) || !ref.isLongGun) return false;
        if (ref.activeSkill == ACTIVE_TURRET || ref.phase == PHASE_SHATTER) {
            return false;
        }
        if (ref.activeSkill == ACTIVE_SHIELD) {
            endShield(ref, frame, true, false);
        }
        ref.skillMode = (ref.skillMode == SKILL_SHIELD) ? SKILL_TURRET : SKILL_SHIELD;
        persistSkillMode(ref, ref.skillMode);
        equipActiveSkill(ref);
        notifyPlayer(ref, ref.skillMode == SKILL_TURRET
            ? "九管炮台 · 按住战技键展开"
            : "棱堡护盾 · 按战技键展开");
        syncVisual(ref);
        return true;
    }

    public static function canTriggerSkill(unit:MovieClip, expectedMode:Number):Boolean {
        var ref:Object = getLiveRef(unit, "长枪");
        if (ref == null || !ref.isLongGun) return false;
        if (ref.skillMode != expectedMode) return false;
        if (unit.__weaponSkillUntilExit != null) return false;
        if (ref.是否为主角 && !ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY)) return false;
        if (ref.activeSkill != ACTIVE_NONE || ref.phase != PHASE_IDLE) return false;
        if (!isHeldActive(ref)) return false;
        if (unit.攻击模式 != "长枪" || unit.倒地 || unit.浮空 || unit.hp <= 0) return false;
        if (unit.状态 == "击倒" || unit.状态 == "倒地" || unit.状态 == "技能" || unit.状态 == "战技") return false;
        if (expectedMode == SKILL_TURRET) {
            if (unit.换弹中 || unit.man.换弹标签 === true || unit.__cf6TraversalOwner != undefined
                    || unit.__cf6ElevatorPoseOwner != undefined || unit.__cf6VehicleOwner != undefined) return false;
            if (unit.状态 != "长枪站立" && unit.状态 != "长枪行走" && unit.状态 != "长枪跑") return false;
        }
        var frame:Number = currentFrame();
        if (frame < ref.sharedCooldownUntilFrame) return false;
        return true;
    }

    public static function triggerSkill(unit:MovieClip, expectedMode:Number):Boolean {
        if (!canTriggerSkill(unit, expectedMode)) return false;
        var ref:Object = getLiveRef(unit, "长枪");
        // Reserve the slot, without publishing a countdown until the effect ends.
        ref.castLoad = CombatLoad.weaponFactor(unit);
        unit.__weaponSkillUntilExit = ref;

        if (expectedMode == SKILL_SHIELD) {
            ref.activeSkill = ACTIVE_SHIELD;
            ref.phase = PHASE_DEPLOYING;
            ref.phaseFrame = DEPLOY_START;
            ref.cycleTick = 0;
            notifyPlayer(ref, "棱堡护盾展开");
            syncVisual(ref);
            return true;
        }

        // 炮台战技：原地固定锁移、阻断常规射击、进入 1.5s 展开蓄力
        ref.activeSkill = ACTIVE_TURRET;
        ref.phase = PHASE_TURRET_CHARGE;
        ref.phaseFrame = UNFOLD_START;
        ref.turretChargeTick = 0;
        ref.turretRoundsLeft = ref.turretBudgetRounds;
        ref.turretBurstPhase = 0;
        ref.turretHeat = 0;
        ref.foldedHeat = 0;
        resetRotor(ref);
        ref.warmup = 0;
        ref.foldedRecoilIdx = 0;
        ref.muzzleFxFrames = 0;
        setTurretRooted(unit, true);
        ref.turretOwner = unit.man;
        notifyPlayer(ref, "炮台展开中，松手收起");
        syncVisual(ref);
        return true;
    }

    private static function setTurretRooted(unit:MovieClip, rooted:Boolean):Void {
        if (unit == null) return;
        if (rooted) {
            unit.__d12TurretRooted = true;
            if (!unit.倒地 && !unit.浮空 && unit.状态 != "长枪站立"
                    && typeof unit.状态改变 == "function") {
                unit.状态改变("长枪站立");
            }
        } else {
            if (unit.__d12TurretRooted !== undefined) {
                delete unit.__d12TurretRooted;
            }
        }
    }

    private static function ownsTurret(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        if (unit.__weaponSkillUntilExit !== ref || unit.__d12TurretRooted !== true
                || unit.状态 != "长枪站立" || unit.倒地 || unit.浮空 || unit.换弹中
                || unit.man.换弹标签 === true || unit.__cf6TraversalOwner != undefined
                || unit.__cf6ElevatorPoseOwner != undefined || unit.__cf6VehicleOwner != undefined
                || unit.攻击模式 != "长枪" || !isSkillKeyHeld(unit)) return false;
        // A stance change may install its replacement man on the next Flash frame.
        if (ref.turretChargeTick == 0) ref.turretOwner = unit.man;
        return unit.man === ref.turretOwner;
    }

    private static function createIntervalProvider(ref:Object):Object {
        return {
            evaluate:function():Number {
                return D12BastionController.evaluateInterval(ref);
            }
        };
    }

    public static function evaluateInterval(ref:Object):Number {
        if (!isLive(ref)) return 200;
        var w:Number = Math.max(0, Math.min(1, ref.warmup));
        return Math.round(ref.baseStartInterval - (ref.baseStartInterval - ref.baseMinInterval) * w);
    }

    private static function bindShieldCallbacks(layer:Shield, ref:Object):Void {
        layer.setCallbacks({
            onHit:function(s:Object, amount:Number):Void {
                D12BastionController.onShieldHit(ref, s, amount);
            },
            onBreak:function(s:Object):Void {
                D12BastionController.onShieldEnded(ref, s, true);
            },
            onExpire:function(s:Object):Void {
                D12BastionController.onShieldEnded(ref, s, false);
            }
        });
    }

    private static function applyShieldBuffs(ref:Object, enable:Boolean):Void {
        var unit:MovieClip = ref.自机;
        var bm:Object = unit != null ? unit.buffManager : null;
        var prevDr:PodBuff = ref.drPod;
        var prevTough:PodBuff = ref.toughnessPod;
        ref.drPod = null;
        ref.toughnessPod = null;
        if (bm == null) return;

        if (prevDr != null && typeof bm.removeBuffIfCurrent == "function") {
            bm.removeBuffIfCurrent(ref.drBuffId, prevDr);
        } else if (typeof bm.removeBuff == "function") {
            bm.removeBuff(ref.drBuffId);
        }

        if (prevTough != null && typeof bm.removeBuffIfCurrent == "function") {
            bm.removeBuffIfCurrent(ref.toughnessBuffId, prevTough);
        } else if (typeof bm.removeBuff == "function") {
            bm.removeBuff(ref.toughnessBuffId);
        }

        if (!enable || typeof bm.addBuffImmediate != "function") return;

        if (ref.shieldDamageTakenMult > 0 && ref.shieldDamageTakenMult < 1) {
            var drPod:PodBuff = new PodBuff(
                "damageTakenMultiplier",
                BuffCalculationType.MULT_NEGATIVE,
                ref.shieldDamageTakenMult
            );
            if (bm.addBuffImmediate(drPod, ref.drBuffId) != null) {
                ref.drPod = drPod;
            }
        }
        if (ref.shieldToughness > 0) {
            var toughPod:PodBuff = new PodBuff("韧性加成", BuffCalculationType.ADD, ref.shieldToughness);
            if (bm.addBuffImmediate(toughPod, ref.toughnessBuffId) != null) {
                ref.toughnessPod = toughPod;
            }
        }
    }

    private static function activateShield(ref:Object, frame:Number):Void {
        var unit:MovieClip = ref.自机;
        clearShieldAssets(ref);

        var maxHp:Number = Number(unit.hp满血值);
        if (!(maxHp > 0) || isNaN(maxHp)) maxHp = 3000;
        var cap:Number = Math.max(ref.shieldMinCap, Math.round(maxHp * ref.shieldHpRatio));
        var baseDef:Number = Number(unit.防御力);
        if (isNaN(baseDef) || baseDef < 0) baseDef = 200;
        var strength:Number = Math.round(baseDef + ref.shieldStrengthBonus);

        var layer:Shield = Shield.createTemporary(cap, strength, ref.shieldDurationFrames, SHIELD_NAME);
        var token:Object = {id:layer.getId(), active:true, layer:layer};
        bindShieldCallbacks(layer, ref);

        var container:AdaptiveShield = unit.shield;
        if (container != null && typeof container.addShield == "function") {
            if (container.addShield(layer, true)) {
                ref.shieldToken = token;
                ref.shieldMaxCap = cap;
                applyShieldBuffs(ref, true);
                return;
            }
        }
        // 容器不可用时安全退回并进入冷却，不留残留状态
        endShield(ref, frame, true, false);
    }

    public static function clearShieldAssets(ref:Object):Void {
        applyShieldBuffs(ref, false);
        if (ref.shieldFlash) {
            ref.shieldFlash = false;
            ref.muzzleFxFrames = 0;
        }
        var token:Object = ref.shieldToken;
        ref.shieldToken = null;
        if (token != null) {
            token.active = false;
            var unit:MovieClip = ref.自机;
            var container:AdaptiveShield = unit != null ? unit.shield : null;
            if (container != null && typeof container.removeShieldById == "function") {
                container.removeShieldById(token.id);
            }
        }
    }

    private static function endShield(ref:Object, frame:Number, playRetract:Boolean, playShatter:Boolean):Void {
        var retractFrom:Number = ref.phase == PHASE_DEPLOYING
            ? Math.min(ref.phaseFrame, DEPLOY_DARK_END) : DEPLOY_DARK_END;
        clearShieldAssets(ref);
        ref.activeSkill = ACTIVE_NONE;
        ref.foldedRecoilIdx = 0;
        commitSharedCooldown(ref, frame);
        if (playShatter) {
            ref.phase = PHASE_SHATTER;
            ref.phaseFrame = SHATTER_START;
        } else if (playRetract) {
            ref.phase = PHASE_RETRACTING;
            ref.phaseFrame = retractFrom;
        } else {
            ref.phase = PHASE_IDLE;
            ref.phaseFrame = FOLDED_START;
        }
    }

    public static function onShieldHit(ref:Object, shieldObj:Object, amount:Number):Void {
        if (!isLive(ref) || ref.shieldToken == null || !ref.shieldToken.active) return;
        if (shieldObj != null && typeof shieldObj.getId == "function"
                && shieldObj.getId() !== ref.shieldToken.id) return;
        if (ref.activeSkill == ACTIVE_SHIELD && (ref.phase == PHASE_IDLE || ref.phase == PHASE_HIT)) {
            ref.phase = PHASE_HIT;
            ref.phaseFrame = HIT_START;
            syncVisual(ref);
        }
    }

    public static function onShieldEnded(ref:Object, shieldObj:Object, broken:Boolean):Void {
        if (!isLive(ref) || ref.shieldToken == null || !ref.shieldToken.active) return;
        if (shieldObj != null && typeof shieldObj.getId == "function"
                && shieldObj.getId() !== ref.shieldToken.id) return;
        var frame:Number = currentFrame();
        endShield(ref, frame, true, broken);
        notifyPlayer(ref, broken ? "棱堡护盾破碎" : "棱堡护盾收回");
        syncVisual(ref);
    }

    private static function shieldHpRatioNow(ref:Object):Number {
        var token:Object = ref.shieldToken;
        if (token == null || !token.active || token.layer == null) return 0;
        var maxCap:Number = ref.shieldMaxCap > 0 ? ref.shieldMaxCap : 1;
        var cur:Number = Number(token.layer.getCapacity());
        if (isNaN(cur) || cur <= 0) return 0;
        return Math.max(0, Math.min(1, cur / maxCap));
    }

    private static function resetRotor(ref:Object):Void {
        ref.spinPhase = 0;
        ref.spinSpeed = 0;
        ref.driveTicks = 0;
        ref.coast = 0;
    }

    // Stop on a parked pose *ahead* of the current one. Quantize the destination,
    // not each step. This keeps the angular velocity continuous across release.
    private static function startCoast(ref:Object, ticks:Number):Void {
        var speed:Number = ref.spinSpeed;
        if (!(speed > 0)) {
            resetRotor(ref);
            return;
        }
        // A cancelled, barely moving deployment can fold from the nearest tooth.
        // Do not make it wait a whole revolution just to align with pose 1.
        var quantum:Number = speed < 0.45 ? 1 : FOLDED_COUNT;
        var target:Number = Math.round((ref.spinPhase + speed * ticks * 0.5) / quantum) * quantum;
        if (target - ref.spinPhase < 0.5) target += quantum;
        var distance:Number = target - ref.spinPhase;
        ref.coastTarget = target % FOLDED_COUNT;
        ref.coastSpan = Math.max(1, Math.round(2 * distance / speed));
        ref.coast = ref.coastSpan;
        ref.coastArc = distance;
        ref.driveTicks = 0;
    }

    private static function coastRotor(ref:Object):Void {
        ref.coast--;
        if (ref.coast <= 0) {
            resetRotor(ref);
            return;
        }
        var fraction:Number = ref.coast / ref.coastSpan;
        var remaining:Number = ref.coastArc * fraction * fraction;
        ref.spinPhase = (ref.coastTarget + FOLDED_COUNT - (remaining % FOLDED_COUNT)) % FOLDED_COUNT;
    }

    private static function endTurret(ref:Object, frame:Number, playFold:Boolean, reason:String, lastShot:Boolean):Void {
        var unit:MovieClip = ref.自机;
        // Coast is cosmetic only. Keep the final successful flash for this frame.
        if (playFold && ref.spinSpeed > 0) {
            startCoast(ref, 30 * ref.spinSpeed);
            ref.coastHeat = ref.turretHeat;
        } else {
            resetRotor(ref);
        }
        ref.turretOwner = null;
        setTurretRooted(unit, false);
        ref.turretRoundsLeft = 0;
        ref.turretChargeTick = 0;
        ref.turretBurstPhase = 0;
        ref.muzzleFxFrames = lastShot ? 1 : 0;
        ref.activeSkill = ACTIVE_NONE;
        commitSharedCooldown(ref, frame);
        if (playFold) {
            ref.phase = PHASE_FOLDING;
            if (ref.phaseFrame < UNFOLD_START || ref.phaseFrame > UNFOLD_END) {
                ref.phaseFrame = UNFOLD_END;
            }
        } else {
            ref.phase = PHASE_IDLE;
            ref.phaseFrame = FOLDED_START;
        }
        if (reason != null && reason.length > 0) {
            notifyPlayer(ref, reason);
        }
    }

    /**
     * 炮台战技发射：沿用 ShootInitCore.generateBulletProps 继承全套角色/防具/强化/插件词条，
     * 仅对最终子弹威力乘以炮台火力系数（默认 0.35），并以纵向加强普通联弹 3/3/4 节奏达成 6000 RPM。
     */
    private static function fireTurretVolley(ref:Object, splitCount:Number):Number {
        var unit:MovieClip = ref.自机;
        if (unit == null || typeof _root.子弹区域shoot传递 != "function") return 0;
        var gun:MovieClip = unit[ref.gunString];
        var muzzle:MovieClip = gun != null ? gun.枪口位置 : null;
        if (muzzle == null || isNaN(muzzle._x)) return 0;

        var weaponAttr:Object = unit.长枪属性 != null ? unit.长枪属性 : (unit.长枪数据 != null ? unit.长枪数据.data : null);
        if (weaponAttr == null) return 0;

        var bp:Object = ShootInitCore.generateBulletProps(unit, "长枪", weaponAttr, {}, unit.man, "子弹属性", null);
        if (bp == null) return 0;
        if (unit.__titaniumType61 != null && typeof unit.__titaniumType61.projectShot == "function") {
            bp = unit.__titaniumType61.projectShot(unit, "长枪", ref.item, bp);
        }

        bp.子弹种类 = ref.turretBullet;
        bp.子弹重命名 = ref.turretBulletRename;
        bp.霰弹值 = splitCount;
        bp.ammoCost = 0;
        bp.每帧补弹数 = splitCount;
        bp.发射间隔毫秒 = 33;
        bp.子弹威力 = Math.max(1, Math.round(Number(bp.子弹威力) * ref.turretPowerMult));
        bp.子弹散射度 = ref.turretDiffusion;
        bp.站立子弹散射度 = ref.turretDiffusion;
        bp.子弹速度 = ref.turretVelocity;
        bp.Z轴攻击范围 = ref.turretBulletSize;
        // One short sampled burst per group of volleys, not one per 30 Hz tick.
        bp.声音 = ref.turretBurstPhase % ref.soundPeriod == 0 ? ref.turretSound : "";
        bp.发射效果 = "";
        bp.击中地图效果 = ref.turretBulletHit;
        bp.武器扩散倍率 = 1;

        WeaponFireCore.updateMuzzlePosition(unit, muzzle, bp);
        WeaponFireCore.applyAimingLogic(unit, "长枪", bp);
        var receipt:Object = {rounds:0};
        _root.子弹区域shoot传递(bp, receipt);
        return receipt.rounds > 0 && receipt.rounds <= splitCount ? receipt.rounds : 0;
    }

    public static function prepareShot(ref:Object, muzzle:MovieClip, props:Object):Object {
        if (!isLive(ref) || ref.activeSkill == ACTIVE_TURRET) return null;
        var copy:Object = shallowCopy(props);
        // Native shot props are shared; suppress the generic flash on this copy only.
        if (ref.自机[ref.gunString].动画.重焰 != null) copy.发射效果 = "";
        return {props:copy, roundCost:1};
    }

    public static function commitShot(ref:Object, shot:Object):Void {
        if (!isLive(ref) || ref.activeSkill == ACTIVE_TURRET) return;
        if (ref.phase == PHASE_FOLDING) {
            ref.phase = PHASE_IDLE;
            resetRotor(ref);
            ref.turretHeat = 0;
        }
        ref.lastFireFrame = currentFrame();
        ref.lastFlashFrame = flashFrame();
        ref.warmup = Math.min(1, ref.warmup + ref.baseWarmupPerShot);
        // Keep the angle on every new shot, including a restart during coast.
        ref.spinSpeed = 0.4 + 0.6 * ref.warmup;
        ref.driveTicks = Math.max(1, Math.round(evaluateInterval(ref) * 0.03));
        ref.coast = 0;
        ref.foldedHeat = Math.min(3, ref.foldedHeat + 0.35);
        ref.foldedRecoilIdx = 1;
        ref.muzzleFxFrames = 2;
        // 按这一发提交时的实际盾状态取样，展开途中的普通枪焰不会变成盾焰。
        ref.shieldFlash = ref.activeSkill == ACTIVE_SHIELD && ref.shieldToken != null && ref.shieldToken.active;
        // 两组焰形各有一帧爆闪、一帧退焰。每次成功射击都从爆闪开始。
        ref.foldedFxFrame = ref.foldedFxFrame == 2 ? 4 : 2;
        syncVisual(ref);
    }

    public static function tick(ref:Object):Void {
        if (!isLive(ref)) {
            dispose(ref);
            return;
        }
        var unit:MovieClip = ref.自机;
        var frame:Number = currentFrame();
        if (_root.暂停 && unit.hp > 0 && EquipmentFireIntent.isHeld(unit, ref.d12Slot)) return;
        var held:Boolean = isHeldActive(ref);

        // 变形键 Q 上升沿检测（仅玩家主控长枪槽切换护盾/炮台战技模组）
        if (ref.isLongGun && isPlayerControlled(unit)) {
            var pressed:Boolean = KeyEdgeTrigger.onRise(ref, unit, _root.武器变形键, "wasTransformKeyDown");
            if (pressed && held && !unit.倒地) {
                toggleSkillMode(ref, frame);
            }
        }

        // 收枪、死亡或退出战斗时卸载。暂停仅冻结已持有的状态。
        if (!held) {
            if (ref.activeSkill == ACTIVE_SHIELD) {
                endShield(ref, frame, false, false);
            } else if (ref.activeSkill == ACTIVE_TURRET) {
                endTurret(ref, frame, false, null);
            } else if (ref.phase != PHASE_IDLE) {
                ref.phase = PHASE_IDLE;
                ref.phaseFrame = FOLDED_START;
            }
            ref.warmup = 0;
            resetRotor(ref);
            ref.foldedRecoilIdx = 0;
            ref.muzzleFxFrames = 0;
            ref.foldedHeat = Math.max(0, ref.foldedHeat - 0.08);
            ref.turretHeat = Math.max(0, ref.turretHeat - 0.14);
            syncVisual(ref);
            return;
        }

        // 常规射击暖机冷却与炮口焰衰减
        var idleSinceFire:Number = frame - ref.lastFireFrame;
        if (idleSinceFire > ref.baseDecayDelayFrames) {
            ref.warmup = Math.max(0, ref.warmup - ref.baseDecayPerFrame);
            ref.foldedHeat = Math.max(0, ref.foldedHeat - 0.06);
        }
        if (ref.activeSkill != ACTIVE_TURRET) {
            if (ref.phase != PHASE_FOLDING) {
                if (ref.driveTicks > 0) {
                    ref.spinPhase = (ref.spinPhase + ref.spinSpeed) % FOLDED_COUNT;
                    ref.driveTicks--;
                    if (ref.driveTicks == 0) startCoast(ref, 46 * ref.spinSpeed);
                } else if (ref.coast > 0) {
                    coastRotor(ref);
                }
            }
            if (ref.foldedRecoilIdx > 0) {
                ref.foldedRecoilIdx += ref.warmup >= 0.75 ? 2 : 1;
                if (ref.foldedRecoilIdx >= FOLDED_COUNT) ref.foldedRecoilIdx = 0;
            }
        }
        if (ref.muzzleFxFrames > 0) {
            // 射击回执与装备周期的先后顺序不固定，同帧回调不消耗爆闪。
            if (ref.activeSkill == ACTIVE_TURRET || ref.phase == PHASE_FOLDING) {
                ref.muzzleFxFrames--;
            } else {
                var flashAge:Number = flashFrame() - ref.lastFlashFrame;
                ref.muzzleFxFrames = Math.max(0, 2 - Math.max(0, flashAge));
            }
        }

        // 驱动战技阶段状态机
        if (ref.phase == PHASE_DEPLOYING) {
            if (ref.phaseFrame < DEPLOY_END) {
                ref.phaseFrame++;
            } else {
                ref.phase = PHASE_IDLE;
                ref.cycleTick = 0;
                activateShield(ref, frame);
            }
        } else if (ref.phase == PHASE_HIT) {
            if (ref.phaseFrame < HIT_END) {
                ref.phaseFrame++;
            } else {
                ref.phase = PHASE_IDLE;
            }
        } else if (ref.phase == PHASE_SHATTER) {
            if (ref.phaseFrame < SHATTER_END) {
                ref.phaseFrame++;
            } else {
                // 裂解完毕 -> 暗态收回（27 -> 22，无光盾）
                ref.phase = PHASE_RETRACTING;
                ref.phaseFrame = DEPLOY_DARK_END;
            }
        } else if (ref.phase == PHASE_RETRACTING) {
            if (ref.phaseFrame > DEPLOY_START) {
                ref.phaseFrame--;
            } else {
                ref.phase = PHASE_IDLE;
                ref.phaseFrame = FOLDED_START;
                ref.foldedRecoilIdx = 0;
            }
        } else if (ref.phase == PHASE_TURRET_CHARGE) {
            if (!ownsTurret(ref)) {
                endTurret(ref, frame, true, "炮台展开中断");
            } else {
                ref.turretChargeTick++;
                var progress:Number = ref.turretChargeTick / ref.turretChargeFrames;
                // First half: unlock and deploy. Second half: accelerate the six poses.
                ref.phaseFrame = UNFOLD_START + Math.min(8, Math.floor(progress * 16));
                if (progress >= 0.55) {
                    ref.spinSpeed = 0.15 + (progress - 0.55) * 1.85;
                    ref.spinPhase = (ref.spinPhase + ref.spinSpeed) % TURRET_COUNT;
                    ref.turretHeat = (progress - 0.55) * 2.67;
                }
                if (ref.turretChargeTick >= ref.turretChargeFrames) {
                    ref.phase = PHASE_TURRET_FIRE;
                    notifyPlayer(ref, "九管齐射");
                }
            }
        } else if (ref.phase == PHASE_TURRET_FIRE) {
            if (!ownsTurret(ref)) {
                endTurret(ref, frame, true, "九管炮台收起");
            } else {
                var cycleSplit:Number = TURRET_BURST_CYCLE[ref.turretBurstPhase % 3];
                var actualSplit:Number = fireTurretVolley(ref, Math.min(cycleSplit, ref.turretRoundsLeft));
                if (!isLive(ref) || ref.activeSkill != ACTIVE_TURRET) return;
                if (actualSplit <= 0) {
                    endTurret(ref, frame, true, "炮台射击中断");
                } else {
                    // 每次展开都以 3/3/4 的同一拍起播，上、下、双束各两种轮廓。
                    ref.turretFxFrame = 2 + ref.turretBurstPhase % TURRET_COUNT;
                    ref.turretBurstPhase++;
                    ref.turretRoundsLeft -= actualSplit;
                    ref.spinSpeed = 1;
                    ref.spinPhase = (ref.spinPhase + 1) % TURRET_COUNT;
                    var spentRatio:Number = 1 - (ref.turretRoundsLeft / ref.turretBudgetRounds);
                    ref.turretHeat = Math.min(8, 1.2 + spentRatio * 6.8);
                    ref.muzzleFxFrames = 2;
                }
                if (actualSplit > 0 && ref.turretRoundsLeft <= 0) {
                    endTurret(ref, frame, true, "炮台弹药耗尽", true);
                }
            }
        } else if (ref.phase == PHASE_FOLDING) {
            if (ref.coast > 0) {
                coastRotor(ref);
                ref.turretHeat = ref.coastHeat * (0.2 + 0.8 * ref.coast / ref.coastSpan);
            } else if (ref.phaseFrame > UNFOLD_START) {
                ref.phaseFrame--;
            } else {
                ref.phase = PHASE_IDLE;
                ref.phaseFrame = FOLDED_START;
                ref.foldedHeat = Math.max(ref.foldedHeat, Math.min(2, ref.turretHeat));
                ref.turretHeat = 0;
            }
        } else {
            // PHASE_IDLE
            if (ref.activeSkill == ACTIVE_SHIELD) {
                if (ref.shieldToken == null || !ref.shieldToken.active) {
                    endShield(ref, frame, true, false);
                } else {
                    ref.cycleTick++;
                }
            }
        }

        syncVisual(ref);
    }

    public static function computeBodyFrame(ref:Object):Number {
        if (ref.phase == PHASE_TURRET_FIRE || (ref.phase == PHASE_TURRET_CHARGE && ref.turretHeat > 0)
                || (ref.phase == PHASE_FOLDING && ref.coast > 0)) {
            return TURRET_START + (Math.round(ref.spinPhase) % TURRET_COUNT);
        }
        if (ref.phase == PHASE_DEPLOYING || ref.phase == PHASE_RETRACTING
                || ref.phase == PHASE_HIT || ref.phase == PHASE_SHATTER
                || ref.phase == PHASE_TURRET_CHARGE || ref.phase == PHASE_FOLDING) {
            return ref.phaseFrame;
        }
        if (ref.activeSkill == ACTIVE_SHIELD) {
            return CYCLE_START + (Math.floor(ref.cycleTick / 2) % CYCLE_COUNT);
        }
        return FOLDED_START + ref.foldedRecoilIdx;
    }

    private static function seek(clip:MovieClip, pose:Number):Void {
        if (clip != null && clip._currentframe != pose) clip.gotoAndStop(pose);
    }

    private static function syncIndicators(ref:Object, anim:MovieClip, bodyFrame:Number):Void {
        var bar:Number = 1;
        if (ref.activeSkill == ACTIVE_SHIELD && ref.shieldToken != null) {
            bar += Math.ceil(6 * shieldHpRatioNow(ref));
        } else if (ref.phase == PHASE_TURRET_CHARGE) {
            bar = 7 + Math.max(1, Math.ceil(6 * ref.turretChargeTick / ref.turretChargeFrames));
        } else if (ref.phase == PHASE_TURRET_FIRE) {
            bar = 7 + Math.ceil(6 * ref.turretRoundsLeft / ref.turretBudgetRounds);
        }
        seek(anim.读数, bar);
        seek(anim.模组, ref.skillMode == SKILL_SHIELD ? 2 : 3);
        // One six-pose clip owns the barrels, collars and highlights. The driver
        // is shared with the shield track so a hit or deploy cannot stall spin.
        var rotor:MovieClip = bodyFrame < UNFOLD_START ? anim.重管 : anim.盾下重管;
        if (rotor != null) {
            seek(rotor, 1 + (Math.round(ref.spinPhase) % FOLDED_COUNT));
            var offset:Number = RECOIL_X[ref.foldedRecoilIdx];
            if (rotor._x != offset) rotor._x = offset;
        }
    }

    public static function syncVisual(ref:Object):Void {
        if (ref == null || ref.disposed) return;
        var unit:MovieClip = ref.自机;
        var gun:MovieClip = unit != null ? unit[ref.gunString] : null;
        var anim:MovieClip = gun != null ? gun.动画 : null;
        if (anim == null) return;

        var bodyFrame:Number = computeBodyFrame(ref);
        if (anim._currentframe != bodyFrame) {
            anim.gotoAndStop(bodyFrame);
        }
        syncIndicators(ref, anim, bodyFrame);

        // 盾焰与盾面共用同一交点。开火时短暂撑平，受击仍走原有内凹动画。
        var fxShield:MovieClip = anim.盾焰;
        var gateAge:Number = ref.shieldFlash && fxShield != null ? flashFrame() - ref.lastFlashFrame : -1;
        // 1. 独立前向光盾层（仅护盾在线常态显示并按盾血动态调节透明度）
        var barrier:MovieClip = anim.光盾;
        if (barrier != null) {
            if (ref.activeSkill == ACTIVE_SHIELD && ref.phase == PHASE_IDLE) {
                var bFrame:Number = gateAge >= 0 && gateAge < 5 ? 2 : 2 + (Math.floor(ref.cycleTick / 2) % CYCLE_COUNT);
                if (barrier._currentframe != bFrame) barrier.gotoAndStop(bFrame);
                var hpRatio:Number = shieldHpRatioNow(ref);
                var alphaVal:Number = Math.round(55 + 45 * hpRatio);
                if (hpRatio < 0.4 && (ref.cycleTick % 4) < 2) {
                    alphaVal = Math.max(40, alphaVal - 18);
                }
                barrier._alpha = alphaVal;
            } else {
                if (barrier._currentframe != 1) barrier.gotoAndStop(1);
                barrier._alpha = 100;
            }
        }

        // 2. 重管微红热（热低：1..4）
        var heatLow:MovieClip = anim.热低;
        if (heatLow != null) {
            var lowFrame:Number = ((bodyFrame <= FOLDED_COUNT || bodyFrame >= DEPLOY_START) && ref.foldedHeat > 0.2)
                ? Math.min(4, Math.floor(ref.foldedHeat) + 1) : 1;
            if (heatLow._currentframe != lowFrame) heatLow.gotoAndStop(lowFrame);
        }

        // 3. 九管双区错相红热（热中/热口：1..9，对齐 XM214 错相抖动）
        var heatMid:MovieClip = anim.热中;
        var heatMuz:MovieClip = anim.热口;
        var showTurretHeat:Boolean = bodyFrame >= UNFOLD_END && bodyFrame < DEPLOY_START && ref.turretHeat > 0.05;
        var midFrame:Number = 1;
        var muzFrame:Number = 1;
        if (showTurretHeat) {
            var baseLvl:Number = Math.max(1, Math.min(8, Math.ceil(ref.turretHeat)));
            var flick:Number = currentFrame() % 3;
            midFrame = (flick == 0 && baseLvl > 1) ? baseLvl : (baseLvl + 1);
            muzFrame = (flick == 2 && baseLvl < 8) ? (baseLvl + 2) : (baseLvl + 1);
            if (midFrame > 9) midFrame = 9;
            if (muzFrame > 9) muzFrame = 9;
        }
        if (heatMid != null && heatMid._currentframe != midFrame) heatMid.gotoAndStop(midFrame);
        if (heatMuz != null && heatMuz._currentframe != muzFrame) heatMuz.gotoAndStop(muzFrame);

        // 4. 三轨互斥。盾焰第 6 帧只留上下盾缘的余光，枪口已经熄灭。
        var fxFolded:MovieClip = anim.重焰;
        var fxTurret:MovieClip = anim.炮焰;
        var fFx:Number = 1;
        var tFx:Number = 1;
        var sFx:Number = gateAge == 2 ? 6 : 1;
        if (ref.muzzleFxFrames > 0) {
            if (ref.phase == PHASE_TURRET_FIRE || (ref.phase == PHASE_FOLDING && ref.coast > 0)) {
                tFx = ref.turretFxFrame;
            } else if (gateAge >= 0) {
                sFx = ref.foldedFxFrame + (ref.muzzleFxFrames == 1 ? 1 : 0);
            } else {
                fFx = ref.foldedFxFrame + (ref.muzzleFxFrames == 1 ? 1 : 0);
            }
        }
        // hit_01 盾面缩进约 16 单位，以枪口为轴压缩过盾光束。
        if (fxShield != null) {
            var compressed:Boolean = sFx > 1 && bodyFrame == HIT_START + 1;
            var gateOffset:Number = compressed ? 112 : 0;
            if (fxShield._x != gateOffset) {
                fxShield._xscale = compressed ? 86 : 100;
                fxShield._x = gateOffset;
            }
        }
        seek(fxShield, sFx);
        seek(fxFolded, fFx);
        seek(fxTurret, tFx);
    }

    public static function dispose(ref:Object):Void {
        if (ref == null || ref.disposed) return;
        ref.disposed = true;
        var unit:MovieClip = ref.自机;
        var frame:Number = currentFrame();

        // 若卸装时战技处于激活态，同步进入共享冷却，防换枪刷 CD
        var wasActive:Boolean = (ref.activeSkill != ACTIVE_NONE);
        clearShieldAssets(ref);
        setTurretRooted(unit, false);
        ref.activeSkill = ACTIVE_NONE;
        ref.turretRoundsLeft = 0;
        if (wasActive) {
            commitSharedCooldown(ref, frame);
        }

        if (unit != null && ref.intervalProvider != null && ref.cadenceParams != null) {
            ShootCore.clearIntervalProvider(unit, ref.cadenceParams, ref.intervalProvider);
        }
        if (unit != null && unit.__d12Bastion != null && unit.__d12Bastion[ref.d12Slot] === ref) {
            delete unit.__d12Bastion[ref.d12Slot];
        }

        // 复原视觉至折态冷机
        var gun:MovieClip = unit != null ? unit[ref.gunString] : null;
        var anim:MovieClip = gun != null ? gun.动画 : null;
        if (anim != null) {
            if (anim._currentframe != FOLDED_START) anim.gotoAndStop(FOLDED_START);
            if (anim.光盾 != null) { anim.光盾.gotoAndStop(1); anim.光盾._alpha = 100; }
            if (anim.热低 != null) anim.热低.gotoAndStop(1);
            if (anim.热中 != null) anim.热中.gotoAndStop(1);
            if (anim.热口 != null) anim.热口.gotoAndStop(1);
            if (anim.重焰 != null) anim.重焰.gotoAndStop(1);
            if (anim.盾焰 != null) {
                seek(anim.盾焰, 1);
                anim.盾焰._xscale = 100;
                anim.盾焰._x = 0;
            }
            if (anim.炮焰 != null) anim.炮焰.gotoAndStop(1);
            seek(anim.读数, 1);
            seek(anim.模组, 1);
            seek(anim.重管, 1);
            if (anim.重管 != null) anim.重管._x = 0;
        }
    }
}
