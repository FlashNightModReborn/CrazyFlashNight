// 机影压过道路后，两排光弹沿着预先锁定的脚点依次落地。
// 一趟只建一次落点表。第 45 帧出第一发，最后一枚重弹在第 77 帧触地。
function hkPrepareAir(kind:Number):Void {
    if(kind==0){this.hkEnd=84;return;}
    var strafe:Boolean=kind==1;
    var count:Number=strafe?10:6;
    var edge:Number=strafe?258:224;
    var inset:Number=Math.min(edge+54,this.hkWidth*.43);
    var low:Number=Math.max(_root.Xmin+edge+8,this.hkEntry+inset);
    var high:Number=Math.min(_root.Xmax-edge-8,this.hkEntry+this.hkWidth-inset);
    var x:Number=this.hkAimX;
    if(low<=high)x=Math.max(low,Math.min(high,x));
    var top:Number=Math.max(_root.Ymin,this.hkTop);
    var floor:Number=Math.min(_root.Ymax,this.hkTop+Stage.height*100/this._parent._yscale);
    var z:Number=this.hkAimZ;
    if(floor-top>136)z=Math.max(top+67,Math.min(floor-69,z));
    this.hkAimX=x;this.hkAimZ=z;this.hkEnd=112;
    for(var j:Number=0;j<count;j++){
        var side:Number=j%2==0?-1:1;
        var h:Number=2*j/(count-1)-1;
        var u:Number=x+edge*h*this.hkSign;
        var v:Number=z+h*(strafe?21:27)+side*(strafe?13:19);
        this.hkShots.push({x:u,z:Math.max(_root.Ymin+9,Math.min(_root.Ymax-9,v)),
            side:side,kind:kind,at:45+j*(strafe?2:4),flight:strafe?9:12,
            rx:strafe?92:131,rz:strafe?40:50});
    }
    this.hkHold(strafe?75:80);
}
// 取剩余弹着椭圆的支持线，用 16 个方向的外切线包住所有尚未触地的命中区。
// 落点表固定，按尚未触地的首发编号缓存。几何只在扫区首次出现和缩短时计算。
function hkEnvelope(shots:Array,first:Number):Array {
    var p:Object=shots[first];
    if(p.envelope!=undefined)return p.envelope;
    var lines:Array=[],outline:Array=[];
    for(var i:Number=0;i<16;i++){
        var a:Number=i*Math.PI/8;
        var x:Number=Math.cos(a),y:Number=Math.sin(a);
        var limit:Number=p.x*x+p.z*y;
        for(var j:Number=first+1;j<shots.length;j++){
            var q:Object=shots[j];
            var v:Number=q.x*x+q.z*y;
            if(v>limit)limit=v;
        }
        limit+=Math.sqrt(p.rx*p.rx*x*x+p.rz*p.rz*y*y);
        lines.push({x:x,y:y,b:limit});
    }
    for(i=0;i<16;i++){
        var u:Object=lines[i],w:Object=lines[(i+1)%16];
        var det:Number=u.x*w.y-u.y*w.x;
        outline.push((u.b*w.y-w.b*u.y)/det,(w.b*u.x-u.b*w.x)/det);
    }
    outline.push(outline[0],outline[1]);
    p.envelope=outline;
    return outline;
}
function hkStrafeGuide(g:MovieClip,k:Number):Void {
    if(k<4)return;
    var shots:Array=this.hkShots;
    var last:Object=shots[shots.length-1];
    if(k>=last.at+last.flight)return;
    var dir:Number=this.hkSign;
    var f:Number=Math.min(1,(k-4)/10);
    var j:Number=0;
    while(j<shots.length-1 && shots[j].at+shots[j].flight<=k)j++;
    var loop:Array=this.hkEnvelope(shots,j);
    hkSeam(g,1,0x47252A,65*f,4.6,loop);
    hkSeam(g,1,0xFFB04C,91*f,1.75,loop);
    var nose:Number=shots[j].x-dir*shots[j].rx;
    var nz:Number=shots[j].z;
    for(var d:Number=0;d<2;d++){
        var tip:Number=nose+(22+14*d)*dir;
        hkSeam(g,1,0xFFF1B1,92*f,2.6,[tip-9*dir,nz-7,tip,nz,tip-9*dir,nz+7]);
    }
    for(;j<shots.length;j++){
        var p:Object=shots[j];
        var t:Number=p.at+p.flight-k;
        var q:Number=Math.max(0,1-t/32);
        var r:Number=(p.kind==1?23:36)*(1-.68*q);
        hkBezel(g,p.x,p.z,r+8,r*.59,0xE55719,(18+36*q)*f);
        hkRing(g,p.x,p.z,r,r*.45,0xFFD477,(55+42*q)*f,1.7);
        hkSeam(g,1,0xFFF2B9,90*f,2,[p.x-7*dir,p.z-5,p.x+2*dir,p.z,p.x-7*dir,p.z+5]);
        if(t<13)hkIon(g,p.x,p.z,56,19,(13-t)/15);
    }
}
// 光弹借用脉冲炮的冷白芯、蓝色外晕和高光。飞过后尾迹迅速缩回接触点。
function hkAirBolt(g:MovieClip,p:Object,age:Number):Void {
    var q:Number=Math.min(1,age/p.flight);
    var w:Number=q*(.72+.28*q);
    var tail:Number=Math.max(0,(age-5)/p.flight);
    tail=tail*(.72+.28*tail);
    var dx:Number=p.x-p.fromX,dy:Number=p.z-p.fromY;
    var x:Number=p.fromX+dx*w,y:Number=p.fromY+dy*w;
    var a:Number=p.fromX+dx*tail,b:Number=p.fromY+dy*tail;
    var s:Number=p.kind==1?1:1.39;
    var r:Number=(7+q*10)*s;
    var f:Number=Math.min(1,(p.flight+4-age)/5);
    hkBand(g,a,b,x,y,1,r*1.77,0x175DED,36*f);
    hkBand(g,a,b,x,y,0,r*.98,0x269FFF,82*f);
    hkBand(g,a,b,x,y,0,r*.64,0x8EF2FF,98*f);
    hkBand(g,a+(x-a)*.16,b+(y-b)*.16,x,y,0,r*.33,0xFCFFFF,100*f);
    if(age>=p.flight)return;
    hkIon(g,x,y,3.2*r,3.2*r,.9);
    hkBezel(g,x,y,r,r,0x5EE9FF,87);
    hkBezel(g,x,y,r*.59,r*.59,0xFFFFFF,100);
    hkBand(g,x-2.6*r,y,x+2.6*r,y,1.5,0,0xF1FFFF,93);
}
// 地表有独立的浪头、喷溅和逐渐冷却的圆坑。后续余辉不重复结算。
function hkAirSplash(g:MovieClip,p:Object,t:Number):Void {
    var x:Number=p.x,z:Number=p.z;
    var f:Number=1-t/19;
    var s:Number=p.kind==1?1:1.33;
    var r:Number=s*(23+52*(1-f*f));
    hkBezel(g,x,z,33*s,10*s,0x151C2A,84*f);
    hkRing(g,x,z,r,r*.34,0x61CEFF,83*f,3.2*f+.6);
    if(t<9){
        var a:Number=1-t/9;
        hkIon(g,x,z-9,97*s,55*s,.83*a);
        hkIon(g,x,z-27*a,25*s,115*a*s,a);
        hkBand(g,x-4,z,x-27*s,z-91*s*a,11*s*a,0,0x71ECFF,92*a);
        hkBand(g,x+7,z,x+48*s,z-57*s*a,10*s*a,0,0x97F5FF,89*a);
        hkBezel(g,x,z,41*s*a,12*s*a,0xF9FFFF,100);
        hkBand(g,x-73*s*a,z,x+73*s*a,z,2.5,0,0xC0F6FF,91*a);
    }
    for(var j:Number=0;j<6;j++){
        var side:Number=j%2==0?1:-1;
        var vx:Number=side*(2+Math.abs(Math.sin(x+j*7))*6)*s;
        var speed:Number=4+(j*7%5)*s;
        var u:Number=x+vx*t,v:Number=z-speed*t+.47*t*t;
        if(j<2)hkDust(g,x+vx*t*.49,z-t*1.17,(14+t)*s,(7+t*.52)*s,j==0?0xC5AA89:0x4C525B,58*f,j);
        if(v>z+2)continue;
        hkBand(g,u-vx*2,v+(speed-.94*t)*2,u,v,0,j==2?3.8:2,j==2?0x25323D:j%2?0xFFBB5A:0x98F4FF,96*f);
    }
}
function hkAirAction(g:MovieClip,k:Number):Void {
    if(k==17)_root.播放音效("dz_lock.wav");
    this.hkStrafeGuide(g,k);
    for(var j:Number=0;j<this.hkShots.length;j++){
        var p:Object=this.hkShots[j];
        var age:Number=k-p.at, t:Number=age-p.flight;
        if(age<0 || t>=19)continue;
        if(age==0){
            p.fromX=p.x-this.hkSign*(p.kind==1?238:154)+p.side*39;
            p.fromY=this.hkOriginY;
            // 快扫的双脉冲已含相隔两帧的两发，重弹按单发播放。
            if(p.kind!=1)_root.播放音效("dz_bolt.wav");
            else if(j%2==0)_root.播放音效("dz_strafe.wav");
        }
        if(t<4)this.hkAirBolt(g,p,age);
        if(t==0){
            this.hkResolve(p);this.hkScar(p.x,p.z,p.kind==1?25:41);
            if(j==this.hkShots.length-1)_root.播放音效("dz_arc.wav");
            else if(p.kind!=1 || j%2==0)_root.播放音效("dz_strike.wav");
        }
        if(t>=0)this.hkAirSplash(g,p,t);
    }
}
