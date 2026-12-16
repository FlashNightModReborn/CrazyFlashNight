import org.flashNight.arki.scene.WaveSpawner;

/**
 * WaveSpawnWheel 类：一个简化的单级时间轮，用于高效管理和调度定时任务。
 * 适用于高频、固定循环任务场景，且所有任务执行同一函数。
 */
class org.flashNight.arki.scene.WaveSpawnWheel {
    public static var instance:WaveSpawnWheel; // 单例引用
    private var waveSpawner:WaveSpawner; // WaveSpawner单例

    private var slots:Array; // 默认时间轮槽位数组，每个槽位存储一个参数包装对象数组
    private var currentPointer:Number = 0; // 当前指针，指向当前处理的槽位
    private var wheelSize:Number = 60; // 时间轮的大小，固定为60

    private var longDelaySlot:Array; // 长时间任务槽，处理延迟大等于6000毫秒的任务

    private var minHeap:Array; // 兼容名称：实际是 LIFO 快速栈，保持无阻塞时的原投放顺序
    private var minHeapSpeed:Number = 5; // 快速栈与重试链共享的每游戏拍尝试预算
    private var fastFrame:Number = 0;
    private var retryFrames:Number = 30; // 30 个有效 minHeapTick，暂停不推进；不用墙钟
    private var retryHead:Object;
    private var retryTail:Object;
    private var retryCount:Number = 0;

    // spawn 可同步引起暂停、失败、过图或同一单例重新 init。
    private var runIdentity:Object;
    private var pendingSlot:Array;
    private var pendingSlotIndex:Number = 0;
    private var pendingLongIndex:Number = -1;

    private var eventDict:Object; // 事件字典，处理通过事件驱动的任务
    private var eventCallbacks:Object;
    private var eventDispatcher:Object;

    public static function getInstance():WaveSpawnWheel {
        return instance || (instance = new WaveSpawnWheel());
    }

    /**
     * 构造函数（私有）
     */
    private function WaveSpawnWheel() {
    }

    /**
     * 初始化时间轮。
     * wheelSize固定为60，不需要自定义。
     */
    public function init():Void{
        clear();
        this.waveSpawner = WaveSpawner.instance;
        this.runIdentity = {};
        this.slots = new Array(this.wheelSize);
        this.currentPointer = 0;

        this.longDelaySlot = [];
        this.minHeap = [];
        this.fastFrame = 0;

        this.eventDict = {};
        this.eventCallbacks = {};
        this.eventDispatcher = this.waveSpawner.gameworld.dispatcher;
    }
    
    public function clear():Void{
        // 先退休身份，事件分发栈上已捕获的旧回调也不能进入新场景。
        this.runIdentity = null;
        for (var eventName:String in this.eventCallbacks) {
            this.eventDispatcher.unsubscribe(eventName, this.eventCallbacks[eventName], this);
        }
        this.slots = null;
        this.longDelaySlot = null;
        this.minHeap = null;
        this.retryHead = null;
        this.retryTail = null;
        this.retryCount = 0;
        this.pendingSlot = null;
        this.pendingSlotIndex = 0;
        this.pendingLongIndex = -1;
        this.fastFrame = 0;
        this.currentPointer = 0;
        this.eventDict = null;
        this.eventCallbacks = null;
        this.eventDispatcher = null;
    }

    /**
     * 完整清理方法（幂等）
     * 断开所有循环引用
     * 用于游戏重启时的彻底清理
     */
    public function dispose():Void {
        clear();
        // 断开与WaveSpawner的循环引用
        this.waveSpawner = null;
    }

    /**
     * 重置单例状态（用于游戏重启后重新初始化）
     */
    public function reset():Void {
        dispose();
    }

    /**
     * 获取时间轮的当前状态，包括当前指针位置、轮大小和每个槽位的任务数量。
     * WaveSpawnWheel不使用节点池，因此不包含节点池信息。
     *
     * @return 一个包含时间轮状态信息的对象。
     */
    public function getTimeWheelStatus():Object {
        var paramCounts:Array = new Array(this.wheelSize); // 存储每个槽位的参数数量
        for (var i:Number = 0; i < this.wheelSize; i++) {
            if (this.slots[i] == null) {
                paramCounts[i] = 0; // 如果槽位为空，参数数量为 0
            } else {
                paramCounts[i] = this.slots[i].length; // 获取槽位中的参数数量 (数组长度)
            }
        }
        return {
            currentPointer: this.currentPointer, // 当前指针位置
            wheelSize: this.wheelSize, // 时间轮的大小
            paramCounts: paramCounts, // 每个槽位的参数数量
            fastCount: this.minHeap.length,
            retryCount: this.retryCount,
            fastFrame: this.fastFrame,
            retryFrames: this.retryFrames,
            pendingSlotIndex: this.pendingSlotIndex,
            pendingLongIndex: this.pendingLongIndex
        };
    }

    /**
     * 获取时间轮的当前数据，包括当前指针位置和轮大小。
     *
     * @return 一个包含当前指针和轮大小的对象。
     */
    public function getTimeWheelData():Object {
        return { 
            currentPointer: this.currentPointer, // 当前指针位置
            wheelSize: this.wheelSize // 时间轮的大小
        };
    }

    /**
     * 内部辅助方法，用于将包装后的参数（包含原始参数和延迟信息）添加到指定槽位。
     *
     * @param wrapper 包含 {param: Object, delay: Number, slotIndex: Number} 的包装对象。
     */
    private function _addToSlot(wrapper:Object, delay:Number):Void {
        if(!(delay > 0)) delay = wrapper.interval;
        // 规范化延迟，确保 slotIndex 非负且小于 wheelSize
        // (currentPointer + ((delay % wheelSize) + wheelSize) % wheelSize) % wheelSize
        // 这里的 ((delay % wheelSize) + wheelSize) % wheelSize 是为了确保结果为正数，即使 delay 是负数
        var slotIndex:Number = (this.currentPointer + ((delay % this.wheelSize) + this.wheelSize) % this.wheelSize) % this.wheelSize;

        // 获取槽位，如果槽位未初始化则创建新的数组
        if (this.slots[slotIndex] == null) {
            this.slots[slotIndex] = new Array();
        }
        // 将包装后的参数添加到槽位的数组中
        this.slots[slotIndex].push(wrapper);
        // wrapper.slotIndex = slotIndex; // 记录包装对象所在的槽位索引
    }

    /**
     * 内部辅助方法，用于将包装后的参数（包含原始参数和延迟信息）添加到长时间任务槽。
     *
     * @param wrapper 包装对象。
     */
    private function _addToLongDelaySlot(wrapper:Object, delay:Number):Void {
        if(!(delay > 0)) delay = wrapper.interval;
        // 将包装后的参数添加长时间任务列表中
        wrapper.delayCount = (delay / 10) | 0;
        this.longDelaySlot.push(wrapper);
    }

    /**
     * 内部辅助方法，用于将包装后的参数（包含原始参数和延迟信息）添加到最小堆。
     *
     * @param wrapper 包装对象。
     */
    private function _addToMinHeap(wrapper:Object):Void {
        this.minHeap.push(wrapper);
    }

    /**
     * 添加定时器。
     *
     * @param delay 延迟的时间步数。
     */
    public function addTask(quantity:Number, interval:Number, delay:Number, attribute, index:Number, waveIndex:Number):Void {
        if (this.runIdentity == null) return;
        quantity = Number(quantity);
        interval = Number(interval);
        delay = Number(delay);
        if ((quantity - quantity) != 0 || quantity < 0 || quantity > 2147483647 || quantity != Math.floor(quantity)
            || (interval - interval) != 0 || interval < 0 || (delay - delay) != 0 || delay < 0) {
            this.waveSpawner.failSpawnConfiguration("invalid Quantity/Interval/Delay", waveIndex, index);
            return;
        }
        // Quantity=0 是现役配置的显式禁用条目；既不生成也不创建任务。
        if (quantity == 0) return;
        interval = interval / 100;
        delay = delay / 100 + interval;
        if (delay > 2147483647) {
            this.waveSpawner.failSpawnConfiguration("scheduler delay exceeds Int32 range", waveIndex, index);
            return;
        }
        // 创建一个包装对象，包含原始参数和用于重新调度的延迟信息
        var wrapper:Object = {
            quantity:quantity,
            spawnOrdinal:0,
            interval:interval | 0,
            attribute: attribute,
            index: index,
            waveIndex: waveIndex
        };

        if(delay <= 1){
            // 如果 interval 小等于100（0.1秒），则加入最小堆
            this._addToMinHeap(wrapper);
        }else if(delay < this.wheelSize){
            // 如果 interval 小于6000（6秒），则加入任务槽
            delay = delay | 0;
            this._addToSlot(wrapper, delay);
        }else{
            // 如果 interval 大于6000（6秒），则加入长时间任务槽
            delay = delay | 0;
            this._addToLongDelaySlot(wrapper, delay);
        }
    }

    /**
     * 移除定时器。
     * 遍历所有槽位，找到与给定 `param` 对象严格相等的任务并移除。
     * 注意：`param` 必须是当初调用 `addTask` 时传入的同一个对象实例。
     *
     * @param param 要移除的任务参数对象。
     */
    public function removeTask(param:Object):Void {
        var wrapper:Object;
        for (var i:Number = 0; i < this.wheelSize; i++) { // 遍历所有槽位
            var slot:Array = this.slots[i];
            if (slot != null) { // 如果槽位中有参数
                for (var j:Number = 0; j < slot.length; j++) {
                    wrapper = slot[j];
                    if (wrapper.param === param) { // 找到匹配的参数 (使用严格相等检查对象引用)
                        slot.splice(j, 1); // 从数组中移除
                        // 如果槽位变空，可以将其设为 null 节省内存，避免空数组占用
                        if (slot.length == 0) {
                            this.slots[i] = null;
                        }
                        return; // 成功移除后退出函数
                    }
                }
            }
        }
    }


    private function canTick(identity:Object):Boolean {
        return identity != null && identity === this.runIdentity && _root.暂停 !== true
            && this.waveSpawner.gameworld.__stageIntroExecutionHeld !== true
            && this.waveSpawner.isCurrentScene();
    }

    /** 容量暂拒只移动原 wrapper；不用普通槽承接阻塞洪峰，也不复制 attribute。 */
    private function queueRetry(wrapper:Object):Void {
        wrapper.retryAt = this.fastFrame + this.retryFrames;
        wrapper.retryNext = null;
        if (this.retryTail == null) this.retryHead = wrapper;
        else this.retryTail.retryNext = wrapper;
        this.retryTail = wrapper;
        this.retryCount++;
    }

    private function takeRetry():Object {
        var wrapper:Object = this.retryHead;
        this.retryHead = wrapper.retryNext;
        if (this.retryHead == null) this.retryTail = null;
        wrapper.retryNext = null;
        this.retryCount--;
        return wrapper;
    }

    /**
     * 每3帧一次。暂停中断保留原槽及游标，由 WaveSpawner 同一拍的 phase 继续。
     * false 表示尚未完成此子步；不回拨指针，也不再次执行已提交的条目。
     */
    public function slotTick():Boolean {
        var identity:Object = this.runIdentity;
        if (!canTick(identity)) return false;
        var tasks:Array = this.pendingSlot;
        if (tasks == null) {
            tasks = this.slots[this.currentPointer];
            this.slots[this.currentPointer] = null;
            this.currentPointer = (this.currentPointer + 1) % this.wheelSize;
            this.pendingSlot = tasks;
            this.pendingSlotIndex = 0;
        }
        var spawner:WaveSpawner = this.waveSpawner;
        if (tasks != null) {
            while (this.pendingSlotIndex < tasks.length) {
                if (!canTick(identity)) return false;
                var wrapper:Object = tasks[this.pendingSlotIndex];
                var accepted:Boolean = spawner.spawn(wrapper.attribute, wrapper.index, wrapper.waveIndex, wrapper.quantity, wrapper.spawnOrdinal);
                if (identity !== this.runIdentity || !spawner.isCurrentScene()) return false;
                if (accepted) {
                    wrapper.quantity--;wrapper.spawnOrdinal++;
                } else if (_root.暂停 === true || spawner.gameworld.__stageIntroExecutionHeld === true) {
                    return false;
                }
                this.pendingSlotIndex++;
                if (wrapper.quantity > 0) this._addToSlot(wrapper);
            }
        }
        this.pendingSlot = null;
        this.pendingSlotIndex = 0;
        return true;
    }

    /**
     * 每有效游戏拍至多5次 spawn。无阻塞时仍按 LIFO 连续消费当前任务。
     * 拒绝项离栈进入 FIFO，至少30拍再试；有快任务时每拍为到期重试保留1次。
     * 若入链时前面有 B 项，最迟30+B个有效快拍重新获得尝试（新任务不能插队）。
     */
    public function minHeapTick():Void {
        var identity:Object = this.runIdentity;
        if (!canTick(identity)) return;
        this.fastFrame++;
        var stack:Array = this.minHeap;
        var spawner:WaveSpawner = this.waveSpawner;
        var permitRetry:Boolean = true;
        for (var i:Number = 0; i < this.minHeapSpeed; i++) {
            if (!canTick(identity)) return;
            var fromRetry:Boolean = this.retryHead != null && this.retryHead.retryAt <= this.fastFrame
                && (permitRetry || stack.length == 0);
            var wrapper:Object;
            if (fromRetry) {
                wrapper = takeRetry();
                permitRetry = false;
            } else if (stack.length > 0) {
                wrapper = stack.pop();
            } else {
                return;
            }
            var accepted:Boolean = spawner.spawn(wrapper.attribute, wrapper.index, wrapper.waveIndex, wrapper.quantity, wrapper.spawnOrdinal);
            if (identity !== this.runIdentity || !spawner.isCurrentScene()) return;
            if (accepted) {
                wrapper.quantity--;wrapper.spawnOrdinal++;
                if (wrapper.quantity > 0) stack.push(wrapper);
            } else if (_root.暂停 === true || spawner.gameworld.__stageIntroExecutionHeld === true) {
                // 暂停造成的未提交不是容量拒绝，不追加30拍退避。
                if (fromRetry) {
                    wrapper.retryNext = this.retryHead;
                    this.retryHead = wrapper;
                    if (this.retryTail == null) this.retryTail = wrapper;
                    this.retryCount++;
                } else stack.push(wrapper);
                return;
            } else {
                queueRetry(wrapper);
            }
        }
    }

    /** 每30帧一次；同栈暂停时保存逆序游标，恢复不重复减已处理任务的余延迟。 */
    public function longDelaySlotTick():Boolean {
        var identity:Object = this.runIdentity;
        if (!canTick(identity)) return false;
        var tasks:Array = this.longDelaySlot;
        if (this.pendingLongIndex < 0) this.pendingLongIndex = tasks.length - 1;
        var spawner:WaveSpawner = this.waveSpawner;
        while (this.pendingLongIndex > -1) {
            if (!canTick(identity)) return false;
            var i:Number = this.pendingLongIndex;
            var wrapper:Object = tasks[i];
            wrapper.delayCount--;
            if (wrapper.delayCount <= 0) {
                var accepted:Boolean = spawner.spawn(wrapper.attribute, wrapper.index, wrapper.waveIndex, wrapper.quantity, wrapper.spawnOrdinal);
                if (identity !== this.runIdentity || !spawner.isCurrentScene()) return false;
                if (accepted) {
                    wrapper.quantity--;wrapper.spawnOrdinal++;
                } else if (_root.暂停 === true || spawner.gameworld.__stageIntroExecutionHeld === true) {
                    wrapper.delayCount++;
                    return false;
                }
                if (wrapper.quantity > 0) {
                    if (wrapper.interval >= this.wheelSize) {
                        wrapper.delayCount = (wrapper.interval / 10) | 0;
                    } else {
                        tasks.splice(i, 1);
                        this._addToSlot(wrapper);
                    }
                } else tasks.splice(i, 1);
            }
            this.pendingLongIndex--;
        }
        return true;
    }


    public function subscribeSpawnEvent(quantity:Number, interval:Number, delay:Number, attribute, index:Number, waveIndex:Number, eventInfo:Object):Void{
        if (this.runIdentity == null) return;
        var eventName:String = eventInfo.EventName;
        if(eventDict[eventName] == null){
            eventDict[eventName] = [];
            var callback:Function = createEventCallback(eventName, this.runIdentity);
            eventCallbacks[eventName] = callback;
            if (eventDispatcher.subscribe(eventName, callback, this) !== true) {
                this.waveSpawner.failSpawnConfiguration("spawn event subscription rejected", waveIndex, index);
                return;
            }
        }
        eventDict[eventName].push({
            quantity: quantity,
            interval: interval,
            delay: delay,
            attribute:attribute,
            index: index,
            waveIndex: waveIndex,
            parameters: eventInfo.Parameters ? eventInfo.Parameters : null
        });
    }

    private function createEventCallback(eventName:String, identity:Object):Function {
        return function():Void {
            if (this.runIdentity === identity) this.handleEvent(eventName, arguments);
        };
    }

    private function handleEvent(eventName:String, args:FunctionArguments):Void{
        var identity:Object = this.runIdentity;
        if (identity == null || !this.waveSpawner.isCurrentScene()) return;
        var eventList = eventDict[eventName];
        var event:Object;
        var i:Number;
        var j:Number;
        var checkParameter:Boolean;
        for(i = eventList.length - 1; i > -1; i--){
            event = eventList[i];
            // 检查所有参数是否对应
            checkParameter = true;
            if(event.parameters.length > 0){
                for(j = 0; j < event.parameters.length; j++){
                    if(event.parameters[j] != args[j]) {
                        checkParameter = false;
                        break;
                    }
                }
            }
            if(checkParameter){
                // 检测通过，执行并销毁事件
                addTask(event.quantity, event.interval, event.delay, event.attribute, event.index, event.waveIndex);
                if (identity !== this.runIdentity) return;
                eventList.splice(i,1);
            }
        }
    }
}
