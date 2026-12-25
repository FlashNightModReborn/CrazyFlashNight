import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.weather.NightVisionManager;
import org.flashNight.arki.weather.WeatherSystem;
/**
 * UnitMaskBridge - 语义单位遮罩通道的 AS2 源端（F 包 \x0B 段，协议 U1）。
 *
 * 只在以下条件同时成立时组包，否则零成本返回 null：
 *   夜视激活（NightVisionManager.isActive）、配对原生宿主可用、当前夜视档位
 *   UnitSeparation > 0，且调用方确认本帧帧标签可见（FrameBroadcaster 以链弹段非空为准）。
 * 只读单位显示树：不改滤镜/透明度/存档，不做 RGB 抠色。原生侧按同帧 F5/F8 identity
 * 与源帧标签精确匹配后才消费；本类不承担任何同步判断。
 *
 * 线格式：U1|{frame}|{count}|x0,y0,x1,y1,c,h;...
 *   - frame：_root.帧计时器.当前帧数（与 F5/F8/帧标签同源）
 *   - 坐标：unit.man 在 _root.gameworld 局部（世界）坐标下的包围盒，向外取整
 *   - c：0 主角 / 1 友军 / 2 敌人 / 3 中立（是否为敌人 非布尔）
 *   - h：热度 0..1，首版常量 1
 *   - 至多 LIMIT 个；主角优先，其余按名册顺序；不可见、阵亡、空美术与屏幕外单位不计入
 * 仅含数字、'-'、','、';'、'|' 与 'U'，不含 F 包段分隔字符。
 */
class org.flashNight.arki.weather.UnitMaskBridge {
    public static var LIMIT:Number = 64;
    /** 屏幕外裁剪边距（舞台像素）；与原生羽化上限 8 留足余量。 */
    public static var MARGIN:Number = 32;

    /** 0 主角 / 1 友军 / 2 敌人 / 3 中立，阵营映射与 FactionManager.getFactionFromUnit 一致。 */
    public static function classify(unit:Object, hero:Object):Number {
        if (unit === hero) return 0;
        var enemy = unit.是否为敌人;
        if (enemy === true) return 2;
        return enemy === false ? 1 : 3;
    }

    /** 单个单位条目；不可见/阵亡/无美术/空包围盒/屏幕外返回 null。 */
    public static function entry(unit:MovieClip, hero:MovieClip, world:MovieClip,
            camX:Number, camY:Number, scale:Number):String {
        var body:MovieClip = unit.man;
        if (!body || !unit._visible || unit.hp <= 0) return null;
        // getBounds 返回 proto-null 属性袋：只读字段，不用 != null 判空。
        var b:Object = body.getBounds(world);
        var x0:Number = b.xMin, y0:Number = b.yMin, x1:Number = b.xMax, y1:Number = b.yMax;
        // 空剪辑给出反向盒（xMin 约 6710886）；NaN 也在此拒绝。异常巨盒视为无效美术。
        if (!(x1 > x0) || !(y1 > y0) || x1 - x0 > 4096 || y1 - y0 > 4096) return null;
        if (x1 * scale + camX < -MARGIN || x0 * scale + camX > 1024 + MARGIN
                || y1 * scale + camY < -MARGIN || y0 * scale + camY > 576 + MARGIN) return null;
        // (v-1)|0 恒 <= v，(v+1)|0 恒 >= v：保守外扩且避免 Math.floor/ceil 调用。
        return ((x0 - 1) | 0) + "," + ((y0 - 1) | 0) + "," + ((x1 + 1) | 0) + "," + ((y1 + 1) | 0)
            + "," + classify(unit, hero) + ",1";
    }

    /** 纯序列化：不读取夜视/宿主状态，便于测试与后续消费者复用。 */
    public static function serialize(hero:MovieClip, units:Array, world:MovieClip, frame:Number):String {
        var camX:Number = world._x, camY:Number = world._y, scale:Number = world._xscale * .01;
        var body:String = "";
        var count:Number = 0;
        var item:String = hero ? entry(hero, hero, world, camX, camY, scale) : null;
        if (item != null) { body = item; count = 1; }
        var limit:Number = LIMIT;
        var n:Number = units.length;
        for (var i:Number = 0; i < n && count < limit; i++) {
            var unit:MovieClip = units[i];
            if (unit === hero) continue;
            item = entry(unit, hero, world, camX, camY, scale);
            if (item == null) continue;
            body = count > 0 ? body + ";" + item : item;
            count++;
        }
        return "U1|" + frame + "|" + count + "|" + body;
    }

    /** 当前夜视档位是否请求单位遮罩；未激活/无宿主/档位未启用时为 false。 */
    public static function requested():Boolean {
        if (!org.flashNight.arki.render.WeatherParticleRenderer.supportsUnitMask()) return false;
        var manager:NightVisionManager = WeatherSystem.getInstance().getNightVisionManager();
        if (!manager.isActive()) return false;
        var p:Object = _root.色彩引擎.视觉增强映射表[manager.getRegistered().视觉情况];
        return Number(p.Version) === 1 && Number(p.UnitSeparation) > 0;
    }

    /**
     * FrameBroadcaster 在帧标签可见的 F 包里调用一次。
     * @param frame 与帧标签相同的 _root.帧计时器.当前帧数
     * @return U1 段正文，或 null（本帧不发送）
     */
    public static function flush(frame:Number):String {
        if (!isFinite(frame) || frame < 0) return null;
        var world:MovieClip = _root.gameworld;
        var hero:MovieClip = world[_root.控制目标];
        if (!hero || !requested()) return null;
        // 与夜视单位色调共用的索引名册；不做全世界 for-in 扫描。
        return serialize(hero, TargetCacheManager.getCachedAll(hero, 4), world, frame);
    }
}
