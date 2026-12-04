import org.flashNight.arki.scene.WastelandRecruitDefinition;
import org.flashNight.arki.scene.WastelandRecruitRules;
import org.flashNight.arki.scene.WastelandRecruitService;
import org.flashNight.arki.merc.MercLibrary;

class org.flashNight.arki.scene.WastelandRecruitRulesTest {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(value:Boolean, message:String):Void {
        if (value) passed++; else { failed++; trace("[FAIL] WastelandRecruit: " + message); }
    }
    private static function fixture():Object {
        var maps:Array = [];
        for (var i:Number = 0; i < 6; i++) maps.push({id:"m" + i, title:"地图" + i,
            source:"基地门口/商业区.xml", subStage:i % 5, background:"gk7_" + (i % 5 + 1) + "_BG.swf",
            enemies:["僵尸.狂暴"], next:i < 5 ? ["m" + (i + 1)] : []});
        return {schema:"wasteland-recruit.v1", id:"wasteland-recruit", stageName:"废城独行招募",
            routeLength:6, levelCap:20, targetLevels:[3, 7, 11, 15, 18, 20], starts:["m0"], maps:maps,
            lootTiers:[{maxLevel:1, items:["PPK"]}, {maxLevel:20, items:["消防斧"]}]};
    }
    private static function equipment():Object {
        return {头部装备:"黑框眼镜", 上装装备:"白色中山上装", 下装装备:"Andy工装裤", 手枪:"PPK"};
    }
    public static function runAllTests():Void {
        passed = 0; failed = 0;
        var definition:Object = WastelandRecruitDefinition;
        var previous:Object = definition._data;
        var keys:Array = ["_saveExt", "savePath", "等级", "物品栏", "发布消息", "佣兵个数限制", "同伴数据",
            "可雇佣兵", "隐藏的可雇佣兵", "gameworld", "isEasyMode", "isChallengeMode", "基础身价值", "脸型库", "发型库", "units"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        _root.units = [{id:1, key:"僵尸.狂暴"}];
        try {
            check(definition.accept(fixture()), "valid native-shaped content is accepted");
            var route:Array = ["m0", "m1", "m2", "m3", "m4", "m5"];
            check(definition.validRoute(route), "consecutive native links form a route");
            check(!definition.validRoute(["m0", "m2", "m1", "m3", "m4", "m5"]), "route cannot skip an exit");
            check(!definition.validRoute(["m0", "m1", "m1", "m3", "m4", "m5"]), "route cannot repeat a node");
            var first:Object = WastelandRecruitRules.draft(1729), second:Object = WastelandRecruitRules.draft(1729);
            check(first.name === second.name && first.gender === second.gender && first.height === second.height
                && first.face === second.face && first.hair === second.hair, "fixed seed reproduces identity");
            check(first.level === 1 && first.experience === 0 && first.height >= 150 && first.height <= 200,
                "draft is a bounded level-one newcomer");
            var run:Object = WastelandRecruitRules.createRun(route, "bookrun_recruit_fixture", "origin_fixture", 1000, 1729);
            check(run != null && run.actor.name === first.name && run.nextMapIndex === 0 && run.outcome === "active",
                "new run binds random identity and origin");
            check(WastelandRecruitRules.createRun(["m1", "m2", "m3", "m4", "m5", "m0"], "bookrun_bad", "origin", 1000, 7) == null,
                "new run rejects a non-start route");
            check(WastelandRecruitRules.sameRun(run, org.flashNight.gesh.object.PersistedSnapshot.cloneData(run)), "run identity survives save cloning");
            var legacy:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(run);
            legacy.v = 1;
            var child:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(legacy);
            child.startedAt += 1557; child.started = true; child.clockVersion = 1; child.playTimeMs = 17121;
            var recovered:Object = WastelandRecruitRules.checkpointRun(legacy, child);
            check(!WastelandRecruitRules.sameRun(legacy, child) && recovered != null
                && WastelandRecruitRules.sameRun(legacy, recovered) && recovered.playTimeMs == 17121
                && child.startedAt == 2557, "legacy first-entry timestamp is repaired on a copy of the enrolled child");
            child.seed++;
            check(WastelandRecruitRules.checkpointRun(legacy, child) == null, "legacy repair rejects a different seed");
            child.seed = legacy.seed; child.actor.height++;
            check(WastelandRecruitRules.checkpointRun(legacy, child) == null, "legacy repair rejects a changed recruit");
            child.actor.height--; child.clockVersion = 0;
            check(WastelandRecruitRules.checkpointRun(legacy, child) == null, "legacy repair requires the initialized play clock");
            child.clockVersion = 1; child.v = run.v;
            check(run.v == 2 && WastelandRecruitRules.checkpointRun(run, child) == null,
                "new recruit enrollment rejects a changed timestamp even after entering the stage");
            check(WastelandRecruitRules.checkpointRun(run, run).startedAt == run.startedAt,
                "exact enrollment resumes with its original timestamp");
            child.startedAt = run.startedAt; child.outcome = "victory";
            check(WastelandRecruitRules.checkpointRun(run, child) == null,
                "an exact finished child is reserved for settlement and cannot resume");
            var allStages:Array = WastelandRecruitRules.stages(run, 0);
            check(allStages.length === 6, "six selected maps produce six real stages");
            var totalExperience:Number = 0;
            var validDrops:Boolean = true;
            for (var i:Number = 0; i < allStages.length; i++) {
                var waves:Array = allStages[i].Wave.SubWave;
                if (waves.length !== 3) validDrops = false;
                for (var w:Number = 0; w < waves.length; w++) {
                    var enemies:Array = waves[w].EnemyGroup.Enemy;
                    for (var e:Number = 0; e < enemies.length; e++) {
                        if (enemies[e].Level > 20) validDrops = false;
                        var drops:Array = enemies[e].Parameters.掉落物;
                        for (var d:Number = 0; d < drops.length; d++) if (drops[d].名字 === "经验值") totalExperience += drops[d].总数;
                    }
                }
            }
            check(validDrops, "every stage has three waves and no over-cap enemy");
            check(totalExperience === 7324158, "authored experience reaches exactly the cumulative level-twenty threshold");
            check(WastelandRecruitRules.stages(run, 2).length === 4 && WastelandRecruitRules.stages(run, 2)[0].Event[0].Message.indexOf("3/6") >= 0,
                "resume starts at the saved map without replaying cleared rooms");
            check(WastelandRecruitRules.stages(run, 6).length === 0 && WastelandRecruitRules.stage(run, -1) == null, "invalid map indices fail closed");
            var planA:String = new LiteJSON().stringifySafe(WastelandRecruitRules.stage(run, 3));
            var planB:String = new LiteJSON().stringifySafe(WastelandRecruitRules.stage(run, 3));
            check(planA === planB, "same run and map reproduce the same enemy and loot plan");
            check(WastelandRecruitRules.graduate(run, "victory", equipment()) == null, "active run cannot graduate");
            run.outcome = "victory"; run.graduate = true; run.graduateLevel = 20;
            var raw:Object = WastelandRecruitRules.graduate(run, "victory", equipment());
            check(raw != null && raw.level === 20 && raw.id === "wasteland:bookrun_recruit_fixture"
                && raw.equipment.secondary1 === "PPK" && raw.nohybrid === true, "graduate preserves identity and bounded equipment");
            run.graduate = false;
            check(WastelandRecruitRules.graduate(run, "victory", equipment()) == null, "terminal victory without level proof cannot graduate");
            run.graduate = true;

            _root._saveExt = {}; _root.savePath = run.originSlot; _root.等级 = 20;
            var worn:Object = equipment();
            _root.物品栏 = {装备栏:{getItem:function(slot:String):Object {
                return worn[slot] == undefined ? null : {name:worn[slot]};
            }}};
            _root.发布消息 = function(message:String):Void {};
            _root.佣兵个数限制 = 0; _root.同伴数据 = []; _root.可雇佣兵 = []; _root.隐藏的可雇佣兵 = [];
            _root.gameworld = {}; _root.isEasyMode = function():Boolean { return true; };
            _root.isChallengeMode = function():Boolean { return false; }; _root.基础身价值 = 1000;
            _root.脸型库 = ["男脸", "女脸"]; _root.发型库 = [];
            for (var h:Number = 0; h < 77; h++) _root.发型库.push("发型" + h);
            MercLibrary.installDefinitions([]);
            WastelandRecruitService.captureOutcome(run);
            var wrongSlotIgnored:Boolean = run.mercEquipment == null;
            _root.savePath = run.slot; _root._saveExt = {bookRun:run};
            WastelandRecruitService.captureOutcome(run);
            check(wrongSlotIgnored && run.graduate === true && run.graduateLevel === 20
                && run.mercEquipment.手枪 === "PPK" && run.mercEquipment.手枪2 === "",
                "terminal capture records actual equipped item names");
            _root.savePath = run.originSlot; _root._saveExt = {};
            check(WastelandRecruitService.settleGraduate(run) && _root.可雇佣兵.length === 1,
                "settlement inserts the graduate into the live hire pool");
            check(WastelandRecruitService.settleGraduate(run) && _root.可雇佣兵.length === 1
                && WastelandRecruitService.savedDefinitions().length === 1,
                "duplicate settlement cannot duplicate persistent or live records");
            var persisted:Object = WastelandRecruitService.savedDefinitions()[0];
            check(persisted.name === run.actor.name && persisted.gender === run.actor.gender
                && persisted.height === run.actor.height && persisted.level === 20,
                "persistent graduate survives projection with random identity intact");
            _root._saveExt = {wastelandRecruit:{v:1, graduates:[persisted, persisted]}};
            check(WastelandRecruitService.savedDefinitions().length === 1, "saved duplicate identities are collapsed on read");
        } finally {
            definition._data = previous;
            for (var k:Number = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
        trace("WastelandRecruitRulesTest Tests Passed: " + passed);
        trace("WastelandRecruitRulesTest Tests Failed: " + failed);
    }
}
