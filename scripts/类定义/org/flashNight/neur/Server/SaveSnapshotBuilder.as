import org.flashNight.arki.item.DrugSlotAffinityService;
import org.flashNight.arki.item.obtain.ItemObtainIndex;
import org.flashNight.arki.weather.WeatherSystem;

/** 构造与运行态解引用的存档。无提交身份、IO、版本推进或确认回调。 */
class org.flashNight.neur.Server.SaveSnapshotBuilder {
    public static function capture(projection:Object, receipt:Object, version:String, validator:Function):Object {
        var 主角储存数据:Array = [
            _root.角色名, _root.性别, _root.金钱, _root.等级, _root.经验值,
            _root.身高, _root.技能点数, _root.玩家称号, _root.基础身价值 * _root.等级, _root.虚拟币,
            projection.keys,
            _root.difficultyMode, _root.佣兵是否出战信息, _root.easterEgg
        ];

        var 装备储存数据:Array = [
            _root.脸型, _root.发型,
            null, null, null, null, null, null, null, null, null, null, null,
            null, null, null,
            _root.快捷技能栏1, _root.快捷技能栏2, _root.快捷技能栏3, _root.快捷技能栏4,
            _root.快捷技能栏5, _root.快捷技能栏6, _root.快捷技能栏7, _root.快捷技能栏8,
            _root.快捷技能栏9, _root.快捷技能栏10, _root.快捷技能栏11, _root.快捷技能栏12,
            _root.快捷物品栏4
        ];

        var 物品储存数据:Object = {
            背包:   _root.物品栏.背包.toObject(),
            装备栏: _root.物品栏.装备栏.toObject(),
            药剂栏: _root.物品栏.药剂栏.toObject(),
            仓库:   _root.物品栏.仓库.toObject(),
            战备箱: _root.物品栏.战备箱.toObject()
        };

        var 收集品储存数据:Object = {
            材料: _root.收集品栏.材料.toObject(),
            情报: _root.收集品栏.情报.toObject()
        };

        var 其他存储数据:Object = {
            设置: projection.settings,
            击杀统计: _root.killStats == null ? {total:0, byType:{}} : _root.killStats,
            物品来源缓存: ItemObtainIndex.getInstance().exportToSave()
        };

        var mydata:Object = {};
        mydata.version = version;
        mydata[0] = 主角储存数据;
        mydata[1] = 装备储存数据;
        mydata[2] = null;
        mydata[3] = _root.主线任务进度;
        mydata[4] = [_root.同伴数据, _root.同伴数];
        mydata[5] = _root.主角技能表;
        mydata[6] = null;
        mydata[7] = [_root.全局健身HP加成, _root.全局健身MP加成, _root.全局健身空攻加成, _root.全局健身防御加成, _root.全局健身内力加成];
        mydata.inventory = 物品储存数据;
        mydata.collection = 收集品储存数据;
        mydata.infrastructure = _root.基建系统.infrastructure;
        mydata.lastSaved = packTimestamp();
        mydata.others = 其他存储数据;

        // 归一化：折入 tasks/pets/shop
        mydata.tasks = {
            tasks_to_do: _root.tasks_to_do,
            tasks_finished: _root.tasks_finished,
            task_chains_progress: _root.task_chains_progress
        };
        mydata.pets = {
            宠物信息: _root.宠物信息,
            宠物领养限制: _root.宠物领养限制
        };
        mydata.shop = {
            商城已购买物品: _root.商城已购买物品,
            商城购物车: _root.商城购物车
        };

        // 运行态引用只活到本次捕获结束。归一化、时钟和回执均只写脱离运行态的副本。
        mydata.ext = _root._saveExt == null ? {} : _root._saveExt;
        mydata.reserved = _root.mydata.reserved == null ? {} : _root.mydata.reserved;
        // 只透传未被当前模式解释的同层字段。库存数量、任务、角色等可变条目仍完全来自运行态。
        var old:Object = _root.mydata;
        retainExtensions(old, mydata);
        retainExtensions(old.inventory, mydata.inventory);
        retainExtensions(old.collection, mydata.collection);
        retainExtensions(old.tasks, mydata.tasks);
        retainExtensions(old.pets, mydata.pets);
        retainExtensions(old.shop, mydata.shop);
        retainExtensions(old.others, mydata.others);
        mydata = org.flashNight.gesh.object.PersistedSnapshot.cloneData(mydata);
        // 对应 UpdateTaskProgress 的落盘结果，从同一次复制取值，不回写显示缓存。
        var main = mydata.tasks.task_chains_progress.主线;
        mydata[3] = main == null || isNaN(main) ? mydata[3] : main;
        var packedDrugFeature:Object = DrugSlotAffinityService.normalizeSavedFeature(
            mydata.ext.drugLoadout, mydata.inventory.药剂栏, validator);
        // 未知未来版本透传。
        if (packedDrugFeature.ok === true) mydata.ext.drugLoadout = packedDrugFeature.feature;
        var clockExt:Object = WeatherSystem.getInstance().exportClockExt(mydata.ext.dayNight);
        if (clockExt != null) mydata.ext.dayNight = clockExt;
        if (receipt != null) mydata.ext.settingsReceipt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(receipt);
        else delete mydata.ext.settingsReceipt;
        return mydata;
    }

    private static function retainExtensions(source:Object, target:Object):Void {
        if (source == null || source instanceof Array) return;
        var owns:Function = Object.prototype.hasOwnProperty;
        for (var name:String in source) {
            if (name != "_store" && owns.call(source,name) && !owns.call(target,name))
                target[name] = source[name];
        }
    }

    private static function packTimestamp():String {
        var now:Date = new Date();
        var y:Number = now.getFullYear();
        var mo:Number = now.getMonth() + 1;
        var d:Number = now.getDate();
        var h:Number = now.getHours();
        var mi:Number = now.getMinutes();
        var s:Number = now.getSeconds();
        var pad:Function = function(n:Number):String {
            return (n < 10) ? "0" + n : String(n);
        };
        return y + "-" + pad(mo) + "-" + pad(d) + " " + pad(h) + ":" + pad(mi) + ":" + pad(s);
    }
}
