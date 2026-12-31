import JSON;
import org.flashNight.neur.Server.test.ArchiveFixture;
import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;
import org.flashNight.arki.item.CharacterBuildService;
import org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
import org.flashNight.arki.unit.UnitComponent.Initializer.StaticInitializer;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBColliderFactory;
import org.flashNight.arki.component.Collider.IColliderFactory;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.neur.Event.LifecycleEventDispatcher;

/**
 * Joint seam: real CharacterBuild owner + production stat adapter + the unmodified
 * player-template refresh function included by the runner. No manual body/ready writes.
 * Peripheral substitutes: in-memory inventory/catalog/save and Web DTO callbacks; no running AI,
 * firing, scheduler ticks, audio or paper-doll renderer. Real blank MovieClips exercise
 * native gotoAndStop + RoutingIntent, but do not represent an authored character timeline.
 * Empty legacy Buff methods model a zero-buff actor; modern BuffManager/dispatcher,
 * colliders, depth manager, numeric projection and all completion proofs stay production.
 */
class org.flashNight.arki.item.CharacterBuildProductionLifecycleTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var world:MovieClip;
    private static var hero:MovieClip;
    private static var coordinator:Object;
    private static var fixture:Object;
    private static var phase:String;
    private static var archive:Object;
    private static var rootKeys:Array=["gameworld","控制目标","物品栏","存档系统","savePath","_saveExt","mydata","存盘标志",
        "性别","脸型","发型","等级","getItemData","itemCatalog","itemUses","_webPanelPauseLease",
        "快捷物品栏键1","快捷物品栏键2","快捷物品栏键3","快捷物品栏键4","药剂组切换键","keyshow",
        "__statCoordinatorForTests","帧计时器","装备引用配置","UI系统","玩家信息界面","敌人函数",
        "基础身价值","身高","金钱","虚拟币","经验值","技能点数","键值设定","玩家称号","difficultyMode","easterEgg",
        "佣兵是否出战信息","同伴数据","同伴数","主角技能表","主线任务进度","商城已购买物品","商城购物车","tasks_to_do","tasks_finished",
        "task_chains_progress","基建系统","宠物信息","宠物领养限制","角色名","允许存档","UpdateTaskProgress","收集品栏","武器类型:dominator","主角被动技能","暂停","当前为战斗地图","最大等级","当前玩家总数","发布消息","服务器",
        "全局健身HP加成","全局健身MP加成","全局健身空攻加成","全局健身防御加成","全局健身内力加成",
        "经脉HP加成","经脉MP加成","经脉防御加成","经脉内力加成","主角是否在地上","server"];
    private static function check(value:Boolean, label:String):Boolean {
        if(value) {passed++;trace("[PASS] CharacterBuildProductionLifecycle: "+label);}
        else {failed++;trace("[FAIL] CharacterBuildProductionLifecycle: "+label);}
        return value;
    }
    private static function noOp():Void {}
    private static function taskId():Number {return 1;}
    public static function runAllTests():Void {
        passed=failed=0;phase="setup";
        var saved:Object={};var i:Number;
        for(i=0;i<rootKeys.length;i++) saved[rootKeys[i]]=_root[rootKeys[i]];
        var oldDepth:DepthManager=DepthManager.instance;
        var oldFactory:IColliderFactory=StaticInitializer.factory;
        fixture=org.flashNight.arki.item.CharacterBuildServiceTest;
        var admissionFixture:Object = LegacySettingsAdmissionFixture.begin();
        try {
            runCase("joint");
            var modes:Array=["visual_absent","mode_commands","host_recovery","host_tail","exit_matrix"];
            for(i=0;i<modes.length && failed==0;i++) {
                CharacterBuildService.testOnlyReset();
                coordinator.resetContext(null,"fixture_between_cases",null);
                DepthManager.instance.dispose();world.removeMovieClip();
                runCase("dominator",modes[i]);
            }
            var recoveryCases:Array=["floor","unequip","swap","resources","identity","corrected_resources","spawn_floor","spawn_bad_seed"];
            for(i=0;i<recoveryCases.length;i++) {
                CharacterBuildService.testOnlyReset();
                coordinator.resetContext(null,"fixture_between_cases",null);
                DepthManager.instance.dispose();world.removeMovieClip();
                runCase("hp",recoveryCases[i]);
            }
            CharacterBuildService.testOnlyReset();
            coordinator.resetContext(null,"fixture_between_cases",null);
            DepthManager.instance.dispose();world.removeMovieClip();
            runCase("huofeng");
        }
        catch(error) {diagnostic("exception",{error:String(error.message==undefined ? error : error.message)});check(false,"exception in "+phase);}
        finally {
            LegacySettingsAdmissionFixture.end(admissionFixture);
            CharacterBuildService.testOnlyReset();
            if(coordinator!=null) coordinator.resetContext(null,"fixture_finished",null);
            if(world!=undefined) world.removeMovieClip();
            if(DepthManager.instance!=null && DepthManager.instance!==oldDepth) DepthManager.instance.dispose();
            DepthManager.instance=oldDepth;StaticInitializer.factory=oldFactory;
            for(i=0;i<rootKeys.length;i++) _root[rootKeys[i]]=saved[rootKeys[i]];
        }
        trace("CharacterBuildProductionLifecycleTest Tests Passed: "+passed);
        trace("CharacterBuildProductionLifecycleTest Tests Failed: "+failed);
    }
    private static function runCase(kind:String,mode:String):Void {
        setup(mode=="exit_matrix");
        archive=ArchiveFixture.begin();
        try {
            if (kind=="joint") {
                runJointCase();
                if (failed==0) runMultiSlotCase();
            } else if (kind=="dominator") {
                runDominatorCase(mode);
            } else if (kind=="hp") {
                org.flashNight.arki.item.CharacterBuildHpRecoveryTest.runCase(mode,org.flashNight.arki.item.CharacterBuildProductionLifecycleTest);
            } else {
                org.flashNight.arki.unit.Action.Huofeng.HuofengEquipmentResetTest.runCase(org.flashNight.arki.item.CharacterBuildProductionLifecycleTest);
            }
        } finally {
            var prior:Object=archive;
            archive=null;
            ArchiveFixture.end(prior);
        }
    }

    // Wait until the domain has returned before delivering the matching archive receipt.
    private static function confirmBuild(before:Number):Void {
        var pending:Object=CharacterBuildService.pauseDiagnostics();
        check(pending.writePending===true && archive.sm.hasProtectedCommit()
            && archive.count==before+1 && archive.last.kind=="asset" && archive.last.slot===_root.savePath
            && archive.last.operationId=="build."+pending.generation+"."+pending.loadoutRevision,
            phase+" holds the exact build and one write until confirmation");
        if (!ArchiveFixture.complete(archive,"confirmed"))
            throw new Error("build_not_confirmed: "+archive.sm._active.error);
        check(!CharacterBuildService.pauseDiagnostics().writePending && !archive.sm.hasProtectedCommit()
            && archive.count==before+1 && _root.存档系统.dirtyMark===false,
            phase+" releases the confirmed build without another send");
    }

    public static function finalizeAndResolve(current:Object):Object {
        var before:Number=archive.count;
        var replies:Array=[];
        var immediate:Object=CharacterBuildService.finalize(current.sessionGeneration,current.loadoutRevision,false,
            function(response:Object):Void { replies.push(response); });
        if (immediate!=null) {
            check(immediate.success===false && replies.length==0 && archive.count==before,
                phase+" rejected projection returns without a checkpoint");
            return immediate;
        }
        check(replies.length==0,phase+" does not publish success on admission");
        confirmBuild(before);
        check(replies.length==1 && replies[0].persistence.changed===true,
            phase+" delivers one persisted finalize result");
        return replies[0];
    }

    private static function resolveCommand(command:String,params:Object):Object {
        var before:Number=archive.count;
        var lease=_root._webPanelPauseLease;
        var savedServer:Object=_root.server;
        var messages:Array=[];
        _root.server={sendSocketMessage:function(text:String):Void { messages.push(text); }};
        try {
            var immediate:Object=command=="recoverDetach" ? CharacterBuildService.recoverDetach(params)
                : CharacterBuildService.execute("finalize",params);
            check(immediate==null && messages.length==0 && lease!=null && _root._webPanelPauseLease===lease,
                command+" retains the pause lease and sends no early response");
            if (immediate!=null) return immediate;
            confirmBuild(before);
            var parser:JSON=new JSON(false);
            var reply:Object=parser.parse(messages[0]);
            check(messages.length==1 && reply.task=="loadout_response" && reply.command===command
                && reply.requestCallId===params.requestCallId && reply.panelInstanceId===params.panelInstanceId
                && reply.persistence.success===true && reply.persistence.changed===true,
                command+" answers the originating request exactly once after confirmation");
            return reply;
        } finally { _root.server=savedServer; }
    }

    private static function setup(forExit:Boolean):Void {
        var seed:Object=fixture.fixtureRoot(1);
        // Reuse only the established in-memory domain ports. Never adopt its fake rebuild or adapter.
        var copy:Array=["物品栏","存档系统","_saveExt","性别","脸型","发型","等级","getItemData","itemCatalog","itemUses",
            "_webPanelPauseLease","快捷物品栏键1","快捷物品栏键2","快捷物品栏键3","快捷物品栏键4","药剂组切换键","keyshow"];
        for(var i:Number=0;i<copy.length;i++) _root[copy[i]]=seed[copy[i]];
        _root.savePath="isolated-character-production-fixture";
        _root.暂停=true;_root.当前为战斗地图=true;_root.当前玩家总数=1;_root.最大等级=60;
        _root.控制目标="fixtureHero";_root.主角被动技能={};
        var bonusKeys:Array=["全局健身HP加成","全局健身MP加成","全局健身空攻加成","全局健身防御加成","全局健身内力加成",
            "经脉HP加成","经脉MP加成","经脉防御加成","经脉内力加成"];
        for(i=0;i<bonusKeys.length;i++) _root[bonusKeys[i]]=0;
        _root.发布消息=noOp;_root.服务器={发布服务器消息:noOp};
        // Rendering and scheduling ports are inert; all stat/dispatcher/BuffManager work stays real.
        _root.帧计时器={当前帧数:100,添加单次任务:taskId,添加任务:taskId,添加循环任务:taskId,
            添加冷却任务:taskId,移除任务:noOp,移除生命周期任务:noOp,
            taskManager:{addLifecycleTask:taskId,removeTask:noOp},
            unitUpdateWheel:{add:taskId,remove:noOp}};
        _root.装备引用配置={刷新所有装扮:noOp};
        _root.UI系统={iconBar:{initialize:noOp}};
        _root.玩家信息界面={刷新攻击模式:noOp,刷新hp显示:noOp,刷新mp显示:noOp};
        _root.敌人函数={魔法伤害种类:["基础","电","热","冷","波","蚀","毒","冲","人类"]};
        world=_root.createEmptyMovieClip("__characterProductionWorld",_root.getNextHighestDepth());
        _root.gameworld=world;world.dispatcher=new LifecycleEventDispatcher(world);
        DepthManager.instance=new DepthManager(world,0,1048575,32);DepthManager.instance.calibrate(-100,500);
        StaticInitializer.factory=new AABBColliderFactory(1);
        hero=world.createEmptyMovieClip(_root.控制目标,world.getNextHighestDepth());
        var base:Object=org.flashNight.arki.unit.PlayerStatProjectionTest.fixture();
        for(var key:String in base) if(key!="_name" && key!="area" && typeof base[key]!="function") hero[key]=base[key];
        // Real player-template methods, including actual passive/weapon/lifecycle functions.
        for(key in _root.主角函数) if(typeof _root.主角函数[key]=="function") hero[key]=_root.主角函数[key];
        hero.名字="isolated Andy";hero.兵种="主角-男";hero.性别="男";hero.是否为敌人=false;
        hero.状态="空手站立";hero.攻击模式="空手";hero.方向="右";hero.速度_min=30;hero.速度_max=40;
        hero.hp=600;hero.hp满血值=1000;hero.mp=200;hero.mp满血值=500;
        hero.被动技能={};hero.label={};hero.unitAI={};
        hero.createEmptyMovieClip("man",1);hero.createEmptyMovieClip("新版人物文字信息",2);
        var area:MovieClip=hero.createEmptyMovieClip("area",3);
        area.beginFill(0,0);area.moveTo(-10,-50);area.lineTo(10,-50);area.lineTo(10,0);area.lineTo(-10,0);area.endFill();
        // Plain items isolate the real shared lifecycle from item-specific scripts.
        var equipment:Object=_root.物品栏.装备栏;
        for(key in equipment.items) delete equipment.items[key];
        var gun0:Object=fixture.equipment("整合长枪A",1,"",[],1);
        var gun1:Object=fixture.equipment("整合长枪B",1,"",[],2);
        var gun2:Object=fixture.equipment("整合长枪C",1,"",[],3);
        equipment.items.长枪=gun0;_root.物品栏.背包.items["0"]=gun1;_root.物品栏.背包.items["1"]=gun2;
        installGun(seed,gun0.name,40);installGun(seed,gun1.name,60);installGun(seed,gun2.name,80);
        var helmet:Object=fixture.equipment("整合头盔",1,"",[],4);
        equipment.items.头部装备=helmet;
        fixture.setCatalogData(seed,helmet.name,{type:"防具",use:"头部装备",data:{level:1,weight:1,hp:0,defence:0}});
        var sequenceSlots:Array=["上装装备","下装装备","手部装备","脚部装备","刀","手枪","长枪"];
        for(i=0;i<sequenceSlots.length;i++) {
            var slot:String=sequenceSlots[i];var item:Object=fixture.equipment("连续换装"+slot,1,"",[],i+5);
            _root.物品栏.背包.items[String(i+2)]=item;
            fixture.setCatalogData(seed,item.name,{type:i<4 ? "防具" : "武器",use:slot,actiontype:"普通",
                data:{level:1,weight:1,hp:0,defence:0,power:30,capacity:20,interval:120,
                    velocity:20,split:1,bullet:"普通子弹",diffusion:0,damage:0,gunpower:0}});
        }
        org.flashNight.arki.item.CharacterBuildExitTest.setup(forExit);
        coordinator=PlayerStatRefreshCoordinator.production();
        coordinator.resetContext(_root.存档系统,String(_root.savePath),_root._saveExt);
        _root.__statCoordinatorForTests=coordinator;
        fixture.__activeMutationRoot=_root;
        CharacterBuildService.testOnlyUseRoot(_root);
        CharacterBuildService.testOnlyUseCallbacks(fixture.writerPersistenceCallbacks(_root));
    }
    private static function installGun(seed:Object,name:String,power:Number):Void {
        var data:Object={type:"武器",use:"长枪",actiontype:"普通",data:{level:1,power:power,capacity:20,
            interval:120,velocity:20,split:1,weight:2,bullet:"普通子弹",diffusion:0,damage:0,gunpower:0}};
        fixture.setCatalogData(seed,name,data);
    }
    private static function runJointCase():Void {
        phase="initial_real_refresh";
        check(typeof _root.刷新人物装扮=="function","production refresh loaded from direct template include");
        _root.刷新人物装扮(hero._name);
        diagnostic("baseline",null);
        if(!check(hero.__playerStatBody!=null && hero.__playerStatFullReady===hero.__playerStatBody
                && hero.__playerStatInitializing===false,"initial fullReady produced by real full template")) return;
        var baseline:Object=coordinator.flush("joint_baseline");
        if(!check(baseline.status=="applied" || baseline.status=="unchanged","production numeric baseline settled")) return;
        phase="open";
        var panel:String="workbench.production.lifecycle";
        var manager:Object=hero.buffManager;
        hero.buffManager=null;
        var unavailable:Object=CharacterBuildService.execute("snapshot",fixture.wireParams(panel,panel+".unready"));
        hero.buffManager=manager;
        if(!check(unavailable.error=="live_unavailable" && hero.buff==undefined,
                "build rejects a missing manager before any inventory mutation")) return;
        var opened:Object=CharacterBuildService.execute("snapshot",fixture.wireParams(panel,panel+".open"));
        diagnostic("opened",opened);
        if(!check(opened.success===true,"real CharacterBuild snapshot admits production-ready actor")) return;
        phase="first_mutation";
        var first:Object=CharacterBuildService.execute("equipEquipment",fixture.equipmentMutationParams("equipEquipment",panel,opened,"长枪",0));
        diagnostic("first_mutation",first);
        if(!check(first.success===true && first.changed===true && first.loadoutRevision==1,"first exact longgun mutation")) return;
        phase="second_mutation";
        var secondParams:Object=fixture.equipmentMutationParams("equipEquipment",panel,first,"长枪",1);
        secondParams.requestCallId=panel+".equip.second";
        var second:Object=CharacterBuildService.execute("equipEquipment",secondParams);
        diagnostic("second_mutation",second);
        if(!check(second.success===true && second.changed===true && second.loadoutRevision==2,"second exact longgun mutation")) return;
        phase="finalize";
        _root.帧计时器.当前帧数++;
        var result:Object=finalizeAndResolve(second);
        diagnostic("finalize",result);
        check(result.success===true,"two committed longgun mutations finalize through real complete lifecycle");
        check(_root.savePath=="isolated-character-production-fixture","save owner remains in the isolated in-memory fixture");
    }
    private static function runMultiSlotCase():Void {
        phase="field_sequence_open";
        var panel:String="workbench.production.field-sequence";
        var current:Object=CharacterBuildService.execute("snapshot",fixture.wireParams(panel,panel+".open"));
        if(!check(current.success===true,"multi-slot sequence opens a fresh exact session")) return;
        var slots:Array=["头部装备","上装装备","下装装备","手部装备","脚部装备","长枪","刀","手枪"];
        var sources:Array=[null,2,3,4,5,8,6,7];
        for(var i:Number=0;i<slots.length;i++) {
            phase="field_sequence_mutation_"+i;
            var command:String=i==0 ? "unequipEquipment" : "equipEquipment";
            var params:Object=fixture.equipmentMutationParams(command,panel,current,slots[i],sources[i]);
            params.requestCallId=panel+".mutation."+i;
            current=CharacterBuildService.execute(command,params);
            diagnostic(phase,current);
            if(!check(current.success===true && current.changed===true && current.loadoutRevision==i+1,
                "head removal and sequential armor/weapon mutation "+i)) return;
        }
        phase="field_sequence_finalize";
        _root.帧计时器.当前帧数++;
        var result:Object=finalizeAndResolve(current);
        diagnostic("field_sequence_finalize",result);
        check(result.success===true && result.closed===true && result.loadoutRevision==8
            && result.liveRevision==8 && result.liveRefreshDirty===false && result.persistence.success===true,
            "eight committed equipment changes finish through the real complete lifecycle");
        check(hero.hp==600 && hero.mp==200,"multi-slot close preserves current HP and MP");
        check(_root.savePath=="isolated-character-production-fixture","multi-slot case never adopts a player save");
    }
    /** Real projection and session with an inert renderer and isolated persistence port. */
    private static function runDominatorCase(mode:String):Void {
        phase="dominator_"+mode;
        _root["武器类型:dominator"]="击杀模式";
        _root.刷新人物装扮(hero._name);coordinator.flush("dominator_baseline");
        var item:Object=fixture.equipment("dominator",1,"",[],20);
        _root.物品栏.背包.items["9"]=item;
        fixture.setCatalogData(_root,item.name,{type:"武器",use:"手枪",actiontype:"普通",
            data:{level:1,weight:1,power:30,capacity:20,interval:120,velocity:20,
                split:1,bullet:"普通子弹",diffusion:0,damage:0,gunpower:0}});
        item.value.shot=11;
        var panel:String="workbench.dominator."+mode;
        var opened:Object=CharacterBuildService.execute("snapshot",fixture.wireParams(panel,panel+".open"));
        if(!check(opened.success===true,mode+" opens before Dominator mutation")) return;
        var changed:Object=CharacterBuildService.execute("equipEquipment",
            fixture.equipmentMutationParams("equipEquipment",panel,opened,"手枪",9));
        if(!check(changed.success===true && changed.changed===true,mode+" equips Dominator")) return;
        var params:Object=fixture.wireParams(panel,panel+".finalize");
        params.sessionGeneration=changed.sessionGeneration;params.expectedLoadoutRevision=changed.loadoutRevision;
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        if (mode=="host_recovery" || mode=="host_tail" || mode=="exit_matrix") {
            var tail:Boolean=mode=="host_tail";
            var debugCoordinator:Object=coordinator;
            var injection:Object=tail ? debugCoordinator.adapter : api;
            var step:String=tail ? "derive" : "buildPersistentSnapshot";
            var original:Function=injection[step];
            injection[step]=function() {throw new Error("fixture_projection_failure");};
            var rejected:Object;
            try {rejected=CharacterBuildService.execute("finalize",params);}
            finally {injection[step]=original;}
            var plan:Object=hero.__playerStatInitPlan;
            var failedBody:Object=hero.__playerStatBody;
            var hp:Number=hero.hp;var mp:Number=hero.mp;
            if (!check(rejected.error=="flush_failed" && plan.stage==(tail ? "final_numeric" : "prepare_numeric")
                    && (plan.tailCheckpoint!=undefined)==tail && archive.count==0,
                    "real started projection fails at its intended checkpoint before saving")) return;
            if (mode=="exit_matrix") {
                org.flashNight.arki.item.CharacterBuildExitTest.run(panel,changed,rejected,check,archive);
                diagnostic("dominator_exit_matrix",null);
                return;
            }
            var recovery:Object=fixture.wireParams(panel,"host.recover.1.1");
            recovery.knownGeneration=opened.sessionGeneration;
            var settled:Object=resolveCommand("recoverDetach",recovery);
            check(settled.success && settled.pauseReleased && settled.recoveryState=="settled"
                && archive.count==1,"exact Host recovery restarts the original failed plan and saves once");
            check((hero.__playerStatBody===failedBody)==tail && hero.hp==hp && hero.mp==mp,
                "tail recovery keeps its body and resources; pre-checkpoint recovery rebuilds once");
            var replay:Object=CharacterBuildService.recoverDetach(recovery);
            check(replay.success && archive.count==1,"repeated Host recovery replays the terminal proof");
        } else {
            var finalized:Object=resolveCommand("finalize",params);
            if (!check(finalized.success && finalized.closed && archive.count==1
                    && hero.__playerStatFullReady===hero.__playerStatBody,"missing renderer allows close after save confirmation")) return;
            check(hero["武器类型:dominator"]=="击杀模式" && item.value.shot==11,
                "initial mode restores without converting saved shots");
            if (mode=="mode_commands") {
                var proof:Object={world:world,actor:hero,item:item,body:hero.__playerStatBody,key:"hand"};
                var skin:Object={__dressupPlacementIdentity:proof};
                hero.dressupRegistry={hand:{identity:proof}};
                check(api.commandDominatorMode(skin,proof,"击杀模式",false) && item.value.shot==1,
                    "real decomposition command converts shots once");
                check(!api.commandDominatorMode(skin,proof,"击杀模式",false) && item.value.shot==1,
                    "replayed mode intent cannot convert twice");
                hero.攻击模式="空手";hero.dominator动画帧=1;
                check(api.commandDominatorMode(skin,proof,"分解模式",true) && item.value.shot==17
                    && _root["武器类型:dominator"]=="分解模式","fold restores stun but retains the selected world mode");
                check(api.commandDominatorMode(skin,proof,"麻醉模式",false) && item.value.shot==11,
                    "stun to lethal uses original rounding");
                api.requestPersistentRefresh(hero,"morph");
                check(item.value.shot==11,"ordinary refresh never repeats the conversion");
                hero.dressupRegistry.hand.identity={};
                check(!api.commandDominatorMode(skin,proof,"击杀模式",false) && item.value.shot==11,
                    "replaced placement cannot write the live item");
            }
        }
        diagnostic("dominator_"+mode,null);
    }
    private static function diagnostic(label:String,result:Object):Void {
        var api:Object=org.flashNight.arki.item.CharacterBuildService;
        var ticket:Object=api._statTicket;
        var plan:Object=hero.__playerStatInitPlan;
        var d:Object=coordinator==null ? {} : coordinator.diagnostics();
        var record:Object={label:label,phase:phase,success:result.success,error:result.error,
            coordinatorStatus:d.status,reason:d.reason,stage:d.stage,dirtyMask:d.dirtyMask,
            ticketStatus:ticket.status,planOpen:plan.open,planStage:plan.stage,planFailed:plan.failed,
            tailStage:plan.tailCheckpoint.stage,initializing:hero.__playerStatInitializing,
            fullReady:hero.__playerStatFullReady!=null && hero.__playerStatFullReady===hero.__playerStatBody,
            hasDressup:hero.hasDressup,hp:hero.hp,hpMax:hero.hp满血值,mp:hero.mp,mpMax:hero.mp满血值};
        var codec:LiteJSON=new LiteJSON();trace("CHARACTER_PRODUCTION_LIFECYCLE "+codec.stringifySafe(record));
    }
}
