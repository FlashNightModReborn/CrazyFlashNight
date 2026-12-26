import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
import org.flashNight.arki.unit.Action.Shoot.GunSupplyArt;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasMods;

/**
 * Keep the native skin, timeline, named markers and gameplay reference alive.
 * Only the moving polygons borrow texture from this exact placement. No
 * external PNG, weapon library mutation or independent animation timer.
 */
class org.flashNight.arki.unit.Action.Shoot.GunPartRig {
    private static function path(mc:MovieClip, points:Array, x:Number, y:Number):Void {
        mc.moveTo(points[0]-x,points[1]-y);
        for (var i:Number=2; i<points.length; i+=2) mc.lineTo(points[i]-x,points[i+1]-y);
        mc.lineTo(points[0]-x,points[1]-y);
    }

    private static function metal(mc:MovieClip,c:Number,coords:Array):Void {
        mc.beginFill(c,100);
        path(mc,coords,0,0);
        mc.endFill();
    }

    private static function rect(mc:MovieClip,c:Number,x:Number,y:Number,w:Number,h:Number):Void {
        metal(mc,c,[x,y,x+w,y,x+w,y+h,x,y+h]);
    }

    /** Recesses normally covered by the moving metal. No rectangles over
     * neighbouring parts of the receiver, sights or the static grip. */
    private static function interior(p:Object):Void {
        var b:MovieClip=p.inside;
        var k:String=p.id;
        if (p.profile.mechanism!=null) {
            // Back the exact port and handle recess, never a generic M4 well.
            var pieces:Array=p.profile.cuts;
            for (var i:Number=0;i<pieces.length;i++) {
                var contour:Array=pieces[i];
                var key:String=contour[0];
                if (key=="port" || (key=="bolt" && !p.profile.externalBolt && (!p.profile.series || p.profile.mechanism!="grip"))) {
                    metal(b,0x141519,contour[3]);
                } else if (key=="cylinder") {
                    var diam:Number=Math.min(22,p.profile.anchors.chargingHandle.pullTravelPx);
                    rect(b,0x191719,contour[1]-diam,contour[2]-3,diam*2,6);
                    rect(b,0x968379,contour[1]-diam+1,contour[2]-2.5,diam*2-2,1);
                    rect(b,0x423e35,contour[1]-diam+1,contour[2]-1,diam*2-2,2);
                }

            }
            var type:String=p.profile.mechanism;
            var tube:Object=p.profile.tubeRect;
            if (tube!=null && tube.w>0 && tube.h>0) {
                rect(b,0x171619,tube.x,tube.y,tube.w,tube.h);
                rect(b,0x373539,tube.x,tube.y+tube.h*0.18,tube.w,tube.h*0.54);
                rect(b,0x656568,tube.x,tube.y+tube.h*0.23,tube.w,1);
            }
            if (p.profile.series && (p.profile.noDrop || p.profile.tube)) payload(p,type);
            if (p.profile.series && (p.profile.noDrop || p.profile.hiddenLength>0 || type=="up" || type=="top")) return;
            var lip:Object=p.profile.anchors.magazine.topSeat;
            var half:Number=p.profile.lipHalfWidth;
            rect(b,0x111114,lip.x-half,lip.y-1,half*2,1.8);
            rect(b,0x605b56,lip.x-half+1,lip.y-1,half*1.65,0.6);
        } else if (k=="枪-手枪-Mossberg500") {
            rect(b,0x100f11,99,-26.5,72,6.8);
            rect(b,0x353337,100,-25.6,71,4);
            rect(b,0x716e70,100,-25.5,71,0.7);
            var s:MovieClip=p.root.createEmptyMovieClip("round",60);
            p.shell=s;
            s._x=70;s._y=-16;s._visible=false;
            s.lineStyle(1.1,0x170f10,100);
            metal(s,0x98251b,[-10,-4,10,-4,12,-2,12,3,10,4,-10,4]);
            s.lineStyle();
            rect(s,0xe26438,-8,-3,18,1.4);
            rect(s,0x551411,-8,1.5,19,1.8);
            rect(s,0x92562e,-12,-4.1,6,8.2);
            rect(s,0xf6c167,-12,-3,6,2.1);
            rect(s,0x402918,-13,-5,1.7,10);
            rect(s,0xfede85,-12,-4.5,0.9,8.5);
        } else if (k=="枪-手枪-Glock 18") {
            metal(b,0x100e10,[-23,-25, -13,-31, 20,-30, 22,-32,57,-32,60,-30,60,-25,48,-23,-23,-23]);
            rect(b,0x656269,10,-31,47,3.2);
            rect(b,0xb1acaa,9,-31,46,1);
            rect(b,0x29282a,-21,-26,77,2.6);
            rect(b,0x090909,-23,27,13,1.8);
        } else if (k=="枪-手枪-P90") {
            rect(b,0x18171a,-53,-33,111,6);
            rect(b,0x555357,-52,-32,109,1.2);
            rect(b,0x19171b,48,-23,13,7);
            rect(b,0x353236,49,-22,10,2);
        } else if (k=="枪-长枪-M249") {
            metal(b,0x151718,[-42,-57,80,-57,79,-28,67,-23,39,-22,32,-32,-43,-32]);
            rect(b,0x535a59,-38,-56,108,3);
            rect(b,0x343a38,35,-48,35,19);
            rect(b,0x151718,42,-48,19,14);
            rect(b,0x807b65,35,-41,34,2);
            rect(b,0x252825,39,-27,29,5);
        } else {
            var ep:Object=p.profile.anchors.ejectionPort;
            var ak:Boolean=k=="枪-长枪-AK47";
            rect(b,0x100f10,ep.x-19,ep.y-6,38,12);
            rect(b,0x574f40,ep.x-16,ep.y+2,31,1);
            if (ak) rect(b,0x0c0c0c,31,-18,28,3);
            else {
                var a:Object=p.profile.anchors.magazine.topSeat;
                metal(b,0x090909,[a.x-17,a.y-1,a.x+15,a.y-6,a.x+15,a.y-2,a.x-16,a.y+3]);
                rect(b,0x191819,-28,-49,12,5);
            }
        }
    }

    // Geometry behind the exterior seam that becomes visible during travel.
    private static function lips(p:Object, role:String, plate:MovieClip):Void {
        if (role=="mag") {
            if (p.profile.series) {
                var under:Array=p.profile.bridges;
                for (var i:Number=0;i<under.length;i++) {
                    plate.beginFill(0x2c2c2f,100);
                    path(plate,under[i],p.mag._x,p.mag._y);
                    plate.endFill();
                }
                if (p.profile.hiddenLength>0 || p.profile.noDrop || p.profile.mechanism=="up" || p.profile.mechanism=="top") return;
            }
            if (p.id=="枪-手枪-P90") {
                rect(plate,0x18171b,-55,-10,112,10);
                rect(plate,0x614830,-54,-8,108,5);
                for (var j:Number=-52;j<53;j+=4.3) {
                    rect(plate,0x33291d,j,-8,3,5);
                    rect(plate,0xb88743,j,-7,2.2,2);
                }
            } else if (p.id=="枪-长枪-M249") {
                rect(plate,0x181f1e,-15,-2,30,4);
                rect(plate,0x646b5f,-13,-2,25,1);
            } else {
                var handgun:Boolean=p.id=="枪-手枪-Glock 18" || p.profile.mechanism=="grip";
                var w:Number=p.profile.mechanism!=null ? p.profile.lipHalfWidth : (handgun ? 6 : 12);
                var rear:Number=handgun ? 1.5 : -2;
                metal(plate,0x111012,[-w,1,-w+rear,-6, w+rear,-8,w,1]);
                metal(plate,0x494748,[1-w,0,1-w+rear,-5,w-1+rear,-7,w-1,0]);
                rect(plate,0xb08240,-w+2,-6.5,w+3,1.5);
            }
        }
    }

    // A P90 carries a live ammunition window. The released box keeps only
    // the visible rounds in that box, and the replacement gets a fresh row.
    public static function windowLoad(p:Object,unit:MovieClip,slot:String,loaded:Boolean):Void {
        var cover:MovieClip=p.window;
        // Extension art may be reattached after the window on the same slot.
        if (p.modExtra!=null && p.modExtra._parent===p.mag && p.modExtra.getDepth()>cover.getDepth())
            cover.swapDepths(p.modExtra);
        var cap:Number=unit[slot+"弹匣容量"];
        var value:Object=unit[slot].value;
        var fill:Number=loaded || !(cap>0) ? 1 : Math.max(0,Math.min(1,(cap-value.shot)/cap));
        var start:Number=p.modExtra!=null ? -74 : -54;
        var total:Number=Math.floor((55-start)/4.5);
        var count:Number=Math.round(fill*total);
        cover._visible=true;
        if (cover.__loadCount==count && cover.__startX==start) return;
        cover.clear();
        cover.__loadCount=count;
        cover.__startX=start;
        rect(cover,0x121417,start,-10,55-start,10.7);
        rect(cover,0x352f24,start+1,-9,53-start,8);
        for (var j:Number=0;j<count;j++) {
            var x:Number=51-j*4.5;
            rect(cover,0x99743a,x,-8,3.6,6.1);
            rect(cover,0xf0be6d,x+0.5,-7.8,1.6,1.4);
            rect(cover,0x58431d,x+1,-5,2,2);
        }
        rect(cover,0x756856,start+1,-9,53-start,0.75);
    }

    /** Draw the payload alone. The weapon and all hinged parts still come
     * from the original placement. The load is never an inventory item. */
    private static function payload(p:Object,type:String):Void {
        var s:MovieClip=p.root.createEmptyMovieClip("round",60);
        p.shell=s;
        var pt:Object=p.profile.anchors.magazine.wellCenter;
        s._x=pt.x;s._y=pt.y;s._visible=false;
        if (GunSupplyArt.draw(p,s)) return;
        if (p.profile.flint) {
            metal(s,0x453124,[-6,-4,3,-4,7,-2,7,3,4,5,-6,4]);
            rect(s,0x916740,-5,-3,9,5);
            rect(s,0xe7bd79,-5,-3,8,1);
            rect(s,0x242223,5,0,2,3);
        } else if (type=="energy" || type=="canister" || type=="custom" || type=="rotary") {
            metal(s,0x102934,[-9,-4,7,-4,10,-1,8,4,-7,4,-9,2]);
            rect(s,0x347383,-7,-3,14,5);
            for (var i:Number=0;i<4;i++) rect(s,0xa4f9eb,i*3.5-6,-2,2.1,3.6);
        } else if (type=="rocket" || type=="pod") {
            metal(s,0x0e140e,[-28,-5,10,-5,23,-2,26,0,23,2,10,5,-28,5]);
            rect(s,0x585e41,-23,-4,34,8);
            rect(s,0x868965,-22,-3,33,2);
            rect(s,0xcfa544,5,-4,3,8);
            rect(s,0x252921,-28,-4,5,8);
        } else if (type=="cylinder" || type=="gate" || type=="topbreak") {
            metal(s,0x1b1514,[-8,-2,-6,-3,4,-3,8,-1,8,1,4,3,-6,3,-8,2]);
            rect(s,0xaf7c35,-7,-2,10,4);
            rect(s,0xffdf8f,-7,-2,10,1.3);
            rect(s,0x754737,3,-2,3,4);
            rect(s,0xe9945b,3,-1.6,3,1.2);
            rect(s,0xceaa5a,-8,-3,1.5,6);
        } else {
            var rifle:Boolean=type=="internal" || type=="lever";
            s.lineStyle(1.1,0x170f10,100);
            metal(s,rifle ? 0xb78341 : 0x98251b,[-10,-4,8,-4,12,-2,12,3,9,4,-10,4]);
            s.lineStyle();
            rect(s,rifle ? 0xf9d88f : 0xe26438,-8,-3,18,1.4);
            rect(s,rifle ? 0x714925 : 0x551411,-8,1.5,19,1.8);
            rect(s,0x92562e,-12,-4.1,6,8.2);
            rect(s,0xf6c167,-12,-3,6,2.1);
            rect(s,0x402918,-13,-5,1.7,10);
            rect(s,0xfede85,-12,-4.5,0.9,8.5);
        }
    }

    private static function kit(p:Object):Void {
        if (p.mag==null) return;
        if (p.id=="枪-手枪-P90") {
            p.window=p.mag.createEmptyMovieClip("ammoWindow",170);
            p.window._visible=false;
            return;
        }
        if (p.id=="枪-长枪-M249") return;
        if (p.profile.series && (p.profile.noDrop || p.profile.mechanism=="up" || p.profile.mechanism=="top" || p.profile.mechanism=="belt")) return;
        var pistol:Boolean=p.id=="枪-手枪-Glock 18" || p.profile.mechanism=="grip";
        var w:Number=p.profile.mechanism!=null ? p.profile.lipHalfWidth*0.82 : (pistol ? 5 : 10);
        var q:MovieClip=p.mag.createEmptyMovieClip("fresh",2);
        p.follower=q;
        q._visible=false;
        metal(q,0x1b1a19,[-w,-5,-w,-11,w-2,-11,w+1,-9,w+1,-6]);
        rect(q,0xae7331,-w+1,-10,w*1.6,3.4);
        rect(q,0xf3ca7b,-w+1,-10,w*1.55,1);
        rect(q,0x695332,-w+3,-10.5,1,4.3);
        if (p.profile.hiddenLength>0) {
            // The original artwork ends at the footplate. Only the exposed
            // length of the hidden column is drawn during insertion.
            var stem:MovieClip=p.mag.createEmptyMovieClip("column",0);
            p.column=stem;stem._visible=false;
            var lengthPx:Number=p.profile.hiddenLength;
            var side:Number=p.profile.lipHalfWidth;
            stem._rotation=p.profile.anchors.magazine.insertDirDeg+90;
            metal(stem,0x101114,[-side,1,-side,-lengthPx+3,2-side,-lengthPx,side-1,-lengthPx,side,-lengthPx+3,side,1]);
            rect(stem,0x3d4043,1-side,1-lengthPx,2*side-2,lengthPx-1);
            rect(stem,0x646664,2-side,2-lengthPx,1.5,lengthPx-3);
            rect(stem,0x212328,1,-lengthPx+2,side-2,lengthPx-3);
            for (var j:Number=7;j<lengthPx-1;j+=5) rect(stem,0x0c0e10,side-4,-j,1.8,1.7);
            rect(stem,0x080909,1-side,1-lengthPx,side*2-2,1.6);
            q._rotation=stem._rotation;
            q._x=(lengthPx-9)*Math.sin(stem._rotation*0.01745329252);
            q._y=-(lengthPx-9)*Math.cos(stem._rotation*0.01745329252);
        }
        if (!pistol) return;
        // The spring retainer crosses the foot of the spare at the waist.
        // Its pose is expressed relative to the torso, not the gun recoil.
        var rack:MovieClip=p.root.createEmptyMovieClip("waistClip",75);
        p.caddy=rack;
        rack._visible=false;
        metal(rack,0x111315,[-16,18,9,18,10,39,5,46,-15,45,-20,40]);
        metal(rack,0x534535,[-14,20,7,20,8,38,3,43,-14,42,-17,38]);
        rect(rack,0x282727,-17,23,25,6);
        rect(rack,0x967d58,-14,21,19,1.3);
        rect(rack,0x15181a,-11,25,6,17);
        rect(rack,0x968355,-10,29,4,4);
        if (p.column!=null) {
            // The pivot follows the lower cap, not the top of a long mag.
            rack._yscale=65;
        }
        if (p.profile.mechanism=="grip") {
            rack._xscale=100*(p.profile.lipHalfWidth+3)/11;
        }
    }


    private static function prepare(p:Object):Void {
        var b:Object=p.profile.bounds;
        var x:Number=Math.floor(b.xMin)-2;
        var y:Number=Math.floor(b.yMin)-2;
        var w:Number=Math.ceil(b.xMax)-x+2;
        var h:Number=Math.ceil(b.yMax)-y+2;
        var left:Number=x;var top:Number=y;var right:Number=x+w;var bottom:Number=y+h;
        if (p.profile.liveTexture) {
            var ink:Object=p.skin.getBounds(p.skin);
            if (ink!=null && isFinite(ink.xMin+ink.xMax+ink.yMin+ink.yMax)) {
                left=Math.min(left,ink.xMin);top=Math.min(top,ink.yMin);
                right=Math.max(right,ink.xMax);bottom=Math.max(bottom,ink.yMax);
            }
        }
        var cuts:Array=p.profile.cuts;
        if (p.profile.series) {
            // Exclude long light beams and optics from the allocation. The
            // external mask still includes the complete visible skin.
            var minX:Number=99999;var maxX:Number=-99999;var minY:Number=99999;var maxY:Number=-99999;
            for (var k:Number=0;k<cuts.length;k++) {
                var q:Array=cuts[k][3];
                for (var j:Number=0;j<q.length;j+=2) {
                    minX=Math.min(minX,q[j]);maxX=Math.max(maxX,q[j]);
                    minY=Math.min(minY,q[j+1]);maxY=Math.max(maxY,q[j+1]);
                }
            }
            if (minX<=maxX) {
                x=Math.floor(minX)-2;y=Math.floor(minY)-2;
                w=Math.ceil(maxX)-x+2;h=Math.ceil(maxY)-y+2;
            }
        }
        if (!(w>0 && h>0) || w>1400 || h>1400) return;
        var bitmap:BitmapData=new BitmapData(w*2,h*2,true,0);
        if (!bitmap || bitmap.width!=w*2) return;
        p.texture=bitmap;
        p.camera=new Matrix(2,0,0,2,-2*x,-2*y);
        bitmap.draw(p.skin,p.camera);
        var mask:MovieClip=p.root.createEmptyMovieClip("aperture",1);
        p.aperture=mask;
        // Exterior winds counter-clockwise, the cutouts clockwise.
        mask.beginFill(0,100);
        path(mask,[left-4,top-4,left-4,bottom+4,right+4,bottom+4,right+4,top-4],0,0);
        for (var i:Number=0;i<cuts.length;i++) {
            var cut:Array=cuts[i];
            var part:MovieClip=p[cut[0]];
            var plate:MovieClip=part.plate;
            if (plate==null) {
                plate=part.createEmptyMovieClip("plate",1);
                if (cut[0]=="mag" && !(p.profile.hiddenLength>0)) {
                    p.lips=part.createEmptyMovieClip("feedLips",0);
                    lips(p,cut[0],p.lips);
                    p.lips._visible=false;
                } else lips(p,cut[0],plate);
            }
            var ox:Number=cut[1], oy:Number=cut[2];
            if (cut[3].length>=6) {
                path(mask,cut[3],0,0);
                plate.beginBitmapFill(bitmap,new Matrix(0.5,0,0,0.5,x-ox,y-oy),false,true);
                path(plate,cut[3],ox,oy);
                plate.endFill();
            }
            plate._visible=false;
        }
        mask.endFill();
        mask._visible=false;
    }

    // Only the canonical marker on this live player placement is calibrated.
    // The registration check below always compares against the native marker.
    // Keep its identity (and therefore shot bindings and ray receipts) intact.
    private static function calibrate(p:Object):Void {
        var skin:MovieClip=p.skin;
        var marker:MovieClip=skin.枪口位置;
        if (marker==null || marker._parent!==skin || marker!==p.pin || p.profile.nativeBore) return;
        var tip:Object=p.profile.anchors.muzzle.visualTip;
        var x:Number=tip.x;var y:Number=tip.y;
        var part:MovieClip=p.modLayer.muzzleDevice;
        if (part!=null && part._parent===p.modLayer && part.__boreLength>0) {
            // Transform the aperture centre, not the maximum of a rotated AABB.
            var t:Matrix=part.transform.matrix;
            x=t.tx+part.__boreLength*t.a;y=t.ty+part.__boreLength*t.b;
        }
        if (!isFinite(x+y)) return;
        marker._x=x;marker._y=y;
        p.outlet={x:marker._x,y:marker._y};
    }

    public static function bind(unit:MovieClip,slot:String,skin:MovieClip):Object {
        if (skin==null || skin.__dressupPlacementIdentity==null || unit[slot+"_引用"]!==skin) return null;
        if (skin.__gunAtlasId==undefined) return null;
        var profile:Object=GunAtlasPilot.get(skin.__gunAtlasId);
        if (!profile || skin._parent==null || skin.枪口位置==null) return null;
        if (profile.nativeFire) {
            var clock:MovieClip=profile.childClock ? skin.动画 : skin;
            skin.__pendingGunArt={owner:skin.__dressupPlacementIdentity,profile:profile,frame:clock._currentframe};
        }
        var pin:Object=profile.pivotCheck;
        var marker:MovieClip=skin.枪口位置;
        if (profile.idleMarker!=null && Math.abs(marker._x-profile.idleMarker.x)<=0.25 && Math.abs(marker._y-profile.idleMarker.y)<=0.25)
            pin=profile.idleMarker;
        if (profile.dressupId=="枪-长枪-双面雷神") {
            if (skin._currentframe==18) pin={x:309.9,y:-48.35};
            else if (skin._currentframe==32) pin={x:245,y:-48.35};
        }
        if (profile.guardBounds) {
            var local:Object=skin.getBounds(skin);
            if (!isFinite(local.xMin) || Math.abs(local.xMin-profile.bounds.xMin)>2) return null;
        }
        if (profile.dualBore) {
            // Six12 owns the alternating alias and the ammo callback. Only
            // validate the two native ports. Never rewrite the alias.
            if (skin.枪口位置0==null || skin.枪口位置1==null || skin.枪口位置0===skin.枪口位置1
                    || skin.枪口位置0._parent!==skin || skin.枪口位置1._parent!==skin
                    || !isFinite(skin.枪口位置0._x+skin.枪口位置0._y+skin.枪口位置1._x+skin.枪口位置1._y)
                    || (marker!==skin.枪口位置0 && marker!==skin.枪口位置1)) return null;
            if (Math.abs(skin.枪口位置0._x-pin.x)>0.25 || Math.abs(skin.枪口位置0._y-pin.y)>0.25
                    || Math.abs(skin.枪口位置1._x-profile.pivot2.x)>0.25 || Math.abs(skin.枪口位置1._y-profile.pivot2.y)>0.25) return null;
            if (marker===skin.枪口位置1) pin=profile.pivot2;
        }
        var p:Object=skin.__gunParts;
        if (p && p.owner===skin.__dressupPlacementIdentity && p.root.__atlasOwner===p.owner) {
            if (p.profile!==profile || (!profile.nativeBore && p.pin!==marker)) return null;
            var check:Object=p.outlet!=null ? p.outlet : pin;
            if (Math.abs(marker._x-check.x)>0.25 || Math.abs(marker._y-check.y)>0.25) return null;
            GunAtlasMods.sync(unit,slot,skin,profile);
            calibrate(p);
            delete skin.__pendingGunArt;
            return p;
        }
        if (pin==null || !isFinite(pin.x+pin.y+marker._x+marker._y)
            || Math.abs(marker._x-pin.x)>0.25 || Math.abs(marker._y-pin.y)>0.25) return null;
        var holder:MovieClip=skin._parent;
        var layer:MovieClip=holder.createEmptyMovieClip("__gunPartsLayer",holder.getNextHighestDepth());
        if (layer==null) return null;
        layer.transform.matrix=skin.transform.matrix;
        layer.__atlasOwner=skin.__dressupPlacementIdentity;
        p={root:layer,owner:layer.__atlasOwner,profile:profile,id:profile.dressupId,skin:skin,active:false};
        delete skin.__pendingGunArt;
        p.pin=marker;p.nativeX=marker._x;p.nativeY=marker._y;
        skin.__gunParts=p;
        p.inside=layer.createEmptyMovieClip("interior",2);
        p.inside._visible=false;
        if (profile.nativeBelt && skin.动画!=null && skin.动画._parent===skin) {
            p.beltArt=skin.动画;
            p.beltBind=skin.动画.transform.matrix;
        }
        interior(p);
        var cuts:Array=profile.cuts;
        for (var i:Number=0;i<cuts.length;i++) {
            var cut:Array=cuts[i];
            if (p[cut[0]]!=null) continue;
            var mc:MovieClip=layer.createEmptyMovieClip(cut[0],10+i);
            mc._x=cut[1];mc._y=cut[2];
            p[cut[0]]=mc;
        }
        if (profile.payloadOnly) p.texture=new BitmapData(1,1,true,0);
        else if (cuts.length==1 && cuts[0][0]=="mag" && cuts[0][3].length==0 && profile.hiddenLength>0) {
            p.drawnOnly=true;
            p.texture=new BitmapData(1,1,true,0);
            p.mag.createEmptyMovieClip("plate",1)._visible=false;
        }
        else prepare(p);
        if (p.texture==null) {release(skin);return null;}
        kit(p);
        GunAtlasMods.sync(unit,slot,skin,profile);
        calibrate(p);
        return p;
    }

    public static function pose(p:Object,active:Boolean):Void {
        if (!p || p.active==active || p.texture==null || p.skin.__dressupPlacementIdentity!==p.owner
                || p.root.__atlasOwner!==p.owner || p.skin.__gunParts!==p) return;
        // Preserve the original skin mask for uncut native charge weapons.
        if (p.lips!=null) p.lips._visible=false;
        if (p.profile.payloadOnly) {p.active=active;return;}
        if (p.drawnOnly) {
            p.active=active;p.mag.plate._visible=active;
            if (!active) {
                p.atWaist=p.newMag=p.discarded=false;
                if (p.follower!=null) p.follower._visible=false;
                if (p.column!=null) p.column._visible=false;
            }
            return;
        }
        if (active) {
            // P90 cartridges and M249 links are live clips. Sample the current
            // frame before cutting, without stopping the original timeline.
            if (p.profile.liveTexture || p.skin.弹匣!=undefined || p.skin.动画!=undefined) {
                p.texture.fillRect(p.texture.rectangle,0);
                p.texture.draw(p.skin,p.camera);
            }
            p.aperture._visible=true;
            p.skin.setMask(p.aperture);
        } else {
            if (p.column!=null) p.column._visible=false;
            if (p.caddy!=null) p.caddy._visible=false;
            if (p.follower!=null) p.follower._visible=false;
            if (p.window!=null) p.window._visible=false;
            p.atWaist=p.newMag=p.discarded=false;
            p.skin.setMask(null);
            p.aperture._visible=false;
        }
        p.inside._visible=active;
        var cuts:Array=p.profile.cuts;
        for (var i:Number=0;i<cuts.length;i++) p[cuts[i][0]].plate._visible=active;
        p.active=active;
    }

    public static function release(skin:MovieClip):Void {
        var p:Object=skin.__gunParts;
        if (p==null || p.owner!==skin.__dressupPlacementIdentity) return;
        if (p.outlet!=null && p.pin===skin.枪口位置 && p.pin._parent===skin
                && Math.abs(p.pin._x-p.outlet.x)<0.06 && Math.abs(p.pin._y-p.outlet.y)<0.06) {
            p.pin._x=p.nativeX;p.pin._y=p.nativeY;
        }
        if (p.beltArt!=null && p.beltArt===skin.动画) p.beltArt.transform.matrix=p.beltBind;
        GunAtlasMods.release(skin);
        if (p.active && !p.profile.payloadOnly && !p.drawnOnly) skin.setMask(null);
        if (p.root.__atlasOwner===p.owner) p.root.removeMovieClip();
        if (p.texture!=null) p.texture.dispose();
        p.texture=null;
        delete skin.__gunParts;
    }

    /** Read-only scalar diagnostics, invoked only by the isolated harness. */
    public static function inspect(hero:MovieClip,heroObj:Object):Void {
        var pilotSlots:Array = hero.攻击模式=="双枪" ? ["手枪","手枪2"] : [hero.攻击模式];
        for (var gi:Number=0;gi<pilotSlots.length;gi++) {
            var gunSkin:MovieClip=hero[pilotSlots[gi]+"_引用"];
            var rig:Object=gunSkin.__gunParts;

            if (!rig || rig.owner!==gunSkin.__dressupPlacementIdentity || rig.root.__atlasOwner!==rig.owner) {
                if (gunSkin!=null && gunSkin.__gunAtlasId!=null && gunSkin.__gunAtlasId.indexOf("枪-")==0) {
                    if (heroObj.gunArt==undefined) heroObj.gunArt=[];
                    var bounds:Object=gunSkin.getBounds(gunSkin);
                    heroObj.gunArt.push({id:gunSkin.__gunAtlasId,slot:pilotSlots[gi],texture:false,
                        left:bounds.xMin,right:bounds.xMax,top:bounds.yMin,bottom:bounds.yMax,
                        mx:gunSkin.枪口位置._x,my:gunSkin.枪口位置._y,total:gunSkin._totalframes,frame:gunSkin._currentframe});
                }
                continue;
            }
            if (heroObj.gunArt==undefined) heroObj.gunArt=[];
            var sample:Object=undefined;
            if (rig.bore!=null) {
                sample={};
                for (var key:String in rig.bore) sample[key]=rig.bore[key];
            }
            var art:Object={id:rig.id,loaded:rig.loadedFrames|0,unseated:rig.unseatedFrames|0,shifted:rig.shiftFrames|0,entered:rig.entryFrames|0,covers:rig.hingeFrames|0,bore:sample,series:rig.profile.mechanism,
                door:Number(rig.barrel._rotation)||Number(rig.barrel._x)||0,
                wheel:Number(rig.cylinder._y)||0,lever:Number(rig.lever._rotation)||0,
                open:Number(rig.cover._rotation)||0,cell:rig.column._visible===true,slot:pilotSlots[gi],moving:rig.active===true,texture:rig.texture.width>0,
                ports:rig.portSamples|0,down:Number(rig.portDown)||0,flashes:rig.flashSamples|0,
                grip:rig.grip!=null,sight:rig.modLayer.sight!=null || rig.modCover.sight!=null,
                lamp:rig.modLayer.illuminator!=null,under:rig.modLayer.lower!=null,
                muzzle:rig.modLayer.muzzleDevice!=null,cooler:rig.modLayer.cooler!=null,extension:rig.modExtra!=null,
                atWaist:rig.atWaist===true,fresh:rig.newMag===true,discarded:rig.discarded===true,
                magVisible:rig.mag._visible===true,rack:rig.caddy._visible===true,
                magX:Number(rig.mag._x)||0,magY:Number(rig.mag._y)||0,tilt:Number(rig.mag._rotation)||0,
                bolt:Number(rig.bolt._x)||0,slide:Number(rig.port._x)||0,pump:Number(rig.pump._x)||0,
                shell:rig.shell._visible===true,cover:Number(rig.cover._rotation)||0,belt:Number(rig.belt._y)||0};
            heroObj.gunArt.push(art);
        }
    }
}
