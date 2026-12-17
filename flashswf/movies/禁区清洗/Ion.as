// T7T 的 SkyPulse 渐变。仰射、下落、地面反光和命中闪光使用同一组色阶。
function hkIon(g:MovieClip,x:Number,y:Number,rx:Number,ry:Number,f:Number):Void {
    if(f<.012 || rx<.25 || ry<.25)return;
    g.lineStyle();
    g.beginGradientFill("radial",[0xF7FFFF,0x59D7FF,0x1971EF],[100*f,77*f,0],[0,62,255],
        {matrixType:"box",x:x-rx,y:y-ry,w:rx*2,h:ry*2,r:0});
    g.moveTo(x-rx,y-ry);g.lineTo(x+rx,y-ry);g.lineTo(x+rx,y+ry);
    g.lineTo(x-rx,y+ry);g.lineTo(x-rx,y-ry);g.endFill();
}
// 五个采样点，四段逐渐变粗的蓝白尾迹。头部大小随远近变化，入地时白芯收紧。
function hkComet(g:MovieClip,xx:Array,yy:Array,r:Number,f:Number):Void {
    for(var i:Number=4;i>0;i--){
        var w:Number=5-i;
        var a:Number=r*w*.054;
        hkBand(g,xx[i],yy[i],xx[i-1],yy[i-1],a*1.6,a*2.1,0x1781F0,15*w*f);
        hkBand(g,xx[i],yy[i],xx[i-1],yy[i-1],a*.48,a*.81,0xB3F5FF,23*w*f);
    }
    var x:Number=xx[0],y:Number=yy[0];
    hkIon(g,x,y,r*1.65,r*1.65,.87*f);
    hkBezel(g,x,y,r*.53,r*.53,0x44DDFF,81*f);
    hkIon(g,x,y,r*.72,r*.72,f);
    hkBezel(g,x,y,r*.29,r*.29,0xFFFFFF,100*f);
}
// 一组只仰射一次。肩侧的光团越过画面上缘，主束不断。遮住出光口时只保留入画段。
// 这里仅用上个分组留下的起飞帧，校正相机时不读单位列表，不推进时钟。
function hkLift(g:MovieClip,b:Object,t:Number):Void {
    if(!b.overload || t>=b.span || this.hkWaveStart>0 && this.hkClock-this.hkWaveStart<1080)return;
    var a:Number=t-(t<0?-9:b.lift);
    if(!(a>=1 && a<=8))return;
    var d:Number=(t-a+9)%18==0?-1:1;
    var p:Object=d<0?b.l:b.r;
    if(p.covered)return;
    var xx:Array=[],yy:Array=[];
    var s:Number=Math.max(.6,this.hkScale);
    var x:Number=p.fromX,y:Number=p.fromY;
    for(var i:Number=0;i<=4;i++){
        var q:Number=Math.max(0,(a-i)/8);
        xx.push(x+d*s*(38*q+105*q*q));
        yy.push(y-s*(295*q-97*q*q));
    }
    hkLight(g,x,y,75,0x57CFFF,71*(1-a/9));
    hkComet(g,xx,yy,19+1.25*a,Math.min(1,(9-a)*.46));
}
// 一组可以分出多枚末段。五个实际世界采样点随落弹逐帧留下，快速移动不会拖走整条尾迹。
// 每条记录由 hkConduct 管理，渲染不创建子弹，接触仍在第 6 帧。脚下的窄反光不画危险圈。
function hkBranch(g:MovieClip,a:Object,u:Number,v:Number,y:Number,age:Number,i:Number):Void {
    var b:Object=this.hkCut;
    if(age==0){
        var d:Number=a.at%18==0?-1:1;
        var p:Object=d<0?b.l:b.r;
        a.offset=Math.max(-178,Math.min(178,(p.fromX-u)*.28+d*(62+i%3*23)));
        a.apex=Math.min(y-157,-this._parent._y*100/this._parent._yscale-this._y-27);
        a.xx=[];a.yy=[];
        for(var j:Number=1;j<=4;j++){
            a.xx.push(u+a.offset*(1+j/3));a.yy.push(a.apex);
        }
    }
    var q:Number=age/6;
    var power:Number=(age+1)/7;
    var xx:Array=a.xx,yy:Array=a.yy;
    xx.unshift(u+a.offset*(1-q)*(1-q));
    yy.unshift(a.apex+(y-a.apex)*q*q);
    if(xx.length>5){xx.pop();yy.pop();}
    var s:Number=b.links.length>3?.74:1;
    hkIon(g,u,v,(57+46*power)*s,5+12*power,.26+.71*power*power);
    for(var n:Number=0;n<5;n++){
        var dx:Number=(n-2)*14+Math.sin(1.7*age+n)*6;
        var h:Number=(age*3+n*7)%22;
        g.lineStyle(1.6,0xA7EFFF,87*power);
        g.moveTo(u+dx,v-h*power);g.lineTo(u+dx*.94,v-(h+12)*power);
    }
    if(v-y>40)hkIon(g,u,y,58*power,23,.65*power);
    var r:Number=(25+34*power)*s;
    hkComet(g,xx,yy,r,1);
    var headX:Number=xx[0],headY:Number=yy[0];
    var dxTail:Number=xx[1]-headX,dyTail:Number=yy[1]-headY;
    hkBand(g,headX+dxTail*.85,headY+dyTail*.85,headX,headY,0,r*.24,0xF3FFFF,97);
    for(var m:Number=0;m<6;m++){
        var side:Number=m%2==0?-1:1;
        var part:Number=(age*5+m*9)%13/10;
        var px:Number=headX+dxTail*part+side*r*(.52+part*.11);
        var py:Number=headY+dyTail*part;
        hkBand(g,px+dxTail*.44,py+dyTail*.44,px,py,0,1.7,0xB6ECFF,92);
    }
    hkBand(g,headX-r,headY,headX+r*1.45,headY,1.8,0,0xF4FEFF,96);
}
// 只重绘已发生的落点。碎片在该点飞散，目标消失或位移不会拖走余光。
function hkFallFlash(g:MovieClip,x:Number,z:Number,y:Number,t:Number,s:Number):Void {
    var f:Number=1-t/9;
    var r:Number=f*s;
    hkIon(g,x,z-4,114*r+13,19*r+3,.78*f);
    hkIon(g,x,y-9,154*r+9,50*r+4,f);
    hkIon(g,x,y-30*r,50*r,140*r,f);
    if(t<4){
        hkBand(g,x,y+7,x,y-143*r,26*r,1,0x68DFFF,89*f);
        hkBand(g,x,y+5,x,y-109*r,15*r,0,0xFFFFFF,100*f);
        hkBezel(g,x,y-11,45*r,10*r,0xF4FFFF,100*f);
        for(var d:Number=-1;d<=1;d+=2){
            hkBand(g,x,y,x+d*101*r,y-42*r,9*r,0,0xB5F9FF,93*f);
        }
    }
    for(var i:Number=0;i<17;i++){
        var side:Number=i%2==0?1:-1;
        var vx:Number=side*(1.6+(i*13%11)*.71)*1.5*s;
        var vy:Number=(4+(i*17%13))*1.55*s;
        var u:Number=x+vx*(t+1),v:Number=y-(t+1)*(vy-.97*t);
        if(v>=y)continue;
        g.lineStyle(1.5+(i%3)*.8,i%4==0?0xFFC275:0xBCF9FF,97*f);
        g.moveTo(u,v);g.lineTo(u-vx*1.45,Math.min(y+1,v+vy-1.94*t));
    }
}
// 双肩承接 T7T 蓄能重炮的十五束向心亮丝。蓄力时向内吸合，接通后只随供能节拍呼吸。
function hkIntake(g:MovieClip,x:Number,y:Number,k:Number,f:Number):Void {
    if(f<.05)return;
    hkLight(g,x,y,24+62*f,0x3FABFD,62*f);
    for(var i:Number=0;i<15;i++){
        var phase:Number=(i*7+k)%13;
        var angle:Number=i*.418879+.064*k;
        var dx:Number=Math.cos(angle),dy:Number=Math.sin(angle)*.78;
        var r:Number=12+(12-phase)*4.5;
        hkBand(g,x+dx*(r+18),y+dy*(r+18),x+dx*r,y+dy*r,0,.68+1.6*f,0xBAEDFF,89*f);
    }
    for(var d:Number=-1;d<=1;d+=2){
        var a:Number=.19*k+d*Math.PI*.5;
        var w:Number=48-24*f;
        g.lineStyle(2.5,0x8CEFFF,88*f);
        g.moveTo(x+w*Math.cos(a),y+w*.79*Math.sin(a));
        for(var j:Number=1;j<=8;j++){
            a+=.21;g.lineTo(x+w*Math.cos(a),y+w*.79*Math.sin(a));
        }
    }
    hkIon(g,x,y,49*f,8*f,f);
}
// 白芯外侧的能量环沿斜射线的法向展开。前半环较亮，后半环更细。
function hkLens(g:MovieClip,x:Number,y:Number,nx:Number,ny:Number,r:Number,a:Number):Void {
    if(r<1 || a<1)return;
    var tx:Number=-ny,ty:Number=nx;
    for(var j:Number=-1;j<=1;j+=2){
        g.lineStyle(j>0?2.6:1.35,j>0?0xCBFCFF:0x50BFFF,a*(j>0?1:.67));
        for(var i:Number=0;i<=14;i++){
            var w:Number=Math.PI*i/14;
            var u:Number=r*Math.cos(w),v:Number=j*r*.33*Math.sin(w);
            var px:Number=x+tx*u+nx*v,py:Number=y+ty*u+ny*v;
            if(i==0)g.moveTo(px,py);else g.lineTo(px,py);
        }
    }
}
// 每 27 帧，双肩的亮节沿两条支路汇入同一个焦点，继而推过主束，到地面止住。
function hkDrive(g:MovieClip,b:Object,x:Number,y:Number,t:Number,s:Number,f:Number):Void {
    var beat:Number=t%27;
    if(beat<6){
        var q:Number=(beat+1)/6;
        for(var j:Number=0;j<2;j++){
            var p:Object=j==0?b.l:b.r;
            var dx:Number=x-p.fromX,dy:Number=y-p.fromY;
            var len:Number=Math.max(1,Math.sqrt(dx*dx+dy*dy));
            var u:Number=p.fromX+dx*q,v:Number=p.fromY+dy*q;
            hkLight(g,u,v,(24+13*q)*s,0x79EFFF,78*f);
            hkLens(g,u,v,dx/len,dy/len,(20+8*q)*s,90*f);
        }
    }
    var power:Number=Math.max(0,1-Math.abs(beat-6)/8);
    hkIon(g,x,y,(40+40*power)*s,(34+25*power)*s,.81*f);
    hkBand(g,x-79*s,y,x+104*s,y,2.7,0,0xF4FFFF,(47+51*power)*f);
    var ax:Number=b.x-x,ay:Number=b.z-y;
    var length:Number=Math.max(1,Math.sqrt(ax*ax+ay*ay));
    hkLens(g,x,y,ax/length,ay/length,(24+13*power)*s,79*f);
    if(beat<6 || beat>21)return;
    for(var i:Number=0;i<2;i++){
        var k:Number=(beat-6-i*3)/13;
        if(k<0 || k>.97)continue;
        var a:Number=x+ax*k,c:Number=y+ay*k;
        var w:Number=(32+32*k-9*i)*s;
        var fade:Number=Math.min(1,(1-k)*5)*f;
        if(i==0)hkLight(g,a,c,1.31*w,0x77F4FF,71*fade);
        hkLens(g,a,c,ax/length,ay/length,w,(i==0?99:64)*fade);
    }
}
