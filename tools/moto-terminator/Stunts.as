// 队形按同一世界和阵营的存活单位判断。每个编队至多每三帧取一次缓存。
motoJoin=function():Void {
    var world:MovieClip=this._parent, key:String=this.motoKey;
    var team:Object=world[key];
    if(team==null || team.members==null)team=world[key]={members:[],next:0,crossAt:0,scan:0,waitUntil:0,escorted:false};
    this.motoPair=team;
    this.motoCrossCount=0;this.motoMember=true;this.motoSolo=false;this.motoSoloAt=-1;this.motoStep=0;
    this.motoGuard=false;
    var list:Array=team.members, used:Array=[];
    for(var i:Number=list.length-1;i>=0;i--){
        var bike:MovieClip=world[list[i]];
        if(bike===this || bike._parent!==world || bike.motoPair!==team || !(bike.hp>0)){
            list.splice(i,1);continue;
        }
        used[bike.motoIndex]=true;
    }
    var seat:Number=0;
    while(used[seat])seat++;
    this.motoIndex=seat;this.motoSlot=seat%2;
    list.push(this._name);team.scan=0;
};
motoLeave=function(defeated:Boolean):Void {
    if(!this.motoMember)return;
    this.motoMember=false;
    var world:MovieClip=this._parent, team:Object=this.motoPair;
    var list:Array=team.members;
    for(var i:Number=list.length-1;i>=0;i--){
        var peer:MovieClip=world[list[i]];
        if(peer===this || peer._parent!==world || peer.motoPair!==team || !(peer.hp>0))list.splice(i,1);
    }
    if(list.length==0 && world[this.motoKey]===team)delete world[this.motoKey];
    team.scan=0;
};
motoFormation=function():Void {
    var team:Object=this.motoPair, world:MovieClip=this._parent;
    var now:Number=_root.帧计时器.当前帧数;
    // 在首个有效战斗帧读取关卡初始化参数。新队员可延长等候时间，但不覆盖已在场的队员。
    if(this.motoClock==1 && this.motoEscortDelay>0 && !team.escorted){
        team.waitUntil=Math.max(team.waitUntil,now+Math.min(150,Number(this.motoEscortDelay)));
        team.scan=0;
    }
    if(now<team.scan)return;
    team.scan=now+3;
    var list:Array=team.members;
    var i:Number, u:MovieClip;
    for(i=list.length-1;i>=0;i--){
        u=world[list[i]];
        if(u._parent!==world || u.motoPair!==team || !(u.hp>0) || u.状态=="消失")list.splice(i,1);
    }
    var allies:Array=this.vTargets.getCachedAlly(this,1);
    var support:Boolean=false;
    for(i=0;i<allies.length;i++){
        u=allies[i];
        if(u._parent===world && u.是否为敌人==this.是否为敌人 && u.hp>0 && u.状态!="消失" && u.motoPair!==team){
            support=true;break;
        }
    }
    // 仅独立出击的单车忽略步兵援军。其余车队仍随存活同阵营单位切换护卫态。
    if(list.length==1 && this.motoIndependent===true)support=false;
    if(support)team.escorted=true;
    // 仅关卡明确安排错峰入场时等待。普通斗兽的独行/双车从第一程起就是完整性能。
    var charge:Boolean=!support && list.length<=2 && (team.escorted || now>=team.waitUntil);
    var guard:Boolean=support && list.length==1;
    for(i=0;i<list.length;i++){
        u=world[list[i]];
        u.motoBuddy=list.length>1?list[(i+1)%list.length]:undefined;
        u.motoGuard=guard;
        if(u.motoSolo==charge)continue;
        u.motoSolo=charge;u.motoPlan="";u.motoExtraUp=false;
        if(!charge){
            u.motoPack=0;u.motoPulse=0;u.motoSurge=0;u.motoDischarge=false;
            u.motoCoverUntil=0;u.motoMark="";u.motoRescue=false;
            _root.技能函数.移除霸体减伤(u,"飞轮");
        }
        u.motoSoloAt=charge?u.motoClock:-1;
        u.motoStep=i==0?0:1;
        // 切换不复活、不补盾、不打断倒地，编队共享的冷却只延长。
        u.motoReady=Math.max(u.motoReady,u.motoClock+12+10*i);
        team.next=Math.max(team.next,now+12);
    }
};
// 车轮压地的影子固定在脚点；特技的高度只影响姿态与受击区，不改世界排序。
motoSkillStart=function(key:String,approach:Number):Void {
    var spec:Object=this.motoSkills[key];
    this.motoPrints=undefined;
    if(key=="cross"){
        this.motoCrossSpeed=Math.max(18,Math.min(28,this.motoSpeed));
        this.motoCrossCount++;
    }
    this.motoTrick=key;this.motoSpec=spec;
    this.motoSet("trick");this.motoPass=1;this.motoFlash=0;this.motoSpeed=0;
    this.motoMayFall=false;this.motoHitSent=false;
    this.motoSpecial.gotoAndStop(spec.slot);
    this.motoSpecial._visible=true;this.man._visible=false;
    this.motoSlideIn=key=="vault"?this.motoFace*Math.max(8,Math.min(14,(approach-94)/(spec.impact-6))):0;
    this.motoTrickTick();
};
motoSkillStop=function():Void {
    this.motoSpecial.gotoAndStop(1);this.motoSpecial._visible=false;
    this.man._visible=true;this.motoTrace.clear();
    this.area._yscale=336;this.area._y=-88;this.area._xscale=768;this.area._x=-96;
    this.icY=-118;this.新版人物文字信息._y=this.icY;
    this.motoTrick="";this.motoMayFall=false;this.motoSpec=null;
    this.motoTilt=0;this.motoPitch=0;this.motoYaw=1;
    this.motoSet("roll");this.motoSpeed=0;
    this.motoDraw(1,0);
    this.aabbCollider.updateFromUnitArea(this);
};
motoTrickTick=function():Void {
    var key:String=this.motoTrick, spec:Object=this.motoSpec;
    var k:Number=this.motoAge+1;
    if(k>spec.frames){
        if(spec.impact!=undefined && !this.motoHitSent){
            this.motoSkillStart("vent",0);return;
        }
        this.motoSkillStop();
        this.motoReady=this.motoClock+(this.motoSolo?7:16);
        if(key=="cross"){
            this.motoSpeed=this.motoCrossSpeed;this.motoPlan="";
            this.motoReady=this.motoClock+5;
        }
        if(key=="enter"){
            this.motoSpeed=9;
            this.motoPair.next=Math.max(this.motoPair.next,_root.帧计时器.当前帧数+12);
        }
        return;
    }
    var pose:MovieClip=this.motoSpecial.pose;
    // 仰射的第 11 至 14 帧在装配时按各分件的刚性转角衔接。
    pose.gotoAndStop(k);
    this.状态=spec.label;
    if(spec.sfx!=undefined && spec.sfx[k]!=undefined)this.vehicleCue(spec.sfx[k]);
    var land:Boolean=key=="vault";
    var cross:Boolean=key=="cross";
    var airborne:Boolean=cross?(k>=7 && k<19):(land && k>=6 && k<spec.impact);
    var prev:Number=this._x;
    if(cross)this.motoMove(this.motoFace*this.motoCrossSpeed,0);
    else if(airborne)this.motoMove(this.motoSlideIn,0);
    this.motoDriftX=this._x-prev;this.motoDriftZ=0;
    var g:MovieClip=this.motoTrace;
    g.clear();
    var shadow:Number=airborne?53:87;
    g.lineStyle();g.beginFill(0x0A0E11,airborne?16:30);g.moveTo(-shadow,0);
    g.curveTo(0,-12,shadow,0);g.curveTo(0,8,-shadow,0);g.endFill();
    // 以腾空和落地帧估算离地高度，落地即恢复，特技不提供无敌帧。
    var height:Number=airborne?Math.sin((k-5)*Math.PI/(spec.impact-5))*103:0;
    if(cross || key=="enter")height=spec.lift[k-1];
    this.icY=-118-height;
    this.新版人物文字信息._y=this.icY;
    this.area._y=-88-height;this.area._yscale=336;
    this.aabbCollider.updateFromUnitArea(this);
    this.motoMayFall=k>=spec.open && this.motoClock>=this.motoGripAt;
    var u:Object=this.vehicleTarget();
    var zGap:Number=Math.abs(u.Z轴坐标-this.Z轴坐标);
    var live:Boolean=u.hp>0 && u._parent===this._parent && u.是否为敌人!=this.是否为敌人;
    if(k==spec.impact && live && this.motoSeen>0 && !this.motoHitSent){
        var dx:Number=(u._x-this._x)*this.motoFace;
        if(zGap<24 && dx>spec.rect[0]*this.motoSize-19 && dx<spec.rect[2]*this.motoSize+19){
            this.motoHitSent=true;
            this.motoSend(true,undefined,spec.rect);
        }
    }
    var round:Array=spec.rounds[k];
    if(live && round!=undefined && (key=="up" || zGap<24)){
        for(var j:Number=0;j<round.length;j++)this.motoSend(false,undefined,round[j]);
    }
    // 收招只在车壳上亮灯。每帧随原画矩阵移动，保留诱导滑倒的时机。
    if(this.motoMayFall){
        var lamp:Array=spec.lamp[k-spec.open];
        if(lamp!=undefined){
            g.lineStyle(6,0xED5E21,38);g.moveTo(lamp[0],lamp[1]);g.lineTo(lamp[2],lamp[3]);
            g.lineStyle(2.5,0xFFC15D,96);g.moveTo(lamp[0],lamp[1]);g.lineTo(lamp[2],lamp[3]);
        }
    }
    // 后轮扫击先在空中接触，直到真正砸回地面才留下压痕。
    if(key=="slam" && k==spec.impact)this.vehiclePrint(121*this.motoSize,0,40,10,1);
    if(key=="tail" && k==16)this.vehiclePrint(-121*this.motoSize,0,41,9,4);
    if(land && k==spec.impact){
        this.vehiclePrint(-121*this.motoSize,0,48,11,6);
        this.vehiclePrint(121*this.motoSize,0,48,11,8);
    }
};
