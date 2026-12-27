import org.flashNight.arki.unit.Action.Shoot.GunVisualData;

/** Resolve a presentation exception for a bound player only. The primary
 * projectile and global casing map continue to be owned by the game. */
class org.flashNight.arki.unit.Action.Shoot.GunCasePolicy {
    public static function get(id:String):Object {
        var row:Object=GunVisualData.record(id);
        if (row==null || row.cases=="-") return undefined;
        if (row.caseInfo!=null) return row.caseInfo;
        var silent:Boolean=row.cases=="!";
        var pair:Array=silent ? ["",""] : row.cases.split("|");
        if (pair.length!=2) return undefined;
        row.caseInfo={silent:silent,kind:pair[0],弹壳:pair[1],myX:60,myY:0,模拟方式:"标准"};
        return row.caseInfo;
    }
}
