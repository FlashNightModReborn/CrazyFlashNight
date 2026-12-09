/**
 * 技能路由器 - 容器化技能支持
 *
 * 目的：将所有"技能启动的跳帧入口"收口到统一路由。
 * 说明：技能容器化已完成，本文件只负责复用路由基础逻辑，不做额外兼容/兜底。
 *
 * 依赖：RoutingLifecycle（生命周期/浮空/结束清理），引擎_fs_路由基础.as 保留为旧资源兼容门面
 *
 * API说明：
 *   - 技能标签跳转_旧(unit, skillName): 从外部触发技能跳帧入口
 *   - 技能man载入后跳转_旧(man, unit): man加载完成后跳转到技能帧（旧实现）
 *   - 载入后跳转技能容器(container, unit): 容器化技能入口
 *
 * @author flashNight
 * @version 3.0 - 使用路由基础收敛结构
 */


_root.技能路由 = {};

// 与拳刀路由共用状态作业：回调由 StateTransition 的 class activation 在 goto 后执行。
_root.技能路由.__job_载入后跳转 = function(unit:MovieClip):Void {
    RoutingLifecycle.preparePoseAndBonus(unit);
    if (unit.dispatcher != null) unit.dispatcher.publish("skillStart", unit, unit.技能名);
    _root.技能路由.载入后跳转技能容器(unit.container, unit);
};

/**
 * 技能标签跳转（旧实现）
 * 用于外部代码触发技能时调用，如释放行为、AI释放等场景
 *
 * @param unit:MovieClip 执行技能的单位
 * @param skillName:String 技能名称（对应man时间轴上的帧标签）
 */
_root.技能路由.技能标签跳转_旧 = function(unit:MovieClip, skillName:String):Void {
    if (!org.flashNight.arki.unit.Action.Skill.ComboExecution.routeStarted(unit, skillName)) return;
    unit.技能名 = skillName;
    RoutingLifecycle.applyMovementSkillFacing(unit, skillName);
    // issue #7 bug3：位移技能（闪现/小跳/一瞬千击）开一个短时「位移锁向」窗口，期间 HitUpdater
    // 不翻转受击面向，避免受击翻面让脱困位移反向冲进人堆。帧戳自动过期（无需 FLA 末帧清理），
    // 窗口仅覆盖这三招的位移帧。窗口值偏宽更安全：偏短=漏修一部分；偏长=受击短暂不转面向（基本无感）。
    // 30 帧为初值，按真机手感微调（dash 实际帧长在 FLA 时间轴，静态分析无法精确取得）。
    if (skillName == "闪现" || skillName == "小跳" || skillName == "一瞬千击") {
        unit.位移锁向截止帧 = _root.帧计时器.当前帧数 + 30;
    }
    RoutingLifecycle.ensureTempY(unit);

    // 主角容器的开始事务必须由 goto 后作业接手，旧 man 的调用链可以在跳帧时终止。
    if (unit.兵种 === "主角-男") {
        RoutingIntent.triggerStateTransitionJob(unit, "技能", RoutingIntent.LABEL_CONTAINER,
            _root.技能路由.__job_载入后跳转, RoutingIntent.LABEL_CONTAINER);
        return;
    }
    unit.状态改变("技能");
    RoutingLifecycle.preparePoseAndBonus(unit);
    if (unit.dispatcher != null) unit.dispatcher.publish("skillStart", unit, skillName);

    // 其他单位维持旧 man 跳帧
    var man:MovieClip = unit.man;
    RoutingLifecycle.bindMovement(man);
    RoutingLifecycle.bindEndCleanup(man, unit, "战技", "技能结束", "技能浮空");
    _root.技能路由.技能man载入后跳转_旧(man, unit);
};

/**
 * 技能man载入后跳转（旧实现）
 * 用于man剪辑加载完成后，根据unit.技能名跳转到对应帧
 *
 * @param man:MovieClip man剪辑自身
 * @param unit:MovieClip man的父级单位（通过unit.技能名获取目标帧）
 */
_root.技能路由.技能man载入后跳转_旧 = function(man:MovieClip, unit:MovieClip):Void {
    man.gotoAndPlay(unit.技能名);
};

/**
 * 容器化技能入口（从"技能容器"状态的container onClipEvent(load)调用）
 *
 * @param container:MovieClip 技能容器状态下的占位容器（保持不可见）
 * @param unit:MovieClip 执行技能的单位
 */
_root.技能路由.载入后跳转技能容器 = function(container:MovieClip, unit:MovieClip):Void {
    var 技能名:String = unit.技能名;
    var initObj:Object = RoutingLifecycle.buildPublicContainerInit(container);
    var attachResult:Object = ContainerAttachAction.attach(unit, ContainerSpec.KIND_SKILL, 技能名, initObj);
    if (attachResult.status !== ContainerAttachAction.STATUS_OK) {
        // 数据/资源错配的最后防线：不执行依赖 man 的生命周期，并立即退出空容器状态。
        // recoverMissingSkillContainer 内部以 unit.动画完毕() 复用死亡/浮空/攻击模式的既有恢复语义。
        RoutingLifecycle.recoverMissingSkillContainer(unit);
        return;
    }
    var man:MovieClip = attachResult.man;
    RoutingLifecycle.handleFloat(man, unit, "技能浮空");
    RoutingLifecycle.bindEndCleanup(man, unit, "战技", "技能结束", "技能浮空");
};

/**
 * 动画完毕处理
 * @param enableDoubleJump:Boolean 可选，传入true则保留空中二段跳特性
 */
_root.技能路由.动画完毕 = function(man:MovieClip, unit:MovieClip, enableDoubleJump:Boolean):Void {
    RoutingLifecycle.completeAnimation(man, unit, enableDoubleJump);
};
