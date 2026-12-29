// 文件路径：org/flashNight/arki/unit/Action/Skill/ManualCooldownService.as
import org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffect;

/**
 * @class ManualCooldownService
 * @description 玩家手动技能、战技与药剂的共享冷却权威。
 *
 * 逻辑状态只保存在本类；玩家信息 XFL 中的旧进度条降级为可缺失、可重绑的投影。
 * 调度继续使用 CooldownWheel 的逐帧任务，因此保持暂停期间推进与跨场景存活语义。
 */
class org.flashNight.arki.unit.Action.Skill.ManualCooldownService {

    public static var FRAME_MS:Number = 33.33333;
    public static var WEAPON_SKILL_KEY:String = "weapon:shared";

    private static var states:Object = {};
    private static var hudRevision:Number = 0;
    public static function getHudRevision():Number { return hudRevision; }
    private static var renderers:Object = {};
    private static var schedulerForTests:Function = null;
    private static var nextGeneration:Number = 1;

    public static function quickSkillKey(slotIndex:Number):String {
        return "quick:" + slotIndex;
    }

    public static function drugKey(slotIndex:Number):String {
        return "drug:" + slotIndex;
    }

    public static function drugSwitchKey():String {
        return "drug:switch";
    }

    /**
     * 未装备（不在 1..12 号槽）技能的冷却通道。
     * 与 quick: / drug: / weapon: 并列互不干扰；已装备技能一律只走 quick:<槽>。
     */
    public static function skillKey(skillName:String):String {
        return "skill:" + skillName;
    }

    public static function isReady(key:String):Boolean {
        return getState(key).ready === true;
    }

    /**
     * 冷却开始后至少等待一个 CooldownWheel tick；重复 start 被权威层拒绝。
     */
    public static function start(key:String, durationMs:Number):Boolean {
        return startWithCompletion(key, durationMs, null);
    }

    /** 只在开始成功时登记，随该次冷却到期或复位执行一次。 */
    public static function startWithCompletion(key:String, durationMs:Number, onEnd:Function):Boolean {
        return startTracked(key, durationMs, onEnd, null);
    }

    /** 有独立墙钟的战技只能复位自己启动的那次冷却。普通对象不跨场景续存。 */
    public static function startTracked(key:String, durationMs:Number, onEnd:Function, owner:Object):Boolean {
        if (!isValidKey(key)) return false;

        var state:Object = getState(key);
        if (state.ready !== true) return false;
        state.owner = owner;

        var totalSteps:Number = Math.ceil(Number(durationMs) / FRAME_MS);
        if (isNaN(totalSteps) || totalSteps < 1) totalSteps = 1;

        hudRevision++;
        state.ready = false;
        state.totalSteps = totalSteps;
        state.currentStep = 0;
        state.generation = nextGeneration++;
        state.onEnd = onEnd;
        // Register the committed generation before an optional renderer can throw/reenter.
        scheduleNext(key, state.generation);
        syncRenderer(key, state);
        return true;
    }

    /**
     * 按逻辑 key 安全复位单个冷却。旧 generation 的排队 callback 会自动失效；
     * renderer 仍保持绑定并立即收到 ready 投影。
     */
    public static function resetOwned(key:String, owner:Object):Boolean {
        if (owner == null || !isValidKey(key)) return false;
        var state:Object = getState(key);
        return state.ready !== true && state.owner === owner && reset(key);
    }

    public static function reset(key:String):Boolean {
        if (!isValidKey(key)) return false;

        var state:Object = getState(key);
        state.ready = true;
        state.totalSteps = 0;
        state.currentStep = 0;
        hudRevision++;
        state.generation = nextGeneration++;
        runCompletion(state);
        syncRenderer(key, state);
        return true;
    }

    /**
     * 绑定/重绑旧 XFL 进度条。绑定只影响投影，不参与 isReady/start 判定。
     */
    public static function bindRenderer(key:String, renderer:Object):Boolean {
        if (!isValidKey(key) || !renderer) return false;

        if (renderers[key] !== renderer) {
            renderers[key] = renderer;
            renderer.__manualCooldownKey = key;
            if (!renderer.__manualCooldownAuthorityStarter) {
                renderer.__manualCooldownAuthorityStarter = function(durationMs:Number):Boolean {
                    return ManualCooldownService.start(String(this.__manualCooldownKey), durationMs);
                };
            }
        }
        renderer.__manualCooldownKey = key;
        if (renderer.冷却开始 !== renderer.__manualCooldownAuthorityStarter) {
            renderer.冷却开始 = renderer.__manualCooldownAuthorityStarter;
        }
        syncRenderer(key, getState(key));
        return true;
    }

    public static function unbindRenderer(key:String, renderer:Object):Void {
        if (renderers[key] === renderer) delete renderers[key];
    }

    public static function getSnapshot(key:String):Object {
        var state:Object = getState(key);
        return {
            key: key,
            ready: state.ready === true,
            totalSteps: state.totalSteps,
            currentStep: state.currentStep,
            progressPercent: getProgressPercent(state),
            animationFrame: getAnimationFrame(state)
        };
    }

    /**
     * HUD 专用批量只读投影。输出为调用方独占的平铺 [ready, current, total] 数组。
     * 不暴露权威 state 引用，也不计算旧 XFL/物品面板需要的进度与动画字段。
     * 缺失通道仍按 getSnapshot 的规则惰性初始化；原 getSnapshot 合同保持不变。
     */
    public static function writeHudSnapshot(keys:Array, output:Array):Void {
        var source:Object = states;
        var count:Number = keys.length;
        var offset:Number = 0;
        var state:Object;
        var key:String;
        var current:Number;
        var total:Number;
        for (var i:Number = 0; i < count; i++) {
            key = keys[i];
            state = source[key];
            if (!state) state = getState(key);
            current = Number(state.currentStep);
            total = Number(state.totalSteps);
            output[offset++] = state.ready === true ? 1 : 0;
            output[offset++] = (current - current) == 0 ? current : 0;
            output[offset++] = (total - total) == 0 ? total : 0;
        }
        output.length = offset;
    }

    /** 测试夹具注入：生产代码不得调用。 */
    public static function setSchedulerForTests(scheduler:Function):Void {
        schedulerForTests = scheduler;
    }

    /** 测试夹具复位：生产代码不得调用。 */
    public static function resetForTests():Void {
        hudRevision++;
        states = {};
        renderers = {};
        schedulerForTests = null;
        nextGeneration = 1;
    }

    public static function captureContinuation():Object {
        var rows:Array=[];
        for (var key:String in states) {
            var s:Object=states[key];
            if (!s.ready) rows.push({key:key,totalSteps:s.totalSteps,remainingSteps:s.totalSteps-s.currentStep});
        }
        var active:Object=TaurusBattleSkillEffect.captureActive();
        if (active === null || !org.flashNight.arki.scene.Cf6CheckpointRules.validCooldowns(rows,_root.技能表对象)) return null;
        return {cooldowns:rows,taurusActive:active};
    }
    public static function retireContinuation():Void {
        TaurusBattleSkillEffect.retireContext();
        for (var key:String in states) if (states[key].ready !== true) reset(key);
    }
    /** Synchronous restore: all channels, the new generation and its completion exist before the next wheel tick. */
    public static function restoreContinuation(rows:Array,active:Boolean,unit:Object):Boolean {
        if (!org.flashNight.arki.scene.Cf6CheckpointRules.validCooldowns(rows,_root.技能表对象) || typeof active != "boolean") return false;
        var shared:Boolean=false;
        for (var i:Number=0;i<rows.length;i++) if (rows[i].key === WEAPON_SKILL_KEY) shared=true;
        if (active && (!shared || unit.刀.name !== "光斧金牛" || unit.刀 !== _root.物品栏.装备栏.getItem("刀"))) return false;
        retireContinuation();
        try {
            var finish:Function=null;
            if (active) {
                finish=TaurusBattleSkillEffect.restoreActive(unit);
                if (finish == null) return false;
            }
            for (i=0;i<rows.length;i++) {
                var row:Object=rows[i], s:Object=getState(row.key);
                s.owner=null;
                s.ready=false;
                s.totalSteps=row.totalSteps;
                s.currentStep=row.totalSteps-row.remainingSteps;
                s.generation=nextGeneration++;
                s.onEnd=row.key === WEAPON_SKILL_KEY ? finish : null;
                hudRevision++;
                syncRenderer(row.key,s);
                scheduleNext(row.key,s.generation);
            }
            return true;
        } catch (failure) {
            retireContinuation();
            return false;
        }
    }
    private static function getState(key:String):Object {
        var state:Object = states[key];
        if (!state) {
            state = {ready: true, totalSteps: 0, currentStep: 0, generation: 0};
            states[key] = state;
        }
        return state;
    }

    private static function scheduleNext(key:String, generation:Number):Void {
        var callback:Function = function():Void {
            ManualCooldownService.advance(key, generation);
        };

        if (schedulerForTests != null) {
            schedulerForTests(callback);
            return;
        }

        var timer:Object = _root.帧计时器;
        if (timer && timer.添加冷却任务) {
            timer.添加冷却任务(1, callback);
            return;
        }

        // 启动顺序异常时宁可保持不可用，也不能把无计时的冷却误判为已结束。
        trace("[ManualCooldownService] 缺少帧计时器，冷却保持锁定: " + key);
    }

    public static function advance(key:String, generation:Number):Void {
        var state:Object = states[key];
        if (!state || state.ready === true || state.generation !== generation) return;

        hudRevision++;
        state.currentStep++;
        if (state.currentStep >= state.totalSteps) {
            state.ready = true;
            state.currentStep = 0;
            // CooldownWheel shares this slot with unrelated callbacks and does
            // not catch. Consume onEnd once, then diagnose its failure locally.
            // Synchronous reset keeps its existing completion-error contract.
            try { runCompletion(state); }
            catch (completionError) { trace("[ManualCooldownService] completion callback failed: " + completionError); }
            syncRenderer(key, state);
            return;
        }

        scheduleNext(key, generation);
        syncRenderer(key, state);
    }

    private static function runCompletion(state:Object):Void {
        state.owner = null;
        var onEnd:Function = state.onEnd;
        state.onEnd = null;
        if (onEnd != null) onEnd();
    }

    private static function syncRenderer(key:String, state:Object):Void {
        var renderer:Object = renderers[key];
        if (!renderer) return;

        // Only an actual optional projection enters this boundary. A UI fault
        // must not abort the shared wheel's remaining callbacks/slot cleanup.
        // Keep binding ownership unchanged: a later projection or explicit
        // rebind may recover; an old catch must not detach a replacement clip.
        try {
            var projectionSignature:String = String(state.ready) + ":" + state.totalSteps + ":"
                + state.currentStep + ":" + state.generation;
            if (renderer.__manualCooldownProjectionSignature == projectionSignature) return;
            renderer.__manualCooldownProjectionSignature = projectionSignature;

            var progressPercent:Number = getProgressPercent(state);
            var animationFrame:Number = getAnimationFrame(state);
            renderer.冷却 = state.ready === true;
            renderer.总步数 = state.totalSteps;
            renderer.当前进度 = state.currentStep;
            renderer.__manualCooldownProgressPercent = progressPercent;

            if (renderer.应用冷却投影) {
                renderer.应用冷却投影(
                    state.ready === true,
                    state.totalSteps,
                    state.currentStep,
                    animationFrame
                );
            } else if (renderer.动画 && renderer.动画.gotoAndStop) {
                renderer.动画.gotoAndStop(animationFrame);
            }
        } catch (projectionError) {
            trace("[ManualCooldownService] optional projection failed: " + projectionError);
        }
    }

    private static function getProgressPercent(state:Object):Number {
        if (!state || state.ready === true || state.totalSteps <= 0) return 0;
        return Math.round(state.currentStep / state.totalSteps * 100);
    }

    private static function getAnimationFrame(state:Object):Number {
        if (!state || state.ready === true) return 1;
        return 1 + getProgressPercent(state);
    }

    private static function isValidKey(key:String):Boolean {
        return key != null && key != "" && key != "undefined";
    }
}
