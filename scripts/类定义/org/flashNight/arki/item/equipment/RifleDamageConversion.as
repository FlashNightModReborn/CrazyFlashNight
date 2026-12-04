import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypeUtil;
import org.flashNight.arki.item.equipment.ModRegistry;

/** 已审计步枪的冷结算策略。只追踪伤害对、写入来源和主弹体。 */
class org.flashNight.arki.item.equipment.RifleDamageConversion {
    public static function profileKey(item:Object, tier:String, config:Object):String {
        if (item.use != "长枪" || !config.rifleConversionProfiles) return null;
        var key:String = tier ? config.tierNameToKeyDict[tier] : "data";
        return key && item[key] ? key : null;
    }

    public static function admits(item:Object, key:String, config:Object):Boolean {
        if (!key || (item.weapontype != "战斗步枪" && item.weapontype != "狙击步枪")
                || item.lifecycle || item.skill || item.data.hitBehavior != undefined) return false;
        var bullet:String = config.rifleConversionProfiles[item.name + ":" + key];
        return bullet != undefined && bullet == item.data.bullet
            && budget(item.data.damagetype || "物理") >= 0;
    }

    public static function begin(item:Object, admitted:Boolean, criticalhit:Object,
            complete:Boolean, hasRayAttachment:Boolean, config:Object):Object {
        return {
            reason:!admitted ? "profile" : (!complete ? "mods" : ""),
            facts:{weapontype:item.weapontype, data:{criticalhit:criticalhit}},
            sourceType:item.data.damagetype || "物理",
            sourceBullet:item.data.bullet,
            projectileProof:config.rifleConversionProjectiles,
            blockedBarrel:false,
            hasRayAttachment:hasRayAttachment,
            sawIntent:false,
            sawOptic:false,
            legacyPriority:false
        };
    }

    public static function observe(state:Object, mod:Object, stats:Object, rayWriter:Boolean):Void {
        if (!state || state.reason || !stats) return;
        if (stats.override.hitBehavior !== undefined || stats.merge.hitBehavior !== undefined
                || stats.softOverride.hitBehavior !== undefined || stats.lockOverride.hitBehavior !== undefined
                || !reviewedBullet(state, mod.name, stats.override, "override")
                || !reviewedBullet(state, mod.name, stats.merge, "merge")
                || stats.softOverride.bullet !== undefined || stats.lockOverride.bullet !== undefined) {
            state.reason = "writer";
            return;
        }

        var pair:Object = stats.override;
        if (writesDamagePair(pair)) {
            if (!completePair(pair)) {
                state.reason = "writer";
                return;
            }
            rememberPair(state, pair, mod.name, false, rayWriter);
        }
        if ((writesDamagePair(stats.softOverride) && !completePair(stats.softOverride))
                || (writesDamagePair(stats.merge) && !completePair(stats.merge))
                || writesDamagePair(stats.cap) || writesDamagePair(stats.flat)
                || writesDamagePair(stats.percentage) || writesDamagePair(stats.multiplier)
                || writesDamagePair(stats.curve)) {
            state.reason = "writer";
        }
        if (writesDamagePair(stats.merge) || writesDamagePair(stats.lockOverride)) state.legacyPriority = true;
    }

    public static function applyIntent(state:Object, mod:Object):Void {
        if (!state || state.reason) return;
        if (mod.lifecycle.bullet !== undefined || mod.skill || mod.skillSwitch) {
            state.reason = "writer";
            return;
        }
        var intent:Object = mod.rifleDamageIntent;
        if (!intent || !ModRegistry.evaluateConditionGroup(intent.when, state.facts)) return;
        var physical:Boolean = intent.damagetype == "物理";
        if (physical && (state.hasRayAttachment || BulletTypeUtil.isRay(state.sourceBullet))) {
            state.blockedBarrel = true;
            return;
        }
        state.sawIntent = true;
        if (!physical) state.sawOptic = true;
        rememberPair(state, intent, mod.name, true, false);
    }

    public static function settle(state:Object, modifiers:Object):Object {
        if (!state) return null;
        var result:Object = {status:state.reason || (state.blockedBarrel ? "ray" : "condition"), refund:0};
        if (state.blockedBarrel) result.blockedBarrel = true;
        if (state.reason || !state.sawIntent) return result;
        result.status = "legacy";
        if (state.legacyPriority) return result;

        var bullet:String = modifiers.lockOverrider.bullet || modifiers.merger.bullet
            || modifiers.overrider.bullet || modifiers.softOverrider.bullet || state.sourceBullet;
        var ray:Boolean = BulletTypeUtil.isRay(bullet);
        // 只有合格瞄具在场才把射线类型降为底层，非射线写入仍按安装顺序。
        var opticRay:Boolean = ray && state.sawOptic;
        var pair:Object = opticRay ? state.nonRayPair : state.lastPair;
        var granted:Boolean = opticRay ? state.nonRayGranted : state.lastGranted;
        if (!pair) return result;
        if (ray && granted && pair.damagetype == "物理") {
            result.status = "ray";
            result.blockedBarrel = true;
            return result;
        }

        modifiers.overrider.damagetype = pair.damagetype;
        modifiers.overrider.magictype = pair.magictype;
        if (!granted) return result;

        result.status = "active";
        result.modName = opticRay ? state.nonRaySource : state.lastSource;
        result.authoritative = true;
        // 历史共装的旧射线仍计入普通词条，即便另一弹药随后改写了弹体。
        if (!ray && !state.hasRayAttachment && !state.blockedBarrel) {
            var refund:Number = Math.max(0, budget(state.sourceType) - budget(pair.damagetype));
            if (refund > 0) {
                var multiplier:Number = Number(modifiers.multiplier.power);
                modifiers.multiplier.power = (isNaN(multiplier) ? 1 : multiplier) + refund / 100;
                result.refund = refund;
            }
        }
        return result;
    }

    private static function reviewedBullet(state:Object, modName:String, fields:Object, operatorName:String):Boolean {
        if (fields.bullet === undefined) return true;
        var proof:Object = state.projectileProof[modName];
        return proof != undefined && proof.operator == operatorName && proof.bullet == fields.bullet
            && (proof.ray === true) == BulletTypeUtil.isRay(fields.bullet);
    }

    private static function writesDamagePair(fields:Object):Boolean {
        return fields.damagetype !== undefined || fields.magictype !== undefined;
    }

    private static function completePair(fields:Object):Boolean {
        return typeof fields.damagetype == "string"
            && (fields.damagetype == "物理" || typeof fields.magictype == "string");
    }

    private static function rememberPair(state:Object, pair:Object, name:String, granted:Boolean, rayWriter:Boolean):Void {
        state.lastPair = pair;
        state.lastGranted = granted;
        state.lastSource = name;
        if (!rayWriter) {
            state.nonRayPair = pair;
            state.nonRayGranted = granted;
            state.nonRaySource = name;
        }
    }

    private static function budget(damageType:String):Number {
        if (damageType == "物理") return 0;
        if (damageType == "破击") return 10;
        if (damageType == "魔法") return 25;
        return -1;
    }
}
