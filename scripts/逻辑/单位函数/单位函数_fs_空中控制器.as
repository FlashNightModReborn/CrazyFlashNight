
/**
 * 空中控制器（单位级）
 *
 * 目标：
 * - 统一管理空中（_y / 垂直速度 / 浮空 / temp_y）的更新，避免多个系统并发写入导致冲突
 * - 支持技能浮空、自然落地、跳跃浮空、喷气背包等“来源(source)”并发叠加
 * - 约束：同一帧只允许一个“物理积分器”写入 _y / 垂直速度（本控制器）
 *
 * 备注：
 * - 本文件只做“纵向物理/落地收尾”的统一；横向移动/旋转/阴影等仍由各系统负责
 */

_root.空中控制器 = _root.空中控制器 || {};

/** 容差：用于解决 Flash _y 精度导致的贴地抖动 */
_root.空中控制器._TOL = 0.5;

/** 内部：确保 unit.__air 存在 */
_root.空中控制器.确保 = function(unit:MovieClip):Object {
    if (!unit) return null;
    if (!unit.__air) {
        unit.__air = { sources: {} };
        _global.ASSetPropFlags(unit, ["__air"], 1, false);
    }
    if (!unit.__air.sources) unit.__air.sources = {};
    return unit.__air;
};

/** 内部：判断 sources 是否为空 */
_root.空中控制器._hasAnySource = function(air:Object):Boolean {
    if (!air || !air.sources) return false;
    for (var k:String in air.sources) {
        return true;
    }
    return false;
};

/** 停止控制器任务 */
_root.空中控制器.停止 = function(unit:MovieClip):Void {
    if (!unit || !unit.__air) return;
    EnhancedCooldownWheel.I().removeTaskByLabel(unit, "__air.step");
    delete unit.__air.jetStepDone;
    delete unit.__air.running;
};

/** 启动控制器任务（每单位一个） */
_root.空中控制器.启动 = function(unit:MovieClip, scheduleOnly:Boolean):Void {
    if (!unit) return;
    var air:Object = _root.空中控制器.确保(unit);
    if (!air) return;

    if (air.running) return;
    air.running = true;

    // 装备回调接手本次物理步时，只登记后续定时任务。
    if (!scheduleOnly) {
        _root.空中控制器._tick(unit);
        if (unit.__air !== air || !air.running) return;
    }

    EnhancedCooldownWheel.I().addOrUpdateTask(
        unit,
        "__air.step",
        _root.空中控制器._tick,
        33,
        true,
        true,
        [unit]
    );
};

/** 设置/更新来源 */
_root.空中控制器.设置源 = function(unit:MovieClip, name:String, data:Object):Void {
    if (!unit || !name) return;
    var air:Object = _root.空中控制器.确保(unit);
    if (!air) return;
    air.sources[name] = data || {};
    _root.空中控制器.启动(unit);
};

/** 清除来源 */
_root.空中控制器.清除源 = function(unit:MovieClip, name:String):Void {
    if (!unit || !unit.__air || !unit.__air.sources) return;
    // 清理本来就没有的来源不能中断落地回调中的交接。
    if (unit.__air.sources[name] == undefined) return;
    delete unit.__air.sources[name];
    if (!_root.空中控制器._hasAnySource(unit.__air)) {
        _root.空中控制器.停止(unit);
    }
};

// =============================================================================
// 对外高层 API：供“路由基础 / 跳跃 / 喷气背包”调用
// =============================================================================

/**
 * 启用技能浮空（用于空中释放技能/战技后维持重力更新）
 * @param unit:MovieClip
 * @param floatFlag:String 例如 "技能浮空"/"战技浮空"
 * @param man:MovieClip 技能/战技 man（可选，用于回写落地标记）
 */
_root.空中控制器.启用技能浮空 = function(unit:MovieClip, floatFlag:String, man:MovieClip):Void {
    // 支持“时序提前设置”的悬停需求：容器帧脚本可能在启用技能浮空之前调用 设置技能浮空悬停
    var hover:Boolean = (unit && unit.__pendingSkillFloatHover == true);
    if (unit && unit.__pendingSkillFloatHover != undefined) {
        delete unit.__pendingSkillFloatHover;
    }
    var source:Object = { floatFlag: floatFlag, man: man, hover: hover };
    if (man) man.__skillFloatSource = source;
    _root.空中控制器.设置源(unit, "skillFloat", source);
};

/**
 * 设置技能浮空悬停模式（用于气功类“空中读条”技能）
 *
 * 语义：
 * - enable=true：暂停 skillFloat 的重力下坠，并立即取消当前下坠速度（避免“设置后仍掉一帧”的体感）
 * - enable=false：恢复 skillFloat 的正常重力积分
 *
 * 说明：
 * - 该功能只作用于 skillFloat 来源，不影响跳跃浮空/自然落地/喷气背包等来源
 * - 若调用时 skillFloat 尚未启用，会将意图暂存到 unit.__pendingSkillFloatHover，待启用时消费
 *
 * @param unit:MovieClip
 * @param enable:Boolean
 */
_root.空中控制器.设置技能浮空悬停 = function(unit:MovieClip, enable:Boolean):Void {
    if (!unit) return;
    _root.发布消息("设置技能浮空悬停", enable);
    var air:Object = _root.空中控制器.确保(unit);
    if (!air || !air.sources) return;

    var sf:Object = air.sources.skillFloat;
    if (sf != undefined) {
        sf.hover = (enable == true);
        if (sf.hover) {
            // 立即取消下坠：正数表示向下速度
            if (isNaN(unit.垂直速度) || unit.垂直速度 > 0) {
                unit.垂直速度 = 0;
            }
        }
        _root.空中控制器.启动(unit);
        return;
    }

    // skillFloat 尚未启用：暂存到下一次启用时消费
    if (enable == true) {
        unit.__pendingSkillFloatHover = true;
        _global.ASSetPropFlags(unit, ["__pendingSkillFloatHover"], 1, false);
    } else {
        delete unit.__pendingSkillFloatHover;
    }
};

/** 关闭技能浮空（仅停止物理控制；是否清标记由控制器内部按状态处理） */
_root.空中控制器.关闭技能浮空 = function(unit:MovieClip):Void {
    _root.空中控制器.清除源(unit, "skillFloat");
};

/**
 * 启用自然落地（技能在空中结束但不触发二段跳时使用）
 * @param unit:MovieClip
 */
_root.空中控制器.启用自然落地 = function(unit:MovieClip):Void {
    _root.空中控制器.设置源(unit, "naturalFall", {});
};

/** 关闭自然落地 */
_root.空中控制器.关闭自然落地 = function(unit:MovieClip):Void {
    _root.空中控制器.清除源(unit, "naturalFall");
};

/**
 * 启用跳跃浮空（用于空手跳等需要脚本重力的跳跃状态）
 * @param unit:MovieClip
 * @param man:MovieClip 跳跃状态 man（用于读取坠地中等标记，并落地时回调动画完毕）
 */
_root.空中控制器.启用跳跃浮空 = function(unit:MovieClip, man:MovieClip):Void {
    _root.空中控制器.设置源(unit, "jumpFloat", { man: man });
};

/** 关闭跳跃浮空 */
_root.空中控制器.关闭跳跃浮空 = function(unit:MovieClip):Void {
    _root.空中控制器.清除源(unit, "jumpFloat");
};

/**
 * 启用快速下落（用于震地等快速下落攻击技能）
 * @param unit:MovieClip
 * @param man:MovieClip 技能容器 man（用于回写落地标记和控制播放）
 * @param gravity:Number 自定义重力加速度（默认20，比标准重力更强）
 * @param minHeight:Number 最小高度阈值，低于此高度视为落地（默认30）
 */
_root.空中控制器.启用快速下落 = function(unit:MovieClip, man:MovieClip, gravity:Number, minHeight:Number):Void {
    if (!unit) return;
    if (gravity == undefined || isNaN(gravity)) gravity = 20;
    if (minHeight == undefined || isNaN(minHeight)) minHeight = 30;
    var air:Object = _root.空中控制器.确保(unit);
    var binding:Object = man.__fastFallBinding;
    if (man && (binding == undefined || binding.air !== air)) {
        binding = {air:air};
        man.__fastFallBinding = binding;
        var previous:Function = man.onUnload;
        man.onUnload = function():Void {
            var owns:Boolean = unit.__air === air && binding.source != undefined && air.sources.fastFall === binding.source;
            if (owns) delete air.sources.fastFall;
            if (previous != undefined) previous.apply(this);
            // 前任卸载可以登记新来源。保留运行中的物理步，等同步交接结束后再决定是否停轮。
            if (owns && unit.__air === air && unit._parent != undefined && !_root.空中控制器._hasAnySource(air)) {
                if (unit.Z轴坐标 - unit._y > _root.空中控制器._TOL) _root.空中控制器.启用自然落地(unit);
                else _root.空中控制器.停止(unit);
            }
        };
    }
    if (binding.source != undefined && air.sources.fastFall === binding.source) return;
    var fall:Object = {man:man, gravity:gravity, minHeight:minHeight};
    if (binding != undefined) binding.source = fall;
    _root.空中控制器.设置源(unit, "fastFall", fall);
};

/** 地震、觉醒震地的等待帧和攻击前复核使用同一脚点。30px 只在快落积分时使用。 */
_root.空中控制器.震地仍需下落 = function(unit:MovieClip, man:MovieClip):Boolean {
    var height:Number = unit.Z轴坐标 - unit._y;
    var tol:Number = _root.空中控制器._TOL;
    var sources:Object = unit.__air.sources;
    if (sources.fastFall != undefined && sources.fastFall === man.__fastFallBinding.source) return true;
    if (height > tol) return true;
    if (Math.abs(height) <= tol) {
        if ((sources.skillFloat != undefined || sources.jumpFloat != undefined) && unit.垂直速度 < 0) return true;
        if (height != 0) unit._y = unit.Z轴坐标;
    }
    return false;
};

/** 关闭快速下落 */
_root.空中控制器.关闭快速下落 = function(unit:MovieClip):Void {
    _root.空中控制器.清除源(unit, "fastFall");
};

/**
 * 启用被击飞浮空（用于被击飞状态的浮空控制）
 * 特殊逻辑：硬直中暂停重力，落地后触发倒地状态
 * @param unit:MovieClip
 * @param man:MovieClip 被击飞状态的 man 剪辑
 */
_root.空中控制器.启用被击飞浮空 = function(unit:MovieClip, man:MovieClip, owner:Object):Void {
    // #503 设置源可能同步落地。登记在前，直接启动的新来源也要撤销旧卸载的写权。
    if (unit.兵种 == "主角-男") {
        var air:Object = _root.空中控制器.确保(unit);
        if (owner != null) air.knockbackOwner = owner;
        else delete air.knockbackOwner;
    }
    _root.空中控制器.设置源(unit, "knockback", owner != null ? owner : {man:man});
};

/** 技能接管时保留浮空和已经运行的积分任务。正常落地可能先删物理源，仍由原所有者结清保护。 */
_root.空中控制器.释放击飞归属 = function(unit:MovieClip, owner:Object, successor:Object):Void {
    var air:Object = unit.__air;
    if (owner == null || air.knockbackOwner !== owner) return;
    var current:Object = air.sources.knockback;
    if (successor != null) {
        if (current !== owner || air.sources.skillFloat !== successor) return;
    } else if (current != null && current !== owner) {
        return;
    }
    delete air.knockbackOwner;
    if (owner.grantedProtection && unit.防止无限飞) {
        unit.无敌 = false;
        unit.防止无限飞 = false;
    }
    if (successor == null && air.sources.skillFloat == undefined) unit.浮空 = false;
    if (current === owner) _root.空中控制器.关闭被击飞浮空(unit);
};

/** 关闭被击飞浮空 */
_root.空中控制器.关闭被击飞浮空 = function(unit:MovieClip):Void {
    _root.空中控制器.清除源(unit, "knockback");
};

/**
 * 更新喷气背包来源（由 jetpackCheck 每帧调用）
 *
 * @param unit:MovieClip
 * @param active:Boolean 是否处于喷气背包飞行流程（喷气背包开始飞行/飞行浮空）
 * @param thrust:Number  当前帧期望推力（0 表示不推）
 * @param legacyImpulse:Number 普通喷气这一装备周期各次调用的实际升高量之和；省略时沿用定时推力接口。
 * @param onlyHoverInSkill:Boolean 技能/战技期间的特殊模式：
 *        - 允许技能自身的上升（如升龙拳）
 *        - 允许喷气推力上升（玩家按住飞行键）
 *        - 禁止自然下坠（不施加重力）
 */
_root.空中控制器.更新喷气背包 = function(unit:MovieClip, active:Boolean, thrust:Number, onlyHoverInSkill:Boolean, legacyImpulse:Number):Void {
    if (!active) {
        _root.空中控制器.清除源(unit, "jetpack");
        return;
    }
    var air:Object = _root.空中控制器.确保(unit);
    if (!air) return;
    var jet:Object = air.sources.jetpack;
    if (!jet) {
        jet = { active: true };
        air.sources.jetpack = jet;
    }
    jet.thrust = thrust || 0;
    jet.onlyHoverInSkill = (onlyHoverInSkill == true);
    if (legacyImpulse === undefined) {
        jet.equipmentDriven = false;
    } else if (!jet.equipmentDriven && _root.空中控制器._普通喷气(unit, air.sources)) {
        jet.equipmentDriven = true;
    }
    if (jet.equipmentDriven) {
        // 一次装备采样只推进一次。整段飞行沿用这个节拍，技能接手时由同一 _tick 选择来源。
        // 下一次时间轮回调只确认这一步；缺少后续装备采样时，时间轮自动接回重力。
        _root.空中控制器.启动(unit, true);
        air.jetStepDone = true;
        _root.空中控制器._tick(unit, legacyImpulse || 0);
    } else {
        _root.空中控制器.启动(unit);
    }
};

_root.空中控制器._普通喷气 = function(unit:MovieClip, sources:Object):Boolean {
    var state:String = unit.状态;
    if (sources.skillFloat != undefined || sources.naturalFall != undefined ||
        sources.fastFall != undefined || sources.knockback != undefined) return false;
    // 普通跳点火后仍由跳跃动画收尾，但背包与站立起飞共用一次纵向积分。
    if (sources.jumpFloat != undefined) {
        return (state == "空手跳" || state == "兵器跳") && !sources.jumpFloat.man.坠地中;
    }
    return state != "技能" && state != "战技" && state.indexOf("跳") == -1 &&
        state.indexOf("击倒") == -1 && state.indexOf("倒地") == -1;
};

// =============================================================================
// 核心：统一纵向物理 tick
// =============================================================================

_root.空中控制器._tick = function(unit:MovieClip, jetImpulse:Number):Void {
    // unit 可能已被卸载
    if (!unit || unit._parent == undefined) {
        return;
    }
    var air:Object = unit.__air;
    if (!air || !air.sources) {
        return;
    }
    if (jetImpulse === undefined && air.jetStepDone) {
        air.jetStepDone = false;
        return;
    }
    if (!_root.空中控制器._hasAnySource(air)) {
        _root.空中控制器.停止(unit);
        return;
    }

    var jet:Object = air.sources.jetpack;

    var tol:Number = _root.空中控制器._TOL;
    var z:Number = unit.Z轴坐标;
    if (!isFinite(z)) {
        // 已升空的背包保有上次确认的地面。位置被其他回调写坏时，仍能按这条地面落下。
        if (!jet || !isFinite(unit.起始Y)) return;
        z = unit.起始Y;
        unit.Z轴坐标 = z;
    }

    var state:String = unit.状态;

    // 状态切换时的来源让出（保持旧逻辑一致）
    // - 自然落地：进入跳跃/技能/战技时通常由对应系统接管；__自然落地接管=true 则不让出
    if (air.sources.naturalFall != undefined && !unit.__自然落地接管) {
        if (state == "空手跳" || state == "兵器跳" || state == "技能" || state == "战技") {
            delete air.sources.naturalFall;
        }
    }

    // - 跳跃浮空：仅在跳跃状态下有效，离开跳跃状态立即让出（避免落地回调误触发）
    if (air.sources.jumpFloat != undefined) {
        if (state != "空手跳" && state != "兵器跳") {
            delete air.sources.jumpFloat;
        }
    }

    if (!_root.空中控制器._hasAnySource(air)) {
        _root.空中控制器.停止(unit);
        return;
    }

    // 需要纵向积分的来源：任意一个存在即可
    var ff:Object = air.sources.fastFall;
    var kb:Object = air.sources.knockback;
    var hasPhysics:Boolean = (air.sources.skillFloat != undefined) || (air.sources.naturalFall != undefined) || (air.sources.jumpFloat != undefined) || (jet && jet.active) || (ff != undefined) || (kb != undefined);

    if (!hasPhysics) {
        _root.空中控制器.停止(unit);
        return;
    }

    if (isNaN(unit.垂直速度)) unit.垂直速度 = 0;
    var ordinaryJet:Boolean = jet && jet.equipmentDriven && _root.空中控制器._普通喷气(unit, air.sources);
    if (jet) {
        // 技能、急落或受击接管后的实际速度由该来源决定。返回普通喷气时不得找回旧的上升速度。
        if (ordinaryJet && jet.resumeFromOther && jetImpulse === undefined) unit.flySpeed = -unit.垂直速度;
        jet.resumeFromOther = !ordinaryJet;
        if (jet.equipmentDriven && jetImpulse === undefined) jet.thrust = 0;
    }

    // 快速下落模式：使用自定义重力，独立处理
    if (ff != undefined) {
        var ffGravity:Number = ff.gravity || 20;
        var ffMinHeight:Number = ff.minHeight || 30;
        var currentHeight:Number = z - unit._y;

        if (currentHeight >= ffMinHeight) {
            // 还在空中，继续下落
            unit.垂直速度 += ffGravity;
            unit._y += unit.垂直速度;
            if (unit._y > z) {
                unit._y = z;
            }
            unit.temp_y = unit._y;
            unit.浮空 = true;
        } else {
            // 已落地
            unit._y = z;
            unit.temp_y = 0;
            unit.浮空 = false;
            unit.技能浮空 = false;
            if (unit.flySpeed > 0) {
                unit.flySpeed = 0;
            }
            delete air.sources.fastFall;
            if (ff.man) {
                ff.man.落地 = true;
                ff.man.play(); // 继续播放技能动画
            }
        }
        // 快速下落时不执行其他物理逻辑
        if (unit.__air === air && !_root.空中控制器._hasAnySource(air)) {
            _root.空中控制器.停止(unit);
        }
        return;
    }

    // 被击飞浮空模式：硬直中暂停重力，独立处理
    if (kb != undefined) {
        // 硬直中暂停重力更新：抬升/重力积分与落地检测都只在非硬直时执行。
        // 【Bug 修复】落地检测必须与抬升同门控。否则贴地单位在残留硬直窗口内被二次击倒时，
        //   抬升被跳过（_y 仍 == z）而落地检测照跑（z >= z 成立）→ 零滞空立刻倒地。
        //   硬直只冻结物理、不判定落地；待硬直结束再积分并落地，保留被击飞滞空弧线。
        if (unit.硬直中 != true) {
            unit.浮空 = true;
            unit._y += unit.垂直速度;
            unit.垂直速度 += _root.重力加速度;

            // 落地检测（积分后判定）：与统一落地块(:447)/isInAir 对齐用 z - tol，
            // 避免定时器时序下单位停在 [z-0.5, z) 带内与容差判定口径不一致。
            if (unit._y >= z - tol) {
                unit._y = z;
                // 对齐 fastFall 落地(:319-322) 与统一落地块(:441-443)：落地必须复位 temp_y/浮空，
                // 否则 temp_y 残留正值会让下一次击飞误走"已在空中"分支而拿不到上升初速（放大本 bug）。
                unit.temp_y = 0;
                unit.浮空 = false;
                delete air.sources.knockback;
                if (kb.man) {
                    kb.man.落地 = true;
                    // 受身反制时触发动画完毕，否则触发倒地状态
                    if (kb.man.受身反制) {
                        unit.动画完毕();
                    } else {
                        unit.状态改变("倒地");
                    }
                }
            }
        }

        // 被击飞时不执行其他物理逻辑
        if (unit.__air === air && !_root.空中控制器._hasAnySource(air)) {
            _root.空中控制器.停止(unit);
        }
        return;
    }

    // 喷气背包：技能/战技期间特殊处理
    var hoverInSkill:Boolean = (jet && jet.active && jet.onlyHoverInSkill == true && (state == "技能" || state == "战技"));
    // 技能浮空悬停：用于“空中读条”技能（例如龟派气功），仅暂停重力下坠
    var sfHover:Boolean = (air.sources.skillFloat != undefined && air.sources.skillFloat.hover == true && (state == "技能" || state == "战技"));

    // 每次普通喷气的即时位移，加上当期 flySpeed；松键后仅惯性和重力继续生效。
    if (ordinaryJet) {
        var legacySpeed:Number = unit.flySpeed;
        if (air.sources.jumpFloat != undefined && !jetImpulse) legacySpeed = -unit.垂直速度;
        if ((legacySpeed - legacySpeed) != 0) legacySpeed = -unit.垂直速度;
        // 场景或动作可先把角色放回地面。旧的上升惯性不能越过这次接地，飞行键的新推力仍可正常起飞。
        if (!jetImpulse && unit._y >= z - tol) legacySpeed = 0;
        unit._y -= (jetImpulse || 0) + legacySpeed;
        unit.temp_y = unit._y;
        legacySpeed -= _root.重力加速度;
        unit.flySpeed = legacySpeed;
        // 旧 flySpeed 向上为正，技能和受击读取的垂直速度向下为正。
        unit.垂直速度 = -legacySpeed;
        unit.浮空 = (unit._y < z - tol);
    } else if (hoverInSkill) {
        // 技能/战技期间：允许技能上升 + 允许喷气推力上升，但禁止自然下坠
        // 1. 先应用喷气推力（玩家按住飞行键时提供上升）
        if (jet.thrust > 0) {
            var desiredV:Number = -jet.thrust;
            if (unit.垂直速度 > desiredV) {
                unit.垂直速度 = desiredV;
            }
        }
        // 2. 应用当前垂直速度（技能自身设定的 + 喷气推力）
        unit._y += unit.垂直速度;
        unit.temp_y = unit._y;
        // 3. 清零垂直速度，不施加重力 → 无操作则悬停
        unit.垂直速度 = 0;
        unit.浮空 = (unit._y < z - tol);
    } else if (sfHover) {
        // 技能浮空悬停：停止下坠但不干扰技能脚本的主动上升（若技能写入负垂直速度则仍可上升）
        if (unit.垂直速度 > 0) {
            unit.垂直速度 = 0;
        }
        unit._y += unit.垂直速度;
        unit.temp_y = unit._y;
        unit.垂直速度 = 0;
        unit.浮空 = (unit._y < z - tol);
    } else {
        // 推力：以“设置上升速度下限”的方式实现（不叠加更强上升，避免干扰技能本身的上升）
        if (jet && jet.active && jet.thrust > 0) {
            var desiredV:Number = -jet.thrust;
            if (unit.垂直速度 > desiredV) {
                unit.垂直速度 = desiredV;
            }
        }

        // 位置/速度更新（与既有任务逻辑保持一致：先位移后加速度）
        unit._y += unit.垂直速度;
        unit.temp_y = unit._y;
        unit.垂直速度 += _root.重力加速度;
        unit.浮空 = (unit._y < z - tol);
    }

    // 技能浮空的“跳跃中方向”横向修正（保持旧逻辑：仅技能浮空时可用）
    if (air.sources.skillFloat != undefined && !(jet && jet.active)) {
        if (unit.跳跃中上下方向 == "上") {
            unit.跳跃上下移动("上", unit.跳横移速度 / 2);
        } else if (unit.跳跃中上下方向 == "下") {
            unit.跳跃上下移动("下", unit.跳横移速度 / 2);
        }
        if (unit.跳跃中左右方向 == "右") {
            unit.移动("右", unit.跳横移速度);
        } else if (unit.跳跃中左右方向 == "左") {
            unit.移动("左", unit.跳横移速度);
        }
    }

    // 状态切换：跳跃接管时，技能浮空需要让出控制权并清标记
    if (air.sources.skillFloat != undefined) {
        if (state == "空手跳" || state == "兵器跳" || state == unit.攻击模式 + "跳") {
            // 让出控制权给跳跃状态：这里不清 unit[floatFlag]
            // - enableDoubleJump 场景需要把“技能浮空”带到跳跃 load 阶段由启动跳跃浮空消费
            // - 非 enableDoubleJump 场景会在技能 man 的 onUnload 中清掉该标记
            delete air.sources.skillFloat;
        }
    }

    // 落地判定
    if (unit._y >= z - tol) {
        unit._y = z;
        unit.temp_y = 0;
        unit.浮空 = false;

        // 先提交本次落地的来源和标记，再通知可能开启下一动作的动画。
        var finishAnimation:Boolean = false;
        if (air.sources.skillFloat != undefined) {
            sf = air.sources.skillFloat;
            if (sf.floatFlag) unit[sf.floatFlag] = false;
            if (sf.man) sf.man.落地 = true;
            delete air.sources.skillFloat;
        }

        if (air.sources.naturalFall != undefined) {
            finishAnimation = (unit.__自然落地接管 == true);
            delete unit.__自然落地接管;
            unit.技能浮空 = false;
            _root.效果("灰尘1", unit._x, unit._y, unit._xscale);
            _root.播放音效("soundland.wav");
            delete air.sources.naturalFall;
        }

        if (air.sources.jumpFloat != undefined) {
            var jf:Object = air.sources.jumpFloat;
            var manRef:MovieClip = jf ? jf.man : null;
            if (manRef) {
                manRef.落地 = true;
                if (!manRef.坠地中 || manRef._currentframe < 77) {
                    _root.效果("灰尘1", unit._x, unit._y, unit._xscale);
                    _root.播放音效("soundland.wav");
                    finishAnimation = true;
                }
            } else {
                finishAnimation = true;
            }
            delete air.sources.jumpFloat;
        }

        if (jet && jet.active) {
            unit.flySpeed = 0;
            unit.flyType = -1;
            unit.飞行浮空 = false;
            unit.喷气背包开始飞行 = 0;
            unit.leftFlySpeed = unit.rightFlySpeed = 0;
            unit.upFlySpeed = unit.downFlySpeed = 0;
            unit._rotation = 0;
            // 恢复角色阴影素材的地面注册点，静止到下一次切换动作也能正确贴地。
            unit.shadow._x = -15.2;
            unit.shadow._y = 233.05;
            unit.shadow._rotation = 0;
            _root.fly_isFly1 = false;
            _root.fly_isFly2 = false;
            // 仅在落地时补一次落地效果（避免与 jumpFloat 重复）
            _root.效果("灰尘1", unit._x, unit._y, unit._xscale);
            _root.播放音效("soundland.wav");
            delete air.sources.jetpack;
        }
        if (finishAnimation) unit.动画完毕();
    }

    // 无来源则停止
    if (unit.__air === air && !_root.空中控制器._hasAnySource(air)) {
        _root.空中控制器.停止(unit);
    }
};
