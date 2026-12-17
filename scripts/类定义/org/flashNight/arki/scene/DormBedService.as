import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.gesh.depth.DepthManager;

/**
 * 宿舍床铺的场景标识、悬停提示与互动键（#468）。
 * 不改地图 SWF：场景就绪后按床按钮的实际外框放置文字标识，并向现役 SceneInteractionManager 注册互动点；
 * 互动与鼠标点击走同一个 `_root.加载外部UI(睡觉界面)` 生产入口。
 */
class org.flashNight.arki.scene.DormBedService {
    private static var SLEEP_URL:String = "flashswf/UI/睡觉界面.swf";
    private static var _installed:Boolean = false;
    private static var _room:Object;

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        var bus:EventBus = EventBus.getInstance();
        bus.subscribe("SceneReady", onSceneReady, org.flashNight.arki.scene.DormBedService);
        bus.subscribe("SceneChanged", onSceneChanged, org.flashNight.arki.scene.DormBedService);
    }

    /** 只在宿舍场景生效；同一世界重复的 SceneReady 不重复注册。 */
    public static function onSceneReady():Void {
        var world:MovieClip = _root.gameworld;
        var scene:String = String(_root.关卡标志);
        if (world == undefined || (scene != "房间" && scene != "地图-大学宿舍")) { _room = null; return; }
        if (_room != null && _room.world === world && _room.identity === world.__stageReturnWorldIdentity
                && _room.anchor._parent != undefined) return;
        var bed:Object = scene == "房间" ? findBaseBed(world) : findNamed(world, "床睡觉", 5);
        if (bed == null) {
            if (typeof _root.服务器.发布服务器消息 == "function")
                _root.服务器.发布服务器消息("[DormBed] 未找到床铺按钮，场景=" + scene);
            _room = null;
            return;
        }
        var bounds:Object = bed.getBounds(world);
        // getBounds 返回无原型属性袋，不能用 != null 判空。
        if (typeof bounds.xMin != "number" || isNaN(bounds.xMin) || !(bounds.xMax > bounds.xMin)) { _room = null; return; }
        var room:Object = {world:world, identity:world.__stageReturnWorldIdentity, scene:scene, bed:bed};
        _room = room;
        var centerX:Number = (bounds.xMin + bounds.xMax) / 2;
        var groundY:Number = Math.max(Number(_root.Ymin), Math.min(Number(_root.Ymax), bounds.yMax));
        if (isNaN(groundY)) groundY = bounds.yMax;
        room.label = createLabel(world, centerX, bounds.yMin);
        room.anchor = createAnchor(world, room, centerX, groundY);
        var halfWidth:Number = (bounds.xMax - bounds.xMin) / 2;
        if (typeof world.addInteraction == "function")
            world.addInteraction(room.anchor, Math.max(70, halfWidth + 20), 80, centerX, groundY);
        attachHover(room, bed);
        refreshLabel(room, false);
    }

    public static function onSceneChanged():Void { _room = null; }

    /** 基地宿舍：营救同伴（主线进度 > 19）后用高级床，否则普通床；以实际可见为准兜底。 */
    private static function findBaseBed(world:MovieClip):Object {
        var deluxe:Object = world.高级床睡觉, normal:Object = world.普通床睡觉;
        var preferDeluxe:Boolean = Number(_root.主线任务进度) > 19;
        var first:Object = preferDeluxe ? deluxe : normal, second:Object = preferDeluxe ? normal : deluxe;
        if (first != undefined && first._visible != false) return first;
        if (second != undefined && second._visible != false) return second;
        return first != undefined ? first : null;
    }

    /** 大学宿舍的床按钮嵌在未命名实例内，按名称在显示列表中有界搜索。 */
    private static function findNamed(clip:MovieClip, name:String, depth:Number):Object {
        if (depth < 0 || clip == undefined) return null;
        for (var key:String in clip) {
            var child:Object = clip[key];
            if (child == undefined || child === clip || child._parent !== clip) continue;
            if (key == name && child instanceof Button) return child;
            if (child instanceof MovieClip) {
                var found:Object = findNamed(MovieClip(child), name, depth - 1);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static function createLabel(world:MovieClip, x:Number, top:Number):MovieClip {
        var old:MovieClip = world.__dormBedLabel;
        if (old != undefined) old.removeMovieClip();
        var label:MovieClip = world.createEmptyMovieClip("__dormBedLabel", world.getNextHighestDepth());
        label._x = x;
        label._y = top - 4;
        var field:TextField = label.createTextField("caption", 1, -90, -38, 180, 38);
        field.selectable = false;
        field.multiline = true;
        field.wordWrap = false;
        field.html = false;
        var format:TextFormat = new TextFormat("Microsoft YaHei", 12, 0xFFFFFF, true);
        format.align = "center";
        format.leading = 1;
        field.setNewTextFormat(format);
        label.filters = [new flash.filters.GlowFilter(0x000000, 1, 3, 3, 10, 1, false, false)];
        if (DepthManager.instance != undefined) DepthManager.instance.updateDepth(label, Number(_root.Ymax) + 1);
        return label;
    }

    private static function createAnchor(world:MovieClip, room:Object, x:Number, y:Number):MovieClip {
        var old:MovieClip = world.__dormBedInteraction;
        if (old != undefined) { old.enableInteractionKey = false; old.removeMovieClip(); }
        var anchor:MovieClip = world.createEmptyMovieClip("__dormBedInteraction", world.getNextHighestDepth());
        anchor._x = x;
        anchor._y = y;
        anchor.enableInteractionKey = true;
        anchor.onHighlight = function():Void { org.flashNight.arki.scene.DormBedService.highlight(room, true); };
        anchor.onUnhighlight = function():Void { org.flashNight.arki.scene.DormBedService.highlight(room, false); };
        anchor.onInteract = function():Void { org.flashNight.arki.scene.DormBedService.interact(room); };
        return anchor;
    }

    /** 鼠标悬停床铺时同样展开提示；不替换按钮原有的点击脚本与金色描边。 */
    private static function attachHover(room:Object, bed:Object):Void {
        bed.onRollOver = function():Void { org.flashNight.arki.scene.DormBedService.hover(room, true); };
        bed.onRollOut = function():Void { org.flashNight.arki.scene.DormBedService.hover(room, false); };
        bed.onDragOut = bed.onRollOut;
    }

    public static function hover(room:Object, active:Boolean):Void {
        if (room !== _room) return;
        room.hovered = active;
        refreshLabel(room, room.near === true || active);
    }

    public static function highlight(room:Object, active:Boolean):Void {
        if (room !== _room) return;
        room.near = active;
        refreshLabel(room, active || room.hovered === true);
    }

    public static function interact(room:Object):Void {
        if (room !== _room || room.world !== _root.gameworld || _root.暂停) return;
        if (typeof _root.加载外部UI == "function") _root.加载外部UI(SLEEP_URL);
    }

    private static function refreshLabel(room:Object, detailed:Boolean):Void {
        var field:TextField = room.label.caption;
        if (field == undefined) return;
        if (!detailed) { field.text = "休息 · 调整时间"; field._y = -20; return; }
        field.text = "休息 · 调整时间\n" + clockText() + " · " + keyText();
        field._y = -38;
    }

    private static function clockText():String {
        var weather:WeatherSystem = WeatherSystem.getInstance();
        if (weather.enableDayNightCycle !== true) return "恒昼";
        var time:Number = weather.getCurrentTime();
        if (isNaN(time)) return "此刻";
        var minutes:Number = Math.floor(time * 60) % 1440;
        var hour:Number = Math.floor(minutes / 60), rest:Number = minutes % 60;
        return "此刻 " + (hour < 10 ? "0" : "") + hour + ":" + (rest < 10 ? "0" : "") + rest;
    }

    private static function keyText():String {
        var code:Number = Number(_root.互动键);
        var name:String = isNaN(code) ? "" : KeyManager.getKeyName(code);
        return (name == undefined || name == "" || name == "undefined") ? "按互动键或点击" : "按 " + name + " 或点击";
    }
}
