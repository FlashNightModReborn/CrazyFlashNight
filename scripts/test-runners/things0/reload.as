// FP20 fixture. Production reload driver, real stopped cue banks and clock.
// The fixture owns the actor, ammo callbacks and the audio bridge.
_root.__reloadSoundBegin = function():Void {
    var bridge:Object = org.flashNight.arki.audio.AudioBridge;
    var proto:Object = org.flashNight.arki.audio.SoundEffectManager.prototype;
    var previous:Function = bridge.playSound;
    var fx:Object = {globalVolume:100};
    var manager:Object = org.flashNight.arki.unit.Action.Shoot.ReloadManager;
    var jobs:Array = [];
    var modes:Array = ["长枪","手枪","手枪2","双枪","副手"];
    var rates:Array = [20,100,315];
    for (var a:Number=0; a<modes.length; a++) {
        for (var b:Number=0; b<rates.length; b++) jobs.push([modes[a],rates[b],"play"]);
    }
    jobs.push(["手枪",100,"mute"],["长枪",100,"partial"],["长枪",100,"empty"]);
    jobs.push(["长枪",100,"latePause"]);
    var pausedRack:Boolean = false;
    var rows:Array = [];
    var unit:MovieClip, man:MovieClip;
    var driver:org.flashNight.arki.unit.Action.Shoot.GunReloadDriver;
    var mode:String, kind:String, hand:String;
    var cursor:Number=-1, age:Number=0, frame:Number=0, generation:Number;
    var pausedAt:Number, remaining:Number, amount:Number, frozen:Number;
    var finished:Boolean;
    var calls:Array, delivered:Array, commits:Array;
    var fault:String = "";
    _root.帧计时器 = {当前帧数:0};
    _root.控制目标 = "__unrelated";
    _root.gameworld = _root.createEmptyMovieClip("__reloadWorld", 7300);
    _root.暂停 = false;

    bridge.playSound = function(id:String):Void {
        delivered.push(id);
    };
    _root.播放音效 = function(id:String):Void {
        if (_root.暂停) fault = "paused cue";
        calls.push(generation+":"+man.__gunPoseProbe.reloadCue+":"+man.__reloadSounds._currentframe+":"+id);
        if (bridge.playSound !== previous) proto.playSound.call(fx,id);
    };
    var open:Function = function():Void {
        manager.beginReloadInput(man,unit);
        manager.bumpReloadGeneration(man);
        man.换弹标签 = true;
        driver.start(hand=="副手" ? "副手换弹匣" : mode=="双枪" ? "主手换弹匣" : "换弹匣");
        man.结束换弹 = function():Void { finished=true; };
        man.reloadBurden = amount;
    };
    var close:Function = function():Void {
        delete _root.onEnterFrame;
        bridge.playSound = previous;
        _root.things0Complete(rows.length, fault=="" ? 0 : 1, fault=="" ? rows.join(";") : fault+"@"+cursor+"/"+age+"/"+driver.frameIndex+"/"+calls.join("/"));
    };
    var prepare:Function = function():Void {
        if (driver != null) driver.dispose();
        if (unit != null) unit.removeMovieClip();
        if (++cursor == jobs.length) {
            close();
            return;
        }
        hand=jobs[cursor][0];
        mode=hand=="副手" ? "双枪" : hand;
        amount=jobs[cursor][1];
        kind=jobs[cursor][2];
        calls=[]; delivered=[]; commits=[];
        fx.globalVolume = kind=="mute" ? 0 : 100;
        generation=1; age=0; remaining=0; finished=false;
        unit=_root.gameworld.createEmptyMovieClip("unit"+cursor,100+cursor);
        unit.攻击模式=mode;
        unit.状态=mode+"站立";
        unit.等级=1;
        unit.重量=0;
        unit.hp=100;
        unit.被动技能={};
        unit.动作A=unit.动作B=unit.动作C=false;
        var slots:Array=["长枪","手枪","手枪2"];
        for (var i:Number=0;i<slots.length;i++) {
            var slot:String=slots[i];
            unit[slot] = {name:slot,value:{shot:kind=="empty" ? 8 : 3}};
            unit[slot+"弹匣容量"]=8;
            unit[slot+"属性"]={capacity:8,reloadPenalty:0};
        }
        man=unit.attachMovie("持枪容器-"+mode,"man",0);
    };
    _root.onEnterFrame = function():Void {
        _root.帧计时器.当前帧数=++frame;
        if (cursor<0) { prepare(); return; }
        if (++age>350) fault="timeout";
        if (fault!="") { close(); return; }
        if (age==1) {
            if (man==null || man.__reloadSounds._totalframes!=6 || man.__reloadSounds._currentframe!=1) {
                fault="missing palette";
                return;
            }
            man.__gunPoseToken={retired:false};
            man.__gunPoseProbe={};
            man.换弹匣=man.主手换弹匣=man.副手换弹匣=function():Void {
                commits.push(driver.frameIndex);
            };
            driver=new org.flashNight.arki.unit.Action.Shoot.GunReloadDriver(man,mode,false,null);
            if (kind=="partial" || kind=="empty") {
                // A controlled visual mechanism answers the rifle rack policy.
                // Native gun-mount tests cover the individual real skins.
                unit.长枪_引用=unit.createEmptyMovieClip("fixtureSkin",10);
                unit.长枪_引用.__gunParts={visualTuning:{rack:4}};
                var mechanism:Object={};
                mechanism.allowReload=function():Boolean { return true; };
                mechanism.rackCue=function(empty:Boolean):Boolean { return empty; };
                driver.useMechanisms([mechanism],null);
            }
            open();
            return;
        }
        if (pausedRack && _root.暂停) {
            // The pending key action must be suppressed, not replayed at resume.
            driver.advance(frame);
            if (driver.frameIndex!=frozen || calls.length!=3) fault="rack pause moved";
            _root.暂停=false;
            return;
        }
        if (finished) {
            if (kind=="latePause" && !pausedRack) { fault="rack not exercised";return; }
            rows.push(hand+","+amount+","+kind+","+calls.join("/")+","+delivered.join("/")+","+commits.join("/")+","+man.__reloadSounds._currentframe);
            prepare();
            return;
        }
        if (generation==1 && calls.length>0) {
            if (commits.length || calls.length!=1) {fault="unexpected opening";return;}
            pausedAt=driver.frameIndex;
            remaining=2;
            generation=2;
        }
        if (remaining>0) {
            _root.暂停=true;
            driver.advance(frame);
            if (driver.frameIndex!=pausedAt || calls.length!=1) fault="pause moved";
            _root.暂停=false;
            if (--remaining==0) {
                manager.cancelReload(man,false);
                open();
            }
            return;
        }
        man.reloadBurden=amount;
        driver.advance(frame);
        frozen=driver.frameIndex;
        driver.advance(frame);
        if (driver.frameIndex!=frozen) fault="duplicate tick";
        if (kind=="latePause" && !pausedRack && man.__reloadSounds._currentframe==4) {
            // Change pause *after* advance(), before deferred DoAction delivery.
            pausedRack=true;
            _root.暂停=true;
        }
    };
};
