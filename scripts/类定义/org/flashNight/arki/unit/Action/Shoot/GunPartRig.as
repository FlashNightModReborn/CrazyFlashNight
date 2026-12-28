import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasPilot;
import org.flashNight.arki.unit.Action.Shoot.GunSupplyArt;
import org.flashNight.arki.unit.Action.Shoot.GunAtlasMods;
import org.flashNight.arki.unit.Action.Shoot.GunCasePolicy;
import org.flashNight.arki.unit.Action.Shoot.GunReplayProbe;
import org.flashNight.arki.unit.Action.Shoot.GunModLayer;

/**
 * Keep the native skin, timeline, named markers and gameplay reference alive.
 * Only the moving polygons borrow texture from this exact placement. No
 * external PNG, weapon library mutation or independent animation timer.
 */
class org.flashNight.arki.unit.Action.Shoot.GunPartRig {
    // Live bitmap counts, not GC or total process memory. A world ledger
    // retains only pixel leases; it never points at a hero, skin, or rig.
    private static var created:Number=0;
    private static var freed:Number=0;
    private static var textureBytes:Number=0;
    private static var peakBytes:Number=0;
    private static var refreshes:Number=0;
    private static var copiedPixels:Number=0;

    public static function counters():Object {
        return {created:created,freed:freed,live:created-freed,bytes:textureBytes,
            peak:peakBytes,redraws:refreshes,pixels:copiedPixels};
    }

    private static function own(p:Object,unit:MovieClip,slot:String):Void {
        var image:BitmapData=p.texture;
        var lease:Object={image:image,bytes:image.width*image.height*4,index:-1};
        p.lease=lease;
        p.owner.__gunArt=p;
        ++created;
        textureBytes+=lease.bytes;
        if (peakBytes<textureBytes) peakBytes=textureBytes;
        var unitSlots:Object=unit.__gunArtSlots;
        if (unitSlots==null) unit.__gunArtSlots=unitSlots={retire:GunPartRig.retireUnit};
        var previous:Object=unitSlots[slot];
        if (previous!=null && previous!==p) releaseOwned(previous,false);
        p.slotSet=unitSlots;
        p.slotName=slot;
        if (slot=="手枪" || slot=="手枪2") holster(p);
        unitSlots[slot]=p;
        var world:MovieClip=unit._parent;
        if (!world || world!==_root.gameworld) return;
        var pool:Object=world.__gunArtPool;
        if (pool==null) world.__gunArtPool=pool={list:[],retire:GunPartRig.retireWorld};
        lease.list=pool.list;
        lease.index=pool.list.length;
        pool.list.push(lease);
    }

    private static function returnImage(lease:Object):Void {
        if (lease==null || lease.image==null) return;
        var list:Array=lease.list;
        var i:Number=lease.index;
        if (list!=null && i>=0 && list[i]===lease) {
            var last:Object=list.pop();
            if (last!==lease) {list[i]=last;last.index=i;}
        }
        lease.index=-1;
        lease.list=null;
        var image:BitmapData=lease.image;
        lease.image=null;
        textureBytes-=lease.bytes;
        ++freed;
        image.dispose();
    }

    public static function retireWorld(pool:Object):Void {
        while (pool.list.length>0) returnImage(pool.list[pool.list.length-1]);
    }

    public static function retireUnit(slots:Object):Void {
        releaseOwned(slots.长枪,true);
        releaseOwned(slots.手枪,true);
        releaseOwned(slots.手枪2,true);
    }

    public static function releaseIdentity(owner:Object):Void {
        if (owner!=null && owner.__gunArt!=null && owner.__gunArt.owner===owner)
            releaseOwned(owner.__gunArt,true);
    }

    /** 装扮自身在变形时旋转。同级的分件遮罩和挂件不会继承这层局部变换。
     * 仅在写入变换时调用，保持泵把、枪栓等子件各自的位移和纹理租约。 */
    public static function syncSkinTransform(skin:MovieClip):Void {
        var owner:Object = skin.__dressupPlacementIdentity;
        if (owner == null || skin._parent == null) return;
        var p:Object = skin.__gunParts;
        if (p == null) p = owner.__staticGun;
        if (p == null || p.retired || p.owner !== owner || p.skin !== skin || p.stamp == null) return;
        var layer:MovieClip = p.root;
        if (layer._parent !== skin._parent || layer.__atlasOwner !== owner) return;
        // AVM1 旧引用可能按路径指向后来的同名图层，必须同时核对本次安装的标记。
        if ((p.carried ? layer.__gunMount : layer.__gunArtGeneration) !== p.stamp) return;
        layer.transform.matrix = skin.transform.matrix;
    }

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
    private static function barrelBridge(p:Object,b:MovieClip,line:Array):Void {
        var tip:Object=p.profile.anchors.muzzle.visualTip;
        var span:Number=p.profile.anchors.chargingHandle.pullTravelPx;
        if (!tip || !(span>0)) return;
        var l:Number=99999,r:Number=-99999;
        var n:Number=line.length;
        // Stroke along the signed bore line; never bridge an air gap to a
        // handle more than four local units behind the barrel end.
        for (var i:Number=0;i<n;i+=2) {
            var j:Number=(i+2)%n;
            var y0:Number=line[i+1],y1:Number=line[j+1];
            if ((y0>tip.y)==(y1>tip.y)) continue;
            var x:Number=line[i]+(line[j]-line[i])*(tip.y-y0)/(y1-y0);
            l=Math.min(l,x);r=Math.max(r,x);
        }
        if (r<tip.x-4 || l>tip.x || r-l<4) return;
        var len:Number=Math.min(span+3,tip.x-l);
        if (!(len>3)) return;
        rect(b,0x15171a,tip.x-len,tip.y-2.4,len,4.8);
        rect(b,0x61666a,tip.x-len,tip.y-1.7,len-1.5,1.1);
        rect(b,0x33383d,tip.x-len,tip.y-0.6,len-1.5,1.4);
        rect(b,0x8b8b84,tip.x-1.6,tip.y-1.7,0.8,3.3);
        p.innerBarrel=true;
    }

    private static function interior(p:Object):Void {
        var b:MovieClip=p.inside;
        var k:String=p.id;
        if (p.profile.mechanism!=null) {
            // Back the exact port and handle recess, never a generic M4 well.
            var pieces:Array=p.profile.cuts;
            for (var i:Number=0;i<pieces.length;i++) {
                var contour:Array=pieces[i];
                var key:String=contour[0];
                if (p.profile.recess!=null && key==p.profile.recessFor) {
                    metal(b,0x141519,p.profile.recess);
                } else if (key=="port" || (key=="bolt" && !p.profile.externalBolt && p.profile.mechanism!="grip")) {
                    metal(b,0x141519,contour[3]);
                } else if (key=="bolt" && p.profile.mechanism=="grip") {
                    // Expose the inner barrel on a moving slide, not a black
                    // silhouette of the entire original slide. Only draw if the
                    // cut actually crosses the bore (many SMGs have rear bolts).
                    barrelBridge(p,b,contour[3]);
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
                if (p.profile.mechanism=="rotary") {GunSupplyArt.links(p,plate);return;}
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
                // The shell is not part of the steel lips. An empty
                // discarded magazine never shows an unfired brass round.
                var brass:MovieClip=plate.createEmptyMovieClip("round",1);
                rect(brass,0xb08240,-w+2,-6.5,w+3,1.5);
                p.brass=brass;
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
        GunSupplyArt.draw(p,s);
    }

    // Waist-side support for a temporarily parked paired weapon. A lip and
    // a small stamped tongue are visible on the outside of the receiver.
    private static function holster(p:Object):Void {
        var clasp:MovieClip=p.root.createEmptyMovieClip("restCup",77);
        p.holster=clasp;
        clasp._visible=false;
        metal(clasp,0x101213,[-17,-8,-12,-8,-10,-3,10,-3,12,-8,17,-8,16,4,13,8,-13,8,-16,4]);
        metal(clasp,0x503b2b,[-15,-6,-13,-6,-11,-1,11,-1,13,-6,15,-6,14,3,12,6,-12,6,-14,3]);
        rect(clasp,0x846649,-12,0,24,1.35);
        rect(clasp,0x201b19,-4.8,-6.6,9.6,13);
        rect(clasp,0x644b30,-3.6,-5.6,7.2,10);
        rect(clasp,0x211e1b,-2.3,-3.2,4.6,5.1);
        rect(clasp,0xc1a472,-1.7,-2.4,3.4,3.1);
        rect(clasp,0x967d58,-12,1.8,2.4,2.6);
        rect(clasp,0x967d58,9.6,1.8,2.4,2.6);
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
            // Native getBounds records can compare loosely equal to null.
            if (ink!==null && ink!==undefined && isFinite(ink.xMin+ink.xMax+ink.yMin+ink.yMax)) {
                left=Math.min(left,ink.xMin);top=Math.min(top,ink.yMin);
                right=Math.max(right,ink.xMax);bottom=Math.max(bottom,ink.yMax);
            }
        }
        var cuts:Array=p.profile.cuts;
        if (cuts!=null && cuts.length>0) {
            // Includes the pilot and wave profiles. Only the bitmap camera
            // is cropped: keep the original external mask in skin space.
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
                // Keep a near-edge stroke on the same native pixel grid as
                // the skin. Avoid a one- or two-pixel scissor on fine ink.
                if (!p.profile.series && x-left>0 && x-left<=3) x=Math.floor(left);
                if (!p.profile.series && y-top>0 && y-top<=3) y=Math.floor(top);
                w=Math.ceil(maxX)-x+2;h=Math.ceil(maxY)-y+2;
            }
        }
        if (!(w>0 && h>0) || w>1400 || h>1400) return;
        var bitmap:BitmapData;
        // Single allocation boundary. A decoration failure cannot block fire.
        try { bitmap=new BitmapData(w*2,h*2,true,0); }
        catch (error) { return; }
        if (!bitmap || bitmap.width!=w*2 || bitmap.height!=h*2) {
            if (bitmap) bitmap.dispose();
            return;
        }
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
        if (p && (!p.owner || p.owner!==skin.__dressupPlacementIdentity ||
                  p.root.__atlasOwner!==p.owner || p.retired || p.lease.image==null)) {
            // Resolve a stale lease even if the MovieClip at its old path is
            // already another actor. Never unmask that actor by its path.
            releaseOwned(p,true);
            p=null;
        }
        if (p) {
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
        p.visualTuning=GunAtlasPilot.tuning(p.id);
        p.stamp={};
        layer.__gunArtGeneration=p.stamp;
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
        p.caseArt=GunCasePolicy.get(p.id);
        own(p,unit,slot);
        GunAtlasMods.sync(unit,slot,skin,profile);
        calibrate(p);
        return p;
    }

    // An activation used to resample the entire image on every shot,
    // including a still frame. Track the live visual clocks, not the gun
    // clock. A moving child refreshes immediately. A scripted same-frame
    // overlay gets a bounded refresh; a new reload never reuses shot ink.
    private static function refresh(p:Object,masked:Boolean):Void {
        var skin:MovieClip=p.skin;
        var belt:MovieClip=skin.动画;
        var window:MovieClip=skin.弹匣;
        if (!p.profile.liveTexture && belt==null && window==null) return;
        var now:Number=Number(_root.帧计时器.当前帧数);
        var current:Number=skin._currentframe|0;
        var animation:Number=belt==null ? 0 : (belt._currentframe|0);
        var clipFrame:Number=window==null ? 0 : (window._currentframe|0);
        var loading:Boolean=p.sampleReload===true;
        var changed:Boolean=current!=p.artFrame || animation!=p.beltFrame || clipFrame!=p.windowFrame;
        // Only audited trees (skin + the two named clocks) may omit the
        // periodic sample. Unknown or scripted overlays keep their bound.
        // Still refresh on a newly attached child, re-entry into reload,
        // clock reset or any actual advancement, even in the same tick.
        var known:Boolean=p.visualTuning!=null && p.visualTuning.clockDriven===true;
        if (known && !changed) {
            changed=belt!==p.sourceBelt || window!==p.sourceWindow ||
                (belt!=null && (belt._visible!==p.beltShown || belt._alpha!==p.beltAlpha)) ||
                (window!=null && (window._visible!==p.windowShown || window._alpha!==p.windowAlpha));
        }
        var due:Boolean=p.copiedAt===undefined ||
            (isFinite(now) && (now<p.copiedAt || (!known && now-p.copiedAt>10)));
        if (!changed && !due && (!loading || p.wasLoading===true)) {
            p.wasLoading=loading;
            return;
        }
        if (known) {
            p.sourceBelt=belt;p.sourceWindow=window;
            if (belt!=null) {p.beltShown=belt._visible;p.beltAlpha=belt._alpha;}
            if (window!=null) {p.windowShown=window._visible;p.windowAlpha=window._alpha;}
        }
        if (masked) skin.setMask(null);
        p.texture.fillRect(p.texture.rectangle,0);
        p.texture.draw(skin,p.camera);
        if (masked) skin.setMask(p.aperture);
        p.artFrame=current;p.beltFrame=animation;p.windowFrame=clipFrame;
        p.wasLoading=loading;p.copiedAt=now;
        ++refreshes;
        copiedPixels+=p.texture.width*p.texture.height;
        if (_root._agentHarnessActive) p.redraws=(p.redraws|0)+1;
    }

    public static function pose(p:Object,active:Boolean):Void {
        if (!p || p.retired || p.texture==null || p.skin.__dressupPlacementIdentity!==p.owner
                || p.root.__atlasOwner!==p.owner || p.skin.__gunParts!==p) return;
        if (p.active==active) {
            if (active && p.aperture!=null && p.profile.liveTexture) refresh(p,true);
            return;
        }
        if (!active) p.wasLoading=false;
        if (p.brass!=null) p.brass._visible=true;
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
            refresh(p,false);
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
        if (skin!=null && skin.__gunParts!=null && skin.__gunParts.owner===skin.__dressupPlacementIdentity)
            releaseOwned(skin.__gunParts,false);
    }

    /** The lease is owned by a plain placement record, not a live display
     * path. Late unload and registry pruning can therefore arrive in either
     * order after a same-name attach without retiring the new bitmap. */
    public static function releaseOwned(p:Object,removing:Boolean):Void {
        if (p==null || p.retired) return;
        p.retired=true;
        var skin:MovieClip=p.skin;
        var same:Boolean=skin!=null && skin.__gunParts===p && p.owner===skin.__dressupPlacementIdentity;
        if (same) {
            if (p.outlet!=null && p.pin===skin.枪口位置 && p.pin._parent===skin
                    && Math.abs(p.pin._x-p.outlet.x)<0.06 && Math.abs(p.pin._y-p.outlet.y)<0.06) {
                p.pin._x=p.nativeX;p.pin._y=p.nativeY;
            }
            if (p.beltArt!=null && p.beltArt===skin.动画) p.beltArt.transform.matrix=p.beltBind;
            GunAtlasMods.release(skin);
            if (p.active && !p.profile.payloadOnly && !p.drawnOnly) skin.setMask(null);
            delete skin.__gunParts;
        }
        if (p.slotSet!=null && p.slotSet[p.slotName]===p) delete p.slotSet[p.slotName];
        if (p.owner!=null && p.owner.__gunArt===p) delete p.owner.__gunArt;
        if (p.root!=null && p.root.__atlasOwner===p.owner && p.root.__gunArtGeneration===p.stamp) {
            delete p.root.__gunArtGeneration;
            p.root.removeMovieClip();
        }
        if (p.lease!=null) returnImage(p.lease);
        else if (p.texture!=null) p.texture.dispose();
        p.texture=null;
        p.slotSet=null;
        if (same && !removing && typeof GunModLayer!="undefined" && typeof GunModLayer.restore=="function")
            GunModLayer.restore(skin);
    }

    /** Read-only scalar diagnostics, invoked only by the isolated harness. */
    public static function inspect(hero:MovieClip,heroObj:Object):Void {
        GunReplayProbe.inspect(hero,heroObj);
        heroObj.gunMemory=counters();
        heroObj.gunMemory.isolated=hero.__gunIsolatedTicks|0;
        heroObj.gunMemory.ignored=hero.__gunIgnoredFrames|0;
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
            var art:Object={id:rig.id,redraws:rig.redraws|0,pixels:rig.texture.width*rig.texture.height,
                supported:rig.holster!=null && rig.holster._visible===true,seating:rig.seats|0,loaded:rig.loadedFrames|0,unseated:rig.unseatedFrames|0,shifted:rig.shiftFrames|0,entered:rig.entryFrames|0,covers:rig.hingeFrames|0,bore:sample,series:rig.profile.mechanism,
                door:Number(rig.barrel._rotation)||Number(rig.barrel._x)||0,
                wheel:Number(rig.cylinder._y)||0,lever:Number(rig.lever._rotation)||0,
                open:Number(rig.cover._rotation)||0,cell:rig.column._visible===true,slot:pilotSlots[gi],moving:rig.active===true,texture:rig.texture.width>0,
                casing:rig.caseDisplay==null && rig.caseArt.silent ? "none" : rig.caseDisplay,
                retained:rig.cases|0,empties:rig.caseReleaseCount|0,spawned:rig.spawnedCases|0,blocked:rig.casesBlocked|0,
                ports:rig.portSamples|0,down:Number(rig.portDown)||0,flashes:rig.flashSamples|0,
                grip:rig.grip!=null,sight:rig.modLayer.sight!=null || rig.modCover.sight!=null,
                lamp:rig.modLayer.illuminator!=null,under:rig.modLayer.lower!=null,
                muzzle:rig.modLayer.muzzleDevice!=null,cooler:rig.modLayer.cooler!=null,extension:rig.modExtra!=null,
                atWaist:rig.atWaist===true,fresh:rig.newMag===true,discarded:rig.discarded===true,
                magVisible:rig.mag._visible===true,rack:rig.caddy._visible===true,
                magX:Number(rig.mag._x)||0,magY:Number(rig.mag._y)||0,tilt:Number(rig.mag._rotation)||0,
                bolt:Number(rig.bolt._x)||0,slide:Number(rig.port._x)||0,pump:Number(rig.pump._x)||0,
                shell:rig.shell._visible===true,cover:Number(rig.cover._rotation)||0,belt:Number(rig.belt._y)||0};
            var groupList:Array=rig.modGroups;
            for (var n:Number=0;n<groupList.length;n++) {
                var group:MovieClip=groupList[n];
                if (group.__gunGearOwner!==rig.modStamp) continue;
                if (group.lower!=null) art.under=true;
                if (group.sight!=null) art.sight=true;
                if (group.illuminator!=null) art.lamp=true;
                if (group.cooler!=null) art.cooler=true;
            }
            art.shellArt=rig.profile.supplyKind;
            art.portAge=rig.lastPortFrame;
            art.tactical=rig.tactical===true;
            art.cupFrames=rig.cupFrames|0;
            heroObj.gunArt.push(art);
        }
    }
}
