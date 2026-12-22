import org.flashNight.arki.unit.Action.Huofeng.HuofengInput;

/**
 * 单位局部的上下文控制。基础主动战技表始终由装备投影持有。
 * 上限四项；高优先级先选、同级先登记先选。查询不摘除、不分配、不执行业务。
 * 每次激活必须使用新展示对象和新 token；动作邮箱只携带当次选中对象。
 */
class org.flashNight.arki.unit.Action.Skill.ContextControlService {
    public static var MAX_ENTRIES:Number = 4;

    public static function register(unit:Object, owner:Object, mode:String, priority:Number,
                                    selection:Object, isValid:Function,
                                    canExecuteCallback:Function, executeCallback:Function):Object {
        if (!unit || !owner || !mode || !selection || selection.isContextControl === true
                || typeof priority != "number" || !isFinite(priority) || typeof isValid != "function"
                || typeof canExecuteCallback != "function" || typeof executeCallback != "function") return null;
        var registry:Object = unit.__contextControls;
        if (registry != null && (registry.unit !== unit || registry.identity !== unit.__contextControlIdentity
                || registry.version !== unit.version || registry.dispatcher !== unit.dispatcher)) {
            // 外来注册表只解除本地别名。冷路径倒序回收本单位的旧记录，损坏的条目也不能阻塞登记。
            if (registry.unit === unit) {
                for (var i:Number = registry.entries.length - 1; i >= 0; i--) {
                    var stale:Object = registry.entries[i];
                    if (stale.unit === unit && stale.registry === registry) revoke(stale);
                }
            }
            registry = null;
        }
        if (registry == null) {
            var identity:Object = {};
            registry = {unit:unit, identity:identity, version:unit.version, dispatcher:unit.dispatcher, entries:[], sequence:0};
            unit.__contextControlIdentity = identity;
            unit.__contextControls = registry;
        }
        var entries:Array = registry.entries;
        if (entries.length >= MAX_ENTRIES) return null;
        var token:Object = {active:true, unit:unit, registry:registry, owner:owner, mode:mode,
            priority:priority, sequence:++registry.sequence, selection:selection, isValid:isValid,
            canExecuteCallback:canExecuteCallback, executeCallback:executeCallback};
        selection.isContextControl = true;
        selection.contextToken = token;
        entries.push(token);
        return token;
    }

    public static function revoke(token:Object):Boolean {
        if (token == null || token.active !== true) return false;
        token.active = false;
        var registry:Object = token.registry;
        var entries:Array = registry.entries;
        for (var i:Number = entries.length - 1; i >= 0; i--) {
            if (entries[i] === token) { entries.splice(i, 1); break; }
        }
        var selection:Object = token.selection;
        if (selection.contextToken === token) selection.contextToken = null;
        var unit:Object = token.unit;
        if (entries.length == 0 && unit.__contextControls === registry && unit.__contextControlIdentity === registry.identity) {
            delete unit.__contextControls;
            delete unit.__contextControlIdentity;
        }
        token.unit = token.registry = token.owner = token.selection = null;
        token.isValid = token.canExecuteCallback = token.executeCallback = null;
        return true;
    }

    public static function resolve(unit:Object, mode:String):Object {
        if (!unit) return null;
        if (!mode) mode = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        if (!mode) return null;
        var registry:Object = unit.__contextControls;
        if (registry != null && registry.unit === unit && registry.identity === unit.__contextControlIdentity
                && registry.version === unit.version && registry.dispatcher === unit.dispatcher) {
            var entries:Array = registry.entries;
            var best:Object = null;
            for (var i:Number = 0; i < entries.length; i++) {
                var token:Object = entries[i];
                if (token.active !== true || token.mode !== mode || token.registry !== registry
                        || token.selection.contextToken !== token || !token.isValid(unit, token.owner, token)) continue;
                if (best == null || token.priority > best.priority
                        || (token.priority == best.priority && token.sequence < best.sequence)) best = token;
            }
            if (best != null) return best.selection;
        }
        return unit.主动战技[mode];
    }

    public static function isCurrent(unit:Object, selection:Object, mode:String):Boolean {
        if (!unit || !selection) return false;
        var currentMode:String = unit.攻击模式 ? unit.攻击模式 : _root.攻击模式;
        if (!mode) mode = currentMode;
        return mode === currentMode && resolve(unit, mode) === selection;
    }

    /** 控制专属许可：不可执行时仍占有解析结果；预检回调也不得跨输入代际。 */
    public static function canExecute(unit:Object, selection:Object, mode:String):Boolean {
        if (!unit || !selection || selection.isContextControl !== true) return false;
        var input:Object = _root.GameInput;
        var scoped:Boolean = input.passiveActive === true && unit._name === _root.控制目标;
        var actor:Object = unit.__cf7InputIdentity;
        var epoch:Number = scoped ? input.getKeyboardEpoch() : 0;
        var cancelSerial:Number = input.cancelSerial;
        var configInc:Number = input.configInc;
        var modeSerial:Number = unit.__attackModeSwitchSerial;
        var longGun:Object = unit.长枪;
        var pistol:Object = unit.手枪;
        var pistol2:Object = unit.手枪2;
        if (!isCurrent(unit, selection, mode) || !admitted(unit)) return false;
        var token:Object = selection.contextToken;
        if (token == null || token.canExecuteCallback(unit, token.owner, token) !== true
                || !isCurrent(unit, selection, mode) || !admitted(unit)) return false;
        // 第一次输入预检就捕获代际；不能让取消后重开的旧键被包装成一个新 intent。
        if (scoped && (input !== _root.GameInput || unit.__cf7InputIdentity !== actor
                || !input.isCurrentActor(unit) || !input.isInputCurrent(epoch, cancelSerial, configInc)
                || unit.__attackModeSwitchSerial !== modeSerial || unit.长枪 !== longGun
                || unit.手枪 !== pistol || unit.手枪2 !== pistol2)) return false;
        return true;
    }

    private static function admitted(unit:Object):Boolean {
        if (_root.gameworld.__combatAdmitted === false || _root.暂停 || !(unit.hp > 0)
                || HuofengInput.locked(unit)) return false;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true && unit._name === _root.控制目标
                && (!input.isInputAdmitted() || !input.isCurrentActor(unit))) return false;
        return true;
    }

    /** 邮箱消费后的业务提交；直接 F 入口使用 WeaponSkillInputService.releaseUnit。 */
    public static function execute(unit:Object, selection:Object, mode:String):Boolean {
        if (!canExecute(unit, selection, mode)) return false;
        var token:Object = selection.contextToken;
        return token.executeCallback(unit, token.owner, token) === true;
    }
}
