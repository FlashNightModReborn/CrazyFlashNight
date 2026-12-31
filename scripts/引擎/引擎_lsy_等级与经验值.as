

_root.最大等级 = 60;
_root.等级限制 = 100;

_root.根据等级得升级所需经验 = function(等级):Number{
	var 经验 = Math.floor(13 * 等级 * 等级 * 等级 * 等级 + 500);
	if (!isNaN(经验) && 经验 > 0) return 经验;
	return 1000000000000;
}

_root.根据等级计算获得技能点 = function(等级):Number{
	if (_root.isChallengeMode()) return 15;
	if (等级 > 70) return 100;
	if (等级 > 60) return 90;
	if (等级 > 50) return 80;
	if (等级 > 40) return 70;
	if (等级 > 30) return 60;
	if (等级 > 20) return 50;
	if (等级 > 10) return 30;
	return 20;
}

// 现役经验 owner 的事实提交：XP 不扣减，等级推进本身就是幂等水位。
// 任务/健身 durable candidate 使用同一纯规则，但仍由各自领域拥有快照和保存。
_root.提交经验成长 = function(强制即时:Boolean):Object {
    var 计划:Object = org.flashNight.arki.unit.PlayerGrowthRules.plan(Number(_root.经验值), 强制即时);
    if (计划 == null) return null;
    if (!计划.changed) return 计划;
    var 技能点:Number = Number(_root.技能点数) + 计划.skillPoints;
    var 新身价:Number = Number(_root.基础身价值) * 计划.level;
    if (!org.flashNight.arki.unit.PlayerGrowthRules.whole(Number(_root.技能点数))
            || !org.flashNight.arki.unit.PlayerGrowthRules.whole(技能点) || !isFinite(新身价) || 新身价 < 0) return null;
    try { org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(_root.存档系统); }
    catch (成长准入错误) { trace("[Growth] fact commit rejected before writes"); return null; }
    _root.等级 = 计划.level;
    _root.技能点数 = 技能点;
    _root.身价 = 新身价;
    // 新世界首次 HUD 快照可能早于任何击杀或 UI 回调。这里只同步派生区间，不投影旧体。
    _root.上次升级需要经验值 = _root.根据等级得升级所需经验(计划.level - 1);
    _root.升级需要经验值 = _root.根据等级得升级所需经验(计划.level);
    return 计划;
}

_root.健身房主角是否升级 = function() {
    // 旧健身入口保留名字；现役 GymTrainingPanelService 自己持有 durable 事务。
    _root.主角是否升级(_root.等级, _root.经验值);
}

// 任务成长的等级/SP/身价已经与奖励同盘提交；这里只同步当前单位和动效。
_root.投影已提交任务成长 = function(提交前等级,成长归属:Object) {
    var 控制对象 = TargetCacheManager.findHero();
    var 成长投影:Object=_root.等级>提交前等级
        ? org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.refresh(控制对象,_root.等级,成长归属)
        : {status:"unchanged",reason:"",playEffect:false};
    try {
    _root.升级需要经验值 = _root.根据等级得升级所需经验(_root.等级);
    _root.上次升级需要经验值 = _root.等级 > 1 ? _root.根据等级得升级所需经验(_root.等级 - 1) : 0;
    _root.玩家信息界面.刷新经验值显示();
    _root.玩家信息界面.刷新hp显示();
    _root.玩家信息界面.刷新mp显示();
    if(成长投影.playEffect) EffectSystem.Effect("升级动画", 控制对象._x, 控制对象._y, 100);
    } catch(成长显示错误) {trace("[Growth] optional display failed after projection");}
    return 成长投影;
}

_root.主角是否升级 = function(当前等级, 当前经验值) {
    // 兼容签名，不使用可能来自旧回调的 XP/Lv 参数重放已提交事实。
    var 实际等级:Number=Number(_root.等级);
    var 累计经验:Number=Number(_root.经验值);
    if (!org.flashNight.arki.unit.PlayerGrowthRules.whole(实际等级) || !(实际等级 > 0)
            || !org.flashNight.arki.unit.PlayerGrowthRules.whole(累计经验)
            || 实际等级 >= org.flashNight.arki.unit.PlayerGrowthRules.currentLimit()) return;
    // 击杀和掉落通知可多次进入；无成长/延迟期间只读阈值，不分配计划对象。
    var 计划:Object=null;
    if (累计经验 >= _root.根据等级得升级所需经验(实际等级)
            && !org.flashNight.arki.unit.PlayerGrowthRules.isDeferred()) {
        计划=_root.提交经验成长(false);
        if (计划 == null) return;
    }
    if (计划 != null && 计划.changed) {
        var 控制对象:Object;
        var 成长归属:Object=null;
        try {
            控制对象=TargetCacheManager.findHero();
            成长归属=org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.captureIntentOwner("experience");
        } catch (成长身份错误) { trace("[Growth] capture failed; facts still require save"); }
        try { org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave(); }
        catch (成长保存错误) { trace("[Growth] save attempt failed; committed facts remain dirty"); }
        // 保存同步回调可能切档/换体；只交付原 owner，不向后来新体追发恢复。
        if (成长归属 != null) {
            try {
                var 战斗升级投影:Object = org.flashNight.arki.unit.Action.Regeneration.LevelUpRecovery.refresh(控制对象, 计划.level, 成长归属);
                if (战斗升级投影.playEffect) EffectSystem.Effect("升级动画", 控制对象._x, 控制对象._y, 100);
            } catch (成长投影错误) { trace("[Growth] projection/effect failed after fact commit"); }
        }
    }
    // 显示失败不能跳过已提交成长的保存；溢出条只由显示端钳制。
    try {
        _root.升级需要经验值 = _root.根据等级得升级所需经验(_root.等级);
        _root.上次升级需要经验值 = _root.等级 > 1 ? _root.根据等级得升级所需经验(_root.等级 - 1) : 0;
        _root.玩家信息界面.刷新经验值显示();
        if (计划 != null && 计划.changed) {
            _root.玩家信息界面.刷新hp显示();
            _root.玩家信息界面.刷新mp显示();
        }
    } catch (成长显示错误) { trace("[Growth] optional display failed after commit"); }
}

_root.经验值计算 = function(最小经验值, 最大经验值, 怪物等级, 怪物最大等级){
	var tmp_exp = Math.floor((最小经验值 + (最大经验值 - 最小经验值) / (怪物最大等级 - 1) * 怪物等级) * _root.难度等级);
	if (isNaN(tmp_exp) || tmp_exp <= 1) tmp_exp = 1;
	
	//战宠加经验
	for (var i = 0; i < _root.出战宠物id库.length; i++){
		var petid = 出战宠物id库[i];
		var 宠物对象 = _root.宠物mc库[i];
		var 当前宠物信息 = _root.宠物信息[petid];
		if (宠物对象.hp > 0 && 当前宠物信息[4] == 1){
			// 宠物进度独立于玩家等级上限；在首次宠物经验/结构写入前标脏，
			// 避免满级玩家跳过下方主角经验分支后丢失本场宠物成长。
			if (_root.存档系统 != undefined) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
			//
			if (当前宠物信息.length < 6) 当前宠物信息.push({});
			if (!当前宠物信息[5] || typeof 当前宠物信息[5] == "number") 当前宠物信息[5] = {};
			if (!当前宠物信息[5].宠物升级经验) 当前宠物信息[5].宠物升级经验 = 0;
			
			var 旧升级阈值:Number = Number(当前宠物信息[5].宠物升级所需经验);
			if (!isFinite(旧升级阈值) || !(旧升级阈值 > 0)) {
				当前宠物信息[5].宠物升级所需经验 = _root.战宠UI函数.计算战宠升级所需经验(
					宠物对象.兵种, 宠物对象.等级);
			}

			当前宠物信息[5].宠物升级经验 += tmp_exp;

			if (当前宠物信息[5].宠物升级经验 > 当前宠物信息[5].宠物升级所需经验 && 当前宠物信息[1] < 等级限制){
				当前宠物信息[1]++;
				当前宠物信息[5].宠物升级经验 = 0;
				// 先提交完整等级事实，再把场景重建当成可恢复投影。Dressup 战宠升级会
				// 替换 MovieClip，下一档阈值必须只读存档与宠物库权威。
				当前宠物信息[5].宠物升级所需经验 = _root.战宠UI函数.计算战宠升级所需经验(
					_root.宠物库[当前宠物信息[0]].Identifier, 当前宠物信息[1]);
				var 升级重建完成:Boolean = false;
				try{
					升级重建完成 = _root.宠物升级加载(i) === true;
				}catch(升级重建错误){
					// 等级事实已经提交；场景重建只是升级冷路投影，异常不能中断
					// 后续宠物/玩家经验结算，也不能把本次升级伪装成可重试失败。
					trace("[战宠升级] 场景重建失败: " + 升级重建错误);
				}
				try{
					_root.战宠UI函数.记录宠物刷新结果(
						petid, 升级重建完成, "auto_level_up");
				}catch(刷新标记错误){
					trace("[战宠升级] refresh-deferred 标记失败: " + 刷新标记错误);
				}
				try{
					_root.发布消息("宠物" + _root.战宠UI函数.获取宠物显示名(petid) + "已升级！");
				}catch(升级提示错误){
					trace("[战宠升级] 提示失败: " + 升级提示错误);
				}
			}
		}
	}

	_root.等级 = Number(_root.等级);
	var 收益等级:Number = org.flashNight.arki.unit.PlayerGrowthRules.experienceLevel();
	if (收益等级 < org.flashNight.arki.unit.PlayerGrowthRules.currentLimit()){
		if (!org.flashNight.arki.unit.PlayerGrowthRules.whole(Number(_root.经验值))) return;

		if (收益等级 > 怪物等级)
		{
			tmp_exp = Math.floor(tmp_exp / (收益等级 - 怪物等级) * _root.难度等级);
		}
		var 新经验:Number = Number(_root.经验值) + tmp_exp;
        if (!org.flashNight.arki.unit.PlayerGrowthRules.whole(新经验)) return;
		_root.经验值 = 新经验;
		// Plan A audit: 经验值变更必须标脏；升级路径已 flushNow，不升级时本标脏保证 debounce 落盘
		org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
		_root.主角是否升级(_root.等级,_root.经验值);
	}
}

_root.宠物升级加载 = function(mc库索引):Boolean{
	// 兼容旧调用者的 mc 库索引，但所有单位类型都交给同一个同步两阶段入口；
	// 不再保留 Dressup 重建、普通宠原地改值两套容易漂移的升级实现。
	var 宠物信息数组号 = Number(_root.出战宠物id库[mc库索引]);
	if(!isFinite(宠物信息数组号) || 宠物信息数组号 < 0) return false;
	var 当前宠物信息 = _root.宠物信息[宠物信息数组号];
	if(!当前宠物信息 || 当前宠物信息[4] != 1 || !(Number(当前宠物信息[2]) >= 0)) return false;
	return _root.战宠UI函数.重建宠物单位(
		宠物信息数组号, true, "升级动画2") === true;
}

