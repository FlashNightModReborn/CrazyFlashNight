/* ---------------------------------------------------------
 * XM214_CageFrame  初始化 (重构版)
 * --------------------------------------------------------- */
_root.装备生命周期函数.XM214初始化 = function(ref:Object, param:Object) {
    var target:MovieClip = ref.自机;

    /* ========== ① 性能参数 (基于新的数学模型) ========== */
    // 核心：当霰弹值达到峰值时，每游戏帧动画前进的最大帧数。这个值决定了视觉上的最高转速。
    ref.maxVisualSpinSpeed = param.maxVisualSpinSpeed || 8; // ★ 推荐值 5 ~ 10，可自行调整

    // 霰弹值参数
    ref.MIN_SHOTGUN_VAL = param.minShotgunVal || 5; // 霰弹值下限，此时转速为0
    ref.MAX_SHOTGUN_VAL = param.maxShotgunVal || 12; // 霰弹值上限，此时转速达到峰值
    ref.shotgunDecayDelay = param.shotgunDecayDelay || 10; // 多少帧不射击后开始衰减
    
    // 射击增量参数
    ref.shotgunIncrement = param.shotgunIncrement || 1; // 每次射击霰弹值增量

    
    // 武器属性配置
    ref.weaponAttributeValue = param.weaponAttributeValue || 150; // 武器属性值
    
    // 视觉效果参数
    ref.flickerCycle = param.flickerCycle || 3; // 抖动周期帧数

    /* ========== ② 状态变量 ========== */
    ref.gunFrame = 1; // 动画帧 (float)
    ref.shotgunValue = ref.MIN_SHOTGUN_VAL; // 当前霰弹值，初始为下限

    // 射击频率检测与衰减相关
    ref.lastFireFrame = 0; // 最后一次射击的游戏帧
    ref.currentFrame = 0; // 当前游戏帧计数器

    var slot:String = ref.装备类型;
    ref.gunString = slot + "_引用";
    target[slot + "属性"].interval = ref.weaponAttributeValue;

    // 标准双枪会话可能已缓存过 interval，按装备实例给该通道提供当前报价。
    var params:Object = slot == "手枪2" && target.攻击模式 == "双枪" ? org.flashNight.arki.unit.Action.Shoot.ShootCore.secondaryParams
        : org.flashNight.arki.unit.Action.Shoot.ShootCore.primaryParams;
    var provider:Object = {evaluate:function():Number { return ref.weaponAttributeValue; }};
    if (org.flashNight.arki.unit.Action.Shoot.ShootCore.setIntervalProvider(target, params, ref.inputItem, provider)) {
        ref.生命周期函数列表.push({动作:_root.装备生命周期函数.XM214卸载射速,
            额外参数:{actor:target, params:params, provider:provider}});
    }
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(
        ref, _root.装备生命周期函数.XM214准备射击, _root.装备生命周期函数.XM214提交射击);
    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.XM214视觉更新);
};

_root.装备生命周期函数.XM214卸载射速 = function(data:Object):Void {
    org.flashNight.arki.unit.Action.Shoot.ShootCore.clearIntervalProvider(data.actor, data.params, data.provider);
};

_root.装备生命周期函数.XM214准备射击 = function(ref:Object, muzzle:MovieClip, props:Object):Object {
    var next:Number = Math.min(ref.shotgunValue + ref.shotgunIncrement, ref.MAX_SHOTGUN_VAL);
    props.霰弹值 = Math.max(1, Math.floor(Math.min(next, MagazineFrameSync.remaining(ref))));
    return {perRound:true, next:next};
};

_root.装备生命周期函数.XM214提交射击 = function(ref:Object, shot:Object):Void {
    ref.lastFireFrame = ref.currentFrame;
    ref.shotgunValue = shot.next;
};

/* ---------------------------------------------------------
 * XM214_CageFrame  周期函数 (重构版)
 * --------------------------------------------------------- */
_root.装备生命周期函数.XM214周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;

    var target:MovieClip = ref.自机;
    var gun:MovieClip = target[ref.gunString];
    if (!gun)
        return;

    /* -------- 1. 游戏帧计数器更新 -------- */
    ref.currentFrame++;

    /* -------- 2. 霰弹值衰减逻辑 (更精确的实现) -------- */
    // 如果距离上次射击超过了延迟时间，并且霰弹值高于下限
    if (ref.currentFrame - ref.lastFireFrame > ref.shotgunDecayDelay && ref.shotgunValue > ref.MIN_SHOTGUN_VAL) {
        // 每过 shotgunDecayDelay 帧，霰弹值衰减 1 点
        // 使用取模确保每隔固定的帧数才执行一次衰减，避免浮点数累积误差和不均匀衰减
        if ((ref.currentFrame - ref.lastFireFrame) % ref.shotgunDecayDelay == 1) {
            ref.shotgunValue = Math.max(ref.shotgunValue - 1, ref.MIN_SHOTGUN_VAL);
        }
    }

    // _root.服务器.发布服务器消息("更新霰弹值:" + ref.shotgunValue);

    /* -------- 3. 核心：根据霰弹值计算视觉转速 (应用数学模型) -------- */

    // Step 3.1: 计算归一化因子 (0.0 ~ 1.0)
    var rangeSize = ref.MAX_SHOTGUN_VAL - ref.MIN_SHOTGUN_VAL;
    // 使用 Math.max 确保 shotgunValue 不会低于下限，避免负值
    var spinFactor = (Math.max(ref.MIN_SHOTGUN_VAL, ref.shotgunValue) - ref.MIN_SHOTGUN_VAL) / rangeSize;

    // Step 3.2: 计算当前帧的动画速度
    var currentSpeed:Number = ref.maxVisualSpinSpeed * spinFactor;

    /* -------- 4. 推进动画帧（仅 state） -------- */
    if (currentSpeed > 0) {
        ref.gunFrame += currentSpeed;

        if (ref.gunFrame > gun._totalframes) {
            ref.gunFrame = ((ref.gunFrame - 1) % gun._totalframes) + 1;
        }
    } else {
        ref.gunFrame = 1; // 重置动画帧变量，以便下次转动时从头开始
    }

    _root.装备生命周期函数.XM214视觉更新(ref);
};

_root.装备生命周期函数.XM214视觉更新 = function(ref:Object) {
    var gun:MovieClip = ref.自机[ref.gunString];
    if (!gun) return;

    /* -------- 主体动画帧 -------- */
    if (ref.gunFrame > 1) {
        gun.gotoAndStop(Math.floor(ref.gunFrame));
    } else if (gun._currentframe != 1) {
        gun.gotoAndStop(1);
    }

    /* -------- 双环抖动 -------- */
    var ring1:MovieClip = gun.环1;
    var ring2:MovieClip = gun.环2;
    if (!ring1 || !ring2) return;

    var baseFrame:Number = ref.shotgunValue - ref.MIN_SHOTGUN_VAL + 1;
    var frame1:Number;
    var frame2:Number;

    if (ref.shotgunValue == ref.MIN_SHOTGUN_VAL) {
        frame1 = 1;
        frame2 = 1;
    } else {
        var flickerType:Number = ref.currentFrame % ref.flickerCycle;

        // 环1：在 [baseFrame-1, baseFrame] 之间抖动
        frame1 = (flickerType == 0) ? (baseFrame - 1) : baseFrame;

        // 环2：在 [baseFrame, baseFrame+1] 之间抖动，与环1错开
        frame2 = (flickerType == (ref.flickerCycle - 1)) ? (baseFrame + 1) : baseFrame;
    }

    var totalFrames:Number = ring1._totalframes;
    var finalFrame1:Number = Math.max(1, Math.min(frame1, totalFrames));
    var finalFrame2:Number = Math.max(1, Math.min(frame2, totalFrames));

    ring1.gotoAndStop(finalFrame1);
    ring2.gotoAndStop(finalFrame2);
};
