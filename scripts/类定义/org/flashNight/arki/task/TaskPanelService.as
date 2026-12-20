import org.flashNight.arki.stageSelect.StageAdmissionBridge;

/**
 * 文件：org/flashNight/arki/task/TaskPanelService.as
 * 说明：WebView 任务面板的 AS2 端桥。
 *
 * 同步管道（与 PetPanelService / ArenaPanelService 同构）：
 *   Web → C# TaskTask → Flash gameCommands:
 *     taskSnapshot       — 返回玩家当前所有任务概要
 *     taskDetail         — 返回单个任务详细信息
 *     tasksTooltip       — 物品注释（name-keyed，复用 _root.Web物品注释HTML）
 *     taskFinish         — 交付任务（写操作，按 taskId 解析 index，taskCompleteCheck 门控）
 *     taskDelete         — 放弃任务（写操作，按 taskId 解析 index，主线任务拒绝）
 *     taskNavigateFinish — 前往交付（便利增强，复用地图 NPC→hotspot 跳转，回 closePanel）
 *     taskTreeState      — 事件日志/任务树 动态进度小叠加（WS6，只读：链进度+已完成 id 集+进行中 id）
 *     taskReplayDialogue — 剧情对话回放（WS6，按需回传单任务对话文本行供 web 内联展开，不关面板）
 *     taskPanelOpen      — 面板打开通知（当前为空操作）
 *     taskPanelClose     — 面板关闭通知（当前为空操作）
 *
 * 关键不变量：
 *   - 只读命令从 _root.tasks_to_do 和 TaskUtil.tasks 读取，不写入
 *   - 写命令复用游戏权威函数 _root.FinishTask / _root.DeleteTask（不在此重写 splice/标脏逻辑）
 *   - 响应格式：{ task: "task_response", callId: callId, success: true/false, ... }
 *   - callId 必须保持数字型跨异步回包：Host TaskTask 只接受整数 callId，字符串化/丢失
 *     都会被整包丢弃（invalid_backend_call_id）；异步回调一律经工厂闭包固化编号
 *     （CS6 会把普通局部变量放进寄存器，异步回调按变量名读取时会丢失）
 *   - 使用 LiteJSON 序列化（与 PetPanelService 相同）
 *
 * 写操作 index 偏移契约（重要）：
 *   _root.tasks_to_do 在 FinishTask/DeleteTask 后会 splice，导致其后所有 index 偏移。
 *   因此写命令一律按【taskId】（稳定主键，tasks_to_do 内唯一）解析当前 index，
 *   绝不信任 Web 端传来的 index；并在回包里附带刷新后的 tasks 概要，让面板原子重渲。
 *
 * 交付门控（安全要求）：
 *   _root.FinishTask 自身不校验完成度（原版门控在 NPCTaskCheck）。面板交付必须先过
 *   _root.taskCompleteCheck(index)，否则客户端可交付未完成任务骗取奖励。此为服务端硬门控。
 *
 * 远程交付开关（可选玩法增强 finish_remote）：
 *   任务数据新增布尔字段 finish_remote（data/task/*.json，缺省=false）。面板「交付」按钮
 *   只对 finish_remote==true 的任务开放远程直接交付；其余任务保持原版玩法——必须前往
 *   finish_npc 处由 NPCTaskCheck→FinishTask 交付。handleFinish 对非远程任务回 requires_npc
 *   （服务端硬门控，不信客户端）；handleDetail 回 finishRemote 供面板决定按钮态。
 *   NPC 交付路径不经 handleFinish，因此该开关不影响任何原版任务的正常交付。
 *
 * 前往交付（便利增强 taskNavigateFinish）：
 *   非远程任务面板按钮变为「前往交付」——复用地图跳转把玩家直送到 finish_npc 的地图位置
 *   （C# 地图域的任务端点投影与 fresh navigate 准入）。
 *   只负责"前往"，到达后仍由玩家点击 NPC 正常交付。可达性 = 非战斗地图 + 热点已登记 + 所在组解锁；
 *   不可达（或注册/目录未就绪）则按钮禁用、服务端回 not_navigable。handleDetail 回 finishNavigable。
 */
import org.flashNight.arki.task.TaskUtil;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.PlayerAssetTransaction;
import LiteJSON;

class org.flashNight.arki.task.TaskPanelService {
    private static var _json:LiteJSON;
    private static var _inited:Boolean = false;
    private static var _pendingStageResponseContexts:Object = {};
    private static var _committedStageResponseContext:Object = null;
    private static var _preparedStageFailureWire:String = null;

    public static function install():Void {
        if (_inited) return;
        _json = new LiteJSON();
        if (_root.gameCommands == undefined) _root.gameCommands = {};

        _root.gameCommands["taskSnapshot"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleSnapshot(params);
        };
        _root.gameCommands["taskDetail"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDetail(params);
        };
        _root.gameCommands["tasksTooltip"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleTooltip(params);
        };
        _root.gameCommands["taskFinish"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleFinish(params);
        };
        _root.gameCommands["taskDelete"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDelete(params);
        };
        org.flashNight.arki.task.TaskDeliverySelection.install();
        _root.gameCommands["taskNavigateFinish"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleNavigateFinish(params);
        };
        _root.gameCommands["taskTreeState"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleTreeState(params);
        };
        _root.gameCommands["taskReplayDialogue"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleReplayDialogue(params);
        };
        _root.gameCommands["taskPanelOpen"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handlePanelOpen(params);
        };
        _root.gameCommands["taskPanelClose"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handlePanelClose(params);
        };

        // ── 副本任务（委托任务）面板：旧 FLA Symbol 1873(_root.委托任务界面) 的 web 等价 ──
        //   dungeonDetail   — 单副本详情（限制词条键名数组/可负担性/等级门/是否已接，只读）
        //   dungeonBriefing — 委托简报对话（接取前 get_conversation，去防剧透 gate，只读）
        //   dungeonEnter    — 进图（写：服务端硬门控 金钱/等级/K点 → 扣费+AddTask+委托界面进入关卡）
        //   openWebDungeon  — AS2 内部：NPC「获得任务」触发，发 panel_request 打开 web 副本视图（携 taskId）
        _root.gameCommands["dungeonDetail"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDungeonDetail(params);
        };
        _root.gameCommands["dungeonBriefing"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDungeonBriefing(params);
        };
        _root.gameCommands["dungeonEnter"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDungeonEnter(params);
        };
        _root.gameCommands["openWebDungeon"] = function(params) {
            return org.flashNight.arki.task.TaskPanelService.handleOpenWebDungeon(params);
        };

        // ── 前线调度板：聚合剧情任务目录，出击与旧委托扣费/接取链分离 ──
        _root.gameCommands["dispatchBoardSnapshot"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDispatchBoardSnapshot(params);
        };
        _root.gameCommands["dispatchBoardDetail"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDispatchBoardDetail(params);
        };
        _root.gameCommands["dispatchBoardBriefing"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDispatchBoardBriefing(params);
        };
        _root.gameCommands["dispatchBoardEnter"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleDispatchBoardEnter(params);
        };
        _root.gameCommands["openWebDispatchBoard"] = function(params) {
            org.flashNight.arki.task.TaskPanelService.handleOpenWebDispatchBoard(params);
        };

        _root.gameCommands["stageReturnSnapshot"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageReturnSelection.snapshot(params);
        };
        _root.gameCommands["stageReturnConfirm"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageReturnSelection.confirm(params);
        };
        _inited = true;
    }

    // ═══════════════════════════════════════════════════════════
    // buildTaskList — 构造当前任务概要数组（snapshot 与写操作回包共用）
    //   单一口径：snapshot、taskFinish、taskDelete 回包的 tasks 形状完全一致，
    //   Web 端可走同一条渲染路径，写后无需额外往返重拉。
    // ═══════════════════════════════════════════════════════════
    private static function buildTaskList():Array {
        var tasks:Array = [];
        var tasksToDo:Array = _root.tasks_to_do;
        if (tasksToDo == undefined || tasksToDo.length == 0) return tasks;

        for (var i:Number = 0; i < tasksToDo.length; i++) {
            var entry:Object = tasksToDo[i];
            if (entry == undefined) continue;
            var taskId = entry.id;
            var taskData:Object = TaskUtil.tasks[taskId];
            if (taskData == undefined) continue;

            var title:String = TaskUtil.getTaskText(taskData.title);
            var type:String = taskData.chain != undefined && taskData.chain[0] != undefined
                ? String(taskData.chain[0])
                : "";

            // 完成判定必须与游戏内交付门槛一致：关卡 + 提交/持有物品 + 特殊需求。
            // 旧逻辑只看 requirements.stages.length，会对交物/持有/特殊型任务显示假完成图标。
            // 复用权威函数 _root.taskCompleteCheck(index)（定义于 通信_鸡蛋_任务系统.as）。
            var satisfied:Boolean = (_root.taskCompleteCheck(i) == true);

            tasks.push({
                taskId: taskId,
                instanceToken:org.flashNight.arki.task.TaskRewardCommit.instanceToken(entry),
                title: title,
                type: type,
                npcName: org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(String(taskData.id), "get"),
                satisfied: satisfied
            });
        }
        return tasks;
    }

    // index 偏移安全：按 taskId 在当前 tasks_to_do 中解析 index（找不到返回 -1）。
    // tasks_to_do 内 taskId 唯一（GetTask/AddTask 拒绝重复接取），解析无歧义。
    private static function resolveIndexByTaskId(taskId):Number {
        var tasksToDo:Array = _root.tasks_to_do;
        if (tasksToDo == undefined) return -1;
        var key:String = String(taskId);
        for (var i:Number = 0; i < tasksToDo.length; i++) {
            if (tasksToDo[i] != undefined && String(tasksToDo[i].id) == key) return i;
        }
        return -1;
    }

    private static function itemIconName(itemName:String):String {
        var itemData:Object = ItemUtil.getRawItemData(itemName);
        if (itemData != undefined && itemData.icon != undefined && String(itemData.icon) != "") {
            return String(itemData.icon);
        }
        return itemName;
    }

    private static function parseItemStack(raw, kind:String):Object {
        var parts:Array = String(raw).split("#");
        var itemName:String = String(parts[0]);
        var count:Number = parts[1] != undefined ? Number(parts[1]) : 1;
        if (isNaN(count)) count = 1;
        var o:Object = { name: itemName, count: count, icon: itemIconName(itemName) };
        if (kind != undefined && kind != "") o.kind = kind;
        return o;
    }

    private static function parseItemStacks(src:Array, kind:String):Array {
        var out:Array = [];
        if (src == undefined || src.length == undefined) return out;
        for (var i:Number = 0; i < src.length; i++) {
            out.push(parseItemStack(src[i], kind));
        }
        return out;
    }

    // ═══════════════════════════════════════════════════════════
    // handleSnapshot — 返回玩家当前所有任务概要
    // ═══════════════════════════════════════════════════════════
    public static function handleSnapshot(params:Object):Void {
        var callId = params.callId;
        var successResponse:Object = {
            task:"task_response", callId:callId, success:true
        };
        try {
            successResponse.tasks = buildTaskList();
        } catch (snapshotProjectionError) {
            successResponse.refreshDeferred = true;
            trace("[TaskPanelService] snapshot projection failed: "
                + snapshotProjectionError);
        }
        sendResponse(successResponse);
    }

    // ═══════════════════════════════════════════════════════════
    // handleDetail — 返回单个任务详细信息
    // ═══════════════════════════════════════════════════════════
    public static function handleDetail(params:Object):Void {
        var callId:Number = Number(params.callId);
        var index:Number = Number(params.index);
        if (isNaN(index) || index < 0 || index >= _root.tasks_to_do.length || _root.tasks_to_do[index] == undefined) {
            sendResponse({task:"task_response", callId:callId, success:false, error:"invalid_index"}); return;
        }
        var taskId:String = String(_root.tasks_to_do[index].id);
        org.flashNight.arki.map.MapDomainBridge.snapshot(makeDetailCallback(callId, taskId), [taskId]);
    }
    // 请求编号与任务主键由工厂形参固化：局部变量进寄存器后异步回调按名读取会丢失，
    // 且回包 callId 必须保持 Host 可接受的整数型。
    private static function makeDetailCallback(responseCallId:Number, taskId:String):Function {
        return function(ok:Boolean, error:String):Void {
            if (!ok) {
                org.flashNight.arki.task.TaskPanelService.sendResponse({task:"task_response", callId:responseCallId, success:false, error:error}); return;
            }
            org.flashNight.arki.task.TaskPanelService.handleDetailFresh(responseCallId, taskId);
        };
    }
    private static function handleDetailFresh(callId:Number, taskId:String):Void {
        // 等待地图事实时 tasks_to_do 可以变化，必须按 taskId 重新定位，不复用旧 index。
        var index:Number = resolveIndexByTaskId(taskId);
        if (index < 0) {
            sendResponse({task:"task_response", callId:callId, success:false, error:"task_not_found"}); return;
        }
        var entry:Object = _root.tasks_to_do[index];
        var taskData:Object = TaskUtil.tasks[taskId];
        if (taskData == undefined) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "task_data_not_found" });
            return;
        }

        // 解析基本字段
        var title:String = TaskUtil.getTaskText(taskData.title);
        var description:String = TaskUtil.getTaskText(taskData.description);
        var type:String = taskData.chain != undefined && taskData.chain[0] != undefined
            ? String(taskData.chain[0])
            : "";

        // 解析关卡需求 (finish_requirements: ["stageName#difficulty", ...])
        var stageReq:Object = null;
        var finishReqs:Array = taskData.finish_requirements;
        if (finishReqs != undefined && finishReqs.length > 0) {
            var parts:Array = String(finishReqs[0]).split("#");
            stageReq = { name: parts[0], difficulty: parts[1] != undefined ? String(parts[1]) : "" };
        }

        // 解析物品需求 (finish_submit_items / finish_contain_items: ["itemName#quantity", ...])
        var itemReqs:Array = [];
        if (taskData.finish_submit_items != undefined && taskData.finish_submit_items.length > 0) {
            itemReqs = itemReqs.concat(parseItemStacks(taskData.finish_submit_items, "submit"));
        }
        if (taskData.finish_contain_items != undefined && taskData.finish_contain_items.length > 0) {
            itemReqs = itemReqs.concat(parseItemStacks(taskData.finish_contain_items, "contain"));
        }

        var endpoint:Object = org.flashNight.arki.map.MapDomainBridge.endpoint(taskId, "finish");
        var npcName:String = org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(String(taskId), "finish");
        var rewards:Array = parseItemStacks(taskData.rewards, undefined);
        var finishNavigable:Boolean = endpoint.navigable === true;

        var dto:Object = {
            taskId: taskId,
            type: type,
            title: title,
            description: description,
            stageReq: stageReq,
            itemReqs: itemReqs,
            npcName: npcName,
            rewards: rewards,
            // 共享判定条件进度（可选字段 conditions；与成就 progressOf 同口径 {label,cur,target}，
            // cur 为运行态实时读数——必须由 AS2 回，web catalog 只有静态 target）
            conditions: TaskUtil.conditionsProgress(taskData, entry),
            // 运行态完成判定（与 snapshot.satisfied 同口径 taskCompleteCheck）：随详情实时回，
            // 供 web 缓存命中后台复查纠正陈旧 satisfied（conditions 进度可无事件翻转完成态）
            satisfied: (_root.taskCompleteCheck(index) == true),
            // 远程交付开关：仅 finish_remote==true 的任务允许面板直接交付，否则须前往 NPC
            finishRemote: (taskData.finish_remote == true),
            // 前往交付：该任务 finish_npc 当前是否可一键跳转到其地图位置
            finishNavigable: finishNavigable,
            finishNavigationReason: String(endpoint.reason || "")
        };

        sendResponse({ task: "task_response", callId: callId, success: true, taskData: dto });
    }

    // ═══════════════════════════════════════════════════════════
    // handleTooltip — 物品注释（name-keyed，复用 _root.Web物品注释HTML）
    //   与 intelligenceTooltip 同构（商城系统_WebView.as）。
    //   注意：物品类型字段名用 itemType，绝不能用 type——会与 panel_resp 信封
    //   的 type 字段冲突，导致 Web 端 Bridge 按 data.type 路由时丢包。
    // ═══════════════════════════════════════════════════════════
    public static function handleTooltip(params:Object):Void {
        var callId = params.callId;
        var itemName:String = String(params.itemName != undefined ? params.itemName : "");
        var tt:Object = _root.Web物品注释HTML(itemName);
        if (tt == null) {
            sendResponse({ task: "task_response", callId: callId, success: false, itemName: itemName, error: "item_not_found" });
            return;
        }
        // layoutType 推导对齐 kshop/intelligence：消耗品取 use，其余取 type
        var itemType:String = "";
        if (tt.itemData != undefined) {
            itemType = (tt.itemData.type == "消耗品")
                ? String(tt.itemData.use != undefined ? tt.itemData.use : "")
                : String(tt.itemData.type != undefined ? tt.itemData.type : "");
        }
        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            itemName: itemName,
            displayname: tt.displayname,
            descHTML: tt.descHTML,
            introHTML: tt.introHTML,
            iconName: itemIconName(itemName),
            itemType: itemType,
            // COMMON v1 语义文档：纯数据透传（纯文本 title/runs，Host/Web 不得二次解析）
            tooltipInput: tt.tooltipInput
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleFinish — 交付任务（写操作）
    //   按 taskId 解析 index → taskCompleteCheck 硬门控 → _root.FinishTask。
    //   回包附带刷新后的 tasks（splice + 任务链自动接取后已变化）。
    // ═══════════════════════════════════════════════════════════
    public static function handleFinish(params:Object):Void {
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()) {
            sendResponse({task:"task_response", callId:params.callId, success:false, error:"return_selection_read_only"});
            return;
        }
        var callId = params.callId;
        var index:Number = resolveIndexByTaskId(params.taskId);

        if (index < 0) {
            // 任务已不在列表（可能已被其它路径交付/删除）：回失败 + 刷新列表让面板重同步。
            sendResponse({ task: "task_response", callId: callId, success: false, error: "task_not_found", tasks: buildTaskList() });
            return;
        }

        // 远程交付门控（可选功能增强）：面板直接交付仅对显式标记 finish_remote 的任务开放，
        // 其余任务保持原版玩法——必须前往 finish_npc 处由 NPCTaskCheck→FinishTask 交付。
        // 默认（字段缺省）= 不允许远程，等价于还原原版行为。NPC 交付路径不经本函数，不受影响。
        var fTaskData:Object = TaskUtil.tasks[_root.tasks_to_do[index].id];
        if (!(fTaskData != undefined && fTaskData.finish_remote == true)) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "requires_npc", tasks: buildTaskList() });
            return;
        }

        // 服务端硬门控：未满足交付条件绝不交付（FinishTask 自身不校验）。
        if (_root.taskCompleteCheck(index) != true) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "not_satisfied", tasks: buildTaskList() });
            return;
        }

        // 同 ID 的重接任务不是同一交付实例；旧页面必须刷新，不能再次完成新任务。
        if (typeof params.instanceToken != "string"
                || params.instanceToken !== org.flashNight.arki.task.TaskRewardCommit.instanceToken(_root.tasks_to_do[index])) {
            sendResponse({task:"task_response", callId:callId, success:false, error:"stale_task_instance", tasks:buildTaskList()});
            return;
        }
        var ok:Boolean = (_root.FinishTask(index, params.instanceToken) == true);
        if (!ok) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: String(_root._lastTaskFinishError || "task_reward_failed"), tasks: buildTaskList() });
            return;
        }

        // FinishTask 已完成任务/奖励权威提交；刷新列表只是可选投影。投影异常时仍须
        // 闭合成功回包，避免 Web 永久 busy 或玩家把未知结果当失败重放。
        var finishResponse:Object = {
            task:"task_response", callId:callId, success:true
        };
        try {
            finishResponse.tasks = buildTaskList();
        } catch (finishProjectionError) {
            finishResponse.refreshDeferred = true;
            trace("[TaskPanelService] post-commit finish projection failed: "
                + finishProjectionError);
        }
        sendResponse(finishResponse);
    }

    // ═══════════════════════════════════════════════════════════
    // handleDelete — 放弃任务（写操作）
    //   按 taskId 解析 index → 主线任务拒绝 → _root.DeleteTask。回包附带刷新后的 tasks。
    // ═══════════════════════════════════════════════════════════
    public static function handleDelete(params:Object):Void {
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()) {
            sendResponse({task:"task_response", callId:params.callId, success:false, error:"return_selection_read_only"});
            return;
        }
        var callId = params.callId;
        var index:Number = resolveIndexByTaskId(params.taskId);

        if (index < 0) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "task_not_found", tasks: buildTaskList() });
            return;
        }

        // 预判主线：返清晰错误码且不触发 DeleteTask 内的「无法删除主线」游戏内提示。
        var taskData:Object = TaskUtil.tasks[_root.tasks_to_do[index].id];
        if (taskData != undefined && taskData.chain != undefined && String(taskData.chain[0]) == "主线") {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "cannot_delete_main", tasks: buildTaskList() });
            return;
        }

        var ok:Boolean = (_root.DeleteTask(index) == true);
        if (!ok) {
            // 兜底：DeleteTask 仅对主线返 false（上面已预判），此处理论不达；保险起见回失败 + 刷新。
            sendResponse({ task: "task_response", callId: callId, success: false, error: "delete_failed", tasks: buildTaskList() });
            return;
        }

        sendResponse({ task: "task_response", callId: callId, success: true, tasks: buildTaskList() });
    }

    // ═══════════════════════════════════════════════════════════
    // handleNavigateFinish — 前往交付（复用地图跳转，便利性增强）
    //   按 taskId 由 C# 解析当前端点；AS2 在新鲜准入与当前任务复核之后跳转。
    //   成功回 closePanel:true（与地图面板 navigate 同语义，前端关面板让场景淡出跳转）。
    //   实际交付仍由玩家到达后点击 NPC 完成（本功能只负责"前往"，不自动交付）。
    // ═══════════════════════════════════════════════════════════
    public static function handleNavigateFinish(params:Object):Void {
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()) {
            sendResponse({task:"task_response", callId:params.callId, success:false, error:"return_selection_read_only"});
            return;
        }
        var callId:Number = Number(params.callId);
        var taskId:String = String(params.taskId);
        if (resolveIndexByTaskId(taskId) < 0) {
            sendResponse({task:"task_response", callId:callId, success:false, error:"task_not_found", tasks:buildTaskList()}); return;
        }
        org.flashNight.arki.map.MapPanelService.navigateToTask(taskId, makeNavigateFinishCallback(callId), makeNavigateFinishGuard(taskId));
    }
    // 与 makeDetailCallback 同理：编号由工厂形参固化，回包保持整数型。
    private static function makeNavigateFinishCallback(responseCallId:Number):Function {
        return function(ok:Boolean, error:String):Void {
            org.flashNight.arki.task.TaskPanelService.sendResponse({task:"task_response", callId:responseCallId, success:ok, closePanel:ok, error:error});
        };
    }
    // 守卫同样按形参固化 taskId，异步准入复核时重查当前任务列表。
    private static function makeNavigateFinishGuard(taskId:String):Function {
        return function():Boolean {
            return org.flashNight.arki.task.TaskPanelService.resolveIndexByTaskId(taskId) > -1;
        };
    }

    // ═══════════════════════════════════════════════════════════
    // handleTreeState — 事件日志/任务树 的动态进度小叠加（WS6，只读）
    //   静态任务目录由 build 派生的 task-catalog.json 供 web 直读（零 AS2 传输）；
    //   本命令只回【可变存档态】：各链进度 + 已完成 id 集 + 当前进行 id。载荷极小（数字+id），非全表。
    //   web 用 catalog.chains + 本叠加渲染树并标 完成/进行 态。绝不在此回任何静态展示文本。
    // ═══════════════════════════════════════════════════════════
    public static function handleTreeState(params:Object):Void {
        var callId = params.callId;

        // 各链进度（链名→数字，复制 _root.task_chains_progress）
        var progress:Object = {};
        var src:Object = _root.task_chains_progress;
        if (src != undefined) {
            for (var k:String in src) { progress[k] = src[k]; }
        }

        // 已完成 id 集（_root.tasks_finished 中值 >0 的键）
        var finished:Array = [];
        var fin:Object = _root.tasks_finished;
        if (fin != undefined) {
            for (var fk:String in fin) {
                if (Number(fin[fk]) > 0) finished.push(fk);
            }
        }

        // 当前进行的任务 id（tasks_to_do）
        var active:Array = [];
        var todo:Array = _root.tasks_to_do;
        if (todo != undefined) {
            for (var i:Number = 0; i < todo.length; i++) {
                if (todo[i] != undefined) active.push(todo[i].id);
            }
        }

        sendResponse({
            task: "task_response", callId: callId, success: true,
            chainsProgress: progress, finished: finished, active: active
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleReplayDialogue — 剧情对话回放（WS6，轻量内联文本）
    //   按需回传【单条任务】的对话文本行供 web 面板内联展开（不关面板，体验连续）。对话文本仍单权威
    //   留 AS2（catalog 不含对话本体，仅 hasGetConv/hasFinishConv 布尔），点击才按需回传一条任务的对话，
    //   载荷小、懒加载。返回解析后的 {speaker,sub,text} 行（name/title 经 getDialogueSpecialString 解析
    //   $PC/$PC_TITLE 等特殊串，与原版对话框口径一致）。富立绘对话框留待对话框整体迁 web 后替换本文本态。
    //   按 taskId 取任务即可（双键陷阱见审计：副本任务中文 title 键是 stage-select 活路径，勿删；此处用 id）。
    // ═══════════════════════════════════════════════════════════
    public static function handleReplayDialogue(params:Object):Void {
        var callId = params.callId;
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (taskData == undefined) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "task_not_found" });
            return;
        }

        var which:String = (params.which == "finish") ? "finish" : "get";

        // 防剧透硬门控（服务端权威，不依赖前端隐藏按钮——前端可被绕过直发 replayDialogue）：
        //   只回放玩家【已经历】的对话。接取对话=任务进行中(tasks_to_do)或已完成(tasks_finished>0)；
        //   完成对话=仅已完成（未完成不该能读到完成剧情）。否则回 locked，绝不吐对话本体。
        var idStr:String = String(params.taskId);
        var isFinished:Boolean = Number(_root.tasks_finished[idStr]) > 0;
        var isActive:Boolean = false;
        var todo:Array = _root.tasks_to_do;
        if (todo != undefined) {
            for (var ti:Number = 0; ti < todo.length; ti++) {
                if (todo[ti] != undefined && String(todo[ti].id) == idStr) { isActive = true; break; }
            }
        }
        var allowed:Boolean = (which == "finish") ? isFinished : (isActive || isFinished);
        if (!allowed) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "locked" });
            return;
        }

        var convKey = (which == "finish") ? taskData.finish_conversation : taskData.get_conversation;
        var conv = TaskUtil.getTaskText(convKey);
        if (conv == undefined || conv.length == 0) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "no_dialogue" });
            return;
        }

        var hasResolver:Boolean = (typeof _root.getDialogueSpecialString == "function");
        var lines:Array = [];
        for (var i:Number = 0; i < conv.length; i++) {
            var ln:Object = conv[i];
            if (ln == undefined) continue;
            var speaker = hasResolver ? _root.getDialogueSpecialString(ln.name) : ln.name;
            var sub = hasResolver ? _root.getDialogueSpecialString(ln.title) : ln.title;
            var rawChar:String = (ln.char != undefined ? String(ln.char) : "");
            var charParts:Array = rawChar.split("#");
            var rawCharBase:String = (charParts.length > 0 ? String(charParts[0]) : "");
            var expression:String = (charParts.length > 1 && charParts[1] != undefined) ? String(charParts[1]) : "普通";
            var charBase = hasResolver ? _root.getDialogueSpecialString(rawCharBase) : rawCharBase;
            var portraitType:String = (rawCharBase == "$PC_CHAR" || charBase == "玩家" || charBase == "主角模板") ? "hero" : "npc";
            var line:Object = {
                speaker: (speaker != undefined ? String(speaker) : ""),
                sub: (sub != undefined ? String(sub) : ""),
                text: (ln.text != undefined ? String(ln.text) : ""),
                char: rawChar,
                charBase: (charBase != undefined ? String(charBase) : ""),
                expression: expression,
                portraitType: portraitType
            };
            if (ln.target != undefined) line.target = String(ln.target);
            if (ln.imageurl != undefined) line.imageurl = String(ln.imageurl);
            lines.push(line);
        }

        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            which: which,
            lines: lines,
            heroPortrait: buildHeroPortraitState()
        });
    }

    private static function buildHeroPortraitState():Object {
        var hero:Object = undefined;
        if (_root.gameworld != undefined && _root.控制目标 != undefined) {
            hero = _root.gameworld[_root.控制目标];
        }

        var equipment:Object = {};
        var slots:Array = ["头部装备", "上装装备", "下装装备", "手部装备", "脚部装备", "长枪", "手枪", "手枪2", "刀"];
        for (var i:Number = 0; i < slots.length; i++) {
            var slot:String = String(slots[i]);
            var value = (hero != undefined) ? hero[slot] : undefined;
            if (value != undefined && value != "") equipment[slot] = String(value);
        }

        var appearance:Object = {};
        var face = (hero != undefined && hero.脸型 != undefined) ? hero.脸型 : _root.脸型;
        var hair = (hero != undefined && hero.发型 != undefined) ? hero.发型 : _root.发型;
        if (face != undefined && face != "") appearance["脸型"] = String(face);
        if (hair != undefined && hair != "") appearance["发型"] = String(hair);

        var keyMap:Object = {};
        if (hero != undefined && hero.hasDressup === true) {
            var holderFields:Array = ["面具", "身体", "上臂", "左下臂", "右下臂", "左手", "右手", "屁股", "左大腿", "右大腿", "小腿", "脚", "刀", "长枪", "手枪", "手枪2"];
            for (var j:Number = 0; j < holderFields.length; j++) {
                var field:String = String(holderFields[j]);
                var skinKey = hero[field];
                if (skinKey != undefined && skinKey != "") keyMap[field] = String(skinKey);
            }
        }

        var gender = (hero != undefined && hero.性别 != undefined) ? hero.性别 : _root.性别;
        return {
            gender: (gender != undefined && gender != "" ? String(gender) : "男"),
            equipment: equipment,
            appearance: appearance,
            keyMap: keyMap
        };
    }

    // ═══════════════════════════════════════════════════════════
    // handlePanelOpen / handlePanelClose — 面板生命周期通知
    // ═══════════════════════════════════════════════════════════
    public static function handlePanelOpen(params:Object):Void {
        // 当前无需在 AS2 端执行操作，仅确认收到
    }

    private static var _admissionPanelEpoch:Number = 0;

    public static function handlePanelClose(params:Object):Void {
        _admissionPanelEpoch++;
        // 当前无需在 AS2 端执行操作，仅确认收到
    }

    // ═══════════════════════════════════════════════════════════
    // sendResponse — 统一回包
    // ═══════════════════════════════════════════════════════════
    private static function sendResponse(resp:Object):Void {
        // 响应可含任务文本与物品注释等自由文本：统一走 stringifySafe 标准转义出口。
        _root.server.sendSocketMessage(_json.stringifySafe(resp));
    }

    // ═══════════════════════════════════════════════════════════
    // 前线调度板：任务数据用 dispatch_board 标记归属。目录可显示“已可登记”，
    // 但剧情任务只有进入 tasks_to_do 后才能出击，避免公告板绕过 NPC 接取对话。
    // ═══════════════════════════════════════════════════════════
    private static function isDispatchTask(taskData:Object, boardId:String):Boolean {
        if (taskData == undefined || boardId == "") return false;
        var board = taskData.dispatch_board;
        if (typeof board == "string") return String(board) == boardId;
        if (board instanceof Array) {
            for (var i:Number = 0; i < board.length; i++) {
                if (String(board[i]) == boardId) return true;
            }
        }
        return false;
    }

    private static function isDispatchTaskVisible(taskData:Object):Boolean {
        if (taskData == undefined || taskData.id == undefined) return false;
        if (isTaskInTodo(taskData.id)) return true;
        if (isDispatchTaskReplay(taskData)) return true;
        return (typeof _root.taskAvailable == "function" && _root.taskAvailable(taskData.id) == true);
    }

    private static function isTaskFinished(taskId):Boolean {
        return _root.tasks_finished != undefined && Number(_root.tasks_finished[String(taskId)]) > 0;
    }

    private static function isDispatchTaskReplay(taskData:Object):Boolean {
        return taskData != undefined && taskData.dispatch_replayable == true && isTaskFinished(taskData.id);
    }

    private static function dispatchTaskOrder(taskData:Object):Number {
        var order:Number = Number(taskData.dispatch_order);
        return isNaN(order) ? 9999 : order;
    }

    private static function dispatchTaskKind(taskData:Object):String {
        return taskData.dispatch_kind != undefined ? String(taskData.dispatch_kind) : "story";
    }

    public static function handleDispatchBoardSnapshot(params:Object):Void {
        var callId = params.callId;
        var boardId:String = String(params.boardId || "");
        if (boardId == "") {
            sendResponse({task: "task_response", callId: callId, success: false, error: "invalid_board"});
            return;
        }

        var entries:Array = [];
        var seen:Object = {};
        for (var key in TaskUtil.tasks) {
            var taskData:Object = TaskUtil.tasks[key];
            if (!isDispatchTask(taskData, boardId) || taskData.id == undefined) continue;
            var idKey:String = String(taskData.id);
            if (seen[idKey] == true) continue;
            seen[idKey] = true;
            if (!isDispatchTaskVisible(taskData)) continue;

            var active:Boolean = isTaskInTodo(taskData.id);
            var replay:Boolean = isDispatchTaskReplay(taskData);
            entries.push({
                taskId: taskData.id,
                title: String(TaskUtil.getTaskText(taskData.title)),
                stageName: dungeonStageName(taskData),
                order: dispatchTaskOrder(taskData),
                kind: dispatchTaskKind(taskData),
                active: active,
                replay: replay,
                finished: isTaskFinished(taskData.id),
                available: !active && !replay
            });
        }
        org.flashNight.naki.Sort.InsertionSort.sort(entries, function(a:Object, b:Object):Number {
            var orderDiff:Number = Number(a.order) - Number(b.order);
            if (orderDiff != 0) return orderDiff;
            return Number(a.taskId) - Number(b.taskId);
        });
        if (boardId === "first_defense") entries.unshift({taskId:org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID,
            title:"废城独行招募", stageName:"自选合法路线 · 1级新手 → 20级毕业", order:-100,
            kind:"wasteland-recruit", active:true, replay:false, finished:false, available:true});

        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            boardId: boardId,
            entries: entries
        });
    }

    public static function handleDispatchBoardDetail(params:Object):Void {
        var callId = params.callId;
        var boardId:String = String(params.boardId || "");
        if (boardId === "first_defense" && String(params.taskId) === org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID) {
            var recruitBrief:Object = org.flashNight.arki.ui.BookshelfPanelService.wastelandBrief();
            sendResponse({task:"task_response", callId:callId, success:true, detail:{
                taskId:org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID,
                kind:"wasteland-recruit", title:"废城独行招募", stageName:"废城合法路线", stageDifficulty:"动态1—20级",
                stageFound:recruitBrief.ready, description:"操纵随机生成的1级新手，独自沿合法出口组成六段路线。击杀怪物积累经验，补给和装备掉落受当前档位限制；可付费学习并升级小跳、兴奋剂、铁布衫，局前免费配置键位。到达20级后毕业为可雇佣佣兵。路线、成长、装备、技能和续局进度均进入独立存档。",
                npcName:"第一防线任务板", rewards:[], imageurl:"", normalLimits:["DisableCompanion"],
                restrictedLevel:1, recommendedLevel:"1-20", active:true, replay:false, finished:false, available:true,
                canEnter:false, blockReason:"", wasteland:recruitBrief
            }});
            return;
        }
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDispatchTask(taskData, boardId)) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "board_mismatch"});
            return;
        }
        if (!isDispatchTaskVisible(taskData)) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "task_locked"});
            return;
        }

        var active:Boolean = isTaskInTodo(taskData.id);
        var replay:Boolean = isDispatchTaskReplay(taskData);
        var stageName:String = dungeonStageName(taskData);
        var stageInfo:Object = stageName != "" ? _root.StageInfoDict[stageName] : undefined;
        var stageDifficulty:String = dungeonStageDifficulty(taskData);
        var blockReason:String = "";
        if (!active && !replay) blockReason = "任务尚未登记，请先与前治安官确认。";
        else if (stageInfo == undefined) blockReason = "任务关卡数据尚未就绪。";

        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            detail: {
                taskId: taskData.id,
                stageName: stageName,
                stageDifficulty: stageDifficulty,
                stageFound: stageInfo != undefined,
                title: String(TaskUtil.getTaskText(taskData.title)),
                description: String(TaskUtil.getTaskText(taskData.description)),
                npcName: org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(String(taskData.id), "get"),
                rewards: parseItemStacks(taskData.rewards, undefined),
                imageurl: taskData.imageurl != undefined ? String(taskData.imageurl) : "",
                normalLimits: stageInfo != undefined ? limitationArray(stageInfo.Limitation) : [],
                restrictedLevel: taskData.restricted_level > 0 ? Number(taskData.restricted_level) : 1,
                recommendedLevel: taskData.recommended_level != undefined ? String(taskData.recommended_level) : "",
                active: active,
                replay: replay,
                finished: isTaskFinished(taskData.id),
                available: !active && !replay,
                canEnter: (active || replay) && stageInfo != undefined && stageDifficulty != "",
                blockReason: blockReason
            }
        });
    }

    public static function handleDispatchBoardBriefing(params:Object):Void {
        var callId = params.callId;
        var boardId:String = String(params.boardId || "");
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDispatchTask(taskData, boardId)) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "board_mismatch"});
            return;
        }
        if (!isDispatchTaskVisible(taskData)) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "task_locked"});
            return;
        }

        // 调度板只播放可重复的战前简报，禁止回退到一次性接取对白，避免重玩割裂与提前剧透。
        var conv = TaskUtil.getTaskText(taskData.mission_briefing);
        if (conv == undefined || conv.length == 0) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "no_dialogue"});
            return;
        }
        var hasResolver:Boolean = typeof _root.getDialogueSpecialString == "function";
        var lines:Array = [];
        for (var i:Number = 0; i < conv.length; i++) {
            var lineData:Object = conv[i];
            if (lineData == undefined) continue;
            var speaker = hasResolver ? _root.getDialogueSpecialString(lineData.name) : lineData.name;
            var sub = hasResolver ? _root.getDialogueSpecialString(lineData.title) : lineData.title;
            var rawChar:String = lineData.char != undefined ? String(lineData.char) : "";
            var charParts:Array = rawChar.split("#");
            var rawCharBase:String = charParts.length > 0 ? String(charParts[0]) : "";
            var expression:String = charParts.length > 1 ? String(charParts[1]) : "普通";
            var charBase = hasResolver ? _root.getDialogueSpecialString(rawCharBase) : rawCharBase;
            lines.push({
                speaker: speaker != undefined ? String(speaker) : "",
                sub: sub != undefined ? String(sub) : "",
                text: lineData.text != undefined ? String(lineData.text) : "",
                char: rawChar,
                charBase: charBase != undefined ? String(charBase) : "",
                expression: expression,
                portraitType: (rawCharBase == "$PC_CHAR" || charBase == "玩家" || charBase == "主角模板") ? "hero" : "npc"
            });
        }
        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            lines: lines,
            heroPortrait: buildHeroPortraitState()
        });
    }

    public static function handleDispatchBoardEnter(params:Object):Void {
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()) {
            sendResponse({task:"task_response", callId:params.callId, success:false, error:"return_selection_read_only"});
            return;
        }
        var callId = params.callId;
        var boardId:String = String(params.boardId || "");
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDispatchTask(taskData, boardId)) {
            sendResponse({task: "task_response", callId: callId, success: false, error: "board_mismatch"});
            return;
        }
        var replay:Boolean = isDispatchTaskReplay(taskData);

        var stageName:String = dungeonStageName(taskData);
        var stageDifficulty:String = dungeonStageDifficulty(taskData);
        var stageInfo:Object = stageName != "" ? _root.StageInfoDict[stageName] : undefined;
        var resolvedStageName:String = stageInfo != undefined
            ? String(stageInfo.Name || "") : "";
        if (stageName == "" || stageDifficulty == "" || stageInfo == undefined
                || resolvedStageName == "") {
            sendResponse({task: "task_response", callId: callId, success: false, error: "stage_not_found"});
            return;
        }
        var startToken:String =
            org.flashNight.arki.scene.StageRunSession.reserveStageStart(
                "dispatch_board", resolvedStageName, stageDifficulty);
        if (startToken == "") {
            sendResponse({task: "task_response", callId: callId, success: false,
                error: "pending_stage_settlement"});
            return;
        }

        requestTaskEntry("dispatch_board", {taskId:String(taskData.id), board:boardId},
            stageName, resolvedStageName, stageDifficulty, [], startToken,
            {
                callId:callId,
                successResponse:{
                    task:"task_response", callId:callId,
                    success:true, entered:true,
                    taskId:taskData.id,
                    stageName:stageName,
                    difficulty:stageDifficulty,
                    replay:replay
                }
            },
            function():Object {
                var currentTask:Object = TaskUtil.tasks[params.taskId];
                if (!isDispatchTask(currentTask, boardId)) {
                    return {success:false, error:"board_mismatch"};
                }
                var currentStage:Object = _root.StageInfoDict[stageName];
                if (dungeonStageName(currentTask) != stageName
                        || dungeonStageDifficulty(currentTask) != stageDifficulty
                        || currentStage == undefined
                        || String(currentStage.Name || "") != resolvedStageName) {
                    return {success:false, error:"task_state_changed"};
                }
                return {success:true};
            },
            function():Void {
                // 调度板没有额外权威写入；保留显式 commit 槽位，确保所有入口都遵守
                // “commit 成功后才允许淡出”的同一时序。
            },
            function():Void {
                // 无提交，无回滚。
            });
    }

    public static function handleOpenWebDispatchBoard(params:Object):Void {
        if (_root.server == undefined || _root.server.sendSocketMessage == undefined) return;
        var boardId:String = params != undefined && params.boardId != undefined ? String(params.boardId) : "first_defense";
        var skin:String = params != undefined && params.skin != undefined ? String(params.skin) : "first-defense";
        sendResponse({
            task: "panel_request",
            panel: "tasks",
            source: "infrastructure_dispatch_board",
            initData: {view: "dispatch-board", boardId: boardId, skin: skin}
        });
    }

    private static function requestTaskEntry(kind:String, selector:Object, name:String, resolved:String,
            mode:String, limits:Array, id:String, response:Object, gate:Function, commit:Function, rollback:Function):Void {
        var ownerEpoch:Number = _admissionPanelEpoch;
        var guard:Function = function():Boolean {
            return ownerEpoch == _admissionPanelEpoch && !org.flashNight.arki.scene.StageReturnSelection.isOpen()
                && org.flashNight.arki.scene.StageRunSession.matchesStageStartReservation(id,kind,resolved);
        };
        StageAdmissionBridge.request([name],kind,mode,id,"tasks."+response.callId,true,guard,
            function(grant:Object,error:String):Void {
                if (grant == null) {
                    org.flashNight.arki.scene.StageRunSession.cancelStageStart(id);
                    sendResponse({task:"task_response",callId:response.callId,success:false,error:error}); return;
                }
                performTaskStageEnter(name,resolved,mode,limits,id,response,gate,commit,rollback,grant);
            }, selector);
    }

    private static function performTaskStageEnter(stageName:String, resolvedStageName:String,
            difficulty:String, extraLimitations:Array, startToken:String,
            responseContext:Object,
            finalGate:Function, commitBeforeFade:Function,
            rollbackCommit:Function, grant:Object):Void {
        rememberTaskStageResponseContext(startToken, responseContext);
        var settled:Boolean = false;
        var commitCompleted:Boolean = false;
        var failOnce:Function = function(errorCode:String):Void {
            if (settled) return;
            settled = true;
            var uncertain:Boolean = false;
            try { restoreCommittedTaskStageTransitionState(startToken); }
            catch (restoreError) {
                uncertain = true;
                trace("[TaskPanelService] transition restore failed: " + restoreError);
            }
            try {
                var manager:org.flashNight.arki.scene.StageManager =
                    org.flashNight.arki.scene.StageManager.instance;
                if (manager != null) manager.abortPreparedStage(startToken);
            } catch (managerAbortError) {
                uncertain = true;
                trace("[TaskPanelService] prepared stage abort failed: "
                    + managerAbortError);
            }
            try {
                org.flashNight.arki.scene.StageRunSession.cancelStageStart(startToken);
            } catch (reservationCancelError) {
                uncertain = true;
                trace("[TaskPanelService] reservation cancel failed: "
                    + reservationCancelError);
            }
            if (commitCompleted && typeof rollbackCommit == "function") {
                try { rollbackCommit(); }
                catch (rollbackError) {
                    uncertain = true;
                    trace("[TaskPanelService] stage commit rollback failed: "
                        + rollbackError);
                }
                commitCompleted = false;
            }
            if (uncertain) errorCode = "stage_delivery_unknown";
            StageAdmissionBridge.outcome(grant, uncertain ? "unknown" : "failed");
            try {
                if (prepareTaskStageFailureResponse(startToken, errorCode)) {
                    sendPreparedTaskStageFailureResponse();
                } else {
                    trace("[TaskPanelService] missing deferred response context");
                }
            } catch (failureResponseError) {
                trace("[TaskPanelService] failure response failed: "
                    + failureResponseError);
            }
        };
        var stageInfo:Object = _root.StageInfoDict[stageName];
        if (stageInfo == undefined || resolvedStageName == ""
                || String(stageInfo.Name || "") != resolvedStageName
                || typeof _root.载入关卡数据 != "function"
                || typeof _root.计算难度等级 != "function"
                || _root.淡出动画 == undefined
                || typeof _root.淡出动画.淡出跳转帧 != "function") {
            failOnce("stage_transition_unavailable");
            return;
        }
        var resolvedDifficulty:String = difficulty ? difficulty : _root.当前关卡难度;
        var resolvedDifficultyLevel:Number;
        var normalLimits:Array;
        var stageType:String = String(stageInfo.Type || "");
        var stageUrl:String = String(stageInfo.url || "");
        var startFrame = stageInfo.StartFrame;
        var fadeFrame = stageInfo.FadeTransitionFrame;
        var limitLevel = stageInfo.LimitLevel;
        try {
            resolvedDifficultyLevel = _root.计算难度等级(resolvedDifficulty);
            normalLimits = limitationArray(stageInfo.Limitation);
        } catch (preflightError) {
            failOnce("stage_transition_unavailable");
            return;
        }
        if (stageType == "" || stageUrl == "" || fadeFrame == undefined
                || fadeFrame == "") {
            failOnce("stage_transition_unavailable");
            return;
        }
        var needsEntries:Boolean = normalLimits.length > 0
            || (extraLimitations != undefined && extraLimitations.length > 0);
        if ((needsEntries && (_root.限制系统 == undefined
                    || typeof _root.限制系统.openEntries != "function"))
                || (limitLevel && (_root.限制系统 == undefined
                    || typeof _root.限制系统.addLimitLevel != "function"))) {
            failOnce("stage_transition_unavailable");
            return;
        }
        try {
            _root.载入关卡数据(stageType, stageUrl,
                StageAdmissionBridge.afterLoad(grant, function(data:Object):Void {
                    if (settled) return;
                    if (!org.flashNight.arki.scene.StageRunSession
                            .isStageStartReservationValid(startToken)) {
                        failOnce("stage_load_failed");
                        return;
                    }
                    var currentStageInfo:Object = _root.StageInfoDict[stageName];
                    if (currentStageInfo == undefined
                            || String(currentStageInfo.Name || "") != resolvedStageName
                            || String(currentStageInfo.Type || "") != stageType
                            || String(currentStageInfo.url || "") != stageUrl) {
                        failOnce("stage_state_changed");
                        return;
                    }
                    var gateResult:Object;
                    try {
                        gateResult = typeof finalGate == "function"
                            ? finalGate() : {success:true};
                    } catch (gateError) {
                        gateResult = {success:false, error:"stage_state_changed"};
                    }
                    if (gateResult == null || gateResult.success !== true) {
                        failOnce(gateResult != null && gateResult.error != undefined
                            ? String(gateResult.error) : "stage_state_changed");
                        return;
                    }
                    if (!StageAdmissionBridge.seal(grant)) { failOnce("task_state_changed"); return; }
                    try {
                        // 资产/任务等权威提交必须先于任何场景可见副作用。提交抛错时
                        // reservation 仍可 exact-cancel，且绝不淡出。
                        if (!promoteTaskStageResponseContext(startToken)) {
                            throw new Error("missing deferred response context");
                        }
                        if (typeof commitBeforeFade == "function") commitBeforeFade();
                        commitCompleted = true;
                        _root.当前通关的关卡 = "";
                        _root.当前关卡难度 = resolvedDifficulty;
                        _root.难度等级 = resolvedDifficultyLevel;
                        _root.当前关卡名 = resolvedStageName;
                        _root.场景进入位置名 = "出生地";
                        _root.关卡类型 = stageType;
                        if (startFrame) _root.关卡地图帧值 = startFrame;

                        if (normalLimits.length > 0) _root.限制系统.openEntries(normalLimits);
                        if (limitLevel) _root.限制系统.addLimitLevel(limitLevel);
                        if (extraLimitations != undefined && extraLimitations.length > 0) {
                            _root.限制系统.openEntries(extraLimitations);
                        }
                        if (_root.soundEffectManager != undefined
                                && _root.soundEffectManager.stopBGMForTransition != undefined) {
                            _root.soundEffectManager.stopBGMForTransition();
                        }
                        // _visible 在 headless facade 上是惰性影子字段：
                        // 写入只记录不驱动 NativeDialogueService 会话终结/重启；
                        // 真正的取消由场景转换的 followingEvent=null + 关闭() 完成。
                        if (_root.对话框界面 != undefined) _root.对话框界面._visible = false;
                        if (_root.淡出动画.淡出跳转帧(fadeFrame) !== true) throw new Error("fade_rejected");
                    } catch (transitionError) {
                        trace("[TaskPanelService] stage transition failed: " + transitionError);
                        failOnce("stage_transition_failed");
                        return;
                    }
                    // 只有 commit + transition 全部成功才封口。成功回包属于提交后的
                    // 最佳努力投影：回包异常不得回滚已提交状态或取消有效 token。
                    settled = true;
                    StageAdmissionBridge.outcome(grant,"committed");
                    try {
                        // AS2 的调用帧值会在异步返回/主时间轴切换后失效；
                        // correlation envelope 与预序列化 wire 由类级 exact-token mailbox 持有，
                        // 淡出后从独立静态调用帧一次性发送，不能再把动态对象跨异步调用帧传给 sendResponse。
                        sendCommittedTaskStageResponse();
                    } catch (responseError) {
                        trace("[TaskPanelService] post-commit response failed: "
                            + responseError);
                    }
                }, failOnce),
                function():Void { failOnce("stage_load_failed"); }, startToken);
        } catch (loadStartError) {
            trace("[TaskPanelService] stage load failed: " + loadStartError);
            failOnce("stage_load_failed");
        }
    }

    private static function rememberTaskStageResponseContext(startToken:String,
            responseContext:Object):Void {
        if (_pendingStageResponseContexts == null) _pendingStageResponseContexts = {};
        var currencyProjection:Object = null;
        if (responseContext.currencyProjection != null) {
            currencyProjection = {
                money:Number(responseContext.currencyProjection.money),
                kpoint:Number(responseContext.currencyProjection.kpoint)
            };
        }
        _pendingStageResponseContexts[startToken] = {
            startToken:startToken,
            callId:responseContext.callId,
            successWire:_json.stringifySafe(responseContext.successResponse),
            currencyProjection:currencyProjection
        };
    }

    private static function takePendingTaskStageResponseContext(startToken:String):Object {
        if (_pendingStageResponseContexts == null) return null;
        var record:Object = _pendingStageResponseContexts[startToken];
        if (record == undefined || record == null
                || String(record.startToken || "") != startToken) return null;
        delete _pendingStageResponseContexts[startToken];
        return record;
    }

    private static function promoteTaskStageResponseContext(startToken:String):Boolean {
        if (_committedStageResponseContext != null) return false;
        // 先完成可能抛错的快照，再消费 pending 信封；否则快照异常会同时丢掉 callId，
        // Host 只能等到 timeout。
        var transitionSnapshot:Object;
        try { transitionSnapshot = captureTaskStageTransitionState(); }
        catch (snapshotError) { return false; }
        var record:Object = takePendingTaskStageResponseContext(startToken);
        if (record == null) return false;
        record.transitionSnapshot = transitionSnapshot;
        _committedStageResponseContext = record;
        return true;
    }

    private static function prepareTaskStageFailureResponse(startToken:String,
            errorCode:String):Boolean {
        var record:Object = takePendingTaskStageResponseContext(startToken);
        if (record == null) {
            if (_committedStageResponseContext == null
                    || String(_committedStageResponseContext.startToken || "") != startToken) {
                return false;
            }
            record = _committedStageResponseContext;
            _committedStageResponseContext = null;
        }
        _preparedStageFailureWire = _json.stringifySafe({
            task:"task_response",
            callId:record.callId,
            success:false,
            error:errorCode
        });
        return _preparedStageFailureWire != null
            && _preparedStageFailureWire != ""
            && _preparedStageFailureWire != "undefined";
    }

    private static function sendPreparedTaskStageFailureResponse():Void {
        var wire:String = _preparedStageFailureWire;
        _preparedStageFailureWire = null;
        if (wire == null || wire == "" || wire == "undefined") {
            throw new Error("missing prepared stage failure response");
        }
        _root.server.sendSocketMessage(wire);
    }

    private static function captureTaskStageTransitionState():Object {
        var restriction:Object = _root.限制系统;
        var entriesRef:Object = restriction != undefined && restriction != null
            ? restriction.entries : undefined;
        var dialogue:Object = _root.对话框界面;
        return {
            currentCompletedStage:_root.当前通关的关卡,
            currentDifficulty:_root.当前关卡难度,
            difficultyLevel:_root.难度等级,
            currentStageName:_root.当前关卡名,
            spawnName:_root.场景进入位置名,
            stageType:_root.关卡类型,
            hadMapFrame:_root.关卡地图帧值 != undefined,
            mapFrame:_root.关卡地图帧值,
            restriction:restriction,
            entriesRef:entriesRef,
            entriesSnapshot:cloneTaskStageFlatObject(entriesRef),
            hadLimitLevel:restriction != undefined && restriction != null
                && restriction.limitLevel != undefined,
            limitLevel:restriction != undefined && restriction != null
                ? restriction.limitLevel : undefined,
            dialogue:dialogue,
            // headless 下 facade._visible 是惰性影子：保存/恢复只影响字段值，
            // 不会终结或重启原生对白会话。
            dialogueVisible:dialogue != undefined && dialogue != null
                ? dialogue._visible : undefined
        };
    }

    private static function restoreCommittedTaskStageTransitionState(startToken:String):Void {
        var record:Object = _committedStageResponseContext;
        if (record == null || String(record.startToken || "") != startToken
                || record.transitionSnapshot == null) return;
        var snapshot:Object = record.transitionSnapshot;
        _root.当前通关的关卡 = snapshot.currentCompletedStage;
        _root.当前关卡难度 = snapshot.currentDifficulty;
        _root.难度等级 = snapshot.difficultyLevel;
        _root.当前关卡名 = snapshot.currentStageName;
        _root.场景进入位置名 = snapshot.spawnName;
        _root.关卡类型 = snapshot.stageType;
        if (snapshot.hadMapFrame) _root.关卡地图帧值 = snapshot.mapFrame;
        else delete _root.关卡地图帧值;
        var restriction:Object = snapshot.restriction;
        if (restriction != undefined && restriction != null
                && _root.限制系统 === restriction) {
            if (snapshot.entriesRef != undefined && snapshot.entriesRef != null) {
                restriction.entries = snapshot.entriesRef;
                restoreTaskStageFlatObject(snapshot.entriesRef, snapshot.entriesSnapshot);
            }
            if (snapshot.hadLimitLevel) restriction.limitLevel = snapshot.limitLevel;
            else delete restriction.limitLevel;
        }
        if (snapshot.dialogue != undefined && snapshot.dialogue != null
                && _root.对话框界面 === snapshot.dialogue) {
            snapshot.dialogue._visible = snapshot.dialogueVisible;
        }
        record.transitionSnapshot = null;
    }

    private static function cloneTaskStageFlatObject(source:Object):Object {
        if (source == undefined || source == null) return null;
        var clone:Object = {};
        for (var key:String in source) clone[key] = source[key];
        return clone;
    }

    private static function restoreTaskStageFlatObject(target:Object, snapshot:Object):Void {
        if (target == undefined || target == null) return;
        for (var key:String in target) delete target[key];
        if (snapshot == undefined || snapshot == null) return;
        for (var restoreKey:String in snapshot) target[restoreKey] = snapshot[restoreKey];
    }

    private static function sendCommittedTaskStageResponse():Void {
        var record:Object = _committedStageResponseContext;
        _committedStageResponseContext = null;
        if (record == null || record.successWire == null
                || record.successWire == "" || record.successWire == "undefined") {
            throw new Error("missing committed response context");
        }
        if (record.currencyProjection != null) {
            try {
                org.flashNight.arki.item.PlayerAssetTransaction.recordCurrencyDeltas(
                    Number(record.currencyProjection.money),
                    Number(record.currencyProjection.kpoint),
                    {source:"task_entry", reason:"dungeon_enter", mergeScope:"operation"});
            } catch (projectionError) {
                trace("[TaskPanelService] dungeon currency projection failed: "
                    + projectionError);
            }
            if (typeof _root.获取虚拟币值 == "function") {
                try { _root.获取虚拟币值(); }
                catch (currencyUiError) {
                    trace("[TaskPanelService] dungeon currency UI refresh failed: "
                        + currencyUiError);
                }
            }
        }
        _root.server.sendSocketMessage(String(record.successWire));
    }

    // ═══════════════════════════════════════════════════════════
    // 副本任务（委托任务）面板 —— 旧 FLA Symbol 1873(_root.委托任务界面) 的 web 等价。
    //   入口严格 NPC 领取：NPC「获得任务」→ handleOpenWebDungeon 发 panel_request 带 taskId。
    //   权威数据一律读 TaskUtil.tasks[taskId]（不信 web 传来的金额/限制/难度）。
    // ═══════════════════════════════════════════════════════════

    // 副本任务 = chain "委托"（AS2 TaskUtil.tasks 的 chain 是原始 "委托" 字符串）
    private static function isDungeonTask(taskData:Object):Boolean {
        if (taskData == undefined) return false;
        var chain = taskData.chain;
        if (typeof chain == "string") return String(chain).split("#")[0] == "委托";
        if (chain instanceof Array) return String(chain[0]) == "委托";
        return false;
    }
    private static function dungeonStageName(taskData:Object):String {
        if (taskData == undefined || !(taskData.finish_requirements instanceof Array) || taskData.finish_requirements.length == 0) return "";
        return String(taskData.finish_requirements[0]).split("#")[0];
    }
    private static function dungeonStageDifficulty(taskData:Object):String {
        if (taskData == undefined || !(taskData.finish_requirements instanceof Array) || taskData.finish_requirements.length == 0) return "";
        var parts:Array = String(taskData.finish_requirements[0]).split("#");
        return parts.length > 1 ? String(parts[1]) : "";
    }
    private static function isTaskInTodo(taskId):Boolean {
        var todo:Array = _root.tasks_to_do;
        if (todo == undefined) return false;
        var idStr:String = String(taskId);
        for (var i:Number = 0; i < todo.length; i++) {
            if (todo[i] != undefined && String(todo[i].id) == idStr) return true;
        }
        return false;
    }
    private static function limitationArray(raw):Array {
        if (raw == undefined || raw == "" || typeof _root.配置数据为数组 != "function") return [];
        var arr:Array = _root.配置数据为数组(raw);
        return (arr == undefined || arr == null) ? [] : arr;
    }

    private static function resolveOptionalText(raw):String {
        if (raw == undefined || raw == null || raw === "") return "";
        var text = TaskUtil.getTaskText(String(raw));
        return (text == undefined || text == null) ? "" : String(text);
    }

    // ── dungeonDetail（只读）：单副本详情 + 运行态门控可视化 ──
    public static function handleDungeonDetail(params:Object):Void {
        var callId = params.callId;
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDungeonTask(taskData)) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "not_dungeon_task" });
            return;
        }
        var stageName:String = dungeonStageName(taskData);
        var stageInfo:Object = (stageName != "") ? _root.StageInfoDict[stageName] : undefined;

        var rawTiers:Array = TaskUtil.getChallengeTiers(taskData);
        var usesArray:Boolean = (taskData.challenges instanceof Array && taskData.challenges.length > 0);
        var challenges:Array = [];
        for (var ti:Number = 0; ti < rawTiers.length; ti++) {
            var tier:Object = rawTiers[ti];
            if (tier == undefined || tier == null || typeof tier != "object") continue;
            var tierId:String = (usesArray && typeof tier.id == "string" && tier.id != "")
                ? String(tier.id) : "challenge";
            var tierStage:String = TaskUtil.getChallengeTierStage(taskData, tier);
            var tierStageInfo:Object = (tierStage != "") ? _root.StageInfoDict[tierStage] : undefined;
            challenges.push({
                id: tierId,
                label: resolveOptionalText(tier.label),
                subtitle: resolveOptionalText(tier.subtitle),
                stageName: tierStage,
                stageFound: (tierStageInfo != undefined),
                difficulty: (tier.difficulty != undefined && tier.difficulty != null) ? String(tier.difficulty) : "",
                limits: (tier.limitations instanceof Array) ? tier.limitations : [],
                recommendedLevel: (tier.recommended_level != undefined && tier.recommended_level != null) ? String(tier.recommended_level) : "",
                description: resolveOptionalText(tier.description)
            });
        }
        var hasChallenge:Boolean = (challenges.length > 0);
        var challengeLimits:Array = hasChallenge ? challenges[0].limits : [];

        var deposit:Number = taskData.deposit > 0 ? Number(taskData.deposit) : 0;
        var kDeposit:Number = taskData.Kdeposit > 0 ? Number(taskData.Kdeposit) : 0;
        var restrictedLevel:Number = taskData.restricted_level > 0 ? Number(taskData.restricted_level) : 1;

        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            detail: {
                taskId: taskData.id,
                stageName: stageName,
                stageDifficulty: dungeonStageDifficulty(taskData),
                stageFound: (stageInfo != undefined),
                normalLabel: resolveOptionalText(taskData.normal_label),
                normalSubtitle: resolveOptionalText(taskData.normal_subtitle),
                // 展示字段（让 web 副本视图单次 dungeonDetail 自洽，不依赖静态 catalog）
                title: String(TaskUtil.getTaskText(taskData.title)),
                description: String(TaskUtil.getTaskText(taskData.description)),
                npcName: org.flashNight.arki.map.MapDomainBridge.taskNpcLabel(String(taskData.id), "get"),
                rewards: parseItemStacks(taskData.rewards, undefined),
                imageurl: (taskData.imageurl != undefined ? String(taskData.imageurl) : ""),
                hasChallenge: hasChallenge,
                challengeDifficulty: hasChallenge ? String(challenges[0].difficulty) : "",
                challenges: challenges,
                normalLimits: (stageInfo != undefined) ? limitationArray(stageInfo.Limitation) : [],
                challengeLimits: challengeLimits,
                limitLevel: (stageInfo != undefined && stageInfo.LimitLevel != undefined) ? String(stageInfo.LimitLevel) : "",
                deposit: deposit,
                kDeposit: kDeposit,
                restrictedLevel: restrictedLevel,
                recommendedLevel: (taskData.recommended_level != undefined) ? String(taskData.recommended_level) : "",
                // 运行态门控可视化（web 禁用按钮仅 UX；真门控在 handleDungeonEnter）
                playerMoney: Number(_root.金钱),
                playerVCoin: Number(_root.虚拟币),
                playerLevel: Number(_root.等级),
                affordMoney: Number(_root.金钱) >= deposit,
                affordVCoin: (kDeposit <= 0) || (Number(_root.虚拟币) >= kDeposit),
                levelOk: Number(_root.等级) >= restrictedLevel,
                alreadyActive: isTaskInTodo(taskData.id)
            }
        });
    }

    // ── dungeonBriefing（只读）：优先使用可重复 mission_briefing；旧委托暂时兼容 get_conversation ──
    public static function handleDungeonBriefing(params:Object):Void {
        var callId = params.callId;
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDungeonTask(taskData)) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "not_dungeon_task" });
            return;
        }
        var briefingSource = taskData.mission_briefing != undefined ? taskData.mission_briefing : taskData.get_conversation;
        var conv = TaskUtil.getTaskText(briefingSource);
        if (conv == undefined || conv.length == 0) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "no_dialogue" });
            return;
        }
        var hasResolver:Boolean = (typeof _root.getDialogueSpecialString == "function");
        var lines:Array = [];
        for (var i:Number = 0; i < conv.length; i++) {
            var ln:Object = conv[i];
            if (ln == undefined) continue;
            var speaker = hasResolver ? _root.getDialogueSpecialString(ln.name) : ln.name;
            var sub = hasResolver ? _root.getDialogueSpecialString(ln.title) : ln.title;
            var rawChar:String = (ln.char != undefined ? String(ln.char) : "");
            var charParts:Array = rawChar.split("#");
            var rawCharBase:String = (charParts.length > 0 ? String(charParts[0]) : "");
            var expression:String = (charParts.length > 1 && charParts[1] != undefined) ? String(charParts[1]) : "普通";
            var charBase = hasResolver ? _root.getDialogueSpecialString(rawCharBase) : rawCharBase;
            var portraitType:String = (rawCharBase == "$PC_CHAR" || charBase == "玩家" || charBase == "主角模板") ? "hero" : "npc";
            var line:Object = {
                speaker: (speaker != undefined ? String(speaker) : ""),
                sub: (sub != undefined ? String(sub) : ""),
                text: (ln.text != undefined ? String(ln.text) : ""),
                char: rawChar,
                charBase: (charBase != undefined ? String(charBase) : ""),
                expression: expression,
                portraitType: portraitType
            };
            if (ln.target != undefined) line.target = String(ln.target);
            if (ln.imageurl != undefined) line.imageurl = String(ln.imageurl);
            lines.push(line);
        }
        sendResponse({
            task: "task_response",
            callId: callId,
            success: true,
            lines: lines,
            heroPortrait: buildHeroPortraitState()
        });
    }

    // ── dungeonEnter（写）：服务端硬门控 + 扣费 + 进图（复刻 Symbol 1873 按钮+虚拟币支付）──
    public static function handleDungeonEnter(params:Object):Void {
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()) {
            sendResponse({task:"task_response", callId:params.callId, success:false, error:"return_selection_read_only"});
            return;
        }
        var callId = params.callId;
        var taskData:Object = TaskUtil.tasks[params.taskId];
        if (!isDungeonTask(taskData)) {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "not_dungeon_task" });
            return;
        }
        var rawMode = params.mode;
        var mode:String;
        if (rawMode == undefined || rawMode == null || rawMode === "") {
            mode = "normal";
        } else if (typeof rawMode == "string") {
            mode = String(rawMode);
        } else {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "invalid_mode" });
            return;
        }
        var tier:Object = null;
        if (mode != "normal") {
            var hasAnyChallenge:Boolean = (TaskUtil.getChallengeTiers(taskData).length > 0);
            tier = TaskUtil.resolveChallengeTier(taskData, mode);
            if (tier == null) {
                sendResponse({ task: "task_response", callId: callId, success: false,
                    error: (mode == "challenge" || !hasAnyChallenge) ? "no_challenge" : "invalid_mode" });
                return;
            }
        }

        // 关卡存在性（在任何状态写入前校验，避免扣费后进图失败）
        var stageName:String = (mode != "normal")
            ? TaskUtil.getChallengeTierStage(taskData, tier) : dungeonStageName(taskData);
        var stageInfo:Object = stageName != "" ? _root.StageInfoDict[stageName] : undefined;
        var resolvedStageName:String = stageInfo != undefined
            ? String(stageInfo.Name || "") : "";
        if (stageName == "" || stageInfo == undefined || resolvedStageName == "") {
            sendResponse({ task: "task_response", callId: callId, success: false, error: "stage_not_found" });
            return;
        }
        if (typeof _root.AddTask != "function" || _root.存档系统 == undefined) {
            sendResponse({ task: "task_response", callId: callId, success: false,
                error: "task_runtime_unavailable" });
            return;
        }
        var deposit:Number = taskData.deposit > 0 ? Number(taskData.deposit) : 0;
        var kDeposit:Number = taskData.Kdeposit > 0 ? Number(taskData.Kdeposit) : 0;
        var restrictedLevel:Number = taskData.restricted_level > 0 ? Number(taskData.restricted_level) : 1;

        var enterDifficulty:String = (mode != "normal")
            ? String(tier.difficulty || "") : dungeonStageDifficulty(taskData);
        var startToken:String =
            org.flashNight.arki.scene.StageRunSession.reserveStageStart(
                "dungeon_task", resolvedStageName, enterDifficulty);
        if (startToken == "") {
            sendResponse({ task: "task_response", callId: callId, success: false,
                error: "pending_stage_settlement" });
            return;
        }

        var extraLimitations:Array = (mode != "normal" && (tier.limitations instanceof Array))
            ? tier.limitations
            : [];
        var dungeonCommitSnapshot:Object = null;
        // XML + TimePool 成功后再复核任务/资产权威；迟到失败零扣费、
        // 零 AddTask、零淡出，并由 exact token 只回包一次。
        requestTaskEntry("dungeon_task", {taskId:String(taskData.id), mode:mode},
            stageName, resolvedStageName, enterDifficulty,
            extraLimitations, startToken,
            {
                callId:callId,
                successResponse:{
                    task:"task_response", callId:callId,
                    success:true, entered:true, mode:mode
                },
                currencyProjection:{money:-deposit, kpoint:-kDeposit}
            },
            function():Object {
                var currentTask:Object = TaskUtil.tasks[params.taskId];
                if (!isDungeonTask(currentTask)) {
                    return {success:false, error:"task_state_changed"};
                }
                var currentTier:Object = (mode != "normal")
                    ? TaskUtil.resolveChallengeTier(currentTask, mode) : null;
                var currentStageName:String = (mode != "normal")
                    ? (currentTier != null ? TaskUtil.getChallengeTierStage(currentTask, currentTier) : "")
                    : dungeonStageName(currentTask);
                var currentDifficulty:String = (mode != "normal")
                    ? (currentTier != null ? String(currentTier.difficulty || "") : "")
                    : dungeonStageDifficulty(currentTask);
                var currentDeposit:Number = currentTask.deposit > 0
                    ? Number(currentTask.deposit) : 0;
                var currentKDeposit:Number = currentTask.Kdeposit > 0
                    ? Number(currentTask.Kdeposit) : 0;
                var currentRestricted:Number = currentTask.restricted_level > 0
                    ? Number(currentTask.restricted_level) : 1;
                var currentStage:Object = _root.StageInfoDict[stageName];
                if ((mode != "normal" && currentTier == null)
                        || currentStageName != stageName
                        || currentDifficulty != enterDifficulty
                        || currentDeposit != deposit || currentKDeposit != kDeposit
                        || currentRestricted != restrictedLevel
                        || currentStage == undefined
                        || String(currentStage.Name || "") != resolvedStageName) {
                    return {success:false, error:"task_state_changed"};
                }
                return {success:true};
            },
            function():Void {
                // AddTask 是本提交唯一可能执行任意旧脚本的核心写入口。先对任务数组
                // 做同引用快照；若它抛错则恢复任务态并让 performTaskStageEnter 在
                // 淡出前 exact-cancel。货币扣除只在 AddTask 成功返回后发生。
                var todoRef:Array = _root.tasks_to_do instanceof Array
                    ? _root.tasks_to_do : null;
                var todoSnapshot:Array = todoRef != null ? todoRef.slice() : null;
                dungeonCommitSnapshot = {
                    todoRef:todoRef,
                    todoSnapshot:todoSnapshot,
                    money:Number(_root.金钱),
                    virtualCurrency:Number(_root.虚拟币),
                    dirtyMark:_root.存档系统.dirtyMark
                };
                try {
                    _root.AddTask(taskData.id);
                } catch (addTaskError) {
                    if (todoSnapshot != null) {
                        if (_root.tasks_to_do !== todoRef) _root.tasks_to_do = todoRef;
                        todoRef.length = 0;
                        for (var restoreIndex:Number = 0;
                                restoreIndex < todoSnapshot.length; restoreIndex++) {
                            todoRef.push(todoSnapshot[restoreIndex]);
                        }
                    }
                    throw addTaskError;
                }
                _root.金钱 -= deposit;
                if (kDeposit > 0) _root.虚拟币 -= kDeposit;
                _root.存档系统.dirtyMark = true;
            },
            function():Void {
                if (dungeonCommitSnapshot == null) return;
                var snapshotTodo:Array = dungeonCommitSnapshot.todoRef;
                var snapshotEntries:Array = dungeonCommitSnapshot.todoSnapshot;
                if (snapshotTodo != null && snapshotEntries != null) {
                    if (_root.tasks_to_do !== snapshotTodo) _root.tasks_to_do = snapshotTodo;
                    snapshotTodo.length = 0;
                    for (var rollbackIndex:Number = 0;
                            rollbackIndex < snapshotEntries.length; rollbackIndex++) {
                        snapshotTodo.push(snapshotEntries[rollbackIndex]);
                    }
                }
                _root.金钱 = dungeonCommitSnapshot.money;
                _root.虚拟币 = dungeonCommitSnapshot.virtualCurrency;
                _root.存档系统.dirtyMark = dungeonCommitSnapshot.dirtyMark;
                dungeonCommitSnapshot = null;
            });
    }

    // ── openWebDungeon（AS2 内部）：NPC「获得任务」触发，发 panel_request 打开 web 副本视图 ──
    public static function handleOpenWebDungeon(params:Object):Boolean {
        var taskId = (params != undefined) ? params.taskId : undefined;
        if (taskId == undefined) return false;
        if (_root.server == undefined || _root.server.sendSocketMessage == undefined) return false;
        return _root.server.sendSocketMessage(_json.stringifySafe({
            task: "panel_request",
            panel: "tasks",
            source: "npc_dungeon",
            initData: { view: "dungeon", taskId: taskId }
        }));
    }
}
