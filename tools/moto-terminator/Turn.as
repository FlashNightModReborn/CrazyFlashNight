// 弯中横截面。原画局部坐标为纵向 x、向下 y，第三个坐标是离车架中线的横向距离。
// 视角在同一半圈连续变化，车头/车尾分别绘制，左右弯由单位方向复用。
motoPanel=function(g:MovieClip,color:Number,p:Array,line:Number):Void {
    var c:Number=this.motoC,s:Number=this.motoS;
    var x0:Number=p[0]*c-p[2]*s;
    var y0:Number=p[1]+p[0]*s*0.096;
    g.lineStyle(line==undefined?1.7:line,0x090D11,100);
    g.beginFill(color,100);
    g.moveTo(x0,y0);
    for(var i:Number=3;i<p.length;i+=3)g.lineTo(p[i]*c-p[i+2]*s,p[i+1]+p[i]*s*0.096);
    g.lineTo(x0,y0);g.endFill();
};
motoRim=function(g:MovieClip,x:Number,y:Number,r:Number,color:Number):Void {
    g.lineStyle(1.7,0x07090B,100);
    g.beginFill(color,100);
    var w:Number=r*Math.abs(this.motoS);
    g.moveTo(x+w,y);
    for(var i:Number=1;i<=12;i++)g.lineTo(x+w*Math.cos(i*0.5235988),y+r*Math.sin(i*0.5235988));
    g.endFill();
};
motoTyre=function(g:MovieClip,centre:Number,wide:Number):Void {
    var s:Number=this.motoS,c:Number=this.motoC;
    var x:Number=centre*c,y:Number=-48.5+centre*s*0.096;
    var w:Number=s*wide, r:Number=c*(s<0?-48.5:48.5);
    g.lineStyle(1.3,0x080B0F,100);
    g.beginFill(0x242930,100);g.moveTo(x-w,y-48.5);
    var i:Number,a:Number;
    for(i=1;i<=16;i++){
        a=i*0.19634954;
        g.lineTo(x-w+r*Math.sin(a),y-48.5*Math.cos(a));
    }
    for(i=16;i>=0;i--){
        a=i*0.19634954;
        g.lineTo(x+w+r*Math.sin(a),y-48.5*Math.cos(a));
    }
    g.lineTo(x-w,y-48.5);g.endFill();
    // 胎纹相位跟随实走距离，过弯内侧不会因换面重置。
    for(i=0;i<10;i++){
        a=i*0.31415927+((s<0?360-this.motoSpin:this.motoSpin)%18)*0.017453293;
        var dy:Number=y-48.5*Math.cos(a),dx:Number=x+r*Math.sin(a);
        if(dy<y-46 || dy>y+46)continue;
        g.lineStyle(3.3,0x0C1014,100);g.moveTo(dx-w*0.94,dy-2);g.lineTo(dx,dy+1);g.lineTo(dx+w*0.94,dy-2);
        g.lineStyle(1.4,0x525B65,100);g.moveTo(dx-w*0.9,dy);g.lineTo(dx,dy+3);g.lineTo(dx+w*0.75,dy+1);
    }
};
motoDeck=function(g:MovieClip):Void {
    this.motoPanel(g,0x272F36,[-141,-122,24,-121,-140,22,-71,-153,23,50,-149,20,50,-149,-20,-71,-153,-23,-121,-140,-22,-141,-122,-24]);
    this.motoPanel(g,0x4A525B,[-119,-140,17,-72,-154,17,-49,-153,16,-49,-153,-16,-72,-154,-17,-119,-140,-17]);
    this.motoPanel(g,0x747D88,[-71,-154,16,47,-150,16,50,-149,10,-65,-151,11],1);
    this.motoPanel(g,0x13191D,[-37,-152,12,35,-150,12,35,-150,-12,-37,-152,-12],1);
    for(var i:Number=-1;i<=1;i+=2){
        this.motoPanel(g,0x30363D,[-59,-114,26*i,-38,-139,29*i,6,-139,29*i,23,-111,28*i,27,-59,25*i,-60,-59,24*i]);
        this.motoPanel(g,0x515963,[-55,-109,26*i,-36,-137,29*i,3,-137,29*i,14,-118,28*i,-3,-95,27*i,-55,-92,26*i],1);
        this.motoPanel(g,0x77818C,[-37,-137,29*i,3,-137,29*i,10,-126,29*i,0,-132,29*i,-33,-132,29*i],0.7);
        this.motoPanel(g,0x20252A,[-55,-82,26*i,-4,-82,26*i,18,-94,26*i,22,-71,26*i,-54,-71,26*i],0.9);
    }
};
motoNose=function(g:MovieClip):Void {
    for(var i:Number=-1;i<=1;i+=2){
        // 前叉外侧、内侧活塞、下端固定座。
        this.motoPanel(g,0x22292F,[69,-134,18*i,78,-134,29*i,123,-53,25*i,118,-46,18*i]);
        this.motoPanel(g,0x89929C,[84,-114,21*i,88,-112,24*i,116,-61,22*i,113,-61,19*i],1);
        this.motoPanel(g,0x495057,[106,-76,18*i,116,-72,26*i,127,-48,24*i,120,-42,17*i]);
    }
    this.motoPanel(g,0x343A40,[57,-169,-8,57,-169,8,76,-149,18,76,-149,-18]);
    this.motoPanel(g,0x171B21,[82,-157,14,82,-157,-14,96,-147,-25,103,-124,-23,95,-111,-13,95,-111,13,103,-124,23,96,-147,25]);
    this.motoPanel(g,0x757F89,[82,-157,-14,82,-157,14,93,-149,21,96,-144,0,93,-149,-21]);
    this.motoPanel(g,0x4D555E,[96,-145,-23,96,-145,23,104,-135,16,107,-130,0,104,-135,-16]);
    this.motoPanel(g,0x292E35,[105,-134,14,107,-130,0,105,-134,-14,99,-115,-10,99,-115,10]);
    var x:Number=109*this.motoC,y:Number=-132.5+109*this.motoS*0.096;
    this.motoRim(g,x,y,8.6,0x56606A);
    this.motoRim(g,x,y,5.9,0xC50C0B);
    this.motoRim(g,x+this.motoS,y-1,2.3,0xFFF0B1);
    for(i=-1;i<=1;i+=2)this.motoRim(g,97*this.motoC+i*16*this.motoS,-121+97*this.motoS*0.096,3.1,0xE11D0E);
};
motoTail=function(g:MovieClip):Void {
    this.motoPanel(g,0x0D1217,[-133,-136,-22,-133,-136,22,-146,-121,24,-136,-103,15,-136,-103,-15,-146,-121,-24]);
    this.motoPanel(g,0x565F68,[-130,-138,24,-130,-138,-24,-149,-126,-15,-149,-126,15]);
    this.motoPanel(g,0x89939E,[-131,-138,23,-131,-138,-23,-135,-135,-21,-135,-135,21],1);
    this.motoPanel(g,0x9E190F,[-148,-125,-14,-148,-125,14,-149,-120,11,-149,-120,-11],1);
    this.motoPanel(g,0xFD5739,[-148,-124,-10,-148,-124,10,-148,-122,8,-148,-122,-8],0.5);
    for(var i:Number=-1;i<=1;i+=2){
        this.motoPanel(g,0x343B43,[-118,-137,22*i,-122,-134,32*i,-149,-116,28*i,-146,-112,19*i]);
        var x:Number=-150*this.motoC-i*23*this.motoS,y:Number=-116-150*this.motoS*0.096;
        this.motoRim(g,x,y,7.8,0x707A84);
        this.motoRim(g,x,y,5,0x12161B);
        this.motoPanel(g,0x555965,[-125,-105,17*i,-121,-114,23*i,-113,-50,25*i,-123,-45,19*i]);
    }
};
motoView=function(v:MovieClip,c:Number):Void {
    var s:Number=c>=1?0:this.motoArc*Math.sqrt(Math.max(0,1-c*c));
    var nose:Boolean=s>=0;
    if(s==0 && !this.motoBent)return;
    this.motoBent=s!=0;
    this.motoC=c;this.motoS=s;
    v.deck.clear();v.endCaps.clear();v.nearTyre.clear();v.farTyre.clear();
    v.chassis._xscale=100*Math.max(0.10,c);
    v.chassis._x=-17*s;
    v.chassis._alpha=v.gun_far._alpha=v.gun_near._alpha=Math.min(100,c*460);
    v.wheel_front._x=121.1*c-15*s;v.wheel_rear._x=-121.1*c-17*s;
    v.wheel_front._y=-48.6+11.62*s;v.wheel_rear._y=-48.5-11.62*s;
    v.wheel_front._xscale=v.wheel_rear._xscale=100*Math.max(0.005,c);
    v.wheel_front._visible=v.wheel_rear._visible=c>0.03;
    v.gun_near._x-=36*s;v.gun_far._x+=36*s;
    v.gun_near._y-=2.3*s;v.gun_far._y-=2.3*s;
    // 筋板在侧视原画上被车轮遮住。轮缘必须进入车架后方，不能一次交换图层。
    v.wheel_front._alpha=v.wheel_rear._alpha=100;
    v.innerFront._visible=v.innerRear._visible=false;
    if(s==0)return;
    var outer:MovieClip=nose?v.wheel_rear:v.wheel_front;
    var inner:MovieClip=nose?v.innerRear:v.innerFront;
    var under:Number=Math.min(100,Math.max(0,(0.97-c)*420));
    inner._visible=outer._visible && under>0;
    inner._x=outer._x;inner._y=outer._y;inner._xscale=outer._xscale;
    inner.spin._rotation=this.motoSpin;
    outer._alpha=100-under;
    inner._alpha=Math.min(100,under*2);
    this.motoTyre(nose?v.nearTyre:v.farTyre,121.1,15);
    this.motoTyre(nose?v.farTyre:v.nearTyre,-121.1,17);
    this.motoDeck(v.deck);
    // 车架横梁与两端护套从前轮后侧穿过，避免端盖浮在半空。
    for(var j:Number=-1;j<=1;j+=2){
        var bar:Number=nose?55:-49;
        this.motoPanel(v.deck,0x333B43,[bar,-79,10*j,bar,-79,35*j,bar,-57,35*j,bar,-57,10*j]);
        this.motoPanel(v.deck,0x737E89,[bar,-78,13*j,bar,-78,33*j,bar,-74,33*j,bar,-74,13*j],1);
        this.motoPanel(v.deck,0x171C20,[bar,-66,14*j,bar,-66,33*j,bar,-61,33*j,bar,-61,14*j],1);
    }
    if(nose)this.motoNose(v.endCaps);else this.motoTail(v.endCaps);
    // 两侧横梁端盖与轴心，朝后时保留封闭的后盖。
    for(var i:Number=-1;i<=1;i+=2){
        var x:Number=(nose?59:-50)*c+36*s*i, y:Number=-68+(nose?59:-50)*s*0.096;
        this.motoRim(v.endCaps,x,y,10.5,0x454F58);
        this.motoRim(v.endCaps,x,y,7,0x161B20);
        if(nose)this.motoRim(v.endCaps,x,y,3.2,0x56606A);
    }
    var opacity:Number=Math.min(100,Math.max(0,(Math.abs(s)-0.13)*217));
    v.endCaps._alpha=v.deck._alpha=opacity;
    v.nearTyre._alpha=v.farTyre._alpha=Math.min(100,Math.abs(s)*405);
};

// 车把先转过中线，车体质心仍沿原方向滑行。入弯只选一次换道方向，玩家可以守出弯点。
motoEnterBend=function(dir:Number, dz:Number):Void {
    this.motoEntry=dir;
    var fast:Boolean=this.motoSolo && (this.motoClock<this.motoSurge || this.motoClock<this.motoPulse);
    this.motoSlip=fast?1:0.58;
    var z:Number=this.Z轴坐标;
    var side:Number=dz<0?-1:1;
    // 贴近连击时从近侧甩开，开阔区正常切回目标车道。边界优先于编队分流。
    if(fast && Math.abs(dz)<48)side=dz==0?(this.motoSlot==0?-1:1):-side;
    // 车头已经翻面时轮迹仍向前滑，按整个弯道的纵深选择甩尾方向。
    var rear:Number=this.vehicleRoad!=null?this.vehicleRoadFloor(this._x+dir*110):_root.Ymin;
    var up:Number=z-rear, down:Number=_root.Ymax-z;
    var need:Number=fast?120:94;
    if((side>0?down:up)<need)side=up>down?-1:1;
    this.motoArc=side;
    this.motoSet("turn");
};
// 世界坐标中记录真实落点。换向中线会翻面，上一帧轨迹不能跟着翻。
// 轮胎只在打滑或高速换道时留下浓痕，松开后原有烟带继续散开。
motoTracks=function(g:MovieClip,reach:Number,depth:Number):Void {
    var side:Number=this.motoFace,scale:Number=this.motoSize*Math.abs(this._xscale)*0.01;
    if(!(scale>0))return;
    var turn:Boolean=this.motoMode=="turn";
    var drive:Boolean=(this.motoMode=="roll" || this.motoMode=="burst") && this.motoSpeed>0;
    var x:Number=this._x,z:Number=this.Z轴坐标,tilt:Number=this.motoTilt;
    var amount:Number=turn?0.58+0.42*Math.abs(this.motoS):
        drive?Math.min(1,Math.abs(this.motoDriftX)/30)*(0.15+0.85*Math.abs(this.motoSteer)):0;
    var skid:Array=this.motoPrints;
    if(amount>0.10 && (Math.abs(this.motoDriftX)+Math.abs(this.motoDriftZ)>1)){
        if(skid==undefined){skid=[];this.motoPrints=skid;}
        var rear:Number=this.man.wheel_rear._x-depth*tilt;
        var front:Number=this.man.wheel_front._x+depth*tilt;
        var last:Array=skid[skid.length-1];
        var rx:Number=x+side*scale*rear,rz:Number=z-depth*scale;
        if(last!=undefined && (Math.abs(rx-last[0])>87 || Math.abs(rz-last[1])>48)){
            skid.length=0;
        }
        skid.push([rx,rz,x+side*scale*front,z+depth*scale,this.motoClock,amount,turn]);
    }
    if(skid==undefined)return;
    while(skid.length>0 && this.motoClock-skid[0][4]>=21)skid.shift();
    if(skid.length==0){this.motoPrints=undefined;return;}
    var prevX:Number,prevY:Number,ax:Number,ay:Number;
    for(var i:Number=0;i<skid.length;i++){
        var p:Array=skid[i];
        var t:Number=this.motoClock-p[4];
        var alpha:Number=(1-t/21)*p[5];
        var py:Number=(p[1]-z)/scale;
        var px:Number=(p[0]-x)*side/scale-py*tilt;
        var by:Number=(p[3]-z)/scale;
        var bx:Number=(p[2]-x)*side/scale-by*tilt;
        if(i>0 && p[4]==skid[i-1][4]+1 && p[5]>0.24){
            g.lineStyle(9,0x211D1B,51*alpha);g.moveTo(prevX,prevY);g.lineTo(px,py);
            g.lineStyle(2.3,0x111012,71*alpha);g.moveTo(prevX,prevY-2);g.lineTo(px,py-2);
            g.lineStyle(1.6,0x151518,57*alpha);g.moveTo(prevX,prevY+2);g.lineTo(px,py+2);
            if(p[6]){
                g.lineStyle(4,0x1A1818,42*alpha);g.moveTo(ax,ay);g.lineTo(bx,by);
            }
        }
        prevX=px;prevY=py;ax=bx;ay=by;
        if(t>15 || p[5]<0.22 || Math.abs(px)>480)continue;
        // 漂移时后轮横向甩出密烟，高速换道时则为低而长的尘尾。
        var k:Number=p[4],s:Number=Math.sin(k*2.31);
        var dy:Number=(p[6]?3.4:2.13)*t+0.04*t*t+4;
        var cx:Number=px+dy*tilt+side*t*(s+0.6)-9;
        var cy:Number=py-dy+Math.cos(k*1.4)*3;
        var w:Number=(18+3.34*t+6*s)*(p[6]?1.02:1.32);
        var h:Number=(9+1.34*t)*(p[6]?1.45:1.06);
        var opacity:Number=alpha*(1-t/22);
        g.lineStyle();
        g.beginFill(0x49433E,47*opacity);
        g.moveTo(cx-w,cy+3);g.lineTo(cx-0.38*w,cy-h*0.55);g.lineTo(cx+w,cy-h*0.18);
        g.lineTo(cx+w*0.68,cy+h*0.78);g.lineTo(cx-w*0.42,cy+h);g.endFill();
        g.beginFill(p[6]?0xB4B0A5:0xB49C7E,70*opacity);
        g.moveTo(cx-w,cy);g.lineTo(cx-w*0.39,cy-h*0.72);g.lineTo(cx+w*0.07,cy-h);
        g.lineTo(cx+w*0.35,cy-0.6*h);g.lineTo(cx+w,cy-0.28*h);
        g.lineTo(cx+w*0.43,cy+0.42*h);g.lineTo(cx-w*0.69,cy+h*0.64);g.endFill();
        // 高速处额外带起薄层浮尘，近侧散粒比厚烟先越过轮缘。
        g.beginFill(p[6]?0xD6CFC0:0xC6AD8C,43*opacity);
        g.moveTo(cx-w*0.89,cy-h*0.28);g.lineTo(cx-w*0.56,cy-h*1.05);
        g.lineTo(cx-w*0.13,cy-h*1.32);g.lineTo(cx+w*0.36,cy-h*0.79);
        g.lineTo(cx+w*0.4,cy+h*0.3);g.lineTo(cx-w*0.6,cy+h*0.31);g.endFill();
        g.lineStyle(2.1,0xE4CCAC,62*opacity);g.moveTo(cx-w*0.62,cy-h*0.5);g.lineTo(cx+w*0.11,cy-h);
        g.lineStyle(2.6,0x2A2928,86*opacity);g.moveTo(cx+s*w,cy-dy*0.63);g.lineTo(cx+s*w-3,cy-dy*0.63-1);
        if(t<9){
            g.lineStyle(1.4,0xFFD593,74*opacity);g.moveTo(cx-w*0.53,py-3);g.lineTo(cx+w*0.42,py-5);
            g.lineStyle(2,0x3C3937,77*opacity);g.moveTo(cx+s*w,py-6);g.lineTo(cx+s*w-6,py-7);
        }
    }
};
