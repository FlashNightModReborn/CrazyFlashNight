// Frame actions can still be pending after a routed clip's onUnload is queued.
// Listen at the production request boundary. A successor may legitimately own
// the same sound on F1, so count requests on each side of the replacement.
_root.__cueEdgeBegin = function(unit:MovieClip, route:Object):Void {
    var rows:Array = [];
    var jobs:Array = ["seek25","seek26","remove26","direct26","blade25","blade26",
                      "walk25","walk26","live26","coldBlade","bladeLive"];
    var pos:Number = 0, phase:Number = 0, ticks:Number = 0;
    var job:String, mark:Object, old:MovieClip;
    var retired:Boolean, before:Number, after:Number, aim:Number;
    var quiet:String = "一文字落雷", voice:String = "刀剑乱舞";
    var fail:String = "";
    _root.暂停 = false;
    _root.播放音效 = function(id:String):Void {
        if (id != "things0_armorfoley.wav") return;
        if (retired) after++;
        else before++;
    };
    var mount:Function = function(action:String):MovieClip {
        unit.技能名 = action;
        unit.状态 = "战技";
        var clip:MovieClip = route.载入后跳转战技容器(unit.container,unit);
        if (!clip || typeof clip.onUnload != "function" || clip.getDepth() !== 0) fail="mount";
        clip.__cueTestOwner = {};
        return clip;
    };
    _root.onEnterFrame = function():Void {
        _root.帧计时器.当前帧数 = ++ticks;
        if (ticks>250) fail="timeout";
        if (fail!="" || pos==jobs.length) {
            delete _root.onEnterFrame;
            _root.things0Complete(rows.length,fail==""?0:1,fail==""?rows.join(";"):job+"/"+fail);
            return;
        }
        if (unit.__initialized!=true) return;
        if (phase==0) {
            job=jobs[pos];
            before=after=0;
            retired=false;
            old=mount(job=="coldBlade" || job=="bladeLive" ? voice : quiet);
            mark=old.__cueTestOwner;
            aim=job.indexOf("25")>=0 ? 25 : 26;
            if (job=="bladeLive") { phase=2;return; }
            phase=1;
            if (job!="coldBlade") {
                if (job.indexOf("walk")!=0) old.gotoAndStop(25);
                return;
            }
        }
        if (phase==1) {
            if (job.indexOf("walk")==0) {
                if (old._currentframe<aim) return;
                if (old._currentframe!=aim) fail="walk frame";
            } else if (job!="coldBlade" && aim==26) old.gotoAndStop(26);
            if (unit.getInstanceAtDepth(0).__cueTestOwner !== mark) fail="owner";
            if (job!="live26") {
                retired=true;
                if (job!="direct26") old.removeMovieClip();
                if (job!="remove26") {
                    var nextClip:MovieClip=mount(job.indexOf("blade")==0?voice:quiet);
                    var live:MovieClip=unit.getInstanceAtDepth(0);
                    if (live.__cueTestOwner===mark || live.__cueTestOwner!==nextClip.__cueTestOwner) fail="successor";
                }
            }
            phase=2;
            return;
        }
        rows.push([job,before,after].join(","));
        var remaining:MovieClip=unit.getInstanceAtDepth(0);
        if (remaining!=undefined) remaining.removeMovieClip();
        pos++;
        phase=0;
    };
};
