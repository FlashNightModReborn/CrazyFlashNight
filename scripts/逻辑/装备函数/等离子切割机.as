// =======================================================
// 等离子切割机 · 装备生命周期函数（含击杀动画 26–35 帧）
// =======================================================

_root.装备生命周期函数.等离子切割机初始化 = function(ref, param) {
    var target:MovieClip = ref.自机;
    ref.gunString = ref.装备类型 + "_引用";

    /* ---------- 1. 帧常量 ---------- */
    ref.EXPAND_START  = (param.expandStart  != undefined) ? param.expandStart  : 1;
    ref.EXPAND_END    = (param.expandEnd    != undefined) ? param.expandEnd    : 15;
    ref.SHOOT_START   = (param.shootStart   != undefined) ? param.shootStart   : 16;
    ref.SHOOT_END     = (param.shootEnd     != undefined) ? param.shootEnd     : 23;
    ref.TRIGGER_FRAME = (param.triggerFrame != undefined) ? param.triggerFrame : 20;
    ref.KILL_START    = (param.killStart    != undefined) ? param.killStart    : 26;
    ref.KILL_END      = (param.killEnd      != undefined) ? param.killEnd      : 35;

    /* ---------- 2. 状态变量 ---------- */
    ref.isExpanding     = false; // 展开动画中
    ref.isShooting      = false; // 射击动画中
    ref.isKilling       = false; // 【新增】击杀动画中
    ref.killAnimQueue   = 0;     // 【新增】击杀动画排队次数
    ref.fireRequest     = false; // 当帧射击触发
    ref.isDeployed      = false; // 是否已展开到战斗状态
    ref.currentFrame    = ref.EXPAND_START;
    ref.isWeaponActive  = false;

    ref.basicReward = (param.basicReward != undefined) ? param.basicReward : 5;   // 基础奖励
    ref.eliteReward = (param.eliteReward != undefined) ? param.eliteReward : 15;  // 精英奖励
    ref.bossReward  = (param.bossReward  != undefined) ? param.bossReward  : 25;  // 首领奖励
    // FIX: 兼容旧参数名 rewarMax，统一为 rewardMax，当前未直接使用但保留字段以便后续逻辑
    ref.rewardMax  = (param.rewardMax != undefined) ? param.rewardMax :
                     (param.rewarMax != undefined) ? param.rewarMax : 25;

    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, _root.装备生命周期函数.等离子切割机准备射击, null, true);
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onProcessShot(ref, function(current:Object):Void {
        current.fireRequest = true;
        var frame:Number = current.currentFrame;
        if (frame < current.SHOOT_START || frame > current.SHOOT_END) {
            current.currentFrame = current.SHOOT_START;
        } else if (frame > current.TRIGGER_FRAME) {
            current.currentFrame = current.TRIGGER_FRAME;
        }
    });

    /* ---------- 4. 击杀事件：触发击杀动画 + 奖励 + 大穿刺子弹 ---------- */
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.subscribe(ref, "enemyKilled", function(hitTarget:MovieClip, bullet:Object) {
        var targetUnit:MovieClip = ref.自机;
        var slot:String = ref.装备类型;
        if (bullet.gunLifecycleSource === ref.gunBinding.killStamp && bullet.子弹种类 === "近战子弹"
                && EquipmentFireIntent.isHeld(targetUnit, slot)) {
            // —— 奖励回血（按百分比）
            var rewardBulletCount:Number = EliteTierReward.resolve(hitTarget, ref.basicReward, ref.eliteReward, ref.bossReward);
            RegenerationCore.executeRegeneration(
                targetUnit,
                RegenerationCore.HEALTH_REGEN,
                RegenerationCore.PERCENTAGE,
                "single",
                rewardBulletCount / 100, // 百分比
                {
                    multiplier: 1,
                    effectName: "药剂动画-2",
                    effectScale: 100,
                    effectStick: true
                }
            );

            var gun:MovieClip = targetUnit[ref.gunString];
            var muzzle:MovieClip = gun.枪口位置;
            if (muzzle != null) {
                var fireTemplate:Object = slot == "手枪2" && targetUnit.攻击模式 == "双枪"
                    ? targetUnit.man.子弹属性2 : targetUnit.man.子弹属性;
                var prop:Object = ObjectUtil.clone(fireTemplate);
                var myPoint:Object = {x:muzzle._x, y:muzzle._y + 20};
                gun.localToGlobal(myPoint);
                _root.gameworld.globalToLocal(myPoint);
                prop.声音 = targetUnit.副武器子弹声音;
                prop.子弹种类 = "等离子大穿刺子弹";
                prop.子弹威力 = prop.子弹威力 * 5;
                prop.子弹速度 = 50;
                prop.击中地图效果 = "";
                prop.击中后子弹的效果 = "";
                prop.shootX = myPoint.x;
                prop.shootY = myPoint.y;
                prop.shootZ = targetUnit.Z轴坐标;
                _root.子弹区域shoot传递(prop);
            }

            // —— 触发击杀动画（优先级最高）
            if (ref.isKilling) {
                // 播放中叠加一次排队
                ref.killAnimQueue++;
            } else {
                ref.isKilling   = true;
                ref.isShooting  = false; // 播击杀动画时屏蔽射击段
                ref.isExpanding = false; // 强行打断展开段
                ref.currentFrame = ref.KILL_START;
            }
        }
    });

    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.等离子切割机视觉更新);
};

_root.装备生命周期函数.等离子切割机准备射击 = function(ref:Object, muzzle:MovieClip, props:Object) {
    props.子弹种类 = "近战子弹";
    props.区域定位area = muzzle;
};

/*--------------------------------------------------------
 * 周期函数
 *------------------------------------------------------*/
_root.装备生命周期函数.等离子切割机周期 = function(ref) {
    if (!EquipmentTick.open(ref)) return;

    var 自机:MovieClip = ref.自机;

    /* ===== 0. 武器激活检测 ===== */
    ref.isWeaponActive = EquipmentFireIntent.isHeld(自机, ref.装备类型);

    if (!ref.isWeaponActive) {
        // 收枪：立即复位并清状态
        ref.isExpanding   = false;
        ref.isShooting    = false;
        ref.isKilling     = false;
        ref.killAnimQueue = 0;
        ref.fireRequest   = false;
        ref.isDeployed    = false;
        ref.currentFrame  = ref.EXPAND_START;
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    /* ===== 1. 读取并清除 fireRequest ===== */
    var wantFire:Boolean = ref.fireRequest;
    ref.fireRequest = false;

    /* ===== 2. 击杀动画推进（优先级最高） ===== */
    if (ref.isKilling) {
        if (ref.currentFrame < ref.KILL_END) {
            ++ref.currentFrame;
        } else {
            // 一个击杀段落播放完成
            if (ref.killAnimQueue > 0) {
                ref.killAnimQueue--;
                ref.currentFrame = ref.KILL_START;
            } else {
                ref.isKilling    = false;
                ref.isShooting   = false;
                ref.isExpanding  = false;
                ref.isDeployed   = true;
                ref.currentFrame = ref.EXPAND_END;
            }
        }
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    /* ===== 3. 武器展开检测 ===== */
    if (!ref.isDeployed && !ref.isExpanding) {
        ref.isExpanding  = true;
        ref.currentFrame = ref.EXPAND_START;
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    /* ===== 4. 射击触发 ===== */
    if (wantFire && ref.isDeployed && !ref.isShooting) {
        ref.isShooting = true;
        // currentFrame 在“长枪射击”事件里已被定位到 START/触发帧
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    /* ===== 5. 动画推进 ===== */
    if (ref.isExpanding) {
        if (ref.currentFrame < ref.EXPAND_END) {
            ++ref.currentFrame;
        } else {
            ref.isExpanding  = false;
            ref.isDeployed   = true;
            ref.currentFrame = ref.EXPAND_END;
        }
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    if (ref.isShooting) {
        if (ref.currentFrame < ref.SHOOT_END) {
            ++ref.currentFrame;
        } else {
            ref.isShooting   = false;
            ref.currentFrame = ref.EXPAND_END;
        }
        _root.装备生命周期函数.等离子切割机视觉更新(ref);
        return;
    }

    // 战斗待机状态：保持在第15帧
    if (ref.isDeployed && ref.currentFrame !== ref.EXPAND_END) {
        ref.currentFrame = ref.EXPAND_END;
    }

    _root.装备生命周期函数.等离子切割机视觉更新(ref);
};

_root.装备生命周期函数.等离子切割机视觉更新 = function(ref:Object) {
    var 长枪:MovieClip = ref.自机[ref.gunString];
    if (!长枪) return;
    长枪.gotoAndStop(ref.currentFrame);
};
