import org.flashNight.neur.Navigation.AStarGrid;

/**
 * 场景导航的低频规划队列。实例本身就是普通对象 scene identity；不靠 MovieClip 引用判实例。
 * 不选择目标、不写移动、不判实际到达。调用方以有效 gameFrame 驱动 pump，等待期间停步。
 * 所有点为现役 collisionLayer 接受的地面 X/Z；path.y 是 Z，不是显示 _y。
 * 碰撞采样是 5px 有界近似；真实移动碰撞仍为权威。ready 仅表示当前版本的规划结果。
 * 无独立计时器、事件订阅、跨场景静态缓存；零请求不建网格。
 */
class org.flashNight.neur.Navigation.SceneNavigation {
    public static var CELL_SIZE:Number = 15;
    public static var SAMPLE_STEP:Number = 5;
    public static var MAX_CELLS:Number = 16384;
    public static var MAX_QUEUE:Number = 64;
    public static var WORK_PER_FRAME:Number = 48;
    public static var MAX_ROUTE_RETRIES:Number = 2;
    public static var MAX_SEGMENT_SAMPLES:Number = 4096;
    private static var _ANCHOR_DX:Array = [0, 1, -1, 0, 0, 1, 1, -1, -1];
    private static var _ANCHOR_DZ:Array = [0, 0, 0, 1, -1, 1, -1, 1, -1];

    public var revision:Number;
    public var xmin:Number;
    public var ymin:Number;
    public var xmax:Number;
    public var ymax:Number;
    public var lastWorkUsed:Number;
    public var lastHitTests:Number;
    public var lastExpanded:Number;
    public var lastGridCells:Number; // 初始化格数 + 采样格数，工作次数而非唯一格数
    public var lastGridSamples:Number;
    public var lastPathNodes:Number;
    public var lastPointAllocations:Number;
    public var lastPathArrays:Number;
    public var peakQueue:Number;
    public var completed:Number;
    public var invalidated:Number;
    public var gridBuilds:Number;
    public var maxWaitFrames:Number;

    private var _world:MovieClip;
    private var _collision:MovieClip;
    private var _collisionIdentity:Object;
    private var _firstFrame:Number;
    private var _budget:Object;
    private var _queue:Array;
    private var _head:Number;
    private var _tail:Number;
    private var _count:Number;
    private var _active:Object;
    private var _frame:Number;
    private var _left:Number;
    private var _phase:Number;
    private var _nav:AStarGrid;
    private var _cols:Number;
    private var _rows:Number;
    private var _gridInitialized:Boolean;
    private var _gridReady:Boolean;
    private var _gridCursor:Number;
    private var _mode:Number;
    private var _leg:Number;
    private var _midX:Number;
    private var _midZ:Number;
    private var _x0:Number;
    private var _z0:Number;
    private var _x1:Number;
    private var _z1:Number;
    private var _sampleCount:Number;
    private var _sampleIndex:Number;
    private var _raw:Array;
    private var _route:Array;
    private var _convertIndex:Number;
    private var _validateIndex:Number;
    private var _doorTail:Number; // 0 未尝试，1 验证对齐路线，2 回退原路线
    private var _retries:Number;
    // 验线失败的临时禁格只在当前搜索内有效，最多两格。只保存原本可走的格心。
    private var _excluded:Array;
    private var _anchorIndex:Number;
    private var _startCell:Number;
    private var _goalCell:Number;
    private var _startBest:Number;
    private var _goalBest:Number;
    private var _startCol:Number;
    private var _startRow:Number;
    private var _goalCol:Number;
    private var _goalRow:Number;

    public static function forWorld(world:MovieClip, layer:MovieClip, version:Number,
                                     minX:Number, minZ:Number, maxX:Number, maxZ:Number):SceneNavigation {
        if (world == null) return null;
        if (layer == null || typeof layer.hitTest != "function") {
            // 碰撞层卸载窗口也必须撤销旧绑定，不能让已 ready 的旧请求继续获得执行权。
            world.__navigationService = null;
            return null;
        }
        var identity:Object = layer.__navigationCollisionIdentity;
        if (identity == null) {
            identity = {};
            layer.__navigationCollisionIdentity = identity;
            _global.ASSetPropFlags(layer, ["__navigationCollisionIdentity"], 1, false);
        }
        var service:SceneNavigation = world.__navigationService;
        if (service == null || service._collisionIdentity !== identity
                || service.xmin !== minX || service.ymin !== minZ
                || service.xmax !== maxX || service.ymax !== maxZ) {
            service = new SceneNavigation(world, layer, version, minX, minZ, maxX, maxZ);
            world.__navigationService = service;
            _global.ASSetPropFlags(world, ["__navigationService"], 1, false);
        }
        service._collision = layer;
        service.syncRevision(version);
        return service;
    }

    public function SceneNavigation(world:MovieClip, layer:MovieClip, version:Number,
                                    minX:Number, minZ:Number, maxX:Number, maxZ:Number) {
        _world = world; _collision = layer; revision = version;
        _collisionIdentity = layer.__navigationCollisionIdentity;
        _budget = world.__navigationBudget;
        if (_budget == null) {
            _budget = {frame:-1, left:0};
            world.__navigationBudget = _budget;
            _global.ASSetPropFlags(world, ["__navigationBudget"], 1, false);
        }
        xmin = minX; ymin = minZ; xmax = maxX; ymax = maxZ;
        _excluded = [];
        _queue = []; _head = _tail = _count = 0; _active = null;
        _frame = _firstFrame = -1; _left = 0; _nav = null;
        _cols = Math.ceil((maxX - minX) / CELL_SIZE);
        _rows = Math.ceil((maxZ - minZ) / CELL_SIZE);
        _gridInitialized = _gridReady = false; _gridCursor = 0;
        lastWorkUsed = lastHitTests = lastExpanded = lastGridCells = lastPathNodes = 0;
        lastPointAllocations = lastPathArrays = lastGridSamples = 0;
        peakQueue = completed = invalidated = gridBuilds = maxWaitFrames = 0;
    }

    /** revision 必须传 CollisionLayerRenderer.revision 的当前值，不能传旧请求自己的值。 */
    public function isCurrent(req:Object, generation:Number, version:Number):Boolean {
        return req != null && _world.__navigationService === this && _collisionIdentity != null
            && _collision.__navigationCollisionIdentity === _collisionIdentity && req.scene === this
            && req.service === this && req.revision === revision && revision === version
            && req.generation === generation && req.owner != null
            && req.owner.__navigationGeneration === generation && req.owner.__navigationRequest === req
            && req.status !== "invalid" && req.status !== "cancelled";
    }

    /** 供现役有效游戏帧入口做惰性调度；没有新 timer 或永久订阅。 */
    public function hasPending():Boolean { return _count > 0 || _active != null; }

    /** 每 owner 至多一个当前请求；重复调用不改变 FIFO 位置，不重启已完成/失败结果。 */
    public function request(owner:Object, generation:Number, sx:Number, sz:Number,
                            gx:Number, gz:Number, speedX:Number, speedZ:Number):Object {
        var old:Object = owner == null ? null : owner.__navigationRequest;
        if (old != null && old.service === this && old.generation === generation
                && old.revision === revision && old.sx === sx && old.sz === sz
                && old.gx === gx && old.gz === gz && old.speedX === speedX && old.speedZ === speedZ
                && old.status !== "cancelled" && old.status !== "invalid") return old;
        if (old != null) old.service.cancel(old);
        var req:Object = {owner:owner, generation:generation, scene:this, service:this,
            revision:revision, sx:sx, sz:sz, gx:gx, gz:gz, speedX:speedX, speedZ:speedZ,
            status:"waiting", reason:"queued", path:null, queuedFrame:_frame, finishedFrame:-1};
        if (owner != null) owner.__navigationRequest = req;
        if (_world.__navigationService !== this || _collisionIdentity == null
                || (generation - generation) != 0 || generation < 0 || owner == null
                || !validPoint(sx, sz) || !validPoint(gx, gz)
                || !(xmax > xmin) || !(ymax > ymin)) {
            req.status = "invalid"; req.reason = "invalid_coordinates"; return req;
        }
        var size:Number = _count + (_active != null ? 1 : 0);
        if (!(size < MAX_QUEUE)) { req.status = "limit"; req.reason = "queue_full"; return req; }
        _queue[_tail] = req; _tail = (_tail + 1) % MAX_QUEUE; _count++;
        if (size + 1 > peakQueue) peakQueue = size + 1;
        return req;
    }

    public function cancel(req:Object):Void {
        if (req == null || req.service !== this) return;
        if (req.owner != null && req.owner.__navigationRequest === req) req.owner.__navigationRequest = null;
        req.status = "cancelled"; req.reason = "owner_cancelled"; req.path = null; req.owner = null;
        if (_active === req) {
            restoreExcluded();
            if (_nav != null) _nav.cancelSearch();
            _active = null; _raw = _route = null;
        }
    }

    /** 失效是 O(1)。队列旧项由有预算的出队清理；连续 dirty 不反复分配大数组。 */
    private function syncRevision(version:Number):Void {
        if (revision === version) return;
        revision = version; _gridReady = false; _gridCursor = 0;
        if (_nav != null) _nav.cancelSearch();
        if (_active != null) finish("invalid", "topology_changed");
    }

    private function beginFrame(frame:Number):Void {
        if (_frame === frame) return;
        if (_firstFrame < 0) _firstFrame = frame;
        _frame = frame;
        if (_budget.frame !== frame) { _budget.frame = frame; _budget.left = WORK_PER_FRAME; }
        _left = _budget.left;
        lastWorkUsed = lastHitTests = lastExpanded = lastGridCells = lastPathNodes = 0;
        lastPointAllocations = lastPathArrays = lastGridSamples = 0;
    }

    /** 可选的短探测准入；调用方只在实际获授权且未暂停的有效游戏帧调用。 */
    public function takeProbeBudget(frame:Number, count:Number):Boolean {
        if ((frame - frame) != 0 || frame < _frame || frame < _budget.frame || !(count > 0) || count > WORK_PER_FRAME
                || count !== (count | 0)
                || _world.__navigationService !== this
                || _collision.__navigationCollisionIdentity !== _collisionIdentity) return false;
        beginFrame(frame);
        if (_left < count) return false;
        spend(count); lastHitTests += count;
        return true;
    }

    /** 同一有效游戏帧的所有消费者共享剩余额度；暂停不推进，不补偿累计欠账。 */
    public function pump(frame:Number, paused:Boolean, version:Number):Void {
        syncRevision(version);
        if (paused || (frame - frame) != 0 || frame < _frame || frame < _budget.frame || _world.__navigationService !== this
                || _collision.__navigationCollisionIdentity !== _collisionIdentity) return;
        beginFrame(frame);
        if (_active != null && !isCurrent(_active, _active.generation, version)) {
            if (_nav != null) _nav.cancelSearch();
            finish("invalid", "owner_changed");
        }
        var req:Object, point:Object;
        var status:Number, used:Number, idx:Number, cx:Number, cy:Number;
        var px:Number, pz:Number, previous:Object, next:Object, waited:Number, distance:Number;
        while (_left > 0) {
            if (_active == null) {
                if (_count === 0) break;
                req = _queue[_head]; _queue[_head] = null;
                _head = (_head + 1) % MAX_QUEUE; _count--;
                spend(1);
                if (req.status !== "waiting") continue;
                if (!isCurrent(req, req.generation, version)) {
                    req.status = "invalid"; req.reason = "stale_queue"; invalidated++; continue;
                }
                _active = req; _phase = 0; _retries = 0; _doorTail = 0;
                if (req.queuedFrame < 0) req.queuedFrame = _firstFrame;
                waited = frame - req.queuedFrame;
                if (waited > maxWaitFrames) maxWaitFrames = waited;
                continue;
            }
            req = _active;
            // phase 0/1: 始末点总是采样，同点/短距离也不会直接放行。
            if (_phase === 0 || _phase === 1) {
                px = _phase === 0 ? req.sx : req.gx;
                pz = _phase === 0 ? req.sz : req.gz;
                spend(1); lastHitTests++;
                if (_collision.hitTest(px, pz, true)) { finish("invalid", "blocked_endpoint"); continue; }
                _phase++;
                if (_phase === 2) {
                    _mode = req.speedX > 0 && req.speedZ > 0
                        && (req.speedX - req.speedX) === 0 && (req.speedZ - req.speedZ) === 0 ? 0 : 1;
                    setupShort();
                }
                continue;
            }
            if (_phase === 2) {
                if (!(_sampleCount < MAX_SEGMENT_SAMPLES + 1)) {
                    spend(1); finish("limit", "segment_samples"); continue;
                }
                px = sampleX(); pz = sampleZ();
                spend(1); lastHitTests++;
                if (_collision.hitTest(px, pz, true)) {
                    _mode++;
                    if (_mode < 3) setupShort();
                    else _phase = 3;
                    continue;
                }
                _sampleIndex++;
                if (_sampleIndex > _sampleCount) {
                    if (_leg === 0) { _leg = 1; setupSegment(_midX, _midZ, req.gx, req.gz); }
                    else {
                        _route = []; lastPathArrays++;
                        // 同时按两轴直走时，短轴自行停步。换到单轴的位置已在门区内，
                        // 就不再要求精确踩中这个速度分界点。两条探测线仍须都通过。
                        // 碰撞后改走的先横后纵、先纵后横保留实际避障拐点。
                        if (_mode !== 0 || !insideDoor(req, _midX, _midZ)) appendPoint(_midX, _midZ);
                        appendPoint(req.gx, req.gz);
                        req.path = _route; finish("ready", "short_path");
                    }
                }
                continue;
            }
            // phase 3: 懒创建 + 逐格初始化，旧图 dirty 时保留已分配数组。
            if (_phase === 3) {
                if (!(_cols > 0) || !(_rows > 0) || !(_cols * _rows < MAX_CELLS + 1)) {
                    spend(1); finish("limit", "grid_size"); continue;
                }
                if (_gridReady) { _phase = 5; spend(1); continue; }
                if (_nav == null) {
                    _nav = new AStarGrid(1, 1, false, false);
                    _nav.setHeuristic(0); _nav.beginResize(_cols, _rows);
                    spend(1); continue;
                }
                if (!_gridInitialized) {
                    status = _nav.resizeStep(_left); used = _nav.getLastMaintenance();
                    spend(used); lastGridCells += used;
                    if (status === 1) _gridInitialized = true;
                } else _phase = 4;
                continue;
            }
            // phase 4: 网格按格心采样，不偷偷把建图挪到预算外。
            if (_phase === 4) {
                idx = _gridCursor; cx = idx % _cols; cy = (idx - cx) / _cols;
                px = cellX(cx); pz = cellZ(cy);
                _nav.setWalkable(cx, cy, !_collision.hitTest(px, pz, true));
                spend(1); lastHitTests++; lastGridCells++; lastGridSamples++; _gridCursor++;
                if (_gridCursor === _cols * _rows) {
                    _gridReady = true; gridBuilds++; _phase = 5;
                }
                continue;
            }
            // phase 5/6: dirty 清理与初始化也受预算限制；单实例仅一份活跃搜索。
            if (_phase === 5) {
                status = _nav.prepareSearchStep(_left); used = _nav.getLastMaintenance();
                spend(used);
                if (status === 1) {
                    _phase = 6; _anchorIndex = 0; _startCell = _goalCell = -1;
                    _startBest = _goalBest = 1.0e300;
                    _startCol = toCell(req.sx, xmin, _cols); _startRow = toCell(req.sz, ymin, _rows);
                    _goalCol = toCell(req.gx, xmin, _cols); _goalRow = toCell(req.gz, ymin, _rows);
                    if (used === 0) spend(1);
                }
                else if (status < 0) { spend(1); finish("invalid", "search_state"); }
                continue;
            }
            // 实际点合法但所在格心受阻时，选择邻近清空锚点；每次只检查一格。
            // 首末连接仍在 phase 10 验证，不能把邻近格可走当成连接成功。
            if (_phase === 6) {
                idx = _anchorIndex % 9;
                cx = (_anchorIndex < 9 ? _startCol : _goalCol) + _ANCHOR_DX[idx];
                cy = (_anchorIndex < 9 ? _startRow : _goalRow) + _ANCHOR_DZ[idx];
                if (_nav.isWalkable(cx, cy)) {
                    px = cellX(cx) - (_anchorIndex < 9 ? req.sx : req.gx);
                    pz = cellZ(cy) - (_anchorIndex < 9 ? req.sz : req.gz);
                    distance = px * px + pz * pz;
                    if (_anchorIndex < 9) {
                        if (distance < _startBest) { _startBest = distance; _startCell = cy * _cols + cx; }
                    } else if (distance < _goalBest) { _goalBest = distance; _goalCell = cy * _cols + cx; }
                }
                spend(1); _anchorIndex++;
                if (_anchorIndex === 18) {
                    if (_startCell < 0 || _goalCell < 0) finish("no_path", "grid_anchor_blocked");
                    else _phase = 11;
                }
                continue;
            }
            if (_phase === 11) {
                cx = _startCell % _cols; cy = _goalCell % _cols;
                status = _nav.findInitBudgeted(cx, (_startCell - cx) / _cols,
                    cy, (_goalCell - cy) / _cols);
                spend(1);
                if (status === -2) { finish("invalid", "search_not_prepared"); continue; }
                if (status < 0) { finish("no_path", "grid_endpoint_blocked"); continue; }
                if (status === 1) { lastPointAllocations++; lastPathArrays++; }
                _phase = status === 1 ? 8 : 7;
                continue;
            }
            if (_phase === 7) {
                idx = _nav.getLastExpanded();
                status = _nav.findStep(_left); used = _nav.getLastMaintenance();
                spend(used); lastExpanded += _nav.getLastExpanded() - idx;
                if (status < 0) { if (used === 0) spend(1); finish("no_path", "grid_exhausted"); }
                else if (status === 1) { _phase = 8; lastPathArrays++; }
                continue;
            }
            if (_phase === 8) {
                status = _nav.buildResultStep(_left); used = _nav.getLastMaintenance();
                spend(used); lastPathNodes += used; lastPointAllocations += _nav.getLastBuiltPoints();
                if (status < 0) { if (used === 0) spend(1); finish("invalid", "parent_chain"); }
                else if (status === 1) {
                    _raw = _nav.getResult(); _route = []; _convertIndex = 0; lastPathArrays++;
                    _phase = 9; if (used === 0) spend(1);
                }
                continue;
            }
            // phase 9: 格路径仅保留转角；首末连接保留明确的轴向折点。
            if (_phase === 9) {
                idx = _convertIndex; point = _raw[idx];
                px = cellX(point.x); pz = cellZ(point.y);
                if (idx === 0) { appendPoint(px, req.sz); appendPoint(px, pz); }
                else if (idx === _raw.length - 1) appendPoint(px, pz);
                else {
                    previous = _raw[idx - 1]; next = _raw[idx + 1];
                    if (point.x - previous.x !== next.x - point.x
                            || point.y - previous.y !== next.y - point.y) appendPoint(px, pz);
                }
                spend(1); lastPathNodes++; _convertIndex++;
                if (_convertIndex === _raw.length) {
                    // 末段优先对准门轴，避免贴着格心线擦墙再横挪几像素。
                    // 仍逐段验线。若这条线被挡，先恢复原格路径，不将可走格误判成堵塞。
                    if (_doorTail === 0 && alignDoor(req)) _doorTail = 1;
                    else appendPoint(req.gx, pz);
                    appendPoint(req.gx, req.gz);
                    _validateIndex = 0; setupSegment(req.sx, req.sz, _route[0].x, _route[0].y);
                    _phase = 10;
                }
                continue;
            }
            // phase 10: 格心成功不等于线段可执行；拒绝穿采样点的薄墙并最多改道两次。
            if (_phase === 10) {
                if (!(_sampleCount < MAX_SEGMENT_SAMPLES + 1)) {
                    spend(1); finish("limit", "segment_samples"); continue;
                }
                px = sampleX(); pz = sampleZ();
                spend(1); lastHitTests++;
                if (_collision.hitTest(px, pz, true)) {
                    if (_doorTail === 1) {
                        _route = []; _convertIndex = 0; lastPathArrays++;
                        _phase = 9; _doorTail = 2;
                        continue;
                    }
                    if (!(_retries < MAX_ROUTE_RETRIES)) { finish("limit", "route_validation"); continue; }
                    cx = toCell(px, xmin, _cols); cy = toCell(pz, ymin, _rows);
                    if (_nav.isWalkable(cx, cy)) {
                        _excluded[_excluded.length] = cy * _cols + cx;
                        _nav.setWalkable(cx, cy, false);
                    }
                    _nav.cancelSearch(); _retries++; _raw = _route = null; _phase = 5;
                    continue;
                }
                _sampleIndex++;
                if (_sampleIndex > _sampleCount) {
                    previous = _route[_validateIndex]; _validateIndex++;
                    if (_validateIndex === _route.length) { req.path = _route; finish("ready", "grid_path"); }
                    else setupSegment(previous.x, previous.y, _route[_validateIndex].x, _route[_validateIndex].y);
                }
            }
        }
    }

    private function validPoint(x:Number, z:Number):Boolean {
        return (x - x) === 0 && (z - z) === 0
            && (xmin - xmin) === 0 && (xmax - xmax) === 0
            && (ymin - ymin) === 0 && (ymax - ymax) === 0
            && !(x < xmin) && !(x > xmax)
            && !(z < ymin) && !(z > ymax);
    }

    private function spend(count:Number):Void {
        _left -= count; _budget.left = _left; lastWorkUsed += count;
    }

    private function restoreExcluded():Void {
        while (_excluded.length > 0) {
            var cell:Number = Number(_excluded.pop());
            var col:Number = cell % _cols;
            _nav.setWalkable(col, (cell - col) / _cols, true);
        }
    }

    private function finish(status:String, reason:String):Void {
        if (_excluded.length > 0) restoreExcluded();
        var req:Object = _active;
        req.status = status; req.reason = reason; req.finishedFrame = _frame;
        if (status === "invalid") invalidated++;
        else if (status === "ready") completed++;
        if (status !== "ready") req.path = null;
        _active = null; _raw = _route = null;
    }

    // 只合并门内的末端微调。没有退场区的漫游、边界外另选落脚点的门仍使用原路径。
    private static function insideDoor(req:Object, x:Number, z:Number):Boolean {
        if (!(req.arrivalX > 0 && req.arrivalZ > 0)) return false;
        var door:MovieClip = req.owner.target;
        if (door == null || door._x !== req.gx) return false;
        var doorZ:Number = isNaN(door.Z轴坐标) ? door._y : door.Z轴坐标;
        return doorZ === req.gz && Math.abs(x - req.gx) < req.arrivalX && Math.abs(z - req.gz) < req.arrivalZ;
    }

    private function alignDoor(req:Object):Boolean {
        var n:Number = _route.length;
        if (n < 3) return false;
        var end:Object = _route[n - 1];
        if (!insideDoor(req, end.x, end.y)) return false;
        var turn:Object = _route[n - 2];
        var prev:Object = _route[n - 3];
        // 仅移动最后一个直角，最多半格。不改首段、邻格绕障锚点或前面的折线。
        if (end.x === turn.x && turn.y === prev.y && Math.abs(end.x - req.gx) <= CELL_SIZE * 0.5) {
            turn.x = req.gx;
        } else if (end.y === turn.y && turn.x === prev.x && Math.abs(end.y - req.gz) <= CELL_SIZE * 0.5) {
            turn.y = req.gz;
        } else return false;
        _route.length = n - 1;
        return true;
    }

    private function setupShort():Void {
        var req:Object = _active;
        var dx:Number = req.gx - req.sx, dz:Number = req.gz - req.sz;
        if (_mode === 0) {
            var tx:Number = (dx < 0 ? -dx : dx) / req.speedX;
            var tz:Number = (dz < 0 ? -dz : dz) / req.speedZ;
            var ticks:Number = tx < tz ? tx : tz;
            _midX = req.sx + (dx < 0 ? -req.speedX : req.speedX) * ticks;
            _midZ = req.sz + (dz < 0 ? -req.speedZ : req.speedZ) * ticks;
            if (tx < tz) _midX = req.gx; else _midZ = req.gz;
        } else {
            _midX = _mode === 1 ? req.gx : req.sx;
            _midZ = _mode === 1 ? req.sz : req.gz;
        }
        _leg = 0; setupSegment(req.sx, req.sz, _midX, _midZ);
    }

    private function setupSegment(ax:Number, az:Number, bx:Number, bz:Number):Void {
        _x0 = ax; _z0 = az; _x1 = bx; _z1 = bz;
        var dx:Number = bx - ax, dz:Number = bz - az;
        _sampleCount = Math.ceil(Math.sqrt(dx * dx + dz * dz) / SAMPLE_STEP);
        _sampleIndex = 0;
    }

    private function sampleX():Number {
        return _sampleIndex === _sampleCount ? _x1 : _x0 + (_x1 - _x0) * _sampleIndex / _sampleCount;
    }
    private function sampleZ():Number {
        return _sampleIndex === _sampleCount ? _z1 : _z0 + (_z1 - _z0) * _sampleIndex / _sampleCount;
    }
    private function cellX(col:Number):Number {
        var value:Number = xmin + (col + 0.5) * CELL_SIZE;
        return value > xmax ? xmax : value;
    }
    private function cellZ(row:Number):Number {
        var value:Number = ymin + (row + 0.5) * CELL_SIZE;
        return value > ymax ? ymax : value;
    }
    private function toCell(value:Number, origin:Number, size:Number):Number {
        var cell:Number = Math.floor((value - origin) / CELL_SIZE);
        return cell < 0 ? 0 : (cell < size ? cell : size - 1);
    }
    private function appendPoint(x:Number, z:Number):Void {
        var previous:Object = _route[_route.length - 1];
        if (previous == null || previous.x !== x || previous.y !== z) {
            _route[_route.length] = {x:x, y:z}; lastPointAllocations++;
        }
    }
}
