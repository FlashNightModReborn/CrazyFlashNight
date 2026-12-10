/**
 * 每通道复用的分数帧算子；不拥有时钟、任务、物品或射击许可。
 *
 * 30 FPS 下每帧 1,000,000 个整数单位（1 单位 = 1/30000 ms）。
 * 输入先向上量化；remainder 是已安排帧相对理想期限的迟延量，始终 < 一帧。
 * prepare 只产生候选，成功射击才 commit；失败 discard 不消费相位。
 * 期限/点按最小间隔/身份由 ShootCore 的既有通道生命周期持有。
 */
class org.flashNight.arki.unit.Action.Shoot.FireCadenceState {
    public static var FRAME_UNITS:Number = 1000000;
    public static var MAX_DELAY_FRAMES:Number = 60000;

    public var remainder:Number = 0;
    public var plannedFrames:Number = 0;
    public var intervalMs:Number = 0;

    public var candidateValid:Boolean = false;
    public var candidateFrames:Number = 0;
    public var candidateRemainder:Number = 0;
    public var candidateIntervalMs:Number = 0;
    public var candidateUnits:Number = 0;

    public function FireCadenceState() {}

    /**
     * preservePhase 仅在连续、未阻断的同一合法射击链为 true。
     * 非有限、非正、超过 60000 帧的输入拒绝；不钳成更快的周期。
     */
    public function prepare(value:Number, preservePhase:Boolean):Boolean {
        candidateValid = false;
        if (typeof value != "number" || (value - value) != 0 || !(value > 0)) return false;
        var scaled:Number = value * 30000;
        if (scaled > 60000000000) return false;
        // 普通枪械走 Int32 快路径；慢周期仍在精确整数范围内。
        var whole:Number = scaled < 2147483648 ? (scaled >> 0) : Math.floor(scaled);
        var units:Number = whole + (scaled > whole ? 1 : 0);
        candidateIntervalMs = value;
        candidateUnits = units;
        if (units < 1000000) {
            // 同通道每帧至多一次；超帧频不积累补射债务。
            candidateFrames = 1;
            candidateRemainder = 0;
        } else {
            var lag:Number = preservePhase ? remainder : 0;
            var pending:Number = units - lag;
            var ratio:Number = pending / 1000000;
            var frames:Number = ratio >> 0;
            if (ratio > frames) frames++;
            candidateFrames = frames;
            candidateRemainder = lag + frames * 1000000 - units;
        }
        candidateValid = true;
        return true;
    }

    public function commit():Void {
        if (!candidateValid) return;
        remainder = candidateRemainder;
        plannedFrames = candidateFrames;
        intervalMs = candidateIntervalMs;
        candidateValid = false;
    }

    public function discard():Void {
        candidateValid = false;
    }

    /** 只退休相位，不清理任何仍有效的正冷却期限。 */
    public function resetPhase():Void {
        remainder = 0;
        candidateValid = false;
    }
}
