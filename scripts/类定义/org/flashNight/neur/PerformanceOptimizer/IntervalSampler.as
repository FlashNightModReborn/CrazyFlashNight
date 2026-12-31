/**
 * IntervalSampler - 变周期采样器（区间平均帧率测量）
 *
 * 采样周期 N_k = frameRate × (1 + performanceLevel)
 *   • 性能等级0: N = 30帧 ≈ 1秒
 *   • 性能等级1: N = 60帧 ≈ 2秒
 *
 * 测量公式: ȳ_k = N_k / Δt_k × 1000
 *
 * 职责边界：只负责采样窗口计数、区间平均 FPS 计算、窗口重置。
 * 决策逻辑已迁移到 C# PerfDecisionEngine。
 */
class org.flashNight.neur.PerformanceOptimizer.IntervalSampler {

    private var _frameRate:Number;
    /** 距下次测量剩余帧数（public 允许 evaluate() 内联）*/
    public var _framesLeft:Number;
    private var _frameStartTime:Number;
    private var _previousTime:Number;
    public var sampleFrames:Number;
    public var sampleDurationMs:Number;
    public var longFrames:Number;
    public var maxFrameMs:Number;

    // v3 6-stamp telescoping frame breakdown state (pre-allocated scalars)
    private var _hasPrevT3:Boolean;
    private var _hasPrevFrameEnd:Boolean;
    private var _prevT3:Number;
    private var _prevT4:Number;
    private var _prevT5:Number;
    private var _hasValidWorstBreakdown:Boolean;
    public var worstTaskMs:Number;
    public var worstUnitsNavMs:Number;
    public var worstSceneWaveMs:Number;
    public var worstBetweenMs:Number;
    public var worstFxFlushMs:Number;
    public var worstRenderIdleMs:Number;

    public function IntervalSampler(frameRate:Number) {
        this._frameRate = (isNaN(frameRate) || frameRate <= 0) ? 30 : frameRate;
        this._framesLeft = this._frameRate;
        this._frameStartTime = getTimer();
        this.resetInterval(this._frameStartTime, 0, false);
    }

    /** 500ms 实际时间窗口；每帧只累加，低帧率不会再等待固定60帧。 */
    public function observe(currentTime:Number):Boolean {
        var dt:Number = currentTime - this._previousTime;
        this._previousTime = currentTime;
        this._hasPrevT3 = false;
        this._hasPrevFrameEnd = false;
        this._hasValidWorstBreakdown = false;
        if (dt < 0) { this.resetInterval(currentTime, 0, false); return false; }
        this.sampleFrames++;
        this.sampleDurationMs = currentTime - this._frameStartTime;
        if (dt > 100) this.longFrames++;
        if (dt > this.maxFrameMs) this.maxFrameMs = dt;
        return this.sampleDurationMs >= 500;
    }

    /**
     * 记录本帧 frameEnd 的 t4/t5 毫秒戳，供下一帧 observeWithStamps 形成严格伸缩划分。
     */
    public function recordFrameEndStamps(t4:Number, t5:Number):Void {
        if ((t4 - t4) != 0 || (t5 - t5) != 0
                || t4 < 0 || t5 < t4
                || t4 != Math.floor(t4) || t5 != Math.floor(t5)) {
            this._hasPrevFrameEnd = false;
            return;
        }
        if (!this._hasPrevT3 || t4 < this._prevT3) {
            this._hasPrevFrameEnd = false;
            return;
        }
        this._prevT4 = t4;
        this._prevT5 = t5;
        this._hasPrevFrameEnd = true;
    }

    /**
     * v3 帧采样：以 t3 为帧锚点计算 dt，并在 6 戳单调连续时锁存最慢帧的精确 6 桶拆解。
     */
    public function observeWithStamps(t0:Number, t1:Number, t2:Number, t3:Number):Boolean {
        if ((t3 - t3) != 0) {
            this._hasPrevT3 = false;
            this._hasPrevFrameEnd = false;
            this._hasValidWorstBreakdown = false;
            return false;
        }
        var prevTime:Number = this._previousTime;
        var dt:Number = t3 - prevTime;
        if (t3 < 0 || dt < 0) {
            this.resetInterval(t3 < 0 ? 0 : t3, 0, false);
            return false;
        }

        var partitionValid:Boolean = this._hasPrevFrameEnd
            && this._hasPrevT3
            && this._prevT3 === prevTime
            && (t0 - t0) == 0 && (t1 - t1) == 0 && (t2 - t2) == 0
            && this._prevT4 >= this._prevT3
            && this._prevT5 >= this._prevT4
            && t0 >= this._prevT5
            && t1 >= t0
            && t2 >= t1
            && t3 >= t2
            && this._prevT3 == Math.floor(this._prevT3)
            && this._prevT4 == Math.floor(this._prevT4)
            && this._prevT5 == Math.floor(this._prevT5)
            && t0 == Math.floor(t0)
            && t1 == Math.floor(t1)
            && t2 == Math.floor(t2)
            && t3 == Math.floor(t3);

        this._previousTime = t3;
        this.sampleFrames++;
        this.sampleDurationMs = t3 - this._frameStartTime;
        if (dt > 100) this.longFrames++;
        if (dt > this.maxFrameMs) {
            this.maxFrameMs = dt;
            if (partitionValid) {
                var bBetween:Number = this._prevT4 - this._prevT3;
                var bFxFlush:Number = this._prevT5 - this._prevT4;
                var bRenderIdle:Number = t0 - this._prevT5;
                var bTask:Number = t1 - t0;
                var bUnitsNav:Number = t2 - t1;
                var bSceneWave:Number = t3 - t2;
                if (bBetween >= 0 && bFxFlush >= 0 && bRenderIdle >= 0
                        && bTask >= 0 && bUnitsNav >= 0 && bSceneWave >= 0
                        && (bTask + bUnitsNav + bSceneWave + bBetween + bFxFlush + bRenderIdle) === dt) {
                    this.worstBetweenMs = bBetween;
                    this.worstFxFlushMs = bFxFlush;
                    this.worstRenderIdleMs = bRenderIdle;
                    this.worstTaskMs = bTask;
                    this.worstUnitsNavMs = bUnitsNav;
                    this.worstSceneWaveMs = bSceneWave;
                    this._hasValidWorstBreakdown = true;
                } else {
                    this.clearWorstBreakdown();
                }
            } else {
                this.clearWorstBreakdown();
            }
        }

        this._prevT3 = t3;
        this._hasPrevT3 = (t3 == Math.floor(t3));
        this._hasPrevFrameEnd = false;
        return this.sampleDurationMs >= 500;
    }

    private function clearWorstBreakdown():Void {
        this._hasValidWorstBreakdown = false;
        this.worstTaskMs = 0;
        this.worstUnitsNavMs = 0;
        this.worstSceneWaveMs = 0;
        this.worstBetweenMs = 0;
        this.worstFxFlushMs = 0;
        this.worstRenderIdleMs = 0;
    }

    public function invalidateFrameChain():Void {
        this._hasPrevT3 = false;
        this._hasPrevFrameEnd = false;
        this._prevT3 = -1;
        this._prevT4 = 0;
        this._prevT5 = 0;
    }

    public function hasValidWorstBreakdown():Boolean {
        return this._hasValidWorstBreakdown === true;
    }

    /**
     * 每帧调用，递减倒计时。
     * @return Boolean 到达采样点时返回 true
     */
    public function tick():Boolean {
        return (--this._framesLeft === 0);
    }

    /**
     * 区间平均 FPS
     */
    public function measure(currentTime:Number, level:Number):Number {
        var fr:Number = this._frameRate;
        var dt:Number = currentTime - this._frameStartTime;
        if (dt <= 0) return fr;
        return ((fr * (1 + level) * 10000 / dt + 0.5) >> 0) / 10;
    }

    /**
     * Δt（秒）
     */
    public function getDeltaTimeSec(currentTime:Number):Number {
        return (currentTime - this._frameStartTime) / 1000;
    }

    /**
     * 重置采样窗口。
     * 仅 500ms 常规窗口滚动传 preserveFrameChain=true 以衔接当帧 frameEnd；
     * 任何 epoch/切场/目标变更/时钟回退重置必须传 false（或省略）。
     */
    public function resetInterval(currentTime:Number, level:Number, preserveFrameChain:Boolean):Void {
        this._frameStartTime = currentTime;
        this._framesLeft = this._frameRate * (1 + level);
        this._previousTime = currentTime;
        this.sampleFrames = 0;
        this.sampleDurationMs = 0;
        this.longFrames = 0;
        this.maxFrameMs = 0;
        this.clearWorstBreakdown();
        if (preserveFrameChain === true) {
            var validAnchor:Boolean = ((currentTime - currentTime) == 0 && currentTime >= 0 && currentTime == Math.floor(currentTime));
            this._prevT3 = validAnchor ? currentTime : -1;
            this._hasPrevT3 = validAnchor;
            this._hasPrevFrameEnd = false;
        } else {
            this.invalidateFrameChain();
        }
    }

    // --- Accessors ---

    public function setFramesLeft(frames:Number):Void { this._framesLeft = frames; }
    public function getFramesLeft():Number { return this._framesLeft; }
    public function setFrameStartTime(timeMs:Number):Void { this._frameStartTime = timeMs; }
    public function getFrameStartTime():Number { return this._frameStartTime; }
    public function getFrameRate():Number { return this._frameRate; }
}
