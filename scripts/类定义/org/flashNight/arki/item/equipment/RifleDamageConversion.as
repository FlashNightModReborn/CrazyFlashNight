import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypeUtil;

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

    public static function begin(item:Object, criticalhit:Object, hasRayAttachment:Boolean, config:Object):Object {
        return {
            nativeFullHealthCritical:criticalhit === "满血暴击",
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
        var pair:Object = stats.override;
        var merge:Object = stats.merge;
        var soft:Object = stats.softOverride;
        var lock:Object = stats.lockOverride;
        var unreviewedHitBehavior:Boolean =
            (pair.hitBehavior !== undefined
                && !reviewedRayFocusHitBehavior(state, mod, pair, rayWriter)
                && !reviewedShieldBreakerHitBehavior(mod, pair))
            || merge.hitBehavior !== undefined
            || soft.hitBehavior !== undefined
            || lock.hitBehavior !== undefined;
        if (unreviewedHitBehavior
                || (pair.bullet !== undefined && !reviewedBullet(state, mod.name, pair.bullet, "override"))
                || (merge.bullet !== undefined && !reviewedBullet(state, mod.name, merge.bullet, "merge"))
                || soft.bullet !== undefined || lock.bullet !== undefined) {
            state.reason = "writer";
            return;
        }

        if (pair.damagetype !== undefined || pair.magictype !== undefined) {
            if (!completePair(pair)) {
                state.reason = "writer";
                return;
            }
            rememberPair(state, pair, mod.name, false, rayWriter);
        }
        var mergeWrites:Boolean = merge.damagetype !== undefined || merge.magictype !== undefined;
        if (((soft.damagetype !== undefined || soft.magictype !== undefined) && !completePair(soft))
                || (mergeWrites && !completePair(merge))
                || stats.cap.damagetype !== undefined || stats.cap.magictype !== undefined
                || stats.flat.damagetype !== undefined || stats.flat.magictype !== undefined
                || stats.percentage.damagetype !== undefined || stats.percentage.magictype !== undefined
                || stats.multiplier.damagetype !== undefined || stats.multiplier.magictype !== undefined
                || stats.curve.damagetype !== undefined || stats.curve.magictype !== undefined) {
            state.reason = "writer";
        }
        if (mergeWrites || lock.damagetype !== undefined || lock.magictype !== undefined) state.legacyPriority = true;
    }

    public static function applyIntent(state:Object, mod:Object):Void {
        if (!state || state.reason) return;
        if (mod.lifecycle.bullet !== undefined || mod.skill || mod.skillSwitch) {
            state.reason = "writer";
            return;
        }
        var intent:Object = mod.rifleDamageIntent;
        if (!intent) return;
        var physical:Boolean = intent.damagetype == "物理";
        if (!physical && !state.nativeFullHealthCritical) return;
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

    private static function reviewedBullet(state:Object, modName:String, bullet:String, operatorName:String):Boolean {
        var proof:Object = state.projectileProof[modName];
        return proof != undefined && proof.operator == operatorName && proof.bullet == bullet
            && (proof.ray === true) == BulletTypeUtil.isRay(bullet);
    }

    private static function reviewedRayFocusHitBehavior(state:Object, mod:Object, pair:Object, rayWriter:Boolean):Boolean {
        if (!rayWriter || pair == null || pair.hitBehavior == undefined) return false;
        if (pair.bullet === undefined || !reviewedBullet(state, mod.name, pair.bullet, "override")) return false;
        var hb:Object = pair.hitBehavior;
        return typeof hb == "object"
            && hb.type == "toughnessVulnerabilityPrimer"
            && hb.profileId == "singleRayFocus"
            && !(Number(hb.crumblePerMilestone) > 0)
            && !(Number(hb.executeAtMax) > 0);
    }

    private static function reviewedShieldBreakerHitBehavior(mod:Object, pair:Object):Boolean {
        if (mod == null || pair == null || pair.hitBehavior == undefined) return false;
        if (pair.bullet !== undefined || pair.damagetype !== undefined || pair.magictype !== undefined) return false;
        var hb:Object = pair.hitBehavior;
        return typeof hb == "object" && hb.type == "shieldBreaker";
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
