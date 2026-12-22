import org.flashNight.aven.Coordinator.EventCoordinator;
import org.flashNight.neur.Event.LifecycleEventDispatcher;
import org.flashNight.neur.ScheduleTimer.CerberusScheduler;
import org.flashNight.neur.ScheduleTimer.TaskManager;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
import org.flashNight.arki.unit.UnitComponent.Deinitializer.StaticDeinitializer;
import org.flashNight.arki.unit.Action.Skill.ContextControlService;

/**
 * #535 原生观测夹具。只在隔离 TestLoader 中运行，不使用玩家存档或游戏关卡。
 * 真正 removeMovieClip / 父卸载与显式事件调用分别标明；OBS 行不等于合同 PASS。
 * 不预设 AVM1 代理身份、回调删除/重入顺序。完整 raw trace 是后续公共 teardown 的证据输入。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.ContextControlLifecycleNativeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var frame:Number;
    private static var stage:Number;
    private static var finished:Boolean;
    private static var driver:MovieClip;
    private static var world:MovieClip;
    private static var manager:TaskManager;
    private static var saved:Object;
    private static var records:Array;
    private static var pending:Object;
    private static var oldActor:MovieClip;
    private static var oldBinding:Object;
    private static var newBinding:Object;
    private static var oldRecord:Object;
    private static var newRecord:Object;
    private static var oldHandler:Function;
    private static var oldContextToken:Object;
    private static var oldContextRegistry:Object;
    private static var patch:Object;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("[TEST_FAIL] ContextControlLifecycleNativeTest " + label); }
    }

    private static function observe(record:Object, eventName:String, detail:String):Void {
        record.events.push(eventName);
        trace("CFN535_NATIVE|" + record.id + "|frame=" + frame + "|" + eventName + "|" + detail);
    }

    private static function freshRecord(id:String):Object {
        var record:Object = {id:id,events:[],contextTokens:[],business:0,disposeCalls:0,unload:0,cycles:0,
            active:true,throws:0,lateCalls:0,callbackDepth:0};
        records.push(record);
        return record;
    }

    private static function makeWorld():MovieClip {
        var clip:MovieClip = _root.createEmptyMovieClip("__cfn535NativeWorld", _root.getNextHighestDepth());
        clip.__stageReturnWorldIdentity = {};
        _root.gameworld = clip;
        return clip;
    }

    private static function makeActor(parent:MovieClip, name:String, record:Object):MovieClip {
        var actor:MovieClip = parent.createEmptyMovieClip(name, parent.getNextHighestDepth());
        actor.__cfn535Identity = {};
        actor.version = 1;
        actor.hp = 100;
        actor.长枪 = {name:"CFN535_fixture",value:{shot:0}};
        actor.攻击模式 = "空手";
        actor.主动战技 = {空手:{名字:"CFN535_base_" + record.id}};
        actor.生命周期函数列表 = [];
        actor.dispatcher = new LifecycleEventDispatcher(actor);
        record.actorIdentity = actor.__cfn535Identity;
        record.dispatcher = actor.dispatcher;
        record.actor = actor;
        record.worldIdentity = parent.__stageReturnWorldIdentity;
        return actor;
    }

    private static function makeRef(actor:MovieClip, record:Object):Object {
        var ref:Object = {自机:actor,装备类型:"长枪",标签名:"CFN535_fixture",
            inputItem:actor.长枪,版本号:actor.version,生命周期函数列表:actor.生命周期函数列表,
            生命周期参数:{},record:record};
        record.ref = ref;
        return ref;
    }

    private static function businessDispose(record:Object):Void {
        record.disposeCalls++;
        observe(record,"dispose_attempt","active=" + record.active);
        if (record.active !== true) return;
        record.active = false;
        record.business++;
        observe(record,"business_retired","count=" + record.business);
    }

    private static function cycle(ref:Object, params:Object):Void {
        ref.record.cycles++;
    }

    private static function bindingSubscriber(record:Object):Function {
        return function():Void { record.lateCalls++; };
    }

    private static function observeUnload(record:Object):Function {
        return function():Void {
            record.unload++;
            ContextControlLifecycleNativeTest.observe(record,"native_unload",
                "parent=" + this._parent + ",dispatcherDestroyed=" + record.dispatcher.isDestroyed());
        };
    }

    /** 隔离机制对照，不声称它已经执行炮台候选的实际 dispose。 */
    private static function localOwnerUnload(record:Object):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,"local_owner_callback","mechanism_probe=true");
            ContextControlLifecycleNativeTest.businessDispose(record);
            GunLifecycleBinding.retire(record.ref.gunBinding);
        };
    }

    private static function install(actor:MovieClip, record:Object, localOwner:Boolean):Object {
        var ref:Object = makeRef(actor,record);
        var binding:Object = GunLifecycleBinding.begin(ref);
        actor.生命周期函数列表.push({动作:businessDispose,额外参数:record});
        EventCoordinator.addUnloadCallback(actor,observeUnload(record));
        if (localOwner) EventCoordinator.addUnloadCallback(actor,localOwnerUnload(record));
        GunLifecycleBinding.subscribe(ref,"CFN535_probe",bindingSubscriber(record),record);
        GunLifecycleBinding.startCycle(ref,cycle);
        return binding;
    }

    public static function runAllTests():Void {
        passed = failed = frame = stage = 0;
        finished = false;
        records = [];
        saved = {world:_root.gameworld,clock:_root.帧计时器,
            life:_root.装备生命周期函数,skills:_root.主动战技函数};
        _root.装备生命周期函数 = {};
        _root.主动战技函数 = {};
        patch = _root.__cfn535CfxApi;
        manager = new TaskManager(new CerberusScheduler(),30);
        var clock:Object = {taskManager:manager,当前帧数:0};
        clock.移除生命周期任务 = function(actor:Object,label:String,parameters:Array):Boolean {
            return ContextControlLifecycleNativeTest.manager.removeLifecycleTask(actor,label,parameters);
        };
        _root.帧计时器 = clock;
        world = makeWorld();
        driver = _root.createEmptyMovieClip("__cfn535NativeDriver",_root.getNextHighestDepth());
        trace("CFN535_NATIVE|START|runtime=" + System.capabilities.version + "|platform=" + System.capabilities.os);
        try {
            testExplicitTeardown();
            testEventMutation();
            testGunReplacement();
            testContextIdentity();
            testProductionOwner();
            testRetainedMovie();
            beginRemove(false);
        } catch (error:Error) {
            check(false,"setup exception " + error);
            finish();
            return;
        }
        driver.onEnterFrame = function():Void {
            ContextControlLifecycleNativeTest.advance();
        };
    }

    private static function testExplicitTeardown():Void {
        var record:Object = freshRecord("explicit_teardown_error");
        var actor:MovieClip = makeActor(world,"explicit",record);
        install(actor,record,false);
        actor.生命周期函数列表.push({动作:function(rec:Object):Void {
            rec.throws++;
            ContextControlLifecycleNativeTest.observe(rec,"throwing_teardown","expected=true");
            throw new Error("CFN535 expected teardown failure");
        },额外参数:record});
        DressupInitializer.teardownLifeCycles(actor);
        DressupInitializer.teardownLifeCycles(actor);
        check(record.throws==1 && record.business==1,"explicit teardown isolates one exception and is repeatable");
        check(!record.ref.gunBinding.active,"explicit teardown retires GunLifecycleBinding");
        check(actor.生命周期函数列表.length==0,"explicit teardown empties callback list");
        removeMovieClip(actor);

        var swap:Object = freshRecord("teardown_list_replacement");
        var nextList:Array = [{动作:businessDispose,额外参数:swap}];
        var holder:MovieClip = makeActor(world,"listSwap",swap);
        swap.nextList = nextList;
        holder.生命周期函数列表.push({动作:function(rec:Object):Void {
            ContextControlLifecycleNativeTest.observe(rec,"replace_list","new_count=" + rec.nextList.length);
            rec.actor.生命周期函数列表 = rec.nextList;
        },额外参数:swap});
        DressupInitializer.teardownLifeCycles(holder);
        observe(swap,"after_old_stack","successorListLength=" + nextList.length + ",business=" + swap.business);
        // 仅记录；无此项原生回执不得把公共 teardown 标为安全。
        removeMovieClip(holder);

        var reentrant:Object = freshRecord("teardown_reentry");
        var unit:MovieClip = makeActor(world,"reentrant",reentrant);
        unit.生命周期函数列表.push({动作:businessDispose,额外参数:reentrant});
        unit.生命周期函数列表.push({动作:function(rec:Object):Void {
            ContextControlLifecycleNativeTest.observe(rec,"teardown_reentry_callback","depth=" + rec.callbackDepth);
            if (rec.callbackDepth==0) {
                rec.callbackDepth++;
                DressupInitializer.teardownLifeCycles(rec.actor);
            }
        },额外参数:reentrant});
        DressupInitializer.teardownLifeCycles(unit);
        observe(reentrant,"after_reentry","disposeCalls=" + reentrant.disposeCalls + ",business=" + reentrant.business);
        check(reentrant.business==1,"owner idempotency survives explicit reentry probe");
        removeMovieClip(unit);
    }

    private static function deletingHandler(record:Object):Function {
        return function():Void {
            record.deleteCalls++;
            ContextControlLifecycleNativeTest.observe(record,"delete_earlier","calls=" + record.deleteCalls);
            EventCoordinator.removeEventListener(record.actor,"onCFN535Probe",record.earlier);
        };
    }

    private static function reenterHandler(record:Object):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,"event_reentry","depth=" + record.callbackDepth);
            if (record.callbackDepth==0) {
                record.callbackDepth++;
                record.actor.onCFN535Probe();
            }
        };
    }

    private static function eventObservation(record:Object,eventName:String,detail:String):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,eventName,detail);
        };
    }

    private static function testEventMutation():Void {
        var record:Object = freshRecord("lifo_delete_earlier_explicit_event");
        var actor:MovieClip = makeActor(world,"deleteEarlier",record);
        record.deleteCalls=0;
        record.earlier=EventCoordinator.addEventListener(actor,"onCFN535Probe",
            eventObservation(record,"earlier_ran","explicit_event=true"));
        EventCoordinator.addEventListener(actor,"onCFN535Probe",deletingHandler(record));
        actor.onCFN535Probe();
        observe(record,"event_complete","deleteCalls=" + record.deleteCalls);
        // 事件分发器真实方法；显式 onCFN535Probe 调用不是原生卸载的替代证据。
        removeMovieClip(actor);

        var nested:Object = freshRecord("lifo_reentry_explicit_event");
        var next:MovieClip = makeActor(world,"eventReenter",nested);
        EventCoordinator.addEventListener(next,"onCFN535Probe",reenterHandler(nested));
        next.onCFN535Probe();
        observe(nested,"event_complete","depth=" + nested.callbackDepth);
        removeMovieClip(next);

        var fault:Object = freshRecord("lifo_throw_explicit_event");
        var target:MovieClip = makeActor(world,"eventFault",fault);
        EventCoordinator.addEventListener(target,"onCFN535Probe",
            eventObservation(fault,"earlier_after_throw","explicit_event=true"));
        EventCoordinator.addEventListener(target,"onCFN535Probe",explicitFaultHandler(fault));
        try { target.onCFN535Probe(); }
        catch (error:Error) { fault.throws++; observe(fault,"caught","error=" + error); }
        check(fault.throws==1,"explicit event fault is observed rather than hidden");
        removeMovieClip(target);
    }

    private static function explicitFaultHandler(record:Object):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,"event_throw","explicit_event=true");
            throw new Error("CFN535 expected event failure");
        };
    }

    private static function testGunReplacement():Void {
        var record:Object = freshRecord("same_ref_label_reinstall");
        var actor:MovieClip = makeActor(world,"gunReinstall",record);
        var first:Object = install(actor,record,false);
        var firstRef:Object = record.ref;
        var firstParameters:Array = first.parameters;
        var guarded:Function=GunLifecycleBinding.subscribe(firstRef,"CFN535_late",bindingSubscriber(record),record);
        var successorRecord:Object=freshRecord("same_ref_label_successor");
        successorRecord.actor=actor;
        var second:Object=install(actor,successorRecord,false);
        GunLifecycleBinding.retire(first);
        guarded();
        check(!first.active && second.active,"old binding retirement cannot retire same-label successor");
        check(GunLifecycleBinding.isLive(second),"successor survives old label retirement");
        check(record.lateCalls==0,"guarded old event rejects after replacement");
        check(!manager.removeLifecycleTask(actor,"CFN535_fixture",firstParameters),"old parameters cannot cancel successor task");
        check(second.parameters!=null,"successor task parameters still owned");
        DressupInitializer.teardownLifeCycles(actor);
        removeMovieClip(actor);
    }

    private static function testRetainedMovie():Void {
        var record:Object=freshRecord("remain_movie_business_retirement");
        var actor:MovieClip=makeActor(world,"remainMovie",record);
        install(actor,record,false);
        StaticDeinitializer.deInitializeUnit(actor);
        observe(record,"after_static_deinitialize","parent=" + actor._parent + ",business=" + record.business
            + ",bindingActive=" + record.ref.gunBinding.active + ",dispatcherDestroyed=" + record.dispatcher.isDestroyed());
        check(actor._parent===world,"remainMovie fixture keeps display clip");
        check(record.business==0,"baseline StaticDeinitializer does not synthesize equipment teardown");
        manager.updateFrame(++frame);
        observe(record,"after_cycle_guard","business=" + record.business + ",bindingActive=" + record.ref.gunBinding.active);
        check(!record.ref.gunBinding.active && record.business==0,"binding guard retirement is distinct from business disposal");
        businessDispose(record);
        removeMovieClip(actor);
    }

    private static function contextAlwaysValid(unit:Object,owner:Object,token:Object):Boolean {
        // 故意不额外保护 MC 身份，单独检验 registry 的独立身份门。
        return true;
    }

    private static function contextAllowed(unit:Object,owner:Object,token:Object):Boolean { return true; }

    private static function contextExecuted(unit:Object,owner:Object,token:Object):Boolean {
        owner.lateCalls++;
        return true;
    }

    private static function registerContext(actor:MovieClip,record:Object):Object {
        var selection:Object = {名字:"CFN535_control_" + record.id};
        var token:Object = ContextControlService.register(actor,record,"空手",100,selection,
            contextAlwaysValid,contextAllowed,contextExecuted);
        record.contextTokens.push(token);
        return token;
    }

    private static function testContextIdentity():Void {
        var record:Object = freshRecord("context_actual_registry_identity");
        var actor:MovieClip = makeActor(world,"contextIdentity",record);
        var first:Object = registerContext(actor,record);
        check(first!=null && ContextControlService.resolve(actor,"空手")===first.selection,
            "actual context resolver selects first activation");
        var aliasRecord:Object = freshRecord("context_foreign_registry");
        var other:MovieClip = makeActor(world,"contextAlias",aliasRecord);
        other.__contextControls = actor.__contextControls;
        other.__contextControlIdentity = {};
        var foreign:Object = registerContext(other,aliasRecord);
        check(first.active && foreign.active && actor.__contextControls !== other.__contextControls
            && ContextControlService.resolve(actor,"空手")===first.selection,
            "native foreign registry alias cannot retire a live actor");
        ContextControlService.revoke(foreign);
        removeMovieClip(other);
        var replacementBase:Object = {名字:"CFN535_base_replaced_during_control"};
        actor.主动战技.空手 = replacementBase;
        ContextControlService.revoke(first);
        check(ContextControlService.resolve(actor,"空手")===replacementBase,
            "actual context revoke preserves a base replaced during activation");
        var second:Object = registerContext(actor,record);
        check(!ContextControlService.revoke(first) && ContextControlService.resolve(actor,"空手")===second.selection,
            "late old revoke does not revoke successor activation");
        var registry:Object = actor.__contextControls;
        var identity:Object = actor.__contextControlIdentity;
        actor.__contextControlIdentity = {};
        check(ContextControlService.resolve(actor,"空手")===replacementBase,
            "registry with mismatched plain identity is ignored");
        check(actor.__contextControls===registry && second.active,
            "invalid query does not mutate registry or perform owner teardown");
        actor.__contextControlIdentity = identity;
        actor.version++;
        check(ContextControlService.resolve(actor,"空手")===replacementBase,
            "unit version change rejects old context registry");
        actor.version--;
        ContextControlService.revoke(second);
        check(actor.__contextControls==undefined && actor.__contextControlIdentity==undefined,
            "final owned revoke releases registry and independent identity");
        observe(record,"context_identity_complete","basePreserved=" + (actor.主动战技.空手===replacementBase));
        removeMovieClip(actor);
    }

    /** 用真实生产 init 安装 owner；激活资源状态由夹具直接构造，不伪称完整部署事务。 */
    private static function installProductionOwner(actor:MovieClip,record:Object):Object {
        var ref:Object = makeRef(actor,record);
        var binding:Object = GunLifecycleBinding.begin(ref);
        patch.initWeapon(ref,{},"chaos");
        check(patch.ownsUnit(ref),"production init installs an owned equipment instance");
        var selection:Object = patch.buildRecallDisplay(ref);
        var token:Object = ContextControlService.register(actor,ref,"空手",100,selection,
            patch.validRecall,patch.canRecallEmptyHand,patch.recallEmptyHand);
        record.contextTokens.push(token);
        record.activation = token;
        record.base = actor.主动战技.空手;
        ref.controlToken = ref.activation = token;
        ref.turretOn = true;
        ref.state = "active";
        ref.guardId = EventCoordinator.addEnterFrameCallback(actor,patch.activationGuard(ref,token));
        actor.__weaponSkillUntilExit = ref;
        var man:MovieClip = actor.createEmptyMovieClip("man",actor.getNextHighestDepth());
        man.射击许可标签 = false;
        man.__cfxAncientFireOwner = token;
        ref.blockedFire = true;
        var fx:MovieClip = world.createEmptyMovieClip("fx_" + record.id,world.getNextHighestDepth());
        fx.__cfxTurretOwner = token;
        record.fx = ref.fx = fx;
        EventCoordinator.addUnloadCallback(fx,productionFxUnload(record));
        EventCoordinator.addUnloadCallback(actor,observeUnload(record));
        GunLifecycleBinding.startCycle(ref,cycle);
        observe(record,"production_owner_installed","activation_seeded=true,full_deploy=NOT_RUN");
        return binding;
    }

    private static function productionFxUnload(record:Object):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,"production_fx_unload",
                "disposed=" + record.ref.disposed + ",tokenActive=" + record.activation.active);
        };
    }

    private static function testProductionOwner():Void {
        check(patch!=null && typeof patch.initWeapon=="function" && typeof patch.dispose=="function",
            "actual Cfx class is linked by the focused TestLoader");
        if(patch==null) throw new Error("CFN535 missing actual Cfx class bridge");
        var record:Object = freshRecord("production_owner_invalid_slot");
        var actor:MovieClip = makeActor(world,"productionInvalid",record);
        installProductionOwner(actor,record);
        var identity:Object = world.__stageReturnWorldIdentity;
        world.__stageReturnWorldIdentity = {};
        check(!patch.ownsUnit(record.ref),"production owner rejects a changed ordinary world identity");
        world.__stageReturnWorldIdentity = identity;
        check(patch.ownsUnit(record.ref),"production owner accepts its captured world identity");
        actor.长枪 = {name:"CFN535_successor_weapon",value:{shot:0}};
        var guard:Function = patch.activationGuard(record.ref,record.activation);
        guard();
        check(record.ref.disposed && !record.activation.active && !record.ref.gunBinding.active,
            "actual invalid guard retires owner context and binding");
        check(actor.主动战技.空手===record.base && record.ref.cooldownUntilMs==0,
            "silent invalid owner does not overwrite base skill or start cooldown");
        check(actor.man.射击许可标签===true && actor.man.__cfxAncientFireOwner==null,
            "live same-owner invalid slot releases only its captured hand-fire lease");
        observe(record,"after_actual_invalid_guard","alive=" + (actor._parent===world)
            + ",fireGate=" + actor.man.射击许可标签 + ",gateOwned=" + (actor.man.__cfxAncientFireOwner===record.activation)
            + ",fxParent=" + record.fx._parent);
        removeMovieClip(actor);

        var late:Object = freshRecord("production_owner_late_unload_same_ref");
        var unit:MovieClip = makeActor(world,"productionLate",late);
        installProductionOwner(unit,late);
        var ref:Object = late.ref;
        var oldUnload:Function = patch.unloadHandler(ref);
        patch.dispose(ref,"invalid");
        var nextBinding:Object = GunLifecycleBinding.begin(ref);
        patch.initWeapon(ref,{},"chaos");
        oldUnload();
        check(!ref.disposed && GunLifecycleBinding.isLive(nextBinding) && patch.ownsUnit(ref),
            "old actual unload closure rejects a replacement installation on the same ref");
        observe(late,"after_old_unload_closure","successorDisposed=" + ref.disposed + ",bindingActive=" + nextBinding.active);
        patch.dispose(ref,"invalid");
        removeMovieClip(unit);

        var rebound:Object = freshRecord("native_binding_replaced_before_dispose");
        var hero:MovieClip = makeActor(world,"productionRebound",rebound);
        installProductionOwner(hero,rebound);
        var installed:Object = rebound.ref;
        var unload:Function = patch.unloadHandler(installed);
        var successor:Object = {};
        hero.man.__cfxAncientFireOwner = successor;
        patch.blockHandFire(installed,hero);
        check(hero.man.__cfxAncientFireOwner === successor && hero.man.射击许可标签 === false,
            "native deployment leaves successor fire lease closed");
        check(!patch.canUseLongGun(hero,"chaos") && !patch.useLongGun(hero,"chaos") && installed.turretOn,
            "native long gun entry cannot recall");
        var replacement:Object = GunLifecycleBinding.begin(installed);
        check(!patch.isLive(installed) && ContextControlService.resolve(hero,"空手") === rebound.base,
            "old recall unavailable immediately after same-ref replacement");
        patch.initWeapon(installed,{},"chaos");
        unload();
        check(!rebound.activation.active && GunLifecycleBinding.isLive(replacement) && patch.isLive(installed),
            "same-ref reinstallation only retires the old binding and recall");
        check(hero.man.__cfxAncientFireOwner === successor && hero.man.射击许可标签 === false,
            "retiring old deployment respects successor fire lease");
        observe(rebound,"rebound_gate","previousActive=" + rebound.activation.active
            + ",newLive=" + patch.isLive(installed) + ",fireGate=" + hero.man.射击许可标签);
        patch.dispose(installed,"invalid");
        removeMovieClip(hero);

        var transition:Object = freshRecord("native_world_change_while_held");
        var held:MovieClip = makeActor(world,"heldAcrossWorld",transition);
        installProductionOwner(held,transition);
        var oldWorldIdentity:Object = world.__stageReturnWorldIdentity;
        world.__stageReturnWorldIdentity = {};
        var retireHeld:Function = patch.activationGuard(transition.ref,transition.activation);
        retireHeld();
        check(transition.ref.disposed && held.__weaponSkillUntilExit == null && !transition.activation.active,
            "world invalidation while F is held releases the retired deployment");
        world.__stageReturnWorldIdentity = oldWorldIdentity;
        removeMovieClip(held);

        var takeover:Object = freshRecord("native_world_change_new_hold");
        var newer:MovieClip = makeActor(world,"newerHold",takeover);
        installProductionOwner(newer,takeover);
        newer.__weaponSkillUntilExit = successor;
        world.__stageReturnWorldIdentity = {};
        var retireOlder:Function = patch.activationGuard(takeover.ref,takeover.activation);
        retireOlder();
        check(takeover.ref.disposed && newer.__weaponSkillUntilExit === successor,
            "world invalidation cannot revoke a successor hold");
        world.__stageReturnWorldIdentity = oldWorldIdentity;
        removeMovieClip(newer);
    }

    private static function beginProductionRemove():Void {
        pending = freshRecord("native_remove_production_owner");
        var actor:MovieClip = makeActor(world,"productionNative",pending);
        installProductionOwner(actor,pending);
        observe(pending,"before_remove","actual_Cfx_owner=true,activation_seeded=true");
        removeMovieClip(actor);
        pending.waitStart=frame;
    }

    private static function beginProductionTail():Void {
        pending = freshRecord("native_production_grace_after_binding_retire");
        var actor:MovieClip = makeActor(world,"productionGrace",pending);
        installProductionOwner(actor,pending);
        var ref:Object = pending.ref;
        var guardId:String = ref.guardId;
        // 只构造回收后的尾项；调用真实 revoke/grace/wrapper，原生帧稍后派发 owner guard。
        ref.turretOn = false;
        ref.state = "idle";
        patch.revokeControl(ref,true);
        patch.startPostRecallGrace(actor,ref);
        check(!pending.activation.active && ref.guardId===guardId && ref.graceActivation===pending.activation,
            "context revoke preserves the same owner guard for post-recall grace");
        actor.长枪 = {name:"CFN535_successor_during_grace",value:{shot:0}};
        frame++;
        _root.帧计时器.当前帧数=frame;
        manager.updateFrame(frame);
        check(!ref.gunBinding.active && !ref.disposed && actor.man.射击许可标签===false,
            "actual GunLifecycleBinding wrapper retires before business owner guard");
        observe(pending,"after_actual_wrapper_before_native_guard","tail_seeded=true,bindingActive="
            + ref.gunBinding.active + ",disposed=" + ref.disposed + ",guardRetained=" + (ref.guardId===guardId));
        pending.waitStart=frame;
    }

    private static function beginRemove(localOwner:Boolean):Void {
        pending=freshRecord(localOwner ? "native_remove_local_owner" : "native_remove_baseline");
        var actor:MovieClip=makeActor(world,localOwner ? "localOwner" : "baseline",pending);
        install(actor,pending,localOwner);
        observe(pending,"before_remove","localOwner=" + localOwner);
        removeMovieClip(actor);
        pending.waitStart=frame;
    }

    private static function beginParentRemove():Void {
        var parent:MovieClip=world.createEmptyMovieClip("parentCase",world.getNextHighestDepth());
        parent.__stageReturnWorldIdentity=world.__stageReturnWorldIdentity;
        pending=freshRecord("native_parent_remove_local_owner");
        var actor:MovieClip=makeActor(parent,"child",pending);
        install(actor,pending,true);
        EventCoordinator.addUnloadCallback(parent,function():Void {
            trace("CFN535_NATIVE|native_parent_remove_local_owner|parent_unload");
        });
        removeMovieClip(parent);
        pending.waitStart=frame;
    }

    private static function beginSamePath():Void {
        oldRecord=freshRecord("native_same_path_old");
        oldActor=makeActor(world,"samePath",oldRecord);
        oldBinding=install(oldActor,oldRecord,true);
        oldContextToken=registerContext(oldActor,oldRecord);
        oldContextRegistry=oldActor.__contextControls;
        oldHandler=GunLifecycleBinding.subscribe(oldRecord.ref,"CFN535_late",bindingSubscriber(oldRecord),oldRecord);
        removeMovieClip(oldActor);
        pending=oldRecord;
        pending.waitStart=frame;
    }

    private static function finishSamePath():Void {
        newRecord=freshRecord("native_same_path_new");
        var actor:MovieClip=makeActor(world,"samePath",newRecord);
        newBinding=install(actor,newRecord,true);
        observe(oldRecord,"new_clip_created","oldEqualsNew=" + (oldActor===actor)
            + ",oldPathIdentityMatches=" + (oldActor.__cfn535Identity===oldRecord.actorIdentity)
            + ",newIdentityMatches=" + (actor.__cfn535Identity===newRecord.actorIdentity));
        oldHandler();
        GunLifecycleBinding.retire(oldBinding);
        check(GunLifecycleBinding.isLive(newBinding),"old callback cannot retire same-path new binding");
        check(oldRecord.lateCalls==0,"same-path old guarded event remains rejected");
        check(newRecord.business==0,"same-path successor business untouched by old retirement");
        // 强制复制旧 registry 并适配可复制字段；独立 identity 必须仍挡住它。
        // 原生 old/new proxy 比较单独记账；这里不依赖比较结果来得到通过。
        oldContextRegistry.unit=actor;
        oldContextRegistry.version=actor.version;
        oldContextRegistry.dispatcher=actor.dispatcher;
        actor.__contextControls=oldContextRegistry;
        actor.__contextControlIdentity={};
        var base:Object=actor.主动战技.空手;
        check(ContextControlService.resolve(actor,"空手")===base,
            "same-path copied registry without its independent identity cannot claim successor");
        var nextContext:Object=registerContext(actor,newRecord);
        check(nextContext!=null && !oldContextToken.active && !ContextControlService.revoke(oldContextToken)
            && ContextControlService.resolve(actor,"空手")===nextContext.selection,
            "new registration retires stale registry and old revoke cannot affect successor context");
        observe(newRecord,"context_same_path_complete","oldTokenActive=" + oldContextToken.active
            + ",newTokenActive=" + nextContext.active + ",basePreserved=" + (actor.主动战技.空手===base));
        ContextControlService.revoke(nextContext);
        DressupInitializer.teardownLifeCycles(actor);
        removeMovieClip(actor);
    }

    private static function beginNativeFault():Void {
        pending=freshRecord("native_remove_throwing_callback");
        var actor:MovieClip=makeActor(world,"nativeFault",pending);
        install(actor,pending,true);
        var record:Object=pending;
        EventCoordinator.addUnloadCallback(actor,nativeFaultHandler(record));
        observe(record,"before_remove","throwing_callback=true");
        try { removeMovieClip(actor); }
        catch(error:Error) { record.throws++; observe(record,"outer_caught","error=" + error); }
        record.waitStart=frame;
    }

    private static function nativeFaultHandler(record:Object):Function {
        return function():Void {
            ContextControlLifecycleNativeTest.observe(record,"native_callback_throw","expected=true");
            throw new Error("CFN535 expected native unload callback failure");
        };
    }

    private static function advance():Void {
        if(finished) return;
        frame++;
        _root.帧计时器.当前帧数=frame;
        try {
            manager.updateFrame(frame);
            if(frame>180) { check(false,"native fixture watchdog"); finish(); return; }
            if(frame-pending.waitStart<4) return;
            observe(pending,"after_phase_wait","unload=" + pending.unload + ",business=" + pending.business
                + ",bindingActive=" + pending.ref.gunBinding.active + ",taskCount=" + manager.getStats().n);
            if(stage==0) {
                check(pending.unload==1,"native direct remove invokes observer once");
                check(pending.business==0,"native direct remove baseline does not execute business callbacks");
                businessDispose(pending); GunLifecycleBinding.retire(pending.ref.gunBinding);
                stage=1;beginRemove(true);
            } else if(stage==1) {
                check(pending.business==1,"local owner callback retires business on direct remove");
                stage=2;beginParentRemove();
            } else if(stage==2) {
                check(pending.business==1,"local owner callback runs on parent removal");
                stage=3;beginSamePath();
            } else if(stage==3) {
                finishSamePath();stage=4;beginProductionRemove();
            } else if(stage==4) {
                check(pending.ref.disposed && !pending.activation.active && !pending.ref.gunBinding.active,
                    "native removal invokes actual production owner retirement");
                check(pending.fx._parent==undefined,"native owner retirement removes captured owned world visual");
                check(pending.ref.cooldownUntilMs==0,"native unload does not start local cooldown");
                observe(pending,"actual_owner_gate","disposed=" + pending.ref.disposed
                    + ",tokenActive=" + pending.activation.active + ",fxParent=" + pending.fx._parent);
                stage=5;beginProductionTail();
            } else if(stage==5) {
                check(pending.ref.disposed && pending.ref.guardId==null && pending.ref.graceActivation==null,
                    "native owner guard retires the grace tail after wrapper retirement");
                check(pending.actor.man.射击许可标签===true && pending.actor.man.__cfxAncientFireOwner==null,
                    "native grace retirement returns only its still-owned live actor fire lease");
                check(pending.ref.cooldownUntilMs==0 && pending.actor.主动战技.空手===pending.base,
                    "invalid grace retirement preserves cooldown and base skill");
                observe(pending,"grace_tail_gate","disposed=" + pending.ref.disposed
                    + ",fireGate=" + pending.actor.man.射击许可标签 + ",guardId=" + pending.ref.guardId);
                removeMovieClip(pending.actor);
                stage=6;beginNativeFault();
            } else {
                // 抛错后的回调/清理次序只记录。不得把未执行的业务析构升级为通过。
                observe(pending,"fault_gate","business=" + pending.business + ",outerCaught=" + pending.throws);
                businessDispose(pending);GunLifecycleBinding.retire(pending.ref.gunBinding);
                finish();
            }
        } catch(error:Error) { check(false,"advance exception " + error);finish(); }
    }

    /**
     * 可选真实 AVM1 query microbench。显式传生产 resolver 的相同适配调用。
     * 默认不运行；getTimer 的批耗时不等于真实关卡帧时，不推论 Node/Python 性能。
     */
    public static function runQueryBenchmark(resolve:Function,scope:Object,cold:Object,active:Object,iterations:Number):Void {
        if(resolve==null || !(iterations>0) || iterations>20000) {
            trace("CFN535_PERF|NOT_RUN|invalid_or_missing_explicit_resolver");return;
        }
        var values:Array=[];
        var result:Object;
        for(var warm:Number=0;warm<1000;warm++) result=resolve.call(scope,cold);
        for(var round:Number=0;round<12;round++) {
            var unit:Object=(round%4==0 || round%4==3) ? cold : active;
            var began:Number=getTimer();
            for(var query:Number=0;query<iterations;query++) result=resolve.call(scope,unit);
            var elapsed:Number=getTimer()-began;
            values.push(elapsed);
            trace("CFN535_PERF|batch=" + round + "|kind=" + ((unit===cold)?"cold":"active")
                + "|queries=" + iterations + "|milliseconds=" + elapsed + "|hasResult=" + (result!=null));
        }
        trace("CFN535_PERF|DONE|native_microbench_only=true|real_scene_frame_times=NOT_RUN");
    }

    private static function finish():Void {
        if(finished) return;
        finished=true;
        if(driver!=null) delete driver.onEnterFrame;
        manager.clear();
        for(var i:Number=0;i<records.length;i++) {
            var record:Object=records[i];
            for(var j:Number=0;j<record.contextTokens.length;j++) ContextControlService.revoke(record.contextTokens[j]);
            if(record.activation!=null && record.ref!=null) patch.dispose(record.ref,"invalid");
            if(record.ref!=null) GunLifecycleBinding.retire(record.ref.gunBinding);
            if(record.dispatcher!=null) record.dispatcher.destroy();
            if(record.actor._parent!=undefined) EventCoordinator.clearEventListeners(record.actor);
            record.actor=null;record.ref=null;record.dispatcher=null;
        }
        removeMovieClip(world);
        _root.gameworld=saved.world;
        _root.帧计时器=saved.clock;
        _root.装备生命周期函数=saved.life;
        _root.主动战技函数=saved.skills;
        trace("CFN535_PERF|NOT_RUN|invoke_runQueryBenchmark_explicitly_after_functional_suite");
        trace("ContextControlLifecycleNativeTest Tests Passed: " + passed);
        trace("ContextControlLifecycleNativeTest Tests Failed: " + failed);
        trace("CFN535_NATIVE|DONE|observations_require_review=true|public_teardown_gate=NOT_APPROVED");
        if(typeof _root.contextControlLifecycleNativeComplete=="function") _root.contextControlLifecycleNativeComplete();
        removeMovieClip(driver);
    }
}
