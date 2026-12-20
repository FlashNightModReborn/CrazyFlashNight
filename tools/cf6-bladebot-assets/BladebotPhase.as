// A06。1 δ、2 γ、3 β、4 α、5 蛇夫座。分型先于 attachMovie，显示文字不参与判定。
if(Number(this.单位编号)==482 || this.单位键=="cf6.大刀机器人.蛇夫座" || this.蛇夫座变体===true) {
    bladebotPhase=5;
} else if(!(bladebotPhase>=1 && bladebotPhase<=4 && Math.floor(bladebotPhase)==bladebotPhase)) {
    bladebotPhase=1;
}
bladebotNextElement=0;

bladebotSlotFree=function(slot:Object):Boolean {
    if(slot==null || !slot.active)return true;
    var actor:MovieClip=_root.gameworld[slot.unitName];
    return !(actor.hp>0) || actor.bladebotAttackOwner!==slot;
};
bladebotBeamReady=function():Boolean {
    return (this.bladebotPhase==3 || this.bladebotPhase==5)
        && this.bladebotClock>=this.bladebotNextBeam && this.bladebotClock>=this.bladebotNextElement
        && this.bladebotSlotFree(_root.gameworld.__bladeCast);
};
bladebotReleaseSlots=function(owner:Object):Void {
    if(_root.gameworld.__bladeCast===owner)delete _root.gameworld.__bladeCast;
    var target:MovieClip=_root.gameworld[owner.target];
    if(target.__bladeDash===owner)delete target.__bladeDash;
};
bladebotArmPhase=function(owner:Object,target:MovieClip):Void {
    var action:String=owner.action,phase:Number=this.bladebotPhase;
    owner.unitName=this._name;
    owner.bladeTouched=false;
    if(action=="dash" && target!=null)target.__bladeDash=owner;
    var eligible:Boolean=phase==5 || (phase==4 && action=="cleave") || (phase==2 && action=="sweep")
        || (phase==3 && action=="beam");
    owner.powered=eligible && this.bladebotClock>=this.bladebotNextElement
        && this.bladebotSlotFree(_root.gameworld.__bladeCast);
    if(owner.powered)_root.gameworld.__bladeCast=owner;
    // 光束没有无属性的替身。外部强制切帧遇到占用时留在起手，AI 在选招时已错峰。
    owner.waiting=action=="beam" && !owner.powered;
    owner.edgeFrame=action=="cleave"?23:action=="sweep"?76:action=="dash"?50:14;
};

// 外沿只在实体最后一帧之后判一次。矩形与预警共用动作坐标，翻向随父级。
bladebotEdge=function(body:MovieClip,owner:Object,left:Number,right:Number,height:Number,side:String):Void {
    var floorY:Number=-body._y;
    var zone:MovieClip=body.createEmptyMovieClip("bladeEdge"+side,body.getNextHighestDepth());
    zone.beginFill(0,0);
    zone.moveTo(left,floorY);zone.lineTo(right,floorY);zone.lineTo(right,floorY-height);
    zone.lineTo(left,floorY-height);zone.lineTo(left,floorY);zone.endFill();
    var p:Object={x:(left+right)/2,y:floorY-height/2};
    body.localToGlobal(p);_root.gameworld.globalToLocal(p);
    var heavy:Boolean=owner.action=="cleave";
    _root.子弹区域shoot传递({声音:"",霰弹值:1,子弹散射度:0,发射效果:"",
        子弹种类:"近战子弹",子弹威力:this.空手攻击力*(heavy?0.55:0.4),子弹速度:0,
        Z轴攻击范围:30,击中地图效果:"",发射者:this._name,shootX:p.x,shootY:p.y,shootZ:this.Z轴坐标,
        击倒率:0,击中后子弹的效果:"空手攻击火花",水平击退速度:2,垂直击退速度:0,区域定位area:zone,
        伤害类型:"魔法",魔法伤害属性:heavy?"波":"冲",
        bladebotAction:owner.action,bladebotHitFrame:owner.edgeFrame});
};

// 提示与爆发分离：F1 留空，F2-4 为裂纹预警，F5-32 为与判定等高的 7 帧释放波/风刃。
bladebotBand=function(body:MovieClip,owner:Object,lamp:MovieClip,x:Number,width:Number,height:Number,frame:Number):Void {
    var n:Number=frame-owner.edgeFrame;
    lamp._y=-body._y;
    if(n<0){
        var palette:Number=this.bladebotPhase==5?4:owner.action=="cleave"?2:3;
        var t:Number=(n+12)/11;
        if(t<0)t=0;else if(t>1)t=1;
        if(lamp._currentframe!=palette)lamp.gotoAndStop(palette);
        // 爆发前一帧（n==-1）伏低向判定中心收紧并闪烁，强化出招蓄势。
        var snapX:Number=n==-1?0.90:(1.20-0.18*t);
        var snapY:Number=n==-1?0.86:(0.36+0.42*t);
        var pulse:Number=((n&1)==0)?1.0:0.86;
        lamp._x=x+width*(1-snapX)*0.5;
        lamp._xscale=width*snapX*100/60;
        lamp._yscale=height*snapY*100/120;
        lamp._alpha=n==-1?100:Math.round((34+t*56)*pulse);
        return;
    }
    if(n>=7 || owner.bladeTouched){
        if(lamp._currentframe!=1)lamp.gotoAndStop(1);
        return;
    }
    var red:Boolean=this.bladebotPhase==5;
    var base:Number=owner.action=="cleave"?(red?12:5):(red?26:19);
    var targetFrame:Number=base+n;
    var sign:Number=width>=0?1:-1;
    if(lamp._currentframe!=targetFrame)lamp.gotoAndStop(targetFrame);
    // 爆发帧按 1:1 比例居中对齐判定区，避免冲刺/横扫风刃被横向压扁。
    lamp._x=x+width*0.5-sign*30;
    lamp._xscale=sign*100;
    lamp._yscale=height*100/120;
    lamp._alpha=100;
};

// 恢复 R11 六层刀光结构（零滤镜）；未充能走首帧钢色并保持外弧空白，唯一充能槽点亮外弧与旋风。
bladebotSpinLight=function(body:MovieClip,owner:Object,frame:Number):Void {
    if(!owner.powered || owner.broken)return;
    var red:Boolean=this.bladebotPhase==5;
    var isDash:Boolean=owner.action=="dash";
    var palette:Number=red?3:2;
    var edge:MovieClip=body.bladeInner;
    if(edge!=null && edge._currentframe!=palette)edge.gotoAndStop(palette);
    var ghost:MovieClip=body.bladeGhost;
    if(ghost!=null && ghost._currentframe!=palette)ghost.gotoAndStop(palette);
    var bg:MovieClip=body.bladeBodyGhost;
    if(bg!=null && bg._currentframe!=palette)bg.gotoAndStop(palette);
    // 严禁对时间轴位移剪辑写 _alpha/_x/_y/_xscale/_yscale/_rotation：
    // AVM1 会置位 isScriptMoved，将 PlaceObject 矩阵永久冻结在首帧位置。
    // 横扫/冲刺两档透明度已烘焙到刀光外弧（与残影）的 F2-5 帧，仅用 gotoAndStop 切换。
    var arcFrame:Number=(isDash?3:1)+(red?2:1);
    var arc:MovieClip=body.bladeArc;
    if(arc!=null && arc._currentframe!=arcFrame)arc.gotoAndStop(arcFrame);
    var arcG:MovieClip=body.bladeArcGhost;
    if(arcG!=null && arcG._currentframe!=arcFrame)arcG.gotoAndStop(arcFrame);
    var dw:MovieClip=body.bladeDashWind;
    if(dw!=null){
        if(red && isDash){
            dw.gotoAndStop(((frame-1)%6)+2);
            dw._alpha=frame>50?Math.max(0,(54-frame)*25):100;
        }else if(dw._currentframe!=1){
            dw.gotoAndStop(1);
        }
    }
    var wind:MovieClip=body.bladeWind;
    if(wind==null)return;
    // 牙通牙内建双色帧：F1 留空，F2-66 青色（γ），F67-131 血绯（蛇夫座）。
    wind.gotoAndStop((red?65:0)+frame-14);
    wind._alpha=frame>=76?Math.max(0,(80-frame)*20):100;
};

// 切帧时随身体同步点亮，避免把旧帧颜色留到下一张关键帧。
bladebotLight=function(body:MovieClip):Void {
    var owner:Object=this.bladebotAttackOwner;
    if(owner==null || body.bladebotToken!==owner.token || owner.waiting || owner.broken)return;
    var frame:Number=body._currentframe,phase:Number=this.bladebotPhase;
    if(owner.powered && body.bladeLampF!=null) {
        if(owner.action=="cleave")this.bladebotBand(body,owner,body.bladeLampF,191.797,60,120,frame);
        if(owner.action=="sweep"){
            this.bladebotBand(body,owner,body.bladeLampF,275,48,150,frame);
            this.bladebotBand(body,owner,body.bladeLampB,-305,-48,150,frame);
        }
        if(owner.action=="dash")this.bladebotBand(body,owner,body.bladeLampF,270,40,135,frame);
    }
    if(owner.action=="sweep" || owner.action=="dash")this.bladebotSpinLight(body,owner,frame);
    if(owner.action=="cleave" && frame>=20 && frame<=22 && body.bladeChop!=null){
        var cf:Number=(owner.powered?(phase==5?6:3):0)+(frame-19);
        if(body.bladeChop._currentframe!=cf)body.bladeChop.gotoAndStop(cf);
    }
    if(phase==4 && owner.action=="dash" && frame<=5)body.bladePart892.gotoAndStop(frame>=2 && frame<=4?frame+4:4);
    if(owner.action=="beam"){
        var bPal:Number=phase==5?2:1;
        body.bladePart898.gotoAndStop(frame<15?(phase==3?6:7):phase);
        if(body.bladeEyeGlow!=null && body.bladeEyeGlow._currentframe!=bPal)body.bladeEyeGlow.gotoAndStop(bPal);
        if(body.bladeChargeRing!=null && body.bladeChargeRing._currentframe!=bPal)body.bladeChargeRing.gotoAndStop(bPal);
        if(body.bladeChargeFx!=null && frame>=2 && frame<=13){
            var chf:Number=(phase==5?12:0)+(frame-1);
            if(body.bladeChargeFx._currentframe!=chf)body.bladeChargeFx.gotoAndStop(chf);
        }
        var bv:MovieClip=body.bladebotBeamVisual;
        if(bv!=null && frame>=14 && frame<=25){
            var bf:Number=(phase==5?12:0)+(frame-13);
            if(bv._currentframe!=bf)bv.gotoAndStop(bf);
        }
        if(frame==14 && body.bladeCue!=null)body.bladeCue.clear();
    }
    if(owner.action=="cleave" && owner.powered && phase==5) {
        body.bladePart899.gotoAndStop(frame>=9 && frame<=25?6:5);
        body.bladePart898.gotoAndStop(frame>=9 && frame<20?8:5);
    }
};

bladebotPaint=function(body:MovieClip,owner:Object,frame:Number):Void {
    var action:String=owner.action;
    var full:Boolean=owner.powered && !owner.broken;
    if(action=="beam") {
        var isRed:Boolean=this.bladebotPhase==5;
        var fx:MovieClip=body.bladeCue;
        if(fx==null)fx=body.createEmptyMovieClip("bladeCue",body.getNextHighestDepth());
        fx.clear();
        if(frame<14) {
            var t:Number=(frame-1)/12;
            if(t<0)t=0;else if(t>1)t=1;
            var cDeep:Number=isRed?0x200108:0x095FD4;
            var cMid:Number=isRed?0xFF1C3A:0x38E8FF;
            var cHot:Number=isRed?(frame>=11?0xFFF9EE:0xFFD466):0xF6FFFF;
            fx._x=7.1;fx._y=-31.9;fx._rotation=owner.beamAngle;
            // 三层收缩激光瞄准丝 + F13 发射前压缩闪光。
            var snap:Boolean=frame==13;
            fx.lineStyle(snap?7.0:(5.8-3.0*t),cDeep,snap?72:(36+30*t));
            fx.moveTo(0,0);fx.lineTo(632,0);
            fx.lineStyle(snap?3.8:(2.6-1.2*t),cMid,snap?98:(54+40*t));
            fx.moveTo(0,0);fx.lineTo(632,0);
            if(frame>=6){
                fx.lineStyle(snap?2.2:1.1,cHot,frame>=11?100:68);
                fx.moveTo(0,0);fx.lineTo(632,0);
            }
            if(frame>=2 && frame<=12){
                if(isRed){
                    // 蛇夫座：双蛇螺旋收束丝（绯红+熔金交替向中轴绞紧）。
                    var amp:Number=(1-t)*(1-0.25*t)*24;
                    var segW:Number=76;
                    for(var arm:Number=0;arm<2;arm++){
                        var sgn:Number=arm==0?1:-1;
                        var off:Number=((frame*24)%segW);
                        fx.lineStyle(arm==0?1.6:1.2,arm==0?0xFF1C3A:0xFFD466,arm==0?(38+36*t):(30+40*t));
                        fx.moveTo(0,0);
                        for(var si:Number=0;si<8;si++){
                            var x1:Number=si*segW+segW-off;
                            if(x1>610)break;
                            var xm:Number=x1-segW*0.5;
                            var fadeE:Number=1-x1/680;
                            var wave:Number=((si&1)==0?1:-1)*sgn*amp*fadeE;
                            if(xm>6)fx.curveTo(xm,wave,x1,0);
                            else fx.lineTo(x1,0);
                        }
                    }
                }else{
                    var spread:Number=(1-t)*44;
                    fx.lineStyle(1,cMid,30+34*t);
                    fx.moveTo(0,0);fx.lineTo(260,-spread);
                    fx.moveTo(0,0);fx.lineTo(260,spread);
                }
                // 沿光束轴高速向目镜回收的锁焦刻度。
                for(var ti:Number=0;ti<3;ti++){
                    var tx:Number=580-((frame*58+ti*190)%540);
                    var th:Number=(1-t)*10+4;
                    fx.lineStyle(1.4,cHot,48+38*t);
                    fx.moveTo(tx,-th);fx.lineTo(tx-5,0);fx.lineTo(tx,th);
                }
            }
        }
        if(frame==15)this.bladebotReleaseSlots(owner);
        return;
    }
    if(action=="dash" && frame==1)this.bladebotSpinLight(body,owner,frame);
    if(!full)return;
    var hit:Number=owner.edgeFrame;
    if(frame==hit && !owner.bladeTouched) {
        if(action=="cleave")this.bladebotEdge(body,owner,191.797,251.797,120,"F");
        if(action=="sweep"){
            this.bladebotEdge(body,owner,275,323,150,"F");
            this.bladebotEdge(body,owner,-353,-305,150,"B");
        }
        if(action=="dash")this.bladebotEdge(body,owner,270,310,135,"F");
    }
    if(frame==hit+1)this.bladebotReleaseSlots(owner);
};
