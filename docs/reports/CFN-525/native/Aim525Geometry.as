import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;

/** Test-only samples. No cache, target search, RNG, firing or production hook. */
class org.flashNight.research.cfn525.Aim525Geometry {
    public static function sample(target:MovieClip, out:Object, policy:Number):Boolean {
        out.valid=false; out.policy=policy; out.boundsReads=0;
        out.reason="invalid-target";
        if (target == null || !(target.hp > 0)) return false;
        if (policy == 0) {
            out.reason="production-targetPoint";
            out.valid=TacticalAimController.targetPoint(target,out);
            return out.valid;
        }
        var pz:Number=Number(target.Z轴坐标);
        if ((pz-pz)!=0) {out.reason="invalid-depth";return false;}
        if (target.area == undefined) return fallback(target,out,"missing-area");
        var rect:Object=target.area.getRect(_root.gameworld);
        out.boundsReads=1;
        // Do not test native property bags with != null (AVM1 proto-null trap).
        var left:Number=rect.xMin, right:Number=rect.xMax;
        var top:Number=rect.yMin, bottom:Number=rect.yMax;
        var width:Number=right-left, height:Number=bottom-top;
        if ((left-left)!=0 || (right-right)!=0 || (top-top)!=0 || (bottom-bottom)!=0
                || !(width>0) || !(height>0)) return fallback(target,out,"invalid-area");
        var px:Number=(left+right)*0.5, py:Number=(top+bottom)*0.5;
        out.reason="fresh-area-center";
        if (policy == 1) {
            if (TacticalAimController.targetPoint(target,out)) {
                var insetX:Number=width*0.25, insetY:Number=height*0.25;
                if (insetX>4) insetX=4;
                if (insetY>4) insetY=4;
                left+=insetX; right-=insetX; top+=insetY; bottom-=insetY;
                px=out.worldX; py=out.worldY;
                px=px<left ? left : (px>right ? right : px);
                py=py<top ? top : (py>bottom ? bottom : py);
                out.reason="fresh-area-clamp";
            } else out.reason="invalid-legacy-center-fallback";
        }
        out.worldX=px; out.worldY=py; out.worldZ=pz; out.valid=true;
        return true;
    }

    private static function fallback(target:MovieClip,out:Object,reason:String):Boolean {
        out.reason="legacy-fallback-"+reason;
        out.valid=TacticalAimController.targetPoint(target,out);
        return out.valid;
    }
}
