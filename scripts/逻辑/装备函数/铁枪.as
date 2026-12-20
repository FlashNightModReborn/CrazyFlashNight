// =======================================================
// 铁枪 · 装备生命周期函数 (FSM 改进版，优化细节)
// =======================================================

_root.装备生命周期函数.铁枪初始化 = function(ref, param)
{
    var 自机 = ref.自机;
    ref.gunString = ref.装备类型 + "_引用";

    // 1. 创建状态机
    ref.fsm = new FSM_StateMachine(null, null, null);

    // 2. 定义配置常量 - 集中管理帧区间
    var CONFIG = {FRAMES: {
                BFG: {start: param.bfgStart || 1, end: param.bfgEnd || 15},
                TRANSFORM: {start: param.transStart || 16, end: param.transEnd || 25},
                UNMAYKR: {start: param.unmStart || 26, end: param.unmEnd || 41}
            }};

    // 3. 定义共享数据
    ref.fsm.data = {target: 自机,
            config: CONFIG,
            unmaykr化: false,
            isTransforming: false,
            transformTargetShape: false,
            isWeaponActive: false,
            currentFrame: 1,
            cachedTargetFrame: null,
            lastStateHash: null,
            isPlayer: ref.是否为主角,
            labelObject: null};
    var data = ref.fsm.data;

    // —— 从 item.value 恢复形态状态
    var wv:Object = ref.自机[ref.装备类型].value;
    var _rv = _root.装备生命周期函数.读取持久值;
    data.unmaykr化 = _rv(wv, "unmaykr化", false);
    data.weaponValue = wv;
    wv.unmaykr化 = data.unmaykr化;
    // —— 初始帧
    data.currentFrame = data.unmaykr化 ? CONFIG.FRAMES.UNMAYKR.start : CONFIG.FRAMES.BFG.start;

    // 4. 工具方法
    var Utils = {validateFrame: function(frame, cfg)
        {
            var minF = cfg.FRAMES.BFG.start;
            var maxF = cfg.FRAMES.UNMAYKR.end;
            return Math.max(minF, Math.min(maxF, frame));
        },
            getFrameRegion: function(frame, cfg)
            {
                var f = cfg.FRAMES;
                if (frame >= f.BFG.start && frame <= f.BFG.end)
                    return "BFG";
                if (frame >= f.TRANSFORM.start && frame <= f.TRANSFORM.end)
                    return "TRANSFORM";
                if (frame >= f.UNMAYKR.start && frame <= f.UNMAYKR.end)
                    return "UNMAYKR";
                return "INVALID";
            },
            getStateHash: function(d)
            {
                return d.isWeaponActive + "|" + d.unmaykr化 + "|" + d.isTransforming;
            }
        };

    // 5. 动画策略
    var AnimationStrategies = {handleTransformation: function(d)
        {
            var endF = d.config.FRAMES.TRANSFORM.end;
            if (d.currentFrame < endF)
            {
                d.currentFrame++;
            }
            else if (d.currentFrame > endF)
            {
                d.currentFrame--;
            }
            else
            {
                // 完成变形
                this.completeTransformation(d);
            }
        },
            completeTransformation: function(d)
            {
                d.isTransforming = false;
                d.unmaykr化 = d.transformTargetShape;
                if (d.weaponValue)
                {
                    d.weaponValue.unmaykr化 = d.unmaykr化;
                }
                var nf = d.unmaykr化 ? d.config.FRAMES.UNMAYKR : d.config.FRAMES.BFG;
                d.currentFrame = nf.start;
                d.cachedTargetFrame = null;
                d.lastStateHash = null;
            },
            calculateTargetFrame: function(d)
            {
                var hash = Utils.getStateHash(d);
                if (d.lastStateHash === hash && d.cachedTargetFrame !== null)
                {
                    return d.cachedTargetFrame;
                }
                var cf = d.unmaykr化 ? d.config.FRAMES.UNMAYKR : d.config.FRAMES.BFG;
                var tf = d.isWeaponActive ? cf.end : cf.start;
                d.cachedTargetFrame = tf;
                d.lastStateHash = hash;
                return tf;
            },
            handleNormalAnimation: function(d)
            {
                var tf = this.calculateTargetFrame(d);
                if (d.currentFrame === tf)
                    return;
                d.currentFrame += (d.currentFrame < tf) ? 1 : -1;
                d.currentFrame = Utils.validateFrame(d.currentFrame, d.config);
            }
        };

    // 6. 统一动画推进函数
    function animateFrame()
    {
        var d = this.data;

        if (d.isTransforming)
        {
            // 异常恢复
            if (Utils.getFrameRegion(d.currentFrame, d.config) === "INVALID")
            {
                d.currentFrame = d.config.FRAMES.TRANSFORM.start;
            }
            AnimationStrategies.handleTransformation(d);
        }
        else
        {
            AnimationStrategies.handleNormalAnimation(d);
        }
    }

    // 7. 注册 FSM 状态
    var deployedState = new FSM_Status(animateFrame, null, null);
    var holsteredState = new FSM_Status(animateFrame, null, null);
    ref.fsm.AddStatus("DEPLOYED", deployedState);
    ref.fsm.AddStatus("HOLSTERED", holsteredState);

    // 8. 状态转换规则
    ref.fsm.transitions.push("HOLSTERED", "DEPLOYED", function():Boolean
        {
            return this.data.isWeaponActive === true;
        });
    ref.fsm.transitions.push("DEPLOYED", "HOLSTERED", function():Boolean
        {
            return this.data.isWeaponActive === false;
        });

    // 9. 启动状态机（构建期 ChangeState 仅移指针，start 统一触发首次 onEnter）
    var init = EquipmentFireIntent.isHeld(自机, ref.装备类型) ? "DEPLOYED" : "HOLSTERED";
    ref.fsm.ChangeState(init);
    ref.fsm.start();

    ref.energyLevel = 1;

    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onPreFire(ref, function(current:Object):Void { current.energyLevel = 10; });
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, _root.装备生命周期函数.铁枪准备射击);

    ref.gunParts = ["欧米茄", "枪身", "轮盘", "枪托", "弹舱", "活塞杆", "枪管"];

    // 轮盘累计旋转角度 - 由 state 维护，视觉函数只做幂等写入
    ref.轮盘Rotation = 0;

    // 变形键 edge-trigger seed：避免过图/复活/重装备时按着键被误判为新按下
    ref.wasTransformKeyDown = _root.按键输入检测(自机, _root.武器变形键) ? true : false;

    PlacementVisual.hookVisualUpdate(自机, ref.gunString, ref, _root.装备生命周期函数.铁枪视觉更新);
};

/*--------------------------------------------------------
 * 周期函数
 *------------------------------------------------------*/
_root.装备生命周期函数.铁枪周期 = function(ref, param)
{
    if (!EquipmentTick.open(ref)) return;

    var fsm = ref.fsm;
    var data = fsm.data;
    var 自机 = data.target;

    // 同步激活状态
    var prev = data.isWeaponActive;
    data.isWeaponActive = EquipmentFireIntent.isHeld(自机, ref.装备类型);


    if (prev !== data.isWeaponActive)
    {
        data.cachedTargetFrame = null;
        data.lastStateHash = null;
    }

    // 触发变形（edge-trigger）
    if (data.isWeaponActive && !data.isTransforming)
    {
        if (ref.装备类型 == "长枪" && KeyEdgeTrigger.onRise(ref, 自机, _root.武器变形键, "wasTransformKeyDown"))
        {
            data.isTransforming = true;
            data.transformTargetShape = !data.unmaykr化;
            data.currentFrame = data.config.FRAMES.TRANSFORM.start;
            data.cachedTargetFrame = null;
            data.lastStateHash = null;
        }
    }

    // 执行动画推进（推 state）
    fsm.onAction();

    // 能量等级推进 + 累计旋转角（state）
    ref.energyLevel = Math.max(ref.energyLevel - 1, (data.isWeaponActive ? 3 : 1));
    ref.轮盘Rotation += ref.energyLevel;

    _root.装备生命周期函数.铁枪视觉更新(ref);
};

/**
 * 视觉更新 - 纯写 mc 属性（幂等）
 * 轮盘旋转走累计角度，避免 += 的非幂等性
 */
_root.装备生命周期函数.铁枪视觉更新 = function(ref)
{
    var 长枪:MovieClip = ref.自机[ref.gunString];
    if (!长枪 || !长枪.动画) return;

    var data = ref.fsm.data;
    长枪.枪口位置 = data.unmaykr化 ? 长枪.枪口位置0 : 长枪.枪口位置1;
    长枪.动画.gotoAndStop(data.currentFrame);

    var gun:MovieClip = 长枪.动画;
    var energyLevel:Number = ref.energyLevel;
    var gunParts:Array = ref.gunParts;

    for (var i:Number = 0; i < gunParts.length; ++i)
    {
        gun[gunParts[i]].gotoAndStop(energyLevel);
    }

    gun["轮盘"]._rotation = ref.轮盘Rotation;
};

_root.装备生命周期函数.铁枪准备射击 = function(ref:Object, muzzle:MovieClip, props:Object):Object {
    var gun:MovieClip = muzzle._parent;
    var tip:MovieClip = ref.fsm.data.unmaykr化 ? gun.枪口位置0 : gun.枪口位置1;
    return tip != null && tip._parent != undefined ? {muzzle:tip} : null;
};
