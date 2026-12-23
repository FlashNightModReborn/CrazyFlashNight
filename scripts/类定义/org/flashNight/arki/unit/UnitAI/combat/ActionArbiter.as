import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.UnitAI.combat.strategies.SkillCandidateStrategy;
import org.flashNight.arki.unit.UnitAI.combat.strategies.PreBuffStrategy;
import org.flashNight.arki.spatial.move.Mover;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.combat.UtilityEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.ActionExecutor;
import org.flashNight.arki.unit.UnitAI.core.AIContext;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.combat.DecisionTrace;
import org.flashNight.arki.unit.UnitAI.combat.PipelineFactory;
import org.flashNight.arki.unit.UnitAI.combat.StanceManager;
import org.flashNight.arki.unit.UnitAI.combat.WeaponEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.HealExecutor;
import org.flashNight.arki.unit.UnitAI.combat.scoring.ScoringPipeline;
import org.flashNight.arki.unit.UnitAI.combat.ThreatAssessor;
import org.flashNight.arki.unit.UnitAI.combat.IncomingFire;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletThreatScanProcessor;

/**
 * ActionArbiter — 统一动作决策管线
 *
 * 架构：策略组（候选源 + 过滤器）+ 集中评分 + Boltzmann 选择 + 统一执行
 *
 * body 轨候选源（context → strategy[] 映射，受 evalDepth 智力门控）：
 *   engage   → [BasicAttackStrategy, SkillCandidateStrategy, ReloadStrategy]
 *   chase    → [PreBuffStrategy, ReloadStrategy]
 *   selector → []（selector 是瞬态，只做 stance + item 评估）
 *   retreat  → [PreBuffStrategy]
 *
 * 智力门控（PipelineFactory.STRATEGY_DEPTH）：
 *   depth 1: BasicAttack + Skill + 一次性预战增益
 *   depth 2: + engage紧急换弹
 *   depth 3: + chase战术换弹
 *   depth 4: + 临时预战增益和撤退解围
 *
 * 过滤器（顺序执行）：
 *   AnimLockFilter   → 技能期仅保留 skill/preBuff；换弹期仅保留 priority=0
 *   InterruptFilter  → 中断规则（默认 candidate.priority < current.priority；技能允许技能互断）
 *
 * 三轨并行：
 *   body  : 技能/平A/换弹/预战buff — 互斥管线（本类核心）
 *   stance: 武器模式选择 — 独立冷却
 *   item  : 血包使用 — 独立冷却
 *
 * Candidate 结构：
 *   { name, type, priority, commitFrames, score, skill?, mode? }
 *   priority: 0=emergency(躲避/解围霸体), 1=skill/preBuff, 2=reload, 3=attack
 *   中断规则：严格小于（<）才能中断 → 同优先级不互断
 */
class org.flashNight.arki.unit.UnitAI.combat.ActionArbiter {

    // ── 组件引用 ──
    private var _executor:ActionExecutor;
    private var _scorer:UtilityEvaluator;
    private var _stanceMgr:StanceManager;
    private var _weaponEval:WeaponEvaluator;
    private var _healExec:HealExecutor;
    private var p:Object;                    // personality 引用
    private var _rng:LinearCongruentialEngine;

    // ── 策略组（候选源 + 过滤器）──
    private var _sources:Object;             // { "engage": [...], "chase": [...], "selector": [] }
    private var _filters:Array;              // [AnimLockFilter, InterruptFilter]

    // ── 复用候选池 ──
    private var _candidates:Array;

    // ── 反抖动状态（共享给 MomentumPost）──
    private var _jitterState:Object;

    // ── 评分管线 ──
    private var _pipeline:ScoringPipeline;

    // ── 事件响应状态 ──
    private var _recentHitFrame:Number;
    private var _selfRef:MovieClip;
    private var _onHitCallback:Function;
    private var _onSkillEndCallback:Function;

    // ── 单 tick 黑板（复用单例）──
    private var _ctx:AIContext;

    // ── 决策追踪（可观测性）──
    private var _trace:DecisionTrace;

    // ── 威胁评估（提取到 ThreatAssessor）──
    private var _threat:ThreatAssessor;

    // ── 角落激进模式（S7: 被逼入角落时主动解围而非继续逃跑）──
    // corneredAggression 暂留在 ActionArbiter（依赖 _prepareContext 内 build 后的时序）
    private var _corneredAggression:Number = 0;
    private var _lastSurvivalGateLogFrame:Number = -999;

    // ═══════ 构造 ═══════

    public function ActionArbiter(personality:Object, scorer:UtilityEvaluator, self:MovieClip) {
        this.p = personality;
        this._scorer = scorer;
        this._threat = new ThreatAssessor(personality);
        this._stanceMgr = new StanceManager();
        this._weaponEval = new WeaponEvaluator(personality, this._stanceMgr);
        this._healExec = new HealExecutor(personality);
        this._executor = new ActionExecutor();
        this._rng = LinearCongruentialEngine.getInstance();
        this._candidates = [];
        this._jitterState = { lastActionType: null, lastSkillName: null, repeatCount: 0 };
        this._recentHitFrame = -999;
        this._selfRef = self;
        BulletThreatScanProcessor.register(self);
        this._ctx = new AIContext();
        this._trace = new DecisionTrace();

        // ── 声明式管线构建（PipelineFactory 注册表驱动）──
        // personality.aiSpec 可选：{ mods, posts, sources, filters }
        // null → 使用 PipelineFactory.DEFAULT_* 全量配置
        var deps:Object = {
            personality: personality,
            scorer: scorer,
            weaponEval: this._weaponEval,
            rng: this._rng,
            jitterState: this._jitterState,
            executor: this._executor
        };
        var spec:Object = personality.aiSpec;

        var mods:Array = PipelineFactory.buildMods(spec != null ? spec.mods : null, deps);
        var posts:Array = PipelineFactory.buildPosts(spec != null ? spec.posts : null, deps);
        this._pipeline = new ScoringPipeline(scorer, mods, posts);
        this._sources = PipelineFactory.buildSources(spec != null ? spec.sources : null, deps, personality.evalDepth);
        this._filters = PipelineFactory.buildFilters(spec != null ? spec.filters : null, deps);

        // ── 事件订阅 ──
        if (self.dispatcher != undefined && self.dispatcher != null) {
            var arbiter:ActionArbiter = this;

            this._onHitCallback = function() {
                arbiter._recentHitFrame = AIEnvironment.getFrame();
            };
            self.dispatcher.subscribe("hit", this._onHitCallback, arbiter);

            this._onSkillEndCallback = function() {
                var currentState:String = self.状态;
                if (currentState != "技能" && currentState != "战技") {
                    arbiter._executor.expireBodyCommit();
                }
            };
            self.dispatcher.subscribe("skillEnd", this._onSkillEndCallback, arbiter);
        }
    }

    // ═══════ 公开接口 ═══════

    public function getRepositionDir():Number {
        return _stanceMgr.getRepositionDir();
    }

    public function getExecutor():ActionExecutor {
        return _executor;
    }

    public function getRetreatUrgency():Number {
        // S7: 角落激进模式下降低有效撤退紧迫度
        var raw:Number = _threat.getRetreatUrgency();
        if (_corneredAggression > 0) {
            return raw * (1 - _corneredAggression * 0.5);
        }
        return raw;
    }

    public function getEncirclement():Number {
        return _threat.getEncirclement();
    }

    public function getNearbyCount():Number {
        return _threat.getNearbyCount();
    }

    public function getLeftEnemyCount():Number  { return _threat.getLeftEnemyCount(); }
    public function getRightEnemyCount():Number { return _threat.getRightEnemyCount(); }

    public function getAmmoRatio(self:MovieClip):Number {
        return _weaponEval.getAmmoRatio(self, self.攻击模式);
    }

    public function getAmmoRatioForMode(self:MovieClip, mode:String):Number {
        return _weaponEval.getAmmoRatio(self, mode);
    }

    // ═══════ 核心管线 ═══════

     /**
      * tick — 每 AI 帧唯一入口
      *
      * 7 阶段管线：
      *   1. _updateRetreatUrgency  — burst damage → 撤退紧迫度
      *   2. _updateSpatialAwareness — 包围度/近距密度/射弹预警
      *   3. _prepareContext         — 战术偏置清理 + build 黑板 + 自适应温度
      *   4. _selectBodyAction       — collect → filter → score → select → execute
      *   5. _evaluateStance         — 武器模式选择（独立冷却）
      *   6. _evaluateHeal           — 血包使用（独立冷却）
      *   7. _trace.flush            — 决策追踪输出
      *
      * @param data    共享 AI 数据
      * @param context "chase" | "engage" | "selector" | "retreat"
      */
    public function tick(data:UnitAIData, context:String):Void {
        if (_prepOpponent != null && (context != "chase" || data.target !== _prepOpponent
                || AIEnvironment.getFrame() >= _prepUntil)) {
            _prepOpponent = null;
            _prepUntil = 0;
        }
        var self:MovieClip = data.self;
        var frame:Number = AIEnvironment.getFrame();

        _threat.updateRetreatUrgency(data, frame);
        // 选择器可能仍持有上次的目标。只在主动战斗阶段传递本轮目标。
        var combatTarget:MovieClip = (context == "chase" || context == "engage" || context == "retreat")
            ? data.target : null;
        _threat.updateSpatialAwareness(data, frame, combatTarget);
        var dynT:Number = _prepareContext(data, context, frame);
        if (AIEnvironment.isAutonomousMercenary(self) && (context == "chase" || context == "engage")) _shareApproach(data, self, frame);
        _selectBodyAction(data, context, self, frame, dynT);

        _evaluateStance(data, context, frame);
        _evaluateHeal(data);
        _trace.flush();
    }

    // ═══════ tick 阶段 1-2：已提取到 ThreatAssessor ═══════

    // ═══════ tick 阶段 3：黑板构建 + 温度 ═══════

    /**
     * _prepareContext — 战术偏置过期 + build-once 黑板 + 自适应温度 + trace begin
     *
     * @return dynT 自适应 Boltzmann 温度
     */
    private function _prepareContext(data:UnitAIData, context:String, frame:Number):Number {
        // 战术偏置过期清理（build 前处理，保持 build 无副作用）
        var tactBias:Object = _stanceMgr.getTacticalBias();
        if (tactBias != null && frame >= tactBias.expiryFrame) {
            _stanceMgr.clearTacticalBias();
        }

        // 黑板构建（build-once 契约：所有信号在此一次性聚合）
        _executor.updateAnimLock(data.self);
        _ctx.build(data, context, _executor, _stanceMgr, _recentHitFrame, p,
                   _threat.getRetreatUrgency(), _threat.getEncirclement(),
                   _threat.getNearbyCount(), _threat.getLeftEnemyCount(), _threat.getRightEnemyCount());

        // S7: 角落激进模式 — 被逼入角落 + 高勇气 + 目标活跃 → 主动解围
        // bndCorner > 0.3 = X轴和Z轴同时靠近边界（无处可逃）
        // 高勇气角色转为激进（解围/击退），低勇气角色维持求生本能
        var corner:Number = data.bndCorner;
        if (isNaN(corner)) corner = 0;
        if (corner > 0.3 && p.勇气 > 0.3) {
            var caTgt:Number = corner * p.勇气;
            // 快速上升、缓慢衰减（进入角落立刻反应，脱离后逐渐恢复）
            if (caTgt > _corneredAggression) {
                _corneredAggression = caTgt;
            } else {
                _corneredAggression += (caTgt - _corneredAggression) * 0.15;
            }
        } else {
            _corneredAggression *= 0.9;
        }
        if (_corneredAggression < 0.05) _corneredAggression = 0;
        if (_corneredAggression > 1) _corneredAggression = 1;
        _ctx.corneredAggression = _corneredAggression;

        // 自适应温度（高压更确定，低压更灵动）
        var dynT:Number = p.temperature;
        if (isNaN(dynT) || dynT <= 0) dynT = 0.1;

        var pressure:Number = 0;
        if (_ctx.underFire) pressure += 0.35;
        pressure += _ctx.retreatUrgency * 0.6;
        pressure += _ctx.encirclement * 0.5;
        if (_ctx.bulletThreat > 0) {
            var etaP:Number = 1 - _ctx.bulletETA / 20;
            if (etaP < 0) etaP = 0;
            if (etaP > 1) etaP = 1;
            pressure += etaP * 0.4;
        }
        if (pressure > 1) pressure = 1;

        var calm:Number = 1 - pressure;
        dynT = dynT * (0.6 + calm * 0.6); // 0.6~1.2 倍
        if (dynT < 0.01) dynT = 0.01;
        if (dynT > 0.5) dynT = 0.5;

        // 决策追踪 begin
        _trace.begin(data.self.名字, _ctx, p);

        return dynT;
    }

    // ═══════ tick 阶段 4：body 轨动作选择 ═══════

    /**
     * _selectBodyAction — collect → filter → score → select → execute
     *
     * 完整的 body 轨管线：候选收集 + 过滤 + 评分 + Boltzmann 选择 + 执行提交。
     * ReflexBoostMod 在评分阶段对反射闪避注入高分（替代原硬旁路）。
     */
    private function _selectBodyAction(data:UnitAIData, context:String,
                                       self:MovieClip, frame:Number, dynT:Number):Void {
        var candidates:Array = _candidates;
        candidates.length = 0;

        // 1. 策略组收集候选
        var sources:Array = _sources[context];
        if (sources != null) {
            for (var si:Number = 0; si < sources.length; si++) {
                sources[si].collect(_ctx, data, candidates, _trace);
            }
        }
        // 追击中仅借用已注册的普通技能源，保留原有冷却、资源门和候选上限。
        if (AIEnvironment.isAutonomousMercenary(self) && context == "chase" && _ctx.targetValid && !_ctx.isAnimLocked && !data.shooting
                && (_ctx.attackMode == "空手" || _ctx.attackMode == "兵器")
                && _ctx.xDist > _ctx.xrange && _ctx.xDist <= SkillCandidateStrategy.CHASE_MAX_X
                && _ctx.zDist <= SkillCandidateStrategy.CHASE_MAX_Z) {
            var chaseSource:Object = _chaseSkillSource();
            if (chaseSource != null) chaseSource.collect(_ctx, data, candidates, _trace);
        }
        // 预战和交战候选在此汇合，不能让同一增益换个来源就绕过先手判断。
        if (_ctx.targetValid && candidates.length > 0 && context != "selector"
                && (AIEnvironment.isAutonomousMercenary(self) || AIEnvironment.controlsHumanoid(self))) {
            _checkPreparation(data, self, candidates, frame);
        }
        // 远程仍能有效输出时，别为追一名倒地目标冲到另一名强敌的身前。
        if (AIEnvironment.isAutonomousMercenary(self) && !self.是否为敌人 && context == "engage"
                && !_ctx.isAnimLocked && _ctx.targetValid && _ctx.ammoRatio > 0.18 && _ctx.xDist > 90
                && (_ctx.attackMode == "双枪" || _ctx.attackMode == "手枪" || _ctx.attackMode == "手枪2"
                    || (_ctx.attackMode == "长枪" && WeaponEvaluator.contactRange(self) <= 0))
                && (data.targetState == "击倒" || data.targetState == "倒地" || data.targetHP < data.target.hp满血值 * 0.26)) {
            for (var fi13:Number = candidates.length - 1; fi13 >= 0; --fi13) {
                if (candidates[fi13].name == "瞬步斩" && candidates[fi13].priority > 0
                        && _exposedDash(data, self)) candidates.splice(fi13, 1);
            }
        }
        var burstEnabled14:Boolean = (context == "chase" || context == "engage")
            && _ctx.targetValid && _burstOwner14(data, self);
        if (!burstEnabled14) _burst14 = null;
        var protect14:Boolean = burstEnabled14 && _prepareBurst14(data, self, candidates, frame);
        var rawCount:Number = candidates.length;

        // 2. 过滤器（AnimLock → Interrupt）
        for (var fi:Number = 0; fi < _filters.length; fi++) {
            _filters[fi].filter(_ctx, candidates, _trace);
        }
        var panicGate:Boolean = _applyHighPressureSurvivalGate(candidates, context, data, frame);
        var postFilterCount:Number = candidates.length;
        var air12:Boolean = context == "engage" && !panicGate && _airEligible12(data, self);

        // 诊断：记录候选计数 + 源概览
        if (_trace.isEnabled()) {
            var srcSummary:String = "";
            if (sources == null) {
                srcSummary = "null";
            } else if (sources.length == 0) {
                srcSummary = "-";
            } else {
                for (var ssi:Number = 0; ssi < sources.length; ssi++) {
                    if (ssi > 0) srcSummary += "+";
                    srcSummary += (sources[ssi].getName != undefined) ? sources[ssi].getName() : "?";
                }
            }
            _trace.setSourceSummary(srcSummary);
            _trace.setCandidateCounts(rawCount, postFilterCount);
            if (postFilterCount == 0) {
                var nd:String;
                if (sources == null) nd = "CTX_UNCONFIGURED";
                else if (sources.length == 0) nd = "NO_SOURCES";
                else if (rawCount == 0) nd = "NO_CANDIDATES";
                else nd = "FILTERED_TO_ZERO";
                _trace.noDecision(nd, dynT);
            }
        }

        // 3. hold/trigger 分流 + Continue 注入
        if (candidates.length > 0) {
            var holdAttack:Boolean = false;

            if (_ctx.isBodyCommitted) {
                if (panicGate) {
                    _trace.reject("Continue", DecisionTrace.REASON_THREAT);
                } else if (_ctx.inputSemantic == "hold") {
                    var atkMode:String = _ctx.attackMode;
                    if (atkMode == "空手" || atkMode == "兵器") {
                        var meleeContScore:Number = 0.5 + p.勇气 * 2.0;
                        candidates.push({
                            name: "Continue", type: "continue", priority: -1,
                            score: meleeContScore
                        });
                    } else {
                        holdAttack = true;
                    }
                } else {
                    candidates.push({
                        name: "Continue", type: "continue", priority: -1,
                        score: _executor.getContinueScore()
                    });
                }
            }

            // 4. 评分 + Boltzmann + 执行
            if (candidates.length > 0) {
                var T:Number = dynT;

                _pipeline.scoreAll(candidates, _ctx, data, self, p, T, _trace);
                if (AIEnvironment.isAutonomousMercenary(self) && !panicGate && _ctx.targetValid) _rankOpportunity(data, self, candidates);
                if (AIEnvironment.isAutonomousMercenary(self) && !panicGate && _ctx.targetValid && candidates.length > 1 && self.操控编号 == -1) {
                    _expressStyle(candidates);
                }
                if (AIEnvironment.isAutonomousMercenary(self) && !panicGate && _ctx.targetValid && data.supportLane != 0
                        && (context == "chase" || context == "engage") && candidates.length > 1) {
                    _complement(data, candidates, frame);
                }
                var lifted12:Boolean = air12 && _airborne12(self);
                if (lifted12) _airScore12(data, self, candidates);
                if (burstEnabled14 && !panicGate) _rankBurst14(candidates);
                var selected:Object = _scorer.boltzmannSelect(candidates, T);
                if (_trace.isEnabled()) _trace.sampled(candidates, selected, T);
                if ((AIEnvironment.isAutonomousMercenary(self) || (_ctx.softFire && !_ctx.underFire))
                        && selected != null && (selected.type == "skill" || selected.type == "preBuff")
                    && _ctx.isAnimLocked && _ctx.isBodyCommitted && self.状态 == "技能") {
                    var keep09:Number = _continue09(data, self, frame, selected, panicGate);
                    if (self._aiAudit != null && self._arenaCalibrationUnit === true) {
                        self._aiAudit.continueChecks++;
                        if (keep09 > 0) self._aiAudit.kept++;
                    }
                    if (keep09 > 0) {
                        _trace.overrideWith("continue09:firstImpact");
                        selected = {type:"continue", name:"Continue", priority:-1};
                    }
                }

                if (protect14 && !panicGate && selected != null && selected.priority > 0
                        && !selected._reflexBoosted && selected.type != "continue") {
                    _trace.overrideWith("protect14:burst");
                    selected = {type:"continue", name:"Continue", priority:-1};
                }
                if (selected != null) {
                    var burstStep14:Number = burstEnabled14 && !panicGate && selected.priority > 0
                        && !selected._reflexBoosted ? Number(selected.burstStep14 || 0) : 0;
                    var origin14:Number = self._x;
                    if (burstStep14 > 0) {
                        var facing14:String = data.target._x < origin14 ? "左" : "右";
                        if (self.方向 != facing14) self.方向改变(facing14);
                        if (self.方向 != facing14) {
                            _trace.noDecision("FACING_REJECT", T);
                            _burst14 = null;
                            return;
                        }
                    }
                    var checkAir12:Boolean = lifted12 && _airSkill12(selected);
                    var oldClock12:Number;
                    var attachStatus12:Number;
                    var oldLevel12:Number;
                    var lead12:Object;
                    var oldAction12:String;
                    var oldCast12:Number;
                    if (checkAir12 || burstStep14 > 0) {
                        oldClock12 = selected.skill.上次使用时间;
                        oldLevel12 = self.技能等级;
                        lead12 = data.target._mercLead;
                        if (lead12 != null) {
                            oldAction12 = lead12.action;
                            oldCast12 = lead12.cast;
                        }
                    }
                    if (selected.type == "skill" || selected.type == "preBuff") {
                        if (selected.skill != null) {
                            self.技能等级 = selected.skill.技能等级;
                            selected.skill.上次使用时间 = _ctx.nowMs;
                        }
                    }

                    if (AIEnvironment.isAutonomousMercenary(self) && context == "chase" && selected.type == "skill"
                            && _ctx.targetValid && _ctx.xDist > 1 && selected.skill.功能 != "换弹") {
                        self.方向改变(data.tx > data.x ? "右" : "左");
                    }
                    if (AIEnvironment.isAutonomousMercenary(self) && (selected.type == "skill" || selected.type == "preBuff")
                            && data.target._mercLead.name === self._name) {
                        data.target._mercLead.action = selected.name;
                        data.target._mercLead.cast = frame;
                    }
                    if (burstStep14 > 0) attachStatus12 = _executeBurst14(self, selected);
                    else if (checkAir12) attachStatus12 = _executeAir12(self, selected);
                    else _executor.execute(selected, self);

                    // 同帧 self.man 可能仍指向旧跳跃剪辑。只在容器明确失败时撤销本次冷却。
                    if (checkAir12 || burstStep14 > 0) {
                        if (attachStatus12 == -1) {
                            _trace.noDecision("ATTACH_REJECT", T);
                            if (burstStep14 > 0) {
                                _burst14 = null;
                            }
                            if (selected.skill.上次使用时间 === _ctx.nowMs) {
                                selected.skill.上次使用时间 = oldClock12;
                                if (self.技能等级 === selected.skill.技能等级) self.技能等级 = oldLevel12;
                                if (lead12 != null && lead12.name === self._name
                                        && lead12.cast === frame && lead12.action === selected.name) {
                                    lead12.action = oldAction12;
                                    lead12.cast = oldCast12;
                                }
                            }
                            return;
                        }
                    }
                    if (selected.type != "continue") {
                        var commitF:Number = selected.commitFrames;
                        if (isNaN(commitF)) commitF = 5;
                        var skillCD:Number = 0;
                        if (selected.skill != null) {
                            skillCD = selected.skill.冷却;
                        }
                        _executor.commitBody(selected.type, selected.priority,
                            Math.round(commitF * p.tickInterval), frame, skillCD);
                        if (_isMobilitySkill(selected.skill)) {
                            _executor.setDodgeActive(true);
                        }
                        if (selected._reflexBoosted) {
                            _executor.commitReflex(frame);
                        }
                        _postExecution(selected, data, frame);
                        if (burstStep14 == 3 && attachStatus12 == 1 && self.状态 == "技能" && self.技能名 === selected.name) {
                            _burst14 = null;
                            _burstRetry14 = frame + 48;
                        } else if (burstStep14 > 0 && attachStatus12 == 1 && self.状态 == "技能"
                                && self.技能名 === selected.name && data.target.hp > 0) {
                            _burst14 = {step:burstStep14, name:selected.name, born:frame, owner:data.target,
                                mode:self.攻击模式, x:origin14, dir:data.target._x < origin14 ? -1 : 1,
                                until:frame + _skillRows09["技能容器-" + selected.name].frames + 12};
                            if (burstStep14 == 1) _burstRetry14 = frame + 42;
                        } else if (_burst14 != null || burstStep14 > 0) {
                            _burst14 = null;
                        }
                        holdAttack = false;
                    }

                    if (_trace.isEnabled()) _trace.committed(selected, T);
                }
            }

            // 5. Attack hold：无新动作打断 → 维持按键输出
            if (holdAttack) {
                _executor.autoHold(self);
            }
        }

        // 5.5 自动维持普攻 hold 输入
        if (context == "engage") {
            _executor.autoHold(self);
        }
    }

    private function _isHighPressureSurvivalGate(context:String):Boolean {
        if (context != "engage" || _ctx == null) return false;

        var urgGate:Number = p.panicUrgencyThreshold;
        if (isNaN(urgGate) || urgGate <= 0) urgGate = 0.9;

        var encGate:Number = p.panicEncirclementThreshold;
        if (isNaN(encGate) || encGate <= 0) encGate = 0.75;

        var nearGate:Number = p.panicNearbyThreshold;
        if (isNaN(nearGate) || nearGate <= 0) nearGate = 4;

        return _ctx.retreatUrgency >= urgGate
            && _ctx.encirclement >= encGate
            && _ctx.nearbyCount >= nearGate;
    }

    private function _isHighPressureSafeSkill(c:Object, edgePinnedMelee:Boolean):Boolean {
        if (c == null) return false;
        if (c.type != "skill" && c.type != "preBuff") return false;
        if (c.priority <= 0) return true;
        if (c.skill == null) return false;

        var func:String = c.skill.功能;
        if (edgePinnedMelee && _isEdgePinnedBreakoutSkill(c.skill)) return true;
        if (_isBreakoutOutputSkill(c.skill)) return true;

        return _isDodgeSkill(c.skill)
            || func == "防护"
            || func == "解围霸体"
            || func == "霸体"
            || func == "无敌";
    }

    private function _isDodgeSkill(skill:Object):Boolean {
        return AIEnvironment.isEvasion(skill);
    }

    private function _isMobilitySkill(skill:Object):Boolean {
        if (_isDodgeSkill(skill)) return true;
        if (skill == null || skill.功能 == null) return false;
        return skill.功能.indexOf("位移") >= 0;
    }

    private function _isEdgePinnedBreakoutSkill(skill:Object):Boolean {
        if (skill == null) return false;
        if (_isMobilitySkill(skill)) return true;

        var func:String = skill.功能;
        if (func == null) return false;
        return func == "防护"
            || func == "解围霸体"
            || func == "霸体"
            || func == "无敌"
            || func.indexOf("解围") >= 0;
    }

    private function _isBreakoutOutputSkill(skill:Object):Boolean {
        if (skill == null || skill.功能 == null) return false;
        var func:String = skill.功能;
        return func == "爆发解围输出"
            || func == "持续解围输出"
            || func == "持续解围爆发输出"
            || func == "解围持续爆发输出";
    }

    private function _isEdgePinnedMeleeSurvivalState(data:UnitAIData):Boolean {
        if (_ctx == null || data == null) return false;
        if (_ctx.attackMode != "兵器" && _ctx.attackMode != "空手") return false;

        var edgeMargin:Number = p.panicEdgePinnedMargin;
        if (isNaN(edgeMargin) || edgeMargin <= 0) edgeMargin = 120;

        var nearGate:Number = p.panicEdgePinnedNearbyThreshold;
        if (isNaN(nearGate) || nearGate <= 0) nearGate = 3;

        var urgGate:Number = p.panicEdgePinnedUrgencyThreshold;
        if (isNaN(urgGate) || urgGate <= 0) urgGate = 0.75;

        var encGate:Number = p.panicEdgePinnedEncThreshold;
        if (isNaN(encGate) || encGate <= 0) encGate = 0.6;

        var edgeDist:Number = Math.min(data.bndLeftDist, data.bndRightDist);
        return edgeDist < edgeMargin
            && _ctx.nearbyCount >= nearGate
            && (_ctx.retreatUrgency >= urgGate || _ctx.encirclement >= encGate);
    }

    private function _isPureMoveSurvivalState(context:String, data:UnitAIData):Boolean {
        if (_ctx == null || data == null) return false;
        if (context != "engage") return false;

        var urgGate:Number = p.pureMoveUrgencyThreshold;
        if (isNaN(urgGate) || urgGate <= 0) urgGate = 0.95;

        var encGate:Number = p.pureMoveEncirclementThreshold;
        if (isNaN(encGate) || encGate <= 0) encGate = 0.95;

        var nearGate:Number = p.pureMoveNearbyThreshold;
        if (isNaN(nearGate) || nearGate <= 0) nearGate = 4;

        return _ctx.retreatUrgency >= urgGate
            && _ctx.encirclement >= encGate
            && _ctx.nearbyCount >= nearGate;
    }

    private function _applyHighPressureSurvivalGate(candidates:Array, context:String, data:UnitAIData, frame:Number):Boolean {
        var panicGate:Boolean = _isHighPressureSurvivalGate(context);
        var edgePinnedMelee:Boolean = (context == "engage") && _isEdgePinnedMeleeSurvivalState(data);
        var pureMove:Boolean = _isPureMoveSurvivalState(context, data);
        if (!panicGate && !edgePinnedMelee) return false;

        var gateTag:String = pureMove ? "PURE_MOVE" : (edgePinnedMelee ? "EDGE_MELEE" : "PANIC_GATE");
        var edgeDist:Number = -1;
        if (data != null) edgeDist = Math.min(data.bndLeftDist, data.bndRightDist);
        if (pureMove) {
            var pureMoveHold:Number = p.pureMoveHoldFrames;
            if (isNaN(pureMoveHold) || pureMoveHold < 4) pureMoveHold = 8;
            _ctx.self._pureMoveUntilFrame = frame + pureMoveHold;
        }

        var removed:Boolean = false;
        for (var i:Number = candidates.length - 1; i >= 0; i--) {
            var c:Object = candidates[i];
            if (c.type == "attack") {
                if (pureMove) {
                    _trace.reject(c.name, DecisionTrace.REASON_THREAT);
                    candidates.splice(i, 1);
                    removed = true;
                }
                continue;
            }
            if (_isHighPressureSafeSkill(c, edgePinnedMelee)) continue;
            _trace.reject(c.name, DecisionTrace.REASON_THREAT);
            candidates.splice(i, 1);
            removed = true;
        }

        if (removed
            && (AIEnvironment.isAIDebug() || AIEnvironment.getAILogLevel() >= 2)
            && frame - _lastSurvivalGateLogFrame >= 12) {
            _lastSurvivalGateLogFrame = frame;
            AIEnvironment.log("[AI-SAFE] " + _ctx.self.名字
                + " " + gateTag
                + " urg=" + Math.round(_ctx.retreatUrgency * 100)
                + " enc=" + Math.round(_ctx.encirclement * 100)
                + " near=" + Math.round(_ctx.nearbyCount)
                + " mode=" + _ctx.attackMode
                + " edge=" + Math.round(edgeDist)
                + " lock=" + ((_ctx.lockSource != null) ? _ctx.lockSource : "-"));
        }

        return true;
    }


    // ═══════ 后处理 ═══════

    private function _postExecution(selected:Object, data:UnitAIData, frame:Number):Void {
        if (selected.type == "skill") {
            _stanceMgr.triggerTacticalBias(selected.skill, frame);
        }

        // 只对标记为 global 的兴奋剂、铁布衫记录单次施放。标定另记效果首次可见帧。
        if (selected.type == "skill" || selected.type == "preBuff") {
            var pbMark:Object = AIEnvironment.getPreBuffMarks()[selected.name];
            if (AIEnvironment.isAutonomousMercenary(data.self) || AIEnvironment.controlsHumanoid(data.self)) {
                var used:Object = _skillRows09["技能容器-" + selected.name];
                if (used.kind == "buff") {
                    if (data.self._aiTrial != null && AIEnvironment.isFireTrial(data.self))
                        data.self._aiTrial.recordPreparation(data, selected.name, _ctx.context, frame);
                    _nextPreparation = frame + used.frames + 22;
                    _prepUntil = 0;
                    _prepOpponent = null;
                }
            }
            if (pbMark != null && pbMark.global) {
                data._usedGlobalBuffs[selected.name] = true;
            }
        }

        _jitterState.lastActionType = selected.type;
        if (selected.type == "skill") {
            if (_jitterState.lastSkillName == selected.name) {
                _jitterState.repeatCount++;
            } else {
                _jitterState.repeatCount = 0;
            }
            _jitterState.lastSkillName = selected.name;
        } else {
            _jitterState.repeatCount = 0;
        }
    }

    // ═══════ stance 轨 ═══════

    private function _evaluateStance(data:UnitAIData, context:String, frame:Number):Void {
        var self:MovieClip = _ctx.self;

        if (_ctx.isAnimLocked) {
            _weaponEval.applyWeaponRanges(self, data);
            _stanceMgr.syncStance(_ctx.attackMode);
            return;
        }

        // 发现敌人之前不消耗姿态冷却，也不凭空假定 200 像素距离。
        if (context == "selector" && AIEnvironment.isAutonomousMercenary(self) && !_ctx.targetValid) {
            _weaponEval.applyWeaponRanges(self, data);
            _stanceMgr.syncStance(_ctx.attackMode);
            return;
        }
        if (!_executor.canEvaluateStance(frame)) {
            _weaponEval.applyWeaponRanges(self, data);
            _stanceMgr.syncStance(_ctx.attackMode);
            return;
        }

        if (frame - _executor.getLastSkillUseFrame() < p.skillAnimProtect) {
            _weaponEval.applyWeaponRanges(self, data);
            _stanceMgr.syncStance(_ctx.attackMode);
            return;
        }

        if (context == "chase" && !isNaN(data._chaseStartFrame)) {
            if (frame - data._chaseStartFrame <= p.chaseFrustration) {
                _weaponEval.applyWeaponRanges(self, data);
                _stanceMgr.syncStance(_ctx.attackMode);
                return;
            }
        }

        _weaponEval.evaluateWeaponMode(data);
        _executor.commitStance(p.stanceCooldown, frame);
    }

    // ═══════ item 轨 ═══════

    private function _evaluateHeal(data:UnitAIData):Void {
        _healExec.evaluateHealNeed(data);
    }

    // ═══════ 生命周期 ═══════

    public function destroy():Void {
        _burst14 = null;
        _prepOpponent = null;
        if (_selfRef != null && _selfRef.dispatcher != undefined) {
            if (_onHitCallback != null) {
                _selfRef.dispatcher.unsubscribe("hit", _onHitCallback, this);
            }
            if (_onSkillEndCallback != null) {
                _selfRef.dispatcher.unsubscribe("skillEnd", _onSkillEndCallback, this);
            }
        }
        BulletThreatScanProcessor.unregister(_selfRef);
        _selfRef = null;
        _onHitCallback = null;
        _onSkillEndCallback = null;
    }

    // timing09 begin | cf7.skill-catalog.v1 | 11c1f72ce6760adc53789f0ab592887b9ba4792ab6fe8582caf561e6834312e9
    // 一基局部帧。表和内嵌数组只读，不能存放某个角色的运行状态。
    private static var _skillRows09:Object = _buildRows09();
    private static function _row09(k:String, f:Number, n:Number, h:Array, x:Array, b:Array, flags:Number):Object {
        return {kind:k, first:f, frames:n, hits:h, exits:x, aborts:b, finish:x[0],
            start:h.length ? h[0] : 0, last:h.length ? h[h.length-1] : 0,
            conditional:(flags & 1) != 0, clip:(flags & 2) != 0,
            waits:(flags & 4) != 0, jumps:(flags & 8) != 0};
    }
    private static function _buildRows09():Object {
        var t:Object = {};
        t["技能容器-兴奋剂"] = _row09("buff",6,9,[],[9],[],1);
        t["技能容器-凶斩"] = _row09("attack",20,44,[20,21,22,23],[44],[],8);
        t["技能容器-地震"] = _row09("attack",9,52,[9,11,13,16,19,22,25,28,32,36],[52],[],12);
        t["技能容器-寸拳"] = _row09("attack",2,13,[2,4],[13],[1],0);
        t["技能容器-小跳"] = _row09("evade",1,58,[],[12,24,40],[],11);
        t["技能容器-拔刀术"] = _row09("attack",20,43,[20,22,24,26,28],[43],[26],8);
        t["技能容器-日字冲拳"] = _row09("attack",2,33,[2,5,9,13,17,21,25,29],[33],[],0);
        t["技能容器-气动波"] = _row09("attack",7,18,[7],[18],[],0);
        t["技能容器-瞬步斩"] = _row09("attack",6,44,[6,8,10,18,20,22,31,33,35],[44],[],0);
        t["技能容器-组合拳"] = _row09("attack",1,32,[1,5,11,17,21,27],[32],[],0);
        t["技能容器-翻滚换弹"] = _row09("reload",8,13,[],[13],[],0);
        t["技能容器-能量盾"] = _row09("buff",9,14,[],[14],[],1);
        t["技能容器-新能量盾"] = _row09("buff",9,14,[],[14],[],1);
        t["技能容器-虎拳"] = _row09("attack",5,52,[5,14,17,25,32,39,43],[52],[],2);
        t["技能容器-觉醒霸体"] = _row09("buff",48,65,[],[65],[],1);
        t["技能容器-踩人"] = _row09("attack",8,14,[8,9],[14],[],0);
        t["技能容器-铁布衫"] = _row09("buff",31,36,[],[36],[],1);
        t["技能容器-闪现"] = _row09("evade",1,46,[],[14,30,46],[],11);
        t["技能容器-震地"] = _row09("attack",5,28,[5,7,9,11],[28],[],12);
        t["技能容器-霸体"] = _row09("buff",27,36,[],[36],[],1);
        t["技能容器-龙斩"] = _row09("attack",11,96,[11,13,15,17,19,21,23,25,27,29,31,33,35,37,39,41,43,45,47,49,51,53,55,57,59,62,64,66,68,70,72,74,76,78,80,82,84],[90],[],8);
        t["火凤套装_冷兵器_凶斩"] = _row09("attack",20,44,[20,21,22,23],[44],[],8);
        t["火凤套装_冷兵器_拔刀术"] = _row09("attack",20,43,[20,22,24,26,28],[43],[26],8);
        t["火凤套装_冷兵器_瞬步斩"] = _row09("attack",6,44,[6,8,10,18,20,22,31,33,35],[44],[],0);
        return t;
    }
    private static function _timing09(unit:MovieClip):Object {
        if (unit == null || unit.状态 !== "技能" || unit.兵种 !== "主角-男") return null;
        var m:MovieClip = unit.man;
        if (m == null || m._parent !== unit || m.__isDynamicMan !== true || typeof m.onUnload != "function") return null;
        var s:Object = m.__huofengColdSnapshot;
        if (s != null && (s.owner == null || s.owner !== unit.__huofeng || s.token.cancelled !== false)) return null;
        var r:Object = _skillRows09[(s == null ? "技能容器-" : "火凤套装_冷兵器_") + unit.技能名];
        if (r == null || m._totalframes !== r.frames || !(m._currentframe >= 1 && m._currentframe <= r.frames)) return null;
        return r;
    }
    // 严格晚于 pc，0 表示没有下一次。pc 等于出手帧时不保证本帧脚本已执行。
    private static function _nextAttack09(row:Object, pc:Number):Number {
        if (row == null || !(pc >= 0 && pc < row.last)) return 0;
        var h:Array = row.hits;
        var lo:Number = 0;
        var hi:Number = h.length - 1;
        while (lo < hi) {
            var mid:Number = (lo + hi) >> 1;
            if (h[mid] <= pc) lo = mid + 1;
            else hi = mid;
        }
        return h[lo];
    }
    // timing09 end

    // 让仍有机会碰到目标的动作打完首段。无需等待命中，发出的攻击可独立结算。
    // 返回正数维持当前动作，其余放行仲裁器原有选择。年龄上限防止等待落地时永久锁住。
    private function _continue09(data:UnitAIData, unit:MovieClip, frame:Number,
                                 choice:Object, panic:Boolean):Number {
        if (panic || choice._reflexBoosted || _ctx.hpRatio <= 0.32 || _ctx.retreatUrgency >= 0.65) return -1;
        if (!_ctx.targetValid || !(data.target.hp > 0) || data.target._parent !== unit._parent) return -2;
        if (choice.priority <= 0) return -3;
        var row:Object = _timing09(unit);
        if (row == null) return -4;
        var pc:Number = unit.man._currentframe;
        var elapsed:Number = frame - _executor.getLastSkillUseFrame();
        if (!(elapsed >= 0 && elapsed < row.frames + 5)) return -5;
        var before:Boolean = pc <= row.first && elapsed <= row.first + (row.waits ? 9 : 4);
        if (pc <= row.first && !before) return -5;
        if (row.kind != "attack") return -6;
        var nextPC:Number = before ? row.first : _nextAttack09(row, pc - 1);
        if (!(nextPC >= pc) || nextPC == 0) return -7;
        var wait:Number = nextPC - pc;
        var name09:String = unit.技能名;
        var dist:Number = _ctx.xDist;
        var depth:Number = _ctx.zDist;
        var reach:Number = 135;
        var width:Number = 32;
        if (name09 == "龙斩" || name09 == "地震" || name09 == "震地") {
            reach = 185;
            width = 58;
        } else if (name09 == "气动波") {
            reach = 430;
        } else if (name09 == "瞬步斩" || name09 == "拔刀术") {
            reach = (name09 == "拔刀术") ? 400 : 285;
            width = 42;
        }
        if (!(dist <= reach + 45 && depth <= width + 12)) return -8;
        var vx:Number = data.targetVX;
        var drift:Number = 0;
        if (vx >= -16 && vx <= 16) drift = vx * (data.target._x > unit._x ? 1 : -1) * Math.min(6,wait);
        if (dist + drift > reach && (wait > 2 || dist > reach + 16)) return -9;
        return before ? 1 : -11;
    }


    // 比较能碰到当前目标的下一段攻击。只改当前决策候选，不写玩家技能、装备和冷却。
    private function _rankOpportunity(data:UnitAIData, unit:MovieClip, choices:Array):Void {
        var x:Number = _ctx.xDist;
        var z:Number = _ctx.zDist;
        var close:Boolean = (x <= 108 && z <= 24);
        var emergency:Boolean = _ctx.hpRatio <= 0.35 || _ctx.retreatUrgency > 0.55
                || _ctx.encirclement > 0.5 || _ctx.bulletThreat >= 4;
        var closing:Number = data.targetVX;
        if (!(closing >= -18 && closing <= 18)) closing = 0;
        if (data.tx > data.x) closing = -closing;
        for (var q:Number = 0; q < choices.length; q++) {
            var c:Object = choices[q];
            if (c._reflexBoosted || c.type != "skill") continue;
            var sk:Object = c.skill;
            if (_isDodgeSkill(sk)) {
                if (!emergency && (_ctx.isRigid || _ctx.bulletThreat == 0)) c.score -= 1.05;
                continue;
            }
            var row:Object = _skillRows09["技能容器-" + c.name];
            if (row == null) continue;
            if (row.kind == "buff") {
                if (c.name == "新能量盾" && !unit.魔法抗性) c.score -= 1.4;
                else if (!emergency && close && row.first > 14) c.score -= 0.62;
                continue;
            }
            if (row.kind != "attack") continue;
            var lead:Number = Math.max(0, x - closing * Math.min(6, row.first - 1));
            var fast:Boolean = row.first <= 6;
            var wide:Boolean = c.name == "地震" || c.name == "龙斩" || c.name == "震地";
            if (z > (wide ? 45 : 26)) { c.score -= 0.85; continue; }
            if (c.name == "拔刀术" && (lead > 230 || x < 60 || (_ctx.targetThreat && !_ctx.isRigid))) c.score -= 0.64;
            if (c.name == "气动波" && close) c.score -= 0.38;
            if (wide && lead < 145) c.score += 0.25 + Math.min(2, Math.max(0, _ctx.nearbyCount - 1)) * 0.18;
            if (c.name == "瞬步斩" && lead > 55 && lead < 200) c.score += 0.30;
            if (fast && close) c.score += 0.25;
            if (row.first > 15 && close && !_ctx.isRigid) c.score -= 0.35;
            if (c.name == "龙斩" && lead < 125) c.score += 0.32;
        }
    }


    // 做得到的动作才会来到这里。临危反射、技能首段保护和资源检查优先。
    private function _expressStyle(choices:Array):Void {
        var drive:Number = p.勇气 - 0.5;
        var craft:Number = p.技术 - p.经验;
        var care:Number = p.智力 - p.勇气;
        var reach:Number = _ctx.xDist;
        var near:Boolean = reach < 135 && _ctx.zDist <= 24;
        for (var i:Number = 0; i < choices.length; i++) {
            var c:Object = choices[i];
            if (c._reflexBoosted || c.priority == 0) continue;
            if (c.type == "attack") {
                // 老练者倾向维持现有攻势，谨慎者在中远距离保持输出。
                c.score += 0.46 * (p.经验 - 0.5) + (near ? drive * 0.22 : care * 0.30);
            } else if (c.type == "skill" || c.type == "preBuff") {
                var row:Object = _skillRows09["技能容器-" + c.name];
                if (row == null) continue;
                if (row.kind == "buff") {
                    if (!near || row.first <= 8) c.score += care * 0.50 + (p.谋略 - 0.5) * 0.24;
                } else if (row.kind == "attack" && _ctx.zDist <= 26) {
                    if (c.name == "气动波" && reach >= 135) c.score += care * 0.42 + craft * 0.19;
                    else if (c.name == "瞬步斩" && reach >= 65) c.score += drive * 0.92 + craft * 0.46;
                    else if (near) c.score += drive * 0.64 + (row.first <= 6 ? craft * 0.54 : (p.经验 - 0.5) * 0.40);
                    if (_ctx.targetThreat && row.first <= 6) c.score += 0.42 * (p.反应 - 0.5);
                }
            }
        }
    }
    // 只记录同一目标的领跑者名字和帧号，不扫描全场，不保留跨关卡的对象引用。
    private function _shareApproach(data:UnitAIData, self:MovieClip, frame:Number):Void {
        data.supportLane = 0;
        var target:MovieClip = data.target;
        if (!_ctx.targetValid || self.操控编号 != -1 || self._name == _root.控制目标
                || !(self.是否为佣兵 === true || self.__mercArenaOpponent === true)
                || target._parent !== self._parent || target.element || target.hp < target.hp满血值 * 0.3) return;
        var focus:String = AIEnvironment.getFocusTarget(self);
        if (focus && focus != "无") return;
        var slot:Object = target._mercLead;
        var first:MovieClip = self._parent[slot.name];
        if (slot == undefined || first == null || !(first.hp > 0) || !AIEnvironment.isAutonomousMercenary(first)
                || first.是否为敌人 !== self.是否为敌人 || first.攻击目标 !== target._name
                || frame < slot.frame || frame - slot.frame > 10) {
            target._mercLead = {name:self._name, frame:frame};
            return;
        }
        if (first === self) {
            slot.frame = frame;
            return;
        }
        if (Math.abs(first._x - self._x) > 145 || Math.abs(first.Z轴坐标 - self.Z轴坐标) > 48) return;
        data.supportLane = first.Z轴坐标 <= data.tz ? 1 : -1;
    }

    // 先手已选同一招时，优先考虑另一种有效攻击。唯一能命中的招式可以照常使用。
    private function _complement(data:UnitAIData, choices:Array, frame:Number):Void {
        var slot:Object = data.target._mercLead;
        if (!(slot.cast <= frame && frame - slot.cast <= 12)) return;
        var alternate:Boolean = false;
        for (var j:Number = 0; j < choices.length; j++) {
            var other:Object = choices[j];
            if (other.name == slot.action) continue;
            if (other.type == "attack" && _ctx.xDist <= _ctx.xrange && _ctx.zDist <= 24) alternate = true;
            else if (other.type == "skill" && _skillRows09["技能容器-" + other.name].kind == "attack"
                    && _ctx.zDist <= 26) alternate = true;
            if (alternate) break;
        }
        if (!alternate) return;
        for (var i:Number = 0; i < choices.length; i++) {
            var c:Object = choices[i];
            if (c.name == slot.action && !c._reflexBoosted && (c.type == "skill" || c.type == "preBuff")
                    && c.priority == 1) c.score -= 0.72;
        }
    }
    private var _nextPreparation:Number = 0;
    private var _prepUntil:Number = 0;
    private var _prepRetry:Number = 0;
    private var _prepOpponent:MovieClip;
    private var _prepSide:Number;

    // 仅在已脱离火线时允许提前退出撤退。不动进退阈值，也不中止换弹或准备动作。
    public function canRejoinAfterFire(data:UnitAIData, frame:Number):Boolean {
        var u:MovieClip = data.self;
        var fire:IncomingFire = u._aiIncoming;
        var t:MovieClip = data.target;
        if (fire == null || t == null || !fire.afterVolley(data,frame) || !AIEnvironment.controlsHumanoid(u)
                || t._parent !== u._parent || !(t.hp > 0) || t.element || t.NPC
                || typeof t.是否为敌人 != "boolean" || t.是否为敌人 === u.是否为敌人
                || !(Math.abs(t._x - u._x) >= 350 && Math.abs(t.Z轴坐标 - u.Z轴坐标) >= 52)) return false;
        var mode:String = t.攻击模式;
        if (mode != "手枪" && mode != "手枪2" && mode != "双枪" && mode != "长枪") return false;
        if (data.standby || u.待机 || u.浮空 || u.倒地 || u.状态 == "被击" || u.状态 == "击倒"
                || u.状态 == "倒地" || u.状态 == "技能" || u.状态 == "战技" || u.man.换弹标签
                || _executor.isAnimLocked() || t.状态 == "技能" || t.状态 == "战技") return false;
        return frame - _recentHitFrame >= 9 && _threat.getEncirclement() <= 0.2 && _threat.getNearbyCount() <= 1
            && _threat.canAngle(data,frame) && !AIEnvironment.isShooting(t) && ShootCore.isShotWindowQuiet(t,8);
    }

    public function canAngle(data:UnitAIData, frame:Number):Boolean {
        return _ctx.context == "chase" && _ctx.targetValid && _ctx.target === data.target
            && _threat.canAngle(data,frame);
    }

    // 已在可用追击技能的最远起手档。仅在当前目标安静、没有受击压力或原始预警时保留这条直线。
    // 上游已核对当前目标、姿态、技能资源和冷却。不能用实验臂放宽后的计数掩盖真实来袭。
    public function hasQuietOpener(reach:Number, base:Number, observed:Number):Boolean {
        var windowFrames:Number = 8;
        return observed >= windowFrames && reach > base && reach >= SkillCandidateStrategy.CHASE_MAX_X
            && _ctx.underFire === false && _ctx.rawBulletCount === 0
            && ShootCore.isShotWindowQuiet(_ctx.target, windowFrames);
    }

    public function approachReach(data:UnitAIData):Number {
        var u:MovieClip = data.self;
        var reach:Number = data.xrange;
        if (!AIEnvironment.isAutonomousMercenary(u) || (u.攻击模式 != "空手" && u.攻击模式 != "兵器")) return reach;
        var source:Object = _chaseSkillSource();
        return source == null ? reach : source.openingReach(_ctx,reach);
    }

    private function _chaseSkillSource():Object {
        var sources:Array = _sources["engage"];
        for (var i:Number = 0; i < sources.length; i++) {
            if (sources[i].getName() == "Skill") return sources[i];
        }
        return null;
    }

    public function getPreparationStep(data:UnitAIData, frame:Number):Number {
        if (_prepOpponent == null) return 0;
        if (frame >= _prepUntil || data.target !== _prepOpponent || !(_prepOpponent.hp > 0)
                || _prepOpponent._parent !== data.self._parent || data.absdiff_x < 190
                || data.absdiff_x <= data.xrange + 48 || data.absdiff_z > 52
                || _ctx.bulletThreat > 0 || _ctx.nearbyCount > 0) {
            _prepOpponent = null;
            _prepUntil = 0;
            return 0;
        }
        return _prepSide;
    }

    // X、Z 可同时移动。按自己最早能对线开火的时刻，限制主动准备占用的整段动画。
    private function _gunOpensFirst(self:MovieClip, frames:Number):Boolean {
        if (_ctx.context == "retreat" || !(_ctx.ammoRatio > 0)) return false;
        var mode:String = _ctx.attackMode;
        if (mode != "长枪" && mode != "手枪" && mode != "手枪2" && mode != "双枪") return false;
        if (mode == "长枪" && WeaponEvaluator.contactRange(self) > 0) return false;
        var dx:Number = self.跑X速度;
        var dz:Number = self.跑Y速度;
        if (!(dx > 0)) dx = 5;
        if (!(dz > 0)) dz = 3;
        return _ctx.xDist <= _ctx.xrange + dx * frames && _ctx.zDist <= _ctx.zrange + dz * frames;
    }

    // 预估对面接触所需的帧数。错开纵深能争取时间，但不能抵消贴身、夹击或在途伤害。
    private function _checkPreparation(data:UnitAIData, self:MovieClip, choices:Array, frame:Number):Void {
        for (var i:Number = choices.length - 1; i >= 0; i--) {
            var c:Object = choices[i];
            if (c.type != "skill" && c.type != "preBuff") continue;
            var row:Object = _skillRows09["技能容器-" + c.name];
            if (row == null || row.kind != "buff") continue;
            if (_ctx.context == "retreat" && c.priority == 0) continue;
            if (!AIEnvironment.canOfferSkill(self, c.skill)) {
                choices.splice(i, 1);
                continue;
            }

            var x:Number = _ctx.xDist;
            var z:Number = _ctx.zDist;
            var slow:Boolean = row.first > 14;
            var close:Boolean = x <= 128 && z < 34;
            var down:Boolean = data.targetState == "击倒" || data.targetState == "倒地";
            var shield:Boolean = c.name == "能量盾" || c.name == "新能量盾";
            var hurt:Boolean = _ctx.recentHitAge >= 0 && _ctx.recentHitAge < 9;
            var shot:Boolean = _ctx.bulletThreat > 0 && _ctx.bulletETA <= row.first + 3;
            var immediate:Boolean = shot || hurt || (_ctx.targetThreat && z < 36 && !down);
            var rush:Number = data.targetVX * (data.tx > data.x ? -1 : 1);
            if (!(rush > 5)) rush = 5;
            else if (rush > 24) rush = 24;
            var line:Number = Math.max(0, x - 110) / rush;
            var flank:Number = Math.max(0, z - 23) / 4;
            var room:Number = Math.max(line, flank);
            var ready:Boolean = room >= row.first + 3 || (down && !slow && !_ctx.targetThreat);
            var exposed:Boolean = _ctx.nearbyCount > 1 || _ctx.encirclement > 0.4;
            var lastHit:Boolean = data.target.hp <= data.target.hp满血值 * 0.2 && x < _ctx.xrange && z <= _ctx.zrange;
            var urgentShield:Boolean = shield && _ctx.hpRatio < 0.34 && !_ctx.isRigid && !shot && !hurt
                    && !exposed && !close && (!_ctx.targetThreat || z >= 36);
            // 霸体/觉醒霸体含近身判定。在已交手的围攻或挨打时保留原有解围路径。
            // 铁布衫提前给盾需要内力爆发与额外消耗，不能默认所有角色都有早期保护。
            if (c.type == "skill" && _ctx.context == "engage"
                    && !_ctx.isRigid && !down && !lastHit && x <= 153 && z <= 32
                    && (hurt || exposed || (_ctx.targetThreat && _ctx.hpRatio <= 0.67)
                        || (_ctx.retreatUrgency > 0.4 && _ctx.hpRatio < 0.5))) {
                if (c.name == "霸体" || c.name == "觉醒霸体") continue;
                if (c.name == "铁布衫" && self.被动技能.内力爆发.启用 && self.被动技能.内力爆发.等级 >= 1
                        && self.mp >= 30 + (c.skill.消耗 || 0) && !_ctx.isAnimLocked
                        && frame >= _nextPreparation && !(_ctx.bulletThreat > 0 && _ctx.bulletETA <= 3)) continue;
            }
            // 有可靠先手机会时不延误射击，也不为这个被拒的增益另走一条绕行路线。
            if (!urgentShield && ((x < 240 && z < 52) || _gunOpensFirst(self, row.frames))) {
                choices.splice(i, 1);
                continue;
            }
            // 已经在出招时保留连段。击倒后只容许一次短增益，濒危短盾需赶得上生效。
            var once:Boolean = AIEnvironment.getPreBuffMarks()[c.name].global === true;
            if (frame < _nextPreparation || _ctx.isAnimLocked || lastHit || shot
                    || (once && !PreBuffStrategy.hasRoom(x, z))
                    || (slow && (close || exposed || immediate || !ready))
                    || (!slow && !urgentShield && (exposed || immediate || !ready))) {
                choices.splice(i, 1);
                if (_ctx.context == "chase" && _ctx.targetThreat && z < 34
                        && x > _ctx.xrange + Math.max(90, self.跑X速度 * 10)
                        && line >= row.first + 9 && !_ctx.isAnimLocked && frame >= _nextPreparation
                        && frame >= _prepRetry && !shot && !hurt && _ctx.nearbyCount == 0 && x >= 240
                        && data.bndUpDist > 68 && data.bndDownDist > 68 && !self.浮空) {
                    _prepOpponent = data.target;
                    _prepUntil = frame + 12;
                    _prepRetry = frame + 70;
                    _prepSide = (z > 4) ? (data.diff_z > 0 ? -1 : 1)
                        : (data.supportLane != 0 ? data.supportLane : (data.bndUpDist > data.bndDownDist ? -1 : 1));
                }
            } else if (!immediate && !close && ready) {
                c.score += slow ? 0.24 : 0.42;
            }
        }
    }

    // 只允许站立、跑走的持枪者切姿态，不取消在途技能、开火、倒地和换弹。
    public function tryCloseCombat(data:UnitAIData, reach:Number, frame:Number):Boolean {
        var actor:MovieClip = data.self;
        var mode:String = actor.攻击模式;
        if (!(reach >= 40 && reach <= 80) || !AIEnvironment.isAutonomousMercenary(actor)
                || actor.刀 || actor.长枪 || !(actor.手枪 || actor.手枪2)
                || (mode != "双枪" && mode != "手枪" && mode != "手枪2")
                || (actor.状态 != mode + "站立" && actor.状态 != mode + "行走" && actor.状态 != mode + "跑")
                || actor.浮空 || actor.倒地 || data.shooting || actor.man.换弹标签 || data.standby
                || _executor.isBodyCommitted(frame) || frame - data.closeCombatUntil < 0) return false;
        actor.攻击模式切换("空手");
        if (actor.攻击模式 != "空手") return false;
        data.closeCombatReach = reach;
        data.closeCombatUntil = frame + 54;
        _weaponEval.applyWeaponRanges(actor, data);
        _stanceMgr.syncStance("空手");
        _executor.commitStance(16, frame);
        return true;
    }

    // 错身期间不切姿态，仍更新承诺、受击和补给。
    public function tickEvasion(data:UnitAIData):Void {
        var frame:Number = AIEnvironment.getFrame();
        _executor.updateAnimLock(data.self);
        _threat.updateRetreatUrgency(data, frame);
        _threat.updateSpatialAwareness(data, frame, data.target);
        _evaluateHeal(data);
    }

    private function _exposedDash(data:UnitAIData, self:MovieClip):Boolean {
        var gap:Number = data.diff_x;
        return AIEnvironment.localOpponents(self, 12, 630, 54, gap > 0 ? 1 : -1, data.target).length > 0;
    }

    // 只评价已经过普通技能源、资源门与中断过滤的候选。浮空高度与战场 Z 差分开。
    private function _airEligible12(data:UnitAIData, self:MovieClip):Boolean {
        if (!_ctx.targetValid || !AIEnvironment.isAutonomousMercenary(self)
                || self.兵种 !== "主角-男" || !(self.hp > 0) || self.倒地 || self.飞行浮空) return false;
        var t:MovieClip = data.target;
        return t != null && t._parent != null && t._parent === self._parent && t.hp > 0 && !t.element
            && t._parent[t._name] === t
            && typeof t.是否为敌人 == "boolean" && typeof self.是否为敌人 == "boolean"
            && t.是否为敌人 !== self.是否为敌人 && _ctx.hpRatio > 0.32
            && _ctx.retreatUrgency < 0.65 && _ctx.encirclement < 0.7 && _ctx.bulletThreat < 4;
    }

    private function _airborne12(self:MovieClip):Boolean {
        if (self.浮空 !== true || !(self.Z轴坐标 - self._y > 0.5)
                || self.man == null || self.man.坠地中 || isNaN(self.垂直速度)) return false;
        var src:Object = self.__air.sources;
        if (src == null || src.knockback != null || src.fastFall != null || src.jetpack.active
                || src.skillFloat.hover) return false;
        return (src.jumpFloat.man === self.man && self.状态 == self.攻击模式 + "跳")
            || src.naturalFall != null || (src.skillFloat != null && self.状态 == "技能");
    }

    private function _airSkill12(c:Object):Boolean {
        return c.type == "skill" && c.skill != null && c.priority > 0 && !c._reflexBoosted
            && (c.name == "凶斩" || c.name == "踩人" || c.name == "拔刀术" || c.name == "龙斩");
    }


    // 每次创建独立对象。1 成功，-1 明确失败，0 或 2 未确认，按原普通技能提交且不重试。
    private function _executeAir12(self:MovieClip, choice:Object):Number {
        var previous:Object = self.__mercAirReceipt;
        var receipt:Object = {name:choice.name, status:0};
        self.__mercAirReceipt = receipt;
        try {
            _executor.execute(choice, self);
        } finally {
            if (self.__mercAirReceipt === receipt) {
                if (previous == null) delete self.__mercAirReceipt;
                else self.__mercAirReceipt = previous;
            }
        }
        return receipt.status;
    }

    // 普通重力先积分位置再更新速度。空中控制器接管悬停、受击、喷气时不使用此模型。
    private function _altitude12(h:Number, v:Number, g:Number, dt:Number):Number {
        return Math.max(0, h - dt * (v + g * (dt - 1) * 0.5));
    }

    // delay 为距发招的帧数。F2 读取技能浮空，凶斩/龙斩/拔刀术分别跳至 F11/9/18。
    // 踩人判定在中心攻击 F8，要求两种调度相位都处于可触及目标的下落段。
    private function _airWindow12(data:UnitAIData, self:MovieClip, c:Object,
                                  h:Number, v:Number, delay:Number):Boolean {
        var g:Number = _root.重力加速度;
        var t:MovieClip = data.target;
        var stomp:Boolean = c.name == "踩人";
        var r:Object = _skillRows09["技能容器-" + c.name];
        if (!(g > 0) || r == null || (!stomp && !r.jumps)
                || !(_altitude12(h, v, g, delay + 2) > 0.5)) return false;
        var skip:Number = stomp ? 0 : (c.name == "凶斩" ? 9 : (c.name == "龙斩" ? 7 : 16));
        var dt:Number = delay + r.first - 2 - skip;
        if (dt < delay) return false;
        var y1:Number = _altitude12(h, v, g, dt);
        var y2:Number = _altitude12(h, v, g, dt + 1);
        if (stomp && !(y2 > 0.5 && v + g * dt > Math.max(0, self.起跳速度 + 1))) return false;
        var th:Number = t.Z轴坐标 - t._y;
        if (t.飞行浮空 || !(th >= -0.5)) return false;
        var dy:Number = 0;
        if (th > 0.5) {
            if (!_airborne12(t)) return false;
            dy = _altitude12(th, t.垂直速度, g, dt);
        }
        var x:Number = t._x - self._x;
        var lead:Number = (x + data.targetVX * dt) * (x < 0 ? -1 : 1);
        var z:Number = Math.abs(t.Z轴坐标 - self.Z轴坐标);
        return lead >= 0 && lead <= c.skill.距离max && z <= (stomp ? 15 : 22)
            && Math.abs(y1 - dy) <= (stomp ? 35 : 54);
    }

    private function _airScore12(data:UnitAIData, self:MovieClip, list:Array):Void {
        for (var i:Number = 0; i < list.length; i++) {
            var c:Object = list[i];
            if (!_airSkill12(c)) continue;
            if (_airWindow12(data, self, c, self.Z轴坐标 - self._y, self.垂直速度, 0)) {
                c.score += (c.name == "踩人" ? 0.65 : 0.45) + 0.45 * p.技术;
            } else if (c.name == "踩人" || c.name == "凶斩") {
                c.score -= 0.55;
            }
        }
    }


    // 突进和近身技各自走原执行与冷却。只记录实际挂载成功的动作，下一轮重新验人、验距离。
    private var _burst14:Object;
    private var _burstRetry14:Number = -1;

    private function _burstOwner14(data:UnitAIData, self:MovieClip):Boolean {
        var t:MovieClip = data.target;
        return AIEnvironment.isAutonomousMercenary(self) && self.兵种 === "主角-男"
            && (self.攻击模式 == "兵器" || self.攻击模式 == "空手") && !data.standby
            && !self.倒地 && !self.浮空 && !self.飞行浮空 && self.hp > 0 && t != null && t.hp > 0
            && !t.element && t._parent != null && t._parent === self._parent && t._parent[t._name] === t
            && typeof t.是否为敌人 == "boolean" && typeof self.是否为敌人 == "boolean"
            && t.是否为敌人 !== self.是否为敌人 && !AIEnvironment.isPaused()
            && _root.gameworld.__combatAdmitted !== false
            // 人群中的第二威胁会使主动突进过于冒险。清到最后一个对手时才考虑这条连段。
            && TargetCacheManager.getEnemyCount(self, 1) == 1;
    }

    private function _burstIdle14(self:MovieClip):Boolean {
        var mode:String = self.攻击模式;
        return (self.状态 == mode + "站立" || self.状态 == mode + "行走" || self.状态 == mode + "跑")
            && !AIEnvironment.isShooting(self) && !self.man.换弹标签;
    }

    private function _burstLegal14(self:MovieClip, sk:Object):Boolean {
        return sk.技能等级 > 0 && AIEnvironment.canOfferSkill(self, sk)
            && (isNaN(sk.上次使用时间) || _ctx.nowMs - sk.上次使用时间 > sk.冷却 * 1000);
    }

    private function _burstPath14(self:MovieClip, dir:Number, length:Number):Boolean {
        if (!(length > 0 && length <= 640) || !Mover.isDirectionWalkable(self, dir, 0, length + 10)) return false;
        for (var n:Number = 32; n < length; n += 32) {
            if (!Mover.isDirectionWalkable(self, dir, 0, n)) return false;
        }
        return Mover.isDirectionWalkable(self, dir, 0, length);
    }

    // 当前落点严格使用原技能行射程。预估时只判断是否有能负担的后手。
    private function _burstShort14(self:MovieClip, dist:Number, cost:Number, drift:Number):Object {
        var table:Array = self.已学技能表;
        var best:Object = null;
        var high:Number = -1;
        for (var i:Number = 0; i < table.length; i++) {
            var sk:Object = table[i];
            var name:String = sk.技能名;
            if (name != "日字冲拳" && name != "组合拳" && name != "寸拳" && name != "踩人") continue;
            if (!(dist >= sk.距离min && dist <= sk.距离max && self.mp >= cost + sk.消耗)
                    || !_burstLegal14(self, sk)) continue;
            var timing:Object = _skillRows09["技能容器-" + name];
            if (timing == null || dist + drift * Math.max(0, timing.first - 2) > sk.距离max + 4) continue;
            var score:Number = name == "寸拳" ? 1.3 + p.反应 : (name == "组合拳" ? 1.45 + 0.4 * p.勇气
                : (name == "日字冲拳" ? 1.4 + 0.4 * p.技术 : 0.8));
            if (score > high) { best = sk; high = score; }
        }
        return best;
    }

    // 借用正常候选。追击白名单或躲避专用距离无法描述位移后的位置时，只补原表里的一项。
    private function _offerBurst14(list:Array, sk:Object, step:Number):Void {
        for (var i:Number = 0; i < list.length; i++) {
            if (list[i].skill === sk) {
                if (list[i].type == "skill" && list[i].priority > 0) list[i].burstStep14 = step;
                return;
            }
        }
        list.push({type:"skill",name:sk.技能名,skill:sk,priority:1,
            score:0,commitFrames:p.skillCommitFrames,burstStep14:step});
    }

    private function _burstOpening14(data:UnitAIData, self:MovieClip, list:Array, frame:Number):Void {
        if (frame < _burstRetry14 || !_burstIdle14(self) || _ctx.isBodyCommitted || _ctx.isAnimLocked
                || !(_ctx.xDist >= 105 && _ctx.xDist <= 510) || _ctx.zDist > 16
                || _ctx.nearbyCount > 1 || _ctx.hpRatio < 0.5 || _ctx.retreatUrgency > 0.35
                || data.target.浮空 || data.target.倒地 || data.target.状态 == "击倒"
                || !(Math.abs(data.targetVX) <= 11) || !self.是否为敌人 && _exposedDash(data, self)) return;
        var dir:Number = data.diff_x > 0 ? 1 : -1;
        var dx:Number = _ctx.xDist;
        var drift:Number = data.targetVX * dir;
        var table:Array = self.已学技能表;
        var best:Object = null;
        var high:Number = 0;
        for (var i:Number = 0; i < table.length; i++) {
            var sk:Object = table[i];
            var name:String = sk.技能名;
            var travel:Number;
            var path:Number;
            var value:Number;
            var wait:Number = 8;
            if (name == "瞬步斩") {
                if (dx < sk.距离min || dx > sk.距离max) continue;
                // 只有首段对 AI 提供前移。已有静止目标记录的净位移为 125。
                travel = 125;
                path = 150;
                value = 4;
            } else if (name == "拔刀术") {
                // 命中停帧仍会影响位移。仅跟进已由普通技能源准入的拔刀术。
                if (_ctx.underFire || dx < 150 || Math.abs(drift) > 3) continue;
                var offered:Boolean = false;
                for (var j:Number = 0; j < list.length; j++) if (list[j].skill === sk) offered = true;
                if (!offered) continue;
                travel = Math.min(400, Math.round((dx - 35) / 80) * 80);
                path = Math.max(240, travel + 80);
                value = 1;
            } else if (name == "小跳" || name == "闪现") {
                if (_ctx.underFire || _ctx.bulletThreat > 0 || Math.abs(drift) > 6) continue;
                var hop:Boolean = name == "小跳";
                var step:Number = hop ? _root.技能函数.小跳移动距离计算("前跳", sk.技能等级, self.重量, self.等级)
                    : 40 * (1 + sk.技能等级 / 5);
                if (!(step > 0 && step <= 120)) continue;
                travel = (hop ? 5 : 3) * step;
                path = travel + step;
                wait = hop ? 8 : 4;
                value = hop ? 3 : 2;
            } else continue;
            if (value <= high || !_burstLegal14(self, sk)) continue;
            var landing:Number = Math.abs(dx + drift * wait - travel);
            if (landing > 100 || _burstShort14(self, landing, sk.消耗, 0) == null
                    || !_burstPath14(self, dir, path)) continue;
            best = sk;
            high = value;
        }
        if (best != null) {
            _offerBurst14(list, best, 1);
        }
    }

    // 返回 true 只约束本轮非紧急变招。不得在目标丢失、压力过高、卡帧或换动作后继续保护。
    private function _prepareBurst14(data:UnitAIData, self:MovieClip, list:Array, frame:Number):Boolean {
        if (!(p.evalDepth >= 2) || _ctx.hpRatio <= 0.34 || _ctx.retreatUrgency >= 0.55
                || _ctx.encirclement >= 0.55 || (_ctx.bulletThreat >= 2 && _ctx.bulletETA <= 10)) {
            _burst14 = null;
            return false;
        }
        for (var i:Number = 0; i < list.length; i++) {
            // 连段进行中，危急动作是否打断由最终入选者决定。未过筛的候选不应取消重击保护。
            if ((list[i].priority == 0 || list[i]._reflexBoosted)
                    && !(_burst14 != null && _burst14.step == 2)) return false;
        }
        var a:Object = _burst14;
        if (a == null) {
            _burstOpening14(data, self, list, frame);
            return false;
        }
        var timing:Object = _timing09(self);
        if (a.owner !== data.target || a.mode != self.攻击模式 || frame > a.until || frame < a.born
                || timing == null || self.技能名 !== a.name || _executor.getLastSkillUseFrame() != a.born) {
            _burst14 = null;
            return false;
        }
        var pc:Number = self.man._currentframe;
        var age:Number = frame - a.born;
        if (a.step == 2) {
            if (pc > timing.first && !a.crossed) {
                a.crossed = true;
            }
            if (pc > timing.last && a.crossed && _ctx.xDist <= 100 && _ctx.xDist > 1 && _ctx.zDist <= 26
                    && !data.target.倒地 && data.target.状态 != "击倒" && !data.target.飞行浮空
                    && data.target.hp > data.target.hp满血值 * 0.18
                    && (_ctx.targetThreat || data.targetState == "近战" || _ctx.bulletThreat > 0)
                    && _ctx.hpRatio >= 0.38 && _ctx.nearbyCount <= 2) {
                var escape:Object = _chooseEscape14(data, self);
                if (escape != null) {
                    _offerBurst14(list, escape, 3);
                    return false;
                }
            }
            if (_ctx.xDist <= 108 && _ctx.zDist <= 24 && !data.target.飞行浮空
                    && data.target.Z轴坐标 - data.target._y < 50) {
                // 组合拳的重击在末段。目标已被推远时恢复普通变招，不保护空挥。
                var flurry:Boolean = a.name == "组合拳" || a.name == "日字冲拳";
                var usable:Number = flurry ? 90 : 76;
                if (_ctx.xDist <= usable && (!_ctx.targetThreat || _ctx.isRigid || _ctx.hpRatio > 0.53)) {
                    if (pc <= timing.last && age <= timing.last + 7) return true;
                    // 对手未被击倒又仍能反打时，保留不足一轮思考的正常收招以便退到侧面。
                    if (!data.target.倒地 && timing.finish - pc <= 5 && age <= timing.frames + 2
                            && data.target.hp > data.target.hp满血值 * 0.18) return true;
                }
            }
            return pc <= timing.hits[1] && age <= timing.hits[1] + 6 && _ctx.xDist <= 108 && _ctx.zDist <= 24;
        }
        var moved:Number = (self._x - a.x) * a.dir;
        var instant:Boolean = a.name == "瞬步斩";
        var draw:Boolean = a.name == "拔刀术";
        if (instant || draw) {
            var lastProtected:Number = instant ? timing.hits[1] : timing.first;
            if (pc <= lastProtected) return age <= lastProtected + 6 && _ctx.zDist <= 24;
        } else {
            var intent:Object = self.man.__movementSkillIntent;
            if (intent == null || intent.branch != "forward") { _burst14 = null; return false; }
            if (age < 4 || (age < 8 && moved > 0 && _ctx.xDist > 80 && a.name == "小跳")) return true;
        }
        if (!(moved >= 24) || _ctx.zDist > 20 || _ctx.xDist > 100
                || data.target.飞行浮空 || data.target.Z轴坐标 - data.target._y > 50) return false;
        var drift:Number = data.targetVX * (data.diff_x < 0 ? -1 : 1);
        var follow:Object = _burstShort14(self, _ctx.xDist, 0, drift);
        if (follow == null && a.name == "小跳" && age <= 4 && _ctx.xDist > 60
                && _ctx.xDist <= 100 && data.diff_x * a.dir > 0 && !_ctx.underFire && _ctx.bulletThreat == 0) {
            // 轻装角色前跳的最后一小段仍可把已学拳法送进射程，下一轮必须重新判断。
            var stride:Number = moved / Math.max(1, age);
            if (_burstShort14(self, Math.abs(_ctx.xDist - stride * 2), 0, 0) != null) return true;
        }
        if (follow != null) {
            _offerBurst14(list, follow, 2);
        }
        return false;
    }

    private function _rankBurst14(list:Array):Void {
        var item:Object = null;
        for (var i:Number = 0; i < list.length; i++) {
            if (list[i]._reflexBoosted || list[i].priority == 0) return;
            if (list[i].burstStep14 > 0) item = list[i];
        }
        if (item == null) return;
        if (item.burstStep14 == 3) item.score += 1.95 + p.技术 * 0.5 + (1 - p.勇气) * 0.5;
        else if (item.burstStep14 == 2) item.score += 1.45 + 0.5 * p.技术;
        else if (item.name == "小跳" || item.name == "闪现") item.score += 1.9 + 0.55 * p.技术;
        else item.score += item.name == "瞬步斩" ? 0.6 + 0.45 * p.勇气 : 0.18;
    }

    // 位移意图由原路由同步采集。执行后立即恢复本轮移动输入，不遗留方向键。
    private function _executeBurst14(self:MovieClip, choice:Object):Number {
        if (choice.name != "小跳" && choice.name != "闪现") return _executeAir12(self, choice);
        var l:Boolean = self.左行;
        var r:Boolean = self.右行;
        var u:Boolean = self.上行;
        var d:Boolean = self.下行;
        var result:Number;
        try {
            self.左行 = choice.burstStep14 == 3 ? self.方向 == "右" : self.方向 == "左";
            self.右行 = choice.burstStep14 == 3 ? self.方向 == "左" : self.方向 == "右";
            self.上行 = false;
            self.下行 = false;
            result = _executeAir12(self, choice);
        } finally {
            self.左行 = l;
            self.右行 = r;
            self.上行 = u;
            self.下行 = d;
        }
        return result;
    }

    // 仅在短打正常回到可移动状态后提出短撤。由行为层处理边界和最终走位。
    public function burstExitDirection(data:UnitAIData, frame:Number):Number {
        var a:Object = _burst14;
        if (a == null || a.step != 2 || !a.crossed) return 0;
        var self:MovieClip = data.self;
        if (!(_burstOwner14(data, self)) || a.owner !== data.target || a.mode != self.攻击模式
                || frame > a.until || frame < a.born || frame < _recentHitFrame + 4) {
            _burst14 = null;
            return 0;
        }
        if (!_burstIdle14(self)) return 0;
        var dir:Number = data.diff_x > 0 ? -1 : 1;
        if (a.retire == null) {
            if (data.absdiff_x > 92 || data.absdiff_z > 26 || data.target.倒地
                    || data.target.hp <= data.target.hp满血值 * 0.18) { _burst14 = null; return 0; }
            a.retire = frame + 8;
            a.back = dir;
        }
        if (frame >= a.retire || dir != a.back || data.absdiff_x >= 135
                || !_burstPath14(self, dir, 48)) { _burst14 = null; return 0; }
        return dir;
    }

    // 后跳比后闪距离短。保留再进攻的资源，避免向背后的另一名敌人撤。
    private function _chooseEscape14(data:UnitAIData, self:MovieClip):Object {
        var dir:Number = data.diff_x >= 0 ? -1 : 1;
        if (dir < 0 ? _ctx.enemyLeftCount > (data.diff_x == 0 ? 1 : 0) : _ctx.enemyRightCount > 0) return null;
        var options:Array = self.已学技能表;
        var backup:Object;
        for (var i:Number = 0; i < options.length; i++) {
            var sk:Object = options[i];
            var hop:Boolean = sk.技能名 == "小跳";
            if ((!hop && sk.技能名 != "闪现") || !_burstLegal14(self, sk)
                    || !(self.mp >= sk.消耗 + 20)) continue;
            var gap:Number = hop ? -6 * _root.技能函数.小跳移动距离计算("后跳", sk.技能等级, self.重量, self.等级)
                    : 120 * (1 + sk.技能等级 / 5);
            if (!(gap > 0 && gap <= 360) || (dir < 0 ? data.bndLeftDist : data.bndRightDist) <= gap + 65
                    || !_burstPath14(self, dir, gap + 12)) continue;
            if (hop) return sk;
            backup = sk;
        }
        return backup;
    }
}
