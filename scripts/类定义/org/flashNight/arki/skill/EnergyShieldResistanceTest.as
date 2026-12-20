import org.flashNight.arki.component.Shield.*;
import org.flashNight.arki.hud.PlayerHudBuffProjection;
import org.flashNight.arki.item.drug.DrugContext;
import org.flashNight.arki.item.drug.effects.*;
import org.flashNight.arki.unit.UnitComponent.Initializer.BuffManagerInitializer;

/** Native fixture: include the real skill and shield frame scripts before running. */
class org.flashNight.arki.skill.EnergyShieldResistanceTest {
    private static var keys:Array = ["基础","热","冷","电","波","蚀","毒","冲"];
    private static var passed:Number;
    private static var charges:Number;
    private static var paid:Number;

    private static function check(ok:Boolean, label:String):Void {
        if (!ok) throw new Error("EnergyShieldResistanceTest: " + label);
        passed++;
    }

    private static function eight(unit:MovieClip, expected:Number, label:String):Void {
        for (var i:Number = 0; i < keys.length; i++) {
            check(unit.魔法抗性[keys[i]] == expected, label + "/" + keys[i]);
        }
        check(unit.魔法抗性.人类 == 11 && unit.魔法抗性.首领 === undefined, label + "/分类");
    }

    private static function spend(name:String, count:Number, detail:Object):Boolean {
        if (name != "能量电池" || count != 1 || detail.reason != "energy_shield" || charges < 1) return false;
        charges--;
        paid++;
        return true;
    }

    public static function runAllTests():Void {
        passed = 0;
        var oldName = _root.控制目标;
        var oldSubmit = _root.singleSubmit;
        var oldContain = _root.singleContain;
        var oldMessage = _root.发布消息;
        var actor:MovieClip = _root.createEmptyMovieClip("__energyResistanceFixture", _root.getNextHighestDepth());
        var hud:PlayerHudBuffProjection = new PlayerHudBuffProjection();
        try {
            _root.控制目标 = actor._name;
            _root.singleSubmit = spend;
            _root.singleContain = function() { return {}; };
            _root.发布消息 = function() {};
            charges = 1; paid = 0;
            actor.hp = actor.hp满血值 = 1000;
            actor.魔法抗性 = {基础:35,热:35,冷:35,电:35,波:35,蚀:35,毒:35,冲:35,人类:11};
            actor.shield = AdaptiveShield.createDormant("test");
            actor.shield.setOwner(actor);
            BuffManagerInitializer.reset(actor);
            hud.setDeckDetails(true);
            hud.initialize(actor.buffManager);
            var skill:Function = _root.技能函数.能量盾释放;
            var condition:Function = _root.技能函数.释放条件.能量盾;
            check(condition.call(actor) && paid == 0, "condition reads inventory");
            eight(actor,35,"base");
            check(skill(actor,10) && paid == 1, "cast pays once");
            check(!skill(actor,10) && paid == 1, "failed payment cannot cast");
            eight(actor,85,"shield");
            var row:Object = hud.snapshotFor(actor)[0];
            check(hud.snapshotFor(actor).length == 1 && row.role == "eres" && row.source.key == "能量盾" &&
                  row.remaining == 1170 && row.total == 1170, "single timed skill card");
            var capacity:Number = actor.shield.getCapacity();
            check(capacity == 40000 && actor.shield.getStrength() == 100, "physical shield");
            check(actor.shield.absorbDamage(10,false,1) == 0 && actor.shield.getCapacity() == capacity-10, "physical absorption");
            var ctx:DrugContext = DrugContext.createWithData("全属性抗性药剂",actor,null);
            var potion:ResistanceBuffEffect = new ResistanceBuffEffect();
            var all:Object = {value:5,mult_positive:2,duration:300,buffId:"test:all"};
            ctx.beginBuffDomain("enhancer");
            potion.execute(ctx,all);
            eight(actor,120,"shield then potion");
            check(actor.魔法抗性.立场 == 120 + ShieldUtil.calcResistanceBonus(100), "stance uses final base once");
            var purify:PurifyEffect = new PurifyEffect();
            purify.execute(ctx,{value:100,scaleWithAlchemy:false});
            eight(actor,120,"purification");
            actor.buffManager.update(299);
            eight(actor,120,"before potion expiry");
            actor.buffManager.update(1);
            eight(actor,85,"potion expiry");
            actor.buffManager.update(870);
            eight(actor,35,"shield expiry");
            // The expired MetaBuff is removed from the HUD on the next manager update.
            actor.buffManager.update(1);
            check(hud.snapshotFor(actor).length == 0,"expired cards removed");
            ctx.beginBuffDomain("enhancer");
            potion.execute(ctx,all);
            eight(actor,75,"potion alone");
            _root.控制目标 = "__other";
            check(skill(actor,10) && paid == 1,"NPC pays no battery");
            eight(actor,120,"potion then shield");
            ctx.beginBuffDomain("enhancer");
            potion.execute(ctx,{property:"热",value:10,mult_positive:2.2,duration:300,buffId:"test:hot"});
            check(Math.abs(actor.魔法抗性.热 - 127) < 0.00001 && actor.魔法抗性.冷 == 85,"targeted enhancer replaces potion only");
            actor.buffManager.update(300);
            actor.buffManager.update(850);
            ctx.beginBuffDomain("enhancer");
            potion.execute(ctx,all);
            actor.buffManager.update(20);
            eight(actor,75,"shield expires first");
            actor.buffManager.update(280);
            eight(actor,35,"potion expires last");
            check(skill(actor,10),"recast before manager replacement");
            var physical:Number = actor.shield.getCapacity();
            BuffManagerInitializer.reset(actor);
            hud.initialize(actor.buffManager);
            eight(actor,35,"manager replacement");
            check(hud.snapshotFor(actor).length == 0 && actor.shield.getCapacity() == physical,"HUD and physical shield independent");
            actor.shield.clear();
            check(actor.魔法抗性.立场 === undefined,"empty shield removes stance");
            trace("EnergyShieldResistanceTest PASS "+passed);
        } finally {
            hud.deinitialize();
            if (actor.buffManager) actor.buffManager.destroy();
            actor.removeMovieClip();
            _root.控制目标 = oldName;
            _root.singleSubmit = oldSubmit;
            _root.singleContain = oldContain;
            _root.发布消息 = oldMessage;
        }
    }
}
