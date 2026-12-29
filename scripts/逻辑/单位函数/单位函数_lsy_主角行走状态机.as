// 控制块由 onEnterFrame 独立驱动。暂停时 AI 不更新，不能消费上次方向、攻击或换弹意图。
// 仅冻结正在循环的全身移动姿态。持枪行走共用可独立换弹/射击的上身，不能对它随意 play。
_root.主角函数.行走暂停门 = function(self:MovieClip):Boolean {
	var body:MovieClip = self.man;
	var saved:String = body.__walkPauseState;
	if (_root.暂停 === true) {
		if (body != null && saved == undefined && !body.换弹标签 && !body.reloadFrameControlActive) {
			var mode:String = self.攻击模式;
			if (self.状态 == mode + "跑" || ((mode == "空手" || mode == "兵器" || mode == "手雷") && self.状态 == mode + "行走")) {
				body.__walkPauseState = self.状态;
				body.stop();
			}
		}
		return true;
	}
	// 标记放在原实例，避免同名 man 被替换后误启动新动作。
	if (saved != undefined) {
		delete body.__walkPauseState;
		if (saved == self.状态 && !body.换弹标签 && !body.reloadFrameControlActive) body.play();
	}
	return false;
};

_root.主角函数.持枪行走状态机 = function(){
	var self:MovieClip = this._parent;
	if (_root.gameworld.__combatAdmitted === false) return;
	if(self.__cf6TraversalOwner!==undefined || self.__cf6ElevatorPoseOwner!==undefined || self.__cf6VehicleOwner!==undefined) return;
	if ((_root.暂停 === true || self.man.__walkPauseState != undefined) && _root.主角函数.行走暂停门(self)) return;
	// 手枪搓招入口：→B / Shift→B / Shift←B（后射/前冲射击/后跳射击/瞬踢追射）。
	// 覆盖 手枪站立/行走/跑 与 手枪2站立/行走/跑 全部六个状态；命中即接管本帧，
	// B 不再落到下方换弹/射击分支。函数未加载时跳过（守卫防 include 顺序问题）。
	if (_root.技能函数.手枪搓招检查 && _root.技能函数.手枪搓招检查(self)) return;
	//按攻击键后若需要转换状态则停止行走判定2帧
	// _root.发布消息("持枪行走状态机", self.行走冷却帧)
	if(self.行走冷却帧 > 0){
		self.行走冷却帧--;
	}else{
		self.行走();
	}

	if (self.操控编号 != -1 && !_root.控制目标全自动){
		var 切前攻击模式:String = self.攻击模式;
		var 切前状态:String = self.状态;
		self.按键控制攻击模式();
		// 模式切换已接管状态（含同模式重入切手技“攻击模式切换”），本帧禁止继续穿透到旧状态机的换弹/射击分支（#593）
		if (self.状态 != 切前状态 || self.攻击模式 != 切前攻击模式) return;
	}
	// R/F 在同一个持枪动作仲裁点消费：R > F > A/B。
	// 跑姿切换后的 man 要到下一帧才绑定换弹函数：意图只在 man ready 后消费，
	// 不使用 unit 锁、轮询任务或无界延迟重试。
	var 当前输入帧:Number = _root.帧计时器.当前帧数;
	var 待处理战斗意图:Object = org.flashNight.arki.unit.Action.Input.UnitActionIntentService.peek(
		self,
		org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
		当前输入帧
	);
	var 有副武器换弹意图:Boolean = 待处理战斗意图 != null
		&& 待处理战斗意图.kind == org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_SUBWEAPON_RELOAD;
	var 有主武器换弹意图:Boolean = 待处理战斗意图 != null
		&& 待处理战斗意图.kind == org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD;

	// 同采样帧 R 永远压过 F，并立即清除输掉的 F 意图。
	if (self.动作C && 有副武器换弹意图) {
		org.flashNight.arki.unit.Action.Input.UnitActionIntentService.take(
			self,
			org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
			org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_SUBWEAPON_RELOAD,
			当前输入帧,
			true
		);
		待处理战斗意图 = null;
		有副武器换弹意图 = false;
	}

	var 主武器换弹请求:Boolean = self.动作C || 有主武器换弹意图;
	var 副武器换弹请求:Boolean = 有副武器换弹意图
		&& org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.canReloadManual(self);
	if (有副武器换弹意图 && !副武器换弹请求) {
		org.flashNight.arki.unit.Action.Input.UnitActionIntentService.take(
			self,
			org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
			org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_SUBWEAPON_RELOAD,
			当前输入帧,
			false
		);
	}

	if (主武器换弹请求 || 副武器换弹请求){
        var 换弹目标状态:String = null;
        if (!self.移动射击 && self.状态 != self.攻击模式 + "站立") {
            换弹目标状态 = self.攻击模式 + "站立";
        } else if (self.移动射击 && self.状态 === self.攻击模式 + "跑") {
            换弹目标状态 = self.攻击模式 + "行走";
        }
        if (换弹目标状态 != null) {
            // 跳父时间轴前保存冷却与有界点按意图；旧 man 卸载后不依赖后续代码。
            self.行走冷却帧 = 2;
            if (主武器换弹请求 && !有主武器换弹意图) {
                org.flashNight.arki.unit.Action.Input.UnitActionIntentService.submit(
                    self, org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
                    org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD,
                    当前输入帧, 2, null, 30);
            }
            self.状态改变(换弹目标状态);
            return;
        }
		if (主武器换弹请求) {
			var 主武器换弹就绪:Boolean = typeof self.man.开始换弹 == "function";
			if (!主武器换弹就绪) {
				// 将跑姿 R 的一次性点按延续到 ready man；holding R 仍保持原有连续候补语义。
				if (!有主武器换弹意图) {
					org.flashNight.arki.unit.Action.Input.UnitActionIntentService.submit(
						self,
						org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
						org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD,
						当前输入帧,
						2,
						null,
						30
					);
				}
				return;
			}
			if (有主武器换弹意图) {
				org.flashNight.arki.unit.Action.Input.UnitActionIntentService.take(
					self,
					org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
					org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD,
					当前输入帧,
					false
				);
			}
			self.man.开始换弹();
		} else {
			var 副武器换弹就绪:Boolean = typeof self.man.开始副武器换弹 == "function";
			if (!副武器换弹就绪) {
				return;
			}
			var 已消费副武器意图:Object = org.flashNight.arki.unit.Action.Input.UnitActionIntentService.take(
				self,
				org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
				org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_SUBWEAPON_RELOAD,
				当前输入帧,
				false
			);
			if (已消费副武器意图 != null) self.man.开始副武器换弹();
		}
	}else if (self.动作A || self.动作B){
		var 需要切换状态 = false;
		var 目标状态 = self.状态;
		if(!self.移动射击 && self.状态 != self.攻击模式 + "站立"){
			需要切换状态 = true;
			目标状态 = self.攻击模式 + "站立";
		}else if(self.移动射击 && self.状态 === self.攻击模式 + "跑"){
			需要切换状态 = true;
			目标状态 = self.攻击模式 + "行走";
		}
		if (self.动作B && !self.动作A && 需要切换状态) {
			org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.requestShoot(self);
			return;
		}
		if (需要切换状态) {
			self.状态改变(目标状态);
			if(!self.移动射击) self.行走冷却帧 = 2;
		}
		if (self.动作A) {
			self.格斗架势 = true;
			// _root.发布消息("主角函数.持枪行走状态机", "开始射击");
			self.man.开始射击();
		}
		if (self.动作B) {
			org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.requestShoot(self);
		}
	}

}

_root.主角函数.双枪行走状态机 = function(){
	var self:MovieClip = this._parent;
	if (_root.gameworld.__combatAdmitted === false) return;
	if(self.__cf6TraversalOwner!==undefined || self.__cf6ElevatorPoseOwner!==undefined || self.__cf6VehicleOwner!==undefined) return;
	if ((_root.暂停 === true || self.man.__walkPauseState != undefined) && _root.主角函数.行走暂停门(self)) return;
	//按攻击键后若需要转换状态则停止行走判定2帧
	// _root.发布消息("双枪行走状态机", self.行走冷却帧)
	if(self.行走冷却帧 > 0){
		self.行走冷却帧--;
	}else{
		self.行走();
	}

    if (self.操控编号 != -1 && !_root.控制目标全自动){
        var 切前攻击模式:String = self.攻击模式;
        var 切前状态:String = self.状态;
        self.按键控制攻击模式();
        // 模式切换已接管状态，本帧禁止继续穿透到旧状态机的换弹/射击/攻击分支（#593）
        if (self.状态 != 切前状态 || self.攻击模式 != 切前攻击模式) return;
	}
    var 当前输入帧:Number = _root.帧计时器.当前帧数;
    var 待处理战斗意图:Object = org.flashNight.arki.unit.Action.Input.UnitActionIntentService.peek(
        self, org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT, 当前输入帧);
    var 有主武器换弹意图:Boolean = 待处理战斗意图 != null
        && 待处理战斗意图.kind == org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD;
    if (self.动作C || 有主武器换弹意图) {
        var 换弹目标状态:String = null;
        if (!self.移动射击 && self.状态 != self.攻击模式 + "站立") {
            换弹目标状态 = self.攻击模式 + "站立";
        } else if (self.移动射击 && self.状态 === self.攻击模式 + "跑") {
            换弹目标状态 = self.攻击模式 + "行走";
        }
        if (换弹目标状态 != null) {
            self.行走冷却帧 = 2;
            if (!有主武器换弹意图) {
                org.flashNight.arki.unit.Action.Input.UnitActionIntentService.submit(
                    self, org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
                    org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD,
                    当前输入帧, 2, null, 30);
            }
            self.状态改变(换弹目标状态);
            return;
        }
        if (typeof self.man.开始换弹 != "function") {
            if (!有主武器换弹意图) {
                org.flashNight.arki.unit.Action.Input.UnitActionIntentService.submit(
                    self, org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
                    org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD,
                    当前输入帧, 2, null, 30);
            }
            return;
        }
        if (有主武器换弹意图) {
            org.flashNight.arki.unit.Action.Input.UnitActionIntentService.take(
                self, org.flashNight.arki.unit.Action.Input.UnitActionIntentService.CHANNEL_COMBAT,
                org.flashNight.arki.unit.Action.Input.UnitActionIntentService.KIND_PRIMARY_RELOAD, 当前输入帧, false);
        }
        self.man.开始换弹();
	}else if (self.动作A || self.动作B){
		if(!self.移动射击 && self.状态 != self.攻击模式 + "站立"){
			self.状态改变(self.攻击模式 + "站立");
			self.行走冷却帧 = 2;
		}else if(self.移动射击 && self.状态 === self.攻击模式 + "跑"){
			self.状态改变(self.攻击模式 + "行走");
		}
		if (self.动作A) self.man.主手开始射击();
		if (self.动作B) self.man.副手开始射击();
	}
}

_root.主角函数.拳刀行走状态机 = function(){
	var self:MovieClip = this._parent;
	if (_root.gameworld.__combatAdmitted === false) return;
	if(self.__cf6TraversalOwner!==undefined || self.__cf6ElevatorPoseOwner!==undefined || self.__cf6VehicleOwner!==undefined) return;
	if ((_root.暂停 === true || self.man.__walkPauseState != undefined) && _root.主角函数.行走暂停门(self)) return;
	// 文天的旧控制块会跨进兵器攻击帧。此时行走会切回站立，使刀招每帧重播起手。
	if (self.状态 === "兵器攻击" && self.单位编号 == 295
		&& org.flashNight.arki.unit.UnitAI.behavior.StoryHumanoidBehavior.usesProbability(self)) return;
	self.行走();
	/*
	_root.服务器.发布服务器消息("拳刀行走状态机 " + "行走冷却帧:" + 行走冷却帧 +
        " 上行:" + self.上行 +
        " 下行:" + self.下行 +
        " 上下移动射击:" + 上下移动射击 +
        " isShooting:" + (self.主手射击中 || self.副手射击中) +
        " isActionA:" + self.动作A +
        " isActionB:" + self.动作B +
        " 射击最大后摇中:" + 射击最大后摇中 +
        " isReloading:" + self.man.换弹标签 +
        " shouldRestrictMovement:" + (((self.主手射击中 || self.副手射击中) &&
                                (射击最大后摇中 || self.动作A || self.动作B)) ||
                                self.man.换弹标签)
    );
	*/
    if (self.操控编号 != -1 && !_root.控制目标全自动){
        var 切前攻击模式:String = self.攻击模式;
        var 切前状态:String = self.状态;
        self.按键控制攻击模式();
        // 模式切换已接管状态，本帧禁止继续穿透到旧状态机的换弹/射击/攻击分支（#593）
        if (self.状态 != 切前状态 || self.攻击模式 != 切前攻击模式) return;
	}
	if (self.动作A){
        // 仅截住已收招的剧情刀兵续按。容器内的连段、角色移动和其他控制器仍由原逻辑处理。
        if (self.兵种 === "主角-男" && (self.状态 === "兵器站立" || self.状态 === "兵器行走" || self.状态 === "兵器跑")
            && org.flashNight.arki.unit.UnitAI.behavior.StoryHumanoidBehavior.usesProbability(self)
            && self.unitAI.stateMachine.holdBladeRestart()) return;
        if (org.flashNight.arki.unit.Action.Huofeng.HuofengRules.profileActive(self)) {
            self.__huofeng.startAttack(self.状态 === self.攻击模式 + "跑");
            return;
        }
		self.格斗架势 = true;
		if (self.状态 === self.攻击模式 + "跑"){
			self.状态改变(self.攻击模式 + "冲击");
		}else{
			// 主角-男普攻连招容器化：单容器内跳帧（不覆盖冲击/跑攻）
			if (self.攻击模式 === "空手" && self.兵种 === "主角-男") {
				_root.空手攻击路由.主角普攻连招开始(self);
			} else if (self.攻击模式 === "兵器" && self.兵种 === "主角-男") {
				_root.兵器攻击路由.主角普攻连招开始(self);
			} else {
				self.状态改变(self.攻击模式 + "攻击");
			}
		}
	}else if (self.动作B){
		self.跳();
	}
}

_root.主角函数.手雷行走状态机 = function(){
	var self:MovieClip = this._parent;
	if (_root.gameworld.__combatAdmitted === false) return;
	if(self.__cf6TraversalOwner!==undefined || self.__cf6ElevatorPoseOwner!==undefined || self.__cf6VehicleOwner!==undefined) return;
	if ((_root.暂停 === true || self.man.__walkPauseState != undefined) && _root.主角函数.行走暂停门(self)) return;
	// _root.发布消息("手雷行走状态机", 行走冷却帧)
	self.行走();
    if (self.操控编号 != -1 && !_root.控制目标全自动){
        var 切前攻击模式:String = self.攻击模式;
        var 切前状态:String = self.状态;
        self.按键控制攻击模式();
        // 模式切换已接管状态，本帧禁止继续穿透到旧状态机的换弹/射击/攻击分支（#593）
        if (self.状态 != 切前状态 || self.攻击模式 != 切前攻击模式) return;
	}
	if (self.动作A){
		self.格斗架势 = true;
		self.状态改变("手雷攻击");
	}
}
