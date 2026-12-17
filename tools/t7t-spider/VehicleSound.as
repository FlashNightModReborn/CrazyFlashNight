// 两库使用同一套动作音。只在真实世界收声，同拍齐射和双车落地不按弹丸/乘员叠音。
// 屏外弹落在镜头内时，由落点而非发射者决定距离。所有声音都走游戏音效开关。
vehicleCue=function(id:String,interval:Number,at:Number):Void {
    var w:MovieClip=this._parent;
    if(w!==_root.gameworld || _root.暂停 || _root.场景转换中 || w.__stageIntroExecutionHeld===true ||
       w.__combatAdmitted===false || w.关卡结束===true || typeof _root.播放音效!="function")return;
    var sx:Number=w._x+(at==undefined?this._x:at)*w._xscale*.01;
    if(sx< -64 || sx>Stage.width+64)return;
    var last:Object=w.__dzCues;
    if(last==undefined){
        last={};w.__dzCues=last;
        _global.ASSetPropFlags(w,["__dzCues"],1,false);
    }
    var now:Number=_root.帧计时器.当前帧数;
    var elapsed:Number=now-last[id];
    if(last[id]!=undefined && elapsed>=0 && elapsed<(interval>0?interval:2))return;
    last[id]=now;
    _root.播放音效(id);
};
