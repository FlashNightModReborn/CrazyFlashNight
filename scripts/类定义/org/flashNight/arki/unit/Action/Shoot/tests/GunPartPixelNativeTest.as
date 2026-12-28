import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.corpse.DeathEffectRenderer;
import org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;

/** Composite the actual RSL skin + sibling layers, never the moving plate in isolation.
 * The displacements below deliberately exceed a reload stroke to isolate both apertures.
 * No combat state, inventory, or game save is required. */
class org.flashNight.arki.unit.Action.Shoot.tests.GunPartPixelNativeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var seen:Number;
    private static var tested:Number;
    private static var jobs:Array;
    private static var driver:MovieClip;
    private static var owner:MovieClip;
    private static var holder:MovieClip;
    private static var skin:MovieClip;
    private static var label:String;
    private static var callback:Function;
    private static var batchFixture:Array;
    private static var batchMode:Boolean;
    private static var seriesFixture:Array;
    private static var seriesMode:Boolean;
    private static var mechanisms:Object;
    private static var kinds:Number;
    private static var hidden:Number;
    private static var calibrated:Number;
    private static var boreRestored:Number;
    private static var boreErrors:Number;
    private static var startUsage:Object;
    private static var leaseChecks:Number;
    private static var leaseErrors:Number;
    private static var confirmTest:Object;

    private static function leaseCheck(ok:Boolean,what:String):Void {
        leaseChecks++;
        if (ok) return;
        leaseErrors++;
        trace("[FAIL] GunArtLeases "+label+" "+what);
    }

    private static function check(ok:Boolean,what:String):Void {
        if(ok) {passed++;return;}
        failed++;
        trace("[FAIL] GunPartPixels "+label+" "+what);
    }
    public static function runAllTests():Void {
        passed=failed=seen=tested=0;dropJobs=null;
        startUsage=GunPartRig.counters();
        leaseChecks=leaseErrors=0;
        callback=_root.gunPartPixelsComplete;
        batchFixture=_root.__gunBatch32Fixture;
        delete _root.__gunBatch32Fixture;
        batchMode=seriesMode=false;
        seriesFixture=_root.__gunSeriesFixture;
        delete _root.__gunSeriesFixture;
        calibrated=boreRestored=boreErrors=0;
        label="host";
        check(_root.__appearanceEquipmentRsl!=undefined && _root.__cadenceRsl!=undefined,"missing RSL imports");
        // Columns: linkage, unmoved body reference, probes (role, x, y), optional live clip, frame count.
        // Probe positions are inside opaque source artwork, away from polygon edges and magazine lips.
        jobs=[
            ["枪-长枪-M4A1",[7.6,-39],[["mag",50.1,12.5],["port",43.1,-39.6],["bolt",-20.9,-48]]],
            ["枪-长枪-AK47",[-103.4,-8.6],[["mag",47.1,-2.6],["bolt",49.1,-22.6]]],
            ["枪-手枪-Glock 18",[-9.1,-4.1],[["mag",-20.1,47.4],["bolt",35.4,-28.6]]],
            ["枪-手枪-Mossberg500",[76.8,-28.9],[["pump",151.8,-20.4]]],
            ["枪-手枪-P90",[-80.3,-2.3],[["mag",-26.3,-33.8],["bolt",59.2,-19.8]],"弹匣",50],
            ["枪-长枪-M249",[-153.1,-15.3],[["mag",51.9,25.2],["bolt",19.9,-36.8],["belt",50.4,-37.3],["cover",25.9,-59.3]],"动画",4]
        ];
        driver=_root.createEmptyMovieClip("__gunPixelsDriver",30310);
        driver.onEnterFrame=function():Void {
            org.flashNight.arki.unit.Action.Shoot.tests.GunPartPixelNativeTest.tick();
        };
    }

    // Preserve the original sampling origin for the pilot fixtures. Only
    // placements outside this canvas require the extended probe window.
    private static var viewX:Number;
    private static var viewY:Number;
    private static function capture():BitmapData {
        var image:BitmapData=new BitmapData(viewX==400 ? 1100 : 1512,viewY==200 ? 760 : 846,true,0);
        image.draw(holder,new Matrix(2,0,0,2,viewX,viewY));
        return image;
    }
    private static function pixel(image:BitmapData,x:Number,y:Number):Number {
        return image.getPixel32(Math.round(viewX+2*x),Math.round(viewY+2*y));
    }
    private static function similar(src:Number,dst:Number):Boolean {
        return (dst>>>24)>=185 && Math.abs((src&255)-(dst&255))<=42
            && Math.abs(((src>>8)&255)-((dst>>8)&255))<=42
            && Math.abs(((src>>16)&255)-((dst>>16)&255))<=42;
    }
    private static function sample(row:Array,before:BitmapData,moved:BitmapData,after:BitmapData):Void {
        var x:Number=row[1],y:Number=row[2];
        var opaque:Number=0,clearCount:Number=0,present:Number=0,restored:Number=0,colour:Number=0;
        for(var i:Number=-1;i<=1;i++) for(var j:Number=-1;j<=1;j++) {
            var px:Number=x+i/2, py:Number=y+j/2;
            var src:Number=pixel(before,px,py);
            var gap:Number=pixel(moved,px,py);
            var dst:Number=pixel(moved,px,py+176);
            var resetPixel:Number=pixel(after,px,py);
            if((src>>>24)>=185) {
                opaque++;
                if((gap>>>24)<=8) clearCount++;
                if((dst>>>24)>=185) present++;
                if(similar(src,dst)) colour++;
            }
            if(src==resetPixel && pixel(after,px,py+176)==0) restored++;
        }
        if (opaque<5 || clearCount!=opaque || present<opaque-1 || colour<Math.ceil(opaque*0.55) || restored!=9) {
            trace("[GunRasterDiff] "+label+" "+row[0]+" input="+x+","+y+" offset="+viewX+","+viewY+
                  " base="+pixel(before,x,y).toString(16)+" displaced="+pixel(moved,x,y+176).toString(16)+
                  " texture="+skin.__gunParts.texture.width+"x"+skin.__gunParts.texture.height);
        }
        var key:String=row[0];
        if(!seriesMode || opaque<5 || clearCount!=opaque || present<opaque-1 || colour<Math.ceil(opaque*0.55) || restored!=9)
            trace("[GunPartPixels] "+label+" "+key+" src="+opaque+" hole="+clearCount+" moved="+present+" match="+colour+" restored="+restored);
        check(opaque>=5,key+" native sample missing");
        check(clearCount==opaque && opaque>0,key+" residue in aperture");
        check(present>=opaque-1 && colour>=Math.ceil(opaque*0.55) && opaque>0,key+" moving bitmap missing or different");
        check(restored==9,key+" reset mismatch");
        tested++;
    }
    // Inspect the production composite separately from the mask-only sample.
    // The bolt and port reveal dark receiver walls. The old magazine must be gone.
    private static function checkInterior(p:Object,probes:Array,cx:Number,cy:Number,ctrl:Number):Void {
        var composite:BitmapData=capture();
        check(pixel(composite,cx,cy)==ctrl,"recess overpainted the fixed body");
        for(var i:Number=0;i<probes.length;i++) {
            var probe:Array=probes[i];
            var colour:Number=pixel(composite,probe[1],probe[2]);
            if(probe[0]=="mag") check((colour>>>24)<=8,"old magazine covered by false backing");
            else if(probe[0]=="bolt" && (p.profile.externalBolt || p.profile.mechanism=="grip")) {
                // The cut can expose a barrel, never the old solid black slide.
                var tip:Object=p.profile.anchors.muzzle.visualTip;
                var behind:Boolean=p.innerBarrel && Math.abs(probe[2]-tip.y)<3.2 &&
                    probe[1]>tip.x-p.profile.anchors.chargingHandle.pullTravelPx-4 && probe[1]<tip.x+1;
                check(((colour>>>24)<=8 || behind) && (colour&0xFFFFFF)!=0x141519,"spurious exterior bolt backing");
            }
            else check((colour>>>24)>=230 && (colour&0xFFFFFF)==0x141519,
                probe[0]+" interior absent or wrong colour "+colour.toString(16));
        }
        composite.dispose();
    }

    // The original R3 fifth rifle group. These expectations are independent
    // of the runtime-converted profiles and the placement's output fields.
    private static function referenceBore(id:String):Array {
        if(id=="枪-长枪-M1A1SMG") return [166.05,-68.4,166.8,-42];
        if(id=="枪-长枪-MP40BLACK") return [185.55,-68.4,191.3,-44];
        if(id=="枪-长枪-PP1901") return [179.55,-67.4,181.1,-39.5];
        return null;
    }
    private static function verifyBore(marker:MovieClip,bore:Array,offset:Number,phase:String):Void {
        if(bore==null) return;
        var ok:Boolean=skin.枪口位置===marker && marker._parent===skin &&
            Math.abs(marker._x-bore[offset])<=0.06 && Math.abs(marker._y-bore[offset+1])<=0.06;
        if(!ok && !seriesMode) boreErrors++;
        check(ok,phase+" marker at "+marker._x+","+marker._y+" expected "+bore[offset]+","+bore[offset+1]);
    }
    private static function checkColumn(p:Object,length:Number):Void {
        check(p.column!=null && !p.column._visible && p.profile.hiddenLength==length,"hidden magazine not parked");
        if(p.column==null) return;
        // Probe the independent stem in the moving subtree. It is intentionally
        // absent from the native skin and must not count as a cut in that skin.
        var view:Matrix=new Matrix(1,0,0,1,120,120);
        var before:BitmapData=new BitmapData(240,240,true,0);
        before.draw(p.mag,view);
        p.column._visible=true;
        var after:BitmapData=new BitmapData(240,240,true,0);
        after.draw(p.mag,view);
        var range:Object=bounds(after);
        var extra:Number=0;
        for(var y:Number=range.y;y<range.y+range.height;y+=2)
            for(var x:Number=range.x;x<range.x+range.width;x+=2)
                if((before.getPixel32(x,y)>>>24)<20 && (after.getPixel32(x,y)>>>24)>140) extra++;
        check(extra>=4,"hidden magazine failed to extend "+extra);
        before.dispose();after.dispose();
        hidden++;
    }
    private static function exercise(job:Array):Void {
        var slot:String=label.indexOf("枪-长枪-")==0 ? "长枪" : "手枪";
        if(seriesMode) slot=job[4];
        owner[slot+"_引用"]=skin;
        skin.__dressupPlacementIdentity={};skin.__gunAtlasId=label;
        var marker:MovieClip=skin.枪口位置;
        var bore:Array=seriesMode ? job[7] : referenceBore(label);
        verifyBore(marker,bore,0,"native");
        var sub:MovieClip;
        if(!seriesMode && job.length>3) {
            sub=skin[job[3]];
            check(sub!=null && sub._totalframes==job[4],"native child timeline "+job[3]);
        }
        var sampleStart:Object=GunPartRig.counters();
        var p:Object=GunPartRig.bind(owner,slot,skin);
        check(p!=null && p.texture!=null && p.skin===skin,"native bind and texture");
        if(p==null || p.texture==null) return;
        verifyBore(marker,bore,2,"calibrated");
        check(GunPartRig.bind(owner,slot,skin)===p,"bind should reuse the same placement");
        verifyBore(marker,bore,2,"repeat bind");
        var live:Object=GunPartRig.counters();
        leaseCheck(live.live==sampleStart.live+1 && live.bytes-sampleStart.bytes==p.texture.width*p.texture.height*4,
            "unexpected resident size after rebind");
        leaseCheck(p.owner.__gunArt===p && p.lease.image===p.texture && owner.__gunArtSlots[slot]===p,
            "missing ownership link");
        if(!seriesMode && bore!=null) {
            calibrated++;
            trace("[GunBorePixels] "+label+" native="+p.nativeX+","+p.nativeY+" calibrated="+marker._x+","+marker._y);
        }
        if(seriesMode && job[5]=="pilot") {
            check(!p.profile.series && label=="枪-长枪-M4A1狱火","wrong pilot variant");
        } else if(seriesMode) {
            check(p.profile.series && p.profile.mechanism==job[5],"wrong mechanism "+p.profile.mechanism);
            if(mechanisms[job[5]]!=true) {mechanisms[job[5]]=true;kinds++;}
        }
        var probes:Array=job[2];
        viewX=400;viewY=200;
        for (var sampleIndex:Number=-1;sampleIndex<probes.length;sampleIndex++) {
            var vx:Number=sampleIndex<0 ? job[1][0] : probes[sampleIndex][1];
            var vy:Number=sampleIndex<0 ? job[1][1] : probes[sampleIndex][2];
            if (vx<-198 || vx>348) viewX=700;
            if (vy<-98 || vy>102) viewY=250;
        }
        check(p.profile.cuts.length==(seriesMode ? job[3] : probes.length),"missing/extra cut");
        if(sub!=null) sub.gotoAndStop(2);
        var before:BitmapData=capture();
        GunPartRig.pose(p,true);
        check(p.active && p.inside._visible,"active production pose");
        if(!seriesMode && job.length>3) check(skin[job[3]]===sub && sub._currentframe==2,"live clip replaced or rewound");
        // A recess legitimately fills part of the original hole. Isolate the skin's mask
        // for one capture only. Keep all plates enabled and do not modify the mask itself.
        p.inside._visible=false;
        var i:Number;
        var movedRoles:Object={};
        for(i=0;i<probes.length;i++) {
            var role:String=probes[i][0];
            if(movedRoles[role]===true) continue;
            movedRoles[role]=true;
            var clip:MovieClip=p[role];
            check(clip.plate._visible,"plate hidden "+probes[i][0]);
            clip._y+=176;
        }
        var pump:Boolean=label=="枪-手枪-Mossberg500";
        if(pump) {
            check(p.shell!=null && !p.shell._visible,"shell starts hidden");
            p.shell._x=70;p.shell._y=98;p.shell._visible=true;
        }
        var moved:BitmapData=capture();
        var cx:Number=job[1][0],cy:Number=job[1][1];
        var ctrl:Number=pixel(before,cx,cy);
        check((ctrl>>>24)>=185 && pixel(moved,cx,cy)==ctrl,"mask removed or covered the static receiver");
        if(pump) {
            var red:Number=pixel(moved,70,98);
            var brass:Number=pixel(moved,61,96);
            check((red>>>24)>200 && ((red>>16)&255)>(red&255)+75,"missing red cartridge body");
            check((brass>>>24)>200 && ((brass>>8)&255)>(brass&255)+36,"missing brass cartridge rim");
            p.shell._visible=false;
        }
        p.inside._visible=true;
        if(batchMode) checkInterior(p,probes,cx,cy,ctrl);
        if(seriesMode && job[6]>0) checkColumn(p,job[6]);
        GunPartRig.pose(p,false);
        if(seriesMode && job[6]>0) check(!p.column._visible,"hidden column survived neutral reset");
        var after:BitmapData=capture();
        check(!p.active && !p.inside._visible && pixel(after,cx,cy)==ctrl,"neutral state lost");
        if(pump) check(pixel(after,70,98)==0,"cartridge remains");
        for(i=0;i<probes.length;i++) sample(probes[i],before,moved,after);
        before.dispose();moved.dispose();after.dispose();
        check(skin.枪口位置===marker && owner[slot+"_引用"]===skin,"native references changed");
        // Release an active mask, then reuse the same skin with a distinct placement token.
        GunPartRig.pose(p,true);
        GunPartRig.release(skin);
        verifyBore(marker,bore,0,"active release");
        check(skin.__gunParts==undefined && p.texture==null && holder.__gunPartsLayer==undefined,"release retained layer or bitmap");
        skin.__dressupPlacementIdentity={};
        var next:Object=GunPartRig.bind(owner,slot,skin);
        check(next!=null && next!==p && next.owner!==p.owner,"could not rebind after release");
        verifyBore(marker,bore,2,"new placement");
        GunPartRig.pose(next,true);
        GunPartRig.pose(p,false);
        check(next.active && next.inside._visible && skin.__gunParts===next,"old reference interfered");
        GunPartRig.releaseOwned(p,false);
        leaseCheck(next.texture!=null && next.active && next.lease.image===next.texture,"stale owner reclaimed replacement");
        GunPartRig.releaseIdentity(skin.__dressupPlacementIdentity);
        GunPartRig.releaseOwned(next,true);
        var sampleEnd:Object=GunPartRig.counters();
        leaseCheck(sampleStart.live==sampleEnd.live && sampleStart.bytes==sampleEnd.bytes &&
            sampleEnd.created-sampleStart.created==2 && sampleEnd.freed-sampleStart.freed==2,
            "lease leak or double-free after replacement");
        verifyBore(marker,bore,0,"final release");
        if(!seriesMode && bore!=null) boreRestored++;
        var finalPixels:BitmapData=capture();
        check((pixel(finalPixels,probes[0][1],probes[0][2])>>>24)>185 && pixel(finalPixels,cx,cy)==ctrl,"active release left a mask");
        finalPixels.dispose();
        seen++;
    }
    // R2 uses a fresh synthetic world per case and live RSL weapons. The static
    // map layer is inspected independently of the airborne MovieClips.
    private static var saved:Object;
    private static var dropJobs:Array;
    private static var world:MovieClip;
    private static var foreign:MovieClip;
    private static var settled:Number;
    private static var refused:Number;
    private static var swapped:Number;
    private static var rightX:Number;
    private static var rightY:Number;
    private static var rightEnd:Number;

    private static function startDrops():Void {
        saved={world:_root.gameworld,stamp:_root.add2map4,visual:_root.是否视觉元素,pause:_root.暂停,
            enabled:DeathEffectRenderer.isEnabled};
        _root.暂停=false;_root.是否视觉元素=true;
        DeathEffectRenderer.isEnabled=true;
        _root.add2map4=DeathEffectRenderer.renderExactCorpse;
        passed=failed=settled=refused=swapped=0;
        if(batchMode) {
            dropJobs=batchFixture[1];
            check(dropJobs.length==6,"missing batch drops");
            return;
        }
        // Linkage, slot, signed facing, known R1 point, expected behaviour.
        dropJobs=[
            ["枪-长枪-M4A1","长枪",1,50.1,12.5,"land"],
            ["枪-长枪-M4A1","长枪",-1,50.1,12.5,"land"],
            ["枪-长枪-AK47","长枪",1,47.1,-2.6,"land"],
            ["枪-手枪-Glock 18","手枪",1,-20.1,47.4,"land"],
            ["枪-手枪-Glock 18","手枪2",-1,-20.1,47.4,"land"],
            ["枪-手枪-P90","手枪",1,-26.3,-33.8,"land"],
            ["枪-长枪-M249","长枪",-1,51.9,25.2,"land"],
            ["枪-手枪-Mossberg500","手枪",1,0,0,"refuse"],
            ["枪-长枪-AK47","长枪",-1,47.1,-2.6,"swap"]
        ];
    }

    private static function makeWorld(key:String,depth:Number):MovieClip {
        var w:MovieClip=_root.createEmptyMovieClip(key,depth);
        w.__combatAdmitted=true;w.__stageReturnWorldIdentity={};
        w._x=21;w._y=15;w._xscale=90;w._yscale=90;
        w.createEmptyMovieClip("效果",1);
        var layer:MovieClip=w.createEmptyMovieClip("deadbody",2);
        layer.layers=[null,null,new BitmapData(800,600,true,0)];
        return w;
    }

    private static function picture(mc:MovieClip):BitmapData {
        var pic:BitmapData=new BitmapData(800,600,true,0);
        pic.draw(mc);
        return pic;
    }
    private static function bounds(pic:BitmapData):Object {
        return pic.getColorBoundsRect(0xFF000000,0,false);
    }
    private static function inkHash(pic:BitmapData):Number {
        var b:Object=bounds(pic);
        var total:Number=0;
        for(var y:Number=b.y;y<b.y+b.height;y+=2) for(var x:Number=b.x;x<b.x+b.width;x+=2)
            total=(total*31+(pic.getPixel32(x,y)>>>0)+x+y*800)%1000000007;
        return total;
    }
    private static function blankEffects(w:MovieClip):Boolean {
        var pic:BitmapData=picture(w.效果);
        var empty:Boolean=bounds(pic).width==0;
        pic.dispose();
        return empty;
    }
    private static function checkStamp(start:Object,job:Array):Void {
        var map:BitmapData=world.deadbody.layers[2];
        var flight:Object=GunMagazineDrop.inspect(world);
        check(flight.active==1 && bounds(map).width==0,"airborne inventory or early stamp");
        var baseFrame:Number=isFinite(_root.server.gameFrame) ? _root.server.gameFrame : 0;
        _root.暂停=true;
        GunMagazineDrop.step(world,baseFrame+1);
        _root.暂停=false;
        var idle:Object=GunMagazineDrop.inspect(world);
        check(idle.x==start.x && idle.y==start.y && idle.angle==start.angle,"pause advanced drop");
        for(var i:Number=1;i<=90;i++) {
            GunMagazineDrop.step(world,baseFrame+i);
            if(i==55) {
                var settledView:Object=GunMagazineDrop.inspect(world);
                leaseCheck(settledView.impacts==1 && settledView.stamped==0 && settledView.active==1 &&
                           bounds(map).width==0 && !blankEffects(world),"stamp before magazine commit");
                confirmTest.decal.state=1;
            }
            if(i==4) {
                var state:Object=GunMagazineDrop.inspect(world);
                check(state.active==1 && (Math.abs(state.x-start.x)>1 || Math.abs(state.y-start.y)>1),
                    "released magazine did not move");
                GunMagazineDrop.step(world,baseFrame+i);
                var again:Object=GunMagazineDrop.inspect(world);
                check(again.x==state.x && again.y==state.y && again.angle==state.angle,"same-frame double update");
                check(!blankEffects(world) && bounds(map).width==0,"flight lost or prematurely baked");
            }
        }
        var endState:Object=GunMagazineDrop.inspect(world);
        var ink:Object=bounds(map);
        var floorY:Number=ink.y+ink.height;
        trace("[GunMagazinePixels] "+label+" floor="+floorY+" stamped="+endState.stamped+" ground="+endState.ground+
            " start="+start.x+","+start.y+" end="+endState.x+","+endState.y+" ink="+ink.width+"x"+ink.height);
        check(endState.active==0 && endState.landed==1 && endState.stamped==1 && endState.released==1 && endState.recycled==1,
            "expected one landing and no live drops");
        check(ink.width>=4 && ink.height>=4 && Math.abs(floorY-400)<=3.5,"stamp does not contact ground");
        check(blankEffects(world),"airborne duplicate remained");
        var signature:Number=inkHash(map);
        GunMagazineDrop.step(world,baseFrame+91);
        GunMagazineDrop.step(world,baseFrame+92);
        check(signature!=0 && inkHash(map)==signature && GunMagazineDrop.inspect(world).stamped==1,"stamp changed after rest");
        if(job[0]=="枪-长枪-M4A1") {
            if(job[2]>0) rightEnd=endState.x-start.x;
            else check((endState.x-start.x)*rightEnd<0,"mirrored throw drifted toward the same side");
        }
        settled++;
    }
    private static function crossWorld():Void {
        foreign=makeWorld("__gunPixelOtherMap",30480);
        _root.gameworld=foreign;
        for(var i:Number=1;i<=90;i++) {
            GunMagazineDrop.step(foreign,i);
        }
        var other:Object=GunMagazineDrop.inspect(foreign);
        check(other.active==0 && other.stamped==0 && other.released==0,"old magazine entered fresh map state");
        check(bounds(foreign.deadbody.layers[2]).width==0 && blankEffects(foreign),"old magazine rendered on new map");
        check(bounds(world.deadbody.layers[2]).width==0 && blankEffects(world),"retired world retained airborne state");
        swapped++;
    }
    private static function checkDrop(job:Array):Void {
        var slot:String=job[1];
        owner[slot]={name:job[0].substr(5),value:{mods:[]}};
        owner[slot+"_引用"]=skin;
        skin.__dressupPlacementIdentity={};skin.__gunAtlasId=job[0];
        var rig:Object=GunPartRig.bind(owner,slot,skin);
        check(rig!=null && rig.texture!=null,"drop bind");
        if(rig==null) return;
        GunPartRig.pose(rig,true);
        if(job[5]=="refuse") {
            check(!GunMagazineDrop.release(owner,rig,slot,null),"tube weapon spawned a magazine");
            check(GunMagazineDrop.inspect(world).active==0 && blankEffects(world),"unsupported release left art");
            refused++;
            return;
        }
        var mag:MovieClip=rig.mag;
        check(mag!=null && mag.plate._visible,"missing native magazine");
        if(mag==null) return;
        var pin:Object={x:job[3]-mag._x,y:job[4]-mag._y};
        mag._x+=11;mag._y+=40;
        mag._rotation=job[0]=="枪-长枪-M4A1" ? 0 : 9;
        mag.localToGlobal(pin);
        world.globalToLocal(pin);
        var px:Number=Math.round(pin.x),py:Number=Math.round(pin.y);
        var sourcePic:BitmapData=picture(world);
        var colour:Number=sourcePic.getPixel32(px,py);
        sourcePic.dispose();
        check((colour>>>24)>=185,"bad native probe at "+px+","+py);
        confirmTest={};
        var released:Boolean=GunMagazineDrop.release(owner,rig,slot,confirmTest);
        check(released,"release rejected");
        if(!released) return;
        var start:Object=GunMagazineDrop.inspect(world);
        check(start.active==1 && start.released==1 && start.stamped==0,"unexpected birth counters");
        check((slot=="长枪" ? start.rifle : (slot=="手枪2" ? start.secondary : start.primary))==1,"wrong hand owner");
        if(job[0]=="枪-长枪-M4A1") {
            if(job[2]>0) {rightX=start.x;rightY=start.y;}
            else check(Math.abs(rightX+start.x-760)<1 && Math.abs(rightY-start.y)<1,"mirrored origin mismatch");
        }
        var airborne:BitmapData=picture(world.效果);
        var b:Object=bounds(airborne);
        check(b.x<=px+1 && b.y<=py+1 && px<=b.x+b.width+1 && py<=b.y+b.height+1,
            "probe outside moving layer");
        var branch:MovieClip=world.效果[start.clipName];
        var transform:Matrix=branch.transform.matrix;
        check(branch._parent===world.效果 && (transform.a*transform.d-transform.b*transform.c)*job[2]>0,
            "reflection lost in image transform");
        var hit:Boolean=false;
        for(var iy:Number=-2;iy<=2;iy++) for(var ix:Number=-2;ix<=2;ix++)
            if(similar(colour,airborne.getPixel32(px+ix,py+iy))) hit=true;
        check(hit && b.width>=4 && b.height>=4,"detached texture missing at transformed release point");
        var originalHash:Number=inkHash(airborne);
        airborne.dispose();
        // Remove every live source, including the bitmap held by the clipping rig.
        var bucket:Object=world.__gunArtPool;
        leaseCheck(bucket!=null && bucket.list.length==1 && owner.__gunArtSlots[slot]===rig,"world registration absent");
        var first:Object=GunPartRig.counters();
        // Exercise both cleanup orders. The world must not hold a sprite.
        if(job[2]<0) bucket.retire(bucket);
        owner.__gunArtSlots.retire(owner.__gunArtSlots);
        bucket.retire(bucket);
        leaseCheck(bucket.list.length==0 && GunPartRig.counters().freed==first.freed+1,"late unit/world release");
        check(rig.texture==null && skin.__gunParts==undefined,"source texture not released");
        owner.removeMovieClip();owner=undefined;skin=undefined;holder=undefined;
        var detached:BitmapData=picture(world.效果);
        check(originalHash!=0 && originalHash==inkHash(detached),"airborne bitmap depended on retired skin");
        detached.dispose();
        if(job[5]=="swap") crossWorld();
        else checkStamp(start,job);
    }
    private static function dropTick():Void {
        if(owner==undefined) {
            if(dropJobs.length==0) {
                if(saved.world==undefined) delete _root.gameworld;else _root.gameworld=saved.world;
                if(saved.visual==undefined) delete _root.是否视觉元素;else _root.是否视觉元素=saved.visual;
                if(saved.pause==undefined) delete _root.暂停;else _root.暂停=saved.pause;
                if(saved.stamp==undefined) delete _root.add2map4;else _root.add2map4=saved.stamp;
                DeathEffectRenderer.isEnabled=saved.enabled;
                dropJobs=null;saved=null;
                if(!batchMode) {
                    check(settled==7 && refused==1 && swapped==1,"drop coverage incomplete");
                    trace("[GunMagazinePixels] SUMMARY settled="+settled+" rejected="+refused+" swaps="+swapped+" passed="+passed+" failed="+failed);
                    if(batchFixture!=null && batchFixture.length==3) {
                        batchMode=true;
                        jobs=batchFixture[0];
                        passed=failed=seen=tested=0;
                        label="batch32";
                        check(jobs.length==32 && batchFixture[2]>=64,"missing probe jobs");
                        check(_root.__gunBatchRsl4!=undefined && _root.__gunBatchRsl5!=undefined,"missing batch imports");
                        return;
                    }
                    check(false,"missing batch32 fixture");
                } else {
                    check(settled==6 && refused==0 && swapped==0,"batch drop coverage incomplete");
                    trace("[GunBatchDrops] SUMMARY settled="+settled+" rejected="+refused+" swaps="+swapped+" passed="+passed+" failed="+failed);
                }
                if(seriesFixture!=null) {
                    seriesMode=true;batchMode=false;batchFixture=null;
                    label="series";jobs=seriesFixture[0];
                    mechanisms={};passed=failed=tested=seen=kinds=hidden=0;
                    check(_root.__gunBatchRsl6!=undefined,"missing series RSL");
                    check(jobs.length==seriesFixture[1] && jobs.length>=104,"missing series jobs");
                    return;
                }
                finish();return;
            }
            var row:Array=dropJobs[0];
            label=row[0]+"/"+row[1]+"/"+row[2]+"/"+row[5];
            world=makeWorld("__gunPixelMap"+dropJobs.length,30400+dropJobs.length);
            _root.gameworld=world;
            owner=world.createEmptyMovieClip("carrier",3);
            owner._x=380;owner._y=136;owner.Z轴坐标=400;owner._xscale=row[2]*100;
            owner.方向=row[2]>0 ? "右" : "左";
            holder=owner.createEmptyMovieClip("holder",1);
            holder._x=12;holder._y=20;holder._xscale=holder._yscale=65;
            skin=holder.attachMovie(row[0],"nativeSkin",1);
            return;
        }
        var job:Array=dropJobs[0];dropJobs.shift();
        try {
            check(skin!=null,"RSL drop linkage");
            if(skin!=null) checkDrop(job);
        } catch(err) {check(false,"drop exception "+err);}
        if(skin!=null && skin.__gunParts!=null) GunPartRig.release(skin);
        _root.暂停=false;
        GunMagazineDrop.reset();
        if(foreign!=null) {foreign.deadbody.layers[2].dispose();foreign.removeMovieClip();foreign=undefined;}
        world.deadbody.layers[2].dispose();world.removeMovieClip();world=undefined;
        owner=undefined;holder=undefined;skin=undefined;
        _root.gameworld=saved.world;
    }

    private static function finish():Void {
        var endUsage:Object=GunPartRig.counters();
        leaseCheck(endUsage.live==startUsage.live && endUsage.bytes==startUsage.bytes,"nonzero final lease delta");
        trace("[GunArtLeases] SUMMARY checks="+leaseChecks+" liveDelta="+(endUsage.live-startUsage.live)+
              " byteDelta="+(endUsage.bytes-startUsage.bytes)+" created="+(endUsage.created-startUsage.created)+
              " freed="+(endUsage.freed-startUsage.freed)+" peak="+endUsage.peak+" failed="+leaseErrors);
        delete driver.onEnterFrame;driver.removeMovieClip();
        batchFixture=seriesFixture=null;mechanisms=null;callback();
    }

    public static function tick():Void {
        if(dropJobs!=null) {dropTick();return;}
        if(owner==undefined) {
            if(jobs.length==0) {
                if(seriesMode) {
                    check(seen==seriesFixture[1] && tested==seriesFixture[2] &&
                          kinds==seriesFixture[3] && hidden==seriesFixture[4],"incomplete series coverage");
                    trace("[GunSeriesPixels] SUMMARY guns="+seen+" cuts="+tested+" mechanisms="+kinds+
                          " hidden="+hidden+" passed="+passed+" failed="+failed);
                    finish();return;
                }
                if(batchMode) {
                    check(calibrated==3 && boreRestored==3 && boreErrors==0,"incomplete R3 marker coverage");
                    trace("[GunBorePixels] SUMMARY calibrated="+calibrated+" restored="+boreRestored+" failed="+boreErrors);
                    check(seen==32 && tested==batchFixture[2],"incomplete batch coverage");
                    trace("[GunBatchPixels] SUMMARY guns="+seen+" cuts="+tested+" passed="+passed+" failed="+failed);
                } else {
                    check(seen==6 && tested==14,"incomplete coverage");
                    trace("[GunPartPixels] SUMMARY guns="+seen+" cuts="+tested+" passed="+passed+" failed="+failed);
                }
                startDrops();return;
            }
            label=jobs[0][0];
            owner=_root.createEmptyMovieClip("__gunPixelUnit"+jobs.length,30320+jobs.length);
            holder=owner.createEmptyMovieClip("holder",1);
            skin=holder.attachMovie(label,"nativeSkin",1);
            return;
        }
        var job:Array=jobs[0];jobs.shift();
        check(skin!=null && skin.枪口位置!=null,"linkage or muzzle missing");
        try {
            if(skin!=null) exercise(job);
        } catch(err) {check(false,"exception "+err);}
        if(skin!=null && skin.__gunParts!=null) GunPartRig.release(skin);
        owner.removeMovieClip();owner=undefined;holder=undefined;skin=undefined;
    }
}
