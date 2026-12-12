import org.flashNight.arki.item.drug.IDrugEffect;
import org.flashNight.arki.item.drug.DrugContext;
import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.naki.DataStructures.Dictionary;

/**
 * PurifyEffect - 净化效果词条
 *
 * 保护麻痹抗性，缩短或移除仍处于计时中的 debuff_ 状态，
 * 并衰减全局 `_root.地形伤害系数`（净化地图效果）。
 *
 * XML配置示例:
 * <effect type="purify" value="50" scaleWithAlchemy="true" />
 * <effect type="purify" value="15" target="group" />
 *
 * 参数说明:
 * - value: 净化强度值
 * - target: 作用范围（"self" 默认单体；"group" 作用于友军缓存中的自身及存活友军）
 * - scaleWithAlchemy: 是否应用炼金加成（默认 true）
 * - paralysisMultiplier: 麻痹值倍率（默认 -10），保留原值与倍率乘积中较低者
 * - applyTerrain: 是否衰减全局 _root.地形伤害系数（默认 true；群体施放仅生效一次）
 * - terrainDamageBase: 地形伤害系数渐近下限（默认 0.09）
 * - terrainDamageFactor: 地形伤害系数衰减半衰因子（默认 30）
 * - id: 可选效果标识；同一帧同 id 仅衰减一次地形伤害系数（防止循环调用重复触发）
 *
 * 计算公式:
 * - 地形伤害系数 = base + (当前系数 - base) * factor / (factor + 净化量)  [当前系数 > base 时]
 *
 * @author FlashNight
 * @version 2.1
 */
class org.flashNight.arki.item.drug.effects.PurifyEffect implements IDrugEffect {

    /** 同一帧同 ID 地形系数去重缓存（保护女仆白等循环调用者） */
    private static var _lastTerrainEffectId:String = null;
    private static var _lastTerrainFrameStamp:Number = -1;

    /**
     * 重置地形系数同帧去重状态（供单元测试使用）
     */
    public static function resetTerrainDedupForTest():Void {
        _lastTerrainEffectId = null;
        _lastTerrainFrameStamp = -1;
    }

    public function PurifyEffect() {
    }

    public function getType():String {
        return "purify";
    }

    public function execute(context:Object, effectData:Object):Boolean {
        var ctx:DrugContext = DrugContext(context);
        if (!ctx || !ctx.target) return false;

        var value:Number = Number(effectData.value);
        // XMLParser 会把 "true"/"false" 转成 Boolean，需要同时兼容两种情况。
        var scaleWithAlchemy:Boolean = (effectData.scaleWithAlchemy !== false && effectData.scaleWithAlchemy != "false");
        if (scaleWithAlchemy) {
            value = ctx.calcPurifyWithAlchemy(value);
        }
        if (isNaN(value) || !isFinite(value) || !(value > 0)) return true;

        // 1. 净化地图效果：衰减全局地形伤害系数（每次施放最多一次；有 id 时按帧去重）
        var terrainDamageBase:Number = Number(effectData.terrainDamageBase);
        if (isNaN(terrainDamageBase)) terrainDamageBase = 0.09;
        var terrainDamageFactor:Number = Number(effectData.terrainDamageFactor);
        if (isNaN(terrainDamageFactor) || !(terrainDamageFactor > 0)) terrainDamageFactor = 30;
        var applyTerrain:Boolean = (effectData.applyTerrain !== false && effectData.applyTerrain != "false");
        if (applyTerrain) {
            var shouldApplyTerrain:Boolean = true;
            if (effectData.id != null) {
                var effectIdStr:String = String(effectData.id);
                if (effectIdStr.length > 0) {
                    var frameStamp:Number = (_root.帧计时器 != null && !isNaN(Number(_root.帧计时器.当前帧数)))
                        ? Number(_root.帧计时器.当前帧数)
                        : getTimer();
                    if (_lastTerrainEffectId == effectIdStr && _lastTerrainFrameStamp == frameStamp) {
                        shouldApplyTerrain = false;
                    } else {
                        _lastTerrainEffectId = effectIdStr;
                        _lastTerrainFrameStamp = frameStamp;
                    }
                }
            }
            if (shouldApplyTerrain) {
                var curTerrain:Number = Number(_root.地形伤害系数);
                if (isNaN(curTerrain) || !(curTerrain > 0)) {
                    curTerrain = 1;
                }
                if (curTerrain > terrainDamageBase) {
                    _root.地形伤害系数 = terrainDamageBase +
                        (curTerrain - terrainDamageBase) * terrainDamageFactor / (terrainDamageFactor + value);
                }
            }
        }

        var paralysisMultiplier:Number = Number(effectData.paralysisMultiplier);
        if (isNaN(paralysisMultiplier) || !isFinite(paralysisMultiplier)) paralysisMultiplier = -10;
        var paralysisFloor:Number = paralysisMultiplier * value;
        var hasParalysisFloor:Boolean = !isNaN(paralysisFloor) && isFinite(paralysisFloor);

        var caster:Object = ctx.target;
        var isGroup:Boolean = (effectData.target == "group");
        var snapshot:Array;
        var casterUid:Number;
        var memberUids:Array;
        if (isGroup) {
            if (typeof caster == "movieclip") {
                if (caster._parent == undefined || caster._deInitialized === true) return true;
                casterUid = Dictionary.getStaticUID(caster);
            }
            var allies:Array = TargetCacheManager.getCachedAlly(caster, 5);
            if (!allies || allies.length == 0) return true;
            snapshot = allies.slice();

            // AVM1 的旧 MovieClip 引用可能指向同路径的新单位，施放前一并捕获实例身份。
            memberUids = [];
            for (var j:Number = 0; j < snapshot.length; j++) {
                var member:Object = snapshot[j];
                if (typeof member == "movieclip" && member._parent != undefined) {
                    memberUids[j] = Dictionary.getStaticUID(member);
                }
            }
        } else {
            snapshot = [caster];
        }

        for (var i:Number = 0; i < snapshot.length; i++) {
            var unit:Object = snapshot[i];
            if (!unit) continue;
            if (isGroup) {
                if (casterUid !== undefined && (caster._parent == undefined ||
                    caster._deInitialized === true || caster.__dictUID !== casterUid)) break;
                if (!(unit.hp > 0) || unit._deInitialized === true) continue;
                if (typeof unit == "movieclip" && (unit._parent == undefined ||
                    memberUids[i] === undefined ||
                    unit.__dictUID !== memberUids[i])) continue;
                if (unit !== caster && !FactionManager.areUnitsAllies(caster, unit)) continue;
            }

            if (hasParalysisFloor) {
                var curParalysis:Number = Number(unit.麻痹值);
                if (unit.麻痹值 == undefined || unit.麻痹值 == null || isNaN(curParalysis) || curParalysis > paralysisFloor) {
                    unit.麻痹值 = paralysisFloor;
                }
            }

            var buffManager:BuffManager = unit.buffManager;
            if (buffManager) {
                var purifyResult:Object = buffManager.purifyDebuffs(value);
                if (purifyResult && purifyResult.removed > 0) {
                    buffManager.update(0);
                }
            }
        }

        return true;
    }
}
