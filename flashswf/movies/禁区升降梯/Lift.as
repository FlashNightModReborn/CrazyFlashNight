// 双轨控制真实入场单位。WaveSpawner 在原定时刻取得出生票并接管同一角色。
// 货架、夹爪和踏板独立运动。两台守卫在厅内，第二波四台才从双轨下放。
this._visible=false;
liftLast=-1;
liftWave=-1;
// 时间轮从第 0 槽开始。第 3 帧才处理它，所有延迟槽都再加 3 帧。
liftTicks=[24,51,78,114];
liftSlots=[];
liftMasks=[];
liftReturn=[];
liftLights=[];
liftCars=[this.leftCar,this.rightCar];
liftX=[486,550];
liftY=[365,395];
liftGuide=this.rail.createEmptyMovieClip("guide",1);

// 井道从顶梁下开始。遮罩跟随场景自身，不改底图、遮挡层或角色深度。
function liftAperture(car:MovieClip,k:Number):Void {
    var a:MovieClip=this.createEmptyMovieClip("aperture"+k,10+k);
    a.beginFill(0,100);
    a.moveTo(368,53);a.lineTo(669,53);a.lineTo(669,440);
    a.lineTo(368,440);a.lineTo(368,53);a.endFill();
    car.setMask(a);
    // 只裁掉顶梁以上部分。双臂和持械可以自然伸向井道两侧。
    var top:MovieClip=this.createEmptyMovieClip("passage"+k,12+k);
    top.beginFill(0,100);
    top.moveTo(260,53);top.lineTo(801,53);top.lineTo(801,455);
    top.lineTo(260,455);top.lineTo(260,53);top.endFill();
    top._visible=false;
    this.liftMasks[k]=top;
}
this.liftAperture(this.leftCar,0);
this.liftAperture(this.rightCar,1);

function liftEase(n:Number):Number {
    if(n<=0)return 0;
    if(n>=1)return 1;
    return n*n*(3-2*n);
}

// 降至 F1 时先制动回弹，再泄压。
function liftDock(age:Number):Number {
    if(age<0 || age>10)return 0;
    return Math.sin(age*0.71)*(10-age)*0.5;
}

function liftBridge(car:MovieClip,dx:Number,dy:Number):Void {
    if(dy<=0)return;
    var fx:MovieClip=this.liftGuide;
    var x:Number=car._x-429;
    var y:Number=273-52;
    fx.lineStyle(1.4,0x0e171c,96);
    fx.beginFill(0x16242c,88);
    fx.moveTo(x-27,y);fx.lineTo(x+27,y);
    fx.lineTo(x+dx+36,y+dy);fx.lineTo(x+dx-36,y+dy);fx.lineTo(x-27,y);fx.endFill();
    fx.lineStyle(3,0x53646b,100);
    fx.moveTo(x-23,y);fx.lineTo(x+dx-30,y+dy);
    fx.moveTo(x+23,y);fx.lineTo(x+dx+30,y+dy);
    fx.lineStyle(1.3,0x79d5df,88);
    fx.moveTo(x-20,y);fx.lineTo(x+dx-27,y+dy);
    fx.moveTo(x+20,y);fx.lineTo(x+dx+27,y+dy);
    fx.lineStyle(2,0x415057,84);
    for(var i:Number=1;i<=6;i++){
        var a:Number=i/7;
        fx.moveTo(x+dx*a-18-a*6,y+dy*a);
        fx.lineTo(x+dx*a+18+a*6,y+dy*a);
    }
}

function liftRelease():Void {
    for(var i:Number=0;i<4;i++){
        if(this.liftSlots[i])this.liftSlots[i].cancel();
    }
}

// 井内冷光只作用于待机身体。踏板离开井道时淡回原始色彩。
function liftLight(i:Number,u:MovieClip,amount:Number):Void {
    var light:Object=this.liftLights[i];
    if(light==undefined){
        var lamp:Color=new Color(u.man);
        light=this.liftLights[i]={lamp:lamp,base:lamp.getTransform()};
    }
    if(light.last==amount)return;
    light.last=amount;
    var src:Object=light.base;
    var f:Number=1-amount;
    if(amount>=1){
        light.lamp.setTransform(src);
        light.lamp=null;
        return;
    }
    light.lamp.setTransform({ra:src.ra-11*f,ga:src.ga-4*f,ba:src.ba,
        rb:src.rb+3*f,gb:src.gb+12*f,bb:src.bb+17*f});
}

function liftRider(i:Number,car:MovieClip,k:Number,amount:Number):Void {
    var seat:Object=this.liftSlots[i];
    if(seat==undefined){
        seat=this.liftManager.spawner.prepareArrival(this,1,i,"敌人-终结者T700禁区型",k==0?"左":"右");
        this.liftSlots[i]=seat==null?false:seat;
    }
    if(!seat || seat.closed || !seat.ready)return;
    seat.lockIdle();
    this.liftLight(i,seat.unit,amount);
    seat.pose(car._x+car.board._x,car._y+car.board._y,0.79+0.21*amount,this.liftMasks[k]);
}

function liftPhase(i:Number,t:Number):Number {
    var due:Number=this.liftTicks[i];
    if(t<due)return t-due;
    if(this.liftReturn[i]==undefined){
        if(this.liftSlots[i] && !this.liftSlots[i].closed)return 0;
        this.liftReturn[i]=Math.max(due,t-1);
    }
    return t-this.liftReturn[i];
}

function liftCarFrame(k:Number,wave:Number,t:Number):Void {
    var car:MovieClip=this.liftCars[k];
    var height:Number=273;
    var steamAge:Number=-1;
    var gap:Number=-1000;
    var release:Number=0;
    var edge:Number=0;
    var id:Number=k;
    var signal:Boolean=false;
    var start:Number=t-k*8;
    if(wave==0){
        // 暖机的两帧都在梁后。由踏板带着乘员的脚一起入画。
        height=36+237*this.liftEase((start-9)/48);
        steamAge=start-57;
        signal=start>=1 && start<63;
    }else if(wave==1){
        // 若出生点满员则保持伸板，收到实际交接后再计回收时间。
        var after:Number=this.liftPhase(k,t);
        if(after>=19){
            id=k+2;
            height=36+237*this.liftEase((after-19)/18);
            steamAge=after-37;
            signal=after<38;
        }else if(after>=10){
            height=273-237*this.liftEase((after-10)/9);
        }
        gap=id==k?after:this.liftPhase(id,t);
        if(gap>=-19){
            release=this.liftEase((gap+19)/6);
            if(gap>2)release=1-this.liftEase((gap-2)/8);
            if(steamAge<0 || steamAge>13)steamAge=gap+13;
            // 刷怪与本元件的 EnterFrame 在同一帧先后执行。交接前两帧到点，确认后再回板。
            edge=gap<=0?this.liftEase((gap+15)/13):1-this.liftEase((gap-2)/8);
            signal=gap<3;
        }
    }
    height+=this.liftDock(steamAge)*(edge>0?0:1);
    car._y=height;
    // 导弹型身高 200，给肩部和顶灯留出空间。空架回收时恢复标准净高。
    var headroom:Number=id==1?1.11:1;
    car.rack._yscale=headroom*100;
    car.warning._y=-150*headroom;
    car.leftGrip._y=car.rightGrip._y=-107*headroom;
    var dx:Number=(this.liftX[k]-car._x)*edge;
    var dy:Number=(this.liftY[k]-273)*edge;
    this.liftBridge(car,dx,dy);
    car.mist._visible=gap>=-4 && gap<11;
    if(car.mist._visible){
        var age:Number=gap+4;
        car.mist._x=this.liftX[k]-car._x;
        car.mist._y=this.liftY[k]-height-age*1.7;
        car.mist._xscale=65+age*5;
        car.mist._yscale=52+age*7;
        car.mist._alpha=age<4?22+age*23:90-(age-4)*8.5;
    }
    car.board._x=dx;
    car.board._y=dy;
    if(wave==0 || (wave==1 && gap<=0))this.liftRider(id,car,k,edge);
    car.board._xscale=100+13*edge;
    car.leftGrip._x=-37-13*release;
    car.rightGrip._x=37+13*release;
    car.warning._visible=signal && (t%12<7);
    car.steam._visible=steamAge>=0 && steamAge<15;
    if(car.steam._visible){
        car.steam._xscale=50+steamAge*6;
        car.steam._yscale=30+steamAge*8;
        car.steam._y=-steamAge*1.9;
        car.steam._alpha=90-6*steamAge;
    }
}

function liftDraw(wave:Number,t:Number):Void {
    this.liftGuide.clear();
    this.liftCarFrame(0,wave,t);
    this.liftCarFrame(1,wave,t);
}

// 只从准入后的有效 tick 调用。结算时的复位绘制不出声。
// 第二批从上一名乘员实际交接后计时，和 liftCarFrame 共用 liftReturn。
function liftSound(wave:Number,t:Number):Void {
    if(wave==0){
        if(t==9)_root.播放音效("dz_lift.wav");
        if(t==57 || t==65)_root.播放音效("dz_dock.wav");
    }else if(wave==1){
        for(var i:Number=0;i<4;i++){
            if(i<2 && this.liftReturn[i]!=undefined){
                var elapsed:Number=t-this.liftReturn[i];
                if(elapsed==10)_root.播放音效("dz_servo.wav");
                if(elapsed==37)_root.播放音效("dz_dock.wav");
            }
            if(t==this.liftTicks[i]-4 && this.liftSlots[i] && this.liftSlots[i].ready &&
               !this.liftSlots[i].closed)_root.播放音效("dz_release.wav");
        }
    }
}
this.onEnterFrame=function():Void {
    var w:MovieClip=this._parent;
    if(w!==_root.gameworld || w.stageInstance0!==this){
        if(this.liftManager!=undefined){
            this.liftRelease();
            this._visible=false;
            delete this.onEnterFrame;
        }
        return;
    }
    if(this.liftManager==undefined){
        var api:Object=_global.org.flashNight.arki;
        this.liftManager=api.scene.StageManager.getInstance();
    }
    var m:Object=this.liftManager;
    if(m==undefined || m.spawner==undefined)return;
    if(m.isFailed || m.isCleared || m.isFinished || w.关卡结束===true){
        this.liftRelease();
        this.liftDraw(2,0);
        delete this.onEnterFrame;
        return;
    }
    if(!m.isActive || _root.暂停===true || _root.场景转换中===true ||
       w.__stageIntroExecutionHeld===true || w.__combatAdmitted===false)return;
    // 场景外部元件完成加载后才能认领乘员。装载中的帧不消耗投送请求。
    if(this.liftWave<0 && !m.spawner.canPrepareArrival(this))return;
    var wave:Number=m.spawner.currentWave;
    var t:Number=m.spawner.tickCount;
    if(wave<0 || isNaN(t) || (this.liftWave==wave && this.liftLast==t))return;
    // 首批停稳后不做逐帧绘制。波次快进、晚加载均直接对齐当前姿势。
    if(wave==0 && this.liftWave==0 && t>=81 && this.liftLast>=81)return;
    this.liftDraw(wave,t);
    this.liftSound(wave,t);
    this._visible=true;
    this.liftWave=wave;
    this.liftLast=t;
    if(wave>1 || (wave==1 && t>=125 && t-this.liftReturn[2]>=10 && t-this.liftReturn[3]>=10)){
        this.liftRelease();
        delete this.onEnterFrame;
    }
};
this.onUnload=function():Void {
    this.liftRelease();
    delete this.onEnterFrame;
    this.liftSlots=null;
    this.liftLights=null;
    this.liftManager=null;
    this.liftCars=null;
};
