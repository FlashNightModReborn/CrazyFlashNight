// 镜头外的履带、行走灰尘和原片的水平光束都不进入战斗层。
// 本车在远处停驻。桥、楼群和战损图在 gameworld 中自然挡住它，只把发光点投回战斗坐标。
function hkReleaseSky():Void {
    var layer:MovieClip=this.hkRidge;
    if(this.hkOwner!=undefined && layer.__dzOwner===this.hkOwner){
        layer._visible=false;layer.removeMovieClip();
    }
    this.hkOwner=undefined;this.hkRidge=undefined;this.hkRidgeHost=undefined;this.hkHalo=undefined;
    this.hkTank=undefined;this.hkArtReady=false;this.hkRays.clear();
}
function hkMakeSky():Boolean {
    var sky:MovieClip=_root.天空盒, w:MovieClip=this._parent;
    if(sky==undefined || sky._parent!==_root || !(sky.getDepth()<w.getDepth()) ||
       _root.启用后景!==true || !sky._visible || !(sky._xscale>0) || !(sky._yscale>0))return false;
    // 末图的氧化云已在飞行编队和废城下面。挂在它的透明层里，不覆盖天空盒的整层深度。
    var host:MovieClip=sky;
    if(this.hkRoom==6){
        host=sky.bgLayerList[1];
        if(host==undefined || host._parent!==sky || !(host.getDepth()<sky.bgLayerList[3].getDepth()) ||
           !(host.getBytesTotal()>0) || host.getBytesLoaded()<host.getBytesTotal())return false;
    }
    var depth:Number=Math.max(31,host.getNextHighestDepth());
    var ridge:MovieClip=host.createEmptyMovieClip("__deepZoneRidge"+depth,depth);
    if(ridge==undefined)return false;
    this.hkOwner={};this.hkRidgeHost=host;this.hkRidge=ridge;ridge.__dzOwner=this.hkOwner;
    ridge._visible=false;
    // 按天空盒本地坐标选择从楼缝能看到的阵位。落位后固定方向，不依赖玩家或目标转向。
    var left:Number=-w._x*100/w._xscale;
    var site:Array;
    if(this.hkRoom==6)site=[710,20,1];
    else if(this.hkRoom==3)site=left<245?[344,5,.82]:left<450?[369,8,.82]:[1157,5,.82];
    else if(this.hkRoom==4)site=left<125?[223,5,.82]:left<325?[286,5,.82]:left<575?[1055,10,.94]:[1140,12,.82];
    else{this.hkReleaseSky();return false;}
    this.hkPostX=site[0];this.hkPostY=site[1];this.hkPostScale=site[2];
    this.hkReveal=0;
    this.hkTank=ridge.createEmptyMovieClip("front",1);
    this.hkHalo=ridge.createEmptyMovieClip("halo",2);
    hkBuildFront(this.hkTank);
    this.hkArtReady=true;
    return true;
}
function hkArt():Void {
    if(this.hkShowTank && this.hkOwner==undefined)this.hkMakeSky();
}
// 末图车体比废城移动更慢。扣掉宿主自身的位移，保持停驻，准星和命中仍用原世界坐标。
function hkProjectSky(reproject:Boolean):Void {
    var ridge:MovieClip=this.hkRidge, w:MovieClip=this._parent;
    var sky:MovieClip=_root.天空盒, host:MovieClip=this.hkRidgeHost;
    if(this.hkOwner==undefined || ridge.__dzOwner!==this.hkOwner ||
       host==undefined || ridge._parent!==host || (host!==sky && host._parent!==sky) ||
       sky._parent!==_root || !(sky.getDepth()<w.getDepth())){
        this.hkReleaseSky();return;
    }
    var z:Number=w._xscale*.01;
    if(!(z>0) || !(sky._xscale>0) || !(sky._yscale>0))return;
    this.hkCameraX=w._x;this.hkCameraY=w._y;this.hkCameraZ=w._xscale;
    var s:Number=this.hkPostScale;
    var parallax:Number=this.hkRoom==6?.30:.5;
    var x:Number=this.hkPostX-w._x*(1-parallax)/z;
    var y:Number=this.hkPostY+Math.min(54,Math.max(0,-w._y/z)*.58);
    this.hkOriginX=x-this._x;this.hkOriginY=y-this._y;this.hkScale=s;
    ridge._x=(x*z+w._x-sky._x)*100/sky._xscale-(host===sky?0:host._x);
    ridge._y=(y*z+w._y-sky._y)*100/sky._yscale-(host===sky?0:host._y);
    ridge._xscale=s*w._xscale*100/sky._xscale;
    ridge._yscale=s*w._yscale*100/sky._yscale;
    ridge._visible=_root.启用后景===true && sky._visible && host._visible;
    if(!reproject && this.hkTankOrder=="watch" && this.hkClock%4==0 && !this.hkQuiet){
        var scan:Number=24*Math.sin(this.hkClock*.026);
        this.hkHalo.clear();
        hkLight(this.hkHalo,scan,49,26,0xFF4830,68);
        hkBezel(this.hkHalo,scan,49,6,2,0xFFF2C9,97);
    }
    if(!reproject && this.hkReveal<60){
        this.hkReveal++;
        var f:Number=this.hkReveal/60;
        ridge._alpha=100*f*f*(3-2*f);
    }
}
function hkTankPose(k:Number,kind:Number):Void {
    if(!this.hkArtReady){
        // 后景关掉或迟到也不生成路面小车。仍按承诺从画面外入射。
        this.hkOriginX=this.hkEntry+this.hkWidth*(this.hkSign==1?.18:.82);
        this.hkOriginY=Math.min(this.hkTop,-this._parent._y*100/this._parent._yscale)-105;
        this.hkScale=0;return;
    }
    this.hkFrontPose(k,kind);
}
// 射线穿过前景时，不能把街边的报废机械看成发射者。只采样已有的烘焙底图。
// 前后层用不同坐标，脚本原点也有偏移。先看中心十字，再看整块灯面，排除细电线和栏杆。
function hkBehindCover(x:Number,y:Number):Boolean {
    if(!this.hkArtReady || !this.hkRidge._visible)return true;
    var plate:MovieClip=this._parent.deadbody;
    if(plate==undefined || plate.layers==undefined || plate.layers[0]==undefined)return false;
    var bd:Object=plate.layers[0];
    if(!(bd.width>0) || !(bd.height>0))return false;
    var u:Number=Math.floor(x+this._x-plate.layerOriginX);
    var v:Number=Math.floor(y+this._y-plate.layerOriginY);
    if(!(u>=0 && v>=0 && u<bd.width && v<bd.height))return false;
    var n:Number=0;
    if((bd.getPixel32(u,v)>>>24)>=160)n++;
    if((bd.getPixel32(u-9,v)>>>24)>=160)n++;
    if((bd.getPixel32(u+9,v)>>>24)>=160)n++;
    if((bd.getPixel32(u,v-9)>>>24)>=160)n++;
    if((bd.getPixel32(u,v+9)>>>24)>=160)n++;
    if(n<3)return false;
    // 一根斜栏杆就能压住内圈三个点。沿肩灯的发光面再采一次，保留细缝后的光源。
    return this.hkPodCovered(bd,u,v);
}
function hkPodCovered(bd:Object,u:Number,v:Number):Boolean {
    var r:Number=Math.round(18*this.hkScale);
    var n:Number=0;
    if((bd.getPixel32(u,v)>>>24)>=160)n++;
    if((bd.getPixel32(u-r,v)>>>24)>=160)n++;
    if((bd.getPixel32(u+r,v)>>>24)>=160)n++;
    if((bd.getPixel32(u,v-r)>>>24)>=160)n++;
    if((bd.getPixel32(u,v+r)>>>24)>=160)n++;
    if((bd.getPixel32(u-r,v-r)>>>24)>=160)n++;
    if((bd.getPixel32(u+r,v-r)>>>24)>=160)n++;
    if((bd.getPixel32(u-r,v+r)>>>24)>=160)n++;
    if((bd.getPixel32(u+r,v+r)>>>24)>=160)n++;
    return n>=6;
}
function hkPark():Void {
    if(!this.hkArtReady || this.hkRidge==undefined || this.hkRidge.__dzOwner!==this.hkOwner)return;
    this.hkHalo.clear();
    this.hkTank.portL._x=-109;this.hkTank.portR._x=109;
    this.hkTank.portL._y=this.hkTank.portR._y=78;
}

// 近景的落点锁在世界坐标。光线从后景投来，必须等当帧卷屏完成再校正出光位置。
// 此回调不调用 hkPlay、推进淡入、选择目标或触发音效和结算。
function onCameraSettled():Void {
    var w:MovieClip=this._parent;
    if(!this.hkArtReady || w!==_root.gameworld || w.stageInstance0!==this ||
       this.hkCameraX==w._x && this.hkCameraY==w._y && this.hkCameraZ==w._xscale)return;
    this.hkProjectSky(true);
    if(this.hkGateAge>=8 && this.hkGateAge<35)this.hkGateRays(this.hkGateAge);
    var echo:Object=this.hkEcho;
    if(echo!=undefined){
        this.hkSource(echo.l);this.hkSource(echo.r);
        this.hkRays.clear();this.hkBlade(this.hkRays,echo,echo.age);
        this.beamWeight=this.hkLastLight*(1-this.hkOutro/8);
    }
    if(this.hkArtReady && (this.hkKind==2 || this.hkKind==4) && this.hkCut!=undefined){
        this.hkRenderRays();
    }
}
// 每次重投影都从当前可见的发光口取点。发光口越过遮挡边界时，来光续到画外。
function hkSource(p:Object):Void {
    var pod:MovieClip=p.side<0?this.hkTank.portL:this.hkTank.portR;
    var s:Number=this.hkScale;
    var ready:Boolean=this.hkArtReady && s>0 && pod!=undefined;
    var x:Number=ready?this.hkOriginX+pod._x*s:this.hkEntry+this.hkWidth*(p.side<0?.29:.71);
    var y:Number=ready?this.hkOriginY+pod._y*s:this.hkTop-105;
    p.covered=!ready || this.hkBehindCover(x,y);
    p.fromX=x;
    p.fromY=p.covered?Math.min(y,-this._parent._y*100/this._parent._yscale-this._y-48):y;
}
function hkRenderRays():Void {
    var g:MovieClip=this.hkRays;g.clear();
    var b:Object=this.hkCut;
    var k:Number=this.hkFrame,t:Number=k-b.at;
    if(t< -44){
        for(var j:Number=0;j<this.hkShots.length;j++){
            var p:Object=this.hkShots[j];
            var age:Number=k-p.at;
            if(age<0 || age>=p.flight+5)continue;
            this.hkSource(p);
            this.hkBolt(g,p,age);
        }
        return;
    }
    if(t< -27 || t>=b.span+9){
        this.searchBeam._visible=false;this.beamWeight=0;
        return;
    }
    this.hkSource(b.l);this.hkSource(b.r);
    this.hkBlade(g,b,t);
}
