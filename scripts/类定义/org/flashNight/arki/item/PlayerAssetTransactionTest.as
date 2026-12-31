import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.arki.item.PlayerAssetWireProjector;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.achievement.AchievementService;
import org.flashNight.arki.task.TaskUtil;
import org.flashNight.arki.task.TaskPanelService;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.LifecycleEventDispatcher;

/**
 * PlayerAssetTransaction 的提交回执契约测试。
 */
class org.flashNight.arki.item.PlayerAssetTransactionTest {

    private var testPassed:Number;
    private var testFailed:Number;

    public function PlayerAssetTransactionTest() {
        testPassed = 0;
        testFailed = 0;
    }

    public static function runAllTests():Void {
        var admission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        try {
            runIsolatedTests();
        } finally {
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(admission);
        }
    }

    private static function runIsolatedTests():Void {
        var suite:PlayerAssetTransactionTest = new PlayerAssetTransactionTest();
        trace("=== PlayerAssetTransactionTest start ===");
        suite.testImplicitCommit();
        suite.testExplicitRollback();
        suite.testAssetSnapshotReadback();
        suite.testAggregateAndDirection();
        suite.testNestedCommit();
        suite.testEquipmentQuantitySemantics();
        suite.testOwnershipDeltaProjection();
        suite.testInvalidEffects();
        suite.testDetachedReceipt();
        suite.testProgressionExcluded();
        suite.testOperationScopedMerge();
        suite.testCurrencyDeltas();
        suite.testWireProjection();
        suite.testStrongSaveFinality();
        suite.testExplicitStrongSaveFence();
        suite.testConsumerFailureIsolated();
        suite.testImplicitExceptionDoesNotPoisonStack();
        suite.testAcquireExceptionOwnsOnlyImplicitFrame();
        suite.testSubmitMissingSaveFailsBeforeWrite();
        suite.testForeignOwnersFailBeforeWrite();
        suite.testSubmitListenerFaultCommitsExactPartialAndRecovers();
        suite.testAcquireItemAddedFaultRecoversDispatchAndFrame();
        suite.testAchievementListenerFaultLatchesClaimAndRecovers();
        // Quest 已由 RewardStashServiceTest 的 durable candidate/重试/实例栅栏回归负责。
        suite.testTaskFinishPostCommitProjectionFailureResponds();
        suite.testExplicitExceptionSettlement();
        PlayerAssetTransaction.resetForTests();
        trace("PlayerAssetTransactionTest Tests Passed: " + suite.testPassed);
        trace("PlayerAssetTransactionTest Tests Failed: " + suite.testFailed);
        trace("=== PlayerAssetTransactionTest end ===");
    }

    private function captureInto(target:Array):Function {
        return function(receipt:Object):Void {
            target.push(receipt);
        };
    }

    private function testAssetSnapshotReadback():Void {
        var oldBag:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var oldExt:Object = _root._saveExt;
        var hadExt:Boolean = Object.prototype.hasOwnProperty.call(_root, "_saveExt");
        try {
            var bag:Object = {count:1};
            bag.toObject = function():Object { return {count:this.count}; };
            bag.setItems = function(value:Object):Void { this.count = value.count; };
            _root.物品栏 = {背包:bag};
            _root.收集品栏 = {};
            _root.存档系统 = {dirtyMark:false};
            delete _root._saveExt;
            var snapshot:Object = ItemUtil.capturePlayerAssetSnapshot();
            _root._saveExt = {drugLoadout:{version:3}};
            assert(ItemUtil.restorePlayerAssetSnapshot(snapshot)
                && !Object.prototype.hasOwnProperty.call(_root, "_saveExt"),
                "restore removes a drug-only parent created by acquisition");
            var ext:Object = {other:17};
            _root._saveExt = ext;
            snapshot = ItemUtil.capturePlayerAssetSnapshot();
            ext.drugLoadout = {version:3}; ext.other = 21;
            assert(ItemUtil.restorePlayerAssetSnapshot(snapshot) && ext.other == 21
                && !Object.prototype.hasOwnProperty.call(ext, "drugLoadout"),
                "previously absent drug feature stays absent and unrelated fields survive");
            ext.drugLoadout = {version:99, future:[{key:3}], __unknown:"untouched"};
            snapshot = ItemUtil.capturePlayerAssetSnapshot();
            ext.drugLoadout.future[0].key = 9; delete ext.drugLoadout.__unknown;
            assert(ItemUtil.restorePlayerAssetSnapshot(snapshot) && ext.drugLoadout.version === 99
                && ext.drugLoadout.future[0].key === 3 && ext.drugLoadout.__unknown === "untouched",
                "raw future drug feature restores unknown fields and nested values");
            var other:Object = {drugLoadout:{version:100}};
            _root._saveExt = other;
            assert(!ItemUtil.restorePlayerAssetSnapshot(snapshot) && _root._saveExt === other
                && other.drugLoadout.version === 100 && _root.存档系统.dirtyMark === true,
                "foreign save extension is preserved and rollback retains dirty");
            _root._saveExt = ext;
            _root.物品栏.背包 = {count:4};
            assert(!ItemUtil.restorePlayerAssetSnapshot(snapshot) && _root.物品栏.背包.count === 4,
                "foreign collection cannot be reported as an exact rollback");
            _root.物品栏.背包 = bag;
            bag.setItems = function(value:Object):Void {};
            bag.count = 2;
            assert(!ItemUtil.restorePlayerAssetSnapshot(snapshot) && bag.count === 2
                && _root.存档系统.dirtyMark === true,
                "silent setItems rejection fails readback and keeps recovery dirty");
            bag.count = 1;
            delete _root._saveExt;
            snapshot = ItemUtil.capturePlayerAssetSnapshot();
            _root._saveExt = {drugLoadout:{version:3}, other:7};
            assert(!ItemUtil.restorePlayerAssetSnapshot(snapshot) && _root._saveExt.other === 7,
                "restoring an absent parent never deletes another feature");
        } finally {
            _root.物品栏 = oldBag; _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
            if (hadExt) _root._saveExt = oldExt; else delete _root._saveExt;
        }
    }

    private function testImplicitCommit():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.recordEffect("gain", "item", "急救包", 2,
            {source:"npc_shop_purchase", reason:"purchase"});

        assert(receipts.length == 1, "隐式事务只发布一张回执", "count=" + receipts.length);
        var receipt:Object = receipts[0];
        assert(receipt.version == 1, "提交回执显式携带 v1 版本");
        assert(receipt.effects.length == 1, "隐式事务包含唯一 effect", "effects=" + receipt.effects.length);
        assert(receipt.effects[0].direction == "gain", "获得方向被保留");
        assert(receipt.effects[0].source == "npc_shop_purchase", "来源被保留");
        assert(receipt.effects[0].count == 2, "正数 magnitude 被保留");
    }

    private function testExplicitRollback():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var transaction:Object = PlayerAssetTransaction.begin(
            {source:"crafting", reason:"craft"});
        PlayerAssetTransaction.recordEffect("loss", "material", "强化石", 3, null);
        assert(receipts.length == 0, "显式事务提交前不发布");
        assert(PlayerAssetTransaction.rollback(transaction), "显式事务可以回滚");
        assert(receipts.length == 0, "回滚事务零播报");
        assert(PlayerAssetTransaction.current() == null, "回滚后事务栈为空");
    }

    private function testAggregateAndDirection():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var transaction:Object = PlayerAssetTransaction.begin(
            {operationId:"craft-7", source:"crafting", reason:"craft"});
        PlayerAssetTransaction.recordEffect("loss", "material", "强化石", 2, null);
        PlayerAssetTransaction.recordEffect("loss", "material", "强化石", 3, null);
        PlayerAssetTransaction.recordEffect("gain", "item", "急救包", 1, null);
        var receipt:Object = PlayerAssetTransaction.commit(transaction);

        assert(receipts.length == 1, "复合事务只发布一次");
        assert(receipt.operationId == "craft-7", "调用方 operationId 被保留");
        assert(receipt.effects.length == 2, "同方向同资产聚合，反方向分离");
        assert(receipt.effects[0].count == 5, "重复材料损失在事务内精确聚合");
        assert(receipt.effects[1].direction == "gain", "产物获得与材料损失并存");
    }

    private function testNestedCommit():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var outer:Object = PlayerAssetTransaction.begin(
            {source:"npc_shop_purchase", reason:"checkout"});
        var inner:Object = PlayerAssetTransaction.begin(
            {source:"npc_shop_purchase", reason:"purchase"});
        PlayerAssetTransaction.recordEffect("gain", "item", "绷带", 2, null);
        PlayerAssetTransaction.commit(inner);
        assert(receipts.length == 0, "内层提交只合并到外层");
        PlayerAssetTransaction.recordEffect("loss", "money", "金钱", 100, null);
        PlayerAssetTransaction.commit(outer);
        assert(receipts.length == 1, "最外层提交才发布");
        assert(receipts[0].effects.length == 2, "父事务收到内层 effect");
    }

    private function testEquipmentQuantitySemantics():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var transaction:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"reward"});
        PlayerAssetTransaction.recordItems("gain", [
            {name:"测试装备", value:13, kind:"equip"},
            {name:"测试装备", value:2, kind:"equip", isQuantity:true}
        ], null);
        PlayerAssetTransaction.commit(transaction);

        assert(receipts[0].effects.length == 1, "同名装备 effect 聚合");
        assert(receipts[0].effects[0].count == 3,
            "装备强化值按一件、数量语法按件数解释");
    }

    private function testOwnershipDeltaProjection():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.recordItems("gain", [
            {name:"测试配件", value:5, kind:"material", ownershipDelta:2},
            {name:"归还配件", value:3, kind:"material", ownershipDelta:0}
        ], {source:"npc_shop_purchase", reason:"trade_commit"});

        assert(receipts.length == 1 && receipts[0].effects.length == 1,
            "纯位置迁移不生成获得 effect");
        assert(receipts[0].effects[0].count == 2,
            "复合写入只发布真实所有权增量");
    }

    private function testInvalidEffects():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.recordEffect("sideways", "item", "急救包", 1, null);
        PlayerAssetTransaction.recordEffect("gain", "item", "急救包", 0, null);
        PlayerAssetTransaction.recordEffect("loss", "item", "急救包", -1, null);
        PlayerAssetTransaction.recordEffect("gain", "item", "急救包", 1.5, null);
        assert(receipts.length == 0, "非法方向或 magnitude 不发布");
    }

    private function testDetachedReceipt():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var entry:Object = {name:"能量电池", value:2, kind:"item"};
        var context:Object = {source:"skill_cost", reason:"skill"};
        PlayerAssetTransaction.recordItems("loss", [entry], context);
        entry.name = "被篡改";
        entry.value = 999;
        context.source = "被篡改";

        assert(receipts[0].effects[0].name == "能量电池", "回执不持有输入对象引用");
        assert(receipts[0].effects[0].count == 2, "回执数量不受输入后改写影响");
        assert(receipts[0].effects[0].source == "skill_cost", "回执上下文已脱离可变对象");
    }

    private function testProgressionExcluded():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.recordItems("gain", [
            {name:"经验值", value:500},
            {name:"技能点", value:3},
            {name:"金币", value:20}
        ], {source:"level_reward", reason:"reward"});

        assert(receipts.length == 1, "含物资的进度奖励仍发布一张回执");
        assert(receipts[0].effects.length == 1, "经验与技能点不混入物资聚合");
        assert(receipts[0].effects[0].kind == "money", "金币归一为货币 kind");
        assert(receipts[0].effects[0].name == "金钱", "金币展示名归一为金钱");
    }

    private function testOperationScopedMerge():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var transaction:Object = PlayerAssetTransaction.begin(
            {operationId:"reload-11", source:"reload", reason:"reload",
                mergeScope:"operation"});
        PlayerAssetTransaction.recordEffect("loss", "item", "步枪弹匣", 1, null);
        PlayerAssetTransaction.commit(transaction);

        assert(receipts[0].effects[0].mergeScope == "reload-11",
            "operation mergeScope 绑定实际事务 id");
        assert(receipts[0].source == "reload", "回执保留事务级来源");
        assert(PlayerAssetTransaction.getLastCommittedReceiptForTest().operationId == "reload-11",
            "最后提交回执测试钩子返回 detached receipt");
    }

    private function testCurrencyDeltas():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.recordCurrencyDeltas(125, -7,
            {source:"npc_shop_purchase", reason:"checkout"});

        assert(receipts.length == 1, "两种货币变化共用一张回执");
        assert(receipts[0].effects.length == 2, "金钱与K点分别成为 effect");
        assert(receipts[0].effects[0].direction == "gain"
                && receipts[0].effects[0].count == 125,
            "正数 delta 归一为获得的正数 magnitude");
        assert(receipts[0].effects[1].direction == "loss"
                && receipts[0].effects[1].count == 7,
            "负数 delta 归一为失去的正数 magnitude");
        assert(receipts[0].effects[1].kind == "kpoint",
            "K点保留独立的货币 kind");
    }

    private function testWireProjection():Void {
        var message:Object = PlayerAssetWireProjector.buildMessage({
            version:1,
            direction:"loss",
            kind:"item",
            itemKey:"5.56mm弹匣",
            name:"步枪弹匣",
            count:1,
            source:"reload",
            icon:"步枪弹匣",
            tier:"二阶",
            operationId:"reload-31",
            mergeScope:"reload-31",
            reason:"reload",
            eliteLevel:2
        });
        assert(message.v == 1, "wire payload 保留 v1 版本");
        assert(message.direction == "loss" && message.count == 1,
            "wire payload 以正数 magnitude 表达 loss");
        assert(message.itemKey == "5.56mm弹匣" && message.name == "步枪弹匣",
            "wire payload 分离权威物品键与展示名");
        assert(message.operationId == "reload-31"
                && message.mergeScope == "reload-31" && message.reason == "reload",
            "wire payload 保留幂等与合并身份");
        assert(message.eliteLevel == undefined,
            "非击杀 payload 不误带精英等级");

        var consumed:Array = [];
        var failedIndexes:Array = [];
        PlayerAssetWireProjector.forEachEffect({effects:[
            {name:"坏投影"}, {name:"后续事实"}
        ]}, function(effect:Object, index:Number):Void {
            if (index == 0) throw "projection_failed";
            consumed.push(effect.name);
        }, function(error, index:Number):Void {
            failedIndexes.push(index);
        });
        assert(failedIndexes.length == 1 && failedIndexes[0] == 0,
            "逐 effect 投影单独报告失败下标");
        assert(consumed.length == 1 && consumed[0] == "后续事实",
            "单个 effect 异常不吞掉后续已提交事实");
    }

    private function testStrongSaveFinality():Void {
        PlayerAssetTransaction.resetForTests();
        var saveCount:Number = 0;
        var sequence:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            sequence.push("receipt");
        });
        PlayerAssetTransaction.setTestStrongSaveSink(function():Boolean {
            saveCount++;
            sequence.push("save");
            return true;
        });

        var transaction:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"quest_complete"});
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.recordEffect("gain", "money", "金钱", 10, null);
        assert(saveCount == 0, "事务内升级不会提前强制存盘");
        PlayerAssetTransaction.commit(transaction);
        assert(saveCount == 1, "最外层领域提交后只强制存盘一次");
        assert(sequence.length == 2 && sequence[0] == "save"
                && sequence[1] == "receipt",
            "升级强存盘先于可选消费者回执");
        assert(transaction.state === "committed" && transaction.strongSaveRequested === false,
                "根事务只兑现请求，不将普通申请冒充提交证明");

        var rolledBack:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"invalid_reward"});
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.rollback(rolledBack);
        assert(saveCount == 1, "回滚事务丢弃尚未生效的强存盘请求");

        var outer:Object = PlayerAssetTransaction.begin(
            {source:"achievement_reward", reason:"claim"});
        var inner:Object = PlayerAssetTransaction.begin(
            {source:"achievement_reward", reason:"reward"});
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.commit(inner);
        assert(saveCount == 1, "嵌套提交只把强存盘请求交给父事务");
        PlayerAssetTransaction.commit(outer);
        assert(saveCount == 2, "父事务最终提交后执行嵌套强存盘请求");

        PlayerAssetTransaction.requestStrongSave();
        assert(saveCount == 3, "无事务升级保持立即强制存盘行为");

        PlayerAssetTransaction.setTestStrongSaveSink(function():Boolean {
            saveCount++;
            return false;
        });
        var failedSave:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"save_retry"});
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.recordEffect("gain", "money", "金钱", 1, null);
        PlayerAssetTransaction.commit(failedSave);
        assert(failedSave.state === "committed" && failedSave.strongSaveRequested === false,
                "保存出口拒绝不重新执行或逆转已经发生的资产变更");
        assert(saveCount == 4,
            "强存盘失败只执行一次并交给既有 dirty 重试链");

        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.setTestStrongSaveSink(function() {
            throw "save_failed";
        });
        var thrownSave:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"save_exception"});
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.recordEffect("gain", "money", "金钱", 2, null);
        PlayerAssetTransaction.commit(thrownSave);
        assert(PlayerAssetTransaction.current() == null,
            "强存盘异常不泄漏事务栈");
        assert(thrownSave.state === "committed" && thrownSave.strongSaveRequested === false,
                "请求异常不改变事务结果也不留下二次请求");
        assert(receipts.length == 1 && receipts[0].effects[0].count == 2,
            "强存盘异常不吞掉已经提交的资产回执");
    }

    private function testExplicitStrongSaveFence():Void {
        PlayerAssetTransaction.resetForTests();
        var saveCount:Number = 0;
        PlayerAssetTransaction.setTestStrongSaveSink(function():Boolean {
            saveCount++;
            return true;
        });
        var outer:Object = PlayerAssetTransaction.begin({source:"test", reason:"outer"});
        var inner:Object = PlayerAssetTransaction.begin({source:"test", reason:"inner"});
        var denied:Boolean = !PlayerAssetTransaction.canCapture(null) && !PlayerAssetTransaction.canCapture(outer)
            && !PlayerAssetTransaction.canCapture(inner) && !PlayerAssetTransaction.parkForDurable(inner);
        PlayerAssetTransaction.rollback(inner);
        assert(denied && !PlayerAssetTransaction.canCapture(null) && !PlayerAssetTransaction.canCapture(inner)
                && PlayerAssetTransaction.canCapture(outer) && saveCount == 0 && PlayerAssetTransaction.current() === outer,
                "只有唯一的根事务能交出候选，错误请求没有副作用");
        var committed:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(committed));
        PlayerAssetTransaction.requestStrongSave();
        PlayerAssetTransaction.recordEffect("gain","money","金钱",10,null);
        assert(PlayerAssetTransaction.parkForDurable(outer) && PlayerAssetTransaction.current() == null
                && committed.length == 0 && saveCount == 0, "等待期间不发布资产回执");
        PlayerAssetTransaction.finishDurable(outer,true);
        PlayerAssetTransaction.finishDurable(outer,true);
        assert(committed.length == 1 && committed[0].effects[0].count == 10 && saveCount == 0,
            "重复确认只结束原事务一次，根请求已被本次完整快照覆盖");
        var discarded:Object = PlayerAssetTransaction.begin({source:"test",reason:"rejected"});
        PlayerAssetTransaction.recordEffect("loss","money","金钱",8,null);
        PlayerAssetTransaction.parkForDurable(discarded);
        PlayerAssetTransaction.finishDurable(discarded,false);
        assert(discarded.state == "rolled_back" && committed.length == 1 && saveCount == 0,
            "确定拒绝时只撤销回执，领域另行还原资产");
        assert(PlayerAssetTransaction.current() == null && PlayerAssetTransaction.canCapture(null),
            "候选完成后恢复普通保存资格");
    }

    private function testConsumerFailureIsolated():Void {
        PlayerAssetTransaction.resetForTests();
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            throw "consumer_failed";
        });

        PlayerAssetTransaction.recordEffect("gain", "item", "急救包", 1,
            {source:"pickup", reason:"pickup"});

        assert(PlayerAssetTransaction.current() == null,
            "消费者异常不泄漏事务栈");
        var committed:Object = PlayerAssetTransaction.getLastCommittedReceiptForTest();
        assert(committed != null && committed.effects.length == 1,
            "消费者异常不撤销已提交回执");
        assert(committed.effects[0].name == "急救包",
            "消费者故障时仍保留权威变化事实");
    }

    private function testImplicitExceptionDoesNotPoisonStack():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));

        var poison:Object = {};
        poison.addProperty("name", function() {
            throw "bad_asset_name";
        }, null);
        var threw:Boolean = false;
        try {
            PlayerAssetTransaction.recordItems("gain", [poison],
                {source:"pickup", reason:"bad_fixture"});
        } catch (error) {
            threw = true;
        }

        assert(threw, "隐式事务保留原始输入异常，不静默伪装成功");
        assert(PlayerAssetTransaction.current() == null,
            "隐式事务中途异常会立即清理自身栈帧");
        assert(receipts.length == 0, "失败的隐式事务不发布部分回执");

        PlayerAssetTransaction.recordEffect("gain", "item", "后续急救包", 1,
            {source:"pickup", reason:"recovery"});
        assert(receipts.length == 1
                && receipts[0].effects[0].name == "后续急救包",
            "异常后的下一条隐式事务仍可独立提交");
    }

    private function testAcquireExceptionOwnsOnlyImplicitFrame():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));

        var oldInventory:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var oldMoney = _root.金钱;
        var oldKpoint = _root.虚拟币;
        var emptyInventory:Object = {
            getIndexes:function():Array { return []; },
            getItemArray:function():Array { return []; },
            getVacancies:function(count:Number):Array { return []; }
        };
        var throwKpointSetter:Function = function(value:Number):Void {
            throw "acquire_kpoint_write_failed";
        };
        var fixedKpointGetter:Function = function():Number { return 50; };

        try {
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:emptyInventory,
                背包:emptyInventory
            };
            _root.收集品栏 = {材料:{}, 情报:{}};
            _root.存档系统 = {dirtyMark:false};
            _root.金钱 = 100;
            delete _root.虚拟币;
            _root.addProperty("虚拟币", fixedKpointGetter, throwKpointSetter);

            var implicitError = null;
            try {
                ItemUtil.acquire([
                    {name:"金币", value:5},
                    {name:"K点", value:1}
                ], {source:"pickup", reason:"implicit_acquire_failure"});
            } catch (error) {
                implicitError = error;
            }
            assert(implicitError == "acquire_kpoint_write_failed",
                "acquire 隐式事务原样传播首个权威写后异常");
            assert(PlayerAssetTransaction.current() == null,
                "acquire 中途异常只清理自身隐式事务栈帧");
            assert(_root.金钱 == 105 && _root.存档系统.dirtyMark === true,
                "acquire 在首写前标脏，后续异常不会留下未标脏的部分权威状态");
            assert(receipts.length == 1 && receipts[0].effects.length == 1
                    && receipts[0].effects[0].name == "金钱"
                    && receipts[0].effects[0].count == 5
                    && receipts[0].effects[0].kind == "money",
                "acquire 中途异常只发布已实写金币，未发生 K点不进 receipt");

            delete _root.虚拟币;
            _root.虚拟币 = 50;
            _root.存档系统.dirtyMark = false;
            var outer:Object = PlayerAssetTransaction.begin(
                {source:"crafting", reason:"explicit_outer"});
            PlayerAssetTransaction.recordEffect("loss", "material", "外层既有材料", 1,
                {source:"crafting", reason:"explicit_outer"});
            delete _root.虚拟币;
            _root.addProperty("虚拟币", fixedKpointGetter, throwKpointSetter);
            var explicitError = null;
            try {
                ItemUtil.acquire([
                    {name:"金币", value:5},
                    {name:"K点", value:1}
                ], {source:"crafting", reason:"explicit_acquire_failure"});
            } catch (outerError) {
                explicitError = outerError;
            }
            assert(explicitError == "acquire_kpoint_write_failed"
                    && PlayerAssetTransaction.current() === outer
                    && outer.state == "open",
                "acquire 异常不越权回滚调用方显式外层事务");
            assert(outer.effects.length == 2
                    && outer.effects[0].name == "外层既有材料"
                    && outer.effects[1].name == "金钱"
                    && outer.effects[1].count == 5
                    && receipts.length == 1
                    && _root.金钱 == 110 && _root.存档系统.dirtyMark === true,
                "显式外层保留既有 effect 与已实写金币，不注入未发生 K点");
            assert(PlayerAssetTransaction.rollback(outer)
                    && PlayerAssetTransaction.current() == null,
                "显式领域调用方仍拥有外层事务的恢复与回滚决定权");

            delete _root.虚拟币;
            _root.虚拟币 = 50;
            _root.存档系统.dirtyMark = false;
            var recovered:Boolean = ItemUtil.acquire(
                [{name:"金币", value:1}],
                {source:"pickup", reason:"post_failure_recovery"});
            assert(recovered && PlayerAssetTransaction.current() == null
                    && receipts.length == 2
                    && receipts[1].effects.length == 1
                    && receipts[1].effects[0].name == "金钱"
                    && receipts[1].effects[0].count == 1,
                "异常后的下一次 acquire 仍能建立、提交并清空独立隐式事务");
        } finally {
            PlayerAssetTransaction.resetForTests();
            delete _root.虚拟币;
            _root.虚拟币 = oldKpoint;
            _root.金钱 = oldMoney;
            _root.物品栏 = oldInventory;
            _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
        }
    }

    private function testSubmitMissingSaveFailsBeforeWrite():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var oldInventory:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var bag:ArrayInventory = new ArrayInventory({}, 4);
        var drugs:ArrayInventory = new ArrayInventory({}, 4);
        bag.add(0, new BaseItem("无存档扣除物", 2, 1));

        try {
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:drugs,
                背包:bag
            };
            _root.收集品栏 = {材料:{}, 情报:{}};
            delete _root.存档系统;

            var submitError = null;
            try {
                ItemUtil.submit([{name:"无存档扣除物", value:1}],
                    {source:"quest_turn_in", reason:"missing_save_system"});
            } catch (error) {
                submitError = error;
            }
            assert(submitError != null,
                "submit 在存档系统缺失时于首个资产写前 fail-fast");
            assert(bag.getItem("0") != null && bag.getItem("0").value == 2,
                "存档系统缺失不会留下未标脏的真实扣除");
            assert(PlayerAssetTransaction.current() == null && receipts.length == 0,
                "首写前失败会清理隐式 frame 且不发布幽灵 loss");
        } finally {
            PlayerAssetTransaction.resetForTests();
            _root.物品栏 = oldInventory;
            _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
        }
    }

    private function testForeignOwnersFailBeforeWrite():Void {
        var hadSaveOwner:Boolean = Object.prototype.hasOwnProperty.call(_root, "存档系统");
        var savedOwner:Object = _root.存档系统;
        var receipts:Array = [];
        var bag:ArrayInventory = new ArrayInventory({}, 4);
        bag.add(0, new BaseItem("存档归属扣除物", 2, 1));
        var previous:Object = {dirtyMark:false};
        var active:Object = {dirtyMark:false};
        var unrelated:Object = {dirtyMark:false};
        PlayerAssetTransaction.resetForTests();
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        try {
            _root.存档系统 = previous;
            PlayerAssetTransaction.markDirtyRequired(previous);
            _root.存档系统 = active;
            var manager:Object = org.flashNight.neur.Server.SaveManager.getInstance();
            var generation:Number = manager["_dirtyGeneration"];
            var candidates:Array = [previous, unrelated];
            for (var i:Number = 0; i < candidates.length; i++) {
                var reason:String = "";
                try {
                    PlayerAssetTransaction.markDirtyRequired(candidates[i]);
                    bag.addValue("0", -1);
                } catch (error) {
                    reason = String(error.message);
                }
                assert(reason == "player_asset_dirty_mark_failed"
                        && previous.dirtyMark === true && unrelated.dirtyMark === false
                        && _root.存档系统 === active && active.dirtyMark === false
                        && manager["_dirtyGeneration"] == generation
                        && bag.getItem("0").value == 2 && receipts.length == 0
                        && PlayerAssetTransaction.current() == null,
                    (i == 0 ? "已标脏的旧 owner" : "无关 owner") + "在首个资产写前拒绝且不污染当前存档");
            }
        } finally {
            if (hadSaveOwner) _root.存档系统 = savedOwner;
            else delete _root.存档系统;
            PlayerAssetTransaction.resetForTests();
        }
    }

    private function testSubmitListenerFaultCommitsExactPartialAndRecovers():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));

        var oldInventory:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var bag:ArrayInventory = new ArrayInventory({}, 4);
        var drugs:ArrayInventory = new ArrayInventory({}, 4);
        bag.add(0, new BaseItem("监听扣除物", 3, 1));
        bag.add(1, new BaseItem("后续独立物", 2, 1));
        bag.add(2, new BaseItem("监听移除物", 1, 1));
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__assetSubmitListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemValueChanged", function():Void {
            throw "submit_listener_failed";
        });

        try {
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:drugs,
                背包:bag
            };
            _root.收集品栏 = {材料:{}, 情报:{}};
            _root.存档系统 = {dirtyMark:false};

            var submitError = null;
            try {
                ItemUtil.submit([{name:"监听扣除物", value:1}],
                    {source:"quest_turn_in", reason:"listener_fault"});
            } catch (error) {
                submitError = error;
            }
            assert(submitError == "submit_listener_failed",
                "submit 保留同步监听器 let-it-crash 原始异常");
            assert(bag.getItem("0").value == 2 && _root.存档系统.dirtyMark === true,
                "submit 在监听器可见首写前标脏并保留已经发生的扣除");
            assert(PlayerAssetTransaction.current() == null,
                "监听器异常后的隐式 submit frame 已完成清栈");
            assert(receipts.length == 1 && receipts[0].effects.length == 1
                    && receipts[0].effects[0].direction == "loss"
                    && receipts[0].effects[0].name == "监听扣除物"
                    && receipts[0].effects[0].count == 1,
                "listener-fault receipt 只包含 before/after 证明的真实扣除");

            bag.setDispatcher(null);
            dispatcher = new LifecycleEventDispatcher(holder);
            bag.setDispatcher(dispatcher);
            dispatcher.subscribe("ItemRemoved", function():Void {
                throw "submit_removed_listener_failed";
            });
            _root.存档系统.dirtyMark = false;
            var removedError = null;
            try {
                ItemUtil.submit([{name:"监听移除物", value:1}],
                    {source:"quest_turn_in", reason:"removed_listener_fault"});
            } catch (removeError) {
                removedError = removeError;
            }
            var repairedIndexes:Array = bag.getIndexes();
            assert(removedError == "submit_removed_listener_failed"
                    && bag.getItem("2") == null
                    && repairedIndexes.length == 2
                    && repairedIndexes[0] == 0 && repairedIndexes[1] == 1
                    && _root.存档系统.dirtyMark === true
                    && PlayerAssetTransaction.current() == null,
                "ItemRemoved 监听器异常保留实扣并立即修复派生索引/事务栈");
            assert(receipts.length == 2 && receipts[1].effects.length == 1
                    && receipts[1].effects[0].direction == "loss"
                    && receipts[1].effects[0].name == "监听移除物"
                    && receipts[1].effects[0].count == 1,
                "ItemRemoved fault receipt 只包含已真实移除的一件物品");

            bag.setDispatcher(null);
            _root.存档系统.dirtyMark = false;
            var recovered:Boolean = ItemUtil.submit(
                [{name:"后续独立物", value:1}],
                {source:"skill_cost", reason:"post_listener_recovery"});
            assert(recovered && bag.getItem("1").value == 1
                    && _root.存档系统.dirtyMark === true
                    && PlayerAssetTransaction.current() == null,
                "监听器故障后的下一次 submit 独立写入、标脏并清栈");
            assert(receipts.length == 3 && receipts[2].effects.length == 1
                    && receipts[2].effects[0].name == "后续独立物"
                    && receipts[2].effects[0].source == "skill_cost",
                "下一事务不与故障 frame 的 effect 合并");
        } finally {
            bag.setDispatcher(null);
            holder.removeMovieClip();
            PlayerAssetTransaction.resetForTests();
            _root.物品栏 = oldInventory;
            _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
        }
    }

    private function testAcquireItemAddedFaultRecoversDispatchAndFrame():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        var oldInventory:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var oldItemData:Object = ItemUtil.itemDataDict;
        var oldEquipment:Object = ItemUtil.equipmentDict;
        var oldMaterials:Object = ItemUtil.materialDict;
        var oldInformation:Object = ItemUtil.informationMaxValueDict;
        var bag:ArrayInventory = new ArrayInventory({}, 4);
        var drugs:ArrayInventory = new ArrayInventory({}, 4);
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__assetAcquireListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "acquire_item_added_failed";
        });

        try {
            ItemUtil.itemDataDict = {监听获得物:{name:"监听获得物", use:"消耗品"}};
            ItemUtil.equipmentDict = {};
            ItemUtil.materialDict = {};
            ItemUtil.informationMaxValueDict = {};
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:drugs,
                背包:bag
            };
            _root.收集品栏 = {材料:{}, 情报:{}};
            _root.存档系统 = {dirtyMark:false};

            var acquireError = null;
            try {
                ItemUtil.acquire([{name:"监听获得物", value:1}],
                    {source:"pickup", reason:"listener_fault"});
            } catch (error) {
                acquireError = error;
            }
            assert(acquireError == "acquire_item_added_failed",
                "acquire 保留 ItemAdded 监听器原始异常");
            assert(bag.getItem("0") != null && bag.getItem("0").name == "监听获得物"
                    && _root.存档系统.dirtyMark === true,
                "ItemAdded 异常时实际获得已先标脏且不伪装资产回滚");
            assert(PlayerAssetTransaction.current() == null,
                "ItemAdded 异常恢复 EventBus depth 并只清理 acquire 自有隐式 frame");
            assert(receipts.length == 1 && receipts[0].effects.length == 1
                    && receipts[0].effects[0].direction == "gain"
                    && receipts[0].effects[0].name == "监听获得物"
                    && receipts[0].effects[0].count == 1,
                "ItemAdded 异常的 gain receipt 只包含 before/after 证明的已入包事实");

            bag.setDispatcher(null);
            var afterFault:Boolean = ItemUtil.submit(
                [{name:"监听获得物", value:1}],
                {source:"item_use", reason:"post_item_added_fault"});
            assert(afterFault && bag.getItem("0") == null
                    && PlayerAssetTransaction.current() == null,
                "ItemAdded 故障后的下一次容器事件与资产事务均可正常完成");
            assert(receipts.length == 2 && receipts[1].effects.length == 1
                    && receipts[1].effects[0].direction == "loss"
                    && receipts[1].effects[0].source == "item_use",
                "ItemAdded 故障后的下一事务拥有独立 receipt");
        } finally {
            bag.setDispatcher(null);
            holder.removeMovieClip();
            PlayerAssetTransaction.resetForTests();
            ItemUtil.itemDataDict = oldItemData;
            ItemUtil.equipmentDict = oldEquipment;
            ItemUtil.materialDict = oldMaterials;
            ItemUtil.informationMaxValueDict = oldInformation;
            _root.物品栏 = oldInventory;
            _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
        }
    }

    private function testAchievementListenerFaultLatchesClaimAndRecovers():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(captureInto(receipts));

        var oldInventory:Object = _root.物品栏;
        var oldCollections:Object = _root.收集品栏;
        var oldSave:Object = _root.存档系统;
        var oldSaveExt:Object = _root._saveExt;
        var oldRoleName = _root.角色名;
        var oldKillStats:Object = _root.killStats;
        var oldServer:Object = _root.server;
        var oldMoney = _root.金钱;
        var oldKpoints = _root.虚拟币;
        var oldItemData:Object = ItemUtil.itemDataDict;
        var oldEquipment:Object = ItemUtil.equipmentDict;
        var oldMaterials:Object = ItemUtil.materialDict;
        var oldInformation:Object = ItemUtil.informationMaxValueDict;
        var bag:ArrayInventory = new ArrayInventory({}, 4);
        var drugs:ArrayInventory = new ArrayInventory({}, 4);
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__achievementAssetListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "achievement_reward_listener_failed";
        });

        try {
            ItemUtil.itemDataDict = {
                成就监听奖励:{name:"成就监听奖励", icon:"成就监听奖励", use:"消耗品"},
                成就回包奖励:{name:"成就回包奖励", icon:"成就回包奖励", use:"消耗品"}
            };
            ItemUtil.equipmentDict = {};
            ItemUtil.materialDict = {};
            ItemUtil.informationMaxValueDict = {};
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:drugs,
                背包:bag
            };
            _root.收集品栏 = {材料:{}, 情报:{}};
            _root.存档系统 = {dirtyMark:false};
            _root.角色名 = "asset-transaction-test";
            _root.killStats = {total:0};
            var unlockedFixture:Object = {};
            unlockedFixture["asset.listener"] = 1;
            unlockedFixture["asset.response"] = 1;
            _root._saveExt = {成就:{
                v:1, base:{kt:0}, cnt:{},
                unl:unlockedFixture, claimed:{}
            }};
            _root.金钱 = 0;
            _root.虚拟币 = 0;
            _root.server = {sent:null};
            _root.server.sendSocketMessage = function(message:String):Boolean {
                this.sent = message;
                return true;
            };
            AchievementService.testOnlySetCatalog([{
                id:"asset.listener", title:"资产监听成就", description:"fixture",
                hidden:false,
                objective:{type:"killTotal", target:1, params:{}},
                rewards:["成就监听奖励#1"]
            }, {
                id:"asset.response", title:"回包隔离成就", description:"fixture",
                hidden:false,
                objective:{type:"killTotal", target:1, params:{}},
                rewards:["成就回包奖励#1"]
            }]);

            var validInventory:Object = _root.物品栏;
            _root.物品栏 = {
                装备栏:{getItem:function(key:String) { return null; }},
                药剂栏:null, 背包:null
            };
            var prewriteError = null;
            try {
                AchievementService.handleClaim({
                    callId:0, achievementId:"asset.listener"
                });
            } catch (error) {
                prewriteError = error;
            }
            _root.物品栏 = validInventory;
            assert(prewriteError != null && prewriteError.message == "achievement_asset_authority_missing"
                    && _root._saveExt.成就.claimed["asset.listener"] == undefined
                    && _root.存档系统.dirtyMark === false && receipts.length == 0
                    && PlayerAssetTransaction.current() == null,
                "缺少背包在领取预检阶段失败，不能写 claimed 或创建待存请求");

            // Exercise the distinct failure after the one-shot is set but
            // before the first inventory write, not a preflight rejection.
            var itemClass:Object = ItemUtil;
            var acquireReward:Function = itemClass.acquireReward;
            var sawClaim:Boolean = false;
            prewriteError = null;
            try {
                itemClass.acquireReward = function(items:Array, context:Object):Void {
                    sawClaim = _root._saveExt.成就.claimed["asset.listener"] == 1
                        && PlayerAssetTransaction.current() != null && _root.存档系统.dirtyMark === true;
                    throw "achievement_before_inventory_write";
                };
                AchievementService.handleClaim({callId:3, achievementId:"asset.listener"});
            } catch (injected) {
                prewriteError = injected;
            } finally {
                itemClass.acquireReward = acquireReward;
            }
            assert(prewriteError === "achievement_before_inventory_write" && sawClaim
                    && _root._saveExt.成就.claimed["asset.listener"] == undefined
                    && bag.getItem("0") == null && _root.存档系统.dirtyMark === true
                    && receipts.length == 0
                    && PlayerAssetTransaction.current() == null,
                "成就奖励异常撤销已写的 one-shot 并清理 frame，保留待存状态");
            _root.存档系统.dirtyMark = false;

            var claimError = null;
            try {
                AchievementService.handleClaim({
                    callId:1, achievementId:"asset.listener"
                });
            } catch (error) {
                claimError = error;
            }
            var firstReward:Object = bag.getItem("0");
            assert(claimError == "achievement_reward_listener_failed"
                    && firstReward != null && firstReward.value == 1
                    && _root._saveExt.成就.claimed["asset.listener"] == 1
                    && _root.存档系统.dirtyMark === true
                    && PlayerAssetTransaction.current() == null
                    && Number(EventBus.getInstance()["_dispatchDepth"]) == 0
                    && receipts.length == 1 && receipts[0].effects.length == 1
                    && receipts[0].effects[0].name == "成就监听奖励"
                    && receipts[0].effects[0].count == 1,
                "成就奖励 listener fault 保留实写、先锁 claimed 并清理 PAT/EventBus");

            bag.setDispatcher(null);
            _root.server.sent = null;
            AchievementService.handleClaim({
                callId:2, achievementId:"asset.listener"
            });
            assert(bag.getItem("0").value == 1
                    && String(_root.server.sent).indexOf("already_claimed") >= 0
                    && receipts.length == 1
                    && PlayerAssetTransaction.current() == null,
                "成就领取异常后的客户端重试命中 claimed one-shot 且不复制奖励");

            var responseAttempts:Number = 0;
            _root.server.sent = null;
            _root.server.sendSocketMessage = function(message:String):Boolean {
                responseAttempts++;
                if(responseAttempts == 1) throw "achievement_response_failed";
                this.sent = message;
                return true;
            };
            var committedResponseError = null;
            try {
                AchievementService.handleClaim({
                    callId:3, achievementId:"asset.response"
                });
            } catch(responseError) {
                committedResponseError = responseError;
            }
            assert(committedResponseError == null && responseAttempts == 1
                    && _root._saveExt.成就.claimed["asset.response"] == 1
                    && bag.getItem("1") != null
                    && bag.getItem("1").name == "成就回包奖励"
                    && receipts.length == 2
                    && PlayerAssetTransaction.current() == null,
                "成就已提交后的 stringify/socket 回包异常被隔离且不反转奖励/claimed");

            AchievementService.handleClaim({
                callId:4, achievementId:"asset.response"
            });
            assert(responseAttempts == 2
                    && String(_root.server.sent).indexOf("already_claimed") >= 0
                    && String(_root.server.sent).indexOf("claimed") >= 0
                    && bag.getItem("1").value == 1
                    && receipts.length == 2
                    && PlayerAssetTransaction.current() == null,
                "首次回包未知后下一 callId 以既有 already_claimed overlay 收敛且不重复发奖");

            var recovered:Boolean = ItemUtil.singleAcquire(
                "成就监听奖励", 1,
                {source:"pickup", reason:"post_achievement_fault"});
            assert(recovered && bag.getItem("0").value == 2
                    && receipts.length == 3
                    && receipts[2].effects.length == 1
                    && receipts[2].effects[0].source == "pickup"
                    && PlayerAssetTransaction.current() == null
                    && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
                "成就 listener fault 后的下一独立物资事务正常提交");
        } finally {
            bag.setDispatcher(null);
            holder.removeMovieClip();
            AchievementService.testOnlyResetCatalog();
            PlayerAssetTransaction.resetForTests();
            ItemUtil.itemDataDict = oldItemData;
            ItemUtil.equipmentDict = oldEquipment;
            ItemUtil.materialDict = oldMaterials;
            ItemUtil.informationMaxValueDict = oldInformation;
            _root.物品栏 = oldInventory;
            _root.收集品栏 = oldCollections;
            _root.存档系统 = oldSave;
            _root._saveExt = oldSaveExt;
            _root.角色名 = oldRoleName;
            _root.killStats = oldKillStats;
            _root.server = oldServer;
            _root.金钱 = oldMoney;
            _root.虚拟币 = oldKpoints;
        }
    }

    private function testTaskFinishPostCommitProjectionFailureResponds():Void {
        var oldTasks:Object = TaskUtil.tasks;
        var oldTasksToDo:Array = _root.tasks_to_do;
        var oldCompleteCheck:Function = _root.taskCompleteCheck;
        var oldFinishTask:Function = _root.FinishTask;
        var oldServer:Object = _root.server;
        var oldGameCommands:Object = _root.gameCommands;
        var payloads:Array = [];
        var finishCalls:Number = 0;
        var completeChecks:Number = 0;

        try {
            TaskUtil.tasks = {};
            TaskUtil.tasks[91001] = {
                title:"已提交任务", chain:["支线"], finish_remote:true
            };
            TaskUtil.tasks[91002] = {
                title:"后续任务", chain:["支线"], finish_remote:true
            };
            _root.tasks_to_do = [{id:91001}, {id:91002}];
            _root.taskCompleteCheck = function(index:Number):Boolean {
                completeChecks++;
                if (completeChecks == 1) return true;
                throw "mock post-commit task projection failure";
                return false;
            };
            _root.FinishTask = function(index:Number):Boolean {
                finishCalls++;
                _root.tasks_to_do.splice(index, 1);
                return true;
            };
            _root.server = {sendSocketMessage:function(payload):Void {
                payloads.push(payload);
            }};
            _root.gameCommands = {};
            TaskPanelService.install();

            TaskPanelService.handleFinish({callId:"finish_projection", taskId:91001,
                instanceToken:org.flashNight.arki.task.TaskRewardCommit.instanceToken(_root.tasks_to_do[0])});
            var firstPayload:String = payloads.length > 0 ? String(payloads[0]) : "";
            assert(finishCalls == 1 && _root.tasks_to_do.length == 1
                    && _root.tasks_to_do[0].id == 91002
                    && firstPayload.indexOf("\"success\":true") >= 0
                    && firstPayload.indexOf("\"refreshDeferred\":true") >= 0,
                "任务已提交后的列表投影异常仍返回 success+refreshDeferred，不重放权威写",
                "finishCalls=" + finishCalls + " payload=" + firstPayload);

            _root.taskCompleteCheck = function(index:Number):Boolean { return true; };
            TaskPanelService.handleSnapshot({callId:"finish_projection_reconcile"});
            var secondPayload:String = payloads.length > 1 ? String(payloads[1]) : "";
            assert(payloads.length == 2
                    && secondPayload.indexOf("\"success\":true") >= 0
                    && secondPayload.indexOf("\"tasks\":[") >= 0,
                "提交后投影故障不污染下一次权威 snapshot",
                "payloadCount=" + payloads.length + " payload=" + secondPayload);
        } finally {
            TaskUtil.tasks = oldTasks;
            _root.tasks_to_do = oldTasksToDo;
            _root.taskCompleteCheck = oldCompleteCheck;
            _root.FinishTask = oldFinishTask;
            _root.server = oldServer;
            _root.gameCommands = oldGameCommands;
        }
    }

    private function testExplicitExceptionSettlement():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        var saveCount:Number = 0;
        PlayerAssetTransaction.setTestSink(captureInto(receipts));
        PlayerAssetTransaction.setTestStrongSaveSink(function():Boolean {
            saveCount++;
            return true;
        });

        var outer:Object = PlayerAssetTransaction.begin(
            {source:"quest_reward", reason:"quest_fault"});
        PlayerAssetTransaction.recordEffect(
            "gain", "item", "已入账奖励", 1, null);
        PlayerAssetTransaction.requestStrongSave();
        var child:Object = PlayerAssetTransaction.begin(
            {source:"quest_turn_in", reason:"listener_fault"});
        PlayerAssetTransaction.recordEffect(
            "loss", "item", "已扣交付物", 2, null);
        var settled:Object = PlayerAssetTransaction.settleAfterException(outer, true);

        assert(settled != null && settled.effects.length == 2,
            "保留事实的异常结算合并本领域遗留子 frame");
        assert(PlayerAssetTransaction.current() == null
                && outer.state == "committed" && child.state == "exception_merged",
            "异常结算完整关闭目标及其子 frame，不越权残留栈顶");
        assert(receipts.length == 1 && saveCount == 1,
            "保留事实的异常结算只发布一次 receipt 并兑现一次强存盘请求");

        var next:Object = PlayerAssetTransaction.begin(
            {source:"pickup", reason:"post_explicit_fault"});
        PlayerAssetTransaction.recordEffect(
            "gain", "item", "下一事务", 1, null);
        PlayerAssetTransaction.commit(next);
        assert(receipts.length == 2 && receipts[1].effects.length == 1
                && receipts[1].effects[0].name == "下一事务" && saveCount == 1,
            "显式异常结算后的下一事务不继承旧 effects/强存盘请求");

        var restoredOuter:Object = PlayerAssetTransaction.begin(
            {source:"crafting", reason:"restored_snapshot"});
        PlayerAssetTransaction.recordEffect(
            "loss", "material", "已由快照恢复", 3, null);
        PlayerAssetTransaction.requestStrongSave();
        var discarded:Object = PlayerAssetTransaction.settleAfterException(
            restoredOuter, false);
        assert(discarded == null && restoredOuter.state == "rolled_back"
                && PlayerAssetTransaction.current() == null,
            "exact snapshot 恢复后只丢弃未发布回执 frame");
        assert(receipts.length == 2 && saveCount == 1,
            "丢弃回执结算不发布幽灵 loss，也不执行已恢复事务的强存盘请求");
    }

    /**
     * 断言函数
     * @param condition 条件
     * @param message 测试描述
     * @param details 错误详情（可选）
     */
    private function assert(condition:Boolean, message:String, details:String):Void {
        if (condition) {
            trace("PASS: " + message);
            testPassed++;
        } else {
            trace("FAIL: " + message);
            if (details) trace("DETAILS: " + details);
            testFailed++;
        }
    }

}
