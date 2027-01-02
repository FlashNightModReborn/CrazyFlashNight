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
            enemies:["僵尸.狂暴"], next:i < 5 ? ["m" + (i + 1)] : [],
            spawnPoints:[{id:0,x:700,y:550,Identifier:"出生点-钻头",QuantityMax:1}],
            spawnRefs:[{spawnIndex:0},{x:700,y:550}]});
        return {schema:"wasteland-recruit.v1", id:"wasteland-recruit", stageName:"废城独行招募",
            routeLength:6, levelCap:20, targetLevels:[3, 7, 11, 15, 18, 20], starts:["m0"], maps:maps,
            lootTiers:[{maxLevel:1, items:["PPK"]}, {maxLevel:20, items:["消防斧"]}],
            utilityLootTiers:[{maxLevel:1, items:["弹簧"]}, {maxLevel:20, items:["普通hp药剂"]}]};
    }
    private static function equipment():Object {
        return {头部装备:"黑框眼镜", 上装装备:"白色中山上装", 下装装备:"Andy工装裤", 手枪:"PPK"};
    }
    public static function runAllTests():Void {
        passed = 0; failed = 0;
        var definition:Object = WastelandRecruitDefinition;
        var previous:Object = definition._data, previousItemData:Object = org.flashNight.arki.item.ItemUtil.itemDataDict;
        org.flashNight.arki.item.ItemUtil.itemDataDict = {
            PPK:{name:"PPK",use:"手枪",data:{level:1}}, 消防斧:{name:"消防斧",use:"刀",data:{level:10}},
            弹簧:{name:"弹簧",use:"材料",data:{}}, 普通hp药剂:{name:"普通hp药剂",use:"药剂",price:100,data:{}},
            普通mp药剂:{name:"普通mp药剂",use:"药剂",price:50,data:{}}, 抗生素:{name:"抗生素",use:"药剂",price:250,data:{}},
            肾上腺素:{name:"肾上腺素",use:"药剂",price:200,data:{}}, 净化药剂:{name:"净化药剂",use:"药剂",price:6000,data:{}},
            砒霜:{name:"砒霜",use:"材料",price:5000,data:{}}
        };
        var keys:Array = ["_saveExt", "savePath", "等级", "物品栏", "发布消息", "佣兵个数限制", "同伴数据",
            "可雇佣兵", "隐藏的可雇佣兵", "gameworld", "isEasyMode", "isChallengeMode", "基础身价值", "脸型库", "发型库", "units",
            "技能表对象", "主角函数", "技能缓存"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        _root.units = [{id:1, key:"僵尸.狂暴"}];
        _root.技能表对象 = {
            小跳:{MaxLevel:10,UnlockLevel:1,UnlockSP:10,UpgradeSP:5,Type:"武术",Equippable:true},
            兴奋剂:{MaxLevel:10,UnlockLevel:1,UnlockSP:20,UpgradeSP:20,Type:"内功",Equippable:true},
            铁布衫:{MaxLevel:10,UnlockLevel:10,UnlockSP:20,UpgradeSP:20,Type:"内功-内力",Equippable:true}
        };
        _root.主角函数 = {人形怪技能表:[
            {技能名:"小跳",技能等级:1,冷却:1,消耗:5,点数:10,限制:1,类型:"躲避",功能:"高频位移"},
            {技能名:"兴奋剂",技能等级:1,冷却:120,消耗:16,点数:10,限制:1,类型:"增益",功能:"速度"},
            {技能名:"铁布衫",技能等级:1,冷却:120,消耗:16,点数:20,限制:10,类型:"增益",功能:"防护"}
        ]};
        _root.技能缓存 = {};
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
            var recruitPrices:Array = WastelandRecruitService.recruitPrices();
            var hasArsenicPrice:Boolean = false;
            for (var rp:Number = 0; rp < recruitPrices.length; rp++) if (recruitPrices[rp].name === "砒霜") hasArsenicPrice = true;
            check(recruitPrices.length === 5 && !hasArsenicPrice, "pre-sortie potion list excludes non-combat arsenic");
            check(WastelandRecruitService.validLoadout([{name:"普通hp药剂",count:2},{name:"净化药剂",count:1}]) === true
                && WastelandRecruitService.validLoadout([{name:"砒霜",count:1}]) === false,
                "pre-sortie loadout accepts combat potions and rejects arsenic");
            var skillActor:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(first);
            skillActor.level = 10;
            var jumpTwo:Array = [{name:"小跳",level:2},{name:"兴奋剂",level:0},{name:"铁布衫",level:0}];
            var skillPlan:Object = WastelandRecruitService.planSkills(skillActor, jumpTwo,
                ["小跳","","","","","","","","","","",""]);
            check(skillPlan.success && skillPlan.cost === 1500 && skillPlan.skills.小跳 === 2,
                "first skill purchase charges only unlock and newly requested levels");
            skillActor.skills = skillPlan.skills; skillActor.quickSkills = skillPlan.quickSkills;
            var freePlan:Object = WastelandRecruitService.planSkills(skillActor, jumpTwo,
                ["","小跳","","","","","","","","","",""]);
            check(freePlan.success && freePlan.cost === 0 && freePlan.quickSkills[1] === "小跳",
                "reconfiguring an already learned skill for the next sortie is free");
            skillActor.quickSkills = freePlan.quickSkills;
            var upgradePlan:Object = WastelandRecruitService.planSkills(skillActor,
                [{name:"小跳",level:4},{name:"兴奋剂",level:0},{name:"铁布衫",level:0}], skillActor.quickSkills);
            check(upgradePlan.success && upgradePlan.cost === 1000,
                "skill upgrades charge only the delta above the persisted level");
            check(WastelandRecruitService.planSkills(skillActor,
                [{name:"小跳",level:1},{name:"兴奋剂",level:0},{name:"铁布衫",level:0}], skillActor.quickSkills).error === "invalid_skills"
                && WastelandRecruitService.planSkills(skillActor, jumpTwo, ["小跳","小跳","","","","","","","","","",""]).error === "invalid_quick_skills",
                "skill downgrade and duplicate quick keys fail closed");
            var lowActor:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(first);
            check(WastelandRecruitService.planSkills(lowActor,
                [{name:"小跳",level:0},{name:"兴奋剂",level:0},{name:"铁布衫",level:1}], lowActor.quickSkills).error === "level_locked",
                "iron shirt keeps its native level-ten unlock");
            var skillRows:Object = WastelandRecruitService.actorSkillLoadout(skillActor);
            check(skillRows != null && skillRows.skills[0][0] === "小跳" && skillRows.skills[0][1] === 2
                && skillRows.skills[0][2] === true && skillRows.quickSkills[1] === "小跳",
                "temporary actor initialization restores learned rows and quick keys");
            var mercSkills:Array = WastelandRecruitService.buildRuntimeSkills({小跳:2});
            check(mercSkills.length === 1 && mercSkills[0].技能名 === "小跳" && mercSkills[0].技能等级 === 2,
                "graduate runtime uses the purchased skill instead of a random replacement");
            check(WastelandRecruitRules.createRun(["m1", "m2", "m3", "m4", "m5", "m0"], "bookrun_bad", "origin", 1000, 7) == null,
                "new run rejects a non-start route");
            check(WastelandRecruitRules.sameRun(run, org.flashNight.gesh.object.PersistedSnapshot.cloneData(run)), "run identity survives save cloning");
            var legacy:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(run);
            legacy.v = 1;
            var child:Object = org.flashNight.gesh.object.PersistedSnapshot.cloneData(legacy);
            child.startedAt += 1557; child.started = true; child.clockVersion = 1; child.playTimeMs = 17121;
            check(WastelandRecruitRules.checkpointRun(legacy, child) == null && child.startedAt == 2557,
            "v1 timestamp repair belongs to cold import only");
        child.startedAt = legacy.startedAt;
        check(WastelandRecruitRules.checkpointRun(legacy, child).playTimeMs == 17121,
            "a normalized legacy pair resumes without losing its play clock");
        child.seed++;
        check(WastelandRecruitRules.checkpointRun(legacy, child) == null, "resume rejects a different seed");
        child.seed = legacy.seed; child.actor.height++;
        check(WastelandRecruitRules.checkpointRun(legacy, child) == null, "resume rejects a changed recruit");
        child.actor.height--; child.startedAt++; child.v = run.v;
        check(run.v == 2 && WastelandRecruitRules.checkpointRun(run, child) == null,
                "new recruit enrollment rejects a changed timestamp even after entering the stage");
            check(WastelandRecruitRules.checkpointRun(run, run).startedAt == run.startedAt,
                "exact enrollment resumes with its original timestamp");
            child.startedAt = run.startedAt; child.outcome = "victory";
            check(WastelandRecruitRules.checkpointRun(run, child) == null,
                "an exact finished child is reserved for settlement and cannot resume");
            var allStages:Array = WastelandRecruitRules.stages(run, 0);
            check(allStages.length === 6, "six selected maps produce six real stages");
            var totalExperience:Number = 0, dropEnemies:Number = 0;
            var validDrops:Boolean = true, scaling:Boolean = true, previousMapCount:Number = 0;
            var hasEquipment:Boolean = false, hasUtility:Boolean = false;
            for (var i:Number = 0; i < allStages.length; i++) {
                var waves:Array = allStages[i].Wave.SubWave, mapCount:Number = 0;
                if (waves.length !== 4 + i) validDrops = false;
                for (var w:Number = 0; w < waves.length; w++) {
                    var enemies:Array = waves[w].EnemyGroup.Enemy;
                    if (enemies.length < 5 + i + w) scaling = false;
                    mapCount += enemies.length;
                    for (var e:Number = 0; e < enemies.length; e++) {
                        var enemy:Object = enemies[e], experience:Number = Number(enemy.Parameters.最小经验值);
                        if (enemy.Level > 20 || experience <= 0 || experience !== Number(enemy.Parameters.最大经验值)) validDrops = false;
                        totalExperience += experience;
                        var drops:Array = enemy.Parameters.掉落物;
                        if (drops.length > 0) dropEnemies++;
                        for (var d:Number = 0; d < drops.length; d++) {
                            if (drops[d].名字 === "经验值") validDrops = false;
                            if (drops[d].名字 === "经验值" || drops[d].名字 === "金币" || drops[d].名字 == "普通hp药剂"
                                    || drops[d].名字 == "普通mp药剂" || drops[d].名字 == "手枪通用弹药") continue;
                            var item:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(drops[d].名字);
                            var level:Number = Number(item.data.level);
                            if (level > definition.get().targetLevels[i]) validDrops = false;
                            if (item.use === "材料" || item.use === "药剂") hasUtility = true; else hasEquipment = true;
                        }
                    }
                }
                if (i > 0 && mapCount <= previousMapCount) scaling = false;
                previousMapCount = mapCount;
            }
            check(validDrops, "native kill XP replaces XP drops and equipment stays within two expected levels");
            check(dropEnemies >= 6 && hasEquipment && hasUtility, "multiple enemies drop equipment, plugins, materials and potions");
            check(allStages[0].Wave.SubWave[0].EnemyGroup.Enemy[0].SpawnIndex === 0
                && allStages[0].Wave.SubWave[0].EnemyGroup.Enemy[1].x === 700,
                "native spawn points and coordinates replace a blanket right-side spawn");
            check(scaling, "waves and enemy counts increase within and across maps");
            check(totalExperience === 2441388, "one sortie provides one third of the level-twenty native kill budget");
            var drillFound:Boolean = false, drillLinked:Boolean = false, supplyFound:Boolean = false, supplyValid:Boolean = true, supplyError:String = "";
            for (var seed:Number = 1; seed <= 12; seed++) {
                var seededRun:Object = WastelandRecruitRules.createRun(route, "bookrun_seed_" + seed, "origin_fixture", 1000, seed);
                for (var mapIndex:Number = 0; mapIndex < 6; mapIndex++) {
                    var seededStage:Object = WastelandRecruitRules.stage(seededRun, mapIndex);
                    if (seededStage.SpawnPoint.Point.length > 0) {
                        drillFound = true;
                        for (var sw:Number = 0; sw < seededStage.Wave.SubWave.length; sw++)
                            for (var se:Number = 0; se < seededStage.Wave.SubWave[sw].EnemyGroup.Enemy.length; se++)
                                if (seededStage.Wave.SubWave[sw].EnemyGroup.Enemy[se].SpawnIndex === 0) drillLinked = true;
                    }
                    for (var boxIndex:Number = 0; boxIndex < seededStage.Instances.Instance.length; boxIndex++) {
                        supplyFound = true;
                        var supplyBox:Object = seededStage.Instances.Instance[boxIndex];
                        for (var dropIndex:Number = 0; dropIndex < supplyBox.Parameters.掉落物.length; dropIndex++) {
                            var supplyName:String = supplyBox.Parameters.掉落物[dropIndex].名字;
                            var supplyLevel:Number = Number(org.flashNight.arki.item.ItemUtil.getRawItemData(supplyName).data.level);
                            if (supplyLevel > definition.get().targetLevels[mapIndex]) {
                                supplyValid = false;
                                if (supplyError == "") supplyError = supplyName + " L" + supplyLevel + " > map " + mapIndex + " expected L" + definition.get().targetLevels[mapIndex];
                            }
                        }
                    }
                }
            }
            check(drillFound && drillLinked, "some seeds place a drill with additional native-XP enemies");
            check(supplyFound && supplyValid, "some seeds place a level-capped equipment supply box" + (supplyValid ? "" : ": " + supplyError));
            check(WastelandRecruitRules.stages(run, 2).length === 4 && WastelandRecruitRules.stages(run, 2)[0].Event[0].Message.indexOf("3/6") >= 0,
                "resume starts at the saved map without replaying cleared rooms");
            check(WastelandRecruitRules.stages(run, 6).length === 0 && WastelandRecruitRules.stage(run, -1) == null, "invalid map indices fail closed");
            var planA:String = new LiteJSON().stringifySafe(WastelandRecruitRules.stage(run, 3));
            var planB:String = new LiteJSON().stringifySafe(WastelandRecruitRules.stage(run, 3));
            check(planA === planB, "same run and map reproduce the same enemy and loot plan");
            var careerRun:Object = WastelandRecruitRules.createRun(route, "bookrun_career_first", "origin_fixture", 1000, 1729);
            careerRun.actor.skills = {小跳:2}; careerRun.actor.quickSkills[0] = "小跳";
            var careerBag:Object = new org.flashNight.arki.item.itemCollection.ArrayInventory(null, 20);
            careerBag.add(-1, new org.flashNight.arki.item.BaseItem("普通hp药剂", 4, 1), null);
            var careerEquipment:Object = new org.flashNight.arki.item.itemCollection.EquipmentInventory({
                手枪:{name:"PPK",value:{level:1,mods:[]}}});
            _root.物品栏 = {背包:careerBag, 药剂栏:new org.flashNight.arki.item.itemCollection.ArrayInventory(null, 8), 装备栏:careerEquipment};
            var careerMaterials:Object = new org.flashNight.arki.item.itemCollection.DictCollection(null);
            careerMaterials.addValue("弹簧", 4); _root.收集品栏 = {材料:careerMaterials, 情报:new org.flashNight.arki.item.itemCollection.DictCollection(null)};
            WastelandRecruitService.noteStartingItems(careerRun);
            careerBag.add(-1, new org.flashNight.arki.item.BaseItem("普通hp药剂", 12, 1), null);
            careerMaterials.addValue("弹簧", 4);
            _root.savePath = careerRun.slot; _root.等级 = 7; _root.经验值 = 12345; _root.金钱 = 400;
            careerRun.outcome = "victory"; WastelandRecruitService.captureOutcome(careerRun);
            WastelandRecruitService.captureCareer(careerRun);
            var nextRun:Object = WastelandRecruitRules.createRun(route, "bookrun_career_second", "origin_fixture", 2000, 1729,
                _root._saveExt.wastelandRecruit.career);
            check(nextRun.actor.level === 7 && nextRun.actor.experience === 12345 && nextRun.mercEquipment.手枪 === "PPK"
                && nextRun.actor.skills.小跳 === 2 && nextRun.actor.quickSkills[0] === "小跳" && WastelandRecruitRules.validRun(nextRun),
                "later sorties inherit level, experience, equipment and permanent skill configuration");
            var transferredHp:Number = 0, transferredSpring:Number = 0;
            for (var rewardIndex:Number = 0; rewardIndex < careerRun.lootItems.length; rewardIndex++) {
                if (careerRun.lootItems[rewardIndex].name === "普通hp药剂") transferredHp = careerRun.lootItems[rewardIndex].value;
                if (careerRun.lootItems[rewardIndex].name === "弹簧") transferredSpring = careerRun.lootItems[rewardIndex].value;
            }
            check(careerRun.lootMoney === 100 && transferredHp === 3 && transferredSpring === 1,
                "only one quarter of newly acquired supplies becomes the sortie reward");
            check(WastelandRecruitRules.graduate(run, "victory", equipment()) == null, "active run cannot graduate");
            run.outcome = "victory"; run.graduate = true; run.graduateLevel = 20;
            run.actor.skills = {小跳:2, 兴奋剂:3}; run.actor.quickSkills = ["小跳","兴奋剂","","","","","","","","","",""];
            var raw:Object = WastelandRecruitRules.graduate(run, "victory", equipment());
            check(raw != null && raw.level === 20 && raw.id === "wasteland:bookrun_recruit_fixture"
                && raw.equipment.secondary1 === "PPK" && raw.nohybrid === true && raw.skills.小跳 === 2 && raw.skills.兴奋剂 === 3,
                "graduate preserves identity, bounded equipment and purchased skill levels");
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
            check(WastelandRecruitService.settleGraduate(run) && _root.可雇佣兵.length === 1
                && _root.可雇佣兵[0][19].招募技能.小跳 === 2,
                "settlement inserts the graduate and its permanent skills into the live hire pool");
            check(WastelandRecruitService.settleGraduate(run) && _root.可雇佣兵.length === 1
                && WastelandRecruitService.savedDefinitions().length === 1,
                "duplicate settlement cannot duplicate persistent or live records");
            var persisted:Object = WastelandRecruitService.savedDefinitions()[0];
            check(persisted.name === run.actor.name && persisted.gender === run.actor.gender
                && persisted.height === run.actor.height && persisted.level === 20,
                "persistent graduate survives projection with random identity intact");
            _root._saveExt = {wastelandRecruit:{v:1, graduates:[persisted, persisted]}};
            check(WastelandRecruitService.savedDefinitions().length === 1, "saved duplicate identities are collapsed on read");
            var fullList:Array = [];
            for (var gi:Number = 0; gi < 64; gi++) fullList.push({id:"wasteland:bookrun_cap_" + gi});
            var fullFeature:Object = {v:1, graduates:fullList};
            check(WastelandRecruitService.canAcceptGraduate(fullFeature, {id:"wasteland:bookrun_cap_0"}) === true
                && WastelandRecruitService.canAcceptGraduate(fullFeature, {id:"wasteland:bookrun_new_65"}) === false
                && WastelandRecruitService.canAcceptGraduate(fullFeature, null) === false,
                "canAcceptGraduate enforces 64 cap while permitting duplicate idempotent id");
            var unknownLoadoutRun:Object = WastelandRecruitRules.createRun(route, "bookrun_loadout_chk", "origin_fixture", 3000, 1729);
            unknownLoadoutRun.loadout = [{name:"不存在的补给道具_BAD", count:2}, {name:"普通hp药剂", count:2}];
            _root.物品栏 = {
                背包:new org.flashNight.arki.item.itemCollection.ArrayInventory(null, 20),
                装备栏:new org.flashNight.arki.item.itemCollection.EquipmentInventory(null)
            };
            check(WastelandRecruitService.initializeActor(unknownLoadoutRun)
                && _root.物品栏.背包.getItem("0").name === "普通hp药剂"
                && _root.物品栏.背包.getItem("1") == null,
                "initializeActor constructs loadout supplies via BaseItem.create and skips unrestorable items");

            var growthKeys:Array = ["经验值", "levelUpPolicy", "当前为战斗地图", "等级限制", "根据等级得升级所需经验", "提交经验成长"];
            var savedGrowth:Object = {};
            var presentGrowth:Object = {};
            for (var gk:Number = 0; gk < growthKeys.length; gk++) {
                savedGrowth[growthKeys[gk]] = _root[growthKeys[gk]];
                presentGrowth[growthKeys[gk]] = _root.hasOwnProperty(growthKeys[gk]);
            }
            try {
                var deferredRun:Object = WastelandRecruitRules.createRun(route, "bookrun_deferred_grad", "origin_fixture", 1000, 1729);
                _root.savePath = deferredRun.slot;
                _root._saveExt = {bookRun:deferredRun};
                _root.levelUpPolicy = "transition";
                _root.当前为战斗地图 = true;
                delete _root.等级限制;
                delete _root.根据等级得升级所需经验;
                delete _root.提交经验成长;
                _root.等级 = 20; _root.经验值 = 0;
                var unstubbedFallback:Boolean = WastelandRecruitService.shouldFinishAtCap() === true;
                _root.根据等级得升级所需经验 = function(lv:Number):Number { return Math.floor(13 * lv * lv * lv * lv + 500); };
                var lv20Threshold:Number = _root.根据等级得升级所需经验(19);
                _root.等级 = 19; _root.经验值 = lv20Threshold - 1;
                var belowCap:Boolean = WastelandRecruitService.shouldFinishAtCap() === false;
                _root.经验值 = lv20Threshold;
                var reachedCap:Boolean = WastelandRecruitService.shouldFinishAtCap() === true;
                check(unstubbedFallback && belowCap && reachedCap,
                    "shouldFinishAtCap evaluates deferred reachable Lv20 while falling back safely when thresholds are unstubbed");

                var commitCalls:Number = 0;
                _root.提交经验成长 = function(force:Boolean):Object {
                    commitCalls++;
                    if (force) _root.等级 = 20;
                    return {level:20, skillPoints:30, changed:true};
                };
                deferredRun.outcome = "victory";
                WastelandRecruitService.captureOutcome(deferredRun);
                check(commitCalls === 1 && _root.等级 === 20 && deferredRun.actor.level === 20
                    && deferredRun.graduate === true && deferredRun.graduateLevel === 20,
                    "captureOutcome settles deferred growth facts before freezing level and graduation");

                var fallbackRun:Object = WastelandRecruitRules.createRun(route, "bookrun_deferred_fallback", "origin_fixture", 1000, 1729);
                _root.savePath = fallbackRun.slot;
                _root._saveExt = {bookRun:fallbackRun};
                delete _root.提交经验成长;
                _root.等级 = 19; _root.经验值 = lv20Threshold;
                fallbackRun.outcome = "victory";
                WastelandRecruitService.captureOutcome(fallbackRun);
                check(fallbackRun.actor.level === 20 && fallbackRun.graduate === true && fallbackRun.graduateLevel === 20,
                    "captureOutcome reachableLevel fallback settles Lv20 graduation when root commit helper is absent");
            } finally {
                for (gk = 0; gk < growthKeys.length; gk++) {
                    if (presentGrowth[growthKeys[gk]]) _root[growthKeys[gk]] = savedGrowth[growthKeys[gk]];
                    else delete _root[growthKeys[gk]];
                }
            }
        } finally {
            definition._data = previous;
            org.flashNight.arki.item.ItemUtil.itemDataDict = previousItemData;
            for (var k:Number = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
        trace("WastelandRecruitRulesTest Tests Passed: " + passed);
        trace("WastelandRecruitRulesTest Tests Failed: " + failed);
    }
}
