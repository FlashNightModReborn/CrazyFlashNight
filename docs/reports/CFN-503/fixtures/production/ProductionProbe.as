import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.Action.Skill.*;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import flash.display.BitmapData;
import flash.geom.Matrix;

/** Isolated native boundary probes. No save/UI/real input; real actor/RSL and routing/air bodies.
 * Manual order and injected fault lanes are identified in every case. They are not a game journey.
 */
class cfn503.ProductionProbe {
    private static var world:MovieClip, hero:MovieClip, driver:MovieClip;
    private static var row:Object, rows:Array, saved:Object, initial:Object;
    private static var index:Number, age:Number, frame:Number, sequence:Number, phase:String;
    private static var codec:LiteJSON;
    private static var oldMan:MovieClip, oldToken:Object, oldSource:Object, oldUnload:Function;
    private static var staticDepth:Number, tickCalls:Number, stateCalls:Number, loopCount:Number;
    private static var ids:Array;
    private static var startedAt:Number, caseStartedAt:Number;
    private static var schedulerFacade:Object, operation:String, tickEvents:Array;
    private static var completionCalls:Number, completionAt:Number;
    public static function noop():Void {}
    public static function taskId():Number {return 1;}
    public static function emit(experiment:String, caseId:String, variant:String, eventName:String, fields:Object):Void {
        if(codec==undefined) codec=new LiteJSON();
        if(sequence==undefined) sequence=0;
        var identity:Object=_root.cfn503Identity;
        var value:Object={experiment:experiment,case_id:caseId,variant:variant,event:eventName,
            frame:fields.native_frame!=undefined ? fields.native_frame : (frame==undefined ? 0 : frame),
            phase:fields.gear_phase!=undefined ? fields.gear_phase : (phase==undefined ? "entry" : phase),sequence:++sequence,
            run_id:identity.run_id,build_id:identity.build_id,source_commit:identity.source_commit,
            fixture_digest:identity.fixture_digest,fields:fields};
        if(typeof _root.cfn503Record=="function") _root.cfn503Record(value);
        else trace("CFN503|"+codec.stringifySafe(value));
    }
    private static function record(eventName:String,fields:Object):Void {emit(row.experiment,row.case_id,row.variant,eventName,fields);}
    private static function objectId(value:Object):Number {
        if(value==null) return 0;
        if(typeof value=="movieclip") return -1; // NEVER assign execution identity to MC equality.
        for(var i:Number=0;i<ids.length;i++) if(ids[i]===value) return i+1;
        ids.push(value);return ids.length;
    }
    private static function clip(value:MovieClip):Object {
        if(typeof value!="movieclip") return {present:false};
        var point:Object={x:0,y:0};value.localToGlobal(point);
        var box:Object=value.getBounds(world);
        return {present:true,name:value._name,path:String(value),depth:value.getDepth(),parent:String(value._parent),
            frame:value._currentframe,total:value._totalframes,visible:value._visible,alpha:value._alpha,
            marker:objectId(value.__cfn503Marker),gun_token:objectId(value.__gunPoseToken),
            dynamic:value.__isDynamicMan===true,global_x:point.x,global_y:point.y,
            bounds:{xmin:box.xMin,xmax:box.xMax,ymin:box.yMin,ymax:box.yMax}};
    }
    private static function sample():Object {
        var entries:Number=0,foreign:Number=0;
        for(var key:String in hero.dressupRegistry) {entries++;var entry:Object=hero.dressupRegistry[key];if(entry.manToken!=null && entry.manToken!==hero.__persistentGunToken)foreign++;}
        var sources:Object=hero.__air.sources;
        var bodies:Array=[];
        // Boundary-only enumeration is a diagnostic LOWER BOUND. Native placed children may be absent.
        for(key in hero) if(typeof hero[key]=="movieclip" && (hero[key]._name=="man" || hero[key].__isDynamicMan===true)) bodies.push(clip(hero[key]));
        return {actor:String(hero),actor_token:objectId(hero.__cfn503Actor),state:hero.状态,label:hero.__stateGotoLabel,
            mode:hero.攻击模式,y:hero._y,z:hero.Z轴坐标,velocity:hero.垂直速度,hp:hero.hp,mp:hero.mp,
            invincible:hero.无敌,airborne:hero.浮空,knockback:objectId(sources.knockback),
            skill_float:objectId(sources.skillFloat),jump_float:objectId(sources.jumpFloat),
            natural_fall:objectId(sources.naturalFall),fast_fall:objectId(sources.fastFall),jetpack:objectId(sources.jetpack),
            canonical:clip(hero.man),slot0:clip(hero.getInstanceAtDepth(0)),
            static_slot:clip(hero.getInstanceAtDepth(staticDepth)),old_reference:clip(oldMan),
            captured_old_token:objectId(oldToken),captured_old_source:objectId(oldSource),
            gun_token:objectId(hero.__persistentGunToken),gun_ready:hero.__persistentGunToken.ready,
            gun_matches:PersistentGunMan.matches(hero),gun_fault:hero.__gunRigFault,gun_unavailable:hero.__gunRigUnavailable,registry_entries:entries,foreign_registry_entries:foreign,
            enumerated_bodies:bodies,body_count_is_lower_bound:true,tick_calls:tickCalls,state_calls:stateCalls,
            tasks:EnhancedCooldownWheel.I().getActiveTaskCount(),
            event_subscriptions:null,event_subscription_reason:"no public per-actor count; use E09 external regression gate",
            probe_identity_registrations:ids.length,tick_events:tickEvents.concat(),
            scheduler:row.scheduler,operation:operation,case_elapsed_ms:getTimer()-caseStartedAt};
    }
    private static function pixels():Object {
        // Only at settled boundaries; geometry alone is not a physical-delete oracle.
        var bitmap:BitmapData=new BitmapData(512,512,true,0);
        var matrix:Matrix=new Matrix();matrix.translate(256,400);bitmap.draw(hero,matrix);
        var count:Number=0;
        for(var y:Number=0;y<512;y+=4) for(var x:Number=0;x<512;x+=4) if((bitmap.getPixel32(x,y)>>>24)>0)count++;
        bitmap.dispose();return {alpha_samples:count,sample_stride:4,physical_truth:false};
    }
    public static function bindGun(man:MovieClip):Void {
        // Placement readiness only. Real shooting/reload acceptance remains an external mandatory gate.
        man.开始射击=noop;man.主手开始射击=noop;man.副手开始射击=noop;man.开始换弹=noop;
        man.射击许可标签=true;man.换弹标签=false;
    }
    public static function initActor(unit:MovieClip):Void {
        if(unit.__cfn503Initialized===true)return;
        unit.__cfn503Initialized=true;unit.__cfn503Actor={};unit.stop();
        unit.兵种="主角-男";unit.性别="男";unit.攻击模式=row.mode;unit.状态="";unit.__stateGotoLabel="";
        unit.hp=unit.hp满血值=1000;unit.mp=500;unit.等级=40;unit.技能等级=10;unit.内力=100;unit.空手攻击力=100;unit.mp攻击加成=0;
        unit._x=300;unit._y=unit.Z轴坐标=400;unit.身高=175;unit.方向="右";unit.myxscale=100;
        unit.操控编号=-1;unit.是否为敌人=false;unit.hasDressup=true;unit.格斗架势=true;
        unit.浮空=false;unit.飞行浮空=false;unit.倒地=false;unit.硬直中=false;unit.temp_y=0;unit.起跳速度=-10;unit.垂直速度=0;
        unit.左行=unit.右行=unit.上行=unit.下行=unit.动作A=unit.动作B=unit.动作C=false;
        unit.被动技能={};unit.syncRefs={};unit.dressupRegistry={};unit.dispatcher=new EventDispatcher();
        unit.头部装备数据={};unit.手部装备数据={data:{}};unit.生命周期函数列表=[];unit.空手动作类型="正常";
        unit.刀="fixture-blade";unit.刀属性={power:100};unit.手枪属性={};unit.手枪2属性={};unit.长枪属性={};
        unit.手枪={name:"Desert Eagle",value:{level:1,shot:0}};unit.手枪2={name:"Desert Eagle",value:{level:1,shot:0}};
        unit.长枪={name:"M4A1",value:{level:1,shot:0}};
        unit.手枪_装扮=unit.手枪2_装扮="枪-手枪-Desert Eagle";unit.长枪_装扮="枪-长枪-M4A1";
        unit.手枪弹匣容量=unit.手枪2弹匣容量=8;unit.长枪弹匣容量=30;
        unit.基础伤害类型="物理";unit.基础吸血=unit.基础毒=unit.基础击溃=unit.基础命中加成=unit.基础斩杀=0;
        unit.存储当前飞行状态=noop;unit.读取当前飞行状态=noop;unit.攻击呐喊=noop;unit.行走=noop;unit.按键控制攻击模式=noop;
        unit.根据模式重新读取武器加成=_root.主角函数.根据模式重新读取武器加成;
        unit.UpdateBigSmallState=function(big:String,small:String):Void {this.__cfn503Big=big;this.__cfn503Small=small;};
        unit.动画完毕=_root.主角函数.动画完毕;
        unit.状态改变=function(value:String):Void {org.flashNight.arki.unit.UnitComponent.Routing.StateTransition.apply(this,value);cfn503.ProductionProbe.stateObserved(value);};
        unit.aabbCollider={updateFromUnitArea:noop};
        // Timer reservation is adapted per case; production immediate _tick remains active.
        unit.__air={sources:{}};
    }
    public static function stateObserved(value:String):Void {stateCalls++;}
    public static function runAllTests():Void {
        frame=sequence=tickCalls=stateCalls=0;ids=[];index=-1;startedAt=getTimer();
        rows=_root.cfn503Cases;
        if(rows==undefined || rows.length==0) {emit("SUITE","production","baseline","suite_end",{status:"INCONCLUSIVE",reason:"missing cases"});return;}
        saved={world:_root.gameworld,control:_root.控制目标,init:_root.初始化玩家模板,heroInit:_root.初始化主角模板,
            pause:_root.暂停,sound:_root.播放音效,clock:_root.帧计时器,airTick:_root.空中控制器._tick,
            wheel:EnhancedCooldownWheel.I(),completeAnimation:RoutingLifecycle.completeAnimation};
        _root.暂停=false;_root.是否阴影=false;_root.播放音效=noop;_root.发布消息=noop;_root.重力加速度=1;
        _root.Xmin=0;_root.Xmax=2000;_root.Ymin=0;_root.Ymax=800;
        _root.帧计时器={当前帧数:0,添加任务:taskId,添加单次任务:taskId,添加循环任务:taskId,移除任务:noop};
        _root.装备引用配置={配置装扮:function(mc:MovieClip,skin:String,name:String,ref:String):MovieClip {return DressupReferenceManager.attach(mc,skin,name,ref);},刷新所有装扮:function(unit:MovieClip):Void {DressupReferenceManager.refreshAll(unit);}};
        _root.初始化玩家模板=function():Void {cfn503.ProductionProbe.initActor(this);};_root.初始化主角模板=_root.初始化玩家模板;
        var init:Function=function():Void {cfn503.ProductionProbe.bindGun(this);};
        _root.主角函数.初始化长枪射击函数=init;_root.主角函数.初始化手枪射击函数=init;_root.主角函数.初始化手枪2射击函数=init;_root.主角函数.初始化双枪射击函数=init;
        _root.主角函数.持枪行走状态机=noop;_root.主角函数.双枪行走状态机=noop;
        _root.空中控制器._tick=function(unit:MovieClip,impulse:Number):Void {cfn503.ProductionProbe.airObserved(unit,impulse);};
        var lifecycleApi:Object=RoutingLifecycle;
        lifecycleApi.completeAnimation=function(man:MovieClip,unit:MovieClip,enableDoubleJump:Boolean):Void {cfn503.ProductionProbe.completeObserved(man,unit,enableDoubleJump);};
        org.flashNight.arki.spatial.move.Mover.init();
        world=_root.createEmptyMovieClip("__cfn503World",30000);_root.gameworld=world;world.__combatAdmitted=true;world.__stageReturnWorldIdentity={};
        _root.collisionLayer=world.createEmptyMovieClip("collision",1);
        driver=_root.createEmptyMovieClip("__cfn503Driver",30001);driver.onEnterFrame=function():Void {cfn503.ProductionProbe.tick();};
        emit("SUITE","production","baseline","suite_begin",{version:System.capabilities.version,player_type:System.capabilities.playerType,os:System.capabilities.os,
            rsl_things0:_root.__cadenceRsl!=undefined,rsl_equipment:_root.__appearanceEquipmentRsl!=undefined,
            shooting:"sentinel placement only",scheduler:"per-case native or controlled order",source_scope:"real XFL + production route and air; peripheral in-memory ports"});
        phase="next";age=0;
    }
    public static function completeObserved(man:MovieClip,unit:MovieClip,enableDoubleJump:Boolean):Void {
        completionCalls++;completionAt=frame;
        record("natural_complete_begin",{man_marker:objectId(man.__cfn503Marker),state:unit.状态,double_jump:enableDoubleJump});
        saved.completeAnimation(man,unit,enableDoubleJump);
        record("natural_complete_end",{state:unit.状态,label:unit.__stateGotoLabel,canonical_marker:objectId(unit.man.__cfn503Marker)});
    }
    public static function airObserved(unit:MovieClip,impulse:Number):Void {
        tickCalls++;
        var observation:Object={ordinal:tickCalls,frame:frame,phase:phase,operation:operation,
            before_y:unit._y,before_v:unit.垂直速度,before_state:unit.状态,
            before_kb:objectId(unit.__air.sources.knockback)};
        saved.airTick(unit,impulse);
        observation.after_y=unit._y;observation.after_v=unit.垂直速度;observation.after_state=unit.状态;
        observation.after_kb=objectId(unit.__air.sources.knockback);
        tickEvents.push(observation);
    }
    private static function selectScheduler():Void {
        var api:Object=EnhancedCooldownWheel;
        if(row.scheduler=="native") {
            api.inst=saved.wheel;
            // Only fixture-owned clips are moved. Actual dispatch order is observed, never assumed.
            _root._cdWheel.swapDepths(30002);
            driver.swapDepths(row.driver_order=="below-wheel" ? 29000 : 31000);
            schedulerFacade=undefined;return;
        }
        schedulerFacade={nextId:1,tasks:{}};
        schedulerFacade.removeTask=function(id:Number):Void {
            var task:Object=this.tasks[id];
            if(task!=undefined && task.owner!=undefined && task.owner.taskLabel[task.label]===id)delete task.owner.taskLabel[task.label];
            delete this.tasks[id];
        };
        schedulerFacade.removeTaskByLabel=function(owner:Object,label:String):Boolean {
            var id:Number=owner.taskLabel[label];if(id==undefined)return false;
            this.removeTask(id);delete owner.taskLabel[label];return true;
        };
        schedulerFacade.addOrUpdateTask=function(owner:Object,label:String,callback:Function,delay:Number,repeat:Boolean,count,args:Array):Number {
            this.removeTaskByLabel(owner,label);if(owner.taskLabel==undefined)owner.taskLabel={};
            var id:Number=this.nextId++;owner.taskLabel[label]=id;
            this.tasks[id]={owner:owner,label:label,callback:callback,args:args};return id;
        };
        schedulerFacade.addTask=function(callback:Function,delay:Number,count,args:Array):Number {
            var id:Number=this.nextId++;this.tasks[id]={callback:callback,args:args};return id;
        };
        schedulerFacade.getActiveTaskCount=function():Number {var count:Number=0;for(var key:String in this.tasks)count++;return count;};
        // Isolated dynamic facade: reserves handles, never drives callbacks. No production source change.
        api.inst=schedulerFacade;
    }
    private static function cast():Void {
        if(row.fault=="refused") hero.__comboReleasePending={skillName:"different-skill",routed:false};
        if(row.fault=="missing") RoutingRuntime.setAttachMovieAdapterForTest({attachMovie:function(parent,linkage:String,name:String,depth:Number,initObj:Object):MovieClip {return parent.attachMovie("CFN503-deliberately-missing",name,depth,initObj);}});
        try {
            if(row.war===true) {var reply:MovieClip=_root.战技路由.战技标签跳转_旧(hero,row.skill,"container");record("war_receipt",{returned:clip(reply)});}
            else _root.技能路由.技能标签跳转_旧(hero,row.skill);
        } finally {RoutingRuntime.clearAttachMovieAdapterForTest();if(row.fault=="refused")delete hero.__comboReleasePending;}
    }
    private static function markCurrent():Void {
        var slots:Array=[hero.man,hero.getInstanceAtDepth(0),hero.getInstanceAtDepth(staticDepth)];
        for(var i:Number=0;i<slots.length;i++)if(typeof slots[i]=="movieclip" && slots[i].__cfn503Marker==undefined)slots[i].__cfn503Marker={};
    }
    private static function stimulus():Void {
        oldMan=hero.man;staticDepth=oldMan.getDepth();markCurrent();oldToken=oldMan.__cfn503Marker;oldSource=hero.__air.sources.knockback;oldUnload=oldMan.onUnload;
        hero._y=hero.Z轴坐标-0.5;hero.垂直速度=1;hero.temp_y=hero._y;hero.硬直中=row.stiff===true;
        if(oldMan!=undefined)oldMan.受身反制=row.counter===true;
        record("before",sample());
        if(row.order=="tick-before"){operation="manual-tick-before";_root.空中控制器._tick(hero);}
        operation="cast-immediate";cast();markCurrent();record("after_cast",sample());
        // Causal intervention only: successful new skill source, then exact old source yields.
        // Does not change the production implementation or claim an architectural patch.
        if(row.variant=="air-owned-intervention" && hero.状态=="技能" && hero.__air.sources.skillFloat!=undefined
                && hero.__air.sources.knockback===oldSource)delete hero.__air.sources.knockback;
        if(row.order=="tick-after"){operation="manual-tick-after";_root.空中控制器._tick(hero);}
        if(row.new_knockback===true) {
            operation="new-knockback-immediate";
            _root.空中控制器.启用被击飞浮空(hero,hero.man);
            record("new_source",sample());
            operation="injected-late-old-unload";if(typeof oldUnload=="function")oldUnload.apply(oldMan);
            record("late_old_unload",sample());
        }
        if(row.second!==undefined)hero.状态改变(row.second=="stand" ? hero.攻击模式+"站立" : row.second);
        record("stimulus",{order:row.order,fault:row.fault,manual_late_callback:row.new_knockback===true,manual_boundary_tick:row.order!="native-only",native_scheduler:row.scheduler=="native",driver_order:row.driver_order,intervention:row.variant!="baseline"});
        record("after",sample());operation="native-dispatch-window";
    }
    private static function finishCase(status:String,reason:String):Void {
        var result:Object=sample();result.render=pixels();record("settled",result);
        record("case_end",{status:status,reason:reason,physical_delete_verified:false,
            source_scope:"native boundary; manual input, no standard-entry or field proof"});
        phase="next";age=0;
    }
    public static function tick():Void {
        frame++;_root.帧计时器.当前帧数=frame;
        try {
            if(phase=="done")return;
            if(phase=="next") {
                if(hero!=undefined){_root.空中控制器.停止(hero);if(hero.__persistentGunToken!=null)PersistentGunMan.retire(hero,hero.man);hero.removeMovieClip();}
                if(++index>=rows.length){finish();return;}
                row=rows[index];age=0;tickCalls=stateCalls=loopCount=0;oldMan=undefined;oldToken=oldSource=undefined;staticDepth=-16384;
                tickEvents=[];completionCalls=0;completionAt=-1;caseStartedAt=getTimer();operation="setup";selectScheduler();
                record("case_begin",{parameters:row,baseline_tasks:EnhancedCooldownWheel.I().getActiveTaskCount()});
                var name:String="cfn503Actor"+index;_root.控制目标=name;
                hero=world.attachMovie("主角-男",name,100+index,{_x:300,_y:400,Z轴坐标:400});
                if(typeof hero!="movieclip"){record("case_end",{status:"INCONCLUSIVE",reason:"missing real actor linkage"});phase="next";return;}
                initActor(hero);phase="ready";return;
            }
            if(phase=="ready") {
                if(++age<3)return;
                hero.状态改变(row.mode+"站立");markCurrent();initial=sample();
                phase="prime";age=0;return;
            }
            if(phase=="prime") {
                if(++age<3)return;
                if(hero.man==undefined || ((row.mode=="长枪" || row.mode=="手枪" || row.mode=="手枪2" || row.mode=="双枪") && (!PersistentGunMan.matches(hero) || hero.__persistentGunToken.ready!==true))) {record("environment",sample());record("case_end",{status:"INCONCLUSIVE",reason:"real actor/rig not ready; dependency or native initialization failure"});phase="next";return;}
                if(row.experiment=="E08") {record("before",sample());runFailure();record("stimulus",{fault:row.fault});record("after",sample());phase="settle";age=0;return;}
                if(row.experiment=="E09") {record("before",sample());phase="soak";age=0;return;}
                hero._y=hero.Z轴坐标-30;hero.垂直速度=-2;hero.temp_y=hero._y;
                hero.状态改变(row.origin=="倒地" ? "倒地" : "击倒");phase="armed";age=0;return;
            }
            if(phase=="armed") {
                if(++age<2)return;
                if(hero.__air.sources.knockback==undefined && row.origin!="倒地") {
                    record("environment",sample());record("case_end",{status:"INCONCLUSIVE",reason:"real knockback source was not armed; no substitute source injected"});phase="next";return;
                }
                stimulus();phase="settle";age=0;return;
            }
            if(phase=="settle") {
                if(++age==1)record("next_frame",sample());
                if(row.experiment=="E06" && row.second==undefined) {
                    if(completionCalls==0){if(age>=75)finishCase("INCONCLUSIVE","natural animation completion not observed within 75 frames");return;}
                    if(frame-completionAt<3)return;
                } else if(age<5)return;
                finishCase("PASS","stimulus and bounded observations completed; findings evaluated separately");return;
            }
            if(phase=="soak") {
                if(row.pause && age==2)_root.暂停=true;
                if(row.pause && age==4)_root.暂停=false;
                if(++age%4==1){cast();loopCount++;}
                if(age%4==3)hero.状态改变(row.mode+"站立");
                if(loopCount>=row.loops && age%4==0) {
                    record("stimulus",{loops:loopCount,elapsed_ms:getTimer()-caseStartedAt,probe_identity_registrations:ids.length,
                        pause_flag_only:row.pause===true,full_pause_policy_verified:false});
                    if(row.destroy){hero.hp=0;hero.状态改变("血腥死");record("death",sample());}
                    record("after",sample());phase="settle";age=0;
                }
            }
        } catch(error) {record("error",{message:String(error.message==undefined ? error : error.message)});record("case_end",{status:"INCONCLUSIVE",reason:"fixture/environment exception; not a disproved hypothesis"});phase="next";age=0;}
    }
    private static function runFailure():Void {
        if(row.fault=="same-state")hero.状态改变(hero.状态);
        else if(row.fault=="flying-refusal") {hero.飞行浮空=true;hero.状态改变("长枪跑");hero.飞行浮空=false;}
        else if(row.fault=="destroy") {hero.removeMovieClip();}
        else if(row.fault=="reentrant") {
            RoutingRuntime.setAttachMovieAdapterForTest({attachMovie:function(parent,linkage:String,name:String,depth:Number,initObj:Object):MovieClip {
                parent.状态改变("空手站立");return parent.attachMovie(linkage,name,depth,initObj);
            }});
            try {_root.技能路由.技能标签跳转_旧(hero,row.skill);}finally{RoutingRuntime.clearAttachMovieAdapterForTest();}
        } else cast();
    }
    private static function finish():Void {
        phase="done";delete driver.onEnterFrame;
        if(hero!=undefined){_root.空中控制器.停止(hero);hero.removeMovieClip();}
        record("teardown",{tasks_after:EnhancedCooldownWheel.I().getActiveTaskCount()});
        world.removeMovieClip();driver.removeMovieClip();
        var api:Object=EnhancedCooldownWheel;api.inst=saved.wheel;
        var lifecycleApi:Object=RoutingLifecycle;lifecycleApi.completeAnimation=saved.completeAnimation;
        _root.空中控制器._tick=saved.airTick;_root.gameworld=saved.world;_root.控制目标=saved.control;
        _root.初始化玩家模板=saved.init;_root.初始化主角模板=saved.heroInit;_root.暂停=saved.pause;_root.播放音效=saved.sound;_root.帧计时器=saved.clock;
        emit("SUITE","production","baseline","suite_end",{status:"PASS",cases:rows.length,elapsed_ms:getTimer()-startedAt,
            no_native_claim_in_cloud:true,external_gates:["real firing/reload","full pause/scene lifecycle","field accident identity"]});
        if(typeof _root.cfn503Flush=="function")_root.cfn503Flush();
    }
}
