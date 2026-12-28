/** #541: independent turret entry; Sam4 uses its declared production lifecycle. */
class CfxAncientBoot {
    static function main(scope:Object):Void {
        CfxAncientTurretPatch.boot(scope);
        CfxBattlePistolPatch.boot(scope);
        CfxLkwdkwPatch.boot(scope);
    }
}
