import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.depth.WorldDepthSpace;

/**
 * Three explicitly selected slow projectiles may use a world-local Overlay lease.
 * This class has no static world/actor root, scheduler, damage or removal hook.
 * The caller retains the original logical lifecycle; gameworld owns the container.
 */
class org.flashNight.arki.render.Sam4DisplayLayer {
    /** Called only after BulletFactory has matched one of the three species. */
    public static function projectileHost(world:MovieClip):MovieClip {
        var zone:MovieClip = world.子弹区域;
        // Moving a logical bullet to a different affine plane can change collisions.
        // The standard scene creates an identity region. Anything else stays there.
        if (zone._parent !== world || zone._x != 0 || zone._y != 0
                || zone._xscale != 100 || zone._yscale != 100 || zone._rotation != 0) {
            countFallback(world);
            return zone;
        }
        var layer:MovieClip = acquire(world);
        if (layer == null) { countFallback(world); return zone; }
        world.__sam4DisplayLease.admitted++;
        return layer;
    }

    private static function countFallback(world:MovieClip):Void {
        // A scalar on the world is enough; rejected calls allocate no record/closure.
        if (world.__sam4DisplayFallbacks === undefined) {
            world.__sam4DisplayFallbacks = 0;
            _global.ASSetPropFlags(world, "__sam4DisplayFallbacks", 1, 0);
        }
        world.__sam4DisplayFallbacks++;
    }

    private static function acquire(world:MovieClip):MovieClip {
        var space:WorldDepthSpace = world.__worldDepthSpace;
        var manager:DepthManager = DepthManager.instance;
        if (space == null || !space.isOpen() || manager == null || manager.addressSpace() !== space) return null;
        var lease:Object = world.__sam4DisplayLease;
        if (lease != null && lease.space === space && lease.layer.__sam4DisplayLease === lease
                && space.owns(lease.layer, lease.owner, lease.owner.depth)) return lease.layer;
        // Explicit claims are intentionally not auto-reclaimed by the depth allocator.
        // A vanished layer must return its exact vacant address before another lease.
        var admitted:Number = lease == null ? 0 : lease.admitted;
        if (lease != null && lease.space === space && lease.owner.depth !== undefined
                && !space.release(lease.owner.depth, lease.owner)) return null;
        // Never destroy or overwrite a same-name successor/foreign display object.
        if (world.__sam4ProjectileDisplay != undefined) return null;
        var owner:Object = space.newOwner();
        var depth:Number = space.reserve("Overlay", owner);
        if (depth === undefined) return null;
        var layer:MovieClip = world.createEmptyMovieClip("__sam4ProjectileDisplay", depth);
        if (!space.claim(layer, depth, owner)) {
            if (layer != null && layer._parent === world && layer.getDepth() === depth) layer.removeMovieClip();
            space.release(depth, owner);
            return null;
        }
        owner.policy = "Overlay";
        lease = {space:space, owner:owner, layer:layer, admitted:admitted};
        layer.__sam4DisplayLease = lease;
        world.__sam4DisplayLease = lease;
        _global.ASSetPropFlags(world, "__sam4DisplayLease,__sam4ProjectileDisplay", 1, 0);
        return layer;
    }

    public static function getStats(world:MovieClip):Object {
        var lease:Object = world.__sam4DisplayLease;
        return {admitted:lease == null ? 0 : lease.admitted,
            fallback:world.__sam4DisplayFallbacks || 0, drivers:0, subscriptions:0};
    }
}
