import org.flashNight.arki.camera.HorizontalScroller;
import org.flashNight.arki.spatial.move.Mover;

/**
 * 出生冷路径的有限选点器；不驱动相机、计时器、配额或暂停。
 * edge_dynamic 只使用行走带内的至多 8 个候选；显式坐标不进入本类。
 * portal 的散布失败回中心，保持作者出口合同，不将门移至图的另一侧。
 */
class org.flashNight.arki.scene.SpawnPlacementResolver {
    private static var viewport:Object = {};
    private static var candidateX:Array = [];
    private static var candidateY:Array = [];
    public static var extremeFallbacks:Number = 0;
    public static var rejectedEdges:Number = 0;
    public static var pointCenterFallbacks:Number = 0;

    private static function finite(value:Number):Boolean {
        return typeof value === "number" && (value - value) === 0;
    }
    private static function clamp(value:Number, lower:Number, upper:Number):Number {
        return value < lower ? lower : (value > upper ? upper : value);
    }
    private static function valid(x:Number,y:Number):Boolean {
        return _root.collisionLayer == undefined || Mover.isPointValid(x,y);
    }
    private static function lineValid(line:Object):Boolean {
        return line != null && finite(line.x0) && finite(line.x1)
            && finite(line.y0) && finite(line.y1);
    }
    /** roll 决定左右偏好（缺省1/3左、2/3右）；depthRoll 为单次纵深样本，省略时取中点。 */
    public static function resolveEdge(out:Object,spawnIndex,world:MovieClip,environment:Object,roll:Number,depthRoll:Number):Object {
        if (out == null) out = {};
        out.available = false; out.x = out.y = 0; out.candidates = 0;
        out.semantic = "edge_dynamic"; out.reason = "invalid_bounds";
        var xmin:Number = _root.Xmin, xmax:Number = _root.Xmax;
        var ymin:Number = _root.Ymin, ymax:Number = _root.Ymax;
        if (!finite(xmin) || !finite(xmax) || !finite(ymin) || !finite(ymax)
                || xmin > xmax || ymin > ymax) return out;
        var player:Object = world[_root.控制目标];
        var px:Number = player._x;
        var pz:Number = player.Z轴坐标;
        if (!finite(pz)) pz = player._y;
        var playerValid:Boolean = finite(px) && finite(pz);
        if (!playerValid) { px = (xmin+xmax)*0.5; pz = (ymin+ymax)*0.5; }
        var insetX:Number = Math.min(24,(xmax-xmin)*0.1);
        var insetY:Number = Math.min(2,(ymax-ymin)*0.1);
        var lx:Number = xmin+insetX, rx:Number = xmax-insetX;
        var ly0:Number = ymin+insetY, ly1:Number = ymax-insetY;
        var ry0:Number = ly0, ry1:Number = ly1;
        var left:Object = environment == null ? null : environment.左侧出生线;
        var right:Object = environment == null ? null : environment.右侧出生线;
        if (lineValid(left)) {
            lx = clamp((left.x0+left.x1)*0.5,xmin,xmax);
            ly0 = clamp(Math.min(left.y0,left.y1),ymin,ymax);
            ly1 = clamp(Math.max(left.y0,left.y1),ymin,ymax);
        }
        if (lineValid(right)) {
            rx = clamp((right.x0+right.x1)*0.5,xmin,xmax);
            ry0 = clamp(Math.min(right.y0,right.y1),ymin,ymax);
            ry1 = clamp(Math.max(right.y0,right.y1),ymin,ymax);
        }
        // 两侧各三个深度候选；第七个为合法带内远侧中点，第八个为实时站立点。
        // 最后一项只兜底几何，不把镜头切离玩家误认为玩家安全。
        var xs:Array = candidateX, ys:Array = candidateY;
        xs[0]=xs[2]=xs[4]=lx; xs[1]=xs[3]=xs[5]=rx;
        var depth:Number=finite(depthRoll) ? clamp(depthRoll,0,1) : 0.5;
        ys[0]=ly0+(ly1-ly0)*depth; ys[1]=ry0+(ry1-ry0)*depth;
        ys[2]=ly0; ys[3]=ry0; ys[4]=ly1; ys[5]=ry1;
        xs[6]=(xmin+xmax)*0.5; ys[6]=pz < (ymin+ymax)*0.5 ? ymax-insetY : ymin+insetY;
        xs[7]=clamp(px,xmin,xmax); ys[7]=clamp(pz,ymin,ymax);
        var prefer:Number = roll === 0 ? 0 : 1;
        if (spawnIndex === "left") prefer = 0;
        else if (spawnIndex === "right") prefer = 1;
        else if (spawnIndex === "front") prefer = player._xscale < 0 ? 0 : 1;
        else if (spawnIndex === "back") prefer = player._xscale < 0 ? 1 : 0;
        HorizontalScroller.getWorldViewport(viewport);
        var view:Object = viewport;
        var bestLeft:Number = -1, bestRight:Number = -1;
        var leftRank:Number = 9, rightRank:Number = 9;
        var leftDistance:Number = -1, rightDistance:Number = -1;
        var fallback:Number = -1, fallbackRank:Number = 9, fallbackDistance:Number = -1;
        for (var i:Number=0; i<8; i++) {
            var x:Number=xs[i], y:Number=ys[i];
            out.candidates++;
            if (!valid(x,y)) continue;
            var dx:Number=x-px, dz:Number=y-pz;
            var absX:Number=dx < 0 ? -dx : dx, absZ:Number=dz < 0 ? -dz : dz;
            var safe:Boolean=!playerValid || absX >= 160 || absZ >= 64;
            // 扩出 32px 给人物的可见轮廓留空间，不能仅看脚底点刚过屏边。
            var offscreen:Boolean=view.available === true &&
                (x < view.left-32 || x > view.right+32 || y < view.top-32 || y > view.bottom+32);
            var rank:Number=safe ? (offscreen ? 0 : 1) : 2;
            var distance:Number=dx*dx+dz*dz;
            if (i < 6) {
                if ((i & 1) === 0) {
                    // 屏外且安全的同等级点保留首个样本，避免所有增援被挤到上下边缘。
                    if (rank < leftRank || (rank === leftRank && rank > 0 && distance > leftDistance)) {
                        bestLeft=i; leftRank=rank; leftDistance=distance;
                    }
                } else if (rank < rightRank || (rank === rightRank && rank > 0 && distance > rightDistance)) {
                    bestRight=i; rightRank=rank; rightDistance=distance;
                }
            } else if (rank < fallbackRank || (rank === fallbackRank && distance > fallbackDistance)) {
                fallback=i; fallbackRank=rank; fallbackDistance=distance;
            }
        }
        var selected:Number=-1;
        var preferred:Number=prefer === 0 ? bestLeft : bestRight;
        var other:Number=prefer === 0 ? bestRight : bestLeft;
        var preferredRank:Number=prefer === 0 ? leftRank : rightRank;
        var otherRank:Number=prefer === 0 ? rightRank : leftRank;
        var lockedSide:Boolean=spawnIndex === "left" || spawnIndex === "right";
        if (lockedSide && preferred > -1 && (preferredRank < 2 || otherRank > 1)) selected=preferred;
        else if (preferred > -1 && preferredRank < otherRank) selected=preferred;
        else if (other > -1 && otherRank < preferredRank) selected=other;
        else if (preferred > -1 && other > -1 && preferredRank > 0) {
            // 双侧都在屏内（含单屏图）时选离玩家较远侧，不以无处可藏为由越界。
            selected=leftDistance > rightDistance ? bestLeft : bestRight;
        } else selected=preferred > -1 ? preferred : other;
        if (selected < 0 || (preferredRank > 1 && otherRank > 1 && fallbackRank < 2)) selected=fallback;
        if (selected < 0) {
            rejectedEdges++; out.reason="no_legal_candidate";
            return out;
        }
        out.x=xs[selected]; out.y=ys[selected]; out.available=true;
        out.reason=selected < 6 ? "edge" : "interior_fallback";
        if (selected > 5) extremeFallbacks++;
        return out;
    }

    /**
     * 保留出口中心与偏移；至多七个散布点再回中心，总数最多八个。
     * 中心也被障碍覆盖时只报告，不擅改剧情/门坐标或创造等待状态。
     */
    public static function resolvePoint(out:Object,point:Object,offsetY:Number,rollX:Number,rollY:Number):Object {
        if (out == null) out = {};
        out.available=false; out.x=out.y=0; out.candidates=0; out.legal=false;
        out.semantic=point.Identifier ? "portal" : "fixed"; out.reason="invalid_point";
        var cx:Number=point._x, cy:Number=point._y;
        if (!finite(cx) || !finite(cy)) return out;
        if (finite(offsetY)) cy+=offsetY;
        var bx:Number=Number(point.BiasX), by:Number=Number(point.BiasY);
        if (!finite(bx)) bx=0; else if (bx < 0) bx=-bx;
        if (!finite(by)) by=0; else if (by < 0) by=-by;
        // 保留旧配置“两轴同时启用才散布”的开关，不把单轴旧字段激活为新玩法。
        if (!(bx > 0) || !(by > 0)) { bx=0; by=0; }
        var dx:Number=finite(rollX) ? clamp(rollX,-bx,bx) : 0;
        var dy:Number=finite(rollY) ? clamp(rollY,-by,by) : 0;
        var attempts:Number=bx > 0 || by > 0 ? 8 : 1;
        for (var i:Number=0; i<attempts; i++) {
            var x:Number=cx, y:Number=cy;
            if (i===0 && attempts > 1) {x+=dx;y+=dy;}
            else if (i===1) {x-=dx;y+=dy;}
            else if (i===2) {x+=dx;y-=dy;}
            else if (i===3) {x-=dx;y-=dy;}
            else if (i===4) {x+=bx*0.5;y+=by*0.5;}
            else if (i===5) {x-=bx*0.5;y+=by*0.5;}
            else if (i===6) y-=by*0.5;
            out.candidates++;
            var inBand:Boolean=finite(_root.Xmin) && finite(_root.Xmax) && finite(_root.Ymin) && finite(_root.Ymax)
                && !(x < _root.Xmin) && !(x > _root.Xmax) && !(y < _root.Ymin) && !(y > _root.Ymax);
            if (inBand && valid(x,y)) {
                out.available=out.legal=true; out.x=x; out.y=y;
                out.reason=i===7 ? "point_center" : "point";
                return out;
            }
        }
        pointCenterFallbacks++;
        out.available=true; out.x=cx; out.y=cy; out.reason="point_center_blocked";
        return out;
    }
}
