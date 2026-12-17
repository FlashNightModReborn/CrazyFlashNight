import org.flashNight.arki.unit.UnitAI.core.AIContext;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;

/**
 * DecisionTrace — AI 决策可观测性系统
 *
 * 贯穿单次 tick 的诊断对象，策略在过滤/评分时调用 trace 方法记录，
 * tick 末尾由 flush() 按智能触发条件决定是否输出。
 *
 * 日志级别（从 AIEnvironment.getAILogLevel() 读取，默认 0）：
 *   0 = OFF    — 不输出（零开销：reject/scored 方法直接 return）
 *   1 = BRIEF  — 选中动作 + 关键上下文（一行）
 *   2 = TOP3   — Top3 候选 + 概率 + 过滤聚合
 *   3 = FULL   — 维度分解 + 逐条过滤原因 + 人格溯源（首次输出 traits→params→__aiMeta）
 *
 * 智能触发（替代固定采样）：
 *   FULL     → 始终输出
 *   underFire → 始终输出（紧急情况需要可见性）
 *   决策切换  → 输出（selectedName != lastSelectedName）
 *   低置信度  → 输出（top1.score - top2.score < 0.1 * T）
 *   其他     → 跳过（节流）
 *
 * 过滤原因分类码：
 *   CD    = 冷却中
 *   RANGE = 距离不匹配
 *   BUFF  = buff 已激活
 *   RIGID = 刚体期间跳过霸体类
 *   AMMO  = 弹药充足
 *   STANCE = 非远程姿态
 *   INT   = 优先级不足以中断（+ lockSource）
 *   ALOCK = 动画锁期间（非紧急候选）
 */
class org.flashNight.arki.unit.UnitAI.combat.DecisionTrace {

    // ── 日志级别常量 ──
    static var LEVEL_OFF:Number   = 0;
    static var LEVEL_BRIEF:Number = 1;
    static var LEVEL_TOP3:Number  = 2;
    static var LEVEL_FULL:Number  = 3;

    // ── 过滤原因码 ──
    static var REASON_CD:String        = "CD";
    static var REASON_RANGE:String     = "RANGE";
    static var REASON_BUFF:String      = "BUFF";
    static var REASON_RIGID:String     = "RIGID";
    static var REASON_AMMO:String      = "AMMO";
    static var REASON_THREAT:String    = "THREAT";
    static var REASON_STANCE:String    = "STANCE";
    static var REASON_INTERRUPT:String = "INT";
    static var REASON_ANIMLOCK:String  = "ALOCK";

    // ── 状态 ──
    private var _level:Number;
    private var _unitName:String;
    private var _ctx:AIContext;
    private var _p:Object;   // personality 引用（4a __aiMeta 溯源）

    // ── Reject 聚合（计数而非逐条）──
    private var _rejectCounts:Object;
    // FULL 级别逐条记录
    private var _rejectDetails:Array;

    // ── 评分记录（Top N）──
    private var _scored:Array;

    // ── 选中结果 ──
    private var _drawName:String;
    private var _drawType:String;
    private var _drawProb:Number;
    private var _drawScore:Number;
    private var _overrideReason:String;
    private var _selectedName:String;
    private var _selectedType:String;
    private var _selectedProb:Number;
    private var _temperature:Number;

    // ── 候选计数（诊断：无动作/发呆）──
    private var _rawCandidateCount:Number;        // 收集后（过滤前）
    private var _postFilterCandidateCount:Number; // 过滤后（评分前）
    private var _sourceSummary:String;            // 上下文候选源概览（如 Offense+Reload）
    private var _noDecisionReason:String;         // 未产生 selected 的原因（仅诊断）

    // ── 跨 tick 状态（智能触发）──
    private var _lastSelectedName:String;
    private var _traitsPrinted:Boolean;  // FULL: 已输出 traits 概览（同一单位仅输出一次）

    // ═══════ 构造 ═══════

    public function DecisionTrace() {
        _level = 0;
        _lastSelectedName = null;
        _traitsPrinted = false;
        _rejectCounts = {};
        _rejectDetails = [];
        _scored = [];
        _rawCandidateCount = 0;
        _postFilterCandidateCount = 0;
        _sourceSummary = null;
        _noDecisionReason = null;
    }

    // ═══════ 每 tick 生命周期 ═══════

    /**
     * begin — tick 开始时调用，重置本 tick 数据
     * @param p  personality 引用（FULL 级别溯源输出用）
     */
    public function begin(unitName:String, ctx:AIContext, p:Object):Void {
        // 动态读取日志级别
        var lv:Number = AIEnvironment.getAILogLevel();
        _level = (isNaN(lv) || lv < 0) ? 0 : lv;

        if (_level <= 0) return;

        _unitName = unitName;
        _ctx = ctx;
        _p = p;

        // 重置聚合器
        for (var k:String in _rejectCounts) {
            delete _rejectCounts[k];
        }
        _rejectDetails.length = 0;
        _scored.length = 0;
        _drawName = null;
        _drawType = null;
        _drawProb = 0;
        _overrideReason = null;
        _selectedName = null;
        _selectedType = null;
        _selectedProb = 0;
        _temperature = 0;
        _rawCandidateCount = 0;
        _postFilterCandidateCount = 0;
        _sourceSummary = null;
        _noDecisionReason = null;
    }

    /**
     * isEnabled — 是否启用任意级别的日志输出（>0）
     *
     * 用于调用方避免在 LEVEL_OFF 下计算额外诊断信息。
     */
    public function isEnabled():Boolean {
        return _level > 0;
    }

    /**
     * reject — 记录候选被过滤
     *
     * @param name       候选名称
     * @param reasonCode 原因码（REASON_* 常量）
     */
    public function reject(name:String, reasonCode:String):Void {
        if (_level <= 0) return;

        // 聚合计数
        if (_rejectCounts[reasonCode] == undefined) {
            _rejectCounts[reasonCode] = 1;
        } else {
            _rejectCounts[reasonCode]++;
        }

        // FULL 级别逐条记录
        if (_level >= LEVEL_FULL) {
            _rejectDetails.push(name + "[" + reasonCode + "]");
        }
    }

    /**
     * isFullTrace — 供外部管线判断是否需要收集诊断信息
     */
    public function isFullTrace():Boolean {
        return _level >= LEVEL_FULL;
    }

    /**
     * scored — 记录候选评分结果
     *
     * @param candidate      候选对象（含 name, type, score）
     * @param dimScores      维度分解数组（可选，FULL 级别使用）
     * @param modBreakdown   修正器分解字符串（可选，FULL 级别使用）
     * @param postBreakdown  后处理器分解字符串（可选，FULL 级别使用）
     */
    public function scored(candidate:Object, dimScores:Array,
                           modBreakdown:String, postBreakdown:String):Void {
        if (_level < LEVEL_TOP3) return;

        _scored.push({
            name: candidate.name,
            type: candidate.type,
            score: candidate.score, base: candidate.score,
            dims: dimScores,
            mods: modBreakdown,
            posts: postBreakdown
        });
    }

    // 仅在真实轮盘返回后读取；不二次采样，不改候选，不依赖候选名唯一。
    // scoreAll 后只有原位调分，flush 排序的是诊断快照而不是输入数组。
    public function sampled(list:Array, draw:Object, temp:Number):Void {
        if (_level <= 0 || draw == null) return;
        var sum:Number = 0;
        var n:Number = list.length;
        for (var i:Number = 0; i < n; i++) {
            var c:Object = list[i];
            if (_level >= LEVEL_TOP3 && i < _scored.length) _scored[i].score = c.score;
            if (c._ew > 0) sum += c._ew;
        }
        _drawName = draw.name;
        _drawType = draw.type;
        _drawScore = draw.score;
        _drawProb = sum > 0 && draw._ew > 0 ? draw._ew / sum : 0;
        _temperature = temp;
    }

    public function overrideWith(reason:String):Void {
        if (_level > 0) _overrideReason = reason;
    }

    public function committed(choice:Object, temp:Number):Void {
        selected(choice, _overrideReason == null ? _drawProb : 0, temp);
    }

    /**
     * selected — 记录最终选中结果
     */
    public function selected(candidate:Object, prob:Number, T:Number):Void {
        if (_level <= 0) return;
        _selectedName = candidate.name;
        _selectedType = candidate.type;
        _selectedProb = prob;
        _temperature = T;
    }

    /**
     * setCandidateCounts — 记录候选数量（用于诊断"无动作/发呆"）
     *
     * @param rawCount       收集后（过滤前）候选数
     * @param postFilterCount 过滤后（评分前）候选数
     */
    public function setCandidateCounts(rawCount:Number, postFilterCount:Number):Void {
        if (_level <= 0) return;
        _rawCandidateCount = rawCount;
        _postFilterCandidateCount = postFilterCount;
    }

    /**
     * setSourceSummary — 记录上下文候选源概览（如 Offense+Reload）
     */
    public function setSourceSummary(summary:String):Void {
        if (_level <= 0) return;
        _sourceSummary = summary;
    }

    /**
     * noDecision — 标记本 tick 未产生 selected（candidates 为空等）
     *
     * 仅用于日志输出，不代表真实动作。
     */
    public function noDecision(reason:String, T:Number):Void {
        if (_level <= 0) return;
        _noDecisionReason = reason;
        // 仍记录温度，便于对比评分环境（FULL 下会输出）
        _temperature = T;
    }

    // ═══════ 输出 ═══════

    /**
     * flush — tick 末尾输出决策日志
     *
     * 智能触发：安静时不刷屏，关键时刻自动详细。
     */
    public function flush():Void {
        if (_level <= 0) return;

        // 未产生 selected：LEVEL_FULL 仍输出（否则最关键的"发呆"阶段完全无日志）
        var hasSelection:Boolean = (_selectedName != null);
        if (!hasSelection && _level < LEVEL_FULL) return;

        // 智能触发条件
        var shouldOutput:Boolean = false;

        if (_level >= LEVEL_FULL) {
            shouldOutput = true;
        } else if (_ctx.underFire || _overrideReason != null) {
            shouldOutput = true;
        } else if (hasSelection && _selectedName != _lastSelectedName) {
            shouldOutput = true;
        } else if (hasSelection && _scored.length >= 2) {
            // 低置信度检查
            _scored.sortOn("score", Array.DESCENDING | Array.NUMERIC);
            var gap:Number = _scored[0].score - _scored[1].score;
            if (gap < 0.1 * _temperature) {
                shouldOutput = true;
            }
        }

        if (!shouldOutput) {
            if (hasSelection) _lastSelectedName = _selectedName;
            return;
        }

        // 构建输出
        var msg:String = "[AI] " + _unitName + " F:" + _ctx.frame;

        if (_level >= LEVEL_BRIEF) {
            if (hasSelection) {
                msg += " → " + _selectedName;
                if (_selectedProb > 0) {
                    msg += " (p=" + _formatNum(_selectedProb) + ")";
                }
                msg += " ctx:" + _ctx.context;
            } else {
                var r:String = (_noDecisionReason != null) ? _noDecisionReason : "NO_SELECTION";
                msg += " → (NO_DECISION:" + r + ") ctx:" + _ctx.context;
            }

            if (_drawName != null && (_level >= LEVEL_TOP3 || _overrideReason != null)) {
                msg += " | draw:" + _drawType + "/" + _drawName + " score=" + _formatNum(_drawScore)
                    + " drawP=" + _formatNum(_drawProb) + " override=" + _fmtStr(_overrideReason);
            }
            if (_ctx.underFire) msg += " THREAT";
            if (_ctx.isRigid) msg += " RIGID";
            if (_ctx.lockSource != null) msg += " lock:" + _ctx.lockSource;

            // FULL: 输出候选计数 + 候选源概览（发呆定位用）
            if (_level >= LEVEL_FULL) {
                msg += " | cand:" + _rawCandidateCount + "→" + _postFilterCandidateCount;
                if (_sourceSummary != null) msg += " src:" + _sourceSummary;
            }
        }

        if (_level >= LEVEL_TOP3) {
            // 过滤聚合
            var filterParts:Array = [];
            for (var rk:String in _rejectCounts) {
                filterParts.push(rk + "×" + _rejectCounts[rk]);
            }
            if (filterParts.length > 0) {
                msg += " | FILTERED(" + _getTotalRejects() + "): " + filterParts.join(" ");
            }

            // Top3 候选
            _scored.sortOn("score", Array.DESCENDING | Array.NUMERIC);
            var topN:Number = Math.min(3, _scored.length);
            if (topN > 0) {
                msg += " | Top" + topN + ":";
                for (var i:Number = 0; i < topN; i++) {
                    var s:Object = _scored[i];
                    msg += " " + s.name + "=" + _formatNum(s.score);
                    if (_level >= LEVEL_FULL && s.base != s.score) msg += "(base=" + _formatNum(s.base) + ")";
                }
            }
            msg += " T=" + _formatNum(_temperature);
        }

        if (_level >= LEVEL_FULL && _rejectDetails.length > 0) {
            msg += "\n  rejects: " + _rejectDetails.join(", ");
        }

        // FULL: 黑板上下文摘要（发呆/卡死/无输出定位用）
        if (_level >= LEVEL_FULL && _ctx != null) {
            msg += "\n  ctx: uid=" + _ctx.self._name
                + " hp=" + _formatNum(_ctx.hpRatio * 100) + "%"
                + " xDist=" + _formatInt(_ctx.xDist)
                + " zDist=" + _formatInt(_ctx.zDist)
                + " xrange=" + _formatInt(_ctx.xrange)
                + " zrange=" + _formatInt(_ctx.zrange)
                + " keepX=" + _formatInt(_ctx.xdistance)
                + " mode=" + _fmtStr(_ctx.attackMode)
                + " body=" + _fmtStr(_ctx.bodyType)
                + " committed=" + (_ctx.isBodyCommitted ? "1" : "0")
                + " anim=" + (_ctx.isAnimLocked ? "1" : "0")
                + " urg=" + _formatNum(_ctx.retreatUrgency)
                + " enc=" + _formatNum(_ctx.encirclement)
                + " near=" + _formatInt(_ctx.nearbyCount)
                + " rawBt=" + _formatInt(_ctx.rawBulletCount)
                + " softFire=" + (_ctx.softFire ? "1" : "0")
                + " bt=" + _formatInt(_ctx.bulletThreat)
                + " eta=" + _formatInt(_ctx.bulletETA)
                + " hitAge=" + _formatInt(_ctx.recentHitAge)
                + " tThreat=" + (_ctx.targetThreat ? "1" : "0");
        }

        // 维度分解 + 修正器分解（FULL 级别，Top1 候选）
        if (_level >= LEVEL_FULL && _scored.length > 0) {
            var top:Object = _scored[0];
            if (top.dims != null && top.dims.length > 0) {
                msg += "\n  dims[" + top.name + "]:";
                for (var di:Number = 0; di < top.dims.length; di++) {
                    msg += " d" + di + "=" + _formatNum(top.dims[di]);
                }
            }
            if (top.mods != null && top.mods.length > 0) {
                msg += "\n  mods[" + top.name + "]: " + top.mods;
            }
            if (top.posts != null && top.posts.length > 0) {
                msg += "\n  posts[" + top.name + "]: " + top.posts;
            }
        }

        // FULL: 人格概览（同一单位首次 FULL 输出时打印一次）
        if (_level >= LEVEL_FULL && !_traitsPrinted && _p != null) {
            _traitsPrinted = true;
            msg += "\n  ── personality ──"
                + " 勇气=" + _formatNum(_p.勇气)
                + " 技术=" + _formatNum(_p.技术)
                + " 经验=" + _formatNum(_p.经验)
                + " 反应=" + _formatNum(_p.反应)
                + " 智力=" + _formatNum(_p.智力)
                + " 谋略=" + _formatNum(_p.谋略);
            msg += "\n  T=" + _formatNum(_p.temperature)
                + " depth=" + _p.evalDepth
                + " tick=" + _p.tickInterval
                + " noise=" + _formatNum(_p.decisionNoise)
                + " kite=" + _formatNum(_p.kiteThreshold);
            // __aiMeta 溯源：输出选中动作相关的关键参数派生公式
            if (_p.__aiMeta != null && _selectedName != null) {
                var metaKeys:Array = _getRelevantMeta(_selectedType, _selectedName);
                if (metaKeys.length > 0) {
                    msg += "\n  meta:";
                    for (var mi:Number = 0; mi < metaKeys.length; mi++) {
                        var mk:String = metaKeys[mi];
                        if (_p.__aiMeta[mk] != undefined) {
                            msg += "\n    " + mk + ": " + _p.__aiMeta[mk];
                        }
                    }
                }
            }
        }

        AIEnvironment.log(msg);

        if (hasSelection) _lastSelectedName = _selectedName;
    }

    // ═══════ 内部工具 ═══════

    private function _getTotalRejects():Number {
        var total:Number = 0;
        for (var k:String in _rejectCounts) {
            total += _rejectCounts[k];
        }
        return total;
    }

    private function _formatNum(v:Number):String {
        return String(Math.round(v * 100) / 100);
    }

    private function _formatInt(v:Number):String {
        if (v == null || v == undefined || isNaN(v)) return "NA";
        return String(Math.round(v));
    }

    private function _fmtStr(s:String):String {
        if (s == null || s == undefined) return "-";
        return s;
    }

    /**
     * _getRelevantMeta — 根据选中动作类型返回最相关的 __aiMeta key 列表
     *
     * 避免倒出全部 35+ 个参数，只展示与当前决策最直接相关的 3~5 个。
     */
    private function _getRelevantMeta(selectedType:String, selectedName:String):Array {
        // 通用：temperature 和 evalDepth 始终相关
        var keys:Array = ["temperature", "evalDepth"];

        // Reload → 换弹参数
        if (selectedType == "reload" || selectedName == "Reload") {
            keys.push("reloadCommitFrames", "weaponSwitchCost");
            return keys;
        }

        // 技能类（含 preBuff）
        if (selectedType == "skill" || selectedType == "preBuff") {
            keys.push("skillCommitFrames", "skillAnimProtect", "decisionNoise");
            // preBuff 专属
            if (selectedType == "preBuff" && _p != null && _p.__aiMeta != null) {
                if (_p.__aiMeta["preBuffDistMult"] != undefined) {
                    keys.push("preBuffDistMult", "preBuffCooldown");
                }
            }
            return keys;
        }

        // Attack / Continue → 攻击倾向
        keys.push("engageDistanceMult", "comboPreference", "w_damage");
        return keys;
    }
}
