/**
 * 文件：org/flashNight/arki/merc/MercPanelService.as
 * 说明：WebView 佣兵管理面板的 AS2 端桥。
 *
 * 管道：
 *   Web → C# MercTask → Flash gameCommands:
 *     mercSnapshot      — 返回已雇佣佣兵列表 + 装备信息 + gold/kpoint
 *     mercHireList      — 返回分页可雇佣列表（5条/页）+ 预计算价格
 *     mercDeploy        — 切换佣兵出战/休息状态
 *     mercDismiss       — 解雇佣兵（回写池 + 清理场景MC）
 *     mercHire          — 雇佣佣兵（扣钱 + 从池移入同伴数据）
 *     mercRevive        — 消耗复活币复活阵亡佣兵（出战信息 -1 → 0）
 *     mercEquipTooltip  — 装备 tooltip 富文本（委托 ArenaPanelService）
 *     mercPanelOpen     — 面板打开（刷新 Flash 佣兵UI）
 *     mercPanelClose    — 面板关闭（重排佣兵图标）
 *
 * 注意：close 不走本桥。Web 关闭面板时 WebOverlayForm 直接走 PanelHost.ClosePanel()。
 */
import org.flashNight.arki.item.*;
import org.flashNight.arki.merc.*;
import org.flashNight.arki.unit.UnitComponent.Initializer.*;
import org.flashNight.gesh.tooltip.*;
import org.flashNight.gesh.object.ObjectUtil;

class org.flashNight.arki.merc.MercPanelService {
    private static var _json:LiteJSON;
    private static var _inited:Boolean = false;

    public static function install():Void {
        if (_inited) return;
        _json = new LiteJSON();
        if (_root.gameCommands == undefined) _root.gameCommands = {};

        _root.gameCommands["mercSnapshot"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleSnapshot(params);
        };
        _root.gameCommands["mercHireList"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleHireList(params);
        };
        _root.gameCommands["mercDeploy"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleDeploy(params);
        };
        _root.gameCommands["mercDismiss"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleDismiss(params);
        };
        _root.gameCommands["mercHire"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleHire(params);
        };
        _root.gameCommands["mercRevive"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleRevive(params);
        };
        _root.gameCommands["mercEquipTooltip"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleEquipTooltip(params);
        };
        _root.gameCommands["mercPanelOpen"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handlePanelOpen(params);
        };
        _root.gameCommands["mercPanelClose"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handlePanelClose(params);
        };

        // 佣兵装备托管（一期）：薄 handler → MercLoadoutService → sendResponse。
        // 设计见 docs/佣兵装备托管-设计-2026-08-23.md §4。
        _root.gameCommands["mercLoadoutDeliver"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutDeliver(params);
        };
        _root.gameCommands["mercLoadoutReplace"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutReplace(params);
        };
        _root.gameCommands["mercLoadoutWithdraw"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutWithdraw(params);
        };
        _root.gameCommands["mercLoadoutCandidates"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutCandidates(params);
        };
        _root.gameCommands["mercLoadoutTooltip"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutTooltip(params);
        };
        _root.gameCommands["mercLoadoutSuppress"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleLoadoutSuppress(params);
        };

        // 世界内雇佣（佣兵+战宠）web 迁移：openWebHire = NPC 交互入口（判 kind 发 panel_request）；
        // mercWorldHire = 佣兵确认写回（pet 走 PetPanelService.petWorldAdopt）。设计见
        // docs/佣兵世界内雇佣-Web迁移-架构设计-2026-06-27.md。
        _root.gameCommands["openWebHire"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleOpenWebHire(params);
        };
        _root.gameCommands["mercWorldHire"] = function(params) {
            org.flashNight.arki.merc.MercPanelService.handleWorldHire(params);
        };

        _inited = true;
    }

    // ═══════════════════════════════════════════════════════════
    // handleSnapshot — 返回已雇佣佣兵全景快照
    // ═══════════════════════════════════════════════════════════
    public static function handleSnapshot(params:Object):Void {
        var callId = params.callId;

        var hiredMercs:Array = [];
        var maxSlots:Number = Number(_root.佣兵个数限制) || 0;
        for (var i:Number = 0; i < maxSlots; i++) {
            var merc:Array = _root.同伴数据[i];
            if (merc == undefined || merc[0] == undefined) continue;
            var summary:Object = buildMercSummary(merc, i);
            // 出战信息三态：1=出战 0=休息 -1=阵亡（死亡检测写 -1，见 玩家模板迁移 处理佣兵死亡）
            summary.deployed = (_root.佣兵是否出战信息[i] == 1);
            summary.dead = (_root.佣兵是否出战信息[i] == -1);
            hiredMercs.push(summary);
        }

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            snapshot: {
                hiredMercs: hiredMercs,
                gold:   Number(_root.金钱) || 0,
                kpoint: Number(_root.虚拟币) || 0,
                reviveCoins: Number(ItemUtil.getTotal("复活币")) || 0,
                maxSlots: maxSlots,
                isCombatMap: (_root.关卡类型 != undefined && _root.关卡类型 != "")
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleHireList — 分页返回可雇佣列表（10条/页）
    // ═══════════════════════════════════════════════════════════
    public static function handleHireList(params:Object):Void {
        var callId = params.callId;
        var page:Number = Number(params.page) || 1;
        var perPage:Number = 10;

        var pool:Array = _root.可雇佣兵;
        if (pool == undefined) pool = [];
        var hidden:Array = _root.隐藏的可雇佣兵;
        if (hidden == undefined) hidden = [];

        // 收集非隐藏佣兵；顺手实扫最高等级——不取"末位即最大"的捷径，
        // 升序不变量可能被池的其他写方（XML 直写 / 历史版本解雇 push 池尾）破坏，
        // 取末位会把 Lv.20+/40+/60+/80+ 定位钮错误禁用。
        var visible:Array = [];
        var poolMaxLevel:Number = 0;
        for (var i:Number = 0; i < pool.length; i++) {
            var m:Array = pool[i];
            if (m == undefined || m[0] == undefined) continue;
            if (m[19] && m[19].隐藏) continue;
            visible.push(i); // 存的是 pool 中的 index
            if (Number(m[0]) > poolMaxLevel) poolMaxLevel = Number(m[0]);
        }

        var totalPages:Number = Math.max(1, Math.ceil(visible.length / perPage));

        // 等级快速定位：可雇佣兵池在 MercLibrary.loadFromList 已按等级升序排序
        // （InsertionSort.sortOn 列 0），minLevel 仅需定位首个达标项所在页。
        // 命中后覆盖请求页码；无人达标 → 落到最后一页。页内精确定位由 Web 端
        // scrollIntoView 完成。
        var minLevel:Number = Number(params.minLevel);
        if (!isNaN(minLevel) && minLevel > 0) {
            var jumpIdx:Number = visible.length;
            for (var v:Number = 0; v < visible.length; v++) {
                if (Number(pool[visible[v]][0]) >= minLevel) { jumpIdx = v; break; }
            }
            page = Math.floor(jumpIdx / perPage) + 1;
        }

        if (page < 1) page = 1;
        if (page > totalPages) page = totalPages;

        var start:Number = (page - 1) * perPage;
        var end:Number = Math.min(start + perPage, visible.length);

        var isEasy:Boolean = _root.isEasyMode != undefined ? _root.isEasyMode() : false;

        var hireable:Array = [];
        for (var j:Number = start; j < end; j++) {
            var poolIdx:Number = visible[j];
            var rawMerc:Array = pool[poolIdx];
            var mercLevel:Number = Number(rawMerc[0]);

            // 价格计算（与 Flash UI 完全一致）
            var baseGold:Number = Number(rawMerc[18]) * 1.5;
            var kPrice:Number = 0;
            if (!isEasy && mercLevel >= 50) {
                kPrice = (mercLevel - 50) * 100;
            }
            if (rawMerc[19] && rawMerc[19].价格倍率) {
                var mult:Number = Number(rawMerc[19].价格倍率);
                baseGold = Math.floor(baseGold * mult / 500) * 500;
                kPrice = Math.floor(kPrice * mult / 100) * 100;
            }
            var goldPrice:Number = Math.floor(baseGold);

            var summary:Object = buildMercSummary(rawMerc, -1);
            summary.poolIndex = poolIdx;
            summary.goldPrice = goldPrice;
            summary.kPrice = kPrice;

            hireable.push(summary);
        }

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            hireList: {
                hireable: hireable,
                page: page,
                totalPages: totalPages,
                totalCount: visible.length,
                // 可见池最高等级（构建 visible 时实扫），供 Web 端禁用超出范围的等级定位钮
                maxLevel: poolMaxLevel
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleDeploy — 切换出战/休息
    // ═══════════════════════════════════════════════════════════
    private static function notifyCompanionStats():Void {
        var c:org.flashNight.arki.unit.PlayerStatRefreshCoordinator=org.flashNight.arki.unit.PlayerStatRefreshCoordinator.production();
        c.invalidate(1,"companion",c.contextToken());c.flush("merc_flag_committed");
    }
    public static function handleDeploy(params:Object):Void {
        var callId = params.callId;
        var mercIndex:Number = Number(params.mercIndex);

        if (isNaN(mercIndex) || mercIndex < 0) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "invalid_index" });
            return;
        }

        var merc:Array = _root.同伴数据[mercIndex];
        if (merc == undefined || merc[0] == undefined) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "merc_not_found" });
            return;
        }

        if (_root.佣兵是否出战信息 == undefined) _root.佣兵是否出战信息 = [];
        var currentState:Number = Number(_root.佣兵是否出战信息[mercIndex]) || 0;
        // 阵亡（-1）的佣兵不能出战/休息切换，必须先消耗复活币复活（mercRevive）
        if (currentState == -1) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "merc_dead" });
            return;
        }
        var newState:Number = (currentState == 1) ? 0 : 1;
        _root.佣兵是否出战信息[mercIndex] = newState;
        // Plan A audit: handleDeploy 写 佣兵是否出战信息（save-relevant），必须标脏
        org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);

        notifyCompanionStats();

        // issue #7 bug4：即时上/撤人。原实现仅改标志，实体只在场景切换的 加载佣兵 里生成，
        // 故切换后当前场景不刷新。仅当「本场景已托管佣兵」(gameworld.佣兵已进场) 时即时同步该佣兵；
        // 非佣兵场景(hub 等)不触碰，避免把佣兵塞进不该有的场景。全程不动 佣兵信息界面，
        // 故不扰乱 PanelHost 关闭恢复序列（与 handleHire 同口径，只碰 gameworld 实体）。
        var gw:MovieClip = _root.gameworld;
        if (gw != undefined && gw.佣兵已进场 == true) {
            var clipName:String = "同伴" + mercIndex;
            if (newState == 1) {
                if (gw[clipName] == undefined) {
                    var hero:MovieClip = gw[_root.控制目标];
                    var px:Number = (hero != undefined) ? hero._x : Number(_root.场景进入横坐标);
                    var py:Number = (hero != undefined) ? hero._y : Number(_root.场景进入纵坐标);
                    _root.加载单个佣兵(mercIndex, px, py);
                }
            } else {
                var clip:MovieClip = gw[clipName];
                if (clip != undefined) clip.removeMovieClip();
            }
        }

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            deployed: (newState == 1),
            mercIndex: mercIndex,
            mercName: String(merc[1]),
            mercId: String(merc[2])
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleDismiss — 解雇佣兵
    // ═══════════════════════════════════════════════════════════
    public static function handleDismiss(params:Object):Void {
        var callId = params.callId;
        var mercIndex:Number = Number(params.mercIndex);

        if (isNaN(mercIndex) || mercIndex < 0) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "invalid_index" });
            return;
        }

        var merc:Array = _root.同伴数据[mercIndex];
        if (merc == undefined || merc[0] == undefined) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "merc_not_found" });
            return;
        }

        var mercId:String = String(merc[2]);
        var mercName:String = String(merc[1]);

        // 装备托管守卫（一期）：UI 早期反馈；真正权威守卫在 MercSpawner.removeMerc 内
        if (MercLoadoutService.hasAnyCustody(merc)) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "custody_not_empty" });
            return;
        }

        var removeResult:Object = MercSpawner.removeMerc(mercId);
        // removeMerc 现在返回 {success, error?}；undefined = 未找到（维持旧成功路径兼容）
        if (removeResult != undefined && removeResult.success !== true) {
            sendResponse({ task: "merc_response", callId: callId, success: false,
                error: String(removeResult.error) });
            return;
        }

        // Plan A audit 同口径：解雇写 同伴数据 / 同伴数 / 可雇佣兵 / 佣兵是否出战信息（全 save-relevant），必须标脏
        org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            mercIndex: mercIndex,
            mercName: mercName,
            mercId: mercId
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleHire — 雇佣佣兵
    // ═══════════════════════════════════════════════════════════
    public static function handleHire(params:Object):Void {
        var callId = params.callId;
        var poolIndex:Number = Number(params.poolIndex);

        if (isNaN(poolIndex) || poolIndex < 0) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "invalid_index" });
            return;
        }

        var pool:Array = _root.可雇佣兵;
        if (pool == undefined || pool[poolIndex] == undefined) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "merc_not_found" });
            return;
        }

        var merc:Array = pool[poolIndex];

        // 身份校验：池索引是易失的（hire splice / 解雇回池重排都会位移），Web 端列表
        // 刷新前的快速连点会带着 stale poolIndex 进来——只查存在性会按错位索引扣钱
        // 雇到别人。带 mercId 时必须匹配，不匹配让 Web 重拉列表。（不带时兼容放行）
        if (params.mercId != undefined && String(params.mercId) != "" && String(merc[2]) != String(params.mercId)) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "pool_changed" });
            return;
        }

        // 检查佣兵槽位上限 + 选定写入槽位。
        // issue #7 bug1：原实现用 同伴数据.push 追加（落位 = 同伴数据.length），而快照
        // (handleSnapshot) 与进场 (加载佣兵) 的读窗口固定为 [0,佣兵个数限制)。历史空洞档
        // （旧版解雇用 [] 占位且不压缩 → 同伴数据.length 已达上限、中段是墓碑）下，push 会把
        // 新佣兵写到读窗口之外 → 扣钱但不入可用列表。改为复用 [0,佣兵个数限制) 内首个空槽
        // （对齐老版 Symbol 2035 雇佣语义），保证落点恒在读窗口内。
        // 旧档缺少数组时先用局部空表完成 slots_full 预检；持久初始化必须和
        // 扣款/落槽一起进入 snapshot 保护的事务，失败请求保持零写。
        var companionData:Array = _root.同伴数据;
        if (companionData == undefined) companionData = [];
        var maxSlots:Number = Number(_root.佣兵个数限制) || 0;
        var currentCount:Number = countCompanions();
        var targetSlot:Number = -1;
        for (var s:Number = 0; s < maxSlots; s++) {
            var occ:Array = companionData[s];
            if (occ == undefined || occ[0] == undefined) { targetSlot = s; break; }
        }
        if (targetSlot == -1) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "slots_full", currentCount: currentCount, maxSlots: maxSlots });
            return;
        }

        var mercLevel:Number = Number(merc[0]);

        // 计算价格（与 Flash UI 完全一致）
        var isEasy:Boolean = _root.isEasyMode != undefined ? _root.isEasyMode() : false;
        var goldPrice:Number = Math.floor(Number(merc[18]) * 1.5);
        var kPrice:Number = 0;
        if (!isEasy && mercLevel >= 50) {
            kPrice = (mercLevel - 50) * 100;
        }
        if (merc[19] && merc[19].价格倍率) {
            var mult:Number = Number(merc[19].价格倍率);
            goldPrice = Math.floor(goldPrice * mult / 500) * 500;
            kPrice = Math.floor(kPrice * mult / 100) * 100;
        }

        // 检查金币
        var currentGold:Number = Number(_root.金钱) || 0;
        if (currentGold < goldPrice) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "insufficient_gold", goldPrice: goldPrice, currentGold: currentGold });
            return;
        }

        // 检查K点
        var currentKPoint:Number = Number(_root.虚拟币) || 0;
        if (kPrice > 0 && currentKPoint < kPrice) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "insufficient_kpoint", kPrice: kPrice, currentKPoint: currentKPoint });
            return;
        }

        // 扣款、池移除与槽位写入组成一个领域事务；成就等可选消费者在
        // 提交后执行，避免埋点异常造成真实扣款但零播报。
        var assetContext:Object = {
            source:"mercenary_service", reason:"recruit", mergeScope:"operation"
        };
        var hireSnapshot:Object = captureMercTransactionState();
        var assetTransaction:Object =
            org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
        var moneyBeforeHire:Number = Number(_root.金钱);
        var kpointsBeforeHire:Number = Number(_root.虚拟币);
        try {
            // 全部招募权威写之前 fail-fast 标脏；货币 finally 立即固化真实 delta，
            // 后续池/槽位回调抛错时 catch 可以先安全结算 frame。
            PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
            if (_root.同伴数据 == undefined) _root.同伴数据 = companionData;
            if (_root.佣兵是否出战信息 == undefined) _root.佣兵是否出战信息 = [];
            try {
                _root.金钱 -= goldPrice;
                if (kPrice > 0) {
                    _root.虚拟币 -= kPrice;
                }
            } finally {
                org.flashNight.arki.item.PlayerAssetTransaction.recordCurrencyDeltas(
                    Number(_root.金钱) - moneyBeforeHire,
                    Number(_root.虚拟币) - kpointsBeforeHire, assetContext);
            }

            // 从可雇佣兵池移除
            pool.splice(poolIndex, 1);
            // 同 mercWorldHire 的移池分支：池短了一条，按旧长度缓存的刷新权重必须重算，
            // 否则 pickRandomMercIndex 能返回越界索引（createMercData 拿到 undefined 静默不刷）。
            MercSpawner.invalidateIndexCache();

            // 写入选定槽位（targetSlot 在 [0,佣兵个数限制) 内，保证落在快照/进场读窗口内）
            _root.同伴数据[targetSlot] = merc;

            // 初始化出战信息（默认不出战），与 同伴数据 同下标并行
            if (_root.佣兵是否出战信息 == undefined) _root.佣兵是否出战信息 = [];
            _root.佣兵是否出战信息[targetSlot] = 0;

            // 同伴数 以实际有效项重算，杜绝与 同伴数据 发散（issue #7 bug1 根因之一）
            _root.同伴数 = countCompanions();
        } catch (hireError) {
            var hireRestored:Boolean = restoreMercTransactionState(hireSnapshot);
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                assetTransaction, !hireRestored);
            throw hireError;
        }
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);

        // 成就记账（埋点 #12，雇佣成功分支=扣款后）
        try {
            if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
                org.flashNight.arki.achievement.AchievementMetrics.record("佣兵雇佣次数", 1);
                org.flashNight.arki.achievement.AchievementMetrics.record("佣兵雇佣花费金币", goldPrice);
            }
        } catch (hireMetricError) {
            trace("[MercPanelService] post-commit hire metric failed: " + hireMetricError);
        }

        var mercName:String = String(merc[1]);

        // WebView 面板管理 UI 刷新（JS 端 hire 回包后 requestSnapshot 已重新拉取列表），
        // 不调用 Flash 排列佣兵图标()：避免 gotoAndStop + attachMovie 帧脚本干扰
        // PanelHost 的 close 恢复序列，导致关闭面板后鼠标阻塞。

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            mercName: mercName,
            goldRemaining: Number(_root.金钱),
            kpointRemaining: Number(_root.虚拟币),
            goldPrice: goldPrice,
            kPrice: kPrice
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleRevive — 消耗 1 枚复活币复活阵亡佣兵
    // 复活后回到休息位（0）而非直接出战：玩家自行决定何时再派出，
    // 也避免在战斗图里把人直接拉进场。
    // ═══════════════════════════════════════════════════════════
    public static function handleRevive(params:Object):Void {
        var callId = params.callId;
        var mercIndex:Number = Number(params.mercIndex);

        if (isNaN(mercIndex) || mercIndex < 0) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "invalid_index" });
            return;
        }

        var merc:Array = _root.同伴数据[mercIndex];
        if (merc == undefined || merc[0] == undefined) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "merc_not_found" });
            return;
        }

        if (Number(_root.佣兵是否出战信息[mercIndex]) != -1) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "not_dead" });
            return;
        }

        // 扣 1 枚复活币（材料栏权威扣减；不足时 singleSubmit 返回 false）
        if (!ItemUtil.singleSubmit("复活币", 1, {
                source:"mercenary_service", reason:"revive"
            })) {
            sendResponse({
                task: "merc_response",
                callId: callId,
                success: false,
                error: "no_revive_coin",
                reviveCoins: Number(ItemUtil.getTotal("复活币")) || 0
            });
            return;
        }

        _root.佣兵是否出战信息[mercIndex] = 0;
        // 写 佣兵是否出战信息 + 扣材料均 save-relevant，必须标脏
        org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            mercIndex: mercIndex,
            mercName: String(merc[1]),
            reviveCoins: Number(ItemUtil.getTotal("复活币")) || 0
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handleEquipTooltip — 装备富文本 tooltip
    // 注意：不能委托 ArenaPanelService，因为后者发 arena_response 而非 merc_response
    // ═══════════════════════════════════════════════════════════
    public static function handleEquipTooltip(params:Object):Void {
        var callId = params.callId;
        var raw:String = String(params.raw || params.name || "");
        var equipLevel:Number = Number(params.level);

        if (raw == "") {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "invalid_raw" });
            return;
        }

        var item:BaseItem = BaseItem.createFromString(raw);
        if (item == undefined || item == null) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "item_not_found", itemName: raw });
            return;
        }

        if (!isNaN(equipLevel) && equipLevel > 0) item.value.level = equipLevel;

        var tooltip:Object = InventoryPanelService.buildTooltipProjection(item);
        if (tooltip == null || tooltip.success !== true) {
            sendResponse({
                task: "merc_response",
                callId: callId,
                success: false,
                error: tooltip != null && tooltip.error != undefined ? tooltip.error : "tooltip_failed",
                itemName: raw
            });
            return;
        }

        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            itemName: tooltip.itemName,
            displayname: tooltip.displayname,
            descHTML: tooltip.descHTML,
            introHTML: tooltip.introHTML,
            tooltipInput: tooltip.tooltipInput
        });
    }

    // ═══════════════════════════════════════════════════════════
    // handlePanelOpen / handlePanelClose
    // ═══════════════════════════════════════════════════════════
    public static function handlePanelOpen(params:Object):Void {
        // 旧 Flash 佣兵信息界面(Symbol 923 簇) 已退役删除，无需再隐藏。保留空 handler 以兼容
        // 既有 mercPanelOpen gameCommand 注册（web 面板打开时调用，现为 no-op）。
    }

    public static function handlePanelClose(params:Object):Void {
        // WebView 面板关闭后，不刷新 Flash UI（避免 gotoAndStop + attachMovie
        // 帧脚本触发副作用阻塞 Flash 线程）。如有需要，玩家下次打开面板时 snapshot 会同步最新状态。
    }

    // ═══════════════════════════════════════════════════════════
    // 佣兵装备托管（一期）—— 薄 handler → MercLoadoutService → sendResponse。
    // 写命令成功响应带新鲜 loadout 投影 + inventorySnapshot，Web 无需二次拉取即可对账。
    // 设计见 docs/佣兵装备托管-设计-2026-08-23.md §3/§4。
    // ═══════════════════════════════════════════════════════════
    public static function handleLoadoutDeliver(params:Object):Void {
        handleLoadoutWrite("deliver", params);
    }

    public static function handleLoadoutReplace(params:Object):Void {
        handleLoadoutWrite("replace", params);
    }

    public static function handleLoadoutWithdraw(params:Object):Void {
        handleLoadoutWrite("withdraw", params);
    }

    public static function handleLoadoutSuppress(params:Object):Void {
        handleLoadoutWrite("suppress", params);
    }

    private static function handleLoadoutWrite(operation:String, params:Object):Void {
        var callId = params.callId;
        var mercIndex:Number = Number(params.mercIndex);
        var result:Object;
        if (operation == "deliver") {
            result = MercLoadoutService.deliver(mercIndex, params.mercId, params.slotKey,
                params.expectedLoadoutRevision, params.source);
        } else if (operation == "replace") {
            result = MercLoadoutService.replace(mercIndex, params.mercId, params.slotKey,
                params.expectedLoadoutRevision, params.source);
        } else if (operation == "suppress") {
            result = MercLoadoutService.setSlotSuppressed(mercIndex, params.mercId, params.slotKey,
                params.expectedLoadoutRevision, params.suppressed);
        } else {
            result = MercLoadoutService.withdraw(mercIndex, params.mercId, params.slotKey,
                params.expectedLoadoutRevision);
        }
        if (result == null || result.success !== true) {
            sendResponse({
                task: "merc_response", callId: callId, success: false, operation: operation,
                error: (result == null ? "unknown" : String(result.error))
            });
            return;
        }
        var merc:Array = _root.同伴数据[mercIndex];
        var resp:Object = {
            task: "merc_response",
            callId: callId,
            success: true,
            operation: operation,
            mercIndex: mercIndex,
            slotKey: String(params.slotKey),
            loadoutRevision: Number(result.loadoutRevision),
            loadout: MercLoadoutService.buildLoadoutProjection(merc, mercIndex),
            inventorySnapshot: InventoryPanelService.buildExternalSnapshot("背包", 0, 50)
        };
        if (operation == "suppress") {
            resp.suppressed = result.suppressed === true;
        }
        sendResponse(resp);
    }

    // candidates 响应带 loadoutRevision（设计 §4）；快照按需单发，不随轮签发背包 lease。
    public static function handleLoadoutCandidates(params:Object):Void {
        var callId = params.callId;
        var check:Object = resolveMercForLoadout(params);
        if (check.success !== true) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: String(check.error) });
            return;
        }
        var result:Object = MercLoadoutService.buildCandidates(check.merc, params.slotKey, params.scope);
        if (result == null || result.success !== true) {
            sendResponse({ task: "merc_response", callId: callId, success: false,
                error: (result == null ? "unknown" : String(result.error)) });
            return;
        }
        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            mercIndex: check.mercIndex,
            slotKey: String(params.slotKey),
            scope: String(result.scope),
            loadoutRevision: Number(result.loadoutRevision),
            candidates: result.candidates
        });
    }

    // tooltip 响应为 buildTooltipProjection 键（itemName/displayname/iconName/itemType/tooltipInput）。
    public static function handleLoadoutTooltip(params:Object):Void {
        var callId = params.callId;
        var check:Object = resolveMercForLoadout(params);
        if (check.success !== true) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: String(check.error) });
            return;
        }
        var result:Object = MercLoadoutService.buildSlotTooltip(check.merc, params.slotKey, params.source);
        if (result == null || result.success !== true) {
            sendResponse({ task: "merc_response", callId: callId, success: false,
                error: (result == null ? "unknown" : String(result.error)) });
            return;
        }
        sendResponse({
            task: "merc_response",
            callId: callId,
            success: true,
            mercIndex: check.mercIndex,
            slotKey: String(params.slotKey),
            itemName: String(result.itemName),
            displayname: String(result.displayname),
            iconName: String(result.iconName),
            itemType: String(result.itemType),
            descHTML: result.descHTML,
            introHTML: result.introHTML,
            tooltipInput: result.tooltipInput
        });
    }

    // 读命令共享的佣兵解析：invalid_index / merc_not_found / merc_id_mismatch（带 mercId 时校验）。
    private static function resolveMercForLoadout(params:Object):Object {
        var mercIndex:Number = Number(params.mercIndex);
        if (isNaN(mercIndex) || mercIndex < 0) return {success:false, error:"invalid_index"};
        var merc:Array = _root.同伴数据 == undefined ? undefined : _root.同伴数据[mercIndex];
        if (merc == undefined || merc[0] == undefined) return {success:false, error:"merc_not_found"};
        if (params.mercId != undefined && String(params.mercId) != ""
                && String(merc[2]) != String(params.mercId)) {
            return {success:false, error:"merc_id_mismatch"};
        }
        return {success:true, merc:merc, mercIndex:mercIndex};
    }

    // ═══════════════════════════════════════════════════════════
    // countCompanions — 统计 [0,佣兵个数限制) 内有效佣兵数（同伴数据[i][0] 非 undefined）
    // 作为 _root.同伴数 的权威重算口径，杜绝 同伴数 与 同伴数据 发散（issue #7 bug1）。
    // 与 MercCensus/removeMerc 的有效项判据一致：等级列 [0] 非 undefined。
    // ═══════════════════════════════════════════════════════════
    public static function countCompanions():Number {
        var data:Array = _root.同伴数据;
        if (data == undefined) return 0;
        var cap:Number = Number(_root.佣兵个数限制) || 0;
        var c:Number = 0;
        for (var i:Number = 0; i < cap; i++) {
            var m:Array = data[i];
            if (m != undefined && m[0] != undefined) c++;
        }
        return c;
    }

    // ═══════════════════════════════════════════════════════════
    // buildMercSummary — 序列化单个佣兵（含装备信息）
    // 与 ArenaPanelService.buildOpponentSummary 同构
    // ═══════════════════════════════════════════════════════════
    private static function buildMercSummary(merc:Array, slotIndex:Number):Object {
        var mercLevel:Number = Number(merc[0]);
        var mercName:String = String(merc[1]);
        var mercId:String = String(merc[2]);
        // 装备托管一期：有效装备视图——托管槽为冻结克隆（BaseItem），其余槽为预设字符串；
        // 手雷槽（16）不开放托管，维持原样。设计 §4：equips 按有效装备投影。
        var spawnLoadout:Object = MercLoadoutService.buildSpawnLoadout(merc);
        var defaultEquipLevel:Number = DressupInitializer.getEquipmentDefaultLevel(mercLevel, spawnLoadout["颈部装备"]);

        var equips:Array = [];
        for (var slot:Number = 6; slot <= 16; slot++) {
            var raw = merc[slot];
            var custodyItem:BaseItem = null;
            if (slot <= 15) {
                var resolved = spawnLoadout[MercLoadoutService.slotUseKey(slot)];
                if (resolved instanceof BaseItem) custodyItem = resolved;
                else raw = resolved;
            }
            var item;
            if (custodyItem != null) {
                item = custodyItem;
            } else {
                if (raw == undefined || String(raw) == "" || String(raw) == "null") continue;
                item = BaseItem.createFromString(raw);
                if (item == undefined || item == null) continue;
            }

            // 托管克隆自带冻结强化度；预设槽维持默认强化口径
            var lvl:Number;
            if (custodyItem != null) {
                lvl = (item.value != undefined && Number(item.value.level) > 1) ? Number(item.value.level) : 1;
            } else {
                lvl = (item.value != undefined && item.value.level > 1) ? Number(item.value.level) : defaultEquipLevel;
                item.value.level = lvl;
            }
            var brief:Object = MercLoadoutService.buildItemBrief(item);
            brief.slot = slot;
            brief.raw = custodyItem != null ? String(item.name) : String(raw);
            brief.level = lvl;
            equips.push(brief);
        }

        // 性别列实际是字符串："男"/"女"（MercLibrary.loadFromList 原样存入
        // mercenaries.json 的 gender 字段；旧存档另有 "主角-男"/"主角-女" 遗留形态）。
        // 旧实现按 1/"1" 判男 → 全员误判为女。数字形态仅作兜底保留。
        var g:String = String(merc[17]);
        var gender:String = (g == "男" || g == "主角-男" || g == "1" || merc[17] == 1) ? "男" : "女";

        var personality:Object = buildPersonality(merc, mercName, mercLevel);

        return {
            slotIndex:   slotIndex,
            name:        mercName,
            id:          mercId,
            level:       mercLevel,
            gender:      gender,
            height:      Number(merc[3]) || 0,
            face:        String(merc[4] || ""),
            hair:        String(merc[5] || ""),
            equips:      equips,
            loadout:     MercLoadoutService.buildLoadoutProjection(merc, slotIndex),
            personality: serializePersonality(personality),
            skills:      buildSkills(mercName, mercLevel, buildEffectiveSkillView(merc, spawnLoadout), personality)
        };
    }

    // buildSkills 装备组合预估用有效视图（设计 §4）：merc.slice() 替换 12..15 为
    // 有效名称（托管槽用冻结克隆名，预设槽保持原字符串），保持技能估算与实战一致。
    private static function buildEffectiveSkillView(merc:Array, spawnLoadout:Object):Array {
        var view:Array = merc.slice();
        for (var slot:Number = 12; slot <= 15; slot++) {
            var resolved = spawnLoadout[MercLoadoutService.slotUseKey(slot)];
            view[slot] = (resolved instanceof BaseItem) ? String(resolved.name) : resolved;
        }
        return view;
    }

    // buildPersonality — 重算佣兵人格六维（仅展示用）
    // 与 单位函数_fs_aka_玩家模板迁移.as 配置人形怪AI 的 aiSeed 算法严格同构：
    // seed = 等级 起步 → 名字逐字符 seed*31+charCode → &0x7FFFFFFF，
    // 再走 _root.生成随机人格（确定性 LCG）。不调 计算AI参数（派生参数面板用不到）。
    // mercenaries.json personality 覆写（merc[19].性格）在此合并，与战斗侧 配置人形怪AI
    // 的数据侧覆写读同一份 merc[19]，避免面板六维雷达与 AI 实际行为两套人格。
    // ═══════════════════════════════════════════════════════════
    // public：角斗场面板 (ArenaPanelService) 复用同一份人格重算，避免「两套种子」漂移
    public static function buildPersonality(merc:Array, mercName:String, mercLevel:Number):Object {
        var seed:Number = mercLevel;
        for (var i:Number = 0; i < mercName.length; i++) {
            seed = seed * 31 + mercName.charCodeAt(i);
        }
        seed = seed & 0x7FFFFFFF;
        var personality:Object = _root.生成随机人格(seed);
        MercLibrary.mergePersonalityTraits(personality, merc[19].性格);
        return personality;
    }

    // 序列化人格为有序数组（固定维度顺序，JSON 键保持 ASCII）
    private static function serializePersonality(p:Object):Array {
        var dims:Array = ["勇气", "技术", "经验", "反应", "智力", "谋略"];
        var traits:Array = [];
        for (var i:Number = 0; i < dims.length; i++) {
            var v:Number = Number(p[dims[i]]);
            if (isNaN(v)) v = 0;
            traits.push({ name: dims[i], value: Math.round(v * 100) / 100 });
        }
        return traits;
    }

    // ═══════════════════════════════════════════════════════════
    // buildSkills — 重算佣兵已学技能（仅展示用）
    // 招募生涯的显式技能直接复用同一运行时构建；普通佣兵算法与
    // 单位函数_fs_aka_玩家模板迁移.as 主角函数.初始化可用技能 严格同构
    // （等级桶 + 装备组合预过滤 → LCG 抽技能 → 剩余点数随机强化）。
    // 命中 _root.技能缓存（实体已初始化过）时直接采用游戏内结果；
    // 未命中时本地重算且【不回写缓存】——若两边实现意外漂移，
    // 不能让面板的展示值污染战斗权威数据。
    // ═══════════════════════════════════════════════════════════
    // public：角斗场面板 (ArenaPanelService) 复用同一份技能重算（含 _root.技能缓存 命中优先）
    public static function buildSkills(mercName:String, mercLevel:Number, merc:Array, personality:Object):Array {
        var 技术值:Number = (personality && personality.技术) ? personality.技术 : 0;
        var 装备掩码:Number = (merc[15] ? 1 : 0) + ((merc[12] || merc[13] || merc[14]) ? 2 : 0);
        var 缓存键:String = org.flashNight.arki.merc.ArenaSkillCache.definitionKey(mercName, mercLevel, 装备掩码, 技术值);
        var learned:Array = merc[19] != null && merc[19].招募技能 != undefined
            ? org.flashNight.arki.scene.WastelandRecruitService.buildRuntimeSkills(merc[19].招募技能) : _root.技能缓存[缓存键];
        if (learned == undefined) {
            learned = computeSkillList(mercName, mercLevel, merc, personality);
        }

        var out:Array = [];
        for (var i:Number = 0; i < learned.length; i++) {
            var sk:Object = learned[i];
            out.push({
                name:     String(sk.技能名),
                level:    Number(sk.技能等级) || 1,
                type:     String(sk.类型),
                trait:    String(sk.功能),
                cooldown: Number(sk.冷却) || 0,
                cost:     Number(sk.消耗) || 0,
                unlock:   Number(sk.限制) || 0
            });
        }
        return out;
    }

    private static function computeSkillList(mercName:String, mercLevel:Number, merc:Array, personality:Object):Array {
        var 主角函数:Object = _root.主角函数;
        var 技能表:Array = 主角函数.人形怪技能表;
        if (技能表 == undefined) return [];

        var 可学技能数:Number = 3 + ((mercLevel / 5) >> 0);

        // 装备组合: 0=无刀无枪, 1=有刀无枪, 2=无刀有枪, 3=有刀有枪
        // （注意：取自 mercData 原始装备列；若实体初始化时被默认装备链改写过，
        //   组合可能与战斗实测有出入，仅作展示预估。）
        var 有刀:Number = merc[15] ? 1 : 0;
        var 有枪:Number = (merc[12] || merc[13] || merc[14]) ? 2 : 0;
        var 装备组合:Number = 有刀 + 有枪;

        // 种子（同 初始化可用技能：等级 + 名字字符码累加）
        var 种子:Number = mercLevel;
        for (var ci:Number = 0; ci < mercName.length; ci++) {
            种子 += mercName.charCodeAt(ci);
        }

        var LCG_A:Number = 1664525;
        var LCG_C:Number = 1013904223;
        var LCG_M:Number = 4294967296;

        var 技能点总数:Number = _root.计算技能点数总和(mercLevel);
        if (personality && personality.技术) {
            技能点总数 = Math.round(技能点总数 * (1 + personality.技术));
        }

        var 桶最大等级:Number = 主角函数.技能等级桶最大等级;
        var 查询等级:Number = mercLevel > 桶最大等级 ? 桶最大等级 : mercLevel;
        var 预过滤索引:Array = 主角函数.装备技能桶[查询等级][装备组合];
        if (预过滤索引 == undefined) return [];

        var 可用技能表:Array = 预过滤索引.slice(0);
        var 可用技能强化表:Array = [];
        var 已学技能表:Array = [];
        var 可用长度:Number;
        var 随机索引:Number;
        var 最后索引:Number;
        var 原始技能:Object;
        var 点数:Number;

        while (可学技能数 > 0 && (可用长度 = 可用技能表.length) > 0) {
            种子 = (LCG_A * 种子 + LCG_C) % LCG_M;
            随机索引 = (种子 / LCG_M * 可用长度) >> 0;

            var 待检测技能索引:Number = 可用技能表[随机索引];
            最后索引 = 可用长度 - 1;
            if (随机索引 != 最后索引) {
                可用技能表[随机索引] = 可用技能表[最后索引];
            }
            可用技能表.pop();

            原始技能 = 技能表[待检测技能索引];
            点数 = 原始技能.点数;

            if (技能点总数 >= 点数) {
                可用技能强化表.push({
                    技能名: 原始技能.技能名,
                    点数: 点数,
                    冷却: 原始技能.冷却,
                    消耗: 原始技能.消耗,
                    限制: 原始技能.限制,
                    类型: 原始技能.类型,
                    功能: 原始技能.功能,
                    技能等级: 1
                });
                可学技能数--;
                技能点总数 -= 点数;
            }
        }

        var 待强化技能:Object;
        var 强化点数:Number;

        while (技能点总数 > 0 && (可用长度 = 可用技能强化表.length) > 0) {
            种子 = (LCG_A * 种子 + LCG_C) % LCG_M;
            随机索引 = (种子 / LCG_M * 可用长度) >> 0;

            待强化技能 = 可用技能强化表[随机索引];
            强化点数 = 待强化技能.点数;

            if (技能点总数 >= 强化点数 && 待强化技能.技能等级 < 10) {
                待强化技能.技能等级 += 1;
                技能点总数 -= 强化点数;
            } else {
                最后索引 = 可用长度 - 1;
                if (随机索引 != 最后索引) {
                    可用技能强化表[随机索引] = 可用技能强化表[最后索引];
                }
                已学技能表.push(待强化技能);
                可用技能强化表.pop();
            }
        }

        var 强化表长度:Number = 可用技能强化表.length;
        for (var ri:Number = 0; ri < 强化表长度; ri++) {
            已学技能表.push(可用技能强化表[ri]);
        }

        return 已学技能表;
    }

    // ═══════════════════════════════════════════════════════════
    // 世界内雇佣（佣兵）—— 旧 Symbol 2035(_root.佣兵确认面板) 的 web 等价。
    //   入口严格 NPC 交互：Symbol 1770 bt2（NPC 有 佣兵数据）→ openWebHire({npcId})。
    //   权威读 openWebHire 时 stash 的 _root._pendingHire 数据快照（NPC 可能已超时离场，web 不传金额/数据）。
    //   定价/出战与 roster handleHire 不同——见设计 §4，逐字复刻 Symbol 2035。
    // ═══════════════════════════════════════════════════════════

    // openWebHire（AS2 内部）：stash 权威 NPC + 据 宠物数据 判 kind + 发 panel_request 开 team 面板。
    // pet 也走这里（kind="pet"，确认时由 PetPanelService.handleWorldAdopt 写）。
    public static function handleOpenWebHire(params:Object):Void {
        var npcId = (params != undefined) ? params.npcId : undefined;
        if (npcId == undefined) return;
        var npc:Object = _root.gameworld[npcId];
        if (npc == undefined || npc.佣兵数据 == undefined) return;
        if (_root.server == undefined || _root.server.sendSocketMessage == undefined) return;
        // stash NPC 数据快照（不只 npcId）：可雇 NPC 有寿命，会自行 despawn（MecenaryBehavior 超时删除）。
        // team 面板现已随 webPanelPause 暂停游戏（despawn 计时同冻，离场窗口基本消除），但仍 stash 数据快照
        // 防御性兜底——复刻旧 Symbol 2035：survive despawn + 进图时 NPC 没了就落玩家位（雇佣佣兵:199-208）。
        // 仍 stash 数据本身（不信 web），安全姿态不变。
        _root._pendingHire = {
            npcId: npcId,
            merc: npc.佣兵数据,
            pet: (npc.宠物数据 != undefined ? npc.宠物数据 : null),
            雇佣价格: npc.雇佣价格
        };
        var kind:String = (npc.宠物数据 != undefined && npc.宠物数据 != null) ? "pet" : "merc";
        sendResponse({
            task: "panel_request",
            panel: "team",
            source: "npc_hire",
            initData: { view: "hire", kind: kind, npcId: npcId, initialTab: (kind == "pet" ? "partner" : "mercenary"), detail: buildHireDetail(npc, kind) }
        });
    }

    // 世界内雇佣展示明细（只读，随 panel_request initData 下发供 web 渲染确认卡）。
    // 门控/价格仅 UX；真门控+扣费在 handleWorldHire/handleWorldAdopt（web 不可信）。
    private static function buildHireDetail(npc:Object, kind:String):Object {
        var isEasy:Boolean = (_root.isEasyMode != undefined) ? _root.isEasyMode() : false;
        var gold:Number = Number(_root.金钱) || 0;
        if (kind == "pet") {
            var petData:Array = npc.宠物数据;
            var petId = (petData != undefined) ? petData[0] : undefined;
            var petDef:Object = (petId != undefined && _root.宠物库 != undefined) ? _root.宠物库[petId] : undefined;
            var pGold:Number = Number(npc.雇佣价格) || 0;
            return {
                kind: "pet",
                petId: (petId != undefined ? Number(petId) : 0),   // web 用 assets/pets/pet_<petId>.png 渲染图标
                name: (petDef != undefined ? String(petDef.Name) : String(petData[1])),
                level: (petData != undefined ? Number(petData[1]) : 0),
                identifier: (petDef != undefined ? String(petDef.Identifier) : ""),
                goldPrice: pGold,
                affordGold: gold >= pGold,
                slotsFull: !hasEmptyPetSlot()
            };
        }
        var merc:Array = npc.佣兵数据;
        // 富卡数据（脸/发/装备/技能/性格）= 与 handleSnapshot 同源 buildMercSummary，供 web 用真·战队卡渲染。
        var s:Object = buildMercSummary(merc, -1);   // slotIndex=-1：尚未入列（无 deployed/dead）
        s.kind = "merc";
        s.goldPrice = mercWorldGoldPrice(merc);
        s.kPrice = 0;                                 // 世界内雇佣无 K点
        // levelGap = 世界内雇佣特有「低等级限高级」门（结算:160），AS2 权威算；
        // slots/gold 门由 web 按实时 snapshot 复算（解雇后自动解禁），故不在此下发。
        s.levelGap = (Number(_root.等级) + 5 < Number(merc[0]) && Number(_root.等级) < 20 && !isEasy);
        return s;
    }

    // 世界内雇佣金币价（复刻 刷新佣兵数据:41-68）：base[18] × 口才折扣。
    // buildHireDetail(UX) 与 handleWorldHire(扣费) 共用，杜绝展示价/扣费价分叉。
    private static function mercWorldGoldPrice(merc:Array):Number {
        var g:Number = Number(merc[18]);
        if (_root.主角被动技能.口才 && _root.主角被动技能.口才.启用) {
            g = g * (1 - _root.主角被动技能.口才.等级 * 0.02);
        }
        return Math.floor(g);
    }

    private static function hasEmptyPetSlot():Boolean {
        var info:Array = _root.宠物信息;
        if (info == undefined) return false;
        for (var i:Number = 0; i < info.length; i++) {
            if (info[i] == undefined || info[i].length == 0) return true;
        }
        return false;
    }

    // mercWorldHire（写）：复刻 Symbol 2035 刷新佣兵数据:39-71（定价）+ 结算:129-169（门控）
    //   + 雇佣佣兵:171-244（扣费/写槽/spawn/删NPC）。web 仅 confirm，金额/数据全 AS2 权威。
    public static function handleWorldHire(params:Object):Void {
        var callId = params.callId;
        // 权威读 stash 的数据快照（NPC 可能已超时 despawn；数据在 stash 里 survive，不信 web）
        var stash:Object = _root._pendingHire;
        if (stash == undefined || stash.merc == undefined) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "npc_gone" });
            return;
        }
        var merc:Array = stash.merc;

        // 定价（复刻 刷新佣兵数据:41-68）：金币 = floor(merc[18] * 口才折扣)，世界内无 K点。
        // 与 buildHireDetail 的 UX 展示价共用 mercWorldGoldPrice，杜绝分叉。
        var goldPrice:Number = mercWorldGoldPrice(merc);

        // 门控（复刻 结算:131-164 merc 分支：个数限制 → 低等级限高级 → 金钱）
        var isEasy:Boolean = (_root.isEasyMode != undefined) ? _root.isEasyMode() : false;
        if (countCompanions() >= (Number(_root.佣兵个数限制) || 0)) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "slots_full" });
            return;
        }
        if (Number(_root.等级) + 5 < Number(merc[0]) && Number(_root.等级) < 20 && !isEasy) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "level_gap" });
            return;
        }
        if (Number(_root.金钱) < goldPrice) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "insufficient_gold", goldPrice: goldPrice, currentGold: Number(_root.金钱) });
            return;
        }

        // 选空槽 [0,佣兵个数限制)（复刻 雇佣佣兵:187-198 的空槽语义，用 countCompanions 同源的健壮判空）
        var worldCompanionData:Array = _root.同伴数据;
        if (worldCompanionData == undefined) worldCompanionData = [];
        var worldDeployData:Array = _root.佣兵是否出战信息;
        if (worldDeployData == undefined) worldDeployData = [];
        var maxSlots:Number = Number(_root.佣兵个数限制) || 0;
        var slot:Number = -1;
        for (var s:Number = 0; s < maxSlots; s++) {
            var occ:Array = worldCompanionData[s];
            if (occ == undefined || occ[0] == undefined) { slot = s; break; }
        }
        if (slot == -1) {
            sendResponse({ task: "merc_response", callId: callId, success: false, error: "slots_full" });
            return;
        }

        // 扣费、写槽与可雇池迁移先形成一个权威事务事实。旧的 买佣兵 回调可能抛错；
        // 异常时按当前余额提交真实损失，避免半开事务或“已扣款但零播报”。
        var assetContext:Object = {
            source:"mercenary_service", reason:"world_hire", mergeScope:"operation"
        };
        var worldHireSnapshot:Object = captureMercTransactionState();
        var assetTransaction:Object =
            org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
        var moneyBeforeWorldHire:Number = Number(_root.金钱);
        try {
            // 存档不可用时必须在扣费/写槽前失败；扣费 finally 固化精确 loss。
            PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
            if (_root.同伴数据 == undefined) _root.同伴数据 = worldCompanionData;
            if (_root.佣兵是否出战信息 == undefined) {
                _root.佣兵是否出战信息 = worldDeployData;
            }
            try {
                _root.金钱 -= goldPrice;
            } finally {
                org.flashNight.arki.item.PlayerAssetTransaction.recordCurrencyDeltas(
                    Number(_root.金钱) - moneyBeforeWorldHire, 0, assetContext);
            }
            // standalone 生产闭包没有 `_root.买佣兵` producer；roster/deploy/pool
            // authority 均由下方显式写完成，故不在扣款 finality 窗口调用孤儿 hook。
            _root.同伴数据[slot] = merc;
            _root.佣兵是否出战信息[slot] = 1;   // ⚠ 世界内雇佣默认出战（=1），与 roster handleHire(=0) 不同
            _root.同伴数 = countCompanions();

            // 颈部装备老项链 → 军牌映射（复刻 雇佣佣兵:209-216）
            if (merc[11] == "角斗高手项链") merc[11] = "战斗专家军牌";
            else if (merc[11] == "角斗王者项链") merc[11] = "战斗狂人军牌";

            // 从可雇佣兵池移除（复刻 雇佣佣兵:217-232）。世界入口拿到的是 createMercData 的副本，
            // 它的 [2] 已被改写，必须按副本登记的 库记录id 去移池里那条库记录；否则雇过的人仍留在
            // 池里、能被反复刷出来重复雇佣。杂交体不消耗基底记录（是否杂交 为 true 即整段跳过）。
            // 旧档副本没有 库记录id，libraryId 为空 → spliceFromPool 直接返回 false，行为同修复前。
            var hireMeta:Object = merc[19];
            if (hireMeta && hireMeta.是否杂交 == false) {
                var libraryId = (hireMeta.世界副本 === true) ? hireMeta.库记录id : merc[2];
                var removedFromPool:Boolean = spliceFromPool(_root.可雇佣兵, merc, libraryId);
                if (hireMeta.隐藏) spliceFromPool(_root.隐藏的可雇佣兵, merc, libraryId);
                // 池长度变了：门口/进场刷新用的加权缓存是按旧长度算的，不失效就能抽到越界索引
                // （createMercData 拿到 undefined 后静默不刷），且 splice 点之后权重整体错位一格。
                if (removedFromPool) MercSpawner.invalidateIndexCache();
            }

        } catch (worldHireError) {
            var worldHireRestored:Boolean = restoreMercTransactionState(
                worldHireSnapshot);
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                assetTransaction, !worldHireRestored);
            throw worldHireError;
        }
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);

        notifyCompanionStats();
        // 成就记账（对齐 handleHire 埋点 #12）
        try {
            if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
                org.flashNight.arki.achievement.AchievementMetrics.record("佣兵雇佣次数", 1);
                org.flashNight.arki.achievement.AchievementMetrics.record("佣兵雇佣花费金币", goldPrice);
            }
        } catch (worldHireMetricError) {
            trace("[MercPanelService] post-commit world hire metric failed: "
                + worldHireMetricError);
        }

        // 权威招募已提交；先清 one-shot stash，任何场景投影异常都不能重放扣款/落槽。
        _root._pendingHire = undefined;

        // 世界 spawn + 删 NPC（复刻 雇佣佣兵:199-237；AS2 独占，web 做不到）。
        // ⚠ 字段名须与 Symbol 2035:234 attachMovie 逐一对齐，漏字段 = 单位渲染缺件。
        // NPC 还在 → 落其位 + removeMovieClip；已超时离场 → 落玩家位、跳过 remove（复刻 雇佣佣兵:199-208 兜底）。
        var npc:Object = undefined;
        var npcAlive:Boolean = false;
        var worldHireRefreshDeferred:Boolean = false;
        try {
            npc = stash.npcId != undefined && _root.gameworld != undefined
                ? _root.gameworld[stash.npcId] : undefined;
            npcAlive = npc != undefined && npc._x != undefined;
            var fallbackHero:Object = _root.gameworld[_root.控制目标];
            var posX:Number = npcAlive ? npc._x : fallbackHero._x;
            var posY:Number = npcAlive ? npc._y : fallbackHero._y;
            var spawnedMerc:Object = _root.gameworld.attachMovie(
                "主角-男", "同伴" + slot, _root.gameworld.getNextHighestDepth(), {
                _x: posX, _y: posY, 用户ID: merc[2], 是否为敌人: false,
                身高: merc[3], 名字: merc[1], 等级: merc[0], 脸型: merc[4],
                发型: merc[5], 头部装备: merc[6], 上装装备: merc[7],
                手部装备: merc[8], 下装装备: merc[9], 脚部装备: merc[10],
                颈部装备: merc[11], 长枪: merc[12], 手枪: merc[13],
                手枪2: merc[14], 刀: merc[15], 手雷: merc[16],
                性别: merc[17], 是否为佣兵: true
            });
            if (spawnedMerc == undefined) worldHireRefreshDeferred = true;
        } catch (worldHireSpawnError) {
            worldHireRefreshDeferred = true;
            trace("[MercPanelService] post-commit world hire spawn failed: "
                + worldHireSpawnError);
        }
        try {
            if (npcAlive) _root.gameworld[stash.npcId].removeMovieClip();
        } catch (worldHireNpcCleanupError) {
            worldHireRefreshDeferred = true;
            trace("[MercPanelService] post-commit world hire NPC cleanup failed: "
                + worldHireNpcCleanupError);
        }

        sendResponse({ task: "merc_response", callId: callId, success: true,
            hired: true, mercName: String(merc[1]), goldRemaining: Number(_root.金钱),
            refreshDeferred: worldHireRefreshDeferred });
    }

    /** 两个招募入口共享的 exact 领域快照；场景 spawn/NPC 清理均在 commit 后。 */
    private static function captureMercTransactionState():Object {
        var pending:Object = _root._pendingHire;
        return {
            assets:ItemUtil.capturePlayerAssetSnapshot(),
            companions:ObjectUtil.clone(_root.同伴数据),
            deployed:ObjectUtil.clone(_root.佣兵是否出战信息),
            companionCount:_root.同伴数,
            hirePool:ObjectUtil.clone(_root.可雇佣兵),
            hiddenHirePool:ObjectUtil.clone(_root.隐藏的可雇佣兵),
            pendingMerc:pending != undefined && pending != null
                ? ObjectUtil.clone(pending.merc) : undefined
        };
    }

    private static function restoreMercTransactionState(snapshot:Object):Boolean {
        if (snapshot == null) return false;
        try {
            _root.同伴数据 = ObjectUtil.clone(snapshot.companions);
            _root.佣兵是否出战信息 = ObjectUtil.clone(snapshot.deployed);
            _root.同伴数 = snapshot.companionCount;
            _root.可雇佣兵 = ObjectUtil.clone(snapshot.hirePool);
            _root.隐藏的可雇佣兵 = ObjectUtil.clone(snapshot.hiddenHirePool);
            if (_root._pendingHire != undefined && _root._pendingHire != null
                    && snapshot.pendingMerc != undefined) {
                _root._pendingHire.merc = ObjectUtil.clone(snapshot.pendingMerc);
            }
        } catch (mercRestoreError) {
            trace("[MercPanelService] merc authority snapshot restore failed: "
                + mercRestoreError);
            return false;
        }
        return ItemUtil.restorePlayerAssetSnapshot(snapshot.assets);
    }

    // 可雇佣兵池移除：按 名字[1]+用户ID 匹配（复刻 雇佣佣兵:218-220 / 225-227）。
    // libraryId 由调用方给定：世界 NPC 持有的是 createMercData 的副本，自己的 [2] 已被改写，
    // 只有副本登记的 库记录id 能对回池里那条库记录；直接持有库记录的调用方传 merc[2]。
    // 返回是否真的移除了一条——只有真移走了才需要失效刷新权重缓存。
    private static function spliceFromPool(pool:Array, merc:Array, libraryId):Boolean {
        if (pool == undefined || libraryId == undefined) return false;
        for (var i:Number = 0; i < pool.length; i++) {
            if (pool[i][1] == merc[1] && pool[i][2] == libraryId) { pool.splice(i, 1); return true; }
        }
        return false;
    }

    // ═══════════════════════════════════════════════════════════
    // sendResponse — 发送 JSON 回包到 C#
    // ═══════════════════════════════════════════════════════════
    private static function sendResponse(resp:Object):Void {
        // 响应可含用户可编辑自由文本：统一走 stringifySafe 标准转义出口。
        _root.server.sendSocketMessage(_json.stringifySafe(resp));
    }
}
