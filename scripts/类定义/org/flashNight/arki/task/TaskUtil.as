// import org.flashNight.neur.Server.ServerManager;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.naki.Sort.InsertionSort;
/*
 * TaskUtil 静态类，存储任务数据，任务文本数据与任务相关函数
 */

class org.flashNight.arki.task.TaskUtil{

    public static var tasks:Object;
    public static var task_chains:Object;
    public static var task_in_chains_by_sequence:Object;
    public static var task_texts:Object;

    public static var specialRequirements:Object;

    // 任务进度引导数据
    public static var progress_guides:Object;

    // 追踪尚未回调的异步自动接取请求，避免 SafeExit 在 save→check 间隙被迟到接取暗算。
    // 以单调代际号隔离切角/重置后的迟到旧回调，避免 A 角色旧回调误把 B 角色计数器归零。
    private static var _autoAcceptInFlight:Number = 0;
    private static var _autoAcceptGen:Number = 0;

    public static function hasPendingAutoAccept():Boolean{
        return _autoAcceptInFlight > 0;
    }

    public static function resetAutoAcceptPending():Void{
        _autoAcceptGen++;
        _autoAcceptInFlight = 0;
    }


    public static function getTaskData(index){
        return ObjectUtil.clone(tasks[index]);
    }

    /*
     * 获取任务数据（返回原始数据，不进行拷贝）
     * as2不支持protected，原则上只能在高性能需求时谨慎使用
     */
    public static function getRawTaskData(index){
        return tasks[index];
    }

    public static function getPrimaryStageName(taskData:Object):String{
        if(taskData == undefined || !(taskData.finish_requirements instanceof Array)
                || taskData.finish_requirements.length == 0) return "";
        return String(taskData.finish_requirements[0]).split("#")[0];
    }

    public static function getPrimaryStageDifficulty(taskData:Object):String{
        if(taskData == undefined || !(taskData.finish_requirements instanceof Array)
                || taskData.finish_requirements.length == 0) return "";
        var parts:Array = String(taskData.finish_requirements[0]).split("#");
        return parts.length > 1 ? String(parts[1]) : "";
    }

    /** 归一化副本任务的挑战档位列表（优先 challenges 数组，向后兼容旧单对象 challenge）。 */
    public static function getChallengeTiers(taskData:Object):Array{
        if(taskData == undefined || taskData == null) return [];
        if(taskData.challenges instanceof Array && taskData.challenges.length > 0){
            return taskData.challenges;
        }
        if(taskData.challenge != undefined && taskData.challenge != null){
            return [taskData.challenge];
        }
        return [];
    }

    /** 按请求 mode 解析挑战档位；旧 "challenge" 兼容映射到首档，未命中返回 null（fail-closed）。 */
    public static function resolveChallengeTier(taskData:Object, mode:String):Object{
        if(taskData == undefined || taskData == null
                || mode == undefined || mode == null || mode == "" || mode == "normal"){
            return null;
        }
        if(taskData.challenges instanceof Array && taskData.challenges.length > 0){
            if(mode == "challenge"){
                var first:Object = taskData.challenges[0];
                return (first != undefined && first != null && typeof first == "object") ? first : null;
            }
            for(var i:Number = 0; i < taskData.challenges.length; i++){
                var tier:Object = taskData.challenges[i];
                if(tier != undefined && tier != null && typeof tier.id == "string"
                        && tier.id != "normal" && tier.id == mode){
                    return tier;
                }
            }
            return null;
        }
        if(mode == "challenge" && taskData.challenge != undefined && taskData.challenge != null
                && typeof taskData.challenge == "object"){
            return taskData.challenge;
        }
        return null;
    }

    public static function getChallengeTierStage(taskData:Object, tier:Object):String{
        if(tier != undefined && tier != null && typeof tier.stage == "string" && tier.stage != ""){
            return String(tier.stage);
        }
        return getPrimaryStageName(taskData);
    }

    /** 为多档挑战任务创建存入 tasks_to_do.requirements.challenges 的进度数组；单档/无挑战返回 null。 */
    public static function createChallengeProgress(taskData:Object):Array{
        if(taskData == undefined || taskData == null
                || !(taskData.challenges instanceof Array) || taskData.challenges.length == 0){
            return null;
        }
        var progress:Array = [];
        for(var i:Number = 0; i < taskData.challenges.length; i++){
            var tier:Object = taskData.challenges[i];
            if(tier == undefined || tier == null) continue;
            progress.push({
                id: typeof tier.id == "string" ? String(tier.id) : ("tier_" + i),
                stage: getChallengeTierStage(taskData, tier),
                difficulty: tier.difficulty != undefined ? String(tier.difficulty) : "",
                finished: false
            });
        }
        return progress.length > 0 ? progress : null;
    }

    /** 参数保留给旧 XFL；优先读 C# 投影，投影未就绪时回退本地旧任务字段检索，不阻断常规交互。 */
    public static function getTasksForNpc(npcName:String, hotspotId:String):Array{
        var projection:Object = org.flashNight.arki.map.MapDomainBridge.getProjection();
        if(projection != undefined && projection.npcTasks != undefined){
            var ids:Array = npcTaskIds(npcName, "get");
            return ids == undefined ? [] : ids;
        }
        return legacyTaskIdsForNpc(npcName, "get", hotspotId);
    }

    public static function taskNpcMatches(taskData:Object, role:String, npcName:String, hotspotId:String):Boolean{
        if(taskData == undefined) return false;
        var projection:Object = org.flashNight.arki.map.MapDomainBridge.getProjection();
        if(projection != undefined && projection.npcTasks != undefined){
            var ids:Array = npcTaskIds(npcName, role);
            if(ids == undefined) return false;
            for(var i:Number = 0; i < ids.length; i++) if(String(ids[i]) == String(taskData.id)) return true;
            return false;
        }
        return legacyTaskMatches(taskData, role, npcName, hotspotId);
    }

    public static function requiresCurrentMapProjection(npcName:String):Boolean{
        var boot:Object = org.flashNight.arki.map.MapDomainBridge.getBootstrap();
        if(boot != undefined && (boot.structuredTaskIds instanceof Array) && boot.structuredTaskIds.length > 0){
            var list:Array = boot.structuredTaskIds;
            for(var i:Number = 0; i < list.length; i++){
                var tid:String = String(list[i]);
                if(org.flashNight.arki.map.MapDomainBridge.taskNpcRuntimeName(tid, "get") == npcName
                        || org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(tid, "get") == npcName
                        || org.flashNight.arki.map.MapDomainBridge.taskNpcRuntimeName(tid, "finish") == npcName
                        || org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(tid, "finish") == npcName){
                    return true;
                }
            }
        }
        if(resolveCurrentLocationFallback("") != "" || tasks == undefined) return false;
        for(var k:String in tasks){
            var td:Object = tasks[k];
            if(td == undefined) continue;
            if(td.get_endpoint == undefined && String(td.get_npc || "") == npcName
                    && String(td.get_npc_hotspot || "") != ""){
                return true;
            }
            if(td.finish_endpoint == undefined && String(td.finish_npc || "") == npcName
                    && String(td.finish_npc_hotspot || "") != ""){
                return true;
            }
        }
        return false;
    }

    private static function resolveHotspotToLocationId(id:String):String{
        if(id == undefined || id == "") return "";
        var boot:Object = org.flashNight.arki.map.MapDomainBridge.getBootstrap();
        if(boot != undefined && boot.locationByHotspot != undefined){
            var mapped:Object = boot.locationByHotspot[id];
            if(typeof mapped == "string" && String(mapped) != "") return String(mapped);
        }
        return String(id);
    }

    private static function resolveCurrentLocationFallback(hotspotId:String):String{
        if(hotspotId != undefined && String(hotspotId) != "") return resolveHotspotToLocationId(String(hotspotId));
        var projection:Object = org.flashNight.arki.map.MapDomainBridge.getProjection();
        if(projection != undefined){
            if(typeof projection.currentLocationId == "string" && projection.currentLocationId != ""){
                return resolveHotspotToLocationId(projection.currentLocationId);
            }
            if(projection.snapshot != undefined && typeof projection.snapshot.currentHotspotId == "string"
                    && projection.snapshot.currentHotspotId != ""){
                return resolveHotspotToLocationId(projection.snapshot.currentHotspotId);
            }
        }
        var boot:Object = org.flashNight.arki.map.MapDomainBridge.getBootstrap();
        if(boot == undefined || boot.locationByFrame == undefined) return "";
        var byFrame:Object = boot.locationByFrame;
        var scene:Object = org.flashNight.arki.map.MapFactsSampler.scene();
        if(scene == undefined || scene.inCombat === true) return "";
        var flagLoc:Object = byFrame[String(scene.stageFlag || "")];
        if(typeof flagLoc == "string" && String(flagLoc) != "") return String(flagLoc);
        var label:String = String(scene.frameLabel || "");
        var candidates:Array = [label, String(scene.entrance || ""), String(scene.mapFrame || "")];
        for(var i:Number = 0; i < candidates.length; i++){
            var frameName:String = candidates[i];
            if(frameName == "") continue;
            var locId:Object = byFrame[frameName];
            if(typeof locId != "string" || String(locId) == "") continue;
            var isOutdoorFrame:Boolean = frameName.indexOf("地图-") == 0;
            if(label == "基地地图" && isOutdoorFrame) continue;
            if(label == "外部地图" && !isOutdoorFrame) continue;
            return String(locId);
        }
        return "";
    }

    private static function legacyTaskMatches(taskData:Object, role:String, npcName:String, hotspotId:String):Boolean{
        if(taskData[role + "_endpoint"] != undefined) return false;
        var targetNpc:String = taskData[role + "_npc"] == undefined ? "" : String(taskData[role + "_npc"]);
        if(targetNpc == "" || targetNpc != String(npcName)) return false;
        var targetHotspot:String = taskData[role + "_npc_hotspot"] == undefined ? "" : String(taskData[role + "_npc_hotspot"]);
        if(targetHotspot == "") return true;
        var currentLocation:String = resolveCurrentLocationFallback(hotspotId);
        if(currentLocation == "") return false;
        return resolveHotspotToLocationId(targetHotspot) == currentLocation;
    }

    private static function legacyTaskIdsForNpc(npcName:String, role:String, hotspotId:String):Array{
        var matched:Array = [];
        if(tasks == undefined) return matched;
        var seen:Object = {};
        for(var k:String in tasks){
            var td:Object = tasks[k];
            if(td == undefined || td.id == undefined) continue;
            var idStr:String = String(td.id);
            if(seen["$" + idStr] === true) continue;
            seen["$" + idStr] = true;
            if(legacyTaskMatches(td, role, npcName, hotspotId)) matched.push(td);
        }
        InsertionSort.sort(matched, function(a:Object, b:Object):Number {
            var pa:Number = isNaN(a.priority) ? 0 : Number(a.priority);
            var pb:Number = isNaN(b.priority) ? 0 : Number(b.priority);
            if(pa != pb) return pb - pa;
            return Number(a._loadOrder) - Number(b._loadOrder);
        });
        var out:Array = [];
        for(var i:Number = 0; i < matched.length; i++) out.push(matched[i].id);
        return out;
    }

    // 投影尚未安装（未连宿主、任务热重载提交窗口）时返回 undefined，调用方按本地旧任务回退。
    private static function npcTaskIds(npcName:String, role:String):Array{
        var projection:Object = org.flashNight.arki.map.MapDomainBridge.getProjection();
        if(projection == undefined || projection.npcTasks == undefined) return undefined;
        var entry:Object = projection.npcTasks["$" + npcName];
        return entry == undefined ? undefined : entry[role];
    }

    private static function autoAcceptPair(taskId:String):Object{
        var projection:Object = org.flashNight.arki.map.MapDomainBridge.getProjection();
        if(projection == undefined || projection.autoAccept == undefined) return undefined;
        return projection.autoAccept[taskId];
    }

    public static function canAutoAcceptNextAtFinishNpc(finishedTaskData:Object, nextTaskData:Object):Boolean{
        var pair:Object = autoAcceptPair(String(finishedTaskData.id));
        return pair != undefined && pair.allowed === true && String(pair.nextTaskId) == String(nextTaskData.id);
    }

    /** 奖励提交后再取事实；class 闭包不依附被卸载的 asLoader 帧。 */
    public static function requestAutoAcceptAfterFinish(finishedTaskId:String):Void{
        var owner:Object = _root.存档系统;
        var slot:String = _root.savePath;
        var epoch:Number = org.flashNight.arki.map.MapDomainBridge.getSceneEpoch();
        var gen:Number = _autoAcceptGen;
        var settled:Boolean = false;
        var finish:Function = function():Void {
            if (settled) return;
            settled = true;
            if (gen === _autoAcceptGen && _autoAcceptInFlight > 0) _autoAcceptInFlight--;
        };
        _autoAcceptInFlight++;
        try {
            org.flashNight.arki.map.MapDomainBridge.invalidate();
            org.flashNight.arki.map.MapDomainBridge.snapshot(function(ok:Boolean, error:String):Void {
                try {
                    if (!ok || gen !== _autoAcceptGen || epoch != org.flashNight.arki.map.MapDomainBridge.getSceneEpoch()
                            || owner !== _root.存档系统 || slot !== _root.savePath
                            || !org.flashNight.arki.map.MapDomainBridge.isCurrent()) return;
                    var pair:Object = autoAcceptPair(finishedTaskId);
                    if (pair == undefined || pair.allowed !== true || pair.nextTaskId == undefined) return;
                    var nextId:String = String(pair.nextTaskId);
                    if (org.flashNight.arki.task.TaskUtil.canAutoAcceptNextAtFinishNpc(
                            org.flashNight.arki.task.TaskUtil.getRawTaskData(finishedTaskId),
                            org.flashNight.arki.task.TaskUtil.getRawTaskData(nextId)) && _root.taskAvailable(nextId) === true) {
                        // 付款快照早于异步接取。GetTask 成功没有返回值，只为本次实际追加的任务补存。
                        var active:Array = _root.tasks_to_do;
                        var before:Number = active.length;
                        if (!org.flashNight.neur.Server.SaveManager.markDirtyForOwner(owner)) return;
                        _root.GetTask(nextId);
                        if (active !== _root.tasks_to_do || active.length != before + 1
                                || String(active[before].id) != nextId || owner == undefined
                                || owner !== _root.存档系统 || slot !== _root.savePath) return;

                        // 奖励已提交。未知写、拒绝或异常均保留脏标记，交给后续正常存档，绝不重放交付。
                        org.flashNight.neur.Server.SaveManager.getInstance().requestSave("task.auto_accept", true);
                    }
                } finally {
                    finish();
                }
            }, [finishedTaskId]);
        } catch (autoAcceptError) {
            finish();
        }
    }

    public static function getTaskText(str:String):String{
        if (str.charAt(0) == "$") return task_texts[str];
        return str;
    }

    public static function ParseTaskData(rawTaskData, rawTextData):Void{
        //先配置任务文本数据
        task_texts = rawTextData;
        //新建任务数据字典
        tasks = new Object();
        task_chains = new Object();
        task_in_chains_by_sequence = new Object();
        for(var i = 0; i < rawTaskData.length; i++){
            var taskData = rawTaskData[i];
            taskData._loadOrder = i;
            taskData.priority = Number(taskData.priority);
            if(isNaN(taskData.priority)) taskData.priority = 0;
            // 分解chain
            // 增量热重载会拿已解析过的缓存文档再走一遍，chain 此时已是数组。
            if(typeof taskData.chain == "string") taskData.chain = taskData.chain.split("#");
            var chainName = taskData.chain[0];
            if(taskData.chain[1]){
                taskData.chain[1] = Number(taskData.chain[1]);
                // 检查对应字典/数组是否存在
                if (task_chains[chainName] == null) task_chains[chainName] = new Object();
                if (task_in_chains_by_sequence[chainName] == null) task_in_chains_by_sequence[chainName] = new Array();
                task_chains[taskData.chain[0]][taskData.chain[1]] = taskData.id;
                task_in_chains_by_sequence[taskData.chain[0]].push(taskData.chain[1]);
            }
            // 以id和任务名分别作为键，将任务数据存入tasks
            tasks[taskData.id] = taskData;
            var title = typeof task_texts[taskData.title] == "string" ? task_texts[taskData.title] : taskData.title;
            tasks[title] = taskData;
        }
    }

    public static function checkItemRequirements(taskData):Boolean{
        //目前逻辑为提交物品与持有物品不可兼容，优先判定提交物品
        if(taskData.finish_submit_items.length > 0 && !containTaskItems(taskData.finish_submit_items)){
            return false;
        }else if(taskData.finish_contain_items.length > 0 && !containTaskItems(taskData.finish_contain_items)){
            return false;
        }
        return true;
    }

    public static function checkSpecialRequirements(taskData):Boolean{
        var args = taskData.special_requirements;
        if(args.length > 0){
            return specialRequirements[args[0]].check(args);
        }
        return true;
    }

    public static function containTaskItems(items:Array):Boolean{
        if(items == null) return true;
        var itemArray = ItemUtil.getRequirementFromTask(items);
        return ItemUtil.contain(itemArray) != null;
    }

    // ═══════════════════════════════════════════════════════════
    // conditions — 与成就共享的判定条件（可选字段，设计 docs/任务成就-判定层共享-设计-2026-06-11.md §3）
    //   形状：taskData.conditions = [{type, params, target, label, sinceAccept?}]
    //   读数走共享 ObjectiveEvaluator.rawOf；sinceAccept=true 扣接取时基线
    //   taskEntry.requirements.condBase[i]（AddTask 拍快照，窗口语义；老档无 condBase → 终身语义降级）。
    //   生命周期/奖励链不在此层：本层纯谓词，taskCompleteCheck 合取调用。
    // ═══════════════════════════════════════════════════════════
    public static function checkConditions(taskData:Object, taskEntry:Object):Boolean{
        var conds:Array = taskData.conditions;
        if(conds == undefined || conds.length == undefined || conds.length == 0) return true;
        for(var i:Number = 0; i < conds.length; i++){
            if(conditionCur(conds[i], taskEntry, i) < conditionTarget(conds[i])) return false;
        }
        return true;
    }

    // 面板进度行（与成就 progressOf 同口径：cur 封顶 target，永不返 null/NaN）
    public static function conditionsProgress(taskData:Object, taskEntry:Object):Array{
        var out:Array = [];
        var conds:Array = taskData.conditions;
        if(conds == undefined || conds.length == undefined) return out;
        for(var i:Number = 0; i < conds.length; i++){
            var target:Number = conditionTarget(conds[i]);
            var cur:Number = conditionCur(conds[i], taskEntry, i);
            if(cur > target) cur = target;
            out.push({
                label: (conds[i].label != undefined) ? String(conds[i].label) : String(conds[i].type),
                cur: cur,
                target: target
            });
        }
        return out;
    }

    // 任一进行中任务带 conditions（A2：scanTick 借心跳刷新任务红点的门控，零任务时零成本）
    public static function anyActiveConditions():Boolean{
        var arr:Array = _root.tasks_to_do;
        if(arr == undefined) return false;
        for(var i:Number = 0; i < arr.length; i++){
            if(arr[i] == undefined) continue;
            var td:Object = tasks[arr[i].id];
            if(td != undefined && td.conditions != undefined && td.conditions.length > 0) return true;
        }
        return false;
    }

    private static function conditionTarget(cond:Object):Number{
        var t:Number = Number(cond.target);
        return (isNaN(t) || t < 1) ? 1 : t;
    }

    private static function conditionCur(cond:Object, taskEntry:Object, idx:Number):Number{
        var cur:Number = org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf(cond.type, cond.params);
        if(cond.sinceAccept == true && taskEntry != undefined && taskEntry.requirements != undefined
                && taskEntry.requirements.condBase != undefined){
            var base:Number = Number(taskEntry.requirements.condBase[idx]);
            if(!isNaN(base)) cur = Math.max(0, cur - base);
        }
        if(isNaN(cur) || cur < 0) cur = 0;
        return cur;
    }

    /**
     * 获取指定进度的引导数据
     * @param progress 主线任务进度
     * @return Object 引导数据对象，包含 title 和 description，如果不存在则返回 null
     */
    public static function getProgressGuide(progress:Number):Object {
        if(progress_guides == null) return null;
        return progress_guides[progress];
    }

    /**
     * 解析引导数据并存储
     * @param rawGuideData 原始引导数据
     */
    public static function ParseGuideData(rawGuideData):Void {
        progress_guides = new Object();
        if(rawGuideData == null || rawGuideData.guides == null) {
            trace("TaskUtil: 引导数据为空或格式不正确");
            return;
        }
        var guides = rawGuideData.guides;
        for(var i = 0; i < guides.length; i++){
            var guide = guides[i];
            progress_guides[guide.progress] = guide;
        }
        trace("TaskUtil: 成功加载 " + guides.length + " 条进度引导数据");
    }
}
