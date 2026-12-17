// 受击与诱导两条入口共用同一段侧滑。动作只写运动和姿势，伤害、击杀沿用单位事件。
motoStartSlide=function():Void {
    this.motoSet("slide");this.motoMayFall=false;this.motoFell=false;
    this.motoFlash=0;this.motoBlock=0;this.motoSpeed=0;
    this.motoSkidX=Math.max(-11,Math.min(11,this.motoDriftX));
    this.motoSkidZ=Math.max(-4,Math.min(4,this.motoDriftZ));
    this.motoSkidYaw=this.motoYaw;
    this.motoSkidTilt=this.motoTilt;
    this.motoReady=this.motoClock+68;
    this.motoNextRush=this.motoClock+150;
    this.motoRecoveryAt=this.motoClock+this.motoCue.slide+this.motoCue.down;
};
// 倒地时，上沿轮辋和接地胎面是两个相隔一段厚度的椭圆，胎纹跟随轮胎相位。
motoSidewall=function(g:MovieClip,x:Number,y:Number,r:Number,thick:Number):Void {
    g.lineStyle(1.6,0x090B10,100);
    g.beginFill(0x242930,100);
    var i:Number, a:Number;
    g.moveTo(x-48.5,y);
    for(i=-8;i<=8;i++){
        a=i*0.19634954;
        g.lineTo(x+48.5*Math.sin(a),y+r*Math.cos(a)+thick);
    }
    for(i=8;i>=-8;i--){
        a=i*0.19634954;
        g.lineTo(x+48.5*Math.sin(a),y+r*Math.cos(a));
    }
    g.endFill();
    for(i=-6;i<=6;i++){
        a=i*0.22439948+(this.motoSpin%12)*0.017453293;
        var px:Number=x+48.5*Math.sin(a), py:Number=y+r*Math.cos(a);
        var w:Number=4*Math.cos(a);
        g.lineStyle(3.3,0x10141A,100);g.moveTo(px,py);g.lineTo(px-w,py+0.55*thick);g.lineTo(px,py+thick);
        g.lineStyle(1.1,0x535860,100);g.moveTo(px+1,py+1);g.lineTo(px-w+1,py+0.55*thick);
    }
};
motoFold=function(v:MovieClip,hit:Number,u:Number):Void {
    // 向远侧倾覆。外露面加宽，轮缘绕地面着点折下，车架与外壳保留厚度。
    // 胎面厚度先露，轮辋随后倾倒。车架在接地时有一次短促回弹。
    var roll:Number=u*1.10403;
    var rim:Number=Math.cos(roll);
    var depth:Number=23.52*Math.sin(roll);
    var z:Number=1-0.855*(1-rim);
    var flex:Number=Math.sin(u*Math.PI);
    var side:MovieClip=v.farTyre;
    if(this.motoFoldPose!=u){
        side.clear();side._alpha=100;
        if(u>0){
            this.motoSidewall(side,121.1,-48.6*rim-depth+2.8*flex,48.6*rim,depth);
            this.motoSidewall(side,-121.1,-48.5*rim-depth-2.8*flex,48.5*rim,depth);
        }
        this.motoFoldPose=u;
    }
    v.wheel_front._yscale=v.wheel_rear._yscale=100*rim;
    v.wheel_front._y=-48.6*rim-depth;v.wheel_rear._y=-48.5*rim-depth;
    v.chassis._yscale=100*z;v.chassis._y=-5*u+2*flex;
    v.chassis._rotation=2.8*flex;
    v.wheel_front._y+=2.8*flex;v.wheel_rear._y-=2.8*flex;
    v.gun_near._yscale=v.gun_far._yscale=100*(1-0.27*u);
    v.gun_near._y=-68+36*u+4*flex;v.gun_far._y=-68+5*u-3*flex;
    v.gun_near._rotation=v.gun_far._rotation=7*u;
    var cap:MovieClip=v.deck;
    cap.clear();cap._alpha=100*u;
    if(u>0){
        var y:Number=-145*z-5*u;
        cap.lineStyle(1.8,0x090E12,100);cap.beginFill(0x333B45,100);
        cap.moveTo(-121,y+17);cap.lineTo(-60,y-2);cap.lineTo(53,y);
        cap.lineTo(102,y+19);cap.lineTo(59,y+29);cap.lineTo(-58,y+27);
        cap.lineTo(-121,y+17);cap.endFill();
        cap.beginFill(0x15191D,100);cap.moveTo(-54,y+5);cap.lineTo(37,y+6);
        cap.lineTo(47,y+21);cap.lineTo(-53,y+19);cap.lineTo(-54,y+5);cap.endFill();
        cap.lineStyle(2.4,0x717D85,100);
        for(var i:Number=0;i<6;i++){cap.moveTo(-48+i*14,y+7);cap.lineTo(-44+i*14,y+17);}
        cap.lineStyle(2.4,0x9AA6AE,95);cap.moveTo(-111,y+17);cap.lineTo(-64,y+4);
        cap.lineStyle(2,0x0C0F13,90);cap.moveTo(61,y+5);cap.lineTo(42,y+25);cap.lineTo(-69,y+23);cap.lineTo(-85,y+11);
        cap.lineStyle(2,0x636D75,100);cap.moveTo(74,y+10);cap.lineTo(60,y+24);cap.lineTo(50,y+25);
        var road:MovieClip=v.road;
        road.lineStyle(26,0x070D11,29*u);road.moveTo(-118,-9);road.lineTo(111,-9);
    }
    // 仅表现改为侧滚投影，判定仍按原倒地和起身曲线。
    this.area._yscale=336*(1-0.38*hit);this.area._y=-88+33*hit;
};
motoSkidTick=function():Void {
    var k:Number=this.motoAge, spec:Object=this.motoCue, v:MovieClip=this.man;
    var yaw:Number=1, fold:Number=1, roll:Number=1;
    this.motoTilt=0;this.motoPitch=0;this.motoAim=0;
    if(this.motoMode=="slide"){
        var t:Number=Math.min(1,k/spec.slide);
        var glide:Number=(1-t)*(1-t);
        this.motoMove(this.motoSkidX*glide,this.motoSkidZ*glide);
        yaw=1-(1-this.motoSkidYaw)*Math.max(0,1-2*t);
        this.motoTilt=this.motoSkidTilt*glide;
        fold=Math.max(0,2*t-1);
        roll=t<0.8?Math.pow(t/0.8,1.48):1-0.045*Math.sin((t-0.8)*Math.PI*5);
        this.motoSpin=(this.motoSpin+12*glide)%360;
        if(k>=spec.slide){
            this.motoSet("down");this.刚体=false;this.免疫击退=false;
        }
    }else if(this.motoMode=="down"){
        if(this.motoClock>=this.motoRecoveryAt){
            this.motoSet("rise");this.刚体=true;this.免疫击退=true;
        }
    }else{
        var lift:Number=Math.min(1,k/spec.rise);
        fold=1-lift*lift*(3-2*lift);
        roll=fold;
        if(k>=spec.rise){
            this.motoSet("roll");this.motoSpeed=0;this.motoGripAt=this.motoClock+96;this.motoFirstGrip=true;
        }
    }
    this.状态=this.motoMode=="slide"?"击倒":this.motoMode=="down"?"倒地":this.motoMode=="rise"?"起身":"空手站立";
    this.motoDraw(yaw,0);
    if(yaw==1)this.motoFold(v,fold,roll);
    if(this.motoMode=="slide"){
        this.motoGrit(v.cue,-87,0,19,Math.min(1,k*0.5),1);
    }else if(this.motoMode=="down" || this.motoMode=="rise"){
        // 蒸汽从本帧车架的真实排气口逸出，再按世界竖直方向上升。
        var steam:MovieClip=v.road;
        var anchor:Object={x:-149,y:-117};
        v.chassis.localToGlobal(anchor);v.globalToLocal(anchor);
        for(var j:Number=0;j<3;j++){
            var age:Number=(this.motoClock+j*6)%18;
            var x:Number=anchor.x-j*4-age*0.57,y:Number=anchor.y-age*2.1;
            steam.lineStyle(2+j,0xB0BAB7,(39-2.1*age)*roll);
            steam.moveTo(x,y);steam.curveTo(x+4*Math.sin(age*0.4+j),y-7,x-6,y-16);
        }
    }
};
