import org.flashNight.neur.Server.ServerManager;
import org.flashNight.neur.Server.SaveSnapshotContract;
import org.flashNight.neur.Server.SaveSnapshotSchema;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DrugInventory;
import org.flashNight.arki.item.itemCollection.EquipmentInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.item.itemCollection.InformationCollection;
import org.flashNight.neur.Server.SettingsAuthority;
import org.flashNight.neur.Server.SettingsCanonical;
import org.flashNight.neur.Server.SettingsCanonicalSchema;
import org.flashNight.arki.item.*;
import org.flashNight.neur.Event.*;
import org.flashNight.arki.weather.*;
import org.flashNight.arki.render.FrameBroadcaster;
import org.flashNight.arki.item.obtain.ItemObtainIndex;
import org.flashNight.neur.Server.ArchiveCommitWire;
import JSON;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.arki.unit.Action.Skill.DrugInputService;
import org.flashNight.arki.scene.Cf6SoldierLootRules;
import org.flashNight.arki.scene.BookRunClock;

/**
 * 单角色写入调度。一次只认一个从 Host 准入的角色，一次冻结一笔完整报文。
 * 业务可以标记变更、预约普通保存或提交后再继续。网络故障只查原文。
 */
class org.flashNight.neur.Server.SaveManager {
    private static var _instance:SaveManager;

    public static function getInstance():SaveManager {
        if (!_instance) {
            _instance = new SaveManager();
        }
        SaveManager.getInstance = function():SaveManager {
            return _instance;
        };
        return _instance;
    }

    // ==================== 常量 ====================
    public static var LATEST_VERSION:String = "3.0";
    // ==================== 修复字典常量 ====================
    // 这些常量是 launcher/data/save_repair_dict.json 的同源权威。
    // tools/cf7-save-repair-dict-build/ 在生成 dict 时直接 dump 这些数组字面量。
    // 维护者新增技能/任务链/关卡时，必须同步加到对应数组并 regenerate dict (npm run build)；
    // CI gate 会在 dict 与 AS2 常量不一致时拒绝合入。
    //
    // 解析规则（见 tools/.../as2-constants.ts）：
    //   - 必须是 `public static var <名字>:Array = [` 起始
    //   - 字符串字面量用双引号或单引号；支持 `//` 行注释
    //   - 以 `];` 结束
    //
    // 字段对应：
    //   REPAIR_DICT_SKILLS      → mydata[5][N][0] 技能名
    //   REPAIR_DICT_TASK_CHAINS → mydata.tasks.task_chains_progress 的 key
    //   REPAIR_DICT_STAGES      → mydata.others.物品来源缓存.discoveredStages[N]
    // 与 data/skills/skills.xml <Name> 字段权威同步 (91 项).
    // 修这个数组时同步改 launcher/data/save_repair_dict.json 的 skills 字段.
    public static var REPAIR_DICT_SKILLS:Array = [
        // 空手 / 武术 / 内力
        "拳脚攻击", "拳脚空中连招", "升龙拳", "裂地拳", "内力爆发", "小跳",
        "聚气", "铁布衫", "兴奋剂", "能量盾",
        "兽王崩拳", "虎拳", "组合拳", "日字冲拳", "寸拳", "径庭拳/黑闪",
        "觉醒霸体", "觉醒震地", "觉醒不坏金身", "地震", "震地", "霸体",
        "一瞬千击", "龟派气功", "不卸之力", "旋风腿", "火舞旋风", "踩人",
        "抱腿摔", "背摔",
        // 空手搓招独立被动
        "波动拳", "诛杀步", "后撤步", "燃烧指节", "能量喷泉", "连环踢", "回旋踢",
        // 手枪搓招独立被动
        "后射", "多重打击", "后跳射击", "瞬踢追射", "后撩上射", "换弹打击",
        // 刀剑
        "刀剑攻击", "刀剑空中连招", "上挑", "下劈",
        "拔刀术", "凶斩", "龙斩", "瞬步斩", "迅斩", "空间斩",
        "剑气释放", "贯穿突刺", "次元斩", "月光斩", "粉碎切割", "十六夜月华",
        "蓄力重劈", "猎影十字", "百万突刺", "幻影剑舞", "见切",
        // 枪械
        "枪械攻击", "移动射击", "枪械师", "轰炸专家", "冲击连携",
        "追猎射击", "翻滚换弹", "战术目镜", "死亡绽放",
        // 特殊 / 主动
        "上帝之杖", "重力井", "重力场", "火力支援", "闪现", "时间停止", "王之财宝",
        "气动波", "六连", "扭转乾坤",
        // 通用 (生活技能)
        "独行者", "口才", "铁匠", "逆向", "炼金", "驾驶", "烹饪", "解密"
    ];

    public static var REPAIR_DICT_TASK_CHAINS:Array = [
        "主线", "引导", "支线", "挑战", "废城",
        "彩蛋", "异形", "大学", "后勤", "预览", "铁枪会"
    ];

    public static var REPAIR_DICT_STAGES:Array = [
        // 训练 / 主线
        "A兵团试炼场", "深入禁区", "大学城周边", "废城环线", "贫民窟",
        "地铁站", "郊区", "超市废墟", "第三集结点", "夺取材料",
        // 摇滚公园 / 堕落城
        "摇滚公园", "压制摇滚公园", "摇滚内战", "堕落城下水道入口", "堕落城深处",
        // BOSS / 通缉
        "通缉任务之李小龙coser", "通缉任务之魔女", "通缉任务之尾上世莉架",
        "通缉任务之硬化僵尸", "通缉任务之异形", "挑战Andylaw",
        "铁血乱舞", "菲尼克斯Lv16", "锡蒙利Lv16",
        // 后期
        "密林深处", "密林中央", "AVP", "机器游荡区",
        "黑铁会", "黑铁会总堂", "军阀前线基地", "试验场", "决战之地"
    ];

    // ==================== 状态 ====================
    private var _dirtyMark:Boolean;
    private var _settingsMigrationPending:Boolean;
    private var _drugLoadoutMigrationPending:Boolean;
    private var _drugLoadoutSchemaRejected:Boolean;
    private var _rewardInboxMigrationPending:Boolean;
    private var _rewardInboxSchemaRejected:Boolean;
    private var _drugLoadoutMigrationSlot:String;
    private var _jsonParser:JSON;
    private static var DEBOUNCE_MS:Number = 300;

    // reason 注册表与 tools/save-api-migration/callsites.v1.json 的 reasonId 清单同源：
    // 新增/修改必须同轮更新 manifest 与本表（README「reasonId 冻结性质」），只接受低基数字符串。
    private static var SAVE_REASON_IDS:Array = [
        "safe_exit", "task.auto_accept",
        "reward.supply_delivery", "reward.root_admission", "reward.terminal_ack",
        "reward.resume_pending", "reward.child_bridge", "reward.terminal",
        "reward.quarantine", "reward.pending_persist",
        "asset_tx.commit",
        "item_use.open_commit", "item_use.choice_open", "item_use.choice_select",
        "reward.stash_take", "reward.stash_migration", "reward.quest_finish", "reward.map_stash", "reward.cf6_type61",
        "loot.claim_batch", "loot.standalone_claim", "loot.settlement_terminal",
        "stage.return_base", "bookshelf.prepare", "bookshelf.switch", "bookshelf.reward",
        "scene.changed_safety_net",
        "character_creation.start_tutorial",
        "settings.apply", "settings.save",
        "character_build.finalize",
        "reward_ui.task_panel_close", "reward_ui.item_panel_close", "reward_ui.claim_all_close",
        "manual_save",
        "shop_legacy.close",
        "shop.panel_close", "shop.cart_edit", "shop.claim_batch", "shop.claim", "shop.checkout",
        "ui.fade_out", "ui.safe_exit_open_legacy", "ui.taskbar_legacy_close",
        "ui.storage_money_button_close", "ui.storage_money_close", "ui.plastic_surgery_paid", "ui.garage_purchase_paid",
        "ui.gym_training_paid", "ui.meridian_paid",
        "ui.tablet_close", "ui.pet_info_close", "ui.inventory_close", "ui.warehouse_close",
        "ui.warehouse_legacy_close", "ui.inventory_legacy_close", "ui.player_info_inventory_close"
    ];
    // transition barrier 固定 reason allowlist（裁决 §2.2/§3.1：A1/A6/B2）
    private static var TRANSITION_REASON_IDS:Array = [
        "safe_exit", "stage.return_base", "character_creation.start_tutorial", "bookshelf.switch"
    ];
    private static var _reasonRegistry:Object = null;
    private static var _transitionReasonAllowlist:Object = null;
    private static function saveReasonRegistry():Object {
        if (_reasonRegistry == null) {
            _reasonRegistry = {};
            for (var i:Number = 0; i < SAVE_REASON_IDS.length; i++) {
                _reasonRegistry[SAVE_REASON_IDS[i]] = true;
            }
        }
        return _reasonRegistry;
    }

    /** reason 注册表查询：R1 只接受低基数注册 ID，任意动态文本不得进入诊断集合。 */
    public static function isRegisteredSaveReason(reason:String):Boolean {
        return reason != undefined && saveReasonRegistry()[reason] === true;
    }

    /** transition barrier 固定 allowlist 查询（裁决 §2.2：A1/A6/B2 三个 reason）。 */
    public static function isTransitionReasonAllowed(reason:String):Boolean {
        if (_transitionReasonAllowlist == null) {
            _transitionReasonAllowlist = {};
            for (var i:Number = 0; i < TRANSITION_REASON_IDS.length; i++) {
                _transitionReasonAllowlist[TRANSITION_REASON_IDS[i]] = true;
            }
        }
        return reason != undefined && _transitionReasonAllowlist[reason] === true;
    }
    // ── Protocol 2 (launcher 存档决议) ──
    // 握手回调把 _root._launcher* 写入, preload() 一次性消费并转存到实例字段后 delete.
    // preload() 被 asLoader frame 4 + 主FLA frame 63 各调一次, _protocol2Consumed 保证幂等.
    private var _bootstrapSnapshot:Object = undefined;
    private var _protocol2Consumed:Boolean = false;
    private var _runtimeSaveLoaded:Boolean = false;
    private var _runtimeSaveSource:String;
    private static var _settingsBootstrap:Object;
    private static var _settingsContextBootstraps:Object = {};
    private static var _settingsLegacyReadOnly:Boolean = true;
    private static var _settingsContextGeneration:Number = 0;
    private static var _settingsAuthorityNamespace:String;
    private var _settingsAuthority:SettingsAuthority;
    private var _dirtyGeneration:Number = 0;
    private static var C4_SCAN_BUDGET_MS:Number = 20;
    private var _c4Scanned:Boolean = false;
    private var _c4WarnedOnce:Boolean = false;

    private function SaveManager() {
        _dirtyMark = false;
        _settingsMigrationPending = false;
        _drugLoadoutMigrationPending = false;
        _drugLoadoutSchemaRejected = false;
        _rewardInboxMigrationPending = false;
        _rewardInboxSchemaRejected = false;
        _drugLoadoutMigrationSlot = undefined;
        _jsonParser = new JSON(false);
    }

    // ==================== killStats 子结构维护 ====================
    // 击杀统计对象除 total / byType 外还要承载 dropPRD（伪随机分布失败计数表）。
    // 每次 _root.killStats 被替换（建角、读档或切换角色）后必须
    // 调用本方法补齐子字段，并把新 dropPRD 引用重新挂回 _root.dropPRDEngine。
    // 注：本方法不创建 killStats 本身，调用方需保证 _root.killStats 已存在。
    private static function rebindKillStatsExtensions():Void {
        if (_root.killStats == null) return;
        if (_root.killStats.total == null) _root.killStats.total = 0;
        if (_root.killStats.byType == null) _root.killStats.byType = {};
        if (_root.killStats.dropPRD == undefined) {
            _root.killStats.dropPRD = {};
        }
        if (_root.dropPRDEngine != undefined) {
            _root.dropPRDEngine.attachState(_root.killStats.dropPRD);
        }
    }

    private function sameCapture(attempt:Object):Boolean {
        return attempt != null && attempt.owner === _root.存档系统
            && attempt.slot === String(_root.savePath) && attempt.role === String(_root.角色名)
            && (attempt.settings == null || (attempt.settings.authority === _settingsAuthority
                && attempt.settings.projection.stateToken === _settingsAuthority.stateToken()
                && attempt.settings.projection.canonical === SettingsCanonical.encode(
                    _settingsAuthority.sample(ReadRuntimeSettingsRaw()), _root.键值设定, true)))
            && attempt.keyGeneration === KeyManager.keyMigrationGeneration()
            && attempt.generation === _dirtyGeneration;
    }

    private function settleConfirmedSave(attempt:Object):Void {
        if (attempt == null || attempt.rawConfirmed !== true || attempt.settled === true) return;
        attempt.settled = true;
        if (!sameCapture(attempt)) return;
        _dirtyMark = false;
        _settingsMigrationPending = false;
        _drugLoadoutMigrationPending = false;
        _rewardInboxMigrationPending = false;
        try { KeyManager.clearPendingKeySettingsMigration(); } catch (keyCleanupError) {}
        // 先收内部位，后触发外部 setter。同步回调可能重新发起迁移或新的请求。
        try { attempt.owner.dirtyMark = false; } catch (dirtyCleanupError) { _dirtyMark = true; }
        if (!sameCapture(attempt)) return;
        try { _root.存盘标志 = 1; } catch (saveFlagError) {}
    }

    public static function beginSettingsAuthorityBootstrap():Void {
        // Revoke live admission without erasing receipts, pending operations or their owner.
        _settingsLegacyReadOnly = true;
    }
    public static function installSettingsAuthorityBootstrap(metadata:Object):Boolean {
        beginSettingsAuthorityBootstrap();
        if (!SettingsCanonical.supportsLiveMetadata(metadata) || !SettingsCanonical.isOpaque(metadata.contextId)
                || !SettingsCanonical.isOpaque(metadata.saveOwnerId) || !SettingsCanonical.isOpaque(metadata.authorityEpoch)
                || !SettingsCanonical.isDigest(metadata.originNamespaceDigest) || !SettingsCanonical.isValidSlot(metadata.slot)
                || (metadata.writeAdmission != "allowed" && metadata.writeAdmission != "blocked_by_operation"
                    && metadata.writeAdmission != "blocked_by_metadata" && metadata.writeAdmission != "blocked_by_context")) return false;
        _settingsBootstrap = org.flashNight.gesh.object.PersistedSnapshot.cloneData(metadata);
        _settingsContextBootstraps = {};
        _settingsContextBootstraps["slot." + metadata.slot] = _settingsBootstrap;
        _settingsLegacyReadOnly = false;
        return true;
    }
    public function settingsLegacyReadOnly():Boolean { return _settingsLegacyReadOnly; }
    public static function registerSettingsDestination(metadata:Object, slot:String):Boolean {
        if (_settingsLegacyReadOnly || _settingsBootstrap == null) return false;
        if (!SettingsCanonical.supportsLiveMetadata(metadata) || !SettingsCanonical.isValidSlot(slot)
                || metadata.slot !== slot || metadata.writeAdmission != "allowed"
                || !SettingsCanonical.isDigest(metadata.originNamespaceDigest)
                || metadata.originNamespaceDigest !== _settingsBootstrap.originNamespaceDigest
                || !SettingsCanonical.isOpaque(metadata.contextId) || !SettingsCanonical.isOpaque(metadata.saveOwnerId)
                || !SettingsCanonical.isOpaque(metadata.authorityEpoch)) return false;
        _settingsContextBootstraps["slot." + slot] = org.flashNight.gesh.object.PersistedSnapshot.cloneData(metadata);
        return true;
    }
    public function settingsProtocolV2():Boolean { return !_settingsLegacyReadOnly && _settingsBootstrap != null
        && _settingsBootstrap.protocol === SettingsCanonicalSchema.PROTOCOL; }
    private function settingsAuthorityCurrent():Boolean {
        return _settingsAuthority == null || (_settingsAuthority.sameOwner(_root.存档系统, String(_root.savePath))
            && _settingsAuthority.contextId() === _settingsBootstrap.contextId
            && _settingsAuthority.ownerId() === _settingsBootstrap.saveOwnerId
            && _settingsAuthority.originDigest() === _settingsBootstrap.originNamespaceDigest
            && _settingsAuthorityNamespace === _settingsBootstrap.saveOwnerId + "|" + _settingsBootstrap.authorityEpoch);
    }
    public function settingsWriteAllowed():Boolean {
        if (!settingsProtocolV2()) return false;
        if (_settingsBootstrap.slot !== String(_root.savePath) || _settingsBootstrap.writeAdmission != "allowed") return false;
        if (!settingsAuthorityCurrent()) return false;
        return _settingsAuthority == null || _settingsAuthority.writeAdmission() == "allowed";
    }
    public function getSettingsAuthority():SettingsAuthority {
        if (!settingsProtocolV2() || _settingsBootstrap.slot !== String(_root.savePath)
                || _root.存档系统 == undefined || !settingsAuthorityCurrent()) return null;
        if (_settingsAuthority == null) {
            // Host starts a fresh VM namespace at .1 for each admitted owner.
            // Keep generations monotonic only while that exact namespace survives.
            var namespace:String = _settingsBootstrap.saveOwnerId + "|" + _settingsBootstrap.authorityEpoch;
            if (_settingsAuthorityNamespace !== namespace) {
                _settingsAuthorityNamespace = namespace;
                _settingsContextGeneration = 0;
            }
            _settingsContextGeneration++;
            _settingsAuthority = new SettingsAuthority(_settingsBootstrap, _root.存档系统,
                String(_root.savePath), _settingsBootstrap.authorityEpoch + "." + _settingsContextGeneration);
        }
        return _settingsAuthority;
    }
    public function captureSettingsAuthority():Boolean {
        var authority:SettingsAuthority = getSettingsAuthority();
        var captured:Boolean = authority != null && authority.sameOwner(_root.存档系统, String(_root.savePath))
            && authority.capture(ReadRuntimeSettingsRaw(), _root.键值设定);
        if (captured && _runtimeSaveLoaded) {
            authority.installRecovery(_runtimeSaveSource);
        }
        return captured;
    }
    public function canBeginSettingsWrite():Boolean {
        return _active == null && _transfer == null && _rewardCandidate == null && _root.__characterExitSeal == null && storeReady()
            && _store.rev > 0 && PlayerAssetTransaction.current() == null;
    }

    // 每个角色只有一笔提交。_pending 是尚未采样的普通请求，_active 持有不可变报文。
    private var _store:Object;
    private var _active:Object;
    private var _pending:Object;
    private var _reconnect:Boolean = false;
    private var _linkEpoch:Number = 0;
    private var _openExchange:Object;
    private var _reopenAt:Number = 0;
    private var _requestSerial:Number = 0;
    private var _lastProof:Object;
    private var _transfer:Object;
    private var _lastReward:Object;
    private var _rewardCandidate:Object;
    private var _busyCount:Number = 0;
    private var _queryCount:Number = 0;

    public function bindStore(value:Object, slot:String):Boolean {
        if (_active != null || _rewardCandidate != null || !ArchiveCommitWire.validBinding(value,slot)) return false;
        if (_exitPrompt != null) releaseExitPrompt(_exitPrompt.operationId);
        _store = {slot:slot, saveId:value.saveId, rev:value.rev, grant:value.grant};
        _bootstrapSnapshot = null;
        _runtimeSaveLoaded = false;
        _root._saveRestoreError = false;
        _lastProof = null;
        _lastReward = null;
        _pending = null;
        _openExchange = null;
        _reconnect = false;
        _dirtyGeneration++;
        return true;
    }

    /** 对业务只暴露身份和进度，绝不把 grant 或可变候选交给 UI。 */
    public function saveStatus():Object {
        return {slot:_store.slot, saveId:_store.saveId, rev:_store.rev, phase:_active == null
            ? (_transfer != null ? "transfer" : _reconnect ? "reconnecting" : "idle") : _active.phase, dirty:hasPendingChanges(),
            pendingRequest:_pending != null, busy:_busyCount, queries:_queryCount};
    }

    public function hasProtectedCommit():Boolean {
        return _exitHold != null || _transfer != null || _rewardCandidate.cancelling === true
            || (_active != null && _active.protectedWrite === true);
    }

    private function adoptedStore():Boolean {
        var t:Object = _transfer;
        return t != null && t.adopted === true && t.admission != null && _store != null
            && _store.slot === _root.savePath && t.admission.slot === _store.slot
            && t.admission.saveId === _store.saveId;
    }

    /** 只允许原角色清场和已接管角色的入口初始化。两段都要在下一次完整捕获之前。 */
    public function assetWritesBlocked():Boolean {
        if (!hasProtectedCommit()) return false;
        if (_active != null || _transfer == null || _exitHold != null || _rewardCandidate != null) return true;
        if (_transfer.preparing === true)
            return _store.slot !== _root.savePath || _store.slot !== _transfer.slot || _store.saveId !== _transfer.saveId;
        return !adoptedStore();
    }

    /** 面板首写前复验。查询和预览不占写权，切槽期间只允许内部交接。 */
    public function canAcceptAssetCommand(owner:Object):Boolean {
        return owner != null && owner === _root.存档系统 && _root.__characterExitSeal == null
            && !hasProtectedCommit() && !hasRewardCommitPending() && settingsWriteAllowed();
    }

    public function canBeginCheckpoint():Boolean {
        return _active == null && _transfer == null && _rewardCandidate == null && _root.__characterExitSeal == null && storeReady()
            && (_settingsAuthority == null || !_settingsAuthority.requiresSave())
            && PlayerAssetTransaction.current() == null;
    }

    private function storeReady():Boolean {
        return _store != null && _store.slot === _root.savePath && !_reconnect && _exitHold == null
            && _root._saveRestoreError !== true && (_store.rev == 0 || _runtimeSaveLoaded)
            && _root.存档系统 != null && _root.允许存档 === true && settingsWriteAllowed()
            && ServerManager.getInstance().isSocketConnected === true
            && canWriteCurrentRootState();
    }

    private function sameBinding(a:Object):Boolean {
        return a != null && a.binding === _store && a.owner === _root.存档系统
            && a.slot === _root.savePath && a.saveId === _store.saveId;
    }

    public function requestSave(reason:String, immediate:Boolean):Void {
        if (!isRegisteredSaveReason(reason)) return;
        if (_pending == null) _pending = {};
        _pending.reason = reason;
        _pending.at = getTimer();
        if (immediate === true) {
            _pending.immediate = true;
            dispatchPending();
        }
    }

    private function dispatchPending():Void {
        var batch:Object = _pending;
        if (batch == null || _active != null || _transfer != null || _rewardCandidate != null
                || _store == null || _store.rev == 0 || PlayerAssetTransaction.current() != null) return;
        if (batch.immediate !== true && !elapsed(batch.at,DEBOUNCE_MS)) return;
        checkpoint(batch.reason, {kind:batch.immediate === true ? "manual" : "background"});
    }

    /**
     * 仅 "pending" 表示接手。其他返回值均为受理前拒绝，不产生异步回调。
     * settle 只收敛本领域，返回 false 保留占用。done 在释放后通知一次，不得回滚。
     */
    public function checkpoint(reason:String, options:Object):String {
        if (options == null) options = {kind:"manual"};
        return beginCheckpoint(reason, options, null);
    }

    private function beginCheckpoint(reason:String, options:Object, reward:Object):String {
        var kind:String = options.kind;
        if (!isRegisteredSaveReason(reason) || (kind == "transition" && !isTransitionReasonAllowed(reason))
                || !(kind == "background" || kind == "manual" || kind == "transition" || kind == "asset"
                    || kind == "reward" || kind == "create" || kind == "settings")
                || (reward == null && kind == "reward")
                || (reward != null && kind != "reward" && kind != "transition")) return "invalid";
        if (_root.__characterExitSeal != null && !(kind == "transition" && reason == "safe_exit"
                && options.operationId === _root.__characterExitSeal.id)) return "busy";
        if (_active != null || (_rewardCandidate != null && _rewardCandidate !== reward)
                || (_transfer != null && !(reason == "bookshelf.switch" && (kind == "transition" || kind == "create")
                    && adoptedStore()))
                || !PlayerAssetTransaction.canCapture(options.transaction)) {
            _busyCount++;
            return "busy";
        }
        if (!storeReady() || (_store.rev == 0) != (kind == "create")) return "unavailable";
        if (kind != "settings" && _settingsAuthority != null && _settingsAuthority.requiresSave()) return "busy";
        if (kind == "settings" && (typeof options.patch != "string" || options.patch.length == 0)) return "invalid";
        if (options.transaction != null && typeof options.settle != "function" && reward == null) return "invalid";
        var serial:Number = ++_requestSerial;
        // 不把当前写凭据拼进存盘中的明文回执。
        var commitId:String = _store.saveId + "." + _store.rev + "." + getTimer() + "." + serial;
        var a:Object = {serial:serial, linkEpoch:_linkEpoch, binding:_store, slot:_store.slot, saveId:_store.saveId, grant:_store.grant,
            baseRev:_store.rev, commitId:commitId, operationId:options.operationId == undefined ? commitId : String(options.operationId),
            attempt:options.attempt == undefined ? 1 : options.attempt, kind:kind, reason:reason,
            patch:kind == "settings" ? options.patch : "", owner:_root.存档系统, role:String(_root.角色名),
            context:options.context, settle:options.settle, done:options.done, reward:reward,
            protectedWrite:kind != "background" && kind != "manual", phase:"capturing",
            rawConfirmed:false, batch:_pending, transaction:options.transaction};
        if (!ArchiveCommitWire.validOperation(a.operationId)
                || !(a.attempt >= 1 && a.attempt <= 9007199254740991 && Math.floor(a.attempt) === a.attempt))
            return "invalid";
        // 第一处可能重入的行为之前登记等待者并摘下旧批次。后续修改/请求只属于下一批。
        _active = a;
        _pending = null;
        if (a.transaction != null && !PlayerAssetTransaction.parkForDurable(a.transaction)) {
            _active = null; _pending = a.batch;
            return "busy";
        }
        try {
            if (a.protectedWrite) org.flashNight.arki.pause.PauseManager.setRewardCommitPending(true);
            if (kind == "transition" && reason == "safe_exit") {
                a.exitClock = WeatherSystem.getInstance();
                a.exitClock.setExitClockHold(true);
                if (a.attempt === 1 && options.pauseForExit === true) {
                    // The protected commit already pauses combat. Add a separate
                    // claim before that protection ends, never on a late callback.
                    a.pauseForExit = true;
                    var leaseId:String = org.flashNight.arki.pause.PauseManager.lease(true,"safe_exit_prompt");
                    if (leaseId == null) throw new Error("exit_pause_unavailable");
                    _exitPrompt = {operationId:a.operationId, commitId:a.commitId, leaseId:leaseId,
                        binding:_store, owner:a.owner, slot:a.slot, saveId:a.saveId, linkEpoch:a.linkEpoch,
                        at:getTimer(), ready:false};
                }
            }
            FrameBroadcaster.pushUiState("sv:1");
            freezeAttempt(a);
        } catch (captureError) {
            // 尚未交给传输。写失败不能触发业务重放。
            a.error = String(captureError);
            a.result = "not_committed";
            a.phase = "settling";
            return "pending";
        }
        sendExchange(a, false);
        return "pending";
    }

    private function freezeAttempt(a:Object):Void {
        a.generation = _dirtyGeneration;
        if (!sameBinding(a) || !captureSettingsAuthority()) throw new Error("settings_unavailable");
        a.keyGeneration = KeyManager.keyMigrationGeneration();
        var projection:Object = _settingsAuthority.projection();
        var receipt:Object = _settingsAuthority.freezeReceipt(projection);
        a.settings = {authority:_settingsAuthority, projection:projection, receipt:receipt};
        var snapshot:Object = buildSnapshot(projection, receipt);
        SaveSnapshotSchema.normalizeMaps(snapshot);
        if (!validateMydata(snapshot) || !validateItemsForWrite(snapshot))
            throw new Error("invalid_snapshot");
        a.data = ArchiveCommitWire.encodeSnapshot(snapshot);
        if (a.data == null || a.data.charAt(0) != "{") throw new Error("save_encoding_failed");
        if (!settingsWriteAllowed() || !sameBinding(a) || !sameCapture(a)
                || PlayerAssetTransaction.current() != null) throw new Error("capture_changed");
        // 退出证明和已提交读者需要独立的全量镜像。写入与查询均只使用不可变原文。
        a.image = snapshot;
    }

    private static function receiveExchange(exchange:Object):Function {
        return function(response:Object):Void {
            if (exchange.complete === true) return;
            exchange.complete = true;
            exchange.reply = response;
            // 只有本地编码及明确的交付前失败能作否定结论。异步返回的同名错误没有这个权限。
            if (exchange.sending === true && response.success === false &&
                    (response.error === "stringify failed" || response.error === "socket not connected"
                        || response.error === "send failed")) exchange.notSent = true;
        };
    }

    private function dispatch(exchange:Object, payload:Object):Void {
        exchange.epoch = _linkEpoch;
        exchange.sending = true;
        try {
            ServerManager.getInstance().sendTaskWithCallback("archive", payload, null,
                receiveExchange(exchange), 8000, payload.op != "open");
        } catch (transportError) {
            // send 已可能进入 XMLSocket；只允许核对，不允许重新发写。
            if (exchange.complete !== true) { exchange.complete = true; exchange.reply = null; }
        } finally { exchange.sending = false; }
    }

    private function sendExchange(a:Object, query:Boolean):Void {
        if (query) _queryCount++;
        a.phase = query ? "checking" : "in_flight";
        var exchange:Object = {query:query};
        a.exchange = exchange;
        dispatch(exchange, ArchiveCommitWire.payload(query ? "query" : "commit", a));
    }

    /** 由连接常驻帧驱动。即使关窗、暂停或同一栈内 send 失败，也不在发送栈中结清。 */
    public static function pump():Void {
        if (_instance == null || _instance._store == null) return;
        try { _instance.onSaveFrame(); }
        catch (frameError) { trace("[SaveManager] completion held: " + frameError); }
    }
    public static function disconnected():Void {
        if (_instance == null || _instance._store == null) return;
        if (_instance._exitPrompt != null) _instance.releaseExitPrompt(_instance._exitPrompt.operationId);
        _instance._linkEpoch++;
        _instance._reconnect = true;
        _instance._openExchange = null;
        _instance._reopenAt = 0;
    }

    private function onSaveFrame():Void {
        if (_exitPrompt != null && !promptLive()) releaseExitPrompt(_exitPrompt.operationId);
        if (_exitHold != null && (_reconnect || elapsed(_exitAt,EXIT_HOLD_MS))) releaseExitHold();
        var a:Object = _active;
        if (a == null) {
            if (_transfer != null) { advanceTransfer(_transfer); return; }
            if (_rewardCandidate != null) {
                if (_rewardCandidate.cancelling === true) cancelRewardCommit(_rewardCandidate.operationId);
                return;
            }
            if (_reconnect) { reopen(); return; }
            dispatchPending();
            return;
        }
        if (!sameBinding(a) || a.finishing === true) return;
        if (a.phase == "unknown") {
            if (ServerManager.getInstance().isSocketConnected && elapsed(a.checkedAt, 1000)) sendExchange(a, true);
            return;
        }
        var exchange:Object = a.exchange;
        if (exchange != null && exchange.complete === true) {
            var reply:Object = exchange.reply;
            a.exchange = null;
            var result:String = exchange.notSent === true && exchange.query !== true
                ? "not_committed" : ArchiveCommitWire.outcome(a,reply);
            if (result == "unknown") {
                a.phase = "unknown"; a.checkedAt = getTimer();
                // 只查询原文。任何其他操作都不能替换正在核对的凭据。
                return;
            }
            // 原始结果先锁存。后续投影/观察者异常都不能将成功改判为失败。
            a.result = result;
            a.rawConfirmed = result == "confirmed";
            a.phase = "settling";
            a.error = reply.error;
            if (a.rawConfirmed) {
                _store.rev = reply.rev;
                a.digest = reply.digest;
                }
            if (!exchange.notSent) {
                _store.grant = reply.grant;
                _reconnect = exchange.epoch !== _linkEpoch || !ServerManager.getInstance().isSocketConnected;
            }
        }
        if (a.phase == "settling") finishAttempt(a);
    }

    private static function elapsed(at:Number, delay:Number):Boolean {
        var delta:Number = getTimer() - at;
        return delta < 0 || delta >= delay;
    }

    private function reopen():Void {
        if (!ServerManager.getInstance().isSocketConnected || (_reopenAt != 0 && !elapsed(_reopenAt,1000))) return;
        if (_openExchange == null) {
            _openExchange = {};
            dispatch(_openExchange, {op:"open", slot:_store.slot, saveId:_store.saveId, rev:_store.rev, grant:_store.grant});
            return;
        }
        if (_openExchange.complete !== true) return;
        var reply:Object = _openExchange.reply;
        _openExchange = null;
        _reopenAt = getTimer();
        if (reply.task !== "archive" || reply.success !== true || reply.status !== "ready"
                || !ArchiveCommitWire.validBinding(reply,_store.slot)
                || reply.saveId !== _store.saveId || reply.rev !== _store.rev
                || reply.grant === _store.grant) return;
        _store.grant = reply.grant;
        _reconnect = false;
    }

    /**
     * 一次已确认的来源提交只能发起一次换槽。凭据留在这里，场景与 Web 只见业务数据。
     * 等待覆盖、传输、目标首存时不派发后台保存。断线仅重问同一张换槽票据。
     */
    public function reserveTransfer(kind:String, target:String, proof:Object):Boolean {
        var a:Object = _lastProof;
        if (_transfer != null || _active != null || _rewardCandidate != null || a == null || proof == null
                || !a.rawConfirmed || a.linkEpoch !== _linkEpoch || _reconnect
                || (a.reason != "bookshelf.prepare" && (a.kind != "transition" || a.reason != "bookshelf.switch"))
                || !sameBinding(a) || a.operationId !== proof.operationId || a.commitId !== proof.commitId
                || _store.rev !== proof.rev || target == "" || a.reserved === true) return false;
        // The pre-fade reservation only holds off ordinary writes during cleanup.
        // Only a final source checkpoint can issue a transfer, and it must still
        // cover the source. A save request with an identical image is harmless.
        var preparing:Boolean = a.reason === "bookshelf.prepare";
        if (!preparing && (!sameCapture(a) || hasPendingChanges()
            || (proof.covered !== true && compareImage(proof,true) != "same"))) return false;
        a.reserved = true;
        _transfer = {preparing:preparing, kind:kind, slot:_store.slot, target:target, grant:_store.grant, operationId:a.operationId,
            saveId:_store.saveId, rev:_store.rev};
        return true;
    }

    public function transfer(rollback:Boolean, context:Object, done:Function):Boolean {
        var t:Object = _transfer;
        if (t == null || t.preparing || _active != null || t.payload != null || typeof done != "function"
                || rollback !== (t.admission != null)) return false;
        if (!rollback && (!sameBinding(_lastProof) || !sameCapture(_lastProof) || hasPendingChanges()
            || _lastProof.operationId !== t.operationId || _lastProof.linkEpoch !== _linkEpoch)) return false;
        t.payload = {op:rollback ? "rollback" : "transfer", kind:t.kind, slot:t.slot,
            target:t.target, operationId:t.operationId, grant:t.grant};
        t.adopted = false;
        t.context = context;
        t.done = done;
        t.exchange = null;
        t.retryAt = null;
        advanceTransfer(t);
        return true;
    }

    private function advanceTransfer(t:Object):Void {
        if (t.payload == null) return;
        var exchange:Object = t.exchange;
        if (exchange == null) {
            if (!ServerManager.getInstance().isSocketConnected
                    || (t.retryAt != null && !elapsed(t.retryAt,1000))) return;
            t.exchange = {};
            dispatch(t.exchange,t.payload);
            return;
        }
        if (exchange.complete !== true) return;
        t.exchange = null;
        t.retryAt = getTimer();
        var reply:Object = exchange.reply;
        if (exchange.epoch !== _linkEpoch || !ServerManager.getInstance().isSocketConnected
                || !ArchiveCommitWire.transferReply(t,reply)) return;
        var context:Object = t.context;
        var done:Function = t.done;
        t.payload = null; t.done = null; t.context = null;
        _reconnect = false;
        if (reply.status == "not_committed") {
            _store.grant = reply.grant;
            _transfer = null;
        } else t.admission = reply;
        var snapshot:Object;
        if (typeof reply.data == "string") {
            try { snapshot = _jsonParser.parse(reply.data); }
            catch (decodeError) { snapshot = null; }
            delete reply.data;
        }
        done.call(context,reply.status,snapshot,context);
    }

    public function endTransfer():Void {
        if (_transfer != null && _transfer.payload == null && _active == null) _transfer = null;
    }

    private function finishAttempt(a:Object):Void {
        if (a !== _active || !sameBinding(a) || a.finishing === true || PlayerAssetTransaction.current() != null) return;
        var exitLease:String = null;
        a.finishing = true;
        try {
            if (a.rawConfirmed && a.localApplied !== true) {
                if (a.settings != null) a.settings.authority.confirmPacked(a.settings.projection, a.settings.receipt);
                settleConfirmedSave(a);
                a.localApplied = true;
            }
            if (a.domainSettled !== true) {
                if (a.reward != null) {
                    if (!resolveRewardDomain(a.reward,a.rawConfirmed)) return;
                } else if (typeof a.settle == "function" && a.settle.call(a.context,a.result,a.context) === false) return;
                a.domainSettled = true;
            }
            if (a !== _active || !sameBinding(a)) return;
            if (a.rawConfirmed) {
                _lastProof = a;
                if (a.projected !== true) {
                    a.projected = true;
                    if (a.kind == "create") {
                        try { markRuntimeSaveLoaded("json"); }
                        catch (reportError) { trace("[SaveManager] role status notification failed: " + reportError); }
                    }
                    try { _root.mydata = org.flashNight.gesh.object.PersistedSnapshot.cloneData(a.image); }
                    catch (watchError) { trace("[SaveManager] projection failed: " + watchError); markDirty(); }
                }
            } else {
                // 请求本身失败时留脏并向玩家提示，不自动改报文重写。被领域操作暂借的请求仍须履行。
                if (a.batch != null && a.protectedWrite) {
                    if (_pending == null) _pending = a.batch;
                    else if (a.batch.immediate === true) _pending.immediate = true;
                }
                if (!a.protectedWrite && a.error == "Error: capture_changed" && _pending == null)
                    requestSave(a.reason);
            }
            if (a !== _active || !sameBinding(a)) return;
            var proof:Object = {slot:a.slot, saveId:a.saveId, rev:_store.rev, serial:a.serial, commitId:a.commitId,
                operationId:a.operationId, attempt:a.attempt, digest:a.digest, error:a.error, replyLive:a.linkEpoch === _linkEpoch && !_reconnect,
                covered:a.rawConfirmed && sameCapture(a) && _pending == null && !hasPendingChanges()};
            var done:Function = a.done;
            var context:Object = a.context;
            a.context = null; a.settle = null; a.done = null; a.reward = null; a.transaction = null;
            a.data = null; a.patch = null; a.batch = null; a.grant = null;
            // Without the opt-in the original two-gesture clock behaviour is unchanged.
            if (a.exitClock != null) {
                proof.pauseForExit = a.pauseForExit === true;
                proof.exitCancelled = a.exitCancelled === true;
                a.exitClock.setExitClockHold(_exitPrompt != null || _exitHold != null);
                a.exitClock = null;
                // 仅补写成功时接住暂停，防止释放写锁与最后核对之间重新累计竞速毫秒。
                if (a.attempt === 2 && !proof.exitCancelled && a.rawConfirmed && proof.replyLive)
                    exitLease = org.flashNight.arki.pause.PauseManager.lease(true,"safe_exit");
            }
            _active = null;
        } finally { a.finishing = false; }
        try { if (a.protectedWrite) org.flashNight.arki.pause.PauseManager.setRewardCommitPending(false); } catch (pauseError) {}
        try { FrameBroadcaster.pushUiState(a.rawConfirmed ? "sv:2" : "sv:3"); } catch (noticeError) {}
        try {
            if (a.rawConfirmed && typeof _root.agent.推送绑定刷新 == "function") _root.agent.推送绑定刷新();
        } catch (agentNoticeError) {}
        try { if (typeof done == "function") done.call(context,a.result,proof,context); }
        catch (doneError) { trace("[SaveManager] observer failed after " + a.result + ": " + doneError); }
        finally { if (exitLease != null) org.flashNight.arki.pause.PauseManager.releaseLease(exitLease); }
    }

    // The Host allows 15 s for either step, measured before dispatch. Start
    // this guard once at check receipt. A clock refresh never renews it.
    private static var EXIT_HOLD_MS:Number = 16000;
    // Host waits at most 15 s for save, then at most 25 s for the second
    // gesture. This independent watchdog runs even while the world is paused.
    private static var EXIT_PROMPT_MS:Number = 30000;
    private var _exitPrompt:Object;
    private var _exitHoldOperation:String;
    private var _exitHold:String;
    private var _exitAt:Number;

    private function promptLive():Boolean {
        var p:Object = _exitPrompt;
        return p != null && !_reconnect && p.linkEpoch === _linkEpoch && sameBinding(p)
            && !elapsed(p.at, p.ready ? EXIT_PROMPT_MS : EXIT_HOLD_MS);
    }

    private function releaseExitPrompt(op:String):Void {
        var p:Object = _exitPrompt;
        if (p == null || p.operationId !== op) return;
        _exitPrompt = null;
        // Never release a pending/unknown write or the final proof's own clock.
        try {
            if (_exitHold == null && (_active == null || _active.exitClock == null))
                WeatherSystem.getInstance().setExitClockHold(false);
        } finally {
            org.flashNight.arki.pause.PauseManager.releaseLease(p.leaseId);
        }
    }

    private function releaseExitHold():Void {
        if (_exitHold == null) return;
        var lease:String = _exitHold;
        WeatherSystem.getInstance().setExitClockHold(_exitPrompt != null || (_active != null && _active.exitClock != null));
        _exitHold = null;
        _exitHoldOperation = null;
        org.flashNight.arki.pause.PauseManager.releaseLease(lease);
    }

    private function exitReady():Boolean {
        return settingsWriteAllowed() && !hasRewardCommitPending() && _root.__characterExitSeal == null
            && !org.flashNight.arki.ui.GymTrainingPanelService.hasUnconfirmedGrowth()
            && !org.flashNight.arki.item.LootContainerService.hasStageSettlementPending()
            && !org.flashNight.arki.item.LootContainerService.hasPendingTransportDetach()
            && !org.flashNight.arki.task.TaskUtil.hasPendingAutoAccept();
    }

    private function sendExitProof(operation:String, phase:String, proof:Object):Boolean {
        var payload:Object = {task:"safe_exit_response", phase:phase, operationId:operation, covered:proof != null};
        if (proof != null) {
            payload.commitId=proof.commitId; payload.saveId=proof.saveId; payload.rev=proof.rev;
            if (phase == "save" && proof.pauseForExit === true) payload.pausedForExit = true;
        }
        return _root.server.sendSocketMessage(_jsonParser.stringify(payload)) === true;
    }

    private function savedForExit(status:String, proof:Object, context:Object):Void {
        if (!proof.replyLive || proof.exitCancelled === true) {
            releaseExitPrompt(proof.operationId);
            return;
        }
        var covered:Boolean=false;
        // Attempt 2 checks the whole image exactly once, after acquiring the pause.
        try { covered = status == "confirmed" && exitReady() && (proof.attempt === 2 || coversCurrent(proof)); }
        catch (readError) {}
        if (proof.attempt === 2) {
            if (covered && holdForExit(proof) == "sent") return;
            sendExitProof(proof.operationId,"check",null);
        } else if (proof.pauseForExit === true) {
            var sent:Boolean = false;
            try {
                if (covered && promptLive() && _exitPrompt.operationId === proof.operationId
                        && _exitPrompt.commitId === proof.commitId) {
                    _exitPrompt.at = getTimer();
                    _exitPrompt.ready = true;
                    sent = sendExitProof(proof.operationId, "save", proof);
                } else sendExitProof(proof.operationId, "save", null);
            } finally {
                if (!sent) releaseExitPrompt(proof.operationId);
            }
        } else sendExitProof(proof.operationId, "save", covered ? proof : null);
    }

    private function holdForExit(proof:Object):String {
        if (_active != null || _exitHold != null || elapsed(_exitAt,EXIT_HOLD_MS)) return "changed";
        var difference:String = "changed";
        try {
            _exitHold = org.flashNight.arki.pause.PauseManager.lease(true,"safe_exit");
            if (_exitHold != null) {
                _exitHoldOperation = proof.operationId;
                WeatherSystem.getInstance().setExitClockHold(true);
                difference = compareImage(proof,false);
                if (difference == "same" && !elapsed(_exitAt,EXIT_HOLD_MS)
                        && sendExitProof(proof.operationId,"check",proof)) return "sent";
            }
        } catch (checkError) {}
        releaseExitHold();
        return difference == "clock" ? "clock" : "changed";
    }

    public function safeExit(params:Object):Void {
        if (typeof params.operationId != "string" || params.operationId.length != 32) return;
        var op:String=params.operationId;
        if (params.phase == "cancel") {
            // Withdraw exit permission only. A pending write, including a clock-only
            // successor, must still settle or be queried using its original ID.
            if (_active != null && _active.reason == "safe_exit" && _active.operationId === op)
                _active.exitCancelled = true;
            releaseExitPrompt(op);
            if (_exitHoldOperation === op) releaseExitHold();
            return;
        }
        if (params.phase == "save") {
            if (_exitPrompt != null && !promptLive()) releaseExitPrompt(_exitPrompt.operationId);
            if (_exitPrompt != null && _exitPrompt.operationId === op) return;
            if (_exitPrompt == null && exitReady() && canBeginCheckpoint()) {
                _root.仓库标志=0;
                _root.存盘标志=0;
                if (checkpoint("safe_exit", {kind:"transition",operationId:op,attempt:1,
                        pauseForExit:params.pauseForExit === true,context:this,done:savedForExit}) == "pending") return;
            }
        } else if (params.phase == "check") {
            var a:Object=_lastProof;
            var needsPrompt:Boolean = params.pauseForExit === true || (a != null && a.pauseForExit === true);
            if (a != null && a.attempt === 1 && a.exitCancelled !== true && a.operationId === op
                    && a.commitId === params.commitId && a.linkEpoch === _linkEpoch
                    && (!needsPrompt || (promptLive() && _exitPrompt.ready && _exitPrompt.operationId === op
                        && _exitPrompt.commitId === a.commitId))
                    && a.reason == "safe_exit" && exitReady() && canBeginCheckpoint()) {
                _exitAt = getTimer();
                var proof:Object={operationId:op,commitId:a.commitId,saveId:a.saveId,rev:a.baseRev+1};
                var outcome:String = holdForExit(proof);
                if (outcome == "sent") {
                    // The final proof now owns its own claim, with no unpaused frame.
                    releaseExitPrompt(op);
                    return;
                }
                // 仅计时推进时可在同一退出操作下补交一次完整快照。
                if (outcome == "clock" && a === _lastProof && a.attempt === 1
                        && !elapsed(_exitAt,EXIT_HOLD_MS) && sameCapture(a) && !hasPendingChanges()
                        && _pending == null && exitReady() && canBeginCheckpoint()
                        && checkpoint("safe_exit",{kind:"transition",operationId:op,
                            attempt:2,context:this,done:savedForExit}) == "pending") {
                    releaseExitPrompt(op);
                    return;
                }
            }
            releaseExitPrompt(op);
        } else return;
        sendExitProof(op,params.phase,null);
    }

    /** 退出前再次检查整幅业务镜像，不能把“上次写过”充当今天的退出许可。 */
    public function coversCurrent(proof:Object):Boolean {
        return compareImage(proof,false) == "same";
    }

    private function compareImage(proof:Object, allowQueued:Boolean):String {
        var a:Object = _lastProof;
        if (proof == null || a == null || proof.commitId !== a.commitId || proof.rev !== _store.rev
                || !sameBinding(a) || !sameCapture(a) || hasPendingChanges() || _active != null
                || (_pending != null && allowQueued !== true) || _rewardCandidate != null || _reconnect) return "changed";
        var current:Object = packGameState();
        SaveSnapshotSchema.normalizeMaps(current);
        current.lastSaved = a.image.lastSaved;
        var before:Object = a.image.ext.dayNight;
        var after:Object = current.ext.dayNight;
        var clock:Boolean = before.v === 1 && after.v === 1 && typeof before.flowMinutes == "number"
            && typeof after.flowMinutes == "number" && before.flowMinutes !== after.flowMinutes;
        if (clock) after.flowMinutes = before.flowMinutes;
        if (a.image.ext.bookRun != null && BookRunClock.advancedSince(a.image.ext.bookRun, current.ext.bookRun)) {
            current.ext.bookRun.playTimeMs = a.image.ext.bookRun.playTimeMs;
            clock = true;
        }
        if (!org.flashNight.gesh.object.PersistedSnapshot.sameData(a.image,current)
                || !sameBinding(a) || !sameCapture(a) || _active != null || _reconnect || _rewardCandidate != null
                || (_pending != null && allowQueued !== true) || hasPendingChanges()) return "changed";
        return clock ? "clock" : "same";
    }

    // 奖励准入先于首笔资产写。领域持有可逆字段，SaveManager 只认原角色和原操作。
    public function hasRewardCommitPending():Boolean { return _rewardCandidate != null; }
    public function rewardCommitOperationId():String {
        return _rewardCandidate == null ? "" : String(_rewardCandidate.operationId);
    }

    public function beginRewardCommit(operationId:String, resolved:Function, scope:Object):Boolean {
        if (operationId == null || operationId.length == 0 || !canBeginCheckpoint()) return false;
        _rewardCandidate = {slot:_store.slot, binding:_store, owner:_root.存档系统, saveId:_store.saveId,
            operationId:operationId, linkEpoch:_linkEpoch, resolved:resolved, scope:scope};
        return true;
    }

    public function commitRewardCandidate(operationId:String, reason:String, transaction:Object,
                                          done:Function, context:Object):String {
        var c:Object = _rewardCandidate;
        if (c == null || c.operationId !== operationId || !sameBinding(c)) return "not_committed";
        if (c.cancelling === true || _active != null) return "pending";
        var kind:String = (reason == "bookshelf.switch" || reason == "stage.return_base") ? "transition" : "reward";
        var accepted:String = beginCheckpoint(reason, {kind:kind, operationId:operationId, transaction:transaction,
            done:done, context:context}, c);
        if (accepted == "pending") return "pending";
        return cancelRewardCommit(operationId,done,context) ? "not_committed" : "pending";
    }

    public function cancelRewardCommit(operationId:String, done:Function, context:Object):Boolean {
        var c:Object = _rewardCandidate;
        if (c == null || c.operationId !== operationId || _active != null || !sameBinding(c)) return false;
        c.cancelling = true;
        if (!resolveRewardDomain(c,false)) {
            // Only a deferred rollback returns pending to end(). An immediate
            // refusal is reported synchronously and never invokes its observer.
            if (typeof done == "function" && c.done == undefined) {
                c.done = done;
                c.context = context;
            }
            org.flashNight.arki.pause.PauseManager.setRewardCommitPending(true);
            return false;
        }
        org.flashNight.arki.pause.PauseManager.setRewardCommitPending(false);
        if (typeof c.done == "function") {
            var proof:Object = {slot:c.slot, saveId:c.saveId, rev:_store.rev, operationId:c.operationId,
                attempt:1, error:"not_sent", covered:false, replyLive:c.linkEpoch === _linkEpoch && !_reconnect};
            try { c.done.call(c.context,"not_committed",proof,c.context); }
            catch (notifyError) { trace("[RewardCommit] observer after local rollback: " + notifyError); }
        }
        return true;
    }

    private function resolveRewardDomain(c:Object, committed:Boolean):Boolean {
        if (c !== _rewardCandidate || c.finishing === true || !sameBinding(c)) return false;
        c.finishing = true;
        try {
            if (typeof c.resolved == "function" && c.resolved.call(c.scope,committed) === false) return false;
            if (c !== _rewardCandidate || !sameBinding(c)) return false;
            _lastReward = {operationId:c.operationId, status:committed ? "committed" : "not_committed"};
            _rewardCandidate = null;
            return true;
        } catch (restoreError) {
            trace("[RewardCommit] awaiting finalizer: " + restoreError);
            return false;
        } finally { c.finishing = false; }
    }

    /** 只能查询，不会重发写、发奖或重新执行后继任务。 */
    public function resolveRewardCommit(operationId:String):String {
        if (_rewardCandidate != null && _rewardCandidate.operationId === operationId) return "pending";
        return _lastReward != null && _lastReward.operationId === operationId ? _lastReward.status : "unknown";
    }

    private function canWriteCurrentRootState():Boolean {
        // The pending batch probes admission every frame. Keep the probe pure.
        return _root.斗兽标定禁存档 !== true && _root._agentCalibrationNoSave !== true
            && _root.角色名 != null && String(_root.角色名).length > 0
            && _root.等级 != undefined && !isNaN(Number(_root.等级));
    }

    private function markRuntimeSaveLoaded(source:String):Void {
        _runtimeSaveSource = source;
        _runtimeSaveLoaded = true;
        _root._saveRuntimeLoaded = true;
        _root._saveRuntimeLoadedAttemptId = _root._bootstrapAttemptId;
        publishRuntimeSaveStatus(true, source, undefined);
    }

    private function publishRuntimeSaveStatus(loaded:Boolean, source:String, reason:String):Void {
        var sm:ServerManager = ServerManager.getInstance();
        var payload:Object = {
            loaded: loaded,
            savePath: _root.savePath,
            attemptId: _root._bootstrapAttemptId,
            source: source,
            role: (_root.角色名 != undefined && _root.角色名 != null) ? String(_root.角色名) : "",
            level: _root.等级,
            reason: reason
        };
        if (sm.isSocketConnected) {
            sm.sendTaskToNode("agent_runtime_status", payload, null);
        }
        sm.sendServerMessage("[SaveManager.runtime] loaded=" + loaded + " source=" + source + " role=" + payload.role + " level=" + payload.level);
    }

    /** 两个时间轴均会触发 preload，同一握手只消费一次。没有本地 SOL 后备。 */
    public function preload():Void {
        if (_protocol2Consumed) return;
        if (_store == null || !settingsWriteAllowed() || _store.slot !== _root.savePath) {
            _root._bootstrapFailed = "save_binding_required"; return;
        }
        var decision:String = _root._launcherSaveDecision;
        var snapshot:Object = _root._launcherSnapshot;
        var source:String = _root._launcherSnapshotSource;
        delete _root._launcherSaveDecision;
        delete _root._launcherSnapshot;
        delete _root._launcherSnapshotSource;
        delete _root._launcherCorruptDetail;
        _protocol2Consumed = true;
        _runtimeSaveLoaded = false;
        _root._saveRuntimeLoaded = false;
        _root._saveRuntimeLoadedAttemptId = undefined;
        if (decision === "empty" && _store.rev === 0 && snapshot == null) return;
        if (decision !== "snapshot" || _store.rev == 0 || source !== "json" || snapshot == null
                || snapshot._store !== undefined || !validateMydata(snapshot)) {
            _root._saveRestoreError = true;
            _root._bootstrapFailed = "invalid_role_snapshot";
            return;
        }
        _bootstrapSnapshot = snapshot;
        _root.mydata = snapshot;
    }

    public function hasSaveData():Boolean {
        return _store != null && _store.slot === _root.savePath && _store.rev > 0
            && (_bootstrapSnapshot != null || _runtimeSaveLoaded);
    }

    public function loadAll():Boolean {
        if (_active != null || _rewardCandidate != null || _bootstrapSnapshot == null
                || _store == null || _store.slot !== _root.savePath || !settingsWriteAllowed()) return false;
        var snapshot:Object = _bootstrapSnapshot;
        _bootstrapSnapshot = undefined;
        if (!loadFromMydata(snapshot,"json")) {
            _root._saveRestoreError = true;
            return false;
        }
        runC4LateScanIfApplicable();
        return true;
    }

    public function isRecoveryPending():Boolean {
        return _reconnect || (_active != null && (_active.phase == "checking" || _active.phase == "unknown"));
    }

    public function isRepairPending():Boolean { return _root._saveRestoreError === true; }

    private function resetPerCharacterMemory():Void {
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(this,String(_root.savePath),_root._saveExt);
        org.flashNight.arki.task.TaskUtil.resetAutoAcceptPending();
        _pending = null;
        _dirtyGeneration++;

        // 特殊操作单位只是旧调试入口；换角色时不得泄漏到下一份角色上下文。
        _root.特殊操作单位 = "";

        // 技能、快捷栏与称号。
        // 不委托时间轴回调：Web 路径的 reset 必须自身建立完整 80 槽默认，
        // 也避免外部初始化器被旧状态、加载顺序或测试替身影响。
        _root.主角技能表 = new Array(80);
        for (var skillIndex:Number = 0; skillIndex < 80; skillIndex++) {
            _root.主角技能表[skillIndex] = ["", 0, false, "", true];
        }
        _root.主角被动技能 = {};
        for (var quickSkillIndex:Number = 1; quickSkillIndex <= 12;
                quickSkillIndex++) {
            _root["快捷技能栏" + quickSkillIndex] = "";
        }
        _root.快捷物品栏4 = "";
        _root.玩家称号 = "";

        // frame 91 与角色重置共用容器和同伴的初始化。
        _root.物品栏 = initInventory();
        _root.收集品栏 = initCollection();
        _root.同伴数据 = [];
        _root.同伴数 = 0;
        _root.佣兵是否出战信息 = [0, 0, 0, 0, 0];
        _root.killStats = { total:0, byType:{} };
        rebindKillStatsExtensions();

        // 其余现役 per-character 存档领域。
        _root.宠物信息 = [[], [], [], [], []];
        _root.宠物领养限制 = 5;
        _root.tasks_to_do = [];
        _root.tasks_finished = {};
        _root.task_chains_progress = {};
        _root.主线任务进度 = 0;
        if (_root.基建系统 == undefined) _root.基建系统 = {};
        _root.基建系统.infrastructure = {};
        _root.商城已购买物品 = [];
        _root.商城购物车 = [];
        _root.easterEgg = undefined;
        var initialDrugFeature:Object = DrugSlotAffinityService.normalizeSavedFeature(
            null, {}, persistedDrugKeyValidator()).feature;
        _root._saveExt = {drugLoadout:initialDrugFeature};
        org.flashNight.arki.ui.MeridianPanelService.resetContext();
        RewardInboxService.resetSession();
        _root.虚拟币 = 0;
        _root.全局健身HP加成 = 0;
        _root.全局健身MP加成 = 0;
        _root.全局健身空攻加成 = 0;
        _root.全局健身内力加成 = 0;
        _root.全局健身防御加成 = 0;
        ItemObtainIndex.getInstance().clearDynamicDiscoveries();
        DrugInputService.resetSession();
        _settingsMigrationPending = false;
        _drugLoadoutMigrationPending = false;
        _drugLoadoutSchemaRejected = false;
        _rewardInboxMigrationPending = false;
        _rewardInboxSchemaRejected = false;
        _drugLoadoutMigrationSlot = String(_root.savePath);
        KeyManager.clearPendingKeySettingsMigration();

        // 仅清理角色内存。
        _root.mydata = undefined;
        if (_root.playerData == undefined) _root.playerData = [];
        _root.playerData[0] = undefined;
        _runtimeSaveLoaded = false;
        _root._saveRuntimeLoaded = false;
        _root._saveRuntimeLoadedAttemptId = undefined;
        _root.存盘标志 = 0;

        // 调用方完成全量新角色初始化后才重新开放存盘。
        _root.允许存档 = false;
        _dirtyMark = false;
        if (_root.存档系统 != undefined) _root.存档系统.dirtyMark = false;
    }

    private function runC4LateScanIfApplicable():Void {
        if (_c4Scanned) return;
        _c4Scanned = true;
        if (_root.mydata == undefined) return;

        var sm:ServerManager = ServerManager.getInstance();
        var startMs:Number = getTimer();
        var ctx:Object = {
            startMs: startMs,
            budgetMs: C4_SCAN_BUDGET_MS,
            sampled: false,
            fffdCount: 0,
            keyHits: 0,
            paths: []
        };
        SaveSnapshotSchema.scanFffdRecursive(_root.mydata, [], ctx);
        var elapsedMs:Number = getTimer() - startMs;
        sm.sendServerMessage("[SaveManager.c4] scan done elapsed=" + elapsedMs
            + "ms sampled=" + ctx.sampled + " fffd=" + ctx.fffdCount + " keyHits=" + ctx.keyHits);
        if (ctx.fffdCount == 0) return;

        // 上报 launcher (fire-and-forget). C# 端 SaveCorruptLateHandler 仅记日志, 不阻断游戏.
        if (sm.isSocketConnected) {
            sm.sendTaskToNode("save_corrupt_late", {
                slot: _root.savePath,
                fffdCount: ctx.fffdCount,
                keyHits: ctx.keyHits,
                sampled: ctx.sampled,
                elapsedMs: elapsedMs,
                paths: ctx.paths
            }, null);
        }

        // 玩家提示 (一次性). 没有专用 _root.UI系统.状态栏 挂点, 降级到 _root.发布消息.
        if (!_c4WarnedOnce) {
            _c4WarnedOnce = true;
            if (typeof _root.发布消息 == "function") {
                _root.发布消息("[档异常] 检测到存档残留乱码字符 (" + ctx.fffdCount + " 处), 建议返回引导器修复。");
            }
        }
    }

    /** 仅供覆盖过场中的角色切换调用；旧世界和所有写事务必须已经退出。 */
    public function replacePlayerContext(slot:String, snapshot:Object, run:Object):Boolean {
        var admitted:Object = _transfer.admission;
        if (_transfer == null || _transfer.payload != null || _transfer.adopted === true
                || !ArchiveCommitWire.validBinding(admitted,slot) || _reconnect) return false;
        if (!settingsWriteAllowed()) return false;
        var destinationMetadata:Object = _settingsContextBootstraps["slot." + slot];
        if (settingsProtocolV2() && (destinationMetadata == null || destinationMetadata.writeAdmission != "allowed")) return false;
        if (_rewardCandidate != null || _active != null || PlayerAssetTransaction.current() != null
                || _root.gameworld._parent != undefined
                || !org.flashNight.arki.scene.StageRunSession.canNavigateAwayFromStage()) return false;
        if (run != null && (run.slot !== slot || typeof run.originSlot != "string" || run.originSlot == ""
                || (!org.flashNight.arki.scene.BookDefinition.supports(run.bookId) && run.bookId !== "lee-trial" && run.bookId !== "cowboy-test")
                || org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId)
                    && (!org.flashNight.arki.scene.WastelandRecruitDefinition.ready()
                        || !org.flashNight.arki.scene.WastelandRecruitRules.validRun(run)))) return false;
        if (run != null && run.bookId === "lee-trial"
                && !org.flashNight.arki.scene.LeeTrialDefinition.ready()) return false;
        if (run != null && run.bookId === "cowboy-test"
                && !org.flashNight.arki.scene.CowboyTestDefinition.ready()) return false;
        var cf6Loadout:Object;
        if (run != null && run.bookId === "cf6-sting") {
            if (!org.flashNight.arki.scene.BookDefinition.isCf6Route(run.routeId) || slot.indexOf("bookrun_") != 0 || slot === run.originSlot
                    || !org.flashNight.arki.scene.BookDefinition.ready("cf6-sting",run.routeId)) return false;
            cf6Loadout = prepareCf6Loadout(run.routeId);
            if (cf6Loadout == null) return false;
        }
        if (run == null && (!validateMydata(snapshot) || !canRestoreItems(snapshot))) return false;
        if (!Cf6SoldierLootRules.prepareLegacyReplacement(run == null ? snapshot.ext.bookRun : run, true)) return false;
        org.flashNight.arki.scene.Cf6CheckpointService.leave(String(_root.savePath));
        if (!bindStore(admitted,slot)) return false;
        _transfer.adopted = true;
        org.flashNight.arki.scene.StageManager.getInstance().clear();
        resetPerCharacterMemory();
        org.flashNight.arki.scene.StageRunSession.resetForRestart();
        // G2-3②：只有真正换槽位才刷新终端绑定与任务目录；play/return/失败恢复的同槽位重入天然跳过。
        var previousSlot:String = _root.savePath == undefined ? "" : String(_root.savePath);
        _root.savePath = slot;
        if (settingsProtocolV2()) {
            _settingsBootstrap = destinationMetadata;
            _settingsAuthority = null;
            _runtimeSaveLoaded = false; _runtimeSaveSource = undefined;
        }
        _root.转场景数据 = [0, 0, "空手"];
        _root.转场景记录数据第一次记录 = false;
        _root.新出生 = true;
        _root.同伴数 = 0;
        _root.当前通关的关卡 = "";
        _root.当前关卡名 = "";
        _root.当前关卡难度 = "简单";
        _root.难度等级 = 1;
        _root.关卡地图帧值 = "房间";
        _root.场景进入位置名 = "出生地";
        if (_root.限制系统 != undefined) {
            _root.限制系统.clearEntries();
            _root.限制系统.addLimitLevel(0);
        }
        _root.关卡可获得奖励品 = [];
        if (run == null) {
            if (!loadFromMydata(snapshot, "json")) return false;
        } else {
            if (org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId)) {
                if (!org.flashNight.arki.scene.WastelandRecruitService.initializeActor(run)) return false;
            } else if (run.bookId === "lee-trial") {
                var trialActor:Object = org.flashNight.arki.scene.LeeTrialDefinition.get().actor;
                _root.角色名 = trialActor.name; _root.性别 = trialActor.gender; _root.身高 = trialActor.height;
                _root.脸型 = ""; _root.发型 = "";
                _root.等级 = trialActor.level; _root.经验值 = 0; _root.技能点数 = 0;
                _root.金钱 = 0; _root.虚拟币 = 0; _root.身价 = _root.基础身价值 * trialActor.level;
                _root.difficultyMode = 0;
            } else if (run.bookId === "cowboy-test") {
                org.flashNight.arki.scene.CowboyTestDefinition.initializeActor(run);
            } else if (run.bookId === "cf6-sting") {
                var chapter:Object=org.flashNight.arki.scene.BookDefinition.get("cf6-sting",run.routeId);
                var actor:Object=chapter.actor;
                _root.角色名=actor.name; _root.性别=actor.gender; _root.身高=actor.height;
                _root.脸型=actor.face; _root.发型=actor.hair;
                _root.等级=actor.level; _root.经验值=actor.experience;
                _root.技能点数=chapter.startingSkillPoints; _root.金钱=chapter.startingMoney;
                _root.虚拟币=0; _root.身价=_root.基础身价值*actor.level; _root.difficultyMode=0;
                _root.物品栏.装备栏=new EquipmentInventory(cf6Loadout.equipment);
                _root.主角技能表=cf6Loadout.skills;
                _root.主角被动技能=cf6Loadout.passives;
                for (var quick:Number=1;quick<=12;quick++) _root["快捷技能栏"+quick]=quick<=cf6Loadout.quickSkills.length ? cf6Loadout.quickSkills[quick-1] : "";
                org.flashNight.arki.skill.SkillLoadoutService.refreshFeaturePreferences();
            } else {
                _root.角色名 = "Andy Law"; _root.性别 = "男"; _root.身高 = 175;
                _root.脸型 = "男变装-基本脸型"; _root.发型 = "发型-男式-Andy发型";
                _root.等级 = 1; _root.经验值 = 0; _root.技能点数 = org.flashNight.arki.scene.BookDefinition.get().startingSkillPoints;
                _root.金钱 = org.flashNight.arki.scene.BookDefinition.get().startingMoney;
                _root.虚拟币 = 0; _root.身价 = _root.基础身价值;
                _root.difficultyMode = 0;
                _root.物品栏.装备栏.add("上装装备", BaseItem.create("白色中山上装", 1));
                _root.物品栏.装备栏.add("下装装备", BaseItem.create("Andy工装裤", 1));
                _root.物品栏.装备栏.add("脚部装备", BaseItem.create("黑色板鞋", 1));
            }
            _root._saveExt.bookRun = org.flashNight.gesh.object.PersistedSnapshot.clone(run);
            _root.mydata = packGameState();
            markRuntimeSaveLoaded("bookshelf_run");
            // 临时角色不经过 loadFromMydata；空任务同样必须刷新地图投影和 Host 交付提示。
            if (typeof _root.是否达成任务检测 == "function") _root.是否达成任务检测();
        }
        _root.允许存档 = true;
        if (String(slot) != previousSlot && _root.agent != undefined && _root.agent != null
                && typeof _root.agent.槽位已切换 == "function") {
            _root.agent.槽位已切换();
        }
        return true;
    }

    /** Validate detached state before clearing the origin; keep SaveManager below the CS6 class-branch limit. */
    private function prepareCf6Loadout(routeId:String):Object {
        return org.flashNight.arki.scene.Cf6ActorLoadout.prepare(routeId);
    }

    /**
     * 新角色事务第一段：先抢教学关 exact reservation，再执行一次初始化。
     * initialState 由 CharacterCreationService 校验并构造，不能沿用上一角色的外观。
     */
    public function prepareNewCharacter(initialState:Object):Object {
        if (_active != null || org.flashNight.arki.item.PlayerAssetTransaction.current() != null)
            return {success:false, error:"save_busy"};
        if (_store == null || _store.slot !== _root.savePath || _store.rev != 0 || _reconnect)
            return {success:false, error:"creation_not_admitted"};
        if (!settingsWriteAllowed()) return {success:false, error:"settings_recovery_required"};
        if (_rewardCandidate != null || !Cf6SoldierLootRules.prepareLegacyReplacement())
            return {success:false, error:"reward_commit_pending"};
        if (initialState == null || initialState.characterName == null)
            return {success:false, error:"invalid_draft"};
        var reservation:Object = reserveNewCharacterTutorial("character_creation");
        if (!reservation.success) return reservation;
        var tutorialStageName:String = String(reservation.stageName);
        var tutorialDifficulty:String = String(reservation.stageDifficulty);
        var startToken:String = String(reservation.startToken);

        try {
            // 只初始化内存，既有角色在新代际首次发布之前保持原样。
            resetPerCharacterMemory();

            _root.角色名 = initialState.characterName;
            _root.性别 = initialState.genderText;
            _root.身高 = initialState.height;
            _root.脸型 = initialState.faceIdentifier;
            _root.发型 = initialState.hairIdentifier;
            _root.上装装备 = initialState.upperIdentifier;
            _root.下装装备 = initialState.lowerIdentifier;
            _root.脚部装备 = initialState.footwearIdentifier;
            _root.难度 = initialState.difficultyText;

            _root.金钱 = 0;
            _root.levelUpPolicy = "immediate";
            _root.等级 = 1;
            _root.经验值 = 0;
            _root.技能点数 = 0;
            _root.身价 = _root.基础身价值;

            // 角色与基础属性已重置，允许组包首个快照。
            _root.允许存档 = true;

            // 初始装备
            if (_root.上装装备 != "") {
                _root.物品栏.装备栏.add("上装装备", BaseItem.create(_root.上装装备, 1));
            }
            if (_root.下装装备 != "") {
                _root.物品栏.装备栏.add("下装装备", BaseItem.create(_root.下装装备, 1));
            }
            if (_root.脚部装备 != "") {
                _root.物品栏.装备栏.add("脚部装备", BaseItem.create(_root.脚部装备, 1));
            }

            // 难度模式
            if (_root.难度 == "逆天模式（简单）") {
                _root.difficultyMode = 1;
            } else if (_root.难度 == "挑战模式（自限）") {
                _root.difficultyMode = 2;
            } else {
                _root.difficultyMode = 0;
            }

            _root.上装装备 = undefined;
            _root.下装装备 = undefined;
            _root.脚部装备 = undefined;
            _root.难度 = undefined;

            // 所有 per-character 默认与初装都已完成后才组包；这样 prepare 返回时
            // _root.mydata 本身也是干净候选，在提交前可直接检查。
            _root.mydata = packGameState();

            // 新出生标志
            _root.新出生 = false;
        } catch (initializationError) {
            trace("[SaveManager.prepareNewCharacter] initialization failed: "
                + initializationError);
            releaseNewCharacterReservation(startToken, null, "initialization_failed");
            return {success:false, error:"initialization_failed"};
        }

        return {
            success:true,
            startToken:startToken,
            stageName:tutorialStageName,
            stageDifficulty:tutorialDifficulty
        };
    }

    /**
     * durable 后教学关加载失败的重试入口：只重新抢 reservation，不碰角色数据。
     */
    public function reserveNewCharacterTutorial(reservationOwner:String):Object {
        var tutorialStageName:String = "教学关卡";
        var tutorialDifficulty:String = String(_root.当前关卡难度 || "简单");
        if (typeof _root.载入关卡数据 != "function"
                || _root.淡出动画 == undefined
                || typeof _root.淡出动画.淡出跳转帧 != "function") {
            return {success:false, error:"transition_unavailable"};
        }
        var startToken:String = "";
        try {
            startToken = org.flashNight.arki.scene.StageRunSession.reserveStageStart(
                reservationOwner, tutorialStageName, tutorialDifficulty);
        } catch (reserveError) {
            trace("[SaveManager.reserveNewCharacterTutorial] reservation failed: "
                + reserveError);
            return {success:false, error:"stage_busy"};
        }
        if (startToken == "") return {success:false, error:"stage_busy"};
        return {
            success:true,
            startToken:startToken,
            stageName:tutorialStageName,
            stageDifficulty:tutorialDifficulty
        };
    }

    /**
     * 新角色事务第二段：只负责教学 XML 与淡出。调用方必须先持有
     * prepareNewCharacter() 返回的 exact token；本方法绝不重新初始化角色。
     */
    public function startNewCharacterTutorial(startToken:String,
            onTransitionAccepted:Function,
            onFailure:Function):Boolean {
        if (startToken == null || startToken == ""
                || typeof _root.载入关卡数据 != "function"
                || _root.淡出动画 == undefined
                || typeof _root.淡出动画.淡出跳转帧 != "function") {
            releaseNewCharacterReservation(startToken, onFailure, "transition_unavailable");
            return false;
        }

        var tutorialStageName:String = "教学关卡";
        var tutorialDifficulty:String = String(_root.当前关卡难度 || "简单");
        var settled:Boolean = false;
        var failedSynchronously:Boolean = false;
        var loadCallReturned:Boolean = false;
        var failOnce:Function = function():Void {
            if (settled) return;
            settled = true;
            if (!loadCallReturned) failedSynchronously = true;
            SaveManager.getInstance().releaseNewCharacterReservation(
                startToken, onFailure, "stage_load_failed");
        };

        // XML/TimePool 成功前不停止 BGM、不调度 SceneReady、不淡出。
        // 异步 XML 失败按既有契约保留上方已完成的角色初始化写入。
        try {
            _root.载入关卡数据("无限过图", "data/stages/特殊/教学关卡.xml",
                function():Void {
                    if (settled) return;
                    if (!org.flashNight.arki.scene.StageRunSession
                            .isStageStartReservationValid(startToken)) {
                        failOnce();
                        return;
                    }
                    try {
                        _root.当前通关的关卡 = "";
                        _root.当前关卡名 = tutorialStageName;
                        _root.当前关卡难度 = tutorialDifficulty;
                        if (typeof _root.计算难度等级 == "function") {
                            _root.难度等级 = _root.计算难度等级(tutorialDifficulty);
                        }
                        _root.关卡类型 = "无限过图";
                        _root.关卡路径 = "data/stages/特殊/教学关卡.xml";
                        _root.场景进入位置名 = "出生地";
                    } catch (transitionPrepareError) {
                        trace("[SaveManager.tutorial] tutorial transition prepare failed: "
                            + transitionPrepareError);
                        failOnce();
                        return;
                    }
                    try {
                        if (_root.soundEffectManager != undefined
                                && typeof _root.soundEffectManager.stopBGMForTransition == "function") {
                            _root.soundEffectManager.stopBGMForTransition();
                        }
                    } catch (bgmStopError) {
                        trace("[SaveManager.tutorial] tutorial BGM projection failed: "
                            + bgmStopError);
                    }
                    try {
                        _root.淡出动画.淡出跳转帧("wuxianguotu_1");
                    } catch (fadeError) {
                        trace("[SaveManager.tutorial] tutorial fade failed: " + fadeError);
                        failOnce();
                        return;
                    }

                    // fade 已接受即为转场提交点；人物加载完成后再发布带身份的真实 SceneReady。
                    settled = true;
                    if (onTransitionAccepted != null) onTransitionAccepted();
                    // 真实人物加载器负责带 world/identity 的 SceneReady；不再调度匿名事件。
                }, failOnce, startToken);
        } catch (loadStartError) {
            trace("[SaveManager.tutorial] tutorial load failed: " + loadStartError);
            failOnce();
        }
        loadCallReturned = true;
        return !failedSynchronously;
    }

    /** 释放教学关 prepared stage 与 reservation，并把失败投影回调用方。 */
    private function releaseNewCharacterReservation(startToken:String,
            onFailure:Function, errorCode:String):Void {
        try {
            var manager:org.flashNight.arki.scene.StageManager =
                org.flashNight.arki.scene.StageManager.instance;
            if (manager != null) manager.abortPreparedStage(startToken);
        } catch (preparedAbortError) {
            trace("[SaveManager.tutorial] prepared stage abort failed: "
                + preparedAbortError);
        }
        try {
            org.flashNight.arki.scene.StageRunSession.cancelStageStart(startToken);
        } catch (reservationCancelError) {
            trace("[SaveManager.tutorial] reservation cancel failed: "
                + reservationCancelError);
        }
        try {
            if (typeof _root.最上层发布文字提示 == "function") {
                _root.最上层发布文字提示("教学关卡加载失败，请返回标题后重试。");
            }
        } catch (failureNoticeError) {
            trace("[SaveManager.tutorial] failure notice failed: "
                + failureNoticeError);
        }
        if (onFailure != null) onFailure(errorCode);
    }

    // ==================== 数据组包/解包 ====================
    public function packGameState():Object {
        // 检查点、构筑退出证明、书架备份不申请提交号，不推进设置观察/恢复。
        var settings:Object = packSettings();
        var receipt:Object = null;
        if (_settingsAuthority != null && settingsProtocolV2()) {
            var known:Object = _settingsAuthority.readCommitted();
            if (known != null && SettingsCanonical.encode(settings, _root.键值设定, true) === known.canonical)
                receipt = _settingsAuthority.freezeReceipt(_settingsAuthority.projection());
        }
        return buildSnapshot({settings:settings, keys:_root.键值设定}, receipt);
    }

    private function buildSnapshot(projection:Object, receipt:Object):Object {
        return org.flashNight.neur.Server.SaveSnapshotBuilder.capture(projection, receipt, LATEST_VERSION, persistedDrugKeyValidator());
    }

    // ==================== JSON 校验/装载 ====================

    /**
     * 校验 mydata 结构完整性 — 覆盖 unpackGameState + loadFromMydata 消费的全部字段。
     * 用于拦截截断/损坏的 JSON 数据（含边界截断导致尾部 tasks/pets/shop 丢失的场景）。
     */
    private static function hasLoadedItemCatalog():Boolean {
        var dict:Object = org.flashNight.arki.item.ItemUtil.itemDataDict;
        if (dict == null) return false;
        for (var key:String in dict) return true;
        return false;
    }

    /** 写入侧物品对称守卫：阻止把无法在下次读档还原的物品写入新存档。 */
    private function validateItemsForWrite(snapshot:Object):Boolean {
        if (snapshot == null || snapshot.inventory == null) return false;
        if (snapshot.ext != null && snapshot.ext.quarantinedItems != null
                && !(snapshot.ext.quarantinedItems instanceof Array)) return false;
        var bags:Array = SaveSnapshotContract.INVENTORY_CONTAINERS;
        var drugLimit:Number = SaveSnapshotSchema.drugCapacity(snapshot.ext == null ? null : snapshot.ext.drugLoadout);
        var catalogReady:Boolean = hasLoadedItemCatalog();
        for (var i:Number = 0; i < bags.length; i++) {
            var bag:Object = snapshot.inventory[bags[i]];
            if (bag == null) continue;
            for (var key:String in bag) {
                var entry:Object = bag[key];
                if (entry == null || (i == 2 && !SaveSnapshotSchema.drugSlot(key, drugLimit))) continue;
                if (i == 1 && key == "手雷" && typeof entry.name == "string"
                        && RewardInboxService.isLegacyTombstone(entry.name)) continue;
                if (typeof entry.name != "string" || entry.name.length == 0 || !entry.value) return false;
                if (entry.value instanceof Array && org.flashNight.arki.item.ItemUtil.isEquipment(entry.name)) return false;
                if (catalogReady && !org.flashNight.arki.item.BaseItem.canRestore(entry)) {
                    ServerManager.getInstance().sendServerMessage("[SaveManager] write_item_unrestorable " + bags[i] + "[" + key + "] " + String(entry.name));
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * 读取侧逐项 L1 物品隔离：单件无法还原的物品不再拖垮整档登录，
     * 而是原样封存进 ext.quarantinedItems（零删除、零折算、零虚造货币）并从活动容器摘除。
     */
    private function canRestoreItems(mydata:Object):Boolean {
        if (mydata.ext != null && typeof mydata.ext == "object" && !(mydata.ext instanceof Array)
                && mydata.ext.quarantinedItems != null && !(mydata.ext.quarantinedItems instanceof Array)) {
            return false;
        }
        var bags:Array = SaveSnapshotContract.INVENTORY_CONTAINERS;
        var drugLimit:Number = SaveSnapshotSchema.drugCapacity(mydata.ext == null ? null : mydata.ext.drugLoadout);
        var quarantinedCount:Number = 0;
        var firstDetail:String = "";
        for (var i:Number = 0; i < bags.length; i++) {
            var bag:Object = mydata.inventory[bags[i]];
            var badKeys:Array = [];
            for (var key:String in bag) {
                if (bag[key] == null || (i == 2 && !SaveSnapshotSchema.drugSlot(key, drugLimit))) continue;
                // normalizeSaveData retires only these four legacy grenade
                // markers before equipment construction. No other slot may skip validation.
                if (i == 1 && key == "手雷" && typeof bag[key].name == "string"
                        && RewardInboxService.isLegacyTombstone(bag[key].name)) continue;
                if (!org.flashNight.arki.item.BaseItem.canRestore(bag[key])) {
                    badKeys.push(key);
                }
            }
            for (var b:Number = 0; b < badKeys.length; b++) {
                var badKey:String = String(badKeys[b]);
                var rawItem:Object = bag[badKey];
                var detail:String = bags[i] + "[" + badKey + "] " + String(rawItem.name);
                if (mydata.ext == null || (mydata.ext instanceof Array && mydata.ext.length == 0)) {
                    mydata.ext = {};
                }
                if (mydata.ext.quarantinedItems == null) mydata.ext.quarantinedItems = [];
                if (!(mydata.ext.quarantinedItems instanceof Array)) return false;
                mydata.ext.quarantinedItems.push({
                    v: 1,
                    bag: bags[i],
                    slot: badKey,
                    reason: "item_unavailable",
                    raw: org.flashNight.gesh.object.PersistedSnapshot.cloneData(rawItem)
                });
                var numKey:Number = Number(badKey);
                if (bag instanceof Array && !isNaN(numKey) && String(numKey) == badKey) bag[numKey] = null;
                else delete bag[badKey];
                quarantinedCount++;
                if (firstDetail == "") firstDetail = detail;
                ServerManager.getInstance().sendServerMessage("[SaveManager] item_quarantined " + detail);
            }
        }
        if (quarantinedCount > 0 && typeof _root.最上层发布文字提示 == "function") {
            _root.最上层发布文字提示("发现 " + quarantinedCount + " 件无法还原物品（" + firstDetail + "），已隔离保留原数据，其余存档正常载入。");
        }
        return true;
    }

    private function validateMydata(mydata:Object):Boolean {
        return org.flashNight.neur.Server.SaveSnapshotSchema.validate(mydata);
    }

    /**
     * 无副作用的核心装载 — 供 loadFromMydata 使用。
     * 只做：validate → 设 _root.mydata → 归一化 → unpackGameState。
     * 不做：tasks/pets/shop、dirtyMark、副作用链。
     */
    private function _applyCore(mydata:Object):Boolean {
        if (!validateMydata(mydata)) return false;
        if (mydata.ext != null && typeof mydata.ext == "object" && !(mydata.ext instanceof Array)
                && mydata.ext.quarantinedItems != null && !(mydata.ext.quarantinedItems instanceof Array)) {
            return false;
        }
        var lootRead:Object = typeof Cf6SoldierLootRules.inspectSaveRead == "function"
            ? Cf6SoldierLootRules.inspectSaveRead(mydata, _root._saveExt.bookRun)
            : {ok:Cf6SoldierLootRules.acceptSaveRead(mydata), quarantined:false, error:""};
        if (!lootRead.ok) return false;
        if (lootRead.quarantined === true) {
            ServerManager.getInstance().sendServerMessage("[SaveManager] cf6_loot_lane_quarantined " + String(lootRead.error || ""));
        }
        SaveSnapshotSchema.normalizeMaps(mydata);
        // 每次切换存档都从该存档重新判定迁移，不能继承上一个角色的待保存 latch。
        _settingsMigrationPending = false;
        _drugLoadoutMigrationPending = false;
        _drugLoadoutSchemaRejected = false;
        _rewardInboxMigrationPending = false;
        _rewardInboxSchemaRejected = false;
        _drugLoadoutMigrationSlot = String(_root.savePath);
        KeyManager.clearPendingKeySettingsMigration();
        var drugSchema:Object = normalizeDrugLoadoutSchema(mydata);
        if (!drugSchema.ok) {
            _drugLoadoutSchemaRejected = true;
            return false;
        }
        if (drugSchema.changed) { _dirtyGeneration++; _drugLoadoutMigrationPending = true; }
        var rewardSchema:Object = RewardInboxService.normalizeSaveData(mydata);
        if (!rewardSchema.ok) {
            _rewardInboxSchemaRejected = true;
            return false;
        }
        if (rewardSchema.quarantined === true) {
            ServerManager.getInstance().sendServerMessage("[SaveManager] reward_lane_quarantined " + String(rewardSchema.diagnostic || ""));
        }
        if (rewardSchema.changed) { _dirtyGeneration++; _rewardInboxMigrationPending = true; }
        // 所有 fail-closed 结构门通过后才执行逐项 L1 物品隔离，避免拒绝读档时误改入参或误弹窗。
        if (!canRestoreItems(mydata)) return false;
        // AMF0 空数组→空对象修复（幂等纯内存修复；修复结果随 _saveExt 与
        // tasks/pets 应用层进入运行时，下次存盘自然持久化）。
        org.flashNight.arki.scene.StageRunSession.normalizeSaveData(mydata);
        SaveSnapshotSchema.normalizeTaskAndPetShapes(mydata);
        _root.mydata = mydata;
        if (!(mydata[0][10] instanceof Array)) mydata[0][10] = [];
        if (!(mydata[0][12] instanceof Array)) mydata[0][12] = [];
        return unpackGameState(mydata);
    }

    /**
     * 独立公共 API — 从 mydata 对象恢复完整游戏状态。
     * 包含 tasks/pets/shop 处理 + 副作用链（带防御性 typeof 检查）。
     * 新角色、启动快照和换槽均使用同一份业务结构。
     */
    public function loadFromMydata(mydata:Object, source:String):Boolean {
        if (_active != null || org.flashNight.arki.item.PlayerAssetTransaction.current() != null) return false;
        if (!settingsWriteAllowed()) return false;
        if (_rewardCandidate != null) return false;
        var sm:ServerManager = ServerManager.getInstance();

        if (!_applyCore(mydata)) {
            sm.sendServerMessage("[SaveManager.loadFromMydata] applyCore failed");
            return false;
        }

        // tasks（防御性默认化 — validateMydata 已保证字段存在，fallback 是二次防御）
        var t:Object = mydata.tasks;
        _root.tasks_to_do = (t != undefined && t.tasks_to_do != undefined) ? t.tasks_to_do : [];
        _root.tasks_finished = (t != undefined && t.tasks_finished != undefined) ? t.tasks_finished : {};
        _root.task_chains_progress = (t != undefined && t.task_chains_progress != undefined) ? t.task_chains_progress : {};

        // 宠物
        var p:Object = mydata.pets;
        _root.宠物信息 = (p != undefined && p.宠物信息 != undefined) ? p.宠物信息 : [[], [], [], [], []];
        _root.宠物领养限制 = (p != undefined && p.宠物领养限制 != undefined) ? p.宠物领养限制 : 5;

        // 商城
        var sh:Object = mydata.shop;
        _root.商城已购买物品 = (sh != undefined && sh.商城已购买物品 != undefined) ? sh.商城已购买物品 : [];
        _root.商城购物车 = (sh != undefined && sh.商城购物车 != undefined) ? sh.商城购物车 : [];

        // dirtyMark
        _dirtyMark = false;
        _root.存档系统.dirtyMark = false;

        // 副作用链（防御性检查 — loadFromMydata 是独立公共 API，可能在启动早期调用）
        if (typeof _root.UpdateTaskProgress == "function") _root.UpdateTaskProgress();
        if (typeof _root.检查任务数据完整性 == "function") _root.检查任务数据完整性();
        if (_root.UI系统 != undefined && typeof _root.UI系统.防御性刷新等级经验 == "function") _root.UI系统.防御性刷新等级经验();
        _root.发布消息("游戏本地读取成功！");
        if (typeof _root.载入新佣兵库数据 == "function") _root.载入新佣兵库数据(0, 0, 0, 0, 0);
        if (typeof _root.是否达成任务检测 == "function") _root.是否达成任务检测();

        sm.sendServerMessage("[SaveManager.loadFromMydata] OK: " + _root.角色名 + " lv" + _root.等级);
        markRuntimeSaveLoaded(source != undefined ? source : "mydata");
        return true;
    }

    /**
     * 解包 mydata 内部数据到 _root.*（纯 mydata 内部，不含 tasks/pets/shop）
     * tasks/pets/shop 由 loadFromMydata 一次装入。
     */
    public function unpackGameState(mydata:Object):Boolean {
        if (_active != null || org.flashNight.arki.item.PlayerAssetTransaction.current() != null) return false;
        if (_rewardCandidate != null || mydata == undefined || !Cf6SoldierLootRules.acceptSaveRead(mydata)) return false;

        var 主角储存数据:Array = mydata[0];
        var 装备储存数据:Array = mydata[1];
        var 健身储存数据:Array = mydata[7];

        if (!org.flashNight.neur.Server.SaveSnapshotSchema.validateGrowthData(主角储存数据)) return false;

        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(this,String(_root.savePath),_root._saveExt);
        org.flashNight.arki.task.TaskUtil.resetAutoAcceptPending();

        // 主角数据
        _root.角色名 = 主角储存数据[0];
        _root.性别 = 主角储存数据[1];
        _root.金钱 = Math.floor(Number(主角储存数据[2]));
        _root.等级 = Math.floor(Number(主角储存数据[3]));
        _root.经验值 = Math.floor(Number(主角储存数据[4]));
        _root.虚拟币 = Math.floor(Number(主角储存数据[9]));
        _root.身高 = Math.floor(Number(主角储存数据[5]));
        _root.技能点数 = Math.floor(Number(主角储存数据[6]));
        _root.玩家称号 = 主角储存数据[7];
        _root.身价 = Math.floor(Number(主角储存数据[8]));
        _root.easterEgg = 主角储存数据[13];

        // 健身加成
        _root.全局健身HP加成 = Math.floor(Number(健身储存数据[0]));
        _root.全局健身MP加成 = Math.floor(Number(健身储存数据[1]));
        _root.全局健身空攻加成 = Math.floor(Number(健身储存数据[2]));
        _root.全局健身防御加成 = Math.floor(Number(健身储存数据[3]));
        _root.全局健身内力加成 = Math.floor(Number(健身储存数据[4]));
        if (isNaN(_root.全局健身HP加成)) _root.全局健身HP加成 = 0;
        if (isNaN(_root.全局健身MP加成)) _root.全局健身MP加成 = 0;
        if (isNaN(_root.全局健身空攻加成)) _root.全局健身空攻加成 = 0;
        if (isNaN(_root.全局健身内力加成)) _root.全局健身内力加成 = 0;
        if (isNaN(_root.全局健身防御加成)) _root.全局健身防御加成 = 0;

        // 旧档和空白角色也要覆盖上一角色的按键，不能把全局默认表直接交给编辑器。
        _root.键值设定 = 主角储存数据[10].length > 0
            ? 主角储存数据[10] : KeyManager.copyKeySettings(_root.默认键值设定);
        // 读档后必须刷新逻辑键缓存与订阅的物理投影。旧实现只替换数组，
        // 导致 _root 键码和 KeyManager 仍停留在启动默认值。
        if (typeof _root.刷新键值设定 == "function") {
            _root.刷新键值设定();
        }

        // 难度模式
        if (主角储存数据[11] >= 0) {
            _root.difficultyMode = 主角储存数据[11];
        } else {
            _root.difficultyMode = 0;
        }

        // 空表也要覆盖前一角色；保留旧版读档恢复出战的规则，不改传入快照。
        _root.佣兵是否出战信息 = 主角储存数据[12].slice();
        for (var i:Number = 0; i < _root.佣兵是否出战信息.length; i++) {
            if (_root.佣兵是否出战信息[i] == -1) _root.佣兵是否出战信息[i] = 1;
        }

        // 经验是累计资产；高于下一档或低于等级阈值均可合法存在。
        // 入口已验证有限安全整数，读档只恢复事实，不补发成长、不裁剪经验。

        // 强化等级重置
        _root.长枪强化等级 = undefined;
        _root.手枪强化等级 = undefined;
        _root.手枪2强化等级 = undefined;
        _root.刀强化等级 = undefined;

        // 装备数据
        _root.脸型 = 装备储存数据[0];
        _root.发型 = 装备储存数据[1];
        _root.快捷技能栏1 = 装备储存数据[16];
        _root.快捷技能栏2 = 装备储存数据[17];
        _root.快捷技能栏3 = 装备储存数据[18];
        _root.快捷技能栏4 = 装备储存数据[19];
        _root.快捷技能栏5 = 装备储存数据[20];
        _root.快捷技能栏6 = 装备储存数据[21];
        _root.快捷技能栏7 = 装备储存数据[22];
        _root.快捷技能栏8 = 装备储存数据[23];
        _root.快捷技能栏9 = 装备储存数据[24];
        _root.快捷技能栏10 = 装备储存数据[25];
        _root.快捷技能栏11 = 装备储存数据[26];
        _root.快捷技能栏12 = 装备储存数据[27];
        // 换角色先清内存；此格也必须从原档恢复，保留 null/空串/非空串。
        // 旧 28 项数组没有此格时清为 null，不能沿用上一角色残值。
        _root.快捷物品栏4 = 装备储存数据.length > 28 ? 装备储存数据[28] : null;

        // 同伴
        _root.同伴数据 = mydata[4][0];
        _root.同伴数 = Math.floor(Number(mydata[4][1]));
        // 佣兵数据归一化（修复历史空洞档）：旧版解雇用 [] 占位且不压缩、旧版 handleHire 用
        // 同伴数据.push 追加，会让 同伴数据 出现中段墓碑或越过 [0,佣兵个数限制) 读窗口的尾项，
        // 表现为 issue #7 bug1「扣钱但不入可用列表」。此处把 同伴数据 / 佣兵是否出战信息 严格并行
        // 压实、令 同伴数 = 有效数，并回收越界尾项（最多保留 佣兵个数限制 个）。对干净档幂等。
        normalizeCompanionData();

        // 技能表
        _root.主角技能表 = mydata[5];
        org.flashNight.neur.Server.SaveSnapshotSchema.normalizeLearnedSkillLevels(_root.主角技能表, _root.技能表对象);
        _root.更新主角被动技能();

        // 物品栏
        _root.物品栏 = {
            背包: new ArrayInventory(mydata.inventory.背包, 50),
            装备栏: new EquipmentInventory(mydata.inventory.装备栏),
            药剂栏: new DrugInventory(mydata.inventory.药剂栏, 8),
            仓库: new ArrayInventory(mydata.inventory.仓库, 1200),
            战备箱: new ArrayInventory(mydata.inventory.战备箱, 400)
        };

        // 收集品栏
        _root.收集品栏 = {
            材料: new DictCollection(mydata.collection.材料),
            情报: new InformationCollection(mydata.collection.情报)
        };

        // 基建
        _root.基建系统.infrastructure = mydata.infrastructure;

        // 每次换档都重新准入升级偏好，旧档缺字段不能继承上一角色的延迟策略。
        applySettings(mydata.others == undefined ? undefined : mydata.others.设置);
        // 其他数据
        _root.killStats = mydata.others.击杀统计 == null ? {total:0, byType:{}} : mydata.others.击杀统计;
        rebindKillStatsExtensions();
        // Loading a role without a discovery cache also clears its predecessor's sets.
        ItemObtainIndex.getInstance().loadFromSave(mydata.others.物品来源缓存);

        // 版本化扩展按角色整体切换。
        _root._saveExt = (mydata.ext != undefined) ? mydata.ext : {};
        // 定格与流动时刻随 ext 往返；设置已应用后才能判定模式，旧存档缺字段保持默认。
        WeatherSystem.getInstance().restoreClockTime();
        org.flashNight.arki.skill.SkillLoadoutService.refreshFeaturePreferences();
        org.flashNight.arki.ui.MeridianPanelService.resetContext();
        RewardInboxService.resetSession();

        // ext 与全部玩家资产均已重建后，恢复未完成的关卡结算 authority。
        // 畸形/未来记录保留原文并由 StageRunSession 阻止新关卡覆盖，不拖垮普通读档。
        org.flashNight.arki.scene.StageRunSession.resetForRestart();
        var settlementRestore:Object = null;
        var settlementRestoreErrorText:String = "";
        try {
            settlementRestore = org.flashNight.arki.scene.StageRunSession.restorePendingSettlement();
        } catch (settlementRestoreError) {
            settlementRestoreErrorText = String(settlementRestoreError);
        }
        if (settlementRestore == null || settlementRestore.success !== true) {
            var restoreFailLine:String = "[SaveManager.unpackGameState] stage settlement restore failed"
                + " error=" + (settlementRestore == null
                    ? "exception" : boundedLogText(settlementRestore.error, 64))
                + settlementRestoreDetail(settlementRestore)
                + (settlementRestore == null && settlementRestoreErrorText != ""
                    ? " exception=" + boundedLogText(settlementRestoreErrorText, 96) : "");
            trace(restoreFailLine);
            ServerManager.getInstance().sendServerMessage(restoreFailLine);
        } else if (settlementRestore.restored === true) {
            ServerManager.getInstance().sendServerMessage(
                "[SaveManager.unpackGameState] stage settlement restored"
                + settlementRestoreDetail(settlementRestore));
        }

        // 主线任务进度（从 mydata[3]，后续 loadAll 会从 task_chains_progress 覆盖）
        _root.主线任务进度 = Math.floor(Number(mydata[3]));

        if (_root.角色名 == undefined) {
            _root.发布消息("游戏本地无存盘！");
            return false;
        }

        DrugInputService.resetSession();
        return true;
    }

    // ═══════════════════════════════════════════════════════════
    // normalizeCompanionData — 读档佣兵数据归一化（issue #7 bug1 修复）
    // 历史空洞档（旧版解雇用 [] 占位不压缩 / 旧版 handleHire 用 push 越界追加）会让
    // 同伴数据 出现中段墓碑、或越过 [0,佣兵个数限制) 读窗口的尾项 → 快照与进场都读不到，
    // 表现为「扣钱但不入可用列表」。此处把 同伴数据 / 佣兵是否出战信息 严格并行压实
    // （有效项判据 = 等级列 [0] 非 undefined，与 MercCensus/removeMerc 一致），令
    // 同伴数 = 有效数，最多保留 佣兵个数限制 个（回收越界尾项）。对干净档幂等。
    // ═══════════════════════════════════════════════════════════
    private function normalizeCompanionData():Void {
        var data:Array = _root.同伴数据;
        if (data == undefined) { _root.同伴数据 = []; _root.同伴数 = 0; return; }
        var deploy:Array = _root.佣兵是否出战信息;
        if (deploy == undefined) deploy = [];
        var cap:Number = Number(_root.佣兵个数限制) || 0;

        var compact:Array = [];
        var compactDeploy:Array = [];
        var n:Number = data.length;
        for (var i:Number = 0; i < n; i++) {
            var m:Array = data[i];
            if (m != undefined && m[0] != undefined) {
                if (cap > 0 && compact.length >= cap) break; // 不超过佣兵个数限制
                compact.push(m);
                compactDeploy.push(Number(deploy[i]) || 0);
            }
        }
        _root.同伴数据 = compact;
        _root.佣兵是否出战信息 = compactDeploy;
        _root.同伴数 = compact.length;
    }

    /** 只标记调用方持有的当前角色。资产写必须在首写前验证返回值。 */
    public static function markDirtyForOwner(owner:Object):Boolean {
        if (owner == null || owner !== _root.存档系统) return false;
        var manager:SaveManager = getInstance();
        manager.markDirty();
        return owner.dirtyMark === true && owner === _root.存档系统;
    }

    public function markDirty():Void {
        // 在任何可重入的 getter、watch 及诊断之前推进。同一帧可有多次独立修改。
        _dirtyGeneration++;
        _dirtyMark = true;
        if (_root.存档系统 != undefined) _root.存档系统.dirtyMark = true;
    }

    public function installSaveApiShims():Void {
        if (_root.存档系统 == undefined) _root.存档系统 = {};
        _root.存档系统.markDirty = function():Void {
            SaveManager.markDirtyForOwner(this);
        };
        _root.存档系统.requestSave = function(reason, immediate):Void {
            if (this !== _root.存档系统) return;
            SaveManager.getInstance().requestSave(reason,immediate);
        };
        _root.存档系统.checkpoint = function(reason, options):String {
            if (this !== _root.存档系统) return "invalid";
            return SaveManager.getInstance().checkpoint(reason,options);
        };
    }

    public function isDirty():Boolean {
        return _dirtyMark;
    }

    /**
     * 无写副作用的全局待保存查询。
     * isDirty() 保留只读内部 latch 的历史语义；close/finalize 应使用本方法。
     * 覆盖两个 dirty 镜像与设置/键位/药剂组/收件箱全部迁移 latch，
     * 四者同样只能由成功全量存盘清除。
     */
    public function hasPendingChanges():Boolean {
        return _dirtyMark || _root.存档系统.dirtyMark === true
            || _settingsMigrationPending
            || _drugLoadoutMigrationPending || _rewardInboxMigrationPending
            || KeyManager.hasPendingKeySettingsMigration();
    }

    private function boundedLogText(value:Object, maxLength:Number):String {
        var text:String = String(value);
        if (text.length > maxLength) text = text.substring(0, maxLength);
        return text;
    }

    private function settlementRestoreDetail(restore:Object):String {
        if (restore == null) return "";
        var detail:String = "";
        if (restore.settlementId != undefined)
            detail += " settlementId=" + boundedLogText(restore.settlementId, 96);
        if (restore.runId != undefined)
            detail += " runId=" + boundedLogText(restore.runId, 96);
        if (restore.reason != undefined)
            detail += " reason=" + boundedLogText(restore.reason, 64);
        if (restore.remaining != undefined)
            detail += " remaining=" + String(restore.remaining);
        if (restore.remainingCount != undefined)
            detail += " remaining=" + String(restore.remainingCount);
        if (restore.receiptCount != undefined)
            detail += " receipts=" + String(restore.receiptCount);
        return detail;
    }

    /**
     *
     * 无标记/旧标记只信任 0..3，防止容量 4 时代的越界 ghost 在扩到 8 后复活；
     * v2/v3 只信任 0..7。v3 affinity 由纯 normalizer 生成；未来版本 fail closed。
     */
    public function normalizeDrugLoadoutSchema(mydata:Object):Object {
        if (mydata == undefined || mydata.inventory == undefined
                || mydata.inventory.药剂栏 == undefined
                || typeof mydata.inventory.药剂栏 != "object") {
            return {ok:false, changed:false, error:"missing_drug_inventory"};
        }

        var changed:Boolean = false;
        if (mydata.ext == undefined || mydata.ext == null
                || typeof mydata.ext != "object") {
            mydata.ext = {};
            changed = true;
        }

        var feature:Object = mydata.ext.drugLoadout;
        var hasVersion:Boolean = feature != undefined && feature != null
            && feature.version != undefined;
        var version:Number = hasVersion ? Number(feature.version) : NaN;
        if (hasVersion && (isNaN(version) || Math.floor(version) != version)) {
            return {ok:false, changed:false, error:"invalid_drug_loadout_version"};
        }
        if (hasVersion && version > DrugSlotAffinityService.VERSION) {
            return {ok:false, changed:false, error:"future_drug_loadout_version"};
        }

        var legacy:Boolean = !hasVersion || version < 2;
        var maxExclusive:Number = SaveSnapshotSchema.drugCapacity(feature);
        var raw:Object = mydata.inventory.药剂栏;
        if (legacy || !SaveSnapshotSchema.hasOnlyCanonicalDrugSlots(raw, maxExclusive)) {
            var normalized:Object = {};
            for (var i:Number = 0; i < maxExclusive; i++) {
                var value:Object = raw[String(i)];
                if (value !== undefined) normalized[String(i)] = value;
            }
            mydata.inventory.药剂栏 = normalized;
            changed = true;
        }

        var normalizedFeature:Object = DrugSlotAffinityService.normalizeSavedFeature(
            feature, mydata.inventory.药剂栏, persistedDrugKeyValidator());
        if (normalizedFeature.ok !== true) {
            return {ok:false, changed:false, error:String(normalizedFeature.error)};
        }
        mydata.ext.drugLoadout = normalizedFeature.feature;
        if (normalizedFeature.changed === true) changed = true;
        return {ok:true, changed:changed,
            version:DrugSlotAffinityService.VERSION,
            diagnostics:normalizedFeature.diagnostics};
    }

    private static function persistedDrugKeyValidator():Function {
        return function(itemKey:String):Boolean {
            var data:Object = ItemUtil.getRawItemData(itemKey);
            return data != null && data.use === "药剂";
        };
    }

    public function hasPendingDrugLoadoutMigration():Boolean {
        return _drugLoadoutMigrationPending;
    }

    public function hasPendingRewardInboxMigration():Boolean {
        return _rewardInboxMigrationPending;
    }

    /** focused fixture 使用；生产只由新存档边界或成功全量存盘清除。 */
    public function clearPendingRewardInboxMigration():Void {
        _rewardInboxMigrationPending = false;
        _rewardInboxSchemaRejected = false;
    }

    /** focused fixture 使用；生产只由新存档边界或成功全量存盘清除。 */
    public function clearPendingDrugLoadoutMigration():Void {
        _drugLoadoutMigrationPending = false;
        _drugLoadoutSchemaRejected = false;
    }

    // ==================== 设置/初始化 ====================

    public function packSettings():Object {
        var settings:Object = ReadRuntimeSettingsRaw();
        if (!settingsProtocolV2()) return settings;
        if (!settingsWriteAllowed()) throw new Error("settings_authority_unavailable");
        if (_settingsAuthority != null) settings = _settingsAuthority.sample(settings);
        if (settings == null || SettingsCanonical.encode(settings, _root.键值设定, true) == null)
            throw new Error("settings_authority_unavailable");
        return settings;
    }
    public function ReadRuntimeSettingsRaw():Object {
        var ws:WeatherSystem = WeatherSystem.getInstance();
        var sem:Object = _root.soundEffectManager;
        return {
            setGlobalVolume: sem.getGlobalVolume(),
            setBGMVolume: sem.getBGMVolume(),
            性能等级上限: _root.帧计时器.性能等级上限,
            是否阴影: _root.是否阴影,
            是否视觉元素: _root.是否视觉元素,
            cameraZoomToggle: _root.cameraZoomToggle,
            basicZoomScale: _root.basicZoomScale,
            开启昼夜系统: ws.enableDayNightCycle,
            暂停昼夜系统: ws.pauseDayNightCycle,
            使用滤镜渲染: ws.useFilterRendering,
            立绘类型: _root.立绘类型,
            jukeboxOverride: sem.getJukeboxOverride(),
            jukeboxTrueRandom: sem.getTrueRandom(),
            jukeboxPlayMode: sem.getPlayMode(),
            levelUpPolicy: _root.levelUpPolicy
        };
    }

    public function applySettings(s:Object):Void {
        // 仅偏好准入；设置应用绝不提交成长或重建当前角色。
        var policy:Object = s == undefined ? undefined : s.levelUpPolicy;
        _root.levelUpPolicy = policy === "transition" ? "transition" : "immediate";
        if (policy !== "immediate" && policy !== "transition") { _dirtyGeneration++; _settingsMigrationPending = true; }
        if (!s) return;
        if (!isNaN(s.setGlobalVolume)) _root.soundEffectManager.setGlobalVolume(s.setGlobalVolume);
        if (!isNaN(s.setBGMVolume)) _root.soundEffectManager.setBGMVolume(s.setBGMVolume);
        if (!isNaN(s.性能等级上限)) {
            var rawPerformance:Number = Number(s.性能等级上限);
            var cap:Number = Math.round(rawPerformance);
            cap = (cap >= 2) ? 1 : (cap < 0) ? 0 : cap;
            if (rawPerformance != cap) { _dirtyGeneration++; _settingsMigrationPending = true; }
            _root.帧计时器.性能等级上限 = cap;
        }
        if (s.cameraZoomToggle || s.cameraZoomToggle === false) _root.cameraZoomToggle = s.cameraZoomToggle;
        if (!isNaN(s.basicZoomScale)) _root.basicZoomScale = s.basicZoomScale;
        org.flashNight.arki.camera.HorizontalScroller.refreshConfiguration();
        if (s.是否阴影 || s.是否阴影 === false) _root.是否阴影 = s.是否阴影;
        if (s.是否视觉元素 || s.是否视觉元素 === false) _root.是否视觉元素 = s.是否视觉元素;
        var ws:WeatherSystem = WeatherSystem.getInstance();
        if (s.开启昼夜系统 || s.开启昼夜系统 === false) ws.setCycleEnabled(s.开启昼夜系统 === true);
        if (s.暂停昼夜系统 || s.暂停昼夜系统 === false) ws.setCyclePaused(s.暂停昼夜系统 === true);
        if (s.使用滤镜渲染 || s.使用滤镜渲染 === false) ws.useFilterRendering = s.使用滤镜渲染;
        if (s.立绘类型) _root.立绘类型 = s.立绘类型;
        var sem:Object = _root.soundEffectManager;
        if (s.jukeboxOverride || s.jukeboxOverride === false) sem.setJukeboxOverride(s.jukeboxOverride);
        if (s.jukeboxTrueRandom || s.jukeboxTrueRandom === false) sem.setTrueRandom(s.jukeboxTrueRandom);
        if (s.jukeboxPlayMode) sem.setPlayMode(s.jukeboxPlayMode);
    }

    /** 只读查询：设置读档归一是否仍未经过成功落盘。 */
    public function hasPendingSettingsMigration():Boolean {
        return _settingsMigrationPending;
    }

    /** 设置权威服务在读档外发现旧值时，通过同一 per-save latch 登记待持久化。 */
    public function markSettingsMigrationPending():Void {
        { _dirtyGeneration++; _settingsMigrationPending = true; }
    }

    /** focused fixture 与权威存盘协调使用；确认覆盖后清理。 */
    public function clearPendingSettingsMigration():Void {
        _settingsMigrationPending = false;
    }

    public function initInventory():Object {
        return {
            背包: new ArrayInventory(null, 50),
            装备栏: new EquipmentInventory(null),
            药剂栏: new DrugInventory(null, 8),
            仓库: new ArrayInventory(null, 1200),
            战备箱: new ArrayInventory(null, 400)
        };
    }

    public function initCollection():Object {
        return {
            材料: new DictCollection(null),
            情报: new InformationCollection(null)
        };
    }

    public static function pauseDiagnostics():Object {
        return SettingsAuthority.describePause(_instance != null, _instance._rewardCandidate != null, _instance._settingsAuthority);
    }
}
