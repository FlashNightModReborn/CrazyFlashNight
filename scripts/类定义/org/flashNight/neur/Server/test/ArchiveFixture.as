import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.ServerManager;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.neur.Server.ArchiveCommitWire;

/**
 * 小型领域夹具没有完整的玩家设置、物品字典或 Host 连接。
 * 测试只提供已准入的绑定、脱离运行态的领域镜像和手动收据。
 * 真实握手、组包校验和线协议由 SaveManagerTest 与 ArchiveCommitTest 覆盖。
 * 请求与回执必须在两个独立调用内完成。本类没有运行期入口。
 */
class org.flashNight.neur.Server.test.ArchiveFixture {
    public static function begin():Object {
        var sm:Object = SaveManager.getInstance();
        var server:Object = ServerManager.getInstance();
        if (sm._active != null || sm._rewardCandidate != null || !_root.savePath)
            throw new Error("archive_fixture_not_idle");
        var f:Object = {sm:sm,count:0,queries:0,packs:0,previous:{},connection:server.isSocketConnected};
        var fields:Array = ["freezeAttempt","dispatch","_store","_lastProof","_lastReward","_runtimeSaveLoaded",
            "_pending","_reconnect","_dirtyMark","_dirtyGeneration","_openExchange","_requestSerial",
            "_busyCount","_queryCount","_settingsMigrationPending","_drugLoadoutMigrationPending","_rewardInboxMigrationPending"];
        for (var i:Number=0; i<fields.length; i++) {
            var name:String = fields[i];
            f.previous[name] = {own:sm.hasOwnProperty(name),value:sm[name]};
        }
        f.restoreError = _root._saveRestoreError;
        f.savedFlag = _root.存盘标志;
        f.hasFlag = _root.hasOwnProperty("存盘标志");
        server.isSocketConnected = true;
        sm._store = {slot:String(_root.savePath),saveId:"77777777777777777777777777777777",
            rev:1,grant:"11111111111111111111111111111111"};
        sm._runtimeSaveLoaded = true;
        sm._lastProof=null; sm._lastReward=null; sm._pending=null; sm._reconnect=false;
        _root._saveRestoreError = false;
        sm.freezeAttempt = function(attempt:Object):Void {
            if (f.failCapture === true) {
                f.failCapture = false;
                throw new Error("fixture_pre_send_failure");
            }
            f.packs++;
            attempt.generation = sm._dirtyGeneration;
            attempt.keyGeneration = KeyManager.keyMigrationGeneration();
            attempt.image = sm.packGameState();
            attempt.data = ArchiveCommitWire.encodeSnapshot(attempt.image);
            f.image = attempt.image;
            if (typeof f.onCapture == "function") f.onCapture(attempt);
            if (!sm.sameCapture(attempt)) throw new Error("capture_changed");
        };
        sm.dispatch = function(exchange:Object,payload:Object):Void {
            exchange.epoch = sm._linkEpoch;
            if (payload.op == "commit") f.count++; else f.queries++;
            f.exchange = exchange;
            f.last = payload;
            if (typeof f.onSent == "function") f.onSent(payload);
        };
        return f;
    }

    public static function complete(f:Object,status:String):Boolean {
        var active:Object = f.sm._active;
        if (active == null || (status != "confirmed" && status != "not_committed")) return false;
        if (active.phase == "unknown") {
            active.checkedAt = getTimer()-2000;
            SaveManager.pump();
        }
        if (active.phase == "settling") {
            if (active.result !== status) return false;
        } else {
            var p:Object = f.last;
            if (f.exchange !== active.exchange || f.exchange.complete === true || p.commitId !== active.commitId)
                return false;
            var success:Boolean = status == "confirmed";
            var grant:String = p.grant == "11111111111111111111111111111111" ?
                "22222222222222222222222222222222" : "11111111111111111111111111111111";
            f.exchange.reply = {task:"archive", success:success, status:status, grant:grant, slot:p.slot,
                saveId:p.saveId, baseRev:p.baseRev, kind:p.kind, commitId:p.commitId, operationId:p.operationId,
                attempt:p.attempt, rev:success ? p.baseRev + 1 : 0,
                digest:success ? "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" : "",
                error:success ? "" : "fixture_denied"};
            f.exchange.complete = true;
        }
        SaveManager.pump();
        return f.sm._active !== active;
    }

    public static function loseReply(f:Object):Void {
        if (f.exchange == null || f.exchange.complete === true || f.sm._active.exchange !== f.exchange)
            throw new Error("no_reply_to_drop");
        f.exchange.reply = null;
        f.exchange.complete = true;
        SaveManager.pump();
    }

    public static function end(f:Object):Void {
        var sm:Object = f.sm;
        var leaked:Boolean = sm._active != null || sm._rewardCandidate != null;
        for (var key:String in f.previous) {
            if (f.previous[key].own) sm[key] = f.previous[key].value;
            else delete sm[key];
        }
        _root._saveRestoreError = f.restoreError;
        if (f.hasFlag) _root.存盘标志 = f.savedFlag;
        else delete _root.存盘标志;
        ServerManager.getInstance().isSocketConnected = f.connection;
        if (leaked) throw new Error("leaked_archive_candidate");
    }
}
