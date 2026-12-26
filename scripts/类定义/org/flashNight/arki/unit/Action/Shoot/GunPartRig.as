import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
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
                if (contour[0]!="mag") metal(b,0x141519,contour[3]);
            }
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

    private static function kit(p:Object):Void {
        if (p.mag==null) return;
        if (p.id=="枪-手枪-P90") {
            p.window=p.mag.createEmptyMovieClip("ammoWindow",170);
            p.window._visible=false;
            return;
        }
        if (p.id=="枪-长枪-M249") return;
        var pistol:Boolean=p.id=="枪-手枪-Glock 18" || p.profile.mechanism=="grip";
        var w:Number=p.profile.mechanism!=null ? p.profile.lipHalfWidth*0.82 : (pistol ? 5 : 10);
        var q:MovieClip=p.mag.createEmptyMovieClip("fresh",2);
        p.follower=q;
        q._visible=false;
        metal(q,0x1b1a19,[-w,-5,-w,-11,w-2,-11,w+1,-9,w+1,-6]);
        rect(q,0xae7331,-w+1,-10,w*1.6,3.4);
        rect(q,0xf3ca7b,-w+1,-10,w*1.55,1);
        rect(q,0x695332,-w+3,-10.5,1,4.3);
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
        var bitmap:BitmapData=new BitmapData(w*2,h*2,true,0);
        if (!bitmap || bitmap.width!=w*2) return;
        p.texture=bitmap;
        p.camera=new Matrix(2,0,0,2,-2*x,-2*y);
        bitmap.draw(p.skin,p.camera);
        var mask:MovieClip=p.root.createEmptyMovieClip("aperture",1);
        p.aperture=mask;
        // Exterior winds counter-clockwise, the cutouts clockwise.
        mask.beginFill(0,100);
        path(mask,[x-4,y-4,x-4,y+h+4,x+w+4,y+h+4,x+w+4,y-4],0,0);
        var cuts:Array=p.profile.cuts;
        for (var i:Number=0;i<cuts.length;i++) {
            var cut:Array=cuts[i];
            var part:MovieClip=p[cut[0]];
            var plate:MovieClip=part.createEmptyMovieClip("plate",1);
            var ox:Number=cut[1], oy:Number=cut[2];
            path(mask,cut[3],0,0);
            lips(p,cut[0],plate);
            plate.beginBitmapFill(bitmap,new Matrix(0.5,0,0,0.5,x-ox,y-oy),false,true);
            path(plate,cut[3],ox,oy);
            plate.endFill();
            plate._visible=false;
        }
        mask.endFill();
        mask._visible=false;
    }

    public static function bind(unit:MovieClip,slot:String,skin:MovieClip):Object {
        if (skin==null || skin.__dressupPlacementIdentity==null || unit[slot+"_引用"]!==skin) return null;
        if (skin.__gunAtlasId==undefined) return null;
        var profile:Object=GunAtlasPilot.get(skin.__gunAtlasId);
        if (!profile || skin._parent==null || skin.枪口位置==null) return null;
        var pin:Object=profile.pivotCheck;
        if (Math.abs(skin.枪口位置._x-pin.x)>0.25 || Math.abs(skin.枪口位置._y-pin.y)>0.25) return null;
        var p:Object=skin.__gunParts;
        if (p && p.owner===skin.__dressupPlacementIdentity && p.root.__atlasOwner===p.owner) {
            GunAtlasMods.sync(unit,slot,skin,profile);
            return p;
        }
        var holder:MovieClip=skin._parent;
        var layer:MovieClip=holder.createEmptyMovieClip("__gunPartsLayer",holder.getNextHighestDepth());
        if (layer==null) return null;
        layer.transform.matrix=skin.transform.matrix;
        layer.__atlasOwner=skin.__dressupPlacementIdentity;
        p={root:layer,owner:layer.__atlasOwner,profile:profile,id:profile.dressupId,skin:skin,active:false};
        skin.__gunParts=p;
        p.inside=layer.createEmptyMovieClip("interior",2);
        p.inside._visible=false;
        interior(p);
        var cuts:Array=profile.cuts;
        for (var i:Number=0;i<cuts.length;i++) {
            var cut:Array=cuts[i];
            var mc:MovieClip=layer.createEmptyMovieClip(cut[0],10+i);
            mc._x=cut[1];mc._y=cut[2];
            p[cut[0]]=mc;
        }
        prepare(p);
        kit(p);
        GunAtlasMods.sync(unit,slot,skin,profile);
        return p;
    }

    public static function pose(p:Object,active:Boolean):Void {
        if (!p || p.active==active || p.texture==null || p.skin.__dressupPlacementIdentity!==p.owner
                || p.root.__atlasOwner!==p.owner || p.skin.__gunParts!==p) return;
        if (active) {
            // P90 cartridges and M249 links are live clips. Sample the current
            // frame before cutting, without stopping the original timeline.
            if (p.skin.弹匣!=undefined || p.skin.动画!=undefined) {
                p.texture.fillRect(p.texture.rectangle,0);
                p.texture.draw(p.skin,p.camera);
            }
            p.aperture._visible=true;
            p.skin.setMask(p.aperture);
        } else {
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
        GunAtlasMods.release(skin);
        if (p.active) skin.setMask(null);
        if (p.root.__atlasOwner===p.owner) p.root.removeMovieClip();
        if (p.texture!=null) p.texture.dispose();
        p.texture=null;
        delete skin.__gunParts;
    }
}
