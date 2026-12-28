import flash.display.BitmapData;
import flash.geom.Matrix;
import flash.geom.ColorTransform;
import org.flashNight.arki.corpse.DeathEffectRenderer;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.render.WorkerProjectionPolicy;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.audio.AudioBridge;

/**
 * A release is an approved visual crossing in GunReloadDriver. No ammo changes,
 * gameplay RNG, inventory objects or delayed reads from the previous weapon.
 * Only the small, independently owned image survives the release frame.
 */
class org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop {
    private static var MAX_ACTIVE:Number = 8;
    private static var MAX_IMAGE:Number = 384;
    private static var MAX_STAMPS:Number = 256;
    private static var RAD:Number = 0.0174532925199433;
    private static var flying:Array = [];
    private static var scene:Object;
    private static var serial:Number = 0;

    private static function newScene(ticket:Object):Object {
        var state:Object = {ticket:ticket, bus:EventBus.getInstance(), listening:false, cells:{},
            released:0, landed:0, stamped:0, recycled:0, limited:0, cancelled:0, impacts:0, rifle:0, primary:0, secondary:0};
        state.frame = function():Void {
            GunMagazineDrop.onFrame(ticket);
        };
        state.cleanup = function():Void {
            if (GunMagazineDrop.scene != null && GunMagazineDrop.scene.ticket === ticket) GunMagazineDrop.reset();
        };
        state.bus.subscribe("SceneRuntimeReset", state.cleanup, state);
        return state;
    }

    private static function onFrame(ticket:Object):Void {
        if (scene == null || scene.ticket !== ticket) return;
        var world:MovieClip = _root.gameworld;
        if (!world || world.__stageReturnWorldIdentity !== ticket.world || !world._parent) {
            reset();
            return;
        }
        if (_root.server.gameFrameAdvanced) step(world, _root.server.gameFrame);
    }

    private static function stopWatching():Void {
        if (!scene.listening) return;
        scene.bus.unsubscribe("frameUpdate", scene.frame, scene);
        scene.listening = false;
    }

    /** A replaced clip may have exactly the old AVM1 path. Only remove our own. */
    private static function retire(r:Object):Void {
        if (r.clip.__magazineTicket === r.ticket) r.clip.removeMovieClip();
        r.image.dispose();
        r.image = null;
        r.clip = null;
        ++scene.recycled;
    }

    public static function reset():Void {
        if (scene == null) return;
        stopWatching();
        scene.bus.unsubscribe("SceneRuntimeReset", scene.cleanup, scene);
        while (flying.length) retire(flying.pop());
        scene = null;
    }

    private static function eligible(unit:MovieClip, p:Object, slot:String, world:MovieClip):Boolean {
        if (!world || !world._parent || !world.效果 || world.效果._parent !== world || !unit || unit._parent !== world || !unit._visible
                || !isFinite(unit.Z轴坐标) || _root.暂停 || _root.是否视觉元素 === false
                || WorkerProjectionPolicy.isNone("combatDecoration")) return false;
        if (slot != "长枪" && slot != "手枪" && slot != "手枪2") return false;
        if (p == null || !p.active || !p.mag || !p.mag.plate || p.owner == null || p.modOwner == null || p.modOwner !== unit[slot] || p.modSlot != slot
                || p.skin !== unit[slot + "_引用"] || p.skin.__gunParts !== p
                || p.owner !== p.skin.__dressupPlacementIdentity || p.root.__atlasOwner !== p.owner
                || p.root._parent !== p.skin._parent || !p.profile.anchors.magazine.detachable
                || p.mag._parent !== p.root || !p.mag.plate._visible) return false;
        var node:MovieClip = p.mag;
        while (node && node !== unit) {
            if (!node._visible || !(node._alpha > 0)) return false;
            node = node._parent;
        }
        return node === unit;
    }

    /** Never reuse p.texture: it contains multiple cutouts, can change on fire,
     * and belongs to GunPartRig.release. Snapshot the outgoing subtree at 2x.
     * Its plate, live round window, lips and extension share one pivot. */
    private static function photograph(mag:MovieClip):Object {
        var bounds:Object = mag.getBounds(mag);
        var left:Number = Math.floor(bounds.xMin) - 1;
        var top:Number = Math.floor(bounds.yMin) - 1;
        var w:Number = (Math.ceil(bounds.xMax) + 1 - left) * 2;
        var h:Number = (Math.ceil(bounds.yMax) + 1 - top) * 2;
        if (!isFinite(w + h) || !(w > 2 && h > 2) || w > MAX_IMAGE || h > MAX_IMAGE) return null;
        var image:BitmapData;
        // Allocation boundary only. A refused decoration never interrupts a reload.
        try { image = new BitmapData(w,h,true,0); }
        catch (error) { return null; }
        if (!image || image.width != w || image.height != h) {
            if (image) image.dispose();
            return null;
        }
        image.draw(mag,new Matrix(2,0,0,2,-2*left,-2*top),null,"normal",undefined,true);
        var ink:Object = image.getColorBoundsRect(0xFF000000,0,false);
        if (!(ink.width > 0 && ink.height > 0)) {
            image.dispose();
            return null;
        }
        var cx:Number = (ink.x + ink.width * 0.5) * 0.5;
        var cy:Number = (ink.y + ink.height * 0.5) * 0.5;
        return {image:image,cx:cx,cy:cy,localX:left+cx,localY:top+cy,
            halfW:ink.width*0.25,halfH:ink.height*0.25};
    }

    /** Sample long axes so twip rounding does not destroy the original scale,
     * handedness or skew. Simulation coordinates are independent of the camera. */
    private static function place(r:Object, mag:MovieClip, world:MovieClip):Boolean {
        var center:Object = {x:r.localX,y:r.localY};
        var u:Object = {x:r.localX+128,y:r.localY};
        var v:Object = {x:r.localX,y:r.localY+128};
        mag.localToGlobal(center); world.globalToLocal(center);
        mag.localToGlobal(u); world.globalToLocal(u);
        mag.localToGlobal(v); world.globalToLocal(v);
        r.x = center.x; r.y = center.y;
        r.a = (u.x-center.x)/128; r.b = (u.y-center.y)/128;
        r.c = (v.x-center.x)/128; r.d = (v.y-center.y)/128;
        var area:Number = r.a*r.d - r.b*r.c;
        if (!isFinite(r.x+r.y+area) || !(Math.abs(area)>0.00001)) return false;
        var fx:MovieClip = world.效果;
        var key:String = "__gunMagazine" + (++serial);
        var clip:MovieClip = fx.createEmptyMovieClip(key,fx.getNextHighestDepth());
        if (!clip || clip._parent !== fx) return false;
        var art:MovieClip = clip.createEmptyMovieClip("art",1);
        if (!art) {clip.removeMovieClip(); return false;}
        art.attachBitmap(r.image,1,"never",true);
        art.transform.matrix = new Matrix(0.5,0,0,0.5,-r.cx,-r.cy);
        r.clip = clip; r.key = key; r.ticket = {};
        clip.__magazineTicket = r.ticket;
        r.matrix = new Matrix();
        r.angle = 0;
        r.age = 0;
        r.contacts = 0;
        r.rest = 0;
        // Align the long axis with the floor when the second edge settles.
        r.flat = r.halfH > r.halfW ? -Math.atan2(r.d,r.c) : -Math.atan2(r.b,r.a);
        return true;
    }

    /** One call per hand and outgoing magazine, after the pose is published.
     * The driver decides when a release happens, including tactical reloads. */
    public static function release(unit:MovieClip, parts:Object, slot:String, ticket:Object):Boolean {
        var world:MovieClip = _root.gameworld;
        if (!eligible(unit,parts,slot,world)) return false;
        var identity:Object = StageReturnFlow.worldIdentity(world);
        if (identity == null) return false;
        if (scene != null && scene.ticket.world !== identity) reset();
        if (flying.length >= MAX_ACTIVE) { ++scene.limited; return false; }
        var brass:MovieClip=parts.brass;
        var previous:Boolean=brass!=null && brass._visible;
        if (brass!=null && parts.tactical===false) brass._visible=false;
        var r:Object = photograph(parts.mag);
        if (brass!=null) brass._visible=previous;
        if (r == null) return false;
        if (!place(r,parts.mag,world)) { r.image.dispose(); return false; }
        if (scene == null) scene = newScene({world:identity});
        var top:Boolean = parts.id == "枪-手枪-P90" || (parts.profile!=null && (parts.profile.mechanism=="top" || parts.profile.mechanism=="up"));
        var heavy:Boolean = parts.id == "枪-长枪-M249" || (parts.profile!=null && parts.profile.heavy==true);
        var pistol:Boolean = parts.id == "枪-手枪-Glock 18" || (parts.profile!=null && parts.profile.mechanism=="grip");
        var side:Number = (unit._xscale < 0 ? -1 : 1) * (slot == "手枪2" ? -1 : 1);
        // The hand passes a disposable ticket, never its actor or ammo
        // value. Simulate at extraction time, but wait for the *real* refill
        // before baking anything into the persistent background.
        if (ticket!=null) {
            r.decal={state:0};
            ticket.decal=r.decal;
        }
        var drum:Boolean=parts.profile.mechanism=="drum";
        var belt:Boolean=parts.id=="枪-长枪-M249" || parts.profile.mechanism=="belt" || parts.profile.mechanism=="rotary";
        var variant:Number=parts.releaseBeat|0;
        parts.releaseBeat=(variant+1)%7;
        // Purely visual variation. Equal first drops remain exact mirrors.
        var sway:Number=variant==0 ? 0 : (((variant*5)%7)-3)*0.045;
        var boost:Number=parts.tactical===true ? 0.965 : 1;
        var vx:Number=top ? (heavy ? 3.6 : 5.0) : (drum ? 2.7 : (heavy || belt ? 1.6 : (pistol ? 4.6 : 3.6)));
        var spin:Number=top ? (heavy ? 6 : 8) : (drum ? 7 : (heavy || belt ? 4 : (pistol ? 14 : 11)));
        r.vx=-side*vx*(boost+sway);
        r.vy=(top ? (heavy ? -3.75 : -4.6) : (drum ? 2.1 : (heavy || belt ? 2.9 : (pistol ? 0.8 : 1.3))))-sway*2;
        r.spin=side*RAD*spin*(1-sway);
        r.restitution=(heavy || belt ? 0.13 : (drum ? 0.21 : (top ? 0.25 : (pistol ? 0.34 : 0.30))))*boost;
        r.friction=heavy || belt ? 0.42 : (drum ? 0.52 : (pistol ? 0.70 : 0.64));
        r.material=heavy || belt ? 3 : (drum ? 2 : (pistol ? 0 : 1));
        r.life=0;r.fade=0;
        r.ground = Number(unit.Z轴坐标);
        r.frame = isFinite(_root.server.gameFrame) ? _root.server.gameFrame : -1;
        r.slot = slot;
        flying.push(r);
        ++scene.released;
        if (slot == "长枪") ++scene.rifle;
        else if (slot == "手枪") ++scene.primary;
        else ++scene.secondary;
        scene.birthX = r.x; scene.birthY = r.y;
        draw(r,world);
        if (!scene.listening) scene.listening = scene.bus.subscribe("frameUpdate",scene.frame,scene);
        return true;
    }

    /** Preserve both columns of the source basis instead of overwriting
     * _rotation on a mirrored clip. The bottom edge, not the pivot, hits Z. */
    private static function draw(r:Object, world:MovieClip):Void {
        var cosine:Number = Math.cos(r.angle), sine:Number = Math.sin(r.angle);
        var m:Matrix = r.matrix;
        m.a = cosine*r.a - sine*r.b; m.b = sine*r.a + cosine*r.b;
        m.c = cosine*r.c - sine*r.d; m.d = sine*r.c + cosine*r.d;
        var floor:Number = r.ground - Math.abs(m.b)*r.halfW - Math.abs(m.d)*r.halfH;
        if (r.rest > 0) {
            r.y = floor;
        } else if (r.age > 0 && r.y >= floor && r.vy > 0) {
            r.y = floor;
            r.vx *= r.friction;
            ++r.contacts;
            if (r.contacts==1) {
                ++scene.impacts;
                // Reuse the existing metal impact pool once on first contact.
                // Physics and imprint remain independent of audio readiness.
                if (typeof AudioBridge!="undefined" && typeof AudioBridge.playSound=="function")
                    AudioBridge.playSound("Metal Hits"+r.material+".mp3");
            }
            if (r.contacts == 1 && r.vy*r.restitution > 2.4) {
                r.vy *= -r.restitution;
                r.spin *= 0.44;
            } else {
                r.vy = 0;
                r.rest = 1;
                // Choose the nearer horizontal orientation, not a full rewind.
                r.flat += Math.round((r.angle-r.flat)/Math.PI)*Math.PI;
                r.start = r.angle;
            }
        }
        m.tx = r.x;
        m.ty = r.y;
        var inverse:Matrix = world.效果.transform.matrix;
        inverse.invert();
        m.concat(inverse);
        r.clip.transform.matrix = m;
        scene.x = r.x; scene.y = r.y; scene.ground = r.ground;
        scene.angle = r.angle / RAD; scene.clipName = r.key;
    }

    /** Reacquire layer 2 at the moment of contact: the layer origin can be
     * negative and its bitmap can be replaced even within a single scene. */
    private static function stamp(r:Object, world:MovieClip):Void {
        var body:MovieClip = world.deadbody;
        if (!DeathEffectRenderer.isEnabled || !body || !body.layers || scene.stamped >= MAX_STAMPS) return;
        var target:BitmapData = body.layers[2];
        if (!target || !(target.width > 0 && target.height > 0)) return;
        var bounds:Object = r.clip.getBounds(body);
        if (!(bounds.xMax>0 && bounds.yMax>0 && bounds.xMin<target.width && bounds.yMin<target.height)) return;
        var cell:String = Math.floor(r.x/96) + ":" + Math.floor(r.ground/96);
        var used:Number = scene.cells[cell] | 0;
        if (used >= 8) return;
        var tint:ColorTransform = new ColorTransform(0.76,0.76,0.76,1,0,0,0,0);
        r.clip.transform.colorTransform = tint;
        // Both routes use the same exact transform implementation. Check its
        // enable flag above because the renderer has a void return contract.
        if (typeof _root.add2map4 == "function") _root.add2map4(r.clip,2);
        else DeathEffectRenderer.renderExactCorpse(r.clip,2);
        scene.cells[cell] = used + 1;
        ++scene.stamped;
    }

    /** One tick per effective game frame. Owner and rig are no longer needed. */
    public static function step(world:MovieClip, frame:Number):Void {
        if (scene == null) return;
        if (!world || world !== _root.gameworld || !world._parent || world.__stageReturnWorldIdentity !== scene.ticket.world) {
            reset();
            return;
        }
        if (_root.暂停 || !isFinite(frame)) return;
        var disabled:Boolean = _root.是否视觉元素 === false || WorkerProjectionPolicy.isNone("combatDecoration");
        for (var i:Number=flying.length-1; i>=0; --i) {
            var r:Object = flying[i];
            if (!(frame > r.frame)) continue;
            r.frame = frame;
            if (!disabled && r.clip.__magazineTicket === r.ticket && r.clip._parent === world.效果 && ++r.life<600) {
                var decision:Number=r.decal==null ? 1 : r.decal.state;
                if (decision<0) {
                    // An interrupted pre-commit drop has no successor. Retire
                    // it without stamping over scenery or other drops.
                    if (r.fade==0) ++scene.cancelled;
                    ++r.fade;
                    r.clip._alpha=100-25*r.fade;
                }
                if (r.rest<=5 && ++r.age<80) {
                    r.x += r.vx;
                    if (r.rest > 0) {
                        r.vx *= r.friction;
                        var t:Number = r.rest/5;
                        r.angle = r.start + (r.flat-r.start)*t*t*(3-2*t);
                        ++r.rest;
                    } else {
                        r.vy += 2.8;
                        r.y += r.vy;
                        r.angle += r.spin;
                    }
                    draw(r,world);
                }
                if (decision<0) {
                    if (r.fade<4) continue;
                } else if (r.age<80) {
                    if (r.rest<=5 || decision==0) continue;
                    ++scene.landed;
                    stamp(r,world);
                }
            }
            retire(r);
            if (i < flying.length-1) flying[i] = flying[flying.length-1];
            flying.pop();
        }
        if (flying.length == 0) stopWatching();
    }

    /** Plain scalar copy. No stage references escape to the harness. */
    public static function inspect(world:MovieClip):Object {
        if (scene == null || !world || world !== _root.gameworld || world.__stageReturnWorldIdentity !== scene.ticket.world)
            return {released:0,landed:0,stamped:0,active:0,recycled:0,limited:0,cancelled:0,impacts:0,rifle:0,primary:0,secondary:0,
                birthX:0,birthY:0,x:0,y:0,ground:0,angle:0,clipName:""};
        var r:Object = flying.length ? flying[flying.length-1] : null;
        return {released:scene.released,landed:scene.landed,stamped:scene.stamped,active:flying.length,
            recycled:scene.recycled,limited:scene.limited,cancelled:scene.cancelled,impacts:scene.impacts,rifle:scene.rifle,primary:scene.primary,
            secondary:scene.secondary,birthX:scene.birthX,birthY:scene.birthY,
            x:r ? r.x : scene.x,y:r ? r.y : scene.y,ground:r ? r.ground : scene.ground,
            angle:r ? r.angle/RAD : scene.angle,clipName:r ? r.key : scene.clipName};
    }
}
