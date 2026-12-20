// Owned 本地测试帧的一次性 #include 探针；不链接进生产 asLoader。
// 先显式 _root.__waveSpawnDiagnostics=true，再在已隔离的诊断入口执行本文件。
// 默认关闭；1秒一次只读观测，3分钟或世界身份变化自动退出。
if (_root.__waveSpawnDiagnostics === true) {
    var previousWaveProbe:MovieClip = _root.__waveCapacityProbe;
    if (previousWaveProbe != undefined) previousWaveProbe.removeMovieClip();
    var waveProbe:MovieClip = _root.createEmptyMovieClip("__waveCapacityProbe", _root.getNextHighestDepth());
    waveProbe.world = _root.gameworld;
    waveProbe.worldIdentity = _root.gameworld.__stageReturnWorldIdentity;
    waveProbe.started = waveProbe.lastSample = getTimer();
    waveProbe.frames = 0;
    waveProbe.effectiveFrames = 0;
    waveProbe.maxFrameMs = 0;
    waveProbe.lastFrame = getTimer();
    waveProbe.onEnterFrame = function():Void {
        var now:Number = getTimer();
        var world:MovieClip = this.world;
        if (_root.__waveSpawnDiagnostics !== true || world !== _root.gameworld
                || this.worldIdentity !== world.__stageReturnWorldIdentity || now - this.started > 180000) {
            delete this.onEnterFrame;this.removeMovieClip();return;
        }
        this.frames++;
        if (_root.server.gameFrameAdvanced !== false && _root.暂停 !== true) this.effectiveFrames++;
        this.maxFrameMs = Math.max(this.maxFrameMs, now - this.lastFrame);
        this.lastFrame = now;
        var span:Number = now - this.lastSample;
        if (span < 1000) return;
        // 测试探针仅每秒扫描一次；生产准入/退场从不扫描世界。
        var liveUnits:Number = 0, liveFriendly:Number = 0, visibleBodies:Number = 0;
        for (var key:String in world) {
            var unit = world[key];
            if (unit._parent === world && unit.兵种 != undefined) {
                if (unit._visible !== false) visibleBodies++;
                if (unit.hp > 0 && unit._deInitialized !== true) {
                    liveUnits++;
                    if (unit.是否为敌人 === false || unit.是否为敌人 === "false") liveFriendly++;
                }
            }
        }
        var ledger:Object = world.__waveSpawnLedger;
        var sp:Object = org.flashNight.arki.scene.WaveSpawner.instance;
        var wheel:Object = org.flashNight.arki.scene.WaveSpawnWheel.instance.getTimeWheelStatus();
        var line:String = "[WAVE_CAPACITY_PROBE] stage=" + _root.当前关卡名 + " wave=" + sp.currentWave
            + " paused=" + _root.暂停 + " pending=" + sp.hasPendingWave() + " waveTick=" + sp.tickCount
            + " fps=" + (1000 * this.frames / span) + " effectiveFrames=" + this.effectiveFrames
            + " maxFrameMs=" + this.maxFrameMs + " managed=" + ledger.allies + " waveAllies=" + ledger.totalAllies
            + " peakManaged=" + ledger.peakAllies + " peakWaveAllies=" + ledger.peakTotalAllies
            + " totalHpPositive=" + liveUnits + " friendlyHpPositive=" + liveFriendly + " visibleBodies=" + visibleBodies
            + " rejected=" + ledger.rejected + " committed=" + ledger.committed + " released=" + ledger.released
            + " enemyPendingAlive=" + sp.getEnemyCount() + " fast=" + wheel.fastCount + " retry=" + wheel.retryCount
            + " retryTick=" + wheel.fastFrame + " pointer=" + wheel.currentPointer;
        trace(line);
        if (typeof _root.服务器.发布服务器消息 === "function") _root.服务器.发布服务器消息(line);
        this.frames = 0;this.effectiveFrames = 0;this.maxFrameMs = 0;this.lastSample = now;
    };
}
