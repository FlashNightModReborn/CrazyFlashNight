// Observe the genuine holder → attachment → placement → deferred load path.
// Each run starts a new FP20 process, with a real hero from the two RSL entries.
import org.flashNight.arki.unit.UnitComponent.Dressup.*;
import org.flashNight.neur.Event.*;

_root.__cleanStats=function():Void {
    _root.__stat={calls:0,success:0,sync:0,ready:0,body:0,bodySkin:0};
};
_root.__done=function():Void {
    delete _root.onEnterFrame;
    _root.things0Complete(_root.__rows.length,_root.__actor._totalframes==506 ? 0 : 1,_root.__rows.join(";"));
};
_root.__record=function(u:MovieClip):Void {
    var m:MovieClip=u.man;
    var s:Object=_root.__stat;
    var frame:Number=0,start:Number=1,code:Number=0;
    if(typeof m=="movieclip" && m._parent===u) {
        if(m.__observedId==undefined)m.__observedId=++_root.__serial;
        code=m.__observedId;
        frame=m._currentframe;
        if(m.__gaitFirst!=undefined)start=m.__gaitFirst;
    }
    var bound:Number=typeof u.身体_引用=="movieclip" && u.身体_引用._width>0?1:0;
    _root.__rows.push([_root.__pos-1,_root.__elapsed,u._currentframe,frame,frame-start+1,start,code,
        s.calls,s.success,s.body,s.bodySkin,s.sync,s.ready,bound].join(","));
    _root.__cleanStats();
};
_root.__drive=function():Void {
    var u:MovieClip=_root.__actor;
    if(u.__prepared!==true){if(++_root.__clock>100)_root.__done();return;}
    if(_root.__pos>0){
        _root.__record(u);
        _root.__elapsed++;
        if(_root.__elapsed<_root.__duration)return;
    }
    if(_root.__pos>=_root.__program.length){_root.__done();return;}
    var cmd:Array=_root.__program[_root.__pos++];
    _root.__elapsed=0;
    _root.__duration=cmd[1];
    if(cmd[0]=="edge") {
        if(cmd[3]=="unset")delete u.格斗架势;
        else u.格斗架势=cmd[3]=="on";
        var start:Number=u.man.__gaitFirst==undefined?1:u.man.__gaitFirst;
        u.man.gotoAndPlay(start+Number(cmd[2])-1);
    } else if(cmd[0]=="number"){
        u.状态=cmd[2];
        u.gotoAndStop(Number(cmd[3]));
    } else {
        u.状态=cmd[0];
        u.gotoAndStop(cmd[0]);
    }
};
_root.__wardrobeBegin=function(config:Object):Void {
    var parts:Array=config.cases.split("|");
    var fam:String=parts[0],sex:String=parts[1],kind:String=parts[2];
    _root.__rows=[];
    _root.__program=[];
    _root.__clock=0;
    _root.__serial=0;
    _root.__pos=0;
    _root.__cleanStats();
    _root.控制目标="hero";
    _root.帧计时器={当前帧数:0};
    _root.主角函数={};
    _root.技能函数={};
    _root.武器变形键=253;
    _root.装备引用配置={};
    _root.装备引用配置.配置装扮=function(mc:MovieClip,cfg:String,item:String,ref:String):MovieClip {
        var s:Object=_root.__stat;
        s.calls++;
        if(ref=="身体_引用")s.body++;
        var sk:MovieClip=DressupReferenceManager.attach(mc,cfg,item,ref);
        if(typeof sk=="movieclip" && sk._parent===mc){s.success++;if(ref=="身体_引用")s.bodySkin++;}
        return sk;
    };
    _root.初始化玩家模板=function():Void {
        this.syncRefs={};
        this.dispatcher=new EventDispatcher();
        this.身体=this.性别+"变装-Codex-统合61式胸甲身体";
        DressupSubscriber.onPlacement(this,"身体_引用",function(who:MovieClip):Void {
           _root.__stat.sync++;
        },this);
        DressupSubscriber.onReady(this,"身体_引用",function(who:MovieClip):Void {
           _root.__stat.ready++;
        },this);
        this.状态改变=function(s:String):Void {};
        this.读取当前飞行状态=function():Void {};
        this.存储当前飞行状态=function():Void {};
        this.跑步音效=function(n:Number):Void {};
        this.gotoAndStop("容器");
        this.__prepared=true;
    };
    var idle:String=fam+"站立",walk:String=fam+"行走",runLabel:String=fam+"跑";
    if(parts[3]=="mid"){
        _root.__program=[["容器",3],[idle,4],["number",3,walk,Number(parts[4])],[walk,4],
            ["number",3,runLabel,Number(parts[5])],[runLabel,4],[idle,3]];
    }else if(parts[3]=="pulse"){
        _root.__program=[["容器",3]];
        for(var z:Number=1;z<=8;z++)_root.__program.push([walk,z],[runLabel,3],[idle,3]);
    }else if(parts[3]=="walks"){
        _root.__program=[["容器",3],[walk,4],[runLabel,4],[idle,4],[walk,4],[idle,4],[runLabel,4],
            ["空手跳",3],[walk,4],["被击",3],[runLabel,4],["倒地",3],[walk,4],["容器",3],[runLabel,4],
            ["容器",3],[idle,4],["容器",3],["number",4,walk,Number(parts[4])]];
    }else if(parts[3]=="edges"){
        for(var j:Number=0;j<3;j++) {
            var flag:String=["off","on","unset"][j];
            _root.__program.push(["容器",2],[idle,3],["edge",8,Number(parts[4]),flag]);
        }
        if(fam=="兵器"){
            _root.__program.push(["容器",2],[walk,3],["edge",7,122,"off"],["容器",2],[runLabel,3],["edge",7,112,"off"]);
        }
    }else {
        _root.__program=[["容器",2],[idle,Number(parts[4])],[walk,Number(parts[5])],[runLabel,Number(parts[6])]];
    }
    _root.gameworld=_root.createEmptyMovieClip("__world",9200);
    _root.__actor=_root.gameworld.attachMovie("主角-男","hero",300,{兵种:"主角-男",性别:sex,兵器动作类型:kind,状态:"容器",
        攻击模式:fam,hp:1000,Z轴坐标:300,_x:300,_y:300,被动技能:{},格斗架势:false});
    _root.onEnterFrame=_root.__drive;
};
