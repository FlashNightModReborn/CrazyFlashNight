import org.flashNight.arki.scene.*;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.Action.Skill.EmergencyInjectionService;
import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.neur.Server.SaveManager;

/** The live actor supplies one sample before SceneReady, the host owns immutable publication. */
class org.flashNight.arki.scene.Cf6CheckpointService {
    private static var entering:Object;
    private static var installedSlot:String;
    private static var queue:Object = {};
    private static var json:LiteJSON;

    public static function admit(run:Object,d:Object):Boolean {
        if (entering != null) return BookRunRules.sameCf6Run(entering.run,run)
            && entering.run.originSlot===run.originSlot && entering.data.mapId===d.mapId;
        if (!Cf6CheckpointRules.validEntry(run,d,_root.物品栏.装备栏.toObject(),_root.技能表对象,
                BookDefinition.get(run.bookId,run.routeId))) return false;
        entering={slot:run.slot,run:PersistedSnapshot.cloneData(run),data:PersistedSnapshot.cloneData(d)};
        return true;
    }
    public static function isEntering():Boolean { return entering!=null; }
    public static function startIndex(run:Object):Number {
        if (entering==null || entering.slot!==_root.savePath || !BookRunRules.sameCf6Run(entering.run,run)) return -1;
        return Cf6CheckpointRules.mapIndex(BookDefinition.get(run.bookId,run.routeId),entering.data.mapId);
    }
    public static function bindEntry(gate:Object,map:String):Void {
        if (entering==null) return;
        if (entering.gate!=null || entering.slot!==_root.savePath || entering.data.mapId!==map
                || !BookRunRules.sameCf6Run(entering.run,_root._saveExt.bookRun)) throw new Error("checkpoint_map_mismatch");
        entering.gate=gate;
        gate.cf6Entry=entering;
        if (!EmergencyInjectionService.restoreContinuation(_root,entering.data.emergency)) throw new Error("checkpoint_emergency_invalid");
    }
    public static function activateEquipment(actor:MovieClip):Void {
        var spawn:Object=actor.__playerSceneSpawn;
        if (entering==null || !spawn.hero || entering.gate!==spawn.gate || entering.equipmentReady===true) return;
        if (actor._name!==_root.控制目标 || !BookRunRules.sameCf6Run(entering.run,_root._saveExt.bookRun)
                || !ManualCooldownService.restoreContinuation(entering.data.cooldowns,entering.data.taurusActive,actor))
            throw new Error("checkpoint_equipment_invalid");
        entering.equipmentReady=true;
    }
    public static function finishEntry(gate:Object,actor:Object):Boolean {
        if (entering==null || gate!==entering.gate || gate.cf6Entry!==entering || entering.equipmentReady!==true
                || actor.__playerSceneSpawn.gate!==gate || !BookRunRules.sameCf6Run(entering.run,_root._saveExt.bookRun)
                || !PlayerResourceTransfer.applyContinuation(entering.data.resources,actor)) return false;
        installedSlot=entering.slot;
        gate.checkpointRestored=true;
        gate.checkpointMap=entering.data.mapId;
        delete gate.cf6Entry;
        entering=null;
        return true;
    }
    public static function leave(slot:String):Void {
        var current:Object=_root._saveExt.bookRun;
        if (current.bookId==="cf6-sting" && current.slot===slot || entering!=null && entering.slot===slot || installedSlot===slot) {
            ManualCooldownService.retireContinuation();
            EmergencyInjectionService.resetSession(_root);
            entering=null;
            installedSlot=null;
        }
    }
    public static function capture(gate:Object,actor:MovieClip):Void {
        var run:Object=_root._saveExt.bookRun;
        if (run==null || run.bookId!=="cf6-sting" || run.slot!==_root.savePath || run.outcome!=="active"
                || gate.manager==null || gate.checkpointSampled===true) return;
        if (gate.checkpointRestored===true) {
            gate.checkpointSampled=true;
            _root.server.sendServerMessage("[CF6Checkpoint] actor_ready slot="+run.slot+" map="+gate.checkpointMap
                +" hp="+actor.hp+" mp="+actor.mp+" hpMax="+actor.hp满血值+" mpMax="+actor.mp满血值);
            return;
        }
        var map:String=gate.manager.currentBookMapId();
        var config:Object=BookDefinition.get(run.bookId,run.routeId);
        if (Cf6CheckpointRules.mapIndex(config,map)<0) return;
        gate.checkpointSampled=true;
        var cooldown:Object=ManualCooldownService.captureContinuation();
        var d:Object={v:1,mapId:map,resources:{hp:actor.hp,mp:actor.mp,hpMax:actor.hp满血值,mpMax:actor.mp满血值},
            cooldowns:cooldown.cooldowns,taurusActive:cooldown.taurusActive,emergency:EmergencyInjectionService.captureContinuation(_root)};
        if (!Cf6CheckpointRules.validEntry(run,d,_root.物品栏.装备栏.toObject(),_root.技能表对象,config)) {
            warn(map); return;
        }
        var key:String=run.slot+"."+map;
        if (queue[key]!=null) return;
        try {
            BookRunClock.tick();
            var snapshot:Object=SaveManager.getInstance().packGameState();
            if (json==null) json=new LiteJSON();
            var pending:Object={slot:run.slot,mapId:map,key:key,attempts:0};
            pending.wire=json.stringifySafe({task:"cf6Checkpoint",payload:{snapshot:snapshot,entry:d}});
            queue[key]=pending;
            transmit(pending);
        } catch (failure) {warn(map);}
    }
    private static function transmit(p:Object):Void {
        if (queue[p.key]!==p) return;
        if (p.attempts>=3) {delete queue[p.key];warn(p.mapId);return;}
        p.attempts++;
        _root.server.sendSocketMessage(p.wire);
        _root.帧计时器.添加单次任务(function():Void { Cf6CheckpointService.transmit(p); },60);
    }
    public static function receipt(p:Object):Void {
        var key:String=String(p.slot)+"."+String(p.mapId);
        if (queue[key]!=null && p.ok===true) delete queue[key];
    }
    private static function warn(map:String):Void {
        var message:String="地图 "+map+" 的入场存档未能确认，可从书架读取此前保存的地图。";
        trace("[CF6] "+message);
        if (typeof _root.发布消息=="function") _root.发布消息(message);
    }
}
