// HK 后景正视稿。几何只画一次，车身和两侧的短行程部件分别缓存。
// 以车顶中央为 (0,0)。半边点列只在建图时镜像，灯光、风化和检修盖非对称。
function hkPlate(g:MovieClip,d:Number,c:Number,p:Array,edge:Number):Void {
    if(edge>0)g.lineStyle(edge,0x25232A,94);
    else g.lineStyle();
    g.beginFill(c,100);g.moveTo(p[0]*d,p[1]);
    for(var i:Number=2;i<p.length;i+=2)g.lineTo(p[i]*d,p[i+1]);
    g.lineTo(p[0]*d,p[1]);g.endFill();
}
function hkSeam(g:MovieClip,d:Number,c:Number,a:Number,w:Number,p:Array):Void {
    g.lineStyle(w,c,a);g.moveTo(p[0]*d,p[1]);
    for(var i:Number=2;i<p.length;i+=2)g.lineTo(p[i]*d,p[i+1]);
    g.lineStyle();
}
function hkBezel(g:MovieClip,x:Number,y:Number,r:Number,h:Number,c:Number,a:Number):Void {
    g.lineStyle();g.beginFill(c,a);
    for(var j:Number=0;j<=16;j++){
        var angle:Number=(j+.5)*Math.PI/8;
        var u:Number=x+r*Math.cos(angle),v:Number=y+h*Math.sin(angle);
        if(j==0)g.moveTo(u,v);else g.lineTo(u,v);
    }
    g.endFill();
}
function hkCowl(g:MovieClip,d:Number):Void {
    var hi:Number=d>0?0xAC8870:0x828895;
    // 后层差高。肩部侧箱向下收窄，埋在街区后面。
    hkPlate(g,d,0x383740,[55,48,105,23,156,27,178,46,182,117,59,144],2);
    hkPlate(g,d,0x53525B,[98,26,109,18,146,20,158,27,149,38,100,38],1.6);
    hkSeam(g,d,hi,70,1.6,[101,25,110,19,145,21]);
    for(var j:Number=0;j<5;j++)hkSeam(g,d,0x25242D,74,2,[108+j*7,22,102+j*7,29]);
    hkPlate(g,d,0x34343E,[61,97,142,84,165,54,200,62,217,74,227,128,217,210,147,241,0,233,0,116],2);
    hkPlate(g,d,0x494950,[138,101,158,60,166,51,191,54,210,69,219,91,184,124,152,124],1.7);
    hkPlate(g,d,0x62606A,[150,76,165,51,192,55,206,66,176,65,166,79],0);
    hkSeam(g,d,hi,94,2,[155,64,166,52,191,55,207,67]);
    hkPlate(g,d,0x272831,[181,70,207,73,213,91,199,111,171,114],1.3);
    for(var n:Number=0;n<5;n++){
        var v:Number=76+n*6;
        hkSeam(g,d,0x555360,88,3,[183-1.5*n,v,205-n*.7,v+2]);
    }
    hkPlate(g,d,0x47444C,[206,110,222,100,228,125,224,174,209,195],1.6);
    hkPlate(g,d,0x53515A,[0,131,80,99,157,110,194,128,206,182,193,235,0,246],1.4);
    hkPlate(g,d,0x37363E,[31,154,86,133,183,138,192,151,183,202,58,221],2);
    for(var k:Number=0;k<6;k++)hkSeam(g,d,0x25242D,67,5,[73,154+k*8,177,144+k*8]);
    hkSeam(g,d,hi,58,1.8,[181,118,198,126,207,165]);
    // 环形转轴与外圈支撑。
    hkBezel(g,d*137,77,45,42,0x24232B,100);
    hkBezel(g,d*137,77,41,39,0x595661,100);
    hkBezel(g,d*137,78,33,32,0x302F39,100);
    hkPlate(g,d,0x42424E,[56,52,86,29,127,32,152,45,159,80,142,98,77,105],2);
    hkPlate(g,d,0x6B6972,[80,37,90,29,127,33,143,42,112,44,100,41],0);
    hkSeam(g,d,hi,85,1.7,[84,35,91,30,125,33,139,41]);
    hkPlate(g,d,0x282731,[125,46,144,50,150,76,136,87,121,64],1.3);
    for(var t:Number=0;t<3;t++)hkSeam(g,d,0x77757E,78,1.7,[134+3*t,51,139+3*t,72]);
    hkPlate(g,d,0x393842,[78,74,107,96,135,97,160,120,149,132,87,139,60,97],1.8);
    hkSeam(g,d,0x77737E,85,2,[122,104,134,102,150,119,144,123]);
    hkBezel(g,d*166,103,6,6,0x27262F,100);
    hkBezel(g,d*166,102,4,4,0x787279,100);
    hkPlate(g,d,0x6C4C45,[191,64,198,64,203,69,196,68],0);
    hkSeam(g,d,0xEB7A4F,84,1.9,[191,63,198,64]);
}
function hkFrontHull(g:MovieClip):Void {
    hkCowl(g,-1);hkCowl(g,1);
    // 主壳顶面、观瞄舱和厚前缘。
    hkPlate(g,1,0x34343B,[-79,72,-82,40,-53,11,-29,7,27,7,58,13,82,44,78,75,55,117,-53,117],2.3);
    hkPlate(g,1,0x65636D,[-81,41,-53,11,-28,6,26,6,56,12,81,42,44,35,-49,35],1.2);
    hkPlate(g,1,0x474651,[-48,28,-32,8,-19,1,22,1,39,11,55,31,25,38,-26,38],1.7);
    hkPlate(g,1,0x777682,[-33,10,-18,2,22,2,35,10,19,8,-17,8],0);
    hkSeam(g,1,0xB69880,92,1.55,[0,2,22,2,34,10,46,24]);
    hkPlate(g,1,0x23252D,[-30,17,-17,11,20,11,30,17,22,24,-23,24],1.2);
    for(var j:Number=0;j<7;j++)hkSeam(g,1,0x555460,95,2,[-20+6*j,14,-20+6*j,21]);
    hkPlate(g,1,0x2A2931,[-76,41,-51,31,51,31,76,41,63,74,42,81,-40,81,-63,74],2);
    hkPlate(g,1,0x43434F,[-52,48,-43,40,45,40,54,47,40,63,-42,63],0);
    hkPlate(g,1,0x1D1E27,[-47,48,-41,43,42,43,48,48,40,57,-39,57],1);
    hkSeam(g,1,0x9B3F3E,85,4,[-35,49,35,49]);
    hkSeam(g,1,0xF77759,77,1.5,[-26,48,26,48]);
    hkPlate(g,1,0x494952,[-63,65,-38,61,38,61,63,65,67,112,35,142,-35,142,-67,111],2);
    hkPlate(g,1,0x363641,[-46,80,-22,85,23,85,46,80,38,110,18,119,-19,119,-38,110],1.5);
    hkPlate(g,1,0x2A2A31,[-25,88,24,88,19,107,-18,107],1);
    for(var m:Number=0;m<3;m++)hkSeam(g,1,0x595865,100,2,[-19+m*2,92+m*5,19-m*2,92+m*5]);
    for(var d:Number=-1;d<=1;d+=2){
        var hi:Number=d>0?0xBA9577:0x8A8E9A;
        hkPlate(g,d,0x54545D,[34,16,52,15,76,37,50,32],1.3);
        hkPlate(g,d,0x42404B,[4,35,46,27,67,33,59,42,40,40,4,40],1.5);
        hkSeam(g,d,hi,81,1.7,[9,35,46,28,61,32]);
        hkSeam(g,d,0x84818A,71,1.5,[2,62,34,62,56,66]);
        hkPlate(g,d,0x565560,[57,58,81,47,85,66,76,94,44,112,52,82],1.4);
        hkPlate(g,d,0x31313A,[66,61,78,55,79,67,71,85,58,92],0);
        hkPlate(g,d,0x6B666A,[43,70,52,71,46,74,17,79,7,78],0);
        hkSeam(g,d,0x282831,100,1.7,[6,60,10,74,36,68]);
        hkBezel(g,d*52,34,2.3,2,0xB7A18A,75);
        hkBezel(g,d*48,76,2.2,2,0x282831,98);
        hkPlate(g,d,0x373640,[9,121,40,111,69,89,80,107,46,135,15,140],1.6);
        hkSeam(g,d,hi,63,2,[17,121,42,113,64,97]);
        hkPlate(g,d,0x464550,[0,151,49,134,75,127,88,159,67,224,0,231],1.4);
        hkSeam(g,d,0x2F2D34,100,4,[6,159,44,149,59,136]);
    }
    hkPlate(g,1,0x494955,[-85,29,-76,18,-61,18,-56,26,-69,36],1.8);
    hkSeam(g,1,0x989795,75,1.6,[-79,23,-75,19,-62,19]);
    hkSeam(g,1,0x2B2A33,90,2,[39,23,43,23,46,20,52,21]);
    hkSeam(g,1,0xAE9985,75,1.3,[42,24,49,23]);
    hkSeam(g,1,0x242630,77,2,[-56,108,-39,96,-36,96,-27,89]);
    hkSeam(g,1,0x9A9090,71,1,[-56,109,-39,97,-34,97]);
}

function hkFrontPod(g:MovieClip,d:Number):Void {
    // 切角方形肩甲，内环偏下，冲出时向观众方向短促伸展。
    hkPlate(g,d,0x31323A,[-31,-11,-18,-32,17,-37,36,-25,42,-3,36,15,16,31,-17,27,-30,14],2);
    hkPlate(g,d,0x666570,[-27,-17,-17,-31,15,-36,30,-25,12,-21,6,-24],1);
    hkSeam(g,d,d>0?0xC8A286:0x989BA5,92,1.6,[-16,-31,16,-36,28,-27]);
    hkPlate(g,d,0x535461,[22,-20,34,-22,40,-4,34,14,26,18,20,13],1);
    hkPlate(g,d,0x2C2B32,[30,-15,34,-15,37,-3,31,7,30,2],0);
    hkPlate(g,d,0x494951,[-31,-9,-18,-23,10,-27,25,-15,29,8,13,26,-11,28,-28,14],1.6);
    hkBezel(g,0,0,26,25,0x22222B,100);
    hkBezel(g,0,-1,23.8,22.6,0x787781,100);
    hkBezel(g,0,.4,21,20,0x2F3039,100);
    hkBezel(g,0,0,17,16,0x20232B,100);
    for(var j:Number=0;j<8;j++){
        var t:Number=j*Math.PI/4;
        var x:Number=Math.sin(t),y:Number=Math.cos(t);
        hkSeam(g,d,0x282732,90,2,[x*22,y*22,x*25,y*25]);
        hkSeam(g,d,0x70717A,100,2,[x*16,y*16,x*19,y*19]);
    }
    hkBezel(g,0,0,12.6,12,0x415665,100);
    hkBezel(g,0,0,10,9.3,0x151D2A,100);
    hkBezel(g,0,0,6.5,6,0x396173,95);
    hkBezel(g,-1,0,3.2,3.1,0x7DAEB9,98);
    hkBezel(g,31*d,-19,2,2,0xAAA098,100);
}
// 图层结构在战斗前创建。前脸没有行走时间轴、履带、贴地阴影或水平光束。
function hkBuildFront(b:MovieClip):Void {
    var hull:MovieClip=b.createEmptyMovieClip("hull",1);
    hkFrontHull(hull);hull.cacheAsBitmap=true;
    for(var d:Number=-1;d<=1;d+=2){
        var pod:MovieClip=b.createEmptyMovieClip(d<0?"portL":"portR",3+d);
        hkFrontPod(pod,d);pod._x=d*109;pod._y=78;
        pod.cacheAsBitmap=true;
    }
}
// 点光仅用于远景。逐点投影到地面时只显示一次锁定位置。
function hkLight(g:MovieClip,x:Number,y:Number,r:Number,c:Number,a:Number):Void {
    if(a<1)return;
    g.lineStyle();
    g.beginGradientFill("radial",[c,c,c],[a,a*.45,0],[0,64,255],
        {matrixType:"box",x:x-r,y:y-r,w:r*2,h:r*2,r:0});
    g.moveTo(x-r,y-r);g.lineTo(x+r,y-r);g.lineTo(x+r,y+r);g.lineTo(x-r,y+r);g.lineTo(x-r,y-r);g.endFill();
}
function hkPulse(g:MovieClip,x:Number,y:Number,f:Number,burst:Number):Void {
    if(f<.015)return;
    hkLight(g,x,y,39+28*f,0x43CFFF,55*f);
    hkBezel(g,x,y,9+6*f,8+5*f,0x6AE9FF,93*f);
    hkBezel(g,x,y,5+5*f,5+4*f,0xE6FFFF,100*f);
    if(burst>.04){
        hkLight(g,x,y,82,0x6EE7FF,48*burst);
        hkBezel(g,x,y,11+7*burst,9+7*burst,0xFDFFFF,98*burst);
        var w:Number=27+56*burst;
        hkSeam(g,1,0x9DEFFF,53*burst,3,[x-w,y,x+w,y]);
        hkSeam(g,1,0xFFFFFF,96*burst,1,[x-w*.62,y,x+w*.62,y]);
    }
}
function hkFrontPose(k:Number,kind:Number):Void {
    var a:MovieClip=this.hkTank,h:MovieClip=this.hkHalo;
    h.clear();
    var t:Number=k-this.hkCut.at;
    var scan:Number=(Math.max(0,Math.min(1,(k-12)/42))*2-1)*this.hkSign;
    hkLight(h,scan*24,49,22,0xFF3A2F,55);
    hkBezel(h,scan*24,49,6,2.6,0xFFC69F,99);
    for(var d:Number=-1;d<=1;d+=2){
        var pod:MovieClip=d<0?a.portL:a.portR;
        var age:Number=k-(d==-this.hkSign?45:61);
        var kick:Number=0,power:Number=0;
        if(t>=-44){
            power=t<0?Math.max(0,1+t/42):Math.min(1,Math.max(0,(this.hkCut.span+12-t)/14));
            kick=t<0?0:power*(.71+.12*Math.cos(t*.31));
        }else if(kind==2){
            kick=age<0?0:Math.max(0,1-age/11);
            power=age<0?Math.max(0,1+age/36):Math.max(0,1-age/16);
        }
        pod._y=78-3*kick;pod._x=d*(109+3*kick);
        if(t>=-32 && t<0)hkIntake(h,pod._x,pod._y,k+t+36,power*power);
        else if(t>=0 && t<this.hkCut.span && t%27<6)hkIntake(h,pod._x,pod._y,k,.51*(1-t%27/6));
        hkPulse(h,pod._x,pod._y,power*power,kick*kick);
    }
}
