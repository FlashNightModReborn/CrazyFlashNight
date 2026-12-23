import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheProvider;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;

/**
 * AIEnvironment — AI系统访问全局状态的唯一入口
 *
 * 所有 AI 文件通过此静态门面访问 _root / Stage / getTimer 等全局资源，
 * 便于 mock 替换和服务器迁移。全部 static 方法，不持有单位引用。
 */
class org.flashNight.arki.unit.UnitAI.core.AIEnvironment {

    // ═══════ 帧 / 时间 ═══════

    public static function getFrame():Number {
        return _root.帧计时器.当前帧数;
    }

    // 导航的等待、授权及存活时长只消耗有效游戏帧；getFrame 仍保留现役战斗时钟合同。
    public static function getGameFrame():Number {
        return _root.server.gameFrame;
    }

    public static function getTimerMs():Number {
        return getTimer();
    }

    // ═══════ 地图边界 ═══════

    public static function getXmin():Number {
        return (_root.Xmin != undefined) ? _root.Xmin : 0;
    }

    public static function getXmax():Number {
        return (_root.Xmax != undefined) ? _root.Xmax : Stage.width;
    }

    public static function getYmin():Number {
        return (_root.Ymin != undefined) ? _root.Ymin : 0;
    }

    public static function getYmax():Number {
        return (_root.Ymax != undefined) ? _root.Ymax : Stage.height;
    }

    // ═══════ 控制标志 ═══════

    public static function isPaused():Boolean {
        return _root.暂停 === true || _root.gameworld.__stageIntroExecutionHeld === true
            || _root.gameworld.__combatAdmitted === false;
    }

    public static function isFullAuto():Boolean {
        return _root.控制目标全自动 == true;
    }

    // 玩家指令只送到友方。敌对人形有自己的目标和命令，不能被玩家的集火标记关掉走位。
    public static function syncPlayerCommand(actor:MovieClip):Void {
        if (actor != null && actor.是否为敌人 === false) actor.命令 = _root.命令;
    }

    public static function getFocusTarget(actor:MovieClip):String {
        return actor != null && actor.是否为敌人 === false ? _root.集中攻击目标 : "无";
    }

    public static function isBloodyMode():Boolean {
        return _root.血腥开关 != false;
    }

    // ═══════ 调试 ═══════

    /** 全局调试标志（UnitAIData.stuckProbe / MecenaryBehavior 使用） */
    public static function isGlobalDebug():Boolean {
        return _root.调试模式 == true;
    }

    /** AI专用调试标志（WeaponEvaluator / MovementResolver / RetreatMovementStrategy 使用） */
    public static function isAIDebug():Boolean {
        return _root.AI调试模式 == true;
    }

    /** DecisionTrace 日志级别 (0=OFF / 1=BRIEF / 2=TOP3 / 3=FULL) */
    public static function getAILogLevel():Number {
        var lv:Number = _root.AI日志级别;
        return (isNaN(lv) || lv < 0) ? 0 : lv;
    }

    /** 服务器日志通道 */
    public static function log(msg:String):Void {
        _root.服务器.发布服务器消息(msg);
    }

    /** 游戏内消息广播（带发送者） */
    public static function logBroadcast(sender:MovieClip, msg:String):Void {
        _root.发布消息(sender, msg);
    }

    /** 游戏内 toast 消息（无发送者，单参数） */
    public static function toast(msg:String):Void {
        _root.发布消息(msg);
    }

    // ═══════ 服务调用 ═══════

    public static function routeSkill(self:MovieClip, skillName:String):Void {
        _root.技能路由.技能标签跳转_旧(self, skillName);
    }

    public static function getPreBuffMarks():Object {
        return _root.技能函数.预战buff标记;
    }

    public static function useHealPack(unitName:String):Void {
        _root.佣兵使用血包(unitName);
    }

    public static function generatePersonality(seed:Number):Object {
        return _root.生成随机人格(seed);
    }

    public static function computeAIParams(personality:Object):Void {
        _root.计算AI参数(personality);
    }

    // ═══════ 世界查询 ═══════

    public static function resolveUnit(name:String):MovieClip {
        return _root.gameworld[name];
    }

    public static function getGameworld():MovieClip {
        return _root.gameworld;
    }

    public static function getCollisionLayer():MovieClip {
        return _root.collisionLayer;
    }

    public static function getPickupManager():Object {
        return _root.pickupItemManager;
    }

    public static function isAreaSafe():Boolean {
        return _root.gameworld.允许通行 == true;
    }

    /** 背包空位查询（EnemyBehavior 拾取用） */
    public static function getFirstBagVacancy():Number {
        return _root.物品栏.背包.getFirstVacancy();
    }
    // 控制权每次重新检查，不从“是否为佣兵”推导。专用逻辑、剧情 NPC、主控和接管单位均不准入。
    // 主角模板由 ShootCore 维护三条射击通道。兼容自行维护射击标志的其他单位。
    public static function isShooting(actor:Object):Boolean {
        return actor.射击中 == true || ShootCore.isAnyShooting(actor);
    }

    public static function controlsHumanoid(actor:MovieClip):Boolean {
        return actor.unitAI.type == "Hero" && actor.操控编号 == -1 && actor._name != _root.控制目标
            && actor._parent === _root.gameworld && actor.hp > 0 && !actor.element && !actor.NPC
            && typeof actor.是否为敌人 == "boolean" && !isPaused();
    }

    public static function mayAssessFire(actor:MovieClip):Boolean {
        return controlsHumanoid(actor);
    }

    public static function isFireTrial(actor:MovieClip):Boolean {
        if (actor._arenaCalibrationUnit !== true || actor._aiAudit == null) return false;
        var w:MovieClip = _root.gameworld;
        return actor._parent === w && w._arenaCalibrationStage === true
            && w._arenaRound.open === true && actor._arenaRound === w._arenaRound;
    }

    // 历史佣兵策略的原有范围。通用人形预警使用 mayAssessFire，不扩大指令/协同/存档权限。
    public static function isAutonomousMercenary(actor:MovieClip):Boolean {
        return (actor.是否为佣兵 === true || actor.__mercArenaOpponent === true)
            && actor.操控编号 == -1 && actor._name != _root.控制目标;
    }
    // 类型描述动作，功能描述计分合同。小跳/闪现是躲避动作，但功能是高频/长距位移。
    public static function isEvasion(skill:Object):Boolean {
        return skill != null && (skill.类型 == "躲避" || skill.功能 == "躲避");
    }

    public static function isReflexSkill(skill:Object):Boolean {
        return skill != null && skill.功能 == "躲避";
    }

    // 仅供自主佣兵的五个附加探针。按相同缓存键(left)二分，按实际脚点筛选；
    // 非全场人数/最近敌 API，不可用于单敌断言。超密集时只看两侧合计 4*limit 个槽，
    // 不宣称在巨宽碰撞体或异线堆叠中能精确取到最近 K 个。结果只在本次调用消费。
    public static function localOpponents(actor:MovieClip, limit:Number, radius:Number,
                                          depth:Number, side:Number, dashTarget:MovieClip):Array {
        var result:Array = [];
        if (actor == null || limit <= 0) return result;
        var cache:Object = TargetCacheProvider.getCache("敌人", actor, 1);
        if (cache == null || cache.data == null || typeof actor.是否为敌人 != "boolean") return result;
        var units:Array = cache.data;
        var keys:Array = cache.leftValues;
        var size:Number = units.length;
        if (size == 0 || keys == null || keys.length != size) return result;
        var x:Number = actor._x;
        var z:Number = isNaN(actor.Z轴坐标) ? actor._y : actor.Z轴坐标;
        if ((x - x) != 0 || (z - z) != 0 || (radius - radius) != 0) return result;
        var pivot:Number = actor.aabbCollider == null ? x : actor.aabbCollider.left;
        if ((pivot - pivot) != 0) pivot = x;
        var lo:Number = 0;
        var hi:Number = size;
        while (lo < hi) {
            var mid:Number = (lo + hi) >> 1;
            if (keys[mid] < pivot) lo = mid + 1;
            else hi = mid;
        }
        var left:Number = lo - 1;
        var right:Number = lo;
        var budget:Number = limit * 4;
        var team:Boolean = actor.是否为敌人;
        var parent:Object = actor._parent;
        while (budget-- > 0 && result.length < limit && (left >= 0 || right < size)) {
            var fromLeft:Boolean = right == size || (left >= 0 && pivot - keys[left] < keys[right] - pivot);
            var u:MovieClip = fromLeft ? units[left--] : units[right++];
            if (u == null || !(u.hp > 0) || u._parent !== parent || u.element || u.NPC
                    || typeof u.是否为敌人 != "boolean" || u.是否为敌人 === team) continue;
            var dx:Number = u._x - x;
            var dz:Number = (isNaN(u.Z轴坐标) ? u._y : u.Z轴坐标) - z;
            if ((dx - dx) != 0 || (dz - dz) != 0 || dx * side < 0
                    || dx > radius || dx < -radius || dz > depth || dz < -depth) continue;
            // 突进保护先验资格再占名额。密集的近身弱敌不能挤掉第 13 个强敌。
            if (dashTarget != null) {
                if (u === dashTarget || !(u.hp满血值 >= actor.hp满血值 * 1.6)
                        || Math.abs(dx) < 115 || Math.abs(dx) >= 630 || Math.abs(dz) >= 54
                        || isNaN(u.Z轴坐标)) continue;
                result.push(u);
                break;
            }
            result.push(u);
        }
        return result;
    }

    // 走位与预警是两个独立的对照维度。纯预警试验不混入接近路线。
    // live 复用普通战斗的姿态和自主控制条件，标定专用的其他走法不能由关卡参数开启。
    public static function approachPolicy(actor:MovieClip):String {
        var m:Object = null;
        if (actor._aiTrial != null) {
            if (!isFireTrial(actor)) return null;
            m = actor._aiAudit.motion;
            if (m == null || m.stage != "lane") return null;
            if (m.policy != "live" && m.policy != "solo") return m.policy;
        }
        var mode:String = actor.攻击模式;
        if ((mode == "空手" || mode == "兵器") && controlsHumanoid(actor)) {
            return m != null && m.policy == "solo" ? "solo" : "live";
        }
        return null;
    }

    // 期望站位仅作独立试验。正式关卡默认关闭，切换不影响开火范围。
    public static function preferredSpacingEnabled(actor:MovieClip):Boolean {
        // 显式标定以清单为准，项目调试开关不能污染对照组。
        return isFireTrial(actor) ? actor._aiAudit.arm == "spacing" : _root.mercPreferredSpacing === true;
    }

    // 这里只检查可由普通技能路由执行的主动技能。选招后仍由原有角色脚本结算。
    public static function canOfferSkill(actor:MovieClip, sk:Object):Boolean {
        if (sk == null || sk._type != null || sk.空中限定 === true || sk.被动 != null
                || (sk.贴地限定 === true && actor.浮空 === true)) return false;
        if (sk.消耗 > 0 && !(actor.mp >= sk.消耗)) return false;
        if (sk.技能名 == "能量盾") return actor.shield != null && actor.shield.getShieldCount() == 0;
        if (sk.技能名 == "新能量盾") return !!actor.魔法抗性 && actor.buffManager != null
            && actor.shield != null && actor.shield.getShieldCount() == 0
            && actor.buffManager.getBuffById("技能_新能量盾抗性") == null;
        if (sk.技能名 == "兴奋剂") return actor.hp > 10 && actor.buffManager != null;
        return true;
    }
}
