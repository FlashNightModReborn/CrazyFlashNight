// =======================================================
// G1111 · 装备生命周期函数 (单向推进版)
// =======================================================

_root.装备生命周期函数.G1111初始化 = function (ref, param)
{
    var target:MovieClip = ref.自机;
    var slot:String = ref.装备类型;
    ref.gunString = slot + "_引用";
    ref.longGunAction = slot == "长枪";

    /* ---------- 1. 帧常量 ---------- */
    ref.RIFLE_START      = param.rifleStart  ||  1;
    ref.RIFLE_END        = param.rifleEnd    || 15;
    ref.TRANSFORM_START  = param.transStart  || 16;
    ref.TRANSFORM_END    = param.transEnd    || 30;
    ref.ROCKET_START     = param.rocketStart || 31;
    ref.ROCKET_END       = param.rocketEnd   || 45;

    /* ---------- 2. 状态变量 ---------- */
    ref.isRocketMode     = false;   // false = 步枪, true = 导弹
    ref.isTransforming   = false;
    ref.transformToRock  = false;   // true = 步枪→导弹, false = 导弹→步枪
    ref.isFiring         = false;   // 射击进行中
    ref.fireRequest      = false;   // 当帧射击触发
    ref.currentFrame     = ref.RIFLE_START;
    ref.isWeaponActive   = false;

    /* ---------- 3. 变形键 edge-trigger seed ---------- */
    // seed 当前键态，避免过图/复活/重装备时玩家按着键被误判为新按下
    ref.wasTransformKeyDown = _root.按键输入检测(target, _root.武器变形键) ? true : false;

    /* ---------- 4. 激光模组自动锁定系统 ---------- */
    ref.laserRotation = 0;              // 激光当前角度
    ref.laserRotationSpeed = param.laserRotationSpeed || 0.15;      // 激光旋转平滑系数
    ref.laserMaxAngle = param.laserMaxAngle || 45;             // 最大向右旋转角度
    ref.laserMinAngle = param.laserMinAngle || -45;            // 最大向左旋转角度
    ref.autoTarget = null;              // 自动锁定的目标
    ref.targetSearchCooldown = 0;       // 搜索目标冷却
    ref.TARGET_SEARCH_INTERVAL = param.targetSearchInterval || 10;    // 搜索间隔(帧)
    ref.ENEMY_SEARCH_DISTANCE = param.enemySearchDistance || 5;      // 敌人搜索距离

    /* ---------- 5. 从 item.value 恢复形态状态 ---------- */
    var wv:Object = ref.自机[ref.装备类型].value;
    var _rv = _root.装备生命周期函数.读取持久值;
    ref.isRocketMode = _rv(wv, "isRocketMode", false);
    ref.currentFrame = ref.isRocketMode ? ref.ROCKET_START : ref.RIFLE_START;
    ref.weaponValue  = wv;
    wv.isRocketMode  = ref.isRocketMode;
    ref.cf6FixedNpc=ref.longGunAction && typeof target.cf6UnitIdentity=="string" && typeof target.cf6G1111FixedMode=="boolean";
    if(ref.cf6FixedNpc){
        ref.isRocketMode=target.cf6G1111FixedMode;wv.isRocketMode=ref.isRocketMode;
        ref.currentFrame=ref.isRocketMode?ref.ROCKET_START:ref.RIFLE_START;
        ref.cf6Weapon=target[ref.装备类型];ref.cf6Version=target.version;
        target.__cf6G1111=ref;target.铁枪之锋许可=false;
        ref.生命周期函数列表.push({动作:function(captured:Object):Void {
            if (captured.自机.__cf6G1111 === captured) delete captured.自机.__cf6G1111;
        }, 额外参数:ref});
    }

    if (ref.longGunAction && !ref.cf6FixedNpc) {
        org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent.bind(
            ref, "g1111", ref.isRocketMode ? "rocket" : "rifle");
    }
    /* ---------- 5. 射击事件监听 ---------- */
    ref.finishChargedRifle = function(shooter:MovieClip, request:Object):Void {
        var hit:Object = request.directHit;
        var enemy:MovieClip = hit.target;
        if (!enemy || enemy.hp <= 0) return;
        var settlement:Object = BulletFactory.createSettlementBullet(hit.props, shooter);
        BulletQueueProcessor.injectHit(settlement, shooter, enemy, enemy._x, enemy._y, 1);
        if (ref.是否为主角) {
            HorizontalScroller.pushFocus(enemy, param.focusFrames || 10, param.focusSnap == "true" || param.focusSnap === true,
                param.focusEaseSpeed || 5, 0, 0, 0, param.focusMinZoom || 3.0);
        }
    };
    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onPreFire(ref, function () {
        if (ref.cf6FixedNpc) return;
        var prop:Object = slot == "手枪2" && target.攻击模式 == "双枪"
            ? target.man.子弹属性2 : target.man.子弹属性;

        // 根据当前帧判断子弹类型，处理变形阶段
        var isRocketMode;
        if (ref.currentFrame >= ref.TRANSFORM_START && ref.currentFrame <= ref.TRANSFORM_END) {
            // 变形阶段：根据变形方向判断
            isRocketMode = ref.transformToRock;
        } else {
            // 非变形阶段：使用状态变量
            isRocketMode = ref.isRocketMode;
        }

        var isCharged:Boolean = ref.longGunAction && target.铁枪之锋许可;
        if(isCharged) {
            if(isRocketMode) {
                prop.子弹种类 = param.rocketBulletType || "横向拖尾追踪联弹-普通无壳子弹";
                prop.伤害类型 = param.rocketDamageType || "破击";
                prop.魔法伤害属性 = param.rocketMagicType || "首领";
                prop.霰弹值 =  Math.ceil((param.chargedRocketPellets || 16) * target.铁枪之锋倍率);
            } else {
                // 先记录本发的锁定信息。拒发不能在“长枪射击”准备事件内提前直伤或运镜。
                var request:Object = target.__borrowedLongGunShot;
                if (request != null && request.kind == "stone" && !request.committed) {
                    var chargedProp:Object = ObjectUtil.clone(prop);
                    chargedProp.子弹种类 = param.chargedRifleBulletType || "近战联弹";
                    chargedProp.伤害类型 = param.chargedRifleDamageType || "真伤";
                    chargedProp.霰弹值 = Math.ceil((param.chargedRiflePellets || 1.5) * target.铁枪之锋倍率);
                    request.directHit = {props:chargedProp,target:ref.autoTarget};
                    request.afterDispatch = ref.finishChargedRifle;
                }

                // 充能狙击：使用聚束射线（ray bullet），贯穿路径上所有目标
                prop.子弹种类 = param.chargedRifleRayType || "铁枪聚束射线";
                prop.伤害类型 = param.chargedRifleRayDamageType || "魔法";
                prop.魔法伤害属性 = param.chargedRifleRayMagicType || "能";
                prop.霰弹值 = param.riflePellets || 1;
            }
        } else {
            if(isRocketMode) {
                prop.子弹种类 = param.rocketBulletType || "横向拖尾追踪联弹-普通无壳子弹";
                prop.伤害类型 = param.rocketDamageType || "破击";
                prop.魔法伤害属性 = param.rocketMagicType || "首领";
                prop.霰弹值 = param.rocketPellets || 6;        
            } else {
                prop.子弹种类 = param.rifleBulletType || "铁枪磁轨弹";
                prop.伤害类型 = param.rifleDamageType || "魔法";
                prop.魔法伤害属性 = param.rifleMagicType || "能";
                prop.霰弹值 = ref.longGunAction
                    ? Math.ceil((param.chargedRiflePellets || 1.5) * target.铁枪之锋倍率)
                    : param.riflePellets || 1;
            }
        }

        // 铁枪磁轨弹自瞄算法（充能和非充能模式均适用）
        if (ref.longGunAction && prop.子弹种类 == "铁枪磁轨弹") {
            var aimTarget = ref.autoTarget;
            if (aimTarget && aimTarget.hp > 0) {
                // 计算到目标的轨迹
                var distX:Number = aimTarget._x - prop.shootX;
                var defaultHeight:Number = typeof UnitUtil !== "undefined" && UnitUtil.calculateCenterOffset ? 
                                          UnitUtil.calculateCenterOffset(aimTarget) : 0;
                var distY:Number = aimTarget._y - defaultHeight - prop.shootY;
                var distZ:Number = aimTarget.Z轴坐标 - prop.shootZ;
                
                // 计算水平速度，保持子弹速度恒定
                var speedX:Number = distX >= 0 ? prop.子弹速度 : -prop.子弹速度;
                var speedY:Number = speedX * distY / distX;
                
                // 限制垂直速度，确保不超过子弹速度上限
                if (speedY > prop.子弹速度 || speedY < -prop.子弹速度) {
                    speedY = speedY >= 0 ? prop.子弹速度 : -prop.子弹速度;
                    speedX = speedY * distX / distY;
                }
                
                // 设置子弹速度和Z轴比例参数
                prop.速度X = speedX;
                prop.速度Y = speedY;
                prop.ZY比例 = aimTarget.Z轴坐标 / (aimTarget._y - defaultHeight);
            }
        }
    });

    org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.onProcessShot(ref, function (current:Object, muzzle:MovieClip, prop:Object):Void {
        if (ref.cf6FixedNpc) return;
        ref.fireRequest = true;
        if (!ref.longGunAction) return;
        if(prop.子弹种类 != "铁枪磁轨弹") return;
        var aimTarget = ref.autoTarget;
        if (!(aimTarget && aimTarget.hp > 0)) return;
            // 计算到目标的轨迹
        var distX:Number = aimTarget._x - prop.shootX;
        var defaultHeight:Number = UnitUtil.calculateCenterOffset(aimTarget);
        var distY:Number = aimTarget._y - defaultHeight - prop.shootY;
        var distZ:Number = aimTarget.Z轴坐标 - prop.shootZ;
        
        // 计算水平速度，保持子弹速度恒定
        var speedX:Number = distX >= 0 ? prop.子弹速度 : -prop.子弹速度;
        var speedY:Number = speedX * distY / distX;
        
        // 限制垂直速度，确保不超过子弹速度上限
        if (speedY > prop.子弹速度 || speedY < -prop.子弹速度) {
            speedY = speedY >= 0 ? prop.子弹速度 : -prop.子弹速度;
            speedX = speedY * distX / distY;
        }
        
        // 设置子弹速度和Z轴比例参数
        prop.速度X = speedX;
        prop.速度Y = speedY;
        prop.ZY比例 = aimTarget.Z轴坐标 / (aimTarget._y - defaultHeight);
    });


    PlacementVisual.hookVisualUpdate(target, ref.gunString, ref, _root.装备生命周期函数.G1111视觉更新);
    if(ref.cf6FixedNpc)_root.装备生命周期函数.G1111视觉更新(ref);
};

/*--------------------------------------------------------
 * 周期函数
 *------------------------------------------------------*/
_root.装备生命周期函数.G1111周期 = function (ref)
{
    if (!EquipmentTick.open(ref)) return;

    var 自机  = ref.自机;
    var 长枪  = 自机[ref.gunString];
    if(ref.cf6FixedNpc && (自机.__cf6G1111!==ref || ref.cf6Version!==自机.version
        || ref.cf6Weapon!==自机.长枪 || ref.weaponValue!==自机.长枪.value))return;

    /* ===== 0. 武器激活检测 ===== */
    var prevActive = ref.isWeaponActive;
    ref.isWeaponActive = EquipmentFireIntent.isHeld(自机, ref.装备类型);


    if (!ref.isWeaponActive) {
        // 收枪：立即复位并清状态
        ref.isTransforming = ref.isFiring = ref.fireRequest = false;
        ref.currentFrame   = ref.isRocketMode ? ref.ROCKET_START : ref.RIFLE_START;
        _root.装备生命周期函数.G1111视觉更新(ref);
        return;
    }

    /* ===== 1. 读取并清除 fireRequest ===== */
    var wantFire = ref.fireRequest;
    ref.fireRequest = false;

    /* ===== 2. 变形键触发（edge） ===== */
    if (ref.longGunAction && !ref.cf6FixedNpc && !ref.isTransforming) {
        if (KeyEdgeTrigger.onRise(ref, 自机, _root.武器变形键, "wasTransformKeyDown")) {
            ref.isTransforming   = true;
            ref.transformToRock  = !ref.isRocketMode;          // 目标形态

            // 选定起始帧（单向推进）
            ref.currentFrame = ref.transformToRock ?
                               ref.TRANSFORM_START : ref.TRANSFORM_END;
        }
    }

    /* ===== 4. 射击优先级处理（可打断变形和重触发） ===== */
    if (wantFire) {
        // 如果正在变形，停止变形并切换到目标形态
        if (ref.isTransforming) {
            ref.isTransforming = false;
            ref.isRocketMode   = ref.transformToRock;
            if (ref.weaponValue)
                ref.weaponValue.isRocketMode = ref.isRocketMode;
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent.commit(
                ref, ref.isRocketMode ? "rocket" : "rifle");
        }

        // 设置射击状态并跳转到第一帧
        ref.isFiring = true;
        ref.currentFrame = ref.isRocketMode ? ref.ROCKET_START : ref.RIFLE_START;
        自机.isRocketMode = ref.isRocketMode;
        _root.装备生命周期函数.G1111视觉更新(ref);
        return; // 本周期只绘制第一帧，下周期开始推进
    }

    /* ===== 5. 动画推进 ===== */
    // 5-A 变形段 ---------------------------------------------------
    if (ref.isTransforming) {
        if (ref.transformToRock) {           // 步枪→导弹（增帧）
            if (ref.currentFrame < ref.TRANSFORM_END) {
                ++ref.currentFrame;          // 只增不减
            } else {                         // 到 30，切导弹待机
                ref.isTransforming = false;
                ref.isRocketMode   = true;
                ref.currentFrame   = ref.ROCKET_START;
                if (ref.weaponValue)
                    ref.weaponValue.isRocketMode = true;
            }
        } else {                             // 导弹→步枪（减帧）
            if (ref.currentFrame > ref.TRANSFORM_START) {
                --ref.currentFrame;          // 只减不增
            } else {
                ref.isTransforming = false;
                ref.isRocketMode   = false;
                ref.currentFrame   = ref.RIFLE_START;
                if (ref.weaponValue)
                    ref.weaponValue.isRocketMode = false;
            }
        }

        自机.isRocketMode = ref.isRocketMode;
        if (!ref.isTransforming) {
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent.commit(
                ref, ref.isRocketMode ? "rocket" : "rifle");
        }
        _root.装备生命周期函数.G1111视觉更新(ref);
        return; // 变形帧已绘制完毕
    }

    // 5-B 射击段 ----------------------------------------------------
    if (ref.isFiring) {
        var endF = ref.isRocketMode ? ref.ROCKET_END : ref.RIFLE_END;

        if (ref.currentFrame < endF) {
            ++ref.currentFrame;                // 只向前播
        } else {
            // 播到 15 / 45 后回待机
            ref.isFiring     = false;
            ref.currentFrame = ref.isRocketMode ? ref.ROCKET_START : ref.RIFLE_START;
        }
    } else {
        // 待机：保证在 1 / 31，不平滑渐变
        var idleFrame = ref.isRocketMode ? ref.ROCKET_START : ref.RIFLE_START;
        if (ref.currentFrame !== idleFrame) {
            ref.currentFrame = idleFrame;
        }
    }


    /* ===== 6. 激光模组自动锁定 ===== */
    if (ref.isWeaponActive) {
        var laser = 长枪.激光模组;
        if (laser != undefined && ref.longGunAction && !ref.cf6FixedNpc) {
            var RAD_TO_DEG = 180 / Math.PI;
            var targetRotation = 0; // 默认归位到0度
            
            // 目标搜索冷却
            if (ref.targetSearchCooldown > 0) {
                ref.targetSearchCooldown--;
            }
            
            // 定期搜索新目标或验证当前目标
            if (ref.targetSearchCooldown <= 0) {
                ref.targetSearchCooldown = ref.TARGET_SEARCH_INTERVAL;
                
                // 如果没有目标或当前目标无效，搜索新目标
                if (ref.autoTarget == null || ref.autoTarget._x == undefined) {
                    if (typeof TargetCacheManager !== "undefined") {
                        ref.autoTarget = TargetCacheManager.findNearestEnemy(自机, ref.TARGET_SEARCH_INTERVAL);
                    }
                }

                自机.autoTarget = ref.autoTarget;
            }
            
            // 如果有有效目标，计算追踪角度
            if (ref.autoTarget != null && ref.autoTarget._x != undefined) {
                var enemyGlobalPos = {x: ref.autoTarget._x, y: ref.autoTarget._y};
                if (typeof UnitUtil !== "undefined" && UnitUtil.getAimPoint) {
                    enemyGlobalPos = UnitUtil.getAimPoint(ref.autoTarget);
                }
                
                长枪.globalToLocal(enemyGlobalPos);
                
                var dx = enemyGlobalPos.x - laser._x;
                var dy = enemyGlobalPos.y - laser._y;
                var angleRadians = Math.atan2(dy, dx);
                
                if (!isNaN(angleRadians)) {
                    var calculatedAngle = angleRadians * RAD_TO_DEG;
                    
                    // 检查是否超出角度限制
                    if (calculatedAngle > ref.laserMaxAngle || calculatedAngle < ref.laserMinAngle) {
                        // 超出限制，清除目标
                        ref.autoTarget = null;
                        targetRotation = 0;
                    } else {
                        // 在限制内，追踪目标
                        targetRotation = calculatedAngle;
                        
                        // 渲染锁定视觉效果
                        if (ref.是否为主角 && ref.autoTarget.aabbCollider) {
                            AABBRenderer.renderAABB(ref.autoTarget.aabbCollider, 0, ref.isRocketMode ? "scan4" : "scan1");
                        }
                    }
                }
            }
            
            // 平滑旋转到目标角度
            var currentRotation = ref.laserRotation;
            var delta = targetRotation - currentRotation;
            
            // 确保旋转走最短路径
            if (delta > 180) {
                delta -= 360;
            } else if (delta < -180) {
                delta += 360;
            }
            
            currentRotation += delta * ref.laserRotationSpeed;
            ref.laserRotation = currentRotation;
        }
    }

    /* ===== 7. 绘制 ===== */
    自机.isRocketMode = ref.isRocketMode;
    _root.装备生命周期函数.G1111视觉更新(ref);
};

_root.装备生命周期函数.G1111视觉更新 = function (ref:Object) {
    if(ref.cf6FixedNpc && (ref.自机.__cf6G1111!==ref || ref.cf6Version!==ref.自机.version
        || ref.cf6Weapon!==ref.自机.长枪 || ref.weaponValue!==ref.自机.长枪.value))return;
    var 长枪:MovieClip = ref.自机[ref.gunString];
    if (!长枪) return;

    长枪.gotoAndStop(ref.currentFrame);

    // 激光模组角度同步
    var laser:MovieClip = 长枪.激光模组;
    if(ref.cf6FixedNpc && laser!=undefined)laser._visible=false;
    if (laser != undefined && !isNaN(ref.laserRotation)) {
        laser._rotation = ref.laserRotation;
    }
};
