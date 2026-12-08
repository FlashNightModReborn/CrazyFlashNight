import org.flashNight.neur.ScheduleTimer.CooldownWheel;
import org.flashNight.neur.Event.EventBus;

/**
 * @class org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel
 *
 * @description
 * 以高性能的 CooldownWheel 为"内核"的增强时间轮（AS2）。
 * 保持对既有 EnhancedCooldownWheel API 的 100% 向前兼容：
 *   - addTask(callback, intervalMs, repeatCount, ...args): Number
 *   - addDelayedTask(delay, callback, ...args): Number
 *   - addGameFrameTask(callback, delayFrames, args): Number // 现役 gameFrame 动态帧期限
 *   - removeTask(taskId): Void
 *   - add(delay, callback): Void              // 直通底层（帧为单位）
 *   - reset(): Void
 *   - getActiveTaskCount(): Number
 *
 * 说明：
 *   - 旧毫秒 API 由 CooldownWheel.I() 的 raw 帧驱动，原有调用者合同不变。
 *   - 新 gameFrame API 复用被动 CooldownWheel；只由 ServerManager 的现役有效帧驱动。
 *   - repeatCount === true 视为"无限重复"；repeatCount > 0 表示总执行次数（含本次）。
 *   - [FIX v1.4] 统一与重型框架 TaskManager 的语义：true=无限，Number=有限次数。
 *   - 所有回调以 apply(null, args) 形式调用，支持可变参数。
 *
 * ========== 重要限制 ==========
 * 【旧毫秒 API 的最大延迟/间隔限制】: 由于底层使用 CooldownWheel（128槽位时间轮），
 * intervalMs 和 delay 转换为帧数后必须 ≤ 127 帧（约4.2秒@30FPS）。
 * 超过此限制的任务会因位运算回环而执行时间不可预测。
 *
 * 旧时间域的更长延迟请使用 TaskManager + CerberusScheduler。
 * addGameFrameTask 支持 1..60000 帧，复用同一节点按最多127帧分段，不改变旧 API 合同。
 *
 * 【契约】: 回调函数不得抛出异常。AS2 本身对 null/undefined 已是静默失败；
 * 真正 throw 的回调应当被视为逻辑错误，由调用方保证。
 * ==============================
 */
class org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel {
    // =====================================================================
    // 单例
    // =====================================================================

    /**
     * 全局实例（保持字段名以兼容旧代码）。
     */
    public static var inst:EnhancedCooldownWheel;

    /**
     * 获取 EnhancedCooldownWheel 的全局单例。
     */
    public static function I():EnhancedCooldownWheel {
        return inst || (inst = new EnhancedCooldownWheel());
    }

    // =====================================================================
    // 配置与字段
    // =====================================================================

    /**
     * 每帧毫秒数（用于将毫秒转换为帧数）。默认 30FPS（约33.33毫秒/帧）。
     *
     * 【配置说明 - FIX v1.2 文档补充】
     * 此参数决定了 addTask/addDelayedTask 中毫秒到帧数的转换精度。
     * 必须与实际运行帧率保持一致，否则会导致任务执行时间偏差。
     *
     * 使用示例：
     * - 30 FPS 环境（默认）: 每帧毫秒 = 1000 / 30 ≈ 33.33
     * - 60 FPS 环境: EnhancedCooldownWheel.I().每帧毫秒 = 1000 / 60;
     *
     * 注意：底层 CooldownWheel 有 128 帧的硬限制，因此：
     * - 30 FPS 时最大延迟约 4233 毫秒（127 帧 × 33.33ms）
     * - 60 FPS 时最大延迟约 2117 毫秒（127 帧 × 16.67ms）
     */
    public var 每帧毫秒:Number = 1000 / 30;

    /**
     * 任务自增ID。
     */
    private var nextTaskId:Number = 1;

    /**
     * 活跃任务表：taskId -> TaskNode
     */
    private var activeTasks:Object;

    /**
     * 底层高性能时间轮（内核）。
     */
    private var fastWheel:CooldownWheel;

    // 与 UI/raw 帧轮共享实现；只由现役 ServerManager.gameFrame 驱动。
    private var gameWheel:CooldownWheel;
    private var lastGameFrame:Number = -1;

    // =====================================================================
    // 构造与内部结构
    // =====================================================================

    /**
     * 私有构造：请通过 I() 获取。
     */
    private function EnhancedCooldownWheel() {
        this.fastWheel = CooldownWheel.I();
        this.activeTasks = {};
        if (org.flashNight.arki.input.IsolatedInputPolicy.forbidsLegacyDrivers()) {
            this.addTask = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
            this.addDelayedTask = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
            this.add = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
            this.addOrUpdateTask = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
            this.addGameFrameTask = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
        }
    }

    /** 读取既有有效战斗帧；没有独立累加器、墙钟或 raw-frame 回退。 */
    public static function nowGameFrame():Number {
        return _root.server.gameFrame;
    }

    /**
     * 首次使用时才创建被动轮/订阅。绝对期限入槽消除同拍注册的顺序依赖。
     * 128 槽只保存最多 127 帧的一段，长周期复用同一 node/trigger 分段。
     * 回调返回 1..60000 的整数延迟继续；0/无效返回退休。
     */
    public function addGameFrameTask(callback:Function, delayFrames:Number, args:Array):Number {
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (typeof callback != "function" || typeof delayFrames != "number"
                || (delayFrames - delayFrames) != 0 || !(delayFrames > 0)
                || delayFrames > 60000 || delayFrames != (delayFrames >> 0)
                || typeof frame != "number" || (frame - frame) != 0 || frame < 0
                || frame > 9007199254680991 || frame != Math.floor(frame)) return null;
        if (gameWheel == null) {
            gameWheel = CooldownWheel.createDriven();
            lastGameFrame = frame;
            EventBus.getInstance().subscribe("frameUpdate", this.onGameFrame, this);
        }
        var taskId:Number = nextTaskId++;
        var task:Object = {};
        task.id = taskId;
        task.callback = callback;
        task.args = args || [];
        task.isActive = true;
        task.deadline = frame + delayFrames;
        var self:EnhancedCooldownWheel = this;
        var nodeRef:Object = task;
        task.trigger = function():Void {
            if (!nodeRef.isActive) return;
            self.executeGameTrigger(nodeRef);
        };
        activeTasks[taskId] = task;
        gameWheel.addAt(frame + (delayFrames > 127 ? 127 : delayFrames), task.trigger);
        return taskId;
    }

    /** 只观察 ServerManager 本拍已经采样过的有效帧，不重新采样暂停。 */
    private function onGameFrame():Void {
        var server:Object = _root.server;
        var frame:Number = server.gameFrame;
        if (!server.gameFrameAdvanced || frame == lastGameFrame) return;
        lastGameFrame = frame;
        gameWheel.tickAt(frame);
    }

    private function executeGameTrigger(node:Object):Void {
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        var remaining:Number = node.deadline - frame;
        if (remaining > 0) {
            gameWheel.addAt(frame + (remaining > 127 ? 127 : remaining), node.trigger);
            return;
        }
        var delayFrames:Number = node.callback.apply(null, node.args);
        // 回调可取消自己、切图失活全部任务或 reset 后创建同 ID 的新任务。
        if (!node.isActive) return;
        if (typeof delayFrames != "number" || (delayFrames - delayFrames) != 0
                || !(delayFrames > 0) || delayFrames > 60000
                || delayFrames != (delayFrames >> 0) || frame > 9007199254680991) {
            cleanupTask(node, node.id);
            return;
        }
        node.deadline = frame + delayFrames;
        gameWheel.addAt(frame + (delayFrames > 127 ? 127 : delayFrames), node.trigger);
    }

    /**
     * [FIX v1.2] 任务节点结构体（Object 约定字段）：
     *   id:Number
     *   callback:Function
     *   args:Array
     *   interval:Number        // 帧
     *   isRepeating:Boolean
     *   remainingCount          // true=无限, Number>0=剩余次数
     *   isActive:Boolean
     *   trigger:Function       // [NEW] 缓存的触发闭包，避免每次调度都创建新闭包
     *
     * [FIX v1.3.2] trigger 闭包直接持有 node 引用，检查 isActive 标志。
     * 解决 AS2 中 delete activeTasks[taskId] 后属性访问的边界行为问题。
     */
    private function createTaskNode(id:Number, callback:Function, args:Array,
                                    interval:Number, isRepeating:Boolean):Object {
        var node:Object = {};
        node.id = id;
        node.callback = callback;
        node.args = args || [];
        node.interval = interval;
        node.isRepeating = isRepeating;
        node.remainingCount = true; // 默认无限（由外部根据需要赋值）
        node.isActive = true;

        // [FIX v1.3.2] 闭包直接持有 node 引用，在触发时检查 isActive
        // 这比依赖 activeTasks[taskId] 查找更可靠
        var self:EnhancedCooldownWheel = this;
        var nodeRef:Object = node;
        node.trigger = function():Void {
            if (!nodeRef.isActive) return;
            self._executeTrigger(nodeRef);
        };

        return node;
    }

    /**
     * [FIX v1.2] 把任务在 N 帧后交给内核触发。
     * 使用缓存的闭包而非每次创建新闭包，实现零分配调度。
     */
    private function scheduleExecution(task:Object, delayFrames:Number):Void {
        // 直接使用缓存的 trigger，无需创建新闭包
        fastWheel.add(delayFrames, task.trigger);
    }

    /**
     * [FIX v1.3.2] 由闭包直接调用的执行逻辑（接收 node 引用）。
     *
     * 与旧版 _executeTask(taskId) 的核心区别：
     * - 闭包直接持有 node 引用，无需通过 activeTasks[taskId] 查找
     * - isActive 检查在闭包入口处完成，此处无需重复检查
     * - 解决了 AS2 中 delete 后属性访问的边界行为问题
     *
     * @param node 任务节点对象（由闭包直接传入）
     */
    private function _executeTrigger(node:Object):Void {
        // 执行回调
        node.callback.apply(null, node.args);

        // 检查任务是否在回调中被移除
        if (!node.isActive) return;

        if (!node.isRepeating) {
            // 一次性任务：收尾并移除
            cleanupTask(node, node.id);
            return;
        }

        // [FIX v1.4] 重复任务：remainingCount === true 表示无限，Number 为剩余总次数
        if (node.remainingCount !== true) {
            node.remainingCount -= 1;
            if (node.remainingCount <= 0) {
                cleanupTask(node, node.id);
                return;
            }
        }

        // 继续下一次调度
        scheduleExecution(node, node.interval);
    }

    /**
     * [v1.3] 清理任务（内部方法）。
     * 同时清理 activeTasks 和 taskLabel 映射。
     */
    private function cleanupTask(task:Object, taskId:Number):Void {
        task.isActive = false;
        if (activeTasks[taskId] === task) delete activeTasks[taskId];

        // [v1.3] 清理 taskLabel 映射
        if (task.labelObj && task.labelName && task.labelObj.taskLabel[task.labelName] === taskId) {
            delete task.labelObj.taskLabel[task.labelName];
        }
    }

    // =====================================================================
    // 对外 API（保持完全向前兼容）
    // =====================================================================

    /**
     * 添加重复任务（毫秒级 API，保持兼容）。
     *
     * 【重要契约】:
     * - intervalMs 转换为帧后必须 ≤ 127，约4233ms@30FPS
     * - 回调不得抛出异常
     *
     * @param callback    回调函数
     * @param intervalMs  间隔毫秒（将换算为帧，至少 1 帧，最大约4233ms）
     * @param repeatCount 总执行次数；true=无限，Number>0=有限次数
     * @param ...args     透传给回调的参数
     * @return            任务ID
     */
    public function addTask(callback:Function, intervalMs:Number, repeatCount):Number {
        var args:Array = [];
        var n:Number = arguments.length;
        for (var i:Number = 3; i < n; i++) args[args.length] = arguments[i];

        // 【契约】: intervalFrames 必须 ≤ 127，超出范围由调用方负责，详见类文档
        // 【Never-Early原则】: ceiling bit-op 向上取整，确保任务不会提前触发
        var _r:Number = intervalMs / 每帧毫秒;
        var _f:Number = _r >> 0;
        var intervalFrames:Number = (_f + (_r > _f)) || 1;
        if (intervalFrames < 1) intervalFrames = 1; // 负值钳制：保持"负/零输入→1帧"契约

        var taskId:Number = nextTaskId++;
        var task:Object = createTaskNode(taskId, callback, args, intervalFrames, true);
        task.remainingCount = repeatCount; // true => 无限, Number => 有限次数

        activeTasks[taskId] = task;
        scheduleExecution(task, intervalFrames);
        return taskId;
    }

    /**
     * 添加一次性延迟任务（毫秒级 API，保持兼容）。
     *
     * 【重要契约】:
     * - delay 转换为帧后必须 ≤ 127，约4233ms@30FPS
     * - 回调不得抛出异常
     *
     * @param delay     延迟毫秒（将换算为帧，至少 1 帧，最大约4233ms）
     * @param callback  回调函数
     * @param ...args   透传给回调的参数
     * @return          任务ID
     */
    public function addDelayedTask(delay:Number, callback:Function):Number {
        var args:Array = [];
        var n:Number = arguments.length;
        for (var i:Number = 2; i < n; i++) args[args.length] = arguments[i];

        // 【契约】: delayFrames 必须 ≤ 127，超出范围由调用方负责，详见类文档
        // 【Never-Early原则】: ceiling bit-op 向上取整，确保任务不会提前触发
        var _r:Number = delay / 每帧毫秒;
        var _f:Number = _r >> 0;
        var delayFrames:Number = (_f + (_r > _f)) || 1;
        if (delayFrames < 1) delayFrames = 1; // 负值钳制

        var taskId:Number = nextTaskId++;
        var task:Object = createTaskNode(taskId, callback, args, 0, false);

        activeTasks[taskId] = task;
        scheduleExecution(task, delayFrames);
        return taskId;
    }

    /**
     * 取消任务（惰性删除，保持兼容）。
     * [FIX v1.3.2] 闭包直接检查 node.isActive，无需清空回调。
     */
    public function removeTask(taskId:Number):Void {
        var task:Object = activeTasks[taskId];
        if (task) cleanupTask(task, taskId);
    }

    /**
     * 与旧版保持一致：直通内核（单位：帧）。
     * 常用于"在 N 帧后执行一次回调"的高性能场景。
     *
     * 【注意】此方法不支持取消，直接透传到 CooldownWheel。
     */
    public function add(delay:Number, callback:Function):Void {
        fastWheel.add(delay, callback);
    }

    /**
     * 重置：清空所有任务并复位内核。
     */
    public function reset():Void {
        // 先退休闭包持有的节点；reset 在回调内部也不得复活旧任务。
        deactivateAll();
        fastWheel.reset();
        if (gameWheel != null) gameWheel.reset();
        lastGameFrame = EnhancedCooldownWheel.nowGameFrame();
        nextTaskId = 1;
    }

    /**
     * 失活全部受管任务（不触碰底层共享的 CooldownWheel 槽位）。
     *
     * 与 reset() 的区别：
     * - reset() 会连带 fastWheel.reset()，而 fastWheel 是与 add() 直通任务、
     *   UI 冷却任务等共享的全局 CooldownWheel，整轮清空会误伤其它系统。
     * - deactivateAll() 只把本类受管任务（activeTasks）逐个置 isActive=false 并清表，
     *   其 trigger 闭包到期时会因 isActive=false 静默跳过、不再重排程，
     *   遗留的死闭包会在 ≤128 帧内随时间轮自然清空。
     *
     * 【使用场景】场景切换：旧场景遗留的射击/特效循环任务必须停止，
     * 否则绑定已销毁单位的"孤儿循环"会跨场景累积；但不能整轮 reset
     * 误伤共享的 CooldownWheel。nextTaskId 保持单调递增、不复位。
     */
    public function deactivateAll():Void {
        for (var k:String in activeTasks) {
            var task:Object = activeTasks[k];
            task.isActive = false;
            // reset 会重用 ID；旧标签不得取消后来注册的同 ID 任务。
            if (task.labelObj && task.labelName && task.labelObj.taskLabel[task.labelName] === task.id) {
                delete task.labelObj.taskLabel[task.labelName];
            }
        }
        activeTasks = {};
    }

    /**
     * 当前活跃任务数量（测试/调试用）。
     */
    public function getActiveTaskCount():Number {
        var count:Number = 0;
        for (var k:String in activeTasks) count++;
        return count;
    }

    // =====================================================================
    // [v1.3] 生命周期管理 API
    // =====================================================================

    /**
     * 添加或更新带标签的任务（生命周期管理 API）。
     *
     * 在目标对象上维护 taskLabel 映射表，自动处理旧任务的移除。
     * 适用于需要"同一标签只保留最新任务"的场景（如射击后摇）。
     *
     * 【使用场景】
     * - 射击系统：同一武器的后摇任务只需保留最新的
     * - 技能系统：同一技能的冷却任务只需保留最新的
     * - 动画系统：同一动画的延迟回调只需保留最新的
     *
     * 【自动行为】
     * - 若 obj.taskLabel 不存在，自动创建并隐藏（ASSetPropFlags）
     * - 若同标签已有任务，自动移除旧任务后添加新任务
     * - 任务完成/移除时自动清理 taskLabel 中的记录
     *
     * @param obj         目标对象（用于存储 taskLabel）
     * @param labelName   任务标签名（如 "结束射击后摇"）
     * @param callback    回调函数
     * @param delayOrInterval  延迟/间隔毫秒数（≤4233ms@30FPS）
     * @param isRepeating 是否为重复任务（false=一次性延迟任务）
     * @param repeatCount 重复次数（仅 isRepeating=true 时有效，true=无限，Number>0=有限次数）
     * @param args        透传给回调的参数数组（可选）
     * @return            新任务ID
     */
    public function addOrUpdateTask(obj:Object, labelName:String,
                                    callback:Function, delayOrInterval:Number,
                                    isRepeating:Boolean, repeatCount,
                                    args:Array):Number {
        // 初始化 taskLabel 表（隐藏属性）
        if (!obj.taskLabel) {
            obj.taskLabel = {};
            _global.ASSetPropFlags(obj, ["taskLabel"], 1, false);
        }

        // 移除同标签的旧任务
        var existingId:Number = obj.taskLabel[labelName];
        if (existingId != undefined && existingId != null) {
            removeTask(existingId);
        }

        // 计算帧数
        // 【Never-Early原则】: ceiling bit-op 向上取整，确保任务不会提前触发
        var _r:Number = delayOrInterval / 每帧毫秒;
        var _f:Number = _r >> 0;
        var frames:Number = (_f + (_r > _f)) || 1;
        if (frames < 1) frames = 1; // 负值钳制

        // 创建任务
        var taskId:Number = nextTaskId++;
        var task:Object = createTaskNode(taskId, callback, args || [], frames, isRepeating);
        if (isRepeating) {
            task.remainingCount = repeatCount; // true => 无限, Number => 有限次数
        }

        // 记录标签映射
        obj.taskLabel[labelName] = taskId;

        // 保存引用以便任务完成时清理 taskLabel
        task.labelObj = obj;
        task.labelName = labelName;

        activeTasks[taskId] = task;
        scheduleExecution(task, frames);
        return taskId;
    }

    /**
     * 通过标签移除任务（生命周期管理 API）。
     *
     * @param obj        目标对象
     * @param labelName  任务标签名
     * @return           是否成功移除（false 表示任务不存在或已完成）
     */
    public function removeTaskByLabel(obj:Object, labelName:String):Boolean {
        if (!obj || !obj.taskLabel) return false;

        var taskId:Number = obj.taskLabel[labelName];
        if (taskId == undefined || taskId == null) return false;

        // 清理标签映射
        delete obj.taskLabel[labelName];

        // 移除任务
        var task:Object = activeTasks[taskId];
        if (task) {
            // [FIX v1.3.2] 闭包直接检查 node.isActive，无需清空回调
            task.isActive = false;
            delete activeTasks[taskId];
            return true;
        }
        return false;
    }

    /**
     * 手动推进时间轮一帧（测试/调试用）。
     *
     * 【使用场景】
     * - 单元测试中需要精确控制时间推进
     * - 调试时需要逐帧验证任务执行
     *
     * 【注意】
     * 正常运行时 CooldownWheel 由 onEnterFrame 自动驱动，
     * 无需手动调用此方法。此方法主要用于测试环境。
     */
    public function tick():Void {
        fastWheel.tick();
    }
}
