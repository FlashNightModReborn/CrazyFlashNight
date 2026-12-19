import org.flashNight.arki.scene.PlayerResourceTransfer;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.scene.SceneTransitionGuard;
import org.flashNight.arki.unit.PlayerStatRefreshCoordinator;
import org.flashNight.arki.unit.Action.Regeneration.ResourceNumber;

/** 场景初始化 owner：拥有出生身份与完成通知；跨图资源是可选的一次性输入。 */
class org.flashNight.arki.scene.PlayerSceneLifecycle {
    private static var transfer:PlayerResourceTransfer;
    private static var mercs:Array;
    private static var mercWorld:Object;
    private static var installed:Boolean;
    private static var generation:Object={};
    private static var activeIntent:Object;
    private static var captureFailure:String;
    private static var captureDetail:String;
    public static function cleanupFailureReason():String {return captureFailure;}
    public static function cleanupFailureDetail():String {return captureDetail;}
    private static function intentMismatch(i:Object,current:Object,ticket:Object,stage:Number):String {
        if(i==null) return "missing";
        if(i.generation!==generation) return "generation";
        if(i.frame!==ticket.frame) return "frame";
        if(i.context!==current.context) return "context";
        if(i.run!==current.run) return "run";
        if(i.world!==current.world) return "world";
        if(i.actor!==current.actor) return "actor";
        if(i.slot!==current.slot) return "slot";
        if(i.name!==current.name) return "name";
        if(i.kind!==current.kind) return "kind";
        if(i.stage!==stage) return "source_stage";
        if(i.targetStage!==stage+1) return "target_stage";
        return "";
    }
    private static function core():PlayerResourceTransfer {
        if(transfer==undefined) transfer=new PlayerResourceTransfer();
        return transfer;
    }
    public static function install():Void {
        if(installed) return;
        installed=true;
        PlayerStatRefreshCoordinator.setSpawnLifecycleHooks(checkSeed,finishResources,actorReady,retire,actorFailed);
    }
    /** Death retires transition transactions, while the initialized hero and scene gate persist. */
    public static function retire(reason:String):Void {
        var gate:Object=_root.gameworld.__playerSceneGate;
        var keep:Boolean=reason=="hero_dead" && gate.setup===true && gate.published===true
            && gate.hero.resourcesReady===true && owns(_root.gameworld[_root.控制目标],gate.hero,true);
        generation={};activeIntent=null;
        if(transfer!=null) transfer.retire(reason);
        transfer=null;mercs=null;mercWorld=null;
        if(keep) gate.generation=generation;
    }
    /** Confirmed revival resumes only the unfinished ready handshake on the same gate. */
    public static function onHeroRespawn(target:MovieClip):Void {
        var spawn:Object=target.__playerSceneSpawn;
        if(target!==_root.gameworld[_root.控制目标] || !owns(target,spawn) || !spawn.hero) return;
        publishReady(spawn.gate);
    }
    private static function context():Object {return PlayerStatRefreshCoordinator.production().contextToken();}
    private static function kindOf(identifier:String,params:Object):String {
        if(identifier=="主角-男" || identifier=="主角-女" || identifier=="主角-牛仔") return "player";
        if(identifier=="敌人-李小龙" && params.__enemyActionPlayer===true) return "lee";
        return "unsupported";
    }
    private static function identity(world:Object,target:Object,kind:String,stage:Number):Object {
        return {context:context(),run:StageRunSession.getRunAuthority(),world:StageReturnFlow.worldIdentity(world),
            actor:target.__playerSceneActorIdentity,slot:String(_root.savePath),name:String(_root.控制目标),kind:kind,stage:stage};
    }
    private static function liveRun(run:Object):Boolean {return run!=null && run.outcome=="active" && run.life!="dead";}
    /** 请求只冻结身份和目的地；资源要等 loot/preflight 完成后才读。 */
    private static function makeIntent(frame:String):Object {
        var world:Object=_root.gameworld;var gate:Object=world.__playerSceneGate;
        if(frame!=="wuxianguotu_1" || _root.当前为战斗地图!==true || !isReady(gate)) return null;
        var actor:Object=world[_root.控制目标];var spawn:Object=actor.__playerSceneSpawn;
        var intent:Object=identity(world,actor,spawn.kind,gate.stage);
        intent.generation=generation;intent.gate=gate;intent.frame=frame;intent.targetStage=gate.stage+1;
        return intent;
    }
    private static function canAdmitIntent(intent:Object):Boolean {
        return intent==null || (intent.generation===generation && isReady(intent.gate)
            && (transfer==null || (transfer.status()!="captured" && transfer.status()!="committed" && transfer.status()!="bound")));
    }
    private static function admitIntent(intent:Object):Boolean {
        if (!canAdmitIntent(intent)) return false;
        if (intent!=null) activeIntent=intent;
        return true;
    }
    public static function requestFade(frame:String):Boolean {
        var intent:Object=makeIntent(frame);
        var fade:Object=_root.淡出动画;
        return typeof fade.淡出跳转帧=="function" && fade.淡出跳转帧(frame)===true && admitIntent(intent);
    }
    /** The accepted door owns the destination, landing marker and optional held movement. */
    public static function requestDoor(frame:String, entrance:String, effect:MovieClip, keyboard:Boolean):Boolean {
        var intent:Object=makeIntent(frame);
        if (!canAdmitIntent(intent) || !SceneTransitionGuard.prepareDoor(frame)) return false;
        if (intent!=null) activeIntent=intent;
        var fade:Object=_root.淡出动画;
        _root.转场景记录数据();
        fade.__sceneDoorRequest={frame:frame,entrance:entrance,
            source:StageReturnFlow.worldIdentity(_root.gameworld),
            movement:keyboard ? org.flashNight.arki.scene.BattleDoorInput.offer(frame,entrance) : null};
        if (effect!=null) effect.play();
        else {
            _root.开始Web过场(fade);
            fade.gotoAndPlay(2);
        }
        return true;
    }
    /** prepareDoor 成功之后、播放开门效果之前调用。 */
    public static function recordAdmittedDoor(frame:String):Boolean {return admitIntent(makeIntent(frame));}
    /** 返回 null 表示无此事务；false 表示必须保留旧世界。 */
    public static function captureCleanup(ticket:Object,world:Object,stage:Number):Object {
        install();
        captureFailure="resource_identity_invalid";captureDetail="cleanup_ticket_stale";
        if(ticket==undefined) return null;
        if(!SceneTransitionGuard.isCurrent(ticket)) return false;
        var mode:Object=org.flashNight.arki.scene.StageManager.instance.getWarlordActionEncounterSnapshot();
        if((mode!=undefined && mode.phase!="unavailable") || world.__resourceTransferBypass==="calibration") {
            retire("special_scene_exit");return null;
        }
        var run:Object=StageRunSession.getRunAuthority();
        if(_root.当前为战斗地图!==true || ticket.frame!=="wuxianguotu_1" || !liveRun(run)) {
            retire("scene_contract_exit");return null;
        }
        var actor:Object=world[_root.控制目标];var spawn:Object=actor.__playerSceneSpawn;
        var kind:String=kindOf(String(actor.兵种),actor);
        if(kind=="unsupported" || spawn==undefined || spawn.resourcesReady!==true || !owns(actor,spawn)
                || spawn.gate.actorReady!==true || actor.__playerStatProjectionBlocked===true
                || (kind=="player" && (actor.__playerStatInitializing===true || actor.__playerStatFullReady!==actor.__playerStatBody))) {
            captureDetail="capture_actor_not_ready";
            ResourceNumber.reject(actor,captureDetail);return false;
        }
        var current:Object=identity(world,actor,kind,stage);var i:Object=activeIntent;
        var mismatch:String=intentMismatch(i,current,ticket,stage);
        if(mismatch!="") {
            captureDetail="capture_intent_mismatch:"+mismatch;
            ResourceNumber.reject(actor,captureDetail);return false;
        }
        var values:Object={hp:actor.hp,mp:actor.mp,hpMax:actor.hp满血值,mpMax:actor.mp满血值};
        if(!core().capture(ticket,i,values,i.targetStage)) {
            captureDetail=core().reason;
            if(captureDetail=="capture_resources_invalid") captureFailure="resource_invalid";
            ResourceNumber.reject(actor,captureDetail);return false;
        }
        captureFailure="";captureDetail="";
        i.ticket=ticket;
        // 佣兵只承接本次最终快照中的 HP；不复用旧全局数组，不继承 MP。
        mercs=[];mercWorld=null;
        for(var index:Number=0;index<_root.佣兵个数限制;index++) {
            var merc:Object=world["同伴"+index];
            if(merc!=undefined && ResourceNumber.positive(merc.hp) && ResourceNumber.positive(merc.hp满血值))
                mercs[index]={hp:merc.hp,max:merc.hp满血值,user:merc.用户ID,name:merc.名字,used:false};
        }
        return ticket;
    }
    /** 只冻结现役 context/slot/导航身份；预检不提交等级、不重建旧体。 */
    public static function captureGrowthCleanup(ticket:Object):Object {
        if (ticket == null) return null;
        if (!SceneTransitionGuard.isCurrent(ticket) || !PlayerStatRefreshCoordinator.inputsReadable()
                || org.flashNight.neur.Server.SaveManager.getInstance().hasRewardCommitPending()) return false;
        if (org.flashNight.arki.unit.PlayerGrowthRules.specialMode()) return null;
        var plan:Object=org.flashNight.arki.unit.PlayerGrowthRules.plan(Number(_root.经验值),true);
        if (plan == null) return false;
        if (!plan.changed) return null;
        if (!org.flashNight.neur.Server.SaveManager.getInstance().settingsWriteAllowed()) return false;
        return {ticket:ticket,context:context(),slot:String(_root.savePath),generation:generation,claimed:false};
    }
    /** 旧世界已退出。等级事实供下一次初始化读取，不借旧成长 owner 补治疗/特效。 */
    public static function commitGrowthCleanup(proof:Object):Void {
        if (proof == null || proof.claimed === true || proof.context !== context()
                || proof.slot !== String(_root.savePath) || proof.generation !== generation
                || !SceneTransitionGuard.ownsFade(proof.ticket)
                || !PlayerStatRefreshCoordinator.inputsReadable()
                || org.flashNight.neur.Server.SaveManager.getInstance().hasRewardCommitPending()
                || !org.flashNight.neur.Server.SaveManager.getInstance().settingsWriteAllowed()) return;
        proof.claimed=true;
        var plan:Object=_root.提交经验成长(true);
        if (plan != null && plan.changed) {
            try { org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave(); }
            catch (saveError) { trace("[Growth] scene facts remain dirty after save failure"); }
        }
    }
    public static function commitCleanup(ticket:Object):Boolean {
        if(ticket!=null && (transfer==null || !transfer.commit(ticket))) {
            abortCleanup(ticket);trace("[ResourceTransfer] cleanup_commit_rejected");
            return false;
        }
        return true;
    }
    public static function abortCleanup(ticket:Object):Void {
        if(transfer!=null && transfer.abort(ticket,"cleanup_failed")) {activeIntent=null;mercs=null;mercWorld=null;}
    }
    public static function beginStage(world:Object,stage:Number,manager:Object):Object {
        install();
        var c:Object=context();var run:Object=StageRunSession.getRunAuthority();
        if(_root.新出生===true || (transfer!=null && (transfer.sourceRun()!==run || transfer.sourceContext()!==c))) retire("new_run_or_context");
        var gate:Object={generation:generation,world:StageReturnFlow.worldIdentity(world),context:c,run:run,stage:stage,manager:manager,
            setup:false,actorReady:false,published:false,publishScene:true,arrivalToken:world.__stageReturnToken,slot:String(_root.savePath)};
        world.__playerSceneGate=gate;return gate;
    }
    public static function prepareScene(world:Object,publishScene:Boolean):Boolean {
        install();
        var mode:Object=org.flashNight.arki.scene.StageManager.instance.getWarlordActionEncounterSnapshot();
        if(mode!=undefined && mode.phase!="unavailable") {
            retire("warlord_bypass");
            world.__playerSceneBypass={world:StageReturnFlow.worldIdentity(world),publishScene:publishScene};
            return true;
        }
        if(world.__playerSceneGate==undefined) {
            var currentContext:Object=context();
            var currentWorld:Object=StageReturnFlow.worldIdentity(world);
            var currentSlot:String=String(_root.savePath);
            retire("non_stage_spawn");
            var currentGeneration:Object=generation;
            // 冷读基地是安全成长点；中途战斗恢复由 beginStage 建 gate，不走这里。
            // scope 的既有候选消费门先成立，不能在 Gym/reward 未确认时消费输入。
            if (_root.当前为战斗地图 !== true && !org.flashNight.arki.unit.PlayerGrowthRules.specialMode()
                    && PlayerStatRefreshCoordinator.inputsReadable()
                    && !org.flashNight.neur.Server.SaveManager.getInstance().hasRewardCommitPending()
                    && org.flashNight.neur.Server.SaveManager.getInstance().settingsWriteAllowed()
                    && typeof _root.提交经验成长 == "function") {
                var growth:Object=_root.提交经验成长(true);
                if (growth != null && growth.changed) {
                    try { org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave(); }
                    catch (saveError) { trace("[Growth] base facts remain dirty after save failure"); }
                }
            }
            // 保存回调可同步换档/换世界；旧加载栈必须退出，不能拼接新旧身份。
            if (currentContext!==context() || currentGeneration!==generation || currentSlot!==String(_root.savePath)
                    || currentWorld!==StageReturnFlow.worldIdentity(_root.gameworld)
                    || currentWorld!==StageReturnFlow.worldIdentity(world)) return false;
            var gate:Object={generation:generation,world:currentWorld,context:currentContext,run:StageRunSession.getRunAuthority(),
                stage:-1,manager:null,setup:false,actorReady:false,published:false,publishScene:publishScene,arrivalToken:world.__stageReturnToken,slot:String(_root.savePath)};
            world.__playerSceneGate=gate;
        }
        return true;
    }
    public static function finishSceneSetup(world:MovieClip):Void {
        var bypass:Object=world.__playerSceneBypass;
        if(bypass!=undefined && bypass.world===StageReturnFlow.worldIdentity(_root.gameworld)) {
            delete world.__playerSceneBypass;
            org.flashNight.arki.camera.HorizontalScroller.onPlayerBound(world,bypass.world,world[_root.控制目标]);
            if(bypass.publishScene) org.flashNight.neur.Event.EventBus.instance.publish("SceneReady",world,world.__stageReturnToken,bypass.world);
            return;
        }
        var gate:Object=world.__playerSceneGate;
        if(gate.manager!=null || gate.failed===true) return;
        gate.setup=true;publishReady(gate);
    }
    public static function finishStageSetup(gate:Object):Void {if(gate.failed===true) return;gate.setup=true;publishReady(gate);}
    /** 在 attachMovie 的 initObject 中分配身份，不能在 attach 返回栈补发。 */
    public static function prepareSpawn(identifier:String,name:String,params:Object):Void {
        install();
        if(name!==_root.控制目标 && params.是否为佣兵!==true) return;
        var world:Object=_root.gameworld;var gate:Object=world.__playerSceneGate;
        if(gate==undefined) return;
        var spawn:Object={identity:{},gate:gate,name:name,kind:kindOf(identifier,params),resourcesReady:false,
            hero:name===_root.控制目标,handle:null,merc:null};
        params.__playerSceneSpawn=spawn;params.__playerSceneActorIdentity=spawn.identity;
        if(spawn.hero) {
            if(gate.hero!=undefined) {gate.failed=true;throw new Error("resource_duplicate_hero_spawn");}
            gate.hero=spawn;
            if(spawn.kind=="unsupported") {gate.failed=true;throw new Error("resource_actor_contract_missing");}
            if(transfer!=null && transfer.status()=="committed") {
                spawn.handle=transfer.bind({context:gate.context,run:gate.run,world:gate.world,actor:spawn.identity,
                    slot:gate.slot,name:name,kind:spawn.kind,stage:gate.stage});
                if(spawn.handle==null) {gate.failed=true;throw new Error(transfer.reason);}
                mercWorld=gate.world;
            } else if(transfer!=null && (transfer.status()=="captured" || transfer.status()=="bound" || transfer.status()=="failed")) {
                gate.failed=true;throw new Error("resource_transfer_unavailable");
            }
        } else if(mercWorld===gate.world) {
            var record:Object=mercs[params.佣兵是否出战信息id];
            if(record!=undefined && record.used!==true && record.user===params.用户ID && record.name===params.名字) {
                record.used=true;spawn.merc=record;
            }
        }
    }
    /** 失败身份允许读取已失败 gate；同路径新世界、旧存档/关卡回调都不能接管。 */
    private static function identityCurrent(gate:Object,includeDead:Boolean):Boolean {
        var world:Object=_root.gameworld;
        if(gate==null || gate.generation!==generation || world.__playerSceneGate!==gate
                || gate.world!==StageReturnFlow.worldIdentity(world) || gate.context!==context()
                || gate.slot!==String(_root.savePath)) return false;
        return gate.manager==null || (gate.run===StageRunSession.getRunAuthority() && (includeDead ? gate.run.outcome=="active" : liveRun(gate.run))
            && gate.manager.isActive===true && gate.manager.isFinished!==true && gate.manager.isFailed!==true
            && gate.manager.currentStage===gate.stage && gate.manager.gameworld===world);
    }
    public static function acceptSceneResult(scope:Object,result:Object):Void {
        if(scope.context!==context() || scope.world!==StageReturnFlow.worldIdentity(_root.gameworld)) return;
        if(result.status=="failed") failInitialization(_root.gameworld.__playerSceneGate,result.reason);
    }
    private static function actorFailed(target:Object,body:Object,error:Object):Void {
        var spawn:Object=target.__playerSceneSpawn;
        if(spawn==null || !spawn.hero || target.__playerStatBody!==body
                || target.__playerSceneActorIdentity!==spawn.identity || spawn.gate.hero!==spawn
                || _root.gameworld[spawn.name]!==target || spawn.gate.actorReady===true) return;
        failInitialization(spawn.gate,error);
    }
    /** 记录终态后在下帧接管，避免在属性提交/attachMovie 栈内销毁世界。 */
    public static function failInitialization(gate:Object,error:Object):Void {
        if(!identityCurrent(gate) || gate.failureReason!=undefined) return;
        gate.failed=true;gate.failureReason=String(error.message==undefined ? error : error.message);
        trace("[PlayerScene] initialization failed: "+gate.failureReason);
        var tick:MovieClip=_root.createEmptyMovieClip("__playerSceneFailure",_root.getNextHighestDepth());
        tick.onEnterFrame=function():Void {
            PlayerSceneLifecycle.dispatchFailure(gate,this);
        };
    }
    private static function dispatchFailure(gate:Object,tick:MovieClip):Void {
        // class 方法继续执行；不在已移除 MovieClip 的 onEnterFrame activation 中做交付。
        if(tick!=undefined) tick.removeMovieClip();
        if(!identityCurrent(gate) || gate.failureReported===true) return;
        gate.failureReported=true;
        if(org.flashNight.neur.Server.CharacterCreationService.onSceneInitializationFailed(gate.failureReason)) return;
        if(gate.manager!=null) gate.manager.onPlayerInitializationFailed(gate,gate.failureReason);
        else _root.淡出动画.gotoAndStop("加载失败");
    }
    public static function isCurrent(gate:Object):Boolean {
        return gate.failed!==true && identityCurrent(gate);
    }
    private static function owns(target:Object,spawn:Object,includeDead:Boolean):Boolean {
        return spawn!=null && target.__playerSceneSpawn===spawn && target.__playerSceneActorIdentity===spawn.identity
            && spawn.gate.failed!==true && identityCurrent(spawn.gate,includeDead) && _root.gameworld[spawn.name]===target
            && (!spawn.hero || spawn.gate.hero===spawn);
    }
    public static function isReady(gate:Object):Boolean {
        var actor:Object=_root.gameworld[_root.控制目标];
        return isCurrent(gate) && gate.actorReady===true && gate.hero.resourcesReady===true
            && owns(actor,gate.hero) && ResourceNumber.positive(actor.hp) && ResourceNumber.positive(actor.hp满血值)
            && ResourceNumber.nonnegative(actor.mp)
            && (ResourceNumber.positive(actor.mp满血值) || (gate.hero.kind=="lee" && actor.mp满血值===0 && actor.mp===0))
            && actor.__playerStatProjectionBlocked!==true
            && (gate.hero.kind!="player" || (actor.__playerStatBody!=null && actor.__playerStatInitializing!==true
                && actor.__playerStatFullReady===actor.__playerStatBody));
    }
    public static function checkSeed(target:Object):Void {
        var spawn:Object=target.__playerSceneSpawn;if(spawn==undefined || spawn.resourcesReady===true) return;
        if(!owns(target,spawn)) throw new Error("resource_seed_identity_invalid");
        if((typeof target.hp!="undefined" && !ResourceNumber.nonnegative(target.hp))
                || (spawn.hero && typeof target.mp!="undefined" && !ResourceNumber.nonnegative(target.mp))) {
            spawn.gate.failed=true;ResourceNumber.reject(target,"spawn_seed_invalid");throw new Error("spawn_seed_invalid");
        }
    }
    public static function finishResources(target:Object,window:Object):Void {
        var spawn:Object=target.__playerSceneSpawn;
        if(spawn==undefined || spawn.resourcesReady===true) return;
        if(!owns(target,spawn)) throw new Error("resource_tail_identity_invalid");
        if(!ResourceNumber.positive(target.hp) || !ResourceNumber.positive(target.hp满血值)
                || (spawn.hero && (!ResourceNumber.nonnegative(target.mp)
                    || !(ResourceNumber.positive(target.mp满血值) || (spawn.kind=="lee" && target.mp满血值===0 && target.mp===0))))) {
            spawn.gate.failed=true;ResourceNumber.reject(target,"spawn_tail_invalid");throw new Error("spawn_tail_invalid");
        }
        if (spawn.hero && spawn.gate.cf6Entry!=null) {
            if (!org.flashNight.arki.scene.Cf6CheckpointService.finishEntry(spawn.gate,target)) {
                spawn.gate.failed=true;throw new Error("checkpoint_resources_invalid");
            }
        } else if(spawn.handle!=null) {
            var i:Object=identity(_root.gameworld,target,spawn.kind,spawn.gate.stage);
            // 显式 cap 由对应模式提供；普通角色没有通用溢出倍率。
            if(transfer==null || !transfer.consume(spawn.handle,target,i,target.__resourceTransferCaps)) {
                spawn.gate.failed=true;
                var reason:String=transfer==null ? "resource_transfer_missing" : transfer.reason;
                ResourceNumber.reject(target,reason);throw new Error(reason);
            }
            if(transfer.diagnostic!="") trace("[ResourceTransfer] "+transfer.diagnostic);
            spawn.handle=null;
        } else if(spawn.merc!=null) {
            target.hp=PlayerResourceTransfer.project(spawn.merc.hp,spawn.merc.max,target.hp满血值,undefined);
            spawn.merc=null;
        }
        if(window!=null) {window.hpDone=true;window.mpDone=true;window.settledHp=target.hp;window.settledMp=target.mp;}
        spawn.resourcesReady=true;
    }
    public static function actorReady(target:Object):Void {
        var spawn:Object=target.__playerSceneSpawn;
        if(!owns(target,spawn) || !spawn.hero || spawn.resourcesReady!==true) return;
        if(spawn.gate.actorReady===true) {publishReady(spawn.gate);return;}
        // 尾部结算后允许合法付款/治疗；场景只要求当前角色资源有效，不锁定旧数值。
        if(!ResourceNumber.positive(target.hp) || !ResourceNumber.positive(target.hp满血值)
                || !ResourceNumber.nonnegative(target.mp)
                || !(ResourceNumber.positive(target.mp满血值) || (spawn.kind=="lee" && target.mp满血值===0 && target.mp===0))) {
            ResourceNumber.reject(target,"scene_initial_resources_invalid");failInitialization(spawn.gate,"scene_initial_resources_invalid");return;
        }
        spawn.gate.actorReady=true;publishReady(spawn.gate);
    }
    private static function publishReady(gate:Object):Void {
        if(!isReady(gate) || !gate.setup) return;
        var world:MovieClip=_root.gameworld;var actor:MovieClip=world[_root.控制目标];
        if(!owns(actor,gate.hero) || gate.hero.resourcesReady!==true) return;
        // Each event is claimed before dispatch. A later ready/respawn may finish
        // the handshake after death/refresh, without replaying SceneReady or Start.
        var recover:Function=org.flashNight.neur.Event.EventBus.getInstance().createDispatchRecoveryToken();
        try {
            if(gate.published!==true) {
                gate.published=true;
                org.flashNight.arki.scene.Cf6CheckpointService.capture(gate,actor);
                org.flashNight.arki.camera.HorizontalScroller.onPlayerBound(world,gate.world,actor);
                if(!isReady(gate)) return;
                if(gate.publishScene) org.flashNight.neur.Event.EventBus.instance.publish("SceneReady",world,gate.arrivalToken,gate.world);
            }
            if(isReady(gate) && gate.manager!=null) gate.manager.onPlayerReady(gate);
        } catch(error) {
            recover();
            failInitialization(gate,error);
        }
    }
    public static function scheduleMercs(x:Number,y:Number):Void {
        var world:Object=_root.gameworld;
        _root.帧计时器.添加单次任务(mercCallback(world.__playerSceneGate,StageReturnFlow.worldIdentity(world),x,y),33);
    }
    private static function mercCallback(gate:Object,worldIdentity:Object,x:Number,y:Number):Function {
        return function():Void {
            if(worldIdentity!==StageReturnFlow.worldIdentity(_root.gameworld) || (gate!=undefined && !PlayerSceneLifecycle.isCurrent(gate))) return;
            for(var i:Number=0;i<_root.佣兵个数限制;i++) {
                if(worldIdentity!==StageReturnFlow.worldIdentity(_root.gameworld)) return;
                _root.加载单个佣兵(i,x,y);
            }
        };
    }
    public static function finishEnemyState(target:Object,label:String):Void {
        var spawn:Object=target.__playerSceneSpawn;
        var routing:Object=org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent;
        routing.createStateTransitionJob(target,label,enemyCompletion(spawn));
        target.gotoAndStop(label);routing.executeStateTransitionJob(target);
    }
    private static function enemyCompletion(spawn:Object):Function {
        return function(target:Object):Void {
            if(!PlayerSceneLifecycle.owns(target,spawn)) return;
            PlayerSceneLifecycle.finishResources(target,null);
            PlayerSceneLifecycle.actorReady(target);
        };
    }
}
