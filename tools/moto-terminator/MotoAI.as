// 猎杀摩托。根时间轴保留素材预览标签，实战在同一个行驶骨架上连续采样。
stop();
x轴攻击范围=0;y轴攻击范围=25;x轴保持距离=245;攻击欲望=3;命中率=36;击中效果="火花";
男_攻击呐喊_库=[];男_中招呐喊_库=[];男_击倒呐喊_库=[];
女_攻击呐喊_库=[];女_中招呐喊_库=[];女_击倒呐喊_库=[];
if(typeof(_root.初始化敌人模板)=="function"){
    初始化敌人模板=_root.初始化敌人模板;
    初始化敌人模板();
}
gotoAndStop("空手站立");
area._visible=motoContact._visible=false;
man.innerFront._visible=man.innerRear._visible=false;
刚体=true;免疫击退=true;
x轴攻击范围=0;
if(unitAI.data!=null)unitAI.data.xrange=0;
motoBaseFace=方向改变;
motoFace=_xscale<0?-1:1;
motoKey=是否为敌人?"__motoEnemy":"__motoAlly";
this.vehicleInit(false);
motoJoin();
motoSpecial.gotoAndStop(1);motoSpecial._visible=false;
motoTrace=createEmptyMovieClip("motoTrace",getNextHighestDepth());
motoTrick="";
motoPattern=["vault","slam","rush","up","tail","flat","vault","burst"];
motoPlan="";motoAirReady=0;
motoAge=0;motoClock=0;motoSpeed=0;motoSpin=0;motoPitch=0;motoAim=0;motoFlash=0;
motoTurns=0;motoDead=0;motoBlock=0;
motoMode="roll";motoReady=4+9*motoSlot;motoPass=0;motoRuns=0;
motoPivot=motoCue.turn/2-2;
motoLead=(Math.PI*0.5-motoPivot*Math.PI/motoCue.turn)/Math.sin(motoPivot*Math.PI/motoCue.turn);
motoNextRush=0;motoMayFall=false;motoTilt=0;motoYaw=1;
motoSurge=0;motoPulse=0;motoPack=0;motoPackStart=-100;motoSurgeCount=0;motoCoverCount=0;motoCoverAt=0;motoDischarge=false;
motoCoverUntil=0;motoRescue=false;motoMark="";
motoFell=false;motoSlip=0;motoDriftX=motoDriftZ=0;motoFallCause="";
motoSeen=0;motoWide=false;motoOuter=false;motoTriple=false;
motoRecoveryAt=0;motoGripAt=0;
motoFacingSet=false;motoSize=0.68;
motoSteer=0;motoBank=0;motoLoad=0;motoBanked=false;

方向改变=function(dir:String):Void {
    // 方向只由轮迹换向点接管，禁止仇恨切换直接水平翻转整车。
};
状态改变=function(state:String):Void {
    if(state=="消失"){
        this.vehicleClearShards();this.motoLeave(this.hp<=0);this.gotoAndStop(this.状态=state);
    }else if(this.hp<=0 && this.motoDead==0){
        this.motoLeave(true);this.motoTrace.clear();
        this.motoSpecial._visible=false;this.motoSpecial.gotoAndStop(1);
        this.motoDead=1;this.状态="血腥死";this.motoMode="death";
        this.gotoAndStop("爆裂死");this.man.gotoAndStop(1);
    }
};
motoSet=function(mode:String):Void {
    this.motoMode=mode;this.motoAge=0;
    if(mode=="wind")this.vehicleCue("dz_rush.wav",10);
    else if(mode=="slide")this.vehicleCue("dz_tumble.wav",6);
    else if(mode=="rise")this.vehicleCue("dz_servo.wav",6);
};
// 遭到密集连击时，另一辆仍在场的侵略摩托来解围。只预定下一次接触，保留共用冷却和动作前摇。
motoPrime=function():Void {
    this.motoSurge=this.motoClock+150;
    if(this.motoMode=="roll" && this.motoPass==0)this.motoPlan="";
};
// 独立资源只订阅单位自身的 hit。命中结果由 asLoader 判定，几何碰撞和闪避不吃掉反击机会。
motoOnHit=function(victim:MovieClip,source:MovieClip,projectile:Object,collision:Object,result:Object):Void {
    if(victim!==this || this._parent!==_root.gameworld || this.hp<=0 || this.motoDead>0
        || source==null || source===this || _root.暂停)return;
    if(!_global.org.flashNight.arki.component.Damage.DamageResult.hasActualHit(result))return;
    // 短时间的实际命中给飞轮蓄能，分身/召唤物不以本体距离过滤。翻车后保留玩家输出窗口。
    if(!source.hkEmitter && this.motoSolo && this.motoClock>=this.motoPulse){
        if(this.motoClock-this.motoPackStart>12){
            this.motoPackStart=this.motoClock;this.motoPack=0;
        }
        this.motoPack++;
        if(this.motoPack>=3){
            this.motoPack=0;this.motoPulse=this.motoClock+51;
            this.motoPrime();this.motoSurgeCount++;
            var other:MovieClip=this._parent[this.motoBuddy];
            if(other.hp>0 && other.motoSolo && other.motoPair===this.motoPair
                    && other.motoClock>=other.motoCoverAt && !other.motoDischarge){
                other.motoCoverAt=other.motoClock+105;
                other.motoCoverUntil=other.motoClock+120;
                // 连击可由分身发出。只在产生源仍是同一世界、同一阵营的活对手时追击原主。
                var owner:MovieClip=this._parent[source.产生源];
                var marked:MovieClip=owner.hp>0 && owner._parent===this._parent
                    && owner.是否为敌人==source.是否为敌人?owner:source;
                other.motoMark=marked._name;
                other.motoPrime();other.motoCoverCount++;
            }
            if(this.motoMode!="slide" && this.motoMode!="down" && this.motoMode!="rise"){
                _root.技能函数.霸体减伤(this,86,45,"飞轮");
            }
        }
    }
    if(!this.motoMayFall)return;
    // 能源尚足时允许顶住迎面的小擦碰。收招和冲锋落空仍可被玩家抓住。
    if(!this.vOffline && this.motoMode=="turn")return;
    this.motoFallCause=this.motoMode=="trick"?"recover":"intercept";this.motoMayFall=false;
    this.motoFell=true;
};
dispatcher.subscribe("hit",motoOnHit,this);

motoMove=function(dx:Number,dz:Number):Void {
    if(this.vClock<this.vLockUntil && this.motoMode!="slide")return;
    var remain:Number=Math.abs(dx), step:Number;
    while(remain>0.01){
        step=Math.min(6,remain);this.移动(dx<0?"左":"右",step);remain-=step;
    }
    if(Math.abs(dz)>0.03)this.移动(dz<0?"上":"下",Math.min(8,Math.abs(dz)));
};
motoSend=function(contact:Boolean,side:String,pose:Array):Void {
    var world:MovieClip=this._parent;
    var sx:Number=world._x+this._x*world._xscale*0.01;
    if(sx<0 || sx>Stage.width)return;
    var p:Object={x:0,y:0};
    if(contact){
        if(pose==undefined){
            this.motoContact._x=14;this.motoContact._y=-82;
            this.motoContact._xscale=360;this.motoContact._yscale=316;
            p.x=62;p.y=-41;
        }else{
            var scale:Number=this.motoSize;
            this.motoContact._x=pose[0]*scale;this.motoContact._y=pose[1]*scale;
            this.motoContact._xscale=4*(pose[2]-pose[0])*scale;
            this.motoContact._yscale=4*(pose[3]-pose[1])*scale;
            p.x=0.5*(pose[0]+pose[2])*scale;p.y=0.5*(pose[1]+pose[3])*scale;
        }
        this.localToGlobal(p);
    }else if(pose!=undefined){
        p.x=pose[0];p.y=pose[1];this.motoSpecial.localToGlobal(p);
    }else{
        var port:MovieClip=this.man[side];
        if(port==null)return;
        p.x=89;
        port.localToGlobal(p);
    }
    world.globalToLocal(p);
    var b:Object={声音:"",霰弹值:1,子弹散射度:0,发射效果:"",
        子弹种类:contact?"近战子弹":"加强普通子弹",子弹速度:contact?0:38,
        子弹威力:this.空手攻击力*(contact?0.85:(this.motoSolo || this.motoGuard?0.26:0.18)),Z轴攻击范围:24,
        发射者:this._name,产生源:this._name,shootX:p.x,shootY:p.y,shootZ:this.Z轴坐标,
        命中率:this.命中率,不硬直:!contact,击倒率:contact?10:80,水平击退速度:contact?5:0,垂直击退速度:0,
        击中后子弹的效果:"火花",击中地图效果:"",伤害类型:"物理"};
    if(contact){
        // 锁线后的高速接触有独立冲量。百分比项只取当前生命，随受伤衰减。
        b.百分比伤害=this.motoMode=="rush"?22:18;
        b.子弹威力*=this.vOffline?4.1:4.8;
        b.伤害类型="破击";b.魔法伤害属性="首领";
        if(this.motoDischarge){
            // 优先提高反击的固定威力，残血目标仍能被抓住，不增加对高生命玩家的百分比。
            b.子弹威力*=this.motoRescue?6.3:4.15;
            b.百分比伤害+=14;
            this.motoDischarge=false;
        }
        b.区域定位area=this.motoContact;
    }else{
        if(this.motoSolo){
            b.子弹威力*=this.motoTrick=="flat"?3.6:2.4;
            b.百分比伤害=this.motoTrick=="up"?4:3;
        }
        // ArmsArchai 原有弹体。每次仰射只有一个事件，余下两次齐射不再结算。
        if(this.motoTrick=="up"){
            b.子弹种类="微型导弹";b.子弹速度=40;
            b.子弹威力=this.空手攻击力*0.34;b.击中后子弹的效果="";
        }else if(side!=undefined){
            // 只有行驶中的掠射和扫射传入车载枪口。独立平射、仰射和接触技均不带人类特攻。
            b.伤害类型="破击";b.魔法伤害属性="人类";
            if(this.motoSolo)b.子弹威力*=1.3;
        }
        this.vehicleCue(this.motoTrick=="up"?"dz_rocket.wav":"dz_bolt.wav");
        b.角度偏移=(pose==undefined?this.motoAim:pose[2])*this.motoFace;
        b.fixedRotation=(this.motoFace<0?180:0)+b.角度偏移;
    }
    _root.子弹区域shoot传递(b);
};
motoDraw=function(yaw:Number,brake:Number):Void {
    var v:MovieClip=this.man;
    this.motoYaw=yaw;
    var narrow:Number=Math.max(0.28,yaw);
    var pitch:Number=this.motoPitch;
    var rad:Number=this.motoAim*0.017453293;
    if(this.motoBanked){
        v.chassis._yscale=v.wheel_front._yscale=v.wheel_rear._yscale=100;
        v.wheel_front._y=-48.6;v.wheel_rear._y=-48.5;
        v.deck.clear();this.motoBanked=false;
    }
    v.chassis._rotation=pitch;
    v.chassis._y=brake*0.7;
    v.chassis._xscale=100*narrow;
    v.wheel_front._x=121.1*yaw;v.wheel_rear._x=-121.1*yaw;
    v.wheel_front._xscale=v.wheel_rear._xscale=100*(0.35+0.65*yaw);
    v.wheel_front.spin._rotation=v.wheel_rear.spin._rotation=this.motoSpin;
    var gx:Number=-24*yaw;
    var gy:Number=-68-0.42*pitch+brake*0.7;
    v.gun_near._x=gx;v.gun_far._x=gx;
    v.gun_near._y=gy;v.gun_far._y=gy;
    v.gun_near._rotation=v.gun_far._rotation=this.motoAim;
    v.gun_near._xscale=v.gun_far._xscale=100*yaw;
    this.area._xscale=768*(0.32+0.68*yaw);this.area._x=-96*(0.32+0.68*yaw);
    this.motoView(v,yaw);
    if(this.motoTilt!=0 || this.motoBentLast){
        // 绕着接地点压弯。两轮依旧各自在本地转，透视遮挡由 motoView 管理。
        var mat:flash.geom.Matrix=v.transform.matrix;
        mat.c=this.motoSize*this.motoTilt;v.transform.matrix=mat;
        this.motoBentLast=this.motoTilt!=0;
    }
    var shadow:MovieClip=v.road;
    shadow.clear();
    var reach:Number=121.1*yaw;
    var bankDepth:Number=this.motoBankStep(v,yaw);
    var depth:Number=yaw<1?this.motoS*11.62:bankDepth;
    this.motoTracks(shadow,reach,depth);
    shadow.lineStyle(11,0x0B0E14,34);shadow.moveTo(-reach,-depth);shadow.lineTo(reach,depth);
    for(var k:Number=-1;k<=1;k+=2){
        shadow.lineStyle(6,0x040709,63);
        shadow.moveTo(k*reach-14,k*depth);shadow.lineTo(k*reach+14,k*depth);
    }
    var cue:MovieClip=v.cue;
    if(cue==null)cue=v.createEmptyMovieClip("cue",12);
    cue.clear();
    this.motoRubber(v,reach,depth,brake);
    if(this.motoFlash>0 && yaw==1){
        this.motoGlint(cue,gx+89*Math.cos(rad),gy+89*Math.sin(rad),rad);
        this.motoFlash--;
    }
    this.motoLights(v,yaw);
};

motoTick=function():Void {
    if(_root.暂停 || this._parent!==_root.gameworld || (this.motoMember && this.motoPair!==this._parent[this.motoKey]) || isNaN(this.hp))return;
    if(this.hp<=0){
        this.motoLeave(true);
        if(!this._killed)_root.敌人函数.标准击杀(this);
        if(this.motoDead==0)this.状态改变("血腥死");
        if(this.motoDead<this.motoCue.death){
            this.motoDead++;this.man.gotoAndStop(this.motoDead);this.vehicleWreck(this.motoDead);
        }else if(this.motoDead==this.motoCue.death){
            this.motoDead++;this.死亡检测();
        }
        return;
    }
    if(this.状态=="消失" || this.motoDead>0)return;
    this.motoClock++;this.motoAge++;
    if(this.motoDischarge && this.motoMode!="trick" && this.motoMode!="wind" && this.motoMode!="rush")this.motoDischarge=false;
    this.motoFormation();
    var sx:Number=this._parent._x+this._x*this._parent._xscale*0.01;
    this.vehiclePower(sx>=0 && sx<=Stage.width);
    if(this.vBroken){
        this.vBroken=false;
        if(this.motoMode!="slide" && this.motoMode!="rise" && this.motoMode!="down" && this.motoTrick!="enter"){
            this.motoFallCause="shield";this.motoFell=true;
        }
    }
    if(this.motoFell){
        this.motoPlan="";this.motoPass=0;this.motoDischarge=false;this.motoFirstGrip=false;
        _root.技能函数.移除霸体减伤(this,"飞轮");
        if(this.motoMode=="trick")this.motoSkillStop();
        this.motoStartSlide();
    }

    if(this.motoMode=="slide" || this.motoMode=="down" || this.motoMode=="rise"){
        this.motoSkidTick();return;
    }
    var charged:Boolean=this.motoSolo && this.motoSurge>this.motoClock;
    // 只在准备接敌时更新目标。蓄力、冲锋和已起跳的动作继续原来的锁线。
    var helping:Boolean=charged && this.motoClock<this.motoCoverUntil;
    if(helping && this.motoMode=="roll"){
        var marked:MovieClip=this._parent[this.motoMark];
        if(marked.hp>0 && marked._parent===this._parent && marked.是否为敌人!=this.是否为敌人){
            this.攻击目标=marked._name;
            if(this.motoClock>=this.motoReady && (marked._x-this._x)*this.motoFace>144)this.motoPass=0;
        }
    }
    var t:MovieClip=this.vehicleTarget();
    var live:Boolean=t.hp>0 && t!==this && t._parent===this._parent && t.是否为敌人!=this.是否为敌人;
    // 连击结束时若目标仍贴在车旁，可以在预警后吃到反向扫击。
    if(live && charged && this.motoMode=="roll" && this.motoPass>0 && this.motoClock>=this.motoReady
        && Math.abs(t._x-this._x)<123)this.motoPass=0;
    // 防止刚起身又吃完整套连段。前轮离地和倒地都不提供无敌。
    if(charged && this.motoFirstGrip){
        _root.技能函数.霸体减伤(this,86,57,"飞轮");
    }
    this.motoFirstGrip=false;
    if(live && !this.motoFacingSet){
        this.motoFace=t._x>=this._x?1:-1;
        this.motoBaseFace(this.motoFace<0?"左":"右");this.motoFacingSet=true;
    }
    var sign:Number=this.motoFace;
    var dx:Number=live?(t._x-this._x)*sign:0;
    var dz:Number=live?t.Z轴坐标-this.Z轴坐标:0;
    var room:Number=sign>0?_root.Xmax-this._x:this._x-_root.Xmin;
    // 与 HorizontalScroller 共用实际舞台宽度和世界变换。越过画面边缘后继续在地图内跑。
    var world:MovieClip=this._parent;
    var scale:Number=world._xscale*0.01;
    var viewL:Number=-world._x/scale, viewR:Number=viewL+Stage.width/scale;
    var visible:Boolean=this._x>=viewL && this._x<=viewR;
    this.motoSeen=visible?this.motoSeen+1:0;
    if(this.motoClock==1 && this.motoEntrance!==false){
        this.motoSkillStart("enter",0);return;
    }
    if(this.motoMode=="trick"){this.motoTrickTick();return;}
    if(this.motoSeen==1 && this.motoMode=="roll")this.vehicleCue("dz_throttle.wav",45);
    var wide:Boolean=_root.Xmax-_root.Xmin>viewR-viewL+240;
    this.motoWide=wide;
    // 骚扰轮流走外圈，侵略时多走内弯，增加截停机会。
    var solo:Boolean=this.motoSolo;
    var outer:Boolean=wide && (solo?this.motoTurns%3==0:(this.motoTurns+this.motoSlot)%3!=2);
    this.motoOuter=outer;
    var before:Number=this._x, ground:Number=this.Z轴坐标;
    var now:Number=_root.帧计时器.当前帧数;
    var pair:Object=this.motoPair, cue:Object=this.motoCue;
    var friend:MovieClip=this._parent[this.motoBuddy];
    var linked:Boolean=friend.hp>0 && friend.motoPair===pair && friend!==this;
    var ahead:Number=linked?(friend._x-this._x)*sign:1000;
    var beside:Boolean=linked && Math.abs(ahead)<255;
    var stacked:Boolean=beside && friend.motoFace==sign;
    if(stacked && ahead==0)ahead=this.motoSlot==0?-1:1;
    var mode:String=this.motoMode;
    var desired:Number=0, brake:Number=0, yaw:Number=1, aim:Number=0;
    var fire:String;
    this.motoTilt=0;this.motoMayFall=false;
    if(mode=="turn"){
        if(cue.sfx[this.motoAge]!=undefined)this.vehicleCue(cue.sfx[this.motoAge],8);
        var a:Number=this.motoAge*Math.PI/cue.turn;
        // 第 6 帧车头过中线，轮迹约第 10 帧才逆向。先压弯，后轮带着原速度向外滑。
        var pivot:Number=this.motoPivot;
        var tangent:Number=(this.motoAge-0.5)*Math.PI/cue.turn;
        var bend:Number=Math.sin(tangent);
        yaw=this.motoAge==pivot?0:Math.abs(Math.cos(a+this.motoLead*Math.sin(a)));
        if(this.motoAge==pivot){
            this.motoFace=-sign;this.motoBaseFace(this.motoFace<0?"左":"右");
        }
        var slip:Number=this.motoSlip;
        var along:Number=(12.2+1.6*slip)*Math.cos(tangent)+(2.8+1.9*slip)*bend;
        var across:Number=(5+3.8*slip)*bend+1.25*slip;
        this.motoMove(along*this.motoEntry,across*this.motoArc);
        this.motoTilt=(0.31+0.12*slip)*Math.sin(a)*this.motoEntry*this.motoFace;
        brake=Math.sin(a);
        this.motoPitch*=0.72;
        this.motoMayFall=(solo?(this.motoAge>=2 && this.motoAge<=cue.turn-2):
            (!outer && this.motoAge>=5 && this.motoAge<=10)) && this.motoClock>=this.motoGripAt;
        if(this.motoAge>=cue.turn){
            yaw=1;this.motoTilt=0;this.motoSet("roll");this.motoTurns++;
            this.motoSpeed=12;this.motoBlock=0;this.motoPass=0;this.motoPlan="";
        }
    }else{
        if(!live && mode!="roll"){this.motoSet("roll");mode="roll";}
        var lane:Number=this.motoSlot==0?-60:60;
        if(t.Z轴坐标+lane<_root.Ymin+4 || t.Z轴坐标+lane>_root.Ymax-4)lane=-lane;
        // 同阵营共用一个攻击时钟。错过切入条件就直接掠过，不可停车等冷却或等对线。
        // 领车不因后车靠近而封住自己。上一轮已出手，先让正在回头或切入的同伴接手。
        // 同伴在倒地或起身时不预留。外圈多预留 16 帧，防止一辆车一直抢到回场机会。
        var yieldPass:Boolean=live && linked && (!solo || now<pair.next+8) && pair.last==this._name && (wide
            ? now<pair.next+32 && (friend.motoMode=="roll" || friend.motoMode=="turn")
            : now<pair.next+16 && (friend.motoMode=="turn" || (friend.motoMode=="roll" && (t._x-friend._x)*friend.motoFace>=150)));
        // 仅双车会车且本车已让出攻击机会时表演。避开路障和掉头，绝不读取弹道或替代闪避。
        var closing:Number=this.motoSpeed+friend.motoSpeed;
        if(live && linked && pair.members.length==2 && mode=="roll" && this.motoClock>52 &&
           (yieldPass || this.motoPass>0 || (!solo && Math.abs(dz)>32)) &&
           this.motoFace!=friend.motoFace && (friend.motoMode=="roll" || friend.motoMode=="burst") &&
           visible && friend.motoSeen>0 && this.motoSpeed>=18 && friend.motoSpeed>=10 &&
           now>=pair.crossAt && !(now<world.__hkHoldUntil) && !this.vOffline &&
           this.vClock>=this.vLockUntil && ahead>closing*9 && ahead<closing*15 &&
           room>Math.min(this.motoSpeed,28)*28+120 && Math.abs(ground-friend.Z轴坐标)<125 &&
           (this.vehicleRoad==null || this.vehicleRoadFloor(this._x+sign*28*Math.min(28,this.motoSpeed))<=ground)){
            pair.crossAt=now+(solo?360:270);
            this.motoSkillStart("cross",0);return;
        }
        var canAct:Boolean=live && !(now<world.__hkHoldUntil) && mode=="roll" && this.motoPass==0 && now>=pair.next
            && this.motoClock>=this.motoReady && Math.abs(dz)<(solo?27:21) && (!stacked || ahead<0)
            && !yieldPass && visible && this.motoSeen>=(wide?5:3);
        var choice:String="";
        // 侵略时每趟只承诺一招。接敌后只走原有车道，错过距离就继续驶离，禁止转身吸附。
        if(solo && canAct && this.motoPlan=="" && dx>=-112 && dx<624){
            var high:Boolean=t.Z轴坐标-t._y>54 && this.motoClock>=this.motoAirReady && !(now<pair.airUntil);
            var scheduled:String=charged?"vault":this.motoPattern[this.motoStep];
            // 掉头或起身时已被追上，前轮够到就压车，追到后轮就扫尾。
            if(!high && dx<172)scheduled=dx<28?"tail":"slam";
            this.motoExtraUp=high && scheduled!="up";
            this.motoPlan=high?"up":scheduled=="up" && (this.motoClock<this.motoAirReady || now<pair.airUntil)?"burst":scheduled;
        }
        var plan:String=this.motoPlan;
        if(canAct){
            if(!solo){
                if(dx>=(this.motoGuard?182:218) && dx<620)choice="burst";
            }else if(plan=="rush"){
                if(dx>=270 && dx<=426 && room>dx+152 && this.motoClock>=this.motoNextRush)choice="wind";
                else if(dx>182 && dx<270)choice="burst";
            }else if(plan=="burst" && dx>184)choice="burst";
            else if(plan=="slam" && dx>=28 && dx<135)choice=plan;
            else if(plan=="tail" && dx>=-112 && dx<=27)choice=plan;
            else if(plan=="vault" && dx>=188 && dx<=265 && room>=320)choice=plan;
            else if(plan=="flat" && dx>=218 && dx<=360)choice=plan;
            else if(plan=="up" && dx>=200 && dx<355)choice=plan;
            else if(plan!="" && dx>=38 && dx<137)choice="slam";
            else if(plan!="" && dx>=-95 && dx<25)choice="tail";
            if(choice!=""){
                this.motoDischarge=charged && choice!="burst" && choice!="up" && choice!="flat";
                this.motoRescue=this.motoDischarge && helping;
                if(this.motoDischarge){
                    this.motoSurge=0;this.motoCoverUntil=0;this.motoMark="";
                }
                this.motoPlan="";this.motoRuns++;this.motoPass=1;
                if(solo){
                    if(choice=="up"){this.motoAirReady=this.motoClock+165;pair.airUntil=now+90;}
                    if(!this.motoExtraUp)this.motoStep=(this.motoStep+1)%this.motoPattern.length;
                }
                pair.last=this._name;pair.next=now+(solo?23:this.motoGuard?31:wide?48:40);
                // 给同场蜘蛛留出可读的间隔。独行特技和余下的飞行时间也占用这一段。
                pair.motoUntil=now+(choice=="up"?55:choice=="burst"?17:36);
                if(choice=="burst"){
                    this.motoTriple=(solo || this.motoGuard) && dx>383;
                    this.motoSet("burst");
                }else if(choice=="wind"){
                    this.motoSet("wind");this.motoContactSent=false;this.motoAvoided=false;
                }else{
                    this.motoSkillStart(choice,dx);return;
                }
                mode=this.motoMode;
            }
        }
        if(mode=="burst"){
            desired=solo?27:24;
            if(dx>100 && t.area!=null){
                var box:Object=t.area.getBounds(this._parent);
                var offset:Number=(box.yMin+box.yMax)*0.5-t.Z轴坐标+46;
                aim=Math.max(-12,Math.min(8,Math.atan2(offset,dx-44-desired)*57.29578));
                if(visible && Math.abs(dz)<24)fire=cue.fire[this.motoAge];
            }
            if(this.motoAge>=(this.motoTriple?cue.sweep:cue.burst) || dx<100 || !visible)this.motoSet("roll");
        }else if(mode=="wind"){
            desired=9;
            if(this.motoAge>=cue.windup)this.motoSet("rush");
        }else if(mode=="rush"){
            desired=42;
        }else if(live){
            desired=solo?(dx<0?35:30):this.motoGuard?(dx<0?34:27):(dx<0?30:24);
            if(stacked && ahead>0)desired=19;
            // 甩尾后预留回正距离。提前减一点轮速，纵向仍按实际移速回线，不瞬移，不吸附。
            if(solo && this.motoPass==0 && dx>105 && Math.abs(dz)>30){
                var align:Number=7*(dx-96)/(Math.abs(dz)-16);
                desired=Math.min(desired,Math.max(12,align));
            }
            if(plan=="slam" || plan=="tail" || plan=="vault" || plan=="flat" || plan=="up"){
                var at:Number=plan=="slam"?119:plan=="tail"?-81:plan=="vault"?263:plan=="flat"?354:348;
                if(dx>at-22)desired=Math.min(desired,Math.sqrt(Math.max(0,dx-at)*9.2+49));
            }
        }
        // 提前收油，给半径和车轮留空间。靠墙或第一步已贴边时也能回头。
        var edge:Number=room-156;
        if(outer){
            var border:Number=sign>0?viewR-this._x:this._x-viewL;
            edge=Math.min(edge,Math.max(dx+555,border+150));
        }else{
            edge=Math.min(edge,dx+329);
        }
        if(live && mode!="wind" && mode!="rush"){
            // 新加入的车先绕内圈，避免追着前车的尾迹跑完整圈。
            if(linked && dx<0 && ((stacked && ahead>0) || (!wide && this.motoRuns==0 && pair.last!=undefined)))edge=Math.min(edge,dx+228);
            desired=Math.min(desired,Math.sqrt(Math.max(0,edge)*10.5+116));
            if((edge<=12 && (dx<0 || room<=168)) || this.motoBlock>2){
                this.motoEnterBend(sign,dz);desired=12;fire=undefined;
            }
        }
        var accel:Number=Math.max(mode=="rush"?-7:-5.8,Math.min(mode=="rush"?9:solo?5.2:4.25,desired-this.motoSpeed));
        this.motoSpeed+=accel;
        brake=Math.min(1,Math.max(0,-accel*0.43));
        this.motoPitch+=(Math.max(-1.65,Math.min(1.85,-accel*0.78))-this.motoPitch)*0.4;
        var steer:Number=0;
        if(live && mode!="rush" && mode!="wind"){
            var advancing:Boolean=solo && this.motoPass==0 && plan!="" && dx>=-115;
            var avoid:Boolean=(!advancing && dx<(solo && this.motoPass==0?-115:solo?235:251)) || (beside && mode=="roll" && ((stacked && ahead>=0) || dx<204));
            if(avoid && beside && (friend.motoMode=="wind" || friend.motoMode=="rush"))lane=friend.Z轴坐标>=t.Z轴坐标?-53:53;
            // 甩尾先错道，等车轴越过目标再回切；扫击时后轮对准目标，车身不压住玩家中心。
            if(solo && this.motoPass==0 && !stacked && dx>105 && now>=pair.next-5)avoid=false;
            var gapZ:Number=avoid?lane:0;
            if(advancing && plan=="tail" && dx<258 && dx>72)gapZ=lane*0.82;
            var shift:Number=dz+gapZ;
            if(this.vehicleRoad!=null){
                // 最深处要横移约 80 像素，提前留足 10 帧。只调整正常行驶，不改已承诺的冲刺。
                var safeZ:Number=this.vehicleRoadFloor(this._x+sign*12*Math.max(24,this.motoSpeed));
                shift=Math.max(shift,safeZ-this.Z轴坐标);
            }
            steer=Math.max(-8,Math.min(8,shift*0.49));
        }
        this.motoMove(sign*this.motoSpeed,steer);
        this.motoBlock=(Math.abs(this._x-before)<0.1 && this.motoSpeed>2)?this.motoBlock+1:0;
        if(mode=="rush"){
            var gap:Number=(t._x-this._x)*sign;
            // 每次只在穿过目标车道时结算一次。目标已侧移时不回追。
            if(visible && !this.motoContactSent && gap<=100 && gap>=4 && Math.abs(dz)<24){
                this.motoContactSent=true;this.motoSend(true);
            }
            if(!this.motoContactSent && gap<=0 && Math.abs(dz)>=24)this.motoAvoided=true;
            if(this.motoAvoided && (gap<=-72 || room<196 || this.motoAge>=cue.rush)){
                this.motoFallCause="evaded";this.motoFell=true;
            }
            if(this.motoAge>=cue.rush || gap<=-110 || room<190 || this.motoBlock>1){
                this.motoSet("roll");
                this.motoSpeed=Math.min(32,this.motoSpeed);
            }
        }
    }
    var travelX:Number=this._x-before, travelZ:Number=this.Z轴坐标-ground;
    this.motoDriftX=travelX;this.motoDriftZ=travelZ;
    this.motoSpin=(this.motoSpin+Math.sqrt(travelX*travelX+travelZ*travelZ)*57.29578/(48.55*this.motoSize*this.myxscale/100))%360;
    this.motoAim+=Math.max(-2.5,Math.min(2.5,aim-this.motoAim));
    this.状态=this.motoMode=="burst"?"行驶扫射":this.motoMode=="rush"?"氮气冲锋":this.motoSpeed>0?"空手跑":"空手站立";
    if(fire!=undefined && live){this.motoFlash=3;}
    this.motoDraw(yaw,brake);
    if(mode=="turn")this.aabbCollider.updateFromUnitArea(this);
    if(fire!=undefined && live)this.motoSend(false,fire);
};
motoDraw(1,0);
if(motoEntrance!==false){
    if(this._parent[_root.控制目标].hp>0){
        this.motoFace=this._parent[_root.控制目标]._x<this._x?-1:1;
        this.motoBaseFace(this.motoFace<0?"左":"右");
    }
    man._visible=false;
    motoSpecial.gotoAndStop(motoSkills.enter.slot);motoSpecial._visible=true;
    motoSpecial.pose.gotoAndStop(1);
    this.area._y=-88-motoSkills.enter.lift[0];
    this.icY=-118-motoSkills.enter.lift[0];this.新版人物文字信息._y=this.icY;
}
