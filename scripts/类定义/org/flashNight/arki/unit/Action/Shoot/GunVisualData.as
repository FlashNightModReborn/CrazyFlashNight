import org.flashNight.gesh.path.PathManager;

/**
 * 启动期只建立装扮索引。绑定时消费者在同一个记录上缓存解释结果。
 * 未能在交接前读入完整表时沿用原生装扮，迟到请求不得改变在场的枪口。
 */
class org.flashNight.arki.unit.Action.Shoot.GunVisualData {
    private static var sourcePath:String = "data/weapon-animations/gun-performance.txt";
    private static var state:String = "idle";
    private static var entries:Object;
    private static var subRules:Object;
    private static var request:LoadVars;
    private static var started:Number;
    private static var count:Number = 0;
    private static var generation:Number = 0;
    private static var parseMs:Number = 0;
    private static var elapsedMs:Number = 0;
    private static var error:String = null;

    public static function preload():Void {
        if (state != "idle") return;
        state = "loading";
        started = getTimer();
        PathManager.initialize(_root._url);
        var url:String = PathManager.resolvePath(sourcePath);
        if (url == null) {
            fail("path");
            return;
        }
        request = new LoadVars();
        request.onData = function(raw:String):Void {
            GunVisualData.receive(this,raw);
        };
        if (!request.load(url)) fail("rejected");
    }

    private static function receive(sender:Object, raw:String):Void {
        if (sender !== request || state != "loading") return;
        if (settled()) return;
        if (typeof raw != "string") {
            fail("read");
            return;
        }
        var before:Number = getTimer();
        var accepted:Boolean = install(raw);
        parseMs = getTimer() - before;
        if (accepted) report();
        else fail("format");
    }

    private static function detach():Void {
        if (request != null) {
            request.onData = null;
            request = null;
        }
    }

    private static function fail(reason:String):Void {
        if (state != "loading") return;
        detach();
        state = "failed";
        error = reason;
        report();
    }

    private static function report():Void {
        elapsedMs = getTimer() - started;
        var boot:Object = _root.__boot;
        if (boot != null && typeof boot.recordLoad == "function") boot.recordLoad(sourcePath,parseMs,0);
        var message:String = "[GunVisualData] " + state + " count=" + count + " elapsedMs=" + elapsedMs
            + " parseMs=" + parseMs + (error == null ? "" : " error=" + error);
        trace(message);
        if (_root.server != null && typeof _root.server.sendServerMessage == "function")
            _root.server.sendServerMessage(message);
    }

    public static function settled():Boolean {
        if (state == "loading" && getTimer() - started >= 5000) fail("timeout");
        return state == "ready" || state == "failed";
    }

    public static function ready():Boolean {
        return state == "ready";
    }

    private static function trimCR(line:String):String {
        return line.charAt(line.length - 1) == "\r" ? line.substring(0,line.length - 1) : line;
    }

    private static function objectText(value:String):Boolean {
        return value.length >= 2 && value.charAt(0) == "{" && value.charAt(value.length - 1) == "}";
    }

    // 这里只看机构、几何、挂点、供弹四组是否齐全，不在启动期展开坐标数组。
    private static function seriesText(body:String):Boolean {
        var first:Number = body.indexOf("|");
        if (first <= 0 || body.indexOf("||") >= 0 || body.charAt(body.length - 1) == "|") return false;
        var second:Number = body.indexOf("|",first + 1);
        return second > first && body.indexOf("|",second + 1) > second;
    }

    // Only the short secondary-weapon dictionary is decoded at startup.
    // Prefix keys so an unlisted name cannot resolve to a prototype method.
    private static function parseSubRules(text:String):Object {
        var ext:Object = json(text);
        if (ext == null || ext.sub == null || typeof ext.sub != "object" || ext.sub instanceof Array) return null;
        for (var field:String in ext) if (field != "sub") return null;
        var result:Object = {};
        var n:Number = 0;
        for (var name:String in ext.sub) {
            var rule:Object = ext.sub[name];
            if (!name.length || ++n > 1024 || rule == null || typeof rule != "object" || rule instanceof Array
                    || typeof rule.bullet != "string" || !rule.bullet.length
                    || typeof rule.reserve != "string" || !rule.reserve.length) return null;
            var size:Number = 0;
            for (var key:String in rule) size++;
            if (rule.mode === "none") {
                if (size != 3) return null;
            } else {
                if ((rule.mode !== "shot" && rule.mode !== "reload") ||
                        typeof rule.casing != "string" || !rule.casing.length) return null;
                if (size != 4 && (size != 7 || typeof rule.skin != "string" || rule.skin.indexOf("枪-长枪-") != 0
                        || typeof rule.x != "number" || typeof rule.y != "number" || !isFinite(rule.x + rule.y)))
                    return null;
            }
            result["$" + name] = rule;
        }
        return n > 0 ? result : null;
    }

    /** 包结构整体验收，数值与 JSON 语义由生成器和首次绑定校验。失败保留有效代次。 */
    public static function install(raw:String):Boolean {
        if (typeof raw != "string" || raw.length == 0 || raw.charAt(raw.length - 1) != "\n") return false;
        var lines:Array = raw.split("\n");
        if (lines[lines.length - 1] === "") lines.pop();
        var header:Array = trimCR(lines[0]).split("\t");
        if ((header.length != 2 && header.length != 3) || header[0] != "CF7GUN1") return false;
        var size:Number = Number(header[1]);
        if (!(size > 0 && size <= 65535 && size == Math.floor(size)) || String(size) !== header[1]
                || lines.length != size + 1) return false;
        var nextRules:Object = null;
        if (header.length == 3) {
            nextRules = parseSubRules(header[2]);
            if (nextRules == null) return false;
        }
        var pending:Object = {};
        var lastId:String = "";
        for (var i:Number = 1; i <= size; i++) {
            var line:String = trimCR(lines[i]);
            var fields:Array = line.split("\t");
            if (fields.length != 6 || line.indexOf("\r") >= 0) return false;
            var id:String = fields[0];
            // AVM1 compares a non-numeric string to "" numerically. There
            // is no previous key on row 1. Compare real neighbours only.
            if (id.indexOf("枪-") != 0 || id.length <= 2 || (i > 1 && id <= lastId)) return false;
            lastId = id;
            var kind:String = fields[1];
            var body:String = fields[2];
            if (kind == "L") {
                if (!objectText(body)) return false;
            } else if (kind == "S") {
                if (!seriesText(body)) return false;
            } else return false;
            var cases:String = fields[4];
            if (cases != "-" && cases != "!") {
                var pair:Array = cases.split("|");
                if (pair.length != 2 || !pair[0].length || !pair[1].length) return false;
            }
            if (fields[3] != "-" && !objectText(fields[3])) return false;
            if (fields[5] != "-" && !objectText(fields[5])) return false;
            pending[id] = {kind:kind,body:body,mount:fields[3],cases:cases,tuning:fields[5]};
        }
        detach();
        entries = pending;
        subRules = nextRules;
        count = size;
        generation++;
        parseMs = 0;
        elapsedMs = 0;
        state = "ready";
        error = null;
        return true;
    }

    public static function record(id:String):Object {
        if (state != "ready" || typeof id != "string" || id.indexOf("枪-") != 0) return null;
        var item:Object = entries[id];
        return item == undefined ? null : item;
    }

    public static function subweapon(name:String):Object {
        if (subRules == null || typeof name != "string") return null;
        var rule:Object = subRules["$" + name];
        return rule == undefined ? null : rule;
    }

    public static function json(text:String):Object {
        if (typeof text != "string" || !objectText(text)) return null;
        var parser:JSON = new JSON(false);
        var value:Object = parser.parse(text);
        if (parser.errors.length != 0 || value == null || typeof value != "object" || value instanceof Array) return null;
        return value;
    }

    public static function inspect():Object {
        return {status:state,ready:ready(),count:count,generation:generation,error:error,
            elapsedMs:elapsedMs,parseMs:parseMs};
    }
}
