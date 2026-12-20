/** 成长的纯计算与策略读取；不保存、不投影、不持有第二份 XP 或成长意图。 */
class org.flashNight.arki.unit.PlayerGrowthRules {
    public static function whole(value:Number):Boolean {
        return isFinite(value) && value > -1 && value == Math.floor(value) && value < 9007199254740992;
    }
    public static function specialMode():Boolean {
        var run:Object = _root._saveExt.bookRun;
        return (typeof _root.isChallengeMode == "function" && _root.isChallengeMode())
            || (run != null && run.slot === String(_root.savePath));
    }
    public static function isDeferred():Boolean {
        if (_root.levelUpPolicy !== "transition" || specialMode()) return false;
        var world:Object=_root.gameworld;
        var gate:Object=world.__playerSceneGate;
        // 返回基地获准后 clearStage 会先撤下 battle flag；旧世界到淡出清场才退出。
        // 其间迟到领奖仍不得重建旧体。身份只读，不借 StageManager 的已清理状态判定。
        return _root.当前为战斗地图 === true || (gate != null && gate.stage > -1
            && gate.world === world.__stageReturnWorldIdentity && gate.slot === String(_root.savePath));
    }
    public static function currentLimit():Number {
        var limit:Number = Number(_root.等级限制);
        var modeLimit:Number = org.flashNight.arki.scene.BookRunService.playerLevelLimit();
        if (modeLimit > 0 && modeLimit < limit) limit = modeLimit;
        return limit;
    }
    /** 以已提交等级为下界：高等级/零 XP 的合法临时初装不会被降级。 */
    public static function reachableLevel(level:Number, experience:Number, limit:Number):Number {
        if (!whole(level) || !(level > 0) || !whole(experience) || !whole(limit) || !(limit > 0)) return NaN;
        if (level < limit && typeof _root.根据等级得升级所需经验 != "function") return NaN;
        while (level < limit) {
            var threshold:Number = Number(_root.根据等级得升级所需经验(level));
            if (!whole(threshold) || !(threshold > 0)) return NaN;
            if (experience < threshold) break;
            level++;
        }
        return level;
    }
    /** 仅延迟策略的击杀收益使用可达等级；默认即时的公式与首次结算顺序不变。 */
    public static function experienceLevel():Number {
        var level:Number = Number(_root.等级);
        return isDeferred() ? reachableLevel(level, Number(_root.经验值), currentLimit()) : level;
    }
    public static function plan(experience:Number, forceImmediate:Boolean):Object {
        var before:Number = Number(_root.等级);
        var limit:Number = currentLimit();
        var level:Number = reachableLevel(before, experience, limit);
        if (!whole(level)) return null;
        if (!forceImmediate && isDeferred()) level = before;
        var points:Number = 0;
        for (var next:Number = before + 1; next < level + 1; next++) {
            var step:Number = Number(_root.根据等级计算获得技能点(next));
            if (!whole(step) || !whole(points + step)) return null;
            points += step;
        }
        return {level:level, skillPoints:points, changed:level > before};
    }
}
