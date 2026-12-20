// 载具接地压痕。与大地裂纹共用地图第二层，只提交轮廓，不创建伤害对象。
// 椭圆长短轴保留横版透视，斜裂口随车轮和机足的着力点分开。
vehiclePrint=function(x:Number,y:Number,rx:Number,ry:Number,seed:Number):Void {
    if(typeof(_root.add2map)!="function" || this._parent!==_root.gameworld)return;
    // 长战中会反复踩中同一片路面。只在落点采样透明图层，避免把原有裂口反复涂黑。
    // 直接取地图已有像素，不挂场景缓存。换图、空白地面和离线动作自然重置。
    var groundLayer:MovieClip=_root.gameworld.deadbody;
    var ink:flash.display.BitmapData=groundLayer.layers[2];
    var covered:Number=0;
    if(ink!=undefined && ink.transparent){
        var pt:Object={x:x,y:y};
        this.localToGlobal(pt);groundLayer.globalToLocal(pt);
        for(var row:Number=-1;row<=1;row++){
            for(var col:Number=-1;col<=1;col++){
                if((ink.getPixel32(pt.x+col*rx*0.62,pt.y+row*ry*0.68)>>>24)>100)covered++;
            }
        }
        if(covered>=5 && (ink.getPixel32(pt.x,pt.y)>>>24)>160)return;
    }
    var partial:Boolean=covered>=2;
    var g:MovieClip=this.createEmptyMovieClip("impactPrint",this.getNextHighestDepth());
    g._x=x;g._y=y;
    var n:Number=this.vBoss?13:10;
    var a:Number,b:Number,r:Number,t:Number,i:Number,j:Number;
    // 不复用战斗随机数。换一处落点就会改变崩口和碎屑位置。
    seed+=this._x*0.037+this.Z轴坐标*0.019;
    for(j=0;j<(partial?2:3);j++){
        g.lineStyle();
        g.beginFill(j==0?0x352F2B:j==1?0x877966:0x211F1F,partial?29:j==0?51:j==1?56:74);
        for(i=0;i<=n;i++){
            a=i*6.2831853/n;
            r=(1+0.16*Math.sin(5*a+seed)+0.08*Math.cos(3*a-seed))*(1-0.26*j);
            var u:Number=rx*r*Math.cos(a),v:Number=ry*r*Math.sin(a);
            if(i==0)g.moveTo(u,v);else g.lineTo(u,v);
        }
        g.endFill();
    }
    if(partial)n=5;
    for(i=0;i<n;i++){
        a=i*6.2831853/n+0.18*Math.cos(seed+i*5);
        b=a+0.24*Math.sin(i*13+seed);
        r=0.75+0.52*Math.cos(seed+i*35);
        t=partial?1.2:1.35+0.8*Math.abs(Math.sin(i*7+seed));
        var x0:Number=rx*0.35*Math.cos(a), y0:Number=ry*0.35*Math.sin(a);
        var x1:Number=rx*r*Math.cos(b),y1:Number=ry*r*Math.sin(b);
        var x2:Number=rx*t*Math.cos(a),y2:Number=ry*t*Math.sin(a);
        var x3:Number=x2+rx*0.37*Math.cos(b),y3:Number=y2+ry*0.52*Math.sin(b);
        g.lineStyle(1.3,0xB4A28B,54);g.moveTo(x1,y1+1.4);g.lineTo(x2,y2+1);
        g.lineStyle(partial?1.3:2.3,0x171716,partial?48:82);g.moveTo(x0,y0);g.lineTo(x1,y1);
        g.lineStyle(1.4,0x171716,partial?48:78);g.lineTo(x2,y2);
        g.lineStyle(0.9,0x141515,65);g.lineTo(x3,y3);
        if(!partial && i%2==0){
            g.moveTo(x1,y1);g.lineTo(x1+0.32*rx*Math.sin(a),y1-ry*0.58);
        }
        g.lineStyle();g.beginFill(0x191919,68);
        g.moveTo(x1-4,y1);g.lineTo(x1-2,y1-2.8);g.lineTo(x1+5,y1-1);g.lineTo(x1+1,y1+1);g.endFill();
    }
    _root.add2map(g,2);
    g.removeMovieClip();
};

// 原画保留独特的大分件。次级碎片由独立的地图容器接管，自带质量、转动和地面碰撞。
vehicleShardGroup=function(label:String,side:Number,count:Number):MovieClip {
    var group:MovieClip=this.createEmptyMovieClip(label,this.getNextHighestDepth());
    for(var j:Number=1;j<=count;j++){
        var chip:MovieClip=group.createEmptyMovieClip("chip"+j,j);
        var width:Number=(j%3==1?13:j%3==2?8:5)*(this.vBoss?1.38:1);
        var h:Number=width*(j%2==0?0.31:0.54);
        chip._x=side*(7+j*6);chip._y=-(this.vBoss?134:53)-j%3*9;
        // 断轴、带缺口的轮毂和折断线束不共用一张贴图。轮廓面积也影响碎片质量。
        var item:Number=(j+(side>0?1:0))%6;
        if(item==2){
            var radius:Number=this.vBoss?9:6;
            chip.lineStyle(3.6,0x151A20,100);
            chip.moveTo(radius,0);
            for(var u:Number=1;u<=9;u++){
                chip.lineTo(radius*Math.cos(u*0.62832),radius*Math.sin(u*0.62832));
            }
            chip.lineStyle(1.6,0x929FA3,100);chip.moveTo(radius,0);
            for(u=1;u<=7;u++){
                chip.lineTo(radius*Math.cos(u*0.62832),radius*Math.sin(u*0.62832));
            }
            chip.lineStyle(2.8,0x535A61,100);
            chip.moveTo(-radius,0);chip.lineTo(0,0);chip.lineTo(2,radius);
            continue;
        }
        if(item==3){
            chip.lineStyle(4.4,0x15191E,100);chip.moveTo(-14,-4);chip.curveTo(1,9,9,-2);
            chip.lineStyle(1.6,0x8E969A,100);chip.moveTo(-14,-5);chip.curveTo(1,8,9,-3);
            chip.lineStyle(1.6,0xCC7B3C,100);chip.moveTo(9,-2);chip.lineTo(16,-1);
            chip.moveTo(9,-2);chip.lineTo(14,-7);
            continue;
        }
        if(item==4){
            chip.lineStyle(5.5,0x13191F,100);chip.moveTo(-13,0);chip.lineTo(11,0);
            chip.lineStyle(2.4,0x899497,100);chip.moveTo(-12,-1);chip.lineTo(10,-1);
            chip.lineStyle(7,0x2D353C,100);chip.moveTo(-12,0);chip.lineTo(-5,0);
            chip.lineStyle(1.5,0x9A9C96,100);chip.moveTo(-11,-3);chip.lineTo(-7,-3);
            chip.moveTo(6,-4);chip.lineTo(6,4);chip.moveTo(9,-4);chip.lineTo(9,4);
            continue;
        }
        chip.lineStyle(1.2,0x0B1015,100);
        chip.beginFill(j%3==0?0x323A41:j%2?0x505962:0x414950,100);
        chip.moveTo(-width,-h*0.6);chip.lineTo(-width*0.48,-h);chip.lineTo(width,-h*0.62);
        chip.lineTo(width*0.71,h);chip.lineTo(-width*0.8,h*0.53);chip.lineTo(-width,-h*0.6);chip.endFill();
        chip.lineStyle(1.6,0x98A1A7,90);chip.moveTo(-width,-h*0.6);chip.lineTo(width*0.38,-h*0.68);
        chip.lineStyle(1.8,0x11181E,97);chip.moveTo(-width*0.48,0);chip.lineTo(width*0.7,h*0.27);
        if(j%2==0){
            chip.lineStyle(1.4,0xE09046,94);chip.moveTo(width*0.32,0);chip.lineTo(width*0.86,-h*0.3);
        }
    }
    var cfg:Object={fragmentCount:count,direction:side,gravity:this.vBoss?2.25:1.84,groundY:-4,
        baseVelocityX:2.8,velocityXRange:this.vBoss?11:8,velocityYMin:3.6,velocityYMax:this.vBoss?15:12,
        rotationRange:27,bounce:0.37,friction:0.74,massScale:120,collisionProbability:0.24};
    var lib:Object=_root.地图元件;
    var id:Number=lib.地图元件破碎动画(group,"chip",cfg);
    if(!(id>=0) || typeof(group.onEnterFrame)!="function"){
        group.removeMovieClip();return undefined;
    }
    group.flight=id;
    // 持有自己的句柄。退场或切图只停止本组，不能把驱动回调挂到单位身上。
    group.onUnload=function():Void {
        if(this.flight>=0)_root.地图元件.停止地图元件破碎动画(this.flight);
    };
    group.advanceFragments=group.onEnterFrame;
    group.onEnterFrame=function():Void {
        if(!_root.暂停)this.advanceFragments();
    };
    this.fxFlights++;
    return group;
};
vehicleClearShards=function():Void {
    for(var i:Number=0;i<2;i++){
        var group:MovieClip=i==0?this.fxShardA:this.fxShardB;
        if(group==undefined)continue;
        if(group.flight>=0)_root.地图元件.停止地图元件破碎动画(group.flight);
        group.flight=-1;
        group.removeMovieClip();
    }
};
vehicleWreck=function(k:Number):Void {
    var start:Number=this.vBoss?11:10;
    if(k==start && this.fxFlights==undefined){
        this.fxFlights=0;
        this.vehicleCue("dz_wreck.wav",5);
        if(typeof(_root.地图元件.地图元件破碎动画)=="function" &&
            typeof(_root.地图元件.停止地图元件破碎动画)=="function"){
            var count:Number=this.vBoss?8:6;
            this.vehicleShardGroup("fxShardA",-1,count);
            this.vehicleShardGroup("fxShardB",1,count);
        }
    }
    if(k==start+2)this.vehiclePrint(0,0,this.vBoss?82:50,this.vBoss?17:10,2);
    // 末帧只留下实物分件。下一拍由敌人模板隐藏血条、贴背景并卸载单位。
    var lastFrame:Number=this.vBoss?this.t7Spec.frames:this.motoCue.death;
    if(k>lastFrame-6){
        this.fxShardA._alpha=this.fxShardB._alpha=Math.max(0,100*(lastFrame-k)/6);
        if(k>=lastFrame){
            this.vehicleClearShards();
            // 高速驶出镜头仍应留下残骸，尊重关卡显式指定的开关。
            if(this.保留屏外尸体==undefined)this.保留屏外尸体=true;
        }
    }
};
