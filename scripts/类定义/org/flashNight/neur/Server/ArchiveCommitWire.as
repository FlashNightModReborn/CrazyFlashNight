import LiteJSON;

/**
 * 角色快照线协议。游戏只产生业务数据与操作身份。写资格、存档代际、版本和摘要来自 Host。
 * 查询复制同一笔原文，不调用组包和领域逻辑。
 */
class org.flashNight.neur.Server.ArchiveCommitWire {
    private static function hex(value:Object, digits:Number):Boolean {
        if (typeof value != "string" || String(value).length != digits) return false;
        for (var i:Number = 0; i < digits; i++) {
            var code:Number = String(value).charCodeAt(i);
            if (code >= 48 && code <= 57) continue;
            if (digits == 32 ? code >= 97 && code <= 102 : code >= 65 && code <= 70) continue;
            return false;
        }
        return true;
    }

    public static function validBinding(raw:Object, slot:String):Boolean {
        // Match SaveSlotKey.IsValidExisting. Never sanitize one slot into another.
        if (raw == null || typeof slot != "string" || slot.length == 0 || slot.length > 128) return false;
        for (var i:Number=0; i<slot.length; i++) {
            var c:Number = slot.charCodeAt(i);
            if (c != 45 && c != 95 && !(c >= 48 && c <= 57) && !(c >= 65 && c <= 90)
                    && !(c >= 97 && c <= 122)) return false;
        }
        return raw.slot === slot
            && hex(raw.saveId,32) && hex(raw.grant,32)
            && typeof raw.rev == "number" && raw.rev >= 0 && raw.rev <= 9007199254740991
            && Math.floor(raw.rev) === raw.rev;
    }

    public static function transferReply(ticket:Object, result:Object):Boolean {
        var rollback:Boolean = ticket.payload.op == "rollback";
        if (result.task !== "archive" || result.op !== ticket.payload.op
                || result.operationId !== ticket.operationId || result.grant === ticket.grant) return false;
        if (result.status == "not_committed" || rollback) {
            if (!validBinding(result,ticket.slot) || result.saveId !== ticket.saveId || result.rev !== ticket.rev)
                return false;
            return rollback ? result.status == "ready" && result.success === true && typeof result.data == "string"
                : result.status == "not_committed" && result.success === false;
        }
        if (result.status != "ready" || result.success !== true || !validBinding(result,ticket.target)) return false;
        return ticket.kind == "play" ? result.rev === 0 && result.data == null
            : result.rev > 0 && typeof result.data == "string";
    }

    public static function validOperation(id:String):Boolean {
        if (id == null) return false;
        for (var i:Number = 0; i < id.length; i++) {
            if (id.charCodeAt(i) > 32) return true;
        }
        return false;
    }

    public static function payload(op:String, a:Object):Object {
        return {op:op, grant:a.grant, slot:a.slot, saveId:a.saveId, baseRev:a.baseRev,
            commitId:a.commitId, kind:a.kind, operationId:a.operationId, attempt:a.attempt,
            patch:a.patch, data:a.data};
    }

    public static function outcome(a:Object, response:Object):String {
        if (response == null || response.task !== "archive"
                || response.slot !== a.slot || response.saveId !== a.saveId
                || response.baseRev !== a.baseRev || response.commitId !== a.commitId
                || response.kind !== a.kind || response.operationId !== a.operationId
                || response.attempt !== a.attempt) return "unknown";
        if (!hex(response.grant,32) || response.grant === a.grant) return "unknown";
        if (response.status === "confirmed" && response.success === true
                && response.rev === a.baseRev + 1 && hex(response.digest,64)
                && response.error === "") return "confirmed";
        if (response.status === "not_committed" && response.success === false
                && response.rev === 0 && response.digest === "" && typeof response.error == "string"
                && response.error.length > 0) return "not_committed";
        return "unknown";
    }

    /** JSON 不可表示的 AMF 属性不能静默丢失。缺下标与显式 null 均为合法空槽。 */
    public static function checkShape(value:Object):Void {
        if (typeof value == "number" && !isFinite(Number(value))) throw new Error("non_finite_snapshot_number");
        if (value == null || typeof value != "object") return;
        if (value instanceof Date || value instanceof XML) throw new Error("unsupported_snapshot_type");
        var isArray:Boolean = value instanceof Array;
        for (var key:String in value) {
            if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
            if (isArray) {
                var index:Number = Number(key);
                if (!(index >= 0 && index < value.length && index == Math.floor(index) && String(index) == key))
                    throw new Error("named_array_property:" + key);
            }
            checkShape(value[key]);
        }
    }

    public static function encodeSnapshot(snapshot:Object):String {
        checkShape(snapshot);
        var codec:LiteJSON = new LiteJSON();
        return codec.stringifySafeCached(snapshot);
    }

    // 以空字符串序列化外层，再一次性转义并插入已冻结的 JSON，避免逐字符重复组包。
    public static function stringify(codec:FastJSON, message:Object):String {
        var payload:Object = message.payload;
        if (message.task !== "archive" || message.extra !== undefined
                || (payload.op !== "commit" && payload.op !== "query")
                || typeof payload.data !== "string") return codec.stringify(message);
        var dataJson:String = payload.data;
        if ([dataJson].join("") !== dataJson) return null;
        for (var code:Number = 0; code < 32; code++) {
            var control:String = String.fromCharCode(code);
            if (control.length > 0 && dataJson.indexOf(control) >= 0) return null;
        }
        var header:Object = {};
        for (var name:String in payload) header[name] = name == "data" ? "" : payload[name];
        var envelope:String = codec.stringify({task:message.task, payload:header, callId:message.callId});
        var marker:String = "\"data\":\"\"";
        var offset:Number = envelope == null ? -1 : envelope.indexOf(marker);
        if (offset < 0 || envelope.indexOf(marker, offset + marker.length) >= 0) return null;
        var endingQuote:Number = offset + marker.length - 1;
        var escaped:String = dataJson.split("\\").join("\\\\").split("\"").join("\\\"");
        return envelope.substring(0, endingQuote) + escaped + envelope.substring(endingQuote);
    }
}
