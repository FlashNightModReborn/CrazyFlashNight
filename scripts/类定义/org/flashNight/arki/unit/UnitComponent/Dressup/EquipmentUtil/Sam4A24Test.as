import org.flashNight.arki.item.equipment.PropertyOperators;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.component.Damage.*;

/** Isolated TestLoader contract tests; real XML/asset receipt remains a separate acceptance. */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4A24Test {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[TEST_FAIL] Sam4A24Test: " + label); }
    }
    public static function runAllTests():Void {
        passed = failed = 0;
        var data:Object = {slay:8};
        PropertyOperators.merge(data, {slay:8});
        check(data.slay == 8, "KM8 competes with authored8; it does not add another8");
        var actor:Object = {基础斩杀:2, 斩杀:99, 长枪斩杀:8, 手枪斩杀:8, 手枪2斩杀:5};
        var slots:Array = ["长枪", "手枪", "手枪2"];
        for (var i:Number = 0; i < slots.length; i++) {
            var bullet:Object = {子弹威力:2800};
            ShootInitCore.projectWeaponTraits(bullet, actor, slots[i], data, {}, true);
            BulletInitializer.inheritShooterAttributes(bullet, actor);
            BulletInitializer.inheritShooterAttributes(bullet, actor);
            check(bullet.斩杀 == (i == 2 ? 7 : 10), "actual slot plus base exactly once " + slots[i]);
        }
        bullet = {子弹威力:2800};
        ShootInitCore.projectWeaponTraits(bullet, actor, "长枪", data, {斩杀:0}, true);
        BulletInitializer.inheritShooterAttributes(bullet, actor);
        check(bullet.斩杀 == 0, "explicit caller0 survives inheritance");
        check(settle(80,8,100,0,0,"").hp == 100, "exact8% boundary is not an execute");
        check(settle(79,8,100,0,0,"").hp == 0, "below8% executes");
        check(settle(79,5,100,0,0,"").hp == 99, "SBC5 is not raised to8");
        check(settle(79,8,100,100,0,"").hp == 99, "equal shield strength blocks");
        check(settle(79,8,99,100,0,"").hp == 99, "critical multiplier cannot bypass raw power gate");
        var target:Object = settle(79,8,101,100,50,"");
        check(target.hp == 0 && target.损伤值 == 149 && target.shield.consumed == 50,
            "shield capacity and remaining HP settled exactly once");
        check(settle(1,8,100,0,0,"MISS").hp == 21, "MISS cannot execute");
        check(settle(1,8,100,0,0,"躲闪").hp == 21, "dodge cannot execute");
        trace("--- Sam4A24Test: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }
    private static function settle(remaining:Number, slay:Number, power:Number, strength:Number,
                                   capacity:Number, status:String):Object {
        var shield:Object = {strength:strength, capacity:capacity, consumed:0,
            getStrength:function():Number { return this.strength; },
            getCapacity:function():Number { return this.capacity; },
            consumeCapacity:function(value:Number):Number { this.consumed += value; this.capacity -= value; return value; }};
        var target:Object = {hp:remaining+20, hp满血值:1000, 损伤值:20, shield:shield};
        var result:DamageResult = new DamageResult(); result.dodgeStatus = status;
        ExecuteDamageHandle.getInstance().handleBulletDamage({斩杀:slay,子弹威力:power}, null, target, null, result);
        return target;
    }
}
