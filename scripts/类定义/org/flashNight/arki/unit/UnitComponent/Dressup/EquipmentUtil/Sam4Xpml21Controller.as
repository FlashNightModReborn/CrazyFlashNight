import org.flashNight.arki.item.ItemUtil;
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
    // 暂停期间的顺延重试间隔。
    private static var PAUSE_RETRY_MS:Number = 100;
    // 弹道不再呈整齐扇形：五发共用同一朝向，每发只带一点随机偏移，形成"直线但不规整"的弹流。
    private static var SALVO_JITTER_DEG:Number = 4;

    // Register before DressupInitializer loads the item's root skill. This does not write a unit's slot.
    public static function installSkill(root:Object):Void {
        root.主动战技函数.长枪.制导火箭 = {原子释放:true, 固定资源消耗:true,
            释放许可判定:canFireSalvo, 释放:tryFireSalvo};
    }

    public static function init(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.xpmlSlot = ref.装备类型 || "长枪";
        ref.item = unit[ref.xpmlSlot];
        ref.guidedUpgrade = param.guidedUpgrade === true || param.guidedUpgrade === "true";
        var range:Number = Number(param.targetRange);
        ref.targetRange = range > 0 && isFinite(range) ? range : 900;
        ref.salvoPending = 0;
        ref.salvoSeq = 0;
        ref.salvoInProgress = false;
        if (ref.xpmlSlot == "长枪") unit.__sam4Xpml21 = ref;
        ref.生命周期函数列表.push({动作:dispose, 额外参数:ref});
        tick(ref);
    }

    private static function owns(ref:Object):Boolean {
        if (ref == null) return false;
        var unit:MovieClip = ref.自机;
        return unit.__sam4Xpml21 === ref && unit.长枪 === ref.item && unit.version === ref.版本号;
    }

    public static function tick(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        var slot:String = ref.xpmlSlot;
        if (slot == "长枪" ? !owns(ref) : !org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(ref.gunBinding)) {
            dispose(ref);
            return;
        }
        var cap:Number = WeaponAmmoRuntime.capacity(unit, slot);
        var reloading:Boolean = EquipmentFireIntent.isHeld(unit, slot) && !!unit.man.换弹标签;
        var animation:MovieClip = unit[slot + "_引用"].动画;
        var frame:Number = !reloading && cap > 0 && cap - Number(ref.item.value.shot || 0) > 0 ? 1 : 2;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    public static function dispose(ref:Object):Void {
        if (ref == null) return;
        abortSalvo(ref);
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
     * 释放「制导火箭」：弹药与目标一次性结算，火箭按 SHOT_INTERVAL_MS 间隔逐发连续出膛。
     * 首发立即发射，其余交给帧计时器排队；整轮发射期间 salvoInProgress 保持为 true，
     * 防止连点重复释放。序列号 salvoSeq 用于作废换枪 / 死亡 / 换场后的残留任务。
     */
    public static function tryFireSalvo(unit:Object):Boolean {
        if (!canFireSalvo(unit)) return false;
        var ref:Object = unit.__sam4Xpml21;
        var muzzle:MovieClip = unit.长枪_引用.枪口位置;
        var template:Object = unit.man.子弹属性;
        if (!muzzle || !template || !isFinite(Number(template.子弹威力)) || !(Number(template.子弹速度) > 0)
                || _root.gameworld[unit._name] !== unit || typeof _root.子弹区域shoot传递 != "function") return false;

        var skill:Object = unit.主动战技.长枪;
        var mpCost:Number = skill && skill.名字 == "制导火箭" ? Number(skill.消耗mp) : 0;
        if (mpCost !== 0 && (!ResourceNumber.canPayMp(unit, mpCost) || unit.mp < mpCost)) {
            return SkillResourceService.reject(unit, "mp");
        }

        var origin:Object = {};
        MuzzleWorldShoot.populate(muzzle, MovieClip(unit), origin);
        if (!isFinite(origin.shootX) || !isFinite(origin.shootY) || !isFinite(origin.shootZ)) return false;

        var salvoCount:Number = commitAmmo(unit);
        if (!(salvoCount > 0)) return SkillResourceService.reject(unit, "item");
        if (mpCost > 0) unit.mp -= mpCost;

        var cache:Array = _root.帧计时器.获取敌人缓存(unit, 1);
        var targets:Array = selectTargets(unit, cache, ref.targetRange, salvoCount);

        var seq:Number = Number(ref.salvoSeq || 0) + 1;
        ref.salvoSeq = seq;
        ref.salvoPending = salvoCount;
        ref.salvoInProgress = true;

        // 第一发即刻出膛。
        fireShot(unit, template, origin, targets, salvoCount, 0);
        completeShot(ref);

        // 其余各发按固定间隔排队，逐发连续发射。
        if (typeof _root.帧计时器.添加单次任务 == "function") {
            for (var i:Number = 1; i < salvoCount; i++) {
                _root.帧计时器.添加单次任务(fireScheduledShot, SHOT_INTERVAL_MS * i,
                    ref, template, targets, salvoCount, i, seq);
            }
        } else {
            // 无调度器时退化为原来的齐射，避免吞掉已结算的弹药。
            for (i = 1; i < salvoCount; i++) {
                fireShot(unit, template, origin, targets, salvoCount, i);
                completeShot(ref);
            }
        }

        if (owns(ref)) {
            tick(ref);
            if (_root.控制目标 === unit._name && unit.攻击模式 == "长枪") {
                var man:MovieClip = unit.man;
                if (typeof man.刷新弹匣数显示 == "function") {
                    man.剩余弹匣数 = ShootInitCore.resolveMagazineStock(unit, man.使用弹匣名称);
                    man.刷新弹匣数显示();
                }
                var remaining:Number = Math.max(0, WeaponAmmoRuntime.capacity(unit, "长枪") - Number(ref.item.value.shot));
                EquipmentFireIntent.publishMainLongGunUpdateBullet(unit.dispatcher, unit, "主手射击中", remaining);
            }
        }
        return true;
    }

    /** 排队中的后续火箭：重新校验持有关系与枪口世界坐标，按当前姿态出膛。 */
    private static function fireScheduledShot(ref:Object, template:Object, targets:Array,
            count:Number, index:Number, seq:Number):Void {
        if (ref == null || Number(ref.salvoSeq) !== seq) return;
        var unit:MovieClip = ref.自机;
        if (!owns(ref) || !(unit.hp > 0) || unit.倒地) {
            abortSalvo(ref);
            return;
        }
        if (_root.暂停) {
            // 暂停帧内不发射也不消耗这一发，稍后顺延。
            _root.帧计时器.添加单次任务(fireScheduledShot, PAUSE_RETRY_MS,
                ref, template, targets, count, index, seq);
            return;
        }
        var muzzle:MovieClip = unit[ref.xpmlSlot + "_引用"].枪口位置;
        var origin:Object = {};
        if (muzzle) MuzzleWorldShoot.populate(muzzle, unit, origin);
        if (!muzzle || !isFinite(origin.shootX) || !isFinite(origin.shootY) || !isFinite(origin.shootZ)) {
            abortSalvo(ref);
            return;
        }
        fireShot(unit, template, origin, targets, count, index);
        completeShot(ref);
    }

    private static function completeShot(ref:Object):Void {
        var pending:Number = Number(ref.salvoPending);
        if (!(pending > 0)) {
            ref.salvoPending = 0;
            ref.salvoInProgress = false;
            return;
        }
        pending--;
        ref.salvoPending = pending;
        if (pending <= 0) ref.salvoInProgress = false;
    }

    /** 作废整轮发射：序列号自增使尚未执行的排队任务全部失效。 */
    private static function abortSalvo(ref:Object):Void {
        if (ref == null) return;
        ref.salvoSeq = Number(ref.salvoSeq || 0) + 1;
        ref.salvoPending = 0;
        ref.salvoInProgress = false;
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
            if (hero && _root.存档系统 != null) _root.存档系统.dirtyMark = true;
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
    private static function fireShot(unit:Object, template:Object, origin:Object, targets:Array,
            count:Number, index:Number):Void {
        var prop:Object = _root.对象浅拷贝(template);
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
        // 各自锁定按距离轮转分配到的目标（selectTargets 由近到远），保留齐射覆盖多目标的清场能力。
        if (targets.length > 0) {
            prop.sam4BoundTarget = targets[index % targets.length];
            prop.sam4BoundTargetDispatcher = prop.sam4BoundTarget.dispatcher;
        } else {
            prop.sam4BoundTarget = null;
        }
        // 与普通射击一致：出膛前让当前身体播一次「射击」姿态，否则角色会站着不动。
        // 换弹动画期间不打断时间轴，否则换弹标签残留会把后续射击全部锁死。
        var man:Object = unit.man;
        if (man != undefined && man != null && man.换弹标签 != true
                && typeof man.gotoAndPlay == "function") {
            man.gotoAndPlay("射击");
        }
        _root.子弹区域shoot传递(prop);
    }
}
