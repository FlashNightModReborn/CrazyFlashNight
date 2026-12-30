import org.flashNight.arki.unit.UnitComponent.Dressup.SkinReadyClass;

/**
 * DressupReferenceManager - 装扮引用配置（运行时）
 *
 * 接管 _root.装备引用配置 的实现。_root 接口（配置装扮 / 刷新所有装扮）
 * 由 单位函数_fs_装备引用配置.as 以函数桥接形式赋值，参见该 shim。
 *
 * ============================================================================
 * 事件通道
 * ============================================================================
 *
 * 【同步通道】placement-ready 时刻 — 默认选这个
 *   key = referenceName（如 "刀_引用"）
 *   触发：attach 完成后立即 publish — 仍在调用 attach 的脚本栈内，**当帧 render 之前**
 *   可信读：unit[refName] 引用本身、其 _x/_y/_visible/_parent；
 *           递归 placement 子树（含 grand-placement，如 saber.刀口位置3）的内置属性
 *           （_x/_y/_visible/_xscale）和 MovieClip 内置方法（gotoAndStop / localToGlobal）
 *   订阅方写：unit.syncRefs[refName] = true; unit.dispatcher.subscribe(...)
 *           或 DressupSubscriber.onPlacement(unit, refName, fn)
 *
 * 【Deferred 通道】load-fully-ready 时刻 — 仅在确实必要时选
 *   key = referenceName + ":ready"（如 "刀_引用:ready"）
 *   触发：load flush 阶段尾、setInterval(0)/enterFrame 之前 — **下一帧开头，render 之后**
 *         （比 sync 晚一帧物理时间，订阅方写 placement 子的属性会出现 1 帧视觉滞后）
 *   何时必须用：回调要读子 MC 在它自己 onClipEvent(load) 里**写入的字段**（如 child.弹药数 = N）
 *               或子 MC 的 onLoad 内**嵌套 attachMovie** 出来的孙级
 *   反例（不要选 deferred）：回调只读 placement 子树的内置属性 / 调 gotoAndStop 这些 —— 用 sync
 *   订阅方写：unit.syncRefs[refName + ":ready"] = true; unit.dispatcher.subscribe(...)
 *           或 DressupSubscriber.onReady(unit, refName, fn)
 *   实现：register-attach-unregister + SkinReadyClass.onLoad（详见 doConfig）
 *
 * 【组级 refresh 通道】
 *   key = "dressup:refreshed"
 *   触发：refreshAll 串行遍历完所有 entry 后 publish 一次
 *   订阅方约定：在引用同步回调里若 unit.dressupRefreshing === true，可
 *              选择跳过本次重算，由组级事件统一驱动。订阅方迁移自愿。
 *
 * 时序依据：agentsDoc/as2-load-timing.md
 *
 * 【活动 man 分支接管】
 *   某些非人形单位会在动作切换时整只替换 unit.man。Flash 可能在旧 holder 的
 *   _parent 尚未清空时先执行新 holder 的 load；若只用 _parent 判活，新视觉会被
 *   错分配到 referenceName#N，而生命周期仍驱动隐藏的旧规范引用。attach 会在确认
 *   新 holder 属于当前 unit.man 后清理同引用的旧 man 分支 entry。当前 man 内真实
 *   并存的多个 holder 仍按 #N 溢出，不改变双持/多肢体语义。
 *
 * ============================================================================
 * 性能基线 (2026-05-09) — DressupReferenceManagerTest.runBench()
 * ============================================================================
 *
 * 测试机：Intel i7-9750H @ 2.6/4.5GHz, 6C/12T, 32GB RAM, Win11 + Flash Player 20
 * 参考机：Steam Deck (AMD Aerith / Zen 2 @ 2.4/3.5GHz, 4C/8T)
 *        AVM1 单线程，Steam Deck 单核约本机 70–80% → 预期 per-call avg ×1.25–1.4
 *
 *   (baseline empty wrapper)                       avg=  2.5us
 *   doConfig (no deferred, no fallback)            avg= 16.8us  (净 ~14us)
 *   doConfig (deferred, real registerClass x2)     avg= 24.8us  (净 ~22us, Plan B 增量 ~8us)
 *   doConfig (female fallback, no deferred)        avg= 22.8us  (净 ~20us, fallback 增量 ~6us)
 *   attach (fresh unit, 1 attach)                  avg= 97.5us  (含 mock setup)
 *   refreshAll (11 entries, no deferred)           avg=186.6us  (~17us/entry)
 *
 * 注：bench 走 mock attachMovie，不含真实 Flash attachMovie 成本（经验值
 * ~0.5–2ms/次，约 100× 于本表数值）。本类逻辑优化是噪声，refresh 性能优化
 * 唯一有意义方向是减少 attachMovie 调用（diff-based refresh：skinConfig
 * 未变则跳过 doConfig）。
 *
 * Regression 用法：runBench() 后比对此表，单项 >1.5× 偏离即需调查。换基准
 * 机时按预期倍率折算后再比对。
 * ============================================================================
 */
import org.flashNight.arki.unit.Action.Shoot.GunModLayer;
import org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection;
import org.flashNight.arki.unit.Action.Shoot.GunPartRig;

class org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager {

    // A gun borrowing an empty blade slot is still one piece of equipment.
    // Its canonical blade reference can be hidden by the weapon script, but
    // a persistent back holder is a different placement. Keep real blades.
    private static function borrowedBackBlade(unit:MovieClip,entry:Object):Boolean {
        return entry!=null && entry.role=="backBlade" && unit.长枪!=null && unit.长枪===unit.刀 &&
            RuntimeEquipmentProjection.hasActiveAlias(unit,"刀","长枪");
    }

    private static function detachPlacement(identity:Object,skin:MovieClip):Void {
        if (identity!=null) {
            if ((identity.__gunWear!=null || identity.__staticGun!=null) && typeof GunModLayer!="undefined")
                GunModLayer.forget(identity);
            if (identity.__gunArt!=null) GunPartRig.releaseIdentity(identity);
        }
        // Legacy holders and old source ports may not own a lease.
        if (skin!=null && skin.__dressupPlacementIdentity===identity && skin.__gunParts!=null)
            org.flashNight.arki.unit.Action.Shoot.GunPartRig.release(skin);
    }

    // ====================================================================
    // Lookup tables（原 _root.装备引用配置 的 5 张表，全部下沉）
    // 表名英化；keys/values 保留中文——它们是外部依赖（unit 字段名、
    // unit.空手动作类型 取值、FLA library 名），不可改。
    // ====================================================================

    public static var fistModeExclusions:Object = {
        单臂巨拳: { 右下臂_引用: true },
        巨拳:     { 右下臂_引用: true, 左下臂_引用: true }
    };

    // 分件巨拳可按侧提供手部与下臂；未声明的部位沿用既有装扮。
    private static var splitFistParts:Object = {
        右手_引用:   { side: "right", suffix: "右手" },
        右下臂_引用: { side: "right", suffix: "右下臂" },
        左手_引用:   { side: "left", suffix: "左手" },
        左下臂_引用: { side: "left", suffix: "左下臂" }
    };

    // refDepths 是历史默认顺序（面具压发型）；当前头部装备声明
    // hairAbove=true 时 doConfig 互换两者的 attach 深度（发型压面具）。
    public static var refDepths:Object = {
        发型_引用: 1,
        面具_引用: 2
    };

    public static var femaleFallbacks:Object = {
        身体_引用:    "女变装-裸体身体",
        上臂_引用:    "女变装-裸体上臂",
        右下臂_引用:  "女变装-裸体右下臂",
        左下臂_引用:  "女变装-裸体左下臂",
        右手_引用:    "女变装-裸体右手",
        左手_引用:    "女变装-裸体左手",
        屁股_引用:    "女变装-裸体屁股",
        右大腿_引用:  "女变装-裸体右大腿",
        左大腿_引用:  "女变装-裸体左大腿",
        小腿_引用:    "女变装-裸体小腿",
        脚_引用:      "女变装-裸体脚"
    };

    public static var skinKeyOverrides:Object = {
        刀_引用:    "刀_装扮",
        刀2_引用:   "刀2_装扮",
        刀3_引用:   "刀3_装扮",
        长枪_引用:  "长枪_装扮",
        手枪_引用:  "手枪_装扮",
        手枪2_引用: "手枪2_装扮",
        手雷_引用:  "手雷_装扮"
    };

    public static var refNameAliases:Object = {
        小腿1_引用: "小腿_引用",
        脚1_引用:   "脚_引用",
        // The special forces' back holder has an independent reference but
        // the same weapon appearance as the hand. Do not alias its slot ref.
        长枪_背负_引用: "长枪_引用",
        上臂1_引用: "上臂_引用"
    };

    // ====================================================================
    // 内部：执行装扮配置（不进行注册，refreshAll 复用此函数避免重复注册）
    // ====================================================================

    public static function doConfig(mc:MovieClip, skinConfig:String,
            instanceName:String, referenceName:String, unit:MovieClip):MovieClip {

        var placement:Object = unit.dressupRegistry == undefined ? undefined
            : unit.dressupRegistry[referenceName + "@" + instanceName];
        // #N 区分同一部位的多个挂点；素材、女性底图与深度按原始部位查找。
        var authoredRef:String = placement ? placement.baseReferenceName : referenceName;
        var baseRefName:String = refNameAliases[authoredRef] || authoredRef;

        // AVM1 同名属性有时指向其他挂点，只移除本挂点的旧装扮。
        var previousSkin:MovieClip = mc[instanceName];
        var hadOwnedSkin:Boolean = previousSkin != undefined && previousSkin._parent === mc;
        if (hadOwnedSkin) {
            detachPlacement(previousSkin.__dressupPlacementIdentity,previousSkin);
            previousSkin.removeMovieClip();
        } else if (placement && placement.mc===mc && placement.identity!=null) {
            detachPlacement(placement.identity,null);
        }

        var splitPart:Object = splitFistParts[baseRefName];
        var splitDressup:String = splitPart ? unit.手部装备数据.data.splitFistDressup[splitPart.side] : null;
        if (splitDressup) {
            skinConfig = splitDressup + splitPart.suffix;
        } else if (unit.空手动作类型 == "巨拳" || unit.空手动作类型 == "单臂巨拳") {
            if (fistModeExclusions[unit.空手动作类型][baseRefName]) {
                // 与男女下臂的首次 load 一致：男性显示基本款，女性由巨拳素材覆盖。
                if (mc.基本款) mc.基本款._visible = unit.性别 != "女";
                unit[referenceName] = mc.基本款 || mc;
                // 保留登记供换回拳套时刷新。仅在撤销旧挂载时使 placement 索引失效。
                if (placement && placement.mc === mc && (hadOwnedSkin || placement.identity != undefined)) {
                    delete placement.identity;
                    unit.dressupPlacementVersion = (Number(unit.dressupPlacementVersion) || 0) + 1;
                }
                return null;
            }
        }

        // ============ Plan B-精准：deferred 通道 register-attach-unregister ============
        // 仅当订阅方注册了 deferred 通道时才走类绑定路径，未订阅 unit 零开销
        var deferredKey:String = referenceName + ":ready";
        var hasDeferred:Boolean = (unit.syncRefs[deferredKey] === true);
        var depth:Number = refDepths[baseRefName];
        // 逐件层级标记：当前头部装备声明 hairAbove=true 时互换 面具/发型 的
        // attach 深度（发型压面具）；缺省保持 refDepths 的历史顺序（面具压发型）。
        if ((baseRefName == "发型_引用" || baseRefName == "面具_引用")
                && unit.头部装备数据.hairAbove) {
            depth = refDepths[baseRefName == "发型_引用" ? "面具_引用" : "发型_引用"];
        }

        var skin:MovieClip;
        var nextIdentity:Object = placement ? {} : undefined;
        if (skinConfig) {
            if (hasDeferred) {
                Object.registerClass(skinConfig, SkinReadyClass);
                skin = mc.attachMovie(skinConfig, instanceName, depth,
                    { __unit: unit, __publishKey: deferredKey,
                      __placementIdentity: nextIdentity, __placementKey: referenceName + "@" + instanceName });
                Object.registerClass(skinConfig, null);
            } else {
                skin = mc.attachMovie(skinConfig, instanceName, depth);
            }
        }

        // 女性 fallback 处理（fallback 路径同样支持 deferred 通道）
        if (!skin && unit.性别 == "女") {
            var fallback:String = femaleFallbacks[baseRefName];
            if (fallback) {
                if (hasDeferred) {
                    Object.registerClass(fallback, SkinReadyClass);
                    skin = mc.attachMovie(fallback, instanceName, depth,
                        { __unit: unit, __publishKey: deferredKey,
                          __placementIdentity: nextIdentity, __placementKey: referenceName + "@" + instanceName });
                    Object.registerClass(fallback, null);
                } else {
                    skin = mc.attachMovie(fallback, instanceName, depth);
                }
            }
        }

        // FLA load 脚本只在首次穿装时隐藏基本款；原地刷新不会重跑 load。
        // 脱装/素材缺失时恢复基础肢体，重新穿装时隐藏，避免悬空或双层重叠。
        if (mc.基本款) mc.基本款._visible = !skin;

        // 引用始终有效：换装成功用皮肤子级，否则用基本款（与皮肤同层级）
        // Opt-in holders can declare authored skin scale (Cowboy's -80/80). Apply
        // before placement publication and on every refresh, not just first load.
        if (skin && isFinite(mc.__dressupSkinScaleX) && isFinite(mc.__dressupSkinScaleY)) {
            skin._xscale = mc.__dressupSkinScaleX;
            skin._yscale = mc.__dressupSkinScaleY;
        }
        if (placement && placement.enabled === false) {
            mc._visible = false;
            delete unit[referenceName];
        } else {
            if (placement && placement.role != undefined) mc._visible = !borrowedBackBlade(unit,placement);
            unit[referenceName] = skin || mc.基本款 || mc;
        }

        // 独立 placement 身份不随 AVM1 同路径 MovieClip 引用重定向；消费者可据此
        // 拒绝已被另一槽位/新装扮替换的旧 registry entry。
        if (placement && placement.mc === mc) {
            placement.identity = nextIdentity;
            placement.referenceValue = unit[referenceName];
            if (skin) skin.__dressupPlacementIdentity = placement.identity;
            if (skin && (baseRefName=="长枪_引用" || baseRefName=="手枪_引用" || baseRefName=="手枪2_引用")) {
                skin.__gunAtlasId=skinConfig;
                if (typeof GunModLayer!="undefined") GunModLayer.place(unit,placement,skin);
            }
            if (skin && baseRefName == "手枪_引用" && skinConfig == "枪-手枪-dominator") {
                // 捕获 attach 时的实例。迟到的 load 不能重新认领后继装备或身体。
                placement.identity.actor = unit;
                placement.identity.body = unit.__playerStatBody;
                placement.identity.item = unit.手枪;
                placement.identity.world = _root.gameworld;
                placement.identity.key = referenceName + "@" + instanceName;
            }
            unit.dressupPlacementVersion = (Number(unit.dressupPlacementVersion) || 0) + 1;
        }
        if (hasDeferred && skin) {
            SkinReadyClass.bindPlacement(skin,unit,deferredKey,nextIdentity,referenceName+"@"+instanceName);
        }

        // 同步通道：placement-ready 时刻
        if (unit.syncRefs[referenceName] && (!placement || placement.enabled !== false)) {
            unit.dispatcher.publish(referenceName, unit);
        }

        return skin;
    }

    // ====================================================================
    // 配置装扮（对外接口）
    // 在 load 时被肢体素材的 onClipEvent(load) 调用，自动注册到刷新列表并执行配置
    // 注：FLA 肢体素材通过 _root.装备引用配置.配置装扮 调用，shim 直接桥接到此
    // ====================================================================

    private static function pruneInactiveManBranchEntries(unit:MovieClip,
            movieClip:MovieClip, referenceName:String, instanceName:String):Void {
        var activeMan:MovieClip = unit.man;
        if (!activeMan || !movieClip || !movieClip._parent) return;
        var incoming:MovieClip = movieClip._parent._parent;
        // AVM1 可让同路径 MovieClip 比较为相等。步态记录是普通对象，
        // 生命周期只属于一次挂载，因此可以区分正在换代的两个 man。
        var gait:Object = incoming.__gaitPlacement;
        var retiring:Boolean = gait != undefined && gait !== activeMan.__gaitPlacement;
        if (retiring) {
            // 倒地切步态时，带 unload 的旧 man 可能已移到时间轴下方，
            // 同名查询却仍返回它。只允许当前帧已实际挂载的步态接管。
            // 其他分支（含动态动作、非主角和同名预览）维持原有规则。
            if (incoming._name != "man" || incoming._parent !== unit
                    || !SkinReadyClass.acceptsGaitFrame(gait, unit._currentframe)) return;
            var floor:Number = -16384;
            var depth:Number = incoming.getDepth();
            if (!(activeMan.getDepth() < floor && depth >= floor && depth < 0)
                    || unit.getInstanceAtDepth(depth).__gaitPlacement !== gait) return;
        } else if (incoming !== activeMan) {
            return;
        }

        var registry:Object = unit.dressupRegistry;
        for (var key:String in registry) {
            var entry:Object = registry[key];
            if (!entry || entry.baseReferenceName != referenceName
                    || entry.instanceName != instanceName || entry.mc === movieClip) continue;

            var oldMc:MovieClip = entry.mc;
            // _parent 仍存在但已不属于 unit.man：这是动作时间轴替换产生的旧视觉分支，
            // 不能继续占用规范引用，否则所有按 unit[referenceName] 驱动的生命周期都会
            // 更新隐藏武器。dead entry 仍交给下方既有判活路径回收。
            // 名称仍滞后时只清退旧分支，保留新 man 内真正并存的挂点。
            if (oldMc && oldMc._parent && (retiring
                    ? (oldMc._parent._parent.getDepth() < floor && oldMc._parent._parent.__gaitPlacement !== gait)
                    : oldMc._parent._parent !== activeMan)) {
                detachPlacement(entry.identity,null);
                delete registry[key];
            }
        }
    }

    public static function attach(movieClip:MovieClip, skinConfig:String,
            instanceName:String, referenceName:String):MovieClip {

        var unit:MovieClip = movieClip._parent._parent._parent;
        var man:MovieClip = movieClip._parent._parent;
        var manToken:Object = man.__gunPoseToken;
        var role:String;
        var roleEnabled:Boolean = true;
        var inactiveRole:Boolean = false;
        // Exact known flat holder topology only. No ancestor search or legacy
        // gunPath change; default units never enter this candidate branch.
        if (man.__persistentGunMode != undefined) {
            if (manToken == null || manToken.retired || unit.__persistentGunToken !== manToken
                    || unit.man !== man || manToken.actor !== unit) return null;
            var partName:String = movieClip._parent._name;
            if (partName == "枪") role = "heldPrimary";
            else if (partName == "枪2") role = "heldSecondary";
            else if (partName == "holsterPrimary" || partName == "holsterSecondary"
                    || partName == "backLongGun" || partName == "backBlade") {
                role = partName;
                inactiveRole = true;
            } else if (referenceName == "刀2_引用" || referenceName == "刀3_引用") {
                role = referenceName == "刀2_引用" ? "bladeSecondary" : "bladeSheath";
                inactiveRole = true;
            }
            if (role != undefined) {
                if (manToken.roles == undefined) manToken.roles = {};
                if (manToken.roles[role] == undefined) {
                    manToken.roles[role] = role == "holsterPrimary"
                        ? (manToken.mode != "手枪" && manToken.mode != "双枪")
                        : (role == "holsterSecondary" ? (manToken.mode != "手枪2" && manToken.mode != "双枪") : true);
                }
                roleEnabled = manToken.roles[role] !== false;
            }
        }

        if (!unit.dressupRegistry) {
            unit.dressupRegistry = {};
        }

        pruneInactiveManBranchEntries(unit, movieClip, referenceName, instanceName);

        // 生成唯一的 regKey + actualRefName。三种情况：
        //   (1) 现 regKey 空闲 → 直接用
        //   (2) 旧 entry 的 mc 已死（_parent==null）→ 清理后复用 regKey
        //   (3) 旧 entry 的 mc === 当前 movieClip → 同 holder 二次 attach（onLoad 重入 / 同 mc 多次配置），
        //       复用 regKey；doConfig 内 removeMovieClip + attachMovie 幂等
        //   (4) 真冲突（不同 holder 撞同 referenceName）→ 用 "referenceName#N" 命名空间溢出，
        //       不能用 "刀1_引用 / 刀2_引用 / 刀3_引用" 这类名字——它们是合法的副手/刀鞘 FLA 引用名
        var actualRefName:String = inactiveRole ? referenceName + "#" + role : referenceName;
        var regKey:String = actualRefName + "@" + instanceName;
        var counter:Number = 1;
        while (unit.dressupRegistry[regKey]) {
            var oldEntry:Object = unit.dressupRegistry[regKey];
            if (!oldEntry.mc || !oldEntry.mc._parent) {
                detachPlacement(oldEntry.identity,null);
                delete unit.dressupRegistry[regKey];
                break;
            }
            if (oldEntry.mc === movieClip) {
                // 同一物理 holder 再次 attach — 复用现有 regKey，doConfig 重跑幂等
                break;
            }
            actualRefName = referenceName + "#" + (inactiveRole ? role + "-" : "") + counter;
            regKey = actualRefName + "@" + instanceName;
            counter++;
        }

        var baseRefName:String = refNameAliases[referenceName] || referenceName;
        // 挂点的归属在脱到基本款后仍然有效。同一挂点的其他槽位重新登记时接管它。
        // If a timeline already removed the child, doConfig can no longer
        // discover its lease through mc[instanceName]. Recover it by the
        // holder's own registry key before overwriting that key. Keep only a
        // string on the stamp, never a reference to a unit or its old skin.
        var priorOwner:Object = movieClip["__dressupOwner_" + instanceName];
        if (priorOwner!=null && priorOwner.gunKey!=undefined) {
            var prior:Object = unit.dressupRegistry[priorOwner.gunKey];
            if (prior!=null && prior.owner===priorOwner && prior.mc===movieClip) {
                var previous:MovieClip = movieClip[instanceName];
                if (prior.identity!=null && (!previous || previous._parent!==movieClip
                        || previous.__dressupPlacementIdentity!==prior.identity))
                    detachPlacement(prior.identity,null);
                if (priorOwner.gunKey!=regKey) {
                    if (unit[prior.referenceName]===prior.referenceValue) delete unit[prior.referenceName];
                    delete unit.dressupRegistry[priorOwner.gunKey];
                }
            }
        }
        var owner:Object = {};
        if (baseRefName=="长枪_引用" || baseRefName=="手枪_引用" || baseRefName=="手枪2_引用")
            owner.gunKey=regKey;
        movieClip["__dressupOwner_" + instanceName] = owner;
        unit.dressupRegistry[regKey] = {
            mc: movieClip,
            owner: owner,
            instanceName: instanceName,
            referenceName: actualRefName,
            baseReferenceName: referenceName,
            manToken: man.__persistentGunMode != undefined ? manToken : undefined,
            role: role,
            enabled: roleEnabled,
            skinKeyName: skinKeyOverrides[baseRefName] || baseRefName.split("_引用")[0]
        };

        return doConfig(movieClip, skinConfig, instanceName, actualRefName, unit);
    }

    /** Reversible appearance gate; refresh while closed keeps the holder closed. */
    public static function setPersistentRoleVisible(unit:MovieClip, role:String, visible:Boolean):Void {
        var token:Object = unit.__persistentGunToken;
        if (token == null || token.retired) return;
        if (token.roles == undefined) token.roles = {};
        token.roles[role] = visible;
        for (var key:String in unit.dressupRegistry) {
            var entry:Object = unit.dressupRegistry[key];
            if (entry.manToken !== token || entry.role != role) continue;
            var mc:MovieClip = entry.mc;
            if (mc["__dressupOwner_" + entry.instanceName] !== entry.owner) continue;
            entry.enabled = visible;
            mc._visible = visible && !borrowedBackBlade(unit,entry);
            if (!visible) delete unit[entry.referenceName];
            else {
                unit[entry.referenceName] = mc[entry.instanceName] || mc.基本款 || mc;
                entry.referenceValue = unit[entry.referenceName];
                if (entry.referenceValue.__gunAtlasId!=null && typeof GunModLayer!="undefined")
                    GunModLayer.place(unit,entry,entry.referenceValue);
                if (unit.syncRefs[entry.referenceName]) unit.dispatcher.publish(entry.referenceName,unit);
            }
        }
    }

    /** Accepted route retirement, independent of whether old onUnload is delivered. */
    public static function retirePersistentMan(unit:MovieClip, expected:Object):Void {
        for (var key:String in unit.dressupRegistry) {
            var entry:Object = unit.dressupRegistry[key];
            if (entry.manToken !== expected) continue;
            detachPlacement(entry.identity,entry.referenceValue);
            var current:Object = unit[entry.referenceName];
            if (current != null && (current.__dressupPlacementIdentity === entry.identity
                    || (entry.mc["__dressupOwner_" + entry.instanceName] === entry.owner
                        && current === entry.referenceValue))) delete unit[entry.referenceName];
            delete unit.dressupRegistry[key];
        }
    }

    // ====================================================================
    // 刷新所有已注册的装扮（换装后调用）
    // ====================================================================

    public static function refreshAll(unit:MovieClip, onlySkinKey:String):Void {

        var registry:Object = unit.dressupRegistry;
        if (!registry) return;

        // 标记 burst 期间：订阅方可选地用 if (unit.dressupRefreshing) return; 去重
        // 让组级 "dressup:refreshed" 事件统一驱动重算（订阅方迁移自愿）
        unit.dressupRefreshing = true;

        for (var regKey:String in registry) {
            var entry:Object = registry[regKey];
            var mc:MovieClip = entry.mc;

            // AVM1 可把旧引用重定向到同路径新剪辑。即使新槽位也为空，仍以挂点登记为准。
            if (!mc || !mc._parent || mc["__dressupOwner_" + entry.instanceName] !== entry.owner) {
                detachPlacement(entry.identity,null);
                delete registry[regKey];
                continue;
            }
            if (entry.manToken != undefined && (entry.manToken.retired
                    || unit.__persistentGunToken !== entry.manToken)) {
                detachPlacement(entry.identity,null);
                delete registry[regKey];
                continue;
            }

            if (onlySkinKey != undefined && entry.skinKeyName != onlySkinKey) continue;
            // 从 unit 获取最新 skinConfig，执行刷新配置
            doConfig(mc, unit[entry.skinKeyName], entry.instanceName, entry.referenceName, unit);
        }

        unit.dressupRefreshing = false;

        // 组级 refresh 完毕事件（同步通道，all-attaches-issued 语义）
        if (unit.syncRefs["dressup:refreshed"]) {
            unit.dispatcher.publish("dressup:refreshed", unit);
        }
    }
}
