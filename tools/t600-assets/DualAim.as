// Keep the native dual-gun action, recoil, stride and reload timelines running.
// Shoulder sockets follow the chest. Solve each elbow back from the authored palm.
dualLane = function(slot:String, code:String, mount:String, x:Number, y:Number):Object {
    var front:Boolean = code == "A";
    return {slot:slot, mount:mount, sx:x, sy:y, pitch:0, speed:0, front:front,
        x:front ? 93.4 : 61, y:front ? 34.2 : 34.4,
        ex:front ? 9.7848 : 7.7035, ey:front ? 11.9655 : 9.4929,
        ux:front ? 24.568 : 21.7373, uy:front ? 94.3889 : 90.2885,
        wx:front ? 10.5653 : 7.9073, wy:front ? 67.3877 : 65.9671,
        guides:["bind"+code+"Upper", "bind"+code+"Lower", "bind"+code+"Palm", "bind"+code+"Gun"],
        art:["art"+code+"Upper", "art"+code+"Lower", "art"+code+"Palm", mount]};
};

dualReleaseTip = function(lane:Object):Void {
    if (lane.tip._parent != undefined) {
        lane.tip._x = lane.oldX;
        lane.tip._y = lane.oldY;
    }
    lane.tip = null;
};

dualMuzzle = function(lane:Object, gun:MovieClip):MovieClip {
    var tip:MovieClip = gun.枪口位置;
    if (tip === lane.tip) return tip;
    this.dualReleaseTip(lane);
    if (tip == undefined) return undefined;
    lane.tip = tip;
    lane.oldX = tip._x;
    lane.oldY = tip._y;
    this.t600SetMuzzle(tip, this.t600MuzzleExits[this._parent[lane.slot].name]);
    return tip;
};

// Keep the donor's exact registration and scale. Rotate around a joint,
// then place that joint at the new socket, without accumulating frame deltas.
dualLink = function(part:MovieClip, m:flash.geom.Matrix, ox:Number, oy:Number,
                    px:Number, py:Number, angle:Number):Void {
    var c:Number = Math.cos(angle), s:Number = Math.sin(angle);
    m.concat(new flash.geom.Matrix(c,s,-s,c,px-c*ox+s*oy,py-s*ox-c*oy));
    part.transform.matrix = m;
};

dualElbow = function(lane:Object, upper:flash.geom.Matrix, bx:Number, by:Number,
                     sx:Number, sy:Number, hand:flash.geom.Matrix, steer:flash.geom.Matrix):Void {
    var lower:flash.geom.Matrix = this[lane.guides[1]].transform.matrix;
    var ex:Number = lower.a*lane.ex + lower.c*lane.ey + lower.tx;
    var ey:Number = lower.b*lane.ex + lower.d*lane.ey + lower.ty;
    var wx:Number = hand.a*24.0545 + hand.c*3.2142 + hand.tx;
    var wy:Number = hand.b*24.0545 + hand.d*3.2142 + hand.ty;
    // CS6 interpolates the layers separately during transitions. Measure
    // both ends on each link, even when the original tween leaves a gap.
    var u:Number = upper.a*lane.ux + upper.c*lane.uy + upper.tx - bx;
    var v:Number = upper.b*lane.ux + upper.d*lane.uy + upper.ty - by;
    var f:Number = lower.a*(lane.wx-lane.ex) + lower.c*(lane.wy-lane.ey);
    var g:Number = lower.b*(lane.wx-lane.ex) + lower.d*(lane.wy-lane.ey);
    var upper2:Number = u*u+v*v, lower2:Number = f*f+g*g;
    var x:Number = steer.a*wx+steer.c*wy+steer.tx-sx;
    var y:Number = steer.b*wx+steer.d*wy+steer.ty-sy;
    var d2:Number = x*x+y*y;
    if (d2 > 2500) {
        var reach:Number = Math.sqrt(upper2)+Math.sqrt(lower2)-0.1;
        if (d2 > reach*reach) {
            var k:Number = reach/Math.sqrt(d2);
            steer.tx += x*(k-1);
            steer.ty += y*(k-1);
            x *= k;
            y *= k;
            d2 = x*x+y*y;
        }
    }
    // The two circles meet on the underside in the left-facing drawing.
    var along:Number = (upper2-lower2+d2)/(2*d2);
    var across:Number = Math.sqrt(Math.max(0,upper2/d2-along*along));
    var ax:Number = along*x+across*y, ay:Number = along*y-across*x;
    this.dualLink(this[lane.art[0]],upper,bx,by,sx,sy,Math.atan2(ay,ax)-Math.atan2(v,u));
    this.dualLink(this[lane.art[1]],lower,ex,ey,sx+ax,sy+ay,Math.atan2(y-ay,x-ax)-Math.atan2(g,f));
};

dualPoseLane = function(lane:Object, target:Object, step:Boolean):Void {
    var upper:MovieClip = this[lane.guides[0]];
    var author:MovieClip = this[lane.guides[3]];
    var outer:MovieClip = this[lane.mount];
    if (upper == undefined || author == undefined || outer == undefined) return;
    var arm:flash.geom.Matrix = upper.transform.matrix;
    var bx:Number = arm.a*lane.sx + arm.c*lane.sy + arm.tx;
    var by:Number = arm.b*lane.sx + arm.d*lane.sy + arm.ty;
    var body:flash.geom.Matrix = this.dualBody;
    var sx:Number = body.a*lane.x + body.c*lane.y + body.tx;
    var sy:Number = body.b*lane.x + body.d*lane.y + body.ty;
    // Keep the two projected chains distinct. Let the inside elbow fold a
    // little more as the wrists descend. The existing hand animation stays live.
    var fold:Number = Math.max(0,lane.pitch);
    var dx:Number = lane.front ? 9.6+0.1*fold : -6.5+0.04*fold;
    var dy:Number = lane.front ? 8.4-0.1*fold : -4.5;
    var hand:flash.geom.Matrix = this[lane.guides[2]].transform.matrix;
    // The broad silhouette needs the lower space even on the far layer.
    // Ease out of the offset as the authored wrist already drops.
    if (this.dualFarHeavy) {
        dx = lane.front ? 6.4+0.08*fold : -1.1;
        var drop:Number = hand.b*24.0545+hand.d*3.2142+hand.ty-by;
        dy = lane.front ? -10.5+0.05*fold : 23.5-0.58*Math.max(0,drop-2);
    }
    // The hand and its prop turn together. Counter some of that turn at
    // the shoulder to shorten the vertical arc without stretching either link.
    if (this.dualExtend && this.dualReach > 0) {
        var counter:Number = lane.pitch*Math.PI/360;
        var ca:Number = Math.cos(counter), sa:Number = Math.sin(counter);
        var rx:Number = ca*lane.reachX-sa*lane.reachY;
        var ry:Number = sa*lane.reachX+ca*lane.reachY;
        dx += this.dualReach*(rx-(hand.a*24.0545+hand.c*3.2142+hand.tx-bx)-dx);
        dy += this.dualReach*(ry-(hand.b*24.0545+hand.d*3.2142+hand.ty-by)-dy);
    }
    if (step) {
        var goal:Number = 0;
        var gun:MovieClip = outer.枪.装扮;
        var tip:MovieClip = this.dualMuzzle(lane, gun);
        if (target != null && tip != undefined && gun === this._parent[lane.slot+"_引用"]) {
            // Coordinates in the rack include placement offsets and the native mobile recoil.
            var mouth:Object = {x:tip._x, y:tip._y};
            var front:Object = {x:tip._x+256, y:tip._y};
            gun.localToGlobal(mouth); outer.globalToLocal(mouth);
            gun.localToGlobal(front); outer.globalToLocal(front);
            var base:flash.geom.Matrix = author.transform.matrix;
            var hx:Number = base.a*mouth.x + base.c*mouth.y + base.tx + sx-bx+dx;
            var hy:Number = base.b*mouth.x + base.d*mouth.y + base.ty + sy-by+dy;
            var fx:Number = front.x-mouth.x, fy:Number = front.y-mouth.y;
            var angle:Number = Math.atan2(base.b*fx+base.d*fy, -base.a*fx-base.c*fy);
            var x:Number = sx-target.x, y:Number = target.y-sy;
            var range:Number = Math.sqrt(x*x+y*y);
            var normal:Number = Math.cos(angle)*(hy-sy) - Math.sin(angle)*(sx-hx);
            if (x > 0 && range > Math.abs(normal)) {
                goal = (Math.atan2(y,x)-Math.asin(normal/range)-angle)*180/Math.PI;
            }
        }
        this.t600StepPitch(lane, goal, this.dualAge);
    }
    var radians:Number = -lane.pitch*Math.PI/180;
    var c:Number = Math.cos(radians), s:Number = Math.sin(radians);
    var steer:flash.geom.Matrix = new flash.geom.Matrix(c,s,-s,c,
        sx+c*(dx-bx)-s*(dy-by),sy+s*(dx-bx)+c*(dy-by));
    this.dualElbow(lane,arm,bx,by,sx,sy,hand,steer);
    hand.concat(steer);
    this[lane.art[2]].transform.matrix = hand;
    var rack:flash.geom.Matrix = this[lane.guides[3]].transform.matrix;
    rack.concat(steer);
    outer.transform.matrix = rack;
};

dualPose = function():Void {
    var unit:MovieClip = this._parent;
    if (_root.暂停 || unit.man !== this || unit.状态 != "双枪攻击") return;
    var tick:Number = _root.帧计时器.当前帧数;
    var step:Boolean = tick != this.dualTick;
    if (!step && this.dualFrame == this._currentframe) return;
    var target:Object = null;
    if (step) {
        this.dualTick = tick;
        this.dualAge++;
        var victim:MovieClip = _root.gameworld[unit.攻击目标];
        if (this.换弹标签 !== true && !(this._currentframe >= 17 && this._currentframe <= 49)
                && victim.hp > 0 && victim.area != undefined
                && Math.abs(victim.Z轴坐标-unit.Z轴坐标) <= unit.y轴攻击范围) {
            var bounds:Object = victim.area.getBounds(this);
            target = {x:(bounds.xMin+bounds.xMax)*0.5, y:(bounds.yMin+bounds.yMax)*0.5};
        }
    }
    this.dualFrame = this._currentframe;
    if (this.dualExtend) {
        // Enter fully extended, including after a reload or stride jump.
        // Only the native return blends back to the authored wrist track.
        var t:Number = 1;
        if (this.dualFrame >= 17 && this.dualFrame <= 49) {
            t = Math.max(0, (23-this.dualFrame)/6);
        }
        this.dualReach = t*t*(3-2*t);
    }
    // A one-tick chest follow keeps the neck steady while the pelvis settles.
    var torso:MovieClip = this.lookBody;
    if (step) {
        this.t600Look(torso,(this.dualA.pitch+this.dualB.pitch)*0.5);
        var h:flash.geom.Matrix = torso.lookHead.transform.matrix;
        var a:Number = -0.72*torso._rotation*Math.PI/180;
        var c:Number = Math.cos(a), s:Number = Math.sin(a);
        h.concat(new flash.geom.Matrix(c,s,-s,c,67*(1-c)+24*s,24*(1-c)-67*s));
        if (this.dualExtend) {
            // t600Look rebuilds both poses from bind space every tick. Tilt
            // them together about the spine, leaving the authored pelvis alone.
            var upright:Number = 4*this.dualReach*Math.PI/180;
            c = Math.cos(upright);
            s = Math.sin(upright);
            var post:flash.geom.Matrix = new flash.geom.Matrix(c,s,-s,c,72*(1-c)+68*s,68*(1-c)-72*s);
            var chestPose:flash.geom.Matrix = torso.lookChest.transform.matrix;
            chestPose.concat(post);
            torso.lookChest.transform.matrix = chestPose;
            h.concat(post);
        }
        torso.lookHead.transform.matrix = h;
    }
    var body:flash.geom.Matrix = torso.lookChest.transform.matrix;
    body.concat(torso.transform.matrix);
    this.dualBody = body;
    this.dualPoseLane(this.dualA,target,step);
    this.dualPoseLane(this.dualB,target,step);
};

dualShot = function(unit:MovieClip, slot:String, muzzle:MovieClip, props:Object):Void {
    if (unit.man !== this || unit.状态 != "双枪攻击" || this.换弹标签 === true) return;
    var lane:Object = slot == "手枪" ? this.dualA : (slot == "手枪2" ? this.dualB : null);
    if (lane == null) return;
    var gun:MovieClip = unit[slot+"_引用"];
    if (gun == undefined || gun !== this[lane.mount].枪.装扮 || muzzle !== gun.枪口位置) return;
    this.dualMuzzle(lane,gun);
    this.dualPose();
    // processShot is synchronous after the native recoil pose and before projectile creation.
    // Sample the live slot even when two shots commit on this very same game tick.
    var world:MovieClip = _root.gameworld;
    var p:Object = {x:muzzle._x, y:muzzle._y};
    var q:Object = {x:muzzle._x+256, y:muzzle._y};
    gun.localToGlobal(p); world.globalToLocal(p);
    gun.localToGlobal(q); world.globalToLocal(q);
    var angle:Number = Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI;
    props.shootX = p.x;
    props.shootY = p.y;
    props.shootZ = unit.Z轴坐标;
    props.fixedRotation = angle;
    props.角度偏移 = ((angle-(unit._xscale < 0 ? 180 : 0)+540)%360)-180;
    props.固定枪口方向 = true;
};

if (this.dualA == undefined) {
    this.dualA = this.dualLane("手枪","A","枪",16.1637,13.0163);
    this.dualB = this.dualLane("手枪2","B","枪2",13.4805,7.4351);
    this.dualFarHeavy = this._parent.手枪2.name == "M134" && this._parent.手枪.name != "M134";
    // Limit this pose to the 180cm T700 units (regular 162 and deep-zone vanguard).
    this.dualExtend = this._parent.单位编号 == 162 || (this._parent.兵种 == "敌人-终结者T700禁区型" && !(this._parent.身高 > 180));
    if (this.dualExtend) {
        // Shoulder-relative wrist keys in the unrotated, left-facing drawing.
        // With the wide silhouette behind, keep the foreground below the face.
        this.dualA.reachX = this.dualFarHeavy ? -50.4 : -47.8;
        this.dualA.reachY = this.dualFarHeavy ? 8.5 : 18;
        this.dualB.reachX = this.dualFarHeavy ? -43.6 : -52.2;
        this.dualB.reachY = this.dualFarHeavy ? 28 : -3.5;
    }
    this.dualAge = 0;
    this.onEnterFrame = this.dualPose;
    // Seed the first pose if the nested timeline is live. dualTick guards
    // against advancing the age twice on this same game tick.
    if (this.dualExtend && this.lookBody.lookChest != undefined) this.dualPose();
    // The unit owns this subscription, just as it owns the standard processShot handler.
    // Switching the named man placement leaves no callback on a retired timeline clip.
    var owner:MovieClip = this._parent;
    if (!owner.t600DualShotBound) {
        owner.t600DualShotBound = owner.dispatcher.subscribe("processShot",function(unit:MovieClip,
                slot:String, muzzle:MovieClip, props:Object):Void {
            var live:MovieClip = unit.man;
            if (typeof live.dualShot == "function") live.dualShot(unit,slot,muzzle,props);
        },owner);
    }
}
