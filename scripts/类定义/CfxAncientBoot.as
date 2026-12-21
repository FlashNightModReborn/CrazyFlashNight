class CfxAncientBoot {
    static function main(scope:Object):Void {
        CfxSalvoPatch.boot(scope);
        CfxXl2Patch.boot(scope);
        CfxSbcPatch.boot(scope);
        CfxA24Patch.boot(scope);
        CfxRocketTrailPatch.boot(scope);
        CfxBeamLightningPatch.boot(scope);
        CfxAncientTurretPatch.boot(scope);
    }
}
