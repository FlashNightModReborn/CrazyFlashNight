// 从原画炮口出发的能量落弹。载体固定在本次落点，世界深度、接触区与亮斑共用一个脚点。
// 只在触地帧提交一次原生判定。发射后不再读目标，不占用蜘蛛自己的钳击框。
t7PulseToken={};
t7PulseGlow=function(x:Number,y:Number,rx:Number,ry:Number,strength:Number):Void {
    this.lineStyle();
    this.beginGradientFill("radial",[0xF7FFFF,0x59D7FF,0x1971EF],[100*strength,77*strength,0],
        [0,62,255],{matrixType:"box",x:x-rx,y:y-ry,w:rx*2,h:ry*2,r:0});
    this.moveTo(x-rx,y-ry);this.lineTo(x+rx,y-ry);this.lineTo(x+rx,y+ry);
    this.lineTo(x-rx,y+ry);this.lineTo(x-rx,y-ry);this.endFill();
};
t7PulseTick=function():Void {
    var owner:MovieClip=this.ownerUnit;
    var active:Boolean=this._parent===_root.gameworld && owner._parent===this._parent &&
        owner.t7PulseToken===this.stamp && owner.hp>0 && owner.状态!="消失";
    if(!active || this.age>=this.flight+10){
        if(this.__dmOwner!=undefined)_root.地图元件.销毁显示对象(this,this.__dmOwner);
        else this.removeMovieClip();
        return;
    }
    if(_root.暂停)return;
    var age:Number=++this.age;
    var t:Number=age-this.flight;
    var x:Number,y:Number,u:Number,i:Number;
    this.clear();
    if(t<=0){
        // 两段曲线在顶点共用水平切线，第一段从实际关节角度切出，末段加速垂直落下。
        var rise:Number=this.flight-11;
        if(age<rise){
            u=age/rise;
            var v:Number=1-u;
            x=v*v*v*this.fromX+3*v*v*u*this.c1X+3*v*u*u*this.c2X+u*u*u*this.topX;
            y=v*v*v*this.fromY+3*v*v*u*this.c1Y-(3*v*u*u+u*u*u)*this.high;
        }else{
            u=(t+11)/11;
            x=this.topX*(1-u)*(1-u);
            y=(u*u-1)*this.high;
        }
        // 尘面先反光，离地越近越亮，不显示半径或计时线。
        if(t>=-13){
            var f:Number=(14+t)/14;
            this.glow(0,0,33+45*f,5+10*f,.16+.73*f*f);
            for(i=0;i<5;i++){
                var dx:Number=(i-2)*14+Math.sin(1.7*age+i)*6;
                var h:Number=(age*3+i*7)%22;
                this.lineStyle(1.4,0xA7EFFF,68*f);
                this.moveTo(dx,-h*f);this.lineTo(dx*.94,-(h+6)*f);
            }
        }
        var path:Array=this.trail;
        path.unshift({x:x,y:y});
        if(path.length>5)path.pop();
        for(i=path.length-1;i>0;i--){
            var w:Number=5-i;
            this.lineStyle(4*w,0x1781F0,10*w);
            this.moveTo(path[i].x,path[i].y);this.lineTo(path[i-1].x,path[i-1].y);
            this.lineStyle(w*1.42,0xC7F8FF,22*w);
            this.moveTo(path[i].x,path[i].y);this.lineTo(path[i-1].x,path[i-1].y);
        }
        this.glow(x,y,32,32,.95);
        this.glow(x,y,12,12,1);
    }
    if(t==0){
        owner.vehicleCue("dz_arc.wav",3,this._x);
        _root.子弹区域shoot传递(this.packet);
        this.packet=null;
    }
    if(t>=0){
        var a:Number=1-t/11;
        this.glow(0,-6,105*a+17,27*a+4,a);
        this.glow(0,-45*a,32*a,123*a,a);
        for(i=0;i<17;i++){
            var side:Number=(i%2==0?1:-1);
            var vx:Number=side*(1.6+(i*13%11)*.71);
            var vy:Number=4+(i*17%13);
            x=vx*(t+1);
            y=-(t+1)*(vy-.77*t);
            if(y<0){
                this.lineStyle(1+(i%3)*.61,i%4==0?0xFFC275:0xBCF9FF,95*a);
                this.moveTo(x,y);this.lineTo(x-vx*1.4,Math.min(1,y+vy-1.54*t));
            }
        }
    }
};
t7Pulse=function(b:Object,muzzle:Array):Void {
    var world:MovieClip=this._parent;
    var tx:Number=this.t7AimX, tz:Number=this.t7AimZ;
    if(isNaN(tx) || isNaN(tz))return;
    var dx:Number=muzzle[3]*this.t7Face;
    if(tx+dx<_root.Xmin || tx+dx>_root.Xmax)dx=-dx;
    tx=Math.max(_root.Xmin,Math.min(_root.Xmax,tx+dx));
    var depth:Number=world.getNextHighestDepth();
    var p:MovieClip=world.createEmptyMovieClip("t7Fall"+this._name+"_"+this.t7Clock+"_"+depth,depth);
    p._x=tx;p._y=tz;p.ownerUnit=this;p.stamp=this.t7PulseToken;
    if(world.__worldDepthSpace!=undefined)_root.地图元件.登记深度(p,"WorldY",0,1);
    var box:MovieClip=p.createEmptyMovieClip("area",1);
    box.beginFill(0,0);box.moveTo(-52,-210);box.lineTo(52,-210);
    box.lineTo(52,5);box.lineTo(-52,5);box.lineTo(-52,-210);box.endFill();
    box._visible=false;
    p.flight=muzzle[4];p.age=0;
    p.fromX=b.shootX-tx;p.fromY=b.shootY-tz;
    p.trail=[{x:p.fromX,y:p.fromY}];
    var lead:Number=Math.min(164,Math.abs(p.fromX)*.36);
    p.c1X=p.fromX+lead*this.t7Face;p.c1Y=p.fromY+lead*Math.tan(muzzle[2]*Math.PI/180);
    p.topX=p.fromX*.19;
    p.c2X=p.topX*(1+2*(p.flight-11)/33);
    p.high=Math.max(458,-p.fromY+202)+muzzle[3]*.35;
    b.区域定位area=box;b.子弹种类="近战子弹";b.子弹速度=0;
    b.shootX=tx;b.shootY=tz;b.shootZ=tz;b.Z轴攻击范围=31;
    b.击倒率=0;b.伤害类型="破击";b.魔法伤害属性="立场";
    b.击中后子弹的效果="铁枪能量弹火花";
    p.packet=b;p.glow=this.t7PulseGlow;p.onEnterFrame=this.t7PulseTick;
    this.vehicleCue("dz_rocket.wav");
};
