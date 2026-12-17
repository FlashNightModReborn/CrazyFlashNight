import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.combat.StanceManager;
import org.flashNight.arki.unit.UnitAI.combat.AmmoHelper;
import org.flashNight.arki.unit.UnitAI.combat.WeaponDpsEstimator;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.PlayerInfoProvider;

/**
 * WeaponEvaluator — 武器模式评估与切换
 *
 * 从 UtilityEvaluator 提取的武器评估子服务。
 * 职责：
 *   1. 武器威力系数 WEAPON_POWER + 射程匹配 WEAPON_RANGES（静态配置）
 *   2. evaluateWeaponMode(): 综合评分 → 切换 → 范围设定 → 姿态同步
 *   3. scoreWeaponMode(): 人格×距离×生存压力驱动武器评分
 *   4. applyWeaponRanges(): 根据攻击模式设定范围参数
 *   5. getAmmoRatio(): 武器余弹比查询
 *
 * 依赖：StanceManager（syncStance / getCurrentStance）
 */
class org.flashNight.arki.unit.UnitAI.combat.WeaponEvaluator {

    // ── 人格引用 ──
    private var p:Object;

    // ── 姿态管理器引用 ──
    private var _stanceMgr:StanceManager;

    // ── 武器评估冷却 ──
    private var _lastWeaponSwitchFrame:Number;

    // ═══════ 武器威力偏置权重 ═══════
    //
    // 实际 DPS 通过 WeaponDpsEstimator 计算，log(dps/refDps)/2 压榨到 ±1
    // 再乘 POWER_WEIGHT × 0.5 → 当前 0.6 × 0.5 = 0.30 封顶（每模式 ±0.30 分值偏移）
    // 不同模式间最大相对差 0.60（一个 +0.30、一个 -0.30）
    //
    // 调参基准：射程最优 +0.10、迟滞 +0.15、健康压力 ±0.40。
    // POWER_WEIGHT=0.6 让 DPS 信号在贴脸/远距能压过距离匹配，但仍小于健康压力。
    // 降回 0.3 = ±0.15 旧口径，更保守；升到 1.0 = ±0.50，DPS 几乎主导。

    private static var POWER_WEIGHT:Number = 0.6;

    // ═══════ 武器有效射程表（射程匹配度评分用）═══════
    //
    // min/max 定义每种武器的最优作战距离区间
    // 在区间内 → +0.1，偏离 → 按距离线性惩罚，封顶 -0.3

    public static var GUN_REACH:Number = 600;
    private static var MARKSMAN_REACH:Number = 900;
    private static var WEAPON_RANGES:Object = initWeaponRanges();

    private static function initWeaponRanges():Object {
        var wr:Object = {};
        wr["空手"] = { min: 0,   max: 80  };
        wr["兵器"] = { min: 0,   max: 180 };
        wr["手枪"] = { min: 100, max: 350 };
        wr["双枪"] = { min: 80,  max: 350 };
        wr["长枪"] = { min: 150, max: 400 };
        wr["手雷"] = { min: 150, max: 350 };
        return wr;
    }

    // ═══════ 构造 ═══════

    public function WeaponEvaluator(personality:Object, stanceMgr:StanceManager) {
        this.p = personality;
        this._stanceMgr = stanceMgr;
        this._lastWeaponSwitchFrame = -999;
    }

    // ═══════ 余弹比查询 ═══════

    /**
     * getAmmoRatio — 指定武器模式的余弹比
     *
     * @return 1.0=满弹, 0.0=空弹; 近战模式返回 1.0
     *         双枪取两把中较低值（短板决定切换紧迫度）
     */
    public function getAmmoRatio(self:MovieClip, mode:String):Number {
        return AmmoHelper.computeRatio(self, mode);
    }

    // ═══════ 武器模式评估 ═══════

    /**
     * evaluateWeaponMode — 替换 HeroCombatBehavior.evaluateWeapon
     *
     * 在 Selector 中每次决策时调用。
     * 评估各可用武器模式 → 切换最优 → 设定攻击范围参数 → 同步 Stance。
     *
     * 紧急前置：远程空弹 + 近距 → 直接切近战（不走评分）
     * 余弹比参与武器评分（弹药快耗尽的武器降权）
     */
    public function evaluateWeaponMode(data:UnitAIData):Void {
        var self:MovieClip = data.self;
        var currentFrame:Number = AIEnvironment.getFrame();

        // 武器切换冷却（8帧 ≈ 0.3s，配合 unitUpdateWheel 4帧间隔 = 每2个AI tick评估一次）
        if (currentFrame - _lastWeaponSwitchFrame < 8) {
            applyWeaponRanges(self, data);
            _stanceMgr.syncStance(self.攻击模式);
            return;
        }

        // 检查装备
        var has刀:Boolean = self.刀 ? true : false;
        var has长枪:Boolean = self.长枪 ? true : false;
        var has手枪:Boolean = self.手枪 ? true : false;
        var has手枪2:Boolean = self.手枪2 ? true : false;
        var hasWeapon:Boolean = has刀 || has长枪 || has手枪 || has手枪2;

        if (!hasWeapon) {
            applyWeaponRanges(self, data);
            _stanceMgr.syncStance(self.攻击模式);
            return;
        }

        // 只在可立即衔接近战的距离内暂留空手，换敌后不追着远处对手跑。
        if (currentFrame < data.closeCombatUntil && self.攻击模式 == "空手"
                && data.target.hp > 0 && data.absdiff_x < 240 && AIEnvironment.isAutonomousMercenary(self)) {
            applyWeaponRanges(self, data);
            _stanceMgr.syncStance("空手");
            return;
        }
        // 手枪手若主要依赖短打输出，开场对多敌先利用已就绪的技能。
        // 脱离密集接触、近身技用尽后会恢复原本的远近评分。
        if (self.攻击模式 == "空手" && !has刀 && !has长枪 && (has手枪 || has手枪2)
                && !self.是否为敌人 && AIEnvironment.isAutonomousMercenary(self)
                && !data.standby && data.target.hp > 0 && data.target._parent === self._parent
                && data.absdiff_x < 1050 && self.hp > 0.40 * self.hp满血值
                && TargetCacheManager.getEnemyCount(self, 1) >= 3 && _hasCloseSet(self)) {
            data.closeCombatReach = 55;
            data.closeCombatUntil = currentFrame + 44;
            applyWeaponRanges(self, data);
            _stanceMgr.syncStance("空手");
            return;
        }
        // 估算到目标的距离
        var dist:Number = 200;
        if (data.target != null) {
            data.updateSelf();
            data.updateTarget();
            dist = data.absdiff_x;
        }

        // ── 紧急前置：远程缺弹 + 近距 → 直接切近战 ──
        // 不走评分，生死攸关不交给概率
        // 门槛放宽：ammo<=15% + dist<200 即触发（原 ammo=0 + dist<150 太迟）
        var curStance:Object = _stanceMgr.getCurrentStance();
        if (curStance != null && curStance.repositionDir > 0) {
            var curAmmo:Number = getAmmoRatio(self, self.攻击模式);
            if (curAmmo <= 0.15 && dist < 200 && has刀) {
                self.攻击模式切换("兵器");
                _lastWeaponSwitchFrame = currentFrame;
                applyWeaponRanges(self, data);
                _stanceMgr.syncStance("兵器");
                if (AIEnvironment.isAIDebug()) {
                    AIEnvironment.log("[WPN] " + self.名字
                        + " EMERGENCY melee! ammo=" + Math.round(curAmmo * 100)
                        + "% dist=" + Math.round(dist));
                }
                return;
            }
        }

        // 技能动画保护已由 ActionArbiter._evaluateStance 处理
        // （p.skillAnimProtect 帧，基于人格派生）

        // 生命值比例（供武器评分中生存压力计算）
        var hpRatio:Number = self.hp / self.hp满血值;
        if (isNaN(hpRatio) || hpRatio > 1) hpRatio = 1;
        if (hpRatio < 0) hpRatio = 0;

        // 生存压力（切换成本 + debug 共用）
        var courage:Number = p.勇气 || 0;
        var healthPressure:Number = (1 - hpRatio) * (1 - courage);
        var edgeMeleePressure:Number = _computeEdgeMeleePressure(data);

        // 评估各可用模式
        // Selector 的首次决策可能尚未同步到黑板，使用已确认的活目标计算距离。
        if (AIEnvironment.isAutonomousMercenary(self) && data.target == null) {
            var assigned:MovieClip = _root.gameworld[self.攻击目标];
            if (assigned != null && assigned._parent === self._parent && assigned.hp > 0
                    && typeof assigned.是否为敌人 == "boolean" && assigned.是否为敌人 !== self.是否为敌人)
                dist = Math.abs(assigned._x - self._x);
        }
        var bestMode:String = self.攻击模式;
        var bestScore:Number = -999;
        var modeScores:Object = {};
        var modes:Array = ["空手"];
        if (has刀) modes.push("兵器");
        if (has手枪 && has手枪2) {
            modes.push("双枪");
        } else if (has手枪 || has手枪2) {
            modes.push("手枪");
        }
        if (has长枪) modes.push("长枪");

        // 切换成本/迟滞（从 personality 读取，fallback 硬编码）
        var baseSwitchCost:Number = p.weaponSwitchCost;
        if (isNaN(baseSwitchCost) || baseSwitchCost < 0.05) baseSwitchCost = 0.2;
        var hysteresis:Number = p.weaponHysteresis;
        if (isNaN(hysteresis) || hysteresis < 0) hysteresis = 0.1;

        for (var i:Number = 0; i < modes.length; i++) {
            var mode:String = modes[i];
            var score:Number = finalModeScore(self, mode, dist, hpRatio, data,
                                              baseSwitchCost, hysteresis, healthPressure,
                                              edgeMeleePressure);
            modeScores[mode] = score;
            if (score > bestScore) {
                bestScore = score;
                bestMode = mode;
            }
        }

        // 在普通枪射程外，已装弹的远射长枪是唯一能先手的枪。进入 600 后沿用 DPS、切换代价和姿态承诺。
        var longOpener:Boolean = has长枪 && dist > GUN_REACH && data.target.hp > 0
            && data.target._parent === self._parent && !data.standby && hasLongReach(self)
            && self.长枪弹匣容量 > 0 && getAmmoRatio(self, "长枪") > 0;
        if (longOpener) bestMode = "长枪";
        var heldByEdgePressure:Boolean = false;
        var heldByRangedCommit:Boolean = false;
        var currentAmmo:Number = getAmmoRatio(self, self.攻击模式);
        var currentRanged:Boolean = (self.攻击模式 != "空手" && self.攻击模式 != "兵器");
        var currentReach:Number = self.攻击模式 == "长枪" ? contactRange(self) : 0;
        if (edgeMeleePressure > 0.55 && !(dist < contactMinimum(self, currentReach))
            && (bestMode == "空手" || bestMode == "兵器")
            && currentRanged
            && currentAmmo > 0.25) {
            bestMode = self.攻击模式;
            heldByEdgePressure = true;
        }

        var rangedCommitBias:Number = 0;
        if (!longOpener && !heldByEdgePressure
            && bestMode != self.攻击模式
            && _isRangedMode(bestMode)
            && _isRangedMode(self.攻击模式)) {
            var currentScore:Number = modeScores[self.攻击模式];
            rangedCommitBias = _computeRangedCommitBias(self, self.攻击模式);
            if (!_isHardRangeMismatch(self, self.攻击模式, dist)
                && !isNaN(currentScore)
                && currentScore + rangedCommitBias >= bestScore) {
                bestMode = self.攻击模式;
                heldByRangedCommit = true;
            }
        }

        // 执行切换
        var didSwitch:Boolean = false;
        if (bestMode != self.攻击模式 && bestMode != "空手") {
            var prevMode:String = self.攻击模式;
            var switchArg:String = (bestMode == "双枪") ? "手枪" : bestMode;
            self.攻击模式切换(switchArg);
            didSwitch = true;
        }

        // 更新评估帧（无论是否切换，防止每帧重复评估）
        _lastWeaponSwitchFrame = currentFrame;

        applyWeaponRanges(self, data);
        _stanceMgr.syncStance(self.攻击模式);

        // 模式切换会清空 DPS 缓存。旧默认 debug 分支在本帧重新填充；
        // 保留这一时点，避免关闭诊断后把 30 帧 TTL 和下次评分推迟到下一次决策。
        if (self.估算 == null) warmDpsAfterSwitch(self, modes);

        // ── Debug 武器评估输出 ──
        // 调用同一个 finalModeScore，确保显示分数与决策分数一致
        if (AIEnvironment.isAIDebug()) {
            var curMode:String = didSwitch ? prevMode : self.攻击模式;
            var dbgSwitchCost:Number = baseSwitchCost * (1 - healthPressure * 0.7);
            if (dbgSwitchCost < 0.05) dbgSwitchCost = 0.05;
            var wmsg:String = "[WPN] " + self.名字 + " cur=" + curMode + " sc=" + (Math.round(dbgSwitchCost * 100) / 100) + " hy=" + (Math.round(hysteresis * 100) / 100) + " | ";
            for (var di:Number = 0; di < modes.length; di++) {
                var dm:String = modes[di];
                var dsFinal:Number = finalModeScore(self, dm, dist, hpRatio, data,
                                                    baseSwitchCost, hysteresis, healthPressure,
                                                    edgeMeleePressure);
                var ar:Number = getAmmoRatio(self, dm);
                wmsg += dm + "=" + (Math.round(dsFinal * 100) / 100);
                if (dm != "空手" && dm != "兵器") wmsg += "[" + Math.round(ar * 100) + "%]";
                var dbgDps:Number = lookupDpsForMode(self, dm);
                if (dbgDps > 0) wmsg += "dps=" + Math.round(dbgDps);
                wmsg += " ";
            }
            wmsg += "-> " + bestMode + (didSwitch ? " SWITCH!" : (heldByEdgePressure ? " HOLD_EDGE!" : (heldByRangedCommit ? " HOLD_COMMIT!" : " hold")));
            wmsg += " [dist=" + Math.round(dist) + " hp=" + Math.round(hpRatio * 100) + "% pr=" + (Math.round(healthPressure * 100) / 100);
            if (data._retreatFailCount >= 2) wmsg += " retFail=" + data._retreatFailCount;
            if (edgeMeleePressure > 0) wmsg += " edgePr=" + (Math.round(edgeMeleePressure * 100) / 100);
            if (longOpener) wmsg += " longOpener=1";
            if (heldByRangedCommit) wmsg += " commitPr=" + (Math.round(rangedCommitBias * 100) / 100);
            wmsg += "]";
            AIEnvironment.log(wmsg);
        }
    }

    // ═══════ 武器模式综合评分（决策与 debug 共用）═══════
    //
    // 单一职责：把 scoreWeaponMode（基础人格/距离/DPS）+ wRange + 弹药 + 近距×缺弹
    // + retreat fail bias + 切换成本/hysteresis 全部聚合
    // 主循环和 debug 都调它，避免显示分数与决策分数漂移
    private function finalModeScore(self:MovieClip, mode:String, dist:Number, hpRatio:Number,
                                    data:UnitAIData, baseSwitchCost:Number,
                                    hysteresis:Number, healthPressure:Number,
                                    edgeMeleePressure:Number):Number {
        var score:Number = scoreWeaponMode(self, mode, dist, hpRatio);

        // ── 射程匹配度 ──
        var wRange:Object = WEAPON_RANGES[mode];
        var shortRange:Number = (mode == "长枪") ? contactRange(self) : 0;
        var shortMin:Number = contactMinimum(self, shortRange);
        var lower:Number = shortRange > 0 ? Math.max(shortRange * 0.3, shortMin) : wRange.min;
        if (shortMin > dist) score -= 0.52;
        var upper:Number = shortRange > 0 ? shortRange : wRange.max;
        if (wRange != null) {
            if (dist < lower) {
                var underPenalty:Number = -(lower - dist) / 200;
                score += (underPenalty < -0.3) ? -0.3 : underPenalty;
            } else if (dist > upper) {
                var overPenalty:Number = -(dist - upper) / 200;
                score += (overPenalty < -0.3) ? -0.3 : overPenalty;
            } else {
                score += 0.1;
            }
        }

        // 用可用距离区分贴身与远攻，避免把手短的长枪当成远程备选。
        if (AIEnvironment.isAutonomousMercenary(self) && self.操控编号 == -1 && p != null && hpRatio > 0.38) {
            var lean:Number = (p.勇气 - 0.5) * 0.4 + (p.技术 - p.智力) * 0.1;
            if (mode == "兵器" || (shortRange > 0 && shortRange <= 180)) score += lean;
            else if (_isRangedMode(mode) && dist <= upper) score -= 0.65 * lean;
        }
        // ── 余弹比评分调制 ──
        var ammoR:Number = getAmmoRatio(self, mode);
        if (ammoR <= 0) {
            score -= 0.5;
        } else {
            score += (ammoR - 0.5) * 0.2;
        }

        // 贴边高压下不鼓励切近战贴脸互砍；远程若弹药充足则略增权，
        // 给脱围与解围技能留出站位窗口。
        if (edgeMeleePressure > 0) {
            if (mode == "兵器") {
                score -= edgeMeleePressure * 0.8;
            } else if (mode == "空手") {
                score -= edgeMeleePressure * 0.6;
            } else if (ammoR > 0.25) {
                score += edgeMeleePressure * 0.25;
            }
        }

        // ── 近距×缺弹交互惩罚（远程风筝失败信号）──
        if (wRange != null && dist < lower && ammoR < 0.5) {
            var underRatio:Number = (lower - dist) / lower;
            score -= (1 - ammoR) * underRatio * 0.5;
        }

        // 近战倾向仍可在接敌后接管。若要长时间暴露在对方火力下，先用手里够得着的动作。
        if (AIEnvironment.isAutonomousMercenary(self) && p.勇气 > 0.6 && dist >= 360 && _isRangedMode(mode) && ammoR > 0.25
                && (shortRange > 0 ? dist <= shortRange : dist <= 600)
                && dist - 150 > Math.max(6, self.跑X速度) * 12) {
            score += (p.勇气 - 0.5) * 1.06;
        }
        // ── S9: 撤退失效 → 近战偏置 ──
        var rfc:Number = data._retreatFailCount;
        if (rfc >= 2) {
            var failBias:Number = rfc * 0.2;
            if (failBias > 0.5) failBias = 0.5;
            if (mode == "兵器") {
                score += failBias;
            } else if (mode == "空手") {
                score += failBias * 0.4;
            } else {
                score -= failBias * 0.8;
            }
        }

        // 敌人还在接近，纯远程配置不必先赤手跑完整段。保留招式、贴身和缺弹时改用空手的选择。
        if (AIEnvironment.isAutonomousMercenary(self) && !self.刀 && self.攻击模式 == "空手"
                && data.target.hp > 0 && mode != "空手" && _isRangedMode(mode)
                && dist >= 210 && ammoR >= 0.35 && !(shortRange > 0 && dist > shortRange)) {
            score += Math.min(0.65, (dist - 160) / 380) + 0.15 * (p.经验 || 0);
        }
        // ── 切换成本 + 迟滞 ──
        if (mode == self.攻击模式) {
            score += hysteresis;
        } else {
            var switchCost:Number = baseSwitchCost * (1 - healthPressure * 0.7);
            if (switchCost < 0.05) switchCost = 0.05;
            score -= switchCost;
        }

        return score;
    }

    private function _computeEdgeMeleePressure(data:UnitAIData):Number {
        if (data == null || data.arbiter == null) return 0;

        var edgeDist:Number = Math.min(data.bndLeftDist, data.bndRightDist);
        var edgeMargin:Number = 140;
        var edgePressure:Number = 1 - edgeDist / edgeMargin;
        if (edgePressure <= 0) return 0;
        if (edgePressure > 1) edgePressure = 1;

        var near:Number = data.arbiter.getNearbyCount();
        var urg:Number = data.arbiter.getRetreatUrgency();
        var enc:Number = data.arbiter.getEncirclement();

        var crowdPressure:Number = 0;
        if (near >= 2) crowdPressure += 0.2;
        if (near >= 3) crowdPressure += 0.25;
        if (near >= 4) crowdPressure += 0.15;
        crowdPressure += urg * 0.35;
        crowdPressure += enc * 0.35;

        if (crowdPressure > 1) crowdPressure = 1;
        return edgePressure * crowdPressure;
    }

    private function _isRangedMode(mode:String):Boolean {
        return mode == "双枪" || mode == "手枪" || mode == "长枪";
    }

    private function _isHardRangeMismatch(self:MovieClip, mode:String, dist:Number):Boolean {
        var cap:Number = mode == "长枪" ? contactRange(self) : 0;
        if (cap > 0) return dist > cap + 60 || dist < contactMinimum(self, cap);
        var wr:Object = WEAPON_RANGES[mode];
        if (wr == null) return false;
        return dist > wr.max + 120;
    }

    private function _computeRangedCommitBias(self:MovieClip, mode:String):Number {
        if (!_isRangedMode(mode)) return 0;

        var ammoR:Number = getAmmoRatio(self, mode);
        var ammoFloor:Number = p.rangedCommitAmmoFloor;
        if (isNaN(ammoFloor) || ammoFloor < 0.3) ammoFloor = 0.55;
        if (ammoR <= ammoFloor) return 0;

        var reloadS:Number = WeaponDpsEstimator.gunReloadSeconds(self, mode);
        var burstS:Number = WeaponDpsEstimator.gunBurstSeconds(self, mode);
        if (reloadS <= 0 || burstS <= 0) return 0;

        var ammoPressure:Number = (ammoR - ammoFloor) / (1 - ammoFloor);
        if (ammoPressure < 0) ammoPressure = 0;
        if (ammoPressure > 1) ammoPressure = 1;

        var cycleShare:Number = reloadS / (burstS + reloadS);
        var burstWeight:Number = burstS / 3;
        if (burstWeight < 0.6) burstWeight = 0.6;
        if (burstWeight > 1.4) burstWeight = 1.4;

        var weight:Number = p.rangedCommitWeight;
        if (isNaN(weight) || weight <= 0) weight = 1.1;

        return ammoPressure * cycleShare * burstWeight * weight;
    }

    // ═══════ 武器模式评分 ═══════

    /**
     * scoreWeaponMode — 武器模式评分
     *
     * 设计原则：
     *   武器选择主要由人格（勇气/智力）和生存压力驱动，
     *   当前距离只做轻度调制（±0.1 级别），因为切换武器后
     *   AI 会通过 repositionDir + xdistance 自动调整站位。
     *
     * 评分结构：
     *   base（0.5 统一基准）+ 人格加成 + 生存压力 + 距离微调
     *
     * 生存压力：healthPressure = (1 - hpRatio) × (1 - 勇气)
     *   满血: ≈0, 无影响
     *   低血+低勇气: 高压 → 强烈偏向远程
     *   低血+高勇气: 低压 → 维持近战
     */
    private function scoreWeaponMode(self:MovieClip, mode:String, dist:Number, hpRatio:Number):Number {
        var score:Number = 0;
        var courage:Number = p.勇气 || 0;
        var intel:Number = p.智力 || 0;
        var mastery:Number = p.stanceMastery || 0;
        var stability:Number = p.stabilityFactor || 0;

        // 生存压力：(1 - 血量比) × (1 - 勇气)
        var healthPressure:Number = (1 - hpRatio) * (1 - courage);

        switch (mode) {
            case "空手":
                score = 0.5 + courage * 0.35 + mastery * 0.15;
                score -= healthPressure * 0.5;
                if (dist < 80) score += 0.05;
                else if (dist > 200) score -= 0.1;
                break;
            case "兵器":
                score = 0.55 + courage * 0.3 + mastery * 0.15;
                score -= healthPressure * 0.4;
                if (dist < 180) score += 0.05;
                else if (dist > 300) score -= 0.1;
                break;
            case "手枪":
                score = 0.5 + intel * 0.3 + stability * 0.15;
                score += healthPressure * 0.35;
                if (dist > 150) score += 0.05;
                else if (dist < 60) score -= 0.1;
                break;
            case "双枪":
                score = 0.5 + intel * 0.25 + courage * 0.1 + stability * 0.1;
                score += healthPressure * 0.35;
                if (dist > 120) score += 0.05;
                else if (dist < 50) score -= 0.1;
                break;
            case "长枪":
                score = 0.5 + intel * 0.3 + stability * 0.15;
                score += healthPressure * 0.4;
                var limit:Number = contactRange(self);
                if (limit > 0) {
                    if (dist <= limit && dist >= limit * 0.3) score += 0.08;
                } else if (dist > 200) score += 0.05;
                else if (dist < 80) score -= 0.1;
                break;
        }

        // ── 武器威力系数偏移（装备感知 DPS 代理）──
        // log(dps/refDps) 压榨到 ±1，再 × POWER_WEIGHT × 0.5 封顶 ±0.15
        // 手雷不进 DPS 排名（lookupDpsForMode 返回 0），跳过偏移
        var dps:Number = lookupDpsForMode(self, mode);
        if (dps > 0) {
            var refDps:Number = PlayerInfoProvider.getReferenceDPS(self, listCandidateModes(self));
            if (refDps <= 0) refDps = 1;
            var logRatio:Number = Math.log(Math.max(dps, 1) / refDps);
            var squashed:Number = logRatio / 2.0;
            if (squashed > 1) squashed = 1;
            else if (squashed < -1) squashed = -1;
            score += squashed * 0.5 * POWER_WEIGHT;
        }

        return score;
    }

    // ═══════ DPS 查询辅助 ═══════

    private function warmDpsAfterSwitch(self:MovieClip, modes:Array):Void {
        // 对齐旧 debug 中 finalModeScore + 显示 DPS 的读取顺序，不重复评分或格式化。
        for (var i:Number = 0; i < modes.length; i++) {
            var mode:String = modes[i];
            var dps:Number = lookupDpsForMode(self, mode);
            if (dps > 0) PlayerInfoProvider.getReferenceDPS(self, listCandidateModes(self));
            lookupDpsForMode(self, mode);
        }
    }

    private function lookupDpsForMode(self:MovieClip, mode:String):Number {
        if (mode == "空手") return PlayerInfoProvider.getUnarmedDPS(self);
        if (mode == "兵器") return PlayerInfoProvider.getMeleeDPS(self);
        if (mode == "手枪" || mode == "双枪" || mode == "长枪")
            return PlayerInfoProvider.getGunDPS(self, mode);
        return 0;   // 手雷不进 DPS 排名
    }

    private function listCandidateModes(self:MovieClip):Array {
        var m:Array = ["空手"];
        if (self.刀) m.push("兵器");
        if (self.手枪 && self.手枪2) m.push("双枪");
        else if (self.手枪 || self.手枪2) m.push("手枪");
        if (self.长枪) m.push("长枪");
        return m;
    }

    // ═══════ 攻击范围设定 ═══════

    /**
     * 根据当前攻击模式设定范围参数
     *
     * 基础值（武器模式决定）+ 智力×强弱动态延伸
     * 远程基础 xrange=600 → 600px 有效射程
     * 智力延伸：面对更强敌人时自动拉开保持距离
     */
    public function applyWeaponRanges(self:MovieClip, data:UnitAIData):Void {
        switch (self.攻击模式) {
            case "空手":
                self.x轴攻击范围 = 90;
                self.y轴攻击范围 = 25;
                self.x轴保持距离 = 50;
                break;
            case "兵器":
                self.x轴攻击范围 = 150;
                self.y轴攻击范围 = 25;
                self.x轴保持距离 = 120;
                break;
            case "长枪":
            case "手枪":
            case "手枪2":
            case "双枪":
                self.x轴攻击范围 = GUN_REACH;
                self.y轴攻击范围 = 25;
                self.x轴保持距离 = 350;
                break;
            case "手雷":
                self.x轴攻击范围 = 400;
                self.y轴攻击范围 = 10;
                self.x轴保持距离 = 250;
                break;
        }
        // 物品没有独立量程时沿用原始模式。短程在接敌后保留刹停余量。
        var limited:Number = self.攻击模式 == "长枪" ? contactRange(self) : 0;
        if (limited > 0) {
            self.x轴攻击范围 = limited;
            self.x轴保持距离 = Math.max(Math.floor(limited * 0.72),
                Math.floor((contactMinimum(self, limited) + limited) * 0.5));
        }
        if (self.攻击模式 == "空手" && data.closeCombatUntil > AIEnvironment.getFrame()
                && data.closeCombatReach > 0 && AIEnvironment.isAutonomousMercenary(self)) {
            self.x轴攻击范围 = data.closeCombatReach;
            self.x轴保持距离 = data.closeCombatReach - 12;
        }
        data.xrange = self.x轴攻击范围;
        data.zrange = self.y轴攻击范围;
        data.xdistance = self.x轴保持距离;

        // ── 智力×敌我强弱 → 动态保持距离延伸 ──
        if (p != null && data.target != null && data.target.hp > 0) {
            var intel:Number = p.智力;
            if (!isNaN(intel) && intel > 0) {
                var selfHP:Number = self.hp满血值;
                var enemyHP:Number = data.target.hp满血值;
                if (selfHP > 0 && enemyHP > 0) {
                    var strengthRatio:Number = enemyHP / selfHP;
                    if (strengthRatio > 1) {
                        var excess:Number = strengthRatio - 1;
                        if (excess > 2) excess = 2;
                        data.xdistance += Math.round(intel * excess * 150);
                    }
                }
            }
        }

        // ── 防发呆：保持距离不得超过攻击范围（否则 chase 会停在射程外）──
        // 留一个很小的余量，避免边界抖动（<= 判定反复切换）
        if (AIEnvironment.isAutonomousMercenary(self) && p != null && p.勇气 >= 0 && p.智力 >= 0
                && self.操控编号 == -1 && self._name != _root.控制目标 && _isRangedMode(self.攻击模式)) {
            data.xdistance += Math.floor(((p.智力 - 0.5) * 0.12 + 0.5 - p.勇气) * data.xrange * 0.40);
            data.xdistance = Math.max(data.xdistance, Math.floor(data.xrange * 0.38));
        }
        var margin:Number = 5;
        if (!isNaN(data.xrange) && data.xrange > 0 && !isNaN(data.xdistance)) {
            var maxKeep:Number = data.xrange - margin;
            if (limited > 0) {
                var minKeep:Number = contactMinimum(self, limited);
                maxKeep = Math.max(Math.floor((minKeep + limited) * 0.5), Math.floor(limited * 0.82));
                if (data.xdistance < minKeep) data.xdistance = maxKeep;
            }
            if (maxKeep < 0) maxKeep = 0;
            if (data.xdistance > maxKeep) {
                data.xdistance = maxKeep;
            }
        }
        // 保持距离与性格修正仍用普通枪的基准。只让交战和射线协同看到扩展后的开火窗。
        if (self.攻击模式 == "长枪" && limited <= 0 && hasLongReach(self)) {
            data.xrange = self.x轴攻击范围 = MARKSMAN_REACH;
        }
    }

    public static function hasLongReach(self:MovieClip):Boolean {
        if (self.长枪 == null || self.长枪.name === "") return false;
        var info:Object = self.长枪数据;
        var props:Object = self.长枪属性;
        var kind:String = info.weapontype != undefined ? info.weapontype : props.weapontype;
        if (kind != "战斗步枪" && kind != "狙击步枪" && kind != "反器材武器") return false;
        // 形态明确声明的短射程优先。装备数据尚未同步时不把上一把枪的类别带过来。
        if (info.name != null && self.长枪.name != null && info.name != self.长枪.name) return false;
        var hard:Number = props.aiRangeX;
        if (typeof hard == "number" && !isNaN(hard) && hard >= 40 && hard <= GUN_REACH
                && self.长枪.value.weaponMode != "机枪") return false;
        return AIEnvironment.controlsHumanoid(self);
    }

    // 短程形态和三类远射长枪都有明确上限，不能再乘退场滞回或掩护射击倍率。
    public static function strictGunLimit(self:MovieClip):Number {
        return self.x轴攻击范围 == MARKSMAN_REACH ? MARKSMAN_REACH : contactRange(self);
    }

    // 仅供自主 AI 选招和走位。读取当前姿态属性，不修改装备、动画或判定。
    public static function contactRange(self:MovieClip):Number {
        if (!(AIEnvironment.isAutonomousMercenary(self)) || self.操控编号 != -1 || self._name == _root.控制目标) return 0;
        var props:Object = self.长枪属性;
        if (props == null || !(typeof props.aiRangeX == "number") || self.长枪 == null) return 0;
        var limit:Number = props.aiRangeX;
        if (!(limit >= 40 && limit <= 600)) return 0;
        if (self.长枪.value.weaponMode == "机枪") return 0;
        return limit;
    }

    // 软站位只决定是否多走一步，不改变接敌/开火边界、近战分类、持枪属性或人格。
    // 形态标识来自当前装备 value；缺项或非法值回落武器默认，仍不合法则返回 0 沿用原行为。
    public static function preferredX(self:MovieClip, range:Number):Number {
        if (self.攻击模式 != "长枪" || !AIEnvironment.isAutonomousMercenary(self)
                || self.长枪 == null || self.长枪属性 == null || self.长枪.value == null
                || (range - range) != 0 || range < 40 || range > 600) return 0;
        var props:Object = self.长枪属性;
        var mode:String = self.长枪.value.weaponMode;
        var hard:Number = contactRange(self);
        // 切形态后黑板可能仍是旧量程，宁停一次也不套用另一态的站位。
        if (range != (hard > 0 ? hard : 600)) return 0;
        var low:Number = contactMinimum(self, hard) + 24;
        var high:Number = (hard > 0 && hard < range ? hard : range) - 24;
        var preferred:Number;
        if (typeof mode == "string" && mode != "") preferred = props["aiPreferredX_" + mode];
        if (typeof preferred != "number" || (preferred - preferred) != 0
                || preferred < low || preferred > high) preferred = props.aiPreferredX;
        if (typeof preferred != "number" || (preferred - preferred) != 0
                || preferred < low || preferred > high) return 0;
        return preferred;
    }

    public static function contactMinimum(self:MovieClip, limit:Number):Number {
        if (!(limit > 0)) return 0;
        var props:Object = self.长枪属性;
        if (props == null || typeof props.aiRangeMinX != "number") return 0;
        var low:Number = props.aiRangeMinX;
        return (low > 0 && low < limit) ? low : 0;
    }

    // 进出战斗和掩护射击共用当前目标的位置，防止换敌和撤退时放宽短射程。
    public static function withinContact(data:UnitAIData, self:MovieClip, limit:Number):Boolean {
        var target:MovieClip = data.target;
        if (target == null || !(target.hp > 0) || target._parent !== self._parent) return false;
        var plane:Number = isNaN(target.Z轴坐标) ? target._y : target.Z轴坐标;
        var gap:Number = Math.abs(self._x - target._x);
        return gap <= limit && gap >= contactMinimum(self, limit) && Math.abs(self.Z轴坐标 - plane) <= data.zrange;
    }
    private function _hasCloseSet(self:MovieClip):Boolean {
        var table:Array = self.已学技能表;
        var ready:Number = 0;
        var reach:Number = 0;
        var now:Number = getTimer();
        for (var i:Number = 0; i < table.length; ++i) {
            var skill:Object = table[i];
            if (skill.技能名 == "组合拳" || skill.技能名 == "日字冲拳" || skill.技能名 == "踩人"
                    || skill.技能名 == "寸拳" || skill.技能名 == "虎拳") {
                if (skill.距离min <= 55 && skill.距离max >= 45 && AIEnvironment.canOfferSkill(self, skill)
                        && (isNaN(skill.上次使用时间) || now - skill.上次使用时间 > skill.冷却 * 1000)) ready++;
            } else if (skill.类型 == "火器" || skill.技能名 == "气动波") {
                reach++;
            }
        }
        return ready >= 2 && ready > reach;
    }
}
