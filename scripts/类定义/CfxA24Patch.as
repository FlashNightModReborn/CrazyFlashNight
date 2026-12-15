// CfxA24Patch -- floor the A-24 Devastator shell's execute threshold at 8%.
//
// The engine already carries a generic execute field (`bullet.斩杀`, percent of the target's
// max HP): ExecuteDamageHandle runs inside the damage pass, and when the target's remaining
// HP after this hit falls under `maxHp * 斩杀 / 100` (and the bullet's shield power beats the
// target's shield strength) it zeroes the target's HP on the spot.
//
// The Devastator's own piercing logic (Sam4PierceDetonate) only lets the shell fly on when
// the target it just struck is dead, so an 8% execute turns "barely survived" bodies into
// kills and keeps the shell going.
//
// The item data declares <slay>8</slay>, so the shooter's own execute stat usually stamps the
// value on the bullet before it gets here. This hook is only a floor for the Devastator
// shell: it must NEVER touch other shells, because SBC cannon shells go through the very
// same Sam4PierceDetonate.bindFlight (they declare sam4PierceLimit too) and must keep the
// 5% declared by their own <slay>5</slay>.
//
// Hook point: Sam4PierceDetonate.bindFlight(bullet), called by BulletFactory right after the
// bullet clip exists.

class CfxA24Patch {

    static var EXECUTE:Number = 8;
    static var BULLET:String = "毁灭者穿刺榴弹";

    static var HOOK_FLAG:String = "__cfxA24ExecuteHook";
    static var BOOT_FLAG:String = "__cfxA24ExecuteBoot";
    static var beats:Number = 0;
    static var lastFail:String = "";

    static function pkg(path:String):Object {
        var node:Object = _global;
        var parts:Array = path.split(".");
        var i:Number = 0;
        for (i = 0; i < parts.length; i++) {
            if (node === undefined || node === null) return null;
            node = node[parts[i]];
        }
        if (node === undefined) return null;
        return node;
    }

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        var first:Boolean = _root[CfxA24Patch.BOOT_FLAG] != true;
        _root[CfxA24Patch.BOOT_FLAG] = true;
        if (!first) {
            CfxA24Patch.tryInstall();
            return;
        }
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxA24Poll", 55341);
        poll.onEnterFrame = function():Void {
            if (CfxA24Patch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                return;
            }
            CfxA24Patch.beats = CfxA24Patch.beats + 1;
            if (CfxA24Patch.beats > 1200) {
                delete this.onEnterFrame;
                this.removeMovieClip();
            }
        };
    }

    static function tryInstall():Boolean {
        if (_root[CfxA24Patch.HOOK_FLAG] == true) return true;
        var S:Object = CfxA24Patch.pkg("org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate");
        if (S == null || typeof S.bindFlight != "function") {
            CfxA24Patch.lastFail = "no Sam4PierceDetonate";
            return false;
        }
        var orig:Function = S.bindFlight;
        S.bindFlight = function(bullet:Object):Object {
            var out:Object = orig.call(this, bullet);
            if (bullet != null && String(bullet["子弹种类"]) == CfxA24Patch.BULLET) {
                // The item data declares <slay>8</slay>, which the engine turns into the
                // shooter's own execute stat and stamps on this bullet. Only top up to the
                // floor, never stack on top of it. Other shells (SBC cannon) share this
                // bindFlight and are left untouched so their own slay value stands.
                var cur:Number = Number(bullet["斩杀"]);
                if (!(cur > 0) || !isFinite(cur)) cur = 0;
                if (cur < CfxA24Patch.EXECUTE) bullet["斩杀"] = CfxA24Patch.EXECUTE;
            }
            return out;
        };
        _root[CfxA24Patch.HOOK_FLAG] = true;
        return true;
    }
}
