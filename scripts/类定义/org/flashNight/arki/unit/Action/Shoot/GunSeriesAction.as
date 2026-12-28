import org.flashNight.arki.unit.Action.Shoot.GunSupplyArt;
import org.flashNight.arki.bullet.BulletComponent.Shell.ShellSystem;

/** Geometry and timing for brass, hinged actions and powered feed systems.
 * No ammo or weapon-state writes. All fields are offsets from the bind pose.
 * Only the display owner may drain held casing effects, once per real section. */
class org.flashNight.arki.unit.Action.Shoot.GunSeriesAction {
    private var _p:Object;
    private var _r:Object;
    private var _s:Object;
    private var _kind:String;
    private var _feed:Object;
    private var _lever:Object;
    private var _cylinder:Object;
    private var _hammer:Object;
    private var _secondary:Object;
    private var _barrel:Object;
    private var _bolt:Object;
    private var _port:Object;
    private var _pump:Object;
    private var _cover:Object;
    private var _pack:Object;
    private var _travel:Number;
    private var _opens:Boolean;
    private var _wheel:Boolean;
    private var _power:Boolean;
    private var _rocket:Boolean;
    private var _rotary:Boolean;
    private var _linked:Boolean;
    private var _paired:Boolean;
    private var _strip:Boolean;
    private var _priming:Boolean;
    private var _eject:Boolean;
    private var _spillX:Number;
    private var _spillY:Number;
    public var tx:Number;
    public var ty:Number;
    public var reach:Number;
    public var transfer:Number;
    // Weight of a two-arm adjustment to keep long loads within palm reach.
    // A position sample owns the complete weight, including all early exits.
    public var carryWeight:Number;

    public function GunSeriesAction(p:Object,parts:Object) {
        _p=p;_r=p.profile;_kind=_r.mechanism;_s=parts.shell;
        _feed=_r.anchors.magazine.wellCenter;
        _bolt=parts.bolt;_port=parts.port;_pump=parts.pump;
        _lever=parts.lever;_cylinder=parts.cylinder;_secondary=parts.secondary;
        _hammer=parts.hammer;_barrel=parts.barrel;_cover=parts.cover;_pack=parts.mag;
        _travel=_r.anchors.chargingHandle.pullTravelPx;
        _wheel=_kind=="cylinder" || _kind=="gate";
        _opens=_kind=="break" || _kind=="topbreak";
        _power=_kind=="energy" || _kind=="canister" || _kind=="custom";
        _rotary=_kind=="rotary";
        _rocket=_kind=="rocket" || _kind=="pod";
    }

    private function ease(t:Number):Number {
        if (!(t>0)) return 0;
        if (t>=1) return 1;
        return t*t*(3-2*t);
    }

    private function pulse(t:Number,from:Number,peak:Number,end:Number):Number {
        return t<peak ? ease((t-from)/(peak-from)) : 1-ease((t-peak)/(end-peak));
    }

    /** The cycle is driven by the original shot frame, never projectile count. */
    public function cycle(age:Number):Void {
        carryWeight=0;
        _eject=false;
        _s.visible=false;
        _linked=_priming=false;
        if (_r.nativeFire || _r.reloadOnly || _rocket || _rotary) return;
        var strike:Number=age<1 ? 1 : 1-ease(age/2.8);
        var stroke:Number=pulse(age,0,3,7);
        if (_wheel || _opens) {
            _hammer.angle=12*strike-16*stroke;
            _cylinder.y=1.8*stroke;
            _cylinder.angle=2.5*strike;
        } else if (_power) {
            _bolt.x=-Math.min(9,_travel)*strike;
            if (_r.ventStroke!=null) {
                // Slide the painted charge window or valve only. Keep the
                // cartridge, fuel reservoir and gun's authored bore seated.
                _port.x=_r.ventStroke.x*strike;
                _port.y=_r.ventStroke.y*strike;
            } else _port.x=-Math.min(4,_travel)*strike;
        } else if (_r.manualBolt) {
            _bolt.angle=-20*pulse(age,1,3,10);
            _bolt.x=-_travel*pulse(age,2,5,9);
        } else {
            if (_kind=="pump") _pump.x=-_travel*stroke;
            if (_kind=="lever") _lever.angle=_r.flint ? _travel*strike : -_travel*stroke;
            var amount:Number=_kind=="tube" || _r.delayEject==0 ? strike : stroke;
            if (_r.flint) _bolt.angle=18*strike;
            else _bolt.x=-(_kind=="lever" ? 19 : _travel)*amount;
            if (!_r.shellRack) _port.x=-10*amount;
        }
    }

    private function aim(item:Object,x:Number,y:Number):Void {
        var angle:Number=item.angle*0.01745329252;
        var c:Number=Math.cos(angle);var s:Number=Math.sin(angle);
        tx=item.ox+item.x+c*(x-item.ox)-s*(y-item.oy);
        ty=item.oy+item.y+s*(x-item.ox)+c*(y-item.oy);
    }

    // The lever ring and its hinge are distinct authored points. Evaluate
    // the handle in the same rigid transform as the sampled artwork.
    private function handle(item:Object,weight:Number):Void {
        if (!(weight>0)) return;
        var x:Number=tx;var y:Number=ty;
        var grip:Object=_r.anchors.chargingHandle;
        aim(item,grip.x,grip.y);
        tx=x+(tx-x)*weight;
        ty=y+(ty-y)*weight;
    }

    /** Lift one cartridge or a small loader along an arc. Consume nothing.
     * The round vanishes at the feed gate before the hand resets. */
    private function round(t:Number,angle:Number,dx:Number,dy:Number):Void {
        var lead:Number=1-ease(t/0.72);
        var exit:Number=ease((t-0.72)/0.28);
        var bow:Number=pulse(t,0,0.35,0.72);
        _s.visible=t>=0.02 && t<0.74;
        _s.x=tx-_feed.x+lead*dx+6*bow;
        _s.y=ty-_feed.y+lead*dy+5*bow;
        _s.angle=angle-(dy>0 ? 26 : -18)*lead;
        tx=_feed.x+_s.x+exit*dx-3;
        ty=_feed.y+_s.y+exit*dy+3;
    }

    /** One priming action. The pivot of the pan is not the cock's pivot.
     * Keep the packet clear of both pieces until the cover swings away. */
    private function prime(q:Number,opened:Number,closing:Boolean):Void {
        _lever.angle=-_travel*opened;
        _bolt.angle=39*opened;
        if (closing || q<=0 || q>=1) return;
        var lift:Number=ease(q/0.37);
        var seat:Number=ease((q-0.36)/0.23);
        var withdraw:Number=ease((q-0.72)/0.25);
        _s.x=-26+15*lift+6*seat-12*withdraw;
        _s.y=-21-8*lift+20*seat-15*withdraw;
        _s.angle=18+51*seat-38*withdraw;
        _s.visible=q>=0.04 && q<0.95;
        _priming=_s.visible && q>=0.50 && q<0.77;
        tx=_feed.x+_s.x-4;
        ty=_feed.y+_s.y-2;
    }

    // The existing game clock decides when a single round goes in. Bulk
    // requests may show two short inserts within that same available time.
    private function repeats(ticket:Object):Number {
        if (_r.rounds<2 || _r.doubleDrum || _r.supplyKind=="drum") return 1;
        if (_r.supplyKind=="breakPair" || _opens) return 1;
        if (_r.supplyKind=="clip" && _strip) return _r.rounds>5 ? 2 : 1;
        if (_strip && (_r.supplyKind=="loader" || _r.supplyKind=="brass")) return 1;
        if (ticket!=null && !ticket.empty && !(ticket.spent>1)) return 1;
        return 2;
    }

    // Feed boxes reuse the corresponding painted plate. The carrier lets
    // go of the spent box, then brings another up from the pouch. No loose
    // round, world drop, counter or second copy of the plate is involved.
    private function exchange(t:Number):Void {
        var axis:Number=_r.anchors.magazine.insertDirDeg*0.01745329252;
        var old:Boolean=t<0.47;
        var slide:Number=old ? ease((t-0.15)/0.24) : 1-ease((t-0.51)/0.235);
        if (old && _rocket && _r.rearFeed) slide=ease((t-0.29)/0.115);
        var out:Number=_r.supplyTravel*slide;
        var lift:Number=ease((slide-0.64)/0.36);
        var seat:Number=pulse(t,0.735,0.768,0.81);
        var roll:Number=_rotary ? -4 : (_rocket ? 0 : -7);
        _pack.x=-Math.cos(axis)*(out+1.3*seat);
        _pack.y=-Math.sin(axis)*(out+1.3*seat);
        _pack.angle=roll*lift;
        if (_rotary) {
            _pack.x-=lift*11;
            _pack.y+=lift*12;
        }
        _pack.visible=t<0.405 || t>=0.51;
        _linked=_rotary && !old && _pack.visible && _pack.y>5;
        _s.visible=false;
        aim(_pack,_feed.x,_feed.y);
        if (_rotary) {
            // Press the feed tongue after pushing the ammunition box home.
            var push:Number=pulse(t,0.72,0.80,0.91);
            var lip:Object=_r.anchors.magazine.topSeat;
            tx+=(lip.x-tx)*push;
            ty+=(lip.y+2-ty)*push;
        }
    }

    // The motor housing stays in the native timeline. Lift the belt on
    // the near side, then push its first nose straight into the feed.
    private function feedBelt(t:Number):Void {
        var raise:Number=ease((t-0.34)/0.20);
        var push:Number=ease((t-0.54)/0.19);
        _s.x=-23*(1-push);
        _s.y=_r.supplyTravel*(1-raise);
        _s.angle=-7*(1-raise);
        _s.visible=t>=0.33 && t<0.78;
        aim(_s,_feed.x-21*_r.supplyScale,_feed.y+12*_r.supplyScale);
        var seat:Number=ease((t-0.73)/0.10);
        tx+=(_feed.x-tx)*seat;
        ty+=(_feed.y-ty)*seat;
    }

    private function loadTube(t:Number):Void {
        var front:Boolean=_r.supplyKind=="heat" || _r.supplyKind=="sleeve";
        var lift:Number=front ? ease((t-0.245)/0.19) : ease((t-0.18)/0.255);
        var seat:Number=ease((t-0.435)/0.265);
        var lead:Number=1-lift;
        _s.angle=(front ? 12 : -13)*lead;
        _s.x=front ? _r.supplyTravel*(1-seat) : -17+(_r.supplyTravel+17)*seat;
        _s.y=lead*(front ? 56 : 51);
        _s.visible=t>=(front ? 0.325 : 0.18) && t<(front ? 1 : 0.71);
        if (front) {
            var head:MovieClip=_p.skin.弹头;
            if (head!=null && head._parent===_p.skin && head._visible) _s.visible=false;
        }
        if (front) {
            // The hand starts under the shaft and slides to the shoulder
            // before the narrow tail vanishes behind the mouth mask.
            var palm:Number=(-19+23*seat)*_r.supplyScale;
            var rot:Number=_s.angle*0.01745329252;
            tx=_feed.x+_s.x+palm*Math.cos(rot)-4*Math.sin(rot);
            ty=_feed.y+_s.y+palm*Math.sin(rot)+4*Math.cos(rot);
            carryWeight=ease(t/0.21)*(1-ease((t-0.68)/0.22));
        } else {
            tx=_feed.x+_s.x-43*_r.supplyScale;
            ty=_feed.y+_s.y+5;
        }
    }

    private function charge(t:Number):Void {
        var open:Number=ease((t-0.055)/0.205)*(1-ease((t-0.735)/0.18));
        var back:Number=pulse(t,0.67,0.81,0.94);
        _cover.angle=_r.coverAngle*open;
        if (_rocket && _r.rearFeed)
            carryWeight=ease(t/0.22)*(1-ease((t-0.72)/0.21));
        _bolt.x=-_travel*back;
        if (_r.ventStroke!=null) {
            _port.x=_r.ventStroke.x*open;
            _port.y=_r.ventStroke.y*open;
        } else _port.x=-Math.min(8,_travel)*open;
        if (_rotary && _r.payloadOnly) feedBelt(t);
        else if (_p.mag!=null) exchange(t);
        else if (_r.noRound) {
            // The sealed casing and the native timeline own the projectile.
            // The wrist follows the actual lock instead of carrying empty air.
            _s.visible=false;
            tx=_feed.x;ty=_feed.y;
            if (_r.supplyKind=="panel") {
                tx+=_port.x;ty+=_port.y;
            }
        } else if (_rocket) loadTube(t);
        else {
            var insert:Number=ease((t-0.315)/0.36);
            var lead:Number=1-insert;
            var axis:Number=_r.anchors.magazine.insertDirDeg*0.01745329252;
            var distance:Number=_kind=="canister" ? 47 : 32;
            _s.x=(-Math.cos(axis)*distance-6)*lead;
            _s.y=-Math.sin(axis)*distance*lead+13*pulse(t,0.30,0.48,0.67);
            _s.angle=(_r.supplyKind=="valve" ? 15 : -17)*lead;
            _s.visible=t>=0.285 && t<0.715;
            tx=_feed.x+_s.x-4;ty=_feed.y+_s.y+4;
        }
        if (_p.bolt!=null) {
            var handoff:Object=_r.handoff;
            var follow:Number=handoff==null ? ease((t-0.68)/0.13) :
                ease((t-handoff.start)/handoff.duration);
            tx+=(_bolt.ox+_bolt.x-tx)*follow;
            ty+=(_bolt.oy+_bolt.y-ty)*follow;
            if (handoff!=null) ty+=handoff.arc*4*follow*(1-follow);
        }
    }

    public function reload(p:Number,section:Object,perRound:Boolean,ticket:Object):Void {
        var t:Number=(p-section.start)/(section.commit-section.start);
        var cycle:Number=(p-section.loop)/(section.gate-section.loop);
        var after:Boolean=p>=section.commit;
        tx=_feed.x;ty=_feed.y;
        reach=0;transfer=0;carryWeight=0;_eject=false;
        _s.visible=false;_linked=_priming=false;
        _paired=!perRound && ticket!=null && ticket.empty;
        _strip=!perRound && (ticket==null || ticket.empty) && _kind!="gate";
        if (GunSupplyArt.sample(_p,t,_pack,_bolt,_s,this)) return;
        if (_r.service) {
            var ramp:Number=ease((t-0.24)/0.20)*(1-ease((t-0.56)/0.16));
            _bolt.x=-_travel*ramp;
            _bolt.y=_r.serviceDy*ramp;
            _s.visible=false;
            tx=_bolt.ox+_bolt.x;ty=_bolt.oy+_bolt.y;
            transfer=ease(t);
            reach=ease(t/0.22)*(1-ease((t-0.76)/0.22));
            return;
        }
        if (_power || _rocket || _rotary) {
            if (perRound && p<section.gate) t=0.12+0.73*ease(cycle);
            if (perRound && _kind=="canister" && section.limit==section.commit) {
                // The feed gate jumps directly to the tail. Ease the palm out
                // from the final insertion without reopening the canister.
                if (p<section.gate) t=0.12+0.61*ease(cycle);
                else {
                    var tail:Number=ease((p-section.limit+1)*0.25);
                    charge(0.79+0.21*tail);
                    tx=_feed.x;ty=_feed.y;
                    _s.visible=false;reach=1-tail;transfer=1;
                    return;
                }
            }
            if (t>=0 && t<1) {
                var withdraw:Number=_r.withdrawStart>0 ? _r.withdrawStart : 0.83;
                reach=(_rocket ? 1 : ease(t/0.205))*(1-ease((t-withdraw)/(1-withdraw)));
                transfer=t;
                charge(t);
            }
            return;
        }
        // A tube gate can redirect from the first 8 frames to a shared tail.
        // Repeat inserts while staying open. Do not replay the unlock stroke.
        var loop:Boolean=perRound && p<section.gate;
        var first:Boolean=ticket==null || !(ticket.loops>0);
        var closing:Boolean=perRound && !loop;
        var closeEnd:Number=p>=101 ? 107 : section.commit;
        var closeStart:Number=p>=101 ? 101 : section.limit;
        var close:Number=closing && section.limit==section.commit ? ease((p-section.commit+1)*0.25) : closing ? ease((p-closeStart)/Math.max(1,closeEnd-closeStart)) : 0;
        if (after && !closing) return;
        var opened:Number=loop ? (first ? ease((cycle+0.14)/0.37) : 1)
            : (closing ? 1-close : ease(t/(_r.doubleDrum ? 0.24 : 0.22))*(1-ease((t-0.74)/0.16)));
        var q:Number=loop ? (first ? (cycle-0.12)/0.88 : cycle) : (t-0.23)/0.53;
        var manual:Boolean=_kind=="internal" && _r.manualBolt;
        var leverCycle:Boolean=_kind=="lever" && !_r.flint && !perRound && (ticket==null || ticket.empty);
        if (manual && !perRound) {
            // Reserve both ends for a hand on the bolt. Only the presentation
            // fraction changes. The driver still owns the gate and commit.
            opened=ease((t-0.25)/0.075)*(1-ease((t-0.75)/0.11));
            q=(t-0.415)/0.25;
        } else if (manual && loop && first) {
            opened=ease((cycle-0.24)/0.28);
            q=(cycle-0.60)/0.38;
        } else if (leverCycle) q=(t-0.21)/0.44;
        if (!perRound && repeats(ticket)==2) {
            if (q>=0.5) q=(q-0.5)*2;
            else q*=2;
        }
        transfer=perRound ? (loop ? 0.45 : 0.45+0.55*close) : t;
        reach=perRound ? (loop ? 1 : 1-close) : ease(t/(_r.doubleDrum ? 0.25 : 0.20))*(1-ease((t-0.85)/0.15));
        if (_r.flint) {
            prime(q,opened,closing);
            return;
        }
        if (_wheel || _opens) {
            _eject=opened>0.24;
            _hammer.angle=-11*opened;
            if (_wheel) {
                var gateOnly:Boolean=_kind=="gate" || _p.id=="枪-手枪-ASSKICKER";
                _cylinder.y=(gateOnly ? 1.25 : _travel)*opened;
                _cylinder.x=(gateOnly ? -1.2 : -5)*opened;
                _cylinder.angle=(gateOnly ? 2 : -8)*opened+(gateOnly ? 6 : 3)*pulse(q,0.42,0.74,1);
                if (_r.doubleDrum) {
                    // One reload request, two independent drum pivots. The
                    // magazine depicted is selected by the sampled gate only.
                    // The native alias advances AFTER a shot. A round-by-round
                    // request stays on the drum just fired, including gate seeks.
                    var late:Boolean=perRound ? !ticket.rearFirst : q>=0.5;
                    var second:Number=perRound ? (late ? 1 : 0) : ease((q-0.22)/0.56);
                    if (!perRound && ticket!=null && !ticket.rearFirst) second=1-second;
                    if (!perRound) _cylinder.y+=12*opened;
                    _cylinder.y*=1-second;
                    _cylinder.x*=1-second;
                    _cylinder.angle*=1-second;
                    _secondary.x=-6*opened*second;
                    _secondary.y=(_travel+(perRound ? 3 : 11))*opened*second;
                    _secondary.angle=7*opened*second;
                    aim(_cylinder,_feed.x,_feed.y);
                    var contactX:Number=tx;var contactY:Number=ty;
                    aim(_secondary,_r.feed2.x,_r.feed2.y);
                    tx=contactX+(tx-contactX)*second;
                    ty=contactY+(ty-contactY)*second;
                    if (!loop) q=late ? 2*q-1 : q*2;
                } else aim(_cylinder,_feed.x,_feed.y);
            } else {
                if (_r.axial) _barrel.x=_travel*opened;
                else _barrel.angle=_travel*opened;
                aim(_barrel,_feed.x,_feed.y);
            }
            // Store this frame's port, after the active cylinder / barrel
            // has moved and before the loading hand moves toward the round.
            if (_eject) {_spillX=tx;_spillY=ty;}
            if (_r.supplyKind=="drum") {
                // Reuse the side-view cylinder and its end rings. The
                // ejection gate stays on the axle when the drum comes off.
                var away:Number=ease((t-0.19)/0.21)*(1-ease((t-0.50)/0.23));
                _cylinder.x-=13*away;
                _cylinder.y+=_r.supplyTravel*away;
                _cylinder.angle-=6*away;
                _cylinder.visible=t<0.41 || t>=0.50;
                aim(_cylinder,_cylinder.ox,_cylinder.oy);
                return;
            }
            if (!closing && q>0 && q<1) {
                var longRound:Boolean=_r.supplyKind=="grenade" || _r.supplyKind=="lead";
                var offset:Number=longRound ? 46 : 30;
                var angle:Number=_opens ? _barrel.angle : _cylinder.angle;
                var up:Number=_opens ? -offset*Math.sin(angle*0.01745329252)-8 : 19;
                if (_r.supplyKind=="buck" && _r.doubleDrum) {offset=11;up=38;}
                round(q,angle,-offset,up);
            }
        } else {
            if (_kind=="internal") {
                _bolt.x=-_travel*opened;
                if (manual) _bolt.angle=-20*(closing ? opened :
                    (loop ? (first ? ease((cycle-0.16)/0.23) : 1) :
                    ease((t-0.24)/0.06)*(1-ease((t-0.83)/0.07))));
                _port.x=-11*opened;
                if (!closing && (manual || (q>0 && q<1))) {
                    // Clip-fed open sights accept a stack from above. Use
                    // the near loading port for actions with a fixed scope.
                    if (_r.supplyKind=="clip") {
                        round(q,3,-8,-39);
                        // A five-round strip disappears progressively behind
                        // the receiver, not all at once in the air above it.
                        if (_strip) {
                            var press:Number=ease((q-0.44)/0.32);
                            _s.y+=29*press;
                            ty+=29*press-16;
                            _s.visible=q>=0.02 && q<0.77;
                        }
                    } else round(q,-7,-24,21);
                }
                if (manual) {
                    if (closing) {
                        handle(_bolt,1);
                        reach=1-ease((close-0.85)/0.15);
                    } else if (loop) {
                        if (first) handle(_bolt,1-ease((cycle-0.52)/0.08));
                    } else {
                        handle(_bolt,1-ease((t-0.325)/0.09)+ease((t-0.665)/0.085));
                        reach=ease(t/0.12)*(1-ease((t-0.89)/0.11));
                    }
                }
            } else {
                if (!closing && q>0 && q<1) round(q,-8,-36,35);
                var retained:Boolean=ticket!=null && !ticket.empty;
                var pull:Number=perRound || retained ? 0 : pulse(t,0.72,0.84,0.96);
                if (leverCycle) pull=pulse(t,0.73,0.81,0.90);
                if (_kind=="pump") _pump.x=-_travel*pull;
                if (_kind=="lever") _lever.angle=-_travel*pull;
                _bolt.x=-(_kind=="lever" ? 15 : _travel)*pull;
                _port.x=-10*pull;
                if (!perRound && p<section.gate && _r.tube && retained) {
                    // The selectable per-round path can be decided at the gate.
                    round(cycle,-8,-36,35);
                }
                if (_r.shellRack) {
                    // Take the painted cartridge first. Only one image is
                    // visible across the handoff, and it follows the same arc.
                    var extract:Number=ease(q/0.28);
                    var turn:Number=ease((q-0.42)/0.25);
                    var dock:Number=ease((q-0.54)/0.29);
                    _port.x=5*extract;
                    _port.y=24*extract;
                    _port.angle=-12*extract;
                    _port.visible=q<0.42 || q>=0.86 || closing;
                    if (q>=0.86 || closing) {_port.x=_port.y=_port.angle=0;}
                    _s.visible=!closing && q>=0.42 && q<0.82;
                    _s.x=(_port.ox+5-_feed.x)*(1-dock)-12*pulse(q,0.34,0.58,0.83);
                    _s.y=(_port.oy+24-_feed.y)*(1-dock)+12*pulse(q,0.34,0.58,0.83);
                    _s.angle=-102+94*turn;
                    tx=_s.visible ? _feed.x+_s.x : _port.ox+_port.x;
                    ty=_s.visible ? _feed.y+_s.y : _port.oy+_port.y;
                }
                if (leverCycle) {
                    handle(_lever,ease((t-0.61)/0.12));
                    if (t>0.73) reach=1-ease((t-0.90)/0.10);
                } else if (pull>0) {
                    var active:Object=_p.pump!=null ? _pump : _bolt;
                    var w:Number=ease((t-0.72)/0.12);
                    tx+=(active.ox+active.x-tx)*w;ty+=(active.oy-ty)*w;
                }
            }
        }
    }

    /** Native combat, charge-up and alternate barrel clocks have priority. */
    public static function permitted(unit:MovieClip,slot:String,p:Object):Boolean {
        var skin:MovieClip=p.skin;
        if (skin==null || unit[slot+"_引用"]!==skin || skin.__dressupPlacementIdentity!==p.owner) return false;
        var r:Object=p.profile;
        if (!GunSupplyArt.permitted(unit,slot,p)) return false;
        var clock:MovieClip=r.childClock ? skin.动画 : skin;
        if (clock==null || (r.childClock && clock._parent!==skin)) return false;
        if (clock._totalframes>1 && clock._currentframe!=r.idleFrame && clock._currentframe!=r.otherFrame) return false;
        if (p.id=="枪-手枪-dominator") {
            var proof:Object=p.owner;
            var mode:String=unit["武器类型:dominator"];
            return slot=="手枪" && unit.攻击模式=="手枪" && skin._visible && proof.actor===unit
                && proof.item===unit.手枪 && unit.__dominatorItem===proof.item
                && proof.body===unit.__playerStatBody && proof.world===_root.gameworld
                && unit._parent===proof.world && unit.dressupRegistry!=null
                && unit.dressupRegistry[proof.key]!=null && unit.dressupRegistry[proof.key].identity===proof
                && ((mode=="麻醉模式" && unit.dominator动画帧==1)
                 || (mode=="击杀模式" && unit.dominator动画帧==50));
        }
        if (p.id=="枪-长枪-吉他喷火器") {
            if (unit.__rockQueenRefs==null) return false;
            var guitar:Object=unit.__rockQueenRefs.guitar;
            var muzzle:MovieClip=skin.枪口位置;
            if (slot!="长枪" || unit.攻击模式!="长枪" || !skin._visible || !clock._visible
                || (unit.__rockQueenCast!=null && unit.__rockQueenCast.active===true)
                || guitar==null || guitar.rockAlive!==true
                || guitar.自机!==unit || guitar.rockItem!==unit.长枪
                || guitar.改变武器类型许可 || guitar.改变武器类型计数>=0
                || guitar.animFrame!=clock._currentframe || muzzle==null || muzzle._parent!==skin
                || !(Math.abs(muzzle._y-0.9)<=0.25)) return false;
            return (clock._currentframe==15 && guitar.weaponMode=="喷火器" && Math.abs(muzzle._x-82)<=0.25)
                || (clock._currentframe==13 && guitar.weaponMode=="机枪" && Math.abs(muzzle._x-282)<=0.25);
        }
        if (p.id=="枪-长枪-怒海狂鲨") {
            return slot=="长枪" && unit.攻击模式=="长枪" && skin._visible && !unit.长枪射击ing
                && skin.枪口位置!=null && skin.枪口位置._parent===skin;
        }
        if (p.id=="枪-长枪-铁枪") {
            if (slot!="长枪" || unit.攻击模式!="长枪" || !skin._visible || !clock._visible
                || skin.枪口位置0==null || skin.枪口位置1==null || skin.枪口位置0===skin.枪口位置1
                || skin.枪口位置0._parent!==skin || skin.枪口位置1._parent!==skin) return false;
            return (clock._currentframe==15 && skin.枪口位置===skin.枪口位置1)
                || (clock._currentframe==41 && skin.枪口位置===skin.枪口位置0);
        }
        if (r.idleMarker!=null && (skin.枪口位置==null || Math.abs(skin.枪口位置._x-r.idleMarker.x)>0.25
                || Math.abs(skin.枪口位置._y-r.idleMarker.y)>0.25 || skin._visible===false)) return false;
        if (r.dualBore) {
            if (skin.枪口位置0==null || skin.枪口位置1==null || skin.枪口位置0===skin.枪口位置1) return false;
            if (r.doubleDrum) return skin.枪口位置===skin.枪口位置0 || skin.枪口位置===skin.枪口位置1;
            return (clock._currentframe==1 && skin.枪口位置===skin.枪口位置0)
                || (clock._currentframe==15 && skin.枪口位置===skin.枪口位置1);
        }
        if (p.id=="枪-长枪-Antigravity-D12棱堡链炮") {
            // Match the native live-ref guard and the unengaged idle state.
            // The shared renderer cannot import the later combat controller.
            var ref:Object=unit.__d12Bastion[slot];
            return ref!=null && !ref.disposed && ref.自机===unit && ref.d12Slot==slot
                && ref.版本号===unit.version && ref.item===unit[slot] && ref.activeSkill===0
                && ref.phase===0 && clock._currentframe==1;
        }
        return true;
    }

    public function approved(unit:MovieClip,ticket:Object):Void {
        if (_p.linkedRounds!=null) _p.linkedRounds._visible=_linked;
        if (_p.secondRound!=null) _p.secondRound._visible=_paired;
        if (_p.stripRounds!=null) _p.stripRounds._visible=_strip;
        if (_p.grains!=null) _p.grains._visible=_priming;
        if (_eject && ticket!=null && !ticket.casesDone) {
            ticket.casesDone=true;
            if (ticket.value===unit[ticket.slot].value && _p.cases>0)
                ShellSystem.releaseHeld(unit,_p,{x:_spillX,y:_spillY});
        }
    }
}
