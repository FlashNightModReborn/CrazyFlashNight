import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.component.Damage.DamageResult;
import org.flashNight.arki.component.Damage.UniversalDamageHandle;

class org.flashNight.arki.bullet.BulletComponent.Init.StanceCrushInheritanceTest {
    private static var passed:Number;
    private static var failed:Number;

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;

        var profile:Object = {伤害类型:"破击", 魔法伤害属性:"立场"};
        var enemy:Object = {是否为敌人:true, 固有攻击属性:profile};
        var ally:Object = {是否为敌人:false, 固有攻击属性:profile};
        checkFaction(enemy, "近战子弹", "enemy melee");
        checkFaction(ally, "爆炎手里剑", "allied shuriken");

        var shot:Object = prepare({}, {});
        check(shot.伤害类型 == undefined && shot.魔法伤害属性 == undefined, "unconfigured attacker");

        shot = prepare(enemy, {伤害类型:"魔法", 魔法伤害属性:"毒"});
        check(shot.伤害类型 == "魔法" && shot.魔法伤害属性 == "毒", "explicit poison dart");

        shot = prepare(enemy, {伤害类型:"魔法"});
        check(shot.伤害类型 == "魔法" && shot.魔法伤害属性 == undefined, "explicit magic without an element");

        shot = prepare({固有攻击属性:profile, 伤害类型:"破击", 魔法伤害属性:"装甲"}, {});
        check(shot.伤害类型 == "破击" && shot.魔法伤害属性 == "装甲", "explicit shooter properties");

        shot = prepare(enemy, {slotWeaponProjected:true});
        check(shot.伤害类型 == undefined && shot.魔法伤害属性 == undefined, "weapon slot projection");

        shot = prepare(enemy, {damageTypeAuthoritative:true, 伤害类型:"物理"});
        check(shot.伤害类型 == "物理" && shot.魔法伤害属性 == undefined, "authoritative physical shot");

        shot = prepare(enemy, {lockShooterAttributes:true, 伤害类型:"魔法", 魔法伤害属性:"热"});
        check(shot.伤害类型 == "魔法" && shot.魔法伤害属性 == "热", "locked existing blast");

        shot = prepare({是否为敌人:false, 伤害类型:"破击", 魔法伤害属性:"立场"}, {});
        check(isStance(shot) && shot.是否为敌人 === false, "normal player sword attributes");

        var flight:Object = prepare(ally, {子弹种类:"爆炎手里剑"});
        shot = prepare({是否为敌人:false, 伤害类型:"魔法", 魔法伤害属性:"冲"}, {
            子弹种类:"火焰集束爆炸声",
            lockShooterAttributes:true,
            伤害类型:flight.伤害类型,
            魔法伤害属性:flight.魔法伤害属性
        });
        check(isStance(shot) && shot.是否为敌人 === false, "shuriken snapshot on derived blast");

        trace("StanceCrushInheritanceTest Tests Passed: " + passed);
        trace("StanceCrushInheritanceTest Tests Failed: " + failed);
    }

    private static function checkFaction(shooter:Object, kind:String, label:String):Void {
        var shot:Object = prepare(shooter, {子弹种类:kind});
        check(isStance(shot) && shot.是否为敌人 === shooter.是否为敌人, label + " attributes and faction");
        check(damage(shot, shooter, {}) == 50, label + " damage without stance resistance");
        check(damage(shot, shooter, {立场:25}) == 87.5, label + " damage with stance resistance");
    }

    private static function prepare(shooter:Object, shot:Object):Object {
        if (!shot.子弹种类) shot.子弹种类 = "近战子弹";
        shot.破坏力 = 100;
        shot.Z轴攻击范围 = 60;
        BulletFactory.prepareBulletData(shot, shooter);
        return shot;
    }

    private static function isStance(shot:Object):Boolean {
        return shot.伤害类型 == "破击" && shot.魔法伤害属性 == "立场";
    }

    private static function damage(shot:Object, shooter:Object, resistance:Object):Number {
        var target:Object = {防御力:300, 魔法抗性:resistance};
        UniversalDamageHandle.getInstance().handleBulletDamage(shot, shooter, target, null, new DamageResult());
        return target.损伤值;
    }

    private static function check(condition:Boolean, label:String):Void {
        if (condition) {
            passed++;
            trace("[PASS] " + label);
        } else {
            failed++;
            trace("[FAIL] " + label);
        }
    }
}
