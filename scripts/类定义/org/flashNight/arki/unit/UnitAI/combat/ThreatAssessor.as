import org.flashNight.arki.unit.UnitAI.combat.IncomingFire;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;

// ThreatAssessor -- 威胁评估（从 ActionArbiter 提取）
//
// 前置条件：update 方法要求 data.updateSelf() 已在当帧执行。
// 原始 bt* 始终保留；人形预警快照只限制新增压力，不抹去损血和包围。
class org.flashNight.arki.unit.UnitAI.combat.ThreatAssessor {

    private var p:Object;

    // 撤退紧迫度
    private var _prevHpRatio:Number;
    private var _retreatUrgency:Number;

    // 自主人形的近期生命损失。治疗不抵扣掉血，同一帧多次仲裁只衰减一次。
    private var _recentLoss:Number = 0;
    private var _lossFrame:Number = -1;
    // 按独立预警帧计数，重复仲裁不能制造持续压制。
    private var _lastWarningFrame:Number = -999;
    private var _warningSamples:Number = 0;
    private var _denseWarningSamples:Number = 0;

    // 包围度 + 近距密度
    private var _encirclement:Number;
    private var _nearbyCount:Number;
    private var _leftEnemyCount:Number;
    private var _rightEnemyCount:Number;
    private var _lastEncirclementFrame:Number;

    public function ThreatAssessor(personality:Object) {
        this.p = personality;
        _prevHpRatio = NaN;
        _retreatUrgency = 0;
        _encirclement = 0;
        _nearbyCount = 0;
        _leftEnemyCount = 0;
        _rightEnemyCount = 0;
        _lastEncirclementFrame = -999;
    }

    // ---- Getters ----

    public function getRetreatUrgency():Number {
        return _retreatUrgency;
    }

    public function getEncirclement():Number {
        return _encirclement;
    }

    public function getNearbyCount():Number {
        return _nearbyCount;
    }

    public function getLeftEnemyCount():Number {
        return _leftEnemyCount;
    }

    public function getRightEnemyCount():Number {
        return _rightEnemyCount;
    }

    public function canAngle(data:UnitAIData, frame:Number):Boolean {
        var fire:IncomingFire = data.self._aiIncoming;
        return fire != null && _recentLoss < 0.04 && fire.allowsAngle(data, frame);
    }

    // ---- 撤退紧迫度（burst damage tracking）----

    // hpRatio 从 data.hp / data.hpMax 读取（聚合字段，零 MC 直读）
    public function updateRetreatUrgency(data:UnitAIData, frame:Number):Void {
        var maxHP:Number = data.hpMax;
        var hpRatio:Number = (maxHP > 0) ? Math.max(0, Math.min(1, data.hp / maxHP)) : 1;
        var hpDelta:Number = hpRatio - _prevHpRatio;
        _prevHpRatio = hpRatio;
        if (isNaN(hpDelta)) hpDelta = 0;
        if (data.self._aiIncoming != null || AIEnvironment.isAutonomousMercenary(data.self)) {
            if (_lossFrame != frame) {
                var gap:Number = frame - _lossFrame;
                _recentLoss = gap >= 40 || gap < 0 ? 0 : _recentLoss * (1 - gap / 40);
                _lossFrame = frame;
            }
            if (hpDelta < 0) _recentLoss -= hpDelta;
        }
        if (hpDelta < -0.01) {
            _retreatUrgency = Math.min(1,
                _retreatUrgency + Math.max(0, -hpDelta - p.勇气 * 0.15) * 3);
        }
        _retreatUrgency *= 0.92;
        if (_retreatUrgency < 0.05) _retreatUrgency = 0;
    }

    // ---- 空间感知（包围度 + 近距密度 + 射弹预警）----

    // 包围度/近距密度每 16 帧周期性采样，射弹预警逐帧。
    // 射弹数据从 data.btFrame/btCount/btMinETA 读取（聚合字段，零 MC 直读）。
    public function updateSpatialAwareness(data:UnitAIData, frame:Number, combatTarget:MovieClip):Void {
        var self:MovieClip = data.self;

        data.softFireFrame = data.softFireScan = -1;
        var merc:Boolean = AIEnvironment.isAutonomousMercenary(self);
        // 包围度 + 近距密度检测（周期性，每 16 帧）
        if (frame - _lastEncirclementFrame >= 16) {
            _lastEncirclementFrame = frame;
            var scanRange:Number = 250;
            var leftCount:Number = TargetCacheManager.getEnemyCountInRange(self, 8, scanRange, 0, true);
            var rightCount:Number = TargetCacheManager.getEnemyCountInRange(self, 8, 0, scanRange, true);
            _leftEnemyCount = leftCount;
            _rightEnemyCount = rightCount;
            _encirclement = Math.min(1, leftCount * rightCount / 4);
            _nearbyCount = TargetCacheManager.getEnemyCountInRange(self, 16, 150, 150, true);
        }

        // 预警和站位提供风险提示。若尚未受重创，避免同一批预警反复叠加成长期撤退。
        // 未提供战斗目标时保持基础压力评估。只有已确认的对手参与主动换血预算。
        var holdLine:Boolean = combatTarget != null && combatTarget === data.target
            && combatTarget._parent === self._parent && combatTarget._parent != null
            && combatTarget.hp > 0 && !combatTarget.element
            && typeof combatTarget.是否为敌人 == "boolean" && typeof self.是否为敌人 == "boolean"
            && combatTarget.是否为敌人 !== self.是否为敌人
            && merc
            && data.hpMax > 0 && data.hp > data.hpMax * (0.68 - 0.18 * p.勇气)
            && (_recentLoss < 0.05 + p.勇气 * 0.05
                || (data.hp > 0.72 * data.hpMax && _recentLoss < 0.115
                    && _nearbyCount <= 1 && _encirclement <= 0.25));
        var strongSide:Boolean = holdLine && data.target != null && data.target.等级 > 0
            && self.等级 >= data.target.等级 + 8;
        var priorRisk:Number = _retreatUrgency;
        // 包围加剧低勇气角色的撤退紧迫度
        if (_encirclement > 0.2) {
            var courageDampen:Number = 1.0 - p.勇气;
            _retreatUrgency = Math.min(1, _retreatUrgency + _encirclement * courageDampen * 0.3);
            if (holdLine && _nearbyCount <= (strongSide ? 5 : 3)) {
                _retreatUrgency = Math.min(_retreatUrgency, Math.max(priorRisk, 0.31 - 0.09 * p.勇气));
            }
        }

        // 射弹预警（从 data 聚合字段读取）
        var btAge:Number = frame - data.btFrame;
        var btCount:Number = data.btCount;
        if (btAge >= 0 && btAge <= 1 && !isNaN(btCount) && btCount > 0) {
            var btETA:Number = data.btMinETA - btAge;
            if (isNaN(btETA) || btETA < 0) btETA = 0;
            var btUrgency:Number = Math.min(0.5, btCount * 0.1)
                * Math.max(0, 1 - btETA / 20)
                * (1 - p.勇气 * 0.7);
            var lightWarningGrace:Boolean = false;
            var denseWarningGrace:Boolean = false;
            if (merc) {
                if (data.btFrame != _lastWarningFrame) {
                    var warningGap:Number = data.btFrame - _lastWarningFrame;
                    var warningAdjacent:Boolean = warningGap > 0 && warningGap <= 6;
                    _warningSamples = warningAdjacent ? _warningSamples + 1 : 1;
                    // 稀疏采样不能重置同一段压制中已用过的密集宽限。
                    _denseWarningSamples = (warningAdjacent ? _denseWarningSamples : 0) + (btCount > 5 ? 1 : 0);
                    _lastWarningFrame = data.btFrame;
                }
                // 只扩大健康且近期几乎未失血者的预警预算适用范围。
                // 稀疏预警可短暂换血。瞬时密集簇与持续密集压制分开判断。
                if (data.hpMax > 0 && data.hp > data.hpMax * 0.80 && _recentLoss < 0.025) {
                    lightWarningGrace = btCount <= 3 && _warningSamples <= 5;
                    denseWarningGrace = btCount > 5 && btCount < 10
                        && _denseWarningSamples <= (btCount == 6 ? 4 : 2);
                }
            }
            // 当前单一弱敌、同向预警且确实保有换血余量时，仅约束新增退意。
            // 方向一致无法排除多个来源，因此最后再检查全场敌人数。
            if (merc
                && data.hpMax > 0 && data.hp > data.hpMax * 0.60 && _recentLoss < 0.05
                && _nearbyCount < 2 && _encirclement <= 0.2 && (btCount <= 5 || denseWarningGrace)
                && Math.abs(data.btDirX) == btCount) {
                var source:MovieClip = self._btShooter;
                if (source != null && source === data.target && source._parent === self._parent && source.hp > 0
                    && ((source.是否为敌人 === true && self.是否为敌人 === false)
                        || (source.是否为敌人 === false && self.是否为敌人 === true))
                    && source.等级 > 0 && (self.等级 - source.等级 >= 10
                        || (lightWarningGrace && self.等级 - source.等级 >= 5))
                    && TargetCacheManager.getEnemyCount(self, 1) == 1) {
                    btUrgency = budgetWarning(_retreatUrgency, btUrgency, p.勇气);
                    // 轻压仍保留受击反应。避免先让低威胁预警耗尽可承受的余量。
                    if (lightWarningGrace) {
                        btUrgency = Math.min(btUrgency, Math.max(0, 0.16 - _retreatUrgency));
                    }
                }
            }
            if (holdLine && btCount <= (strongSide ? 8 : 5)
                && _nearbyCount < 4 && _encirclement <= 0.5) {
                var budget:Number = (strongSide ? 0.21 : 0.32) - 0.10 * p.勇气;
                btUrgency = Math.min(btUrgency, Math.max(0, budget - _retreatUrgency));
            }
            // 关卡人形、出战同伴与标定人形共享同一证据；旧佣兵专属的等级差规则仍只对原对象生效。
            var fire:IncomingFire = self._aiIncoming;
            if (fire != null && AIEnvironment.mayAssessFire(self)) {
                var why:String = fire.assess(data, frame, combatTarget, _recentLoss, _encirclement, _nearbyCount);
                fire.lightAt = why == "light" ? frame : -1;
                var oldAdd:Number = btUrgency;
                if (why == "light" || why == "steady") {
                    if (fire.useBudget) {
                        // 不降低既有压力，仍保留比人设更优先的真实危险。
                        var ceiling:Number = 0.21 - 0.1 * p.勇气;
                        btUrgency = fire.consumed == data.btFrame ? 0
                            : Math.min(btUrgency, Math.max(0, ceiling - _retreatUrgency));
                        fire.consumed = data.btFrame;
                    }
                    if (why == "light" && fire.useResponse && _retreatUrgency < 0.5) {
                        data.softFireFrame = frame;
                        data.softFireScan = data.btFrame;
                    }
                }
                if (fire.reported == data.btFrame) {
                    if (self._aiAudit != null && self._arenaCalibrationUnit === true) self._aiAudit.repeated++;
                } else {
                    fire.reported = data.btFrame;
                    if (self._aiTrial != null && AIEnvironment.isFireTrial(self)) {
                        self._aiTrial.recordWarning(data, frame, why, btETA, _recentLoss, _retreatUrgency, oldAdd, btUrgency);
                    }
                    if (AIEnvironment.getAILogLevel() >= 3) {
                        AIEnvironment.log("[AI-FIRE] uid=" + self._name + " F:" + frame
                            + " scan=" + data.btFrame + " count=" + btCount + " eta=" + btETA
                            + " reason=" + why + " max=" + fire.peakRaw + " hpCost=" + fire.projected
                            + " near=" + fire.nearCost + " covered=" + fire.nearCovered
                            + " critCap=" + fire.rateBound + " impact=" + fire.impact + " recent=" + _recentLoss + " originalAdd=" + oldAdd
                            + " gate=" + p.retreatEnterThreshold + " add=" + btUrgency
                            + " before=" + _retreatUrgency + " response=" + (data.softFireFrame == frame));
                    }
                }
            }
            _retreatUrgency = Math.min(1, _retreatUrgency + btUrgency);
        }
    }

    // 人形佣兵可承担零碎伤害时，限制预警单独推动的撤退。
    // 不降低已有紧迫度，受击、夹击与即时技能反应继续走原始通道。
    public static function budgetWarning(current:Number, addition:Number, courage:Number):Number {
        var ceiling:Number = 0.34 - 0.12 * courage;
        return Math.min(addition, Math.max(0, ceiling - current));
    }
}
