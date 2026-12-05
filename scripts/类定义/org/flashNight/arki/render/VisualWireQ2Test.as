import org.flashNight.arki.render.*;

class org.flashNight.arki.render.VisualWireQ2Test {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(value:Boolean,label:String):Void {
        if(value)passed++;else{failed++;trace("[TEST_FAIL] VisualWireQ2Test: "+label);}
    }
    private static function packet():String {
        BulletVisualProbe.flush();FrameBroadcaster.send();
        return _root.server.last.substring(_root.server.last.indexOf("\x05")+1);
    }

    private static function checkCapacity(world:MovieClip, server:Object):Void {
        var styles:Array = [];
        for (var i:Number = 0; i < 256; i++) styles.push({ordinaryLinkage:"gallery-" + i});
        var caps:Object = {version:1, mode:"native", maxOrdinary:1024, maxTotal:16384,
            maxUnits:15360, styles:styles, gunChainPrefixes:["纵向联弹"]};
        BulletVisualProbe.configure(caps);
        check(server.last == "Vbullet|caps_invalid" && BulletVisualProbe.nativeEpoch() < 0,
            "caps1 is rejected by Q2 ordinary");
        ChainVisualBridge.configure(caps);
        check(server.last == "Vchain|caps_invalid" && ChainVisualBridge.flush() == null,
            "caps1 is rejected by Q2 chain");
        trace("[Q2_CAPS] version=1 ordinary=Vbullet|caps_invalid chain=Vchain|caps_invalid");
        caps.version = 2;
        BulletVisualProbe.configure(caps);
        var clips:Array = [];
        for (i = 0; i < styles.length; i++) {
            var bullet:MovieClip = world.createEmptyMovieClip("g" + i, 10 + i);
            bullet.子弹种类 = "gallery-" + i;
            bullet._x = 10 + i;
            bullet._y = 20;
            BulletVisualProbe.registerNormal(bullet);
            clips.push(bullet);
        }
        check(BulletVisualProbe.trackedCount() == 256 && clips[255].__nativeVisualOwned === true
            && clips[255]._alpha === 0, "all 256 MovieClips bind as native");
        var high:MovieClip = clips[255];
        for (var mask:Number = 0; mask < 16; mask++) {
            high._rotation = (mask & 1) != 0 ? -91.5 : 0;
            high._xscale = (mask & 2) != 0 ? -125 : 100;
            high._yscale = (mask & 4) != 0 ? 87.5 : 100;
            high.__nativeVisualAlpha = (mask & 8) != 0 ? 37.5 : 100;
            var rows:Array = packet().split(";");
            check(rows.length == 257 && Number(rows[1].split(",")[0]) == 0
                && Number(rows[256].split(",")[0]) == (255 + 256 * mask),
                "Q2 row coverage at style 255 and mask " + mask);
        }
        caps.mode = "shadow";
        BulletVisualProbe.configure(caps);
        check(BulletVisualProbe.nativeEpoch() < 0 && BulletVisualProbe.trackedCount() == 256,
            "shadow suspends Q2 with 256 live owned clips");
        caps.mode = "native";
        BulletVisualProbe.configure(caps);
        check(packet().split(";").length == 257, "regrant resends the live Q2 snapshot");
        ChainVisualBridge.configure(caps);
        check(ChainVisualBridge.isEnabled() && ChainVisualBridge.flush() != null, "caps2 accepts 256 chain addresses");
        styles.push({ordinaryLinkage:"over-capacity"});
        BulletVisualProbe.disconnect();
        BulletVisualProbe.configure(caps);
        check(server.last == "Vbullet|caps_invalid" && BulletVisualProbe.trackedCount() == 0,
            "257 styles fail without truncation");
        ChainVisualBridge.configure(caps);
        check(server.last == "Vchain|caps_invalid" && ChainVisualBridge.flush() == null,
            "257 chain styles fail without truncation");
        for (i = 0; i < clips.length; i++) clips[i].removeMovieClip();
        trace("[Q2_CAPACITY] styles=256 masks=16 overCapacity=257");
    }
    public static function runAllTests():Void {
        passed=0;failed=0;
        var oldWorld:MovieClip=_root.gameworld, oldServer:Object=_root.server, oldTimer:Object=_root.帧计时器;
        var server:Object={isSocketConnected:true,last:""};
        server.sendSocketMessage=function(message:String):Boolean {server.last=message;return true;};
        server.sendServerMessage=function(message:String):Void {};
        _root.server=server;_root.帧计时器={当前帧数:11};
        var world:MovieClip=_root.createEmptyMovieClip("__q2World",_root.getNextHighestDepth());_root.gameworld=world;
        VisualWireService.retire();BulletVisualProbe.resetScene();
        BulletVisualProbe.configure({version:2,mode:"native",maxOrdinary:1024,maxTotal:16384,
            styles:[{ordinaryLinkage:"ordinary",gunChainUnitLinkage:"unit"}],gunChainPrefixes:["纵向联弹"]});
        var bullet:MovieClip=world.createEmptyMovieClip("b",1);bullet.子弹种类="ordinary";bullet._x=10;bullet._y=20;
        BulletVisualProbe.registerNormal(bullet);
        var legacy:String=packet();check(legacy.indexOf("Q2")!=0,"no offer keeps legacy");
        var sent:Array=[];VisualWireService.setSenderForTests(function(wire:String):Void {sent.push(wire);});
        var token:String="0123456789abcdef0123456789abcdef";
        var offer:Object={task:"visual_wire_offer",version:1,token:token,offerId:1,
            channels:{f5:["q2","legacy"],scenePose:["legacy"]},f5Quant:{profile:"q64-safe-v1",allowed:false,
                denominator:64,absXY:8192,maxCameraScale:4,maxCameraOffset:8192,maxAbsScalePercent:400,maxCatalogRadius:128,maxOutputScale:4}};
        offer.f5Quant.denominator=32;VisualWireService.handle(offer);
        check(sent.length==0,"malformed known quant profile cannot activate a wire choice");offer.f5Quant.denominator=64;
        VisualWireService.handle(offer);
        check(sent.length==1 && sent[0].indexOf("visual_wire_select")>=0,"offer selects Q2-R");
        check(VisualWireService.f5OfferId()==0,"offer alone cannot activate producer");
        var commit:Object={task:"visual_wire_commit",version:1,token:token,offerId:1,
            channels:{f5:"q2",scenePose:"legacy"},f5QuantProfile:"none",qAllowed:false};
        VisualWireService.handle(commit);
        var first:String=packet();var header:Array=first.split(";")[0].split("|");
        check(first.indexOf("Q2|1|")==0,"actual broadcaster emits Q2");
        check(first.split(";")[1]=="0,10,20","exact defaults omitted");
        check(Number(header[6])==0 && Number(header[5])==1,"wire switch preserves live tracking");
        check(bullet.__nativeVisualOwned===true && bullet._alpha===0,"wire switch preserves native ownership");
        VisualWireService.handle(commit);var second:String=packet();var next:Array=second.split(";")[0].split("|");
        check(next[2]===header[2] && Number(next[3])==Number(header[3])+1,"duplicate commit does not reset epoch or sequence");
        check(next[4]===header[4],"snapshot sequence advances independently from source frame");
        bullet._xscale=-100;bullet._rotation=45;
        var mirror:String=packet().split(";")[1];check(mirror.split(",")[0]=="768","rotation and mirror presence bits");
        check(mirror.split(",")[3]=="45" && mirror.split(",")[4]=="-100","optional order and mirrored value preserved");
        bullet.removeMovieClip();var empty:String=packet();check(empty.split(";").length==1 && empty.split("|")[5]=="0","empty snapshot clears without trailing row");
        VisualWireService.retire();check(VisualWireService.f5OfferId()==0,"disconnect retires format selection");
        check(packet().indexOf("Q2")!=0,"retired connection returns to legacy until new offer");
        sent.length=0;offer.f5Quant.profile="future-profile";VisualWireService.handle(offer);
        check(sent.length==1 && sent[0].indexOf('"none"')>=0,"unknown quant profile still chooses raw R with quant none");
        VisualWireService.handle(commit);
        checkCapacity(world, server);
        VisualWireService.retire();
        VisualWireService.setSenderForTests(null);BulletVisualProbe.disconnect();BulletVisualProbe.resetScene();
        world.removeMovieClip();_root.gameworld=oldWorld;_root.server=oldServer;_root.帧计时器=oldTimer;
        trace("VisualWireQ2Test Tests Passed: "+passed);trace("VisualWireQ2Test Tests Failed: "+failed);
    }
}
