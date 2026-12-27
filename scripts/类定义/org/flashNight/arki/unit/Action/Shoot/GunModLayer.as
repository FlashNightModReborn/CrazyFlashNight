import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasMods;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;

/**
 * Display ownership for conventional gun holders and carried weapons.
 * No bitmap, tick, firing permission, inventory mutation or muzzle write.
 * Never retain a unit in a class-level map. A placement lives with its holder.
 */
class org.flashNight.arki.unit.Action.Shoot.GunModLayer {
    private static function valid(unit:MovieClip,entry:Object,skin:MovieClip):Boolean {
        if (unit==null || entry==null || skin==null || entry.identity==null) return false;
        var mc:MovieClip=entry.mc;
        if (!mc || !mc._parent || skin._parent!==mc || mc[entry.instanceName]!==skin ||
            skin.__dressupPlacementIdentity!==entry.identity ||
            mc["__dressupOwner_"+entry.instanceName]!==entry.owner) return false;
        if (unit.dressupRegistry==null || unit.dressupRegistry[entry.referenceName+"@"+entry.instanceName]!==entry)
            return false;
        var token:Object=entry.manToken;
        if (token!=null && (token.retired || token!==unit.__persistentGunToken || token.actor!==unit)) return false;
        return entry.enabled!==false && unit[entry.referenceName]===skin;
    }

    private static function resolveSlot(ref:String):String {
        if (ref=="长枪_引用" || ref=="长枪_背负_引用") return "长枪";
        if (ref=="手枪_引用") return "手枪";
        if (ref=="手枪2_引用") return "手枪2";
        return null;
    }

    /** The static sibling inherits the holder's pose, plus the live skin's
     * *own* offset, reflection and scale. No drawing enters skin.getBounds. */
    public static function place(unit:MovieClip,entry:Object,skin:MovieClip):Void {
        var slot:String=resolveSlot(entry.baseReferenceName);
        if (!slot || !skin || !entry.identity || entry.identity!==skin.__dressupPlacementIdentity) return;
        var owner:Object=entry.identity;
        var item:Object=unit[slot];
        if (item==null || typeof item=="string" || item.value==null || item.value.mods==null) {
            if (owner.__staticGun!=null) GunAtlasMods.dropStatic(owner);
            return;
        }
        var raw:Object=item.value.mods;
        if ((raw instanceof Array ? raw.length : BaseItem.readInstalledMods(raw,true).length)==0) {
            if (owner.__staticGun!=null) GunAtlasMods.dropStatic(owner);
            return;
        }
        if (!valid(unit,entry,skin)) return;
        var id:String=skin.__gunAtlasId;
        if (!id || id.indexOf("枪-")!=0 || (unit[entry.skinKeyName] && unit[entry.skinKeyName]!==id)) {
            if (owner.__staticGun!=null) GunAtlasMods.dropStatic(owner);
            return;
        }
        var address:Object=owner.__gunWear;
        if (address==null) owner.__gunWear={unit:unit,entry:entry,item:item,id:id};
        else if (address.unit!==unit || address.entry!==entry || address.id!==id || address.item!==item) {
            // A replacement item must publish a new placement. Never repaint
            // yesterday's slot while its replacement is only halfway attached.
            GunAtlasMods.dropStatic(owner);
            return;
        }
        if (skin.__gunParts!=null) return;
        var p:Object=owner.__staticGun;
        if (p!=null && (p.root==null || p.root.__gunMount!==p.stamp ||
                p.root.__atlasOwner!==owner || p.root._parent!==entry.mc)) {
            GunAtlasMods.dropStatic(owner);
            p=null;
        }
        if (p==null) {
            var profile:Object=GunAtlasPilot.get(id);
            if (profile==null || !profile.anchors || profile.dressupId!==id) return;
            var mc:MovieClip=entry.mc;
            var depth:Number=mc.getNextHighestDepth();
            var group:MovieClip=mc.createEmptyMovieClip("__gunStaticMods",depth<100 ? 100 : depth);
            if (!group) return;
            var stamp:Object={};
            group.__gunMount=stamp;
            group.__atlasOwner=owner;
            p={owner:owner,stamp:stamp,skin:skin,root:group,profile:profile,id:id,carried:true};
            owner.__staticGun=p;
        }
        p.root.transform.matrix=skin.transform.matrix;
        GunAtlasMods.drawStatic(p,item,slot);
        if (p.modLayer==null) GunAtlasMods.dropStatic(owner);
    }

    /** Only a live, non-retiring downgrade may restore a sibling. */
    public static function restore(skin:MovieClip):Void {
        if (skin==null || skin.__gunParts!=null) return;
        var owner:Object=skin.__dressupPlacementIdentity;
        if (!owner || !owner.__gunWear) return;
        var route:Object=owner.__gunWear;
        if (!route.entry || route.entry.identity!==owner || !valid(route.unit,route.entry,skin)) return;
        place(route.unit,route.entry,skin);
    }

    public static function forget(owner:Object):Void {
        if (owner==null) return;
        delete owner.__gunWear;
        GunAtlasMods.dropStatic(owner);
    }

    /** Call at a completed on-item edit, not from an enterFrame handler.
     * A newly empty list also has to reach its old owner to remove all art. */
    public static function syncUnitSlot(unit:MovieClip,slot:String):Void {
        if (!unit || !unit.dressupRegistry) return;
        var registry:Object=unit.dressupRegistry;
        for (var key:String in registry) {
            var entry:Object=registry[key];
            if (entry==null || resolveSlot(entry.baseReferenceName)!=slot || entry.identity==null || !entry.mc) continue;
            var skin:MovieClip=entry.mc[entry.instanceName];
            if (!valid(unit,entry,skin)) continue;
            place(unit,entry,skin);
            if (skin.__gunParts!=null && skin.__gunParts.owner===entry.identity && unit[slot+"_引用"]===skin &&
                    (!unit[entry.skinKeyName] || unit[entry.skinKeyName]===skin.__gunAtlasId))
                GunPartRig.bind(unit,slot,skin);
        }
    }
}
