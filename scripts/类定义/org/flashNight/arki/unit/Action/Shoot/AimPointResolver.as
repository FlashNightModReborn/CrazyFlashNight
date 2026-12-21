/**
 * 已选目标的世界空间几何。out 由调用方持有，传入偏好 XY 和独立的目标 Z。
 * 不选敌、不缓存显示对象、不承接弹种策略。返回 false 时调用方不得消费 out。
 */
class org.flashNight.arki.unit.Action.Shoot.AimPointResolver {
    /** 世界枪轴不需要归一化。1=正向，-1=反向，0=退化、非有限或不足一缇。 */
    public static function axialSide(ax:Number, ay:Number, dx:Number, dy:Number):Number {
        var dot:Number=ax*dx+ay*dy, norm:Number=ax*ax+ay*ay;
        if ((dot-dot)!=0 || !(norm>0) || !(dot*dot>norm*0.0025)) return 0;
        return dot>0 ? 1 : -1;
    }

    public static function constrain(target:MovieClip, out:Object, shot:Object):Boolean {
        var x:Number=out.worldX, y:Number=out.worldY, z:Number=out.worldZ;
        var valid:Boolean=(x-x)==0 && (y-y)==0;
        out.adjusted=false;
        if (shot!=null) out.atMuzzle=false;
        if (target==null || !(target.hp>0) || (z-z)!=0) return false;
        var area:MovieClip=target.area;
        if (area==null || typeof area.getRect!="function") return valid;
        // 不能拿跨时机的 aabbCollider 当最新框。AVM1 的 getRect 返回无原型对象，直接验四边。
        var box:Object=area.getRect(_root.gameworld);
        if (box===null || box===undefined) return valid;
        var l:Number=box.xMin, r:Number=box.xMax, t:Number=box.yMin, b:Number=box.yMax;
        var w:Number=r-l, h:Number=b-t;
        if (!(w>0 && h>0 && (w-w)==0 && (h-h)==0)) return valid;
        // 仅发射回调借用本次框。按队列的 zOffset 投影，严格在内部才是出生接触。
        // 这里只给出几何事实，允许的层差、武器和是否改变方向由调用者决定。
        if (shot!=null) {
            var my:Number=shot.shootY + (z-shot.shootZ);
            out.atMuzzle=shot.shootX>l && shot.shootX<r && my>t && my<b;
        }
        if (valid && x>=l && x<=r && y>=t && y<=b) return true;
        // 框已含翻面与浮空，禁止二次扣高。框外向内让至多 4px，小靶保留中间一半。
        var ix:Number=w<16 ? w*0.25 : 4;
        var iy:Number=h<16 ? h*0.25 : 4;
        var px:Number=valid ? (x<l+ix ? l+ix : (x>r-ix ? r-ix : x)) : l+w*0.5;
        var py:Number=valid ? (y<t+iy ? t+iy : (y>b-iy ? b-iy : y)) : t+h*0.5;
        if (py>z || (px-px)!=0 || (py-py)!=0) return valid;
        out.worldX=px; out.worldY=py;
        out.adjusted=true;
        return true;
    }
}
