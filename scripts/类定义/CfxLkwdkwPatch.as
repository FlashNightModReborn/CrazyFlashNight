// CfxLkwdkwPatch -- registers the lifecycle routines for 激光动力枪-满配 (超级增载) and
// 柴油动力枪 / 柴油动力枪-满配 in _root["装备生命周期函数"], and the 遥控引爆 active skill in
// _root["主动战技函数"]["长枪"], with a lightweight frame watchdog because the game rebuilds
// those tables while its own frame scripts load.

class CfxLkwdkwPatch {
    static var BOOT_FLAG:String = "__cfxLkwdkwBoot";
    static var INIT_LASER:String = "激光动力枪初始化";
    static var CYCLE_LASER:String = "激光动力枪周期";
    static var INIT_DIESEL:String = "柴油动力枪初始化";
    static var CYCLE_DIESEL:String = "柴油动力枪周期";
    static var SKILL_NAME:String = "遥控引爆";
    static var _fnInitLaser:Function = null;
    static var _fnCycleLaser:Function = null;
    static var _fnInitDiesel:Function = null;
    static var _fnCycleDiesel:Function = null;
    static var _skill:Object = null;
    static var beats:Number = 0;

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        if (_root[CfxLkwdkwPatch.BOOT_FLAG] == true) {
            CfxLkwdkwPatch.tryInstall();
            return;
        }
        _root[CfxLkwdkwPatch.BOOT_FLAG] = true;
        try {
            org.flashNight.arki.lkwdkw.LkwdLaserChargeController.preloadChargeSound();
        } catch (eSnd:Error) {}
        var poll:MovieClip = _root["createEmptyMovieClip"]("__cfxLkwdkwPoll", 55353);
        poll.onEnterFrame = function():Void {
            CfxLkwdkwPatch.tryInstall();
            CfxLkwdkwPatch.beats = CfxLkwdkwPatch.beats + 1;
        };
        CfxLkwdkwPatch.tryInstall();
    }

    static function ensureFns():Void {
        if (CfxLkwdkwPatch._fnInitLaser != null) return;
        CfxLkwdkwPatch._fnInitLaser = function(ref:Object, param:Object):Void {
            org.flashNight.arki.lkwdkw.LkwdLaserChargeController.initialize(ref, param);
        };
        CfxLkwdkwPatch._fnCycleLaser = function(ref:Object, param:Object):Void {
            if (!org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentTick.open(ref)) return;
            var ctl:Object = ref["laserChargeController"];
            if (ctl != null) ctl.tick();
        };
        CfxLkwdkwPatch._fnInitDiesel = function(ref:Object, param:Object):Void {
            org.flashNight.arki.lkwdkw.LkwdDieselController.initialize(ref, param);
        };
        CfxLkwdkwPatch._fnCycleDiesel = function(ref:Object, param:Object):Void {
            if (!org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentTick.open(ref)) return;
            var ctl:Object = ref["dieselController"];
            if (ctl != null) ctl.tick();
        };
        var s:Object = {};
        s["原子释放"] = true;
        s["初始化"] = null;
        s["释放许可判定"] = function(u:MovieClip):Boolean {
            return org.flashNight.arki.lkwdkw.LkwdDieselController.skillAvailable(u);
        };
        s["释放"] = function(u:MovieClip):Boolean {
            return org.flashNight.arki.lkwdkw.LkwdDieselController.skillRelease(u);
        };
        CfxLkwdkwPatch._skill = s;
    }

    static function tryInstall():Boolean {
        var life:Object = _root["装备生命周期函数"];
        if (life == null) return false;
        CfxLkwdkwPatch.ensureFns();
        if (life[CfxLkwdkwPatch.INIT_LASER] !== CfxLkwdkwPatch._fnInitLaser) {
            life[CfxLkwdkwPatch.INIT_LASER] = CfxLkwdkwPatch._fnInitLaser;
        }
        if (life[CfxLkwdkwPatch.CYCLE_LASER] !== CfxLkwdkwPatch._fnCycleLaser) {
            life[CfxLkwdkwPatch.CYCLE_LASER] = CfxLkwdkwPatch._fnCycleLaser;
        }
        if (life[CfxLkwdkwPatch.INIT_DIESEL] !== CfxLkwdkwPatch._fnInitDiesel) {
            life[CfxLkwdkwPatch.INIT_DIESEL] = CfxLkwdkwPatch._fnInitDiesel;
        }
        if (life[CfxLkwdkwPatch.CYCLE_DIESEL] !== CfxLkwdkwPatch._fnCycleDiesel) {
            life[CfxLkwdkwPatch.CYCLE_DIESEL] = CfxLkwdkwPatch._fnCycleDiesel;
        }
        var skills:Object = _root["主动战技函数"];
        if (skills != null) {
            var lq:Object = skills["长枪"];
            if (lq == null) {
                lq = {};
                skills["长枪"] = lq;
            }
            if (lq[CfxLkwdkwPatch.SKILL_NAME] !== CfxLkwdkwPatch._skill) {
                lq[CfxLkwdkwPatch.SKILL_NAME] = CfxLkwdkwPatch._skill;
            }
        }
        return true;
    }
}
