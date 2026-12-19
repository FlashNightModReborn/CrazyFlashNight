/** CFN-107 focused native AS2 port. Runs production ServerManager methods on
 * an isolated receiver; no socket, Host input injection, save or real unit. */
class org.flashNight.neur.Server.WorldAimInputTest {
    private static var passed:Number;
    private static var failed:Number;

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++; else failed++;
        trace("[CFN107Pointer] " + (value ? "PASS " : "FAIL ") + label);
    }

    private static function makePort():Object {
        var serverClass:Object = org.flashNight.neur.Server.ServerManager;
        var port:Object = {currentFrame:10, _worldAim:null, _worldAimRequest:0, _worldAimScope:0,
            _authoredWorldDrag:null, sent:[],
            _inputCell:{bound:true, passiveActive:true, gateOpen:true, connectionIncarnation:1,
                snapshot:{keyboardEpoch:4}},
            _inputWire:{session:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", connection:1}};
        port.__proto__ = serverClass.prototype;
        port.sendSocketMessage = function(wire:String):Boolean { this.sent.push(wire); return true; };
        return port;
    }

    private static function reply(port:Object, sequence:Number, valid:Number, geometry:Number):Void {
        var parts:Array = port.sent[port.sent.length - 1].split("|");
        port.onInputWire("I1|WorldAim|" + parts[2] + "|" + parts[3] + "|" + parts[4] + "|"
            + parts[5] + "|" + parts[6] + "|" + sequence + "|3|" + geometry + "|" + valid
            + (valid == 1 ? "|131072|73728" : "|0|0"));
    }

    public static function run():Void {
        passed = failed = 0;
        var oldWorld:Object = _root.gameworld;
        var oldPause = _root.暂停;
        var world:MovieClip = _root.createEmptyMovieClip("__cfn107PointerFixture", _root.getNextHighestDepth());
        world._x = 100; world._y = 50; world._xscale = world._yscale = 200;
        world.__stageReturnWorldIdentity = {};
        _root.gameworld = world;
        _root.暂停 = false;
        try {
            var port:Object = makePort();
            var owner:Object = {};
            var out:Object = {};
            check(!port.sampleWorldAim(owner, world, out), "first poll waits for Host");
            port.sampleWorldAim(owner, world, out);
            check(port.sent.length == 1, "one in-flight request");
            reply(port, 1, 1, 7);
            check(port.sampleWorldAim(owner, world, out), "valid positive reply");
            check(Math.abs(out.x - 206) < 0.02 && Math.abs(out.y - 119) < 0.02,
                "real MovieClip camera mapping");
            check(out.pointerEpoch == 3 && out.geometryVersion == 7 && out.sequence == 1,
                "pointer identity projection");
            world._x = 200;
            check(port.sampleWorldAim(owner, world, out) && Math.abs(out.x - 156) < 0.02,
                "moving camera resamples current matrix");
            reply(port, 2, 0, 8);
            check(!port.sampleWorldAim(owner, world, out), "same-request geometry invalidation");
            port.currentFrame++;
            port.sampleWorldAim(owner, world, out);
            reply(port, 3, 1, 8);
            check(port.sampleWorldAim(owner, world, out), "fresh hover recovery");
            port.currentFrame += 4;
            check(!port.sampleWorldAim(owner, world, out), "request-frame freshness bound");
            var nextOwner:Object = {};
            check(!port.sampleWorldAim(nextOwner, world, out), "owner switch clears point");
            port.revokeWorldAim(owner);
            check(port._worldAim.owner === nextOwner, "old owner cannot revoke replacement");
            var oldStamp:Object = world.__stageReturnWorldIdentity;
            world.__stageReturnWorldIdentity = {};
            check(!port.sampleWorldAim(nextOwner, world, out) && port._worldAim.world !== oldStamp,
                "plain world stamp fences reused path");
            var left:Object={worldLeft:true};
            check(!port.sampleWorldAim(left,world,out),"new left owner waits");
            var request:Array=port.sent[port.sent.length-1].split("|");
            check(request.length==8 && request[7]=="L1","explicit left capability");
            var packet:String="I1|WorldAim|"+request[2]+"|1|4|"+request[5]+"|"+request[6];
            port.onInputWire(packet+"|4|3|8|1|40000|30000|3");
            check(!port.sampleWorldAim(left,world,out),"invalid trigger rejected");
            port.onInputWire(packet+"|5|3|8|1|40000|30000|2");
            port.currentFrame++;
            check(port.sampleWorldAim(left,world,out) && out.trigger==2,"tap delivered on first consumer frame");
            port.currentFrame++;
            check(port.sampleWorldAim(left,world,out) && out.trigger==0,"tap does not latch");
            request=port.sent[port.sent.length-1].split("|");
            packet="I1|WorldAim|"+request[2]+"|1|4|"+request[5]+"|"+request[6];
            port.onInputWire(packet+"|6|3|8|1|40000|30000|1");
            check(port.sampleWorldAim(left,world,out) && out.trigger==1,"left hold");
            port.onInputWire(packet+"|7|3|8|0|0|0|0");
            check(!port.sampleWorldAim(left,world,out),"left cancellation");
            var both:Object={worldLeft:true,worldBoth:true};
            check(!port.sampleWorldAim(both,world,out),"LR1 requires its own reply");
            request=port.sent[port.sent.length-1].split("|");
            check(request.length==8 && request[7]=="LR1","LR1 negotiated");
            packet="I1|WorldAim|"+request[2]+"|1|4|"+request[5]+"|"+request[6];
            port.currentFrame+=4;
            port.onInputWire(packet+"|8|3|8|1|40000|30000|1|0|2");
            check(!port.sampleWorldAim(both,world,out),"stale primary discarded");
            var fresh:Array=port.sent[port.sent.length-1].split("|");
            check(fresh[5]!=request[5],"replace expired LR1 request without blackout");
            packet="I1|WorldAim|"+fresh[2]+"|1|4|"+fresh[5]+"|"+fresh[6];
            port.onInputWire(packet+"|9|3|8|1|40000|30000|1|2|2");
            check(port.sampleWorldAim(both,world,out) && out.trigger==1 && out.secondary==2
                && out.turn==2,"primary hold and secondary tap");
            port.currentFrame++;
            check(port.sampleWorldAim(both,world,out) && out.trigger==1 && out.secondary==0,"secondary released alone");
            port.onInputWire(packet+"|10|3|8|0|0|0|0|0|0");
            check(!port.sampleWorldAim(both,world,out),"real invalidation cancels both");
            _root.暂停 = true;
            check(!port.sampleWorldAim(nextOwner,world,out) && port._worldAim.owner===both,
                "paused older owner cannot retire the replacement");
            check(!port.sampleWorldAim(both, world, out) && port._worldAim == null,
                "pause revokes current optional query");
            check(port._inputCell.gateOpen === true && port._inputCell.snapshot.keyboardEpoch == 4,
                "read-only adapter does not mutate input authority");
        } catch (error) {
            check(false, "exception " + error);
        }
        _root.gameworld = oldWorld;
        _root.暂停 = oldPause;
        world.removeMovieClip();
        trace("[CFN107Pointer] SUMMARY passed=" + passed + " failed=" + failed);
        trace("[CFN107Pointer] PORT_ONLY: Host/socket/pointer timing remains a separate native gate");
    }

    public static function runAllTests():Void { run(); }
}
