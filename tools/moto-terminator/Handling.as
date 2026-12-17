// 换道只投影行驶骨架。以实际位移取样，不改根节点、深度、受击盒和发射点。
motoBankStep=function(v:MovieClip,yaw:Number):Number {
    var moving:Boolean=yaw==1 && this.motoSpeed>0 && (this.motoMode=="roll" || this.motoMode=="burst");
    if(!moving){
        this.motoSteer=this.motoBank=this.motoLoad=0;
        return 0;
    }
    var target:Number=Math.min(1,Math.abs(this.motoDriftX)/18)*Math.max(-1,Math.min(1,this.motoDriftZ/7));
    this.motoSteer+=(target-this.motoSteer)*0.54;
    this.motoBank+=(this.motoSteer-this.motoBank)*0.32;
    var lean:Number=this.motoBank, front:Number=this.motoSteer;
    // 轮胎先抓地，车架的回弹滞后两三帧。反向时悬挂不会立刻跳回原高。
    this.motoLoad+=(Math.abs(lean)-this.motoLoad)*0.43;
    var load:Number=this.motoLoad;
    if(load<0.012 && Math.abs(front)<0.012)return 0;
    var dz:Number=front*3.8+lean*1.6;
    v.wheel_front._xscale=100-6.5*Math.abs(front);
    v.wheel_rear._xscale=100-2.5*load;
    v.wheel_front._yscale=100-4*load;
    v.wheel_rear._yscale=100-3*load;
    v.wheel_front._y=-48.6*(1-0.04*load)+dz;
    v.wheel_rear._y=-48.5*(1-0.03*load)-dz;
    v.chassis._rotation=this.motoPitch+dz*0.44;
    v.chassis._yscale=100-7.6*load;
    v.chassis._y+=1.8*load;
    // 上下换道露出不同的面。前后轮接地点的中点始终留在脚点。
    var rim:MovieClip=v.deck;
    rim._alpha=92*load;
    var y:Number=-142+12*load;
    if(lean<0){
        rim.lineStyle(1.6,0x10151C,100);
        rim.beginFill(0x414B55,100);
        rim.moveTo(-114,y+13);rim.lineTo(-61,y-7*load);rim.lineTo(46,y-9*load);
        rim.lineTo(71,y+3);rim.lineTo(-55,y+4);rim.lineTo(-114,y+13);rim.endFill();
        rim.lineStyle(2.4,0x839098,94);rim.moveTo(-110,y+11);rim.lineTo(-59,y-5*load);rim.lineTo(36,y-7*load);
        rim.lineStyle(3,0x161A20,100);
        for(var i:Number=0;i<6;i++){
            rim.moveTo(-56+i*12,y-5*load);rim.lineTo(-51+i*12,y+2);
        }
    }else{
        rim.lineStyle(1.8,0x070B10,100);
        rim.beginFill(0x1E252C,100);rim.moveTo(-72,-19);rim.lineTo(62,-29);
        rim.lineTo(56,-20);rim.lineTo(-39,-5);rim.lineTo(-72,-19);rim.endFill();
        rim.lineStyle(2,0x596775,100);rim.moveTo(-38,-8);rim.lineTo(29,-18);
    }
    this.motoBanked=true;
    return dz;
};

// 轮辋高光着在轮毂周围，转速跟随原有轮轴相位，内外圈分别只露短弧。
motoRimLight=function(g:MovieClip,w:MovieClip,a:Number,light:Number):Void {
    var x:Number=w._x,y:Number=w._y;
    // 胎侧保持完整，轮毂的辐条在高速时叠加一圈暗部和分段反光。
    var rx:Number=26*w._xscale*0.01,ry:Number=26*w._yscale*0.01;
    g.lineStyle(18,0x182029,37*light);
    g.moveTo(x+rx,y);
    for(var j:Number=1;j<=12;j++){
        g.lineTo(x+rx*Math.cos(j*0.52359878),y+ry*Math.sin(j*0.52359878));
    }
    for(j=0;j<4;j++){
        var p:Number=a+j*2.36, r:Number=j==0?36:j==1?44:j==2?27:21;
        rx=r*w._xscale*0.01;ry=r*w._yscale*0.01;
        g.lineStyle(j==1?1.6:2.5,j==1?0x98A9AD:0xD8E4E3,light*(j==0?64:38));
        g.moveTo(x+rx*Math.cos(p),y+ry*Math.sin(p));
        for(var i:Number=1;i<=5;i++){
            p-=j==0?0.21:0.14;
            g.lineTo(x+rx*Math.cos(p),y+ry*Math.sin(p));
        }
    }
};

// 胎面剪切产生的灰尘与擦火。每一粒按自己的年龄后掠并下落，不用战斗随机数。
motoGrit=function(g:MovieClip,x:Number,y:Number,travel:Number,load:Number,heat:Number):Void {
    var clock:Number=this.motoClock;
    for(var j:Number=0;j<7;j++){
        var t:Number=(clock+5*j)%9;
        var fade:Number=(1-t/10)*load;
        var dx:Number=travel*t*(0.33+0.07*(j%4));
        var px:Number=x-dx-7*j,py:Number=y-t*(2.6+j%4-0.33*t);
        var w:Number=travel*(0.25+0.14*(j%3));
        g.lineStyle(1.4+j%3,0xB3A694,55*fade);
        g.moveTo(px,py);g.lineTo(px-w,py+1);
        if(heat>0 && j%2==0){
            g.lineStyle(2.6,0xF5792B,78*fade*heat);
            g.moveTo(px,py);g.lineTo(px+w,py+2-t*0.44);
            g.lineStyle(1.4,0xFFE2A1,97*fade*heat);
            g.moveTo(px,py);g.lineTo(px+w*0.54,py+1-t*0.22);
        }
    }
};

motoRubber=function(v:MovieClip,reach:Number,depth:Number,brake:Number):Void {
    var pace:Number=Math.abs(this.motoDriftX);
    var power:Number=Math.max(0,Math.min(1,(pace-11)/19));
    var k:Number=this.motoClock;
    var g:MovieClip=v.cue,road:MovieClip=v.road;
    if(this.motoMode=="turn"){
        if(this.motoMayFall || brake>0.5)this.motoGrit(road,-reach,-depth,13,0.95,0.87);
        return;
    }
    if(power<=0 || this.motoSpeed<=0 || (this.motoMode!="roll" && this.motoMode!="rush" && this.motoMode!="burst"))return;
    var phase:Number=this.motoSpin*0.017453293;
    this.motoRimLight(g,v.wheel_front,phase,power);
    this.motoRimLight(g,v.wheel_rear,phase+1.6,power);
    var hard:Number=Math.max(this.motoLoad,brake);
    var heat:Number=this.motoMode=="rush"?0.92:Math.max(0,hard-0.48)*1.65;
    this.motoGrit(road,-reach,-depth,pace,power,heat);
    for(var i:Number=0;i<3;i++){
        var x:Number=-reach-5-(k*13+i*41)%69;
        var h:Number=-depth+i*2-1;
        road.lineStyle(2.8,0x191C1D,43*power);road.moveTo(x,h);road.lineTo(x-pace*(1.1+i*0.45),h);
        road.lineStyle(1.2,0xD0B490,59*power);road.moveTo(x-7,h-2);road.lineTo(x-pace*(0.57+i*0.32),h-2);
    }
};

motoGlint=function(g:MovieClip,x:Number,y:Number,angle:Number):Void {
    var phase:Number=3-this.motoFlash;
    for(var i:Number=0;i<5;i++){
        var a:Number=angle+(i-2)*0.16, length:Number=(i==2?53:24+5*(i%2))*(1-0.22*phase);
        g.lineStyle(i==2?4:2, i==2?0xFFF4CD:0xFBA044,96-27*phase);
        g.moveTo(x+phase*6*Math.cos(a),y+phase*6*Math.sin(a));
        g.lineTo(x+length*Math.cos(a),y+length*Math.sin(a));
    }
};

// 灯面、热流和重启光都画在车架子层。转向、压车和扶正只投影一次。
motoLights=function(v:MovieClip,yaw:Number):Void {
    var c:MovieClip=v.chassis;
    var g:MovieClip=c.driveGlow;
    if(g==undefined)g=c.createEmptyMovieClip("driveGlow",c.getNextHighestDepth());
    g.clear();
    var mode:String=this.motoMode,clock:Number=this.motoClock;
    if(mode=="down" || mode=="slide" || mode=="rise"){
        var lift:Number=mode=="rise"?Math.min(1,this.motoAge/this.motoCue.rise):0;
        var color:Number=lift>0?0xFFB847:0xE34524;
        var pulse:Number=lift>0?97:61+23*Math.sin(clock*0.44);
        // 侧板外沿的故障灯在顶盖下方，起身先热机，再由冷色电流汇入后轴。
        g.lineStyle(9,color,pulse*0.38);g.moveTo(-122,-111);g.lineTo(-96,-118);
        g.lineStyle(3.8,color,pulse);g.moveTo(-122,-111);g.lineTo(-96,-118);
        if(lift>0){
            for(var j:Number=0;j<4;j++){
                var a:Number=-103+22*j,t:Number=(this.motoAge+j*2)%7;
                g.lineStyle(4,0x56B7E1,63*(1-t/8));g.moveTo(a,-105);g.lineTo(a+9,-88);
                g.lineStyle(1.7,0xC8FCFF,100*(1-t/8));g.moveTo(a,-105);g.lineTo(a+9,-88);
            }
            this.motoJet(g,0.32+0.58*lift,clock);
        }
        return;
    }
    if(yaw<0.4)return;
    var pace:Number=this.motoSpeed>0?Math.abs(this.motoDriftX):0;
    var surge:Boolean=this.motoSolo && (clock<this.motoSurge || this.motoDischarge);
    if(mode=="rush" || mode=="wind" || pace>23 || surge){
        var power:Number=mode=="rush"?1.22:mode=="wind"?Math.min(1,this.motoAge/10):
            Math.min(1,Math.max(surge?0.61:0,(pace-19)/15));
        this.motoJet(g,power,clock);
    }
    if(this.motoSolo && mode=="roll" && pace>12){
        g.lineStyle(4,0xFF5424,surge || clock-this.motoSoloAt<25?100:78);
        g.moveTo(-91,-141);g.lineTo(-58,-148);
        if(this.motoCoverUntil>clock){
            g.lineStyle(2.5,0xFFE6AA,94);g.moveTo(-83,-138);g.lineTo(-62,-143);
        }
    }
    if(mode=="wind" || mode=="rush" || this.motoMayFall){
        var lx:Number=this.motoMayFall?-105:89,ly:Number=this.motoMayFall?-115:-99;
        var glow:Number=this.motoMayFall?90:Math.min(100,this.motoAge*10+23);
        g.lineStyle(11,0xED4615,glow*0.36);g.moveTo(lx-14,ly);g.lineTo(lx+5,ly-4);
        g.lineStyle(3,0xFFB03B,glow);g.moveTo(lx-14,ly);g.lineTo(lx+5,ly-4);
    }
};
motoJet=function(g:MovieClip,power:Number,clock:Number):Void {
    // 外焰分股拉出，尾部亮点有独立寿命。喷口钉在后整流罩下缘。
    if(power<0.06)return;
    var x:Number=-144,y:Number=-116;
    var l:Number=(28+power*48)*(0.94+0.13*Math.sin(clock*2.4));
    g.lineStyle();g.beginFill(0xCB581F,54*power);
    g.moveTo(x,y-6);g.lineTo(x-l*0.57,y-4);g.lineTo(x-l*0.45,y-2);
    g.lineTo(x-l,y+1);g.lineTo(x-l*0.61,y+1.8);g.lineTo(x-l*0.75,y+5);
    g.lineTo(x,y+6);g.endFill();
    g.beginFill(0x56C5ED,81*power);g.moveTo(x,y-5);
    g.lineTo(x-l*0.52,y);g.lineTo(x,y+4);g.endFill();
    g.lineStyle(2.3,0xE0F9FD,93*power);g.moveTo(x,y);g.lineTo(x-l*0.35,y);
    for(var j:Number=0;j<4;j++){
        var f:Number=(clock+3*j)%7;
        var tail:Number=x-l*(0.32+f*0.11);
        var h:Number=y+(j-1.45)*(2.6+f*0.63);
        g.lineStyle(j==0?2:1.3,j%2?0xF38A31:0xFFDA86,(98-10*f)*power);
        g.moveTo(tail,h);g.lineTo(tail-11-j*4,h+Math.sin(clock+j));
    }
    // 喷口下侧半圈压住焰根，车身侧倾时不会露出空气缝。
    g.lineStyle(1.7,0x0B1217,100);g.beginFill(0x303842,100);
    g.moveTo(-141,-123);g.lineTo(-151,-121);g.lineTo(-151,-111);
    g.lineTo(-141,-109);g.lineTo(-141,-123);g.endFill();
    g.lineStyle(2,0xC5EDFA,93*power);g.moveTo(-152,-119);g.lineTo(-152,-113);
};
