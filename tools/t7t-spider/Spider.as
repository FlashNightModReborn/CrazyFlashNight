// T7T 试作。原画自己处理各腿的关节与遮挡，游戏只平移接地点，逐帧读取装甲中心。
stop();
x轴攻击范围=0;y轴攻击范围=26;x轴保持距离=295;攻击欲望=2;命中率=52;击中效果="火花";
男_攻击呐喊_库=[];男_中招呐喊_库=[];男_击倒呐喊_库=[];
女_攻击呐喊_库=[];女_中招呐喊_库=[];女_击倒呐喊_库=[];
if(typeof(_root.初始化敌人模板)=="function"){
    初始化敌人模板=_root.初始化敌人模板;
    初始化敌人模板();
}
x轴攻击范围=0;
if(unitAI.data!=null)unitAI.data.xrange=0;
刚体=true;免疫击退=true;
this.vehicleInit(true);
t7VentFrames=54;t7Vents=0;t7Interrupts=0;
area._visible=t7Contact._visible=false;
t7BaseFace=方向改变;t7Face=_xscale<0?-1:1;
t7Key=是否为敌人?"__motoEnemy":"__motoAlly";
t7Clock=0;t7Shell=0;t7Index=0;t7Max=0;t7Next=0;t7Dead=0;
t7Course=["蓄能重炮","扑跃锁钳","扇形扫射","震地重压","仰射","平射"];
t7InterceptAt=0;t7PulseDepth=48;t7TrackX=0;t7SkyAt=0;t7LeapAt=0;t7RayAt=0;t7DashAt=0;t7StepAt=0;t7SawAt=0;t7CloseIndex=0;
t7Near=["震地重压","近战","潜伏暴起","空手攻击","电磁脉冲波","空手跳"];
t7Mode="";t7Age=0;t7Break=false;t7TailAt=0;t7Peel=0;t7Reverse=false;
方向改变=function(dir:String):Void {};
t7Turn=function(side:Number):Void {
    this.t7Face=side;
    this.t7BaseFace(side<0?"左":"右");
};
t7Start=function(label:String):Void {
    var spec:Object=this.t7Kit[label];
    this.t7Mode=label;this.t7Spec=spec;this.t7Age=0;this.t7Struck=false;
    this.t7ContactGroup=0;this.t7Caught=null;
    this.状态=label=="爆裂死"?"血腥死":label;
    this.t7Mark.clear();
    this.gotoAndStop(spec.slot);
    this.man.gotoAndStop(1);
};
状态改变=function(label:String):Void {
    if(label=="消失"){
        this.vehicleClearShards();this.t7Mark.clear();this.状态="消失";this.gotoAndStop(label);
    }else if(this.hp<=0 && this.t7Dead==0){
        this.t7Dead=1;this.t7Start("爆裂死");
    }
};
// 只在玩家能看到预警时发起危险动作。摩托调度保留已经开始的动作。
t7Hold=function(frames:Number):Void {
    var pair:Object=this._parent[this.t7Key];
    if(pair!=undefined)pair.next=Math.max(pair.next,_root.帧计时器.当前帧数+frames);
};
// 光束掠过低底盘时以电弧接到机身上。电弧跟随受控者自己的有效帧，结束即移除。
t7Ground=function(unit:MovieClip):Void {
    var fx:MovieClip=unit.createEmptyMovieClip("t7GroundArc",unit.getNextHighestDepth());
    var tip:Object={x:unit._x,y:this._y-126*this.t7Size};
    this._parent.localToGlobal(tip);unit.globalToLocal(tip);
    fx.beamY=tip.y;fx.start=unit.vClock;fx.cycle=unit.vStasisCount;
    fx.onEnterFrame=function():Void {
        var u:MovieClip=this._parent;
        if(!(u.hp>0) || u.状态=="消失" || this.cycle!=u.vStasisCount || u.vClock>=u.vLockUntil){
            this.removeMovieClip();return;
        }
        if(_root.暂停 || this.last==u.vClock)return;
        this.last=u.vClock;
        var age:Number=u.vClock-this.start;
        var f:Number=Math.min(1,(u.vLockUntil-u.vClock)/6);
        var h:Number=u.vBoss?119:65;
        this.clear();
        for(var j:Number=0;j<3;j++){
            if(j==0 && age>=6)continue;
            var x:Number=j==0?-6:(j==1?-28:20);
            var y:Number=j==0?this.beamY:-h;
            var dx:Number=j==0?8:j==1?-51:59;
            var dy:Number=j==0?-h-y:h-16;
            for(var pass:Number=0;pass<2;pass++){
                this.lineStyle(pass?1.5:7,pass?0xD9FFFF:0x2181E0,f*(pass?96:44));
                this.moveTo(x,y);
                for(var k:Number=1;k<=7;k++){
                    var a:Number=k*.142857;
                    var bend:Number=k==7?0:Math.sin(age*12+k*17+j)*11;
                    this.lineTo(x+dx*a+bend,y+dy*a-bend*.41);
                }
            }
        }
    };
    fx.onEnterFrame();
};
// 普通子弹结算只在真实命中后触发此钩子。目标以 dispatcher 身份绑定，不跨换图追踪。
t7Connect=function():Void {
    var unit:MovieClip=this.命中对象;
    var driver:MovieClip=_root.gameworld[this.发射者];
    if(!(unit.hp>0) || !(driver.hp>0) || unit._parent!==driver._parent)return;
    if(driver.t7Mode=="静电停滞射线"){
        if(typeof unit.vehicleStasis=="function"){
            var count:Number=unit.vStasisCount;
            unit.vehicleStasis();
            if(unit.vStasisCount>count)driver.t7Ground(unit);
        }
    }else if(driver.t7Mode=="扑跃锁钳" || driver.t7Mode=="冲撞扑击"){
        driver.t7Caught=unit.dispatcher;
    }
};
t7Send=function(muzzle:Array,rect:Array):Void {
    var world:MovieClip=this._parent;
    var screen:Number=world._x+this._x*world._xscale*0.01;
    if(screen<0 || screen>Stage.width)return;
    var close:Boolean=rect!=undefined;
    var skill:String=this.t7Mode;
    var heavy:Boolean=skill=="蓄能重炮";
    var ray:Boolean=skill=="静电停滞射线",saw:Boolean=skill=="电锯钻切";
    var wave:Boolean=skill=="电磁脉冲波";
    var ranged:Boolean=!close || heavy || ray || wave;
    var high:Boolean=this.t7Mode=="仰射",fan:Boolean=this.t7Mode=="扇形扫射";
    var q:Object={x:0,y:0};
    var scale:Number=this.t7Size;
    if(close){
        var box:MovieClip=this.t7Contact;
        box._x=rect[0]*scale;box._y=rect[1]*scale;
        box._xscale=(rect[2]-rect[0])*4*scale;box._yscale=(rect[3]-rect[1])*4*scale;
        q.x=(rect[0]+rect[2])*0.5*scale;q.y=(rect[1]+rect[3])*0.5*scale;
        this.localToGlobal(q);
    }else{
        q.x=muzzle[0];q.y=muzzle[1];this.man.localToGlobal(q);
    }
    world.globalToLocal(q);
    var kind:String=close?"近战子弹":"等离子穿刺子弹";
    var b:Object={声音:"",霰弹值:1,子弹散射度:0,发射效果:"",子弹种类:kind,
        子弹速度:close?0:34,子弹威力:this.空手攻击力*(high?0.72:fan?0.48:heavy?1.4:close?1.15:0.48),
        Z轴攻击范围:wave?this.t7PulseDepth:close && !heavy && !ray?38:25,发射者:this._name,产生源:this._name,shootX:q.x,shootY:q.y,
        shootZ:this.Z轴坐标,命中率:this.命中率,不硬直:!close || heavy,击倒率:close && !heavy?12:80,
        水平击退速度:close && !heavy?5:0,垂直击退速度:0,击中后子弹的效果:"火花",击中地图效果:"火花",伤害类型:"物理"};
    // 重型动作押注预警，对当前生命值造成压力。护盾在线时有额外功率。
    // 留出擦过脉冲的余地。贴身和持续钻切承担更多当前生命伤害。
    b.百分比伤害=wave?7:close?16:fan?2:4;
    // 按招式语义选择原生破击。重炮、脉冲、光束用接触盒投影，但仍然是远程能量。
    b.伤害类型="破击";b.魔法伤害属性=ranged?"立场":"首领";
    if(saw || skill=="近战" || ray){
        b.子弹威力=this.空手攻击力*(saw?0.34:ray?0.85:0.72);
        b.百分比伤害=(saw || ray)?3:8;
        b.不硬直=true;b.击倒率=0;b.水平击退速度=0;
    }
    b.子弹威力*=this.vOffline?1.31:2;
    if(ray || skill=="扑跃锁钳" || skill=="冲撞扑击")b.击中时触发函数=this.t7Connect;
    if(!close && muzzle.length==5){
        this.t7Pulse(b,muzzle);
        return;
    }
    if(close){
        b.区域定位area=this.t7Contact;
    }else{
        this.vehicleCue("dz_bolt.wav");
        b.角度偏移=muzzle[2]*this.t7Face;
        b.fixedRotation=(this.t7Face<0?180:0)+b.角度偏移;
    }
    _root.子弹区域shoot传递(b);
};
// 只画接地阴影与实际落地的压痕。
t7Floor=function(mode:String,spec:Object,k:Number):Void {
    var g:MovieClip=this.t7Mark;
    g.clear();
    var radius:Number=mode=="登场" && k<8?74+7*k:135;
    g.lineStyle();g.beginFill(0x09141C,21);
    g.moveTo(-radius,-6);g.curveTo(0,-45,radius,-6);g.curveTo(0,25,-radius,-6);g.endFill();
    if(mode=="震地重压" && k==spec.impact){
        this.vehiclePrint(-167*this.t7Size,-8,58,14,3);
        this.vehiclePrint(143*this.t7Size,-3,58,14,7);
        this.vehiclePrint(0,-2,76,15,4);
    }else if(mode=="扑跃锁钳" && k==spec.impact){
        this.vehiclePrint(190*this.t7Size,-2,38,10,5);
    }
};
t7Pose=function():Void {
    var k:Number=this.t7Age,mode:String=this.t7Mode;
    var v:MovieClip=this.man;
    // 散热沿用 54 帧破绽时长，独立蒸汽层每帧推进。
    v.gotoAndStop(mode=="空手行走" && this.t7Reverse?this.t7Spec.frames-k+1:k);
    var plate:MovieClip=v.turret;
    // 破盾与掉甲共享同一次硬直。散热期间第二次越过血线也会保留永久破损。
    if((mode=="破甲硬直" && k==this.t7Spec.shed) || (mode=="散热破绽" && this.t7Break)){
        this.t7Shell++;
        this.t7Break=false;
    }
    if(plate._totalframes==4)plate.gotoAndStop(1+this.t7Shell);
    var lift:Number=0,offset:Number=0;
    if(plate!=undefined){
        lift=Math.max(-26,(-97-plate._y)*this.t7Size);
        offset=(plate._x+17)*this.t7Size;
    }
    var area:MovieClip=this.area;
    area._x=-115+offset;area._y=-190-lift;
    this.icY=-267-Math.max(0,lift);
    this.新版人物文字信息._y=this.icY;
    this.aabbCollider.updateFromUnitArea(this);
    this.t7Floor(mode,this.t7Spec,k);
};
t7Select=function(dx:Number,dz:Number,sky:Boolean):String {
    var dist:Number=Math.abs(dx);
    var sign:Number=dx<0?-1:1;
    if(!this.t7Intercept && sign!=this.t7Face && dist<231 && this.t7Clock>=this.t7TailAt && Math.abs(dz)<34){
        this.t7TailAt=this.t7Clock+120;return "扫尾甩击";
    }
    if(sign!=this.t7Face && dist>42)this.t7Turn(sign);
    var label:String=this.t7Course[this.t7Index];
    var t:MovieClip=this.vehicleTarget();
    var shielded:Boolean=t.shield.getCapacity()>0;
    var vehicle:Boolean=typeof t.vehicleStasis=="function";
    var now:Number=this.t7Clock;
    if(this.t7Intercept){
        // 仅从上一帧位置估计穿过本体的时机。脉冲预警期间改变方向或换道仍可躲开。
        label="电磁脉冲波";this.t7InterceptAt=now+180;
    }else if(sky)label="仰射";
    else if(dist>148 && dist<613 && now>=this.t7RayAt &&
            (shielded || (vehicle && now>=this.t7LeapAt && !t.vBroken && t.motoMode!="down" && t.motoMode!="rise"))){
        label="静电停滞射线";this.t7RayAt=now+170;
    }else if(dist<175){
        label=this.t7Near[this.t7CloseIndex];
        this.t7CloseIndex=(this.t7CloseIndex+1)%this.t7Near.length;
        if(dist<54 && (label=="近战" || label=="空手攻击"))label="潜伏暴起";
        if(shielded && label=="空手跳")label="电磁脉冲波";
    }else if(dist>520 && now>=this.t7LeapAt)label="扑跃锁钳";
    else if(!shielded && dist>=224 && dist<479 && now>=this.t7DashAt && label!="扑跃锁钳"){
        label="冲撞扑击";this.t7DashAt=now+124;
    }else if(label=="震地重压" && dist>225)label=shielded?"蓄能重炮":"扑跃锁钳";
    this.t7Index=(this.t7Index+1)%this.t7Course.length;
    if(label=="冲撞扑击"){
        this.t7From=this._x;
        this.t7Goal=this._x+this.t7Face*Math.min(276,dist-128);
        if(this.vehicleRoad!=null && this.vehicleRoadFloor(this.t7Goal)>this.Z轴坐标)label="平射";
    }
    if(label=="扑跃锁钳"){
        var reach:Number=Math.max(0,Math.min(470,dist-156));
        this.t7From=this._x;
        this.t7Goal=this._x+this.t7Face*reach;
        // 先看整段路径，靠后界的残骸不能用高速位移穿越。
        if(this.t7Clock<this.t7LeapAt || reach<48 ||
           (this.vehicleRoad!=null && this.vehicleRoadFloor(this.t7Goal)>this.Z轴坐标)){
            label="平射";
        }else this.t7LeapAt=this.t7Clock+86;
    }
    if(label=="仰射" || label=="扇形扫射"){
        if(this.t7Clock<this.t7SkyAt)return "平射";
        this.t7AimX=this._x+dx;this.t7AimZ=this.Z轴坐标+dz;
        this.t7SkyAt=this.t7Clock+76;
    }
    return label;
};
t7Tick=function():Void {
    if(_root.暂停 || this._parent!==_root.gameworld || isNaN(this.hp) || this.状态=="消失")return;
    if(this.hp<=0){
        if(!this._killed)_root.敌人函数.标准击杀(this);
        if(this.t7Dead==0)this.状态改变("血腥死");
        if(this.t7Dead<=this.t7Spec.frames){
            this.man.gotoAndStop(this.t7Dead);this.vehicleWreck(this.t7Dead);this.t7Dead++;
        }else if(this.t7Dead==this.t7Spec.frames+1){
            this.t7Dead++;this.死亡检测();
        }
        return;
    }
    this.t7Clock++;
    var world:MovieClip=this._parent;
    var t:MovieClip=this.vehicleTarget();
    var screen:Number=world._x+this._x*world._xscale*0.01;
    this.vehiclePower(screen>=0 && screen<=Stage.width);
    var live:Boolean=t.hp>0 && t!==this && t._parent===world && t.是否为敌人!=this.是否为敌人;
    var dx:Number=live?t._x-this._x:0,dz:Number=live?t.Z轴坐标-this.Z轴坐标:0;
    var dist:Number=Math.abs(dx),wide:Number=Math.abs(dz);
    var drift:Number=live && this.t7Track===t.dispatcher?t._x-this.t7TrackX:0;
    this.t7Track=live?t.dispatcher:null;this.t7TrackX=live?t._x:0;
    var fast:Boolean=Math.abs(drift)>10 && Math.abs(drift)<50;
    this.t7Intercept=live && fast && this.t7Clock>=this.t7InterceptAt && dx*drift<0 &&
        dist<510 && Math.abs(dx+drift*12)<172 && wide<40;
    var now:Number=_root.帧计时器.当前帧数;
    var tag:String=this.t7Mode;
    var pair:Object=world[this.t7Key];
    var free:Boolean=!(now<world.__hkHoldUntil) && (pair==undefined || pair.motoUntil==undefined || pair.motoUntil<=now);
    if(this.t7Clock==1){
        if(live)this.t7Turn(dx<0?-1:1);
        this.t7Max=this.hp;
        this.t7Hold(this.t7Spec.frames+6);
    }
    if(this.t7Shell<2 && this.hp*3<=this.t7Max*(2-this.t7Shell))this.t7Break=true;
    // 护盾回调只记事件，在下一个有效帧打断，不在伤害分派中切时间轴。空降先落稳。
    if(this.vBroken && (tag!="登场" || this.t7Age>=this.t7Spec.frames)){
        if(this.t7Age<this.t7Spec.impact)this.t7Interrupts++;
        this.vBroken=false;this.t7Vents++;this.t7Peel=0;
        this.t7Start("散热破绽");tag=this.t7Mode;
    }
    if(this.t7Age>=(tag=="散热破绽"?this.t7VentFrames:this.t7Spec.frames)){
        if(tag=="空手站立" || tag=="空手行走"){
            this.t7Age=0;
        }else{
            // 锁钳或冲撞落空不追踪补锯。换线、破盾、换目标和 HK 重击均可阻止追击。
            var sawReady:Boolean=live && free && !this.t7Break;
            if(sawReady && this.t7Caught!=null && t.dispatcher===this.t7Caught && this.t7Clock>=this.t7SawAt &&
               dx*this.t7Face>=36 && dist<211 && wide<30 && !(t.shield.getCapacity()>0)){
                this.t7Start("电锯钻切");this.t7SawAt=this.t7Clock+114;this.t7Hold(27);
            }else this.t7Start("空手站立");
            this.t7Next=this.t7Clock+(tag=="登场"?9:tag=="散热破绽"?10:9)-this.t7Shell*2;
            if((tag=="震地重压" || tag=="电磁脉冲波") && dist<208)this.t7Peel=10;
        }
    }
    tag=this.t7Mode;
    if(this.t7Break && (tag=="空手站立" || tag=="空手行走")){
        this.t7Start("破甲硬直");tag=this.t7Mode;
    }
    if(tag=="空手站立" || tag=="空手行走"){
        if(!live || dist>380)this.t7Peel=0;
        // 高空或错线时也能主动发起一次仰射。冷却中仍须走位，不能反复远程锁人。
        var sky:Boolean=live && this.t7Clock>=this.t7SkyAt && dist>166 && dist<760 && wide<126 &&
            (t.Z轴坐标-t._y>44 || (!fast && (wide>58 || (dist>=680 && t.shield.getCapacity()>0))));
        var ready:Boolean=live && this.t7Peel==0 && this.t7Clock>=this.t7Next &&
            (this.t7Intercept || sky || (dist<680 && wide<21)) && screen>=0 && screen<=Stage.width;
        // 连环急跃只在错线时对位。躲闪退出贴身包围，二者不带伤害和无敌。
        if(live && free && !sky && !this.t7Intercept && this.t7Clock>=this.t7StepAt && this.t7Clock>=this.t7Next &&
           screen>=0 && screen<=Stage.width && (wide>46 && dist<570 || dist<74 && this.t7Shell>0)){
            this.t7StepAt=this.t7Clock+147;
            this.t7StepZ=dz;this.t7StepX=(dx<0?-1:1)*(dist<74?-98:Math.min(124,Math.max(0,dist-166)));
            this.t7Start(dist<74?"躲闪":"连环急跃");
        }else if(ready && free){
            var choice:String=this.t7Select(dx,dz,sky);
            this.t7Start(choice);
            // 只给落弹预留到触地的时间，其他招式仍允许摩托在后摇接手。
            this.t7Hold((this.t7Spec.hold==undefined?this.t7Spec.impact:this.t7Spec.hold)+5);
        }else{
            var stride:Number=0;
            if(live && (dist>397 || screen<0 || screen>Stage.width))stride=2.65;
            else if(this.t7Peel>0){stride=-3.35;this.t7Peel--;}
            else if(live && dist<104)stride=-1.85;
            var walkZ:Number=dz;
            if(live && this.vehicleRoad!=null){
                // 先绕到残骸前沿，跨过端点再回到玩家所在纵深。蓄力和命中仍看真实距离。
                var here:Number=this.vehicleRoadFloor(this._x);
                if(stride==0 && t.Z轴坐标<here-18 && dist>8)stride=2.65;
                var ahead:Number=stride>0?Math.min(dist,132):stride<0?-132:0;
                var via:Number=this.vehicleRoadFloor(this._x+(dx<0?-ahead:ahead));
                walkZ=Math.max(dz,via-this.Z轴坐标);
            }
            this.t7Reverse=stride<0;
            if(live && dist>=236 && dx*this.t7Face<0)this.t7Turn(-this.t7Face);
            if(this.vClock<this.vLockUntil){stride=0;walkZ=0;}
            if(stride!=0)this.移动(dx*stride<0?"左":"右",Math.abs(stride));
            if(Math.abs(walkZ)>3)this.移动(walkZ<0?"上":"下",Math.min(2.3,Math.abs(walkZ)));
            var moveLabel:String=stride!=0 || Math.abs(walkZ)>3?"空手行走":"空手站立";
            if(tag!=moveLabel)this.t7Start(moveLabel);
        }
    }
    var k:Number=++this.t7Age;
    var spec:Object=this.t7Spec;
    tag=this.t7Mode;
    var moving:Boolean=this.vClock>=this.vLockUntil;
    if(moving && (tag=="连环急跃" || tag=="躲闪")){
        var strideX:Number=this.t7StepX/spec.frames, strideZ:Number=this.t7StepZ/spec.frames;
        if(Math.abs(strideZ)>0.1)this.移动(strideZ<0?"上":"下",Math.min(6,Math.abs(strideZ)));
        if(Math.abs(strideX)>0.1 && (this.vehicleRoad==null || this.vehicleRoadFloor(this._x+strideX)<=this.Z轴坐标))
            this.移动(strideX<0?"左":"右",Math.min(6,Math.abs(strideX)));
    }
    var end:Number=tag=="冲撞扑击"?19:18;
    if((tag=="扑跃锁钳" || tag=="冲撞扑击") && k>7 && k<=end){
        var u:Number=(k-7)/(end-7);
        var goal:Number=this.t7From+(this.t7Goal-this.t7From)*u*u*(3-2*u);
        // 瘫痪时作废本段前冲，恢复后不补算丢掉的位移。
        if(!moving)this.t7Goal=this.t7From=this._x;
        var step:Number=moving?(goal-this._x)*this.t7Face:0;
        while(step>0.1){
            var lastX:Number=this._x;
            this.移动(this.t7Face<0?"左":"右",Math.min(6,step));
            if(Math.abs(lastX-this._x)<.1)break;
            step-=6;
        }
    }
    this.t7Pose();
    if(spec.sfx!=undefined){
        var frame:Number=tag=="空手行走" && this.t7Reverse?spec.frames-k+1:k;
        var cue:String=spec.sfx[frame];
        if(cue!=undefined)this.vehicleCue(cue,tag=="空手行走"?10:2);
    }
    if(!live)return;
    var muzzle:Array=spec.rounds[k];
    if(muzzle!=undefined)this.t7Send(muzzle);
    var sample:Array=spec.contacts[k];
    if(sample!=undefined && sample[0]!=this.t7ContactGroup && wide<(tag=="静电停滞射线"?25:38)){
        var reach:Array=sample[1], sideX:Number=(t._x-this._x)*this.t7Face;
        if(sideX>=reach[0]*this.t7Size-15 && sideX<=reach[2]*this.t7Size+15){
            this.t7ContactGroup=sample[0];this.t7Send(undefined,reach);
        }
    }
    if(spec.rect!=undefined && !this.t7Struck && k>=spec.impact && k<=spec.last && wide<(tag=="电磁脉冲波"?this.t7PulseDepth:38)){
        var range:Number=(t._x-this._x)*this.t7Face;
        if(range>=spec.rect[0]*this.t7Size-15 && range<=spec.rect[2]*this.t7Size+15){
            this.t7Struck=true;this.t7Send(undefined,spec.rect);
        }
    }
};
if(this._parent[_root.控制目标].hp>0)this.t7Turn(this._parent[_root.控制目标]._x<this._x?-1:1);
this.t7Start("登场");
this.icY=-534;this.新版人物文字信息._y=this.icY;
