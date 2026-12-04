import org.flashNight.gesh.json.LoadJson.BaseJSONLoader;

/** 废城招募的只读内容目录；运行时校验后再向任务板和关卡生成器开放。 */
class org.flashNight.arki.scene.WastelandRecruitDefinition {
    public static var BOOK_ID:String = "wasteland-recruit";
    private static var _data:Object;
    private static var _loading:Boolean = false;

    public static function get():Object { return _data; }
    public static function ready():Boolean { return _data != null; }
    public static function load():Void {
        if (_loading || _data != null) return;
        _loading = true;
        var loader:BaseJSONLoader = new BaseJSONLoader("data/stages/books/wasteland-recruit.json", "LiteJSON");
        loader.load(function(data:Object):Void { accept(data); }, function(error:String):Void { _loading = false; });
    }
    public static function accept(data:Object):Boolean {
        _loading = false;
        if (!valid(data)) return false;
        for (var i:Number = 0; i < data.maps.length; i++) {
            for (var e:Number = 0; e < data.maps[i].enemies.length; e++) {
                var canonical:String = canonicalUnit(data.maps[i].enemies[e]);
                if (canonical == "") return false;
                data.maps[i].enemies[e] = canonical;
            }
        }
        _data = data;
        return true;
    }
    private static function canonicalUnit(reference:String):String {
        if (!(_root.units instanceof Array)) return "";
        for (var i:Number = 0; i < _root.units.length; i++) {
            var unit:Object = _root.units[i];
            if (unit.key === reference || "兵种" + unit.id === reference) return "兵种" + unit.id;
        }
        return "";
    }
    public static function map(id:String):Object {
        if (_data == null) return null;
        for (var i:Number = 0; i < _data.maps.length; i++) if (_data.maps[i].id === id) return _data.maps[i];
        return null;
    }
    private static function whole(value, low:Number, high:Number):Boolean {
        return typeof value == "number" && isFinite(value) && !isNaN(value)
            && Math.floor(value) == value && value >= low && value <= high;
    }
    private static function text(value, maximum:Number):Boolean {
        return typeof value == "string" && value.length > 0 && value.length <= maximum;
    }
    private static function stringList(value, low:Number, high:Number):Boolean {
        if (!(value instanceof Array) || value.length < low || value.length > high) return false;
        var seen:Object = {};
        for (var i:Number = 0; i < value.length; i++) {
            if (!text(value[i], 96) || seen["$" + value[i]] === true) return false;
            seen["$" + value[i]] = true;
        }
        return true;
    }
    public static function validRoute(route:Object):Boolean {
        if (_data == null || !(route instanceof Array) || route.length != _data.routeLength) return false;
        var seen:Object = {};
        for (var i:Number = 0; i < route.length; i++) {
            if (!text(route[i], 64) || seen["$" + route[i]] === true || map(route[i]) == null) return false;
            seen["$" + route[i]] = true;
            if (i == 0) {
                var start:Boolean = false;
                for (var s:Number = 0; s < _data.starts.length; s++) if (_data.starts[s] === route[i]) start = true;
                if (!start) return false;
            } else {
                var previous:Object = map(route[i - 1]);
                var linked:Boolean = false;
                for (var n:Number = 0; n < previous.next.length; n++) if (previous.next[n] === route[i]) linked = true;
                if (!linked) return false;
            }
        }
        return true;
    }
    public static function valid(data:Object):Boolean {
        if (data == null || data.schema !== "wasteland-recruit.v1" || data.id !== BOOK_ID
                || data.stageName !== "废城独行招募" || data.routeLength !== 6 || data.levelCap !== 20
                || !stringList(data.starts, 1, 8) || !(data.targetLevels instanceof Array)
                || data.targetLevels.length != data.routeLength || !(data.maps instanceof Array)
                || data.maps.length < data.routeLength || data.maps.length > 32
                || !(data.lootTiers instanceof Array) || data.lootTiers.length < 1 || data.lootTiers.length > 20) return false;
        var seen:Object = {};
        for (var i:Number = 0; i < data.maps.length; i++) {
            var map:Object = data.maps[i];
            if (map == null || !text(map.id, 64) || seen["$" + map.id] === true
                    || !text(map.title, 96) || !text(map.source, 128) || !text(map.background, 128)
                    || map.background.indexOf("/") >= 0 || map.background.indexOf("\\") >= 0
                    || map.background.indexOf("..") >= 0 || map.background.substr(-4) !== ".swf"
                    || !whole(map.subStage, 0, 64) || !stringList(map.enemies, 1, 8)
                    || !stringList(map.next, 0, 8)) return false;
            seen["$" + map.id] = true;
        }
        for (i = 0; i < data.maps.length; i++) {
            for (var n:Number = 0; n < data.maps[i].next.length; n++) if (seen["$" + data.maps[i].next[n]] !== true) return false;
        }
        for (i = 0; i < data.starts.length; i++) if (seen["$" + data.starts[i]] !== true) return false;
        var previousLevel:Number = 0;
        for (i = 0; i < data.targetLevels.length; i++) {
            if (!whole(data.targetLevels[i], 1, data.levelCap) || data.targetLevels[i] <= previousLevel) return false;
            previousLevel = data.targetLevels[i];
        }
        if (previousLevel != data.levelCap) return false;
        var previousLoot:Number = 0;
        for (i = 0; i < data.lootTiers.length; i++) {
            var tier:Object = data.lootTiers[i];
            if (tier == null || !whole(tier.maxLevel, previousLoot + 1, data.levelCap)
                    || !stringList(tier.items, 1, 32)) return false;
            previousLoot = tier.maxLevel;
        }
        if (previousLoot != data.levelCap) return false;
        previousLoot = 0;
        if (!(data.utilityLootTiers instanceof Array) || data.utilityLootTiers.length < 1 || data.utilityLootTiers.length > 20) return false;
        for (i = 0; i < data.utilityLootTiers.length; i++) {
            var utilityTier:Object = data.utilityLootTiers[i];
            if (utilityTier == null || !whole(utilityTier.maxLevel, previousLoot + 1, data.levelCap)
                    || !stringList(utilityTier.items, 1, 32)) return false;
            previousLoot = utilityTier.maxLevel;
        }
        return previousLoot == data.levelCap;
    }
}
