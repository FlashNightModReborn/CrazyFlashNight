import org.flashNight.arki.unit.CombatLoad;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.item.*;
import org.flashNight.arki.bullet.BulletComponent.Type.*;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore;
/**
 * ReloadManager.as
 *
 * 武器换弹管理器类，将原 _root.主角函数 中的换弹和弹药显示逻辑封装到此类中
 * 经过重构优化，集中管理换弹相关的所有功能
 * 主要负责：
 * 1. 开始换弹、换弹匣和结束换弹的流程控制
 * 2. 单武器和双武器系统的换弹逻辑
 * 3. UI界面中弹药数量的显示更新
 * 4. 弹匣消耗和库存管理的交互
 *
 * ============================================================================
 * 快速换弹（枪械师被动）平衡性分析文档
 * ============================================================================
 *
 * 一、动画帧结构（数据来源：长枪上身.xml / 双枪上身.xml）
 * ----------------------------------------------------------------------------
 *
 * 【长枪】
 *   ├─ 加速区间: 帧42→74 (32帧, 受帧率控制)
 *   │   ├─ 初始化调用: initReloadBurden(this, 42, 50, 43, 74, [51,56,64])
 *   │   └─ 音频帧: [51, 56, 64] (3个必经帧)
 *   ├─ 收尾固定帧: 帧74→77 (3帧, 正常播放速度)
 *   │   ├─ 帧73-76: 换弹匣()动画
 *   │   └─ 帧77: 结束换弹()
 *   └─ 总计: 35帧 (32帧可加速 + 3帧固定)
 *
 * 【双枪】（换两只手完整流程）
 *   ├─ 主手加速区间: 帧53→72 (19帧, 受帧率控制)
 *   │   ├─ 初始化调用: initDualGunReloadBurden(this, 53, 61, 54, 72, [65,71])
 *   │   └─ 音频帧: [65, 71] (2个必经帧)
 *   ├─ 主手收尾固定帧: 帧72→75 (3帧)
 *   │   └─ 帧75: 主手换弹匣()
 *   ├─ 副手加速区间: 帧77→97 (20帧, 受帧率控制)
 *   │   ├─ 初始化调用: initDualGunReloadBurden(this, 77, 85, 78, 97, [90,96])
 *   │   └─ 音频帧: [90, 96] (2个必经帧)
 *   ├─ 副手收尾固定帧: 帧97→99 (2帧)
 *   │   └─ 帧99: 副手换弹匣()
 *   ├─ 换弹结束区间: 帧100→106 (7帧, 固定播放速度)
 *   │   └─ 帧106: 结束换弹()
 *   └─ 总计: 51帧 (39帧可加速 + 12帧固定)
 *
 * 二、帧率控制机制与实战加速损失
 * ----------------------------------------------------------------------------
 *
 * 帧率控制核心逻辑 (controlReloadFrameRate):
 *   - 每真实帧推进 100/burden 个动画帧
 *   - 音频帧是必经帧，遇到时强制停顿确保帧脚本执行
 *   - 动画被音频帧分割成多个"段落"，每段有独立的 ceil() 取整开销
 *
 * 实战加速计算公式:
 *   段落真实帧 = ceil(段落动画帧 / (100/burden))
 *   总真实帧 = Σ(各段落真实帧) + 固定帧
 *   实战加速 = (原始总帧 - 总真实帧) / 原始总帧
 *
 * 【长枪段落划分】(相对帧号，音频帧位置 51,56,64，起始帧42)
 *   段落1: 0→9   (9帧)   [42→51]
 *   段落2: 9→14  (5帧)   [51→56]
 *   段落3: 14→22 (8帧)   [56→64]
 *   段落4: 22→32 (10帧)  [64→74]
 *
 * 【双枪主手段落划分】(音频帧位置 65,71，起始帧53)
 *   段落1: 0→12  (12帧)  [53→65]
 *   段落2: 12→18 (6帧)   [65→71]
 *   段落3: 18→19 (1帧)   [71→72]
 *
 * 【双枪副手段落划分】(音频帧位置 90,96，起始帧77)
 *   段落1: 0→13  (13帧)  [77→90]
 *   段落2: 13→19 (6帧)   [90→96]
 *   段落3: 19→20 (1帧)   [96→97]
 *
 * 三、快速换弹参数配置
 * ----------------------------------------------------------------------------
 *
 * 【长枪】savedFrames = 8 + (level - 1) * 3 / 9
 *   - 1级: 8帧   → burden = 100 * (32-8)/32  = 75
 *   - 10级: 11帧 → burden = 100 * (32-11)/32 = 65.6
 *
 * 【双枪】savedFrames = 5 + (level - 1) * 4 / 9
 *   - 1级: 5帧   → burden ≈ 73.7 (主手) / 75 (副手)
 *   - 10级: 9帧  → burden ≈ 52.6 (主手) / 55 (副手)
 *
 * 四、实战等效加速计算结果
 * ----------------------------------------------------------------------------
 *
 * 【长枪】
 *   | 等级  | burden | 段落真实帧(9+5+8+10) | 固定帧 | 总帧 | 实战加速 |
 *   |-------|--------|----------------------|--------|------|----------|
 *   | 无    | 100    | 9+5+8+10 = 32        | 3      | 35   | 0%       |
 *   | 1级   | 75     | 7+4+7+8 = 26         | 3      | 29   | 17.1%    |
 *   | 10级  | 65.6   | 6+4+6+7 = 23         | 3      | 26   | 25.7%    |
 *
 * 【双枪（换两只手）】
 *   | 等级  | 主手段落  | 副手段落   | 固定帧 | 总帧 | 实战加速 |
 *   |-------|-----------|------------|--------|------|----------|
 *   | 无    | 12+6+1=19 | 13+6+1=20  | 12     | 51   | 0%       |
 *   | 1级   | 9+5+1=15  | 10+5+1=16  | 12     | 43   | 15.7%    |
 *   | 10级  | 7+4+1=12  | 8+4+1=13   | 12     | 37   | 27.5%    |
 *
 * 五、平衡性结论
 * ----------------------------------------------------------------------------
 *
 * 【实战加速对比】
 *   | 等级  | 长枪    | 双枪(双手) | 差距   |
 *   |-------|---------|------------|--------|
 *   | 1级   | 17.1%   | 15.7%      | +1.4%  |
 *   | 10级  | 25.7%   | 27.5%      | -1.8%  |
 *
 * 结论：长枪和双枪的快速换弹收益基本持平（差距在2%以内）
 *
 * 平衡机制：
 *   - 双枪的 savedFrames 公式更激进（1级5帧→10级9帧，增幅80%）
 *   - 但双枪的固定帧占比更高（23.5% vs 8.6%），抵消了激进的加速
 *   - 最终两者实战收益接近
 *
 * 【固定帧占比】
 *   - 长枪: 3/35 = 8.6%
 *   - 双枪: 12/51 = 23.5%（"换弹结束"7帧是主要贡献）
 *
 * 【后续平衡调整建议】
 *   1. 若需增强双枪快速换弹效果，可缩短"换弹结束"区间（7帧→3帧）
 *   2. 若需统一加速体验，可让换弹结束区间也参与帧率控制
 *   3. 调整 savedFrames 公式时，需同步考虑固定帧的锚定效应
 *
 * ============================================================================
 * 战术换弹（枪械师被动 - 弹药回收）
 * ============================================================================
 *
 * 一、机制概述
 * ----------------------------------------------------------------------------
 * 非tube类型武器换弹时，回收旧弹匣中未使用的弹药到 reloadCount 池。
 * 当 reloadCount >= capacity 时，下次换弹免费（不消耗弹匣）。
 * 仅在枪械师被动技能启用时生效。
 *
 * 二、核心公式
 * ----------------------------------------------------------------------------
 * 回收率 = 0.5 + (level - 1) * 0.5 / 9
 *   - 1级: 50%    10级: 100%
 *
 * 回收量 = floor(remaining * 回收率)
 *   remaining = capacity - shot（旧弹匣剩余弹药）
 *
 * reloadCount 理论上界 = 2×(capacity-1)，无需显式上限检查
 *
 * 三、数值示例（30发弹匣，打5发换弹）
 * ----------------------------------------------------------------------------
 *   | 等级 | 回收率 | 回收量 | 每N次换弹免费1次 | 弹匣节省率 |
 *   |------|--------|--------|------------------|-----------|
 *   | 1级  | 50%    | 12发   | 每3次免费1次     | 33%       |
 *   | 5级  | 72%    | 18发   | 每2次免费1次     | 50%       |
 *   | 10级 | 100%   | 25发   | 每6次免费5次     | 83%       |
 *
 * 四、与tube逐发换弹的关系
 * ----------------------------------------------------------------------------
 * tube 付费拆包余额已迁移到 value.ammoState.reserve，跨切图/存档保留。
 * reloadCount 只保留非 tube 枪械师战术回收语义；迁移旧 tube 时原额一次搬入 reserve。
 * 两者共用同一字段但路径完全分离，不会冲突。
 *
 * 五、触发链路
 * ----------------------------------------------------------------------------
 * startReload → 入口检查（有弹匣 → 正常 / 无弹匣 + canTacticalFreeReload → 放行）
 *     ↓
 * reloadMagazine（单武器）/ createHandReloadFunction（双枪）→ applyTacticalRecovery
 *     ├─ 回收率 × 剩余弹药 → 累积到 reloadCount
 *     ├─ reloadCount >= capacity → 免费换弹（shot=0，reloadCount -= capacity）
 *     └─ reloadCount < capacity → 正常消耗弹匣（reloadCount 保留继续累积）
 *
 * createDualGunReloadStartFunction:
 *     decideReloadHand=0（无弹匣）→ 兜底检查 canTacticalFreeReload → 有则进入换弹
 *
 * createHandReloadFunction（双枪 canFinish 判定后）:
 *     canFinish=true 时 → 追加检查另一手是否可 canTacticalFreeReload → 可则继续换弹
 *
 * 安全守卫:
 *     - tube 类型不参与战术换弹（双枪兜底入口过滤）
 *     - createHandReloadFunction 的正常路径在 singleSubmit 前检查弹匣存在性
 *     - 场景切换时清零 reloadCount（关卡系统_lsy_场景转换.as）
 *
 * ============================================================================
 */
class org.flashNight.arki.unit.Action.Shoot.ReloadManager {
    /**
     * 技能普通仓补满后，按现有付费逐发路径补幽灵弹。
     * ghostLimit 同时校验原生结构与技能资格；不进入留膛、战术回收或副武器联动。
     */
    public static function fillPaidGhostAfterSkill(unit:Object, slot:String):Void {
        if (unit == null || unit !== TargetCacheManager.findHero()
                || unit[slot + "属性"].reloadType != "tube") return;
        var limit:Number = WeaponAmmoRuntime.ghostLimit(unit, slot);
        if (!(limit > 0)) return;
        var state:Object = WeaponAmmoRuntime.ensure(unit, slot);
        if (!state || WeaponAmmoRuntime.normal(unit[slot].value, state.capacity) != state.capacity
                || !(state.ghost < limit)) return;
        // 原生上限为 2；余额不足或提交无进展时立即停止，不能改走免费补给。
        for (var i:Number = 0; i < 2 && state.ghost < limit; i++) {
            var before:Number = state.ghost;
            var amount:Number = WeaponAmmoRuntime.fillRounds(unit, slot, 1, true,
                unit[slot + "属性"].clipname, true);
            if (!(amount > 0) || !(state.ghost > before)) return;
        }
    }

    /** 原始负担和逐发舍入均已完成。三个出口分别从未加权值产生，切换分支时只读。 */
    private static function applyReloadBurden(target:Object, burden:Number):Void {
        var loadFactor:Number = target.__reloadIdentity.loadFactor;
        if (loadFactor > 1) {
            burden *= loadFactor;
            if (target.reloadFullBurden > 0) target.reloadFullBurden *= loadFactor;
            if (target.reloadCanSelectTube && target.reloadPerRoundBurden > 0) target.reloadPerRoundBurden *= loadFactor;
        }
        target.reloadBurden = burden;
    }

    /** 同步资源补给读取此代次，识别换弹开始/提交/结束后状态恢复原值的情况。 */
    public static function getReloadGeneration(man:Object):Number {
        var generation:Number = man.__reloadGeneration;
        return generation > 0 && isFinite(generation) ? generation : 0;
    }
    public static function bumpReloadGeneration(man:Object):Void {
        if (man == null) return;
        man.__reloadGeneration = getReloadGeneration(man) + 1;
        // 代次随逐发/换手变化，身份只在整次换弹开始时创建。
        if (man.__reloadIdentity == null) {
            man.__reloadIdentity = {loadFactor:CombatLoad.factor(man._parent, CombatLoad.reload)};
        }
        // 帧脚本的结束入口也使用调度时凭证；提交后旧代次的结束函数随即失效。
        man.结束换弹 = createReloadCompletion(man, man.__reloadIdentity, man.__reloadGeneration);
    }

    private static function createReloadCompletion(target:Object, identity:Object, generation:Number):Function {
        // 形参捕获普通对象，不能在回调执行时重读 token 充当凭证。
        return function():Void {
            if (identity == null || target.__reloadIdentity !== identity
                    || ReloadManager.getReloadGeneration(target) !== generation) return;
            var owner:Object = target._parent;
            if (owner == null || owner.man !== target) return;
            ReloadManager.finishReload(target);
        };
    }

    /** #214 失败探针/开发入口可显式读取；不驱动动作，不自动跳空闲。 */
    public static function snapshotReload(target:Object):Object {
        var owner:Object = target._parent;
        return {identity:target.__reloadIdentity, generation:getReloadGeneration(target),
            currentMan:owner != null && owner.man === target, state:owner.状态,
            mode:owner.攻击模式, frame:target._currentframe, reloading:target.换弹标签,
            controlActive:target.reloadFrameControlActive, controlRequest:target.reloadFrameControlRequest,
            progress:target.reloadFrameProgress, weaponValue:target.reloadWeaponValue};
    }

    
    /**
     * 开始武器换弹
     * @param target 目标MovieClip (原this引用)
     * @param parentRef 父级引用 (原_parent引用)
     * @param rootRef 根引用 (原_root引用)
     */
    public static function startReload(target:MovieClip, parentRef:Object, rootRef:Object):Void {
        if (_root.暂停 || ShootCore.isPresentationControlled(parentRef) || target.换弹标签) return;
        var attackMode:String = parentRef.攻击模式;
        LongGunSubWeaponCore.clearReloadRequest(target);
        var isHero:Boolean = parentRef === TargetCacheManager.findHero();
        if (!WeaponAmmoRuntime.canReload(parentRef, attackMode, isHero)) {
            if (isHero && attackMode == "长枪") LongGunSubWeaponCore.startManualReloadAnimation(parentRef);
            return;
        }
        var attrs:Object = parentRef[attackMode + "属性"];
        var gs:Object = parentRef.被动技能.枪械师;
        var hasStock:Boolean = !isHero || WeaponAmmoRuntime.reserve(parentRef, attackMode) > 0
            || ItemUtil.singleContain(target.使用弹匣名称, 1) != null;
        if (!hasStock && attrs.reloadType != "tube" && gs.启用)
            hasStock = canTacticalFreeReload(parentRef, attackMode, gs.等级 || 1);
        if (!hasStock) {
            if (attackMode == "长枪") LongGunSubWeaponCore.startManualReloadAnimation(parentRef);
            return;
        }
        // 资格与库存已通过，才停止动作；上一发冷却和半自动松键权威继续存活。
        beginReloadInput(target, parentRef);
        ShootCore.stopForReload(parentRef);
        WeaponAmmoRuntime.beginReload(parentRef, attackMode);
        if (isHero && _canLinkSubweaponReload(parentRef, attrs.reloadType))
            LongGunSubWeaponCore.setLinkedReloadRequest(target);
        bumpReloadGeneration(target);
        target.换弹标签 = true;
        if (typeof target.startReloadPose == "function") target.startReloadPose("换弹匣");
        else target.gotoAndPlay("换弹匣");
    }

    private static function _canLinkSubweaponReload(parentRef:Object, reloadType:String):Boolean {
        var attackMode:String = parentRef.攻击模式;
        if (attackMode != "长枪") return false;
        if (reloadType == "tube" && parentRef[attackMode].value.shot < parentRef[attackMode + "弹匣容量"]) return false;
        if (!LongGunSubWeaponCore.canReloadLinked(parentRef)) return false;

        var gs:Object = parentRef.被动技能.枪械师;
        var gsLv:Number = gs ? (gs.等级 || 1) : 0;
        if (gs && gs.启用 && gsLv >= 10) {
            return LongGunSubWeaponCore.getLoadedCount(parentRef) <= 0;
        }
        return true;
    }
    
    /**
     * 执行换弹匣操作
     * @param target 目标MovieClip (原this引用)
     * @param parentRef 父级引用 (原_parent引用)
     * @param rootRef 根引用 (原_root引用)
     */
    public static function reloadMagazine(target:MovieClip, parentRef:Object, rootRef:Object):Void {
        if (_root.暂停 || !target.换弹标签) return;
        if (target.reloadWeaponValue != null && target.reloadWeaponValue !== parentRef[parentRef.攻击模式].value) {
            cancelReload(target, true);return;
        }
        bumpReloadGeneration(target);
        var manualSubweapon:Boolean = LongGunSubWeaponCore.isManualReloadRequest(target);
        if (manualSubweapon) {
            LongGunSubWeaponCore.commitReloadRequest(target, parentRef);
        } else {
            if (target.perRoundReload) return;
            if (!commitMagazine(parentRef, parentRef.攻击模式, target.使用弹匣名称)) {
                rootRef.发布消息("弹匣不足，换弹失败！");
                updateAmmoDisplay(target, parentRef, rootRef);
                return;
            }
            LongGunSubWeaponCore.commitLinkedReloadRequest(target, parentRef);
        }
        target.剩余弹匣数 = ReloadManager.magazineStock(parentRef, target.使用弹匣名称);
        updateAmmoDisplay(target, parentRef, rootRef);
        if (!manualSubweapon) continueGhostReload(target, parentRef, parentRef.攻击模式);
    }

    /** 原子提交：失败恢复战术回收池，付费余额只在库存提交成功后改变。 */
    private static function magazineStock(parent:Object, name:String):Number {
        return parent === TargetCacheManager.findHero() ? ItemUtil.getTotal(name) : 1;
    }

    public static function commitMagazine(parent:Object, slot:String, magazine:String):Boolean {
        var state:Object = WeaponAmmoRuntime.ensure(parent, slot);
        var value:Object = parent[slot].value;
        if (state && !(WeaponAmmoRuntime.normal(value, state.capacity) < state.capacity)) return true;
        var isHero:Boolean = parent === TargetCacheManager.findHero();
        if (!isHero) {
            WeaponAmmoRuntime.supplyValue(value, false);
            org.flashNight.arki.scene.Cf6SoldierSignals.reloadCommitted(parent,slot);
            return true;
        }
        var hadRecovery:Boolean = value.reloadCount != undefined;
        var oldRecovery = value.reloadCount;
        var gs:Object = parent.被动技能.枪械师;
        if (parent[slot + "属性"].reloadType != "tube" && gs.启用
                && _applyTacticalRecovery(value, parent[slot + "弹匣容量"], gs.等级 || 1)) {
            if (state) {
                WeaponAmmoRuntime.setNormal(value, state.capacity, state.capacity);
                state.paidNormal = 0;
            }
            if (_root.存档系统) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
            return true;
        }
        var success:Boolean;
        if (state) success = WeaponAmmoRuntime.fillMagazine(parent, slot, magazine, true);
        else {
            success = ItemUtil.singleSubmit(magazine, 1,
                {source:"reload", reason:"magazine_reload", mergeScope:"operation"});
            if (success) value.shot = 0;
        }
        if (!success) {
            if (hadRecovery) value.reloadCount = oldRecovery;
            else delete value.reloadCount;
        }
        return success;
    }
    
    /**
     * 结束换弹过程
     * @param target 目标MovieClip (原this引用)
     */
    public static function finishReload(target:Object):Void {
        cancelReload(target, true);
    }

    /** 同步交接用 false；存活持枪站/走用 true，由空闲帧恢复射击许可。 */
    public static function cancelReload(target:Object, returnIdle:Boolean):Void {
        if (target == null) return;
        var owner:Object = target._parent;
        var hasPoseHook:Boolean = typeof target.cancelReloadPose == "function";
        var canReturnIdle:Boolean = returnIdle && owner != null && owner.man === target
            && (owner.状态 == owner.攻击模式 + "站立" || owner.状态 == owner.攻击模式 + "行走"
                || (hasPoseHook && owner.状态 == owner.攻击模式 + "蹲"));
        // 先废弃本轮凭证。取消不退款、不改弹药、不清射速锁、不直接开放射击。
        target.__reloadGeneration = getReloadGeneration(target) + 1;
        delete target.__reloadIdentity;
        LongGunSubWeaponCore.clearReloadRequest(target);
        delete target.reloadInputMask;
        delete target.dualReloadStartHand;
        delete target._dualReloadFirstInitStartFrame;
        delete target.dualReloadWeaponType;
        delete target.dualReloadHandPrefix;
        delete target.reloadBurden;
        delete target.reloadFullBurden;
        delete target.reloadPerRoundBurden;
        delete target.reloadFrameControlRequest;
        delete target.reloadFrameControlActive;
        delete target.reloadFrameProgress;
        delete target.reloadHeldMode;
        delete target.reloadCanSelectTube;
        delete target.perRoundReload;
        delete target.reloadWeaponValue;
        if (target.__reloadDriver!=null) target.__reloadDriver.stop();
        target.换弹标签 = false;
        if (canReturnIdle) {
            if (hasPoseHook) target.cancelReloadPose();
            else target.gotoAndStop("空闲");
        }
    }

    public static function tryCancelForFire(target:Object, parent:Object, slot:String):Boolean {
        if (!target.换弹标签) return true;
        var loaded:Number = slot == "长枪副武器" ? LongGunSubWeaponCore.getLoadedCount(parent)
            : parent[slot + "弹匣容量"] - parent[slot].value.shot;
        if (_root.暂停 || ShootCore.isPresentationControlled(parent) || (parent.man != null && parent.man !== target)
                || !(loaded > 0)) return false;
        if (_root.控制目标 == parent._name && !canInterruptReload(parent, slot, observeReloadInput(target, parent))) return false;
        parent.__reloadFireHeld = true;
        cancelReload(target, true);
        return true;
    }

    /** 射击优先于持续按住 R；取消后仍回到原射速/许可/半自动检查，不直接生成子弹。 */
    public static function handleReloadInput(target:Object, parent:Object):Boolean {
        if (ShootCore.isPresentationControlled(parent)) return false;
        if (_root.控制目标 != parent._name) return false;
        var held:Number = _root.暂停 ? 0 : observeReloadInput(target, parent);
        var firing:Boolean = parent.动作A || parent.动作B;
        if (!firing) delete parent.__reloadFireHeld;
        if (_root.暂停) return target.换弹标签 == true;
        if (firing && (target.换弹标签 || parent.__reloadFireHeld)) {
            var dual:Boolean = parent.攻击模式 == "双枪";
            var subweapon:Boolean = !dual && parent.攻击模式 == "长枪" && LongGunSubWeaponCore.hasSubweapon(parent);
            var mainSlot:String = dual ? "手枪" : parent.攻击模式;
            var mainReady:Boolean = (parent.动作A || (!dual && !subweapon && parent.动作B))
                && parent[mainSlot + "弹匣容量"] - parent[mainSlot].value.shot > 0;
            var subReady:Boolean = parent.动作B && (dual
                ? parent.手枪2弹匣容量 - parent.手枪2.value.shot > 0
                : subweapon && LongGunSubWeaponCore.getLoadedCount(parent) > 0);
            if (target.换弹标签) {
                mainReady = mainReady && canInterruptReload(parent, mainSlot, held);
                subReady = subReady && canInterruptReload(parent, dual ? "手枪2" : "长枪副武器", held);
            }
            if (mainReady || subReady) {
                var slot:String = mainReady ? mainSlot : (dual ? "手枪2" : "长枪副武器");
                if (!tryCancelForFire(target, parent, slot)) return true;
                if (dual) {
                    if (mainReady) target.主手开始射击();
                    if (subReady) target.副手开始射击();
                } else {
                    if (mainReady) target.开始射击();
                    if (subReady) target.开始副武器射击();
                }
                return true;
            }
            if (!target.换弹标签) delete parent.__reloadFireHeld;
            // 继承的射击键没有打断权，仍须消费本轮逐发装填的松 R。
        }
        if (target.换弹标签 && target.reloadHeldMode && !parent.动作C) {
            cancelReload(target, true);
            return true;
        }
        return false;
    }
    
    /**
     * 更新弹药显示界面
     * @param target 目标MovieClip (原this引用)
     * @param parentRef 父级引用 (原_parent引用)
     * @param rootRef 根引用 (原_root引用)
     */
    public static function updateAmmoDisplay(target:MovieClip, parentRef:Object, rootRef:Object):Void {
        // 如果不是主角，则直接返回
        if (parentRef !== TargetCacheManager.findHero()) {
            return;
        }
        
        // 缓存UI引用
        var ui:Object = rootRef.玩家信息界面.玩家必要信息界面;
        var mode:String = parentRef.攻击模式;
        var weapons:Array = [];
        
        // 构造武器配置
        if (mode === "双枪") {
            // 主手武器配置
            weapons.push({
                data: parentRef.手枪属性,
                capacity: parentRef.手枪弹匣容量,
                shot: parentRef.手枪.value.shot,
                uiBullet: "子弹数",
                uiMag: "弹夹数",
                magCount: target.主手剩余弹匣数
            });
            
            // 副手武器配置
            weapons.push({
                data: parentRef.手枪2属性,
                capacity: parentRef.手枪2弹匣容量,
                shot: parentRef.手枪2.value.shot,
                uiBullet: "子弹数_2",
                uiMag: "弹夹数_2",
                magCount: target.副手剩余弹匣数
            });
        } else {
            // 单武器配置
            var singleShot:Number = parentRef[mode].value.shot;
            weapons.push({
                data: parentRef[mode + "属性"],
                capacity: parentRef[mode + "弹匣容量"],
                shot: singleShot,
                uiBullet: "子弹数",
                uiMag: "弹夹数",
                magCount: target.剩余弹匣数
            });
        }
        
        // 遍历更新每个武器的UI显示
        for (var i:Number = 0; i < weapons.length; i++) {
            var w:Object = weapons[i];
            
            // 计算子弹消耗系数
            var cost:Number = BulletTypeUtil.isVertical(w.data.bullet) ? w.data.split : 1;
            
            // 计算剩余子弹数
            var remaining:Number = w.capacity - w.shot;
            // 更新UI显示
            ui[w.uiBullet] = cost * remaining;
            ui[w.uiMag] = w.magCount;
        }

        if (mode === "长枪") {
            LongGunSubWeaponCore.updateAmmoDisplay(parentRef);
        }
    }
    
    /** 装填入场继承的 A/B 电平：位 1 为 A，位 2 为 B；松开各自清位。 */
    public static function beginReloadInput(target:Object, parent:Object):Void {
        delete parent.__reloadFireHeld;
        var held:Number = (parent.动作A ? 1 : 0) | (parent.动作B ? 2 : 0);
        if (held && _root.控制目标 == parent._name) target.reloadInputMask = held;
        else delete target.reloadInputMask;
    }

    private static function observeReloadInput(target:Object, parent:Object):Number {
        var held:Number = target.reloadInputMask;
        if (!held) return 0;
        var remaining:Number = held & ((parent.动作A ? 1 : 0) | (parent.动作B ? 2 : 0));
        if (remaining != held) {
            if (remaining) target.reloadInputMask = remaining;
            else delete target.reloadInputMask;
        }
        return remaining;
    }

    private static function canInterruptReload(parent:Object, slot:String, held:Number):Boolean {
        // 公共射击入口也接受技能或脚本的显式请求。没有继承电平时沿用原有准入。
        if (!held) return true;
        if (slot == "长枪副武器" || (parent.攻击模式 == "双枪" && slot == "手枪2"))
            return (held & 2) == 0;
        if (parent.攻击模式 == "双枪" || (parent.攻击模式 == "长枪" && LongGunSubWeaponCore.hasSubweapon(parent)))
            return (held & 1) == 0;
        // 普通单枪的 A/B 均可请求主手，任一新的有效按压即可打断。
        return (parent.动作A && (held & 1) == 0) || (parent.动作B && (held & 2) == 0);
    }

    // Only legacy actors own a playable reload timeline. The persistent
    // adapters handle loop and early-finish decisions synchronously.
    private static function redirectReload(target:MovieClip, destination:Object):Void {
        if (target.__reloadDriver!=null) target.__reloadDriver.redirect(destination);
        else target.gotoAndPlay(destination);
    }

    private static function beginDualReloadSequence(target:MovieClip, parent:Object, hand:String):Void {
        ShootCore.stopForReload(parent);
        beginReloadInput(target, parent);
        target.dualReloadStartHand = hand;
        delete target._dualReloadFirstInitStartFrame;
        bumpReloadGeneration(target);
        target.换弹标签 = true;
        if (target.__reloadDriver!=null) target.startReloadPose(hand + "换弹匣");
        else target.gotoAndPlay(hand + "换弹匣");
    }

    /**
     * 为双枪系统创建开始换弹函数
     * 封装了双枪模式下的换弹逻辑，使用武器状态管理器进行状态判断
     * 
     * @param target        目标 MovieClip
     * @param parentRef     父级引用
     * @param rootRef       根引用
     * @param stateManager  武器状态管理器
     * @return 返回开始换弹函数
     */
    public static function createDualGunReloadStartFunction(target:MovieClip, parentRef:Object, rootRef:Object, stateManager:Object):Function {
        var self:MovieClip = target;
        
        return function():Void {
            var that:MovieClip = self;

            if (_root.暂停 || ShootCore.isPresentationControlled(parentRef)) return;
            
            if (ReloadManager.handleReloadInput(that, parentRef)) return;
            // 检查换弹标签
            if (that.换弹标签) {
                return;
            }
            
            // 更新武器状态
            stateManager.updateState();

            // 使用状态管理器检查是否需要任何换弹
            if (!stateManager.needsAnyReload()) {
                return;
            }

            if (parentRef === TargetCacheManager.findHero()) {
                // 使用状态管理器决定换弹策略
                var passiveSkills:Object = parentRef.被动技能;
                var hasImpactChain:Boolean = org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.half_reload");
                var reloadDecision:Number = stateManager.decideReloadHand(hasImpactChain, that);

                switch (reloadDecision) {
                    case 1: // 主手换弹
                        // 标记本次换弹序列从主手开始（用于双枪换弹负担系统的手位解析）
                        ReloadManager.beginDualReloadSequence(that, parentRef, "主手");
                        return;
                    case 2: // 副手换弹
                        // 标记本次换弹序列从副手开始（用于双枪换弹负担系统的手位解析）
                        ReloadManager.beginDualReloadSequence(that, parentRef, "副手");
                        return;
                    default: // 0: 不需要换弹（弹匣不足）
                        // 枪械师战术换弹兜底：无弹匣但回收弹药够免费换弹
                        // tube 类型走逐发机制，不参与战术换弹
                        var gs:Object = parentRef.被动技能.枪械师;
                        if (gs && gs.启用) {
                            var gsLv:Number = gs.等级 || 1;
                            if (!stateManager.mainIsFull
                                && parentRef.手枪属性.reloadType != "tube"
                                && ReloadManager.canTacticalFreeReload(parentRef, "手枪", gsLv)) {
                                ReloadManager.beginDualReloadSequence(that, parentRef, "主手");
                                return;
                            }
                            if (!stateManager.subIsFull
                                && parentRef.手枪2属性.reloadType != "tube"
                                && ReloadManager.canTacticalFreeReload(parentRef, "手枪2", gsLv)) {
                                ReloadManager.beginDualReloadSequence(that, parentRef, "副手");
                                return;
                            }
                        }
                        delete that.dualReloadStartHand;
                        delete that._dualReloadFirstInitStartFrame;
                        return;
                }
            } else {
                ReloadManager.beginDualReloadSequence(that, parentRef, "主手");
            }
        };
    }
    
    /**
     * 为双枪系统创建手枪换弹函数
     * 封装了特定手枪的换弹逻辑，使用武器状态管理器进行状态判断
     * 
     * @param target        目标 MovieClip
     * @param parentRef     父级引用
     * @param rootRef       根引用
     * @param config        武器手配置对象
     * @param stateManager  武器状态管理器
     * @return 返回特定手的换弹匣函数
     */
    public static function createHandReloadFunction(target:MovieClip, parentRef:Object, rootRef:Object, config:Object, stateManager:Object):Function {
        var self:MovieClip = target;
        var handPrefix:String = config.handPrefix;
        var weaponType:String = config.weaponType;
        var magNameProp:String = handPrefix + "使用弹匣名称";
        
        return function():Void {
            var that:MovieClip = self;

            // 逐发换弹路径中，弹匣消耗和shot重置已在门禁中处理，此处直接返回
            if (_root.暂停 || !that.换弹标签 || that.perRoundReload) {
                return;
            }
            ReloadManager.bumpReloadGeneration(that);

            if (parentRef === TargetCacheManager.findHero()) {
                var weaponValue:Object = parentRef[weaponType].value;
                var capacity:Number = parentRef[weaponType + "弹匣容量"];

                var gs:Object = parentRef.被动技能.枪械师;
                var isFreeReload:Boolean = false;
                if (!ReloadManager.commitMagazine(parentRef, weaponType, that[magNameProp])) {
                    that.主手剩余弹匣数 = ItemUtil.getTotal(that.主手使用弹匣名称);
                    that.副手剩余弹匣数 = ItemUtil.getTotal(that.副手使用弹匣名称);
                    rootRef.发布消息("弹匣不足，换弹失败！");
                    ReloadManager.updateAmmoDisplay(that, parentRef, rootRef);
                    stateManager.updateState();
                    return;
                }

                // 更新弹匣数量（两把枪都需要更新）
                that.主手剩余弹匣数 = ItemUtil.getTotal(that.主手使用弹匣名称);
                that.副手剩余弹匣数 = ItemUtil.getTotal(that.副手使用弹匣名称);

                if (!isFreeReload && that[handPrefix + "剩余弹匣数"] === 0) {
                    rootRef.发布消息("弹匣耗尽！");
                }

                ReloadManager.updateAmmoDisplay(that, parentRef, rootRef);
                stateManager.updateState();
                if (ReloadManager.continueGhostReload(that, parentRef, weaponType)) return;

                var hasImpactChain:Boolean = org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parentRef, "impact_chain.half_reload");

                // 检查是否可以结束换弹
                var canFinish:Boolean;
                if (handPrefix == "主手") {
                    canFinish = stateManager.canFinishMainHandReload(that.主手剩余弹匣数, that.副手剩余弹匣数, hasImpactChain);
                } else {
                    canFinish = stateManager.canFinishSubHandReload(that.主手剩余弹匣数, that.副手剩余弹匣数, hasImpactChain);
                }

                // canFinish 因另一手无弹匣而返回 true 时，检查另一手是否可以战术免费换弹
                // 如果可以，不提前结束，让动画继续到另一手
                // tube 类型按真实余弹/付费余额装填，不参与盒式战术回收
                if (canFinish && gs && gs.启用) {
                    var otherType:String = (handPrefix == "主手") ? "手枪2" : "手枪";
                    var otherNeedsReload:Boolean = (handPrefix == "主手") ? !stateManager.subIsFull : !stateManager.mainIsFull;
                    if (otherNeedsReload
                        && parentRef[otherType + "属性"].reloadType != "tube"
                        && ReloadManager.canTacticalFreeReload(parentRef, otherType, gs.等级 || 1)) {
                        canFinish = false;
                    }
                }

                if (canFinish) {
                    ReloadManager.redirectReload(that,"换弹结束");
                }
            } else {
                // AI角色：直接重置射击次数
                WeaponAmmoRuntime.supplyValue(parentRef[weaponType].value, false);
            }
        };
    }

    // ============================================================
    // 枪械师战术换弹 (Tactical Reload System)
    // ============================================================
    //
    // 回收率公式（内联使用，不单独抽方法）：
    //   rate = 0.5 + (level - 1) * 0.5 / 9    // 1级50%, 10级100%
    //   recovered = floor((capacity - shot) * rate)

    /**
     * 预判某武器是否可以通过战术换弹获得免费换弹
     * 用于 startReload / createDualGunReloadStartFunction 的入口检查
     *
     * @param parentRef 父级引用
     * @param weaponType 武器类型索引（如 "长枪"、"手枪"、"手枪2"）
     * @param gunslingerLevel 枪械师等级 (1-10)
     * @return 是否可以免费换弹
     */
    public static function canTacticalFreeReload(parentRef:Object, weaponType:String, gunslingerLevel:Number):Boolean {
        return ReloadManager.canTacticalFreeReloadValue(
            parentRef[weaponType].value,
            parentRef[weaponType + "弹匣容量"],
            gunslingerLevel
        );
    }

    public static function canTacticalFreeReloadValue(weaponValue:Object, capacity:Number, gunslingerLevel:Number):Boolean {
        if (!weaponValue) return false;
        var cap:Number = Number(capacity);
        if (isNaN(cap) || cap <= 0) return false;
        var lv:Number = normalizeGunslingerLevel(gunslingerLevel);
        var shot:Number = Number(weaponValue.shot);
        if (isNaN(shot) || shot < 0) shot = 0;
        if (shot > cap) shot = cap;
        var remaining:Number = weaponValue.ammoState ? WeaponAmmoRuntime.normal(weaponValue, cap) : cap - shot;
        var recovered:Number = Math.floor(remaining * (0.5 + (lv - 1) * 0.5 / 9));
        var rc:Number = Number(weaponValue.reloadCount);
        if (isNaN(rc) || rc < 0) rc = 0;
        return (rc + recovered) >= cap;
    }

    /**
     * 执行战术换弹回收逻辑
     * 回收旧弹匣剩余弹药 → reloadCount >= capacity 时免费换弹
     *
     * @param weaponValue 武器 value 对象（含 shot、reloadCount）
     * @param capacity 弹匣容量
     * @param gunslingerLevel 枪械师等级
     * @return true = 免费换弹已完成（shot已重置），false = 需正常消耗弹匣
     */
    public static function applyTacticalRecovery(weaponValue:Object, capacity:Number, gunslingerLevel:Number):Boolean {
        if (!weaponValue) return false;
        var cap:Number = Number(capacity);
        if (isNaN(cap) || cap <= 0) return false;
        var lv:Number = normalizeGunslingerLevel(gunslingerLevel);
        var shot:Number = Number(weaponValue.shot);
        if (isNaN(shot) || shot < 0) shot = 0;
        if (shot > cap) shot = cap;
        var remaining:Number = weaponValue.ammoState ? WeaponAmmoRuntime.normal(weaponValue, cap) : cap - shot;
        var recovered:Number = Math.floor(remaining * (0.5 + (lv - 1) * 0.5 / 9));
        var rc:Number = Number(weaponValue.reloadCount);
        if (isNaN(rc) || rc < 0) rc = 0;
        rc += recovered;

        if (rc >= cap) {
            weaponValue.reloadCount = rc - cap;
            weaponValue.shot = 0;
            return true;
        }

        weaponValue.reloadCount = rc;
        return false;
    }

    private static function _applyTacticalRecovery(weaponValue:Object, capacity:Number, gunslingerLevel:Number):Boolean {
        return ReloadManager.applyTacticalRecovery(weaponValue, capacity, gunslingerLevel);
    }

    private static function normalizeGunslingerLevel(gunslingerLevel:Number):Number {
        var lv:Number = Number(gunslingerLevel);
        if (isNaN(lv) || lv < 1) lv = 1;
        if (lv > 10) lv = 10;
        return lv;
    }

    // ============================================================
    // 换弹负担系统 (Reload Burden System)
    // ============================================================

    /**
     * 计算每次逐发换弹循环应该填充的发数
     * 目的：大弹容机枪减少循环次数，提升换弹体验
     *
     * 设计哲学：
     * - 小容量（≤10发）：逐发换弹（1发/循环），灵活快速
     * - 中容量（11-30发）：每次2发，平衡手感
     * - 中大容量（31-60发）：每次3发
     * - 大容量（61-100发）：每次5发
     * - 超大容量（>100发）：动态缩放，控制循环次数在20-30次
     *
     * @param capacity 弹匣容量
     * @return 每次换弹循环填充的发数
     */
    public static function calculateRoundsPerCycle(capacity:Number):Number {
        // 使用早期返回优化分支预测（AS2性能优化）
        if (capacity <= 10) return 1;   // 小容量：逐发换弹
        if (capacity <= 30) return 2;   // 中容量：每次2发
        if (capacity <= 60) return 3;   // 每次3发
        if (capacity <= 100) return 5;  // 每次5发
        // 超大容量：控制循环次数在20-30次
        return Math.max(5, Math.ceil(capacity / 25));
    }

    /**
     * 初始化换弹负担系统
     * 在换弹动画起始帧调用，设置帧率控制
     *
     * 换弹惩罚机制：
     * - 不同武器类型有不同的换弹惩罚值（武器XML的data节点中的reloadPenalty字段）
     * - 正值增加负担（变慢），负值减少负担（加速）
     * - 配件可通过flat操作修改此值（如加长弹匣在NOAH结构下提供-10加速）
     * - 快速换弹（枪械师被动）按比例衰减总负担（包含惩罚值），而非完全抵消
     * - 计算公式：实际换弹帧数 ≈ 基础帧数 × (总负担值 / 100)
     *
     * 各武器类型默认惩罚值参考（额外帧数 × 3.33 ≈ 惩罚值）：
     * - 冲锋枪/突击步枪/霰弹枪/近战/压制近战/特殊: 0
     * - 战斗步枪: 17 (额外5帧)
     * - 狙击步枪: 33 (额外10帧)
     * - 反器材武器/机枪: 50 (额外15帧)
     * - 压制机枪: 67 (额外20帧)
     * - 发射器: 0 (预留，待后续调整)
     *
     * @param target 时间轴MovieClip（换弹动画容器）
     * @param startFrame 换弹起始帧号
     * @param gateFrame 逐发换弹门禁检查帧号
     * @param loopBackFrame 逐发换弹循环回跳帧号
     * @param endFrame 换弹结束帧号（用于帧率控制）
     * @param audioFrames 必经的音频触发帧数组
     */
    public static function initReloadBurden(
        target:MovieClip,
        startFrame:Number,
        gateFrame:Number,
        loopBackFrame:Number,
        endFrame:Number,
        audioFrames:Array
    ):Void {
        // F 的手动副武器换弹直接进入时间轴，补上同一结束凭证合同。
        if (target.__reloadIdentity == null) bumpReloadGeneration(target);
        // 缓存parent引用和核心属性（AS2性能优化）
        var parent:Object = target._parent;
        var attackMode:String = parent.攻击模式;
        var weaponValue:Object = parent[attackMode].value;
        var capacity:Number = parent[attackMode + "弹匣容量"];
        var shot:Number = weaponValue.shot;
        target.reloadWeaponValue = weaponValue;
        var useSubweaponManualReload:Boolean = LongGunSubWeaponCore.isManualReloadRequest(target);
        var useSubweaponLinkedReload:Boolean = LongGunSubWeaponCore.isLinkedReloadRequest(target);

        // 检查快速换弹被动技能（枪械师）
        var isHero:Boolean = (parent === TargetCacheManager.findHero());
        var hasQuickReload:Boolean = (isHero
                                      && parent.被动技能.枪械师
                                      && parent.被动技能.枪械师.启用);

        // 记录帧位置
        target.reloadStartFrame = startFrame;
        target.reloadGateFrame = gateFrame;
        target.reloadLoopBackFrame = loopBackFrame;
        target.reloadEndFrame = endFrame;

        // 检测tube换弹类型，决定换弹路径
        var weaponAttr:Object = parent[attackMode + "属性"];
        var isTubeReload:Boolean = !useSubweaponManualReload && (weaponAttr.reloadType == "tube");

        // 路径分流：完全打空→整弹匣换弹，部分打空→逐发换弹
        // shot == capacity 表示完全打空（已发射数等于弹匣容量）
        var usePerRoundReload:Boolean = isTubeReload && (shot < capacity);
        target.reloadCanSelectTube = isTubeReload;
        target.reloadHeldMode = false;
        target.perRoundReload = usePerRoundReload;

        // 处理音频帧：排序+去重，避免跳过必经帧
        // 对于逐发换弹类型，门禁帧也是必经帧
        var processedAudioFrames:Array = [];
        if (audioFrames != null) {
            for (var i:Number = 0; i < audioFrames.length; i++) {
                var af:Number = Number(audioFrames[i]);
                if (!isNaN(af)) processedAudioFrames.push(af);
            }
        }
        // 逐发换弹：添加门禁帧为必经帧
        if (isTubeReload && gateFrame != undefined) {
            processedAudioFrames.push(gateFrame);
        }
        if (processedAudioFrames.length > 0) {
            processedAudioFrames.sort(function(a, b) { return a - b; });
            var uniqueFrames:Array = [];
            for (var j:Number = 0; j < processedAudioFrames.length; j++) {
                if (j == 0 || processedAudioFrames[j] != processedAudioFrames[j - 1]) {
                    uniqueFrames.push(processedAudioFrames[j]);
                }
            }
            target.reloadAudioFrames = uniqueFrames;
        } else {
            target.reloadAudioFrames = null;
        }

        // 初始化负担值 = 时间缩放比例（100正常，200慢放2倍，<100加速）
        var burden:Number = 100;

        if (useSubweaponManualReload) {
            burden = LongGunSubWeaponCore.getManualReloadBurden(parent);
            target.reloadFullBurden = burden;
        } else {
            // 根据武器类型获取换弹惩罚值（从武器数据的reloadPenalty字段读取）
            var reloadPenalty:Number = 0;
            if (attackMode == "长枪" && parent.长枪属性) {
                var penaltyValue:Number = Number(parent.长枪属性.reloadPenalty);
                if (!isNaN(penaltyValue)) {
                    reloadPenalty = penaltyValue;
                }
            }
            // 将惩罚值加入基础负担
            burden += reloadPenalty;

            // 快速换弹：按节省帧数比例缩减总负担（包含惩罚值，按比例衰减而非完全抵消）
            // 节省帧数根据枪械师等级动态计算：1级=8帧，10级=11帧，线性插值
            if (hasQuickReload && endFrame != undefined) {
                var totalFrames:Number = endFrame - startFrame;
                var gunslingerSkill:Object = parent.被动技能.枪械师;
                var gunslingerLevel:Number = gunslingerSkill.等级 || 1;
                var savedFrames:Number = 8 + (gunslingerLevel - 1) * 3 / 9;  // 1级=8, 10级=11
                if (totalFrames > savedFrames) {
                    burden = Math.round(burden * (totalFrames - savedFrames) / totalFrames);
                }
            }

            // 逐发换弹负担值缩放
            // 设计目标：弹容2时40%，弹容8时100%，弹容50时175%，大容量收敛到200%
            // 小容量武器（≤10发）：逐发换弹，灵活快速
            // 中容量武器（11-100发）：每次换2-5发，平衡手感和效率
            // 大容量武器（>100发）：每次换N发，控制循环次数在20-30次，ratio收敛到2.0
            target.reloadFullBurden = burden;
            if (isTubeReload && endFrame != undefined && gateFrame != undefined && loopBackFrame != undefined) {
                var loopFrames:Number = gateFrame - loopBackFrame;  // 单次循环帧数 t
                var fullFrames:Number = endFrame - startFrame;      // 整弹匣换弹帧数 T

                // 计算时间比例系数 ratio（收敛设计）
                var ratio:Number;
                if (capacity <= 2) {
                    ratio = 0.4;
                } else if (capacity <= 8) {
                    ratio = 0.4 + (capacity - 2) * 0.1;  // 2-8发：线性增长
                } else if (capacity <= 50) {
                    ratio = 1.0 + (capacity - 8) * 0.75 / 42;  // 8-50发：平滑过渡到1.75
                } else {
                    ratio = 2.0 - 12.5 / capacity;  // 50发以上：渐近收敛到2.0
                }

                // 计算每次换弹发数和总循环次数
                var roundsPerCycle:Number = ReloadManager.calculateRoundsPerCycle(capacity);
                var totalCycles:Number = Math.ceil(capacity / roundsPerCycle);

                // 计算逐发换弹负担值（基于实际循环次数）
                // 目标：(loopFrames × totalCycles) / (100/新负担) = fullFrames × ratio
                // 即：逐发真实时间 = 整弹匣真实时间 × ratio
                // 新负担 = 100 × fullFrames × ratio / (loopFrames × totalCycles)
                var perRoundBurden:Number = Math.round(100 * fullFrames * ratio / (loopFrames * totalCycles));

                // 应用基础负担的惩罚/加速比例
                perRoundBurden = Math.round(perRoundBurden * burden / 100);

                target.reloadPerRoundBurden = perRoundBurden;
                if (usePerRoundReload) burden = perRoundBurden;
            }

            if (useSubweaponLinkedReload) {
                burden += LongGunSubWeaponCore.getManualReloadBurden(parent);
            }
        }

        applyReloadBurden(target, burden);

        // 帧率控制模式（仅当传入endFrame时启用）
        if (endFrame != undefined && target.__reloadDriver==null) {
            target.reloadFrameControlRequest = true;
            target.reloadFrameProgress = 0;
        }
    }

    // ============================================================
    // 双枪换弹负担系统 (Dual-Gun Reload Burden System)
    // ============================================================

    /**
     * 从时间轴状态推断当前双枪换弹上下文，并缓存到 target 上。
     *
     * 设计目的：
     * - 双枪模式下 _parent.攻击模式 通常为 "双枪"，不能直接用于索引弹匣容量/武器value等字段
     * - 由动画标签（主手换弹匣/副手换弹匣）推断当前换弹手并映射到实际武器类型：
     *   主手 → "手枪"
     *   副手 → "手枪2"
     *
     * 缓存字段：
     * - target.dualReloadHandPrefix         : "主手"/"副手"
     * - target.dualReloadWeaponType         : "手枪"/"手枪2"
     * - target.dualReloadMagNameProp        : "主手使用弹匣名称"/"副手使用弹匣名称"
     *
     * @param target 时间轴MovieClip（this引用）
     */
    private static function _resolveDualGunReloadContext(target:MovieClip):Void {
        // 手位推断：基于 dualReloadStartHand 标记（所有入口已设置）
        // 首次init使用起始手，第二次init（帧号不同）自动切换到另一只手
        var handPrefix:String;
        var startHand:String = target.dualReloadStartHand;

        if (startHand != undefined) {
            var firstFrame:Number = target._dualReloadFirstInitStartFrame;
            var curFrame:Number = target.reloadStartFrame || target._currentframe;

            if (firstFrame == undefined) {
                target._dualReloadFirstInitStartFrame = curFrame;
                handPrefix = startHand;
            } else {
                // 帧号不同说明是第二段，切换手位
                handPrefix = (curFrame != firstFrame)
                    ? ((startHand == "主手") ? "副手" : "主手")
                    : startHand;
            }
        } else {
            // 兜底：无标记时默认主手
            handPrefix = "主手";
        }

        var weaponType:String = (handPrefix == "副手") ? "手枪2" : "手枪";

        target.dualReloadHandPrefix = handPrefix;
        target.dualReloadWeaponType = weaponType;
        target.dualReloadMagNameProp = handPrefix + "使用弹匣名称";
    }

    /**
     * 双枪：初始化换弹负担系统（主手/副手分别计算负担）
     *
     * 用法：由双枪时间轴在对应换弹区间的起始帧调用：
     * - 主手换弹匣区间调用一次（映射 "手枪"）
     * - 副手换弹匣区间调用一次（映射 "手枪2"）
     *
     * 与单武器 initReloadBurden 的差异：
     * - 不使用 _parent.攻击模式（避免 "双枪" 索引错误）
     * - 使用当前动画标签推断手位，并按手位读取武器属性/弹匣容量/弹匣名称
     * - reloadPenalty 从当前手对应的武器属性读取（允许配件/NOAH结构动态写入）
     *
     * @param target 时间轴MovieClip（换弹动画容器）
     * @param startFrame 换弹起始帧号
     * @param gateFrame 逐发换弹门禁检查帧号
     * @param loopBackFrame 逐发换弹循环回跳帧号
     * @param endFrame 换弹结束帧号（用于帧率控制）
     * @param audioFrames 必经的音频触发帧数组
     */
    public static function initDualGunReloadBurden(
        target:MovieClip,
        startFrame:Number,
        gateFrame:Number,
        loopBackFrame:Number,
        endFrame:Number,
        audioFrames:Array
    ):Void {
        if (target.__reloadIdentity == null) bumpReloadGeneration(target);
        // 记录当前段落起始帧（用于手位推断兜底；与单武器共用字段名不冲突）
        target.reloadStartFrame = startFrame;

        // 推断并缓存当前换弹手位上下文
        ReloadManager._resolveDualGunReloadContext(target);

        // 缓存parent引用和核心属性（AS2性能优化）
        var parent:Object = target._parent;
        var weaponType:String = target.dualReloadWeaponType;
        var weaponIndex:String = weaponType; // parentRef[weaponType] 结构与单武器一致
        WeaponAmmoRuntime.beginReload(parent, weaponType);
        var weaponValue:Object = parent[weaponIndex].value;
        var capacity:Number = parent[weaponType + "弹匣容量"];
        var shot:Number = weaponValue.shot;
        target.reloadWeaponValue = weaponValue;

        // 记录帧位置（与单武器共用同一套帧率控制字段）
        target.reloadGateFrame = gateFrame;
        target.reloadLoopBackFrame = loopBackFrame;
        target.reloadEndFrame = endFrame;

        // 检查快速换弹被动技能（枪械师）
        var passiveSkills:Object = parent.被动技能;
        var isHero:Boolean = (parent === TargetCacheManager.findHero());
        var hasQuickReload:Boolean = (isHero
                                      && passiveSkills
                                      && passiveSkills.枪械师
                                      && passiveSkills.枪械师.启用);

        // 检测tube换弹类型，决定换弹路径
        var weaponAttr:Object = parent[weaponType + "属性"];
        var isTubeReload:Boolean = (weaponAttr && weaponAttr.reloadType == "tube");

        // 路径分流：完全打空→整弹匣换弹，部分打空→逐发换弹
        var usePerRoundReload:Boolean = isTubeReload && (shot < capacity);
        target.reloadCanSelectTube = isTubeReload;
        if (!target.reloadHeldMode) target.reloadHeldMode = false;
        target.perRoundReload = usePerRoundReload;

        // 处理音频帧：排序+去重，避免跳过必经帧
        // 对于逐发换弹类型，门禁帧也是必经帧
        var processedAudioFrames:Array = [];
        if (audioFrames != null) {
            for (var i:Number = 0; i < audioFrames.length; i++) {
                var af:Number = Number(audioFrames[i]);
                if (!isNaN(af)) processedAudioFrames.push(af);
            }
        }
        if (isTubeReload && gateFrame != undefined) {
            processedAudioFrames.push(gateFrame);
        }
        if (processedAudioFrames.length > 0) {
            processedAudioFrames.sort(function(a, b) { return a - b; });
            var uniqueFrames:Array = [];
            for (var j:Number = 0; j < processedAudioFrames.length; j++) {
                if (j == 0 || processedAudioFrames[j] != processedAudioFrames[j - 1]) {
                    uniqueFrames.push(processedAudioFrames[j]);
                }
            }
            target.reloadAudioFrames = uniqueFrames;
        } else {
            target.reloadAudioFrames = null;
        }

        // 初始化负担值 = 时间缩放比例（100正常，200慢放2倍，<100加速）
        var burden:Number = 100;

        // reloadPenalty：优先从当前手的武器属性读取（支持配件 flat 写入）
        var reloadPenalty:Number = 0;
        if (weaponAttr && weaponAttr.reloadPenalty != undefined) {
            var penaltyValue:Number = Number(weaponAttr.reloadPenalty);
            if (!isNaN(penaltyValue)) {
                reloadPenalty = penaltyValue;
            }
        }
        burden += reloadPenalty;

        // 快速换弹：按节省帧数比例缩减总负担（包含惩罚值，按比例衰减而非完全抵消）
        // 节省帧数根据枪械师等级动态计算：1级=5帧，10级=9帧，线性插值
        if (hasQuickReload && endFrame != undefined) {
            var totalFrames:Number = endFrame - startFrame;
            var gunslingerSkill:Object = passiveSkills.枪械师;
            var gunslingerLevel:Number = gunslingerSkill.等级 || 1;
            var savedFrames:Number = 5 + (gunslingerLevel - 1) * 4 / 9;  // 1级=5, 10级=9
            if (totalFrames > savedFrames) {
                burden = Math.round(burden * (totalFrames - savedFrames) / totalFrames);
            }
        }

        // 逐发换弹负担值缩放（双枪同样支持 tube 类型）
        target.reloadFullBurden = burden;
        if (isTubeReload && endFrame != undefined && gateFrame != undefined && loopBackFrame != undefined) {
            var loopFrames:Number = gateFrame - loopBackFrame;  // 单次循环帧数 t
            var fullFrames:Number = endFrame - startFrame;      // 整段换弹帧数 T

            // 计算时间比例系数 ratio（收敛设计）
            var ratio:Number;
            if (capacity <= 2) {
                ratio = 0.4;
            } else if (capacity <= 8) {
                ratio = 0.4 + (capacity - 2) * 0.1;
            } else if (capacity <= 50) {
                ratio = 1.0 + (capacity - 8) * 0.75 / 42;
            } else {
                ratio = 2.0 - 12.5 / capacity;
            }

            var roundsPerCycle:Number = ReloadManager.calculateRoundsPerCycle(capacity);
            var totalCycles:Number = Math.ceil(capacity / roundsPerCycle);
            var perRoundBurden:Number = Math.round(100 * fullFrames * ratio / (loopFrames * totalCycles));
            perRoundBurden = Math.round(perRoundBurden * burden / 100);
            target.reloadPerRoundBurden = perRoundBurden;
            if (usePerRoundReload) burden = perRoundBurden;
        }

        applyReloadBurden(target, burden);

        // 帧率控制模式（仅当传入endFrame时启用）
        if (endFrame != undefined && target.__reloadDriver==null) {
            target.reloadFrameControlRequest = true;
            target.reloadFrameProgress = 0;
        }
    }

    /**
     * 双枪：换弹门禁检查点（tube 逐发换弹）
     *
     * 说明：双枪版本复用单武器门禁逻辑，但将索引改为当前手对应的武器：
     * - 主手 → parent["手枪"]
     * - 副手 → parent["手枪2"]
     *
     * @param target 时间轴MovieClip（this引用）
     */
    public static function handleDualGunReloadGate(target:MovieClip):Void {
        if (!target.换弹标签 || handleReloadInput(target, target._parent)) return;
        if (!selectTubeAtGate(target, target._parent)) return;
        commitRoundGate(target, target.dualReloadWeaponType, target[target.dualReloadMagNameProp]);
    }

    /**
     * 换弹门禁检查点
     * 在门禁检查帧调用，扣除负担并决定放行或回跳
     *
     * 路径分流说明：
     * - 完全打空（shot == capacity）：走整弹匣换弹路径，门禁不做任何事，动画继续到换弹匣()
     * - 未完全打空（shot < capacity）且为tube类型：走逐发换弹路径
     *
     * 逐发换弹（tube类型）说明：
     * - 适用于霰弹枪、狙击步枪、机枪等管状弹仓武器或大容量弹链武器
     * - 每次门禁执行：检查换弹值 → 消耗弹匣获取换弹值 → 填充N发 → 回跳或结束
     * - 填充发数N根据弹容动态计算：小容量逐发（1发），大容量批量（2-40发）
     * - 中途打断时换弹值保留，下次换弹继续消耗
     * - 换弹值 = capacity（弹匣容量），每次填充 shot -= N
     *
     * @param target 时间轴MovieClip（this引用）
     */
    public static function handleReloadGate(target:MovieClip):Void {
        if (!target.换弹标签) return;
        var parent:Object = target._parent;
        if (handleReloadInput(target, parent)) return;
        if (!selectTubeAtGate(target, parent)) return;
        commitRoundGate(target, parent.攻击模式, target.使用弹匣名称);
    }

    /** 空仓轻按仍先整匣提交，再以独立逐发动画付费补幽灵；不能在换匣帧凭空加弹。 */
    private static function continueGhostReload(target:MovieClip, parent:Object, slot:String):Boolean {
        if (!target.reloadCanSelectTube || parent !== TargetCacheManager.findHero()
                || parent[slot + "属性"].reloadType != "tube"
                || !(target.reloadPerRoundBurden > 0) || !(target.reloadLoopBackFrame > 0)) return false;
        var state:Object = parent[slot].value.ammoState;
        if (!state || !(state.ghost < WeaponAmmoRuntime.ghostLimit(parent, slot))
                || !(WeaponAmmoRuntime.reserve(parent, slot) > 0 || magazineStock(parent, parent[slot + "属性"].clipname) > 0)) return false;
        target.perRoundReload = true;
        target.reloadHeldMode = false;
        target.reloadBurden = target.reloadPerRoundBurden;
        target.reloadFrameProgress = 0;
        ReloadManager.redirectReload(target,target.reloadLoopBackFrame);
        return true;
    }

    private static function selectTubeAtGate(target:Object, parent:Object):Boolean {
        if (!target.perRoundReload && target.reloadCanSelectTube && parent.动作C
                && parent === TargetCacheManager.findHero()) {
            target.perRoundReload = true;
            target.reloadHeldMode = true;
            target.reloadBurden = target.reloadPerRoundBurden;
            // 空仓长按改为逐发时，不再为尚未提交的联动副仓承担整匣负担。
            LongGunSubWeaponCore.clearReloadRequest(target);
        }
        return target.perRoundReload == true;
    }

    private static function commitRoundGate(target:MovieClip, slot:String, magazine:String):Void {
        var parent:Object = target._parent;
        if (target.reloadWeaponValue != null && target.reloadWeaponValue !== parent[slot].value) {
            cancelReload(target, true);
            return;
        }
        var isHero:Boolean = parent === TargetCacheManager.findHero();
        WeaponAmmoRuntime.ensure(parent, slot);
        // 技能与结构决定资格，R 是否仍按住只决定空仓的逐发选择/取消。
        var allowGhost:Boolean = isHero;
        if (!(WeaponAmmoRuntime.missing(parent, slot, allowGhost) > 0)) {
            finishRoundSegment(target, slot);
            return;
        }
        var amount:Number = WeaponAmmoRuntime.fillRounds(parent, slot,
            calculateRoundsPerCycle(parent[slot + "弹匣容量"]), allowGhost, magazine, isHero);
        if (!(amount > 0)) {
            if (isHero) _root.发布消息("弹匣不足，换弹失败！");
            target.reloadFrameControlActive = false;
            ReloadManager.redirectReload(target,target.reloadEndFrame);
            return;
        }
        bumpReloadGeneration(target);
        target.剩余弹匣数 = ReloadManager.magazineStock(parent, target.使用弹匣名称);
        org.flashNight.arki.scene.Cf6SoldierSignals.reloadCommitted(parent,slot);
        target.主手剩余弹匣数 = ReloadManager.magazineStock(parent, target.主手使用弹匣名称);
        target.副手剩余弹匣数 = ReloadManager.magazineStock(parent, target.副手使用弹匣名称);
        updateAmmoDisplay(target, parent, _root);
        _root.soundEffectManager.playSound("9mmclip2.wav");
        if (WeaponAmmoRuntime.missing(parent, slot, allowGhost) > 0) {
            ReloadManager.redirectReload(target,target.reloadLoopBackFrame);
        } else {
            finishRoundSegment(target, slot);
        }
    }

    private static function finishRoundSegment(target:MovieClip, slot:String):Void {
        target.reloadFrameControlActive = false;
        var parent:Object = target._parent;
        if (parent.攻击模式 == "双枪" && target.weaponStateManager) {
            var manager:Object = target.weaponStateManager;
            manager.updateState();
            var impact:Boolean = org.flashNight.arki.skill.SkillFeaturePolicy.isEnabled(parent, "impact_chain.half_reload");
            var finished:Boolean = slot == "手枪"
                ? manager.canFinishMainHandReload(target.主手剩余弹匣数, target.副手剩余弹匣数, impact)
                : manager.canFinishSubHandReload(target.主手剩余弹匣数, target.副手剩余弹匣数, impact);
            if (finished) { ReloadManager.redirectReload(target,"换弹结束"); return; }
        }
        ReloadManager.redirectReload(target,target.reloadEndFrame);
    }

    /**
     * 换弹帧率控制
     * 由挂载在换弹区间内的子MC的onClipEvent(enterFrame)每帧调用
     * 通过stop()+nextFrame()手动推进时间轴，负担值控制推进速率，音乐帧保证必经
     *
     * 性能优化：缓存频繁访问的属性，减少AS2属性查找开销
     *
     * @param target 要控制的时间轴MovieClip
     */
    public static function controlReloadFrameRate(target:MovieClip):Void {
        if (target.__reloadDriver!=null) return;
        if (_root.暂停) {
            if (target.reloadFrameControlRequest || target.reloadFrameControlActive) target.stop();
            return;
        }
        if (handleReloadInput(target, target._parent)) return;
        // 首次请求：接管时间轴控制
        if (target.reloadFrameControlRequest) {
            target.reloadFrameControlRequest = false;
            target.reloadFrameControlActive = true;
            target.stop();
            return;
        }
        if (!target.reloadFrameControlActive) return;

        // 缓存负担和进度，减少属性访问（AS2性能优化）
        var burden:Number = target.reloadBurden;
        var progress:Number = target.reloadFrameProgress;

        // 保护：避免除零/负值
        if (burden == undefined || burden <= 0) {
            burden = 100;
            target.reloadBurden = burden;
        }

        // 累积帧进度：每真实帧推进 100/负担 个动画帧
        progress += 100 / burden;
        var framesToAdvance:Number = Math.floor(progress);
        if (framesToAdvance < 1) {
            target.reloadFrameProgress = progress;
            return;
        }
        progress -= framesToAdvance;

        // 缓存当前帧和结束帧
        var currentFrame:Number = target._currentframe;
        var endFrame:Number = target.reloadEndFrame;

        // 本帧计划到达的目标帧（先按结束帧夹住，避免越界导致跳过帧脚本/音乐帧）
        var targetFrame:Number = currentFrame + framesToAdvance;
        if (endFrame != undefined && targetFrame > endFrame) {
            targetFrame = endFrame;
        }

        // 音乐帧约束：多帧推进时，遇到音乐帧必须停住，剩余进度存回下帧继续
        if (targetFrame - currentFrame > 1) {
            var audioFrames:Array = target.reloadAudioFrames;
            if (audioFrames != null) {
                var stopFrame:Number = undefined;
                for (var i:Number = 0; i < audioFrames.length; i++) {
                    var af:Number = audioFrames[i];
                    if (af > currentFrame && af < targetFrame && (stopFrame == undefined || af < stopFrame)) {
                        stopFrame = af;
                    }
                }
                if (stopFrame != undefined) {
                    progress += (targetFrame - stopFrame);
                    targetFrame = stopFrame;
                }
            }
        }

        var advanceFrames:Number = targetFrame - currentFrame;
        if (advanceFrames < 1) {
            target.reloadFrameProgress = progress;
            return;
        }

        // 到达结束帧：逐帧推进到结束帧前一帧，再gotoAndPlay(结束帧)交还时间轴控制
        // 这样既不跳过中间帧脚本，也避免在已到达结束帧时重复执行结束帧脚本。
        if (endFrame != undefined && targetFrame == endFrame) {
            for (var f:Number = 1; f < advanceFrames; f++) {
                target.nextFrame();
            }
            target.reloadFrameControlActive = false;
            target.gotoAndPlay(endFrame);
            return;
        }

        // 逐帧推进（确保每帧脚本正常执行）
        for (var f:Number = 0; f < advanceFrames; f++) {
            var beforeFrame:Number = target._currentframe;
            target.nextFrame();
            // 如果帧脚本执行了跳转（如门禁回跳/结束），中断循环
            if (target._currentframe != beforeFrame + 1) {
                progress = 0;
                break;
            }
        }

        // 写回缓存的进度
        target.reloadFrameProgress = progress;
    }
}
