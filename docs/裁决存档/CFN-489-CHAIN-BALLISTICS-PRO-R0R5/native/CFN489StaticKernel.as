import org.flashNight.arki.bullet.BulletComponent.Collider.*;

/** Test-only static same-ray kernel. It is not installed in a production path. */
class org.flashNight.dev.CFN489StaticKernel {
    // Strict spatial slabs; time interval endpoints may coincide with a slab edge,
    // but endpoint-only contact is rejected by enter < leave and strict births.
    public static function clipAge(s:Object, box:Object, tz:Number, out:Object):Boolean {
        var enter:Number = 0;
        var leave:Number = s.life;
        var lo:Number;
        var hi:Number;
        var tmp:Number;
        var origin:Number;
        var speed:Number;
        var lower:Number;
        var upper:Number;
        for (var axis:Number = 0; axis < 3; axis++) {
            if (axis == 0) {
                origin = s.x; speed = s.vx;
                lower = box.left - s.radius; upper = box.right + s.radius;
            } else if (axis == 1) {
                origin = s.y - s.z; speed = s.vy - s.vz;
                lower = box.top - tz - s.radius; upper = box.bottom - tz + s.radius;
            } else {
                origin = s.z; speed = s.vz;
                lower = tz - s.zRange; upper = tz + s.zRange;
            }
            if (speed == 0) {
                if (!(origin > lower && origin < upper)) return false;
            } else {
                lo = (lower - origin) / speed;
                hi = (upper - origin) / speed;
                if (lo > hi) { tmp = lo; lo = hi; hi = tmp; }
                if (lo > enter) enter = lo;
                if (hi < leave) leave = hi;
                if (!(enter < leave)) return false;
            }
        }
        out.enter = enter; out.leave = leave;
        return enter < leave;
    }

    public static function countBirths(births:Array, t0:Number, t1:Number, enter:Number, leave:Number):Number {
        // Strict birth interval: (t0-leave, t1-enter).
        var lower:Number = t0 - leave;
        var upper:Number = t1 - enter;
        var first:Number = 0;
        var last:Number = births.length;
        var middle:Number;
        while (first < last) {
            middle = (first + last) >>> 1;
            if (births[middle] <= lower) first = middle + 1;
            else last = middle;
        }
        var begin:Number = first;
        first = 0; last = births.length;
        while (first < last) {
            middle = (first + last) >>> 1;
            if (births[middle] < upper) first = middle + 1;
            else last = middle;
        }
        return first > begin ? first - begin : 0;
    }

    public static function count(s:Object, box:Object, tz:Number, t0:Number, t1:Number, scratch:Object):Number {
        if (!clipAge(s, box, tz, scratch)) return 0;
        return countBirths(s.births, t0, t1, scratch.enter, scratch.leave);
    }

    // Independent reference in absolute world-time coordinates; intentionally
    // does not call clipAge or countBirths. Test/benchmark authority only.
    public static function referenceCount(s:Object, box:Object, tz:Number, t0:Number, t1:Number):Number {
        var count:Number = 0;
        for (var i:Number = 0; i < s.births.length; i++) {
            var birth:Number = s.births[i];
            var begin:Number = t0 > birth ? t0 : birth;
            var end:Number = t1 < birth + s.life ? t1 : birth + s.life;
            var p:Array = [s.x - birth * s.vx,
                s.y - s.z - birth * (s.vy - s.vz), s.z - birth * s.vz];
            var v:Array = [s.vx, s.vy - s.vz, s.vz];
            var lows:Array = [box.left - s.radius, box.top - tz - s.radius, tz - s.zRange];
            var highs:Array = [box.right + s.radius, box.bottom - tz + s.radius, tz + s.zRange];
            var valid:Boolean = begin < end;
            for (var axis:Number = 0; valid && axis < 3; axis++) {
                if (v[axis] == 0) {
                    valid = p[axis] > lows[axis] && p[axis] < highs[axis];
                } else {
                    var a:Number = (lows[axis] - p[axis]) / v[axis];
                    var b:Number = (highs[axis] - p[axis]) / v[axis];
                    var low:Number = a < b ? a : b;
                    var high:Number = a > b ? a : b;
                    if (low > begin) begin = low;
                    if (high < end) end = high;
                    valid = begin < end;
                }
            }
            if (valid) count++;
        }
        return count;
    }
}
