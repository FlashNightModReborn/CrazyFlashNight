import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.skill.SkillResourceService;
import org.flashNight.arki.unit.Action.Regeneration.ResourceNumber;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.MuzzleWorldShoot;

class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xpml21Controller {
    private static var AMMO:String = "火箭弹弹药";
    private static var GUIDED_BULLET:String = "萨姆制导火箭弹";
    // 连续发射：第一发即刻出膛，后续每 SHOT_INTERVAL_MS 毫秒一发。
    private static var SHOT_INTERVAL_MS:Number = 120;
    // 弹道不再呈整齐扇形：五发共用同一朝向，每发只带一点随机偏移，形成"直线但不规整"的弹流。
    private static var SALVO_JITTER_DEG:Number = 4;

    // Register before DressupInitializer loads the item's root skill. This does not write a unit's slot.
    public static function installSkill(root:Object):Void {
        root.主动战技函数.长枪.制导火箭 = {原子释放:true, 固定资源消耗:true,
            释放许可判定:canFireSalvo, 释放:tryFireSalvo};
    }

    public static function init(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        // The same installed binding is idempotent. A replacement binding may
        // reuse the reflector; retire its previous cast before publishing new fields.
        if (ref.xpmlInstalled === true && ref.xpmlBinding === ref.gunBinding) return;
        if (ref.xpmlInstalled === true) dispose(ref);
        ref.xpmlInstalled = true;
        ref.xpmlBinding = ref.gunBinding;
        ref.xpmlInstallation = {};
        ref.xpmlSlot = ref.装备类型 || "长枪";
        if (ref.xpmlSlot == "长枪" && unit.__sam4Xpml21 != null && unit.__sam4Xpml21 !== ref) {
            dispose(unit.__sam4Xpml21);
        }
        ref.item = unit[ref.xpmlSlot];
        ref.guidedUpgrade = param.guidedUpgrade === true || param.guidedUpgrade === "true";
        var range:Number = Number(param.targetRange);
        ref.targetRange = range > 0 && isFinite(range) ? range : 900;
        ref.xpmlDispatcher = unit.dispatcher;
        ref.salvo = null;
        ref.salvoPending = 0;
        ref.salvoSeq = Number(ref.salvoSeq || 0) + 1;
        ref.salvoInProgress = false;
        if (ref.xpmlSlot == "长枪") unit.__sam4Xpml21 = ref;
        ref.生命周期函数列表.push({动作:disposeInstallation,
            额外参数:{ref:ref, installation:ref.xpmlInstallation}});
        tick(ref);
    }

    private static function owns(ref:Object):Boolean {
        if (ref == null) return false;
        var unit:MovieClip = ref.自机;
        return ref.xpmlInstalled === true && ref.xpmlBinding === ref.gunBinding
            && unit._parent != undefined && unit.__sam4Xpml21 === ref
            && unit.长枪 === ref.item && unit.version === ref.版本号
            && unit.dispatcher === ref.xpmlDispatcher
            && (ref.gunBinding == null || GunLifecycleBinding.isLive(ref.gunBinding));
    }

    public static function tick(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        var slot:String = ref.xpmlSlot;
        if (slot == "长枪" ? !owns(ref) : !org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(ref.gunBinding)) {
            dispose(ref);
            return;
        }
        if (ref.salvo != null && !validSalvo(ref, ref.salvo)) abortSalvo(ref, ref.salvo, "owner_lost");
        var cap:Number = WeaponAmmoRuntime.capacity(unit, slot);
        var reloading:Boolean = EquipmentFireIntent.isHeld(unit, slot) && !!unit.man.换弹标签;
        var animation:MovieClip = unit[slot + "_引用"].动画;
        var frame:Number = !reloading && cap > 0 && cap - Number(ref.item.value.shot || 0) > 0 ? 1 : 2;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    private static function disposeInstallation(owner:Object):Void {
        if (owner.ref.xpmlInstallation === owner.installation) dispose(owner.ref);
    }

    public static function dispose(ref:Object):Void {
        if (ref == null) return;
        ref.xpmlInstalled = false;
        abortSalvo(ref, ref.salvo, "disposed");
        if (ref.自机.__sam4Xpml21 === ref) delete ref.自机.__sam4Xpml21;
    }

    public static function canFireSalvo(unit:Object):Boolean {
        var ref:Object = unit.__sam4Xpml21;
        return owns(ref) && ref.guidedUpgrade && !ref.salvoInProgress
            && unit.攻击模式 == "长枪" && unit.hp > 0 && !unit.倒地
            && !unit.man.换弹标签 && unit.enableShoot !== false
            && !_root.暂停 && _root.gameworld.__stageIntroExecutionHeld !== true
            && !ShootCore.isPresentationControlled(unit);
    }

    /**
     * 一次费用提交、一条有效帧任务。先登记可取消的任务再结算资源，
     * 失败登记不扣费；提交之后的中断不退款，也不重放已提交的库存写。
     * 120ms 按累计帧期限量化，回调从实际执行帧安排下一发，绝不追债补发。
     */
    public static function tryFireSalvo(unit:Object):Boolean {
        if (!canFireSalvo(unit)) return false;
        var ref:Object = unit.__sam4Xpml21;
        var muzzle:MovieClip = unit.长枪_引用.枪口位置;
        var template:Object = unit.man.子弹属性;
        if (!muzzle || !template || !isFinite(Number(template.子弹威力)) || !(Number(template.子弹速度) > 0)
                || typeof ref.xpmlDispatcher.subscribe != "function" || typeof ref.xpmlDispatcher.unsubscribe != "function"
                || _root.gameworld[unit._name] !== unit || typeof _root.子弹区域shoot传递 != "function") return false;
        var skill:Object = unit.主动战技.长枪;
        var mpCost:Number = skill && skill.名字 == "制导火箭" ? Number(skill.消耗mp) : 0;
        if (mpCost !== 0 && (!ResourceNumber.canPayMp(unit, mpCost) || unit.mp < mpCost)) {
            return SkillResourceService.reject(unit, "mp");
        }
        var origin:Object = {};
        MuzzleWorldShoot.populate(muzzle, MovieClip(unit), origin);
        if (!isFinite(origin.shootX) || !isFinite(origin.shootY) || !isFinite(origin.shootZ)) return false;

        var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
        var frameMs:Number = wheel.每帧毫秒;
        if (!(frameMs > 0) || !isFinite(frameMs)) return false;
        var seq:Number = Number(ref.salvoSeq || 0) + 1;
        var targets:Array = selectTargets(unit, _root.帧计时器.获取敌人缓存(unit, 1), ref.targetRange, 5);
        var snapshots:Array = [];
        for (var i:Number = 0; i < targets.length; i++) {
            snapshots.push({target:targets[i], dispatcher:targets[i].dispatcher});
        }
        var cast:Object = {world:StageReturnFlow.worldIdentity(_root.gameworld),
            template:_root.对象浅拷贝(template), targets:snapshots, index:0,
            actorName:unit._name, actorVersion:unit.version,
            actorDispatcher:unit.dispatcher, actorRegistry:unit.__gunLifecycleBindings,
            intervalFrames:SHOT_INTERVAL_MS / frameMs, wheel:wheel, task:null, seq:seq,
            dispatcher:ref.xpmlDispatcher, cancel:createCancel(ref, seq),
            receipt:{resourceCommitted:false, resourceOutcome:"not_attempted", mpCommitted:false,
                actorRetiredAfterResource:false, plannedRounds:0, emittedRounds:0, rounds:0,
                terminal:false, reason:"pending"}};
        ref.lastSalvoReceipt = cast.receipt;
        ref.salvoSeq = seq;
        ref.salvo = cast;
        ref.salvoInProgress = true;
        var committed:Boolean = false;
        // This skill transaction is a cold boundary. A fault must retire its
        // task/listeners; it must never escape into the wheel's dispatch loop.
        try {
            var bus:EventBus = EventBus.getInstance();
            cast.bus = bus;
            if (!bus.subscribe("SceneChanged", cast.cancel, cast)) { abortSalvo(ref, cast, "registration_rejected"); return false; }
            if (!cast.dispatcher.subscribe("death", cast.cancel, cast)
                    || !cast.dispatcher.subscribe("unload", cast.cancel, cast)) { abortSalvo(ref, cast, "registration_rejected"); return false; }
            cast.task = wheel.addGameFrameTask(fireScheduledShot, nextDelay(cast), [ref, seq]);
            if (cast.task == null) { abortSalvo(ref, cast, "registration_rejected"); return false; }
            // An inventory listener may throw after a real write. Until the API
            // returns, its outcome is unknown; never label that as refunded.
            cast.receipt.resourceOutcome = "unknown";
            var salvoCount:Number = commitAmmo(unit);
            if (!(salvoCount > 0)) {
                cast.receipt.resourceOutcome = "rejected";
                abortSalvo(ref, cast, "resource_rejected");
                if (!sameActor(ref, cast)) { cast.receipt.actorRetiredAfterResource = true; return false; }
                return SkillResourceService.reject(unit, "item");
            }
            committed = true;
            cast.receipt.resourceCommitted = true;
            cast.receipt.resourceOutcome = "committed";
            cast.receipt.plannedRounds = salvoCount;
            if (sameActor(ref, cast)) {
                // Reentry can consume MP without changing the actor. Do not make
                // that balance negative or borrow payment from a successor MC.
                if (mpCost === 0 || (ResourceNumber.canPayMp(unit, mpCost) && unit.mp >= mpCost)) {
                    if (mpCost > 0) unit.mp -= mpCost;
                    cast.receipt.mpCommitted = true;
                }
            } else cast.receipt.actorRetiredAfterResource = true;
            if (!validSalvo(ref, cast)) {
                abortSalvo(ref, cast, "owner_lost");
            } else if (!cast.receipt.mpCommitted) {
                abortSalvo(ref, cast, "mp_changed_after_resource");
            } else {
                // Inventory submission can synchronously replace this binding.
                // Only this cast may publish the pending count on its reflector.
                cast.count = salvoCount;
                ref.salvoPending = salvoCount;
                if (!fireShot(ref, cast)) abortSalvo(ref, cast, "emission_rejected");
                else completeShot(ref, cast);
            }
        } catch (error) {
            if (!sameActor(ref, cast)) cast.receipt.actorRetiredAfterResource = true;
            abortSalvo(ref, cast, "exception");
            trace("[Sam4Xpml21] cast aborted after fault; committed=" + committed + " " + error);
        }
        if (committed && sameActor(ref, cast) && owns(ref)) {
            // Acceptance is already final. Optional pose/HUD callbacks cannot
            // turn a paid salvo into a false failure at the shared-CD caller.
            try {
                tick(ref);
                if (sameActor(ref, cast) && owns(ref)
                        && _root.控制目标 === unit._name && unit.攻击模式 == "长枪") {
                    var man:MovieClip = unit.man;
                    if (typeof man.刷新弹匣数显示 == "function") {
                        var stock:Number = ShootInitCore.resolveMagazineStock(unit, man.使用弹匣名称);
                        if (sameActor(ref, cast) && owns(ref)) {
                            man.剩余弹匣数 = stock;
                            man.刷新弹匣数显示();
                        }
                    }
                    if (sameActor(ref, cast) && owns(ref)) {
                        var remaining:Number = Math.max(0, WeaponAmmoRuntime.capacity(unit, "长枪") - Number(ref.item.value.shot));
                        EquipmentFireIntent.publishMainLongGunUpdateBullet(unit.dispatcher, unit, "主手射击中", remaining);
                    }
                }
            } catch (presentationError) {
                cast.receipt.presentationError = String(presentationError);
                trace("[Sam4Xpml21] committed presentation failed: " + presentationError);
            }
        }
        // The atomic skill caller uses this Boolean for resource/CD acceptance.
        // Actual emission is recorded separately; committed cancellation is not refunded.
        return committed;
    }

    private static function createCancel(ref:Object, seq:Number):Function {
        return function():Void {
            if (ref.salvoSeq === seq) Sam4Xpml21Controller.abortSalvo(ref, ref.salvo, "cancelled");
        };
    }

    /** Ordinary identities survive MC path aliases and same-ref installation changes. */
    private static function sameActor(ref:Object, cast:Object):Boolean {
        var unit:MovieClip = ref.自机;
        return unit._parent != undefined && unit.version === cast.actorVersion
            && unit.dispatcher === cast.actorDispatcher && unit.__gunLifecycleBindings === cast.actorRegistry
            && cast.world === _root.gameworld.__stageReturnWorldIdentity
            && _root.gameworld[cast.actorName] === unit;
    }

    private static function validSalvo(ref:Object, cast:Object):Boolean {
        var unit:MovieClip = ref.自机;
        return ref.salvo === cast && owns(ref) && cast.world != null
            && cast.world === _root.gameworld.__stageReturnWorldIdentity
            && _root.gameworld[unit._name] === unit && unit.hp > 0 && !unit.倒地
            && unit.攻击模式 == "长枪" && unit.enableShoot !== false && !unit.man.换弹标签
            && _root.gameworld.__stageIntroExecutionHeld !== true
            && !ShootCore.isPresentationControlled(unit);
    }

    private static function nextDelay(cast:Object):Number {
        var index:Number = Math.max(0, cast.index - 1);
        return Math.max(1, Math.ceil((index + 1) * cast.intervalFrames) - Math.ceil(index * cast.intervalFrames));
    }

    /** A repeating wheel node has at most one outstanding callback per cast. */
    private static function fireScheduledShot(ref:Object, seq:Number):Number {
        if (ref == null || Number(ref.salvoSeq) !== seq) return 0;
        var cast:Object = ref.salvo;
        if (cast == null || !validSalvo(ref, cast)) { abortSalvo(ref, cast, "owner_lost"); return 0; }
        // Synchronous resource listeners can dispatch frames before commit returns.
        if (!(cast.count > 0)) return 1;
        // A pause acquired during this frame's event dispatch must also block
        // emission; the effective frame wheel itself stays frozen afterwards.
        if (_root.暂停 === true) return 1;
        try {
            if (!fireShot(ref, cast)) {
                abortSalvo(ref, cast, "emission_rejected"); return 0;
            }
            completeShot(ref, cast);
        } catch (error) {
            abortSalvo(ref, cast, "exception");
            trace("[Sam4Xpml21] scheduled shot aborted: " + error);
            return 0;
        }
        return ref.salvo === cast ? nextDelay(cast) : 0;
    }

    private static function completeShot(ref:Object, cast:Object):Void {
        if (ref.salvo !== cast) return;
        cast.index++;
        ref.salvoPending = cast.count - cast.index;
        if (!(ref.salvoPending > 0)) abortSalvo(ref, cast, "completed");
    }

    /** Exact task/dispatcher retirement. Captured objects cannot bind to a new scene. */
    private static function abortSalvo(ref:Object, expected:Object, reason:String):Void {
        if (ref == null) return;
        // Reentrant inventory/pose/sender code may already have installed a successor.
        // Finishing the old stack never clears that successor's task or active lock.
        if (expected != null && ref.salvo !== expected) {
            expected.receipt.terminal = true;
            expected.receipt.reason = reason || "cancelled";
            return;
        }
        var cast:Object = ref.salvo;
        ref.salvo = null;
        ref.salvoSeq = Number(ref.salvoSeq || 0) + 1;
        ref.salvoPending = 0;
        ref.salvoInProgress = false;
        if (cast == null) return;
        cast.receipt.terminal = true;
        cast.receipt.reason = reason || "cancelled";
        if (cast.task != null) cast.wheel.removeTask(cast.task);
        if (cast.bus != null) cast.bus.unsubscribe("SceneChanged", cast.cancel, cast);
        if (cast.dispatcher != null) {
            cast.dispatcher.unsubscribe("death", cast.cancel, cast);
            cast.dispatcher.unsubscribe("unload", cast.cancel, cast);
        }
        cast.template = cast.targets = cast.cancel = cast.dispatcher = cast.bus = null;
    }

    private static function commitAmmo(unit:Object):Number {
        var cap:Number = WeaponAmmoRuntime.capacity(unit, "长枪");
        if (!(cap > 0)) return 0;
        WeaponAmmoRuntime.ensure(unit, "长枪");
        var k:Number = WeaponAmmoRuntime.count(cap - Number(unit.长枪.value.shot || 0));
        var wanted:Number = Math.min(5, cap);
        var hero:Boolean = _root.控制目标 === unit._name;

        if (k < wanted) {
            if (!hero) return wanted;
            if (ItemUtil.singleContain(AMMO, 1) != null) {
                // A failed submit leaves this cast unfired. The inventory authority marks successful writes dirty.
                return ItemUtil.singleSubmit(AMMO, 1, {source:"weapon_cost", reason:"sam4_xpml21_salvo"}) ? wanted : 0;
            }
        }
        var rounds:Number = Math.min(k, wanted);
        if (rounds > 0) {
            for (var i:Number = 0; i < rounds; i++) WeaponAmmoRuntime.consume(unit, "长枪");
            if (hero && _root.存档系统 != null) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        }
        return rounds;
    }

    /** Take the nearest distinct live enemies without sorting or retaining the shared cache. */
    public static function selectTargets(unit:Object, cache:Array, range:Number, limit:Number):Array {
        #include "../macros/FLAG_UNIT_BULLET.as"
        var targets:Array = [];
        var distances:Array = [];
        var rangeSq:Number = range * range;
        for (var i:Number = 0; i < cache.length; i++) {
            var candidate:Object = cache[i];
            if (candidate == null || !(candidate.hp > 0) || candidate._killed === true
                    || (candidate.flags & FLAG_UNIT_BULLET) != 0) continue;
            var dx:Number = candidate._x - unit._x;
            var dy:Number = candidate._y - unit._y;
            var distance:Number = dx * dx + dy * dy;
            if (!isFinite(distance) || distance > rangeSq) continue;

            var index:Number = targets.length;
            for (var j:Number = 0; j < targets.length; j++) {
                if (targets[j] === candidate) {
                    index = -1;
                    break;
                }
                if (index == targets.length && distance < distances[j]) index = j;
            }
            if (index < 0 || index >= limit) continue;
            targets.splice(index, 0, candidate);
            distances.splice(index, 0, distance);
            if (targets.length > limit) {
                targets.pop();
                distances.pop();
            }
        }
        return targets;
    }

    /** 单发出膛：每发都带自己的枪口火焰与音效，形成连续发射的视听反馈。 */
    private static function fireShot(ref:Object, cast:Object):Boolean {
        if (!validSalvo(ref, cast) || _root.暂停) return false;
        var unit:MovieClip = ref.自机;
        var man:Object = unit.man;
        // Match ShootCore: the movement rig chooses the current pose BEFORE
        // sampling its muzzle. Never force a standing/idle state after a cast.
        if (typeof man.prepareStandardShotPose == "function") man.prepareStandardShotPose("射击");
        else if (typeof man.gotoAndPlay == "function") man.gotoAndPlay("射击");
        // A pose hook can synchronously unload/switch the equipment or acquire pause.
        if (!validSalvo(ref, cast) || _root.暂停) return false;
        var muzzle:MovieClip = unit[ref.xpmlSlot + "_引用"].枪口位置;
        var origin:Object = {};
        if (muzzle) MuzzleWorldShoot.populate(muzzle, unit, origin);
        if (!muzzle || !isFinite(origin.shootX) || !isFinite(origin.shootY) || !isFinite(origin.shootZ)) return false;
        var targets:Array = cast.targets;
        var index:Number = cast.index;
        var prop:Object = _root.对象浅拷贝(cast.template);
        prop.发射者 = unit._name;
        prop.子弹种类 = GUIDED_BULLET;
        prop.霰弹值 = 1;
        prop.角度偏移 = (Math.random() * 2 - 1) * SALVO_JITTER_DEG;
        prop.子弹散射度 = 0;
        prop.速度X = prop.速度Y = prop.ZY比例 = prop.Z偏移 = undefined;
        // The normal gun template may already have passed through the factory as another bullet type.
        delete prop.flags;
        delete prop.stateFlags;
        delete prop.pierceLimit;
        delete prop.fixedRotation;
        prop.shootX = origin.shootX;
        prop.shootY = origin.shootY;
        prop.shootZ = origin.shootZ;
        prop.sam4BoundTarget = null;
        delete prop.sam4BoundTargetDispatcher;
        // 各自锁定按距离轮转分配到的目标（selectTargets 由近到远），保留齐射覆盖多目标的清场能力。
        if (targets.length > 0) {
            var snapshot:Object = targets[index % targets.length];
            var target:MovieClip = snapshot.target;
            if (target.dispatcher === snapshot.dispatcher && target.hp > 0
                    && _root.gameworld[target._name] === target) {
                prop.sam4BoundTarget = target;
                prop.sam4BoundTargetDispatcher = snapshot.dispatcher;
            } else prop.sam4BoundTarget = null;
        } else {
            prop.sam4BoundTarget = null;
        }
        var receipt:Object = cast.receipt;
        receipt.rounds = 0;
        try { _root.子弹区域shoot传递(prop, receipt); }
        finally {
            // Factory increments before muzzle/audio. Keep already-created rounds
            // even when those later callbacks throw; no return-value guess/double count.
            if (receipt.rounds > 0) receipt.emittedRounds += receipt.rounds;
        }
        // 战技绕开 WeaponFireCore，每发弹体确实建成的发射补交持枪后坐，手臂才会逐发抖动。
        if (receipt.rounds > 0) commitShotRecoil(ref, receipt.rounds);
        return receipt.rounds > 0;
    }

    private static function commitShotRecoil(ref:Object, count:Number):Void {
        var slot:String = ref.xpmlSlot || "长枪";
        if (slot != "长枪") return;
        var unit:MovieClip = ref.自机;
        var man:MovieClip = unit.man;
        if (man == null) return;
        var item:Object = unit[slot];
        if (item == null) return;
        var token:Object = man.__gunPoseToken;
        if (token == null || typeof man.commitGunPoseShot != "function") return;
        if (!man.射击许可标签 || man.换弹标签) return;
        try {
            man.commitGunPoseShot(slot, item, token, count > 0 ? count : 1);
        } catch (eRecoil:Error) {}
    }
}
