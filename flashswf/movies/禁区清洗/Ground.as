// 切口只跟随实际采样过的脚点。先掀起两侧路面，熔边由白热转成暗红，余痕无判定。
function hkFurrow(g:MovieClip,b:Object,t:Number,f:Number):Void {
    var path:Array=b.trail;
    for(var i:Number=0;i<path.length;i+=3){
        var p:Object=path[i];
        var age:Number=t-p.t;
        var heat:Number=Math.max(0,1-age/80)*f;
        if(heat<.04)continue;
        var dy:Number=Math.cos(p.t)*4;
        var r:Number=26+Math.sin(p.t*3)*6;
        hkDust(g,p.x,p.z+dy,r,r*.36,0x1B1E27,88*f,p.t);
        var d:Number=p.t%2==0?1:-1;
        var x:Number=p.x+r*d,y:Number=p.z+dy+12*Math.sin(p.t+3);
        var u:Number=x+17*d,v:Number=y+14*Math.sin(p.t+4);
        hkSeam(g,1,0x211F26,85*f,5,[p.x,p.z,x,y,u-3*d,v,u+16*d,v-2]);
        hkSeam(g,1,0xFF612C,95*heat,2.7,[p.x,p.z,x,y,u-3*d,v,u+12*d,v-2]);
        hkBand(g,p.x,p.z,x,y,3,0,0xFFDE83,93*heat);
    }
}
// 接触点的亮沿与伤害椭圆重合。岩屑从受压点向两侧翻卷，喷焰逆着扫动方向偏折。
function hkContact(g:MovieClip,b:Object,t:Number,f:Number):Void {
    var x:Number=b.x,z:Number=b.z;
    var beat:Number=(t%18)/18;
    var stress:Number=(1-beat)*(1-beat);
    var vx:Number=b.vx;
    var r:Number=b.rx,h:Number=b.rz;
    for(var side:Number=-1;side<=1;side+=2){
        var mx:Number=x+side*52;
        hkIon(g,mx,z+8,68,25,(.61+.26*stress)*f);
        // 波前勾出挖开的路面和外侧高亮碎边，内圈保持透明。
        for(var j:Number=0;j<6;j++){
            var a:Number=(j+.09)*.46-1.26;
            var px:Number=x+side*r*Math.cos(a),py:Number=z+h*Math.sin(a);
            var q:Number=(t+(side<0?2:9)+j*5)%19;
            var at:Number=q/19, kick:Number=Math.sin(at*3.14159);
            var u:Number=px+side*(q*2.1+Math.sin(j*5)*7)-vx*q*.4;
            var v:Number=py-kick*(9+j*2)+at*9;
            var size:Number=(5+j%3*1.5)*(1-.55*at);
            var opacity:Number=(1-at)*f;
            hkBand(g,px,py,u,v,5.5*opacity,0,0xFF9339,74*opacity);
            hkBand(g,u-side*size,v+3,u+side*size,v-3,3.5,1.5,0x141D25,96*opacity);
            hkBand(g,u-side*size,v,u+side*size,v-5,1.8,.5,j%3==0?0xFFE483:0x9CB2C9,98*opacity);
        }
        for(var i:Number=0;i<4;i++){
            var phase:Number=(t*2+7*i+(side<0?0:5))%27;
            var rise:Number=1-phase/27;
            var offset:Number=side*(12+i*10);
            var reach:Number=x+offset+side*(55+phase*2)-vx*13;
            var high:Number=z-(42+45*stress+38*Math.abs(Math.sin(i*31)))*rise;
            hkBand(g,x+offset,z+3,reach,high,8*rise,0,0x2B95FB,88*rise*f);
            hkBand(g,x+offset,z+3,reach,high,4*rise,0,0xEFFFFF,97*rise*f);
        }
    }
    var pulse:Number=(t%12)/12;
    var half:Number=46+68*pulse;
    hkIon(g,x,z+3,101,29,.95*f);
    hkRing(g,x,z,r,h,0x85FCFF,90*f,2.4);
    hkRing(g,x,z,half,half*.39,0xF4FFFF,83*(1-pulse)*f,3.4-2*pulse);
    hkBand(g,x,z,x-vx*9,z-94-38*stress,24,0,0xD2F7FF,72*f);
    hkBand(g,x,z,x-vx*5,z-69-28*stress,13,0,0xFFFFFF,96*f);
}
