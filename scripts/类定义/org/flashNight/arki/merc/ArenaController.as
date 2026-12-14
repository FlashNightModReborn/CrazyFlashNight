import org.flashNight.arki.merc.*;
import org.flashNight.arki.scene.StageManager;
import org.flashNight.arki.scene.SceneCollisionManager;
import org.flashNight.arki.item.PlayerAssetTransaction;

/*
 * 决斗场+佣兵库请求链。
 *
 * Step 5 改动：
 *   - 干掉 _root.佣兵请求成功/失败/中回调 三个全局槽位 + 历史 typo
 *     `if (成功回调 != undefined) 失败回调 = ...`。改成 callback 风格。
 *   - 合并 pickRandom 的 selection 逻辑为 selectByExpression。
 *   - 共享的"扣押金 + 跳转决斗场关卡"块抽成 enterArenaCommon。
 *   - 库存查询走 MercLibrary.hasEnoughFor / requireExpression / loadMoreByExpression。
 *   - 删除 enterFallback 死路径：mercs_list 现规模 (202 条) + 同伴数据上限 (5)
 *     使 hasEnoughFor 数学上不可能返回 false。原 25 条 lvl 1-25 fallback
 *     数据 (_root.佣兵不足时出阵人员) 同步删除。
 *
 * 注意未改：重用计数 _root.竞技场佣兵重用基数 单调递增机制——意图存疑（可能是 bug，
 * 也可能是"渐进降低补充频率"的设计），保留原行为。
 */
class org.flashNight.arki.merc.ArenaController {
    private static var _pendingStageStartToken:String = "";
    private static var FORMATION_MAX_UNITS:Number = 12;
    private static var FORMATION_STAGE_NX_MIN:Number = 0.18;
    private static var FORMATION_STAGE_NX_MAX:Number = 0.82;
    private static var FORMATION_STAGE_NY_MIN:Number = 0.56;
    private static var FORMATION_STAGE_NY_MAX:Number = 0.89;
    private static var FORMATION_RIGHT_XMIN:Number = 860;
    private static var FORMATION_RIGHT_XMAX:Number = 1220;
    private static var FORMATION_LEFT_XMIN:Number = 500;
    private static var FORMATION_LEFT_XMAX:Number = 860;
    private static var FORMATION_YMIN:Number = 315;
    private static var FORMATION_YMAX:Number = 555;
    private static var FORMATION_DEFAULT_WORLD_XMIN:Number = 230;
    private static var FORMATION_DEFAULT_WORLD_XMAX:Number = 1560;
    private static var FORMATION_DEFAULT_WORLD_YMIN:Number = 242;
    private static var FORMATION_DEFAULT_WORLD_YMAX:Number = 620;
    private static var FORMATION_WORLD_MARGIN_X:Number = 64;
    private static var FORMATION_WORLD_MARGIN_Y:Number = 36;
    private static var FORMATION_CLEARANCE_X:Number = 40;
    private static var FORMATION_CLEARANCE_Y:Number = 20;
    private static var FORMATION_PLAYER_X:Number = 460;
    private static var FORMATION_PLAYER_Y:Number = 435;

    public static function enter(lineup:Array):Void {
        if (lineup != undefined) {
            enterArenaCommon();
        }
    }

    public static function close():Void {
        _root.发布请求 = false;
        _root.决斗场进入中 = false;
        cancelPendingStageStart();
        StageManager.instance.clear();
    }

    /** 只撤销本 ArenaController 尚未被首个 initStage 消费的 exact reservation。 */
    public static function cancelPendingStageStart(expectedToken:String):Boolean {
        if (_pendingStageStartToken == "") return false;
        if (expectedToken != undefined && expectedToken != ""
                && _pendingStageStartToken !== expectedToken) return false;
        var token:String = _pendingStageStartToken;
        _pendingStageStartToken = "";
        if (StageManager.instance != null
                && StageManager.instance.abortPreparedStage(token)) return true;
        return org.flashNight.arki.scene.StageRunSession.cancelStageStart(token);
    }

    public static function pickRandom(expr:String):Void {
        var lineup:Array = selectByExpression(expr, _root.可雇佣兵);
        if (_root.决斗场进入中 == true) {
            enter(lineup);
            _root.决斗场进入中 = false;
        }
    }

    /**
     * 仅抽阵容，写 _root.出阵人员，**不**碰 reuse 计数 / pool 刷新 / 转场。
     * Web 预览路径用：抽完取走 _root.出阵人员 序列化给用户看，可以无限重抽。
     * 返回 true = 成功（库存够），false = 库存不足。
     */
    public static function rollPreview(expr:String):Boolean {
        if (!MercLibrary.hasEnoughFor(expr)) return false;
        selectByExpression(expr, _root.可雇佣兵);
        return true;
    }

    /**
     * 提交当前 _root.出阵人员（即上一次 rollPreview 写下的阵容）到进场链。
     * 含 reuse 计数 / pool 刷新 / 扣押金 / 跳转 wuxianguotu_1，等价于 requestOpponent 的后半段。
     * 调用前必须先 rollPreview 成功；空阵容直接 no-op。
     */
    public static function commitArena():Boolean {
        if (_root.出阵人员 == undefined || _root.出阵人员.length == 0
                || !canEnterArenaTransition()) return false;
        _root.角斗场对手类型 = "merc"; // 守 enterArenaCommon 分叉，防上一场 roster 残留
        _root.角斗场roster状态 = undefined;
        _root.角斗场对手禁收益 = false;
        if (_root.当前佣兵重用数 <= _root.竞技场佣兵重用基数) {
            _root.当前佣兵重用数++;
        } else {
            MercLibrary.refreshPool(bumpReuseLimit, undefined);
        }
        return enterArenaCommon();
    }

    /**
     * 提交元战队 / 混编 roster 阵容进场。squad = [{兵种:"兵种N", 等级:L} | {类型:"merc", 佣兵:[...]}, ...]。
     * 调用前须先 prepareArenaStage（载入关卡数据 + 押金/奖金）。不碰佣兵 reuse/pool 计数。
     * 对手经帧脚本 _root.加载角斗场怪物 读 _root.角斗场roster阵容 逐个生成。
     */
    public static function commitRoster(squad:Array):Boolean {
        if (squad == undefined || squad.length == 0
                || !canEnterArenaTransition()) return false;
        _root.角斗场对手类型 = "roster";
        _root.角斗场roster状态 = undefined;
        _root.角斗场roster阵容 = squad;
        return enterArenaCommon();
    }

    /**
     * 提交爬升模式（Phase 3）：势力主题无限爬升 + 奖池押注。
     * pool = [{type:"兵种N", minLevel, maxLevel, weight}, ...]（web 从该势力 roster 下发，AS2 每波采样）。
     * 战斗循环 / 压力板决策 / 奖池经济全在 关卡回调函数（_root.角斗场爬升* 一组函数）里自管。
     * 调用前须先 prepareArenaStage（押金/奖金/场景预载）。reward 作为奖池首波基数。
     */
    public static function commitEscalation(faction:String, pool:Array, baseCount:Number, baseLevelMin:Number, baseLevelMax:Number, deposit:Number, reward:Number, maxWaves:Number):Boolean {
        if (pool == undefined || pool.length == 0
                || !canEnterArenaTransition()) return false;
        _root.角斗场对手类型 = "escalation";
        _root.角斗场roster状态 = undefined;
        _root.角斗场对手禁收益 = false;
        _root.角斗场敌方站位 = undefined;
        _root.角斗场爬升 = {
            active:       true,
            faction:      faction,
            pool:         pool,
            baseCount:    baseCount,
            baseLevelMin: baseLevelMin,
            baseLevelMax: baseLevelMax,
            baseReward:   reward,                       // = 波奖励基准（对标等级×base对手数×500，web 算）
            最大波数:     (maxWaves > 0) ? maxWaves : 10, // 波数上限（小5/大10/联军15），缺省 10
            round:        0,
            pot:          0,
            phase:        "combat",
            pollFrame:    0
        };
        return enterArenaCommon();
    }

    /**
     * 角斗场场景数据预载 + 押金/奖金/难度上下文（merc 与 roster 共用）。
     * 复现「角斗场选择挑战者」帧的 stage 预载（Web 直跳关必须手动做）。
     * onLoaded/onLoadError 透传给 _root.载入关卡数据；返回 false = StageInfoDict 缺 "DEATH MATCH角斗场"（调用方应报错中止）。
     */
    public static function prepareArenaStage(deposit:Number, reward:Number, difficulty:String,
            onLoaded:Function, onLoadError:Function, skipStageRunReservation:Boolean):Boolean {
        var stageInfo:Object = _root.StageInfoDict ? _root.StageInfoDict["DEATH MATCH角斗场"] : undefined;
        if (stageInfo == undefined || stageInfo.url == undefined || String(stageInfo.url) == "") return false;
        if (typeof _root.载入关卡数据 != "function") return false;
        var startToken:String = org.flashNight.arki.scene.StageRunSession.reserveStageStart(
            skipStageRunReservation === true ? "arena_calibration" : "arena",
            "DEATH MATCH角斗场", difficulty);
        if (startToken == "") return false;
        _pendingStageStartToken = startToken;
        var settled:Boolean = false;
        var failOnce:Function = function():Void {
            if (settled) return;
            settled = true;
            if (startToken != "" && _pendingStageStartToken == startToken) {
                cancelPendingStageStart(startToken);
            } else if (startToken != "") {
                if (StageManager.instance != null) {
                    StageManager.instance.abortPreparedStage(startToken);
                }
                org.flashNight.arki.scene.StageRunSession.cancelStageStart(startToken);
            }
            if (typeof onLoadError == "function") onLoadError(startToken);
        };
        try {
            _root.载入关卡数据(String(stageInfo.Type || "无限过图"), String(stageInfo.url),
                function(data:Object):Void {
                    if (settled) return;
                    if (startToken != ""
                            && !org.flashNight.arki.scene.StageRunSession
                                .isStageStartReservationValid(startToken)) {
                        failOnce();
                        return;
                    }
                    try {
                        if (typeof onLoaded == "function") onLoaded(data, startToken);
                    } catch (loadedCallbackError) {
                        trace("[ArenaController] prepared-stage callback failed: "
                            + loadedCallbackError);
                        failOnce();
                        return;
                    }
                    settled = true;
                },
                function():Void {
                    failOnce();
                }, startToken, skipStageRunReservation === true);
        } catch (loadError) {
            failOnce();
            return true;
        }
        return true;
    }

    /** XML/TimePool 与调用方 final gate 都成功后，才提交角斗场转场上下文。 */
    public static function applyPreparedArenaContext(
            deposit:Number, reward:Number, difficulty:String):Boolean {
        var token:String = _pendingStageStartToken;
        if (token == "" || !org.flashNight.arki.scene.StageRunSession
                .isStageStartReservationValid(token)) return false;
        var difficultyLevel:Number;
        if (difficulty != undefined && difficulty != "") {
            if (typeof _root.计算难度等级 != "function") return false;
            try {
                difficultyLevel = _root.计算难度等级(difficulty);
            } catch (difficultyError) {
                return false;
            }
        }
        _root.关卡类型 = "无限过图";
        _root.关卡路径 = String(
            _root.StageInfoDict["DEATH MATCH角斗场"].url || "");
        _root.押金 = deposit;
        _root.角斗场奖金 = reward;
        if (difficulty != undefined && difficulty != "") {
            _root.当前关卡难度 = difficulty;
            _root.难度等级 = difficultyLevel;
        }
        return true;
    }

    public static function requestOpponent(expr:String):Void {
        if (!rollPreview(expr)) {
            // mercs_list 当前规模下数学上不可达；保留为防御性失败路径（明确提示而非
            // 静默切到错档对手）。如未来扩 佣兵个数限制 或缩 mercs_list 才可能触发。
            _root.最上层发布文字提示("佣兵库存不足");
            return;
        }
        _root.角斗场敌方站位 = undefined;
        commitArena();
    }

    public static function hasActiveEnemyFormation():Boolean {
        return _root.角斗场敌方站位 != undefined && _root.角斗场敌方站位 != null;
    }

    public static function getFormationPlayerSpawn():Object {
        return evaluateLiveSpawnPoint(FORMATION_PLAYER_X, FORMATION_PLAYER_Y);
    }

    public static function buildDefaultEnemyFormationFromMercs(lineup:Array):Array {
        if (lineup == undefined || lineup == null || lineup.length == 0) return null;
        var count:Number = Math.min(FORMATION_MAX_UNITS, lineup.length);
        var flags:Array = [];
        for (var i:Number = 0; i < count; i++) {
            flags.push(isMercTupleSupport(lineup[i], false));
        }
        return buildFormationFromSupportFlags(flags);
    }

    public static function buildDefaultEnemyFormationFromRoster(squad:Array):Array {
        if (squad == undefined || squad == null || squad.length == 0) return null;
        var count:Number = Math.min(FORMATION_MAX_UNITS, squad.length);
        var flags:Array = [];
        for (var i:Number = 0; i < count; i++) {
            flags.push(isRosterUnitSupport(squad[i]));
        }
        return buildFormationFromSupportFlags(flags);
    }

    private static function buildFormationFromSupportFlags(flags:Array):Array {
        var count:Number = flags.length;
        if (count <= 0) return null;
        var template:Array = getFormationTemplate(count);
        var orderedIndices:Array = [];
        var i:Number;
        for (i = 0; i < count; i++) {
            if (flags[i] !== true) orderedIndices.push(i);
        }
        for (i = 0; i < count; i++) {
            if (flags[i] === true) orderedIndices.push(i);
        }
        var byOpp:Object = {};
        for (var k:Number = 0; k < count; k++) {
            var tpl:Object = template[k] != undefined ? template[k] : template[template.length - 1];
            var oppIdx:Number = orderedIndices[k];
            byOpp[oppIdx] = {
                oppIndex: oppIdx,
                nx: tpl.nx,
                ny: tpl.ny
            };
        }
        var out:Array = [];
        for (i = 0; i < count; i++) {
            out.push(byOpp[i]);
        }
        return out;
    }

    private static function getFormationTemplate(count:Number):Array {
        if (count == 1) return [{ nx: 0.50, ny: 0.88 }];
        if (count == 2) return [{ nx: 0.36, ny: 0.88 }, { nx: 0.65, ny: 0.75 }];
        if (count == 3) return [{ nx: 0.28, ny: 0.89 }, { nx: 0.49, ny: 0.81 }, { nx: 0.72, ny: 0.71 }];
        if (count == 4) return [{ nx: 0.25, ny: 0.89 }, { nx: 0.44, ny: 0.82 }, { nx: 0.60, ny: 0.73 }, { nx: 0.78, ny: 0.64 }];
        if (count == 5) return [{ nx: 0.24, ny: 0.89 }, { nx: 0.44, ny: 0.83 }, { nx: 0.35, ny: 0.73 }, { nx: 0.63, ny: 0.72 }, { nx: 0.79, ny: 0.62 }];
        if (count == 6) return [{ nx: 0.23, ny: 0.89 }, { nx: 0.43, ny: 0.84 }, { nx: 0.62, ny: 0.78 }, { nx: 0.33, ny: 0.71 }, { nx: 0.54, ny: 0.65 }, { nx: 0.76, ny: 0.60 }];
        var cols:Number = 4;
        var rows:Number = Math.ceil(count / cols);
        var slots:Array = [];
        for (var r:Number = rows - 1; r >= 0; r--) {
            var itemsInRow:Number = (r == 0) ? (count - (rows - 1) * cols) : cols;
            var rowProgress:Number = rows > 1 ? (r / (rows - 1)) : 1;
            var ny:Number = 0.56 + rowProgress * 0.33;
            var xStagger:Number = (r % 2 == 1) ? 0.035 : -0.025;
            for (var c:Number = 0; c < itemsInRow; c++) {
                var frac:Number = itemsInRow > 1 ? (c / (itemsInRow - 1)) : 0.5;
                var nx:Number = Math.max(0.18, Math.min(0.82, 0.21 + frac * 0.58 + xStagger));
                slots.push({
                    nx: Math.round(nx * 10000) / 10000,
                    ny: Math.round(ny * 10000) / 10000
                });
            }
        }
        return slots;
    }

    private static function hasNonEmptyEquip(val):Boolean {
        return val != undefined && val != null && String(val) != "" && String(val) != "null";
    }

    private static function isMercTupleSupport(merc:Array, treatUnarmedAsSupport:Boolean):Boolean {
        if (merc == undefined || merc == null) return false;
        if (hasNonEmptyEquip(merc[12]) || hasNonEmptyEquip(merc[13]) || hasNonEmptyEquip(merc[14])) {
            return true;
        }
        if (hasNonEmptyEquip(merc[15])) return false;
        return treatUnarmedAsSupport === true;
    }

    private static function isRosterUnitSupport(unit:Object):Boolean {
        if (unit == undefined || unit == null) return false;
        if (unit.类型 == "merc" && unit.佣兵 != undefined) {
            return isMercTupleSupport(unit.佣兵, true);
        }
        var prop:Object = (_root.兵种库 != undefined && unit.兵种 != undefined) ? _root.兵种库[unit.兵种] : undefined;
        if (prop != undefined && String(prop.兵种名 || "").indexOf("主角") >= 0) {
            var parms:Object = unit.Parameters != undefined ? unit.Parameters
                : (unit.parameters != undefined ? unit.parameters : unit.参数);
            var hasRanged:Boolean = (parms != undefined && (hasNonEmptyEquip(parms.长枪) || hasNonEmptyEquip(parms.手枪) || hasNonEmptyEquip(parms.手枪2)))
                || hasNonEmptyEquip(prop.长枪) || hasNonEmptyEquip(prop.手枪) || hasNonEmptyEquip(prop.手枪2);
            if (hasRanged) return true;
            var hasMelee:Boolean = (parms != undefined && hasNonEmptyEquip(parms.刀)) || hasNonEmptyEquip(prop.刀);
            if (hasMelee) return false;
            return true;
        }
        return false;
    }

    private static function parseCollisionPolygons(rawPolygons:Array):Array {
        var parsed:Array = [];
        if (rawPolygons == undefined || rawPolygons == null) return parsed;
        for (var i:Number = 0; i < rawPolygons.length; i++) {
            var rawPoly:Object = rawPolygons[i];
            if (rawPoly == undefined || rawPoly == null) continue;
            var ptsSrc:Array = (rawPoly.Point != undefined) ? rawPoly.Point : (rawPoly instanceof Array ? rawPoly : null);
            if (ptsSrc == null || ptsSrc.length < 3) continue;
            var pts:Array = [];
            for (var j:Number = 0; j < ptsSrc.length; j++) {
                var item = ptsSrc[j];
                var px:Number = NaN;
                var py:Number = NaN;
                if (typeof item == "string") {
                    var parts:Array = String(item).split(",");
                    if (parts.length >= 2) {
                        px = Number(parts[0]);
                        py = Number(parts[1]);
                    }
                } else if (item != undefined && item != null) {
                    px = Number(item.x);
                    py = Number(item.y);
                }
                if (!isNaN(px) && !isNaN(py)) {
                    pts.push({ x: px, y: py });
                }
            }
            if (pts.length >= 3) parsed.push(pts);
        }
        return parsed;
    }

    private static function isPointInPolygon(px:Number, py:Number, pts:Array):Boolean {
        var inside:Boolean = false;
        var n:Number = pts.length;
        var j:Number = n - 1;
        for (var i:Number = 0; i < n; i++) {
            var xi:Number = pts[i].x;
            var yi:Number = pts[i].y;
            var xj:Number = pts[j].x;
            var yj:Number = pts[j].y;
            var intersect:Boolean = ((yi > py) != (yj > py))
                && (px < (xj - xi) * (py - yi) / ((yj - yi) != 0 ? (yj - yi) : 0.0001) + xi);
            if (intersect) inside = !inside;
            j = i;
        }
        return inside;
    }

    private static function isFootprintBlocked(
            cx:Number, cy:Number,
            safeXMin:Number, safeXMax:Number,
            safeYMin:Number, safeYMax:Number,
            parsedPolys:Array, obstacles:Array,
            checkLiveLayer:Boolean):Boolean {
        if (cx < safeXMin || cx > safeXMax || cy < safeYMin || cy > safeYMax) {
            return true;
        }
        var padX:Number = FORMATION_CLEARANCE_X;
        var padY:Number = FORMATION_CLEARANCE_Y;
        if (parsedPolys != null && parsedPolys.length > 0) {
            var diagX:Number = Math.round(padX * 0.7);
            var diagY:Number = Math.round(padY * 0.7);
            var probeX:Array = [cx, cx - padX, cx + padX, cx, cx, cx - diagX, cx + diagX, cx - diagX, cx + diagX];
            var probeY:Array = [cy, cy, cy, cy - padY, cy + padY, cy - diagY, cy - diagY, cy + diagY, cy + diagY];
            for (var p:Number = 0; p < parsedPolys.length; p++) {
                var pts:Array = parsedPolys[p];
                for (var k:Number = 0; k < probeX.length; k++) {
                    if (isPointInPolygon(probeX[k], probeY[k], pts)) return true;
                }
            }
        }
        if (obstacles != null && obstacles.length > 0) {
            for (var oi:Number = 0; oi < obstacles.length; oi++) {
                var ob:Object = obstacles[oi];
                var rect:Object = (ob != undefined && ob.rect != undefined) ? ob.rect : ob;
                if (rect == undefined || rect == null) continue;
                if (!isFiniteFormationNumber(rect.xMin) || !isFiniteFormationNumber(rect.xMax)
                        || !isFiniteFormationNumber(rect.yMin) || !isFiniteFormationNumber(rect.yMax)) {
                    continue;
                }
                if (cx >= Number(rect.xMin) - padX && cx <= Number(rect.xMax) + padX
                        && cy >= Number(rect.yMin) - padY && cy <= Number(rect.yMax) + padY) {
                    return true;
                }
            }
        }
        if (checkLiveLayer === true && _root.collisionLayer != undefined
                && typeof _root.collisionLayer.hitTest == "function"
                && _root.collisionLayer._width > 0) {
            var liveX:Array = [cx, cx - 28, cx + 28, cx, cx];
            var liveY:Array = [cy, cy, cy, cy - 14, cy + 14];
            for (var li:Number = 0; li < liveX.length; li++) {
                if (_root.collisionLayer.hitTest(liveX[li], liveY[li], true)) return true;
            }
        }
        return false;
    }

    public static function evaluateSafeSpawnPoint(
            x:Number, y:Number, bounds:Object,
            polygons:Array, obstacles:Array, checkLiveLayer:Boolean):Object {
        var worldXMin:Number = (bounds != undefined && isFiniteFormationNumber(bounds.xmin))
            ? Number(bounds.xmin) : FORMATION_DEFAULT_WORLD_XMIN;
        var worldXMax:Number = (bounds != undefined && isFiniteFormationNumber(bounds.xmax))
            ? Number(bounds.xmax) : FORMATION_DEFAULT_WORLD_XMAX;
        var worldYMin:Number = (bounds != undefined && isFiniteFormationNumber(bounds.ymin))
            ? Number(bounds.ymin) : FORMATION_DEFAULT_WORLD_YMIN;
        var worldYMax:Number = (bounds != undefined && isFiniteFormationNumber(bounds.ymax))
            ? Number(bounds.ymax) : FORMATION_DEFAULT_WORLD_YMAX;
        if (worldXMax < worldXMin) {
            var swapX:Number = worldXMin;
            worldXMin = worldXMax;
            worldXMax = swapX;
        }
        if (worldYMax < worldYMin) {
            var swapY:Number = worldYMin;
            worldYMin = worldYMax;
            worldYMax = swapY;
        }

        var marginX:Number = Math.min(FORMATION_WORLD_MARGIN_X, Math.floor((worldXMax - worldXMin) * 0.15));
        var marginY:Number = Math.min(FORMATION_WORLD_MARGIN_Y, Math.floor((worldYMax - worldYMin) * 0.15));
        var safeXMin:Number = worldXMin + marginX;
        var safeXMax:Number = worldXMax - marginX;
        if (safeXMin > safeXMax) {
            var midX:Number = Math.round((worldXMin + worldXMax) / 2);
            safeXMin = midX;
            safeXMax = midX;
        }
        var safeYMin:Number = worldYMin + marginY;
        var safeYMax:Number = worldYMax - marginY;
        if (safeYMin > safeYMax) {
            var midY:Number = Math.round((worldYMin + worldYMax) / 2);
            safeYMin = midY;
            safeYMax = midY;
        }

        var centerX:Number = Math.round((safeXMin + safeXMax) * 0.5);
        var centerY:Number = Math.round((safeYMin + safeYMax) * 0.5);
        var inX:Number = isFiniteFormationNumber(x) ? Number(x) : centerX;
        var inY:Number = isFiniteFormationNumber(y) ? Number(y) : centerY;

        var cx:Number = Math.round(inX);
        if (cx < safeXMin) cx = safeXMin;
        else if (cx > safeXMax) cx = safeXMax;
        var cy:Number = Math.round(inY);
        if (cy < safeYMin) cy = safeYMin;
        else if (cy > safeYMax) cy = safeYMax;

        var parsedPolys:Array = parseCollisionPolygons(polygons);
        if (!isFootprintBlocked(cx, cy, safeXMin, safeXMax, safeYMin, safeYMax, parsedPolys, obstacles, checkLiveLayer)) {
            return { x: cx, y: cy, adjusted: (cx != Math.round(inX) || cy != Math.round(inY)) };
        }

        for (var s:Number = 1; s <= 12; s++) {
            var t:Number = s / 12;
            var px:Number = Math.round(cx + (centerX - cx) * t);
            var py:Number = Math.round(cy + (centerY - cy) * t);
            if (!isFootprintBlocked(px, py, safeXMin, safeXMax, safeYMin, safeYMax, parsedPolys, obstacles, checkLiveLayer)) {
                return { x: px, y: py, adjusted: true };
            }
        }

        for (var r:Number = 24; r <= 240; r += 24) {
            for (var deg:Number = 0; deg < 360; deg += 30) {
                var rad:Number = deg * Math.PI / 180;
                var rx:Number = Math.round(cx + Math.cos(rad) * r);
                var ry:Number = Math.round(cy + Math.sin(rad) * r);
                if (!isFootprintBlocked(rx, ry, safeXMin, safeXMax, safeYMin, safeYMax, parsedPolys, obstacles, checkLiveLayer)) {
                    return { x: rx, y: ry, adjusted: true };
                }
            }
        }

        return { x: centerX, y: centerY, adjusted: true };
    }

    public static function evaluateLiveSpawnPoint(x:Number, y:Number):Object {
        var scm:SceneCollisionManager = SceneCollisionManager.instance;
        var liveBounds:Object = {
            xmin: isFiniteFormationNumber(_root.Xmin) ? Number(_root.Xmin) : FORMATION_DEFAULT_WORLD_XMIN,
            xmax: isFiniteFormationNumber(_root.Xmax) ? Number(_root.Xmax) : FORMATION_DEFAULT_WORLD_XMAX,
            ymin: isFiniteFormationNumber(_root.Ymin) ? Number(_root.Ymin) : FORMATION_DEFAULT_WORLD_YMIN,
            ymax: isFiniteFormationNumber(_root.Ymax) ? Number(_root.Ymax) : FORMATION_DEFAULT_WORLD_YMAX
        };
        var livePolys:Array = (scm != null && scm.collisions != undefined) ? scm.collisions : null;
        var liveObstacles:Array = (scm != null && scm.movieClipCollisions != undefined) ? scm.movieClipCollisions : null;
        return evaluateSafeSpawnPoint(x, y, liveBounds, livePolys, liveObstacles, true);
    }

    public static function sanitizeEnemyFormation(raw:Object):Array {
        if (raw == undefined || raw == null || !(raw instanceof Array)) return null;
        if (raw.length < 1 || raw.length > FORMATION_MAX_UNITS) return null;
        var seen:Object = {};
        var clean:Array = [];
        for (var i:Number = 0; i < raw.length; i++) {
            var item:Object = raw[i];
            if (item == undefined || item == null || typeof item != "object"
                    || (item instanceof Array)) {
                return null;
            }
            var keyCount:Number = 0;
            for (var prop:String in item) {
                if (prop != "oppIndex" && prop != "nx" && prop != "ny") return null;
                keyCount++;
            }
            if (keyCount != 3) return null;
            if (!isFiniteFormationNumber(item.oppIndex)) return null;
            var oppIdx:Number = Number(item.oppIndex);
            if (oppIdx < 0 || oppIdx >= FORMATION_MAX_UNITS
                    || oppIdx != Math.floor(oppIdx)) {
                return null;
            }
            var seenKey:String = "k" + oppIdx;
            if (seen[seenKey] === true) return null;
            seen[seenKey] = true;
            if (!isFiniteFormationNumber(item.nx) || !isFiniteFormationNumber(item.ny)) {
                return null;
            }
            var nx:Number = Number(item.nx);
            var ny:Number = Number(item.ny);
            if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
            clean.push({ oppIndex: oppIdx, nx: nx, ny: ny });
        }
        return clean;
    }

    public static function resolveEnemyFormationSpawns(
            formation:Array, enemyOnLeft:Boolean, bounds:Object):Object {
        var clean:Array = sanitizeEnemyFormation(formation);
        if (clean == null) return null;

        var polygons:Array = (bounds != undefined && bounds.polygons != undefined) ? bounds.polygons : null;
        var obstacles:Array = (bounds != undefined && bounds.obstacles != undefined) ? bounds.obstacles : null;
        var checkLiveLayer:Boolean = (bounds != undefined && bounds.checkLiveLayer === true);

        var minNy:Number = clean[0].ny;
        var maxNy:Number = clean[0].ny;
        for (var k:Number = 1; k < clean.length; k++) {
            if (clean[k].ny < minNy) minNy = clean[k].ny;
            if (clean[k].ny > maxNy) maxNy = clean[k].ny;
        }
        var midNy:Number = (minNy + maxNy) * 0.5;
        var centerY:Number = (FORMATION_YMIN + FORMATION_YMAX) * 0.5;

        var isLeft:Boolean = (enemyOnLeft === true);
        var nxSpan:Number = FORMATION_STAGE_NX_MAX - FORMATION_STAGE_NX_MIN;
        var nySpan:Number = FORMATION_STAGE_NY_MAX - FORMATION_STAGE_NY_MIN;
        var zoneSpanX:Number = FORMATION_RIGHT_XMAX - FORMATION_RIGHT_XMIN;
        var pxPerNy:Number = (FORMATION_YMAX - FORMATION_YMIN) / nySpan;
        var facing:String = isLeft ? "右" : "左";
        var byIndex:Object = {};

        for (var i:Number = 0; i < clean.length; i++) {
            var slot:Object = clean[i];
            var tX:Number = (slot.nx - FORMATION_STAGE_NX_MIN) / nxSpan;
            if (tX < 0) tX = 0;
            else if (tX > 1) tX = 1;

            var offsetX:Number = Math.round(tX * zoneSpanX);
            var rawX:Number = isLeft
                ? (FORMATION_LEFT_XMAX - offsetX)
                : (FORMATION_RIGHT_XMIN + offsetX);
            var rawY:Number = Math.round(centerY + (slot.ny - midNy) * pxPerNy);

            var safe:Object = evaluateSafeSpawnPoint(
                rawX, rawY, bounds, polygons, obstacles, checkLiveLayer);
            byIndex[slot.oppIndex] = { x: safe.x, y: safe.y, facing: facing };
        }

        return {
            byIndex: byIndex,
            count: clean.length,
            enemyOnLeft: isLeft
        };
    }

    public static function consumeActiveEnemyFormationSpawns(enemyOnLeft:Boolean):Object {
        var raw = _root.角斗场敌方站位;
        _root.角斗场敌方站位 = undefined;
        if (raw == undefined || raw == null) return null;
        var scm:SceneCollisionManager = SceneCollisionManager.instance;
        return resolveEnemyFormationSpawns(raw, enemyOnLeft, {
            xmin: isFiniteFormationNumber(_root.Xmin) ? Number(_root.Xmin) : FORMATION_DEFAULT_WORLD_XMIN,
            xmax: isFiniteFormationNumber(_root.Xmax) ? Number(_root.Xmax) : FORMATION_DEFAULT_WORLD_XMAX,
            ymin: isFiniteFormationNumber(_root.Ymin) ? Number(_root.Ymin) : FORMATION_DEFAULT_WORLD_YMIN,
            ymax: isFiniteFormationNumber(_root.Ymax) ? Number(_root.Ymax) : FORMATION_DEFAULT_WORLD_YMAX,
            polygons: (scm != null && scm.collisions != undefined) ? scm.collisions : null,
            obstacles: (scm != null && scm.movieClipCollisions != undefined) ? scm.movieClipCollisions : null,
            checkLiveLayer: true
        });
    }

    private static function isFiniteFormationNumber(value):Boolean {
        if (typeof value != "number") return false;
        var num:Number = Number(value);
        return !isNaN(num) && num != Infinity && num != -Infinity;
    }

    public static function bumpReuseLimit():Void {
        _root.竞技场佣兵重用基数 += _root.重用基数成长率;
        _root.当前佣兵重用数 = 0;
    }

    /**
     * 异步请求佣兵库满足条件。callback 风格替代历史的三全局槽位。
     *   callback(response): response.success 表示满足
     *
     * 等待 UI（_root.等待mc）由本函数管理：开始时显示，回调时隐藏。
     * 如果调用方需要更精细的控制，直接用 MercLibrary.requireExpression。
     */
    public static function requestMerc(expr:String, callback:Function):Void {
        if (MercLibrary.hasEnoughFor(expr)) {
            if (callback) callback({success: true});
            return;
        }
        _root.等待mc._visible = true;
        MercLibrary.requireExpression(expr, function(response:Object):Void {
            _root.等待mc._visible = false;
            if (callback) callback(response);
        });
    }

    // ─── 内部辅助 ─────────────────────────────────────────────────────────

    /**
     * 按表达式在 dataSource 中按段抽取出阵号，并写入 _root.出阵人员。
     * 返回选中的索引数组（外部可能需要做"是否非空"判断）。
     */
    private static function selectByExpression(expr:String, dataSource:Array):Array {
        var queryTable:Array = MercLibrary.parseExpression(expr).slice();
        var lineup:Array = [];
        for (var i:Number = 0; i < queryTable.length; i++) {
            var available:Array = [];
            for (var j:Number = 0; j < dataSource.length; j++) {
                if (dataSource[j][0] >= queryTable[i][1]
                    && dataSource[j][0] <= queryTable[i][2]) {
                    available.push(j);
                }
            }
            while (queryTable[i][3] > 0) {
                var pick:Number = random(available.length);
                lineup.push(available[pick]);
                available.splice(pick, 1);
                queryTable[i][3]--;
            }
        }
        _root.出阵人员 = [];
        for (var k:Number = 0; k < lineup.length; k++) {
            _root.出阵人员.push(dataSource[lineup[k]]);
        }
        return lineup;
    }

    private static function canEnterArenaTransition():Boolean {
        if (!org.flashNight.arki.scene.StageRunSession.matchesStageStartReservation(_pendingStageStartToken,"arena","DEATH MATCH角斗场")
            && !org.flashNight.arki.scene.StageRunSession.matchesStageStartReservation(_pendingStageStartToken,"arena_calibration","DEATH MATCH角斗场")) return false;
        var deposit:Number = Number(_root.押金);
        var money:Number = Number(_root.金钱);
        return _root.淡出动画 != undefined
            && typeof _root.淡出动画.淡出跳转帧 == "function"
            && !isNaN(deposit) && deposit != Infinity && deposit != -Infinity && deposit >= 0
            && !isNaN(money) && money != Infinity && money != -Infinity && money >= deposit;
    }

    private static function enterArenaCommon():Boolean {
        // token 在首个 StageManager.initStage 真正 begin 之前始终保留；
        // commit/fade 抛错时 ArenaPanelService 仍可 exact cancel。
        if (!canEnterArenaTransition()) return false;
        if (_root.角斗场对手类型 == "escalation") {
            if (_root.角斗场爬升 == undefined || _root.角斗场爬升.pool == undefined
                    || _root.角斗场爬升.pool.length == 0) return false;
        } else if (_root.角斗场对手类型 == "roster") {
            if (_root.角斗场roster阵容 == undefined
                    || _root.角斗场roster阵容.length == 0) return false;
        } else if (_root.出阵人员 == undefined || _root.出阵人员.length == 0) {
            return false;
        }
        var moneyBefore:Number = Number(_root.金钱);
        var dirtyBefore = _root.存档系统 != undefined
            ? _root.存档系统.dirtyMark : undefined;
        try {
            _root.金钱 -= _root.押金;
            if (_root.存档系统 != undefined) _root.存档系统.dirtyMark = true;
            _root.当前通关的关卡 = "";
            _root.当前关卡名 = "DEATH MATCH角斗场";
            _root.场景进入位置名 = "出生地";
            if (_root.角斗场对手类型 == "escalation") {
                // 爬升模式自管波次计数（每波刷怪后自行维护 僵尸型敌人总个数），此处占位即可
                _root.敌人同伴数 = 0;
            } else if (_root.角斗场对手类型 == "roster") {
                // 怪物经 加载角斗场怪物 读 _root.角斗场roster阵容 生成；敌人同伴数=队伍规模供判胜计数
                _root.敌人同伴数 = _root.角斗场roster阵容.length;
            } else {
                _root.敌人同伴数 = _root.出阵人员.length;
                _root.敌人同伴数据 = _root.出阵人员;
            }
            // 抑制基地车库选关门重触发（复刻 StageSelectPanelService 进关后的场景门去抖）。
            if (_root.场景转换函数 != undefined && _root.帧计时器 != undefined) {
                _root.场景转换函数.上次切换帧数 = _root.帧计时器.当前帧数;
            }
            if (_root.淡出动画.淡出跳转帧("wuxianguotu_1") !== true) throw new Error("fade_rejected");
        } catch (transitionError) {
            _root.金钱 = moneyBefore;
            if (_root.存档系统 != undefined) {
                _root.存档系统.dirtyMark = dirtyBefore;
            }
            throw transitionError;
        }
        try {
            org.flashNight.arki.item.PlayerAssetTransaction.recordCurrencyDeltas(
                -Number(_root.押金), 0,
                {source:"arena_entry", reason:"deposit", mergeScope:"operation"});
        } catch (projectionError) {
            trace("[ArenaController] entry currency projection failed: "
                + projectionError);
        }
        if (typeof _root.最上层发布文字提示 == "function") {
            try { _root.最上层发布文字提示("已扣除押金" + _root.押金); }
            catch (messageError) {
                trace("[ArenaController] entry message failed: " + messageError);
            }
        }
        return true;
    }
}
