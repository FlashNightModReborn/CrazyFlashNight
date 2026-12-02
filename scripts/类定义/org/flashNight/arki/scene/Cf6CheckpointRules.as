import org.flashNight.arki.scene.Cf6SoldierLootRules;
import org.flashNight.arki.unit.Action.Regeneration.ResourceNumber;

/** CF6 first-entry snapshot validation, shared by capture and bookshelf restore. */
class org.flashNight.arki.scene.Cf6CheckpointRules {
    public static function compat(route:String):Number {
        if (route === "historical") return 1;
        if (route === "type61") return 1;
        return 0;
    }
    private static function integer(value, low:Number, high:Number):Boolean {
        return typeof value == "number" && isFinite(value) && Math.floor(value) == value
            && value >= low && value <= high;
    }
    public static function mapIndex(config:Object, id:String):Number {
        if (typeof id != "string" || !(config.maps instanceof Array)) return -1;
        for (var i:Number=0; i<config.maps.length; i++) if (config.maps[i].id === id) return i;
        return -1;
    }
    public static function sameEnrollment(a:Object,b:Object):Boolean {
        return a != null && b != null && a.bookId === "cf6-sting" && a.bookId === b.bookId
            && compat(a.routeId)>0 && a.routeId === b.routeId && a.slot === b.slot
            && typeof a.slot == "string" && a.slot.indexOf("bookrun_") === 0
            && typeof a.originSlot == "string" && a.originSlot.length>0 && a.originSlot === b.originSlot
            && a.originSlot !== a.slot && integer(a.seed,1,2147483646) && a.seed === b.seed;
    }
    public static function validResources(v:Object):Boolean {
        return v != null && ResourceNumber.positive(v.hp) && ResourceNumber.nonnegative(v.mp)
            && ResourceNumber.positive(v.hpMax) && ResourceNumber.positive(v.mpMax);
    }
    public static function validEmergency(v:Object):Boolean {
        return v === null || (v != null && !(v instanceof Array) && typeof v.used == "boolean"
            && ResourceNumber.nonnegative(v.lastHp));
    }
    public static function validCooldownKey(key:String,catalog:Object):Boolean {
        if (typeof key != "string") return false;
        if (key === "weapon:shared" || key === "drug:switch") return true;
        var idx:Number=key.indexOf(":");
        if (idx < 1) return false;
        var channel:String=key.substring(0,idx), suffix:String=key.substr(idx+1);
        if (channel == "skill") return suffix.length>0 && suffix.length<=120 && catalog != null && catalog.hasOwnProperty(suffix);
        var number:Number=Number(suffix);
        if (String(number) !== suffix) return false;
        return channel == "quick" && integer(number,1,12) || channel == "drug" && integer(number,0,3);
    }
    public static function validCooldowns(rows:Array,catalog:Object):Boolean {
        if (!(rows instanceof Array) || rows.length > 256) return false;
        var used:Object={};
        for (var i:Number=0;i<rows.length;i++) {
            var r:Object=rows[i];
            if (r == null || !validCooldownKey(r.key,catalog) || used["k."+r.key] === true
                    || !integer(r.totalSteps,1,2147483647) || !integer(r.remainingSteps,1,r.totalSteps)) return false;
            used["k."+r.key]=true;
        }
        return true;
    }
    public static function validLoot(ledger:Object, config:Object):Boolean {
        if (ledger == null) return true;
        if (ledger.v !== 3 || !Cf6SoldierLootRules.validLedger(ledger)) return false;
        var family:String="fixed158-v2-", version:String=ledger.rosterVersion;
        if (version.indexOf(family) != 0 || version.length != family.length+16) return false;
        for (var i:Number=family.length;i<version.length;i++)
            if ("0123456789abcdef".indexOf(version.charAt(i))<0) return false;
        if (ledger.policyVersion !== "fixed158-world-pickup-4" && ledger.policyVersion !== "fixed158-ground-pickup-3") return false;
        var identities:Object=config.type61.soldiers.identities;
        if (identities == null) return false;
        for (var id:String in ledger.records) if (!identities.hasOwnProperty(id.substr(2))) return false;
        var prd:Object=ledger.prd;
        if (prd == null || typeof prd != "object" || prd instanceof Array) return false;
        var sum:Number=0;
        for (var key:String in prd) {
            if (key !== "cf6.fixed158.ordinary_rifle_or_material|缴获包"
                    && key !== "cf6.fixed158.elite_rifle_xor_pair_xor_material|缴获包"
                    && key !== "cf6.fixed158.major_rifle_xor_pair_xor_material|缴获包") return false;
            if (!integer(prd[key],0,158)) return false;
            sum+=prd[key];
        }
        return sum <= ledger.eligibleDeaths;
    }
    public static function validEntry(run:Object,d:Object,equipment:Object,catalog:Object,config:Object):Boolean {
        if (!sameEnrollment(run,run) || run.started !== true || run.outcome !== "active"
                || !integer(run.startedAt,1,9007199254740991) || run.planSeed !== undefined && !integer(run.planSeed,1,2147483646)
                || run.clockVersion !== 1 || !integer(run.playTimeMs,0,9007199254740991)
                || d == null || d.v !== 1 || mapIndex(config,d.mapId)<0
                || !validResources(d.resources) || !validCooldowns(d.cooldowns,catalog)
                || !validEmergency(d.emergency) || typeof d.taurusActive != "boolean") return false;
        if (run.routeId === "type61" && !validLoot(run.cf6SoldierLoot,config)) return false;
        if (!d.taurusActive) return true;
        if (equipment.刀.name !== "光斧金牛") return false;
        for (var i:Number=0;i<d.cooldowns.length;i++) if (d.cooldowns[i].key === "weapon:shared") return true;
        return false;
    }
}
