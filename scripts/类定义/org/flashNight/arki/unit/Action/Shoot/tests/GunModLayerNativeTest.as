import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.item.equipment.ModRegistry;
import org.flashNight.arki.unit.Action.Shoot.GunModLayer;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/** Focused RSL test. It owns an isolated actor, never player's items or world.
 * Gaps in the host's mod dictionary are filled just for synchronous drawing,
 * never by loading new mod data or replacing an existing registry entry. */
class org.flashNight.arki.unit.Action.Shoot.tests.GunModLayerNativeTest {
    private static var driver:MovieClip;
    private static var actor:MovieClip;
    private static var hand:MovieClip;
    private static var spare:MovieClip;
    private static var mode:String;
    private static var other:String;
    private static var role:String;
    private static var complete:Function;
    private static var startLive:Number;
    private static var stageIndex:Number;
    private static var held:Number;
    private static var stored:Number;
    private static var restored:Number;
    private static var retired:Number;
    private static var passed:Number;
    private static var failed:Number;

    private static function check(ok:Boolean,what:String):Void {
        if (ok) {passed++;return;}
        failed++;
        trace("[FAIL] GunModLayers "+mode+" "+what);
    }

    public static function runAllTests():Void {
        complete=_root.gunModPixelsComplete;
        passed=failed=held=stored=restored=retired=stageIndex=0;
        startLive=GunPartRig.counters().live;
        driver=_root.createEmptyMovieClip("__gunLayerNative",_root.getNextHighestDepth());
        driver._x=-2000;
        driver.onEnterFrame=function():Void {
            org.flashNight.arki.unit.Action.Shoot.tests.GunModLayerNativeTest.tick();
        };
    }

    private static function item(name:String):Object {
        var mods:Array=["KM型消声器","加长弹匣"];
        if (name=="M4A1") mods.push("战术手电");
        return {name:name,value:{level:1,shot:0,mods:mods}};
    }

    private static function attach(part:String,slot:String,depth:Number):MovieClip {
        var node:MovieClip=actor.man.createEmptyMovieClip(part,depth);
        var holder:MovieClip=node.createEmptyMovieClip("枪",1);
        if (part!="枪") {
            holder.__dressupSkinScaleX=-80;
            holder.__dressupSkinScaleY=80;
            node._rotation=part=="backLongGun" ? -80 : 97;
        }
        var skin:MovieClip=DressupReferenceManager.attach(holder,actor[slot+"_装扮"],"装扮",slot+"_引用");
        check(skin!=null && skin._parent===holder,"RSL linkage "+slot);
        return holder;
    }

    private static function setup(rifle:Boolean):Void {
        mode=rifle ? "长枪" : "手枪";
        other=rifle ? "手枪" : "长枪";
        role=rifle ? "holsterPrimary" : "backLongGun";
        actor=driver.createEmptyMovieClip("actor",1);
        actor.攻击模式=mode;
        actor.syncRefs={};
        actor.dressupRegistry={};
        actor.长枪=item("M4A1");actor.手枪=item("Glock 18");
        actor.长枪_装扮="枪-长枪-M4A1";
        actor.手枪_装扮="枪-手枪-Glock 18";
        actor.createEmptyMovieClip("man",1);
        var token:Object={actor:actor,mode:mode,retired:false};
        actor.man.__persistentGunMode=mode;
        actor.man.__gunPoseToken=actor.__persistentGunToken=token;
        hand=attach("枪",mode,1);
        spare=attach(role,other,2);
    }

    // Sample the rendered parent, beyond the original weapon's muzzle. The
    // skin's own negative scale must also be present on the sibling layer.
    private static function sample(holder:MovieClip,skin:MovieClip,group:MovieClip):Void {
        var q:MovieClip=group.muzzleDevice;
        check(q!=null && q.__boreLength==68,"missing suppressor");
        if (!q) return;
        var pin:Object={x:46,y:1};
        q.localToGlobal(pin);holder.globalToLocal(pin);
        var ref:Object={x:q._x+46*q._xscale/100,y:q._y+q._yscale/100};
        skin.localToGlobal(ref);holder.globalToLocal(ref);
        check(Math.abs(pin.x-ref.x)<0.3 && Math.abs(pin.y-ref.y)<0.3,"attachment matrix");
        var image:BitmapData=new BitmapData(12,12,true,0);
        var view:Matrix=new Matrix(2,0,0,2,6-2*pin.x,6-2*pin.y);
        var visible:Boolean=group._visible;
        try {
            image.draw(holder,view);
            check((image.getPixel32(6,6)>>>24)>180,"parent lacks projected suppressor pixels");
            group._visible=false;
            image.fillRect(image.rectangle,0);
            image.draw(holder,view);
            check((image.getPixel32(6,6)>>>24)<16,"duplicate or stale attachment layer");
        } finally {
            group._visible=visible;
            image.dispose();
        }
    }

    private static function exercise():Void {
        var skin:MovieClip=hand.装扮;
        var stuck:MovieClip=spare.装扮;
        var own:Object=skin.__dressupPlacementIdentity;
        var backup:Object=stuck.__dressupPlacementIdentity;
        var carry:Object=backup.__staticGun;
        var pin:MovieClip=skin.枪口位置;
        var x:Number=pin._x;var y:Number=pin._y;
        var ox:Number=stuck.枪口位置._x;var oy:Number=stuck.枪口位置._y;
        check(actor[mode+"_引用"]===skin && actor[other+"_引用#"+role]===stuck,"slot route");
        check(carry!=null && carry.root._parent===spare && carry.modExtra!=null,"stored root and extension");
        check(!stuck.手电口.__gunAtlasOutlet && !stuck.激光发射器.__gunAtlasOutlet,"stored light ownership");
        check(GunPartRig.counters().live==startLive,"static bitmap created");
        sample(spare,stuck,carry.modLayer);
        stored++;

        var p:Object=GunPartRig.bind(actor,mode,skin);
        check(p!=null && p.texture!=null && !own.__staticGun && hand.__gunStaticMods==null,"dynamic takeover");
        check(p.modExtra._parent===p.mag,"extension must follow magazine");
        if (mode=="长枪") check(skin.手电口.__gunAtlasOutlet===true,"held light outlet");
        check(GunPartRig.bind(actor,mode,skin)===p && GunPartRig.counters().live==startLive+1,"idempotent bind");
        sample(hand,skin,p.modLayer);
        held++;

        DressupReferenceManager.setPersistentRoleVisible(actor,role,false);
        check(!spare._visible && !actor[other+"_引用#"+role],"closed storage role");
        actor[other].value.mods[0]="脉冲式惯性阻尼器";
        DressupReferenceManager.setPersistentRoleVisible(actor,role,true);
        check(spare._visible && backup.__staticGun.modLayer.muzzleDevice.__boreLength==36,"stored edit on reveal");
        check(stuck.枪口位置._x==ox && stuck.枪口位置._y==oy,"storage wrote native marker");
        actor[mode].value.mods[0]="脉冲式惯性阻尼器";
        GunModLayer.syncUnitSlot(actor,mode);
        check(p.modLayer.muzzleDevice.__boreLength==36 && skin.枪口位置===pin,"live edit");
        GunPartRig.release(skin);
        check(!skin.__gunParts && own.__staticGun.root._parent===hand && !p.texture,"downgrade");
        check(Math.abs(pin._x-x)<0.06 && Math.abs(pin._y-y)<0.06 && !skin.手电口.__gunAtlasOutlet,"restore native outlets");
        actor[mode].value.mods=[];
        GunModLayer.syncUnitSlot(actor,mode);
        check(!own.__staticGun && !hand.__gunStaticMods,"removal of last mod");
        actor[mode].value.mods=["KM型消声器","加长弹匣"];
        GunModLayer.syncUnitSlot(actor,mode);
        check(own.__staticGun.modExtra!=null,"reinstall on same holder");
        sample(hand,skin,own.__staticGun.modLayer);
        restored++;
        p=GunPartRig.bind(actor,mode,skin);
        check(p!=null && p.texture!=null && !own.__staticGun,"second takeover");
        retire();
        check(!own.__gunWear && !backup.__gunWear && !own.__gunArt && !backup.__staticGun && p.texture==null,
            "owner survived retirement");
    }

    private static function retire():Void {
        var token:Object=actor.__persistentGunToken;
        if (token!=null && !token.retired) {
            token.retired=true;
            DressupReferenceManager.retirePersistentMan(actor,token);
            check(GunPartRig.counters().live==startLive,"unreleased bitmap");
            check(hand.__gunStaticMods==null && spare.__gunStaticMods==null,"orphan static holder");
            retired++;
        }
    }

    public static function tick():Void {
        var names:Array=["KM型消声器","脉冲式惯性阻尼器","加长弹匣","战术手电"];
        var tags:Array=["枪口","枪口","弹匣","侧导轨"];
        var dict:Object=ModRegistry.getModDict();
        var injected:Array=[];
        var i:Number;
        try {
            for (i=0;i<names.length;i++) {
                if (dict[names[i]]==undefined && !dict.hasOwnProperty(names[i])) {
                    injected[i]={name:names[i],tagValue:tags[i]};
                    dict[names[i]]=injected[i];
                }
            }
            if (stageIndex%2==0) setup(stageIndex==0);
            else exercise();
        } catch (failure) {
            check(false,"exception "+failure);
        } finally {
            for (i=0;i<names.length;i++) {
                if (injected[i]!=undefined && dict[names[i]]===injected[i]) delete dict[names[i]];
            }
        }
        if (stageIndex%2==1) {
            retire();
            actor.removeMovieClip();
            actor=hand=spare=null;
        }
        stageIndex++;
        if (stageIndex>=4) {
            delete driver.onEnterFrame;
            driver.removeMovieClip();
            driver=null;
            check(held==2 && stored==2 && restored==2 && retired==2,"incomplete transitions");
            trace("[GunModLayers] SUMMARY held="+held+" stored="+stored+" restored="+restored+" retired="+retired+" passed="+passed+" failed="+failed);
            var next:Function=complete;
            complete=null;
            next();
        }
    }
}
