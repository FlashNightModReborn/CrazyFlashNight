import org.flashNight.neur.Server.SaveManager;

/**
 * Isolated legacy storage/domain unit fixtures do not run Bootstrap or supply the
 * complete settings/key contract. Shadow only their singleton instance admission;
 * protocol/integration suites must use the real gate (SettingsAuthorityComponentTest).
 * Any metadata or authority installed during a fixture delegates to the original
 * gate, preserving existing hold negative controls. No prototype/static state changes.
 */
class org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture {
    public static function begin():Object {
        var manager:Object = SaveManager.getInstance();
        var managerClass:Object = org.flashNight.neur.Server.SaveManager;
        var receipt:Object = {
            owner:manager,
            managerClass:managerClass,
            writeOwn:manager.hasOwnProperty("settingsWriteAllowed"),
            write:manager.settingsWriteAllowed,
            readOnlyOwn:manager.hasOwnProperty("settingsLegacyReadOnly"),
            readOnly:manager.settingsLegacyReadOnly
        };
        manager.settingsWriteAllowed = function():Boolean {
            if (receipt.managerClass._settingsBootstrap != null || this._settingsAuthority != null) {
                return receipt.write.call(this);
            }
            return true;
        };
        manager.settingsLegacyReadOnly = function():Boolean {
            if (receipt.managerClass._settingsBootstrap != null || this._settingsAuthority != null) {
                return receipt.readOnly.call(this);
            }
            return false;
        };
        // settingsProtocolV2 remains real: an old unit fixture must never pretend
        // its incomplete settings/key tables satisfied a negotiated v2 contract.
        return receipt;
    }

    public static function end(receipt:Object):Void {
        var manager:Object = receipt.owner;
        if (receipt.writeOwn) manager.settingsWriteAllowed = receipt.write;
        else delete manager.settingsWriteAllowed;
        if (receipt.readOnlyOwn) manager.settingsLegacyReadOnly = receipt.readOnly;
        else delete manager.settingsLegacyReadOnly;
    }
}
