import org.flashNight.arki.unit.UnitComponent.Routing.*;
#include "../../引擎/引擎_fs_战技路由.as"
#include "../../引擎/引擎_fs_空手攻击路由.as"

#include "wardrobe.as"
#include "cue-edges.as"
#include "audio.as"
#include "reload.as"

// Only a local FP20 fixture uses this entry point. No save slot and no boot bundle.
_root.__thingsArgs = new LoadVars();
_root.__thingsArgs.onLoad = function(success:Boolean):Void {
    if (!success || this.run == undefined || _root._url.indexOf("http://127.0.0.1:") != 0) return;
    _root.__things0Mode = this.mode;
    trace("Things0 FP20 Start: "+this.run);
    if (this.mode == "audio" || this.mode == "cueEdges") { _root.__soundBegin(); return; }
    if (this.mode == "reload") { _root.__reloadSoundBegin(); return; }
    if (this.mode == "wardrobe") { _root.__wardrobeBegin(this); return; }
    org.flashNight.arki.unit.UnitComponent.Routing.Things0LibraryTest.runAllTests();
};
_root.things0Complete = function(passed:Number, failed:Number, details:String):Void {
    var result:LoadVars = new LoadVars();
    result.run = _root.__thingsArgs.run;
    result.version = System.capabilities.version;
    result.passed = passed;
    result.failed = failed;
    result.details = details;
    result.mode = _root.__things0Mode;
    result.terminal = "complete";
    _root.__thingsAck = new LoadVars();
    _root.__thingsAck.onLoad = function(ok:Boolean):Void {
        if (ok) fscommand("quit");
    };
    result.sendAndLoad("result", _root.__thingsAck, "POST");
};
_root.__thingsArgs.load("t0args.txt");
