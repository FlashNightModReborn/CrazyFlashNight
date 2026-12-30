import org.flashNight.arki.spatial.move.GroundTargetMotion;
import org.flashNight.neur.Server.CombatMotionTelemetry;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.naki.DataStructures.Dictionary;

/** Published things0 timelines. The fixture supplies an in-memory arena and frame-latched keys. */
class org.flashNight.arki.spatial.move.GroundFollowAssetTest {
    private static var world:MovieClip, library:MovieClip, hero:MovieClip, driver:MovieClip, a:MovieClip, b:MovieClip;
    private static var loader:MovieClipLoader, listener:Object, previousKey:Function;
    private static var skill:String, scenario:String, started:Number, frame:Number, index:Number, failures:Number;
    private static var firstFrame:Number, completed:Boolean, ready:Boolean, attachPending:Boolean, eDown:Boolean, shiftDown:Boolean;
    private static var json:LiteJSON, targets:Array;

    public static function runAllTests():Void {
        ready=false; completed=false; frame=100; index=-1; failures=0; started=getTimer(); json=new LiteJSON();
        world=_root.createEmptyMovieClip("__followWorld",_root.getNextHighestDepth());
        library=world.createEmptyMovieClip("hero",world.getNextHighestDepth());
        driver=_root.createEmptyMovieClip("__followDriver",_root.getNextHighestDepth());
        loader=new MovieClipLoader(); listener={};
        listener.onLoadInit=function(mc:MovieClip):Void { GroundFollowAssetTest.loaded(mc); };
        listener.onLoadError=function(mc:MovieClip, reason:String):Void { GroundFollowAssetTest.finish(false,reason); };
        loader.addListener(listener);
        driver.onEnterFrame=function():Void { GroundFollowAssetTest.tick(); };
        loader.loadClip("../flashswf/arts/new/things0_arts.swf",library);
    }
    public static function loaded(mc:MovieClip):Void {
        mc.stop();
        mc._lockroot=false;
        var children:Array=[];
        for (var key:String in mc) if(typeof mc[key]=="movieclip" && mc[key]._parent===mc) children.push(mc[key]);
        for(var i:Number=0;i<children.length;i++) {
            children[i].swapDepths(mc.getNextHighestDepth()); children[i].removeMovieClip();
        }
        if(index==2){prepareActor(mc);return;}
        _root.gameworld=world; Dictionary.getStaticUID(world);
        _root.collisionLayer=world.createEmptyMovieClip("wall",world.getNextHighestDepth());
        _root.Xmin=0; _root.Xmax=1600; _root.Ymin=0; _root.Ymax=700;
        _root.控制目标="hero"; _root.互动键=69; _root.奔跑键=16;
        _root.技能函数={地面目标位移:org.flashNight.arki.spatial.move.GroundTargetMotion};
        _root.战技路由=_root.技能路由={动画完毕:function(action:MovieClip):Void {
            action.stop(); GroundFollowAssetTest.completed=true;
        }};
        _root.GameInput={snapshot:{inputFrameSeq:100,keyboardEpoch:1}};
        _root.server={currentFrame:100};
        _root.帧计时器={当前帧数:100,获取敌人缓存:function():Array {return GroundFollowAssetTest.targets;}};
        _root.子弹区域shoot传递=function(props:Object):Void { GroundFollowAssetTest.shoot(props); };
        previousKey=Key.isDown;
        var sampleKey:Function=function(vk:Number):Boolean {
            return vk==69 ? GroundFollowAssetTest.eDown : (vk==16 && GroundFollowAssetTest.shiftDown);
        };
        _global.ASSetPropFlags(Key, ["isDown"], 0, 7);
        Key.isDown=sampleKey;
        _global.ASSetPropFlags(Key, ["isDown"], 7, 0);
        if(Key.isDown!==sampleKey){finish(false,"input-facade");return;}
        a=enemy("nearest",410); b=enemy("strongest",650); targets=[a,b];
        prepareActor(mc);
    }
    private static function prepareActor(mc:MovieClip):Void {
        hero=mc;
        hero.hp=hero.hp满血值=100000; hero.是否为敌人=false; hero.方向="右"; hero.技能等级=1;
        hero.等级=60; hero.空手攻击力=500; hero.刀属性={power:200};
        hero.createEmptyMovieClip("area",5); hero.aabbCollider={updateFromUnitArea:function():Void {}};
        hero.移动=function(dir:String,step:Number):Void {
            if(dir=="右") this._x+=step; else if(dir=="左") this._x-=step;
            else { this.Z轴坐标+=(dir=="下" ? step : -step); this._y=this.Z轴坐标; }
        };
        hero.按距离索敌=_root.主角函数.按距离索敌;
        hero.dispatcher={publish:function(name:String, unit:MovieClip, other:MovieClip):Void {
            if(name=="aggroSet") unit.攻击目标=other._name;
        }};
        Dictionary.getStaticUID(hero);
        ready=true; nextCase();
    }
    private static function enemy(name:String,x:Number):MovieClip {
        var unit:MovieClip=world.createEmptyMovieClip(name,world.getNextHighestDepth());
        unit._x=x; unit._y=unit.Z轴坐标=230; unit.是否为敌人=true; unit.等级=1; unit.防御力=1;
        unit.dispatcher={publish:function():Void {}};
        unit.shield={absorbDamage:function(value:Number):Number { return value; },getStrength:function():Number{return 0;}};
        var area:MovieClip=unit.createEmptyMovieClip("area",1);
        area.beginFill(0); area.moveTo(-26,-90); area.lineTo(26,-90); area.lineTo(26,0); area.lineTo(-26,0); area.endFill();
        return unit;
    }
    private static function nextCase():Void {
        index++; if(index>=6){finish(failures==0,"done");return;}
        if(hero.man!=undefined) hero.man.removeMovieClip();
        skill=index<3 ? "追踪五连" : "兽王崩拳";
        var scenarios:Array=["death","shift-e","e-shift"]; scenario=scenarios[index%3];
        firstFrame=frame; completed=false;
        hero._x=210; hero._y=hero.Z轴坐标=230; hero.攻击目标=undefined;
        a.hp=a.hp满血值=scenario=="death" ? 1 : 45000; b.hp=b.hp满血值=100000;
        a._killed=b._killed=false;
        CombatMotionTelemetry.enableForTest(true); sampleInput();
        attachPending=true;
        trace("FOLLOW_ASSET_START "+json.stringifySafe({skill:skill,scenario:scenario,frame:frame,
            actor:hero._name,actorUID:hero.__dictUID,epoch:_root.GameInput.snapshot.keyboardEpoch}));
    }
    private static function startAction():Void {
        attachPending=false;
        var prefix:String=index<3 ? "战技容器-" : "技能容器-";
        var man:MovieClip=hero.attachMovie(prefix+skill,"man",0);
        if(!man || man._totalframes<40){finish(false,"linkage-"+skill+"-frames-"+man._totalframes);return;}
        trace("FOLLOW_ASSET_MOUNT "+json.stringifySafe({skill:skill,frames:man._totalframes,root:String(man._root),
            path:String(man),url:man._url,actor:String(hero),depth:man.getDepth()}));
        man.play();
    }
    private static function sampleInput():Void {
        var second:Boolean=frame-firstFrame>(skill=="追踪五连"?20:12);
        eDown=scenario=="shift-e" ? second : (scenario=="e-shift" && !second);
        shiftDown=scenario=="e-shift" ? second : (scenario=="shift-e" && !second);
        _root.GameInput.snapshot.inputFrameSeq=frame; _root.帧计时器.当前帧数=frame; _root.server.currentFrame=frame;
    }
    public static function shoot(props:Object):Void {
        var area:MovieClip=props.区域定位area;
        if(area==undefined || !props.motionEvidence) return;
        for(var i:Number=0;i<targets.length;i++) {
            var enemy:MovieClip=targets[i];
            if(!(enemy.hp>0) || !area.hitTest(enemy.area) || Math.abs(hero.Z轴坐标-enemy.Z轴坐标)>props.Z轴攻击范围) continue;
            // Real emitted area bounds and damage pipeline. Deterministic no-dodge fixture.
            var perTarget:Object={};
            for(var k:String in props) perTarget[k]=props[k];
            perTarget.伤害类型="真伤";
            var bullet:Object=BulletFactory.createSettlementBullet(perTarget,hero);
            BulletQueueProcessor.injectHit(bullet,hero,enemy,enemy._x,enemy._y,1,false);
        }
    }
    public static function tick():Void {
        if(getTimer()-started>90000){finish(false,"90s-timeout");return;}
        if(!ready)return;
        frame++; sampleInput();
        if(attachPending){startAction();return;}
        if(frame-firstFrame==9 || frame-firstFrame==44 || frame-firstFrame==75) {
            trace("FOLLOW_ASSET_FRAME "+json.stringifySafe({elapsed:frame-firstFrame,at:hero.man._currentframe,
                frames:hero.man._totalframes,seen:CombatMotionTelemetry.inspectForTest().queued,x:hero._x,hpA:a.hp,hpB:b.hp}));
        }
        if(frame-firstFrame>90){
            var pending:Array=CombatMotionTelemetry.inspectForTest().events;
            for(var j:Number=0;j<pending.length;j++) trace("FOLLOW_ASSET_EVENT "+json.stringifySafe(pending[j]));
            finish(false,"action-timeout-"+skill);return;
        }
        if(!completed)return;
        var rows:Array=CombatMotionTelemetry.inspectForTest().events;
        var p1:Object,p2:Object, recovered:Boolean=false, hit:Boolean=false, moved:Boolean=false, ended:Boolean=false;
        for(var i:Number=0;i<rows.length;i++){
            var row:Object=rows[i];
            trace("FOLLOW_ASSET_EVENT "+json.stringifySafe(row));
            if(row.kind=="selectFollowPhase") {if(row.phase=="p1")p1=row; else if(row.phase=="p2")p2=row;}
            if(row.result=="RECOVERED" && row.targetUID===b.__dictUID)recovered=true;
            if(row.result=="HIT" && row.damage>0)hit=true;
            if(row.result=="MOVED" && (row.startX!=row.endX||row.startZ!=row.endZ))moved=true;
            if(row.result=="COMPLETED")ended=true;
        }
        var expected1:Number=scenario=="e-shift"?b.__dictUID:a.__dictUID;
        var ok:Boolean=p1.result=="LOCKED" && p2.result=="LOCKED" && p1.targetUID===expected1 && p2.targetUID===b.__dictUID
            && p1.skill==skill && p2.skill==skill && p1.owner===p2.owner && p1.inputFrameSeq<p2.inputFrameSeq
            && p1.eDown==(scenario=="e-shift"?"true":"false") && p1.shiftDown==(scenario=="shift-e"?"true":"false")
            && p2.eDown==(scenario=="shift-e"?"true":"false") && p2.shiftDown==(scenario=="e-shift"?"true":"false")
            && p1.tracking!=p1.shiftDown && p2.tracking!=p2.shiftDown && hit && moved && ended
            && (scenario!="death" || (recovered && a.hp<=0));
        if(!ok)failures++;
        trace("FOLLOW_ASSET_END "+json.stringifySafe({skill:skill,scenario:scenario,ok:ok,hpA:a.hp,hpB:b.hp}));
        if(index==2) {
            // Replace only the local linkage dictionary. Keep the arena and key hook alive.
            ready=false;
            if(hero.man!=undefined) hero.man.removeMovieClip();
            if(!loader.loadClip("../flashswf/arts/new/things0_skills.swf",library)) finish(false,"load-skills");
            return;
        }
        nextCase();
    }
    public static function finish(ok:Boolean,reason:String):Void {
        if(previousKey!=undefined) {
            _global.ASSetPropFlags(Key, ["isDown"], 0, 7);
            Key.isDown=previousKey;
            _global.ASSetPropFlags(Key, ["isDown"], 7, 0);
        }
        CombatMotionTelemetry.resetForTest();delete driver.onEnterFrame;
        driver.removeMovieClip();world.removeMovieClip();
        trace("GroundFollowAssetTest "+(ok?"PASS":"FAIL")+" "+reason);_root.followAssetComplete();
    }
}
