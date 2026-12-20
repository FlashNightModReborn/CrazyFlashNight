// 地面琥珀预告。冷白为活跃接触区。圈的横轴和纵深与判定使用同一对半径。
function hkRing(g:MovieClip,x:Number,z:Number,rx:Number,rz:Number,c:Number,opacity:Number,width:Number):Void {
    if(opacity<1 || rx<=0)return;
    g.lineStyle(width,c,opacity);
    g.moveTo(x+rx,z);
    for(var i:Number=1;i<=32;i++){
        var a:Number=i*.19634954;
        g.lineTo(x+rx*Math.cos(a),z+rz*Math.sin(a));
    }
}
function hkWarn(g:MovieClip,p:Object,age:Number,remain:Number,cut:Boolean):Void {
    if(age<0)return;
    var f:Number=Math.min(1,age/9);
    var k:Number=Math.max(0,1-remain/40);
    var x:Number=p.x,z:Number=p.z;
    var rx:Number=p.rx,rz:Number=p.rz;
    var c:Number=cut?0xFF7844:0xFFB752;
    hkBezel(g,x,z,rx,rz,0xFF7235,(6+6*k)*f);
    hkRing(g,x,z,rx,rz,0x592931,45*f,4);
    hkRing(g,x,z,rx,rz,c,(66+26*k)*f,1.6);
    var r:Number=1-.85*k;
    hkRing(g,x,z,rx*r,rz*r,0xFFE694,74*f,1.6);
    hkLight(g,x,z,26+23*k,0xFF8029,85*f);
    for(var d:Number=-1;d<=1;d+=2){
        var u:Number=x+rx*d;
        hkSeam(g,1,0xFFECC2,95*f,2.5,[u-12*d,z-6,u,z,u-12*d,z+6]);
        hkSeam(g,1,0xFFFFFF,95*f,1.6,[x+d*6,z,x+d*24,z]);
    }
    hkSeam(g,1,0xFFDC8A,96*f,2,[x,z-6,x,z-20-22*k]);
    if(cut){
        for(var j:Number=0;j<3;j++){
            var h:Number=x+p.dir*(34+j*26);
            hkSeam(g,1,0xFFFBED,97*f,2.3,[h-9*p.dir,z-6,h,z,h-9*p.dir,z+6]);
        }
    }
}
// 一条由两端宽度确定的楔形光带。与方向垂直展开，斜射时不变扁。
function hkBand(g:MovieClip,x:Number,y:Number,u:Number,v:Number,a:Number,b:Number,c:Number,f:Number):Void {
    if(f<1)return;
    var dx:Number=u-x,dy:Number=v-y;
    var len:Number=Math.sqrt(dx*dx+dy*dy);
    if(!(len>0))return;
    var nx:Number=-dy/len,ny:Number=dx/len;
    g.lineStyle();g.beginFill(c,f);
    g.moveTo(x+a*nx,y+a*ny);g.lineTo(u+b*nx,v+b*ny);
    g.lineTo(u-b*nx,v-b*ny);g.lineTo(x-a*nx,y-a*ny);
    g.lineTo(x+a*nx,y+a*ny);g.endFill();
}
function hkBolt(g:MovieClip,p:Object,age:Number):Void {
    var t:Number=Math.min(1,age/p.flight);
    var q:Number=Math.max(0,t-.42);
    var f:Number=Math.min(1,(p.flight+5-age)/6);
    var x:Number=p.fromX,y:Number=p.fromY;
    var a:Number=p.x-x,b:Number=p.z-y;
    var u:Number=x+a*t,v:Number=y+b*t;
    var r:Number=10+t*12;
    hkBand(g,x,y,u,v,1,10,0x59BDFF,46*f);
    hkBand(g,x+a*q,y+b*q,u,v,1,r,0x258EFF,80*f);
    hkBand(g,x+a*q,y+b*q,u,v,0,r*.6,0xB6FBFF,94*f);
    if(age<p.flight){
        hkLight(g,u,v,r*3.4,0x1A85FF,90);
        hkBezel(g,u,v,r,r,0x63E9FF,98);
        hkBezel(g,u,v,r*.63,r*.63,0xFFFFFF,100);
        hkRing(g,u,v,r*1.32,r*1.32,0x83FFFF,70,2);
        hkBand(g,u-r*2.7,v,u+r*2.7,v,2,0,0xF0FFFF,90);
    }
}
// 后半球是 T7T 的 11 张原始放电画帧，地面亮边单独按本次扩散带推进。
// 原作首帧就达到全宽。这里把前四张分给扩张过程，最后一个采样点之后再让壳破开。
function hkSpread(g:MovieClip,p:Object,t:Number,r:Number):Void {
    var x:Number=p.x,z:Number=p.z,w:Number=p.rx*r,h:Number=p.rz*r;
    var shell:MovieClip=p.side<0?this.hkShellL:this.hkShellR;
    shell._visible=t<=25;
    if(t<=25){
        var k:Number=t<=18?1+Math.floor(t/6):4+t-18;
        if(shell._currentframe!=k)shell.gotoAndStop(k);
        shell._x=x;shell._y=z;
        shell._xscale=shell._yscale=100*w/230;
    }
    if(t<23){
        var f:Number=Math.min(1,(23-t)/5);
        var inner:Number=t==0?0:1-.17/r;
        // 后缘让出半透明的壳面，前缘由原脉冲裂纹和连续的接触线共同标出。
        hkRing(g,x,z,w,h,0x2287E4,32*f,7);
        hkRing(g,x,z,w,h,0x9EF8FF,82*f,2.2);
        if(inner>0)hkRing(g,x,z,w*inner,h*inner,0x88DEFF,43*f,1.35);
        for(var i:Number=0;i<12;i++){
            var a:Number=(i+.11*t)*Math.PI/6;
            var u:Number=w*Math.cos(a),v:Number=h*Math.sin(a);
            hkBand(g,x+u*inner,z+v*inner,x+u,z+v,0,2,0xD0FEFF,85*f);
        }
    }
    if(t<10){
        var flashPower:Number=1-t/10;
        hkIon(g,x,z-10,161,74,flashPower);
        hkIon(g,x,z-35*flashPower,45*flashPower,178*flashPower,flashPower);
        for(var j:Number=-1;j<=1;j++){
            var peak:Number=(j==0?166:105)*flashPower;
            hkBand(g,x+15*j,z,x+84*j*flashPower-p.side*20,z-peak,24*flashPower,0,
                j==0?0xFBFFFF:0x83EAFF,(j==0?98:84)*flashPower);
        }
    }
    if(t<26)hkBlast(g,p,t);
}

// 重炮的同轴渐变垂直于主束，脚点处水平截断。保留原有的接触圈，外晕不铺成另一段判定。
function hkSheet(g:MovieClip,x:Number,y:Number,u:Number,v:Number,r:Number,f:Number):Void {
    var dx:Number=u-x,dz:Number=v-y;
    var len:Number=Math.max(1,Math.sqrt(dx*dx+dz*dz));
    var nx:Number=-dz/len,ny:Number=dx/len;
    var width:Number=89*r;
    var c:Number=(x+u)*.5,h:Number=(y+v)*.5;
    g.lineStyle();
    g.beginGradientFill("linear",[0x166ADC,0x166ADC,0x32BDFF,0x96F1FF,0x32BDFF,0x166ADC,0x166ADC],
        [0,25*f,87*f,100*f,87*f,25*f,0],[0,44,83,127,171,210,255],
        {matrixType:"box",x:c-width,y:h-len*.5,w:2*width,h:len,r:Math.atan2(ny,nx)});
    g.moveTo(x+nx*width,y+ny*width);g.lineTo(u-1.6*width,v);
    g.lineTo(u+1.6*width,v);g.lineTo(x-nx*width,y-ny*width);
    g.lineTo(x+nx*width,y+ny*width);g.endFill();
    for(var i:Number=0;i<3;i++){
        var a:Number=(i==0?19:i==1?13:7)*r,b:Number=(i==0?42:i==1?27:16)*r;
        var color:Number=i==0?0x32BDFF:i==1?0x96F1FF:0xFCFFFF;
        g.lineStyle();g.beginFill(color,(i==0?51:i==1?88:100)*f);
        g.moveTo(x+a*nx,y+a*ny);g.lineTo(u-b,v);g.lineTo(u+b,v);
        g.lineTo(x-a*nx,y-a*ny);g.lineTo(x+a*nx,y+a*ny);g.endFill();
    }
}
// 亮沿在光柱外侧逆向爬升，让白芯持续稳定。
function hkFilament(g:MovieClip,x:Number,y:Number,u:Number,v:Number,t:Number,d:Number):Void {
    g.lineStyle(1.6,0xDFFEFF,84);
    for(var i:Number=0;i<=9;i++){
        var f:Number=i/9;
        var s:Number=Math.sin(i*6.8+t*.28)+.6*Math.sin(i*11-t*.24);
        var edge:Number=d*((16+24*f)+s*7);
        var a:Number=x+(u-x)*f+edge,b:Number=y+(v-y)*f+Math.sin(i*1.72+t*.38)*9;
        if(i==0)g.moveTo(a,b);else g.lineTo(a,b);
    }
}

// 两个光源先合束，再形成连续的切面。预告只留细引导线，收光阶段不产生命中。
function hkBlade(g:MovieClip,b:Object,t:Number):Void {
    var x:Number=b.x,z:Number=b.z;
    var ax:Number=(b.l.fromX+b.r.fromX)*.5;
    var ay:Number=Math.max(b.l.fromY,b.r.fromY);
    var u:Number=ax+(x-ax)*.29,v:Number=ay+(z-ay)*.29;
    var f:Number=t<0?(t+27)/27:Math.min(1,(b.span+9-t)/10);
    var warm:Boolean=t<0;
    var tick:Number=t%27;
    var kick:Number=warm?0:Math.max(0,1-t/10);
    var beat:Number=warm?0:Math.max(0,1-Math.abs(tick-6)/8);
    var s:Number=warm?.09*f:(1+kick*.44+beat*.17+Math.sin(t*.36)*.028)*f;
    var lamp:MovieClip=this.searchBeam;
    lamp._visible=f>0;lamp._x=u;lamp._y=v;
    lamp._rotation=Math.atan2(z-v,x-u)*180/Math.PI;
    lamp._xscale=lamp._yscale=100*Math.sqrt((x-u)*(x-u)+(z-v)*(z-v))/640;
    this.beamWeight=f*(warm?.10:.61+.12*beat);
    for(var j:Number=0;j<2;j++){
        var p:Object=j==0?b.l:b.r;
        var mx:Number=p.fromX,my:Number=p.fromY;
        hkBand(g,mx,my,u,v,18*s,28*s,0x167AFF,35*f);
        hkBand(g,mx,my,u,v,8*s,13*s,0x30C7FF,82*f);
        hkBand(g,mx,my,u,v,3.6*s,7*s,0xF3FFFF,100*f);
        if(!warm && !p.covered)hkLight(g,mx,my,49,0x99FCFF,72*f);
    }
    hkLight(g,u,v,warm?23:75,0x38BAFF,88*f);
    hkBezel(g,u,v,14*s,13*s,0xFFFFFF,100*f);
    this.hkLift(g,b,t);
    if(warm){
        g.lineStyle(1.5,0x68E6FF,80*f);g.moveTo(u,v);g.lineTo(x,z);
        return;
    }
    this.hkSheet(g,u,v,x,z,s,f);
    var dx:Number=x-u,dz:Number=z-v;
    var len:Number=Math.max(1,Math.sqrt(dx*dx+dz*dz));
    for(var i:Number=0;i<8;i++){
        var a:Number=((t*3+i*13)%64)/64;
        var d:Number=(i%2==0?1:-1)*(14+(i%3)*7+22*a)*s;
        var nx:Number=-dz*d/len,ny:Number=dx*d/len;
        var tail:Number=Math.max(0,a-.21);
        hkBand(g,u+tail*dx+nx*.7,v+tail*dz+ny*.7,u+a*dx+nx,v+a*dz+ny,0,2.5*s,0xBEFCFF,84*f);
    }
    if(f>.8){
        this.hkFilament(g,u,v,x,z,t,-1);
        this.hkFilament(g,u,v,x,z,t+17,1);
    }
    this.hkDrive(g,b,u,v,t,s,f);
    hkLight(g,u,v,48*s,0xBBFCFF,47*f);
    hkBezel(g,u,v,15*s,8*s,0xFFFFFF,100*f);
    hkBand(g,u-54*s,v,u+68*s,v,2,0,0xFFFFFF,84*f);
}
// 旧切缝先冷却，活跃接地点维持硬白中心。碎石和火花用与画面一致的抛物线。
function hkRift(g:MovieClip,b:Object,t:Number):Void {
    var x:Number=b.x,z:Number=b.z;
    var f:Number=Math.min(1,(b.span+22-t)/22);
    var burn:Number=Math.max(0,Math.min(1,(b.span+6-t)/7));
    var pulses:Array=b.flashes;
    for(var m:Number=0;m<pulses.length;m++){
        var flashPoint:Object=pulses[m];
        var n:Number=t-flashPoint.t;
        if(n<9)hkFallFlash(g,flashPoint.x,flashPoint.z,flashPoint.y,n,pulses.length>3?.72:1);
    }
    this.hkFurrow(g,b,t,f);
    for(var pass:Number=0;pass<3;pass++){
        var width:Number=pass==0?18:pass==1?8:2.3;
        var tint:Number=pass==0?0x24212D:pass==1?0xEF582A:0xFFE38D;
        for(var j:Number=0;j<b.trail.length-1;j+=2){
            var p:Object=b.trail[j],q:Object=b.trail[Math.min(b.trail.length-1,j+2)];
            var power:Number=Math.max(0,1-(t-p.t)/82);
            if(power<=0 || Math.abs(p.x-q.x)+Math.abs(p.z-q.z)<1)continue;
            var hot:Number=Math.min(1,power*1.8)*f;
            var x1:Number=p.x+Math.sin(p.t*11)*3,z1:Number=p.z+Math.cos(p.t*7)*3;
            var x2:Number=q.x+Math.sin(q.t*11)*3,z2:Number=q.z+Math.cos(q.t*7)*3;
            g.lineStyle(width,tint,95*hot);g.moveTo(x1,z1);g.lineTo(x2,z2);
            if(pass==1 && p.t%12==0){
                var s:Number=(p.t%24==0?1:-1);
                hkBand(g,x1,z1,x1-10,z1+s*17,2,0,0xFF8837,90*hot);
            }
        }
    }
    for(var i:Number=0;i<21;i++){
        var age:Number=(t+i*11)%24;
        if(t<i%5 || age<t-b.span)continue;
        var side:Number=i%2==0?1:-1;
        var vx:Number=side*(3+(i%4)*2.1)-b.vx*.9;
        var speed:Number=6+(i*13%10);
        var u:Number=x+vx*age,v:Number=z-speed*age+.39*age*age-b.vz*age;
        var fade:Number=(1-age/24)*f;
        if(i<8)hkDust(g,x+vx*age*.65,z-age*2.4-i*3,21+age,12+age*.7,i%2==1?0x564F4C:0xC6B69F,73*fade,i);
        if(v>z+2)continue;
        var c:Number=i%4==0?0x272634:i%3==0?0xBCFCFF:0xFFB044;
        hkBand(g,u-vx*3,v+(speed-age*.78)*3,u,v,0,i%4==0?4:2.5,c,Math.min(98,150*fade));
    }
    if(burn<=0)return;
    var wave:Number=((t+8)%27)/27;
    if(t>=19 && wave<.63){
        var crest:Number=(1-wave/.63)*burn;
        hkIon(g,x,z,124+wave*84,23+wave*24,crest);
        hkRing(g,x,z,b.rx*(1+wave*.9),b.rz*(1+wave*.65),0x8EDAFF,51*crest,2.3);
    }
    hkBezel(g,x,z,b.rx,b.rz,0x2298FD,41*burn);
    hkRing(g,x,z,b.rx,b.rz,0xB6FFFF,87*burn,2);
    hkLight(g,x,z-16,112,0x238CFF,55*burn);
    hkIon(g,x,z-8,125,33,burn);
    for(var d:Number=-1;d<=1;d+=2){
        hkBand(g,x,z,x+153*d,z-4,7,0,0x80ECFF,95*burn);
        hkBand(g,x,z,x+115*d,z-4,4,0,0xFFFFFF,98*burn);
        var phase:Number=(t+(d<0?5:0))%12;
        var lift:Number=35+27*Math.sin(phase*.23);
        hkBand(g,x+16*d,z,x+d*(52+18*Math.sin(t*.39)),z-lift,11,0,0x8AF6FF,68*burn);
        hkArc(g,x,z,x+d*81,z-5,t*3,10);
    }
    // 地面散射在上层。沿实际光轴补齐被烟尘挡住的最后一小段白芯，斜射也连到脚点。
    var u0:Number=(b.l.fromX+b.r.fromX)*.5;
    var v0:Number=Math.max(b.l.fromY,b.r.fromY);
    var core:Number=Math.min(1,(b.span+6-t)/6);
    hkBand(g,x+(u0-x)*.26,z+(v0-z)*.26,x,z,4*core,12*core,0xF7FFFF,94*burn);
    this.hkContact(g,b,t,burn);
    hkBezel(g,x,z-3,53,15,0xD9FFFF,97*burn);
    hkBezel(g,x,z-5,42,10,0xFFFFFF,100*burn);
}
