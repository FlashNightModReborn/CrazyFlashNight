import org.flashNight.arki.unit.UnitComponent.Initializer.*;
import org.flashNight.arki.component.Shield.*;
import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;
import org.flashNight.arki.unit.Action.Skill.WeaponSkillPower;
import org.flashNight.arki.bullet.BulletComponent.Utils.ShootingAngleCalculator;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.bullet.BulletComponent.Chain.*;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.bullet.BulletComponent.Loader.*;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.naki.RandomNumberEngine.*;
import org.flashNight.neur.Event.EventDispatcher;

/** Coverage regression: real five-piece lifecycle -> one WeaponSkill -> factory -> queue -> damage.
 * Sound, hit-number presentation, target cache and external damage noise are isolated.
 * The production implementation is exercised unchanged by this fixture; no inventory/save is opened.
 */
class org.flashNight.arki.bullet.BulletComponent.Chain.VerticalPierceCoverageTest {
    private static var passed:Number,failed:Number,index:Number,step:Number,frames:Number;
    private static var finished:Boolean,loadedWorld:Boolean;
    private static var library:MovieClip,driver:MovieClip,hero:MovieClip,enemy:MovieClip;
    private static var loader:MovieClipLoader,listener:Object,saved:Object;
    private static var items:Object,configs:Object,tasks:Array,cases:Array,current:Object;
    private static var cacheRow:Object,projectile:Object,precheck:Function,results:Object;
    private static var slots:Array=["头部装备","上装装备","下装装备","脚部装备","手部装备"];
    private static function check(ok:Boolean,label:String):Void {
        if(ok)passed++;else{failed++;trace("[TEST_FAIL] "+label);}
    }
    private static function noop():Void {}
    private static function noise():Number{return 1;}
    private static function spread(span:Number):Number{return LinearCongruentialEngine.getInstance().randomOffset(span);}
    private static function noMap(x:Number,y:Number,precise:Boolean):Boolean{return false;}
    private static function enemies(unit:Object,interval:Number):Object{return cacheRow;}
    private static function shallow(source:Object):Object {var copy:Object={};for(var key:String in source)copy[key]=source[key];return copy;}
    private static function shape(parent:MovieClip,name:String,x:Number,y:Number,w:Number,h:Number):MovieClip {
        var mc:MovieClip=parent.createEmptyMovieClip(name,parent.getNextHighestDepth());
        mc.beginFill(0xffffff);mc.moveTo(x,y);mc.lineTo(x+w,y);mc.lineTo(x+w,y+h);mc.lineTo(x,y+h);mc.lineTo(x,y);mc.endFill();return mc;
    }
    public static function runAllTests():Void {
        passed=failed=index=step=frames=0;finished=loadedWorld=false;items={};configs={};tasks=[];
        results={};
        cases=[{label:"flat-far",distance:480,angle:0,count:12,level:13,spread:0},
            {label:"flat-near",distance:120,angle:0,count:12,level:13,spread:0},
            {label:"tilt1-far",distance:480,angle:1,count:12,level:13,spread:0},
            {label:"tilt1-near",distance:120,angle:1,count:12,level:13,spread:0},
            {label:"epsilon-plus",distance:480,angle:0,directAngle:0.001,count:12,level:13,spread:0},
            {label:"epsilon-minus",distance:480,angle:0,directAngle:-0.001,count:12,level:13,spread:0},
            {label:"left-flat",distance:480,angle:0,count:12,level:13,spread:0,left:true},
            {label:"left-epsilon-minus",distance:480,angle:0,directAngle:179.999,count:12,level:13,spread:0,left:true},
            {label:"left-epsilon-plus",distance:480,angle:0,directAngle:180.001,count:12,level:13,spread:0,left:true},
            {label:"flat-mc",distance:480,angle:0,count:12,level:13,spread:0,mc:true},
            {label:"left-mc",distance:480,angle:0,count:12,level:13,spread:0,mc:true,left:true},
            {label:"spread5-far",distance:480,angle:0,count:12,level:13},
            {label:"spread5-near",distance:120,angle:0,count:12,level:13},
            {label:"spread5-left",distance:480,angle:0,count:12,level:13,left:true},
            {label:"wide-target",distance:480,angle:0,count:12,level:13,spread:0,width:180},
            {label:"normal-chain-control",distance:480,angle:0,count:12,level:13,spread:0,kind:"纵向联弹-普通子弹",unaffected:true},
            {label:"single-pierce-control",distance:480,angle:0,count:1,level:13,spread:0,kind:"穿刺子弹",unaffected:true}];
        driver=_root.createEmptyMovieClip("__verticalDamageDriver",_root.getNextHighestDepth());
        driver.onEnterFrame=function():Void {if(++VerticalPierceCoverageTest.frames>240){VerticalPierceCoverageTest.check(false,"fixture load timeout");VerticalPierceCoverageTest.finish();}};
        loadDocument(0);
    }
    private static function loadDocument(which:Number):Void {
        var doc=new XML();doc.ignoreWhite=true;doc.probeIndex=which;
        doc.onLoad=function(ok:Boolean):Void {
            if(!ok){VerticalPierceCoverageTest.check(false,"XML load "+this.probeIndex);VerticalPierceCoverageTest.finish();return;}
            var parsed:Object=XMLParser.parseXMLNode(this.firstChild);
            if(this.probeIndex==0){
                var rows:Array=XMLParser.configureDataAsArray(parsed.set);
                for(var i:Number=0;i<rows.length;i++)VerticalPierceCoverageTest.configs[rows[i].id]=rows[i];
            }else if(this.probeIndex==1){
                var rows:Array=XMLParser.configureDataAsArray(parsed.item);
                for(var i:Number=0;i<rows.length;i++)if(rows[i].setId==UnifiedType61Runtime.SET_ID)VerticalPierceCoverageTest.items[rows[i].use]=rows[i];
            }else{
                var attributes:Object={attributeData:{},shellData:{},movementData:{}};
                var attrLoader:AttributeLoader=new AttributeLoader();
                var rows:Array=XMLParser.configureDataAsArray(parsed.bullet);
                for(var i:Number=0;i<rows.length;i++){
                    var attr:Object=attrLoader.load(rows[i]);if(attr!=null)attributes.attributeData[rows[i].name]=attr;
                }
                ChainBulletConfigResolver.resolve(parsed,attributes);
                var initApi:Object=org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
                VerticalPierceCoverageTest.saved={attributeMap:initApi.attributeMap};
                initApi.attributeMap=attributes.attributeData;
                VerticalPierceCoverageTest.loadLibrary();return;
            }
            VerticalPierceCoverageTest.loadDocument(this.probeIndex+1);
        };
        var paths:Array=["../data/items/item_sets.xml","../data/items/防具_40+级.xml","../data/items/bullets_cases.xml"];
        doc.load(paths[which]);
    }
    private static function loadLibrary():Void {
        library=_root.createEmptyMovieClip("__verticalDamageLibrary",_root.getNextHighestDepth());
        listener={onLoadInit:function(mc:MovieClip):Void{VerticalPierceCoverageTest.setup();},
            onLoadError:function(mc:MovieClip,code:String):Void{VerticalPierceCoverageTest.check(false,"bullet library "+code);VerticalPierceCoverageTest.finish();}};
        loader=new MovieClipLoader();loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/原版素材库-子弹.swf",library),"actual bullet SWF requested");
    }
    private static function setup():Void {
        if(finished)return;
        try {
            var queue:Object=BulletQueueProcessor,cache:Object=TargetCacheManager,resultType:Object=DamageResult;
            saved.world=_root.gameworld;saved.clock=_root.帧计时器;saved.paused=_root.暂停;saved.control=_root.控制目标;
            saved.collision=_root.collisionLayer;saved.xmin=_root.Xmin;saved.xmax=_root.Xmax;saved.ymin=_root.Ymin;saved.ymax=_root.Ymax;
            saved.random=_root.随机偏移;saved.copy=_root.对象浅拷贝;saved.shoot=_root.子弹区域shoot传递;
            saved.initBullet=_root.子弹属性初始化;saved.getSkill=_root.主角函数.获取装备主动战技种类;
            saved.cleanup=_root.装备生命周期函数.移除异常周期函数;saved.jetInit=_root.装备生命周期函数.喷气背包初始化;saved.jetCycle=_root.装备生命周期函数.喷气背包周期;
            saved.message=_root.发布消息;saved.items=ItemUtil.itemDataDict;saved.sets=ItemUtil.itemSetConfigDict;saved.memoryWorld=_root.__unified61World;
            saved.queues=queue.activeQueues;saved.fake=queue.fakeUnits;saved.uids=queue.queueUIDs;saved.probe=queue._raySettleProbe;
            saved.acquireEnemy=cache.acquireEnemyCache;saved.display=resultType.prototype.triggerDisplay;
            saved.noise=PinkNoiseEngine.getInstance();saved.fluctuation=saved.noise.randomFluctuation;
            saved.rng=LinearCongruentialEngine.getInstance();saved.rngState=saved.rng.captureState();
            _root.gameworld=library;library.子弹区域=library;_root.暂停=false;
            _root.帧计时器={当前帧数:0,帧率:30,eventBus:new EventDispatcher(),taskManager:{addLifecycleTask:function(owner:Object,label:String,action:Function,interval:Number,args:Array):String{
                var id:String="vertical-probe:"+VerticalPierceCoverageTest.tasks.length;
                VerticalPierceCoverageTest.tasks.push({owner:owner,label:label,action:action,args:args,active:true});return id;
            }},移除生命周期任务:function(owner:Object,label:String):Void{
                for(var i:Number=0;i<VerticalPierceCoverageTest.tasks.length;i++){
                    var row:Object=VerticalPierceCoverageTest.tasks[i];if(row.owner===owner && row.label==label)row.active=false;
                }
            }};
            _root.Xmin=-2000;_root.Xmax=2200;_root.Ymin=-1000;_root.Ymax=1000;_root.collisionLayer={hitTest:noMap};
            _root.随机偏移=spread;_root.对象浅拷贝=shallow;_root.子弹区域shoot传递=shoot;
            _root.子弹属性初始化=function(mc:MovieClip,kind:String,unit:MovieClip):Object{return {发射者:unit._name,是否为敌人:unit.是否为敌人,最小霰弹值:1,击倒率:10,命中率:100};};
            _root.主角函数.获取装备主动战技种类=function(slot:String,use:String):String{return null;};
            _root.装备生命周期函数.移除异常周期函数=noop;_root.装备生命周期函数.喷气背包初始化=noop;_root.装备生命周期函数.喷气背包周期=noop;_root.发布消息=noop;
            ItemUtil.itemDataDict={};ItemUtil.itemSetConfigDict=configs;
            cache.acquireEnemyCache=enemies;queue._raySettleProbe=null;resultType.prototype.triggerDisplay=noop;saved.noise.randomFluctuation=noise;
            FactionManager.initialize();BulletQueueProcessor.initialize();ColliderFactoryRegistry.init();DamageManagerFactory.init();
            ChainUnitManager.getLayer().onEnterFrame=null;loadedWorld=true;
            beginCase();driver.onEnterFrame=function():Void{VerticalPierceCoverageTest.tick();};
        }catch(error:Error){check(false,"setup "+error);finish();}
    }
    private static function beginCase():Void {
        current=cases[index];current.emissions=0;current.events=0;current.segments=0;current.damage=0;current.maxUnits=0;current.polygonObserved=false;step=0;projectile=null;precheck=null;tasks=[];
        saved.rng.restoreState(123456);
        hero=library.createEmptyMovieClip("hero"+index,library.getNextHighestDepth());
        hero._x=0;hero._y=hero.Z轴坐标=200;hero.version=index+100;hero.等级=40;hero.重量=120;hero.方向=current.left ? "左" : "右";hero.是否为敌人=false;
        hero.hp满血值=hero.hp=5000;hero.mp满血值=hero.mp=1000;hero.防御力=3000;hero.伤害加成=1200;hero.damageTakenMultiplier=1;
        hero.基础韧性系数=1;hero.韧性加成=20;hero.韧性系数=1.2;hero.基础躲闪率=3;hero.躲闪率=3;hero.闪避加成=0;
        hero.魔法抗性={基础:14,热:14,冷:14,电:14,波:14,蚀:14,毒:14};hero.状态="站立";hero.攻击模式="兵器";
        hero.行走X速度=4;hero.起跳速度=-10;hero.dispatcher=new EventDispatcher();hero.syncRefs={};hero.man=hero.createEmptyMovieClip("man",1);
        hero.刀={name:"光剑天秤",value:{level:13}};hero.被动技能={};hero.生命周期函数列表=[];hero.主动战技={};
        hero.装载生命周期函数=_root.主角函数.装载生命周期函数;hero.完成生命周期函数装载=_root.主角函数.完成生命周期函数装载;
        hero.shield=AdaptiveShield.createDormant("vertical-damage-probe");hero.shield.setOwner(hero);hero.buffManager=new BuffManager(hero,{});
        for(var i:Number=0;i<slots.length;i++){
            var source:Object=ObjectUtil.clone(items[slots[i]]);
            hero[slots[i]]={name:source.name,value:{level:current.level}};hero[slots[i]+"数据"]=source;
        }
        _root.控制目标=hero._name;
        SetEffectController.prepare(hero);
        for(i=0;i<slots.length;i++)hero.装载生命周期函数(hero[slots[i]+"数据"].lifecycle,slots[i]);
        hero.完成生命周期函数装载();
        check(hero.__unifiedType61!=undefined,current.label+" real five-piece runtime");
        enemy=library.createEmptyMovieClip("enemy"+index,library.getNextHighestDepth());enemy._x=current.left ? -14-current.distance : 14+current.distance;enemy._y=enemy.Z轴坐标=200;
        enemy.hp=enemy.hp满血值=10000000;enemy.防御力=1;enemy.重量=38;enemy.等级=40;enemy.躲闪率=0;enemy.懒闪避=0;enemy.damageTakenMultiplier=1;
        enemy.是否为敌人=true;enemy.flags=0;enemy.中心高度=75;enemy.魔法抗性={基础:0};
        enemy.shield={absorbDamage:function(d:Number,bypass:Boolean,n:Number):Number{return d;}};
        var targetWidth:Number=current.width>0 ? current.width : 55.93986512;
        enemy.area=shape(enemy,"area",-targetWidth*0.5,-158.8,targetWidth,159.81407166);
        enemy.aabbCollider=ColliderFactoryRegistry.getFactory("AABB").createFromUnitArea(enemy);
        enemy.dispatcher=new EventDispatcher();enemy.dispatcher.subscribe("hit",function(t:MovieClip,s:MovieClip,b:Object,c:Object,d:Object):Void{VerticalPierceCoverageTest.recordHit(b,c,d);},enemy);
        var a:Object=enemy.aabbCollider;cacheRow={data:[enemy],leftValues:[a.left],rightValues:[a.right],rightMaxValues:[a.right]};
    }
    private static function shoot(props:Object):Object {
        current.emissions++;
        check(props.子弹散射度==5,current.label+" real chest XML diffusion is five");
        if(typeof(current.spread)=="number")props.子弹散射度=current.spread;
        trace("[COVERAGE_INPUT] case="+current.label+" split="+props.霰弹值+" power="+props.子弹威力+" type="+props.子弹种类+" speed="+props.子弹速度+" spread="+props.子弹散射度+" interval="+props.发射间隔毫秒+" damageType="+props.伤害类型);
        props.角度偏移=current.angle;props.霰弹值=current.count;
        if(current.fill>0)props.每帧补弹数=current.fill;
        if(current.kind)props.子弹种类=current.kind;
        var template:Object=_root.联弹系统.对象化模板["纵向联弹"];
        if(current.mc)delete _root.联弹系统.对象化模板["纵向联弹"];
        var angle:Number=ShootingAngleCalculator.calculate(props,hero);
        // Explicit factory-angle probes exercise epsilon boundaries without the normal integer offset conversion.
        if(typeof(current.directAngle)=="number")angle=current.directAngle;
        BulletFactory.prepareBulletData(props,hero);projectile=BulletFactory.createBullet(props,hero,angle);
        if(current.mc)_root.联弹系统.对象化模板["纵向联弹"]=template;
        check(projectile!=null,current.label+" actual factory birth");
        check(Math.abs(((projectile._rotation-angle+540)%360)-180)<0.0001,current.label+" actual launch angle matches probe");
        check(projectile.子弹散射度==(typeof(current.spread)=="number" ? current.spread : 5),current.label+" actual spread matches case");
        precheck=projectile.onEnterFrame;if(typeof(precheck)=="function")projectile.onEnterFrame=null;
        current.objectMode=projectile.chainGroup.isObject===true;
        trace("[COVERAGE_BIRTH] case="+current.label+" flags="+projectile.flags+" rotation="+projectile._rotation+" object="+current.objectMode+" minScatter="+projectile.最小霰弹值+" fill="+projectile.chainGroup.补弹分子+"/"+projectile.chainGroup.补弹分母);
        return projectile;
    }
    private static function recordHit(b:Object,c:Object,d:Object):Void {
        if(b.polygonCollider)current.polygonObserved=true;
        current.events++;current.segments+=d.actualScatterUsed;current.damage+=enemy.损伤值;
        var a:Object=b.aabbCollider;var g:ChainGroup=b.chainGroup;
        trace("[COVERAGE_HIT] case="+current.label+" frame="+step+" segments="+d.actualScatterUsed+" ratio="+c.overlapRatio+" cumulative="+b.hitCount+" damage="+enemy.损伤值+" chainCount="+g.count+" width="+(a.right-a.left)+" rotation="+b._rotation);
    }
    private static function tick():Void {
        if(finished)return;
        try{
            step++;_root.帧计时器.当前帧数++;hero.shield.update(1);
            var copy:Array=tasks.slice();for(var i:Number=0;i<copy.length;i++)if(copy[i].active && copy[i].owner._parent)copy[i].action.apply(copy[i].owner,copy[i].args);
            if(step==1)hero.dispatcher.publish("WeaponSkill","兵器");
            ChainUnitManager.tick();
            if(projectile){
                if(typeof(precheck)=="function" && projectile._parent)precheck.call(projectile);
                var group:ChainGroup=ChainUnitManager.findGroupByBullet(projectile);
                if(group && group.单元体列表.length>current.maxUnits)current.maxUnits=group.单元体列表.length;
            }
            BulletQueueProcessor.processQueue();
            if(step==85){
                var diag:Object=hero.__unifiedType61.getDiagnostics();
                check(current.emissions==1 && diag.cannonCount==1,current.label+" exactly one chest emission");
                check(current.events>0 && current.segments>0,current.label+" actual damage reached target");
                check(isFinite(enemy.hp) && current.damage>100,current.label+" real damage rather than fallback one");
                trace("[COVERAGE_RESULT] case="+current.label+" emissions="+current.emissions+" cannonCount="+diag.cannonCount+" settlements="+current.events+" totalSegments="+current.segments+" totalDamage="+current.damage+" hpLoss="+(10000000-enemy.hp)+" maxUnits="+current.maxUnits);
                check(current.polygonObserved===(!current.unaffected),current.label+" coverage path selection");
                results[current.label]={segments:current.segments,events:current.events,damage:current.damage};
                if(index==cases.length-1)verifyGuns();
                cleanupCase();index++;
                if(index<cases.length)beginCase();else{verifyCrossCases();finish();}
            }
        }catch(error:Error){check(false,"tick "+error);finish();}
    }
    // #489 复用真弹库和属性解析。仅冻结枪口、计划、靶与散射抽样，不旁路工厂和伤害队列。
    private static function gunCase(dx:Number, dz:Number, height:Number, period:Number,
            unitType:String, pointGround:Boolean, empty:Boolean, scenario:String):Void {
        var label:String="mg-"+unitType+"-"+dx+"-"+dz+"-"+height+"-"+period+"-"+pointGround+"-"+empty;
        if(scenario!=undefined)label+="-"+scenario;
        hero.方向=dx<0 ? "左" : "右";
        hero.攻击目标=enemy._name;
        hero.自瞄中=true;
        enemy._x=dx; enemy._y=enemy.Z轴坐标=200+dz;
        enemy.中心高度=height;
        enemy.aabbCollider.updateFromUnitArea(enemy);
        var box:Object=enemy.aabbCollider;
        cacheRow=empty ? {data:[],leftValues:[],rightValues:[],rightMaxValues:[]}
                       : {data:[enemy],leftValues:[box.left],rightValues:[box.right],rightMaxValues:[box.right]};
        var props:Object={发射者:hero._name,是否为敌人:false,子弹种类:"纵向机枪联弹-"+unitType,子弹速度:50,霰弹值:5,
            最小霰弹值:1,发射计划帧数:period,子弹散射度:0,武器扩散倍率:1,子弹威力:100,伤害类型:"真伤",命中率:100,
            Z轴攻击范围:25,shootX:0,shootY:125,shootZ:200,角度偏移:0,击倒率:10};
        var low:Boolean=scenario!=null && scenario.indexOf("low-")==0;
        if (low) {
            props.shootY=200; props.shootZ=scenario=="low-thin" ? 190 : 194;
            hero.man.子弹属性=props;
        }
        if (pointGround) {
            props.速度X=50; props.速度Y=25; props.ZY比例=0; props.Z偏移=200;
            props.fixedRotation=Math.atan2(25,50)*180/Math.PI;
            props.__tacticalDepth={frames:3,z:200,step:0,ground:true,x:150};
        } else {
            WeaponFireCore.applyAimingLogic(hero,"长枪",props,null);
            check(props.__tacticalDepth.automatic===true,label+" automatic depth snapshot");
        }
        var angle:Number=ShootingAngleCalculator.calculate(props,hero);
        BulletFactory.prepareBulletData(props,hero);
        var b:Object=BulletFactory.createBullet(props,hero,angle);
        var group:ChainGroup=b.chainGroup;
        if (low) {
            var initialZ:Number=scenario=="low-thin" ? 190 : 194;
            check(b.shootZ==initialZ && props.__tacticalDepth.originalZ==initialZ,label+" original depth");
            check((group.gunEntry>0)==(scenario=="low-hit" || scenario=="low-thin"),label+" entry gate");
            if (group.gunEntry>0) {
                check(group.gunEntry>12 && group.gunEntry<group.axialAdvance,label+" entry inside first step");
                check(!group.gunReachable(b,{x:0,y:200}),label+" no underground contact");
            }
        }
        check(group.verticalGun && group.补弹分母==period,label+" actual vertical factory");
        check(Math.abs(Math.sin(b._rotation*Math.PI/180)*group.axialAdvance-props.速度Y)<0.001,label+" heading and step");
        if(unitType=="次级穿刺子弹")check(b.pierceLimit==15 && group.halfPierce==null,label+" full budget");
        else check(group.halfPierce!=null && b.霰弹值==1,label+" half-pierce accrues by birth");
        var before:Number=enemy.hp;
        var framesRun:Number=0;
        var first:Number=0;
        while(framesRun<32 && !b.__chainDead){
            _root.帧计时器.当前帧数++; framesRun++;
            ChainUnitManager.tick(); BulletQueueProcessor.processQueue();
            if(first==0 && b.hitCount>0)first=framesRun;
        }
        trace("[CFN489_GUN] case="+label+" first="+first+" segments="+b.hitCount+" hpLoss="+(before-enemy.hp)+" born="+group.count+" exit="+framesRun);
        if(pointGround) {
            check(framesRun==3 && group.count==2 && b.hitCount==0 && enemy.hp==before,label+" cursor endpoint independent of candidates");
        } else if(scenario=="wall" || scenario=="beyond" || (low && scenario!="low-hit")) {
            check(first==0 && b.hitCount==0 && enemy.hp==before,label+" no contact past blocker or range");
        } else {
            check(first>0 && before>enemy.hp,label+" damage through authentic pipeline");
            if(scenario=="thin")check(first==8 && b.hitCount==3,label+" skipped small target settled once");
            if(unitType=="次级穿刺子弹" && Math.abs(dx)==300 && height==75 && period==9) {
                check(first==10 && b.hitCount==4,label+" center contact, no duplicate payout");
            }
        }
        check(b.__chainDead && ChainUnitManager.getActiveGroupCount()==0,label+" group reclaimed");
        if(!b.__chainDead)b.removeMovieClip();
    }
    private static function verifyGuns():Void {
        var old:Function=_root.随机偏移;
        _root.随机偏移=function(span:Number):Number {return 0;};
        var round:String="次级穿刺子弹";
        gunCase(300,42,75,9,round,false,false);
        gunCase(-300,42,75,9,round,false,false);
        gunCase(300,-42,75,9,round,false,false);
        gunCase(300,0,75,9,round,false,false);
        gunCase(300,42,117,9,round,false,false); // 屏幕平射跨Z
        gunCase(300,0,105,9,round,false,false);  // 同Z的斜射
        gunCase(300,42,75,4,"加强普通子弹",false,false);
        gunCase(300,42,75,5,"加强普通子弹",false,false);
        gunCase(100,100,75,9,round,true,true);
        gunCase(100,100,75,9,round,true,false);
        enemy.area._xscale=36;
        gunCase(300,0,75,4,round,false,false,"thin");
        gunCase(-300,0,75,4,round,false,false,"thin");
        enemy.area._xscale=100;
        gunCase(950,0,75,9,round,false,false,"beyond");
        var oldMap:Object=_root.collisionLayer;
        var wall:MovieClip=shape(library,"testWall",135,100,22,240);
        _root.collisionLayer=wall;
        check(wall.hitTest(145,210,true) && !wall.hitTest(100,200,true),"test wall placement");
        gunCase(300,42,75,9,round,false,false,"wall");
        gunCase(95,14,75,9,round,false,false,"front");
        _root.collisionLayer=oldMap;
        wall.removeMovieClip();
        verifyScope();
        _root.随机偏移=old;
    }
    private static function verifyScope():Void {
        var oldMap:Object=_root.collisionLayer;
        var round:String="次级穿刺子弹";
        hero.攻击模式="长枪"; hero.长枪属性={power:100};
        hero.自瞄特效=library.createEmptyMovieClip("scope",library.getNextHighestDepth());
        WeaponSkillPower.scope(hero,1,1000);
        var s:Object=hero.__tacticalAimSession;
        check(s.scope!=null && s.reticle===hero.自瞄特效,"scope session bound");
        s.clipLowMuzzle=false;
        gunCase(90,220,75,9,round,false,false,"low-off");
        gunCase(90,220,75,4,"加强普通子弹",false,false,"low-off");
        s.clipLowMuzzle=true;
        gunCase(90,220,75,9,round,false,false,"low-hit");
        gunCase(-90,220,75,9,round,false,false,"low-hit");
        gunCase(90,220,75,4,"加强普通子弹",false,false,"low-hit");
        gunCase(-90,220,75,5,"加强普通子弹",false,false,"low-hit");
        // 低 10px，让第一处采样与交点相距足够多的整像素。薄墙只包住原路径
        // 的 12px 样本，不覆盖枪口或交点，也不覆盖直接抬 Z 得到的错误路径。
        var wall:MovieClip=shape(library,"thinWall",4,203,5,6);
        _root.collisionLayer=wall;
        check(wall.hitTest(6.33,206.17,true) && !wall.hitTest(10.59,217.06,true)
            && !wall.hitTest(6.33,216.4,true) && !wall.hitTest(0,190,true),"thin wall placement");
        gunCase(90,220,75,9,round,false,false,"low-thin");
        gunCase(90,220,75,4,"加强普通子弹",false,false,"low-thin");
        wall.removeMovieClip();
        wall=shape(library,"originWall",-1,193,2,2);
        _root.collisionLayer=wall;
        gunCase(90,220,75,9,round,false,false,"low-origin");
        gunCase(90,220,75,5,"加强普通子弹",false,false,"low-origin");
        wall.removeMovieClip(); _root.collisionLayer=oldMap;
        // 交点落在首步之外，仍按旧地面规则退场。
        gunCase(90,220,10,9,round,false,false,"low-late");
        var p:Object=hero.man.子弹属性;
        enemy.area._x=38; enemy.中心高度=200;
        check(s.placeScopeReticle(hero,hero.自瞄特效,enemy),"live reticle callback");
        var rect:Object=enemy.area.getRect(library);
        var x:Number=rect.xMin+4, y:Number=rect.yMin+4;
        check(Math.abs(hero.自瞄特效._x-x)<0.1 && Math.abs(hero.自瞄特效._y-y)<0.1,"off-center area on display");
        WeaponFireCore.applyAimingLogic(hero,"长枪",p,null);
        check(Math.abs(p.速度X*p.__tacticalDepth.frames-x)<0.1
            && Math.abs(p.速度Y*p.__tacticalDepth.frames+200-y)<0.1 && p.__tacticalDepth.z==420,"live geometry reaches projection");
        enemy.area._x=0; enemy.中心高度=75;
        check(s.placeScopeReticle(hero,hero.自瞄特效,enemy) && hero.自瞄特效._x==90 && hero.自瞄特效._y==345,"in-box point unchanged");
        // AB/BA 同靶同输出。只量选定目标的取点成本，不把批次耗时解释为整帧。
        for (var i:Number=-2;i<24;i++) {
            var live:Boolean=(i&3)==1 || (i&3)==2;
            s.constrainPoint=live;
            var start:Number=getTimer();
            for (var j:Number=0;j<512;j++) TacticalAimController.scopePoint(hero,enemy,p);
            var elapsed:Number=getTimer()-start;
            if (i>=0) trace("[CFN525_POINT] pair="+Math.floor(i/2)+" live="+live+" n=512 ms="+elapsed);
        }
        s.constrainPoint=true;
        verifyBirth(s);
        TacticalAimController.end(hero);
        hero.buffManager.removeBuff("skill.weapon.tacticalScope");
        hero.buffManager.update(0);
        check(!s.placeScopeReticle(hero,hero.自瞄特效,enemy),"retired scope denied");
        hero.自瞄特效.removeMovieClip();
        trace("[CFN525_SCOPE] low=11 point=live");
    }
    // #532 只夹持枪姿身份和真实 MC 变换。锁点、末次投影、工厂、补弹、地图和结算用生产链。
    private static function verifyBirth(s:Object):Void {
        var man:MovieClip=hero.man;
        var mount:MovieClip=man.createEmptyMovieClip("枪",100);
        var socket:MovieClip=mount.createEmptyMovieClip("枪",1);
        var skin:MovieClip=socket.createEmptyMovieClip("装扮",1);
        var tip:MovieClip=skin.createEmptyMovieClip("枪口位置",1);
        var item:Object={name:"M134"}, token:Object={};
        hero.长枪=item; hero.动作A=true; hero.攻击目标=enemy._name;
        man.__gunPoseToken=token;
        man.__gunAimBasis={item:item,token:token,valid:true,plan:{}};
        s.weapon=item; s.poseToken=token; s.mode="长枪"; s.point.source="scope-auto";
        tip._x=109; tip._y=-77;
        var oldMap:Object=_root.collisionLayer;
        var oldFlag=_root._agentHarnessActive;
        _root._agentHarnessActive=true;
        var originWall:MovieClip=shape(library,"contactWall",110,198,4,4);
        var midWall:MovieClip=shape(library,"midWall",176,170,36,60);
        var rear:MovieClip=library.createEmptyMovieClip("backRow",library.getNextHighestDepth());
        rear._x=350; rear._y=rear.Z轴坐标=197; rear.hp=rear.hp满血值=10000000;
        rear.是否为敌人=true; rear.flags=0; rear.中心高度=75; rear.防御力=1; rear.重量=38;
        rear.等级=40;rear.躲闪率=0;rear.懒闪避=0;rear.damageTakenMultiplier=1;
        rear.魔法抗性={基础:0};rear.shield=enemy.shield;rear.dispatcher=new EventDispatcher();
        rear.area=shape(rear,"area",-40,-159,80,160);
        rear.aabbCollider=ColliderFactoryRegistry.getFactory("AABB").createFromUnitArea(rear);
        var periods:Array=[9,5,4,2,9,5,4,9,4,9,9,9];
        for (var i:Number=0;i<periods.length;i++) {
            var dir:Number=i>=4 && i<=6 ? -1 : 1;
            var pierce:Boolean=periods[i]==9;
            var blocked:Boolean=i==7 || i==8;
            var empty:Boolean=i==9;
            _root.collisionLayer=blocked ? originWall : (i==11 ? midWall : oldMap);
            hero.方向=dir<0 ? "左" : "右";
            skin._xscale=dir*100; skin._rotation=i==1 ? 0 : dir*2;
            enemy._x=dir*80; enemy._y=enemy.Z轴坐标=197; enemy.中心高度=75;
            enemy.area._x=dir*28; enemy.aabbCollider.updateFromUnitArea(enemy);
            var box:Object=enemy.aabbCollider;
            cacheRow=empty ? {data:[],leftValues:[],rightValues:[],rightMaxValues:[]}
                : {data:[enemy],leftValues:[box.left],rightValues:[box.right],rightMaxValues:[box.right]};
            var rearHP:Number=rear.hp;
            if (i>=10) {
                var back:Object=rear.aabbCollider;
                cacheRow={data:[enemy,rear],leftValues:[box.left,back.left],
                    rightValues:[box.right,back.right],rightMaxValues:[box.right,back.right]};
            }
            var props:Object={发射者:hero._name,是否为敌人:false,子弹速度:50,霰弹值:5,最小霰弹值:1,
                子弹种类:pierce ? "纵向机枪联弹-次级穿刺子弹" : "纵向机枪联弹-加强普通子弹",
                发射计划帧数:periods[i],子弹散射度:7,武器扩散倍率:1,子弹威力:100,伤害类型:"真伤",
                命中率:100,Z轴攻击范围:25,角度偏移:0,击倒率:10};
            man.子弹属性=props;
            var lock:Object=TacticalAimController.scopePoint(hero,enemy,props);
            s.point.worldX=lock.worldX; s.point.worldY=lock.worldY; s.point.worldZ=lock.worldZ;
            WeaponFireCore.updateMuzzlePosition(hero,tip,props);
            WeaponFireCore.applyAimingLogic(hero,"长枪",props,tip);
            var probe:Object=s.pendingScopeShot;
            var mx:Number=props.shootX, my:Number=props.shootY;
            // 两堵静态墙。旋转后的真实世界枪口 X=111.6，局部坐标 X=109 落在墙外。
            if (blocked) check(originWall.hitTest(mx,props.shootZ,true) && !originWall.hitTest(109,200,true),
                "wall covers measured muzzle "+i);
            if (i>=10) check(!midWall.hitTest(mx,props.shootZ,true) && midWall.hitTest(195,197,true),
                "wall separates the two targets "+i);
            TacticalAimController.muzzleRotation(hero,tip);
            TacticalAimController.finishScopeShot(hero,token,item,tip,props,probe);
            var label:String="birth-"+i;
            check(probe.side==-1 && probe.inside && probe.corrected && props.速度X*dir>0,label+" measured bore");
            check(props.shootX==mx && props.shootY==my && props.shootZ==200 && props.__tacticalDepth.z==197,label+" no rebase");
            var angle:Number=ShootingAngleCalculator.calculate(props,hero);
            BulletFactory.prepareBulletData(props,hero);
            var before:Number=enemy.hp;
            var b:Object=BulletFactory.createBullet(props,hero,angle);
            var g:ChainGroup=b.chainGroup;
            var framesRun:Number=0;
            while(framesRun<40 && !b.__chainDead) {
                _root.帧计时器.当前帧数++; framesRun++;
                ChainUnitManager.tick();
                if (framesRun==1 && !blocked) {
                    check(g.单元体列表[0].x==0 && g.盒x==0 && g.盒宽==0 && g.axialAdvance>=50,label+" first real unit");
                    check(g.count==1+Math.floor(4/periods[i]),label+" original fill schedule");
                }
                BulletQueueProcessor.processQueue();
                if (framesRun==1 && !blocked && !empty)
                    check(b.hitCount>0 && probe.updatesToHit==1 && probe.hitFrame==probe.firstFrame,label+" first contact");
                if (framesRun==2 && !blocked && !b.__chainDead && g.单元体列表.length>0)
                    check(g.单元体列表[0].x>0 || g.halfPierce!=null,label+" forward continuation");
            }
            trace("[CFN532_BIRTH] case="+i+" dir="+dir+" D="+periods[i]+" blocked="+blocked+" empty="+empty
                +" first="+(probe.hitFrame-probe.firstFrame)+" hits="+probe.hits+" used="+probe.used
                +" damage="+probe.damage+" born="+g.count+" end="+framesRun+" vx="+probe.launchX+" width="+probe.width
                +" mx="+mx+" rearLoss="+(rearHP-rear.hp));
            if (i>=10) check(probe.firstTarget==enemy._name && (i==10 ? rear.hp<rearHP : rear.hp==rearHP),
                label+" first target then unobstructed continuation only");
            if (blocked || empty) check(enemy.hp==before && b.hitCount==0,label+" no bypass");
            else check(enemy.hp<before && probe.damage>0 && probe.used==b.hitCount && b.hitCount<=(pierce ? 15 : 5),label+" real damage budget");
            check(b.__chainDead && ChainUnitManager.getActiveGroupCount()==0,label+" reclaimed");
            if (!b.__chainDead) b.removeMovieClip();
        }
        rear.dispatcher.destroy(); rear.removeMovieClip(); midWall.removeMovieClip();
        originWall.removeMovieClip(); _root.collisionLayer=oldMap;
        _root._agentHarnessActive=false;
        // 同一枪口与同一发射参数。AB/BA 配对只量末端判定及改向，去除预热，不代替整帧。
        var cost:Object={shootX:mx,shootY:my,shootZ:200,子弹速度:50,霰弹值:5,
            __tacticalDepth:{muzzleCandidate:true,frames:0.6,step:-5,targetKey:hero.攻击目标}};
        for (var k:Number=-2;k<24;k++) {
            var live:Boolean=(k&3)==1 || (k&3)==2;
            var start:Number=getTimer();
            for (var n:Number=0;n<512;n++) {
                cost.速度X=-50; cost.速度Y=-2;
                if (live) TacticalAimController.finishScopeShot(hero,token,item,tip,cost,null);
            }
            if (k>=0) trace("[CFN532_COST] pair="+Math.floor(k/2)+" live="+live+" n=512 ms="+(getTimer()-start));
            check(live ? cost.速度X>0 : cost.速度X<0,"measured branch "+k);
        }
        _root._agentHarnessActive=oldFlag;
        mount.removeMovieClip();
    }
    private static function verifyCrossCases():Void {
        check(results["flat-far"].segments==results["epsilon-plus"].segments
            && results["flat-far"].segments==results["epsilon-minus"].segments,"zero-degree coverage has no discontinuity");
        check(results["left-flat"].segments==results["left-epsilon-minus"].segments
            && results["left-flat"].segments==results["left-epsilon-plus"].segments,"180-degree coverage has no discontinuity");
        check(results["flat-mc"].segments==results["flat-far"].segments,"right MC and object coverage agree");
        check(results["left-mc"].segments==results["left-flat"].segments,"left MC and object coverage agree");
        check(results["tilt1-far"].segments==13 && results["tilt1-near"].segments==27,"existing non-horizontal baseline preserved");
        check(results["wide-target"].segments>results["flat-far"].segments && results["wide-target"].segments>24,"target size remains meaningful without a 24-hit hard cap");
        check(results["single-pierce-control"].segments==3,"ordinary piercing bullet behavior preserved");
        check(results["normal-chain-control"].segments==12,"non-piercing vertical chain budget preserved");
    }
    private static function cleanupCase():Void {
        if(projectile && typeof(projectile.removeMovieClip)=="function")projectile.removeMovieClip();
        if(hero){DressupInitializer.teardownLifeCycles(hero);hero.dispatcher.destroy();hero.buffManager.destroy();hero.removeMovieClip();}
        if(enemy){enemy.dispatcher.destroy();enemy.removeMovieClip();}
        ChainUnitManager.resetAll();projectile=null;hero=null;enemy=null;tasks=[];
    }
    private static function finish():Void {
        if(finished)return;finished=true;
        if(loadedWorld){
            cleanupCase();var queue:Object=BulletQueueProcessor,cache:Object=TargetCacheManager,resultType:Object=DamageResult;
            queue.activeQueues=saved.queues;queue.fakeUnits=saved.fake;queue.queueUIDs=saved.uids;queue._raySettleProbe=saved.probe;cache.acquireEnemyCache=saved.acquireEnemy;
            resultType.prototype.triggerDisplay=saved.display;saved.noise.randomFluctuation=saved.fluctuation;saved.rng.restoreState(saved.rngState);
            _root.帧计时器.eventBus.destroy();_root.gameworld=saved.world;_root.帧计时器=saved.clock;_root.暂停=saved.paused;_root.控制目标=saved.control;
            _root.collisionLayer=saved.collision;_root.Xmin=saved.xmin;_root.Xmax=saved.xmax;_root.Ymin=saved.ymin;_root.Ymax=saved.ymax;
            _root.随机偏移=saved.random;_root.对象浅拷贝=saved.copy;_root.子弹区域shoot传递=saved.shoot;_root.子弹属性初始化=saved.initBullet;
            _root.主角函数.获取装备主动战技种类=saved.getSkill;_root.装备生命周期函数.移除异常周期函数=saved.cleanup;
            _root.装备生命周期函数.喷气背包初始化=saved.jetInit;_root.装备生命周期函数.喷气背包周期=saved.jetCycle;_root.发布消息=saved.message;
            ItemUtil.itemDataDict=saved.items;ItemUtil.itemSetConfigDict=saved.sets;_root.__unified61World=saved.memoryWorld;
        }
        if(saved){var initApi:Object=org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;initApi.attributeMap=saved.attributeMap;}
        if(loader)loader.removeListener(listener);if(library)library.removeMovieClip();if(driver)driver.onEnterFrame=null;
        trace("VerticalPierceCoverageTest Checks Passed: "+passed);trace("VerticalPierceCoverageTest Checks Failed: "+failed);
        _root.verticalPierceCoverageComplete();if(driver)driver.removeMovieClip();
    }
}
