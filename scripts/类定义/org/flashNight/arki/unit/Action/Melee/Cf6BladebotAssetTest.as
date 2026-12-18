import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.ui.ModifierPanelService;
import org.flashNight.arki.unit.UnitComponent.Initializer.DisplayNameInitializer;
import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.unit.UnitComponent.Status.ImpactStateHandler;
import org.flashNight.arki.unit.Action.Melee.Cf6RobotCombatTest;

/** Actual published vector timelines; isolated fixtures replace game state and damage. */
class org.flashNight.arki.unit.Action.Melee.Cf6BladebotAssetTest {
    private static var library:MovieClip,driver:MovieClip,loader:MovieClipLoader,listener:Object;
    private static var passed:Number,failed:Number,ticks:Number,fxCount:Number;
    private static var ready:Boolean,finished:Boolean;
    private static var cases:Array,probes:Array,images:Object,combos:Array,variants:Array;
    private static var link:String="敌人-CF6大刀机器人";

    private static function check(ok:Boolean,label:String):Void {
        if(ok) passed++; else {failed++;trace("[TEST_FAIL] Cf6BladebotAssetTest: "+label);}
    }
    private static function record():Object {
        return {shots:0,deathBursts:0,front:0,back:0,moves:0,done:0,deathChecks:0,removed:false,
            physics:0,powerOk:true,areaOk:true,contractOk:true};
    }
    public static function runAllTests():Void {
        passed=failed=ticks=fxCount=0;ready=finished=false;cases=[];probes=[];images={};combos=[];variants=[];
        Cf6RobotCombatTest.reset("bladebot");
        library=_root.createEmptyMovieClip("__bladebotLibrary",_root.getNextHighestDepth());
        driver=_root.createEmptyMovieClip("__bladebotTestDriver",_root.getNextHighestDepth());
        library._visible=false;_root.gameworld=library;_root.暂停=false;
        _root.控制目标="__no_player";_root.控制目标全自动=false;_root.是否阴影=true;
        _root.播放音效=function():Void {};_root.发布消息=function():Void {};
        _root.add2map=function():Void {};_root.add2map2=function():Void {};
        _root.效果=function(name:String):Void {Cf6BladebotAssetTest.fxCount++;};
        _root.初始化思考标签=function(mc:MovieClip):Void {mc._name="思考标签";mc.stop();mc._visible=false;};
        _root.子弹区域shoot传递=function(data:Object):Void {Cf6BladebotAssetTest.capture(data);};
        _root.初始化敌人模板=function():Void {
            this.hp=this.hp满血值=1000;this.mp=0;this.空手攻击力=100;this.等级=30;
            this.状态="空手站立";this.攻击模式="空手";this.方向="右";this.攻击目标="无";
            this.Z轴坐标=this._y=200;this._x=200;this.myxscale=100;this.是否为敌人=true;
            this.倒地=this.浮空=this.硬直中=this.刚体=this.免疫击退=false;
            this.unitAI={data:{xrange:100,zrange:10,xdistance:50}};
            this.swapDepths=function():Void {};this.行走=function():Void {};
            this.移动=function(dir:String,speed:Number):Void {
                this._x+=dir=="右"?speed:dir=="左"?-speed:0;this.fixtureRecord.moves++;
            };
            this.方向改变=function(dir:String):Void {this.方向=dir;this._xscale=dir=="左"?-100:100;};
            this.状态改变=function(state:String):Void {
                if(this.状态==state) return;this.状态=state;this.gotoAndStop(state);
            };
            this.动画完毕=function():Void {
                this.fixtureRecord.done++;this.倒地=false;this.攻击目标="无";
                this.状态改变(this.hp>0?"空手站立":"血腥死");
            };
            this.击飞浮空=function():Void {this.fixtureRecord.physics++;this.浮空=true;};
            this.击飞倒地=function():Void {this.倒地=true;this._y=this.Z轴坐标;};
            this.死亡检测=function():Void {
                this.fixtureRecord.deathChecks++;
                if(this.hp<=0){this.fixtureRecord.removed=true;this.removeMovieClip();}
            };
            this.stop();
        };
        listener={onLoadInit:function(mc:MovieClip):Void {Cf6BladebotAssetTest.loaded(mc);},
            onLoadError:function(mc:MovieClip,error:String):Void {Cf6BladebotAssetTest.check(false,"load "+error);Cf6BladebotAssetTest.finish();}};
        loader=new MovieClipLoader();loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/new/Codex大刀机器人素材.swf",library),"load published SWF");
        driver.onEnterFrame=function():Void {Cf6BladebotAssetTest.tick();};
    }
    private static function loaded(mc:MovieClip):Void {
        mc.stop();
        var states:Array=["空手站立","空手行走","空手跑","空手跳","近战","空手攻击","激光束","拾取","躲闪","旋刃冲刺","被击","击倒","倒地","被投","血腥死","消失"];
        for(var side:Number=0;side<2;side++)for(var s:Number=0;s<states.length;s++) {
            var p:MovieClip=library.attachMovie(link,"bladebotProbe"+probes.length,library.getNextHighestDepth(),{fixtureRecord:record(),bladebotPhase:states[s]=="激光束"?3:1});
            check(p!=null,"attach state "+states[s]);
            probes.push({actor:p,state:states[s],side:side,bodySeen:false});
        }
        var moves:Array=["cleave","sweep","hit0","hit1","down","knockdown","death","interrupt","dead","interruptSweep","deadSweep","beam","interruptBeam","deadBeam","dash"];
        for(var j:Number=0;j<2;j++)for(var m:Number=0;m<moves.length;m++) {
            var rec:Object=record();
            var u:MovieClip=library.attachMovie(link,"bladebotCase"+cases.length,library.getNextHighestDepth(),{fixtureRecord:rec,bladebotPhase:moves[m].toLowerCase().indexOf("beam")>=0?3:1});
            check(u!=null,"attach "+moves[m]+" "+j);
            cases.push({actor:u,move:moves[m],side:j,record:rec});
        }
        for(var ci:Number=0;ci<3;ci++){
            var rec:Object=record();rec.comboShots=0;rec.impacts=0;rec.laserHits=0;
            var u:MovieClip=library.attachMovie(link,"comboActor"+ci,library.getNextHighestDepth(),{fixtureRecord:rec,bladebotPhase:3});
            combos.push({actor:u,record:rec,side:ci==1?1:0,immune:ci==2});
        }
        for(var phase:Number=1;phase<=5;phase++) {
            var init:Object={fixtureRecord:record(),单位编号:phase==5?482:465,bladebotPhase:phase==5?1:phase};
            init.fixtureRecord.edges=0;
            variants[phase]=library.attachMovie(link,"variant"+phase,library.getNextHighestDepth(),init);
        }
        ready=true;ticks=0;
    }
    private static function capture(data:Object):Void {
        var u:MovieClip=library[data.发射者],rec:Object=u.fixtureRecord;
        if(rec==undefined)return;
        if(data.cf6DeathBurst===true){
            rec.deathBursts++;check(rec.deathBursts==1,"one death burst "+u._name);
            check(u.man._currentframe==32,"death burst covers the first broken-body atlas frame "+u._name);
            if(rec.deathBursts==1)Cf6RobotCombatTest.captureDeath(data,u);return;
        }
        if(data.区域定位area._name.indexOf("bladeEdge")==0) {
            rec.edges++;
            var heavyEdge:Boolean=data.bladebotAction=="cleave";
            var spinEdge:Boolean=data.bladebotAction=="sweep";
            check(u.bladebotAttackOwner.powered && u.man._currentframe==(heavyEdge?23:spinEdge?76:50),
                "powered terminal edge "+u._name+" "+u.man._currentframe);
            check(data.伤害类型=="魔法" && data.魔法伤害属性==(heavyEdge?"波":"冲") &&
                Math.abs(data.子弹威力-(heavyEdge?55:40))<0.01 && data.Z轴攻击范围==30 &&
                Math.abs(data.区域定位area._width-(heavyEdge?60:spinEdge?48:40))<0.2,"outer edge geometry and damage");
            return;
        }
        rec.shots++;
        var heavy:Boolean=u.bladebotAttackOwner.action=="cleave",beam:Boolean=u.bladebotAttackOwner.action=="beam",dash:Boolean=u.bladebotAttackOwner.action=="dash";
        rec.powerOk=rec.powerOk && Math.abs(data.子弹威力-(heavy?240:dash?85:100))<0.01;
        rec.contractOk=rec.contractOk && data.子弹种类=="近战子弹" && data.子弹速度==0
            && data.霰弹值==1 && data.Z轴攻击范围==30 && data.shootZ==u.Z轴坐标
            && data.击倒率==(heavy?3:10) && data.百分比伤害==undefined && data.血量上限击溃==undefined
            && data.水平击退速度==(heavy?29:beam?2:dash?(u.man._currentframe>=49?26:4):3) && data.垂直击退速度==(heavy || beam || dash?0:2)
            && data.伤害类型==(beam?"魔法":"破击") && data.魔法伤害属性==(beam?"波":"立场");
        var bounds:Object=data.区域定位area.getBounds(library);
        if(beam){
            var transform:Matrix=u.man.攻击点.transform.matrix;
            var length:Number=25*Math.sqrt(transform.a*transform.a+transform.b*transform.b);
            var thickness:Number=25*Math.sqrt(transform.c*transform.c+transform.d*transform.d);
            rec.areaOk=rec.areaOk && Math.abs(length-619.05)<0.3 && Math.abs(thickness-32)<0.3;
            trace("[BLADEBOT_BEAM_GEOMETRY] unit="+u._name+" angle="+u.bladebotAttackOwner.beamAngle
                +" length="+length+" thickness="+thickness+" bounds="+bounds.xMin+","+bounds.yMin+","+bounds.xMax+","+bounds.yMax);
        }else if(heavy){
            rec.areaOk=rec.areaOk && bounds.xMax-bounds.xMin>210 && bounds.xMax-bounds.xMin<240
                && Math.abs(bounds.yMax-bounds.yMin-180)<0.3;
        }else if(dash){
            rec.areaOk=rec.areaOk && Math.abs(bounds.xMax-bounds.xMin-300)<0.3
                && Math.abs(bounds.yMax-bounds.yMin-240)<0.3;
        }else{
            rec.areaOk=rec.areaOk && Math.abs(bounds.xMax-bounds.xMin-320)<0.3
                && Math.abs(bounds.yMax-bounds.yMin-250)<0.3;
        }
        var dx:Number=(data.shootX-u._x)*(u.方向=="右"?1:-1);
        if(dx>0)rec.front++;else if(dx<0)rec.back++;
        if(beam && u._name=="bladebotCase11" && !images["beam-right"])render(u,"beam-right");
        if(beam && u._name=="bladebotCase26" && !images["beam-left"])render(u,"beam-left");
        var before:Number=rec.shots;u.bladebotStrike(u.man,u.man.攻击点,heavy?2.4:dash?0.85:1);
        check(rec.shots==before,"contact duplicate cannot replay damage");
        if(rec.simulateHit && !beam && data.击中时触发函数!=undefined)data.击中时触发函数();
        if(u._name.indexOf("comboActor")==0){
            var target:MovieClip=library[u.攻击目标];
            if(data.区域定位area.hitTest(target.area)){
                var bullet:MovieClip=library.createEmptyMovieClip("impactBullet"+ticks,library.getNextHighestDepth());
                for(var key:String in data)bullet[key]=data[key];
                bullet.破坏力=data.子弹威力;
                var result:DamageResult=DamageResult.getIMPACT();
                UniversalDamageHandle.getInstance().handleBulletDamage(bullet,u,target,null,result);
                bullet.hitTarget=target;
                if(bullet.击中时触发函数!=undefined)bullet.击中时触发函数();
                target.hp-=target.损伤值;
                ImpactStateHandler.handleImpactState(target,bullet,result,u.方向,true);
                if(heavy)rec.impacts++;if(beam)rec.laserHits++;
                trace("[BLADEBOT_COMBO_CONTACT] actor="+u._name+" action="+u.bladebotAttackOwner.action+" dx="+Math.abs(target._x-u._x)+" speed="+target.speed+" decel="+target.减速度+" callback="+typeof target.onEnterFrame+" immune="+target.免疫击退);
                bullet.removeMovieClip();
            }
            if(beam)rec.comboShots++;
        }
    }
    private static function pixelHex(value:Number):String {
        var digits:String="0123456789abcdef",text:String="";
        for(var shift:Number=28;shift>=0;shift-=4)text+=digits.charAt((value>>>shift)&15);
        return text;
    }
    private static function render(u:MovieClip,key:String):Void {
        if(u==null)return;
        var info:Boolean=u.人物文字信息._visible;u.人物文字信息._visible=false;
        var wide:Boolean=key.indexOf("beam-")==0;
        var spread:Boolean=key.indexOf("snake-")==0 || key.indexOf("edge-")==0;
        var imageWidth:Number=wide?1300:spread?1120:640;
        var bd:BitmapData=new BitmapData(imageWidth,430,true,0xffe8e6e2);
        var matrix:Matrix=u.transform.matrix;
        var scale:Number=key=="airborne-shadow"?0.65:spread?1.08:1.4;
        matrix.a*=scale;matrix.b*=scale;matrix.c*=scale;matrix.d*=scale;matrix.tx=wide?(u.方向=="左"?1050:250):imageWidth/2;matrix.ty=350;
        bd.draw(u,matrix);u.人物文字信息._visible=info;
        var visible:Number=0,edge:Number=0;
        for(var y:Number=0;y<430;y+=3)for(var x:Number=0;x<imageWidth;x+=3)if(bd.getPixel(x,y)!=0xe8e6e2)visible++;
        check(visible>200,"native pixels "+key+" "+visible);images[key]=true;
        if(_root.bladebotCapture===true) {
            trace("[BLADEBOT_IMAGE_BEGIN] "+key+" "+imageWidth+" 430");
            var chunk:String="";
            for(var row:Number=0;row<430;row++) {
                var parts:Array=[],last:Number=bd.getPixel32(0,row),count:Number=1;
                for(var col:Number=1;col<imageWidth;col++) {
                    var value:Number=bd.getPixel32(col,row);
                    if(value==last)count++;else{parts.push(pixelHex(last)+":"+count);last=value;count=1;}
                }
                parts.push(pixelHex(last)+":"+count);
                var encoded:String=row+"="+parts.join(",")+";";
                if(chunk.length>0 && chunk.length+encoded.length>8192){trace("[BLADEBOT_IMAGE_DATA] "+key+" "+chunk);chunk="";}
                chunk+=encoded;
            }
            if(chunk.length>0)trace("[BLADEBOT_IMAGE_DATA] "+key+" "+chunk);
            trace("[BLADEBOT_IMAGE_END] "+key);
        }
        bd.dispose();
    }
    private static function shadowCheck(u:MovieClip,label:String):Void {
        check(u.bladebotShadow!=null && u.bladebotShadow._visible,"shadow "+label);
        check(library.shadow==undefined && u.shadow==undefined,"shadow registration private "+label);
        var p:Object={x:0,y:0};u.bladebotShadow.localToGlobal(p);library.globalToLocal(p);
        check(Math.abs(p.y-u.Z轴坐标)<0.2,"shadow grounded "+label);
    }
    private static function decisions():Void {
        var u:MovieClip=probes[0].actor;
        var savedCast:Object=library.__bladeCast;
        delete library.__bladeCast;
        u.bladebotPhase=3;
        check(u.命中率==30,"mechanical aim is applied at initialization");
        u.bladebotClock=100;u.bladebotReadyAt=0;u.bladebotNextSweep=0;u.bladebotNextDash=0;u.bladebotNextBeam=0;
        check(u.bladebotChooseAttack(180,0,0)=="sweep","close sweep");
        u.bladebotNextSweep=101;
        check(u.bladebotChooseAttack(230,0,0)=="cleave","approaching heavy cleave");
        u.bladebotNextSweep=0;
        check(u.bladebotChooseAttack(180,0,110)=="sweep","overhead sweep can catch a reachable airborne target");
        check(u.bladebotChooseAttack(246,0,0)=="none","gap outside melee and before beam");
        check(u.bladebotChooseAttack(340,0,0)=="dash","mid-range selects diagonal blade dash");
        u.bladebotNextDash=101;
        check(u.bladebotChooseAttack(340,0,0)=="beam","dash cooldown falls back to beam");
        u.bladebotNextDash=0;
        check(u.bladebotChooseAttack(400,0,0)=="beam","beam covers displaced target");
        for(var phase:Number=1;phase<=5;phase++){
            u.bladebotPhase=phase;
            check(u.bladebotChooseAttack(400,0,0)==(phase==3 || phase==5?"beam":"none"),"beam eligibility "+phase);
        }
        u.bladebotPhase=3;
        check(u.bladebotChooseAttack(601,0,0)=="none","beam finite end");
        u.bladebotNextBeam=101;
        check(u.bladebotChooseAttack(340,0,0)=="dash","beam cooldown still allows blade dash");
        check(u.bladebotChooseAttack(400,0,0)=="none","beam cooldown respected beyond blade dash range");
        u.bladebotNextBeam=0;
        check(u.bladebotChooseAttack(100,31,0)=="none","lane mismatch");
        check(u.bladebotChooseAttack(100,0,151)=="none","high target rejected");
        check(u.bladebotChooseAttack(Number("bad"),0,0)=="none","invalid coordinate rejected");
        u.bladebotReadyAt=101;check(u.bladebotChooseAttack(100,0,0)=="none","recovery");u.bladebotReadyAt=0;
        u.bladebotNextSweep=101;check(u.bladebotChooseAttack(100,0,0)=="cleave","sweep cooldown");u.bladebotNextSweep=0;
        var target:MovieClip=library.createEmptyMovieClip("bladebotDecisionTarget",library.getNextHighestDepth());
        target.hp=1000;target._x=430;target.Z轴坐标=target._y=200;
        target.createEmptyMovieClip("area",1);
        var change:Function=u.状态改变;
        u.状态改变=function(state:String):Void {this.requestedState=state;this.状态=state;};
        u.攻击目标=target._name;u.bladebotTargetName=target._name;
        var flags:Array=["暂停","manual","硬直中","倒地","浮空","dead","badTarget"];
        for(var i:Number=0;i<flags.length;i++) {
            u.状态="空手站立";u.requestedState="none";u.bladebotClock=99;
            var flag:String=flags[i];
            if(flag=="暂停")_root.暂停=true;else if(flag=="manual")_root.控制目标=u._name;
            else if(flag=="dead")u.hp=0;else if(flag=="badTarget")target.hp=0;else u[flag]=true;
            u.bladebotTick();
            check(u.requestedState==(flag=="dead"?"血腥死":"none"),"AI guard "+flag);
            _root.暂停=false;_root.控制目标="__no_player";u.hp=target.hp=1000;u.硬直中=u.倒地=u.浮空=false;
        }
        u.状态="空手站立";u.requestedState="none";u.bladebotClock=99;
        target.Z轴坐标=target._y=240;u.bladebotTick();
        check(u.requestedState=="none" && u.下行===true,"align before attack");
        target.Z轴坐标=target._y=200;u.bladebotClock=99;u.bladebotTick();
        check(u.requestedState=="空手攻击","private AI selects cleave");
        check(u.unitAI.data.xrange==0 && u.unitAI.data.zrange==30,"shared AI distance cache updated");
        target._x=u._x+180;target.浮空高度=120;
        u.状态="空手站立";u.requestedState="none";u.bladebotClock=99;u.bladebotTick();
        check(u.requestedState=="近战","authored airborne offset selects overhead sweep");
        target.浮空高度=270;
        u.状态="空手站立";u.requestedState="none";u.bladebotClock=99;u.bladebotTick();
        check(u.requestedState=="none","authored high airborne offset does not waste an attack");
        target.浮空高度=Number("bad");u.bladebotNextSweep=101;
        u.状态="空手站立";u.requestedState="none";u.bladebotClock=99;u.bladebotTick();
        check(u.requestedState=="空手攻击","invalid optional airborne offset preserves ground height");
        u.bladebotNextSweep=0;target.浮空高度=0;target._x=400;
        u.状态="空手攻击";u.bladebotBeginAttack(u.man,"cleave");
        var first:Object=u.man.bladebotToken;u.bladebotBeginAttack(u.man,"cleave");
        var current:Object=u.man.bladebotToken;u.man.bladebotToken=first;
        check(!u.bladebotCanAct(u.man),"stale action token rejected");u.man.bladebotToken=current;
        check(u.bladebotCanAct(u.man),"current action token accepted");
        var savedMove:Function=u.移动, savedZ:Number=u.Z轴坐标;
        u.fixtureDepthMoves=0;
        u.移动=function(direction:String,speed:Number):Void {
            if(direction=="上" || direction=="下")this.fixtureDepthMoves++;
            // Simulate an impassable map cell: the official movement exit refuses both axes.
        };
        target._x=u._x+200;target.Z轴坐标=savedZ+20;
        u.bladebotAdvance(u.man,14);u.bladebotDashAdvance(u.man,14);
        check(u.Z轴坐标==savedZ && u._y==savedZ && u.fixtureDepthMoves==2,"blocked movement prevents cleave and dash from writing depth directly");
        u.移动=savedMove;target.Z轴坐标=target._y=savedZ;
        _root.暂停=true;check(!u.bladebotCanAct(u.man),"paused action cannot strike or advance");_root.暂停=false;
        u.bladebotCancelAttack();check(!u.bladebotCanAct(u.man),"cancelled action cannot strike");
        u.刚体=u.免疫击退=true;u.bladebotBeginAttack(u.man,"cleave");u.bladebotAttackOwner.ownsRigid=true;
        u.bladebotCancelAttack();check(u.刚体===true && u.免疫击退===true,"external rigidity and displacement immunity preserved");u.刚体=u.免疫击退=false;
        target.__bladebotComboIdentity={};u.bladebotClock=100;u.bladebotReadyAt=u.bladebotNextBeam=0;
        var identity:Object=target.__bladebotComboIdentity;
        u.bladebotCombo={target:target._name,identity:identity,expires:145};
        check(u.bladebotComboReady(target,350,0,0),"live captured target can chain");
        check(!u.bladebotComboReady(target,249,0,0),"combo cannot force close target into range");
        check(!u.bladebotComboReady(target,350,31,0),"combo respects lane");
        u.bladebotNextBeam=101;check(!u.bladebotComboReady(target,350,0,0),"combo respects beam cooldown");u.bladebotNextBeam=0;
        target.__bladebotComboIdentity={};check(!u.bladebotComboReady(target,350,0,0) && u.bladebotCombo==null,"same-name replacement invalidates combo");
        u.bladebotCombo={target:target._name,identity:target.__bladebotComboIdentity,expires:99};
        check(!u.bladebotComboReady(target,350,0,0) && u.bladebotCombo==null,"expired combo cannot fire");
        u.状态改变=change;u.状态="空手站立";u.攻击目标="无";u.左行=u.右行=u.上行=u.下行=false;target.removeMovieClip();
        _root.是否阴影=false;u.bladebotShadow.updateBladebotShadow();check(!u.bladebotShadow._visible,"shadow option off");
        _root.是否阴影=true;u.bladebotShadow.updateBladebotShadow();check(u.bladebotShadow._visible,"shadow option on");
        u._y=160;u._rotation=25;u._xscale=-160;u._yscale=160;
        u.bladebotShadow.updateBladebotShadow();shadowCheck(u,"lifted rotated mirrored");render(u,"airborne-shadow");
        u._y=200;u._rotation=0;u._xscale=u._yscale=100;u.bladebotShadow.updateBladebotShadow();
        u.bladebotPhase=1;
        library.__bladeCast=savedCast;
    }

    private static function comboTick():Void {
        if(ticks==3)for(var i:Number=0;i<combos.length;i++){
            var c:Object=combos[i],u:MovieClip=c.actor;
            u.方向改变(c.side==0?"右":"左");u.bladebotNextSweep=u.bladebotNextDash=10000;
            var target:MovieClip=library.createEmptyMovieClip("comboTarget"+i,library.getNextHighestDepth());
            target._x=u._x+(c.side==0?185:-185);target._y=target.Z轴坐标=u.Z轴坐标;
            target.hp=10000;target.防御力=300;target.等级=30;target.韧性系数=100;target.躲闪率=50;
            target.魔法抗性={波:0};target.刚体=true;target.免疫击退=c.immune;
            target.硬直中=target.浮空=target.倒地=false;target.remainingImpactForce=0;
            target.移动钝感硬直=function():Void {};
            target.移动=function(direction:String,speed:Number):Void {this._x+=direction=="右"?speed:-speed;};
            target.状态改变=function():Void {};
            target.被击移动=_root.敌人函数.被击移动;
            check(typeof target.被击移动=="function","production knockback function bound "+i);
            var area:MovieClip=target.createEmptyMovieClip("area",1);
            area.beginFill(0xff0000,0);area.moveTo(-25,-180);area.lineTo(25,-180);area.lineTo(25,0);area.lineTo(-25,0);area.lineTo(-25,-180);area.endFill();
            u.攻击目标=target._name;u.bladebotTargetName=target._name;
            u.动画完毕=function():Void {this.fixtureRecord.done++;this.状态改变("空手站立");};
            u.状态改变("空手攻击");c.target=target;
        }
        if(ticks==98)for(i=0;i<combos.length;i++){
            c=combos[i];u=c.actor;var dx:Number=Math.abs(c.target._x-u._x);
            trace("[BLADEBOT_COMBO_RESULT] case="+i+" x="+u._x+" targetX="+c.target._x+" dx="+dx+" impacts="+c.record.impacts+" beams="+c.record.comboShots+" beamHits="+c.record.laserHits+" combo="+u.bladebotComboCount);
            check(c.record.impacts>=1,"actual heavy geometry contacts target "+i);
            if(c.immune){check(dx<250 && c.record.comboShots==0,"immune target not forcibly displaced or laser-chained");}
            else {
                check(dx>=250 && dx<=600,"production knockback enters beam range "+i+" dx="+dx);
                check(u.bladebotComboCount==1 && c.record.comboShots==1 && c.record.laserHits==1,"real knockback then one actual wave contact "+i);
            }
            u.bladebotCancelAttack();u.攻击目标="无";c.target.removeMovieClip();u.removeMovieClip();
        }
    }
    private static function tick():Void {
        if(finished)return;ticks++;
        if(!ready){if(ticks>300){check(false,"load timeout");finish();}return;}
        if(ticks>100){variantTick();return;}
        comboTick();
        if(ticks==3) {
            for(var s:Number=0;s<probes.length;s++) {
                var pr:Object=probes[s];pr.actor.方向改变(pr.side==0?"右":"左");pr.actor.状态改变(pr.state);
            }
            for(var i:Number=0;i<cases.length;i++) {
                var c:Object=cases[i],u:MovieClip=c.actor;u.方向改变(c.side==0?"右":"左");
                var target:MovieClip=library.createEmptyMovieClip("bladebotTarget"+i,library.getNextHighestDepth());
                target.hp=1000;target._x=u._x+(c.side==0?230:-230);target.Z轴坐标=target._y=u.Z轴坐标;
                target.createEmptyMovieClip("area",1);u.攻击目标=target._name;
                if(c.move=="cleave" || c.move=="interrupt" || c.move=="dead")u.状态改变("空手攻击");
                else if(c.move=="sweep" || c.move=="interruptSweep" || c.move=="deadSweep")u.状态改变("近战");
                else if(c.move=="beam" || c.move=="interruptBeam" || c.move=="deadBeam")u.状态改变("激光束");
                else if(c.move=="dash")u.状态改变("旋刃冲刺");
                else if(c.move.substr(0,3)=="hit"){u.状态改变("被击");u.man.gotoAndPlay("a"+c.move.substr(3));}
                else if(c.move=="down")u.状态改变("倒地");else if(c.move=="knockdown")u.状态改变("击倒");
                else if(c.move=="death"){u.hp=0;u.状态改变("血腥死");}
            }
        }
        if(ticks==5) {
            for(var k:Number=0;k<probes.length;k++) {
                var p:Object=probes[k];
                if(p.state=="消失") {check(p.actor.man==null && p.actor.bladebotShadow==null,"disappeared body and shadow");continue;}
                check(p.actor.man._width>0,"state has native body "+p.state);shadowCheck(p.actor,p.state+" "+p.side);
            }
            var standing:MovieClip=probes[0].actor;standing.man.gotoAndStop(1);render(standing,"stand");
            var dying:MovieClip=cases[6].actor;var df:Number=dying.man._currentframe;dying.man.gotoAndStop(1);
            var a:Object=standing.man.getBounds(library),b:Object=dying.man.getBounds(library);
            check(Math.abs((a.yMax-a.yMin)-(b.yMax-b.yMin))<0.25,"death initial body height");
            check(Math.abs(a.yMax-b.yMax)<0.25,"death initial ground");
            check(Math.abs(a.xMin-b.xMin)<0.25 && Math.abs(a.xMax-b.xMax)<0.25,"death initial horizontal placement");
            trace("[BLADEBOT_DEATH_SCALE] standing="+(a.yMax-a.yMin)+" death="+(b.yMax-b.yMin)+" groundDelta="+(b.yMax-a.yMax));
            render(dying,"death-start");dying.man.gotoAndStop(df);standing.man.play();decisions();
        }
        if(ticks==9) {
            for(var j:Number=0;j<cases.length;j++) {
                var q:Object=cases[j];
                if(q.move=="interrupt" || q.move=="interruptSweep" || q.move=="interruptBeam"){q.actor.状态改变("被击");q.actor.man.gotoAndPlay("a0");}
                else if(q.move=="dead" || q.move=="deadSweep" || q.move=="deadBeam")q.actor.hp=0;
                else if(q.move=="knockdown"){q.actor.浮空=false;q.actor.状态改变("倒地");}
            }
        }
        if(ticks==11){
            var beamActor:MovieClip=cases[11].actor;beamActor.硬直中=true;beamActor.fixtureFrozen=beamActor.man._currentframe;
        }
        if(ticks==14){
            beamActor=cases[11].actor;check(beamActor.man._currentframe==beamActor.fixtureFrozen,"beam hitstop freezes actual timeline");beamActor.硬直中=false;
        }
        if(ticks==16 || ticks==42 || ticks==68 || ticks==82) {
            for(var r:Number=0;r<cases.length;r++) {
                var e:Object=cases[r];if(e.move=="cleave" || e.move=="sweep") {
                    var guarded:Boolean=ticks==16 || ((ticks==42 || ticks==68) && e.move=="sweep");
                    check(e.actor.刚体===guarded && e.actor.免疫击退===guarded,"bounded rigidity "+e.move+" "+e.side+" "+ticks);
                }
            }
        }
        if(ticks==23){render(cases[0].actor,"cleave-impact");render(cases[1].actor,"sweep-front");}
        if(ticks==26)render(cases[1].actor,"sweep-back");
        if(ticks==42)render(cases[6].actor,"death-fragments");
        if(ticks==54)render(cases[6].actor,"death-late");
        if(ticks==100) {
            for(var n:Number=0;n<cases.length;n++) {
                var entry:Object=cases[n],rec:Object=entry.record;var attack:Boolean=entry.move=="cleave" || entry.move=="sweep" || entry.move=="beam" || entry.move=="dash";
                var expected:Number=entry.move=="cleave"?2:entry.move=="sweep"?20:entry.move=="dash"?16:entry.move=="beam"?1:0;
                check(rec.shots==expected,"exact melee emissions "+entry.move+" "+entry.side+" got="+rec.shots);
                check(rec.powerOk && rec.contractOk && rec.areaOk,"real area and damage contract "+n);
                if(attack) {
                    check(rec.done==1,"attack completes once "+n);
                    check(rec.front==(entry.move=="cleave"?2:entry.move=="beam"?1:entry.move=="dash"?8:10) && rec.back==(entry.move=="sweep"?10:entry.move=="dash"?8:0),"front/back mirrored areas "+n);
                    check(entry.actor.bladebotAttackOwner==null && entry.actor.刚体===false && entry.actor.免疫击退===false,"attack ownership released "+n);
                    if(entry.move=="cleave")check(rec.moves==10,"bounded advance movements "+n+" got="+rec.moves);
                    if(entry.move=="sweep")check(rec.moves==0,"stationary sweep movements "+n+" got="+rec.moves);
                    if(entry.move=="dash")check(rec.moves>0,"diagonal blade dash movements "+n+" got="+rec.moves);
                } else if(entry.move=="death" || entry.move=="dead" || entry.move=="deadSweep" || entry.move=="deadBeam") {
                    check(rec.removed && rec.deathChecks==1,"death settles once "+n);
                } else {
                    check(rec.done==1,"hit/down recovery "+n+" done="+rec.done);
                    if(entry.move=="knockdown")check(rec.physics==1,"airborne physics delegated once "+n);
                }
            }
            check(fxCount==20,"death presentation once per entered death clip, got="+fxCount);
            var required:Array=["stand","death-start","death-fragments","death-late","cleave-impact","sweep-front","sweep-back","airborne-shadow","beam-right","beam-left"];
            for(var h:Number=0;h<required.length;h++)check(images[required[h]]===true,"capture exists "+required[h]);
            for(var k2:Number=0;k2<probes.length;k2++)probes[k2].actor.removeMovieClip();
            for(var n2:Number=0;n2<cases.length;n2++)cases[n2].actor.removeMovieClip();
        }
    }
    private static var direct:Array;
    // Exercise the modifier's spawn payload. Only the world, transport and catalog are fixtures.
    private static function spawnFromModifier():Void {
        direct=[];
        var saved:Object={server:_root.server,input:_root.GameInput,save:_root.存档系统,
            load:_root.加载游戏世界人物,units:_root.兵种库};
        var hero:MovieClip=library.createEmptyMovieClip(_root.控制目标,library.getNextHighestDepth());
        _root.server={sendSocketMessage:function(payload:String):Boolean {this.payload=payload;return true;}};
        _root.GameInput=null;_root.存档系统={};
        _root.兵种库={
            兵种465:{单位编号:465,单位键:"cf6.大刀机器人",兵种名:link,名字:"星轨斩铁机兵",身高:185},
            兵种482:{单位编号:482,单位键:"cf6.大刀机器人.蛇夫座",兵种名:link,名字:"星轨特装机·蛇夫",身高:185}
        };
        _root.加载游戏世界人物=function(kind:String,name:String,depth:Number,init:Object):MovieClip {
            init.兵种=kind;
            init.fixtureRecord=Cf6BladebotAssetTest.record();
            var mc:MovieClip=_root.gameworld.attachMovie(kind,name,depth,init);
            Cf6BladebotAssetTest.direct.push(mc);
            return mc;
        };
        ModifierPanelService._resetForTests();
        check(ModifierPanelService.openPanel(),"open modifier");
        var token:String=String(_root.server.payload).split('"token":"')[1].split('"')[0];
        for(var i:Number=0;i<2;i++){
            var result:Object=ModifierPanelService.execute("spawnUnit",{v:1,token:token,operationId:"mod.direct."+i,
                expectedRevision:i,unitId:i==0?482:465,level:45,count:1,hostile:true});
            check(result.success && result.spawned==1,"spawnUnit "+i+" "+result.error);
        }
        ModifierPanelService._resetForTests();
        hero.removeMovieClip();
        _root.server=saved.server;_root.GameInput=saved.input;_root.存档系统=saved.save;
        _root.加载游戏世界人物=saved.load;_root.兵种库=saved.units;
    }
    private static function verifyDirectSpawn():Void {
        for(var i:Number=0;i<2;i++){
            var mc:MovieClip=direct[i];
            var phase:Number=i==0?5:1;
            DisplayNameInitializer.initialize(mc);
            DisplayNameInitializer.initialize(mc);
            check(mc.单位编号==(i==0?482:465) && mc.单位键==(i==0?"cf6.大刀机器人.蛇夫座":"cf6.大刀机器人"),"catalog identity "+i);
            check(mc.bladebotPhase==phase && mc.man.bladePart892._currentframe==phase &&
                mc.man.bladePart898._currentframe==phase && mc.man.bladePart899._currentframe==phase,"direct skin "+i);
            check(i==0 ? mc.称号=="第十三序列·蛇夫座" : String(mc.称号).indexOf("·δ")>0,"direct title "+mc.称号);
            check(mc.hp满血值==(i==0?1250:1000) && mc.空手攻击力==(i==0?115:100),"boost once "+i);
            trace("[BLADEBOT_DIRECT] "+mc.单位编号+" "+mc.称号+" phase="+mc.bladebotPhase+" hp="+mc.hp满血值+" atk="+mc.空手攻击力);
            mc.removeMovieClip();
        }
    }
    private static function variantTick():Void {
        var delta:MovieClip=variants[1],gamma:MovieClip=variants[2],beta:MovieClip=variants[3];
        var alpha:MovieClip=variants[4],snake:MovieClip=variants[5];
        if(ticks==102) {
            spawnFromModifier();
            for(var n:Number=1;n<=5;n++){
                var unit:MovieClip=variants[n];
                check(unit.bladebotPhase==n,"phase on attach "+n);
                check(unit.man.bladePart892._currentframe==n && unit.man.bladePart898._currentframe==n
                    && unit.man.bladePart899._currentframe==n,"native skin "+n+" got "+unit.man.bladePart892._currentframe+
                    ","+unit.man.bladePart898._currentframe+","+unit.man.bladePart899._currentframe);
                render(unit,"skin-"+n);
            }
            var sample:Object={单位编号:465};
            org.flashNight.gesh.string.Cf6NameRandomizer.bindBladebotSlot(sample,"A20",5,7);
            check(sample.bladebotPhase==3 && sample.__zodiacTitle=="黄道星链·双鱼座·β","route slot and title");
            var elite:Object={单位编号:482};
            org.flashNight.gesh.string.Cf6NameRandomizer.bindBladebotSlot(elite,"A20",5,0);
            check(elite.bladebotPhase==5,"independent elite");
            var target:Object={防御力:2700,魔法抗性:{立场:50}};
            var bullet:Object={伤害类型:"破击",魔法伤害属性:"立场",破坏力:300};
            UniversalDamageHandle.getInstance().handleBulletDamage(bullet,delta,target,null,DamageResult.getIMPACT());
            check(target.损伤值==105,"native stance resistance contributes to crush");
            delete target.魔法抗性.立场;
            UniversalDamageHandle.getInstance().handleBulletDamage(bullet,delta,target,null,DamageResult.getIMPACT());
            check(target.损伤值==30,"native crush without stance key");
            alpha.状态改变("空手攻击");
        }
        if(ticks==106) {
            verifyDirectSpawn();
            check(library.__bladeCast===alpha.bladebotAttackOwner && !beta.bladebotBeamReady(),"element slot blocks another beam");
            snake.状态改变("空手攻击");
        }
        if(ticks==112){
            check(!snake.bladebotAttackOwner.powered && alpha.bladebotAttackOwner.powered,"occupied element slot keeps plain blade");
        }
        if(ticks==121){
            check(alpha.man.bladeLampF._currentframe==2 && snake.man.bladeLampF._currentframe==1,
                "amber prewarning and no false warning on a plain cleave");
            render(alpha,"edge-alpha");
        }
        if(ticks==215){
            check(gamma.man.bladeInner._currentframe==2 && gamma.man.bladeGhost._currentframe==2 &&
                gamma.man.bladeArc._currentframe==2 && gamma.man.bladeArcGhost._currentframe==2 &&
                gamma.man.bladeWind._currentframe==gamma.man._currentframe-14 &&
                gamma.man.bladeWake==null && gamma.man.bladeOuter==null &&
                gamma.man.bladeLampF._currentframe==3 && gamma.man.bladeLampB._currentframe==3,
                "powered sweep has cyan blade, outer arc, wind and two edges");
            render(gamma,"edge-gamma");
        }
        if(ticks==145){
            check(alpha.fixtureRecord.edges==1 && snake.fixtureRecord.edges==0 && alpha.fixtureRecord.shots==2,"alpha land wave only");
            gamma.状态改变("近战");alpha.状态改变("旋刃冲刺");
        }
        if(ticks>=146 && ticks<=152 && alpha.man._currentframe>=2 && alpha.man._currentframe<=5){
            var f:Number=alpha.man._currentframe;
            check(alpha.man.bladePart892._currentframe==(f<5?f+4:4),"amber dash and reset F"+f+" got "+alpha.man.bladePart892._currentframe);
            check(alpha.man.bladeInner._currentframe==1 && alpha.man.bladeArc._currentframe==1 &&
                alpha.man.bladeDashWind._currentframe==1 && alpha.man.bladeWind==null,
                "ordinary dash stays on steel with blank outer arc and dash wind");
            alpha.fixtureRecord["lit"+f]=true;
        }
        if(ticks==213){
            check(alpha.fixtureRecord.lit2 && alpha.fixtureRecord.lit3 && alpha.fixtureRecord.lit4 && alpha.fixtureRecord.lit5,
                "all dash light transitions observed");
            check(alpha.fixtureRecord.edges==1 && alpha.fixtureRecord.shots==18,"alpha dash never enhanced");
        }
        if(ticks==243){
            check(gamma.fixtureRecord.edges==2 && gamma.fixtureRecord.shots==20 && gamma.fixtureRecord.moves==0,"stationary gamma two outer strips");
            check(gamma.bladebotNextSweep>gamma.bladebotClock,"cooldown starts on recovery");
            snake.攻击目标=delta._name;
            delta._x=snake._x+340;
            snake.状态改变("旋刃冲刺");
        }
        if(ticks==248){
            check(snake.bladebotAttackOwner.powered && !delta.bladebotSlotFree(snake.bladebotAttackOwner),"snake uses the same element slot");
            alpha.攻击目标=delta._name;
            check(delta.__bladeDash===snake.bladebotAttackOwner && alpha.bladebotChooseAttack(340,0,0)=="none",
                "second dash cannot select claimed target");
            alpha.攻击目标="无";
            check(snake.man.bladeWake==null && snake.man.bladeOuter==null &&
                snake.man.bladeInner._currentframe==3 && snake.man.bladeArc._currentframe==5 &&
                snake.man.bladeArcGhost._currentframe==5 &&
                snake.man.bladeDashWind._currentframe>=2 && snake.man.bladeDashWind._currentframe<=7 &&
                snake.man.bladeWind==null,"red dash with outer arc and dash cyclone, no sweep wind");
            snake.fixtureRecord.arcX248=snake.man.bladeArc._x;
            snake.fixtureRecord.arcY248=snake.man.bladeArc._y;
            render(snake,"snake-dash");
        }
        if(ticks==249){
            check(Math.abs(snake.man.bladeArc._x-snake.fixtureRecord.arcX248)>10 ||
                Math.abs(snake.man.bladeArc._y-snake.fixtureRecord.arcY248)>10,
                "outer arc advances instead of freezing via AVM1 isScriptMoved");
        }
        if(ticks==302){
            check(snake.fixtureRecord.shots==18 && snake.fixtureRecord.edges==1 && snake.bladebotReadyAt>snake.bladebotClock,"snake dash edge and recovery");
            check(delta.__bladeDash==undefined,"dash slot freed");
            beta.状态改变("激光束");
        }
        if(ticks==310){
            check(beta.man.bladePart898._currentframe==6,"beta guide on");
            render(beta,"beam-guide");
        }
        if(ticks==322)check(beta.man.bladePart898._currentframe==3,"beta guide reset");
        if(ticks==341){
            check(beta.fixtureRecord.shots==1 && beta.fixtureRecord.contractOk,"beta beam only");
            snake.fixtureRecord.simulateHit=true;
            snake.状态改变("空手攻击");
        }
        if(ticks==356){
            check(snake.man.bladePart899._currentframe==6 && snake.man.bladePart898._currentframe==8,"blood groove and dim visor");
            render(snake,"snake-raise");
        }
        if(ticks==382){
            check(snake.fixtureRecord.edges==1 && snake.fixtureRecord.shots==20,"connected heavy suppresses outer wave");
            check(snake.man.bladePart899._currentframe==5 && snake.man.bladePart898._currentframe==5,"snake reset");
        }
        if(ticks==399){
            _root.护盾函数={添加临时护盾:function(unit:MovieClip,cap:Number,str:Number,dur:Number,tag:String,hooks:Object):Number {
                unit.fixtureRecord.hooks=hooks;return 12;
            },移除护盾:function(unit:MovieClip,id:Number):Void {unit.fixtureRecord.removedShield=id;}};
            snake.fixtureRecord.moves=0;snake.方向改变("右");
            snake.攻击目标=delta._name;delta._x=snake._x+180;
            snake.状态改变("近战");
        }
        if(ticks==412){
            check(snake.fixtureRecord.moves>0 && snake.fixtureRecord.moves<=6,"short windup pursuit");
            snake.fixtureRecord.hooks.onBreak();
        }
        // F77 still owns both signal instances. They are removed at F79.
        if(ticks>412 && ticks<437 && snake.man._currentframe==77){
            snake.fixtureRecord.checkedRetreat=true;
            check(snake.man.bladeWind._currentframe==1 && snake.man.bladeLampF._currentframe==1 &&
                snake.man.bladeLampB._currentframe==1 && library.__bladeCast==undefined,
                "broken sweep clears wind and both signals at F77");
        }
        if(ticks==437){
            check(snake.fixtureRecord.checkedRetreat,"observed the first retreat frame");
            check(snake.fixtureRecord.shots==20 && snake.fixtureRecord.removedShield==12 && snake.bladebotAttackOwner==null &&
                library.__bladeCast==undefined && !snake.刚体,"broken spin skips remaining hits and releases slot");
        }
        if(ticks==450)snake.状态改变("激光束");
        if(ticks==460)check(snake.man.bladePart898._currentframe==7,"snake guide on");
        if(ticks==465)render(snake,"beam-xiii");
        if(ticks==487){
            check(snake.fixtureRecord.shots==21 && snake.man.bladePart898._currentframe==5,"snake one wave and guide off");
            beta.状态改变("血腥死");snake.状态改变("血腥死");
        }
        if(ticks==529){
            check(beta.man._currentframe>32 && snake.man._currentframe>32 && !beta.man.cf6DeathPoint && !snake.man.cf6DeathPoint,
                "preview uses broken parts without a stale burst");
            render(beta,"beta-shards");render(snake,"snake-shards");
            for(var i:Number=1;i<=5;i++)check(variants[i].fixtureRecord.contractOk && variants[i].fixtureRecord.powerOk,
                "variant contracts "+i);
            trace("[BLADEBOT_A06] alpha="+alpha.fixtureRecord.edges+" gamma="+gamma.fixtureRecord.edges+
                " beta="+beta.fixtureRecord.shots+" XIII="+snake.fixtureRecord.edges);
            finish();
        }
    }
    private static function finish():Void {
        if(finished)return;finished=true;delete driver.onEnterFrame;
        check(Cf6RobotCombatTest.finish(),"real death burst settlement");
        if(loader!=null)loader.removeListener(listener);
        trace("Cf6BladebotAssetTest: "+passed+" passed, "+failed+" failed; "+cases.length+" actual timeline cases");
        library.removeMovieClip();driver.removeMovieClip();_root.cf6BladebotAssetComplete();
    }
}
