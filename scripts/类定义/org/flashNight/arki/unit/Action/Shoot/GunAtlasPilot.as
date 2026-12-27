import org.flashNight.arki.unit.Action.Shoot.GunVisualData;
import org.flashNight.arki.unit.Action.Shoot.GunSeries;

/** Synchronous facade. A decoded profile belongs to one installed record.
 * Empty slots and native-only art do not allocate cache entries.
 */
class org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot {
    public static function get(id:String):Object {
        var row:Object=GunVisualData.record(id);
        if (row==null) return null;
        if (row.profile!==undefined) return row.profile;
        if (row.kind=="S") return GunSeries.get(id);
        // Early pilots have no series flag, and seven rely on the absence
        // of mechanism. Never manufacture those fields from an item name.
        var p:Object=GunVisualData.json(row.body);
        if (p==null || p.dressupId!==id || p.series || p.anchors==null ||
            p.anchors.muzzle==null || p.anchors.hands==null || p.anchors.modSockets==null ||
            p.anchors.chargingHandle==null || p.anchors.magazine==null ||
            p.pivotCheck==null || p.bounds==null || !(p.cuts instanceof Array) ||
            !isFinite(p.pivotCheck.x+p.pivotCheck.y+p.anchors.muzzle.visualTip.x+p.anchors.muzzle.visualTip.y))
            p=null;
        row.profile=p;
        return p;
    }

    public static function tuning(id:String):Object {
        var row:Object=GunVisualData.record(id);
        if (row==null || row.tuning=="-") return null;
        if (row.config===undefined) row.config=GunVisualData.json(row.tuning);
        return row.config;
    }
}
