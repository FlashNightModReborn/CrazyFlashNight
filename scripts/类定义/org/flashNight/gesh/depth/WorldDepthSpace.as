/**
 * 单个 gameworld 直接子级的地址预约。Twip 地址由 DepthManager 独立写入。
 */
class org.flashNight.gesh.depth.WorldDepthSpace {
    public static var MAP_DEPTH:Number = -2;
    public static var BULLET_DEPTH:Number = 4095;
    public static var WORLD_LOW:Number = 4096;
    public static var WORLD_HIGH:Number = 874751;
    public static var WORLD_CAPACITY:Number = 512;
    public static var EFFECT_DEPTH:Number = 1048000;
    public static var CORPSE_STAMP_DEPTH:Number = 1048100;
    public static var MAX_DEPTH:Number = 1048575;

    private static var nativeSwap:Function = MovieClip.prototype.swapDepths;
    private static var nativeRemove:Function = MovieClip.prototype.removeMovieClip;

    private var container:MovieClip;
    private var bands:Object;
    private var records:Object;
    private var closed:Boolean;
    private var removalParent:MovieClip;
    private var removalDepth:Number;
    public var anonymousExhaustions:Number;

    public function WorldDepthSpace(gw:MovieClip) {
        container = gw;
        bands = {
            Background: makeBand(0, 1023),
            Ground: makeBand(1024, BULLET_DEPTH - 1),
            overflow: makeBand(WORLD_HIGH + 1, 889999),
            Foreground: makeBand(890000, 899999),
            creation: makeBand(900000, 999999),
            // Explicit presentation leases only; fixedBand/map declarations do not admit this band.
            Overlay: makeBand(1048200, 1048299)
        };
        bands.__proto__ = null;
        records = {};
        records.__proto__ = null;
        closed = false;
        anonymousExhaustions = 0;
        gw.__worldDepthSpace = this;
        _global.ASSetPropFlags(gw, "__worldDepthSpace", 1, 0);
    }

    private function makeBand(low:Number, high:Number):Object {
        return {low: low, high: high, cursor: low, free: [], watched: []};
    }

    public function isOpen():Boolean {
        return !closed && container.__worldDepthSpace === this;
    }

    public function contains(mc:MovieClip):Boolean {
        return isOpen() && typeof mc == "movieclip" && mc._name !== undefined && mc._parent === container;
    }

    public static function serviceFrame():Number {
        return _root.帧计时器.server.currentFrame;
    }

    public function newOwner():Object {
        return {space: this};
    }

    public function fixedBand(depth:Number):String {
        if (typeof depth != "number" || (depth - depth) != 0 || (depth | 0) !== depth) return undefined;
        if (depth >= 0 && depth <= bands.Background.high) return "Background";
        if (depth >= bands.Ground.low && depth <= bands.Ground.high) return "Ground";
        if (depth >= bands.Foreground.low && depth <= bands.Foreground.high) return "Foreground";
        return undefined;
    }

    public function reserve(band:String, owner:Object):Number {
        return reserveAddress(band, owner, false);
    }

    public function reserveAnonymous():Number {
        var depth:Number = reserveAddress("creation", newOwner(), true);
        if (depth === undefined) {
            anonymousExhaustions++;
            if (anonymousExhaustions === 1) trace("[WorldDepthSpace] creation addresses exhausted or world closed");
            throw new Error("No creation address available in this world");
        }
        return depth;
    }

    private function reserveAddress(band:String, owner:Object, anonymous:Boolean):Number {
        if (!isOpen() || owner.space !== this || owner.mode === "retiring" || owner.mode === "released") return undefined;
        var region:Object = bands[band];
        if (region === undefined) return undefined;
        var depth:Number = takeVacant(region);
        if (depth === undefined) {
            reclaimWatched(region);
            depth = takeVacant(region);
            if (depth === undefined) return undefined;
        }
        var row:Object = {region: region, depth: depth, owner: owner};
        records[depth] = row;
        if (anonymous) watch(row, serviceFrame());
        return depth;
    }

    private function takeVacant(region:Object):Number {
        while (region.free.length > 0 || region.cursor <= region.high) {
            var depth:Number = region.free.length > 0 ? region.free.pop() : region.cursor++;
            if (records[depth] !== undefined) continue;
            if (isVacant(depth)) return depth;
            var row:Object = {region: region, depth: depth};
            records[depth] = row;
            watch(row, serviceFrame());
        }
        return undefined;
    }

    private function watch(row:Object, frame:Number):Void {
        var watched:Array = row.region.watched;
        row.watchIndex = watched.length;
        row.frame = frame;
        watched.push(row);
    }

    private function unwatch(row:Object):Void {
        var idx:Number = row.watchIndex;
        if (idx === undefined) return;
        var watched:Array = row.region.watched;
        var last:Object = watched.pop();
        if (last !== row) {
            watched[idx] = last;
            last.watchIndex = idx;
        }
        delete row.watchIndex;
    }

    private function reclaimWatched(region:Object):Void {
        var frame:Number = serviceFrame();
        if (frame === undefined || region.lastReclaim === frame) return;
        region.lastReclaim = frame;
        var watched:Array = region.watched;
        var idx:Number = watched.length;
        while (idx--) {
            var row:Object = watched[idx];
            if (row.frame === frame) continue;
            // Legacy synchronous callers may attach unnamed-to-us helpers.
            // Keep their reservation while the actual slot is occupied.
            if (isVacant(row.depth)) drop(row);
        }
    }

    public function isVacant(depth:Number):Boolean {
        return container.getInstanceAtDepth(depth) == undefined;
    }

    public function isAt(mc:MovieClip, depth:Number):Boolean {
        return depth !== undefined && contains(mc) && mc.getDepth() === depth
            && container.getInstanceAtDepth(depth) === mc;
    }

    /**
     * Call with an explicit owner for a reservation or fixed request. With
     * undefined, adopt only the clip physically using an anonymous reservation.
     */
    public function claim(mc:MovieClip, depth:Number, owner:Object):Boolean {
        if (!contains(mc)) return false;
        var row:Object = records[depth];
        var here:Number = mc.getDepth();
        if (owner === undefined) {
            if (row.owner === undefined || row.watchIndex === undefined || row.claimed
                    || here !== depth || container.getInstanceAtDepth(depth) !== mc) return false;
            owner = row.owner;
        }
        if (owner.space !== this || owner.mode === "retiring" || owner.mode === "released"
                || (mc.__dmOwner !== undefined && mc.__dmOwner !== owner)) return false;
        if (row === undefined) {
            var band:String = fixedBand(depth);
            if (band === undefined || !isVacant(depth)) return false;
            row = {region: bands[band], depth: depth, owner: owner};
            records[depth] = row;
        } else if (row.owner !== owner) return false;

        if (here !== depth) {
            if (!isVacant(depth)) return false;
            nativeSwap.call(mc, depth);
        }
        if (!isAt(mc, depth)) return false;
        if (!bind(mc, owner)) return false;
        row.claimed = true;
        unwatch(row);
        owner.depth = depth;
        return true;
    }

    public function bind(mc:MovieClip, owner:Object):Boolean {
        if (!contains(mc) || owner.space !== this || owner.mode === "retiring" || owner.mode === "released"
                || (mc.__dmOwner !== undefined && mc.__dmOwner !== owner)) return false;
        mc.__dmOwner = owner;
        _global.ASSetPropFlags(mc, "__dmOwner", 1, 0);
        owner.mc = mc;
        owner.name = mc._name;
        return true;
    }

    public function ownerFor(mc:MovieClip):Object {
        if (!contains(mc)) return undefined;
        var owner:Object = mc.__dmOwner;
        if (owner.space === this) return owner;
        var depth:Number = mc.getDepth();
        if (owner !== undefined) {
            // An authored frame may declare its lifecycle before the world exists.
            if (owner.space !== undefined || records[depth] !== undefined) return undefined;
            owner.space = this;
            return bind(mc, owner) ? owner : undefined;
        }
        if (claim(mc, depth, undefined)) return mc.__dmOwner;
        if (records[depth] !== undefined) return undefined;
        owner = newOwner();
        return bind(mc, owner) ? owner : undefined;
    }

    public function owns(mc:MovieClip, owner:Object, depth:Number):Boolean {
        return owner.space === this && records[depth].owner === owner
            && mc.__dmOwner === owner && isAt(mc, depth);
    }

    public function release(depth:Number, expectedOwner:Object):Boolean {
        var row:Object = records[depth];
        if (!isOpen() || expectedOwner === undefined || row.owner !== expectedOwner || !isVacant(depth)) return false;
        drop(row);
        return true;
    }

    private function drop(row:Object):Void {
        var depth:Number = row.depth;
        var owner:Object = row.owner;
        unwatch(row);
        delete records[depth];
        // An explicit fixed request ahead of the cursor is visited in order.
        if (depth < row.region.cursor) row.region.free.push(depth);
        if (owner.depth === depth) delete owner.depth;
    }

    public function canRename(mc:MovieClip, newName:String):Boolean {
        if (!contains(mc) || newName === undefined || newName.length === 0) return false;
        var child:MovieClip = container[newName];
        if (child !== undefined && child !== mc) return false;
        for (var key:String in container) {
            child = container[key];
            if (child !== mc && child._parent === container && child._name === newName) return false;
        }
        return true;
    }

    public function close():Void {
        closed = true;
    }

    public function removeWorld():Boolean {
        if (!closed || records === null || removalParent !== undefined) return false;
        var parent:MovieClip = container._parent;
        var depth:Number = container.getDepth();
        // Production gameworlds are direct children of the persistent root.
        if (parent !== _root || depth === undefined || depth < 0) return false;
        var occupied:MovieClip = parent.getInstanceAtDepth(depth);
        if (occupied.__worldDepthSpace !== this) return false;
        removalParent = parent;
        removalDepth = depth;
        nativeRemove.call(occupied);
        return true;
    }

    public function clear():Boolean {
        if (records === null) return true;
        if (removalParent === undefined) return false;
        var occupied:MovieClip = removalParent.getInstanceAtDepth(removalDepth);
        if (occupied !== undefined) {
            var replacement:WorldDepthSpace = occupied.__worldDepthSpace;
            if (replacement === undefined || replacement === this || !replacement.isOpen()) return false;
        }
        records = null;
        bands = null;
        container = null;
        removalParent = null;
        return true;
    }
}
