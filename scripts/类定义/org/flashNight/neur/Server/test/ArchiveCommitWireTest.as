import FastJSON;
import LiteJSON;
import JSON;
import org.flashNight.neur.Server.ArchiveCommitWire;

class org.flashNight.neur.Server.test.ArchiveCommitWireTest {
    public static function runAllTests():Void {
        var strict:JSON = new JSON(false);
        var pair:String = String.fromCharCode(0xD840, 0xDE8E);
        var cases:Array = [
            {name:"quoted-and-backslash", data:strict.stringify({text:"\"\\\"\\\\\\中"})},
            {name:"valid-surrogate-pair", data:strict.stringify({text:"甲" + pair + "丙"})},
            {name:"isolated-high-surrogate", data:strict.stringify({text:String.fromCharCode(0xD840) + "中"})},
            {name:"isolated-low-surrogate", data:strict.stringify({text:"中" + String.fromCharCode(0xDE8E)})},
            {name:"escaped-controls", data:strict.stringify({text:String.fromCharCode(1, 8, 9, 10, 12, 13, 31)})},
            {name:"raw-controls", data:"甲" + String.fromCharCode(1, 31) + "丙"}
        ];
        // The outer message and the inner cold read must both preserve pairs.
        var view:Object = {text:"甲" + pair + "丙", controls:String.fromCharCode(2, 9, 10, 12, 31)};
        var encoded:String = ArchiveCommitWire.encodeSnapshot(view);
        cases.push({name:"cached-codec", data:encoded, expected:view.text});
        cases.push({name:"escaped-pair", data:"{\"text\":\"\\ud840\\ude8e\"}", expected:pair});
        cases.push({name:"raw-then-escape", data:"{\"text\":\"" + String.fromCharCode(0xD840) + "\\ude8e\"}", localOnly:true, expected:pair});
        cases.push({name:"escape-then-raw", data:"{\"text\":\"\\ud840" + String.fromCharCode(0xDE8E) + "\"}", localOnly:true, expected:pair});
        var numbers:String = "[999999999999999,1000000000000000,1000000000000001,4503599627370497,9007199254740990,9007199254740991,-9007199254740991]";
        var candidate:FastJSON = new FastJSON();
        var lite:LiteJSON = new LiteJSON();
        var max:Number = Math.pow(2,53) - 1;
        var field:String = "{\"xp\":9007199254740991}";
        cases.push({name:"cold-safe-integers", data:ArchiveCommitWire.encodeSnapshot(strict.parse(numbers)), numeric:numbers});
        cases.push({name:"object-safe-integer", data:ArchiveCommitWire.encodeSnapshot({xp:max}), numeric:field});
        cases.push({name:"raw-safe-integers", data:lite.stringify(strict.parse(numbers)), numeric:numbers});
        cases.push({name:"safe-exit-proof", data:strict.stringify({xp:max}), numeric:field});
        cases.push({name:"fast-safe-integers", data:candidate.stringify(candidate.parse(numbers)), numeric:numbers});
        cases.push({name:"cache-adjacent", data:"[" + candidate.stringify(max - 1) + "," + candidate.stringify(max) + "]",
            numeric:"[9007199254740990,9007199254740991]"});
        var passed:Number = 0;
        for (var i:Number = 0; i < cases.length; i++) {
            var test:Object = cases[i];
            if (test.localOnly === true) {
                if (strict.parse(test.data).text === test.expected) passed++;
                else trace("[FAIL] ArchiveCommitWireTest " + test.name);
                continue;
            }
            var request:Object = message(test.data, i);
            request.payload.baseRev = max - 2;
            var actual:String = ArchiveCommitWire.stringify(candidate, request);
            var invalid:Boolean = i == 2 || i == 3 || i == 5;
            var parsed:Object = actual == null ? null : strict.parse(actual);
            if (invalid ? actual == null : parsed.callId === i && parsed.payload.data === test.data
                    && parsed.payload.baseRev === max - 2
                    && (test.expected == undefined || strict.parse(parsed.payload.data).text === test.expected)
                    && (test.numeric == undefined || parsed.payload.data === test.numeric)
                    && (i != 6 || strict.parse(parsed.payload.data).controls === view.controls)) {
                passed++;
            } else trace("[FAIL] ArchiveCommitWireTest " + test.name);
        }
        trace("========== ArchiveCommitWireTest END: " + passed + "/" + cases.length
            + " passed, " + (cases.length - passed) + " failed ==========");
    }

    private static function message(data:String, callId:Number):Object {
        var envelope:Object = new Object();
        envelope.task = "archive";
        envelope.payload = {op:"commit", slot:"wire_regression", data:data};
        envelope.callId = callId;
        return envelope;
    }
}
