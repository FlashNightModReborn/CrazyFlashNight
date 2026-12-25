import flash.filters.GlowFilter;
import org.flashNight.arki.weather.UnitMaskBridge;
class org.flashNight.arki.weather.UnitMaskBridgeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(value:Boolean,name:String):Void {
        if(value)passed++;else{failed++;trace("FAIL UnitMaskBridgeTest: "+name);}
    }
    private static function unit(parent:MovieClip,name:String,depth:Number,x:Number,y:Number):MovieClip {
        var u:MovieClip=parent.createEmptyMovieClip(name,depth);u.hp=100;u._x=x;u._y=y;
        var b:MovieClip=u.createEmptyMovieClip("man",1);
        b.beginFill(0x203040,100);b.moveTo(0,0);b.lineTo(20,0);b.lineTo(20,40);b.lineTo(0,40);b.lineTo(0,0);b.endFill();
        // Ground shadow and health bar live beside man and must not widen the box.
        var s:MovieClip=u.createEmptyMovieClip("shadow",2);
        s.beginFill(0,50);s.moveTo(-30,38);s.lineTo(50,38);s.lineTo(50,46);s.lineTo(-30,46);s.lineTo(-30,38);s.endFill();
        return u;
    }
    private static function safeWire(text:String):Boolean {
        for(var i:Number=0;i<text.length;i++){
            var c:Number=text.charCodeAt(i);
            if(c<32 || c>126)return false;
        }
        return true;
    }
    public static function runAllTests():Void {
        passed=0;failed=0;
        var world:MovieClip=_root.createEmptyMovieClip("unitMaskTestWorld",76551);
        world._x=10;world._y=20;world._xscale=world._yscale=100;
        var hero:MovieClip=unit(world,"hero",1,100,200);hero.是否为敌人=false;
        var foe:MovieClip=unit(world,"foe",2,300,210);foe.是否为敌人=true;
        var ally:MovieClip=unit(world,"ally",3,400,220);ally.是否为敌人=false;
        var neutral:MovieClip=unit(world,"neutral",4,500,230);
        check(UnitMaskBridge.classify(hero,hero)==0,"hero classified first even with faction field");
        check(UnitMaskBridge.classify(foe,hero)==2,"enemy flag maps to class 2");
        check(UnitMaskBridge.classify(ally,hero)==1,"friendly flag maps to class 1");
        check(UnitMaskBridge.classify(neutral,hero)==3,"missing faction maps to neutral class 3");
        var wire:String=UnitMaskBridge.serialize(hero,[foe,hero,ally,neutral],world,4321);
        var parts:Array=wire.split("|");
        check(parts.length==4 && parts[0]=="U1" && parts[1]=="4321","header carries protocol and source frame: "+wire);
        check(parts[2]=="4","hero plus three roster members, roster hero deduplicated: "+parts[2]);
        var items:Array=parts[3].split(";");
        check(items.length==4,"one entry per unit");
        check(items[0]=="99,199,121,241,0,1","hero first in world coordinates, outward integer box: "+items[0]);
        check(items[1]=="299,209,321,251,2,1","enemy entry: "+items[1]);
        check(items[2].split(",")[4]=="1" && items[3].split(",")[4]=="3","ally and neutral classes");
        check(safeWire(wire),"payload is printable ASCII without frame section separators");
        // Visibility, death and art presence.
        foe._visible=false;
        check(UnitMaskBridge.serialize(hero,[foe],world,1).split("|")[2]=="1","invisible unit excluded");
        foe._visible=true;foe.hp=0;
        check(UnitMaskBridge.serialize(hero,[foe],world,1).split("|")[2]=="1","dead unit excluded");
        foe.hp=100;
        var empty:MovieClip=world.createEmptyMovieClip("empty",9);empty.hp=100;empty.createEmptyMovieClip("man",1);
        check(UnitMaskBridge.serialize(hero,[empty],world,1).split("|")[2]=="1","empty art bounds excluded");
        var noArt:MovieClip=world.createEmptyMovieClip("noArt",10);noArt.hp=100;
        check(UnitMaskBridge.serialize(hero,[noArt],world,1).split("|")[2]=="1","unit without man excluded");
        // Camera culling uses the same gameworld transform as the frame camera.
        var far:MovieClip=unit(world,"far",11,4000,200);
        check(UnitMaskBridge.serialize(hero,[far],world,1).split("|")[2]=="1","offscreen unit excluded");
        world._x=-3600;
        var shifted:String=UnitMaskBridge.serialize(hero,[far],world,1);
        check(shifted.split("|")[2]=="1" && shifted.split("|")[3]=="3999,199,4021,241,3,1","camera pan admits unit and drops offscreen hero: "+shifted);
        world._x=10;world._xscale=world._yscale=200;
        var zoomed:String=UnitMaskBridge.serialize(hero,[],world,1);
        check(zoomed.split("|")[3]=="99,199,121,241,0,1","zoom keeps world-space coordinates: "+zoomed);
        world._xscale=world._yscale=100;
        var mirrored:MovieClip=unit(world,"mirror",12,600,200);mirrored._xscale=-100;
        var mirrorItem:Array=UnitMaskBridge.serialize(null,[mirrored],world,1).split("|")[3].split(",");
        check(mirrorItem[0]=="579" && mirrorItem[2]=="601","mirrored actor box is normalized: "+mirrorItem.join(","));
        check(UnitMaskBridge.serialize(null,[],world,1)=="U1|1|0|","empty roster serializes zero units");
        // Hard cap, hero priority.
        var crowd:Array=[];
        for(var n:Number=0;n<70;n++)crowd.push(unit(world,"crowd"+n,100+n,20+n*10,200));
        var capped:Array=UnitMaskBridge.serialize(hero,crowd,world,7).split("|");
        check(capped[2]=="64" && capped[3].split(";").length==64,"at most 64 units per frame");
        check(capped[3].split(";")[0].split(",")[4]=="0","hero keeps the first slot under the cap");
        check(UnitMaskBridge.serialize(hero,crowd,world,7).length<64*40,"bounded payload size");
        // Runtime facts used by the report: hidden descendants and filters.
        var probe:MovieClip=unit(world,"probe",300,700,200);
        var hidden:MovieClip=probe.man.createEmptyMovieClip("hiddenPart",5);
        hidden.beginFill(0xFF0000,100);hidden.moveTo(100,0);hidden.lineTo(120,0);hidden.lineTo(120,20);hidden.lineTo(100,20);hidden.lineTo(100,0);hidden.endFill();
        hidden._visible=false;
        var hiddenBounds:Object=probe.man.getBounds(world);
        probe.man.filters=[new GlowFilter(0xFFFFFF,1,16,16,2)];
        var glowBounds:Object=probe.man.getBounds(world);
        trace("UnitMaskBridge bounds evidence: hiddenChildXMax="+hiddenBounds.xMax+" glowXMax="+glowBounds.xMax
            +" plainXMax=720 hiddenIncluded="+(hiddenBounds.xMax>720)+" filterIncluded="+(glowBounds.xMax>hiddenBounds.xMax));
        check(glowBounds.xMax==hiddenBounds.xMax,"filters do not change vector bounds");
        // Production gate: inactive vision, missing separation and capability revocation send nothing.
        var oldWorld:MovieClip=_root.gameworld,oldTarget:String=_root.控制目标,oldColor:Object=_root.色彩引擎;
        var weather=org.flashNight.arki.render.WeatherParticleRenderer;
        var oldNative:Boolean=weather.hasNativeHost();
        var oldMask:Boolean=weather.supportsUnitMask();
        var rosterClass=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var oldRoster:Function=rosterClass.getCachedAll;
        _root.__unitMaskRoster=[foe,ally];_root.__unitMaskRosterCalls=0;
        rosterClass.getCachedAll=function(t:Object,i:Number):Array {
            _root.__unitMaskRosterCalls++;return _root.__unitMaskRoster;
        };
        _root.gameworld=world;_root.控制目标="hero";
        var sep:Object={Version:1,UnitSeparation:.6};
        var plain:Object={Version:1};
        _root.色彩引擎={视觉增强映射表:{sep:sep,plain:plain}};
        var manager=org.flashNight.arki.weather.WeatherSystem.getInstance().getNightVisionManager();
        var priorCfg:Object=manager.getRegistered();
        weather.setNativeEnabled(true);
        manager.register({视觉情况:"sep",最小启动亮度:0,最大启动亮度:4});manager.validate(7,hero);
        check(UnitMaskBridge.flush(55)==null,"inactive night vision sends nothing");
        check(_root.__unitMaskRosterCalls==0,"inactive night vision does not query the roster");
        manager.validate(0,hero);
        check(UnitMaskBridge.flush(55)==null && _root.__unitMaskRosterCalls==0,"legacy weather caps never append U1 to F8/F9");
        weather.setHostCapabilities(true,2);
        check(UnitMaskBridge.flush(55)==null,"unknown protocol never opts in");
        weather.setHostCapabilities(false,1);
        check(UnitMaskBridge.flush(55)==null,"disabled native host cannot opt in");
        weather.setHostCapabilities(true,1);
        var live:String=UnitMaskBridge.flush(55);
        check(live!=null && live.indexOf("U1|55|3|")==0,"active separation profile sends hero and roster: "+live);
        check(_root.__unitMaskRosterCalls==1,"active flush queries the shared roster once");
        check(UnitMaskBridge.flush(Number.NaN)==null && UnitMaskBridge.flush(-1)==null,"invalid frame identity sends nothing");
        manager.register({视觉情况:"plain",最小启动亮度:0,最大启动亮度:4});manager.validate(0,hero);
        check(UnitMaskBridge.flush(56)==null,"profile without UnitSeparation sends nothing");
        manager.register({视觉情况:"sep",最小启动亮度:0,最大启动亮度:4});manager.validate(0,hero);
        weather.setNativeEnabled(false);
        check(UnitMaskBridge.flush(57)==null,"native capability revocation sends nothing");
        weather.setNativeEnabled(true);
        check(UnitMaskBridge.flush(57)==null,"reconnect with legacy caps forgets previous U1");
        weather.setHostCapabilities(true,1);
        _root.控制目标="missingHero";
        check(UnitMaskBridge.flush(58)==null,"missing controlled hero sends nothing");
        manager.register(priorCfg);rosterClass.getCachedAll=oldRoster;weather.setHostCapabilities(oldNative,oldMask ? 1 : 0);
        _root.gameworld=oldWorld;_root.控制目标=oldTarget;_root.色彩引擎=oldColor;
        delete _root.__unitMaskRoster;delete _root.__unitMaskRosterCalls;
        world.removeMovieClip();
        trace("UnitMaskBridgeTest Tests Passed: "+passed);
        trace("UnitMaskBridgeTest Tests Failed: "+failed);
    }
}
