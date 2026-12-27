import org.flashNight.arki.unit.Action.Shoot.*;
/** Compact read-only rows. Each page stays below the AVM1 constant pool
 * limit. Parse once per worn skin and only for the selected placement. */
class org.flashNight.arki.unit.Action.Shoot.GunSeries {
    private static var pages:Object;
    private static var cache:Object;

    private static function pair(data:Array,at:Number):Object {
        return {x:data[at],y:data[at+1]};
    }
    private static function vector(text:String):Array {
        if (!text.length) return [];
        var a:Array=text.split(",");
        for (var i:Number=0;i<a.length;i++) a[i]=Number(a[i]);
        return a;
    }
    private static function rail(data:Array,at:Number):Object {
        return {supported:data[at]==1,mountPoint:pair(data,at+1),railSpan:{x1:data[at+3],x2:data[at+4]}};
    }

    public static function get(id:String):Object {
        if (id==null || id.indexOf("枪-")!=0) return null;
        if (pages==undefined) {
            cache={};pages={};
            GunSeriesPageA.register(pages);
            GunSeriesPageB.register(pages);
            GunSeriesPageC.register(pages);
            GunSeriesPageD.register(pages);
            GunSeriesPageE.register(pages);
            GunSeriesPageF.register(pages);
            GunSeriesPageG.register(pages);
            GunSeriesPageH.register(pages);
            GunSeriesPageI.register(pages);
            GunSeriesPageJ.register(pages);
            GunSeriesPageK.register(pages);
            GunSeriesPageL.register(pages);
            GunSeriesPageM.register(pages);
            GunSeriesPageN.register(pages);
        }
        if (cache[id]!=undefined) return cache[id];
        var load:Function=pages[id];
        if (load==null) return null;
        var raw:String=load(id);
        if (raw==null) return null;
        var groups:Array=raw.split("|");
        var h:Array=vector(groups[1]);
        var m:Array=vector(groups[2]);
        var prop:Array=groups[3].split(",");
        var grip:Object=pair(h,22);
        grip.role=h[24]==1 ? "foregrip" : "handguard";
        var pin:Object=pair(h,0);
        var muzzle:Object={x:h[0],y:h[1],visualTip:pair(h,2),angleDeg:h[4]};
        var port:Object={x:h[5],y:h[6],ejectDirDeg:h[7]};
        var handle:Object={x:h[8],y:h[9],pullTravelPx:h[10]};
        var mag:Object={detachable:h[39]!=1,topSeat:pair(h,11),bottomTip:pair(h,13),insertDirDeg:h[15],wellCenter:pair(h,16)};
        var optic:Object=rail(m,0);optic.builtInOptic=m[5]==1;
        var lower:Object=rail(m,6);lower.hasBuiltInSubweapon=m[11]==1;
        var sockets:Object={opticRail:optic,underbarrelRail:lower,
            sideRail:{supported:m[12]==1,mountPoint:pair(m,13),emitDirDeg:m[15],hasBuiltInLaserOrLight:m[16]==1},
            muzzleDevice:{supported:m[17]==1,builtInSuppressor:m[18]==1,mountPoint:muzzle.visualTip,angleDeg:m[19]},
            railBase:{supported:m[20]==1},charm:{supported:m[21]==1,mountPoint:pair(m,22)},
            magExtension:{supported:m[24]==1,mountPoint:mag.bottomTip,extendDirDeg:m[25]},
            barrelPeripheral:{supported:m[26]==1,mountPoint:pair(m,27)}};
        var a:Object={muzzle:muzzle,chargingHandle:handle,ejectionPort:port,magazine:mag,modSockets:sockets,
            hands:{reloadHandTarget:pair(h,20),offHandSupport:grip}};
        var cuts:Array=[];var bridges:Array=[];
        var recess:Array=null;
        var recessFor:String=null;
        for (var i:Number=4;i<groups.length;i++) {
            var v:Array=groups[i].split(":");
            var q:Array=vector(v[1]);
            if (v[0]=="bridge") bridges.push(q);
            else if (v[0]=="boltWell" || v[0]=="portWell") {
                recess=q;
                recessFor=v[0]=="boltWell" ? "bolt" : "port";
            }
            else {
                var x:Number=Number(q.shift());
                var y:Number=Number(q.shift());
                cuts.push([v[0],x,y,q]);
            }
        }
        var p:Object={dressupId:id,mechanism:groups[0],anchors:a,cuts:cuts,bridges:bridges,pivotCheck:pin,
            supplyKind:prop[0],supplyScale:Number(prop[1]),supplyTravel:Number(prop[2]),noRound:prop[3]=="1",manualBolt:prop[4]=="1",
            rearFeed:prop[5]=="1",supplyFinish:prop[prop.length-1],recess:recess,recessFor:recessFor,
            lipHalfWidth:h[18],extensionHalfWidth:h[19],hiddenLength:h[25],reciprocates:h[26]==1,
            bounds:{xMin:h[27],yMin:h[28],xMax:h[29],yMax:h[30]},nativeBore:h[31]==1,
            liveTexture:h[32]==1,delayEject:h[33],tube:h[34]==1,heavy:h[35]==1,rounds:h[36],
            hiddenBolt:h[37]==1,holdCase:h[38]==1,noDrop:h[39]==1,externalBolt:h[40]==1,axial:h[41]==1,series:true,nativeFire:h[47]==1,idleFrame:h[48],otherFrame:h[49],shellRack:h[50]==1,coverAngle:h[51],flint:h[52]==1,nativeBelt:h[53]==1,guardBounds:h[60]==1,
            childClock:h[54]==1,dualBore:h[55]==1,doubleDrum:h[55]==1 && groups[0]=="cylinder",service:h[61]==1,serviceDy:h[62],idleMarker:h[63]==1 ? pair(h,64) : null,idleOffsetX:h[66],idleOffsetY:h[67],payloadOnly:h[68]==1,reloadOnly:h[69]==1,pivot2:pair(h,56),feed2:pair(h,58),
            tubeRect:h[42]>0 ? {x:h[43],y:h[44],w:h[45]-h[43],h:h[46]-h[44]} : null};
        if (h.length>=76) {
            p.withdrawStart=h[75];
            p.latchPitch=h[74];
            p.holdFeed=h[70]==1;
            p.handoff={start:h[71],duration:h[72],arc:h[73]};
        }
        if (prop.length==9) p.ventStroke={x:Number(prop[6]),y:Number(prop[7])};
        cache[id]=p;
        return p;
    }
}
