import org.flashNight.arki.item.CharacterBuildService;
import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.arki.unit.UnitComponent.Routing.StateTransition;
import org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan;

/**
 * E07: authored actor + production gear transaction/full refresh + real gun initializers.
 * This is an isolated measurement fixture, not a production patch or a native result.
 * In-memory inventory/catalog/save and inert scheduling/UI/audio are explicit substitutes.
 * No shooting/reload sentinels are installed. Firing cadence and reload commits remain gates.
 */
class cfn503.GearProbe {
    private static var rows:Array, ids:Array;
    private static var row:Object, context:Object, baseline:Object, old:Object;
    private static var hero:MovieClip, world:MovieClip, driver:MovieClip;
    private static var index:Number, age:Number, nativeFrame:Number, completed:Number, incomplete:Number;
    private static var phase:String, startedAt:Number, staticDepth:Number;
    private static var done:Boolean;
    private static var finalized:Object;

    private static function emit(eventName:String, fields:Object):Void {
        fields.native_frame=nativeFrame;fields.gear_phase=phase;
        cfn503.ProductionProbe.emit("E07",row.case_id,row.variant,eventName,fields);
    }
    private static function objectId(value:Object):Number {
        if(value==null)return 0;
        if(typeof value=="movieclip")return -1;
        for(var i:Number=0;i<ids.length;i++)if(ids[i]===value)return i+1;
        ids.push(value);return ids.length;
    }
    private static function clip(value:MovieClip):Object {
        if(typeof value!="movieclip")return {present:false};
        var bounds:Object=value.getBounds(world);
        return {present:true,path:String(value),name:value._name,parent:String(value._parent),depth:value.getDepth(),
            frame:value._currentframe,visible:value._visible,alpha:value._alpha,
            marker:objectId(value.__cfn503GearMarker),token:objectId(value.__gunPoseToken),
            dynamic:value.__isDynamicMan===true,
            bounds:{xmin:bounds.xMin,xmax:bounds.xMax,ymin:bounds.yMin,ymax:bounds.yMax}};
    }
    private static function markMan():Void {
        if(typeof hero.man=="movieclip" && hero.man.__cfn503GearMarker==undefined)hero.man.__cfn503GearMarker={};
    }
    private static function snapshot():Object {
        var registry:Array=[];var stale:Number=0;var bodyPlacements:Number=0;
        for(var key:String in hero.dressupRegistry) {
            var e:Object=hero.dressupRegistry[key];
            var foreign:Boolean=e.manToken!=null && (e.manToken!==hero.__persistentGunToken || e.manToken.retired===true);
            if(foreign)stale++;
            if(e.baseReferenceName=="身体_引用" || e.referenceName=="身体_引用")bodyPlacements++;
            registry.push({key:key,holder:clip(e.mc),identity:objectId(e.identity),man_token:objectId(e.manToken),
                role:e.role,skin_key:e.skinKeyName,foreign:foreign});
        }
        var bodies:Array=[];
        // Diagnostics only: AVM1 enumeration is not a complete physical display-list oracle.
        for(key in hero)if(typeof hero[key]=="movieclip" && (hero[key]._name=="man" || hero[key].__isDynamicMan===true))bodies.push(clip(hero[key]));
        return {actor:String(hero),actor_token:objectId(hero.__cfn503Actor),mode:hero.攻击模式,state:hero.状态,
            goto_label:hero.__stateGotoLabel,hero_frame:hero._currentframe,paused:_root.暂停,
            canonical:clip(hero.man),slot0:clip(hero.getInstanceAtDepth(0)),initial_static_slot:clip(hero.getInstanceAtDepth(staticDepth)),
            old_reference:clip(old.man),captured_old_marker:objectId(old.marker),captured_old_token:objectId(old.token),
            old_token_retired:old.token.retired,current_token:objectId(hero.__persistentGunToken),
            token_ready:hero.__persistentGunToken.ready,gun_matches:PersistentGunMan.matches(hero),
            pose_ready:hero.man.__gunPoseProbe.ready,gun_fault:hero.__gunRigFault,
            gun_attach_count:hero.__persistentGunAttachCount,
            equipped:{longgun:objectId(hero.长枪),pistol:objectId(hero.手枪),pistol2:objectId(hero.手枪2),shirt:objectId(hero.上装装备)},
            registry:registry,registry_entries:registry.length,foreign_registry_entries:stale,body_registry_entries:bodyPlacements,
            body_skin_key:hero.身体,body_skin:clip(hero.身体_引用),
            body_token:objectId(hero.__playerStatBody),full_ready:hero.__playerStatBody!=null && hero.__playerStatFullReady===hero.__playerStatBody,
            initializing:hero.__playerStatInitializing,dispatcher:objectId(hero.dispatcher),buff_manager:objectId(hero.buffManager),
            hp:hero.hp,hp_max:hero.hp满血值,mp:hero.mp,mp_max:hero.mp满血值,
            save_calls:context.callbacks.state.saveCalls,save_path:_root.savePath,
            enumerated_bodies:bodies,body_count_is_lower_bound:true,physical_delete_verified:false,
            shoot_function:typeof hero.man.开始射击,reload_function:typeof hero.man.开始换弹,
            main_shoot_function:typeof hero.man.主手开始射击,offhand_shoot_function:typeof hero.man.副手开始射击,
            scheduler:"inert",shoot_reload_scope:"real initializers; no fire/reload commit execution"};
    }
    private static function receipt(value:Object):Object {
        return {success:value.success,changed:value.changed,error:value.error,closed:value.closed,
            session_generation:value.sessionGeneration,loadout_revision:value.loadoutRevision,
            live_revision:value.liveRevision,live_refresh_dirty:value.liveRefreshDirty,
            persistence_success:value.persistence.success,persistence_changed:value.persistence.changed};
    }
    private static function installGun(slot:String, bag:Number):Void {
        var f:Object=context.fixture;var name:String="CFN503 "+slot;
        var original:Object=f.equipment(name,1,"",[],100+bag);
        var replacement:Object=f.equipment(name,1,"",[],200+bag);
        _root.物品栏.装备栏.items[slot]=original;
        _root.物品栏.背包.items[String(bag)]=replacement;
        // Same name/skin/numeric input, distinct item object: reference ownership must not be inferred from name.
        f.setCatalogData(context.seed,name,{type:"武器",use:slot=="手枪2" ? "手枪" : slot,actiontype:"普通",
            data:{level:1,weight:2,power:40,capacity:20,interval:120,velocity:20,split:1,bullet:"普通子弹",
                diffusion:0,damage:0,gunpower:0,impact:10,clipname:"CFN503 isolated magazine",
                dressup:slot=="长枪" ? "枪-长枪-M4A1" : "枪-手枪-Desert Eagle"}});
    }
    private static function installClothes():Void {
        var f:Object=context.fixture;
        var first:Object=f.equipment("CFN503 Andy shirt",1,"",[],301);
        var next:Object=f.equipment("CFN503 A-soldier shirt",1,"",[],302);
        _root.物品栏.装备栏.items.上装装备=first;_root.物品栏.背包.items["3"]=next;
        f.setCatalogData(context.seed,first.name,{type:"防具",use:"上装装备",data:{level:1,weight:1,hp:0,defence:0,dressup:"变装-Andy上装"}});
        f.setCatalogData(context.seed,next.name,{type:"防具",use:"上装装备",data:{level:1,weight:1,hp:0,defence:0,dressup:"变装-A兵团制式战术背心"}});
    }
    private static function configureInventory():Void {
        for(var key:String in _root.物品栏.装备栏.items)delete _root.物品栏.装备栏.items[key];
        for(key in _root.物品栏.背包.items)delete _root.物品栏.背包.items[key];
        installGun("长枪",0);installGun("手枪",1);installGun("手枪2",2);installClothes();
    }
    private static function defaultRows():Array {
        var result:Array=[];var modes:Array=["长枪","手枪","手枪2","双枪"];
        var ops:Array=["unequip","same_slot","clothing","stand_walk"];
        for(var m:Number=0;m<modes.length;m++) {
            for(var o:Number=0;o<ops.length;o++)result.push({case_id:"E07-T-"+m+"-"+ops[o],variant:"transaction",mode:modes[m],operation:ops[o],slot:modes[m]=="双枪" ? "手枪" : modes[m]});
            result.push({case_id:"E07-B-"+m+"-unequip",variant:"boundary",mode:modes[m],operation:"unequip",slot:modes[m]=="双枪" ? "手枪" : modes[m]});
        }
        result.push({case_id:"E07-T-3-offhand",variant:"transaction",mode:"双枪",operation:"dual_downgrade",slot:"手枪2"});
        result.push({case_id:"E07-B-3-offhand",variant:"boundary",mode:"双枪",operation:"dual_downgrade",slot:"手枪2"});
        return result;
    }
    public static function runAllTests():Void {
        rows=_root.cfn503GearCases;if(rows==undefined)rows=_root.cfn503Cases;if(rows==undefined)rows=defaultRows();
        ids=[];index=-1;age=nativeFrame=completed=incomplete=0;startedAt=getTimer();done=false;
        context=undefined;old={};phase="next";
        cfn503.ProductionProbe.emit("SUITE","gear","baseline","suite_begin",{
            version:System.capabilities.version,player_type:System.capabilities.playerType,os:System.capabilities.os,
            rsl_things0:_root.__cadenceRsl!=undefined,rsl_equipment:_root.__appearanceEquipmentRsl!=undefined,
            cases:rows.length,source_scope:"real authored actor + production gear/full refresh; isolated domain ports",
            shooting:"production initializers only; commit/cadence not accepted",scheduler:"inert",native_frame:0});
        var ready:Boolean=_root.__cadenceRsl!=undefined && _root.__appearanceEquipmentRsl!=undefined
            && typeof _root.刷新人物装扮=="function";
        var modes:Array=["长枪","手枪","手枪2","双枪"];
        for(var i:Number=0;i<modes.length;i++)if(typeof _root.主角函数["初始化"+modes[i]+"射击函数"]!="function")ready=false;
        if(!ready) {
            incomplete=rows.length;
            cfn503.ProductionProbe.emit("E07","dependencies","transaction","error",{reason:"real RSL/full refresh/shoot initializer missing; no sentinel fallback"});
            finish();return;
        }
        driver=_root.createEmptyMovieClip("__cfn503GearDriver",_root.getNextHighestDepth());
        driver.onEnterFrame=function():Void {cfn503.GearProbe.tick();};
    }
    private static function beginCase():Void {
        if(++index>=rows.length){finish();return;}
        row=rows[index];old={};baseline=undefined;finalized=undefined;age=0;
        emit("case_begin",{parameters:row,scope:row.variant=="boundary" ? "controlled absent-slot input + real validateAttackMode/refreshAll" : "real CharacterBuild transaction/full refresh; in-memory domain/save",shoot_reload_sentinels:false});
        context=cfn503.GearSupport.begin(row.case_id);hero=context.hero;world=context.world;
        configureInventory();phase="authored_attach";
    }
    private static function initialRefresh():Void {
        if(typeof hero.area!="movieclip")throw new Error("authored area missing; blank replacement forbidden");
        staticDepth=typeof hero.man=="movieclip" ? hero.man.getDepth() : -16384;
        _root.刷新人物装扮(hero._name);
        var initial:Object=context.coordinator.flush("cfn503_gear_baseline");
        emit("baseline_refresh",{coordinator_status:initial.status,full_ready:hero.__playerStatFullReady===hero.__playerStatBody,
            body_present:hero.__playerStatBody!=null,initializing:hero.__playerStatInitializing});
        if(hero.__playerStatBody==null || hero.__playerStatFullReady!==hero.__playerStatBody || hero.__playerStatInitializing===true)
            throw new Error("real initial full refresh did not produce readiness");
        // Controlled pause flag only. The fixture does not claim full pause-policy integration.
        _root.暂停=false;
        StateTransition.apply(hero,row.mode+"站立");phase="gun_ready";age=0;
    }
    private static function captureOld():Void {
        markMan();
        old={man:hero.man,marker:hero.man.__cfn503GearMarker,token:hero.__persistentGunToken,
            unload:hero.man.onUnload,dispatcher:hero.dispatcher,manager:hero.buffManager,
            body:hero.__playerStatBody,primary:hero[row.mode=="双枪" ? "手枪" : row.mode],
            hp:hero.hp,mp:hero.mp,attaches:Number(hero.__persistentGunAttachCount)};
        baseline=snapshot();emit("before",baseline);
    }
    private static function transact():Void {
        var f:Object=context.fixture;var panel:String="workbench.cfn503."+row.case_id;
        _root.暂停=true;
        var opened:Object=CharacterBuildService.execute("snapshot",f.wireParams(panel,panel+".open"));
        emit("transaction_open",receipt(opened));
        if(opened.success!==true)throw new Error("real snapshot refused: "+opened.error);
        var command:String=(row.operation=="same_slot" || row.operation=="clothing") ? "equipEquipment" : "unequipEquipment";
        var slot:String=row.operation=="clothing" ? "上装装备" : row.slot;
        var source=undefined;
        if(row.operation=="clothing")source=3;
        else if(row.operation=="same_slot")source=slot=="长枪" ? 0 : (slot=="手枪" ? 1 : 2);
        var params:Object=f.equipmentMutationParams(command,panel,opened,slot,source);
        params.requestCallId=panel+".mutation";
        var changed:Object=CharacterBuildService.execute(command,params);
        emit("transaction_mutation",receipt(changed));
        if(changed.success!==true || changed.changed!==true)throw new Error("real gear mutation refused: "+changed.error);
        _root.帧计时器.当前帧数++;
        finalized=CharacterBuildService.finalize(changed.sessionGeneration,changed.loadoutRevision,false);
        emit("transaction_finalize",receipt(finalized));
        // Even a production rejection is retained as an observation; no fake readiness repair follows.
        _root.暂停=false;
    }
    private static function boundary():Void {
        // Explicit causal input at the upstream equipment projection boundary; not a transaction.
        hero[row.slot]=null;hero[row.slot+"_装扮"]=null;
        hero[row.slot+"属性"]={};hero[row.slot+"数据"]={data:{}};
        DressupInitializer.validateAttackMode(hero);
        emit("after_validate_mode",snapshot());
        DressupReferenceManager.refreshAll(hero);
    }
    private static function stimulate():Void {
        captureOld();
        if(row.operation=="stand_walk") {
            StateTransition.apply(hero,row.mode+"行走");markMan();emit("walk",snapshot());
            emit("stimulus",{operation:row.operation,variant:row.variant,stage:"walk_requested",behavior_accepted:false});
            phase="walking";age=0;return;
        }
        if(row.variant=="boundary")boundary();else transact();
        emit("stimulus",{operation:row.operation,variant:row.variant,slot:row.slot,behavior_accepted:false});
        markMan();emit("after",snapshot());phase="settle";age=0;
    }
    private static function lateCallback():Void {
        var currentToken:Object=hero.__persistentGunToken;var currentBody:Object=hero.__playerStatBody;
        var currentDispatcher:Object=hero.dispatcher;var currentManager:Object=hero.buffManager;
        var hp:Number=hero.hp;var mp:Number=hero.mp;var before:Object=snapshot();
        var applicable:Boolean=typeof old.unload=="function" && old.token!=null && old.token!==currentToken;
        if(applicable)old.unload.apply(old.man);
        var after:Object=snapshot();
        emit("late_old_unload",{injected_callback:true,invoked:applicable,
            reason:applicable ? "captured old production closure replayed after settled handoff" : "no distinct newer token/old handler; cannot certify cross-generation rejection",
            captured_token:objectId(old.token),current_token:objectId(currentToken),before:before,after:after,
            current_owner_unchanged:currentToken===hero.__persistentGunToken && currentBody===hero.__playerStatBody
                && currentDispatcher===hero.dispatcher && currentManager===hero.buffManager && hp===hero.hp && mp===hero.mp,
            registry_count_unchanged:before.registry_entries==after.registry_entries,
            registry_identity_set_unchanged:registrySignature(before.registry)==registrySignature(after.registry),
            natural_onunload_order_verified:false});
    }
    private static function registrySignature(values:Array):String {
        var parts:Array=[];
        for(var i:Number=0;i<values.length;i++)parts.push(values[i].key+":"+values[i].identity+":"+values[i].man_token);
        parts.sort();return parts.join("|");
    }
    private static function observations():Object {
        var missing:Boolean=row.operation=="unequip" || row.operation=="dual_downgrade";
        var result:Object=snapshot();
        result.resources_preserved=hero.hp==old.hp && hero.mp==old.mp;
        result.dispatcher_replaced=hero.dispatcher!==old.dispatcher;
        result.buff_manager_replaced=hero.buffManager!==old.manager;
        result.stat_body_replaced=hero.__playerStatBody!==old.body;
        result.same_token=hero.__persistentGunToken===old.token;
        result.same_independent_man_marker=hero.man.__cfn503GearMarker===old.marker;
        result.attach_delta=Number(hero.__persistentGunAttachCount)-old.attaches;
        result.expected_mode=missing ? "空手" : row.mode;
        result.mode_matches=hero.攻击模式==result.expected_mode;
        result.mode_label_agree=missing ? (String(hero.__stateGotoLabel).indexOf("空手")==0) : PersistentGunMan.matches(hero);
        result.finalize=receipt(finalized);
        result.rebuild_contract_required=row.variant=="transaction" && row.operation!="stand_walk";
        result.full_transaction_proof=finalized.success===true && finalized.closed===true
            && finalized.liveRefreshDirty===false && finalized.persistence.success===true;
        result.reuse_control_preserved=row.operation=="stand_walk" && result.same_token
            && result.same_independent_man_marker && result.attach_delta==0
            && hero.dispatcher===old.dispatcher && hero.buffManager===old.manager;
        result.clothing_native_placement_observed=row.operation=="clothing"
            && hero.身体=="男变装-A兵团制式战术背心身体" && typeof hero.身体_引用=="movieclip"
            && hero.身体_引用.__dressupPlacementIdentity!=null;
        result.measurement_only=true;
        return result;
    }
    private static function endCase(status:String,reason:String):Void {
        if(status=="PASS")completed++;else incomplete++;
        emit("case_end",{status:status,reason:reason,meaning:"measurement completion, not behavioral acceptance",
            shoot_reload_acceptance:"INCONCLUSIVE",physical_delete_verified:false,full_pause_policy_verified:false});
        phase="teardown";age=0;
    }
    public static function tick():Void {
        if(done)return;
        nativeFrame++;age++;
        try {
            if(phase=="next"){beginCase();return;}
            if(phase=="cooldown"){if(age>=2){phase="next";age=0;}return;}
            if(context!=undefined)_root.帧计时器.当前帧数++;
            if(phase=="authored_attach"){if(age>=3)initialRefresh();return;}
            if(phase=="gun_ready") {
                if(PersistentGunMan.matches(hero) && hero.__persistentGunToken.ready===true && hero.man.__gunPoseProbe.ready===true) {
                    stimulate();return;
                }
                if(age>45){emit("readiness_timeout",snapshot());endCase("INCONCLUSIVE","real gun/skin readiness timeout; no sentinel substitution");}
                return;
            }
            if(phase=="walking") {
                if(age<3)return;
                StateTransition.apply(hero,row.mode+"站立");markMan();emit("stand_again",snapshot());emit("after",snapshot());phase="settle";age=0;return;
            }
            if(phase=="settle") {
                if(age==1){markMan();emit("next_frame",snapshot());}
                if(age<5)return;
                markMan();emit("settled",observations());lateCallback();
                endCase("PASS","native stimulus and bounded observations completed; evaluate recorded contract predicates separately");return;
            }
            if(phase=="teardown") {
                cfn503.GearSupport.end();context=undefined;hero=world=undefined;phase="cooldown";age=0;return;
            }
        } catch(error) {
            emit("error",{message:String(error.message==undefined ? error : error.message),classification:"fixture/environment or real boundary rejection; inspect receipts"});
            if(phase=="teardown"){context=undefined;phase="cooldown";age=0;}
            else endCase("INCONCLUSIVE","execution exception; do not infer architectural truth from missing observations");
        }
    }
    private static function finish():Void {
        if(done)return;done=true;phase="done";
        if(driver!=undefined){delete driver.onEnterFrame;driver.removeMovieClip();}
        if(context!=undefined)cfn503.GearSupport.end();
        cfn503.ProductionProbe.emit("E07","required-real-gameplay","baseline","required_gate",{
            status:"INCONCLUSIVE",reason:"real firing/reload commits and full pause/input were not executed by the isolated gear lane",
            no_sentinel_acceptance:true,required:["current-baseline shoot/reload native suite", "standard-entry gear reopening and input acceptance", "current field reproduction when claiming defect closure"]});
        cfn503.ProductionProbe.emit("SUITE","gear","baseline","suite_end",{
            status:incomplete==0 ? "PASS" : "INCONCLUSIVE",cases:rows.length,completed:completed,incomplete:incomplete,
            native_frame:nativeFrame,elapsed_ms:getTimer()-startedAt,meaning:"measurement completion only",
            production_authorization:false,external_gameplay_gates_complete:false});
        if(typeof _root.cfn503GearComplete=="function")_root.cfn503GearComplete();
        else if(typeof _root.cfn503Flush=="function")_root.cfn503Flush();
    }
}
