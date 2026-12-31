/**
 * 路径: org/flashNight/arki/unit/Action/PickUp/PickUpManager.as
 */

import org.flashNight.neur.Event.*;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.aven.Coordinator.*;
import org.flashNight.arki.item.*;
import org.flashNight.arki.scene.CutsceneService;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.dialogue.NativeDialogueService;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.arki.unit.UnitComponent.Initializer.ElementComponent.ProgressValidator;
import org.flashNight.arki.unit.Action.PickUp.PickupEffectService;
import org.flashNight.naki.RandomNumberEngine.*;
import org.flashNight.naki.Sort.InsertionSort;

class org.flashNight.arki.unit.Action.PickUp.PickUpManager {
    
    private var count:Number;
    private var pickupItemDict:Object;
    private var dispatcher:Object; // LifecycleEventDispatcher

    /**
     * 查询一次性拾取物是否已经被当前角色领取。
     */
    public static function isOneTimeClaimed(claimId):Boolean {
        if (claimId == undefined || claimId == null || String(claimId).length == 0) return false;
        if (_root._saveExt == undefined || _root._saveExt.一次性领取 == undefined) return false;
        return Number(_root._saveExt.一次性领取[String(claimId)]) > 0;
    }

    /**
     * 在物品成功进入背包后登记一次性领取标记。
     */
    public static function claimOneTimePickup(claimId, source:Object):Boolean {
        if (claimId == undefined || claimId == null || String(claimId).length == 0) return true;
        if (source != null && (!samePickupAssets(source) || SaveManager.getInstance().hasRewardCommitPending())) {
            return false;
        }
        var extension:Object = _root._saveExt;
        if (extension == undefined) {
            extension = {};
            if (source != null) source.extension = extension;
            _root._saveExt = extension;
        }
        var ledger:Object = extension.一次性领取;
        if (ledger == undefined) {
            ledger = {};
            if (source != null) source.ledger = ledger;
            extension.一次性领取 = ledger;
        }
        if (source != null && !samePickupAssets(source)) return false;
        var key:String = String(claimId);
        if (Number(ledger[key]) > 0) return true;
        ledger[key] = 1;
        var saveOwner:Object = source == null ? _root.存档系统 : source.saveOwner;
        if (saveOwner != undefined) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(saveOwner);
        return source == null || samePickupAssets(source);
    }

    /**
     * 构造函数
     */
    public function PickUpManager() {
        this.count = 0;
        this.createPickupItemPool();
    }
    
    /**
     * 创建拾取物品池
     */
    public function createPickupItemPool():Void {
        this.pickupItemDict = {};
        this.dispatcher = new LifecycleEventDispatcher(_root.gameworld);
        
        var self:PickUpManager = this;
        EventCoordinator.addUnloadCallback(
            _root.gameworld, 
            function():Void {
                self.pickupItemDict = null;
                self.dispatcher.destroy();
            }
        );
    }

    
    private static function playerPickupWritesAllowed():Boolean {
        var save:SaveManager = SaveManager.getInstance();
        return !save.hasRewardCommitPending() && PlayerAssetTransaction.current() == null
            && save.settingsWriteAllowed();
    }

    private static function isReadyPickupActor(actor:Object, world:MovieClip):Boolean {
        return actor != null && actor._parent === world && actor.hp > 0
            && actor.是否为敌人 !== true && actor.__playerStatInitializing !== true
            && actor.__playerStatProjectionBlocked !== true;
    }

    private static function worldPickupInputAdmitted(world:MovieClip):Boolean {
        return _root.GameInput.isInputAdmitted() && world.__combatAdmitted !== false
            && !CutsceneService.blocksWorldInteraction() && !NativeDialogueService.hasActiveSession();
    }

    private static function samePickupAssets(source:Object):Boolean {
        return _root.存档系统 === source.saveOwner && _root.savePath === source.slot
            && _root._saveExt === source.extension && _root._saveExt.一次性领取 === source.ledger;
    }

    private static function samePickupActor(source:Object):Boolean {
        var world:MovieClip = _root.gameworld;
        var actor:MovieClip = source.actor;
        return isReadyPickupActor(actor, world) && actor.__cf7InputIdentity === source.actorIdentity
            && (!source.playerInput || world[_root.控制目标] === actor);
    }

    private function samePickupEntity(target:MovieClip, source:Object):Boolean {
        var world:MovieClip = _root.gameworld;
        return world.__stageReturnWorldIdentity === source.worldIdentity
            && _root.pickupItemManager === this && this.pickupItemDict === source.items
            && target._parent === world && source.items[source.index] === target
            && target.index === source.index;
    }

    private static function hasClaimedCopy(target:MovieClip, items:Object, world:MovieClip):Boolean {
        var id = target.一次性领取ID;
        if (id == null || String(id).length == 0) return false;
        // 未决的同 ID 实体仍在本池中时，沿用它的占用，避免从另一份配置重发。
        for (var key:String in items) {
            var other:MovieClip = items[key];
            if (other !== target && other._parent === world && other.__pickupClaimed === true
                    && String(other.一次性领取ID) === String(id)) return true;
        }
        return false;
    }

    public function pickup(target:MovieClip, 拾取者:Object, 播放拾取动画:Boolean):Object {
        var receipt:Object = {success:false, rejectedNoEffect:false, didFinishPickup:false};
        var world:MovieClip = _root.gameworld;
        var items:Object = this.pickupItemDict;
        var actor:Object = 拾取者 == undefined ? TargetCacheManager.findHero() : 拾取者;
        if (world == null || target == null || items == null || _root.pickupItemManager !== this
                || target._parent !== world || items[target.index] !== target
                || target.__pickupClaimed === true || !isReadyPickupActor(actor, world)
                || !playerPickupWritesAllowed()) return receipt;

        var source:Object = {worldIdentity:StageReturnFlow.worldIdentity(world), items:items,
            index:target.index, claimId:target.一次性领取ID, saveOwner:_root.存档系统,
            slot:_root.savePath, extension:_root._saveExt, ledger:_root._saveExt.一次性领取,
            actor:actor, actorIdentity:actor.__cf7InputIdentity, playerInput:拾取者 == undefined};
        if (PickUpManager.isOneTimeClaimed(source.claimId)) {
            target.__pickupClaimed = true;
            delete items[source.index];
            target.gotoAndPlay("消失");
            receipt.rejectedNoEffect = true;
            return receipt;
        }
        if (hasClaimedCopy(target, items, world)) return receipt;
        target.__pickupClaimed = true;

        var context:Object = {source:"pickup", reason:"world_pickup"};
        var placement:Object = {};
        var transaction:Object;
        var acquired:Boolean = false;
        var raised:Boolean = false;
        var preserve:Boolean = false;
        var pickupError;
        try {
            transaction = PlayerAssetTransaction.begin(context);
            acquired = receivePickup(target, 拾取者, source, context, placement);
        } catch (writeError) {
            raised = true;
            pickupError = writeError;
        }

        // 完整装备的容器首写发生在通知前，随后被监听器消费也仍是一次领取。
        var equipped:Boolean = placement.equipped != null && placement.wrote === true;
        var delivered:Boolean = acquired || equipped || placement.delivered === true;
        try {
            if (delivered) delivered = PickUpManager.claimOneTimePickup(source.claimId, source)
                && samePickupAssets(source);
            if (equipped) {
                PlayerAssetTransaction.markAuthorityWrite(transaction);
                var effect:Object = placement.equipped;
                PlayerAssetTransaction.recordEffect("gain", effect.kind, effect.name, effect.count, context);
            }
        } catch (settlementError) {
            if (!raised) pickupError = settlementError;
            raised = true;
            delivered = false;
        } finally {
            if (transaction != null) {
                preserve = placement.entered === true || placement.wrote === true
                    || PlayerAssetTransaction.hasAuthorityWrite(transaction);
                if (raised || PlayerAssetTransaction.current() !== transaction) {
                    placement.uncertain = true;
                    PlayerAssetTransaction.settleAfterException(transaction, preserve);
                }
                else if (preserve) PlayerAssetTransaction.commit(transaction);
                else PlayerAssetTransaction.rollback(transaction);
            }
        }

        if (delivered && samePickupAssets(source) && samePickupEntity(target, source)) {
            var recover:Function = EventBus.getInstance().createDispatchRecoveryToken();
            try {
                receipt.didFinishPickup = finishPickup(target, 拾取者, 播放拾取动画, source);
            } catch (projectionError) {
                recover();
                trace("[PickUpManager] committed pickup exit: " + projectionError);
            }
        } else if (!acquired && !preserve && placement.blocked !== true
                && samePickupAssets(source) && samePickupEntity(target, source)) {
            if (placement.retireNoEffect === true) {
                delete source.items[source.index];
                target.gotoAndPlay("消失");
            } else {
                target.__pickupClaimed = false;
            }
            receipt.rejectedNoEffect = !raised;
        }
        receipt.success = acquired && receipt.didFinishPickup && !raised
            && placement.uncertain !== true && samePickupAssets(source);
        if (raised) throw pickupError;
        return receipt;
    }

    private function receivePickup(target:MovieClip, picker:Object, source:Object, context:Object,
                                   placement:Object):Boolean {
        var name:String = target.物品名;
        var value:Number = Number(target.数量);
        var raw:Object = target.pickupItemData;
        if (raw != null) {
            if (String(raw.name) !== name || !ItemUtil.isItem(name)) return false;
            if (ItemUtil.isEquipment(name)) {
                value = Number(raw.value.level);
                if (!isFinite(value) || !(value > 0) || typeof raw.value != "object") return false;
                context.tier = String(raw.value.tier || "");
                placement.equipped = {kind:"equip", name:name, count:1};
                if (!picker && Key.isDown(_root.组合键)) {
                    context.reason = "quick_equip";
                    this.拾取并装备(name, value, raw, placement);
                }
                if (placement.entered !== true && placement.blocked !== true) {
                    if (!samePickupEntity(target, source) || !samePickupAssets(source) || !samePickupActor(source)
                            || SaveManager.getInstance().hasRewardCommitPending()) {
                        placement.blocked = true;
                        return false;
                    }
                    context.reason = "world_pickup";
                    var bag:Object = _root.物品栏.背包;
                    var slot:Number = Number(bag.getFirstVacancy());
                    if (slot > -1) BaseItem.placeFullEquipment(raw, bag, slot, placement);
                }
                if (placement.wrote !== true && placement.blocked !== true) _root.发布消息("物品栏空间不足，无法拾取！");
                return placement.wrote === true;
            }
            value = Number(raw.value);
        }
        if (!isFinite(value) || !(value > 0)) return false;

        if (name === "金钱" || name === "K点") {
            return receiveCurrency(target, name, value, source, placement);
        }
        if (ItemUtil.isInformation(name)) {
            var settlement:Object = ItemUtil.acquireReward([{name:name, value:value}], context, placement);
            if (!settlement.success) {
                _root.发布消息("情报结算失败，暂时无法拾取！");
                return false;
            }
            var conversion:Object = settlement.conversions[0];
            if (Number(conversion.accepted || 0) == 0 && Number(conversion.money || 0) == 0) {
                var message:String = picker && picker.名字 ? picker.名字 + "为你收集了" : "获得";
                message += name + "已达持有上限";
                if (Number(conversion.overflow || 0) > 0) message += "，超出部分不再重复计入";
                _root.发布消息(message + "。");
                placement.retireNoEffect = true;
                return false;
            }
            return true;
        }
        if (PickupEffectService.isInstantSupply(name)) {
            var alreadyClaimed:Boolean = target._supplyClaimed === true;
            placement.entered = true;
            var outcome:String = PickupEffectService.tryClaim(target);
            placement.wrote = outcome === "applied";
            placement.entered = placement.wrote || alreadyClaimed || outcome === "unknown";
            return placement.wrote;
        }

        if (raw == null && !picker && Key.isDown(_root.组合键)) {
            context.reason = "quick_equip";
            var equipment:Boolean = ItemUtil.isEquipment(name);
            placement.equipped = {kind:equipment ? "equip" : "item", name:name, count:equipment ? 1 : value};
            if (this.拾取并装备(name, value, null, placement)) return true;
            if (placement.entered === true || placement.blocked === true) return false;
            delete placement.equipped;
            if (!samePickupEntity(target, source) || !samePickupAssets(source) || !samePickupActor(source)
                    || SaveManager.getInstance().hasRewardCommitPending()) {
                placement.blocked = true;
                return false;
            }
            context.reason = "world_pickup";
        }
        var accepted:Boolean = ItemUtil.singleAcquire(name, value, context, placement);
        if (!accepted) _root.发布消息("物品栏空间不足，无法拾取！");
        return accepted;
    }

    private function receiveCurrency(target:MovieClip, name:String, value:Number, source:Object,
                                     placement:Object):Boolean {
        var balance:String = name === "金钱" ? "金钱" : "虚拟币";
        var before:Number = Number(_root[balance]);
        var after:Number = before + value;
        if (!isFinite(before) || !isFinite(after) || after - before !== value) return false;
        PlayerAssetTransaction.markDirtyRequired(source.saveOwner);
        if (!samePickupAssets(source) || !samePickupEntity(target, source) || !samePickupActor(source)
                || SaveManager.getInstance().hasRewardCommitPending() || Number(_root[balance]) !== before) {
            placement.blocked = true;
            return false;
        }
        var delta:Number;
        placement.entered = true;
        try {
            _root[balance] = after;
        } finally {
            if (samePickupAssets(source)) {
                delta = Number(_root[balance]) - before;
                placement.delivered = delta === value;
                if (isFinite(delta) && delta != 0) {
                    placement.wrote = true;
                    PlayerAssetTransaction.markAuthorityWrite(PlayerAssetTransaction.current());
                    if (delta > 0) PlayerAssetTransaction.recordEffect("gain",
                        name === "金钱" ? "money" : "kpoint", name, Math.min(delta, value),
                        {source:"pickup", reason:"world_pickup"});
                }
            }
        }
        return delta === value;
    }

    private function finishPickup(target:MovieClip, picker:Object, animate:Boolean, source:Object):Boolean {
        var name:String = target.物品名;
        delete source.items[source.index];
        target.gotoAndPlay("消失");
        _root.soundEffectManager.playSound("拾取音效.mp3");
        var world:MovieClip = _root.gameworld;
        if (world.__stageReturnWorldIdentity !== source.worldIdentity || !samePickupAssets(source)) return false;
        world.dispatcher.publish("Pickup", name);

        if (!picker && animate && _root.gameworld.__stageReturnWorldIdentity === source.worldIdentity
                && samePickupActor(source)) source.actor.拾取();
        return true;
    }

    /** 快捷装备沿同一条首写路径保留完整装备值或原普通物品构造值。 */
    public function 拾取并装备(itemName:String, value:Number, payload:Object, placement:Object):Boolean {
        if (placement == null) placement = {};
        var coordinator:org.flashNight.arki.unit.PlayerStatRefreshCoordinator =
            org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
        if (coordinator.equipmentTransition() != null) return false;
        var world:MovieClip = _root.gameworld;
        var actor:MovieClip = world[_root.控制目标];
        var source:Object = {worldIdentity:StageReturnFlow.worldIdentity(world), saveOwner:_root.存档系统,
            slot:_root.savePath, extension:_root._saveExt, ledger:_root._saveExt.一次性领取,
            actor:actor, actorIdentity:actor.__cf7InputIdentity, playerInput:true};
        var admission:Object = coordinator.flush("pickup_equipment_admission");
        if (!samePickupEquipmentOwner(source)) {
            placement.blocked = true;
            return false;
        }
        if (admission.status != "applied" && admission.status != "unchanged") return false;
        var itemData:Object = _root.getItemData(itemName);
        var type:String = itemData.type;
        var use:String = itemData.use;
        if (!use || (type != "武器" && type != "防具" && use != "手雷")
                || itemData.data.level > _root.等级) return false;
        var equipment:Object = _root.物品栏.装备栏;
        var previous:Object = equipment.getItem(use);
        // 同名手雷仍由 ItemUtil 合并。
        if (use == "手雷" && previous.name == itemName) return false;
        var item:BaseItem = payload == null ? BaseItem.create(itemName, value) : BaseItem.createDetachedEquipment(payload);
        if (item == null || !equipment.isAddable(use, item)) return false;
        var mode:String = type == "武器" || use == "手雷" ? use : null;
        try {
            return equipPickupItem(item, equipment, use, previous, placement, source);
        } finally {
            if (placement.wrote === true && samePickupEquipmentOwner(source)) {
                projectCommittedEquipment(equipment.getItem(use) === item ? mode : null);
            }
        }
    }

    private static function samePickupEquipmentOwner(source:Object):Boolean {
        var world:MovieClip = _root.gameworld;
        return world.__stageReturnWorldIdentity === source.worldIdentity
            && world[_root.控制目标] === source.actor
            && source.actor.__cf7InputIdentity === source.actorIdentity
            && samePickupAssets(source) && !SaveManager.getInstance().hasRewardCommitPending();
    }

    /** 先完成两个槽位的权威写，再通知同步监听器。 */
    private static function equipPickupItem(item:BaseItem, equipment:Object, use:String, previous:Object,
                                            placement:Object, source:Object):Boolean {
        var bag:Object = _root.物品栏.背包;
        var slot:Number = previous == null ? -1 : Number(bag.getFirstVacancy());
        if (previous != null && (!(slot > -1) || bag.getItem(slot) != null)) return false;
        PlayerAssetTransaction.markDirtyRequired(source.saveOwner);
        if (!samePickupEquipmentOwner(source) || _root.物品栏.装备栏 !== equipment
                || _root.物品栏.背包 !== bag || equipment.getItem(use) !== previous
                || (previous != null && bag.getItem(slot) != null)) {
            placement.blocked = true;
            return false;
        }
        placement.entered = true;
        if (previous == null) {
            var placed:Boolean = equipment.add(use, item, placement);
            if (!placed && placement.wrote !== true) placement.entered = false;
            return placed;
        }
        if (!bag.transactionWrite(slot, previous)) {
            placement.entered = false;
            return false;
        }
        if (!equipment.transactionWrite(use, item)) {
            if (equipment.getItem(use) !== previous || !bag.transactionWrite(slot, null))
                throw new Error("pickup_equipment_rollback_unknown");
            placement.entered = false;
            return false;
        }
        placement.wrote = true;
        var recoverDispatch:Function = EventBus.getInstance().createDispatchRecoveryToken();
        try { bag.publishTransactionChange(slot, "added"); }
        catch (bagNoticeError) {
            placement.uncertain = true;
            recoverDispatch();
            trace("[PickUpManager] displaced equipment notice: " + bagNoticeError);
        }
        try { equipment.publishTransactionChange(use, "replaced"); }
        catch (equipNoticeError) {
            placement.uncertain = true;
            recoverDispatch();
            trace("[PickUpManager] new equipment notice: " + equipNoticeError);
        }
        return true;
    }

    /** 只投影已经完成的装备变化；失败后的恢复绝不再移动物品。 */
    private static function projectCommittedEquipment(mode:String):Void {
        if(_root.存档系统!=undefined) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        var c:org.flashNight.arki.unit.PlayerStatRefreshCoordinator=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
        var target:Object=_root.gameworld[_root.控制目标];
        var receipt:Object={context:c.contextToken(),world:org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld),actor:target,mode:mode};
        var result:Object;
        try {result=_root.刷新人物装扮(_root.控制目标);}
        catch(error) {trace("[PickUpManager] committed equipment projection: "+error);}
        if(receipt.context!==c.contextToken() || receipt.world!==org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)
                || _root.gameworld[_root.控制目标]!==target) return;
        var ticket:Object=c.equipmentTransition();
        if(ticket!=null && ticket.context===receipt.context && ticket.actor===target
                && ticket.owner===target.__legacyStatEquipmentOwner) {receipt.body=ticket.targetBody;receipt.ticket=ticket;}
        else if(result.status=="applied" || result.status=="unchanged") receipt.body=target.__playerStatBody;
        if(receipt.body==null || mode==null) return;
        target.__pickupEquipmentModeReceipt=receipt;
        resumePendingEquipmentMode(target);
    }
    /** 原 legacy owner 的显式恢复完成后才恢复原定模式；迟到/新体回执不执行。 */
    public static function resumePendingEquipmentMode(target:Object):Void {
        var receipt:Object=target.__pickupEquipmentModeReceipt;
        if(receipt==null) return;
        var c:org.flashNight.arki.unit.PlayerStatRefreshCoordinator=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
        if(receipt.context!==c.contextToken() || receipt.world!==org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)
                || receipt.actor!==target || target.__playerStatBody!==receipt.body
                || _root.gameworld[_root.控制目标]!==target) return;
        if(c.equipmentTransition()!=null || target.__playerStatFullReady!==receipt.body
                || target.__playerStatProjectionBlocked===true || target.__playerStatInitializing===true) return;
        var barrier:Object=c.flush("pickup_mode");
        if(barrier.status!="applied" && barrier.status!="unchanged") return;
        delete target.__pickupEquipmentModeReceipt;
        target.攻击模式切换(receipt.mode);
    }
    
    /**
     * 创建可拾取物
     */
    public function createCollectible(物品名:String, 数量:Number, X位置:Number, Y位置:Number, 是否飞出:Boolean,
                                      parameterObject:Object, creation:Object):Void {
        if (creation != null) creation.state = "not_created";
        // Lee攻入篇禁用场内拾取物创建，覆盖受击掉武器、原生帧脚本及换形态等旁路。
        // 赠送复活币直接进入本局库存，不经过场内拾取物；其他书籍、普通关卡不受影响。
        if (org.flashNight.arki.scene.LeeAssaultService.suppressesEnemyDrops()) return;
        if (!parameterObject) parameterObject = new Object();
        if (!ProgressValidator.meetsRequirements(parameterObject)) return;
        if (PickUpManager.isOneTimeClaimed(parameterObject.一次性领取ID)) return;

        if (数量 <= 0) {
            数量 = 1;
        }

        // 61计划只恢复带死亡来源标记的随机转换；固定货币仍保持精确数量。
        var bookCurrency:Boolean = org.flashNight.arki.scene.BookRunService.isBookStageContext();
        var type61Death:Boolean = bookCurrency && parameterObject.敌人死亡货币 === true
            && org.flashNight.arki.scene.Cf6Type61Service.isActive();
        var exactCurrency:Boolean = parameterObject.精确货币数量 === true || bookCurrency && 物品名 === "K点";
        if (物品名 === "金币") 物品名 = "金钱";
        if (物品名 === "金钱" && !exactCurrency && (!bookCurrency || type61Death)
                && LinearCongruentialEngine.instance.randomCheck(_root.打怪掉钱机率)) {
            物品名 = "K点";
        }

        // 根据等级对金币和K点掉落进行数量补正
        if (!exactCurrency && 物品名 === "K点"){
            if (数量 < 10){
                数量 += 10;
            }
            if (!_root.isEasyMode()){
                var 数量上限 = 50 + _root.等级 * _root.等级 * 10;
                if (数量 > 数量上限){
                    数量 = 数量上限 + random((数量 - 数量上限) / 100);
                }
                if (_root.isChallengeMode()){
                    数量 = Math.floor(数量 * 0.5);
                }
            }
        }else if (!exactCurrency && 物品名 === "金钱"){
            if (数量 < 10){
                数量 += 10;
            }
            if (!_root.isEasyMode()){
                var 数量上限 = 50 + _root.等级 * 3000;
                if (数量 > 数量上限){
                    数量 = 数量上限 + random((数量 - 数量上限) / 5);
                }
                if (_root.isChallengeMode()){
                    数量 = Math.floor(数量 * 0.5);
                }
            }
        }
        
        var world:MovieClip = _root.gameworld;
        if (world == null || typeof world.attachMovie != "function") return;
        var pickupIndex:Number = this.count++;
        parameterObject.index = pickupIndex;
        parameterObject._x = X位置;
        parameterObject._y = Y位置;
        parameterObject.物品名 = 物品名;
        parameterObject.数量 = Number(数量);
        parameterObject.在飞 = Boolean(是否飞出);
        
        var manager:DepthManager = DepthManager.instance;
        var receipt:Object = manager.reserveAttachment(world, parameterObject);
        if (receipt === undefined) return;
        if (creation != null) creation.state = "unknown";
        var pickupItem:MovieClip = world.attachMovie(
            "可拾取物2", "可拾取物" + pickupIndex, receipt.depth, receipt.initial
        );
        if (!manager.acceptAttachment(pickupItem, receipt)) return;
        if (creation != null) creation.state = "created";

        // 抛物线只移动视觉位置，深度锚定在创建时的地面 Y。
        manager.updateDepth(pickupItem, Y位置);
        pickupItem.焦点高亮框.gotoAndPlay(
            LinearCongruentialEngine.instance.randomInteger(1, 59));
        
        // 创建可拾取物池
        if (this.dispatcher.isDestroyed() || this.dispatcher == null) {
            this.createPickupItemPool();
        }
        
        this.pickupItemDict[pickupIndex] = pickupItem;
        pickupItem.焦点高亮框._visible = false;
        
        var self:PickUpManager = this;
        
        var mousePickUpFunc:Function = function():Void {
            if (this.area == undefined) return;

            var hit:Boolean = false;
            if (_root.鼠标代理 != undefined && _root.鼠标代理.命中目标 != undefined) {
                hit = _root.鼠标代理.命中目标(this.area, false);
            } else {
                hit = this.area.hitTest(_root._xmouse, _root._ymouse, false);
            }

            if (hit) {
                self.pickup(this, null, false);
            }
        };
        
        if (_root.GameInput.passiveActive === true) {
            var worldIdentity:Object = StageReturnFlow.worldIdentity(world);
            pickupItem.hitArea = pickupItem.area;
            pickupItem.useHandCursor = false;
            pickupItem.onPress = function():Void {
                var activeWorld:MovieClip = _root.gameworld;
                if (activeWorld.__stageReturnWorldIdentity !== worldIdentity || this._parent !== activeWorld
                        || PauseManager.blocksMousePickupByPause() || !PickUpManager.worldPickupInputAdmitted(activeWorld)
                        || !_root.GameInput.isCurrentActor(activeWorld[_root.控制目标])) return;
                mousePickUpFunc.call(this);
            };
        } else {
            var pickUpFunc:Function = function():Void {
                var focusedObject:MovieClip = TargetCacheManager.findHero();
                var mc:MovieClip = this.焦点高亮框;
                mc.play();
                this.焦点高亮框._visible = true;

                if (Math.abs(this.Z轴坐标 - focusedObject.Z轴坐标) < 50 &&
                    focusedObject.area.hitTest(this.area)) {
                    self.pickup(this, null, true);
                }
            };

            var resetFunc:Function = function():Void {
                var mc:MovieClip = this.焦点高亮框;
                mc.stop();
                mc._visible = false;
            };

            this.dispatcher.subscribeGlobal("interactionKeyDown", pickUpFunc, pickupItem);
            this.dispatcher.subscribeGlobal("interactionKeyUp", resetFunc, pickupItem);
            this.dispatcher.subscribeGlobal("interactionMouseDown", mousePickUpFunc, pickupItem);
        }

        // 可拾取物内部函数
        pickupItem.itemData = _root.getItemData(物品名 === "金钱" ? "金币" : 物品名);
        pickupItem.displayName = pickupItem.itemData.displayname;
    }
    
    /**
     * 获取当前拾取物数量
     */
    public function setKeyboardHighlight(world:MovieClip, enabled:Boolean):Void {
        if (this.pickupItemDict == null) return;
        for (var key:String in this.pickupItemDict) {
            var target:MovieClip = this.pickupItemDict[key];
            if (target._parent !== world || target.__pickupClaimed === true) continue;
            var highlight:MovieClip = target.焦点高亮框;
            if (enabled) highlight.play();
            else highlight.stop();
            highlight._visible = enabled;
        }
    }

    private static function keyboardTargetDistance(target:MovieClip, actor:MovieClip, world:MovieClip):Number {
        if (target._parent !== world || target.__pickupClaimed === true || target.area == null) {
            return Number.POSITIVE_INFINITY;
        }
        var dz:Number = Math.abs(target.Z轴坐标 - actor.Z轴坐标);
        var distance:Number = Math.abs(target._x - actor._x) + dz;
        if (!(dz < 50) || (distance - distance) != 0 || !actor.area.hitTest(target.area)) {
            return Number.POSITIVE_INFINITY;
        }
        return distance;
    }

    private static function comparePickupCandidates(left:Object, right:Object):Number {
        return left.distance === right.distance ? left.index - right.index : left.distance - right.distance;
    }

    private function keyboardPickupAdmitted(source:Object):Boolean {
        var world:MovieClip = _root.gameworld;
        var input:Object = _root.GameInput;
        return source.worldIdentity != null && world.__stageReturnWorldIdentity === source.worldIdentity
            && _root.pickupItemManager === this && this.pickupItemDict === source.items
            && _root.存档系统 === source.saveOwner && _root.savePath === source.slot
            && !_root.暂停 && source.actor.area != null && samePickupActor(source) && input.isCurrentActor(source.actor)
            && input === source.input && input.isInputCurrent(source.epoch, source.cancelSerial, source.config)
            && worldPickupInputAdmitted(world) && playerPickupWritesAllowed();
    }

    public function pickUpKeyboard(world:MovieClip, actor:MovieClip):Boolean {
        var items:Object = this.pickupItemDict;
        if (items == null || actor.area == null) return false;
        var input:Object = _root.GameInput;
        var source:Object = {worldIdentity:world.__stageReturnWorldIdentity, items:items,
            actor:actor, actorIdentity:actor.__cf7InputIdentity, playerInput:true,
            saveOwner:_root.存档系统, slot:_root.savePath,
            input:input, epoch:input.getKeyboardEpoch(), cancelSerial:input.getCancelSerial(), config:input.configInc};
        if (!keyboardPickupAdmitted(source)) return true;

        var candidates:Array = [];
        for (var key:String in items) {
            var target:MovieClip = items[key];
            var index:Number = target.index;
            if ((index - index) != 0 || items[index] !== target) continue;
            var distance:Number = keyboardTargetDistance(target, actor, world);
            if (distance < Number.POSITIVE_INFINITY) {
                candidates.push({target:target, index:index, distance:distance});
            }
        }
        if (candidates.length == 0) return false;
        InsertionSort.sort(candidates, PickUpManager.comparePickupCandidates);

        var didFinishPickup:Boolean = false;
        for (var i:Number = 0; i < candidates.length; i++) {
            if (!keyboardPickupAdmitted(source)) break;
            var candidate:Object = candidates[i];
            target = candidate.target;
            if (items[candidate.index] !== target || target.index !== candidate.index
                    || keyboardTargetDistance(target, actor, world) === Number.POSITIVE_INFINITY) continue;
            var receipt:Object;
            try {
                // null 保持玩家拾取及快捷装备语义；动作在这次输入结束时合并。
                receipt = this.pickup(target, null, false);
            } catch (pickupError) {
                trace("[PickUpManager] keyboard pickup stopped: " + pickupError);
                break;
            }
            if (receipt.didFinishPickup === true) didFinishPickup = true;
            if (receipt.success !== true && receipt.rejectedNoEffect !== true) break;
        }
        if (didFinishPickup && keyboardPickupAdmitted(source)) actor.拾取();
        return true;
    }

    public function getCount():Number {
        return this.count;
    }
    
    /**
     * 获取拾取物字典
     */
    public function getPickupItemDict():Object {
        return this.pickupItemDict;
    }
    
    /**
     * 清理资源
     */
    public function destroy():Void {
        if (this.dispatcher) {
            this.dispatcher.destroy();
            this.dispatcher = null;
        }
        this.pickupItemDict = null;
    }
}
