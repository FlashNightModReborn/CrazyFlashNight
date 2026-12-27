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

    // Corrections compiled by tools/gun-performance/build-mod-sockets.py.
    private static function tune(id:String,b:Object):Void {
        // BEGIN generated mount rules
        if (id=="枪-手枪-Codex-钛合金P90") {b.mountX=-36.15;b.mountY=-35.7;return;}
        if (id=="枪-手枪-Glock 18") {b.muzzleScale=82;b.sightScale=72;b.upper="bolt";b.width=8;return;}
        if (id=="枪-手枪-HDBHshotgun") {b.mountX=83.4;b.mountY=-21.45;b.mountStyle="saddle";return;}
        if (id=="枪-手枪-KHAOS 12") {b.railWidth=26;b.sightDx=-22;b.sightDy=1;b.sightScale=87;return;}
        if (id=="枪-手枪-Kel-Tec-P50") {b.mountX=47.85;b.mountY=-18.2;b.mountScale=66;b.upper="cover";return;}
        if (id=="枪-手枪-Killer 7" || id=="枪-长枪-诛神枪") {b.sightDy=3.5;return;}
        if (id=="枪-手枪-LS06") {b.mountX=23.6;b.mountY=-47.6;return;}
        if (id=="枪-手枪-Mossberg500") {b.mountX=215.85;b.mountY=-23.9;b.mountStyle="cap";return;}
        if (id=="枪-手枪-OPDW17") {b.mountX=-55.55;b.mountY=-34.2;return;}
        if (id=="枪-手枪-OPDW17EXS") {b.mountX=11.9;b.mountY=-50.8;b.upper="mag";return;}
        if (id=="枪-手枪-P90") {b.glassX=58;b.glassY=-56;b.muzzleScale=82;b.style="window";return;}
        if (id=="枪-手枪-SPAS12") {b.mountX=289.6;b.mountY=-12.85;b.mountStyle="cap";return;}
        if (id=="枪-手枪-SPAS12-B2") {b.mountX=294.9;b.mountY=-12.8;b.mountStyle="cap";return;}
        if (id=="枪-手枪-WaltherP99C") {b.upper="bolt";return;}
        if (id=="枪-手枪-Webley") {b.mountX=21.45;b.mountY=-34.95;b.mountStyle="rim";return;}
        if (id=="枪-手枪-双管猎枪") {b.mountX=81.15;b.mountY=-35.6;b.mountStyle="saddle";return;}
        if (id=="枪-手枪-土制转管手枪") {b.mountX=43.35;b.mountY=-21.95;b.mountStyle="rim";return;}
        if (id=="枪-手枪-无枪托ZUX197") {b.mountX=180.7;b.mountY=-15.4;b.mountStyle="cap";return;}
        if (id=="枪-手枪-穿刺LS06") {b.mountX=10.7;b.mountY=-48.05;return;}
        if (id=="枪-手枪-蝎式冲锋枪弹鼓版") {b.charmDx=10;b.charmDy=2;b.mountAngle=-17;b.mountX=57.2;b.mountY=30.0;return;}
        if (id=="枪-手枪-超级矮个子") {b.mountX=163.65;b.mountY=-31.5;b.mountStyle="cap";return;}
        if (id=="枪-手枪-超级跟班") {b.mountX=44.0;b.mountY=38.65;b.mountScale=72;b.style="gauge";return;}
        if (id=="枪-手枪-钛合金P90") {b.mountX=-33.8;b.mountY=-38.0;return;}
        if (id=="枪-长枪-061ABSR") {b.mountAngle=11;b.mountX=42.7;b.mountY=-114.9;b.width=20;return;}
        if (id=="枪-长枪-53式步骑枪" || id=="枪-长枪-Codex-53式步骑枪黑爪") {b.mountX=29.85;b.mountY=-3.5;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-53式步骑枪墨冰" || id=="枪-长枪-53式步骑枪狱火") {b.mountX=30.0;b.mountY=-3.55;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-AMML3") {b.mountLight="brass";b.mountX=-133.6;b.mountY=-39.05;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-AR57") {b.mountX=63.9;b.mountY=-38.4;return;}
        if (id=="枪-长枪-AUG" || id=="枪-长枪-AUG墨冰全涂装" || id=="枪-长枪-AUG狱火" || id=="枪-长枪-Codex-AUG黑爪") {b.lowerDy=-8;return;}
        if (id=="枪-长枪-Codex-QJZ171" || id=="枪-长枪-Codex-钛合金QJZ171") {b.sightDx=-10;b.sightScale=74;b.upper="root";return;}
        if (id=="枪-长枪-Codex-UMP墨冰" || id=="枪-长枪-Codex-UMP狱火" || id=="枪-长枪-Codex-UMP黑爪" || id=="枪-长枪-UMP") {b.lowerDy=-2;return;}
        if (id=="枪-长枪-Codex-XM1014黑爪" || id=="枪-长枪-XM1014") {b.mountX=293.85;b.mountY=-20.25;b.mountStyle="cap";return;}
        if (id=="枪-长枪-Codex-白火铳黑爪" || id=="枪-长枪-白火铳") {b.mountX=84.8;b.mountY=-22.25;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-DBHshotgun") {b.lowerDy=-3;b.mountX=89.45;b.mountY=-32.5;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-FM92刺弹炮") {b.mountX=248.5;b.mountY=-12.2;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-FNSLP半自动霰弹枪") {b.mountX=266.45;b.mountY=-18.3;b.mountStyle="cap";return;}
        if (id=="枪-长枪-FSC7") {b.mountLight="brass";b.mountX=91.6;b.mountY=-85.85;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-G11") {b.mountX=105.0;b.mountY=-49.05;return;}
        if (id=="枪-长枪-KaiShek") {b.mountX=67.3;b.mountY=-23.0;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-M134") {b.lowerDy=-4;return;}
        if (id=="枪-长枪-M249") {b.style="crate";b.upper="cover";return;}
        if (id=="枪-长枪-M24SWS") {b.mountX=52.85;b.mountY=-18.65;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-M3 Rocket Launcher") {b.mountLight="brass";b.mountX=-119.85;b.mountY=-46.4;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-M4A1狱火") {b.accent=16746545;return;}
        if (id=="枪-长枪-M79式榴弹发射器") {b.mountX=57.3;b.mountY=-29.95;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-MP40BLACK") {b.lowerScale=0.48;b.lowerX=51;b.railWidth=26;b.sightDx=29;b.sightDy=1.5;b.sightScale=84;return;}
        if (id=="枪-长枪-Marlin1895") {b.mountX=226.3;b.mountY=-31.0;b.mountStyle="cap";return;}
        if (id=="枪-长枪-Milkor MGL榴弹发射器" || id=="枪-长枪-光子破坏炮") {b.sightDy=2.5;return;}
        if (id=="枪-长枪-NLAW") {b.mountLight="brass";b.mountX=-125.35;b.mountY=-29.25;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-OPDW17EXL") {b.mountX=14.0;b.mountY=-58.5;b.upper="mag";return;}
        if (id=="枪-长枪-PPSh41") {b.mountX=80.0;b.mountY=27.6;return;}
        if (id=="枪-长枪-RPG") {b.mountLight="brass";b.mountX=74.6;b.mountY=-37.05;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-RPG7V2") {b.mountLight="brass";b.mountX=47.9;b.mountY=-42.05;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-SHRAPNEL") {b.mountX=268.25;b.mountY=-28.5;b.mountStyle="cap";return;}
        if (id=="枪-长枪-SPAS12") {b.mountX=299.7;b.mountY=-33.4;b.mountStyle="cap";return;}
        if (id=="枪-长枪-TTI Benelli M4") {b.mountX=262.3;b.mountY=-20.4;b.mountStyle="cap";return;}
        if (id=="枪-长枪-TYPE79") {b.gripX=77;b.lowerScale=0.7;b.lowerX=82;return;}
        if (id=="枪-长枪-TYPE79TAPSII") {b.lowerDy=-1.5;return;}
        if (id=="枪-长枪-Type56R") {b.mountX=72.35;b.mountY=-12.5;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-XM1014墨冰" || id=="枪-长枪-XM1014狱火") {b.mountX=293.65;b.mountY=-20.45;b.mountStyle="cap";return;}
        if (id=="枪-长枪-ZB-26") {b.mountAngle=12;b.mountX=50.25;b.mountY=-104.8;b.width=19;return;}
        if (id=="枪-长枪-ZUX197") {b.mountX=181.6;b.mountY=-15.4;b.mountStyle="cap";return;}
        if (id=="枪-长枪-中国湖榴弹发射器") {b.mountX=252.8;b.mountY=-15.2;b.mountStyle="cap";return;}
        if (id=="枪-长枪-勃朗宁725双管霰弹枪") {b.mountX=97.4;b.mountY=-27.2;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-单管步枪") {b.mountX=91.95;b.mountY=-33.5;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-单管霰弹枪") {b.lowerDy=-3;b.mountX=100.65;b.mountY=-43.7;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-双管白火铳") {b.mountX=83.8;b.mountY=-23.25;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-土豆炮") {b.mountLight="fuel";b.mountX=16.55;b.mountY=17.4;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-墨冰白火铳" || id=="枪-长枪-狱火白火铳") {b.mountX=85.6;b.mountY=-22.65;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-巨兽") {b.mountX=149.85;b.mountY=28.7;b.width=27;return;}
        if (id=="枪-长枪-杠杆式霰弹枪") {b.mountX=244.4;b.mountY=-32.5;b.mountStyle="cap";return;}
        if (id=="枪-长枪-毒蛛") {b.mountX=250.0;b.mountY=-19.25;b.mountStyle="cap";return;}
        if (id=="枪-长枪-毛瑟98k") {b.mountX=48.25;b.mountY=-9.25;b.mountStyle="saddle";return;}
        if (id=="枪-长枪-汤姆逊冲锋枪") {b.mountX=46.55;b.mountY=20.5;return;}
        if (id=="枪-长枪-炎魔枪A100" || id=="枪-长枪-炎魔枪B100") {b.mountLight="ember";b.mountX=77.5;b.mountY=-39.65;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-烈焰枪A100" || id=="枪-长枪-烈焰枪B100") {b.mountLight="ember";b.mountX=77.3;b.mountY=-39.0;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-牛仔的温切斯特") {b.mountX=247.1;b.mountY=-16.8;b.mountScale=68;b.mountStyle="cap";return;}
        if (id=="枪-长枪-能量狙击枪") {b.mountX=158.1;b.mountY=-20.4;b.mountStyle="gauge";return;}
        if (id=="枪-长枪-远古诛神枪") {b.sightDy=3;return;}
        if (id=="枪-长枪-逻辑工作室一型") {b.mountX=130.75;b.mountY=-15.95;b.mountStyle="saddle";b.railWidth=63;b.upper="bolt";return;}
        if (id=="枪-长枪-雷明登870") {b.mountX=243.65;b.mountY=-24.2;b.mountStyle="cap";return;}
        if (id=="枪-长枪-雷明登870急速型") {b.mountX=213.65;b.mountY=-23.2;b.mountStyle="cap";b.sideDx=-13;return;}
        if (id=="枪-长枪-雷明登870警用型") {b.mountX=213.15;b.mountY=-23.2;b.mountStyle="cap";b.sideDx=-13;return;}
        if (id=="枪-长枪-龙炎") {b.mountX=247.35;b.mountY=-22.65;b.mountStyle="cap";return;}
        // END generated mount rules
    }
}
