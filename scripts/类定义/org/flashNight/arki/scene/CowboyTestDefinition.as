/** 牛仔四枪态旅程的本地定义（通过情报「牛仔的笔记本」进入）。 */
class org.flashNight.arki.scene.CowboyTestDefinition {
    private static var _data:Object;
    private static var _loading:Boolean = false;
    public static function get():Object { return _data; }
    public static function ready():Boolean { return _data != null; }
    public static function load():Void {
        if (_loading || ready()) return;
        _loading = true;
        var loader:org.flashNight.gesh.json.LoadJson.BaseJSONLoader = new org.flashNight.gesh.json.LoadJson.BaseJSONLoader(
            "data/stages/books/cowboy-test.json", "LiteJSON");
        loader.load(function(data:Object):Void {
            org.flashNight.arki.scene.CowboyTestDefinition.accept(data);
        }, function(error:String):Void {
            org.flashNight.arki.scene.CowboyTestDefinition.loadFailed();
        });
    }
    public static function loadFailed():Void { _loading = false; }
    public static function accept(data:Object):Boolean {
        _loading = false;
        if (!valid(data)) return false;
        if (!ready()) _data = org.flashNight.gesh.object.PersistedSnapshot.clone(data);
        return true;
    }
    private static function integer(value, minimum:Number, maximum:Number):Boolean {
        return typeof value == "number" && !isNaN(value) && Math.floor(value) == value
            && !(value < minimum) && !(value > maximum);
    }
    public static function valid(data:Object):Boolean {
        if (data == null || data.schema !== "cowboy-test.v1" || data.id !== "cowboy-test"
                || typeof data.stageName != "string" || data.stageName.length == 0 || data.stageName.length > 64
                || data.actor.identifier !== "主角-牛仔" || typeof data.actor.name != "string"
                || data.actor.name.length == 0 || data.actor.name.length > 32 || data.actor.gender !== "男"
                || !integer(data.actor.level, 1, 60) || !integer(data.actor.height, 50, 300)
                || typeof data.actor.longGun != "string" || data.actor.longGun.length == 0
                || typeof data.actor.ammoName != "string" || data.actor.ammoName.length == 0
                || !integer(data.actor.ammoCount, 1, 99)
                || typeof data.actor.pistol != "string" || data.actor.pistol.length == 0
                || typeof data.actor.pistolAmmo != "string" || data.actor.pistolAmmo.length == 0
                || !integer(data.actor.pistolAmmoCount, 1, 99)
                || !integer(data.actor.gunExpertLevel, 1, 10)
                || !(data.stages instanceof Array) || data.stages.length == 0 || data.stages.length > 4) return false;
        for (var s:Number = 0; s < data.stages.length; s++) {
            var stage:Object = data.stages[s];
            if (typeof stage.BasicInformation.Background != "string"
                    || stage.BasicInformation.Background.indexOf("flashswf/backgrounds/") != 0
                    || stage.BasicInformation.Background.indexOf("..") >= 0
                    || stage.BasicInformation.EndFrame !== "房间"
                    || !(stage.Wave.SubWave instanceof Array) || stage.Wave.SubWave.length == 0) return false;
        }
        return true;
    }
    public static function stages():Array {
        if (!ready()) return [];
        var cloned = org.flashNight.gesh.object.PersistedSnapshot.clone(_data.stages);
        return cloned;
    }
    public static function initializeActor(run:Object):Void {
        var cowboyActor:Object = _data.actor;
        _root.角色名 = cowboyActor.name;
        _root.性别 = cowboyActor.gender;
        _root.身高 = cowboyActor.height;
        _root.脸型 = "";
        _root.发型 = "";
        _root.等级 = cowboyActor.level;
        _root.经验值 = 0;
        _root.技能点数 = 0;
        _root.金钱 = 0;
        _root.虚拟币 = 0;
        _root.身价 = _root.基础身价值 * cowboyActor.level;
        _root.difficultyMode = 0;
        _root.转场景数据 = [0, 0, "长枪"];
        _root.物品栏.装备栏.add("长枪", org.flashNight.arki.item.BaseItem.create(cowboyActor.longGun, 1));
        _root.物品栏.背包.add("0", org.flashNight.arki.item.BaseItem.create(cowboyActor.ammoName, cowboyActor.ammoCount));
        // 仅为全新牛仔旅程初始化临时装备和技能。两把左轮必须各有独立的弹量对象。
        if (run == null || run.bookId !== "cowboy-test" || run.outcome !== "active"
                || run.slot !== _root.savePath || String(run.slot).indexOf("bookrun_") != 0) return;
        _root.物品栏.装备栏.add("手枪", org.flashNight.arki.item.BaseItem.create(cowboyActor.pistol, 1));
        _root.物品栏.装备栏.add("手枪2", org.flashNight.arki.item.BaseItem.create(cowboyActor.pistol, 1));
        _root.物品栏.背包.add("1", org.flashNight.arki.item.BaseItem.create(cowboyActor.pistolAmmo, cowboyActor.pistolAmmoCount));
        _root.主角技能表[0] = ["枪弹专家", cowboyActor.gunExpertLevel, true, _root.技能表对象.枪弹专家.Type, true];
        _root.快捷技能栏2 = "枪弹专家";
        _root.重建主角被动技能领域();
    }
}