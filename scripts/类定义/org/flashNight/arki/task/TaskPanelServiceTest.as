/**
 * 任务面板 TaskPanelService 的 wire 契约 focused 测试；不连接运行中的游戏。
 *
 * 核心契约：跨异步回包后 callId 必须保持数字型——Host TaskTask.TryReadBackendCallId
 * 只接受 JTokenType.Integer，字符串化 callId 会被整包丢弃（task_response_dropped
 * reason=invalid_backend_call_id），Web 端随之等到超时。2026-09-07 e131182909
 * 曾把 handleDetail / handleNavigateFinish 的 callId 字符串化（String(params.callId)），
 * 本套件钉死该回归：断言原始 wire 上是 "callId":71 而非 "callId":"71"，
 * 且乱序/失败/同步拒绝路径各自保留请求编号。
 */
import org.flashNight.arki.map.MapDomainBridge;
import org.flashNight.arki.map.MapPanelService;
import org.flashNight.arki.stageSelect.StageAdmissionBridge;
import org.flashNight.arki.task.TaskPanelService;
import org.flashNight.arki.task.TaskRewardCommit;
import org.flashNight.arki.task.TaskUtil;

class org.flashNight.arki.task.TaskPanelServiceTest {
    private static var _passed:Number;
    private static var _failed:Number;
    private static var _wires:Array;
    private static var _responses:Array;
    private static var _snapshotCalls:Array;
    private static var _navCalls:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) { _passed++; trace("[PASS] " + label); }
        else { _failed++; trace("[FAIL] " + label); }
    }
    private static function snapshotFields(object:Object, fields:Array):Object {
        var result:Object = {};
        for (var i:Number = 0; i < fields.length; i++) result[fields[i]] = object[fields[i]];
        return result;
    }
    private static function restoreFields(object:Object, fields:Array, saved:Object):Void {
        for (var i:Number = 0; i < fields.length; i++) object[fields[i]] = saved[fields[i]];
    }
    private static function recordWire(wire:String):Void {
        org.flashNight.arki.task.TaskPanelServiceTest._wires.push(wire);
        org.flashNight.arki.task.TaskPanelServiceTest._responses.push((new JSON(false)).parse(wire));
        trace("TaskPanelServiceTest wire: " + wire);
    }

    public static function runAllTests():Void {
        _passed = 0; _failed = 0;
        _wires = []; _responses = []; _snapshotCalls = []; _navCalls = [];
        trace("=== TaskPanelServiceTest start ===");
        var panel:Object = TaskPanelService;
        var bridge:Object = MapDomainBridge;
        var mapPanel:Object = MapPanelService;
        var taskUtil:Object = TaskUtil;
        var oldSnapshot:Function = bridge.snapshot;
        var oldEndpoint:Function = bridge.endpoint;
        var oldNpcLabel:Function = bridge.taskNpcLabel;
        var oldNavigateToTask:Function = mapPanel.navigateToTask;
        var savedPanel:Object = snapshotFields(panel, ["_json"]);
        var savedUtil:Object = snapshotFields(taskUtil, ["tasks"]);
        var savedRoot:Object = snapshotFields(_root, ["server", "tasks_to_do", "taskCompleteCheck"]);
        try {
            panel._json = new LiteJSON();
            _root.server = {sendSocketMessage:function(wire:String):Void {
                org.flashNight.arki.task.TaskPanelServiceTest.recordWire(wire);
            }};
            _root.tasks_to_do = [
                {id:"1", requirements:{stages:[]}},
                {id:"4", requirements:{stages:[]}},
                {id:"70001", requirements:{stages:[]}}
            ];
            _root.taskCompleteCheck = function(index:Number):Boolean { return index == 1; };
            var tasksDict:Object = {};
            tasksDict["1"] = {id:"1", title:"讨伐试炼", description:"击败新兵教官", chain:["主线"]};
            tasksDict["4"] = {id:"4", title:"防线情报", description:"带回情报", chain:["主线"],
                finish_requirements:["废弃防线#冒险"], finish_submit_items:["情报#1"],
                rewards:["金币#100"]};
            tasksDict["70001"] = {id:"70001", title:"铁枪委托", description:"建设前线指挥部", chain:["铁枪链", 1]};
            taskUtil.tasks = tasksDict;
            bridge.snapshot = function(callback:Function, ids:Array):Void {
                org.flashNight.arki.task.TaskPanelServiceTest._snapshotCalls.push({callback:callback, ids:ids});
            };
            bridge.endpoint = function(taskId:String, role:String):Object {
                return {navigable:true, reason:""};
            };
            bridge.taskNpcLabel = function(taskId:String, role:String):String { return "Blue"; };
            mapPanel.navigateToTask = function(taskId:String, callback:Function, guard:Function):Void {
                org.flashNight.arki.task.TaskPanelServiceTest._navCalls.push({taskId:taskId, callback:callback, guard:guard});
            };

            // ── taskDetail：乱序成功回包各自保持数字 callId ──
            var first:Object = {callId:71, index:0};
            TaskPanelService.handleDetail(first);
            TaskPanelService.handleDetail({callId:72, index:1});
            first.callId = 999; // 调用方事后改写入参不得污染已受理请求
            check(_responses.length == 0 && _snapshotCalls.length == 2,
                "task detail waits for its asynchronous map snapshot");
            _snapshotCalls[1].callback(true, "");
            _snapshotCalls[0].callback(true, "");
            check(_snapshotCalls[0].ids[0] == "1" && _snapshotCalls[1].ids[0] == "4",
                "snapshot interest carries the requested task ids");
            check(_responses.length == 2 && _responses[0].callId === 72 && _responses[1].callId === 71,
                "out-of-order detail callbacks preserve separate numeric callIds after the caller returns");
            check(_wires[0].indexOf("\"callId\":72") >= 0 && _wires[1].indexOf("\"callId\":71") >= 0
                && _wires[0].indexOf("\"callId\":\"") < 0 && _wires[1].indexOf("\"callId\":\"") < 0,
                "detail wires carry integer callId accepted by Host strict parsing");
            check(_responses[1].task == "task_response" && _responses[1].success === true
                && _responses[1].taskData.taskId == "1" && _responses[1].taskData.type == "主线"
                && _responses[1].taskData.npcName == "Blue" && _responses[1].taskData.finishNavigable === true,
                "detail wire contains the production response envelope and payload");
            check(_responses[0].taskData.taskId == "4" && _responses[0].taskData.stageReq.name == "废弃防线"
                && _responses[0].taskData.itemReqs.length == 1 && _responses[0].taskData.satisfied === true,
                "stage and item requirements survive the fresh detail round trip");

            // ── taskDetail：地图事实失败回包保持原编号 ──
            TaskPanelService.handleDetail({callId:73, index:2});
            _snapshotCalls[2].callback(false, "map_domain_not_ready");
            check(_responses[2].callId === 73 && _responses[2].success === false
                && _responses[2].error == "map_domain_not_ready"
                && _wires[2].indexOf("\"callId\":73") >= 0 && _wires[2].indexOf("\"callId\":\"") < 0,
                "detail failure retains its original numeric callId");

            // ── taskDetail：Host 编号上限不字符串化 ──
            TaskPanelService.handleDetail({callId:2147483647, index:0});
            _snapshotCalls[3].callback(true, "");
            check(_responses[3].callId === 2147483647 && _wires[3].indexOf("\"callId\":2147483647") >= 0,
                "task wire preserves the maximum positive Host callId without string coercion");

            // ── taskDetail：非法下标同步拒绝，编号仍是数字 ──
            var beforeSync:Number = _snapshotCalls.length;
            TaskPanelService.handleDetail({callId:76, index:99});
            check(_snapshotCalls.length == beforeSync && _responses[4].callId === 76
                && _responses[4].success === false && _responses[4].error == "invalid_index"
                && _wires[4].indexOf("\"callId\":76") >= 0,
                "invalid index rejects synchronously with a numeric callId and no snapshot wait");

            // ── taskNavigateFinish：乱序回包 + closePanel 语义 ──
            TaskPanelService.handleNavigateFinish({callId:77, taskId:"1"});
            TaskPanelService.handleNavigateFinish({callId:78, taskId:"4"});
            check(_responses.length == 5 && _navCalls.length == 2
                && _navCalls[0].taskId == "1" && _navCalls[1].taskId == "4",
                "navigate finish waits for its asynchronous navigation result");
            _navCalls[1].callback(false, "not_navigable");
            _navCalls[0].callback(true, "");
            check(_responses[5].callId === 78 && _responses[5].success === false
                && _responses[5].closePanel === false && _responses[5].error == "not_navigable",
                "rejected navigation keeps its callId and does not close the panel");
            check(_responses[6].callId === 77 && _responses[6].success === true
                && _responses[6].closePanel === true
                && _wires[6].indexOf("\"callId\":77") >= 0 && _wires[6].indexOf("\"callId\":\"") < 0,
                "successful navigation keeps its numeric callId and exact close result");

            // ── taskNavigateFinish：守卫按 taskId 复核当前任务列表 ──
            check(_navCalls[0].guard() === true, "navigation guard accepts a task still on the live list");
            _root.tasks_to_do.splice(1, 1); // 移除 id "4"
            check(_navCalls[1].guard() === false && _navCalls[0].guard() === true,
                "navigation guard re-resolves the task id against the live list");

            // ── taskNavigateFinish：未知任务同步拒绝 ──
            TaskPanelService.handleNavigateFinish({callId:80, taskId:"missing"});
            check(_responses[7].callId === 80 && _responses[7].success === false
                && _responses[7].error == "task_not_found" && _responses[7].tasks.length == 2
                && _wires[7].indexOf("\"callId\":80") >= 0 && _wires[7].indexOf("\"callId\":\"") < 0,
                "unknown task rejects synchronously with a numeric callId and refreshed list");

            // ── dungeonDetail / dungeonEnter 多档挑战与向后兼容 ──
            var savedStageRoot:Object = snapshotFields(_root,
                ["StageInfoDict", "金钱", "虚拟币", "等级", "AddTask", "存档系统", "配置数据为数组",
                 "UpdateTaskProgress", "是否达成任务检测"]);
            var admission:Object = StageAdmissionBridge;
            var oldAdmReq:Function = admission.request;
            var admCalls:Array = [];
            try {
                _root.StageInfoDict = {
                    主关:{Name:"主关", Type:"无限过图", url:"a.xml", FadeTransitionFrame:"f"},
                    推演关:{Name:"推演关", Type:"无限过图", url:"b.xml", FadeTransitionFrame:"f"}
                };
                _root.金钱 = 9999; _root.虚拟币 = 0; _root.等级 = 60;
                _root.AddTask = function(id):Void {};
                _root.存档系统 = {dirtyMark:false};
                _root.配置数据为数组 = function(v):Array { return v instanceof Array ? v : []; };
                tasksDict[20901] = {
                    id:20901, chain:"委托", title:"多档委托", description:"基础简介",
                    finish_requirements:["主关#简单"], recommended_level:"40-50",
                    restricted_level:20, deposit:0, Kdeposit:0, rewards:["经验值#100"],
                    normal_label:"限能实训", normal_subtitle:"简单 · 低能级配装",
                    challenges:[
                        {id:"ew_full", label:"电子战·全装", subtitle:"简单 · 假想对抗", stage:"推演关", difficulty:"简单", recommended_level:"40-50", description:"推演简介"},
                        {id:"ew_king", label:"电子战·拼命之王", subtitle:"地狱 · 历史重构", difficulty:"地狱", recommended_level:"50", description:"地狱简介"}
                    ]
                };
                tasksDict[20902] = {
                    id:20902, chain:"委托", title:"旧单档", description:"旧简介",
                    finish_requirements:["主关#简单"], rewards:[],
                    challenge:{difficulty:"地狱", limitations:["DisableCompanion"]}
                };
                tasksDict[20903] = {
                    id:20903, chain:"委托", title:"无挑战", description:"无",
                    finish_requirements:["主关#简单"], rewards:[]
                };
                var prog:Array = TaskUtil.createChallengeProgress(tasksDict[20901]);
                check(prog != null && prog.length == 2 && prog[0].id == "ew_full" && prog[0].stage == "推演关"
                        && prog[1].id == "ew_king" && prog[1].stage == "主关" && prog[0].finished === false
                        && TaskUtil.createChallengeProgress(tasksDict[20902]) == null,
                    "TaskUtil.createChallengeProgress builds multi-tier progress and returns null for legacy single challenge");

                var detailIdx:Number = _responses.length;
                TaskPanelService.handleDungeonDetail({callId:90, taskId:20901});
                var d1:Object = _responses[detailIdx].detail;
                check(_responses[detailIdx].success === true && d1.normalLabel == "限能实训"
                        && d1.normalSubtitle == "简单 · 低能级配装" && d1.hasChallenge === true
                        && d1.challenges.length == 2 && d1.challenges[0].id == "ew_full"
                        && d1.challenges[0].stageName == "推演关" && d1.challenges[0].stageFound === true
                        && d1.challenges[1].id == "ew_king" && d1.challenges[1].stageName == "主关"
                        && d1.challenges[1].difficulty == "地狱" && d1.challenges[1].recommendedLevel == "50"
                        && d1.challenges[1].description == "地狱简介",
                    "dungeonDetail returns normalized multi-tier challenges and normal labels");

                TaskPanelService.handleDungeonDetail({callId:91, taskId:20902});
                var d2:Object = _responses[detailIdx + 1].detail;
                check(d2.hasChallenge === true && d2.challengeDifficulty == "地狱"
                        && d2.challenges.length == 1 && d2.challenges[0].id == "challenge"
                        && d2.challenges[0].limits[0] == "DisableCompanion",
                    "dungeonDetail preserves legacy single-challenge tasks as 1-element array");

                TaskPanelService.handleDungeonEnter({callId:92, taskId:20901, mode:"bogus"});
                TaskPanelService.handleDungeonEnter({callId:93, taskId:20901, mode:123});
                TaskPanelService.handleDungeonEnter({callId:94, taskId:20903, mode:"challenge"});
                check(_responses[detailIdx + 2].error == "invalid_mode"
                        && _responses[detailIdx + 3].error == "invalid_mode"
                        && _responses[detailIdx + 4].error == "no_challenge",
                    "dungeonEnter rejects unknown mode, non-string mode, and missing challenge fail-closed");

                admission.request = function(names, kind, diff, id, owner, enter, guard, cb, selector):Void {
                    admCalls.push({names:names, kind:kind, diff:diff, selector:selector});
                    cb(null, "test_stop");
                };
                TaskPanelService.handleDungeonEnter({callId:95, taskId:20901, mode:"ew_full"});
                TaskPanelService.handleDungeonEnter({callId:96, taskId:20901, mode:"ew_king"});
                TaskPanelService.handleDungeonEnter({callId:97, taskId:20901, mode:"challenge"});
                check(admCalls.length == 3
                        && admCalls[0].names[0] == "推演关" && admCalls[0].diff == "简单" && admCalls[0].selector.mode == "ew_full",
                    "dungeonEnter routes ew_full to alternate stage at 简单 with exact selector mode");
                check(admCalls[1].names[0] == "主关" && admCalls[1].diff == "地狱" && admCalls[1].selector.mode == "ew_king",
                    "dungeonEnter routes ew_king to main stage at 地狱 with exact selector mode");
                check(admCalls[2].names[0] == "推演关" && admCalls[2].diff == "简单" && admCalls[2].selector.mode == "challenge",
                    "dungeonEnter maps legacy challenge alias to first tier while keeping selector mode intact");

                // ── FinishStage / TaskRewardCommit 多档结算回归 ──
                var updateCalls:Number = 0;
                _root.UpdateTaskProgress = function():Void { updateCalls++; };
                _root.是否达成任务检测 = function():Void {};
                var commit:Object = TaskRewardCommit;

                tasksDict[20904] = {
                    id:20904, chain:"委托", title:"改序回归", description:"d",
                    finish_requirements:["主关#简单"], rewards:[],
                    challenges:[
                        {id:"low", stage:"低关", difficulty:"简单", rewards:["金币#1"]},
                        {id:"keep", stage:"保关", difficulty:"简单", rewards:["金币#10"]},
                        {id:"high", stage:"高关", difficulty:"简单", rewards:["金币#100"]}
                    ]
                };
                var reorderReq:Object = {
                    stages:[{name:"主关", difficulty:"简单"}],
                    challenge:{difficulty:"简单", finished:false},
                    challenges:[
                        {id:"high", stage:"高关", difficulty:"简单", finished:false},
                        {id:"keep", stage:"保关", difficulty:"简单", finished:true},
                        {id:"low", stage:"低关", difficulty:"简单", finished:false}
                    ]
                };
                _root.tasks_to_do = [{id:20904, requirements:reorderReq}];
                _root.存档系统.dirtyMark = false;
                updateCalls = 0;
                _root.FinishStage("低关", "简单");
                check(reorderReq.challenges.length == 3
                        && reorderReq.challenges[0].id == "low" && reorderReq.challenges[0].finished === true
                        && reorderReq.challenges[1].id == "keep" && reorderReq.challenges[1].finished === true
                        && reorderReq.challenges[2].id == "high" && reorderReq.challenges[2].finished === false
                        && reorderReq.challenge.finished === false && reorderReq.stages.length == 0
                        && _root.存档系统.dirtyMark === true && updateCalls == 1,
                    "FinishStage aligns reordered in-flight challenges by stable id without marking higher tiers");

                var reorderRewards:Array = commit.collectFinishedChallengeRewards(tasksDict[20904], reorderReq);
                check(reorderRewards.length == 2 && reorderRewards[0] == "金币#1" && reorderRewards[1] == "金币#10",
                    "collectFinishedChallengeRewards grants only matched and preserved reordered tier rewards");

                var twoTierTask:Object = {
                    id:20908, finish_requirements:["主关#简单"], rewards:[],
                    challenges:[
                        {id:"low", difficulty:"冒险", rewards:["金币#1"]},
                        {id:"high", difficulty:"地狱", rewards:["金币#100"]}
                    ]
                };
                var missingIdRewards:Array = commit.collectFinishedChallengeRewards(twoTierTask,
                    {challenges:[{id:"high", finished:true}]});
                var mixedIdRewards:Array = commit.collectFinishedChallengeRewards(twoTierTask,
                    {challenges:[{id:"high", finished:true}, {finished:true}]});
                var legacyIdlessRewards:Array = commit.collectFinishedChallengeRewards(twoTierTask,
                    {challenges:[{finished:true}, {finished:false}]});
                check(missingIdRewards.length == 1 && missingIdRewards[0] == "金币#100"
                        && mixedIdRewards.length == 1 && mixedIdRewards[0] == "金币#100"
                        && legacyIdlessRewards.length == 1 && legacyIdlessRewards[0] == "金币#1",
                    "collectFinishedChallengeRewards skips positional fallback when ids exist and keeps legacy id-less fallback");

                tasksDict[20905] = {
                    id:20905, chain:"委托", title:"环A", description:"d",
                    finish_requirements:["环A#简单"], rewards:[],
                    challenges:[{id:"c1", stage:"环B", difficulty:"简单"}]
                };
                tasksDict[20906] = {
                    id:20906, chain:"委托", title:"环B", description:"d",
                    finish_requirements:["环B#简单"], rewards:[],
                    challenges:[{id:"c2", stage:"环A", difficulty:"简单"}]
                };
                var cycA:Object = {stages:[{name:"环A", difficulty:"简单"}], challenges:[{id:"c1", stage:"环B", difficulty:"简单", finished:false}]};
                var cycB:Object = {stages:[{name:"环B", difficulty:"简单"}], challenges:[{id:"c2", stage:"环A", difficulty:"简单", finished:false}]};
                _root.tasks_to_do = [{id:20905, requirements:cycA}, {id:20906, requirements:cycB}];
                updateCalls = 0;
                _root.FinishStage("环A", "简单");
                check(cycA.stages.length == 0 && cycA.challenges[0].finished === true
                        && cycB.stages.length == 0 && cycB.challenges[0].finished === true
                        && updateCalls == 1,
                    "FinishStage terminates cleanly on mutually cascading stage cycles with a single projection");

                tasksDict[20907] = {id:20907, chain:"预览", title:"外部", description:"d", finish_requirements:["主关#简单"], rewards:[]};
                var kingReq:Object = {
                    stages:[{name:"主关", difficulty:"简单"}],
                    challenge:{difficulty:"地狱", finished:false},
                    challenges:TaskUtil.createChallengeProgress(tasksDict[20901])
                };
                var extReq1:Object = {stages:[{name:"主关", difficulty:"简单"}]};
                _root.tasks_to_do = [{id:20901, requirements:kingReq}, {id:20907, requirements:extReq1}];
                updateCalls = 0;
                _root.FinishStage("主关", "地狱");
                check(kingReq.challenges[0].finished === true && kingReq.challenges[1].finished === true
                        && kingReq.challenge.finished === true && kingReq.stages.length == 0
                        && extReq1.stages.length == 0 && updateCalls == 1,
                    "FinishStage cascades top difficulty tier to lower tiers and external main-stage tasks");

                var fullReq:Object = {
                    stages:[{name:"主关", difficulty:"简单"}],
                    challenge:{difficulty:"地狱", finished:false},
                    challenges:TaskUtil.createChallengeProgress(tasksDict[20901])
                };
                var extReq2:Object = {stages:[{name:"主关", difficulty:"简单"}]};
                _root.tasks_to_do = [{id:20901, requirements:fullReq}, {id:20907, requirements:extReq2}];
                updateCalls = 0;
                _root.FinishStage("推演关", "简单");
                check(fullReq.challenges[0].finished === true && fullReq.challenges[1].finished === false
                        && fullReq.challenge.finished === false && fullReq.stages.length == 0
                        && extReq2.stages.length == 0 && updateCalls == 1,
                    "FinishStage cascades alternate-stage tier only downward and clears external main-stage tasks");
            } finally {
                admission.request = oldAdmReq;
                restoreFields(_root,
                    ["StageInfoDict", "金钱", "虚拟币", "等级", "AddTask", "存档系统", "配置数据为数组",
                     "UpdateTaskProgress", "是否达成任务检测"],
                    savedStageRoot);
            }

            // #496 D2: 基建原地升级刷新场景元件、触发任务达成检测、隔离投影异常，以及 infraLevel 自动发现
            var savedInfraRoot:Object = snapshotFields(_root,
                ["基建系统", "天气系统", "发布消息", "金钱", "捕获玩家物资快照", "恢复玩家物资快照",
                 "开始玩家物资事务", "标记玩家物资存档脏", "提交玩家物资事务", "结算玩家物资事务异常",
                 "记录玩家货币变化", "平板回执", "是否达成任务检测", "存档系统",
                 "tasks_to_do", "tasks_finished", "task_chains_progress"]);
            var savedInfraUtil:Object = snapshotFields(taskUtil, ["tasks", "task_chains", "task_in_chains_by_sequence"]);
            var sys:Object = _root.基建系统;
            var savedSysFields:Object = snapshotFields(sys, ["dict", "infrastructure", "_stageTargets", "刷新场景基建元件"]);
            var liveMc:MovieClip = null;
            var deadMc:MovieClip = null;
            try {
                var testDict:Object = {};
                testDict["前线调度板"] = {Name:"前线调度板", Level:[{Price:5000, Material:[], Skill:[]}, {}]};
                testDict["自行车"] = {Name:"自行车", Level:[{Price:8000, Material:[], Skill:[]}, {}]};
                testDict["铁枪图腾"] = {Name:"铁枪图腾", Level:[{Price:100000, Material:[], Skill:[]}, {}]};
                sys.dict = testDict;
                sys.infrastructure = {};
                sys._stageTargets = [];

                var notices:Array = [];
                _root.发布消息 = function(msg:String):Void { notices.push(msg); };
                var detectCalls:Number = 0;
                _root.是否达成任务检测 = function():Boolean { detectCalls++; return true; };
                var weatherCalls:Number = 0;
                _root.天气系统 = {requestRefresh:function():Void { weatherCalls++; }};
                var receipts:Array = [];
                _root.平板回执 = function(params:Object, body:Object):Void { receipts.push({params:params, body:body}); };
                _root.金钱 = 20000;
                _root.捕获玩家物资快照 = function():Object { return {}; };
                _root.恢复玩家物资快照 = function(snap:Object):Boolean { return true; };
                _root.开始玩家物资事务 = function(ctx:Object):Object { return {id:1}; };
                _root.标记玩家物资存档脏 = function():Void {};
                _root.提交玩家物资事务 = function(tx:Object):Void {};
                _root.结算玩家物资事务异常 = function(tx:Object, loss:Boolean):Void {};
                _root.记录玩家货币变化 = function(gold:Number, k:Number, ctx:Object):Void {};

                liveMc = _root.createEmptyMovieClip("__infraLiveBoard", _root.getNextHighestDepth());
                deadMc = _root.createEmptyMovieClip("__infraDeadBoard", _root.getNextHighestDepth());
                var trackedMock:Object = {_parent:{}, _visible:true, lastFrame:null,
                    stop:function():Void {},
                    gotoAndStop:function(f):Void { this.lastFrame = f; }};
                var noArgsMock:Object = {_parent:{}, _visible:true, stop:function():Void {}};
                var otherMock:Object = {_parent:{}, _visible:true, lastFrame:null,
                    stop:function():Void {},
                    gotoAndStop:function(f):Void { this.lastFrame = f; }};

                sys.初始化基建元件(liveMc, "前线调度板", [null, 1]);
                sys.初始化基建元件(liveMc, "前线调度板", [null, 1]);
                sys.初始化基建元件(deadMc, "前线调度板", [null, 1]);
                sys.初始化基建元件(trackedMock, "前线调度板", [null, 1]);
                sys.初始化基建元件(noArgsMock, "自行车");
                sys.初始化基建元件(otherMock, "铁枪图腾", [null, 1]);
                deadMc.removeMovieClip();
                sys.刷新场景基建元件("前线调度板");
                check(liveMc._visible === false && trackedMock._visible === false && otherMock._visible === false
                        && sys._stageTargets.length == 3 && sys.infrastructure["前线调度板"] === 0
                        && sys.infrastructure["自行车"] === 0,
                    "初始化基建元件 dedupes targets, skips no-args clips, hides lv0, and prunes unloaded AVM1 clips");

                _root.gameCommands["tabletInfraUpgrade"]({callId:901, name:"前线调度板"});
                check(sys.infrastructure["前线调度板"] === 1 && liveMc._visible === true
                        && trackedMock._visible === true && trackedMock.lastFrame === 1
                        && otherMock._visible === false && detectCalls == 1 && weatherCalls == 1
                        && receipts.length == 1 && receipts[0].body.success === true && receipts[0].body.level === 1,
                    "tabletInfraUpgrade refreshes live stage targets in-place and triggers task completion detect");

                // 投影全部抛错时，已提交的升级仍须正常回执 success=true（不得降级成 DeliveryUnknown）
                sys.infrastructure["前线调度板"] = 0;
                receipts = [];
                var savedRefreshFn:Function = sys.刷新场景基建元件;
                sys.刷新场景基建元件 = function(k:String):Void { throw new Error("stage boom"); };
                _root.是否达成任务检测 = function():Boolean { throw new Error("detect boom"); return false; };
                _root.天气系统 = {requestRefresh:function():Void { throw new Error("weather boom"); }};
                _root.gameCommands["tabletInfraUpgrade"]({callId:902, name:"前线调度板"});
                sys.刷新场景基建元件 = savedRefreshFn;
                check(sys.infrastructure["前线调度板"] === 1 && receipts.length == 1
                        && receipts[0].body.success === true && receipts[0].body.level === 1,
                    "tabletInfraUpgrade isolates post-commit projection errors and still emits success receipt");

                // AddTask 自动发现 infraLevel 基建，且不覆写已建成等级
                var infraTaskDef:Object = {
                    id:70001, title:"前线调度板", chain:["铁枪会", 1],
                    finish_requirements:[], rewards:[],
                    conditions:[{type:"infraLevel", params:{name:"前线调度板"}, target:1, label:"在平板「基建」中升级前线调度板"}]
                };
                var infraTasks:Object = {};
                infraTasks[70001] = infraTaskDef;
                taskUtil.tasks = infraTasks;
                var emptyChains:Object = {};
                emptyChains["主线"] = {};
                taskUtil.task_chains = emptyChains;
                var emptySeq:Object = {};
                emptySeq["主线"] = [];
                taskUtil.task_in_chains_by_sequence = emptySeq;
                _root.tasks_to_do = [];
                _root.tasks_finished = {};
                var zeroProgress:Object = {};
                zeroProgress["主线"] = 0;
                _root.task_chains_progress = zeroProgress;
                _root.存档系统 = {dirtyMark:false};
                sys.infrastructure = {};
                notices = [];
                _root.AddTask(70001);
                check(sys.infrastructure["前线调度板"] === 0 && notices.length == 1
                        && notices[0].indexOf("前线调度板") >= 0 && _root.存档系统.dirtyMark === true,
                    "AddTask auto-discovers infraLevel infrastructure at level 0 with discovery notice");

                _root.tasks_to_do = [];
                sys.infrastructure = {};
                sys.infrastructure["前线调度板"] = 1;
                notices = [];
                _root.AddTask(70001);
                check(sys.infrastructure["前线调度板"] === 1 && notices.length == 0,
                    "AddTask preserves existing upgraded infra level without duplicate discovery notice");

                // 检查任务数据完整性对已接取旧档静默补齐发现态，不弹提示、不误标 dirtyMark
                sys.infrastructure = {};
                notices = [];
                _root.存档系统 = {dirtyMark:false};
                _root.检查任务数据完整性();
                check(sys.infrastructure["前线调度板"] === 0 && notices.length == 0
                        && _root.存档系统.dirtyMark === false,
                    "检查任务数据完整性 silently restores missing infraLevel discovery for active saves without dirtying");
                // 与旧 SOL 归一化相同的条目。交付门必须独立于地图的准入判定。
                _root.taskCompleteCheck = savedRoot.taskCompleteCheck;
                var oldFinishError = _root._lastTaskFinishError;
                var legacy:Object = {id:54, admissionStageObjectivesUnknown:true, requirements:{stages:[], note:"keep"}};
                infraTasks[54] = {id:54, title:"legacy", finish_requirements:[], rewards:[]};
                _root.tasks_to_do = [legacy];
                try {
                    check(!_root.taskCompleteCheck(0) && _root.FinishTask(0) === false
                            && _root._lastTaskFinishError == "not_satisfied" && _root.tasks_to_do[0] === legacy,
                        "unknown legacy objective cannot release a task reward");
                } finally {
                    _root._lastTaskFinishError = oldFinishError;
                }
                _root.检查任务数据完整性();
                check(legacy.admissionStageObjectivesUnknown === true && !_root.taskCompleteCheck(0)
                        && _root.存档系统.dirtyMark === false,
                    "missing task data cannot turn uncertainty into a clear");
                infraTasks[54].finish_requirements = ["压制摇滚公园#简单"];
                _root.检查任务数据完整性();
                var goal:Object = legacy.requirements.stages[0];
                check(legacy.admissionStageObjectivesUnknown == undefined && legacy.requirements.stages.length == 1
                        && goal.name == "压制摇滚公园" && goal.difficulty == "简单" && legacy.requirements.note == "keep"
                        && _root.存档系统.dirtyMark === true && !_root.taskCompleteCheck(0),
                    "legacy task recovers one visible catalog objective and retains extensions");
                _root.存档系统.dirtyMark = false;
                _root.检查任务数据完整性();
                check(_root.存档系统.dirtyMark === false && legacy.requirements.stages[0] === goal,
                    "second integrity pass preserves the pending objective");
                _root.FinishStage("据点M","简单",true);
                check(!_root.taskCompleteCheck(0), "unrelated clear cannot satisfy the recovered task");
                _root.FinishStage("压制摇滚公园","冒险",true);
                _root.存档系统.dirtyMark = false;
                _root.检查任务数据完整性();
                check(legacy.requirements.stages.length == 0 && _root.taskCompleteCheck(0) === true
                        && _root.存档系统.dirtyMark === false,
                    "real higher difficulty clear satisfies the recovered task and stays cleared");
            } finally {
                if (liveMc != null) liveMc.removeMovieClip();
                if (deadMc != null) deadMc.removeMovieClip();
                restoreFields(sys, ["dict", "infrastructure", "_stageTargets", "刷新场景基建元件"], savedSysFields);
                restoreFields(taskUtil, ["tasks", "task_chains", "task_in_chains_by_sequence"], savedInfraUtil);
                restoreFields(_root,
                    ["基建系统", "天气系统", "发布消息", "金钱", "捕获玩家物资快照", "恢复玩家物资快照",
                     "开始玩家物资事务", "标记玩家物资存档脏", "提交玩家物资事务", "结算玩家物资事务异常",
                     "记录玩家货币变化", "平板回执", "是否达成任务检测", "存档系统",
                     "tasks_to_do", "tasks_finished", "task_chains_progress"],
                    savedInfraRoot);
            }
        } catch(error) { _failed++; trace("[FAIL] unexpected task panel test exception: " + error); }
        finally {
            bridge.snapshot = oldSnapshot; bridge.endpoint = oldEndpoint; bridge.taskNpcLabel = oldNpcLabel;
            mapPanel.navigateToTask = oldNavigateToTask;
            restoreFields(panel, ["_json"], savedPanel);
            restoreFields(taskUtil, ["tasks"], savedUtil);
            restoreFields(_root, ["server", "tasks_to_do", "taskCompleteCheck"], savedRoot);
        }
        trace("TaskPanelServiceTest Tests Passed: " + _passed);
        trace("TaskPanelServiceTest Tests Failed: " + _failed);
        trace("=== TaskPanelServiceTest end ===");
    }
}
