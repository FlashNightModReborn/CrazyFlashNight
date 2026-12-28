/** 射击槽的一次生命周期安装。捕获的普通绑定对象随原事件总线和周期参数退役。 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding {
    public static function begin(ref:Object):Object {
        var actor:MovieClip = ref.自机;
        var bindings:Object = actor.__gunLifecycleBindings;
        if (bindings == null) {
            bindings = {};
            actor.__gunLifecycleBindings = bindings;
        }

        var label:String = ref.标签名;
        retire(bindings[label]);
        var binding:Object = {
            actor:actor, slot:ref.装备类型, item:ref.inputItem, version:ref.版本号,
            dispatcher:actor.dispatcher, registry:bindings, label:label,
            active:true, subscriptions:[], ref:ref
        };
        bindings[label] = binding;
        ref.gunBinding = binding;
        ref.生命周期函数列表.push({动作:GunLifecycleBinding.retire, 额外参数:binding});
        return binding;
    }

    public static function isLive(binding:Object):Boolean {
        if (binding == null || !binding.active) return false;
        var actor:MovieClip = binding.actor;
        return actor._parent != undefined && actor.__gunLifecycleBindings === binding.registry
            && binding.registry[binding.label] === binding
            && actor[binding.slot] === binding.item && actor.dispatcher === binding.dispatcher
            && actor.version === binding.version;
    }

    /** 借用刀槽、角色战技等宿主动作仅由真正的长枪槽安装。 */
    public static function requireLongGunAction(ref:Object):Boolean {
        if (ref.gunBinding == null || ref.装备类型 == "长枪") return true;
        retire(ref.gunBinding);
        return false;
    }

    public static function startCycle(ref:Object, cycle:Function):Void {
        var binding:Object = ref.gunBinding;
        if (!binding.active) return;
        binding.cycle = cycle;
        binding.parameters = [ref, ref.生命周期参数 || {}, binding];
        ref.生命周期任务ID = _root.帧计时器.taskManager.addLifecycleTask(
            binding.actor, binding.label, GunLifecycleBinding.runCycle, 0, binding.parameters);
    }

    private static function runCycle(ref:Object, params:Object, binding:Object):Void {
        if (!isLive(binding)) {
            retire(binding);
            return;
        }
        if (binding.cycle != null) binding.cycle.call(binding.actor, ref, params);
    }

    public static function stopCycle(binding:Object):Void {
        if (binding.parameters == null) return;
        _root.帧计时器.移除生命周期任务(binding.actor, binding.label, binding.parameters);
        binding.parameters = null;
        binding.cycle = null;
    }

    public static function subscribe(ref:Object, topic:String, action:Function, scope:Object):Function {
        var binding:Object = ref.gunBinding;
        if (binding == null || !binding.active || binding.dispatcher == null) return null;
        if (scope == undefined) scope = ref;
        var handler:Function = guardedHandler(binding, action, scope);
        if (!binding.dispatcher.subscribe(topic, handler, scope)) return null;
        binding.subscriptions.push({topic:topic, handler:handler, scope:scope});
        return handler;
    }

    /** 本槽枪口/弹体准备在标准射击核心完成动作选点后运行。 */
    public static function configureShot(ref:Object, prepare:Function, commit:Function, trackKills:Boolean):Void {
        var binding:Object = ref.gunBinding;
        if (binding == null || !binding.active) return;
        var actor:MovieClip = binding.actor;
        if (actor.__gunShotBindings == null) actor.__gunShotBindings = {};
        binding.shotBindings = actor.__gunShotBindings;
        binding.prepareShot = prepare;
        binding.commitShot = commit;
        binding.killStamp = trackKills ? {} : null;
        binding.shotBindings[binding.slot] = binding;
    }

    public static function onPreFire(ref:Object, action:Function):Void {
        var target:MovieClip = ref.自机;
        var slot:String = ref.装备类型;
        subscribe(ref, slot + "射击", function(owner:Object, weaponType:String, context:Object):Void {
            if ((owner == undefined || owner === target) && (weaponType == undefined || weaponType === slot)
                && org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isHeld(target, slot)) {
                action(ref, context);
            }
        });
    }

    public static function onProcessShot(ref:Object, action:Function):Void {
        var target:MovieClip = ref.自机;
        var slot:String = ref.装备类型;
        var weapon:Object = ref.inputItem;
        subscribe(ref, "processShot", function(owner:Object, weaponType:String,
                  muzzle:MovieClip, props:Object, firedWeapon:Object):Void {
            if (org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isSlotProcessShot(
                    target, owner, weaponType, slot, weapon, firedWeapon)) action(ref, muzzle, props);
        });
    }

    private static function guardedHandler(binding:Object, action:Function, scope:Object):Function {
        return function(first, second, third, fourth, fifth):Void {
            if (GunLifecycleBinding.isLive(binding)) action.call(scope, first, second, third, fourth, fifth);
        };
    }

    public static function retire(binding:Object):Void {
        if (binding == null || !binding.active) return;
        binding.active = false;
        if (binding.weaponForm != null)
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent.release(binding.weaponForm);
        if (binding.registry[binding.label] === binding) delete binding.registry[binding.label];
        if (binding.shotBindings[binding.slot] === binding) delete binding.shotBindings[binding.slot];
        stopCycle(binding);
        var subscriptions:Array = binding.subscriptions;
        for (var i:Number = subscriptions.length - 1; i >= 0; i--) {
            var listener:Object = subscriptions[i];
            binding.dispatcher.unsubscribe(listener.topic, listener.handler, listener.scope);
        }
        subscriptions.length = 0;
    }
}
