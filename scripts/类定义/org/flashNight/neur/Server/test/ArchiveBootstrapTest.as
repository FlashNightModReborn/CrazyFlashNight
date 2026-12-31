import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.gesh.object.PersistedSnapshot;
import JSON;

/** 使用 SaveManagerTest 的隔离运行态和现成合法镜像。只验证预载与组包，不启动存储传输。 */
class org.flashNight.neur.Server.test.ArchiveBootstrapTest {
    private static function remember(target:Object,names:Array):Object {
        var values:Object={};
        var owns:Function=Object.prototype.hasOwnProperty;
        for (var i:Number=0;i<names.length;i++) {
            var name:String=names[i];
            values[name]={own:owns.call(target,name),value:target[name]};
        }
        return values;
    }

    private static function restore(target:Object,values:Object):Void {
        for (var name:String in values) {
            if (values[name].own) target[name]=values[name].value;
            else delete target[name];
        }
    }

    private static function preload(sm:Object,slot:String,rev:Number,decision:String,source:String,snapshot:Object):Void {
        sm._protocol2Consumed=false;
        _root.savePath=slot;
        delete _root._bootstrapFailed;
        delete _root.mydata;
        if (rev<0) sm._store=null;
        else if (!sm.bindStore({slot:slot,saveId:"11111111111111111111111111111111",
            rev:rev,grant:"22222222222222222222222222222222"},slot)) throw new Error("bootstrap_fixture_binding");
        _root._launcherSaveDecision=decision;
        _root._launcherSnapshotSource=source;
        _root._launcherSnapshot=snapshot;
        _root._launcherCorruptDetail={fixture:true};
        sm.preload();
    }

    private static function blocked(sm:Object):Boolean {
        return _root._bootstrapFailed==="invalid_role_snapshot" && _root._saveRestoreError===true
            && _root.mydata==null && !sm.hasSaveData() && !sm.loadAll() && !sm.canBeginCheckpoint();
    }

    private static function checkAmmo(sm:SaveManager,check:Function):Void {
        var item:BaseItem=new BaseItem("TTI Benelli M4",{level:1,mods:[],shot:-3,ownedAmmoFixture:true,
            ammoState:{v:1,capacity:7,chamber:1,ghost:2,reward:0,reserve:4,
                reserveName:"00号鹿弹",paidNormal:7,paidChamber:0}},123);
        var original:Object=_root.物品栏;
        var inventory:Object={};
        for (var key:String in original) inventory[key]=original[key];
        inventory.装备栏={toObject:function():Object {return {长枪:this.weapon.toObject()};},weapon:item};
        var image:Object;
        try {
            _root.物品栏=inventory;
            image=sm.packGameState();
        } finally {
            _root.物品栏=original;
        }
        var codec:Object=new JSON(false);
        var decoded:Object=codec.parse(codec.stringify(image));
        var saved:Object=decoded.inventory.装备栏.长枪;
        check(saved.name==="TTI Benelli M4" && saved.value.ownedAmmoFixture===true && saved.lastUpdate===123,
            "weapon travels through BaseItem and archive JSON");
        check(saved.value.ammoState.chamber===1 && saved.value.ammoState.ghost===2 && saved.value.shot===-3,
            "typed overload survives archive packing");
        check(saved.value.ammoState.reserve===4 && saved.value.ammoState.reserveName==="00号鹿弹",
            "paid remainder keeps the exact ammunition identity");
        check(saved.value.ammoState.paidNormal===7 && saved.value.ammoState.paidChamber===0,
            "funded counters survive archive packing");
        item.value.ammoState.reserve=0;
        var rebuilt:BaseItem=new BaseItem(saved.name,PersistedSnapshot.cloneData(saved.value),saved.lastUpdate);
        check(image.inventory.装备栏.长枪.value.ammoState.reserve===4 && saved.value.ammoState.reserve===4
            && rebuilt.value.ammoState.ghost===2 && rebuilt.value.ammoState.reserve===4,
            "captured weapon stays detached from later inventory writes and can be rebuilt");
    }

    public static function run(calls:Array,check:Function,snapshot:Object):Void {
        var sm:Object=SaveManager.getInstance();
        var count:Number=calls.length;
        var oldRoot:Object=remember(_root,["savePath","mydata","_bootstrapFailed","_saveRestoreError",
            "_saveRuntimeLoaded","_saveRuntimeLoadedAttemptId","_launcherSaveDecision","_launcherSnapshotSource",
            "_launcherSnapshot","_launcherCorruptDetail"]);
        var oldManager:Object=remember(sm,["_store","_protocol2Consumed","_bootstrapSnapshot","_runtimeSaveLoaded",
            "_lastProof","_lastReward","_pending","_openExchange","_reconnect","_dirtyGeneration"]);
        var slot:String=String(_root.savePath);
        try {
            checkAmmo(SaveManager.getInstance(),check);
            preload(sm,slot,1,"snapshot","json",snapshot);
            check(sm.hasSaveData() && !sm.isRecoveryPending() && _root.mydata===snapshot
                && sm._bootstrapSnapshot===snapshot && !sm.canBeginCheckpoint(),
                "bound JSON is available for load but cannot be overwritten before role admission");
            check(sm._protocol2Consumed && _root._launcherSaveDecision===undefined
                && _root._launcherSnapshot===undefined && _root._launcherSnapshotSource===undefined
                && _root._launcherCorruptDetail===undefined, "bootstrap fields are consumed together");
            _root._launcherSaveDecision="empty";_root._launcherSnapshot=null;
            sm.preload();
            check(sm.hasSaveData() && _root.mydata===snapshot && sm._bootstrapSnapshot===snapshot,
                "a second timeline preload cannot replace the first snapshot");

            preload(sm,slot,0,"empty","json",null);
            check(!sm.hasSaveData() && !sm.loadAll() && !sm.isRecoveryPending()
                && _root._bootstrapFailed===undefined && _root._saveRestoreError!==true,
                "revision zero admits only an empty role");
            preload(sm,slot,0,"snapshot","json",snapshot);
            check(blocked(sm),"revision zero rejects an incoming role image");
            preload(sm,slot,1,"empty","json",null);
            check(blocked(sm),"a nonempty revision requires its admitted snapshot");
            preload(sm,slot,1,"snapshot","foreign",snapshot);
            check(blocked(sm),"unrecognized snapshot sources fail closed");
            var foreign:Object=PersistedSnapshot.cloneData(snapshot);
            foreign._store={slot:slot};
            preload(sm,slot,1,"snapshot","json",foreign);
            check(blocked(sm),"wire metadata cannot be embedded in application data");
            preload(sm,slot,1,"snapshot","json",{version:"3.0"});
            check(blocked(sm),"malformed data cannot become a loaded role");
            preload(sm,slot,-1,"snapshot","json",snapshot);
            check(_root._bootstrapFailed==="save_binding_required" && !sm._protocol2Consumed
                && _root.mydata==null && !sm.hasSaveData(),"an unbound startup cannot consume the decision");
            _root.savePath=slot+".other";delete _root._bootstrapFailed;
            if (!sm.bindStore({slot:slot,saveId:"11111111111111111111111111111111",rev:1,
                    grant:"22222222222222222222222222222222"},slot)) throw new Error("bootstrap_fixture_rebind");
            sm.preload();
            check(_root._bootstrapFailed==="save_binding_required" && !sm._protocol2Consumed && _root.mydata==null,
                "the wrong slot cannot claim the pending image");
            check(calls.length===count,"preload and snapshot probes introduce no archive writes");
            trace("ArchiveBootstrapTest Cases: 17");
        } finally {
            restore(sm,oldManager);
            restore(_root,oldRoot);
        }
    }
}
