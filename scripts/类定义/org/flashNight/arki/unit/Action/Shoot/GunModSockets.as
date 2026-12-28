import org.flashNight.arki.unit.Action.Shoot.GunVisualData;
/**
 * Equipment attachment frames. These records are evaluated only when a loadout
 * changes. Cut pivots stay in skin coordinates even during an interrupted reload.
 * Never derive a mount from the current (possibly already moving) clip position.
 */
class org.flashNight.arki.unit.Action.Shoot.GunModSockets {
    public static function pivot(profile:Object, role:String):Array {
        var cuts:Array=profile.cuts;
        for (var i:Number=0;i<cuts.length;i++) if (cuts[i][0]==role) return cuts[i];
        return null;
    }

    private static function spans(piece:Array,point:Object,pad:Number):Boolean {
        if (piece==null || point==null) return false;
        var pts:Array=piece[3];
        var lo:Number=99999;var hi:Number=-99999;
        var top:Number=99999;var bottom:Number=-99999;
        for (var j:Number=0;j<pts.length;j+=2) {
            if (pts[j]<lo) lo=pts[j];
            if (pts[j]>hi) hi=pts[j];
            if (pts[j+1]<top) top=pts[j+1];
            if (pts[j+1]>bottom) bottom=pts[j+1];
        }
        return point.x>=lo-pad && point.x<=hi+pad && point.y>=top-pad && point.y<=bottom+pad;
    }

    public static function resolve(profile:Object):Object {
        if (profile.__modSockets!=null) return profile.__modSockets;
        var a:Object=profile.anchors;
        var s:Object=a.modSockets;
        var id:String=profile.dressupId;
        var kind:String=profile.mechanism;
        var pistol:Boolean=id.indexOf("枪-手枪-")==0 || id.indexOf("枪-短枪-")==0;
        var compact:Boolean=kind=="grip";
        var shortGun:Boolean=pistol && a.muzzle.visualTip.x<105;
        var base:Object={
            body:"root",upper:"root",lower:"root",side:"root",charm:"root",
            small:compact || shortGun,
            muzzleScale:compact ? 82 : (shortGun ? 70 : 100),
            sightScale:compact ? 72 : (shortGun ? 68 : 100),
            fixed:kind!=undefined && a.hands.offHandSupport.role=="foregrip",
            style:"box",width:profile.extensionHalfWidth
        };
        var hinge:Array=pivot(profile,"barrel");
        var slide:Array=pivot(profile,"bolt");
        var pump:Array=pivot(profile,"pump");
        var cover:Array=pivot(profile,"cover");
        var mag:Array=pivot(profile,"mag");
        if (hinge!=null) {
            base.body="barrel";
            // The stock and the hinge stay on opposite sides of the joint.
            if (spans(hinge,s.opticRail.mountPoint,4)) base.upper="barrel";
            if (spans(hinge,s.sideRail.mountPoint,5)) base.side="barrel";
            if (spans(hinge,s.underbarrelRail.mountPoint,6)) base.lower="barrel";
            if (spans(hinge,s.charm.mountPoint,2)) base.charm="barrel";
        } else if (cover!=null) {
            if (spans(cover,s.opticRail.mountPoint,2)) base.upper="cover";
            if (spans(cover,s.charm.mountPoint,0)) base.charm="cover";
        } else if (compact && slide!=null) {
            if (spans(slide,s.opticRail.mountPoint,5)) base.upper="bolt";
            if (spans(slide,s.charm.mountPoint,1.2)) base.charm="bolt";
        }
        if (pump!=null) {
            if (spans(pump,s.underbarrelRail.mountPoint,3)) base.lower="pump";
            if (spans(pump,s.sideRail.mountPoint,5)) base.side="pump";
        }
        if (kind=="top" && spans(mag,s.opticRail.mountPoint,0)) base.upper="mag";
        if (mag!=null && spans(mag,s.charm.mountPoint,0)) base.charm="mag";

        if (kind=="up") base.style="overhead";
        else if (kind=="belt" || kind=="rotary") base.style="belt";
        else if (kind=="drum") base.style="drum";
        else if (kind=="top") base.style="cassette";
        else if (kind=="cylinder" || kind=="gate") base.style="rim";
        else if (mag==null) base.style="port";
        else if (kind=="energy" || kind=="canister" || kind=="pod" || kind=="custom") base.style="cell";
        // A rail-supported device must not intersect the magazine or extend
        // past the muzzle. Preserve an authored rail span when scaling it.
        var rail:Object=s.underbarrelRail;
        var x:Number=rail.mountPoint.x;
        var tip:Number=a.muzzle.visualTip.x;
        var low:Number=rail.railSpan.x1;
        var high:Number=rail.railSpan.x2;
        if (!(high>low)) {low=x-12;high=x+12;}
        var safe:Number=low;
        if (mag!=null && kind!="top" && kind!="up") {
            var q:Array=mag[3];
            for (var n:Number=0;n<q.length;n+=2) {
                if (q[n]<x+10 && q[n]>safe && q[n+1]>=rail.mountPoint.y-3 && q[n+1]<rail.mountPoint.y+40) safe=q[n];
            }
        }
        var pad:Number=30;
        var factor:Number=Math.min(1,(tip-3-safe)/(78+pad));
        var center:Number=Math.min(high-2,Math.max(x,safe+pad*factor));
        factor=Math.min(factor,(tip-3-center)/78);
        base.lowerX=center;
        base.lowerScale=Math.max(0.42,factor);
        base.gripX=Math.min(high-2,Math.max(x,safe+15));
        tune(id,base);
        profile.__modSockets=base;
        return base;
    }

    // "mount" is validated and converted to local units by the exporter.
    // Read scalar fields only. The per-profile result is cached in resolve.
    private static function tune(id:String,b:Object):Void {
        var row:Object=GunVisualData.record(id);
        if (row==null || row.mount=="-") return;
        if (row.mountValues===undefined) row.mountValues=GunVisualData.json(row.mount);
        var values:Object=row.mountValues;
        if (values==null) return;
        for (var k:String in values) {
            if (k=="__proto__" || k=="prototype" || k=="constructor") continue;
            var value:Object=values[k];
            if (typeof value=="string" || (typeof value=="number" && isFinite(value))) b[k]=value;
        }
    }
}
