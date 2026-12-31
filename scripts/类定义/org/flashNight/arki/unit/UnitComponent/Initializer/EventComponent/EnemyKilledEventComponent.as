import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.UnitUtil;
import org.flashNight.gesh.object.ObjectUtil;

/**
 * 主角阵营击杀统计事件组件
 * 负责在主角阵营单位上订阅 enemyKilled 事件，并更新全局击杀统计。
 *
 * @class EnemyKilledEventComponent
 * @package org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent
 */
class org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.EnemyKilledEventComponent {

    /**
     * 初始化当前单位的击杀统计事件监听
     * @param target {MovieClip} 单位 MovieClip（可能是玩家、佣兵或敌人）
     */
    public static function initialize(target:MovieClip):Void {
        var dispatcher:EventDispatcher = target.dispatcher;
        if (!dispatcher) return;

        // 阵营在加载后仍可能变化；在回调时核对当前主角阵营。
        // 静态方法不能访问 this；闭包显式传入订阅所属的射手。
        var callback:Function = function(hitTarget:MovieClip, bullet:MovieClip):Void {
            EnemyKilledEventComponent.onEnemyKilled(target, hitTarget, bullet);
        };
        dispatcher.subscribe("enemyKilled", callback, target);
    }

    /**
     * enemyKilled 事件回调
     * @param shooter {MovieClip} 本次击杀的射手
     * @param hitTarget {MovieClip} 被击杀的单位
     * @param bullet {MovieClip} 造成击杀的子弹/攻击体
     */
    public static function onEnemyKilled(shooter:MovieClip, hitTarget:MovieClip, bullet:MovieClip):Void {
        if (hitTarget.__armorBreakActive === true) return;

        // 判断被击杀目标的阵营，只统计敌对目标
        var targetFaction:String = FactionManager.getFactionFromUnit(hitTarget);
        if (targetFaction == FactionManager.FACTION_PLAYER) return;
        // 订阅建立后阵营仍可能变化；只认本次击杀时的主角阵营。
        if (FactionManager.getFactionFromUnit(shooter) != FactionManager.FACTION_PLAYER) return;
        if (!org.flashNight.arki.unit.UnitBattleRecord.claimPlayerKill(hitTarget)) return;

        // 计算兵种标识（使用 UnitUtil 中的通用方法）
        var typeKey:String = UnitUtil.getUnitTypeKey(hitTarget);

        // 更新总击杀数
        _root.killStats.total = Number(_root.killStats.total) + 1;

        // 更新按兵种统计
        var map:Object = _root.killStats.byType;
        if (map[typeKey] == undefined) {
            map[typeKey] = 1;
        } else {
            map[typeKey] = Number(map[typeKey]) + 1;
        }

        // 标记存档数据已变更
        org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);

        // loot feed 击杀播报（P2）：与 killStats 共用 enemyKilled 事件链收口，
        // 语义为"我方（主角/佣兵）击杀"；同一发射点供后续关卡结算击杀展示复用
        _root.发布击杀播报(hitTarget);

        // _root.服务器.发布服务器消息("[KillStats] ", typeKey ,ObjectUtil.stringify(_root.killStats) );
    }
}