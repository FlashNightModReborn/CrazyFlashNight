import org.flashNight.arki.component.Buff.BuffCalculationType;
import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.component.Buff.MetaBuff;
import org.flashNight.arki.component.Buff.PodBuff;
import org.flashNight.arki.render.BladeMotionTrailsRenderer;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.unit.Action.Huofeng.HuofengNative;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentEmissionState;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentTick;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.PlacementVisual;

/**
 * 大剑「一诺成 · 竞技人才交付保障协议」生命周期与战斗控制器。
 *
 * 机制闭环（四形态通用：原版 / 墨冰 / 狱火 / 黑爪）：
 * 1. 死亡认证（0..316）：大剑近战与冷兵器战技命中敌方时挂单目标死亡标记（90 帧窗口，
 *    最后一次有效大剑命中独占归属，允许佣兵/伙伴/切枪补刀，过滤破甲伪死与 NPC/火凤）。
 * 2. 单件持久化：进度写入 item.value.certKills（0..316）与首次解锁标记 certUnlocked，
 *    随存读档、仓库与冰/火/黑爪涂装进阶保留。
 * 3. 主动激活：满 316/316 后，战斗地图中持剑长按武器变形键（默认 Q）0.5 秒（15 帧）
 *    激活，立即清零至 0/316 并绑定本次挑战（StageRunSession.getCurrentRunId()），
 *    单次挑战最多兑现 1 份协议，激活期间停止积累。
 * 4. 方案 A 增益：本次挑战内仅持大剑期间生效——31.6% 保守减伤（damageTakenMultiplier
 *    MULT_NEGATIVE=0.684，以 MetaBuff 挂载自动接入玩家 Buff HUD）+ 凶斩/瞬步斩/追踪五连
 *    独立 ×1.316 威力乘区；切枪/空手挂起、切回恢复，过图与复活保留，退出/重开失效。
 * 5. 运行时显影：在 刀_引用 上按 刀口位置 锚点动态绘制矢量「100111100」发光铭文，
 *    按涂装自动切换色板，不改动任何 FLA/XFL 美术源库。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GreatswordProtocolController {

    public static var SWORD_NAME:String = "大剑";
    public static var CERT_TARGET:Number = 316;
    public static var CERT_WINDOW_FRAMES:Number = 90;
    public static var HOLD_FRAMES:Number = 15;
    public static var DAMAGE_TAKEN_MULT:Number = 0.684;
    public static var SKILL_MULTIPLIER:Number = 1.316;
    public static var HIT_BEHAVIOR_TYPE:String = "greatswordCert";
    public static var BINARY_GLYPHS:String = "100111100";

    private static var OVERLAY_NAME:String = "__gsBinaryRuneOverlay";
    private static var serial:Number = 0;
    private static var worldSeq:Number = 0;
    private static var _activeRunToken:String = "";
    private static var _redeemedRunToken:String = "";

    public static function resetRunStateForTest():Void {
        _activeRunToken = "";
        _redeemedRunToken = "";
    }

    public static function getCertKills(item:Object):Number {
        if (item == null || typeof item.value != "object" || item.value == null) return 0;
        var raw:Number = Number(item.value.certKills);
        if (isNaN(raw) || !isFinite(raw) || raw <= 0) return 0;
        var floored:Number = Math.floor(raw);
        return floored > CERT_TARGET ? CERT_TARGET : floored;
    }

    public static function isCertUnlocked(item:Object):Boolean {
        if (item == null || typeof item.value != "object" || item.value == null) return false;
        return item.value.certUnlocked === true || getCertKills(item) >= CERT_TARGET;
    }

    public static function isReadyToActivate(item:Object):Boolean {
        return getCertKills(item) >= CERT_TARGET;
    }

    public static function isBattleMap():Boolean {
        return _root.当前为战斗地图 === true;
    }

    public static function resolveChallengeToken():String {
        if (!isBattleMap()) return "";
        var runId:String = StageRunSession.getCurrentRunId();
        if (runId != null && runId != "") return "run:" + runId;
        var gw:Object = _root.gameworld;
        if (gw == null) return "";
        if (gw.__gsChallengeToken == undefined) {
            gw.__gsChallengeToken = "world:" + (++worldSeq);
        }
        return String(gw.__gsChallengeToken);
    }

    public static function isProtocolActiveForCurrentRun():Boolean {
        var token:String = resolveChallengeToken();
        return token != "" && _activeRunToken === token;
    }

    public static function isCurrentRunRedeemed():Boolean {
        var token:String = resolveChallengeToken();
        return token != "" && _redeemedRunToken === token;
    }

    private static function isSignatureSkill(skillName:String):Boolean {
        return skillName == "凶斩" || skillName == "瞬步斩" || skillName == "追踪五连";
    }

    private static function isHeroEquipmentItem(actor:MovieClip, item:Object):Boolean {
        if (actor == null || item == null || item.name != SWORD_NAME) return false;
        if (actor._name !== _root.控制目标) return false;
        if (actor.刀 !== item) return false;
        if (_root.物品栏 != null && _root.物品栏.装备栏 != null
                && typeof _root.物品栏.装备栏.getItem == "function") {
            if (_root.物品栏.装备栏.getItem("刀") !== item) return false;
        }
        return true;
    }

    private static function isValid(ref:Object):Boolean {
        if (ref == null || ref.disposed === true) return false;
        var actor:MovieClip = ref.自机;
        if (actor == null || actor._parent == undefined) return false;
        return actor.__gsProtocolOwner === ref && actor.刀 === ref.item
            && actor.version === ref.版本号 && isHeroEquipmentItem(actor, ref.item);
    }

    private static function isHoldingGreatsword(ref:Object):Boolean {
        var actor:MovieClip = ref.自机;
        return actor.hp > 0 && actor.攻击模式 == "兵器"
            && actor.刀 === ref.item && ref.item.name == SWORD_NAME;
    }

    private static function ensureWorldIdentity():Object {
        var gw:Object = _root.gameworld;
        if (gw == null) return null;
        if (gw.__gsWorldIdentity == undefined) gw.__gsWorldIdentity = {};
        return gw.__gsWorldIdentity;
    }

    private static function markSaveDirty():Void {
        var sys:Object = _root.存档系统;
        if (sys == null) return;
        if (typeof sys.markDirty == "function") {
            sys.markDirty();
        } else {
            sys.dirtyMark = true;
        }
    }

    private static function notifyPlayer(msg:String):Void {
        if (typeof _root.发布消息 == "function") {
            _root.发布消息(msg);
        }
    }

    private static function isTransformKeyHeld(ref:Object, actor:MovieClip):Boolean {
        var input:Object = _root.GameInput;
        if (input != null && input.passiveActive === true) {
            if (ref.holdActorInc !== input.actorInc
                    || !input.isInputCurrent(ref.holdEpoch, ref.holdCancelSerial, ref.holdConfigInc)) {
                ref.holdFrames = 0;
                ref.holdActorInc = input.actorInc;
                ref.holdEpoch = input.getKeyboardEpoch();
                ref.holdCancelSerial = input.cancelSerial;
                ref.holdConfigInc = input.configInc;
            }
            return KeyEdgeTrigger.getEquipmentPress(ref, actor, _root.武器变形键) > 0;
        }
        return _root.按键输入检测(actor, _root.武器变形键) ? true : false;
    }

    public static function init(ref:Object, param:Object):Void {
        if (ref == null) return;
        var actor:MovieClip = ref.自机;
        if (actor == null) {
            ref.ignoredNonHero = true;
            return;
        }
        var item:Object = ref.inputItem != null ? ref.inputItem : actor.刀;
        if (!isHeroEquipmentItem(actor, item)) {
            ref.ignoredNonHero = true;
            return;
        }
        if (actor.__gsProtocolOwner != null) {
            dispose(actor.__gsProtocolOwner);
        }
        ref.ignoredNonHero = false;
        ref.disposed = false;
        ref.item = item;
        if (ref.inputItem == null) ref.inputItem = item;
        if (ref.inputPressFloor == undefined) ref.inputPressFloor = 0;
        ref.ownerToken = {};
        ref.buffId = "greatsword-protocol:" + (++serial);
        ref.buff = null;
        ref.buffManager = null;
        ref.holdFrames = 0;
        ref.holdRequireRelease = isTransformKeyHeld(ref, actor);
        ref.emissiveStrength = 0;
        ref.emissiveColor = 0xFFAA44;
        ensureWorldIdentity();
        actor.__gsProtocolOwner = ref;
        EquipmentEmissionState.bind(ref, "greatsword");
        ref.cleanup = {动作: dispose, 额外参数: ref};
        if (ref.生命周期函数列表 != null) ref.生命周期函数列表.push(ref.cleanup);
        ref.placement = PlacementVisual.hookVisualUpdate(actor, "刀_引用", ref, visual, ref);
        syncBuff(ref);
        visual(ref);
    }

    public static function tick(ref:Object):Void {
        if (ref == null) return;
        if (ref.ignoredNonHero === true) {
            if (_root.帧计时器 != null && typeof _root.帧计时器.移除生命周期任务 == "function") {
                _root.帧计时器.移除生命周期任务(ref.自机, ref.标签名);
            }
            return;
        }
        if (!isValid(ref)) {
            dispose(ref);
            return;
        }
        if (!EquipmentTick.open(ref)) return;
        if (_root.暂停 === true) {
            ref.holdFrames = 0;
            return;
        }
        processActivationInput(ref);
        syncBuff(ref);
        visual(ref);
        processBladeTrail(ref);
    }

    public static function resolveTrailStyle(tier:String):String {
        if (tier == "墨冰") return "蓝色魅影";
        if (tier == "狱火") return "烈焰残焰";
        if (tier == "黑爪") return "幽红幻刃";
        if (tier == "圣骸") return "圣骸余辉";
        return "金色余辉";
    }

    private static function processBladeTrail(ref:Object):Void {
        if (!isBattleMap() || !isProtocolActiveForCurrentRun() || !isHoldingGreatsword(ref)) return;
        var actor:MovieClip = ref.自机;
        var saber:MovieClip = actor.刀_引用;
        if (saber == null || saber._parent == undefined) return;
        if (!_root.兵器使用检测(actor)) return;
        var tier:String = (ref.item.value != null && ref.item.value.tier != undefined)
            ? String(ref.item.value.tier) : "";
        BladeMotionTrailsRenderer.processBladeTrail(actor, saber, resolveTrailStyle(tier));
    }

    private static function processActivationInput(ref:Object):Void {
        var actor:MovieClip = ref.自机;
        var held:Boolean = isTransformKeyHeld(ref, actor);
        if (!held) {
            ref.holdFrames = 0;
            ref.holdRequireRelease = false;
            return;
        }
        if (ref.holdRequireRelease === true) return;
        if (!isHoldingGreatsword(ref) || !_root.兵器使用检测(actor)) {
            ref.holdFrames = 0;
            return;
        }

        if (ref.holdFrames <= 0) {
            if (!isBattleMap()) {
                notifyPlayer("【大剑】非战斗区域无法激活交付保障协议。");
                ref.holdRequireRelease = true;
                return;
            }
            if (isProtocolActiveForCurrentRun()) {
                notifyPlayer("【大剑】本场挑战的交付保障协议已在运行中。");
                ref.holdRequireRelease = true;
                return;
            }
            if (isCurrentRunRedeemed()) {
                notifyPlayer("【大剑】本次挑战已兑现过交付保障协议，无法重复激活。");
                ref.holdRequireRelease = true;
                return;
            }
            var kills:Number = getCertKills(ref.item);
            if (kills < CERT_TARGET) {
                notifyPlayer("【大剑】死亡认证进度：" + kills + "/" + CERT_TARGET + "（未达承保标准）。");
                ref.holdRequireRelease = true;
                return;
            }
            ref.holdFrames = 1;
            return;
        }

        if (!isBattleMap() || isCurrentRunRedeemed() || getCertKills(ref.item) < CERT_TARGET) {
            ref.holdFrames = 0;
            return;
        }

        ref.holdFrames++;
        if (ref.holdFrames >= HOLD_FRAMES) {
            activateProtocol(ref);
        }
    }

    private static function activateProtocol(ref:Object):Boolean {
        var token:String = resolveChallengeToken();
        if (token == "" || _redeemedRunToken === token) {
            ref.holdFrames = 0;
            return false;
        }
        var item:Object = ref.item;
        if (item == null || typeof item.value != "object" || item.value == null) {
            ref.holdFrames = 0;
            return false;
        }
        if (getCertKills(item) < CERT_TARGET) {
            ref.holdFrames = 0;
            return false;
        }

        ref.holdFrames = 0;
        ref.holdRequireRelease = true;
        item.value.certKills = 0;
        item.value.certUnlocked = true;
        if (typeof item.update == "function") item.update();
        markSaveDirty();

        _activeRunToken = token;
        _redeemedRunToken = token;

        syncBuff(ref);
        visual(ref);
        notifyPlayer("【一诺成 · 交付保障协议】已激活！持剑期间受到的伤害降低 31.6%，凶斩、瞬步斩、追踪五连威力提升 31.6%（本次挑战有效）。");
        return true;
    }

    private static function syncBuff(ref:Object):Void {
        var actor:MovieClip = ref.自机;
        var shouldApply:Boolean = isBattleMap() && isProtocolActiveForCurrentRun() && isHoldingGreatsword(ref);
        var manager:BuffManager = actor.buffManager;
        if (!shouldApply || manager == null || (ref.buffManager != null && ref.buffManager !== manager)) {
            removeBuff(ref);
        }
        if (!shouldApply || manager == null) return;
        if (ref.buff != null && manager.getBuffById(ref.buffId) === ref.buff) return;

        if (isNaN(actor.damageTakenMultiplier) || actor.damageTakenMultiplier <= 0) {
            actor.damageTakenMultiplier = 1;
        }
        var pod:PodBuff = new PodBuff("damageTakenMultiplier", BuffCalculationType.MULT_NEGATIVE, DAMAGE_TAKEN_MULT);
        var meta:MetaBuff = new MetaBuff([pod], [], 0);
        meta.hudInfo = {
            name: "交付保障协议",
            description: "持剑期间受到的伤害降低 31.6%，凶斩、瞬步斩、追踪五连威力提升 31.6%（本次挑战有效）",
            polarity: "benefit",
            icon: "buff_def_superarmor"
        };
        if (manager.addBuffImmediate(meta, ref.buffId) != null) {
            ref.buff = meta;
            ref.buffManager = manager;
        }
    }

    private static function removeBuff(ref:Object):Void {
        var manager:BuffManager = ref.buffManager;
        var buff:MetaBuff = ref.buff;
        ref.buff = null;
        ref.buffManager = null;
        if (manager == null || buff == null) return;
        if (typeof manager.removeBuffIfCurrent == "function") {
            manager.removeBuffIfCurrent(ref.buffId, buff);
        } else if (manager.getBuffById(ref.buffId) === buff) {
            manager.removeBuff(ref.buffId);
        }
        if (ref.自机 != null && ref.自机.__gsProtocolOwner === ref && ref.自机.buffManager === manager) {
            manager.update(0);
        }
    }

    /**
     * 冷兵器子弹投射入口（由 BladeShootCore 与 SkillAttributeCore 调用，严格幂等）。
     * - 协议生效且持剑施放 凶斩 / 瞬步斩 / 追踪五连 时施加独立 ×1.316 乘区。
     * - 未满额且本场未激活协议时，为无既有 hitBehavior 的子弹挂上 greatswordCert 死亡认证标记。
     */
    public static function projectMeleeBullet(unit:MovieClip, bullet:Object):Void {
        if (unit == null || bullet == null) return;
        var ref:Object = unit.__gsProtocolOwner;
        if (ref == null || !isValid(ref)) return;
        if (HuofengNative.ownsColdAction(unit)) return;

        if (isProtocolActiveForCurrentRun() && isHoldingGreatsword(ref)
                && bullet.__gsSkillAmpApplied !== true
                && (unit.状态 == "技能" || unit.状态 == "战技")
                && isSignatureSkill(unit.技能名)) {
            var basePower:Number = Number(bullet.子弹威力);
            if (!isNaN(basePower) && isFinite(basePower) && basePower > 0) {
                bullet.子弹威力 = basePower * SKILL_MULTIPLIER;
                bullet.__gsSkillAmpApplied = true;
            }
        }

        if (bullet.hitBehavior == undefined && !isProtocolActiveForCurrentRun()
                && getCertKills(ref.item) < CERT_TARGET) {
            bullet.hitBehavior = {
                type: HIT_BEHAVIOR_TYPE,
                ownerToken: ref.ownerToken,
                item: ref.item
            };
        }
    }

    /**
     * 由 BulletHitEffectRegistry.apply 在真实命中后调用（早于 kill/death 派发，支持一刀秒杀）。
     * 同一敌方目标仅保留最后一次有效大剑命中记录，单次死亡至多贡献 1 次认证。
     */
    public static function mark(target:Object, shooter:Object, behavior:Object):Boolean {
        if (target == null || shooter == null || behavior == null) return false;
        if (target.element || target.是否为敌人 !== true || target.dispatcher == null) return false;
        if (shooter._name !== _root.控制目标 || !(shooter.hp > 0)) return false;

        var item:Object = behavior.item;
        if (item == null || item.name != SWORD_NAME || typeof item.value != "object" || item.value == null) return false;
        if (isProtocolActiveForCurrentRun() || getCertKills(item) >= CERT_TARGET) return false;

        var now:Number = Number(_root.帧计时器.当前帧数);
        if (!isFinite(now)) return false;
        var worldId:Object = ensureWorldIdentity();
        if (worldId == null) return false;

        if (target.__gsMarkDispatcher === target.dispatcher && target.__gsDeathSettled === true) return false;
        if (target.__gsMarkDispatcher !== target.dispatcher) {
            target.__gsMarkDispatcher = target.dispatcher;
            target.__gsDeathSettled = false;
            target.__gsCertMark = null;
            target.dispatcher.subscribe("kill", GreatswordProtocolController.onMarkedDeath, target);
            target.dispatcher.subscribe("death", GreatswordProtocolController.onMarkedDeath, target);
        }

        target.__gsCertMark = {
            unit: shooter,
            item: item,
            hitFrame: now,
            claimed: false,
            world: worldId
        };
        return true;
    }

    private static function onMarkedDeath(target:Object):Void {
        if (target == null || target.__armorBreakActive === true) return;
        if (target.__gsDeathSettled === true) return;
        target.__gsDeathSettled = true;

        var mark:Object = target.__gsCertMark;
        if (mark == null || mark.claimed === true) return;
        mark.claimed = true;

        var now:Number = Number(_root.帧计时器.当前帧数);
        var gw:Object = _root.gameworld;
        if (!isFinite(now) || now < mark.hitFrame || !(now - mark.hitFrame < CERT_WINDOW_FRAMES)) return;
        if (gw == null || mark.world !== gw.__gsWorldIdentity) return;

        var unit:MovieClip = mark.unit;
        if (unit == null || unit._parent !== gw || unit._name !== _root.控制目标 || !(unit.hp > 0)) return;
        if (isProtocolActiveForCurrentRun()) return;

        var item:Object = mark.item;
        if (item == null || item.name != SWORD_NAME || typeof item.value != "object" || item.value == null) return;

        var cur:Number = getCertKills(item);
        if (cur >= CERT_TARGET) return;
        var next:Number = cur + 1;
        item.value.certKills = next;

        var firstUnlock:Boolean = false;
        if (next >= CERT_TARGET) {
            firstUnlock = (item.value.certUnlocked !== true);
            item.value.certUnlocked = true;
        }
        if (typeof item.update == "function") item.update();
        markSaveDirty();

        if (next >= CERT_TARGET) {
            notifyPlayer(firstUnlock
                ? "【一诺成 · 交付保障协议】316/316 死亡认证达成！剑身铭文已显影，长按武器变形键激活本次挑战保障。"
                : "【大剑】316/316 死亡认证达成！长按武器变形键激活本次挑战保障。");
            var ownerRef:Object = unit.__gsProtocolOwner;
            if (ownerRef != null && ownerRef.item === item) {
                visual(ownerRef);
            }
        }
    }

    private static function resolvePalette(tier:String):Object {
        if (tier == "墨冰") {
            return {readyFill: 0x68DCFF, activeFill: 0xBDF7FF, readyAlpha: 72, activeAlpha: 92, light: 0x45D9FF};
        }
        if (tier == "狱火") {
            return {readyFill: 0xEB8A3C, activeFill: 0xFFE082, readyAlpha: 72, activeAlpha: 92, light: 0xFF5A22};
        }
        // 圣骸 c01 的琥珀纹、红色眼芯和金色环境光。亮度与黑爪一致。
        if (tier == "圣骸") {
            return {readyFill: 0xB3641A, activeFill: 0xFF3323, readyAlpha: 76, activeAlpha: 94, light: 0xFFBE36};
        }
        if (tier == "黑爪") {
            return {readyFill: 0xDE4360, activeFill: 0xFF8CA1, readyAlpha: 76, activeAlpha: 94, light: 0xFF2E55};
        }
        // 原版亮银大剑：近柄精细深铁钢印，忠实还原暴力迪吧二进制之剑观感；状态识别交给光照与刀光
        return {readyFill: 0x161A20, activeFill: 0x12151B, readyAlpha: 78, activeAlpha: 90, light: 0xFFAA44};
    }

    private static function fillRect(mc:MovieClip, x0:Number, y0:Number, x1:Number, y1:Number, color:Number, alpha:Number):Void {
        mc.beginFill(color, alpha);
        mc.moveTo(x0, y0);
        mc.lineTo(x1, y0);
        mc.lineTo(x1, y1);
        mc.lineTo(x0, y1);
        mc.lineTo(x0, y0);
        mc.endFill();
    }

    private static function drawZeroShape(mc:MovieClip, cx:Number, cy:Number, color:Number, alpha:Number):Void {
        // 忠实原作修长等宽蚀刻 '0'（字高 11px，字宽 5.8px，笔划 1.55px，沿 +Y 紧凑排列于近柄段）
        var halfH:Number = 5.5;
        var halfW:Number = 2.9;
        var barX:Number = 1.55;
        var barY:Number = 1.50;
        fillRect(mc, cx + halfH - barX, cy - halfW, cx + halfH, cy + halfW, color, alpha);
        fillRect(mc, cx - halfH, cy - halfW, cx - halfH + barX, cy + halfW, color, alpha);
        fillRect(mc, cx - halfH, cy - halfW, cx + halfH, cy - halfW + barY, color, alpha);
        fillRect(mc, cx - halfH, cy + halfW - barY, cx + halfH, cy + halfW, color, alpha);
    }

    private static function drawOneShape(mc:MovieClip, cx:Number, cy:Number, color:Number, alpha:Number):Void {
        // 忠实原作修长等宽蚀刻 '1'（细竖干 + 精致左上斜翼 + 细底横座，无自交凸多边形）
        var halfH:Number = 5.5;
        var stemL:Number = -0.85;
        var stemR:Number = 0.90;
        fillRect(mc, cx - halfH, cy + stemL, cx + halfH, cy + stemR, color, alpha);
        fillRect(mc, cx - halfH, cy - 2.5, cx - halfH + 1.4, cy + 2.6, color, alpha);
        mc.beginFill(color, alpha);
        mc.moveTo(cx + halfH, cy + stemL);
        mc.lineTo(cx + halfH, cy + 0.3);
        mc.lineTo(cx + 2.4, cy + 0.3);
        mc.lineTo(cx + 2.4, cy + stemL);
        mc.lineTo(cx + 1.5, cy - 2.55);
        mc.lineTo(cx + 3.2, cy - 2.95);
        mc.lineTo(cx + halfH, cy + stemL);
        mc.endFill();
    }

    private static function drawBinaryRunes(overlay:MovieClip, cx:Number, active:Boolean, tier:String):Void {
        var pal:Object = resolvePalette(tier);
        var glyphs:MovieClip = overlay.glyphs;
        if (glyphs == null) glyphs = overlay.createEmptyMovieClip("glyphs", 1);

        overlay.clear();
        glyphs.clear();
        // 绝不使用 GlowFilter：保持纯矢量锐度，放大不发虚；环境发光由 EquipmentEmissiveController 承载。
        overlay.filters = [];
        glyphs.filters = [];

        var color:Number = active ? pal.activeFill : pal.readyFill;
        var startY:Number = 70;
        var pitch:Number = 9.0;
        var count:Number = BINARY_GLYPHS.length;
        for (var i:Number = 0; i < count; i++) {
            var cy:Number = startY + i * pitch;
            if (BINARY_GLYPHS.charAt(i) == "1") {
                drawOneShape(glyphs, cx, cy, color, 100);
            } else {
                drawZeroShape(glyphs, cx, cy, color, 100);
            }
        }
    }

    public static function visual(ref:Object):Void {
        if (!isValid(ref)) return;
        var active:Boolean = isBattleMap() && isProtocolActiveForCurrentRun();
        var ready:Boolean = !active && getCertKills(ref.item) >= CERT_TARGET;
        var tier:String = (ref.item.value != null && ref.item.value.tier != undefined)
            ? String(ref.item.value.tier) : "";
        var pal:Object = resolvePalette(tier);
        var ratio:Number = (ready && ref.holdFrames > 0) ? Math.min(1, ref.holdFrames / HOLD_FRAMES) : 0;

        // 轨 2（环境点光）：同步暴露给 EquipmentEmissiveController("greatsword")
        ref.emissiveColor = pal.light;
        if (active) {
            ref.emissiveStrength = 1;
        } else if (ready) {
            ref.emissiveStrength = 0.38 + 0.62 * ratio;
        } else {
            ref.emissiveStrength = 0;
        }

        // 轨 1（剑身近柄精细蚀刻 100111100）：仅在满额待兑现或协议激活时显影
        var saber:MovieClip = ref.自机.刀_引用;
        if (saber == null || saber._parent == undefined) return;
        var existing:MovieClip = saber[OVERLAY_NAME];

        if (!active && !ready) {
            if (existing != null) existing._visible = false;
            return;
        }
        if (existing == null) {
            if (typeof saber.createEmptyMovieClip != "function") return;
            existing = saber.createEmptyMovieClip(OVERLAY_NAME, saber.getNextHighestDepth());
            if (existing == null) return;
        }

        var styleKey:String = (active ? "A:" : "R:") + tier;
        if (existing.__gsStyleKey != styleKey) {
            var cx:Number = 0.5;
            var probe:MovieClip = saber.刀口位置2;
            if (probe != null && typeof probe.getBounds == "function") {
                var b:Object = probe.getBounds(saber);
                if (typeof b.xMin == "number" && typeof b.xMax == "number" && isFinite(b.xMin + b.xMax)) {
                    cx = (b.xMin + b.xMax) * 0.5 + 0.5;
                }
            }
            drawBinaryRunes(existing, cx, active, tier);
            existing.__gsStyleKey = styleKey;
        }

        existing._visible = true;
        existing._alpha = 100;
        var glyphsClip:MovieClip = existing.glyphs;
        if (glyphsClip != null) {
            glyphsClip._alpha = active ? pal.activeAlpha : (pal.readyAlpha + Math.round(ratio * (pal.activeAlpha - pal.readyAlpha)));
        }
    }

    public static function dispose(ref:Object):Void {
        if (ref == null || ref.disposed === true) return;
        removeBuff(ref);
        var actor:MovieClip = ref.自机;
        if (actor != null) {
            var saber:MovieClip = actor.刀_引用;
            if (saber != null && saber[OVERLAY_NAME] != null
                    && typeof saber[OVERLAY_NAME].removeMovieClip == "function") {
                saber[OVERLAY_NAME].removeMovieClip();
            }
            if (actor.__gsProtocolOwner === ref) {
                if (_root.帧计时器 != null && typeof _root.帧计时器.移除生命周期任务 == "function") {
                    _root.帧计时器.移除生命周期任务(actor, ref.标签名);
                }
                if (ref.placement != null && actor.dispatcher != null) {
                    actor.dispatcher.unsubscribe("刀_引用", ref.placement, ref);
                }
                delete actor.__gsProtocolOwner;
            }
        }
        EquipmentEmissionState.release(ref);
        ref.emissiveStrength = 0;
        ref.holdFrames = 0;
        ref.placement = null;
        ref.disposed = true;
    }
}
