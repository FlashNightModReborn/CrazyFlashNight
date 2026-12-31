


 //从磁盘重新读取 data/task 与 data/task/text，并写回 TaskUtil。可选 onSuccess / onError。若正在执行中会忽略新的请求（避免重复点击叠加载）。
 //changedFiles 给出宿主判定变化的文件清单时只重读这些文件；缺省即整目录重载（ExternalInterface 入口保持不变）。
 //silent=true 供 Agent 槽位对齐等后台链路使用：不弹加载完成/失败提示，只留 trace。
_root.重新加载任务数据 = function(onSuccess:Function, onError:Function, changedFiles:Array, silent:Boolean):Void {
    if (_root._taskReloadBusy == true) {
        _root.发布消息("重新加载任务数据：已在执行中，跳过");
        return;
    }
    _root._taskReloadBusy = true;

    var taskDone:Boolean = false;
    var textDone:Boolean = false;
    var taskData:Object = null;
    var textData:Object = null;
    var failed:Boolean = false;

    function doneBusy():Void {
        _root._taskReloadBusy = false;
    }

    function tryFinish():Void {
        if (failed) {
            return;
        }
        if (!taskDone || !textDone) {
            return;
        }
        TaskUtil.ParseTaskData(taskData, textData);
        _root.检查任务数据完整性();
        if (silent == true) {
            trace("任务数据已重新加载（静默）");
        } else {
            _root.发布消息("任务数据已重新加载");
        }
        doneBusy();
        if (onSuccess != undefined) {
            onSuccess();
        }
    }

    function fail():Void {
        if (failed) {
            return;
        }
        failed = true;
        trace("重新加载任务数据失败");
        if (silent != true) {
            _root.发布消息("任务数据重新加载失败");
        }
        doneBusy();
        if (onError != undefined) {
            onError();
        }
    }

    function onTaskData(data:Object):Void {
        taskData = data;
        taskDone = true;
        tryFinish();
    }

    function onTextData(data:Object):Void {
        textData = data;
        textDone = true;
        tryFinish();
    }

    if (changedFiles instanceof Array) {
        TaskDataLoader.getInstance().reloadFiles(changedFiles, onTaskData, fail);
        TaskTextLoader.getInstance().reloadFiles(changedFiles, onTextData, fail);
    } else {
        TaskDataLoader.getInstance().reload(onTaskData, fail);
        TaskTextLoader.getInstance().reload(onTextData, fail);
    }
};

// 任务前插话临时新增奖励：Host 写完按存档覆盖层后经 gameCommand 通知本侧重读该覆盖层。
// 只传变化文件清单，reloadFiles 由 TaskOverlayLoader.isOverlayPath 判定并重应用覆盖层，
// tryFinish 会重新 ParseTaskData，于是 TaskRewardCommit 结算读到含新增奖励的同一份数据。
if (_root.gameCommands == undefined) _root.gameCommands = {};
_root.gameCommands["taskRewardOverrideChanged"] = function(params:Object):Void {
    var files:Array = null;
    if (params != null && params.changedFiles instanceof Array) files = params.changedFiles;
    _root.重新加载任务数据(null, null, files, true);
};

// ExternalInterface：若宿主（浏览器/部分壳）对 SWF 暴露了 JS 桥，外部可 call("reloadTaskData") 触发重新加载；独立播放器常不可用。
if (flash.external.ExternalInterface.available) {
    flash.external.ExternalInterface.addCallback("reloadTaskData", _root, _root.重新加载任务数据);
}

// LoadPCTasks / SavePCTasks 空壳定义在 通信_lsy_原版存档系统.as 的 shim 层

// 修复历史「引用错位」存档损坏。
// 正常存档中 task_chains_progress 的键应为任务链名(主线/大学/委托…);
// 此前启动器 SOL 解析器的引用错位 bug 会把旧 tasks_finished 的内容(任务ID键)
// 整体挤进 task_chains_progress,而 tasks_finished 自身被换成残片 —— 表现为
// 做过的支线任务在 NPC 处全部重新可接。此函数把错位的已完成记录抢救回
// tasks_finished,并按任务链定义重建 task_chains_progress 的链名进度。
// 健康存档不含任务ID键 → 探测阶段即返回,不改动任何数据(对健康存档零影响)。
_root.修复错位的任务存档 = function():Void {
    var tcp = _root.task_chains_progress;
    if (tcp == null || _root.tasks_finished == null)
        return;

    // 1. 探测错位指纹:task_chains_progress 中出现「合法任务ID」键
    var 错位键:Array = [];
    for (var k in tcp) {
        var raw = TaskUtil.getRawTaskData(k);
        if (raw != undefined && String(raw.id) == String(k)) {
            错位键.push(k);
        }
    }
    if (错位键.length == 0)
        return; // 健康存档,直接返回,零改动

    // 2. 把错位键的已完成记录抢救回 tasks_finished,并从 task_chains_progress 清除
    var 抢救数:Number = 0;
    for (var i = 0; i < 错位键.length; i++) {
        var key = 错位键[i];
        var v:Number = Number(tcp[key]);
        if (isNaN(v) || v < 1)
            v = 1;
        if (isNaN(_root.tasks_finished[key]) || _root.tasks_finished[key] < v) {
            _root.tasks_finished[key] = v;
            抢救数++;
        }
        delete tcp[key];
    }

    // 3. 从 tasks_finished 反向重建各任务链的链名进度(只升不降;无序号链如「委托」
    //    不在 task_chains 中,自然跳过,与正常存档一致)
    for (var chainName in TaskUtil.task_chains) {
        var chainObj = TaskUtil.task_chains[chainName];
        var seqArr:Array = TaskUtil.task_in_chains_by_sequence[chainName];
        var maxDone:Number = 0;
        for (var j = 0; j < seqArr.length; j++) {
            var seq = seqArr[j];
            if (_root.tasks_finished[chainObj[seq]] > 0 && seq > maxDone) {
                maxDone = seq;
            }
        }
        if (isNaN(tcp[chainName]) || tcp[chainName] < maxDone) {
            tcp[chainName] = maxDone;
        }
    }

    // 4. 标脏,确保修复结果会在下次存盘时落地
    if (_root.存档系统 != undefined)
        org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
    if (_root.服务器 != undefined)
        _root.服务器.发布服务器消息("[任务存档修复] 引用错位:抢救已完成任务 " + 抢救数 + " 项,清理错位键 " + 错位键.length + " 个");
    trace("[任务存档修复] 抢救 " + 抢救数 + " / 清理 " + 错位键.length);
};

// 任务条件引用 infraLevel 时，自动将对应基建项目纳入已发现列表：
// 接取新任务走 _root.基建系统.发现项目（带提示，AddTask 已标脏）；
// 读档完整性检查走静默补齐（不弹提示、不额外改 dirtyMark，兼容已接任务旧档）。
_root.同步任务基建发现 = function(taskData:Object, silent:Boolean):Void {
    if (taskData == null || !(taskData.conditions instanceof Array) || taskData.conditions.length == 0) {
        return;
    }
    var infraSys:Object = _root.基建系统;
    if (infraSys == undefined || infraSys.dict == undefined || infraSys.infrastructure == undefined) {
        return;
    }
    for (var ci:Number = 0; ci < taskData.conditions.length; ci++) {
        var cond:Object = taskData.conditions[ci];
        if (cond != null && cond.type == "infraLevel" && cond.params != undefined && cond.params.name != undefined) {
            var infraKey:String = String(cond.params.name);
            if (infraKey.length > 0 && infraSys.dict[infraKey] != null && infraSys.infrastructure[infraKey] == null) {
                if (silent === true) {
                    infraSys.infrastructure[infraKey] = 0;
                } else if (typeof infraSys.发现项目 == "function") {
                    infraSys.发现项目(infraKey);
                } else {
                    infraSys.infrastructure[infraKey] = 0;
                }
            }
        }
    }
};

_root.检查任务数据完整性 = function() {
    //先检查任务数据是否加载完毕
    if (TaskUtil.tasks == null)
        return;
    //修复历史引用错位损坏(健康存档零影响)
    _root.修复错位的任务存档();
    //检查并删除undefined任务
    for (var index in _root.tasks_to_do) {
        if (TaskUtil.getTaskData(_root.tasks_to_do[index].id).title == null) {
            _root.DeleteTask(index);
        }
    }
    // 兼容已接取含 infraLevel 条件任务的既有存档：静默补齐对应基建发现态
    if (_root.tasks_to_do instanceof Array) {
        for (var ti:Number = 0; ti < _root.tasks_to_do.length; ti++) {
            var activeEntry:Object = _root.tasks_to_do[ti];
            if (activeEntry != null) {
                var activeData:Object = TaskUtil.getTaskData(activeEntry.id);
                // 旧档缺失的关卡列表会被归一为 []，不能因此推断已经通关。
                // 只在任务表能唯一还原目标时修复。明确保存的空列表仍代表完成。
                if (activeEntry.admissionStageObjectivesUnknown === true && activeEntry.requirements != null) {
                    var goals = activeData.finish_requirements;
                    if (goals instanceof Array && goals.length == 1 && typeof goals[0] == "string") {
                        var parts:Array = goals[0].split("#");
                        if (parts.length == 2 && parts[0] != "" && parts[1] != ""
                                && org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统)) {
                            activeEntry.requirements.stages = [{name:parts[0], difficulty:parts[1]}];
                            delete activeEntry.admissionStageObjectivesUnknown;
                        }
                    }
                }
                _root.同步任务基建发现(activeData, true);
            }
        }
    }
    //检查主线任务链是否完整
    var 主线进度 = _root.task_chains_progress.主线;
    var chainArr = TaskUtil.task_in_chains_by_sequence.主线;
    var chainObj = TaskUtil.task_chains.主线;
    if (主线进度 > chainArr.length)
        主线进度 = chainArr.length;
    for (var i = 0; i < 主线进度; i++) {
        var taskID = chainObj[chainArr[i]];
        if (_root.tasks_finished[taskID] <= 0) {
            _root.tasks_finished[taskID] = 1;
        }
    }
    for (var i = 主线进度; i < chainArr.length; i++) {
        var taskID = chainObj[chainArr[i]];
        if (_root.tasks_finished[taskID] > 0) {
            _root.tasks_finished[taskID] = undefined;
        }
    }
}

_root.NPCTaskCheck = function(npcname) {
    var npcHotspot:String = org.flashNight.arki.map.MapHotspotResolver.resolveCurrentFromSources();
    for (var index in _root.tasks_to_do) {
        var activeTaskData:Object = TaskUtil.getTaskData(_root.tasks_to_do[index].id);
        if (TaskUtil.taskNpcMatches(activeTaskData, "finish", npcname, npcHotspot) && _root.taskCompleteCheck(index)) {
            return {result: "完成任务", id: index};
        }
    }
    var npcTaskIds:Array = TaskUtil.getTasksForNpc(npcname, npcHotspot);
    for (var i = 0; i < npcTaskIds.length; i++) {
        if (_root.taskAvailable(npcTaskIds[i])) {
            for (var j = 0; j < _root.tasks_to_do.length; j++) {
                if (_root.tasks_to_do[j].id == npcTaskIds[i]) {
                    return {result: "路过"};
                }
            }
            return {result: "接受任务", id: npcTaskIds[i]};
        }
    }
    return {result: "路过"};
}

_root.GetTask = function(id) {
    for (var i = 0; i < _root.tasks_to_do.length; i++) {
        if (_root.tasks_to_do[i].id == id) {
            _root.发布消息("无法重复接受任务！");
            return false;
        }
    }
    var taskData = TaskUtil.getTaskData(id);
    _root.AddTask(id);
    org.flashNight.arki.map.MapDomainBridge.invalidate();
    _root.SetDialogue(TaskUtil.getTaskText(taskData.get_conversation), undefined, "task_pre", id);
    // 任务通知 → Launcher 刘海屏
    var taskTitle = TaskUtil.getTaskText(taskData.title);
    _root.server.sendSocketMessage("Utask|" + taskTitle);
    if (taskData.announcement.length > 0) {
        //#$#;用于分割多条公告
        var announcement_Arr = taskData.announcement.split("#$#;");
        // 在2秒后逐条发布公告到刘海屏
        _root.帧计时器.添加单次任务(function() {
            for (var i = 0; i < announcement_Arr.length; i++) {
                _root.server.sendSocketMessage("Uannounce|" + announcement_Arr[i]);
            }
        }, 2000);
    }
}

// 原名为taskFinished
_root.taskCompleteCheck = function(index) {
    var entry = _root.tasks_to_do[index];
    if (entry.admissionStageObjectivesUnknown === true) return false;
    var taskData = TaskUtil.getTaskData(entry.id);
    var requirements = entry.requirements;
    if (requirements.stages.length != 0) {
        return false;
    }

    //目前逻辑为提交物品与持有物品不可兼容，优先判定提交物品
    if (!TaskUtil.checkItemRequirements(taskData)) {
        return false;
    }
    //检查特殊需求
    if (!TaskUtil.checkSpecialRequirements(taskData)) {
        return false;
    }
    //检查共享判定条件（conditions 可选字段，与成就共用 ObjectiveEvaluator；无该字段零成本直过）
    if (!TaskUtil.checkConditions(taskData, _root.tasks_to_do[index])) {
        return false;
    }
    return true;
}

_root.taskAvailable = function(index) {
    if (_root.tasks_finished[String(index)] > 0) {
        return false;
    }
    for (var i = 0; i < _root.tasks_to_do.length; i++) {
        if (_root.tasks_to_do[i].id == index) {
            return false;
        }
    }
    var get_requirements = TaskUtil.getTaskData(index).get_requirements;
    for (var i = 0; i < get_requirements.length; i++) {
        if (isNaN(_root.tasks_finished[get_requirements[i]]) || _root.tasks_finished[get_requirements[i]] < 1) {
            return false;
        }
    }
    return true;
}

_root.FinishTask = function(index, expectedInstance) {
    return org.flashNight.arki.task.TaskRewardCommit.finish(Number(index), expectedInstance);
}

_root.FinishStage = function(name, difficulty, deferProjection) {
    // 一次胜利共享已访问集合并用队列遍历，避免互指级联导致无限递归。
    var queue = [{name: name, difficulty: difficulty}];
    var visited = {};
    visited[String(name) + "#" + String(difficulty)] = true;
    var hasTaskUtil = (typeof TaskUtil != "undefined" && TaskUtil != null && TaskUtil.tasks != null);
    var qHead = 0;
    while (qHead < queue.length) {
        var cur = queue[qHead++];
        var curName = cur.name;
        var curDiff = cur.difficulty;
        for (var i in _root.tasks_to_do) {
            var task = _root.tasks_to_do[i];
            var req = task.requirements;
            var stageArr = req.stages;
            var len = stageArr.length;
            var rawTask = hasTaskUtil ? TaskUtil.getRawTaskData(task.id) : null;
            var reqChallenges = (req.challenges instanceof Array && req.challenges.length > 0) ? req.challenges : null;
            var useRawTiers = (rawTask != null && rawTask.challenges instanceof Array && rawTask.challenges.length > 0);
            var hasMulti = (reqChallenges != null) || useRawTiers;
            if (hasMulti) {
                var mainStage = (rawTask != null) ? TaskUtil.getPrimaryStageName(rawTask) : (len > 0 ? stageArr[0].name : "");
                var mainDiff = (rawTask != null) ? TaskUtil.getPrimaryStageDifficulty(rawTask) : (len > 0 ? stageArr[0].difficulty : "");
                var tierList = useRawTiers ? rawTask.challenges : reqChallenges;
                var matchedIdx = -1;
                for (var ti = tierList.length - 1; ti >= 0; ti--) {
                    var tier = tierList[ti];
                    if (tier == null) continue;
                    var tierStage = (typeof tier.stage == "string" && tier.stage != "") ? tier.stage : mainStage;
                    if (tierStage == curName && tier.difficulty == curDiff) {
                        matchedIdx = ti;
                        break;
                    }
                }
                if (matchedIdx >= 0) {
                    if (useRawTiers) {
                        // 按稳定 tier.id 对齐重建进度，保留已完成 id，避免改序后按旧下标误标高档。
                        var aligned = TaskUtil.createChallengeProgress(rawTask);
                        if (aligned != null) {
                            if (reqChallenges != null) {
                                var prevHasId = false;
                                var prevFinishedById = {};
                                for (var pi = 0; pi < reqChallenges.length; pi++) {
                                    var prevEntry = reqChallenges[pi];
                                    if (prevEntry == null) continue;
                                    if (typeof prevEntry.id == "string" && prevEntry.id != "") {
                                        prevHasId = true;
                                        if (prevEntry.finished === true) prevFinishedById[prevEntry.id] = true;
                                    }
                                }
                                for (var ai = 0; ai < aligned.length; ai++) {
                                    if (prevHasId) {
                                        if (prevFinishedById[aligned[ai].id] === true) aligned[ai].finished = true;
                                    } else if (ai < reqChallenges.length && reqChallenges[ai] != null
                                            && reqChallenges[ai].finished === true) {
                                        aligned[ai].finished = true;
                                    }
                                }
                            }
                            reqChallenges = aligned;
                            req.challenges = aligned;
                        }
                    }
                    if (reqChallenges != null) {
                        if (useRawTiers) {
                            var markIds = {};
                            for (var mi = 0; mi <= matchedIdx; mi++) {
                                var mTier = tierList[mi];
                                if (mTier == null) continue;
                                var mId = (typeof mTier.id == "string") ? String(mTier.id) : ("tier_" + mi);
                                markIds[mId] = true;
                            }
                            for (var ci = 0; ci < reqChallenges.length; ci++) {
                                if (reqChallenges[ci] != null && markIds[reqChallenges[ci].id] === true) {
                                    reqChallenges[ci].finished = true;
                                }
                            }
                        } else {
                            for (var ci2 = 0; ci2 <= matchedIdx && ci2 < reqChallenges.length; ci2++) {
                                if (reqChallenges[ci2] != null) reqChallenges[ci2].finished = true;
                            }
                        }
                    }
                    if (req.challenge != null && matchedIdx == tierList.length - 1) {
                        req.challenge.finished = true;
                    }
                    req.stages = [];
                    // 独立 stage XML 档位通关后，顺带通知主关卡低档以便依赖主关卡的外部任务（如预览任务）一并完成
                    if (mainStage != "" && mainStage != curName && mainDiff != "") {
                        var cKey = String(mainStage) + "#" + String(mainDiff);
                        if (visited[cKey] !== true) {
                            visited[cKey] = true;
                            queue.push({name: mainStage, difficulty: mainDiff});
                        }
                    }
                } else if (len == 1 && stageArr[0].name == curName && stageArr[0].difficulty == curDiff) {
                    req.stages = [];
                }
            } else if (req.challenge && len == 1 && stageArr[0].name == curName) {
                if (req.challenge.difficulty == curDiff) {
                    req.challenge.finished = true;
                    req.stages = [];
                } else if (stageArr[0].difficulty == curDiff) {
                    req.stages = [];
                }
            } else {
                for (var j = len - 1; j > -1; j--) {
                    if (stageArr[j].name == curName && stageArr[j].difficulty == curDiff) {
                        req.stages.splice(j, 1);
                    }
                }
            }
        }
        //检测更低难度的任务完成
        var lowerDiff = null;
        switch (curDiff) {
            case "地狱":
                lowerDiff = "修罗";
                break;
            case "修罗":
                lowerDiff = "冒险";
                break;
            case "冒险":
                lowerDiff = "简单";
                break;
            case "简单":
                break;
        }
        if (lowerDiff != null) {
            var lKey = String(curName) + "#" + lowerDiff;
            if (visited[lKey] !== true) {
                visited[lKey] = true;
                queue.push({name: curName, difficulty: lowerDiff});
            }
        }
    }
    // Plan A audit: FinishStage 写 tasks_to_do[i].requirements，必须标脏
    org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
    // 一次关卡胜利会递归完成全部较低难度要求；只在最外层统一重算，
    // 避免逐层广播中间态，并让 Launcher 的“前往交付”无需等待后续心跳。
    if (deferProjection !== true) {
        _root.UpdateTaskProgress();
        try {
            _root.是否达成任务检测();
        } catch (stageTaskProjectionError) {
            trace("[FinishStage] post-commit completion projection failed: "
                + stageTaskProjectionError);
        }
    }
}

_root.AddTask = function(id) {
    for (var i = 0; i < _root.tasks_to_do.length; i++) {
        if (_root.tasks_to_do[i].id == id) {
            _root.发布消息("无法重复接受任务！");
            return false;
        }
    }
    var taskData = TaskUtil.getTaskData(id);
    var finish_requirements = TaskUtil.getTaskData(id).finish_requirements;
    var 关卡要求 = {};
    var stageArr = [];
    var i = 0;
    for (i in finish_requirements) {
        var itemArr = finish_requirements[i].split("#");

        var stage = {};
        stage.name = itemArr[0];
        stage.difficulty = itemArr[1];
        stageArr.push(stage);
    }
    关卡要求.stages = stageArr;
    //记录挑战难度（多档挑战写入 challenges 并镜像最高档到 legacy challenge；单档维持原样）
    var challengeProgress = TaskUtil.createChallengeProgress(taskData);
    if (challengeProgress != null) {
        关卡要求.challenges = challengeProgress;
        var lastChallenge = challengeProgress[challengeProgress.length - 1];
        关卡要求.challenge = {difficulty: lastChallenge.difficulty, finished: false};
    } else if (taskData.challenge.difficulty) {
        关卡要求.challenge = {};
        关卡要求.challenge.difficulty = taskData.challenge.difficulty;
        关卡要求.challenge.finished = false;
    }
    //conditions 基线快照（判定层共享设计 §4）：sinceAccept 条件记录接取时读数（窗口语义，
    //照成就 base.kt 模式）；非 sinceAccept 条目记 0 占位保持下标对齐。condBase 随
    //requirements 进 tasks_to_do 存档透传。
    if (taskData.conditions != undefined && taskData.conditions.length > 0) {
        var condBase = [];
        for (var ci = 0; ci < taskData.conditions.length; ci++) {
            var cond = taskData.conditions[ci];
            condBase.push(cond.sinceAccept == true
                ? org.flashNight.arki.achievement.ObjectiveEvaluator.rawOf(cond.type, cond.params)
                : 0);
        }
        关卡要求.condBase = condBase;
        _root.同步任务基建发现(taskData, false);
    }
    var task = {};
    task.id = id;
    task.requirements = 关卡要求;
    _root.tasks_to_do.push(task);
    // Plan A audit: AddTask 写 tasks_to_do，必须标脏
    org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);

    // === 更新任务奖励缓存（接取任务时记录基础奖励） ===
    if (taskData.rewards && taskData.rewards.length > 0) {
        var questTitle = TaskUtil.getTaskText(taskData.title);
        org.flashNight.arki.item.obtain.ItemObtainIndex.getInstance().updateQuestRewards(
            String(id), questTitle, taskData.rewards
        );
    }
}

_root.DeleteTask = function(index) {
    if (TaskUtil.getTaskData(_root.tasks_to_do[index].id).chain[0] == "主线") {
        _root.发布消息("无法删除主线任务！");
        return false;
    }
    _root.tasks_to_do.splice(index, 1);
    // Plan A audit: DeleteTask 写 tasks_to_do，必须标脏
    org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
    _root.发布消息("删除任务成功！");
    return true;
}

// 任务完成的权威状态写入与 UI 投影分离。资产事务只调用本函数，避免把
// 后勤按钮等可选 UI 回调放进“奖励 + 交付 + 完成任务”的 finality 边界。
_root.提交任务完成状态 = function(id, chain) {
    if (_root.task_chains_progress == undefined) _root.task_chains_progress = {};
    if (_root.tasks_finished == undefined) _root.tasks_finished = {};
    if (!isNaN(chain[1]) && (_root.task_chains_progress[chain[0]] < chain[1] || _root.task_chains_progress[chain[0]] == null)) {
        _root.task_chains_progress[chain[0]] = chain[1];
        _root.tasks_finished[String(id)] = 1;
    } else {
        if (isNaN(_root.tasks_finished[String(id)])) {
            _root.tasks_finished[String(id)] = 1;
        } else {
            _root.tasks_finished[String(id)] += 1;
        }
    }
    org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
    // G2-3④：任务完成即推一次存档投影刷新（best-effort，exe 不在线静默跳过）。
    if (_root.agent != undefined && _root.agent != null
            && typeof _root.agent.推送绑定刷新 == "function") {
        _root.agent.推送绑定刷新();
    }
    // G4-1：Agent 委托（id 200001–300000）完成即推事件给终端，终端据此自动委派对话修改；
    // 区间外的任务由 推送任务完成 内部直接返回。同样 best-effort、不等应答、不弹提示。
    if (_root.agent != undefined && _root.agent != null
            && typeof _root.agent.推送任务完成 == "function") {
        _root.agent.推送任务完成(id);
    }
}

_root.UpdateTaskProgress = function(id) {
    if (id != null) {
        _root.提交任务完成状态(id, TaskUtil.getTaskData(id).chain);
    }
    if (isNaN(_root.task_chains_progress.主线)) {
        _root.task_chains_progress.主线 = 0;
    }
    _root.主线任务进度 = _root.task_chains_progress.主线;
    if (_root.主线任务进度 > 13) {
        _root.后勤战备箱按钮._visible = true;
    }
}


// 检测对应任务是否已完成
_root.isTaskFinished = function(index):Boolean {
    return _root.tasks_finished[String(index)] > 0;
}



_root.计算难度等级 = function(等级描述:String) {
    if (等级描述 === "简单")
        return 1;
    if (等级描述 === "冒险")
        return 1.5;
    if (等级描述 === "修罗")
        return 2;
    if (等级描述 === "地狱")
        return 2.5;
    return 1;
}
_root.获取难度等级 = function(等级:Number) {
    if (等级 == 1)
        return "简单";
    if (等级 == 1.5)
        return "冒险";
    if (等级 == 2)
        return "修罗";
    if (等级 == 2.5)
        return "地狱";
    return "";
}
_root.难度是否达到 = function(等级描述:String):Boolean{
    return _root.难度等级 >= _root.计算难度等级(等级描述);
}

_root.点击npc后检测任务 = function(npc名字, 目标) {
    if (org.flashNight.arki.scene.StageRunSession.isNpcPresentationBlocked()) {
        return "请先处理本轮战利品";
    }
    var npcTaskName:String = String(npc名字);
    if (目标 != undefined && 目标 != null && 目标.任务名 != undefined && 目标.任务名 != null && String(目标.任务名).length > 0) {
        npcTaskName = String(目标.任务名);
    }
    if (!org.flashNight.arki.map.MapDomainBridge.isCurrent()) {
        org.flashNight.arki.map.MapDomainBridge.invalidate();
        if (org.flashNight.arki.map.MapWorldNpcController.isManaged(目标)
                || TaskUtil.requiresCurrentMapProjection(npcTaskName)) {
            _root.发布消息("人物状态正在更新，请稍后再点一次。");
            return "状态更新中";
        }
    }
    if (!org.flashNight.arki.map.MapWorldNpcController.canInteract(目标)) return "人物当前不在场";
    var ret = NPCTaskCheck(npcTaskName);
    switch (ret.result) {
        case "完成任务":
            if (_root.taskCompleteCheck(ret.id) === true) _root.FinishTask(ret.id);
            break;
        case "接受任务":
            if (_root.taskAvailable(ret.id) === true) _root.GetTask(ret.id);
            break;
        case "路过":
            break;
    }
    // if (目标) {
    //     if (_root.NPCTaskCheck(目标.名字).result == "接受任务") {
    //         //目标.文字信息.任务接取提示._visible = 1;
    //         if (目标.文字信息 && !目标.文字信息.任务接取提示) {
    //             目标.文字信息.任务接取提示 = 目标.文字信息.attachMovie("任务接取提示", "任务接取提示", 目标.文字信息.getNextHighestDepth());
    //             目标.文字信息.任务接取提示._x = 32.5;
    //             目标.文字信息.任务接取提示._y = 12.1;
    //         }
    //     } else {
    //         //目标.文字信息.任务接取提示._visible = 0;
    //         if (目标.文字信息 && 目标.文字信息.任务接取提示) {
    //             目标.文字信息.任务接取提示.removeMovieClip();
    //             delete 目标.文字信息.任务接取提示;
    //         }
    //     }
    // }
    return ret.result;
}

_root.是否达成任务检测 = function() {
    org.flashNight.arki.map.MapDomainBridge.invalidate();
    var found:Boolean = false;
    for (var i in _root.tasks_to_do) {
        if (_root.taskCompleteCheck(i)) {
            found = true;
            break;
        }
    }
    // 任务完成状态 + 最佳可交付 hotspot + 当前/返基地后是否可传送 → Launcher 刘海屏
    // tdn 服务普通点击，tdr 服务关卡胜利后的“结算后前往交付”；两者不能混用。
    var tdh:String = "";
    var tdn:String = "0";
    var tdr:String = "0";
    if (found) {
        var state:Object = org.flashNight.arki.map.MapPanelService.resolveDeliverableState();
        tdh = String(state.hotspotId);
        if (state.navigable) tdn = "1";
        if (state.returnNavigable) tdr = "1";
    }
    org.flashNight.arki.render.FrameBroadcaster.pushUiState(
        "td:" + (found ? "1" : "0") + "|tdh:" + tdh
            + "|tdn:" + tdn + "|tdr:" + tdr
    );
    return found;
}

_root.完成任务提示检测 = function() {
    是否达成任务检测();
}


_root.检测并添加初始任务 = function() {
    //如果同时满足 任务栏全空 初始任务未完成 主线进度为0，则获取初始任务
    var 是否获取初始任务 = _root.tasks_to_do.length == 0 && _root.tasks_finished[0] <= 0 && _root.主线任务进度 <= 0;
    if (是否获取初始任务) {
        _root.加载引导界面("引导-地图传送");
        _root.GetTask(0);
    }
}


//获取任务数据
_root.getTaskData = function(index) {
    return TaskUtil.getTaskData(index);
}

//获取任务文本
_root.getTaskText = function(str) {
    return TaskUtil.getTaskText(str);
}


//游戏难度检测
_root.isHardMode = function():Boolean {
    return _root.difficultyMode == 0;
}
_root.isEasyMode = function():Boolean {
    return _root.difficultyMode == 1;
}
_root.isChallengeMode = function():Boolean {
    return _root.difficultyMode == 2;
}
/*
   function ArrInclude(parentArr, arr){
   i = 0;
   while (i < parentArr.length){
   if (parentArr[i] == arr){
   return true;
   }
   i++;
   }
   return false;
   }
 */


_root.tasks_to_do = [];
_root.tasks_finished = {};
_root.task_chains_progress = {};
// _root.task_history = [];
_root.可同时接的任务数 = 10;
_root.主线任务进度 = 0;


//#func:_root.tesktest()



// 特殊任务需求
TaskUtil.specialRequirements = new Object();

TaskUtil.specialRequirements.task = {describe: function(args) {
    return "完成任务【" + TaskUtil.getTaskText(TaskUtil.getTaskData(args[1]).title) + "】";
},
        check: function(args) {
            return _root.isTaskFinished(args[1]);
        }}

TaskUtil.specialRequirements.skill = {describe: function(args) {
    return "技能【" + args[1] + "】达到" + args[2] + "级";
},
        check: function(args) {
            return (_root.根据技能名查找主角技能等级(args[1]) > args[2] - 1);
        }}

TaskUtil.specialRequirements.infrastructure = {describe: function(args) {
    return "基建项目【" + args[1] + "】达到" + args[2] + "级";
},
        check: function(args) {
            return _root.基建系统.检查基建等级(args[1], args[2]);
        }}
