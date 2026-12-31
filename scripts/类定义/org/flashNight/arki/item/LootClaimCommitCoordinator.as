import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.DrugSlotAffinityService;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.gesh.object.ObjectUtil;

/**
 * Loot claim 的双资源提交协调器。目的写成功、source 删除失败时先尝试回滚；只有观察到
 * exact before 才宣告回滚成功。若 rollback false/throw 且目的仍为 exact after，则保留
 * pendingCommit，下一次同 operation forward-complete source 删除，绝不把半提交当普通失败清掉。
 */
class org.flashNight.arki.item.LootClaimCommitCoordinator {
    private static var MAX_SAFE_INTEGER:Number = 9007199254740991;
    private static var _testFaults:Object = {};
    private static var _testFaultCounts:Object = {};

    public static function begin(pending:Object, source:Object, kind:String):Object {
        var prepared:Object = prepare(pending, source, kind);
        if (prepared == null || prepared.success !== true) return prepared;
        return applyOrReconcile(pending);
    }

    /**
     * 纯 prepare seam。只解析 source、目标、before/after 与 affinity，不写任何资产。
     * 普通 Loot 仍由 begin 紧接着 apply；Reward durable root 会先把导出的 descriptor
     * 强制落盘，再调用 applyOrReconcile。
     */
    public static function prepare(pending:Object, source:Object, kind:String):Object {
        if (pending == null || source == null || source.inventory == null || source.item == null) {
            return {success:false, error:"commit_failed"};
        }
        pending.kind = kind;
        pending.sourceInventory = source.inventory;
        pending.sourceSlot = Number(source.slot);
        pending.sourceItem = source.item;
        pending.phase = "PREPARING";
        try {
            if (kind == "ordinary") return prepareOrdinary(pending);
            return prepareSpecial(pending);
        } catch (commitError) {
            trace("[LootClaimCommitCoordinator] prepare failed: " + commitError);
            return {success:false, error:"commit_failed"};
        }
    }

    public static function resume(pending:Object):Object {
        return applyOrReconcile(pending);
    }

    /** 对 PREPARED descriptor 幂等应用，或从 exact before/after 继续收敛。 */
    public static function applyOrReconcile(pending:Object):Object {
        if (pending == null || pending.sourceInventory == null || pending.sourceItem == null) {
            return {success:false, error:"commit_failed"};
        }
        try {
            // 只有 begin 紧接 prepare 的第一次尝试允许回滚。destination 已落地后保存的
            // process-local journal，或 Reward durable descriptor 的任何 resume，都只能
            // forward-complete；否则第二次 source write 失败会把一次已不确定提交倒退。
            var allowRollback:Boolean = pending.forwardOnly !== true
                && pending.phase == "PREPARED";
            // TestLoader 专用 fault point：模拟进程内连续 query 仍无法观察/续跑 journal。
            // 无注入时 consumeFault 为空，不改变生产提交路径。
            if (consumeFault("resume") != "") {
                return {success:false, error:"commit_pending", pending:true};
            }
            var destinationState:String = observeDestination(pending);
            var sourceState:String = observeSource(pending);
            if (destinationState == "conflict" || sourceState == "conflict") {
                if (pending.forwardOnly === true) {
                    pending.phase = "QUARANTINED";
                    return {success:false, error:"invariant_conflict", quarantined:true};
                }
                return {success:false, error:"commit_pending", pending:true};
            }
            if (destinationState == "before") {
                if (!applyDestinationAfter(pending)) {
                    if (allowRollback) return reconcileAfterFailure(pending);
                    return {success:false, error:"commit_pending", pending:true};
                }
                destinationState = observeDestination(pending);
            }
            if (destinationState != "after") {
                return {success:false, error:"commit_pending", pending:true};
            }
            if (!commitAffinityAfterDestination(pending)) {
                if (!allowRollback) {
                    return {success:false, error:"commit_pending", pending:true};
                }
                if (sourceState == "present"
                        && rollbackDestinationAndAffinity(
                            pending, "ordinary_affinity_rollback")) {
                    pending.phase = "ROLLED_BACK";
                    return {success:false, error:"commit_failed", rolledBack:true};
                }
                return {success:false, error:"commit_pending", pending:true};
            }
            if (sourceState == "present") {
                if (!writeInventory(pending.kind == "ordinary"
                        ? "ordinary_source_write" : "special_source_write",
                        pending.sourceInventory, pending.sourceSlot, null)) {
                    pending.phase = "DESTINATION_APPLIED";
                    if (allowRollback) {
                        return rollbackOrPreservePending(pending,
                            pending.kind == "ordinary"
                                ? "ordinary_rollback" : "special_rollback");
                    }
                    return {success:false, error:"commit_pending", pending:true};
                }
                sourceState = observeSource(pending);
            }
            if (sourceState != "empty") {
                return {success:false, error:"commit_pending", pending:true};
            }
            pending.phase = "COMMITTED";
            return successOutcome(pending);
        } catch (resumeError) {
            trace("[LootClaimCommitCoordinator] resume failed: " + resumeError);
            return {success:false, error:"commit_pending", pending:true};
        }
    }

    /**
     * scene cleanup 不能把 destination-after/source-present 的半提交直接丢掉。
     * 先走正常 resume；若包装层仍报告失败，但 destination 已精确落地，则只在 source
     * 仍是 exact item 时做一次无事件删除。无法证明 committed/rolled-back 时保持 pending，
     * 由调用方拒绝终止 authority，而不是冒险遗失持久化与幂等 journal。
     */
    public static function settleForSceneExpiry(pending:Object):Object {
        var resumed:Object = resume(pending);
        if (resumed != null && resumed.success) return resumed;
        try {
            var destinationState:String = observeDestination(pending);
            var sourceState:String = observeSource(pending);
            if (destinationState == "after" && sourceState == "present") {
                if (transactionWriteSafe(pending.sourceInventory, pending.sourceSlot, null)) {
                    sourceState = observeSource(pending);
                }
            }
            if (destinationState == "after" && sourceState == "empty") {
                pending.phase = "COMMITTED_ON_SCENE_EXPIRY";
                return successOutcome(pending);
            }
            if (destinationState == "before" && sourceState == "present") {
                pending.phase = "ROLLED_BACK";
                return {success:false, error:"commit_failed", rolledBack:true};
            }
        } catch (settleError) {
            trace("[LootClaimCommitCoordinator] scene expiry settle failed: " + settleError);
        }
        pending.phase = "UNCERTAIN";
        return {success:false, error:"commit_pending", pending:true};
    }

    /** 未预料异常只能在 journal 已足够观察 source/destination 时进入 pending reconcile。 */
    public static function reconcileUnexpectedFailure(pending:Object):Object {
        if (!hasObservableJournal(pending)) {
            return {success:false, error:"commit_failed", rolledBack:true};
        }
        try {
            return reconcileAfterFailure(pending);
        } catch (reconcileError) {
            trace("[LootClaimCommitCoordinator] unexpected reconcile failed: " + reconcileError);
            return {success:false, error:"commit_pending", pending:true};
        }
    }

    private static function prepareOrdinary(pending:Object):Object {
        var backpack:ArrayInventory = resolveBackpack();
        var drugs:ArrayInventory = resolveDrugInventory();
        if (backpack == null || drugs == null) {
            return {success:false, error:"authority_unavailable"};
        }
        var sourceItem:Object = pending.sourceItem;
        var isStack:Boolean = typeof sourceItem.value == "number";
        var itemData:Object = ItemUtil.getRawItemData(String(sourceItem.name));
        var isDrug:Boolean = itemData != null && itemData.use === "药剂";
        var planning:Object = DrugSlotAffinityService.createAcquirePlanningState(
            _root, drugs, backpack);
        if (planning == null || planning.ok !== true) {
            return {success:false, error:"authority_unavailable"};
        }
        var plan:Object = DrugSlotAffinityService.planAcquireTarget(
            planning, String(sourceItem.name),
            isStack ? Number(sourceItem.value) : 1, isDrug, isStack);
        if (plan == null || plan.success !== true) {
            var planError:String = plan == null ? "commit_failed" : String(plan.error);
            if (planError == "inventory_full") planError = "target_full";
            return {success:false, error:planError};
        }
        var destination:ArrayInventory = String(plan.storageKind) == "drug"
            ? drugs : backpack;
        var destinationSlot:Number = Number(plan.slot);
        var destinationItem:Object = destination.getItem(String(destinationSlot));

        pending.domain = "ordinary";
        pending.destinationInventory = destination;
        pending.destinationContainerId = String(plan.storageKind) == "drug"
            ? "药剂栏" : "背包";
        pending.acquirePlan = plan;
        pending.affinityBefore = captureAffinityFeature();
        pending.affinityAfter = ObjectUtil.clone(planning.feature);
        if (String(plan.storageKind) == "drug") {
            pending.affinityAfter.slots[Number(plan.slot)] = {
                itemKey:String(sourceItem.name), lastDepletedSequence:0
            };
        }
        pending.affinityCommitted = String(plan.storageKind) != "drug";
        if (destinationItem != null) {
            var before:Number = Number(destinationItem.value);
            var quantity:Number = Number(sourceItem.value);
            var after:Number = before + quantity;
            if (!isPositiveWhole(before) || !isPositiveWhole(quantity)
                    || !isPositiveWhole(after)) return {success:false, error:"invalid_quantity"};
            pending.destinationKind = "merge";
            pending.destinationSlot = destinationSlot;
            pending.destinationItem = destinationItem;
            pending.destinationBeforeValue = before;
            pending.destinationAfterValue = after;
            pending.outcome = {
                success:true, destinationSlot:destinationSlot,
                destinationContainerId:pending.destinationContainerId,
                destinationInventory:destination, destinationEvent:"value"
            };
        } else {
            pending.destinationKind = "empty";
            pending.destinationSlot = destinationSlot;
            pending.destinationItem = sourceItem;
            pending.outcome = {
                success:true, destinationSlot:destinationSlot,
                destinationContainerId:pending.destinationContainerId,
                destinationInventory:destination, destinationEvent:"added"
            };
        }

        pending.phase = "PREPARED";
        return {success:true, prepared:true};
    }

    private static function prepareSpecial(pending:Object):Object {
        var item:Object = pending.sourceItem;
        var quantity:Number = Number(item.value);
        if (!isPositiveWhole(quantity)) return {success:false, error:"invalid_quantity"};
        var kind:String = String(pending.kind);
        var before:Number;
        var after:Number;

        pending.domain = kind == "money" || kind == "kpoints"
            || kind == "experience" || kind == "skill_points" ? "scalar" : "collection";
        pending.destinationName = String(item.name);
        pending.quantity = quantity;
        if (pending.domain == "scalar") {
            if (kind == "experience" && typeof _root.主角是否升级 != "function") {
                return {success:false, error:"authority_unavailable"};
            }
            before = readScalar(kind);
            after = before + quantity;
            if (!isWhole(before) || before < 0 || !isWhole(after)
                    || after > MAX_SAFE_INTEGER) return {success:false, error:"invalid_quantity"};
            pending.destinationBeforeValue = before;
            pending.destinationAfterValue = after;
            pending.outcome = {success:true, postCommitKind:kind};
        } else {
            if (_root.收集品栏 == undefined) return {success:false, error:"authority_unavailable"};
            var collection:Object = kind == "information"
                ? _root.收集品栏.情报 : _root.收集品栏.材料;
            if (collection == null || typeof collection.getValue != "function"
                    || typeof collection.canApplyTransactionDeltas != "function"
                    || typeof collection.transactionApplyDeltas != "function") {
                return {success:false, error:"authority_unavailable"};
            }
            before = Number(collection.getValue(String(item.name)));
            after = before + quantity;
            if (!isWhole(before) || before < 0 || !isWhole(after)
                    || after > MAX_SAFE_INTEGER) return {success:false, error:"invalid_quantity"};
            if (kind == "information") {
                var maximum:Number = Number(ItemUtil.informationMaxValueDict[item.name]);
                if (!isPositiveWhole(maximum)) return {success:false, error:"authority_unavailable"};
                if (after > maximum) return {success:false, error:"cap_reached"};
            }
            pending.destinationCollection = collection;
            pending.destinationBeforeValue = before;
            pending.destinationAfterValue = after;
            pending.outcome = {success:true, collection:collection, collectionChanges:null};
        }

        pending.phase = "PREPARED";
        return {success:true, prepared:true};
    }

    /** 把 PREPARED live journal 压成可写入 Reward v1 的纯数据 descriptor。 */
    public static function exportDurableDescriptor(pending:Object):Object {
        if (pending == null || pending.phase != "PREPARED"
                || pending.sourceItem == null
                || typeof pending.sourceItem.toObject != "function") return null;
        var sourceData:Object = pending.sourceItem.toObject();
        var descriptor:Object = {
            descriptorSchemaVersion:1,
            operationId:String(pending.operationId),
            kind:String(pending.kind),
            domain:String(pending.domain),
            sourceItemData:ObjectUtil.clone(sourceData),
            feedSource:String(pending.feedSource || "reward_inbox"),
            feedReason:String(pending.feedReason || "claim"),
            phase:"PREPARED"
        };
        if (pending.domain == "ordinary") {
            descriptor.destinationContainerId = String(pending.destinationContainerId);
            descriptor.destinationSlot = Number(pending.destinationSlot);
            descriptor.destinationKind = String(pending.destinationKind);
            descriptor.destinationBeforeItemData = pending.destinationKind == "merge"
                ? ObjectUtil.clone(pending.destinationItem.toObject()) : null;
            descriptor.destinationAfterItemData = pending.destinationKind == "merge"
                ? ObjectUtil.clone(descriptor.destinationBeforeItemData)
                : ObjectUtil.clone(sourceData);
            if (pending.destinationKind == "merge") {
                descriptor.destinationAfterItemData.value = Number(
                    pending.destinationAfterValue);
            }
            descriptor.destinationBeforeValue = pending.destinationKind == "merge"
                ? Number(pending.destinationBeforeValue) : 0;
            descriptor.destinationAfterValue = pending.destinationKind == "merge"
                ? Number(pending.destinationAfterValue) : 0;
            descriptor.acquirePlan = {
                success:true,
                storageKind:String(pending.acquirePlan.storageKind),
                slot:Number(pending.acquirePlan.slot),
                itemKey:String(pending.acquirePlan.itemKey),
                quantity:Number(pending.acquirePlan.quantity),
                expectedValue:Number(pending.acquirePlan.expectedValue)
            };
            descriptor.affinityBefore = ObjectUtil.clone(pending.affinityBefore);
            descriptor.affinityAfter = ObjectUtil.clone(pending.affinityAfter);
        } else {
            descriptor.destinationName = String(pending.destinationName);
            descriptor.quantity = Number(pending.quantity);
            descriptor.destinationBeforeValue = Number(pending.destinationBeforeValue);
            descriptor.destinationAfterValue = Number(pending.destinationAfterValue);
        }
        return descriptor;
    }

    /**
     * reload 后只按稳定 locator 与 exact before/after 重绑；任何第三态都交给上层
     * quarantine，绝不猜测或回滚已经 durable-admitted 的 root。
     */
    public static function rebindDurableDescriptor(
            descriptor:Object, source:Object):Object {
        if (descriptor == null || descriptor.descriptorSchemaVersion != 1
                || source == null || source.inventory == null || source.item == null
                || typeof source.item.toObject != "function"
                || !ObjectUtil.deepEquals(source.item.toObject(),
                    descriptor.sourceItemData)) {
            return {success:false, error:"source_rebind_conflict", quarantined:true};
        }
        var pending:Object = {
            operationId:String(descriptor.operationId),
            kind:String(descriptor.kind),
            domain:String(descriptor.domain),
            sourceInventory:source.inventory,
            sourceSlot:Number(source.slot),
            sourceItem:source.item,
            feedSource:String(descriptor.feedSource),
            feedReason:String(descriptor.feedReason),
            phase:String(descriptor.phase),
            forwardOnly:true,
            deferFeed:true
        };
        if (pending.domain == "ordinary") {
            var destination:ArrayInventory = String(descriptor.destinationContainerId) == "药剂栏"
                ? resolveDrugInventory() : resolveBackpack();
            if (destination == null) {
                return {success:false, error:"destination_unavailable", quarantined:true};
            }
            var destinationSlot:Number = Number(descriptor.destinationSlot);
            var current:Object = destination.getItem(String(destinationSlot));
            var currentData:Object = current == null ? null : current.toObject();
            var atBefore:Boolean = ObjectUtil.deepEquals(
                currentData, descriptor.destinationBeforeItemData);
            var atAfter:Boolean = ObjectUtil.deepEquals(
                currentData, descriptor.destinationAfterItemData);
            if (!atBefore && !atAfter) {
                return {success:false, error:"destination_rebind_conflict", quarantined:true};
            }
            pending.destinationInventory = destination;
            pending.destinationContainerId = String(descriptor.destinationContainerId);
            pending.destinationSlot = destinationSlot;
            pending.destinationKind = String(descriptor.destinationKind);
            pending.destinationItem = current == null ? source.item : current;
            pending.destinationBeforeValue = Number(descriptor.destinationBeforeValue);
            pending.destinationAfterValue = Number(descriptor.destinationAfterValue);
            pending.acquirePlan = ObjectUtil.clone(descriptor.acquirePlan);
            pending.affinityBefore = ObjectUtil.clone(descriptor.affinityBefore);
            pending.affinityAfter = ObjectUtil.clone(descriptor.affinityAfter);
            pending.affinityCommitted = String(descriptor.destinationContainerId) != "药剂栏"
                || ObjectUtil.deepEquals(captureAffinityFeature(), pending.affinityAfter);
            pending.outcome = {
                success:true,
                destinationSlot:destinationSlot,
                destinationContainerId:pending.destinationContainerId,
                destinationInventory:destination,
                destinationEvent:pending.destinationKind == "merge" ? "value" : "added"
            };
        } else {
            pending.destinationName = String(descriptor.destinationName);
            pending.quantity = Number(descriptor.quantity);
            pending.destinationBeforeValue = Number(descriptor.destinationBeforeValue);
            pending.destinationAfterValue = Number(descriptor.destinationAfterValue);
            if (pending.domain == "collection") {
                if (_root.收集品栏 == undefined) {
                    return {success:false, error:"destination_unavailable", quarantined:true};
                }
                pending.destinationCollection = pending.kind == "information"
                    ? _root.收集品栏.情报 : _root.收集品栏.材料;
                if (pending.destinationCollection == null
                        || typeof pending.destinationCollection.getValue != "function") {
                    return {success:false, error:"destination_unavailable", quarantined:true};
                }
                var currentValue:Number = Number(
                    pending.destinationCollection.getValue(pending.destinationName));
                if (currentValue != pending.destinationBeforeValue
                        && currentValue != pending.destinationAfterValue) {
                    return {success:false, error:"destination_rebind_conflict", quarantined:true};
                }
                pending.outcome = {success:true,
                    collection:pending.destinationCollection, collectionChanges:null};
            } else if (pending.domain == "scalar") {
                currentValue = readScalar(pending.kind);
                if (currentValue != pending.destinationBeforeValue
                        && currentValue != pending.destinationAfterValue) {
                    return {success:false, error:"destination_rebind_conflict", quarantined:true};
                }
                pending.outcome = {success:true, postCommitKind:pending.kind};
            } else {
                return {success:false, error:"invalid_destination_domain", quarantined:true};
            }
        }
        pending.destinationAlreadyApplied = observeDestination(pending) == "after";
        return {success:true, pending:pending};
    }

    /**
     * 明确拒绝本次提交时只逆转本步实际改变的字段。先核对目的物和来源，
     * 无法证明 before/after 时保留恢复锁。允许分步回滚后重复进入。
     */
    public static function restorePrepared(pending:Object):Boolean {
        if (!hasObservableJournal(pending) || pending.deferFeed !== true) return false;
        if (pending.restored === true) return true;
        if (pending.domain == "ordinary") {
            var current:ArrayInventory = pending.destinationContainerId == "药剂栏"
                ? resolveDrugInventory() : resolveBackpack();
            if (pending.destinationInventory !== current) return false;
        } else if (pending.domain == "collection") {
            var collection:Object = pending.kind == "information" ? _root.收集品栏.情报 : _root.收集品栏.材料;
            if (collection !== pending.destinationCollection) return false;
        }
        var sourceState:String = observeSource(pending);
        var destinationState:String = observeDestination(pending);
        if (sourceState == "conflict" || destinationState == "conflict") return false;
        if (pending.destinationAlreadyApplied !== true) {
            if (destinationState == "after" && !applyDestinationBefore(pending,"save_rejected")) return false;
            if (observeDestination(pending) != "before") return false;
            if (pending.destinationContainerId == "药剂栏" && !restoreAffinityBefore(pending)) return false;
        } else if (destinationState != "after") return false;
        if (sourceState == "empty" && !transactionWriteSafe(pending.sourceInventory,
                pending.sourceSlot, pending.sourceItem)) return false;
        if (observeSource(pending) != "present") return false;
        pending.restored = true;
        return true;
    }

    /** durable child completion 落盘后再发非权威播报。 */
    public static function publishAfterDurable(pending:Object):Void {
        emitLootFeed(pending);
    }

    private static function rollbackOrPreservePending(pending:Object,
                                                       rollbackStage:String):Object {
        var rolledBack:Boolean = false;
        try {
            rolledBack = applyDestinationBefore(pending, rollbackStage);
        } catch (rollbackError) {
            trace("[LootClaimCommitCoordinator] rollback failed: " + rollbackError);
            rolledBack = false;
        }
        var destinationState:String = observeDestination(pending);
        var sourceState:String = observeSource(pending);
        if (rolledBack && destinationState == "before" && sourceState == "present") {
            pending.phase = "ROLLED_BACK";
            return {success:false, error:"commit_failed", rolledBack:true};
        }
        if (destinationState == "after" && sourceState == "present") {
            pending.phase = "DESTINATION_APPLIED";
            return {success:false, error:"commit_pending", pending:true};
        }
        // 返回值不可信时以真实观察为准；exact before + exact source 仍可证明已回滚。
        if (destinationState == "before" && sourceState == "present") {
            pending.phase = "ROLLED_BACK";
            return {success:false, error:"commit_failed", rolledBack:true};
        }
        pending.phase = "UNCERTAIN";
        return {success:false, error:"commit_pending", pending:true};
    }

    private static function reconcileAfterFailure(pending:Object):Object {
        var sourceState:String = observeSource(pending);
        if (pending.domain == undefined && sourceState == "present") {
            pending.phase = "ROLLED_BACK";
            return {success:false, error:"commit_failed", rolledBack:true};
        }
        var destinationState:String = observeDestination(pending);
        if (destinationState == "before" && sourceState == "present") {
            pending.phase = "ROLLED_BACK";
            return {success:false, error:"commit_failed", rolledBack:true};
        }
        pending.phase = "UNCERTAIN";
        return {success:false, error:"commit_pending", pending:true};
    }

    private static function applyDestinationAfter(pending:Object):Boolean {
        if (pending.domain == "ordinary") {
            if (pending.destinationKind == "merge") {
                var mergeItem:Object = pending.destinationItem;
                mergeItem.value = pending.destinationAfterValue;
                if (writeInventory("ordinary_destination_write", pending.destinationInventory,
                                   pending.destinationSlot, mergeItem)) return true;
                mergeItem.value = pending.destinationBeforeValue;
                return false;
            }
            return writeInventory("ordinary_destination_write", pending.destinationInventory,
                pending.destinationSlot, pending.destinationItem);
        }
        if (pending.domain == "scalar") {
            writeScalar(pending.kind, pending.destinationAfterValue);
            return readScalar(pending.kind) == pending.destinationAfterValue;
        }
        var delta:Object = {};
        delta[pending.destinationName] = pending.quantity;
        var applied:Object = applyCollection("special_destination_write",
            pending.destinationCollection, delta);
        if (applied == null || applied.success !== true) return false;
        pending.outcome.collectionChanges = applied.changes;
        return observeDestination(pending) == "after";
    }

    private static function applyDestinationBefore(pending:Object, stage:String):Boolean {
        var fault:String = consumeFault(stage);
        if (fault == "throw") throw "injected_" + stage;
        if (fault == "false") return false;
        if (pending.domain == "ordinary") {
            var restored:Boolean;
            if (pending.destinationKind == "merge") {
                pending.destinationItem.value = pending.destinationBeforeValue;
                restored = transactionWriteSafe(pending.destinationInventory,
                    pending.destinationSlot, pending.destinationItem);
            } else {
                restored = transactionWriteSafe(pending.destinationInventory,
                    pending.destinationSlot, null);
            }
            if (restored) restoreAffinityBefore(pending);
            return restored;
        }
        if (pending.domain == "scalar") {
            writeScalar(pending.kind, pending.destinationBeforeValue);
            return readScalar(pending.kind) == pending.destinationBeforeValue;
        }
        var rollback:Object = {};
        rollback[pending.destinationName] = -pending.quantity;
        var result:Object = applyCollectionDirect(pending.destinationCollection, rollback);
        return result != null && result.success === true
            && observeDestination(pending) == "before";
    }

    private static function observeDestination(pending:Object):String {
        if (pending == null || pending.domain == undefined) return "conflict";
        if (pending.domain == "ordinary") {
            var current:Object = pending.destinationInventory.getItem(
                String(pending.destinationSlot));
            if (pending.destinationKind == "empty") {
                if (current == null) return "before";
                return current === pending.destinationItem ? "after" : "conflict";
            }
            if (current !== pending.destinationItem) return "conflict";
            var currentValue:Number = Number(current.value);
            if (currentValue == pending.destinationBeforeValue) return "before";
            if (currentValue == pending.destinationAfterValue) return "after";
            return "conflict";
        }
        var value:Number = pending.domain == "scalar"
            ? readScalar(pending.kind)
            : Number(pending.destinationCollection.getValue(pending.destinationName));
        if (value == pending.destinationBeforeValue) return "before";
        if (value == pending.destinationAfterValue) return "after";
        return "conflict";
    }

    private static function observeSource(pending:Object):String {
        var current:Object = pending.sourceInventory.getItem(String(pending.sourceSlot));
        if (current == null) return "empty";
        return current === pending.sourceItem ? "present" : "conflict";
    }

    private static function hasObservableJournal(pending:Object):Boolean {
        if (pending == null || pending.sourceInventory == null || pending.sourceItem == null
                || !isWhole(pending.sourceSlot)) return false;
        if (pending.domain == "ordinary") {
            return pending.destinationInventory != null
                && (pending.destinationKind == "empty" || pending.destinationKind == "merge")
                && isWhole(pending.destinationSlot) && pending.destinationItem != null;
        }
        if (pending.domain == "scalar") {
            return isWhole(pending.destinationBeforeValue)
                && isWhole(pending.destinationAfterValue);
        }
        if (pending.domain == "collection") {
            return pending.destinationCollection != null
                && typeof pending.destinationName == "string"
                && isWhole(pending.destinationBeforeValue)
                && isWhole(pending.destinationAfterValue);
        }
        return false;
    }

    private static function successOutcome(pending:Object):Object {
        var outcome:Object = pending.outcome;
        if (outcome == null) return {success:false, error:"commit_failed"};
        outcome.success = true;
        // 消费者回执永不破坏提交链路：异常只留 trace，不影响已提交结果。
        if (pending.deferFeed !== true) {
            try {
                emitLootFeed(pending);
            } catch (emitError) {
                trace("[LootClaimCommitCoordinator] loot feed emit failed: " + emitError);
            }
        }
        return outcome;
    }

    /**
     * 战利品箱领取成功的资产事务回执。统一收口在 successOutcome：begin/resume/
     * settleForSceneExpiry 三条提交路径都经此处。_lootFeedEmitted 防重：pending 理论上
     * 只成功一次，但 resume 可重入，幂等标记保证不会双发卡片。
     * operationId 沿用领取幂等键，Host 即使遇到恢复重入也可安全去重。
     */
    private static function emitLootFeed(pending:Object):Void {
        if (pending == null || pending._lootFeedEmitted === true) return;
        pending._lootFeedEmitted = true;
        var context:Object = {
            source:pending.feedSource == undefined
                ? "loot_box" : String(pending.feedSource),
            reason:pending.feedReason == undefined
                ? "claim" : String(pending.feedReason),
            operationId:String(pending.operationId), mergeScope:"operation"
        };

        var kind:String = String(pending.kind);
        if (kind == "ordinary") {
            var item:Object = pending.sourceItem;
            if (item == null) return;
            PlayerAssetTransaction.recordItems("gain", [item], context);
            return;
        }
        // 经验/技能点属于进度聚合，不混入物资双向播报。
        if (kind == "experience" || kind == "skill_points") return;
        var count:Number = Number(pending.quantity);
        if (kind == "money") {
            PlayerAssetTransaction.recordEffect("gain", "money", "金钱", count, context);
        } else if (kind == "kpoints") {
            PlayerAssetTransaction.recordEffect("gain", "kpoint", "K点", count, context);
        } else {
            PlayerAssetTransaction.recordEffect("gain",
                kind == "information" ? "intel" : "material",
                String(pending.destinationName), count, context);
        }
    }

    private static function writeInventory(stage:String, inventory:ArrayInventory,
                                           slot:Number, item:Object):Boolean {
        var fault:String = consumeFault(stage);
        if (fault == "false") return false;
        try {
            if (fault == "throw") throw "injected_" + stage;
            var written:Boolean = inventory.transactionWrite(slot, item) === true;
            if (fault == "after_throw") throw "injected_after_" + stage;
            if (fault == "after_false") return false;
            return written;
        } catch (writeError) {
            trace("[LootClaimCommitCoordinator] transactionWrite failed: " + writeError);
            return false;
        }
    }

    private static function transactionWriteSafe(inventory:ArrayInventory,
                                                  slot:Number, item:Object):Boolean {
        try {
            return inventory.transactionWrite(slot, item) === true;
        } catch (writeError) {
            return false;
        }
    }

    private static function applyCollection(stage:String, collection:Object,
                                            delta:Object):Object {
        var fault:String = consumeFault(stage);
        if (fault == "false") return {success:false};
        try {
            if (fault == "throw") throw "injected_" + stage;
            if (!collection.canApplyTransactionDeltas(delta)) return {success:false};
            var applied:Object = collection.transactionApplyDeltas(delta);
            if (fault == "after_throw") throw "injected_after_" + stage;
            if (fault == "after_false") return {success:false};
            return applied;
        } catch (applyError) {
            return {success:false};
        }
    }

    private static function applyCollectionDirect(collection:Object, delta:Object):Object {
        try {
            return collection.transactionApplyDeltas(delta);
        } catch (applyError) {
            return {success:false};
        }
    }

    private static function resolveBackpack():ArrayInventory {
        if (_root.物品栏 == undefined) return null;
        var backpack:ArrayInventory = _root.物品栏.背包;
        return backpack instanceof ArrayInventory ? backpack : null;
    }

    private static function resolveDrugInventory():ArrayInventory {
        if (_root.物品栏 == undefined) return null;
        var drugs:ArrayInventory = _root.物品栏.药剂栏;
        return drugs instanceof ArrayInventory ? drugs : null;
    }

    private static function commitAffinityAfterDestination(pending:Object):Boolean {
        if (pending == null || pending.domain != "ordinary"
                || pending.affinityCommitted === true) return true;
        var current:Object = captureAffinityFeature();
        if (pending.affinityAfter != undefined
                && ObjectUtil.deepEquals(current, pending.affinityAfter)) {
            pending.affinityCommitted = true;
            return true;
        }
        if (pending.affinityBefore != undefined
                && !ObjectUtil.deepEquals(current, pending.affinityBefore)) {
            return false;
        }
        var committed:Object = DrugSlotAffinityService.commitAcquireTarget(
            _root, resolveDrugInventory(), pending.acquirePlan);
        if (committed == null || committed.success !== true) return false;
        if (pending.affinityAfter != undefined
                && !ObjectUtil.deepEquals(captureAffinityFeature(), pending.affinityAfter)) {
            return false;
        }
        pending.affinityCommitted = true;
        return true;
    }

    private static function rollbackDestinationAndAffinity(
            pending:Object, stage:String):Boolean {
        return applyDestinationBefore(pending, stage) === true
            && restoreAffinityBefore(pending);
    }

    private static function captureAffinityFeature():Object {
        var feature:Object = _root._saveExt == undefined
            ? null : _root._saveExt.drugLoadout;
        if (feature == null || typeof feature != "object") return null;
        var snapshot:Object = {};
        for (var key:String in feature) {
            if (typeof feature.hasOwnProperty == "function"
                    && !feature.hasOwnProperty(key)) continue;
            if (key == "slots" && feature.slots instanceof Array) {
                snapshot.slots = [];
                for (var i:Number = 0; i < feature.slots.length; i++) {
                    var entry:Object = feature.slots[i];
                    snapshot.slots[i] = entry == null ? null : {
                        itemKey:String(entry.itemKey),
                        lastDepletedSequence:Number(entry.lastDepletedSequence)
                    };
                }
            } else {
                snapshot[key] = feature[key];
            }
        }
        return snapshot;
    }

    private static function restoreAffinityBefore(pending:Object):Boolean {
        if (pending == null || pending.acquirePlan == null
                || String(pending.acquirePlan.storageKind) != "drug") return true;
        if (_root._saveExt == undefined || _root._saveExt == null
                || typeof _root._saveExt != "object") _root._saveExt = {};
        _root._saveExt.drugLoadout = pending.affinityBefore;
        pending.affinityCommitted = false;
        return true;
    }

    private static function readScalar(kind:String):Number {
        if (kind == "money") return Number(_root.金钱);
        if (kind == "kpoints") return Number(_root.虚拟币);
        if (kind == "experience") return Number(_root.经验值);
        return Number(_root.技能点数);
    }

    private static function writeScalar(kind:String, value:Number):Void {
        if (kind == "money") _root.金钱 = value;
        else if (kind == "kpoints") _root.虚拟币 = value;
        else if (kind == "experience") _root.经验值 = value;
        else _root.技能点数 = value;
    }

    private static function isWhole(value):Boolean {
        return typeof value == "number" && (value - value) == 0 && Math.floor(value) == value;
    }

    private static function isPositiveWhole(value):Boolean {
        return isWhole(value) && Number(value) > 0 && Number(value) <= MAX_SAFE_INTEGER;
    }

    private static function consumeFault(stage:String):String {
        var mode:String = _testFaults[stage];
        if (mode == undefined) return "";
        var remaining:Number = Number(_testFaultCounts[stage]);
        if (!isWhole(remaining) || remaining <= 1) {
            delete _testFaults[stage];
            delete _testFaultCounts[stage];
        } else {
            _testFaultCounts[stage] = remaining - 1;
        }
        return mode;
    }

    public static function testOnlyFailNext(stage:String, mode:String,
                                            repeatCount:Number):Void {
        if (mode != "false" && mode != "throw"
                && mode != "after_false" && mode != "after_throw") return;
        _testFaults[stage] = mode;
        _testFaultCounts[stage] = isWhole(repeatCount)
                && repeatCount > 0 && repeatCount <= 100 ? repeatCount : 1;
    }

    public static function testOnlyReset():Void {
        _testFaults = {};
        _testFaultCounts = {};
    }
}
