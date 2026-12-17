import org.flashNight.arki.component.Damage.CritResolver;
import org.flashNight.arki.component.StatHandler.DamageResistanceHandler;
import org.flashNight.arki.component.StatHandler.ImpactHandler;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;

/**
 * 人形战斗 AI 的预警快照。只读队列已筛出的来袭，不接管命中或随机数。
 * 每角色一个，跨帧只存标量。每一帧独立计算整批压力，不跨帧叠加预测伤害。
 * 原始 bt* 保留给日志和紧急保护。无法证明低风险时不放宽。
 */
class org.flashNight.arki.unit.UnitAI.combat.IncomingFire {
    public var frame:Number = -1;
    public var count:Number = 0;
    // 队列用同一上限截断，双持陪练单源峰值实测 23。超出时不使用不完整的快照。
    public var capacity:Number = 32;
    public var reason:String;
    public var projected:Number;
    public var nearCost:Number;
    public var nearCovered:Number;
    public var impact:Number;
    public var maxHit:Number;
    public var peakRaw:Number;
    public var rateBound:Number;
    public var ownerName:String;
    public var consumed:Number = -1;
    public var reported:Number = -1;
    public var lightAt:Number = -1;
    // 只在主动错线后的下一轮观察。只存方向和最外边界，不保留弹体。
    public var watchZThrough:Number = -1;
    public var edgeFrame:Number = -1;
    public var edgeDir:Number = 0;
    public var edgeZ:Number = 0;
    public var useBudget:Boolean;
    public var useResponse:Boolean;
    private var _factor:Number;
    private var _cautious:Boolean;
    private var _hazardThrough:Number;
    private var _horizon:Number;

    public function IncomingFire(actor:MovieClip) {
        // 仅斗兽标定接收预编译的对照臂。关卡参数、同伴身份和控制权互不替代。
        // 正常战斗只限新增退意，继续保留对来袭、受击和目标开火的反应。
        // 额外回应只允许在标定的两组实验里打开。
        var arm:String = AIEnvironment.isFireTrial(actor) ? actor._aiAudit.arm : "budget";
        useBudget = arm != "legacy" && arm != "respond";
        useResponse = arm == "respond" || arm == "full";
        _cautious = arm != "snapshot";
        clear();
    }

    public function clear():Void {
        frame = consumed = reported = lightAt = _hazardThrough = -1;
        watchZThrough = edgeFrame = -1;
        edgeDir = edgeZ = 0;
        _horizon = 0;
        reason = null;
        count = 0;
        ownerName = null;
    }

    // 上一轮完整、普通的单源预警已过完整预测窗。过旧的快照也不能作为缩短撤退的理由。
    public function afterVolley(data:UnitAIData, now:Number):Boolean {
        var u:MovieClip = data.self;
        var age:Number = now - frame;
        return frame >= 0 && _horizon > 0 && age > _horizon && age <= _horizon * 3
            && frame == data.btFrame && frame == u._btFrame && reason == null && rateBound == 0
            && count > 0 && count <= capacity && count == data.btCount && count == u._btCount
            && Math.abs(data.btDirX) == count && data.target === u._btShooter && ownerName === data.target._name
            && u.hp满血值 > 0 && u.hp > u.hp满血值 * 0.56 && u.hp >= data.hp
            && maxHit > 0 && maxHit <= u.hp满血值 * 0.02 && maxHit <= u.hp * 0.03;
    }

    private static function withinBudget(hp:Number, one:Number, total:Number):Boolean {
        return one <= hp * 0.012 && total <= hp * 0.035;
    }

    // count 为本帧已检查的预警数。超出预算后只读一次溢出标志。
    public function sample(actor:MovieClip, bullet:Object, source:MovieClip, eta:Number, stamp:Number,
                           unsafeKind:Boolean, horizon:Number, screened:Boolean):Void {
        if (frame != stamp || actor._btCount == 1) {
            if (frame > stamp) clear();
            var nextOwner:String = source == null ? null : source._name;
            // 快慢来袭可落在不同扫描，AI 也并非逐帧仲裁。危险证据与来源切换
            // 只在队列的一个预警窗口内阻止放宽，不把同一颗弹的跨帧估损相加。
            if (frame >= 0 && (reason != null || ownerName !== nextOwner)) {
                _hazardThrough = frame + _horizon;
            }
            _horizon = horizon > 0 ? horizon : 0;
            frame = stamp;
            count = 0;
            reason = null;
            ownerName = nextOwner;
            projected = nearCost = nearCovered = impact = maxHit = peakRaw = rateBound = 0;
            var defense:Number = actor.防御力;
            var taken:Number = actor.damageTakenMultiplier;
            if (taken == undefined) taken = 1;
            if (!(defense > 0) || !isFinite(defense) || !(taken > 0) || !isFinite(taken)) {
                reason = "defense";
            } else {
                // 不预支护盾、闪避、临时减伤或治疗。普通物理取波动上沿。
                _factor = 1.15 * Math.max(1, taken) * DamageResistanceHandler.defenseDamageRatio(defense);
            }
        }
        // 第一个溢出只记截断，不读该弹体。下一帧仍能看到这是不完整的一批。
        if (count >= capacity) { reason = "partial"; return; }
        count++;
        // 风险分类在首个危险项即可结束，纵深方向则必须同批完整一致。
        // 队列已按该弹体自身的 Z 范围筛过。异侧、缺读数或不同来源都不推荐移动。
        if (stamp <= watchZThrough) {
            var z:Number = bullet.Z轴坐标;
            var radius:Number = bullet.Z轴攻击范围;
            var dz:Number = actor.Z轴坐标 - z;
            var dir:Number = dz > 0 ? 1 : -1;
            if (count == 1) {
                edgeFrame = stamp;
                edgeDir = dir;
                edgeZ = dir * z + radius;
            }
            if (edgeDir != dir || source == null || source._name !== ownerName
                    || typeof z != "number" || typeof radius != "number"
                    || !(Math.abs(dz) >= 8 && Math.abs(dz) < radius && isFinite(radius))) edgeDir = 0;
            else edgeZ = Math.max(edgeZ, dir * z + radius);
        }
        if (reason != null) return;
        if (source == null || !ownerName || source._name !== ownerName || source._parent !== actor._parent
                || !(source.hp > 0) || typeof source.是否为敌人 != "boolean"
                || source.是否为敌人 === actor.是否为敌人) {
            reason = "source";
            return;
        }
        var power:Number = bullet.子弹威力;
        var rate:Number = bullet.击倒率;
        if (typeof power != "number" || !(power > 0) || !isFinite(power)
                || !(eta >= 0) || !isFinite(eta)) {
            reason = "unknown";
            return;
        }
        if (power > peakRaw) peakRaw = power;
        // ImpactHandler 将零 / 无效分母视为直接破韧。
        if (typeof rate != "number" || !(rate > 0) || !isFinite(rate)
                || (bullet.垂直击退速度 != null && bullet.垂直击退速度 != 0)) {
            reason = "control";
            return;
        }
        var kind:String = bullet.伤害类型;
        if (kind != undefined && kind != "" && kind != "物理") {
            reason = "attribute";
            return;
        }
        if (bullet.命中前伤害参数函数 != null || bullet.击中时触发函数 != null) {
            reason = "hook";
            return;
        }
        if (bullet.霰弹值 > 1 || bullet.chainGroup != null) {
            reason = "chain";
            return;
        }
        // BulletInitializer 会合并装备毒与角色淬毒，结算处理器最终读 nanoToxic。
        if (bullet.nanoToxic > 0 || bullet.毒 > 0 || bullet.淬毒 > 0) {
            reason = "poison";
            return;
        }
        if (unsafeKind || bullet.百分比伤害 > 0 || bullet.固伤 > 0 || bullet.hitBehavior != null
                || bullet.击溃 > 0 || bullet.斩杀 > 0 || bullet.血量上限击溃 > 0
                || bullet.lockShooterAttributes || bullet.__huofengFinalPower === true
                || bullet.critShieldDrainBonus > 0 || bullet.实际命中强制击杀 === true
                || bullet.__huofengDamageSnapshot != undefined) {
            reason = "special";
            return;
        }
        var estimate:Number = (power + Math.max(0, source.伤害加成 | 0)) * _factor;
        if (bullet.暴击 != null) {
            // 普通概率暴击按必定触发估损和冲击。未知或超过常规倍率、持盾、
            // 单发或同批越线仍用原危险分类，保留原有的紧急回切保护。
            var bound:Number = CritResolver.rateUpperBound(bullet.暴击);
            if (!(bound > 1 && bound <= 1.5 && estimate > 0
                    && withinBudget(actor.hp, estimate * bound, projected + estimate * bound))
                    || (actor.shield != null && (typeof actor.shield.isEmpty != "function"
                        || actor.shield.isEmpty() !== true))) {
                reason = "critical";
                return;
            }
            estimate *= bound;
            if (bound > rateBound) rateBound = bound;
        }
        if (!(estimate > 0) || !isFinite(estimate)) {
            reason = "unknown";
            return;
        }
        projected += estimate;
        // 6 帧含扫描年龄和一次反应间隔。前排仅抵扣部分近期风险，仍计全量伤害、失衡和数量。
        if (eta <= 6) {
            nearCost += estimate;
            if (screened) nearCovered += estimate;
        }
        impact += estimate * ImpactHandler.IMPACT_COEFFICIENT / rate;
        if (estimate > maxHit) maxHit = estimate;
    }

    // 此处不放宽退意。只允许对已复现的宽弹簇和暴击预警做一次同侧避让。
    public function escapeMargin(data:Object, now:Number, dir:Number):Number {
        var u:MovieClip = data.self;
        var age:Number = now - frame;
        if ((reason != "chain" && reason != "critical") || edgeDir != dir || dir == 0
                || edgeFrame != frame || frame != u._btFrame || frame != data.btFrame || !(age >= 0 && age <= 1)
                || count != data.btCount || count != u._btCount || count < 1 || count > capacity
                || Math.abs(data.btDirX) != count || data.target !== u._btShooter || data.target._name !== ownerName
                || !(data.btMinETA >= 0 && data.btMinETA - age <= 8)) return 0;
        return Math.max(0, edgeZ - dir * u.Z轴坐标);
    }

    // 错线可先于第一发。已经看到危险或当前有未核实的预警时，交还原生防御逻辑。
    public function allowsAngle(data:UnitAIData, now:Number):Boolean {
        if (now <= _hazardThrough || (reason != null && now <= frame + _horizon)) return false;
        if (data.btCount > 0 && now - data.btFrame <= 1) {
            return lightAt == now && data.btFrame == frame && data.self._btFrame == frame
                && data.target === data.self._btShooter;
        }
        return true;
    }

    // 拒绝原因按首次失败条件给出。近期失血只读真实 HP，不因同一预警反复出现而扩大。
    public function assess(data:Object, now:Number, target:MovieClip, loss:Number,
                           enc:Number, nearby:Number):String {
        var actor:MovieClip = data.self;
        if (count < 1 || frame != data.btFrame || frame != actor._btFrame
                || now < frame || now > frame + 1) return "stale";
        if (count != data.btCount || count != actor._btCount || count > capacity) {
            _hazardThrough = frame + _horizon;
            return "partial";
        }
        if (reason != null) return reason;
        if (target == null || target !== data.target || target !== actor._btShooter
                || target._name !== ownerName || target._parent !== actor._parent || !(target.hp > 0)
                || target.element || target.NPC || typeof target.是否为敌人 != "boolean"
                || target.是否为敌人 === actor.是否为敌人
                || Math.abs(data.btDirX) != count) return "other";
        // 硬直中还会被普通 MOVE 的移动钝感设置，并不等于 STAGGER。真正受控看状态和冲击力。
        if (actor.浮空 || actor.倒地 || actor.状态 == "击倒" || actor.状态 == "被击" || actor.状态 == "倒地"
                || data.standby || enc > 0.2 || nearby > 1) return "pinned";
        var hp:Number = data.hp;
        var full:Number = data.hpMax;
        if (!(full > 0 && hp > 0.56 * full && loss < 0.04)) return "health";
        // 两道独立上限，单发重击和低伤密集簇都不能因总 HP 较高而忽略。
        var light:Boolean = hp > 0.72 * full && withinBudget(hp, maxHit, projected);
        // 仅收紧普通连续射击新增的撤退压力。保留所有闪避和技能预警，暴击不进入扩展分支。
        if (!light && !(rateBound == 0 && count <= 10 && maxHit <= full * 0.02 && maxHit <= hp * 0.03
                && projected <= full * 0.14 && projected <= hp * 0.22
                && nearCost - nearCovered * 0.5 <= full * 0.045)) {
            _hazardThrough = frame + _horizon;
            return "damage";
        }
        var force:Number = actor.remainingImpactForce;
        var boundary:Number = Math.min(actor.impactStaggerBoundary, actor.韧性上限);
        if (!(force >= 0 && boundary > 0 && isFinite(boundary)
                && force + impact < boundary * 0.65)) {
            _hazardThrough = frame + _horizon;
            return "stagger";
        }
        if (_cautious && now <= _hazardThrough) return "recentHazard";
        return light ? "light" : "steady";
    }
}
