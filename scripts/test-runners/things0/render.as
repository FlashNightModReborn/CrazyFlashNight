import flash.display.*;
import flash.geom.*;

// Compare an identical ordered list of symbol/frame pairs in two isolated projectors.
// Sampling is synchronous, before the game would advance or inject its combat services.
_root.__sample = function(id:String, frame:Number):String {
    var c:MovieClip = _root.gameworld.attachMovie(id, "clip" + _root.__index, 1);
    if (typeof c != "movieclip") return "missing";
    var count:Number = c._totalframes;
    c.gotoAndStop(frame);
    var b:BitmapData = new BitmapData(128,128,true,0);
    b.draw(c,new Matrix(0.102,0,0,0.102,64,76));
    var pixels:Number = 0;
    var sum:Number = 0;
    var h:Number = 0;
    var x:Number, y:Number, value:Number;
    for (y=0;y<128;y++) {
        for (x=0;x<128;x++) {
            value = b.getPixel32(x,y);
            if (value != 0) {
                pixels++;
                sum += value >>> 24;
                h = ((h*31) ^ (value + y*128+x)) | 0;
            }
        }
    }
    var answer:String = [count,c._currentframe,pixels,sum,h].join(",");
    b.dispose();
    c.removeMovieClip();
    return answer;
};
_root.__next = function():Void {
    var row:Array = _root.__list[_root.__index].split("|");
    var sample:String = _root.__sample(row[0], Number(row[1]));
    _root.__rows.push(sample);
    if (++_root.__index < _root.__list.length) return;
    delete _root.onEnterFrame;
    var result:LoadVars = new LoadVars();
    result.run = _root.__cfg.run;
    result.version = System.capabilities.version;
    result.passed = _root.__rows.length;
    result.failed = 0;
    result.details = _root.__rows.join(";");
    result.mode = _root.__cfg.mode;
    result.terminal = "complete";
    _root.__ack = new LoadVars();
    _root.__ack.onLoad = function(ok:Boolean):Void { if (ok) fscommand("quit"); };
    result.sendAndLoad("result",_root.__ack,"POST");
};
_root.__cfg = new LoadVars();
_root.__cfg.onLoad = function(ok:Boolean):Void {
    if (!ok || _root._url.indexOf("http://127.0.0.1:") != 0 || !this.run || !this.cases) return;
    _root.__rows = [];
    _root.__index = 0;
    _root.__list = this.cases.split(";");
    _root.gameworld = _root.createEmptyMovieClip("__world",9200);
    _root.onEnterFrame = _root.__next;
};
_root.__cfg.load("t0args.txt");
