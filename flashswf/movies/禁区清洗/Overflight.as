// 重型猎杀者在镜头外飞行。斜投影沿道路展开，前缘与四处风扇孔随同一块机影平移。
// 只在本房首次飞越时建图，之后不重画轮廓、不播放机体时间轴。
function hkWing(g:MovieClip,points:Array,sign:Number):Void {
    g.beginFill(0x080E16,100);
    g.moveTo(points[0],sign*points[1]);
    for(var j:Number=2;j<points.length;j+=2)g.lineTo(points[j],sign*points[j+1]);
    g.lineTo(points[0],sign*points[1]);g.endFill();
}
function hkRotor(g:MovieClip,x:Number,y:Number,r:Number):Void {
    // 镂空导管、轮毂、十片叶片。形状在纵深方向已经投影。
    var i:Number,a:Number;
    g.beginFill(0x080E16,100);
    for(i=0;i<=32;i++){
        a=i*Math.PI/16;
        if(i==0)g.moveTo(x+r,y);
        else g.lineTo(x+Math.cos(a)*r,y+Math.sin(a)*r*.56);
    }
    g.moveTo(x+r*.77,y);
    for(i=1;i<=32;i++){
        a=-i*Math.PI/16;
        g.lineTo(x+Math.cos(a)*r*.77,y+Math.sin(a)*r*.4312);
    }
    g.endFill();
    for(i=0;i<10;i++){
        a=i*Math.PI*.2;
        g.beginFill(0x080E16,100);
        g.moveTo(x,y);
        g.lineTo(x+r*.79*Math.cos(a),y+r*.44*Math.sin(a));
        g.lineTo(x+r*.79*Math.cos(a+.25),y+r*.44*Math.sin(a+.25));
        g.lineTo(x+r*.22*Math.cos(a+.69),y+r*.12*Math.sin(a+.69));
        g.lineTo(x,y);g.endFill();
    }
    hkWing(g,[x-r*.2,y,x-r*.12,y-r*.11,x+r*.13,y-r*.11,x+r*.2,y,x+r*.12,y+r*.11,x-r*.13,y+r*.11],1);
}
function hkBuildShadow():Void {
    var g:MovieClip=this.createEmptyMovieClip("hkShadow",3);
    for(var s:Number=-1;s<=1;s+=2){
        // 机首前探，装甲背板向细长尾梁逐级收窄。
        hkWing(g,[639,0,601,19,575,22,525,48,362,68,306,64,187,89,33,68,-95,72,
                  -247,48,-463,35,-512,19,-705,11,-749,0],s);
        hkWing(g,[448,35,330,102,264,109,245,88,116,86,169,63],s);
        hkWing(g,[172,53,96,119,36,140,-84,135,-201,94,-378,67,-354,47],s);
        hkWing(g,[62,109,-56,183,-206,229,-227,220,-129,156,-92,116],s);
        hkWing(g,[-335,13,-529,93,-647,101,-547,37,-574,16],s);
        hkWing(g,[503,9,633,10,633,16,576,17,564,23,504,21],s);
        hkRotor(g,192,s*150,108);
        hkRotor(g,-190,s*135,84);
    }
    g.cacheAsBitmap=true;
    g.filters=[new flash.filters.BlurFilter(11,7,1)];
    g._visible=false;
}
// 原生 SceneLightBridge 跟随 searchBeam 的世界坐标、角度和缩放。
// 路面光斑和稀薄的光柱留在地图层，低画质或无原生合成器时仍有完整预警。
function hkSearch(x:Number,y:Number,z:Number,tx:Number,wide:Number,f:Number):Void {
    var lamp:MovieClip=this.searchBeam;
    var dx:Number=tx-x,dy:Number=z-y;
    lamp._visible=f>0;lamp._x=x;lamp._y=y;
    lamp._rotation=Math.atan2(dy,dx)*180/Math.PI;
    lamp._xscale=lamp._yscale=100*Math.sqrt(dx*dx+dy*dy)/640;
    this.beamWeight=f;
    var g:MovieClip=this.hkFx;
    g.lineStyle();
    for(var pass:Number=0;pass<3;pass++){
        var half:Number=wide*(1-.22*pass);
        g.beginFill(0xFFF4C0,(4+pass)*f);
        g.moveTo(x-12,y);g.lineTo(tx-half,z);
        g.curveTo(tx,z+half*.25,tx+half,z);
        g.lineTo(x+12,y);g.lineTo(x-12,y);g.endFill();
    }
    g.beginGradientFill("radial",[0xFFFDE4,0xFFE4A4,0xFFE4A4],[69*f,38*f,0],[0,154,255],
        {matrixType:"box",x:tx-wide,y:z-wide*.29,w:wide*2,h:wide*.58,r:0});
    g.moveTo(tx-wide,z-wide*.29);g.lineTo(tx+wide,z-wide*.29);
    g.lineTo(tx+wide,z+wide*.29);g.lineTo(tx-wide,z+wide*.29);
    g.lineTo(tx-wide,z-wide*.29);g.endFill();
}
function hkFlyShadow(k:Number,kind:Number):Void {
    var pass:MovieClip=this.hkShadow;
    var dir:Number=this.hkSign,len:Number=this.hkEnd;
    var travel:Number=this.hkWidth+1670;
    // 穿越时先见机影，再见搜索灯。世界脚点不再追人，向反方向跑可以送走整个影子。
    var center:Number=this.hkEntry+this.hkWidth*.5;
    var u:Number=k/len;
    var sx:Number=center+dir*travel*(u-.5);
    var ground:Number=(_root.Ymin+_root.Ymax)*.5;
    pass._x=sx;pass._y=ground+(u-.5)*(kind==3?134:65);
    pass._visible=true;pass._alpha=Math.min(kind==3?53:45,k*5,(len-k)*4);
    this.hkOriginY=Math.min(this.hkTop,-this._parent._y*100/this._parent._yscale)-125;
    this.hkOriginX=sx+dir*220;this.hkScale=1;
}
function hkOverflight(k:Number,kind:Number):Void {
    this.hkFlyShadow(k,kind);
    var dir:Number=this.hkSign,len:Number=this.hkEnd,sx:Number=this.hkShadow._x;
    // 探照灯扫过来后短暂停驻。发光锥随天气光场采样，伤害只由 Encounter 调度。
    var stop:Number=kind==0?len-6:55;
    if(k>6 && k<stop){
        var landing:Number;
        if(kind==0)landing=sx+dir*399;
        else{
            var q:Number=Math.min(1,(k-6)/33);
            landing=this.hkAimX-dir*348*(1-q)*(1-q);
        }
        var f:Number=Math.min(1,(k-6)/11,(stop-k)/13);
        this.hkSearch(this.hkOriginX,this.hkOriginY,this.hkAimZ,landing,kind==0?126:151,f);
    }else{
        this.beamWeight=0;this.searchBeam._visible=false;
    }
}
function hkAirEnd():Void {
    this.beamWeight=0;this.searchBeam._visible=false;this.hkShadow._visible=false;
}
