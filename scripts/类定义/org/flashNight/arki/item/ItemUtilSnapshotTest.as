import org.flashNight.arki.item.ItemUtil;
import org.flashNight.gesh.object.PersistedSnapshot;

class org.flashNight.arki.item.ItemUtilSnapshotTest {
    private var passed:Number;
    private var failed:Number;

    public function ItemUtilSnapshotTest() {
        passed = 0;
        failed = 0;
    }

    public static function runAllTests():Void {
        var suite:ItemUtilSnapshotTest = new ItemUtilSnapshotTest();
        trace("=== ItemUtilSnapshotTest start ===");
        suite.testExactFeatureAndContainers();
        suite.testAbsentFeatureAndParent();
        suite.testIncompleteRestoreKeepsDirty();
        trace("ItemUtilSnapshotTest Tests Passed: " + suite.passed);
        trace("ItemUtilSnapshotTest Tests Failed: " + suite.failed);
        trace("=== ItemUtilSnapshotTest end ===");
    }

    private function check(condition:Boolean, message:String):Void {
        if(condition) { passed++; trace("PASS: " + message); }
        else { failed++; trace("FAIL: " + message); }
    }

    private function collection(items:Object):Object {
        var result:Object = {items:PersistedSnapshot.cloneData(items), silent:false};
        result.toObject = function():Object { return this.items; };
        result.setItems = function(value:Object):Void {
            if(this.silent === true) return;
            this.items = PersistedSnapshot.cloneData(value);
        };
        return result;
    }

    private function installRoot():Object {
        var old:Object = {inventory:_root.物品栏, collections:_root.收集品栏,
            save:_root.存档系统, money:_root.金钱, kpoints:_root.虚拟币,
            extExists:Object.prototype.hasOwnProperty.call(_root, "_saveExt"), ext:_root._saveExt};
        var initialBag:Object = {};
        initialBag["0"] = {name:"急救包",value:2};
        _root.物品栏 = {背包:collection(initialBag),
            药剂栏:collection({}), 装备栏:collection({})};
        _root.收集品栏 = {材料:collection({}), 情报:collection({})};
        _root.存档系统 = {dirtyMark:false};
        _root.金钱 = 100;
        _root.虚拟币 = 20;
        return old;
    }

    private function restoreRoot(old:Object):Void {
        _root.物品栏 = old.inventory;
        _root.收集品栏 = old.collections;
        _root.存档系统 = old.save;
        _root.金钱 = old.money;
        _root.虚拟币 = old.kpoints;
        if(old.extExists) _root._saveExt = old.ext;
        else delete _root._saveExt;
    }

    private function testExactFeatureAndContainers():Void {
        var old:Object = installRoot();
        try {
            _root._saveExt = {drugLoadout:{v:99,slots:[],nextSequence:9,
                future:{unknownKey:"保留"}},other:"keep"};
            _root._saveExt.drugLoadout.slots[6] = {itemName:"药剂D",seq:9};
            var snapshot:Object = ItemUtil.capturePlayerAssetSnapshot();
            var expected:Object = PersistedSnapshot.cloneData(_root._saveExt.drugLoadout);
            _root._saveExt.drugLoadout.slots[6].seq = 0;
            delete _root._saveExt.drugLoadout.future.unknownKey;
            _root.物品栏.背包.items[0].value = 1;
            _root.金钱 = 0;
            org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
            check(ItemUtil.restorePlayerAssetSnapshot(snapshot),
                "通用快照恢复返回精确成功");
            check(PersistedSnapshot.sameData(_root._saveExt.drugLoadout, expected),
                "未来版本与未知字段按原持久化形状恢复");
            check(_root._saveExt.other == "keep" && _root.物品栏.背包.items[0].value == 2,
                "恢复只覆盖受管字段并读回容器原数量");
            check(_root.金钱 == 100 && _root.虚拟币 == 20 && _root.存档系统.dirtyMark === true,
                "快照恢复货币，保留捕获快照后新增的待存状态");
            expected.slots[6].seq = 3;
            check(_root._saveExt.drugLoadout.slots[6].seq == 9,
                "快照和恢复结果不与调用方后续修改共用引用");
        } finally { restoreRoot(old); }
    }

    private function testAbsentFeatureAndParent():Void {
        var old:Object = installRoot();
        try {
            _root._saveExt = {other:"keep"};
            var snapshot:Object = ItemUtil.capturePlayerAssetSnapshot();
            _root._saveExt.drugLoadout = {v:3,slots:[]};
            check(ItemUtil.restorePlayerAssetSnapshot(snapshot)
                    && !Object.prototype.hasOwnProperty.call(_root._saveExt, "drugLoadout"),
                "原字段缺席时删除本次新增 drugLoadout");
            check(_root._saveExt.other == "keep", "字段恢复不清空同事务外父级字段");
            delete _root._saveExt;
            snapshot = ItemUtil.capturePlayerAssetSnapshot();
            _root._saveExt = {drugLoadout:{v:3,slots:[]}};
            check(ItemUtil.restorePlayerAssetSnapshot(snapshot)
                    && !Object.prototype.hasOwnProperty.call(_root, "_saveExt"),
                "原 _saveExt 缺席且仅含本事务字段时恢复父级缺席");
        } finally { restoreRoot(old); }
    }

    private function testIncompleteRestoreKeepsDirty():Void {
        var old:Object = installRoot();
        try {
            _root._saveExt = {drugLoadout:{v:3,slots:[]}};
            var snapshot:Object = ItemUtil.capturePlayerAssetSnapshot();
            _root._saveExt = {drugLoadout:{v:3,slots:[],other:"foreign"}};
            check(!ItemUtil.restorePlayerAssetSnapshot(snapshot),
                "父级 owner 被替换不能宣称 exact 恢复");
            check(_root.存档系统.dirtyMark === true, "owner 替换恢复失败保持 dirty");
            _root._saveExt = snapshot.saveExt;
            _root.存档系统.dirtyMark = false;
            _root.物品栏.背包.items[0].value = 7;
            _root.物品栏.背包.silent = true;
            check(!ItemUtil.restorePlayerAssetSnapshot(snapshot),
                "setItems 静默拒写由读回拒绝");
            check(_root.存档系统.dirtyMark === true, "容器读回不一致保持 dirty");
        } finally { restoreRoot(old); }
    }
}
