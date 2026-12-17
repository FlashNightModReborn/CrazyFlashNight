// 深入禁区的独立地图实例。唯一时钟为本房可战斗的有效帧。
// 作战许可由关卡 XML 按图分别指定。渲染不参与目标选择、音效或命中判定。
hkClock=0;hkFrame=0;hkStep=0;hkHits=0;hkEvents=0;hkKind=0;hkReady=false;hkWave=-1;hkWaveStart=0;
hkSchedule=[360,750,1200,1650,2100];
// 场景元件共用 T7T 脉冲的无脚本画帧。只按本场有效帧选图，暂停、清场均不自行播放。
hkShellL.gotoAndStop(1);hkShellR.gotoAndStop(1);
hkShellL._visible=hkShellR._visible=false;
hkEmitter=true;是否为敌人=true;等级=41;命中率=100000;伤害加成=0;方向="右";
hkShots=[];
hkRays=this.createEmptyMovieClip("skyRays",2);
searchBeam=this.createEmptyMovieClip("searchBeam",4);
searchBeam._visible=false;beamWeight=0;
hkFx=this.createEmptyMovieClip("atmosphere",5);
// 外载 SWF 的首帧先于参数回填。只在终战底图上提前摆好静止的开门造型。
// 等 hkRoom 到位再按原来的战斗时钟合闸。地图初始参数较早到达时也复用同一个实例。
function hkOpenGate():Void {
    if(this.hkGate!=undefined)return;
    this.hkGateBuild();
    if(this.hkGate!=undefined)this.hkGateLamp(0);
}
if(_parent===_root.gameworld && _parent.场景背景url==="flashswf/backgrounds/gk24_6_BG.swf"){
    this.hkOpenGate();
}
// 只处理空袭区登记过的敌方 T600。processShot 给出本次射击的独立子弹参数，武器数据不变。
function hkEnemyGun(u:MovieClip):Boolean {
    var w:MovieClip=this.hkGunWorld;
    return w!=undefined && w===_root.gameworld && w.stageInstance0===this && u._parent===w &&
        u.publishStageEvent===true && u.cf6SpawnWave>0 && u.是否为敌人===true &&
        u!==w[_root.控制目标] && u.宠物属性==null && String(u.兵种).indexOf("敌人-终结者T600")==0;
}
function hkRestoreGun(props:Object):Void {
    // 双枪和连射会复用各自的模板。转为友方时要恢复原声，其他技能自带的声音保持原样。
    if(props==null)return;
    var dry:String=this.hkDrySound[props.声音];
    if(dry!=undefined)props.声音=dry;
}
function hkGunShot(u:MovieClip,slot:String,tip:MovieClip,props:Object):Void {
    if(props==null)return;
    this.hkRestoreGun(props);
    var mixed:String=this.hkGunSound[props.声音];
    if(mixed!=undefined && this.hkEnemyGun(u))props.声音=mixed;
}
function hkGunSpawn(name:String):Void {
    var unit:MovieClip=this.hkGunWorld[name];
    if(this.hkQuiet || typeof unit!="movieclip" || !this.hkEnemyGun(unit))return;
    if(unit.dispatcher!=undefined && unit.dispatcher.subscribe("processShot",this.hkGunShot,this))this.hkGunners.push(name);
}
function hkMonitorGuns():Void {
    var w:MovieClip=this._parent;
    if(w.dispatcher==undefined)return;
    this.hkGunWorld=w;
    this.hkGunners=[];
    this.hkGunSound={};
    this.hkGunSound["m134_6连发_2.wav"]="dz_vulcan.wav";
    this.hkGunSound["re_Rifle_g36.wav"]="dz_rifle.wav";
    this.hkGunSound["re_SMG_P90.wav"]="dz_smg.wav";
    this.hkGunSound["re_GL_M3rocket.wav"]="dz_tube.wav";
    this.hkDrySound={};
    for(var id:String in this.hkGunSound)this.hkDrySound[this.hkGunSound[id]]=id;
    w.dispatcher.subscribe("UnitSpawn",this.hkGunSpawn,this);
    // 地图元件异步装入时第一批兵可能已入场。只在挂接时补查一次。
    for(var name:String in w)this.hkGunSpawn(name);
}
function hkStopGuns():Void {
    var w:MovieClip=this.hkGunWorld;
    if(w==undefined)return;
    if(!this.hkQuiet)w.dispatcher.unsubscribe("UnitSpawn",this.hkGunSpawn,this);
    this.hkGunWorld=undefined;
    for(var i:Number=0;i<this.hkGunners.length;i++){
        var u:MovieClip=w[this.hkGunners[i]];
        if(u!=undefined && u.dispatcher!=undefined && u.dispatcher.unsubscribe("processShot",this.hkGunShot,this)){
            this.hkRestoreGun(u.man.子弹属性);
            this.hkRestoreGun(u.man.子弹属性2);
        }
    }
    this.hkGunners=undefined;
}
function hkInit():Boolean {
    var api:Object=_global.org.flashNight.arki;
    this.hkManager=api.scene.StageManager.getInstance();
    this.hkFactory=api.bullet.Factory.BulletFactory;
    this.hkQueue=api.bullet.BulletComponent.Queue.BulletQueueProcessor;
    if(this.hkManager==undefined || typeof this.hkFactory.createSettlementBullet!="function" ||
       typeof this.hkQueue.injectHit!="function" || !(this.hkRoom>0))return false;
    var EventClass:Function=_global.org.flashNight.neur.Event.EventDispatcher;
    this.dispatcher=new EventClass();
    this.hkReady=true;
    if(this.hkAirOrder=="attack" && this.hkRoom>=2 && this.hkRoom<=4)this.hkMonitorGuns();
    // 1 巡航，2 起空袭，3 观察，4 起双线。5 和室内图不挂本实例。
    this.hkShowTank=this.hkTankOrder=="watch" || this.hkTankOrder=="attack";
    this.hkRevealAt=this.hkRoom==6?65:22;
    if(this.hkRoom==6)this.hkOpenGate();
    if(this.hkRoom==1)this.hkSchedule=[480,900,1320,1740,2160];
    if(this.hkRoom==2)this.hkSchedule=[246,720,1150,1580,2010];
    if(this.hkRoom==3 || this.hkRoom==4)this.hkSchedule=[210,570,975,1425,1875];
    return true;
}
// 战机和双发锁定场内机械。连续束有独立预警，只在出光后缓慢修正目标。
function hkBegin(kind:Number):Void {
    var w:MovieClip=this._parent;
    var zoom:Number=w._xscale*.01;
    var left:Number=-w._x/zoom, width:Number=Stage.width/zoom;
    var cx:Number=left+width*.5;
    var aim:Number=cx, z:Number=(_root.Ymin+_root.Ymax)*.5;
    var best:Number=width*.46;
    if(kind!=0)for(var key:String in w){
        var unit:MovieClip=w[key];
        if(typeof unit!="movieclip" || !(unit.hp>0) || unit.element || unit.dispatcher==null ||
           !hkMachine(unit) || isNaN(unit.Z轴坐标))continue;
        var score:Number=Math.abs(unit._x-cx);
        if(score>width*.47)continue;
        // 同在视野内时优先选择重型信号，避免被从镜头边缘闪过的摩托引开。
        if(unit.vBoss)score-=width*.32;
        if(score<best){best=score;aim=unit._x;z=unit.Z轴坐标;}
    }
    this.hkKind=kind;this.hkFrame=0;this.hkContacts={};this.hkEvents++;
    this.hkEntry=left;this.hkWidth=width;this.hkTop=-w._y/zoom;
    this.hkSign=Math.abs(aim-cx)>width*.08?(aim>cx?1:-1):(this.hkEvents%2==1?1:-1);
    this.hkAir=kind<=1 || kind==3;
    if(this.hkAir){
        if(this.hkShadow==undefined)this.hkBuildShadow();
        this.hkShadow._xscale=this.hkSign*100;
    }
    this.hkAimX=aim;this.hkAimZ=Math.max(_root.Ymin+34,Math.min(_root.Ymax-36,z));
    this.hkShots=[];this.hkPairGuard=undefined;
    if(!this.hkAir){
        this.hkPrepareTank(kind);
        return;
    }
    this.hkPrepareAir(kind);
    _root.播放音效("dz_flyby.wav");
}
function hkPose():Void {
    var k:Number=this.hkFrame;
    var kind:Number=this.hkKind;
    if(this.hkAir){this.hkOverflight(k,kind);return;}
    this.hkTankPose(k,kind);
}
function hkEndAction():Void {
    if(this.hkShellL!=undefined)this.hkShellL._visible=this.hkShellR._visible=false;
    this.hkKind=-1;this.hkFx.clear();this.hkRays.clear();
    this.hkAirEnd();if(!this.hkAir)this.hkPark();
    this.hkCut=undefined;this.hkPairGuard=undefined;this.hkShots=[];
}
// 终战用出生源的总配额和场上数区分“尚有延迟增援”和“只剩零血退场”。
// 仅当三辆车都已入场且最后一辆失去生命时才允许提前开始破门镜头。
function hkFinalEmpty(m:Object,w:MovieClip):Boolean {
    var alive:Number=w.地图.僵尸型敌人场上实际人数;
    if(!(alive>0) || m.spawner.getEnemyCount()>alive)return false;
    var hero:MovieClip=w[_root.控制目标];
    var seen:MovieClip=this.hkSurvivor;
    if(this.hkLive(seen,w) && seen!==hero && seen.是否为敌人===true && seen.宠物属性==null)return false;
    for(var key:String in w){
        var u:MovieClip=w[key];
        if(this.hkLive(u,w) && u!==hero && u.是否为敌人===true && u.宠物属性==null){
            this.hkSurvivor=u;return false;
        }
    }
    return true;
}
// 首帧撤销攻击许可。留住已经在镜头内的投影，消退期间不再调用战斗分支。
function hkStandDown():Void {
    if(this.hkQuiet)return;
    var w:MovieClip=this._parent;
    // 调试清场和有存活余兵的出口仍可能完成最后一梭。只停止登记增援，原有单位切图时再解绑。
    if(this.hkGunWorld!=undefined)this.hkGunWorld.dispatcher.unsubscribe("UnitSpawn",this.hkGunSpawn,this);
    this.hkQuiet=true;this.hkOutro=0;this.hkSurvivor=undefined;
    this.hkHoldEnd=this.hkClock;delete w.__hkHoldUntil;
    this.hkGlide=this.hkAir && this.hkKind>=0 && this.hkFrame<this.hkEnd;
    this.hkLastKind=this.hkKind;
    this.hkLastLight=this.beamWeight;
    // 余光只保留世界落点和相位，随相机重投影。禁止保留攻击目标与过载落弹。
    var b:Object=this.hkCut;
    if(b!=undefined && this.hkFrame>=b.at && this.hkFrame<b.at+b.span){
        this.hkEcho={x:b.x,z:b.z,age:this.hkFrame-b.at,span:b.span,l:{side:-1},r:{side:1},overload:false};
    }
    this.hkKind=-1;this.hkShots=[];this.hkContacts=undefined;
    this.hkCut=undefined;this.hkPairGuard=undefined;
    this.hkPark();
}
function hkRest():Void {
    var n:Number=++this.hkOutro;
    if(n==1 && this.hkEcho!=undefined && !this.hkManager.isFailed)_root.播放音效("dz_trip.wav");
    if(n<=8){
        var f:Number=1-n/8;
        this.hkRays._alpha=this.hkFx._alpha=this.hkShellL._alpha=this.hkShellR._alpha=100*f;
        this.beamWeight=this.hkLastLight*f;
        if(n==8){
            this.hkEcho=undefined;
            this.hkShellL._visible=this.hkShellR._visible=false;
            this.hkRays.clear();this.hkFx.clear();this.searchBeam._visible=false;
        }
    }
    if(this.hkGlide){
        // 沿原航向飞完整段，尾端四分之一自然淡出。停火后不重新点亮搜索灯。
        this.hkFlyShadow(++this.hkFrame,this.hkLastKind);
        if(this.hkFrame>=this.hkEnd){
            this.hkGlide=false;this.hkAirEnd();
        }
    }
    if(this.hkRoom==6 && this.hkGateAge<78)this.hkBreach();
    // 离场等待期间只留静态车体，卷屏仍可经 onCameraSettled 重投影。
    if(n>=10 && !this.hkGlide && (this.hkRoom!=6 || this.hkGateAge>=78))this.hkSettled=true;
}
function hkPlay():Void {
    var k:Number=++this.hkFrame;
    var g:MovieClip=this.hkFx;g.clear();
    this.hkPose();
    if(!this.hkAir)this.hkTankAction(g,k);
    else if(this.hkKind>0)this.hkAirAction(g,k);
    if(k>=this.hkEnd)this.hkEndAction();
}
function hkNext(index:Number):Number {
    if(this.hkAirOrder!="attack")return 0;
    if(this.hkTankOrder!="attack")return index%2==0?1:3;
    var kind:Number=index==0?1:index==1?2:index==2?3:index==3?2:4;
    if(kind==4 && this.hkWaveStart>0 && this.hkClock-this.hkWaveStart<1080)kind=1+(index%3);
    return kind;
}
function hkDispose():Void {
    this.hkStopGuns();
    this.hkReleaseFocus();
    this.hkReleaseGate();
    this.hkReleaseSky();
}
hkKind=-1;hkQuiet=false;hkSettled=false;hkGateAge=0;hkDoorAge=0;
onUnload=function():Void {this.hkDispose();};
onEnterFrame=function():Void {
    var w:MovieClip=this._parent;
    if(w!==_root.gameworld || w.stageInstance0!==this){
        if(this.hkGunWorld!=undefined || this.hkOwner!=undefined || this.hkFocus!=undefined || this.hkGateOwner!=undefined)this.hkDispose();
        return;
    }
    if(!this.hkReady && !this.hkInit())return;
    var m:Object=this.hkManager;
    if(m.isFailed){
        if(!this.hkQuiet)this.hkStandDown();
        this.hkReleaseFocus();
        this.hkGateAge=78;
    }else if(!this.hkQuiet && (m.isCleared || m.isFinished || w.关卡结束===true)){
        this.hkStandDown();
    }
    if(this.hkSettled)return;
    if(_root.暂停===true || _root.场景转换中===true ||
       !this.hkQuiet && (!m.isActive || w.__stageIntroExecutionHeld===true ||
       w.__combatAdmitted===false || !(w[_root.控制目标].hp>0) ||
       _global.org.flashNight.arki.dialogue.NativeDialogueService.hasActiveSession())){
        if(this.hkHoldEnd>this.hkClock){
            w.__hkHoldUntil=_root.帧计时器.当前帧数+(this.hkHoldEnd-this.hkClock);
        }
        return;
    }
    var stamp:Number=_root.帧计时器.当前帧数;
    if(isNaN(stamp) || this.hkStamp==stamp)return;
    this.hkStamp=stamp;
    if(!this.hkArtReady && this.hkShowTank && this.hkClock>=this.hkRevealAt &&
       (!this.hkQuiet || this.hkRoom==6 && this.hkGateAge<18))this.hkArt();
    if(this.hkArtReady)this.hkProjectSky(false);
    if(this.hkQuiet){this.hkRest();return;}
    if(this.hkRoom==6){
        if(this.hkDoorAge<62)this.hkCloseGate();
        if(this.hkFinalEmpty(m,w)){this.hkStandDown();this.hkRest();return;}
    }
    if(this.hkKind<0 && !(m.spawner.getEnemyCount()>0))return;
    // 只在游戏时钟上播一次。天空重建和相机重投影都不能重复发声。
    if(this.hkArtReady && !this.hkHeardTracks){
        this.hkHeardTracks=true;
        _root.播放音效("dz_tracks.wav");
    }
    var t:Number=++this.hkClock;
    var wave:Number=m.spawner.currentWave;
    if(!isNaN(wave) && wave>=0 && wave!=this.hkWave){
        if(this.hkWave>=0)this.hkWaveStart=t;
        this.hkWave=wave;
    }
    if(this.hkKind<0){
        if(t==42)this.hkBegin(0);
        else{
            var index:Number=this.hkStep;
            var due:Number=index<5?this.hkSchedule[index]:this.hkSchedule[4]+420*(index-4);
            if(t>=due-44){
                this.hkBegin(this.hkNext(index));this.hkStep++;
            }
        }
    }
    if(this.hkKind>=0)this.hkPlay();
};
