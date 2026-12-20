/**
 * CFN-489 test-only swept-X index, static targets and fixed world-line segments.
 * CS6 / FP20 execution: NOT_RUN in cloud. No production consumer is installed.
 *
 * Scene: births[], x[], y[], z[], vx[], vy[], vz[], life[], radius, zRange.
 * Array entries describe each unit at its own birth time. life is an age, not
 * an absolute time. All numeric inputs are finite; life is already clipped by
 * the caller's wall/ground/range authority. This kernel never changes life.
 *
 * createScratch is the only allocation path. prepare/query/referenceCount do
 * not create objects or arrays. Heap sorting costs O(n log n); query costs
 * O(log n + w), w is index-window visits; precise checks p <= w <= n.
 * No precision budget silently drops contacts.
 */
class org.flashNight.dev.CFN489SweepKernel {
    public static function createScratch(capacity:Number):Object {
        if (!(capacity > 0)) capacity = 1;
        return {capacity:capacity, left:new Array(capacity), right:new Array(capacity),
            order:new Array(capacity), prefixRight:new Array(capacity), count:0,
            t0:0, t1:0, prepareUnitVisits:0, sortComparisons:0, queryCount:0,
            precisionCalls:0, lastPrecisionCalls:0, maxPrecisionPerQuery:0,
            indexCandidates:0, rejectedRight:0};
    }

    public static function prepare(s:Object, t0:Number, t1:Number, w:Object):Void {
        var births:Array = s.births;
        var xs:Array = s.x;
        var velocities:Array = s.vx;
        var lives:Array = s.life;
        var left:Array = w.left;
        var right:Array = w.right;
        var order:Array = w.order;
        var prefix:Array = w.prefixRight;
        var total:Number = births.length;
        if (total > w.capacity) throw new Error("CFN489SweepKernel scratch capacity exceeded");
        var radius:Number = s.radius;
        var count:Number = 0;
        var item:Number;
        var birth:Number;
        var begin:Number;
        var end:Number;
        var a:Number;
        var b:Number;
        var rate:Number;
        var origin:Number;
        for (item = 0; item < total; item++) {
            birth = births[item];
            begin = t0 > birth ? t0 : birth;
            end = t1 < birth + lives[item] ? t1 : birth + lives[item];
            if (!(begin < end)) continue;
            rate = velocities[item]; origin = xs[item];
            a = origin + rate * (begin - birth);
            b = origin + rate * (end - birth);
            left[item] = (a < b ? a : b) - radius;
            right[item] = (a > b ? a : b) + radius;
            order[count++] = item;
        }

        // In-place max-heap over unit indexes. The comparison key is (left,id),
        // giving deterministic ties without a comparator callback or recursion.
        var comparisons:Number = 0;
        var root:Number;
        var hole:Number;
        var child:Number;
        var next:Number;
        var heapSize:Number;
        var held:Number;
        var chosen:Number;
        var key:Number;
        var childKey:Number;
        var other:Number;
        for (root = (count >> 1) - 1; root > -1; root--) {
            held = order[root]; key = left[held]; hole = root;
            child = hole * 2 + 1;
            while (child < count) {
                chosen = order[child]; childKey = left[chosen];
                next = child + 1;
                if (next < count) {
                    other = order[next]; comparisons++;
                    if (left[other] > childKey || (left[other] == childKey && other > chosen)) {
                        child = next; chosen = other; childKey = left[chosen];
                    }
                }
                comparisons++;
                if (key > childKey || (key == childKey && held > chosen)) break;
                order[hole] = chosen; hole = child; child = hole * 2 + 1;
            }
            order[hole] = held;
        }
        for (heapSize = count - 1; heapSize > 0; heapSize--) {
            held = order[heapSize]; key = left[held];
            order[heapSize] = order[0]; hole = 0; child = 1;
            while (child < heapSize) {
                chosen = order[child]; childKey = left[chosen];
                next = child + 1;
                if (next < heapSize) {
                    other = order[next]; comparisons++;
                    if (left[other] > childKey || (left[other] == childKey && other > chosen)) {
                        child = next; chosen = other; childKey = left[chosen];
                    }
                }
                comparisons++;
                if (key > childKey || (key == childKey && held > chosen)) break;
                order[hole] = chosen; hole = child; child = hole * 2 + 1;
            }
            order[hole] = held;
        }
        var maximum:Number = -1e300;
        for (item = 0; item < count; item++) {
            a = right[order[item]];
            if (a > maximum) maximum = a;
            prefix[item] = maximum;
        }
        w.count = count; w.t0 = t0; w.t1 = t1;
        w.prepareUnitVisits = total; w.sortComparisons = comparisons;
        w.queryCount = 0; w.precisionCalls = 0; w.lastPrecisionCalls = 0;
        w.maxPrecisionPerQuery = 0; w.indexCandidates = 0; w.rejectedRight = 0;
    }

    public static function query(s:Object, box:Object, tz:Number, w:Object):Number {
        var count:Number = w.count;
        var left:Array = w.left;
        var right:Array = w.right;
        var order:Array = w.order;
        var prefix:Array = w.prefixRight;
        var targetLeft:Number = box.left;
        var targetRight:Number = box.right;
        var first:Number = 0;
        var last:Number = count;
        var middle:Number;
        while (first < last) {
            middle = (first + last) >>> 1;
            if (prefix[middle] <= targetLeft) first = middle + 1;
            else last = middle;
        }
        var windowBegin:Number = first;
        first = 0; last = count;
        while (first < last) {
            middle = (first + last) >>> 1;
            if (left[order[middle]] < targetRight) first = middle + 1;
            else last = middle;
        }
        var windowEnd:Number = first;
        var births:Array = s.births;
        var xs:Array = s.x;
        var ys:Array = s.y;
        var zs:Array = s.z;
        var vxs:Array = s.vx;
        var vys:Array = s.vy;
        var vzs:Array = s.vz;
        var lives:Array = s.life;
        var t0:Number = w.t0;
        var t1:Number = w.t1;
        var radius:Number = s.radius;
        var zRange:Number = s.zRange;
        var xLower:Number = targetLeft - radius;
        var xUpper:Number = targetRight + radius;
        var hLower:Number = box.top - tz - radius;
        var hUpper:Number = box.bottom - tz + radius;
        var zLower:Number = tz - zRange;
        var zUpper:Number = tz + zRange;
        var hits:Number = 0;
        var precise:Number = 0;
        var rejected:Number = 0;
        var cursor:Number;
        var unit:Number;
        var birth:Number;
        var begin:Number;
        var end:Number;
        var origin:Number;
        var speed:Number;
        var lower:Number;
        var upper:Number;
        var a:Number;
        var b:Number;
        var temp:Number;
        var valid:Boolean;
        var axis:Number;
        for (cursor = windowBegin; cursor < windowEnd; cursor++) {
            unit = order[cursor];
            if (!(right[unit] > targetLeft)) { rejected++; continue; }
            precise++;
            birth = births[unit];
            begin = t0 > birth ? t0 : birth;
            end = t1 < birth + lives[unit] ? t1 : birth + lives[unit];
            valid = begin < end;
            // Absolute-time world-line constraints; XYZ share begin/end.
            for (axis = 0; valid && axis < 3; axis++) {
                if (axis == 0) {
                    speed = vxs[unit]; origin = xs[unit] - birth * speed;
                    lower = xLower; upper = xUpper;
                } else if (axis == 1) {
                    speed = vys[unit] - vzs[unit];
                    origin = ys[unit] - zs[unit] - birth * speed;
                    lower = hLower; upper = hUpper;
                } else {
                    speed = vzs[unit]; origin = zs[unit] - birth * speed;
                    lower = zLower; upper = zUpper;
                }
                if (speed == 0) {
                    valid = origin > lower && origin < upper;
                } else {
                    a = (lower - origin) / speed;
                    b = (upper - origin) / speed;
                    if (a > b) { temp = a; a = b; b = temp; }
                    if (a > begin) begin = a;
                    if (b < end) end = b;
                    valid = begin < end;
                }
            }
            if (valid) hits++;
        }
        w.queryCount++;
        w.precisionCalls += precise; w.lastPrecisionCalls = precise;
        if (precise > w.maxPrecisionPerQuery) w.maxPrecisionPerQuery = precise;
        w.indexCandidates += windowEnd > windowBegin ? windowEnd - windowBegin : 0;
        w.rejectedRight += rejected;
        return hits;
    }

    // Independent per-unit reference in age coordinates; no sorted index,
    // no call to query, and no shared collision helper.
    public static function referenceCount(s:Object, box:Object, tz:Number, t0:Number, t1:Number):Number {
        var births:Array = s.births;
        var xs:Array = s.x;
        var ys:Array = s.y;
        var zs:Array = s.z;
        var vxs:Array = s.vx;
        var vys:Array = s.vy;
        var vzs:Array = s.vz;
        var lives:Array = s.life;
        var radius:Number = s.radius;
        var zRange:Number = s.zRange;
        var count:Number = births.length;
        var hits:Number = 0;
        var unit:Number;
        var birth:Number;
        var ageBegin:Number;
        var ageEnd:Number;
        var origin:Number;
        var speed:Number;
        var low:Number;
        var high:Number;
        var a:Number;
        var b:Number;
        var earliest:Number;
        var latest:Number;
        var valid:Boolean;
        var axis:Number;
        for (unit = 0; unit < count; unit++) {
            birth = births[unit];
            ageBegin = t0 > birth ? t0 - birth : 0;
            ageEnd = t1 - birth;
            if (ageEnd > lives[unit]) ageEnd = lives[unit];
            valid = ageBegin < ageEnd;
            for (axis = 0; valid && axis < 3; axis++) {
                if (axis == 0) {
                    origin = xs[unit]; speed = vxs[unit];
                    low = box.left - radius; high = box.right + radius;
                } else if (axis == 1) {
                    origin = ys[unit] - zs[unit]; speed = vys[unit] - vzs[unit];
                    low = box.top - tz - radius; high = box.bottom - tz + radius;
                } else {
                    origin = zs[unit]; speed = vzs[unit];
                    low = tz - zRange; high = tz + zRange;
                }
                if (speed == 0) {
                    valid = origin > low && origin < high;
                } else {
                    a = (low - origin) / speed; b = (high - origin) / speed;
                    earliest = a < b ? a : b;
                    latest = a > b ? a : b;
                    if (earliest > ageBegin) ageBegin = earliest;
                    if (latest < ageEnd) ageEnd = latest;
                    valid = ageBegin < ageEnd;
                }
            }
            if (valid) hits++;
        }
        return hits;
    }
}
