import flash.geom.Matrix;

/**
 * 持枪表现的窄数学端口。输入/输出均在同一个 man 空间，角度正向为屏幕顺时针。
 * 输出袋及 Matrix 由调用者在绑定时分配。无 MovieClip 搜索、随机数或射击副作用。
 * 两骨圆交与绑定矩阵来自 T600/DualAim 的生产实践；不继承型号/固定骨长/耗弹假定。
 */
class org.flashNight.arki.unit.Action.Shoot.GunPoseMath {
    public static function solveTwoBone(out:Object, sx:Number, sy:Number, wx:Number, wy:Number,
                                        upper:Number, lower:Number, bend:Number):Boolean {
        out.valid = false;
        if ((sx-sx) != 0 || (sy-sy) != 0 || (wx-wx) != 0 || (wy-wy) != 0
                || (upper-upper) != 0 || (lower-lower) != 0 || (bend-bend) != 0
                || !(upper > 0.0001) || !(lower > 0.0001)) return false;
        var x:Number = wx-sx;
        var y:Number = wy-sy;
        var d2:Number = x*x+y*y;
        var upper2:Number = upper*upper;
        var lower2:Number = lower*lower;
        if ((d2-d2) != 0 || (upper2-upper2) != 0 || (lower2-lower2) != 0) return false;
        var sqrt:Function = Math.sqrt;
        var atan:Function = Math.atan2;
        var distance:Number = sqrt(d2);
        var minimum:Number = upper > lower ? upper-lower : lower-upper;
        minimum += 0.00001;
        var maximum:Number = upper+lower-0.00001;
        var reach:Number = distance < minimum ? minimum : (distance > maximum ? maximum : distance);
        out.reachable = distance > minimum && distance < maximum;
        if (distance < 0.0000001) {
            x = reach;
            y = 0;
        } else {
            var scale:Number = reach/distance;
            x *= scale;
            y *= scale;
        }
        d2 = x*x+y*y;
        if ((d2-d2) != 0 || !(d2 > 0)) return false;
        var along:Number = (upper2-lower2+d2)/(2*d2);
        var height2:Number = upper2/d2-along*along;
        if ((along-along) != 0 || (height2-height2) != 0) return false;
        var across:Number = sqrt(height2 > 0 ? height2 : 0);
        if (bend < 0) across = -across;
        var ex:Number = along*x-across*y;
        var ey:Number = along*y+across*x;
        if (((sx+ex)-(sx+ex)) != 0 || ((sy+ey)-(sy+ey)) != 0
                || ((sx+x)-(sx+x)) != 0 || ((sy+y)-(sy+y)) != 0) return false;
        out.elbowX = sx+ex;
        out.elbowY = sy+ey;
        out.wristX = sx+x;
        out.wristY = sy+y;
        out.upperAngle = atan(ey,ex);
        out.lowerAngle = atan(y-ey,x-ex);
        out.valid = true;
        return true;
    }

    /**
     * 一把长枪的两握点只允许同一平移。固定上限投影，无法同时满足时整姿态回退。
     * a/b = {sx,sy,wx,wy,upper,lower}；不会分别截断两只手，也不修改输入袋。
     */
    public static function fitSharedGrip(out:Object, a:Object, b:Object):Boolean {
        out.valid = false;
        out.dx = out.dy = 0;
        var i:Number;
        var arm:Object;
        var x:Number;
        var y:Number;
        var d2:Number;
        var distance:Number;
        var reach:Number;
        var minimum:Number;
        var maximum:Number;
        var scale:Number;
        var sqrt:Function = Math.sqrt;
        var moved:Boolean = false;
        // Alternating projections are deliberately bounded. A failure is explicit,
        // not permission to stretch a bone or detach the support hand from the gun.
        for (i=0; i<16; i++) {
            if ((i & 1) == 0) moved=false;
            arm = (i & 1) == 0 ? a : b;
            if ((arm.sx-arm.sx) != 0 || (arm.sy-arm.sy) != 0
                    || (arm.wx-arm.wx) != 0 || (arm.wy-arm.wy) != 0
                    || (arm.upper-arm.upper) != 0 || (arm.lower-arm.lower) != 0
                    || !(arm.upper > 0.0001) || !(arm.lower > 0.0001)) return false;
            x = arm.wx+out.dx-arm.sx;
            y = arm.wy+out.dy-arm.sy;
            d2 = x*x+y*y;
            if ((d2-d2) != 0) return false;
            distance = sqrt(d2);
            minimum = arm.upper > arm.lower ? arm.upper-arm.lower : arm.lower-arm.upper;
            minimum += 0.0001;
            maximum = arm.upper+arm.lower-0.0001;
            reach = distance < minimum ? minimum : (distance > maximum ? maximum : distance);
            if (distance < 0.0000001) {
                out.dx += reach;
                moved=true;
            } else if (reach != distance) {
                scale = reach/distance-1;
                out.dx += x*scale;
                out.dy += y*scale;
                moved=true;
            }
            if ((i & 1) == 1 && !moved) break;
        }
        for (i=0; i<2; i++) {
            arm = i == 0 ? a : b;
            x = arm.wx+out.dx-arm.sx;
            y = arm.wy+out.dy-arm.sy;
            distance = sqrt(x*x+y*y);
            minimum = arm.upper > arm.lower ? arm.upper-arm.lower : arm.lower-arm.upper;
            maximum = arm.upper+arm.lower;
            if (!(distance > minimum+0.000001) || !(distance < maximum-0.000001)) return false;
        }
        out.valid = true;
        return true;
    }

    /** Delta is applied to immutable bind data; a negative determinant stays negative. */
    public static function writeDelta(out:Matrix, bind:Matrix, originX:Number, originY:Number,
                                      targetX:Number, targetY:Number, angle:Number):Boolean {
        if ((angle-angle) != 0 || (originX-originX) != 0 || (originY-originY) != 0
                || (targetX-targetX) != 0 || (targetY-targetY) != 0
                || (bind.a-bind.a) != 0 || (bind.b-bind.b) != 0
                || (bind.c-bind.c) != 0 || (bind.d-bind.d) != 0
                || (bind.tx-bind.tx) != 0 || (bind.ty-bind.ty) != 0) return false;
        var cosine:Function = Math.cos;
        var sine:Function = Math.sin;
        var c:Number = cosine(angle);
        var s:Number = sine(angle);
        // Cache all bind members, including the alias case out === bind.
        var a:Number = bind.a;
        var b:Number = bind.b;
        var cc:Number = bind.c;
        var d:Number = bind.d;
        var x:Number = bind.tx-originX;
        var y:Number = bind.ty-originY;
        var oa:Number = c*a-s*b;
        var ob:Number = s*a+c*b;
        var oc:Number = c*cc-s*d;
        var od:Number = s*cc+c*d;
        var ox:Number = targetX+c*x-s*y;
        var oy:Number = targetY+s*x+c*y;
        if ((oa-oa) != 0 || (ob-ob) != 0 || (oc-oc) != 0 || (od-od) != 0
                || (ox-ox) != 0 || (oy-oy) != 0) return false;
        out.a = oa; out.b = ob; out.c = oc; out.d = od; out.tx = ox; out.ty = oy;
        return true;
    }

    private static function ease(value:Number):Number {
        if (value <= 0) return 0;
        if (value >= 1) return 1;
        return value*value*(3-2*value);
    }

    /**
     * 腰和肩先分担转角，再以移动后的肩点重解偏心枪管。长度统一用两肩间距，
     * 主角和牛仔的局部比例不同。轴向收枪不改变瞄线，极限处只平移所需的横向误差。
     */
    public static function planLongAim(out:Object, b:Object, x:Number, y:Number):Boolean {
        var span:Number=b.span;
        var deg:Number=57.29577951308232;
        var bind:Number=b.bindBoreAngle*deg;
        var lo:Number=-90-bind;
        var hi:Number=90-bind;
        if (!(span>0) || !GunPoseMath.aimAngle(out,b.pivotX,b.pivotY,x,y,b.boreOffset,b.bindBoreAngle,lo,hi)) return false;
        var raw:Number=out.angle+bind;
        var sign:Number=raw<0 ? -1 : 1;
        var size:Number=raw*sign;
        var mid:Number=GunPoseMath.ease((size-24)/33);
        var endRange:Number=GunPoseMath.ease((size-54)/36);
        var lean:Number=sign*(8*mid+9*endRange)/deg;
        var dx:Number=span*(0.12*mid+0.17*endRange)*sign;
        var dy:Number=span*(sign>0 ? 0.055*mid+0.15*endRange : -0.065*endRange);
        if (!GunPoseMath.aimAngle(out,b.pivotX+dx,b.pivotY+dy,x,y,b.boreOffset,b.bindBoreAngle,lo,hi)) return false;
        var bore:Number=(out.angle+bind)/deg;
        var cosine:Function=Math.cos;
        var sine:Function=Math.sin;
        var c:Number=cosine(bore);
        var s:Number=sine(bore);
        var vx:Number=x-b.pivotX-dx;
        var vy:Number=y-b.pivotY-dy;
        if (out.limited) {
            var lateral:Number=c*vy-s*vx-b.boreOffset;
            // 单持手枪的枪轴位于手腕上方，行走再叠加偏移。给竖直方向留出补偿空间。
            var reach:Number=span*(b.pistol ? 1.25 : 0.8);
            if (lateral>=-reach && lateral<=reach) {
                dx-=s*lateral;
                dy+=c*lateral;
                out.limited=false;
            }
        }
        var retract:Number=b.lengthAlong+span*0.10-(vx*c+vy*s);
        out.tuck=retract>0 ? (retract>span*0.52 ? span*0.52 : retract) : 0;
        out.dx=dx; out.dy=dy; out.lean=lean;
        out.turn=sign*(29*mid+35*endRange)/deg;
        out.cos=c; out.sin=s;
        return true;
    }

    /** Rotate a shoulder socket from its immutable rack around the same pivot as both grips. */
    /** 双枪两手分别绕各自的肩膀转动。准星可能正好在两肩之间，不用枪口的 X 决定转身。 */
    public static function planHandAim(out:Object,b:Object,x:Number,y:Number):Boolean {
        if (!GunPoseMath.aimAngle(out,b.pivotX,b.pivotY,x,y,b.boreOffset,b.bindBoreAngle,-180,180)) return false;
        var theta:Number=out.angle*0.0174532925199433+b.bindBoreAngle;
        var c:Number=Math.cos(theta);
        var sn:Number=Math.sin(theta);
        var retract:Number=b.lengthAlong+0.10*b.span-((x-b.pivotX)*c+(y-b.pivotY)*sn);
        out.tuck=retract>0 ? Math.min(retract,0.52*b.span) : 0;
        out.cos=c; out.sin=sn;
        return true;
    }

    public static function turnSocket(arm:Object, px:Number, py:Number, a:Number):Void {
        var cosine:Function=Math.cos;
        var sine:Function=Math.sin;
        var c:Number=cosine(a); var s:Number=sine(a);
        var x:Number=arm.sx-px; var y:Number=arm.sy-py;
        arm.sx=px+c*x-s*y;
        arm.sy=py+s*x+c*y;
    }

    /**
     * Aim a bore offset from its pivot at a point. bindBoreAngle is radians;
     * out.angle/min/max are degrees relative to that bind axis. Near/tangent
     * cases reject instead of dividing by zero. This does not solve target Z.
     */
    public static function aimAngle(out:Object, pivotX:Number, pivotY:Number,
                                    targetX:Number, targetY:Number, boreOffset:Number,
                                    bindBoreAngle:Number, minimum:Number, maximum:Number):Boolean {
        out.valid = false;
        out.limited = false;
        if ((pivotX-pivotX) != 0 || (pivotY-pivotY) != 0
                || (targetX-targetX) != 0 || (targetY-targetY) != 0
                || (boreOffset-boreOffset) != 0 || (bindBoreAngle-bindBoreAngle) != 0
                || (minimum-minimum) != 0 || (maximum-maximum) != 0 || minimum > maximum) return false;
        var x:Number = targetX-pivotX;
        var y:Number = targetY-pivotY;
        var d2:Number = x*x+y*y;
        if ((d2-d2) != 0 || !(d2 > boreOffset*boreOffset+0.000001)) return false;
        var atan:Function = Math.atan2;
        var asin:Function = Math.asin;
        var sqrt:Function = Math.sqrt;
        var angle:Number = (atan(y,x)-asin(boreOffset/sqrt(d2))-bindBoreAngle)*57.29577951308232;
        if ((angle-angle) != 0) return false;
        angle = ((angle+540)%360)-180;
        out.requestedAngle = angle;
        if (angle < minimum) {angle=minimum;out.limited=true;}
        else if (angle > maximum) {angle=maximum;out.limited=true;}
        out.angle = angle;
        out.valid = true;
        return true;
    }
}
