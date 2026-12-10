_root.装备生命周期函数.火药燃气液压打桩机初始化 = function(reflector:Object, paramObj:Object) {
    if (reflector.classicPileBunkerController) reflector.classicPileBunkerController.dispose();
    var target:MovieClip = reflector.自机;

    var slot:String = reflector.装备类型 || "长枪";
    reflector.gunString = slot + "_引用";
    // 创建状态机
    reflector.fsm = new FSM_StateMachine(null, null, null);

    // 创建共享数据
    reflector.fsm.data = {
        currentframe: 1,
        flag: false,
        target: target
    };

    // 空闲状态 - 帧1 保持
    var idleState = new FSM_Status(
        null,
        // onEnter - 进入空闲状态时重置到帧1
        function():Void {
            this.data.currentframe = 1;
        },
        null
    );

    // 激活状态 - 推帧 2→60
    var activeState = new FSM_Status(
        function():Void {
            this.data.currentframe++;
        },
        // onEnter - 进入激活状态时从帧2开始
        function():Void {
            this.data.currentframe = 2;
        },
        null
    );

    // 将状态添加到状态机
    reflector.fsm.AddStatus("IDLE", idleState);
    reflector.fsm.AddStatus("ACTIVE", activeState);

    // 设置状态转换
    // 从IDLE到ACTIVE的转换，当flag为true时
    reflector.fsm.transitions.push("IDLE", "ACTIVE", function():Boolean {
        return this.data.flag === true;
    });

    // 从ACTIVE到IDLE的转换，当动画完成时
    reflector.fsm.transitions.push("ACTIVE", "IDLE", function():Boolean {
        return this.data.currentframe > 60;
    });

    // 启动状态机（IDLE 为默认首状态，start 触发 IDLE.onEnter）
    reflector.fsm.start();

    // 订阅长枪射击事件
    reflector.classicShotHandler = function():Void { reflector.fsm.data.flag = true; };
    if (slot == "长枪") {
        target.dispatcher.subscribe("长枪射击", reflector.classicShotHandler, reflector);
        reflector.classicPileBunkerController = new org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.PileBunkerClassicController(reflector, paramObj);
    } else {
        org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onPreFire(reflector, reflector.classicShotHandler);
    }
    reflector.classicGunPlacement = PlacementVisual.hookVisualUpdate(target, reflector.gunString, reflector,
        _root.装备生命周期函数.火药燃气液压打桩机视觉更新, reflector);
};

/**
 * 火药燃气液压打桩机的装备生命周期函数
 * @param reflector:Object - 反射器对象，包含动画状态和目标
 * @param paramObj:Object - 原版锤锋利度与定位配置
 */
_root.装备生命周期函数.火药燃气液压打桩机周期 = function(reflector:Object, paramObj:Object) {
    if (!EquipmentTick.open(reflector)) return;

    // 处理状态机逻辑（推 state）
    reflector.fsm.onAction();

    // 处理完成后重置标志
    reflector.fsm.data.flag = false;

    _root.装备生命周期函数.火药燃气液压打桩机视觉更新(reflector);
};

/**
 * 视觉更新 - 纯写 mc 属性（幂等）
 */
_root.装备生命周期函数.火药燃气液压打桩机视觉更新 = function(reflector:Object) {
    var gun:MovieClip = reflector.自机[reflector.gunString];
    if (!gun || !gun.动画) return;
    gun.动画.gotoAndStop(reflector.fsm.data.currentframe);
    if (reflector.classicPileBunkerController != null) reflector.classicPileBunkerController.syncVisual();
};
