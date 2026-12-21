import org.flashNight.arki.bullet.BulletComponent.Collider.*;
import org.flashNight.arki.bullet.BulletComponent.Chain.ChainGroup;
import org.flashNight.arki.component.Collider.*;
import org.flashNight.sara.util.*;

/**
 * PolygonCollider 类用于检测凸四边形与另一个碰撞体之间的碰撞。
 * 该类继承自 RectanglePointSet，并实现了 ICollider 接口。
 *
 * ========================= 管线定位契约 =========================
 *
 * 【纯窄相碰撞器】
 *   本类仅作为窄相碰撞器使用，挂载于 bullet.polygonCollider，
 *   不得挂载到 .aabbCollider（不满足 ICollider C2 AABB 自维护不变量）。
 *
 *   原因：PolygonCollider 继承 RectanglePointSet（非 AABB），
 *   不持有 left/right/top/bottom 实例属性。其 getAABB(zOffset) 从
 *   4 个顶点坐标实时计算包围盒，无法被宽相内联路径直接读取。
 *
 *   调用链路：
 *     BulletQueueProcessor 宽相内联通过 → 进入窄相 →
 *     polygonCollider.checkCollision(unitArea, zOffset) →
 *     内部调用 other.getAABB(zOffset) 获取目标 AABB
 *
 * =================================================================
 *
 * 设计约束：
 * - 本碰撞器假设多边形为凸四边形，顶点按顺时针或逆时针顺序排列
 * - 其他碰撞器通过 getAABB() 退化为 AABB，因此交集多边形最多 4+4+8=16 个顶点
 *   （4个多边形顶点 + 4个AABB角点 + 每条边最多2个交点×4条边）
 *
 * 性能优化：
 * 1. 零分配碰撞路径：使用实例级缓存数组，避免运行时内存分配
 * 2. 完全内联：checkCollision 为单函数直线代码，消除所有函数调用开销
 *    - updateCachedGeometry 内联：避免重复读取点坐标
 *    - 4 个 Sutherland-Hodgman 裁剪 pass 内联：消除函数调用和参数传递
 * 3. SAT 快速判定：6 轴分离检测，提前退出不碰撞场景
 * 4. Containment 快路径：全包含时跳过裁剪计算
 * 5. 凸多边形同侧测试：用 4 次叉积替代射线法，无除法
 */

class org.flashNight.arki.bullet.BulletComponent.Collider.PolygonCollider extends RectanglePointSet implements ICollider {
    public var _factory:AbstractColliderFactory; // 碰撞工厂
    public var _currentFrame:Number; // 当前帧数

    /**
     * 交集多边形的最大顶点数量。
     *
     * 计算依据（凸四边形 vs AABB 的交集）：
     * - 多边形顶点在 AABB 内：最多 4 个
     * - AABB 角点在多边形内：最多 4 个
     * - 多边形边与 AABB 边交点：4 条边 × 最多 2 个交点 = 8 个
     * - 合计：4 + 4 + 8 = 16 个顶点
     *
     * 此值用于预分配缓存数组，保证零运行时分配。
     */
    private static var MAX_POINTS:Number = 16;

    // ========== 实例级缓存数组，实现零分配碰撞路径 ==========
    private var _clipInX:Array;   // Sutherland-Hodgman 裁剪输入 X
    private var _clipInY:Array;   // Sutherland-Hodgman 裁剪输入 Y
    private var _clipOutX:Array;  // Sutherland-Hodgman 裁剪输出 X
    private var _clipOutY:Array;  // Sutherland-Hodgman 裁剪输出 Y

    // ========== P1 优化：缓存多边形几何数据 ==========
    private var _cachedArea:Number;   // 缓存的多边形面积
    private var _e1x:Number; private var _e1y:Number;  // 边向量 p1->p2
    private var _e2x:Number; private var _e2y:Number;  // 边向量 p2->p3
    private var _e3x:Number; private var _e3y:Number;  // 边向量 p3->p4
    private var _e4x:Number; private var _e4y:Number;  // 边向量 p4->p1
    private var _geometryDirty:Boolean;               // 几何数据是否需要更新
    private var _pt:Object;                           // 坐标转换缓存对象

    /**
     * 更新函数引用，用于多态表达当前使用的更新路径
     */
    public var _update:Function;
    /**
     * 用于 aabb 碰撞器的碰撞结果，缓存避免频繁创建
     */
    public static var result:CollisionResult = CollisionResult.Create(true, new Vector(0,0), 1);

    /**
     * 用于 aabb 碰撞器的碰撞交互介质，缓存避免频繁创建
     */
    public static var AABB:AABB = new AABB(null);

    /**
     * 构造函数
     * @param p1 第一个顶点
     * @param p2 第二个顶点
     * @param p3 第三个顶点
     * @param p4 第四个顶点
     */
    public function PolygonCollider(p1:Vector, p2:Vector, p3:Vector, p4:Vector) {
        super(p1 ? p1 : new Vector(0,0), p2 ? p2 : new Vector(0,0),
              p3 ? p3 : new Vector(0,0), p4 ? p4 : new Vector(0,0));
        // 初始化缓存数组（一次性分配，后续复用）
        initCacheArrays();
    }

    /**
     * 空构造函数，创建四个(0,0)点。
     */
    public function PolygonCollider_empty() {
        super(new Vector(0, 0), new Vector(0, 0), new Vector(0, 0), new Vector(0, 0));
        initCacheArrays();
    }

    /**
     * 初始化缓存数组，避免在碰撞检测时频繁分配内存
     */
    private function initCacheArrays():Void {
        // Sutherland-Hodgman 裁剪用缓存数组
        _clipInX = new Array(MAX_POINTS);
        _clipInY = new Array(MAX_POINTS);
        _clipOutX = new Array(MAX_POINTS);
        _clipOutY = new Array(MAX_POINTS);

        // 坐标转换缓存对象
        _pt = {x: 0, y: 0};

        // 标记几何数据需要更新
        _geometryDirty = true;
    }

    /**
     * 获取当前碰撞器的 AABB 信息。
     */
    public function getAABB(zOffset:Number):AABB {
        var aabb = PolygonCollider.AABB;

        // 本地化点坐标
        var p1x:Number = p1.x, p1y:Number = p1.y;
        var p2x:Number = p2.x, p2y:Number = p2.y;
        var p3x:Number = p3.x, p3y:Number = p3.y;
        var p4x:Number = p4.x, p4y:Number = p4.y;

        // --- Left-Right
        if (p1x < p2x) {
            if (p1x < p3x) {
                if (p1x < p4x) {
                    aabb.left = p1x;
                    if (p2x > p3x) {
                        if (p2x > p4x) aabb.right = p2x; else aabb.right = p4x;
                    } else {
                        if (p3x > p4x) aabb.right = p3x; else aabb.right = p4x;
                    }
                } else {
                    aabb.left = p4x;
                    if (p2x > p3x) {
                        if (p2x > p1x) aabb.right = p2x; else aabb.right = p1x;
                    } else {
                        if (p3x > p1x) aabb.right = p3x; else aabb.right = p1x;
                    }
                }
            } else {
                aabb.left = p3x;
                if (p1x > p2x) {
                    if (p1x > p4x) aabb.right = p1x; else aabb.right = p4x;
                } else {
                    if (p2x > p4x) aabb.right = p2x; else aabb.right = p4x;
                }
            }
        } else {
            if (p2x < p3x) {
                if (p2x < p4x) {
                    aabb.left = p2x;
                    if (p1x > p3x) {
                        if (p1x > p4x) aabb.right = p1x; else aabb.right = p4x;
                    } else {
                        if (p3x > p4x) aabb.right = p3x; else aabb.right = p4x;
                    }
                } else {
                    aabb.left = p4x;
                    if (p1x > p3x) {
                        if (p1x > p2x) aabb.right = p1x; else aabb.right = p2x;
                    } else {
                        if (p3x > p2x) aabb.right = p3x; else aabb.right = p2x;
                    }
                }
            } else {
                aabb.left = p3x;
                if (p2x > p1x) {
                    if (p2x > p4x) aabb.right = p2x; else aabb.right = p4x;
                } else {
                    if (p1x > p4x) aabb.right = p1x; else aabb.right = p4x;
                }
            }
        }

        // --- Top-Bottom (adding zOffset)
        if (p1y < p2y) {
            if (p1y < p3y) {
                if (p1y < p4y) {
                    aabb.top = p1y + zOffset;
                    if (p2y > p3y) {
                        if (p2y > p4y) aabb.bottom = p2y + zOffset; else aabb.bottom = p4y + zOffset;
                    } else {
                        if (p3y > p4y) aabb.bottom = p3y + zOffset; else aabb.bottom = p4y + zOffset;
                    }
                } else {
                    aabb.top = p4y + zOffset;
                    if (p2y > p3y) {
                        if (p2y > p1y) aabb.bottom = p2y + zOffset; else aabb.bottom = p1y + zOffset;
                    } else {
                        if (p3y > p1y) aabb.bottom = p3y + zOffset; else aabb.bottom = p1y + zOffset;
                    }
                }
            } else {
                aabb.top = p3y + zOffset;
                if (p1y > p2y) {
                    if (p1y > p4y) aabb.bottom = p1y + zOffset; else aabb.bottom = p4y + zOffset;
                } else {
                    if (p2y > p4y) aabb.bottom = p2y + zOffset; else aabb.bottom = p4y + zOffset;
                }
            }
        } else {
            if (p2y < p3y) {
                if (p2y < p4y) {
                    aabb.top = p2y + zOffset;
                    if (p1y > p3y) {
                        if (p1y > p4y) aabb.bottom = p1y + zOffset; else aabb.bottom = p4y + zOffset;
                    } else {
                        if (p3y > p4y) aabb.bottom = p3y + zOffset; else aabb.bottom = p4y + zOffset;
                    }
                } else {
                    aabb.top = p4y + zOffset;
                    if (p1y > p3y) {
                        if (p1y > p2y) aabb.bottom = p1y + zOffset; else aabb.bottom = p2y + zOffset;
                    } else {
                        if (p3y > p2y) aabb.bottom = p3y + zOffset; else aabb.bottom = p2y + zOffset;
                    }
                }
            } else {
                aabb.top = p3y + zOffset;
                if (p2y > p1y) {
                    if (p2y > p4y) aabb.bottom = p2y + zOffset; else aabb.bottom = p4y + zOffset;
                } else {
                    if (p1y > p4y) aabb.bottom = p1y + zOffset; else aabb.bottom = p4y + zOffset;
                }
            }
        }
        return aabb;
    }

    /**
     * 检查与另一个碰撞体的碰撞。
     *
     * ========== 优化策略 ==========
     * 1. SAT 快速判定：先用分离轴定理快速判断是否分离，不碰撞时立即返回
     * 2. Sutherland-Hodgman 裁剪：碰撞时用裁剪算法生成有序交集顶点，
     *    彻底消除 atan2 排序和 O(n²) 去重
     * 3. 缓存几何数据：多边形面积和边向量在更新时计算，避免重复计算
     *
     * @param other 另一个碰撞体
     * @param zOffset z轴偏移量
     * @return CollisionResult 碰撞结果
     */
    public function checkCollision(other:ICollider, zOffset:Number):CollisionResult {
        var otherAABB:AABB = other.getAABB(zOffset);

        var left:Number   = otherAABB.left;
        var right:Number  = otherAABB.right;
        var top:Number    = otherAABB.top;
        var bottom:Number = otherAABB.bottom;

        // 本地化多边形顶点坐标
        var p1x:Number = p1.x, p1y:Number = p1.y;
        var p2x:Number = p2.x, p2y:Number = p2.y;
        var p3x:Number = p3.x, p3y:Number = p3.y;
        var p4x:Number = p4.x, p4y:Number = p4.y;

        // ========== 阶段1: SAT 快速判定 ==========
        // 检查 AABB 的两条轴（X 轴和 Y 轴）
        // 多边形在 X 轴上的投影范围
        var polyMinX:Number = p1x;
        var polyMaxX:Number = p1x;
        if (p2x < polyMinX) polyMinX = p2x; else if (p2x > polyMaxX) polyMaxX = p2x;
        if (p3x < polyMinX) polyMinX = p3x; else if (p3x > polyMaxX) polyMaxX = p3x;
        if (p4x < polyMinX) polyMinX = p4x; else if (p4x > polyMaxX) polyMaxX = p4x;

        // X 轴分离检测
        // polyMaxX <= left: 多边形在 AABB 左侧，有序分离（与 AABBCollider 一致）
        // polyMinX >= right: 多边形在 AABB 右侧，普通分离
        if (polyMaxX <= left) return CollisionResult.ORDERFALSE;
        if (polyMinX >= right) return CollisionResult.FALSE;

        // 多边形在 Y 轴上的投影范围
        var polyMinY:Number = p1y;
        var polyMaxY:Number = p1y;
        if (p2y < polyMinY) polyMinY = p2y; else if (p2y > polyMaxY) polyMaxY = p2y;
        if (p3y < polyMinY) polyMinY = p3y; else if (p3y > polyMaxY) polyMaxY = p3y;
        if (p4y < polyMinY) polyMinY = p4y; else if (p4y > polyMaxY) polyMaxY = p4y;

        // Y 轴分离检测
        // polyMaxY <= top: 多边形在 AABB 上方，Y轴有序分离
        // polyMinY >= bottom: 多边形在 AABB 下方，普通分离
        if (polyMaxY <= top) return CollisionResult.YORDERFALSE;
        if (polyMinY >= bottom) return CollisionResult.FALSE;

        // ========== 内联 updateCachedGeometry ==========
        // 使用已本地化的 p1x..p4y，避免重复读取点坐标
        var e1x:Number, e1y:Number, e2x:Number, e2y:Number;
        var e3x:Number, e3y:Number, e4x:Number, e4y:Number;
        if (_geometryDirty) {
            // 计算边向量并缓存
            e1x = p2x - p1x; e1y = p2y - p1y;
            e2x = p3x - p2x; e2y = p3y - p2y;
            e3x = p4x - p3x; e3y = p4y - p3y;
            e4x = p1x - p4x; e4y = p1y - p4y;
            _e1x = e1x; _e1y = e1y;
            _e2x = e2x; _e2y = e2y;
            _e3x = e3x; _e3y = e3y;
            _e4x = e4x; _e4y = e4y;
            // 计算面积（Shoelace 公式）
            var area:Number = (p1x * p2y - p2x * p1y)
                            + (p2x * p3y - p3x * p2y)
                            + (p3x * p4y - p4x * p3y)
                            + (p4x * p1y - p1x * p4y);
            _cachedArea = (area < 0) ? -area : area;
            _geometryDirty = false;
        } else {
            // 直接从缓存加载
            e1x = _e1x; e1y = _e1y;
            e2x = _e2x; e2y = _e2y;
            e3x = _e3x; e3y = _e3y;
            e4x = _e4x; e4y = _e4y;
        }

        // 检查多边形的 4 条边法线方向
        // 边1法线: (e1y, -e1x)，投影 AABB 4 个角点到此法线
        var proj:Number, minBox:Number, maxBox:Number, minPoly:Number, maxPoly:Number;

        // 边1: p1->p2, 法线 (e1y, -e1x)
        // 多边形顶点投影（相对于 p1）
        proj = 0; // p1 投影 = 0
        minPoly = 0; maxPoly = 0;
        proj = e1y * (p2x - p1x) - e1x * (p2y - p1y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e1y * (p3x - p1x) - e1x * (p3y - p1y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e1y * (p4x - p1x) - e1x * (p4y - p1y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;

        // AABB 4 个角点投影
        proj = e1y * (left - p1x) - e1x * (top - p1y);
        minBox = proj; maxBox = proj;
        proj = e1y * (right - p1x) - e1x * (top - p1y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e1y * (left - p1x) - e1x * (bottom - p1y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e1y * (right - p1x) - e1x * (bottom - p1y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;

        if (maxBox <= minPoly || minBox >= maxPoly) return CollisionResult.FALSE;

        // 边2: p2->p3
        minPoly = 0; maxPoly = 0;
        proj = e2y * (p1x - p2x) - e2x * (p1y - p2y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e2y * (p3x - p2x) - e2x * (p3y - p2y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e2y * (p4x - p2x) - e2x * (p4y - p2y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;

        proj = e2y * (left - p2x) - e2x * (top - p2y);
        minBox = proj; maxBox = proj;
        proj = e2y * (right - p2x) - e2x * (top - p2y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e2y * (left - p2x) - e2x * (bottom - p2y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e2y * (right - p2x) - e2x * (bottom - p2y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;

        if (maxBox <= minPoly || minBox >= maxPoly) return CollisionResult.FALSE;

        // 边3: p3->p4
        minPoly = 0; maxPoly = 0;
        proj = e3y * (p1x - p3x) - e3x * (p1y - p3y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e3y * (p2x - p3x) - e3x * (p2y - p3y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e3y * (p4x - p3x) - e3x * (p4y - p3y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;

        proj = e3y * (left - p3x) - e3x * (top - p3y);
        minBox = proj; maxBox = proj;
        proj = e3y * (right - p3x) - e3x * (top - p3y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e3y * (left - p3x) - e3x * (bottom - p3y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e3y * (right - p3x) - e3x * (bottom - p3y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;

        if (maxBox <= minPoly || minBox >= maxPoly) return CollisionResult.FALSE;

        // 边4: p4->p1
        minPoly = 0; maxPoly = 0;
        proj = e4y * (p1x - p4x) - e4x * (p1y - p4y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e4y * (p2x - p4x) - e4x * (p2y - p4y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;
        proj = e4y * (p3x - p4x) - e4x * (p3y - p4y);
        if (proj < minPoly) minPoly = proj; else if (proj > maxPoly) maxPoly = proj;

        proj = e4y * (left - p4x) - e4x * (top - p4y);
        minBox = proj; maxBox = proj;
        proj = e4y * (right - p4x) - e4x * (top - p4y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e4y * (left - p4x) - e4x * (bottom - p4y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;
        proj = e4y * (right - p4x) - e4x * (bottom - p4y);
        if (proj < minBox) minBox = proj; else if (proj > maxBox) maxBox = proj;

        if (maxBox <= minPoly || minBox >= maxPoly) return CollisionResult.FALSE;

        // ========== 阶段2: Containment 快路径 ==========
        // 快路径1: 多边形 AABB ⊆ otherAABB => ratio = 1
        if (polyMinX >= left && polyMaxX <= right && polyMinY >= top && polyMaxY <= bottom) {
            var collRes:CollisionResult = PolygonCollider.result;
            collRes.overlapCenter.x = (p1x + p2x + p3x + p4x) * 0.25;
            collRes.overlapCenter.y = (p1y + p2y + p3y + p4y) * 0.25;
            collRes.overlapRatio = 1;
            return collRes;
        }

        // 快路径2: AABB 四角全在多边形内 => ratio = area(AABB) / polyArea
        // 前置范围判断：AABB 要被多边形包含，多边形 AABB 必须包含 otherAABB
        // 若不满足，直接跳过 16 次叉积判定
        if (polyMinX <= left && polyMaxX >= right && polyMinY <= top && polyMaxY >= bottom) {
            // 使用叉积检测：对于凸多边形，点在内部当且仅当它在所有边的同一侧
            var crossSum:Number;
            var allCornersInside:Boolean = true;

            // 检查左上角 (left, top)
            crossSum = e1x * (top - p1y) - e1y * (left - p1x);
            var sign1:Number = (crossSum > 0) ? 1 : ((crossSum < 0) ? -1 : 0);
            crossSum = e2x * (top - p2y) - e2y * (left - p2x);
            if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            if (allCornersInside) {
                crossSum = e3x * (top - p3y) - e3y * (left - p3x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e4x * (top - p4y) - e4y * (left - p4x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }

            // 检查右上角 (right, top)
            if (allCornersInside) {
                crossSum = e1x * (top - p1y) - e1y * (right - p1x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e2x * (top - p2y) - e2y * (right - p2x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e3x * (top - p3y) - e3y * (right - p3x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e4x * (top - p4y) - e4y * (right - p4x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }

            // 检查左下角 (left, bottom)
            if (allCornersInside) {
                crossSum = e1x * (bottom - p1y) - e1y * (left - p1x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e2x * (bottom - p2y) - e2y * (left - p2x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e3x * (bottom - p3y) - e3y * (left - p3x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e4x * (bottom - p4y) - e4y * (left - p4x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }

            // 检查右下角 (right, bottom)
            if (allCornersInside) {
                crossSum = e1x * (bottom - p1y) - e1y * (right - p1x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e2x * (bottom - p2y) - e2y * (right - p2x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e3x * (bottom - p3y) - e3y * (right - p3x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }
            if (allCornersInside) {
                crossSum = e4x * (bottom - p4y) - e4y * (right - p4x);
                if ((crossSum > 0 ? 1 : (crossSum < 0 ? -1 : 0)) != sign1) allCornersInside = false;
            }

            if (allCornersInside) {
                // AABB 完全在多边形内部
                // AABB 面积 = (right - left) * (bottom - top) * 2（不除以2，与 _cachedArea 一致）
                var aabbArea:Number = (right - left) * (bottom - top) * 2;
                collRes = PolygonCollider.result;
                collRes.overlapCenter.x = (left + right) * 0.5;
                collRes.overlapCenter.y = (top + bottom) * 0.5;
                collRes.overlapRatio = aabbArea / _cachedArea;
                return collRes;
            }
        }

        // ========== 阶段3: Sutherland-Hodgman 裁剪（完全内联） ==========
        var inX:Array = _clipInX;
        var inY:Array = _clipInY;
        var outX:Array = _clipOutX;
        var outY:Array = _clipOutY;
        var tmpArr:Array;

        inX[0] = p1x; inY[0] = p1y;
        inX[1] = p2x; inY[1] = p2y;
        inX[2] = p3x; inY[2] = p3y;
        inX[3] = p4x; inY[3] = p4y;
        var inCount:Number = 4;
        var outCount:Number;

        // 统一声明裁剪用局部变量（4个pass复用）
        var i:Number;
        var sx:Number, sy:Number, ex:Number, ey:Number;
        var t:Number;

        // -------- Pass 1: clipXMin (x >= left) --------
        // 跳过条件：若 polyMinX >= left，所有顶点都在内侧，无需裁剪
        if (polyMinX >= left) {
            // 无裁剪，inX/inY 保持不变，inCount=4
        } else {
            // 展开循环（inCount=4 固定）
            outCount = 0;
            // 边 p4->p1 (j=3, i=0)
            sx = p4x; sy = p4y; ex = p1x; ey = p1y;
            if (sx >= left) {
                if (ex >= left) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                else { t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++; }
            } else if (ex >= left) {
                t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++;
                outX[outCount] = ex; outY[outCount] = ey; outCount++;
            }
            // 边 p1->p2 (j=0, i=1)
            sx = p1x; sy = p1y; ex = p2x; ey = p2y;
            if (sx >= left) {
                if (ex >= left) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                else { t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++; }
            } else if (ex >= left) {
                t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++;
                outX[outCount] = ex; outY[outCount] = ey; outCount++;
            }
            // 边 p2->p3 (j=1, i=2)
            sx = p2x; sy = p2y; ex = p3x; ey = p3y;
            if (sx >= left) {
                if (ex >= left) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                else { t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++; }
            } else if (ex >= left) {
                t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++;
                outX[outCount] = ex; outY[outCount] = ey; outCount++;
            }
            // 边 p3->p4 (j=2, i=3)
            sx = p3x; sy = p3y; ex = p4x; ey = p4y;
            if (sx >= left) {
                if (ex >= left) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                else { t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++; }
            } else if (ex >= left) {
                t = (left - sx) / (ex - sx); outX[outCount] = left; outY[outCount] = sy + t * (ey - sy); outCount++;
                outX[outCount] = ex; outY[outCount] = ey; outCount++;
            }
            if (outCount < 3) return CollisionResult.FALSE;
            // buffer swap
            inCount = outCount;
            tmpArr = inX; inX = outX; outX = tmpArr;
            tmpArr = inY; inY = outY; outY = tmpArr;
        }

        // -------- Pass 2: clipXMax (x <= right) --------
        // 跳过条件：若 polyMaxX <= right，所有顶点都在内侧，无需裁剪
        if (polyMaxX <= right) {
            // 无裁剪
        } else {
            outCount = 0;
            for (i = 0; i < inCount; i++) {
                sx = inX[(i + inCount - 1) % inCount]; sy = inY[(i + inCount - 1) % inCount];
                ex = inX[i]; ey = inY[i];
                if (sx <= right) {
                    if (ex <= right) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                    else { t = (right - sx) / (ex - sx); outX[outCount] = right; outY[outCount] = sy + t * (ey - sy); outCount++; }
                } else if (ex <= right) {
                    t = (right - sx) / (ex - sx); outX[outCount] = right; outY[outCount] = sy + t * (ey - sy); outCount++;
                    outX[outCount] = ex; outY[outCount] = ey; outCount++;
                }
            }
            if (outCount < 3) return CollisionResult.FALSE;
            inCount = outCount;
            tmpArr = inX; inX = outX; outX = tmpArr;
            tmpArr = inY; inY = outY; outY = tmpArr;
        }

        // -------- Pass 3: clipYMin (y >= top) --------
        // 跳过条件：若 polyMinY >= top，所有顶点都在内侧，无需裁剪
        if (polyMinY >= top) {
            // 无裁剪
        } else {
            outCount = 0;
            for (i = 0; i < inCount; i++) {
                sx = inX[(i + inCount - 1) % inCount]; sy = inY[(i + inCount - 1) % inCount];
                ex = inX[i]; ey = inY[i];
                if (sy >= top) {
                    if (ey >= top) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                    else { t = (top - sy) / (ey - sy); outX[outCount] = sx + t * (ex - sx); outY[outCount] = top; outCount++; }
                } else if (ey >= top) {
                    t = (top - sy) / (ey - sy); outX[outCount] = sx + t * (ex - sx); outY[outCount] = top; outCount++;
                    outX[outCount] = ex; outY[outCount] = ey; outCount++;
                }
            }
            if (outCount < 3) return CollisionResult.FALSE;
            inCount = outCount;
            tmpArr = inX; inX = outX; outX = tmpArr;
            tmpArr = inY; inY = outY; outY = tmpArr;
        }

        // -------- Pass 4: clipYMax (y <= bottom) --------
        // 跳过条件：若 polyMaxY <= bottom，所有顶点都在内侧，无需裁剪
        if (polyMaxY <= bottom) {
            // 无裁剪，直接使用当前 inX/inY
        } else {
            outCount = 0;
            for (i = 0; i < inCount; i++) {
                sx = inX[(i + inCount - 1) % inCount]; sy = inY[(i + inCount - 1) % inCount];
                ex = inX[i]; ey = inY[i];
                if (sy <= bottom) {
                    if (ey <= bottom) { outX[outCount] = ex; outY[outCount] = ey; outCount++; }
                    else { t = (bottom - sy) / (ey - sy); outX[outCount] = sx + t * (ex - sx); outY[outCount] = bottom; outCount++; }
                } else if (ey <= bottom) {
                    t = (bottom - sy) / (ey - sy); outX[outCount] = sx + t * (ex - sx); outY[outCount] = bottom; outCount++;
                    outX[outCount] = ex; outY[outCount] = ey; outCount++;
                }
            }
            if (outCount < 3) return CollisionResult.FALSE;
            inCount = outCount;
            tmpArr = inX; inX = outX; outX = tmpArr;
            tmpArr = inY; inY = outY; outY = tmpArr;
        }

        // ========== 阶段4: 计算交集面积和中心 ==========
        var intersectionArea:Number = 0;
        var cx:Number = 0, cy:Number = 0;

        for (i = 0; i < inCount - 1; i++) {
            intersectionArea += (inX[i] * inY[i + 1] - inX[i + 1] * inY[i]);
            cx += inX[i];
            cy += inY[i];
        }
        intersectionArea += (inX[inCount - 1] * inY[0] - inX[0] * inY[inCount - 1]);
        cx += inX[inCount - 1];
        cy += inY[inCount - 1];

        if (intersectionArea < 0) intersectionArea = -intersectionArea;

        // 退化保护：交集面积过小视为不碰撞（避免点/线接触误判）
        if (intersectionArea < 0.0001) return CollisionResult.FALSE;

        cx /= inCount;
        cy /= inCount;

        var ratio:Number = intersectionArea / _cachedArea;

        collRes = PolygonCollider.result;
        collRes.overlapCenter.x = cx;
        collRes.overlapCenter.y = cy;
        collRes.overlapRatio = ratio;

        return collRes;
    }

    // ------------------------------------------------------------------------
    // UPDATE METHODS
    // ------------------------------------------------------------------------
    /**
     * 更新为透明子弹，直接修改 p1, p2, p3, p4 的 x, y 坐标。
     * @param bullet 子弹对象，包含 _x 和 _y 属性
     */
    public function updateFromTransparentBullet(bullet:Object):Void {
        p1.x = bullet._x - 12.5; p1.y = bullet._y - 12.5;
        p2.x = bullet._x + 12.5; p2.y = bullet._y - 12.5;
        p3.x = bullet._x + 12.5; p3.y = bullet._y + 12.5;
        p4.x = bullet._x - 12.5; p4.y = bullet._y + 12.5;
        _geometryDirty = true;
    }

    /**
     * 从子弹和检测区域更新多边形的顶点。
     *
     * ========== 工程约束 ==========
     * 本方法依赖以下外部约定，违反时结果未定义：
     * 1. bullet 是 _root.gameworld 的直接子级
     * 2. detectionArea 是简单矩形碰撞箱（外部提供 或 子弹内置 area）
     *    - 无自身旋转：_rotation = 0
     *    - 无自身缩放：_xscale = _yscale = 100（getRect 返回本地尺寸，不含自身缩放）
     * 3. detectionArea 的世界旋转完全继承自 bullet._rotation
     *
     * ========== 性能优化 ==========
     * - 仅转换中心点（1次坐标转换，原方案需2次）
     * - 利用 bullet._rotation 直接计算旋转后的四个顶点
     * - 预计算 cos/sin 后复用于4个顶点
     *
     * @param bullet 子弹 MovieClip（提供位置和旋转）
     * @param detectionArea 检测区域 MovieClip（提供本地尺寸）
     */
    public function updateFromBullet(bullet:MovieClip, detectionArea:MovieClip):Void {
        var frame:Number = _root.帧计时器.当前帧数;
        if (this._currentFrame == frame) return;
        this._currentFrame = frame;

        // 获取本地坐标系下的矩形尺寸
        var rect:Object = detectionArea.getRect(detectionArea);
        var hw:Number = (rect.xMax - rect.xMin) * 0.5;  // 半宽
        var hh:Number = (rect.yMax - rect.yMin) * 0.5;  // 半高

        // 计算本地中心点并转换到世界坐标（仅1次坐标转换）
        var pt:Object = _pt;
        pt.x = (rect.xMin + rect.xMax) * 0.5;
        pt.y = (rect.yMin + rect.yMax) * 0.5;
        detectionArea.localToGlobal(pt);
        _root.gameworld.globalToLocal(pt);
        var cx:Number = pt.x;
        var cy:Number = pt.y;

        // 获取旋转角度并预计算 cos/sin（弧度转换）
        var rad:Number = bullet._rotation * 0.017453292519943295;  // π/180
        var cosR:Number = Math.cos(rad);
        var sinR:Number = Math.sin(rad);

        // 预计算旋转后的半宽/半高向量分量
        // rotate(hw, 0) = (hw*cos, hw*sin)
        // rotate(0, hh) = (-hh*sin, hh*cos)
        var hwCos:Number = hw * cosR;
        var hwSin:Number = hw * sinR;
        var hhSin:Number = hh * sinR;
        var hhCos:Number = hh * cosR;

        // 计算四个顶点（顺时针：右下、左下、左上、右上）
        // p1 = center + rotate(+hw, +hh) = center + (hw*cos - hh*sin, hw*sin + hh*cos)
        p1.x = cx + hwCos - hhSin;
        p1.y = cy + hwSin + hhCos;

        // p2 = center + rotate(-hw, +hh) = center + (-hw*cos - hh*sin, -hw*sin + hh*cos)
        p2.x = cx - hwCos - hhSin;
        p2.y = cy - hwSin + hhCos;

        // p3 = center + rotate(-hw, -hh) = center + (-hw*cos + hh*sin, -hw*sin - hh*cos)
        p3.x = cx - hwCos + hhSin;
        p3.y = cy - hwSin - hhCos;

        // p4 = center + rotate(+hw, -hh) = center + (hw*cos + hh*sin, hw*sin - hh*cos)
        p4.x = cx + hwCos + hhSin;
        p4.y = cy + hwSin - hhCos;

        _geometryDirty = true;
    }

    /**
     * 基于对象化联弹（无 area 子剪辑）更新多边形顶点。
     *
     * 等价契约：与 updateFromBullet(bullet, bullet.area) 语义一致——
     * MC 路径取 detectionArea 自身坐标系矩形（即 联弹area 固有 25×25，半宽/半高 12.5，
     * 不随实例缩放），中心经 localToGlobal 链转换到 gameworld，再按子弹旋转展开 OBB。
     * 对象路径：固有半宽/半高取组注册表常量（盒固有半宽/盒固有半高），
     * 中心 = 组本地碰撞盒中心经子弹仿射矩阵 → 子弹区域 → gameworld。
     *
     * 热路径实现（P4）：子弹三角函数复用渲染矩阵缓存（group.rcos/rsin/ma..md，
     * 渲染组维护、同帧已先行刷新）；子弹区域→gameworld 复用 AABBCollider 的
     * 帧缓存仿射——每弹每帧零三角函数、零 native 调用。
     *
     * @param bullet 对象化联弹（携带 chainGroup 组引用）
     */
    public function updateFromChainObject(bullet:Object):Void {
        var frame:Number = _root.帧计时器.当前帧数;
        if (this._currentFrame == frame) return;
        this._currentFrame = frame;

        var g:ChainGroup = bullet.chainGroup;   // 类型化引用：组字段拼写编译期校验
        var hw:Number = g.盒固有半宽;
        var hh:Number = g.盒固有半高;
        var cosR:Number = g.rcos;
        var sinR:Number = g.rsin;

        // 本地碰撞盒中心 → 子弹仿射（渲染矩阵缓存）→ 子弹区域 → gameworld（帧缓存仿射）
        var lx:Number = g.盒x + g.盒宽 * 0.5;
        var ly:Number = g.盒y + g.盒高 * 0.5;
        var zx:Number = bullet._x + g.ma * lx + g.mc2 * ly;
        var zy:Number = bullet._y + g.mb * lx + g.md * ly;

        if (AABBCollider.zoneFrame != frame) AABBCollider.refreshChainZoneAffine(frame);
        var cx:Number = AABBCollider.zoneA * zx + AABBCollider.zoneC * zy + AABBCollider.zoneTx;
        var cy:Number = AABBCollider.zoneB * zx + AABBCollider.zoneD * zy + AABBCollider.zoneTy;

        // 预计算旋转后的半宽/半高向量分量（与 updateFromBullet 同式）
        var hwCos:Number = hw * cosR;
        var hwSin:Number = hw * sinR;
        var hhSin:Number = hh * sinR;
        var hhCos:Number = hh * cosR;

        p1.x = cx + hwCos - hhSin;
        p1.y = cy + hwSin + hhCos;

        p2.x = cx - hwCos - hhSin;
        p2.y = cy - hwSin + hhCos;

        p3.x = cx - hwCos + hhSin;
        p3.y = cy - hwSin - hhCos;

        p4.x = cx + hwCos + hhSin;
        p4.y = cy + hwSin - hhCos;

        _geometryDirty = true;
    }

    // #489 平射时若两帧中心盒完全跨过窄靶，只在当前确有可见单元重叠时补一次。
    // 只查已补齐的小组，不把长包围盒变成满额接触，也不重复支付已有首尾两帧。
    public static function bridgeGunGap(g:ChainGroup, b:Object, box:Object, z:Number):Boolean {
        if (g.depthSlope != 0 || g.单元体列表.length > 12 || b._x == g.原始坐标x
                || (b._rotation != 0 && b._rotation != 180) || g.ma != g.rcos || g.md != g.rcos
                || AABBCollider.zoneA != 1 || AABBCollider.zoneD != 1
                || AABBCollider.zoneB != 0 || AABBCollider.zoneC != 0) return false;
        var half:Number = g.盒固有半宽;
        var bx:Number = b._x + AABBCollider.zoneTx;
        var center:Number = bx + g.ma * (g.盒x + g.盒宽 * 0.5);
        if (b.xmov > 0) {
            if (center - half < box.right || center - b.xmov + half > box.left) return false;
        } else {
            if (center + half > box.left || center - b.xmov - half < box.right) return false;
        }
        var by:Number = b._y + AABBCollider.zoneTy;
        var hh:Number = g.盒固有半高;
        var best:Number = 0;
        for (var i:Number = 0; i < g.单元体列表.length; i++) {
            var u:Object = g.单元体列表[i];
            var x:Number = bx + g.ma * u.x;
            var l:Number = Math.max(x - half, box.left);
            var r:Number = Math.min(x + half, box.right);
            if (r <= l) continue;
            var y:Number = by + g.md * u.y;
            var top:Number = Math.max(y - hh, box.top + z);
            var bottom:Number = Math.min(y + hh, box.bottom + z);
            var area:Number = (r - l) * (bottom - top);
            if (area > best) {
                best = area;
                result.overlapCenter.x = (l + r) * 0.5;
                result.overlapCenter.y = (top + bottom) * 0.5;
            }
        }
        if (!(best > 0)) return false;
        result.overlapRatio = best / (4 * half * hh);
        return true;
    }

    /**
     * 从单位区域更新多边形的顶点。
     * @param unit 单位 MovieClip
     */
    public function updateFromUnitArea(unit:MovieClip):Void {
        var frame:Number = _root.帧计时器.当前帧数; // 获取当前帧数
        if (this._currentFrame == frame) // 如果已在当前帧更新，跳过
            return;
        this._currentFrame = frame; // 更新当前帧数

        var unitRect:Object = unit.area.getRect(_root.gameworld); // 获取单位区域的矩形边界

        // 更新多边形顶点
        p1.x = unitRect.xMin; p1.y = unitRect.yMin;
        p2.x = unitRect.xMax; p2.y = unitRect.yMin;
        p3.x = unitRect.xMax; p3.y = unitRect.yMax;
        p4.x = unitRect.xMin; p4.y = unitRect.yMax;
        _geometryDirty = true;
    }

    /**
     * 设置碰撞工厂。
     * @param factory AbstractColliderFactory 对象
     */
    public function setFactory(factory:AbstractColliderFactory):Void {
        this._factory = factory;
    }

    /**
     * 获取碰撞工厂。
     * @return AbstractColliderFactory 对象
     */
    public function getFactory():AbstractColliderFactory {
        return this._factory;
    }
}
