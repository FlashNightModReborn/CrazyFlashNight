import flash.display.*;
import flash.geom.*;

// Exercise the shared, exported player itself in the same FP20 movie on both sides.
// The controller spies never call 状态改变. Each frame below is an explicit test input.
_root.__finishMotion = function():Void {
    delete _root.onEnterFrame;
    var result:LoadVars = new LoadVars();
    result.run = _root.__cfg.run;
    result.mode = _root.__cfg.mode;
    result.version = System.capabilities.version;
    result.terminal = "complete";
    result.details = _root.__rows.join(";");
    result.passed = _root.__rows.length;
    result.failed = 0;
    result.toggles = _root.__toggles;
    result.wrongOwner = _root.__wrongOwner;
    result.randomEntries = _root.__randomEntries.join(",");
    result.loaded = _root.__serial;
    _root.__ack = new LoadVars();
    _root.__ack.onLoad = function(ok:Boolean):Void { if(ok) fscommand("quit"); };
    result.sendAndLoad("result",_root.__ack,"POST");
};
_root.__captureMotion = function(u:MovieClip):String {
    var m:MovieClip = u.man;
    if (typeof m != "movieclip" || m._parent !== u || m._name != "man") return "missing";
    if (m.__inspectionId == undefined) m.__inspectionId = ++_root.__serial;
    var b:BitmapData = new BitmapData(128,128,true,0);
    b.draw(m,new Matrix(0.102,0,0,0.102,64,76));
    var count:Number = 0, h:Number = 0;
    for(var y:Number=0;y<128;y++) {
        for(var x:Number=0;x<128;x++) {
            var v:Number = b.getPixel32(x,y);
            if(v!=0) {
                count++;
                h = ((h*31) ^ (v + y*128+x)) | 0;
            }
        }
    }
    b.dispose();
    var first:Number = m.__gaitFirst == undefined ? 1 : m.__gaitFirst;
    var depthZero:MovieClip = u.getInstanceAtDepth(0);
    var row:String = [u._currentframe,m._currentframe-first+1,m.getDepth(),m.__inspectionId,
        Math.round(m._x*20),Math.round(m._y*20),Math.round(m._xscale*655.36),Math.round(m._yscale*655.36),
        count,h,u.__calls,u.__steps,u.__fly,typeof u.暂时刚体控制器=="movieclip"?1:0,
        typeof u.控制块=="movieclip"?1:0,depthZero._name=="man"?1:0,first].join(",");
    u.__calls=0;
    return row;
};
_root.__tickMotion = function():Void {
    var u:MovieClip = _root.gameworld.hero;
    if (u.__entered !== true) return;
    if (_root.__at > 0) {
        if (_root.__checkHit) {
            // The stock load event randomly chooses 空手0 or 空手1. Record
            // that native result, then exercise each branch deterministically.
            _root.__randomEntries.push(u.man._currentframe);
            _root.__checkHit=false;
            u.man.gotoAndPlay(_root.__hitPose);
            u.__calls=0;
            return;
        }
        _root.__rows.push(_root.__captureMotion(u));
        if (--_root.__left > 0) return;
    }
    if (_root.__at == _root.__journey.length) {
        _root.__finishMotion();
        return;
    }
    var segment:Array = _root.__journey[_root.__at++];
    _root.__left = segment[1];
    _root.__checkHit = segment[0]=="躲闪" || segment[0]=="被击";
    u.状态 = segment[0];
    u.gotoAndStop(segment[0]);
};
_root.__cfg = new LoadVars();
_root.__cfg.onLoad = function(ok:Boolean):Void {
    if (!ok || _root._url.indexOf("http://127.0.0.1:")!=0 || !this.run || !this.cases) return;
    var setup:Array = this.cases.split("|");
    var family:String = setup[0];
    _root.__rows = [];
    _root.__randomEntries = [];
    _root.__serial = 0;
    _root.__at = 0;
    _root.__wrongOwner = 0;
    _root.__toggles = 0;
    _root.控制目标 = "hero";
    _root.武器变形键 = 86;
    _root.帧计时器 = {当前帧数:0};
    _root.装备引用配置 = {};
    _root.主角函数 = {};
    _root.技能函数 = {};
    _root.__observe = function():Void {
        if (this._parent !== _root.gameworld.hero || this._name != "控制块") _root.__wrongOwner++;
        this._parent.__calls++;
    };
    _root.主角函数.拳刀行走状态机 = _root.__observe;
    _root.主角函数.手雷行走状态机 = _root.__observe;
    _root.主角函数.持枪行走状态机 = _root.__observe;
    _root.主角函数.双枪行走状态机 = _root.__observe;
    _root.发布消息 = function(text:String):Void {
        if (text.indexOf("手雷抛出模式切换为")==0) _root.__toggles++;
    };
    _global.ASSetPropFlags(Key,["isDown"],0,7);
    Key.isDown = function(k:Number):Boolean { return k==86; };
    _global.ASSetPropFlags(Key,["isDown"],7,0);
    _root.初始化玩家模板 = function():Void {
        this.__calls=0;
        this.__steps=0;
        this.__fly=0;
        this.状态改变 = function(label:String):Void {};
        this.读取当前飞行状态 = function():Void { this.__fly++; };
        this.跑步音效 = function(n:Number):Void { this.__steps++; };
        this.gotoAndStop("容器");
        this.__entered=true;
    };
    _root.__journey = [[family+"站立",7],[family+"行走",51],[family+"跑",47],
        [family+"行走",6],[family+"站立",8],[family+"跑",5],[family+"站立",4]];
    if (setup[3]=="walk") _root.__journey.unshift([family+"行走",5]);
    if (setup[3]=="run") _root.__journey.unshift([family+"跑",5]);
    if (setup[3]=="hit0" || setup[3]=="hit1") {
        _root.__hitPose = setup[3]=="hit0" ? "空手0" : "空手1";
        _root.__journey = [["空手站立",3],["空手跳",3],["拾取",3],["躲闪",3],["被击",3],[79,1],
            ["击倒",1],[81,1],[82,1],[83,1],[84,1],[85,1],[86,1],[87,1],[88,1],["倒地",3],
            ["空手站立",4],["空手冲击",3],["乘骑",2],["被投",2],["挂机",2],["空手站立",4]];
    }
    if (setup[3]=="guns") {
        _root.__journey = [];
        var names:Array=["长枪","手枪","手枪2","双枪"];
        for(var i:Number=0;i<names.length;i++) {
            _root.__journey.push([names[i]+"站立",4],[names[i]+"行走",4],[names[i]+"跑",4],[names[i]+"站立",4]);
        }
    }
    _root.gameworld = _root.createEmptyMovieClip("__world",9200);
    _root.gameworld.attachMovie("主角-男","hero",300,{兵种:"主角-男",性别:setup[1],兵器动作类型:setup[2],
        状态:"容器",攻击模式:family,hp:1000,Z轴坐标:300,_x:300,_y:300,被动技能:{},格斗架势:false});
    _root.onEnterFrame = _root.__tickMotion;
};
_root.__cfg.load("t0args.txt");
