// Disposable native hit-test oracle only. No game load, save, socket or production listeners.
stop();
Stage.scaleMode = "noScale";
Stage.align = "TL";
_root.fixtureRun = "cf438-" + getTimer();
_root.fixtureEpoch = 0;
_root.selectedCase = 0;
_root.caseLabels = ["A: no cover", "B: legacy Button", "C: Button removed", "D: valid business Button"];
_root.nativeDropPress = [0, 0, 0, 0];
_root.domainCalls = [0, 0, 0, 0];
_root.credits = [0, 0, 0, 0];
_root.coverPress = [0, 0, 0, 0];
_root.businessCalls = [0, 0, 0, 0];
_root.claimed = [false, false, false, false];
_root.keyHeld = {};

_root.fixtureLog = function(kind:String, id:Number, source:String):Void {
    var line:String = "CF438 run=" + _root.fixtureRun + " epoch=" + _root.fixtureEpoch
        + " case=" + id + " kind=" + kind + " source=" + source
        + " native=" + _root.nativeDropPress[id] + " domain=" + _root.domainCalls[id]
        + " syntheticCredit=" + _root.credits[id] + " cover=" + _root.coverPress[id]
        + " business=" + _root.businessCalls[id];
    trace(line);
    _root.lastEvent.text = line;
};
_root.refreshCounters = function():Void {
    for (var i:Number = 0; i < 4; i++) {
        _root["label" + i].text = _root.caseLabels[i] + "\n"
            + "drop onPress: " + _root.nativeDropPress[i] + "\n"
            + "domain calls: " + _root.domainCalls[i] + "\n"
            + "synthetic credits: " + _root.credits[i] + "\n"
            + "cover press: " + _root.coverPress[i] + "\n"
            + "business calls: " + _root.businessCalls[i];
    }
    _root.selection.text = "Keyboard case: " + (_root.selectedCase + 1)
        + "  |  reset epoch: " + _root.fixtureEpoch;
};
_root.syntheticPickup = function(id:Number, source:String):Void {
    _root.domainCalls[id]++;
    _root.fixtureLog("domain-entry", id, source);
    if (_root.claimed[id] === true) {
        _root.fixtureLog("duplicate-rejected", id, source);
    } else {
        _root.claimed[id] = true;
        _root.credits[id]++;
        _root.fixtureLog("synthetic-credit", id, source);
    }
    _root.refreshCounters();
};
_root.dropPressed = function():Void {
    var id:Number = this.caseId;
    _root.nativeDropPress[id]++;
    _root.fixtureLog("native-drop-onPress", id, "mouse");
    _root.syntheticPickup(id, "mouse");
};
_root.coverHit = function(id:Number, business:Boolean):Void {
    _root.coverPress[id]++;
    if (business === true) _root.businessCalls[id]++;
    _root.fixtureLog(business ? "valid-business-button" : "legacy-button", id, "mouse");
    _root.refreshCounters();
};
_root.resetFixture = function():Void {
    _root.fixtureEpoch++;
    for (var i:Number = 0; i < 4; i++) {
        _root.nativeDropPress[i] = 0;
        _root.domainCalls[i] = 0;
        _root.credits[i] = 0;
        _root.coverPress[i] = 0;
        _root.businessCalls[i] = 0;
        _root.claimed[i] = false;
    }
    trace("CF438 reset run=" + _root.fixtureRun + " epoch=" + _root.fixtureEpoch);
    _root.refreshCounters();
};

var fixtureFormat:TextFormat = new TextFormat();
fixtureFormat.font = "_sans";
fixtureFormat.size = 16;
fixtureFormat.color = 0xE8E8E8;
_root.createTextField("instructions", 100, 24, 16, 976, 92);
_root.instructions.selectable = false;
_root.instructions.multiline = true;
_root.instructions.text = "CF438 native Button oracle / synthetic ledger only\n"
    + "Click each gold rectangle centre. R resets counters. 1-4 selects a case; E calls its keyboard path.\n"
    + "Expected mouse: A/C credit once; B legacy cover only; D valid business only.\n"
    + "Real game pickup, pause and persistence contracts require the separate game matrix.";
_root.instructions.setTextFormat(fixtureFormat);
for (var probeIndex:Number = 0; probeIndex < 4; probeIndex++) {
    var drop:MovieClip = _root["drop" + probeIndex];
    drop.caseId = probeIndex;
    drop.hitArea = drop.area;
    drop.useHandCursor = false;
    drop.onPress = _root.dropPressed;
    _root.createTextField("label" + probeIndex, 110 + probeIndex, 34 + 240 * probeIndex, 315, 234, 168);
    var label:TextField = _root["label" + probeIndex];
    label.selectable = false;
    label.multiline = true;
    label.setNewTextFormat(fixtureFormat);
}
_root.createTextField("selection", 120, 24, 486, 976, 26);
_root.selection.selectable = false;
_root.selection.setNewTextFormat(fixtureFormat);
_root.createTextField("lastEvent", 121, 24, 518, 976, 54);
_root.lastEvent.selectable = false;
_root.lastEvent.multiline = true;
_root.lastEvent.wordWrap = true;
_root.lastEvent.setNewTextFormat(fixtureFormat);
_root.fixtureKeys = {};
_root.fixtureKeys.onKeyDown = function():Void {
    var code:Number = Key.getCode();
    if (_root.keyHeld[code] === true) return;
    _root.keyHeld[code] = true;
    if (code == 82) _root.resetFixture();
    else if (code >= 49 && code <= 52) {
        _root.selectedCase = code - 49;
        _root.refreshCounters();
    } else if (code == 69) {
        _root.fixtureLog("keyboard-E", _root.selectedCase, "keyboard");
        _root.syntheticPickup(_root.selectedCase, "keyboard");
    }
};
_root.fixtureKeys.onKeyUp = function():Void {
    delete _root.keyHeld[Key.getCode()];
};
Key.addListener(_root.fixtureKeys);
_root.onUnload = function():Void {
    Key.removeListener(_root.fixtureKeys);
};
_root.resetFixture();
trace("CF438 ready run=" + _root.fixtureRun + " native Button four-state fixture; no game assets loaded");
