import org.flashNight.neur.Server.SettingsCanonicalSchema;

/** Pure encoding of the actual fixed projection. It never rounds, fills, migrates or hashes. */
class org.flashNight.neur.Server.SettingsCanonical {
    /** Capability receipt for live writes; independent of historical canonical/receipt bytes. */
    public static function supportsLiveMetadata(metadata:Object):Boolean {
        return metadata != null && metadata.protocol === SettingsCanonicalSchema.PROTOCOL
            && metadata.canonicalSchema === SettingsCanonicalSchema.CANONICAL_SCHEMA
            && metadata.receiptSchema === SettingsCanonicalSchema.RECEIPT_SCHEMA
            && metadata.digestSchema === SettingsCanonicalSchema.DIGEST_SCHEMA
            && metadata.keySchema === SettingsCanonicalSchema.KEY_SCHEMA
            && metadata.contractFingerprint === SettingsCanonicalSchema.CONTRACT_FINGERPRINT;
    }
    public static function isOpaque(value:Object):Boolean {
        if (typeof value != "string") return false;
        var s:String = String(value);
        var len:Number = s.length;
        if (len < 1 || len > 160) return false;
        for (var i:Number = 0; i < len; i++) {
            var c:Number = s.charCodeAt(i);
            var ok:Boolean = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
                || c == 46 || c == 95 || c == 126 || c == 45;
            if (!ok) return false;
        }
        return true;
    }
    public static function isDigest(value:Object):Boolean {
        if (typeof value != "string") return false;
        var s:String = String(value);
        if (s.length != 64) return false;
        for (var i:Number = 0; i < 64; i++) {
            var c:Number = s.charCodeAt(i);
            if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
        }
        return true;
    }
    public static function isValidSlot(value:Object):Boolean {
        if (typeof value != "string") return false;
        var s:String = String(value);
        var len:Number = s.length;
        if (len < 1 || len > 128) return false;
        for (var i:Number = 0; i < len; i++) {
            var c:Number = s.charCodeAt(i);
            if (c < 32 || c == 47 || c == 92) return false;
        }
        return true;
    }
    public static function encode(settings:Object, keys:Array, savedRows:Boolean):String {
        if (settings == null || typeof settings != "object" || settings instanceof Array
                || !(keys instanceof Array) || keys.length != 36) return null;
        var fields:Array = SettingsCanonicalSchema.SETTING_IDS;
        var ownCount:Number = 0;
        for (var name:String in settings) {
            if (settings.hasOwnProperty(name)) ownCount++;
        }
        // Keep the original bytes for legacy cold receipts. Never fill a missing field while hashing.
        if (ownCount != 14 && ownCount != 15) return null;
        var parts:Array = [ownCount == 14 ? "cf7.settings.payload.v1" : "cf7.settings.payload.v2"];
        for (var i:Number = 0; i < ownCount; i++) {
            if (!settings.hasOwnProperty(fields[i])) return null;
            var value:Object = settings[fields[i]];
            var encoded:Number;
            if (isBooleanIndex(i)) {
                if (typeof value != "boolean") return null;
                encoded = value === true ? 1 : 0;
            } else if (i == 6) {
                if (typeof value != "number" || isNaN(value) || value < 0.5 || value > 3) return null;
                encoded = Math.round(value * 10);
                if (value != encoded / 10) return null;
            } else if (i == 13 || i == 14) {
                if (typeof value != "string") return null;
                var modes:Array = i == 13 ? SettingsCanonicalSchema.PLAY_MODES : SettingsCanonicalSchema.LEVEL_UP_POLICIES;
                encoded = -1;
                for (var m:Number = 0; m < modes.length; m++) {
                    if (value === modes[m]) encoded = m;
                }
                if (encoded < 0) return null;
            } else {
                var minimum:Number = i == 10 ? 1 : 0;
                var maximum:Number = i < 2 ? 100 : i == 10 ? 2 : 1;
                if (!integer(value, minimum, maximum)) return null;
                encoded = Number(value);
            }
            parts.push("s" + i + "=" + String(encoded));
        }
        var seen:Object = {};
        for (var k:Number = 0; k < 36; k++) {
            var row:Object = keys[k];
            if (row == null || typeof row != "object") return null;
            if (savedRows && (!(row instanceof Array) || row.length < 3)) return null;
            var id:Object = savedRows ? row[1] : row.id;
            var code:Object = savedRows ? row[2] : row.keyCode;
            if (typeof id != "string" || id !== SettingsCanonicalSchema.KEY_IDS[k]
                    || !integer(code, 0, 255) || seen["code." + code] === true) return null;
            seen["code." + code] = true;
            parts.push("k" + k + "=" + String(code));
        }
        return parts.join("|");
    }
    private static function integer(value:Object, minimum:Number, maximum:Number):Boolean {
        if (typeof value != "number") return false;
        var number:Number = Number(value);
        return !isNaN(number) && number >= minimum && number <= maximum && number == Math.floor(number);
    }
    private static function isBooleanIndex(index:Number):Boolean {
        var indexes:Array = SettingsCanonicalSchema.BOOLEAN_INDEXES;
        for (var i:Number = 0; i < indexes.length; i++) if (indexes[i] == index) return true;
        return false;
    }
}
