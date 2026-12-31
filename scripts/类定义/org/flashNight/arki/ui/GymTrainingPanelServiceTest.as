import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;
import org.flashNight.neur.Server.test.CheckpointFixture;
import org.flashNight.arki.ui.GymTrainingPanelService;

/** 健身付费边界的 TestLoader 回归；所有存档、货币播报均为内存替身。 */
class org.flashNight.arki.ui.GymTrainingPanelServiceTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var fixture:Object;

    public static function runAllTests():Void {
        passed = 0; failed = 0;
        var saved:Object = capture();
        var admissionFixture:Object = LegacySettingsAdmissionFixture.begin();
        fixture = CheckpointFixture.begin();
        try {
            testAppearanceOnOpenWire();
            testStartCancelAndClock();
            testAttributeAndDuplicate();
            testSkillAndCapExperience();
            testInsufficientAndGateChange();
            testNoWriteRefusalsAndLevelGrowth();
            testPendingSaveOnlyRetriesSave();
            testOtherStationsAndContext();
            testLiveAttributeProjection();
            testNotificationSaveExceptionsAndOwnerReceipts();
        } catch (error:Error) {
            failed++;
            trace("[FAIL] GymTraining: unexpected exception: " + error.message);
        } finally {
            LegacySettingsAdmissionFixture.end(admissionFixture);
            restore(saved);
            GymTrainingPanelService._resetForTests();
            CheckpointFixture.end(fixture); fixture = null;
        }
        trace("GymTrainingPanelServiceTest Tests Passed: " + passed);
        trace("GymTrainingPanelServiceTest Tests Failed: " + failed);
    }

    private static function testAppearanceOnOpenWire():Void {
        setup();
        var actor:Object = _root.gameworld.hero;
        actor.手枪2 = {name:"MK23手枪"};
        actor.上装装备 = {name:"绿色马甲"};
        actor.上装装备数据 = {name:"绿色马甲",data:{dressup:"变装-二阶绿色马甲"}};
        var originalServer = _root.server;
        var transport:Object = {sendSocketMessage:function(message:String):Boolean {
            this.wire = message;
            return true;
        }};
        try {
            _root.server = transport;
            check(org.flashNight.arki.ui.GymPreviewPanelService.openPanel("dumbbell"), "opens with tiered armor");
            // snapshotJson is an escaped JSON string inside the outer request.
            var json:FastJSON = new FastJSON();
            var request:Object = json.parse(transport.wire);
            var portrait:Object = json.parse(request.initData.snapshotJson).portrait;
            check(portrait.equipment["上装装备"] == "绿色马甲" && portrait.equipment["手枪2"] == undefined
                    && portrait.equipmentAppearance == undefined, "legacy Host receives the original portrait shape");
            check(request.equipmentAppearance["上装装备"].dressup == "变装-二阶绿色马甲",
                "current Host receives the resolved armor on the same open request");
        } finally { _root.server = originalServer; }
    }

    private static function setup():Void {
        GymTrainingPanelService._resetForTests();
        GymTrainingPanelService._setNowForTests(1000);
        _root.gameworld = {hero:{}};
        _root.控制目标 = "hero";
        _root.savePath = "gym-test-slot";
        _root._saveExt = {};
        _root.关卡地图帧值 = "gym-test-map";
        _root.允许存档 = true;
        _root.主线任务进度 = 120;
        _root.等级 = 50;
        _root.等级限制 = 100;
        _root.基础身价值 = 100;
        _root.身价 = 5000;
        _root.性别 = "男";
        _root.发型 = "测试发型";
        _root.脸型 = "测试脸型";
        _root.金钱 = 5000000;
        _root.虚拟币 = 1000000;
        _root.经验值 = 100;
        _root.技能点数 = 50;
        _root.全局健身HP加成 = 0;
        _root.全局健身MP加成 = 0;
        _root.全局健身空攻加成 = 0;
        _root.全局健身防御加成 = 0;
        _root.全局健身内力加成 = 0;
        _root.根据等级得升级所需经验 = function(level):Number { return 1000000000000; };
        _root.根据等级计算获得技能点 = function(level):Number { return 25; };
        _root.存档系统 = {markDirty:function():Void {this.dirtyMark = true;}, marked:false};
        _root.存档系统.addProperty("dirtyMark",function():Boolean { return this.marked; },function(value:Boolean):Void {
            if (value && this.rejectMark === true) throw new Error("stub");
            if (value) _root.__gymDirty++;
            this.marked = value;
        });
        _root.记录玩家货币变化 = function(money, kpoint, context):Void {
            _root.__gymFeed++;
            _root.__gymMoneyDelta += Number(money);
            _root.__gymKpointDelta += Number(kpoint);
        };
        _root.__gymDirty = 0;
        _root.__gymFlush = 0;
        _root.__gymFeed = 0;
        _root.__gymMoneyDelta = 0;
        _root.__gymKpointDelta = 0;
        _root.__gymSaveSucceeds = true;
    }

    private static function open(stationId:String):Object {
        return GymTrainingPanelService.prepareOpen(stationId);
    }
    private static function start(preview:Object, projectId:String):Object {
        return GymTrainingPanelService.execute("start", {v:1,openToken:preview.openToken,
            stationId:preview.stationId,projectId:projectId});
    }
    private static function invoke(operation:String, token:String):Object {
        var count:Number = fixture.count;
        var previous:Object = fixture.pending;
        var result:Object = GymTrainingPanelService.execute(operation, {v:1,sessionToken:token});
        _root.__gymFlush += fixture.count-count;
        _root.__gymReason = fixture.reason;
        if (previous == null && fixture.pending != null) {
            if (!CheckpointFixture.complete(fixture,_root.__gymSaveSucceeds ? "confirmed" : "not_committed",true)) throw new Error("gym_pending");
            return GymTrainingPanelService.execute("query",{v:1,sessionToken:token});
        }
        return result;
    }

    private static function testStartCancelAndClock():Void {
        setup();
        var preview:Object = open("dummy");
        check(preview.v == 2 && typeof preview.openToken == "string"
            && preview.projects[0].baseExperience == 10000,
            "open gives versioned token and source-based experience terms");
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        var running:Object = start(preview, "dummy.0");
        check(running.success && running.phase == "running" && running.durationMs == 10000
            && running.award.kind == "stat" && running.award.amount == 3,
            "start returns a bounded zero-write session and expected reward");
        check(_root.__gymDirty == 0 && _root.__gymFlush == 0 && _root.__gymFeed == 0,
            "start has no business or save write");
        var early:Object = invoke("finish", running.sessionToken);
        check(!early.success && early.error == "not_ready" && early.phase == "running"
            && _root.金钱 == 5000000 && _root.经验值 == 100,
            "early finish cannot award or charge");
        var cancelled:Object = invoke("cancel", running.sessionToken);
        check(cancelled.success && cancelled.phase == "cancelled"
            && _root.__gymDirty == 0 && _root.__gymFeed == 0,
            "cancel preserves all business values");
        check(invoke("finish", running.sessionToken).phase == "cancelled"
            && _root.__gymFlush == 0, "cancelled token cannot later finish");
        // 内力训练项已下架并故意留索引空洞：旧项目号不得命中重排后的其它收益。
        var retired:Object = start(open("dummy"), "dummy.3");
        check(!retired.success && retired.error == "project_unavailable",
            "retired inner-power row cannot start from its old project id");
    }

    private static function testAttributeAndDuplicate():Void {
        setup();
        _root.全局健身空攻加成 = 498;
        var running:Object = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        var done:Object = invoke("finish", running.sessionToken);
        check(done.success && done.saved && done.phase == "applied"
            && done.award.kind == "stat" && done.award.amount == 2
            && done.current == 500 && done.cap == 500,
            "partial final training reports actual applied amount");
        check(_root.金钱 == 4940000 && _root.全局健身空攻加成 == 500
            && _root.经验值 == 10100 && _root.__gymDirty == 1
            && _root.__gymFlush == 1 && _root.__gymFeed == 1
            && _root.__gymReason == "ui.gym_training_paid",
            "completion charges, awards, marks dirty and durably saves once");
        var duplicate:Object = invoke("finish", running.sessionToken);
        var queried:Object = invoke("query", running.sessionToken);
        check(duplicate.saved && queried.saved && duplicate.current == 500
            && _root.__gymDirty == 1 && _root.__gymFlush == 1
            && _root.__gymFeed == 1, "duplicate finish and query replay only the receipt");
    }

    private static function testSkillAndCapExperience():Void {
        setup();
        var running:Object = start(open("dumbbell"), "dumbbell.7");
        GymTrainingPanelService._setNowForTests(2000);
        var done:Object = invoke("finish", running.sessionToken);
        check(done.saved && done.award.kind == "skillPoints" && done.award.amount == 25
            && _root.技能点数 == 75 && _root.经验值 == 100
            && _root.虚拟币 == 998750 && _root.__gymKpointDelta == -1250,
            "skill project spends K points only at finish and grants no EXP");

        setup();
        _root.经验值 = 1000000;
        _root.根据等级得升级所需经验 = function(level):Number { return 1; };
        running = start(open("dumbbell"), "dumbbell.7");
        GymTrainingPanelService._setNowForTests(2000);
        done = invoke("finish", running.sessionToken);
        check(done.saved && done.level == 50 && done.skillPoints == 75,
            "skill-only training does not trigger old pending EXP level growth");

        setup();
        _root.全局健身空攻加成 = 500;
        running = start(open("dummy"), "dummy.1");
        check(running.award.kind == "experience" && running.award.amount == 50000,
            "at-cap preview tells player reward converts to extra experience");
        GymTrainingPanelService._setNowForTests(11000);
        done = invoke("finish", running.sessionToken);
        check(done.saved && done.award.capExperience == 50000
            && _root.经验值 == 60100 && _root.全局健身空攻加成 == 500
            && _root.虚拟币 == 994000,
            "at-cap K training completes with 60,000 EXP and no stat increase");
    }

    private static function testInsufficientAndGateChange():Void {
        setup();
        var running:Object = start(open("dummy"), "dummy.0");
        _root.金钱 = 1;
        GymTrainingPanelService._setNowForTests(11000);
        var rejected:Object = invoke("finish", running.sessionToken);
        check(!rejected.success && rejected.error == "insufficient_funds"
            && rejected.phase == "cancelled" && _root.__gymDirty == 0
            && _root.全局健身空攻加成 == 0 && _root.经验值 == 100,
            "completion rechecks balance and rejects without a partial award");

        setup();
        running = start(open("dummy"), "dummy.4");
        _root.主线任务进度 = 67;
        GymTrainingPanelService._setNowForTests(11000);
        rejected = invoke("finish", running.sessionToken);
        check(!rejected.success && rejected.error == "stale_project"
            && rejected.phase == "cancelled" && _root.__gymDirty == 0,
            "newly unavailable gated row cannot finish");
    }

    private static function testPendingSaveOnlyRetriesSave():Void {
        setup();
        _root.__gymSaveSucceeds = false;
        var running:Object = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        var pending:Object = invoke("finish", running.sessionToken);
        check(!pending.success && pending.phase == "save_pending" && !pending.saved
            && _root.__gymDirty == 1 && _root.__gymFlush == 1
            && _root.金钱 == 4940000 && _root.全局健身空攻加成 == 3,
            "save failure retains applied live state behind pending status");
        var priorExt:Object = _root._saveExt;
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(priorExt);
        check(_root._saveExt !== priorExt && GymTrainingPanelService.hasUnconfirmedGrowth(),
            "same-role reward replacement preserves the unconfirmed growth fence");
        check(invoke("query", running.sessionToken).phase == "save_pending"
            && invoke("finish", running.sessionToken).phase == "save_pending"
            && _root.__gymDirty == 1 && _root.__gymFlush == 1,
            "query and duplicate finish do not repeat business or save");
        var recovered:Object = open("squat");
        check(recovered.v == 2 && recovered.stationId == "dummy"
            && recovered.pendingSession.phase == "save_pending"
            && recovered.pendingSession.sessionToken == running.sessionToken
            && recovered.pendingSession.projectId == "dummy.0",
            "same-slot reopen restores the original paid session even from another station");
        var blocked:Object = start(recovered, "dummy.0");
        check(!blocked.success && blocked.error == "save_pending" && _root.__gymDirty == 1,
            "new business start stays blocked during pending save");
        _root.savePath = "other-slot";
        blocked = open("dummy");
        check(blocked.error == "context_changed", "other save slot cannot recover pending write");
        _root.savePath = "gym-test-slot";
        _root.__gymSaveSucceeds = true;
        var saved:Object = invoke("retrySave", running.sessionToken);
        check(saved.success && saved.saved && saved.phase == "applied"
            && _root.__gymDirty == 1 && _root.__gymFlush == 2
            && _root.__gymFeed == 1, "retrySave repeats only the durable fence");
        setup(); running=start(open("dummy"),"dummy.0"); GymTrainingPanelService._setNowForTests(11000);
        fixture.busy = true;
        check(invoke("finish",running.sessionToken).error=="save_unavailable" && _root.__gymDirty==0
            && _root.金钱==5000000 && _root.经验值==100,"busy training never charges or awards");
        fixture.busy = false;
        setup(); running=start(open("dummy"),"dummy.0"); GymTrainingPanelService._setNowForTests(11000);
        var before:Number = fixture.count;
        var provisional:Object = GymTrainingPanelService.execute("finish",{v:1,sessionToken:running.sessionToken});
        check(provisional.phase=="save_pending" && GymTrainingPanelService.hasUnconfirmedGrowth()
            && fixture.pending.operationId===running.sessionToken && fixture.pending.attempt===1, "growth remains behind the pending read gate");
        check(invoke("retrySave",running.sessionToken).phase=="save_pending" && fixture.count===before+1
            && _root.__gymFeed==1,"same-slot retry cannot resubmit an unresolved training");
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        CheckpointFixture.complete(fixture,"confirmed",false);
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        check(invoke("query",running.sessionToken).saved && !GymTrainingPanelService.hasUnconfirmedGrowth()
            && _root.__gymFeed==1 && _root.金钱==4940000,"confirmed growth releases once despite disconnect");
        var originalId:String = fixture.saveId;
        fixture.saveId="ffffffffffffffffffffffffffffffff";
        check(invoke("query",running.sessionToken).error=="context_changed","same-slot replacement cannot reuse growth receipt");
        fixture.saveId=originalId;
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(
            _root.存档系统, String(_root.savePath), _root._saveExt);
        check(invoke("query", running.sessionToken).error == "context_changed"
            && _root.__gymFeed == 1 && _root.金钱 == 4940000,
            "same slot, owner and saveId cannot use a receipt after a real reload");
        setup();
        _root.__gymSaveSucceeds = false;
        running = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        pending = invoke("finish", running.sessionToken);
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(
            _root.存档系统, String(_root.savePath), _root._saveExt);
        check(pending.phase == "save_pending" && !GymTrainingPanelService.hasUnconfirmedGrowth()
            && invoke("retrySave", running.sessionToken).error == "context_changed"
            && open("squat").stationId == "squat" && _root.__gymFlush == 1 && _root.__gymFeed == 1,
            "a real reload retires pending growth without blocking or replaying on the new role");
    }

    private static function testNoWriteRefusalsAndLevelGrowth():Void {
        setup();
        var preview:Object = open("dummy");
        var badStart:Object = GymTrainingPanelService.execute("start", {v:1,
            openToken:"gym.open.foreign",stationId:"dummy",projectId:"dummy.0"});
        check(!badStart.success && badStart.phase == "preview" && !badStart.saved
            && badStart.openToken == "gym.open.foreign", "start refusal is an exact preview-phase response");
        _root.金钱 = 1;
        var poorStart:Object = start(preview, "dummy.0");
        check(!poorStart.success && poorStart.error == "insufficient_funds"
            && poorStart.phase == "preview" && _root.__gymDirty == 0,
            "start rechecks live balance before beginning a doomed timer");
        _root.金钱 = 5000000;
        var running:Object = start(preview, "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        var method:Function = fixture.manager.checkpoint;
        fixture.manager.checkpoint = undefined;
        var refused:Object = invoke("finish", running.sessionToken);
        fixture.manager.checkpoint = method;
        check(!refused.success && refused.error == "save_unavailable"
            && refused.phase == "cancelled" && refused.sessionToken == running.sessionToken
            && _root.__gymDirty == 0 && _root.金钱 == 5000000,
            "missing durable save cancels without charging");

        setup();
        running = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        _root.经验值 = 9007199254740991;
        refused = invoke("finish", running.sessionToken);
        check(!refused.success && refused.error == "state_unavailable"
            && refused.phase == "cancelled" && _root.__gymDirty == 0
            && _root.全局健身空攻加成 == 0 && _root.金钱 == 5000000,
            "unsafe experience balance rejects atomically");

        setup();
        running = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        _root.存档系统.rejectMark = true;
        refused = invoke("finish", running.sessionToken);
        check(!refused.success && refused.error == "save_unavailable"
            && refused.phase == "cancelled" && _root.金钱 == 5000000
            && _root.经验值 == 100 && _root.__gymFeed == 0,
            "dirty-mark exception cannot leave a partial gym settlement");

        setup();
        _root.根据等级得升级所需经验 = function(level):Number {
            return level == 50 ? 10100 : 1000000000000;
        };
        running = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        var done:Object = invoke("finish", running.sessionToken);
        check(done.saved && done.level == 51 && done.experience == 10100
            && done.skillPoints == 75 && _root.身价 == 5100,
            "attribute training experience and resulting level/SP gain share one save");
    }

    private static function testOtherStationsAndContext():Void {
        setup();
        // HP/MP 上限练级空间已减半（2000→1000），让出的那一半改由经脉穴位发放。
        _root.全局健身HP加成 = 995;
        var running:Object = start(open("dumbbell"), "dumbbell.1");
        GymTrainingPanelService._setNowForTests(11000);
        var done:Object = invoke("finish", running.sessionToken);
        check(done.saved && done.current == 1000 && done.award.amount == 5,
            "dumbbell HP cap uses source row and actual gain");

        setup();
        _root.全局健身MP加成 = 995;
        running = start(open("squat"), "squat.0");
        GymTrainingPanelService._setNowForTests(11000);
        done = invoke("finish", running.sessionToken);
        check(done.saved && done.current == 1000 && done.award.amount == 5,
            "squat MP cap uses source row and actual gain");

        setup();
        running = start(open("dummy"), "dummy.0");
        _root.gameworld = {hero:{}};
        GymTrainingPanelService._setNowForTests(11000);
        var invalid:Object = invoke("finish", running.sessionToken);
        check(invalid.phase == "cancelled" && _root.__gymDirty == 0,
            "actor or world replacement cancels unfinished training without writes");
        setup();
        running = start(open("dummy"), "dummy.0");
        _root.关卡地图帧值 = "another-scene";
        GymTrainingPanelService._setNowForTests(11000);
        invalid = invoke("finish", running.sessionToken);
        check(invalid.phase == "cancelled" && _root.__gymDirty == 0
            && _root.金钱 == 5000000,
            "scene stamp change cancels even if the world and actor references persist");
        setup();
        running = start(open("dummy"), "dummy.0");
        _root.gameworld.__stageReturnWorldIdentity = {};
        GymTrainingPanelService._setNowForTests(11000);
        check(invoke("finish", running.sessionToken).phase == "cancelled" && _root.__gymDirty == 0
            && _root.金钱 == 5000000, "new world generation blocks charging even if clip references compare equal");
        setup();
        var stalePreview:Object = open("dummy");
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(
            _root.存档系统, String(_root.savePath), _root._saveExt);
        check(start(stalePreview, "dummy.0").error == "context_changed" && _root.__gymDirty == 0,
            "same-slot role reload invalidates an old open token");
        check(!invoke("finish", "gym.session.foreign").success,
            "foreign session token never commits");
    }

    private static function testLiveAttributeProjection():Void {
        setup();
        var actor:MovieClip = _root.createEmptyMovieClip("hero", _root.getNextHighestDepth());
        _root.gameworld.hero = actor;
        _root.根据等级计算值 = function(minimum:Number, maximum:Number, level:Number):Number {
            return minimum + (maximum - minimum) * level / 100;
        };
        actor.hasDressup = true;
        actor.等级 = 50;
        actor.体重 = 70;
        actor.是否为敌人 = false;
        actor.hp基本满血值 = 1000;
        actor.mp基本满血值 = 100;
        actor.基本防御力 = 300;
        actor.基础命中率 = 10;
        actor.基础韧性系数 = 1.2;
        actor.基础躲闪率 = 5;
        actor.空手攻击力_min = 100;
        actor.空手攻击力_max = 200;
        actor.攻击模式 = "空手";
        actor.area = {_height:1};
        actor._yscale = 100;
        actor.根据模式重新读取武器加成 = function(mode:String):Void {};
        var keys:Array = ["头部装备数据", "上装装备数据", "手部装备数据",
            "下装装备数据", "脚部装备数据", "颈部装备数据", "长枪数据",
            "手枪数据", "手枪2数据", "刀数据", "手雷数据"];
        for (var i:Number = 0; i < keys.length; i++) actor[keys[i]] = {data:{}};
        actor.上装装备数据 = {data:{hp:100, mp:20}};
        actor.buffManager = {syncAllPathBindings:function():Void { _root.__gymBuffSync++; }};
        actor.shield = {refreshStanceResistance:function():Void { _root.__gymShieldSync++; }};
        _root.__gymBuffSync = 0;
        _root.__gymShieldSync = 0;
        _root.__gymHudHp = 0;
        _root.__gymHudMp = 0;
        _root.玩家信息界面 = {
            刷新hp显示:function():Void { _root.__gymHudHp++; },
            刷新mp显示:function():Void { _root.__gymHudMp++; },
            刷新经验值显示:function():Void {}
        };
        actor.hp = 700;
        actor.mp = 40;
        actor.hp满血值=1000;actor.mp满血值=100;
        actor.__playerStatBody={};actor.enableShoot=true;actor.被动技能={};
        var projection:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var slots:Array=org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.getSlotKeys();
        for(i=0;i<slots.length;i++) {
            var slot:String=slots[i];var itemSource:Object={name:"gym-test:"+slot,value:{level:1,mods:[]}};
            actor[slot]=itemSource;
            projection.recordNumericSource(actor,slot,itemSource,actor[slot+"数据"]);
            if(slot=="长枪" || slot=="手枪" || slot=="手枪2" || slot=="刀" || slot=="手雷") actor[slot+"属性"]={};
        }
        org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.beginCanonical(actor);
        org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.completeCanonical(actor);
        var coordinator:org.flashNight.arki.unit.PlayerStatRefreshCoordinator=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
        var worldIdentity:Object=org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        coordinator.bindHero(actor,worldIdentity,actor.__playerStatBody,coordinator.contextToken());
        coordinator.notifyReady(actor,worldIdentity,actor.__playerStatBody,coordinator.contextToken(),null);
        coordinator.flush("gym_fixture_initial");
        _root.__gymHudHp=_root.__gymHudMp=0;
        var beforeAttack:Number = Number(actor.空手攻击力);
        var beforeInner:Number = Number(actor.内力);
        var beforeDefense:Number = Number(actor.防御力);
        var cases:Array = [
            {station:"dummy", project:"dummy.0", property:"空手攻击力", gain:3},
            {station:"dumbbell", project:"dumbbell.0", property:"hp满血值", gain:10},
            {station:"squat", project:"squat.0", property:"mp满血值", gain:10},
            {station:"dumbbell", project:"dumbbell.2", property:"防御力", gain:5}
        ];
        var expected:Object = {空手攻击力:beforeAttack,
            hp满血值:1100, mp满血值:120, 防御力:beforeDefense};
        for (i = 0; i < cases.length; i++) {
            var item:Object = cases[i];
            var startAt:Number = 1000 + i * 30000;
            GymTrainingPanelService._setNowForTests(startAt);
            var running:Object = start(open(item.station), item.project);
            check(running.success && running.phase == "running", "live stat fixture starts " + item.project);
            GymTrainingPanelService._setNowForTests(startAt + 30000);
            var saved:Object = invoke("finish", running.sessionToken);
            expected[item.property] += item.gain;
            check(saved.saved && saved.award.kind == "stat"
                && Number(actor[item.property]) == expected[item.property]
                && actor.hp == 700 && actor.mp == 40,
                "durably saved " + item.project + " updates current actor without healing");
        }
        check(_root.__gymBuffSync == 5 && _root.__gymShieldSync == 5
            && _root.__gymHudHp == 4 && _root.__gymHudMp == 4,
            "four live projections preserve equipment, Buff/shield bindings and refresh HUD");
        check(actor.hp满血值 == 1110 && actor.mp满血值 == 130
            && actor.空手攻击力 == beforeAttack + 3
            && actor.内力 == beforeInner
            && actor.防御力 == beforeDefense + 5,
            "live values match all four persisted gym bonuses without compounding");

        _root.__gymSaveSucceeds = false;
        GymTrainingPanelService._setNowForTests(160000);
        var pendingRun:Object = start(open("dummy"), "dummy.0");
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        GymTrainingPanelService._setNowForTests(170000);
        var pending:Object = invoke("finish", pendingRun.sessionToken);
        check(pending.phase == "save_pending" && actor.空手攻击力 == beforeAttack + 3
            && _root.__gymBuffSync == 5, "failed durable save does not project an unconfirmed live reward");
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        coordinator.invalidate(2,"skills",coordinator.contextToken());
        check(coordinator.flush("cross_domain_pending").reason=="gym_save_pending"
            && actor.空手攻击力==beforeAttack+3 && _root.__gymBuffSync==5,
            "another domain cannot consume Gym's in-memory growth before its exact durable confirmation");
        var sceneRefused:Boolean=false;var equipmentRefused:Boolean=false;
        try {org.flashNight.arki.unit.PlayerStatRefreshCoordinator.beginSceneInitialization(_root.gameworld);} catch(sceneError) {sceneRefused=true;}
        try {org.flashNight.arki.unit.PlayerStatRefreshCoordinator.beginOuterInitialization(actor,null);} catch(equipmentError) {equipmentRefused=true;}
        check(sceneRefused && equipmentRefused && actor.__playerStatInitializing!==true,
            "registered Gym read gate also refuses scene and full-equipment admission while growth is not durable");
        _root.__gymSaveSucceeds = true;
        var retried:Object = invoke("retrySave", pendingRun.sessionToken);
        check(retried.saved && actor.空手攻击力 == beforeAttack + 6
            && _root.__gymBuffSync == 6, "retry projects saved stat exactly once");
        invoke("finish", pendingRun.sessionToken);
        invoke("query", pendingRun.sessionToken);
        check(actor.空手攻击力 == beforeAttack + 6 && _root.__gymBuffSync == 6,
            "duplicate receipts never reproject live stats");
        var savedMoney:Number=_root.金钱;var savedFlushes:Number=_root.__gymFlush;var savedFeeds:Number=_root.__gymFeed;
        _root.__gymProjectionFails=true;
        actor.shield.refreshStanceResistance=function():Void {_root.__gymShieldSync++;if(_root.__gymProjectionFails) throw new Error("gym_saved_projection_fault");};
        GymTrainingPanelService._setNowForTests(200000);
        var projectionRun:Object=start(open("dummy"),"dummy.0");GymTrainingPanelService._setNowForTests(230000);
        var projectionFailed:Object=invoke("finish",projectionRun.sessionToken);
        check(projectionFailed.saved && projectionFailed.phase=="applied" && projectionFailed.projection.status=="failed"
            && _root.__gymFlush==savedFlushes+1 && _root.__gymFeed==savedFeeds+1,
            "durable paid result keeps domain success and exposes actual native projection failure separately");
        _root._saveExt = org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
        var shieldAttempts:Number=_root.__gymShieldSync;
        var queried:Object=invoke("query",projectionRun.sessionToken);invoke("finish",projectionRun.sessionToken);
        check(queried.projection.status=="failed" && _root.__gymShieldSync==shieldAttempts && _root.__gymFlush==savedFlushes+1,
            "cached finish and ordinary query neither retry full projection nor replay the durable save");
        var reopened:Object=open("squat");
        check(reopened.pendingProjection.sessionToken==projectionRun.sessionToken && reopened.stationId=="dummy"
            && start(reopened,"dummy.0").error=="busy","reopen binds the exact saved failed projection and refuses a replacement paid operation");
        _root.__gymProjectionFails=false;
        var recovered:Object=GymTrainingPanelService.execute("query",{v:1,sessionToken:projectionRun.sessionToken,recoverProjection:true});
        check(recovered.saved && (recovered.projection.status=="applied" || recovered.projection.status=="unchanged")
            && actor.空手攻击力==beforeAttack+9 && actor.hp==700 && actor.mp==40
            && _root.__gymFlush==savedFlushes+1 && _root.__gymFeed==savedFeeds+1 && _root.金钱==savedMoney-60000,
            "explicit original-session recovery retries only actual numeric projection without charging, saving or healing again");
        GymTrainingPanelService.execute("query",{v:1,sessionToken:projectionRun.sessionToken,recoverProjection:true});
        check(_root.__gymFlush==savedFlushes+1 && _root.__gymFeed==savedFeeds+1 && actor.空手攻击力==beforeAttack+9,
            "repeated explicit projection recovery remains idempotent after success");
        actor.removeMovieClip();
    }

    private static function testNotificationSaveExceptionsAndOwnerReceipts():Void {
        setup();
        var running:Object = start(open("dummy"), "dummy.0");
        GymTrainingPanelService._setNowForTests(11000);
        _root.记录玩家货币变化 = function():Void { _root.__gymFeed++;throw new Error("owned notification failure"); };
        var done:Object = invoke("finish",running.sessionToken);
        check(done.saved && _root.__gymFlush == 1 && _root.__gymFeed == 1 && _root.金钱 == 4940000,
            "currency notification failure still reaches training save");
        invoke("finish",running.sessionToken);
        check(_root.__gymFlush == 1 && _root.__gymFeed == 1,"duplicate after notification failure cannot repeat business");
        _root.存档系统 = {markDirty:function():Void {}};
        check(invoke("query",running.sessionToken).error == "context_changed","same slot replacement owner rejects old training receipt");
        setup();running = start(open("dummy"),"dummy.0");GymTrainingPanelService._setNowForTests(11000);
        fixture.reject = true;
        done = invoke("finish",running.sessionToken);
        check(done.phase == "save_pending" && _root.金钱 == 4940000 && _root.全局健身空攻加成 == 3,
            "training admission refusal keeps applied authority");
        fixture.reject = false;
        done = invoke("retrySave",running.sessionToken);
        check(done.saved && _root.__gymFlush == 2 && _root.__gymFeed == 1 && _root.金钱 == 4940000
            && _root.全局健身空攻加成 == 3,"admission retry never reapplies paid training");
        setup();
        _root.根据等级得升级所需经验 = function(level):Number {return level == 50 ? 10100 : 1000000000000;};
        running = start(open("dummy"),"dummy.0");GymTrainingPanelService._setNowForTests(11000);
        var replacement:Object;
        var previousProjection:Function = _root.投影已提交任务成长;
        _root.投影已提交任务成长 = function():Void {
            replacement = start(open("squat"),"squat.0");throw new Error("owned projection failure after reentry");
        };
        done = invoke("finish",running.sessionToken);
        _root.投影已提交任务成长 = previousProjection;
        check(done.saved && done.projection.status=="failed" && replacement.error=="busy"
            && invoke("query",running.sessionToken).projection.status=="failed",
            "projection reentry keeps the original saved session and refuses replacement training until its failed projection is recovered");
        check(invoke("finish",running.sessionToken).saved && _root.__gymFeed == 1,"old projection receipt remains idempotent");
    }

    private static function check(value:Boolean, message:String):Void {
        if (value) passed++;
        else { failed++; trace("[FAIL] GymTraining: " + message); }
    }

    private static function capture():Object {
        return {
            extPresent:_root.hasOwnProperty("_saveExt"), ext:_root._saveExt,
            gameworld:_root.gameworld, actorKey:_root.控制目标, savePath:_root.savePath,
            mapFrame:_root.关卡地图帧值,
            canSave:_root.允许存档, progress:_root.主线任务进度,
            level:_root.等级, levelLimit:_root.等级限制,
            baseWorth:_root.基础身价值, worth:_root.身价,
            gender:_root.性别, hair:_root.发型, face:_root.脸型,
            money:_root.金钱, kpoint:_root.虚拟币, experience:_root.经验值,
            skills:_root.技能点数, hp:_root.全局健身HP加成,
            mp:_root.全局健身MP加成, attack:_root.全局健身空攻加成,
            defense:_root.全局健身防御加成, inner:_root.全局健身内力加成,
            threshold:_root.根据等级得升级所需经验,
            levelSkills:_root.根据等级计算获得技能点,
            save:_root.存档系统, currencyFeed:_root.记录玩家货币变化,
            catalog:_root.健身房训练类型,
            levelValue:_root.根据等级计算值, playerInfo:_root.玩家信息界面
        };
    }
    private static function restore(s:Object):Void {
        if (s.extPresent) _root._saveExt = s.ext;
        else delete _root._saveExt;
        _root.gameworld=s.gameworld; _root.控制目标=s.actorKey;
        _root.savePath=s.savePath; _root.关卡地图帧值=s.mapFrame;
        _root.允许存档=s.canSave;
        _root.主线任务进度=s.progress; _root.等级=s.level;
        _root.等级限制=s.levelLimit; _root.基础身价值=s.baseWorth;
        _root.身价=s.worth; _root.性别=s.gender;
        _root.发型=s.hair; _root.脸型=s.face;
        _root.金钱=s.money; _root.虚拟币=s.kpoint;
        _root.经验值=s.experience; _root.技能点数=s.skills;
        _root.全局健身HP加成=s.hp; _root.全局健身MP加成=s.mp;
        _root.全局健身空攻加成=s.attack;
        _root.全局健身防御加成=s.defense;
        _root.全局健身内力加成=s.inner;
        _root.根据等级得升级所需经验=s.threshold;
        _root.根据等级计算获得技能点=s.levelSkills;
        _root.存档系统=s.save; _root.记录玩家货币变化=s.currencyFeed;
        _root.健身房训练类型=s.catalog;
        _root.根据等级计算值=s.levelValue;
        _root.玩家信息界面=s.playerInfo;
    }
}
