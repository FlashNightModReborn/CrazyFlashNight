// 闸门在原有可走边界后方。剧情只处理这一个地图实例，不写退出、奖励或刷怪状态。
function hkCloseGate():Void {
    var k:Number=++this.hkDoorAge;
    if(k==1 && this.hkGate==undefined)this.hkGateBuild();
    var gate:MovieClip=this.hkGate,g:MovieClip=gate.dust;
    g.clear();
    if(k==6)_root.播放音效("dz_gate.wav");
    var t:Number=Math.min(1,Math.max(0,(k-11)/24));
    gate.leaf._y=Math.round(-268*(1-t*t));
    if(k<=35)this.hkGateLamp(k);
    if(k==35)_root.播放音效("dz_slam.wav");
    if(k==62){
        // 闭合后整块闸门静置，直到破门那一帧才恢复动态绘制。
        gate.cacheAsBitmap=true;
        return;
    }
    if(k<35)return;
    var a:Number=k-35,f:Number=1-a/27;
    if(a<6)gate.leaf._y=-Math.round(4*Math.sin(a*.5236));
    for(var i:Number=0;i<8;i++){
        var x:Number=4+i*16+(i%2==0?-1:1)*a*1.4;
        var y:Number=hkGateY(4+i*16,268)-a*(.37+i%4*.42);
        hkDust(g,x,y,11+a*.87,5+a*.44,i%2==0?0xCBB694:0x67615A,53*f,i);
        if(a<10)hkBand(g,x,y,x+3*i,y-6-a*3,1.9,0,0xFFCE78,94*f);
    }
}
function hkReleaseFocus():Void {
    if(this.hkFocus!=undefined){
        this.hkCamera.releaseFocus(this.hkFocus);
        this.hkFocus=undefined;
    }
}

// 开火点每次按当前相机和肩灯重投影。镜头回调只重绘，不推进时钟，不创建攻击。
function hkGateRays(k:Number):Void {
    var g:MovieClip=this.hkGateFlash;g.clear();
    var age:Number=k-18;
    if(age>=17)return;
    var a:MovieClip=this.hkTank,h:MovieClip=this.hkHalo;
    if(this.hkArtReady){
        h.clear();
        var heat:Number=age<0?Math.max(0,1+age/16):Math.max(0,1-age/14);
        var kick:Number=age<0?0:Math.max(0,1-age/9);
        var port:MovieClip=a.portL;
        port._x=-109-4*kick;port._y=78-4*kick;
        if(age<0)hkIntake(h,port._x,port._y,k,heat);
        hkPulse(h,port._x,port._y,heat,kick);
        hkLight(h,-16,49,22,0xFF4328,63);
    }
    if(age<0)return;
    // 终场镜头锁在左端。以门机罩的外缘为终点，火光层比门座高一个像素。
    // 从此处到肩灯只画一条透视直线，避免在完整的墙身上叠出第二个命中点。
    var p:Object={x:278,z:87,side:-1};
    if(this.hkArtReady && this.hkRidge._visible)this.hkSource(p);
    else{p.fromX=690;p.fromY=-45;}
    if(p.covered){p.fromX=620;p.fromY=-45;}
    var t:Number=Math.min(1,age*.1);
    var q:Number=.43*t/(1-.57*t);
    var l:Number=Math.max(0,Math.min(1,age*.1-.54)),r:Number=.43*l/(1-.57*l);
    var x:Number=p.fromX+(p.x-p.fromX)*q,y:Number=p.fromY+(p.z-p.fromY)*q;
    var u:Number=p.fromX+(p.x-p.fromX)*r,v:Number=p.fromY+(p.z-p.fromY)*r;
    var f:Number=Math.max(0,Math.min(1,(16-age)/6));
    var e:Number=5+11*q;
    if(age>0 && f>0){
        hkBand(g,p.fromX,p.fromY,x,y,.3,e*.62,0x208DFF,46*f);
        hkBand(g,u,v,x,y,.3,e*1.53,0x126EF3,46*f);
        hkBand(g,u,v,x,y,.1,e*1.12,0x35C9FF,82*f);
        hkBand(g,u,v,x,y,.2,e*.74,0xB1FBFF,96*f);
        hkBand(g,u,v,x,y,0,e*.51,0xFFFFFF,100*f);
    }
    if(age==10){
        hkIon(g,278,87,40,36,.84);
        hkBezel(g,278,87,20,16,0xFFFFFF,100);
        hkBand(g,262,87,362,89,3,0,0xFFFFFF,99);
    }
    if(age>6 && age<10)hkIon(g,277,87,43,27,.15*(age-6));
    if(age<10){
        hkIon(g,x,y,e*5.3,e*4.1,.89);
        hkIon(g,x,y,e*2.7,e*2.4,1);
        hkBezel(g,x,y,e,e*.91,0xF5FFFF,100);
        hkBand(g,x-e*1.1,y,x+e*5,y+e*.18,e*.16,0,0xFFFFFF,98);
    }
}
// 先标明侧罩的受击点，再让蓝白破口沿露在外面的横梁和导轨传到门片。
function hkShatter(g:MovieClip,t:Number):Void {
    g.clear();
    if(t>=50){this.hkFragments(g,t);return;}
    var f:Number=1-t/50;
    var c:Number=Math.max(0,1-t/11);
    if(c>0){
        var radius:Number=23+11*t;
        hkRing(g,278,86,radius*.76,radius,0x99F4FF,84*c,1+4*c);
        hkIon(g,278,86,103+25*t,86+16*t,c);
        hkIon(g,275,86,162,34,c);
        for(var i:Number=0;i<9;i++){
            var angle:Number=i*.71+.26;
            var rad:Number=(62+45*Math.sin(i*17))*c;
            hkBand(g,277,86,277+rad*Math.cos(angle),86+rad*Math.sin(angle),11*c,0,
                i%2==0?0xBEF7FF:0xFFFFFF,95*c);
        }
        hkBezel(g,277,86,24*c,29*c,0xFFFFFF,100);
        hkBand(g,271,86,271+172*c,86,4*c,0,0xFFFFFF,97*c);
    }
    var s:Number=t-1;
    if(s>=0 && s<8){
        var a:Number=1-s/8;
        var x:Number=Math.max(117,263-48*(s+1)),y:Number=78+Math.max(0,s-2)*42;
        hkBand(g,257,81,x,78,4*a,7*a,0xD5FBFF,99*a);
        if(s>=3){
            hkSeam(g,1,0x6DDDFF,96*a,8,[121,76,124,102,111,119,119,135,116,y]);
            hkSeam(g,1,0xFFFFFF,100*a,3,[121,76,124,102,111,119,119,135,116,y]);
        }
        hkIon(g,x,y,109,58,a);
        hkBezel(g,x,y,13*a,17*a,0xF6FFFF,97);
    }
    var w:Number=t-3;
    if(w>=0 && w<16){
        var b:Number=1-w/16;
        var edge:Number=21+12*w;
        hkRing(g,108,149,edge*.73,edge,0x74D9FF,82*b,1+4*b);
        hkIon(g,106,159,147+8*w,122+12*w,b);
        hkIon(g,47,221,109,177,b*b);
        hkIon(g,66,338,166,52,.66*b);
        hkBand(g,-6,204,117,140,4*b,9*b,0xECFFFF,99*b);
        hkBand(g,115,139,9,281,10*b,0,0xD3FBFF,96*b);
        hkBand(g,118,140,203,209,8*b,0,0xB0F8FF,90*b);
        hkBezel(g,111,148,29*b,45*b,0xF8FFFF,99*b);
    }
    for(var j:Number=0;j<18;j++){
        var time:Number=t-(j%6)-(j>5?3:0);
        if(time<0)continue;
        var dx:Number=j<6?224+(j%3)*23:16+11*(j-6);
        var dz:Number=j<6?84+7*(j%4):323-33*(j%6);
        var size:Number=7+Math.sqrt(time)*5.5;
        hkDust(g,dx+time*(j%6)*.74,dz-time*(.62+j%4*.56),size*1.36,size,
            j%3==0?0x38393C:j%3==1?0xC6AE90:0x706561,67*f*(1-.74*c),j*6);
    }
    this.hkFragments(g,t);
    for(var m:Number=0;m<31;m++){
        var tm:Number=t-(m<15?1:4);
        if(tm<=0)continue;
        var vx:Number=(m%3==0?-1:1)*(2.3+Math.abs(Math.sin(m*17))*9.3);
        var vz:Number=2+m*11%14;
        var tx:Number=(m<15?273:111)+vx*tm,tz:Number=(m<15?88:146)+4*(m%5)-vz*tm+.68*tm*tm;
        if(tz>312+m%6*8 || tx< -20)continue;
        if(m%3==1){
            var h:Number=(5+m%6)*f;
            var sx:Number=h*Math.sin(m+tm*.37),sy:Number=h*Math.cos(m+tm*.37);
            hkBand(g,tx-sx,tz-sy,tx+sx,tz+sy,h*.64,h*.34,0x172029,100);
            hkBand(g,tx-sx,tz-sy,tx+sx,tz+sy,h*.38,h*.21,0x637079,98);
            hkBand(g,tx-sx,tz-sy,tx,tz,2,0,0xFFAD56,86);
        }else{
            hkBand(g,tx-vx*2.8,tz+(vz-tm*1.36)*2.8,tx,tz,0,2.1,m%2?0xFFB24A:0xA4F3FF,100*f);
        }
    }
}
// 最后一辆失去行动能力才借用相机。即使玩家站在场地最右，镜头先回到左门，再起射。
// 自己的句柄到期或提前切图都会释放。镜头和后景都不参与关卡完成判定。
function hkBreach():Void {
    var k:Number=++this.hkGateAge;
    if(k==1){
        if(this.hkGate==undefined)this.hkGateBuild();
        this.hkGate.leaf._y=0;
        this.hkGate.dust.clear();this.hkGateLamp(35);
    }
    // 最初八帧保留战斗构图，让原来的光束在接地点收尽。此后才回切 24 号门。
    if(k==8){
        this.hkCamera=_global.org.flashNight.arki.camera.HorizontalScroller;
        this.hkFocus=this.hkCamera.pushFocus(this,90,false,4,0,0,0,0,this.hkOwner);
        _root.播放音效("dz_prime.wav");
    }
    if(k>=8 && k<=35)this.hkGateRays(k);
    if(k==18)_root.播放音效("dz_cannon.wav");
    if(k==28){
        this.hkGate.cacheAsBitmap=false;
        this.hkGate.signal.clear();
        _root.播放音效("dz_breach.wav");
    }
    if(k==29)this.hkGate.visor._visible=false;
    if(k==32){
        this.hkGate.leaf._visible=false;
        this.hkGateRuin(this.hkGate.debris);
    }
    if(k>=28)this.hkShatter(this.hkGate.dust,k-28);
    if(k==35)this.hkPark();
    if(k==63)this.hkReleaseFocus();
    if(k==78)this.hkGate.cacheAsBitmap=true;
}
