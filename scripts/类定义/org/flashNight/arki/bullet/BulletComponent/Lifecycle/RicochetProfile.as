/** 跳弹配置只读模板；由 bullets_cases.xml <ricochet> 解析。 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.RicochetProfile {
    public var radius:Number;
    public var powerScale:Number;
    public var lifetimeMs:Number;
    public var speed:Number;

    public function RicochetProfile(
        radius:Number,
        powerScale:Number,
        lifetimeMs:Number,
        speed:Number
    ) {
        this.radius = radius;
        this.powerScale = powerScale;
        this.lifetimeMs = lifetimeMs;
        this.speed = speed;
    }

    private static function hasNumericValue(v:Object):Boolean {
        if (v == undefined || v == null) return false;
        var t:String = typeof v;
        if (t == "boolean" || t == "object" || t == "function") return false;
        if (t == "string" && String(v).length == 0) return false;
        return isFinite(Number(v));
    }

    /**
     * 解析并校验 <ricochet> 节点；缺省字段采用 200px / 1.0 倍威力 / 600ms，畸形字段整体拒绝返回 null。
     * speed 缺省为 NaN，表示沿用母弹子弹速度。
     */
    public static function fromXml(raw:Object):RicochetProfile {
        if (raw == null || typeof raw != "object") return null;

        var radiusVal:Number = 200;
        if (raw.radius != undefined) {
            if (!hasNumericValue(raw.radius)) return null;
            radiusVal = Number(raw.radius);
            if (!(radiusVal > 0)) return null;
        }

        var scaleVal:Number = 1;
        if (raw.powerScale != undefined) {
            if (!hasNumericValue(raw.powerScale)) return null;
            scaleVal = Number(raw.powerScale);
            if (scaleVal < 0) return null;
        }

        var lifetimeVal:Number = 600;
        if (raw.lifetimeMs != undefined) {
            if (!hasNumericValue(raw.lifetimeMs)) return null;
            lifetimeVal = Number(raw.lifetimeMs);
            if (!(lifetimeVal > 0)) return null;
        }

        var speedVal:Number = NaN;
        if (raw.speed != undefined) {
            if (!hasNumericValue(raw.speed)) return null;
            speedVal = Number(raw.speed);
            if (speedVal < 0) return null;
        }

        return new RicochetProfile(radiusVal, scaleVal, lifetimeVal, speedVal);
    }
}
