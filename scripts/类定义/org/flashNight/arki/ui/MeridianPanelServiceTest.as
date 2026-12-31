/** 所有存档 owner 均为内存替身；不访问玩家 SharedObject。 */
import org.flashNight.neur.Server.test.CheckpointFixture;
class org.flashNight.arki.ui.MeridianPanelServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var fixture:Object;
    public static function runAllTests():Void {
        passed = failed = 0;
        var api:Object = org.flashNight.arki.ui.MeridianPanelService;
        var rootKeys:Array = ["存档系统","savePath","_saveExt","虚拟币","gameworld","控制目标","记录玩家货币变化","获取虚拟币值","是否达成任务检测","__meridianSaves","__meridianSaveOk","__meridianSwap","__meridianTaskChecks","物品栏","收集品栏"];
        var apiKeys:Array = ["_config","_nodeIndex","_caps","_cache","_raw","_dirty","_lightResults","_skillMods","_contextOwner","_contextSlot","_contextExt","_contextToken","_contextStatToken","_costModel"];
        var rootBefore:Object = {}; var apiBefore:Object = {};
        var itemApi:Object = org.flashNight.arki.item.ItemUtil;
        var admission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        fixture = CheckpointFixture.begin();
        var oldItemPrice:Function = itemApi.getRawItemData, oldMaterial:Function = itemApi.isMaterial;
        var oldEquipment:Function = itemApi.isEquipment;
        var i:Number;
        for (i=0;i<rootKeys.length;i++) rootBefore[rootKeys[i]] = _root[rootKeys[i]];
        for (i=0;i<apiKeys.length;i++) apiBefore[apiKeys[i]] = api[apiKeys[i]];
        itemApi.getRawItemData = function(name:String):Object {
            var prices:Object = {砒霜:5000,普通mp药剂:50,普通hp药剂:100};
            return prices[name] == undefined ? undefined : {name:name,price:prices[name]};
        };
        itemApi.isMaterial = function(name:String):Boolean { return name === "砒霜"; };
        itemApi.isEquipment = function(name:String):Boolean { return false; };
        try {
            installAssets(20,100,20);
            var node:Object = {id:"hp1",name:"HP",cost:100,bonusType:"hp",bonusAmount:50,requiredInfo:[]};
            var node2:Object = {id:"hp2",name:"HP2",cost:100,bonusType:"hp",bonusAmount:50,requiredInfo:[]};
            var innerNode:Object = {id:"inner1",name:"Inner",cost:100,bonusType:"innerPower",bonusAmount:1,requiredInfo:[]};
            var config:Array = [{id:"m",requiredInfo:[],nodes:[node,node2],ingredients:[{name:"砒霜",share:0.6},{name:"普通mp药剂",share:0.4}]},
                {id:"n",requiredInfo:[],nodes:[innerNode],ingredients:[{name:"普通hp药剂",share:1}]}];
            api._config = config;
            api._nodeIndex = {hp1:{node:node,meridianId:"m",order:0},
                hp2:{node:node2,meridianId:"m",order:1},inner1:{node:innerNode,meridianId:"n",order:0}};
            api._caps = {innerPower:50,hp:1000,mp:1000,defense:500};
            api._costModel = {valuePerCost:10,markup:1.2,finalMultiplier:2,progressExponent:1.5};
            _root.gameworld = {}; _root.控制目标 = "no-actor";
            _root.记录玩家货币变化 = function():Void {};
            _root.获取虚拟币值 = function():Void {};
            _root.__meridianSaves = 0; _root.__meridianSaveOk = true; _root.__meridianSwap = false;
            _root.__meridianTaskChecks = 0;
            _root.是否达成任务检测 = function():Void { _root.__meridianTaskChecks++; };
            _root._saveExt = undefined;
            check(!api.isNodeLit("hp1") && api.getLitCount("")==0 && _root._saveExt===undefined,
                "objective reads with no save stay empty and do not create ext state");
            var owner:Object = {markDirty:function():Void {this.dirtyMark=true;}};
            _root.存档系统 = owner; _root.savePath = "isolated-meridian-A";
            api.resetContext();
            check(api.getBonus("hp")==0 && api.buildStateResult().lit.hp1==undefined && _root._saveExt===undefined,
                "bonus and panel reads cannot create ext before load");
            var future:Object = {v:2,nodes:{hp1:true},extra:"future"};
            _root._saveExt={meridians:future};
            check(api.getBonus("hp")==0 && api.buildStateResult().lit.hp1==undefined
                    && api.executeLight("hp1").error=="save_unavailable" && _root._saveExt.meridians===future
                    && future.nodes.hp1===true && fixture.count==0 && _root.收集品栏.材料.getValue("砒霜")==20,
                "unsupported meridians remain opaque and cannot charge materials");
            var malformed:Object = {v:1,nodes:[]};
            _root._saveExt={meridians:malformed};
            check(api.executeLight("hp1").error=="save_unavailable" && _root._saveExt.meridians===malformed
                    && fixture.count==0 && _root.物品栏.背包.getItem(0).value==100,
                "invalid node tables cannot be replaced by lighting a node");
            var extA:Object = {}; _root._saveExt = extA; _root.虚拟币 = 1000;
            check(api.getBonus("hp")==0 && api.buildStateResult().lit.hp1==undefined
                    && !extA.hasOwnProperty("meridians"), "unlit player projections preserve absent meridians");
            var taskDef:Object = {conditions:[{type:"meridianNode",params:{nodeId:"hp1"},target:1,label:"贯通HP"}]};
            var taskEntry:Object = {requirements:{}};
            check(!org.flashNight.arki.task.TaskUtil.checkConditions(taskDef,taskEntry),
                "task condition starts incomplete on an unlit node");
            fixture.busy=true;
            check(api.executeLight("hp1").error=="save_unavailable" && fixture.count==0 && !owner.dirtyMark
                && _root.收集品栏.材料.getValue("砒霜")==20,"busy meridian does not consume material");
            fixture.busy=false;
            var result:Object = api.executeLight("hp1");
            check(extA.meridians.v===1 && extA.meridians.nodes.hp1===true,
                "first light creates the node table alongside the debit");
            check(result.savePending && !result.success && owner.dirtyMark===true && fixture.reason=="ui.meridian_paid"
                && fixture.pending.operationId=="meridian.hp1" && fixture.pending.attempt===1, "lit state stays provisional until the callback");
            check(api.executeLight("hp1").savePending && fixture.count==1 && _root.__meridianTaskChecks==1,
                "duplicate while pending cannot resubmit or rerun projection");
            CheckpointFixture.complete(fixture,"confirmed",false);
            _root.__meridianSaves = fixture.count;
            result = api.executeLight("hp1");
            check(result.applied && result.success && owner.dirtyMark === false && _root.虚拟币==1000
                    && _root.收集品栏.材料.getValue("砒霜")==19 && _root.物品栏.背包.getItem(0).value==90
                    && result.costItems.length==2 && result.costItems[0].count==1 && result.costItems[1].count==10,
                "A lights once, consumes one arsenic and ten MP potions without spending K points");
            check(_root.__meridianTaskChecks==1,"a new lit node refreshes task completion projection once");
            var publicState:Object = api.buildStateResult();
            check(publicState.meridians[0].nodes[0].costValid===true
                    && publicState.meridians[0].nodes[0].costItems[0].name=="砒霜"
                    && publicState.itemValues["砒霜"]==19 && publicState.itemValues["普通mp药剂"]==90,
                "state projects valid recipes and live material/potion ownership");
            check(publicState.meridians[0].nodes[1].costItems[0].count==1
                    && publicState.meridians[0].nodes[1].costItems[1].count==19,
                "the final multiplier doubles the same base cost and keeps the minimum material count");
            check(api.getBonus("hp")==50,"A bonus follows lit set");
            check(org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf("meridianNode",{nodeId:"hp1"})==1
                    && org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf("meridianLitCount",{meridianId:"m"})==1,
                "shared objective reader exposes node and per-meridian progress");
            check(org.flashNight.arki.task.TaskUtil.checkConditions(taskDef,taskEntry)
                    && org.flashNight.arki.task.TaskUtil.conditionsProgress(taskDef,taskEntry)[0].cur==1,
                "already lit state satisfies task completion and detail progress without a new event");
            result = api.executeLight("hp1");
            check(result.success && _root.虚拟币==1000 && _root.__meridianSaves==1
                    && _root.收集品栏.材料.getValue("砒霜")==19 && _root.物品栏.背包.getItem(0).value==90
                    && _root.__meridianTaskChecks==1,"duplicate has no material fee, save replay, or extra task projection");
            var context:Object=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().contextToken();
            _root._saveExt={meridians:{v:1,nodes:{hp1:true}},rewardInbox:{v:2}};
            result=api.executeLight("hp1");
            check(result.success && api.getBonus("hp")==50 && _root.虚拟币==1000 && _root.__meridianSaves==1
                    && org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().contextToken()===context,
                "ordinary reward ext clone preserves character generation and the exact node receipt");
            _root.savePath = "isolated-meridian-B"; _root._saveExt = {meridians:{v:1,nodes:{}}}; _root.虚拟币 = 0;
            installAssets(0,0,0);
            check(api.getBonus("hp")==0,"A bonus cannot leak into B");
            check(org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf("meridianNode",{nodeId:"hp1"})==0
                    && org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf("meridianLitCount",{})==0,
                "objective reads cannot leak A progress into B");
            var missingResult:Object = api.executeLight("hp1");
            check(missingResult.error=="insufficient_items" && missingResult.missingItems.length==2
                    && missingResult.missingItems[0].name=="砒霜" && missingResult.missingItems[0].owned==0
                    && !api.isNodeLit("hp1"),"B cannot reuse A receipt and reports exact missing materials");
            _root.savePath = "isolated-meridian-A"; _root._saveExt = extA;
            check(api.getBonus("hp")==50 && api.executeLight("hp1").error=="already_lit","A return recomputes without old operation cache");
            replaceContext({meridians:{v:1,nodes:{}}});
            check(api.getBonus("hp")==0,"same owner and slot reload has a fresh identity");
            installAssets(20,100,20);
            _root.虚拟币 = 1000; _root.__meridianSaveOk = false;
            result = api.executeLight("hp1");
            CheckpointFixture.complete(fixture,"not_committed",true);
            _root.__meridianSaves=fixture.count;
            var saves:Number = _root.__meridianSaves;
            check(result.applied && result.savePending && _root.虚拟币==1000
                    && _root.收集品栏.材料.getValue("砒霜")==19 && _root.物品栏.背包.getItem(0).value==90,
                "pending save retains committed memory and the exact material debit");
            _root._saveExt={meridians:{v:1,nodes:{hp1:true}},rewardInbox:{v:2}};
            _root.__meridianSaveOk = true;
            result = api.executeLight("hp1");
            check(result.savePending && fixture.pending.attempt===2 && fixture.pending.operationId=="meridian.hp1",
                "a known negative permits a new save attempt for the same applied light");
            CheckpointFixture.complete(fixture,"confirmed",true);
            _root.__meridianSaves=fixture.count;
            result=api.executeLight("hp1");
            check(result.success && !result.savePending && _root.虚拟币==1000 && _root.__meridianSaves==saves+1,"exact pending retry saves only");
            check(api._config===config,"context changes retain read-only configuration");
            api.resetContext();
            check(api.getBonus("hp")==50 && api.executeLight("hp1").error=="already_lit","explicit reset also discards same-ext receipts");
            replaceContext({meridians:{v:1,nodes:{}}}); _root.虚拟币=1000; _root.__meridianSwap=true;
            result=api.executeLight("hp1");
            var stale:Object = fixture.pending;
            replaceContext({meridians:{v:1,nodes:{}}});
            CheckpointFixture.complete(fixture,"confirmed",true);
            check(result.savePending && stale != null && api.getBonus("hp")==0 && api._lightResults.hp1==null,
                "late owner completion cannot publish into replacement context");
            _root.__meridianSwap=false; _root.虚拟币=0; installAssets(0,0,0);
            check(api.executeLight("hp1").error=="insufficient_items","replacement context has no stale applied receipt");
            _root.savePath="isolated-meridian-C";
            _root._saveExt={meridians:{v:1,nodes:{hp1:true,hp2:"true",inner1:true,orphan:true}}};
            check(api.isNodeLit("hp2") && !api.isNodeLit("orphan") && !api.isNodeLit("missing"),
                "objective node reads accept legacy true and reject unknown or orphan IDs");
            check(api.getLitCount("m")==2 && api.getLitCount("n")==1 && api.getLitCount("")==3
                    && api.getLitCount("missing")==0,
                "lit counts use configured nodes and ignore orphan save entries");
            var allLitTask:Object={conditions:[{type:"meridianLitCount",params:{},target:3,label:"贯通三穴"}]};
            check(org.flashNight.arki.task.TaskUtil.checkConditions(allLitTask,taskEntry),
                "whole-system lit count can drive a task condition");
            api._config=null;
            check(!api.isNodeLit("hp1") && api.getLitCount("")==0
                    && org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf("meridianLitCount",{})==0,
                "unavailable meridian config fails closed without changing saved nodes");
            api._config=config;
        } catch (error) { check(false,"unexpected exception: "+error); }
        finally {
            itemApi.getRawItemData=oldItemPrice;itemApi.isMaterial=oldMaterial;itemApi.isEquipment=oldEquipment;
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(admission);
            for (i=0;i<rootKeys.length;i++) _root[rootKeys[i]]=rootBefore[rootKeys[i]];
            for (i=0;i<apiKeys.length;i++) api[apiKeys[i]]=apiBefore[apiKeys[i]];
            CheckpointFixture.end(fixture); fixture = null;
        }
        trace("MeridianPanelServiceTest Tests Passed: "+passed);
        trace("MeridianPanelServiceTest Tests Failed: "+failed);
    }
    private static function installAssets(arsenic:Number, mp:Number, hp:Number):Void {
        var bag:Object = new org.flashNight.arki.item.itemCollection.ArrayInventory(null,20);
        if (mp > 0) bag.add(-1,new org.flashNight.arki.item.BaseItem("普通mp药剂",mp,1),null);
        if (hp > 0) bag.add(-1,new org.flashNight.arki.item.BaseItem("普通hp药剂",hp,1),null);
        _root.物品栏 = {背包:bag,药剂栏:new org.flashNight.arki.item.itemCollection.ArrayInventory(null,8),
            装备栏:new org.flashNight.arki.item.itemCollection.EquipmentInventory(null),
            战备箱:new org.flashNight.arki.item.itemCollection.ArrayInventory(null,8)};
        var materials:Object = new org.flashNight.arki.item.itemCollection.DictCollection(null);
        if (arsenic > 0) materials.addValue("砒霜",arsenic);
        _root.收集品栏 = {材料:materials,情报:new org.flashNight.arki.item.itemCollection.DictCollection(null)};
    }
    private static function replaceContext(ext:Object):Void {
        // 与 SaveManager 的真实替换边界相同：先换 generation/detach，再安装新输入。
        org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production().resetContext(_root.存档系统,String(_root.savePath),ext);
        _root._saveExt=ext;
    }
    private static function check(ok:Boolean,label:String):Void {
        if(ok) { passed++;trace("[PASS] Meridian: "+label); }
        else { failed++;trace("[FAIL] Meridian: "+label); }
    }
}
