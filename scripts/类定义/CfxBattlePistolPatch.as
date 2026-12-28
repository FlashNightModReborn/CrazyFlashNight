// CfxBattlePistolPatch -- registers the lifecycle routines for 战斗手枪-满配
// (战斗手枪初始化 / 战斗手枪周期) in _root["装备生命周期函数"] and keeps a lightweight frame
// watchdog alive, because the game resets that table while its own frame scripts load.
//
// 基础型战斗手枪没有 <lifecycle>，不装载任何函数；满配的 <lifecycle> 只引用这里注册的两个
// 全局例程，具体蓄力/连发逻辑在 Sam4BattlePistolController。

class CfxBattlePistolPatch {
    static var BOOT_FLAG:String = "__cfxBattlePistolBoot";
    static var INIT_NAME:String = "战斗手枪初始化";
    static var CYCLE_NAME:String = "战斗手枪周期";
    static var _fnInit:Function = null;
    static var _fnCycle:Function = null;
    static var beats:Number = 0;

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        if (_root[CfxBattlePistolPatch.BOOT_FLAG] == true) {
            CfxBattlePistolPatch.tryInstall();
            return;
        }
        _root[CfxBattlePistolPatch.BOOT_FLAG] = true;
        // Persistent watchdog: re-register whenever the game rebuilds the lifecycle table.
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxBattlePistolPoll", 55352);
        poll.onEnterFrame = function():Void {
            CfxBattlePistolPatch.tryInstall();
            CfxBattlePistolPatch.beats = CfxBattlePistolPatch.beats + 1;
        };
        CfxBattlePistolPatch.tryInstall();
    }

    static function ensureFns():Void {
        if (CfxBattlePistolPatch._fnInit != null) return;
        CfxBattlePistolPatch._fnInit = function(ref:Object, param:Object):Void {
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4BattlePistolController.initialize(ref, param);
        };
        CfxBattlePistolPatch._fnCycle = function(ref:Object, param:Object):Void {
            if (!org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentTick.open(ref)) return;
            var ctl:Object = ref["battlePistolController"];
            if (ctl != null) ctl.tick();
        };
    }

    static function tryInstall():Boolean {
        var life:Object = _root["装备生命周期函数"];
        if (life == null) return false;
        CfxBattlePistolPatch.ensureFns();
        if (life[CfxBattlePistolPatch.INIT_NAME] !== CfxBattlePistolPatch._fnInit) {
            life[CfxBattlePistolPatch.INIT_NAME] = CfxBattlePistolPatch._fnInit;
        }
        if (life[CfxBattlePistolPatch.CYCLE_NAME] !== CfxBattlePistolPatch._fnCycle) {
            life[CfxBattlePistolPatch.CYCLE_NAME] = CfxBattlePistolPatch._fnCycle;
        }
        return true;
    }
}
