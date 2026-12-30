// Real document pair + compiled AVM1 actions. Record immediately before the
// external bridge. The test never connects to the Launcher or opens a save.
_root.__soundBegin = function():Void {
    var actor:MovieClip;
    var fx:Object = {globalVolume:100};
    var proto:Object = org.flashNight.arki.audio.SoundEffectManager.prototype;
    var bridge:Object = org.flashNight.arki.audio.AudioBridge;
    var previous:Function = bridge.playSound;
    var requests:Array = [], deliveries:Array = [], rows:Array = [];
    var jobs:Array = [];
    var sword:String = "战技容器-刀剑乱舞";
    var bolt:String = "战技容器-一文字落雷";
    var group:String;
    var index:Number = -1, left:Number = 0, tick:Number = 0;
    var current:MovieClip;
    var route:Object = _root.战技路由;
    var watched:Object = {};
    var ids:Array = ["兵器1段攻击.mp3","重武器.wav","重劈.mp3","狂瀑顶.wav","sao_1.wav"];
    for (var i:Number = 0; i < ids.length; i++) watched[ids[i]] = true;
    var steps:Array;
    _root.控制目标 = "hero";
    _root.帧计时器 = {当前帧数:0};
    _root.主角函数 = {};
    _root.技能函数 = {};
    _root.装备引用配置 = {};
    _root.初始化玩家模板 = function():Void {
        this.状态改变 = function(s:String):Void {};
        this.动画完毕 = function():Void {};
        this.攻击呐喊 = function():Void {};
        this.UpdateBigSmallState = function():Void {};
        this.Z轴坐标 = this._y;
        this.gotoAndStop("容器");
        this.__initialized = true;
    };
    _root.gameworld = _root.createEmptyMovieClip("__world", 9200);
    actor = _root.gameworld.attachMovie("主角-男", "hero", 300, {兵种:"主角-男",性别:"男",状态:"容器",攻击模式:"空手",hp:1000,格斗架势:false});
    if (_root.__things0Mode == "cueEdges") {
        _root.__cueEdgeBegin(actor,route);
        return;
    }
    // During an immediate replacement the new clip can be playing F1 while
    // actor.man still resolves to the previous instance at F53. Probe the
    // actual depth first. Authored poses (dash, jump, hit) use timeline man.
    var soundFrame:Function = function():Number {
        var placed:MovieClip = actor.getInstanceAtDepth(0);
        return (typeof placed == "movieclip" && placed._name == "man") ?
            placed._currentframe : actor.man._currentframe;
    };
    bridge.playSound = function(id:String):Void {
        deliveries.push(soundFrame() + ":" + id);
    };
    _root.播放音效 = function(id:String):Void {
        if (id.indexOf("things0_") != 0 && watched[id] != true) return;
        requests.push(soundFrame() + ":" + id);
        if (bridge.playSound !== previous) proto.playSound.call(fx,id);
    };
    jobs.push(["init",0,3],["bolt",26,2],["pause",26,2],["repeat",26,2],["mute",26,2],
              ["ghost",26,2],["interrupted",25,2],["hit",0,3],["impact",120,2],["pauseHit",120,2],
              ["repeatHit",120,2],["leave",0,3]);
    // The F52 production route removes man. Also let a retained clip
    // reach F53, without advancing it a second time across the F1 seam.
    jobs.push(["blade",1,52],["bladePause",1,52],["bladeMute",1,52],
              ["detach",1,6],["cut",0,11],["bladeAgain",1,52],["bladeRoute",1,53]);
    jobs.push(["dash",42,2]);
    steps = [119,123,127,131,135,139,143,154,157,160,163,166,169,172];
    for (var d:Number=0;d<steps.length;d++) jobs.push(["dash"+steps[d],steps[d],1]);
    jobs.push(["jump",437,2],["jump83",83,1],["jump102",102,1],["leave",0,2]);
    jobs.push(["punch",2,1],["kick",4,1]);
    steps = [12,52,73,80,87,118];
    for (var k:Number=0;k<steps.length;k++) jobs.push(["kick"+steps[k],steps[k],1]);
    _root.onEnterFrame = function():Void {
        if (++tick < 100 && actor.__initialized != true) return;
        if (--left > 0) return;
        if (index >= 0) {
            rows.push([group,actor._currentframe,current._currentframe,current._totalframes,
                requests.join("/"), deliveries.join("/")].join(","));
        }
        index++;
        if (index >= jobs.length) {
            delete _root.onEnterFrame;
            bridge.playSound = previous;
            _root.战技路由 = route;
            _root.things0Complete(rows.length,0,rows.join(";"));
            return;
        }
        var job:Array = jobs[index];
        group = job[0];
        left = job[2];
        requests = [];
        deliveries = [];
        _root.暂停 = group == "pause" || group == "pauseHit" || group == "bladePause";
        fx.globalVolume = group == "mute" || group == "bladeMute" ? 0 : 100;
        _root.战技路由 = group == "bladeRoute" ? route : {};
        if (group == "dash" || group == "jump") {
            actor.gotoAndStop(job[1]);
            current = actor.man;
        } else if (group == "punch" || group == "kick") {
            var move:String = group == "kick" ? "迅驰腿1连招" : "破极拳1连招";
            current = actor.attachMovie("空手攻击容器-" + move,"man",0);
            current.gotoAndStop(job[1]);
        } else if (group.indexOf("dash") == 0 || group.indexOf("jump") == 0 || group.indexOf("kick") == 0) {
            current = actor.man;
            current.gotoAndStop(job[1]);
        } else if (group == "hit") {
            actor.状态 = "击倒";
            actor.gotoAndStop("击倒");
            current = actor.man;
        } else if (group == "impact" || group == "pauseHit" || group == "repeatHit") {
            current = actor.man;
            current.gotoAndStop(119);
            current.gotoAndStop(120);
        } else if (group == "leave") {
            actor.状态 = "容器";
            actor.gotoAndStop("容器");
        } else if (group == "cut") {
            current.removeMovieClip();
        } else if (group == "detach" || group.indexOf("blade") == 0) {
            current = actor.attachMovie(sword, "man", 0);
        } else if (group == "ghost") {
            current = actor.attachMovie(bolt, "abandoned", 1);
            current.gotoAndStop(26);
        } else if (group != "init") {
            if (group == "interrupted") actor.abandoned.removeMovieClip();
            current = actor.attachMovie(bolt, "man", 0);
            current.gotoAndStop(job[1]);
            if (group == "interrupted") current.removeMovieClip();
        }
    };
};
