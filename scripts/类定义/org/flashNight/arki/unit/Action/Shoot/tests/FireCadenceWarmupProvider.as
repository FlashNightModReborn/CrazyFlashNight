/**
 * 隔离的装备层参考样板，不安装到任何正式武器。
 * baseMs 已含装备/配件基础修正；这里只按暖机加速，枪械师等上层修正仍由 ShootCore 组合。
 * heat 使用 0..60 有界整数：time 模式每有效射击帧 +1；shots 模式首发后每次成功 +12。
 * 停火由装备生命周期显式 stopAt(gameFrame)，随后每有效帧 -1，惰性求值。
 * 不读墙钟、不自建 tick、不创建计时器、不改共享模板/持久物品/人物基础属性。
 */
class org.flashNight.arki.unit.Action.Shoot.tests.FireCadenceWarmupProvider {
    public var heat:Number = 0;
    public var lastFrame:Number = -1;
    public var lastCount:Number = 0;
    public var stoppedAt:Number = -1;
    public var lastIntervalMs:Number = 0;
    public var retired:Boolean = false;

    private var lane:Object;
    private var laneKey:String;
    private var weapon:Object;
    private var slot:String;
    private var mode:String;

    public function FireCadenceWarmupProvider(cadenceOwner:Object, equippedWeapon:Object,
            slotName:String, progressMode:String) {
        lane = cadenceOwner;
        laneKey = "_fireCadence_" + cadenceOwner.params.taskName;
        weapon = equippedWeapon;
        slot = slotName;
        mode = progressMode;
    }

    private function valid(core:Object, weaponType:String, gameFrame:Number, count:Number):Boolean {
        return !retired && (mode == "time" || mode == "shots")
            && core[laneKey] === lane && lane.clock === _root.server
            && lane.provider === this && lane.providerWeapon === weapon
            && weaponType == slot && core[slot] === weapon
            && typeof gameFrame == "number" && (gameFrame-gameFrame) == 0
            && gameFrame >= 0 && gameFrame == Math.floor(gameFrame) && gameFrame >= lastFrame
            && typeof count == "number" && (count-count) == 0
            && count > lastCount && count == Math.floor(count);
    }

    /** Pure bounded integer projection. No candidate or progress is persisted here. */
    private function heatAt(gameFrame:Number, count:Number):Number {
        if (lastFrame < 0) return 0;
        var value:Number = heat;
        if (mode == "time") {
            var end:Number = stoppedAt >= 0 && stoppedAt < gameFrame ? stoppedAt : gameFrame;
            var activeFrames:Number = end - lastFrame;
            value = activeFrames >= 60 ? 60 : Math.min(60, value + activeFrames);
        }
        if (stoppedAt >= 0 && gameFrame > stoppedAt) {
            var idleFrames:Number = gameFrame - stoppedAt;
            value = idleFrames >= 60 ? 0 : Math.max(0, value - idleFrames);
        }
        if (mode == "shots") {
            var successes:Number = count - lastCount;
            value = successes >= 5 ? 60 : Math.min(60, value + successes * 12);
        }
        return value;
    }

    /** base=200ms produces 300*(1+heat/60) RPM, capped at600RPM. */
    public function evaluate(core:Object, weaponType:String, baseMs:Number,
            gameFrame:Number, nextSuccessfulCount:Number):Number {
        if (!valid(core, weaponType, gameFrame, nextSuccessfulCount)
                || typeof baseMs != "number" || (baseMs-baseMs) != 0 || !(baseMs > 0)) return Number.NaN;
        return baseMs * 60 / (60 + heatAt(gameFrame, nextSuccessfulCount));
    }

    /** Called only after actual projectile dispatch; repeat/failure calls cannot advance count. */
    public function committed(core:Object, weaponType:String, gameFrame:Number,
            count:Number, intervalMs:Number):Void {
        if (!valid(core, weaponType, gameFrame, count)) return;
        heat = heatAt(gameFrame, count);
        lastFrame = gameFrame;
        lastCount = count;
        lastIntervalMs = intervalMs;
        // A synchronous stop inside the same shot remains a stop; a later accepted resume activates it.
        if (stoppedAt != gameFrame) stoppedAt = -1;
    }

    /** Equipment release/reload/action-denied hooks call this once; repeated stop cannot postpone decay. */
    public function stopAt(gameFrame:Number):Boolean {
        if (retired || lastFrame < 0 || typeof gameFrame != "number" || (gameFrame-gameFrame) != 0
                || gameFrame < lastFrame || gameFrame != Math.floor(gameFrame)) return false;
        if (stoppedAt < 0) stoppedAt = gameFrame;
        return true;
    }

    /** Unequip/form retirement is explicit; ShootCore still owns the remaining positive cooldown. */
    public function retire():Void { retired = true; }
}
