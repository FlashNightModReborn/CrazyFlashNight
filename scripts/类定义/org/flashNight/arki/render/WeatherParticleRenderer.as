/**
 * Weather presentation state projected to the paired native compositor.
 * AS2 owns selection and intensity; it never draws weather pixels.
 */
class org.flashNight.arki.render.WeatherParticleRenderer {
    private static var _type:String = "none";
    private static var _intensity:Number = 0;
    private static var _performanceLevel:Number = 0;
    private static var _nativeEnabled:Boolean = false;
    private static var _unitMaskEnabled:Boolean = false;

    public static function dispose():Void {
        _type = "none";
        _intensity = 0;
    }

    // Retained as a wire-compatible diagnostic value. Native uses its own
    // bounded particle budget and ignores the AS2 performance level.
    public static function setPerformanceLevel(level:Number):Void {
        _performanceLevel = level;
    }
    public static function getPerformanceLevel():Number { return _performanceLevel; }

    // Capability is scoped to the current Host connection. A lost capability
    // leaves the selected weather state intact for a later native recovery.
    public static function setNativeEnabled(enabled:Boolean):Void {
        setHostCapabilities(enabled, 0);
    }
    // An older Host accepts weather but folds unknown F sections into the
    // preceding chain or light payload. Only negotiate U1 on this connection.
    public static function setHostCapabilities(enabled:Boolean, unitMaskVersion:Number):Void {
        _nativeEnabled = enabled;
        _unitMaskEnabled = enabled && unitMaskVersion === 1;
    }
    public static function supportsUnitMask():Boolean { return _unitMaskEnabled; }
    private static function _isNativeType(type:String):Boolean {
        return type == "rain" || type == "snow" || type == "dust"
            || type == "fog" || type == "slash";
    }
    // Paired Host capability survives clear weather and indoor scenes.
    // isNativeEnabled below describes whether selected weather has a native pass.
    public static function hasNativeHost():Boolean { return _nativeEnabled; }
    public static function isNativeEnabled():Boolean {
        return _nativeEnabled && _isNativeType(_type);
    }
    public static function getWeatherType():String { return _type; }
    public static function getWeatherIntensity():Number { return _intensity; }

    public static function setWeather(type:String, intensity:Number):Void {
        if (type == "none" || type == undefined || intensity <= 0) {
            _type = "none";
            _intensity = 0;
            return;
        }
        _type = type;
        _intensity = intensity;
    }
}
