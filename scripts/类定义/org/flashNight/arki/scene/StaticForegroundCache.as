import org.flashNight.gesh.json.LoadJson.BaseJSONLoader;

/** #545 隔离候选。仅改变原 art 的 cacheAsBitmap；无显示层交接、无 native ready。 */
class org.flashNight.arki.scene.StaticForegroundCache {
    public static var hasWork:Boolean = false;
    private static var enabled:Boolean = false;
    private static var request:Object;
    private static var definition:Object;
    private static var byIdentity:Object;
    private static var leases:Array;
    private static var cursor:Number = 0;
    private static var attempted:Boolean = false;
    private static var failure:String = "";
    private static var accepted:Number = 0;
    private static var restored:Number = 0;
    private static var rejected:Number = 0;

    // BookRun swaps savePath. A prefix on its own cannot prove a derived slot.
    private static var probeRun:Object;
    private static var probeOrigin:String;
    private static function ownedBook(run:Object, origin:String):Boolean {
        return _root._agentHarnessActive === true && typeof origin === "string" && origin.indexOf("cf7_agent_") === 0
            && run != null && run === _root._saveExt.bookRun && run.originSlot === origin
            && run.bookId === "cf6-sting" && (run.routeId === "historical" || run.routeId === "type61")
            && run.outcome === "active" && typeof run.slot === "string" && run.slot.indexOf("bookrun_") === 0
            && run.slot === _root.savePath;
    }
    private static function requested():Boolean {
        if (_root.cheatFlags.retainedForegroundCache !== true) return false;
        if (probeRun != null) return ownedBook(probeRun, probeOrigin);
        return typeof _root.savePath === "string" && _root.savePath.indexOf("cf7_agent_") === 0;
    }
    /** Only the bound harness may explicitly opt in after entering a book. */
    public static function setForProbe(value:Boolean, origin:String):Boolean {
        if (_root._agentHarnessActive !== true || typeof origin !== "string" || origin.indexOf("cf7_agent_") !== 0) return false;
        var run:Object = _root._saveExt.bookRun;
        if (_root.savePath !== origin && !ownedBook(run, origin)) return false;
        if (value && _root.savePath !== origin) { probeRun = run; probeOrigin = origin; }
        setEnabled(value);
        return enabled === value;
    }
    public static function setEnabled(value:Boolean):Void {
        if (value !== true) {
            if (_root.cheatFlags !== undefined) _root.cheatFlags.retainedForegroundCache = false;
            disable();
            return;
        }
        if (_root.cheatFlags === undefined) _root.cheatFlags = {};
        _root.cheatFlags.retainedForegroundCache = true;
        update();
    }
    private static function disable():Void {
        if (probeRun != null && _root.cheatFlags !== undefined) _root.cheatFlags.retainedForegroundCache = false;
        probeRun = undefined; probeOrigin = undefined;
        enabled = false; request = undefined; attempted = false; failure = "";
        if (leases !== undefined) for (var i:Number = 0; i < leases.length; i++) release(leases[i]);
        leases = undefined; cursor = 0; hasWork = false;
    }
    private static function beginLoad():Void {
        attempted = true;
        var ticket:Object = {};
        request = ticket;
        // declarationEvidence.statement contains escaped quotes. LiteJSON does not unescape them.
        var loader:BaseJSONLoader = new BaseJSONLoader("data/environment/foreground/retained-cache.json", "JSON");
        loader.load(loadedCallback(ticket), failedCallback(ticket));
    }
    private static function loadedCallback(ticket:Object):Function {
        return function(data:Object):Void { org.flashNight.arki.scene.StaticForegroundCache.loaded(ticket, data); };
    }
    private static function failedCallback(ticket:Object):Function {
        return function(reason:String):Void { org.flashNight.arki.scene.StaticForegroundCache.loadFailed(ticket, reason); };
    }
    public static function loaded(ticket:Object, data:Object):Void {
        if (ticket === undefined || request !== ticket || !enabled || !requested()) return;
        request = undefined;
        if (!validDefinition(data)) { failure = "invalid_configuration"; return; }
        definition = data; byIdentity = {};
        for (var i:Number = 0; i < data.consumers.length; i++) {
            var item:Object = data.consumers[i];
            byIdentity[identity(item)] = item;
        }
        rescan();
    }
    public static function loadFailed(ticket:Object, reason:String):Void {
        if (request !== ticket || ticket === undefined) return;
        request = undefined; failure = "configuration_unavailable";
    }
    private static function fields(row:Object, allowed:String):Boolean {
        if (row === undefined || row === null || row instanceof Array || typeof row !== "object") return false;
        for (var key:String in row) if (allowed.indexOf("|" + key + "|") < 0) return false;
        return true;
    }
    private static function text(value):Boolean {
        return typeof value === "string" && value.length > 0 && value.length < 513;
    }
    private static function numbers(value, count:Number):Boolean {
        if (!(value instanceof Array) || value.length !== count) return false;
        for (var i:Number = 0; i < count; i++) if (typeof value[i] !== "number" || !isFinite(value[i])) return false;
        return true;
    }
    private static function hexDigest(value):Boolean {
        if (typeof value !== "string" || value.length !== 64) return false;
        for (var i:Number = 0; i < 64; i++) if ("0123456789abcdef".indexOf(value.charAt(i)) < 0) return false;
        return true;
    }
    public static function identity(item:Object):String {
        return item.scope === "cf6-layer"
            ? "$cf6|" + item.route + "|" + item.map + "|" + item.layerId + "|" + item.url
            : "$authored|" + item.scene + "|" + item.instance;
    }
    public static function validDefinition(data:Object):Boolean {
        if (!fields(data, "|schema|defaultEnabled|mode|assets|consumers|") || data.schema !== "cfn-retained-cache.v1"
                || data.defaultEnabled !== false || data.mode !== "same-layer-cache"
                || !(data.assets instanceof Array) || data.assets.length < 1 || data.assets.length > 32
                || !(data.consumers instanceof Array) || data.consumers.length < 1 || data.consumers.length > 64) return false;
        var assets:Object = {}, seen:Object = {}, ids:Object = {};
        for (var i:Number = 0; i < data.assets.length; i++) {
            var a:Object = data.assets[i];
            if (!fields(a, "|id|semantics|vectorOnly|frames|sourceKind|source|sourceSha256|closure|swfContentSha256|")
                    || !text(a.id) || assets["$" + a.id] !== undefined || a.semantics !== "fixed-occlusion"
                    || a.vectorOnly !== true || a.frames !== 1 || !text(a.source) || !hexDigest(a.sourceSha256)
                    || !(a.closure instanceof Array) || a.closure.length > 1024
                    || a.sourceKind !== "svg" && a.sourceKind !== "xfl-symbol") return false;
            if (a.sourceKind === "svg" && !hexDigest(a.swfContentSha256)
                    || a.sourceKind === "xfl-symbol" && a.swfContentSha256 !== undefined) return false;
            var sourceSeen:Object = {};
            for (var j:Number = 0; j < a.closure.length; j++) {
                var source:Object = a.closure[j];
                if (!fields(source, "|path|sha256|") || !text(source.path) || !hexDigest(source.sha256)
                        || sourceSeen["$" + source.path] === true) return false;
                sourceSeen["$" + source.path] = true;
            }
            assets["$" + a.id] = a;
        }
        for (i = 0; i < data.consumers.length; i++) {
            var c:Object = data.consumers[i];
            if (c === undefined || c === null) return false;
            var allowed:String = c.scope === "cf6-layer"
                ? "|id|asset|scope|matrix|route|map|layerId|url|sourceDepth|holder|"
                : "|id|asset|scope|matrix|scene|instance|policy|declarationEvidence|";
            if (!fields(c, allowed) || !text(c.id) || !text(c.asset) || ids["$" + c.id] === true
                    || assets["$" + c.asset] === undefined || !numbers(c.matrix, 6)
                    || !(c.matrix[0] > 0 && c.matrix[0] < 4) || c.matrix[1] !== 0 || c.matrix[2] !== 0
                    || c.matrix[0] !== c.matrix[3]) return false;
            if (c.scope === "cf6-layer") {
                if (c.route !== "historical" && c.route !== "type61" || !text(c.map) || c.layerId !== "foreground"
                        || !text(c.url) || c.url.indexOf("flashswf/backgrounds/cf6/") !== 0
                        || c.url.indexOf("..") >= 0 || c.url.substr(-4) !== ".swf"
                        || typeof c.sourceDepth !== "number" || !isFinite(c.sourceDepth) || c.sourceDepth !== Math.floor(c.sourceDepth)
                        || !numbers(c.holder, 2) || assets["$" + c.asset].sourceKind !== "svg") return false;
            } else if (c.scope === "authored") {
                if (!text(c.scene) || !text(c.instance) || c.policy !== "Foreground"
                        || assets["$" + c.asset].sourceKind !== "xfl-symbol"
                        || !fields(c.declarationEvidence, "|path|sha256|statement|") || !text(c.declarationEvidence.path)
                        || !hexDigest(c.declarationEvidence.sha256) || !text(c.declarationEvidence.statement)) return false;
            } else return false;
            var key:String = identity(c);
            if (seen[key] === true) return false;
            seen[key] = true; ids["$" + c.id] = true;
        }
        return true;
    }
    // The JSON and book readers may round a decimal differently (e.g. 128/75).
    private static function sameNumber(value:Number, expected:Number):Boolean {
        return typeof value === "number" && Math.abs(value - expected) < 0.000000001;
    }
    private static function close(value:Number, expected:Number):Boolean {
        return typeof value === "number" && isFinite(value) && Math.abs(value - expected) < 0.06;
    }
    private static function matrixMatches(mc:MovieClip, m:Array):Boolean {
        return close(mc._x, m[4]) && close(mc._y, m[5]) && close(mc._xscale, m[0] * 100)
            && close(mc._yscale, m[3] * 100) && close(mc._rotation, 0);
    }
    private static function ready(mc:MovieClip):Boolean {
        if (mc === undefined || mc === null) return false;
        return mc._name !== undefined && mc._parent !== undefined
            && mc._currentframe === 1 && mc._totalframes === 1 && mc._framesloaded === 1
            && typeof mc.onEnterFrame !== "function" && typeof mc.onPress !== "function"
            && typeof mc.onRelease !== "function" && typeof mc.onRollOver !== "function"
            && typeof mc.onReleaseOutside !== "function" && typeof mc.onRollOut !== "function"
            && typeof mc.onDragOver !== "function" && typeof mc.onDragOut !== "function"
            && typeof mc.onMouseDown !== "function" && typeof mc.onMouseUp !== "function"
            && typeof mc.onMouseMove !== "function" && typeof mc.onKeyDown !== "function" && typeof mc.onKeyUp !== "function"
            && (mc.filters === undefined || mc.filters.length === 0)
            && (mc.blendMode === undefined || mc.blendMode === "normal");
    }
    private static function withinBudget(mc:MovieClip):Boolean {
        // Project memory/quality budget, not a Flash Player API dimension claim.
        var w:Number = mc._width, h:Number = mc._height;
        return typeof w === "number" && typeof h === "number" && isFinite(w) && isFinite(h)
            && w > 0 && h > 0 && w < 4096 && h < 4096 && w * h < 4194304;
    }
    private static function admit(world:MovieClip, worldOwner:Object, mc:MovieClip, c:Object, owner:Object, session:Object, row:Object):Void {
        if (c === undefined || !enabled || !requested() || worldOwner === undefined || worldOwner.__retainedForegroundCacheRetired === true
                || world.__stageReturnWorldIdentity !== worldOwner || _root.gameworld.__stageReturnWorldIdentity !== worldOwner
                || !ready(mc) || !matrixMatches(mc, c.matrix)) { rejected++; return; }
        if (mc.__staticForegroundCacheLease !== undefined || mc.cacheAsBitmap === true) return;
        if (!withinBudget(mc)) { rejected++; return; }
        if (leases === undefined) leases = [];
        if (leases.length > 15) { rejected++; return; }
        var ticket:Object = {world:world, worldOwner:worldOwner, clip:mc, parent:mc._parent, depth:mc.getDepth(),
            name:mc._name, oldValue:mc.cacheAsBitmap, spec:c, owner:owner, session:session, row:row};
        mc.__staticForegroundCacheLease = ticket;
        _global.ASSetPropFlags(mc, "__staticForegroundCacheLease", 1, 0);
        mc.cacheAsBitmap = true;
        if (mc.cacheAsBitmap !== true) { release(ticket); rejected++; return; }
        leases.push(ticket); accepted++; hasWork = true;
    }
    public static function offerAuthored(world:MovieClip, worldOwner:Object, mc:MovieClip, owner:Object, policy:String):Void {
        if (!enabled || definition === undefined || mc === undefined || owner === undefined || owner.intent === undefined
                || mc.__worldDepthDeclaration === undefined || policy !== "Foreground" || owner.policy !== "Foreground"
                || owner.intent.ready !== true || mc.__dmOwner !== owner || mc._parent !== world
                || mc.__worldDepthDeclaration.policy !== "Foreground") return;
        var c:Object = byIdentity["$authored|" + world.场景名 + "|" + mc._name];
        if (c === undefined) return;
        admit(world, worldOwner, mc, c, owner, undefined, undefined);
    }
    private static function matchesCf6(s:Object, row:Object, mc:MovieClip, c:Object):Boolean {
        if (c === undefined || s === undefined || row === undefined || row.spec === undefined
                || row.holder === undefined || mc === undefined || s.world === undefined || s.runIdentity === undefined
                || s.failed === true || s.__retainedForegroundCacheRetired === true || row.ready !== true || s.world.__cf6Mechanism !== s || s.owner === undefined
                || s.owner.__retainedForegroundCacheRetired === true
                || s.world.__stageReturnWorldIdentity !== s.owner || _root.gameworld.__stageReturnWorldIdentity !== s.owner) return false;
        if (!(row.loads instanceof Array) || row.loads.length !== 1 || row.remaining !== 0
                || row.loads[0] === undefined || row.loads[0].ready !== true || row.loads[0].row !== row || row.loads[0].target !== mc
                || typeof mc._url !== "string" || mc._url.substr(-c.url.length) !== c.url) return false;
        var p:Object = row.spec;
        return fields(p, "|id|role|url|x|y|width|height|depth|") && p.role === "foreground"
            && p.id === c.layerId && p.url === c.url && p.depth === c.sourceDepth
            && s.runIdentity.routeId === c.route && s.mapId === c.map && sameNumber(s.assetScale, c.matrix[0])
            && sameNumber(p.x, c.holder[0]) && sameNumber(p.y, c.holder[1])
            && mc === row.holder.art && mc._parent === row.holder && row.holder._parent === s.world.效果
            && close(row.holder._x, c.holder[0]) && close(row.holder._y, c.holder[1])
            && close(row.holder._xscale, 100) && close(row.holder._yscale, 100) && close(row.holder._rotation, 0);
    }
    public static function offerCf6(s:Object, row:Object, mc:MovieClip):Void {
        if (!enabled || definition === undefined || s === undefined || row === undefined
                || row.spec === undefined || s.runIdentity === undefined) return;
        var p:Object = row.spec;
        var c:Object = byIdentity["$cf6|" + s.runIdentity.routeId + "|" + s.mapId + "|" + p.id + "|" + p.url];
        if (!matchesCf6(s, row, mc, c)) return;
        admit(s.world, s.owner, mc, c, undefined, s, row);
    }
    private static function rescan():Void {
        if (definition === undefined || !enabled || !requested()) return;
        var world:MovieClip = _root.gameworld, worldOwner:Object = world.__stageReturnWorldIdentity;
        if (worldOwner === undefined || worldOwner.__retainedForegroundCacheRetired === true) return;
        // Only configuration entries are scanned. No unbounded world dictionary walk.
        for (var i:Number = 0; i < definition.consumers.length; i++) {
            var c:Object = definition.consumers[i];
            if (c.scope !== "authored" || c.scene !== world.场景名) continue;
            var mc:MovieClip = world[c.instance];
            if (mc === undefined || mc.__dmOwner === undefined) continue;
            offerAuthored(world, worldOwner, mc, mc.__dmOwner, mc.__dmOwner.policy);
        }
        var s:Object = world.__cf6Mechanism;
        if (s === undefined || s.owner !== worldOwner || !(s.layers instanceof Array) || s.layers.length > 256) return;
        for (i = 0; i < s.layers.length; i++) offerCf6(s, s.layers[i], s.layers[i].holder.art);
    }
    private static function live(ticket:Object):Boolean {
        var mc:MovieClip = ticket.clip;
        if (ticket.worldOwner !== _root.gameworld.__stageReturnWorldIdentity
                || ticket.world.__stageReturnWorldIdentity !== ticket.worldOwner
                || mc.__staticForegroundCacheLease !== ticket || mc._parent !== ticket.parent
                || mc._name !== ticket.name || mc.getDepth() !== ticket.depth
                || !ready(mc) || !matrixMatches(mc, ticket.spec.matrix) || !withinBudget(mc) || mc.cacheAsBitmap !== true) return false;
        if (ticket.spec.scope === "authored") return mc.__dmOwner === ticket.owner
            && ticket.owner.intent !== undefined && mc.__worldDepthDeclaration !== undefined
            && ticket.owner.policy === "Foreground" && ticket.owner.intent.ready === true
            && mc.__worldDepthDeclaration.policy === "Foreground"
            && mc._parent === ticket.world && ticket.world.场景名 === ticket.spec.scene;
        return matchesCf6(ticket.session, ticket.row, mc, ticket.spec);
    }
    private static function release(ticket:Object):Void {
        var mc:MovieClip = ticket.clip;
        // A deleted MovieClip reference can alias a replacement. The plain marker must still match.
        if (ticket.world.__stageReturnWorldIdentity === ticket.worldOwner && mc.__staticForegroundCacheLease === ticket) {
            if (mc.cacheAsBitmap === true) mc.cacheAsBitmap = ticket.oldValue;
            delete mc.__staticForegroundCacheLease; restored++;
        }
    }
    public static function endWorld(worldOwner:Object):Void {
        if (worldOwner === undefined || worldOwner === null) return;
        // Ordinary identity objects outlive AVM1 path aliases. A retired identity
        // is never reopened by a late JSON callback or an explicit old offer.
        worldOwner.__retainedForegroundCacheRetired = true;
        if (leases === undefined) return;
        for (var i:Number = leases.length - 1; i >= 0; i--) if (leases[i].worldOwner === worldOwner) {
            release(leases[i]); leases.splice(i, 1);
        }
        hasWork = enabled || leases.length > 0;
    }
    public static function endCf6(session:Object):Void {
        if (session === undefined || session === null) return;
        session.__retainedForegroundCacheRetired = true;
        if (leases === undefined) return;
        for (var i:Number = leases.length - 1; i >= 0; i--) if (leases[i].session === session) {
            release(leases[i]); leases.splice(i, 1);
        }
    }
    /** Called by the existing SceneManager loop; no timer, watcher clip or pause owner is created. */
    public static function update():Void {
        if (!requested()) { if (enabled || hasWork) disable(); return; }
        if (!enabled) {
            enabled = true; hasWork = true; failure = "";
            if (definition !== undefined) rescan();
            else if (!attempted) beginLoad();
        }
        if (leases === undefined || leases.length === 0) return;
        var budget:Number = Math.min(2, leases.length);
        while (budget-- > 0 && leases.length > 0) {
            if (cursor >= leases.length) cursor = 0;
            var ticket:Object = leases[cursor];
            if (live(ticket)) cursor++;
            else { release(ticket); leases.splice(cursor, 1); }
        }
    }
    /** Bounded, read-only inspection. Never called by the scene loop. */
    public static function inspectClip(mc:MovieClip):Object {
        if (mc == null) return {present:false};
        var t:Object = mc.__staticForegroundCacheLease;
        return {present:true, name:mc._name, depth:mc.getDepth(), policy:mc.__dmOwner.policy,
            declared:mc.__worldDepthDeclaration.policy, placed:mc.__dmOwner.intent.ready,
            x:mc._x, y:mc._y, sx:mc._xscale, sy:mc._yscale, ready:ready(mc), fits:withinBudget(mc),
            cache:mc.cacheAsBitmap === true, leased:t != null, id:t.spec.id};
    }
    public static function status():Object {
        return {enabled:enabled, loading:request !== undefined, ready:definition !== undefined,
            failure:failure, active:leases === undefined ? 0 : leases.length,
            accepted:accepted, restored:restored, rejected:rejected, nativeTakeovers:0};
    }
}
