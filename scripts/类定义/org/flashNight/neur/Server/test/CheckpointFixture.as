import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.item.PlayerAssetTransaction;

/**
 * 只供领域单测。受理与完成必须由两次不同的调用驱动。
 * 测试中断或模拟掉线时不调用 complete，期间第二个写入必须被拒。
 * 不替换静态类、prototype、设置准入，也不触碰存储。
 */
class org.flashNight.neur.Server.test.CheckpointFixture {
    public static function begin():Object {
        var manager:Object = SaveManager.getInstance();
        var f:Object = {manager:manager, before:{}, busy:false, reject:false, count:0, pending:null,
            saveId:"0123456789abcdef0123456789abcdef", rev:1};
        var fields:Array = ["canBeginCheckpoint", "checkpoint", "hasProtectedCommit", "saveStatus"];
        for (var i:Number = 0; i < fields.length; i++) {
            var key:String = fields[i];
            f.before[key] = {own:manager.hasOwnProperty(key), value:manager[key]};
        }
        manager.canBeginCheckpoint = function():Boolean {
            return !f.busy && f.pending == null && PlayerAssetTransaction.current() == null;
        };
        manager.hasProtectedCommit = function():Boolean {
            return f.pending != null;
        };
        manager.saveStatus = function():Object {
            return {slot:_root.savePath, saveId:f.saveId, rev:f.rev, phase:f.pending == null ? "idle" : "pending"};
        };
        manager.checkpoint = function(reason:String, options:Object):String {
            f.count++;
            f.reason = reason;
            if (f.busy || f.reject || f.pending != null) return "busy";
            if (options == null || typeof options.done != "function"
                    || typeof options.operationId != "string" || options.operationId.length == 0
                    || !(options.attempt >= 1)) throw new Error("invalid_checkpoint_options");
            if (!PlayerAssetTransaction.canCapture(options.transaction)) return "busy";
            if (options.transaction != null && (typeof options.settle != "function"
                    || !PlayerAssetTransaction.parkForDurable(options.transaction))) {
                throw new Error("invalid_checkpoint_transaction");
            }
            f.pending = options;
            f.owner = _root.存档系统;
            f.proof = {slot:_root.savePath, saveId:f.saveId, operationId:options.operationId,
                attempt:options.attempt, rev:f.rev + 1};
            return "pending";
        };
        return f;
    }

    public static function complete(f:Object, status:String, replyLive:Boolean):Boolean {
        var options:Object = f.pending;
        var proof:Object = f.proof;
        if (options == null || (status != "confirmed" && status != "not_committed")
                || proof.slot !== _root.savePath || proof.saveId !== f.saveId || f.owner !== _root.存档系统
                || (f.resolving != null && status !== f.resolving)) return false;
        f.resolving = status;
        if (options.settle != null && options.settle.call(options.context,status, options.context) !== true) return false;
        if (status == "confirmed") {
            f.rev = proof.rev;
            if (f.owner != null) f.owner.dirtyMark = false;
        }
        f.pending = null;
        f.resolving = null;
        proof.replyLive = replyLive === true;
        options.done.call(options.context, status, proof, options.context);
        return true;
    }

    public static function end(f:Object):Void {
        var manager:Object = f.manager;
        for (var key:String in f.before) {
            if (f.before[key].own) manager[key] = f.before[key].value;
            else delete manager[key];
        }
        if (f.pending != null) {
            if (f.pending.transaction != null) PlayerAssetTransaction.finishDurable(f.pending.transaction, false);
            throw new Error("leaked_checkpoint_in_fixture");
        }
    }
}
