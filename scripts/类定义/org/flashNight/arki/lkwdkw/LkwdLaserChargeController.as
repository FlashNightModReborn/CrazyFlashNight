import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.lkwdkw.LkwdShotSupport;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;

/**
 * LkwdLaserChargeController - 激光动力枪（普通 / 满配）控制器。
 *
 * 普通（initParam chargeEnabled=false, chargeToggleAllowed=false, ammoCostPerShot=10）：
 *  - 正常模式按住连射：每次发射 1 束能量激光束（子弹种类 能量激光束，魔法/能，威力 3000），
 *    一次消耗 10 发弹匣弹药；射速按武器 interval=1000ms（1 发/s），按住射击键持续连射；
 *  - 正常模式激光束最多穿透 3 个敌人（pierceLimit=3）。
 * 满配（initParam chargeEnabled=true, chargeToggleAllowed=true, ammoCostPerShot=10）：
 *  - 初始默认正常模式（equipment.value.lkwdLaserChargeMode 未记录时），Q（武器变形键）可在 正常模式 / 蓄力模式 间切换；
 *    切换结果写入 equipment.value.lkwdLaserChargeMode 持久化，过图/读档后恢复上次模式；
 *  - 正常模式：与普通款一致，按住连射、单束消耗 10 发、最多穿透 3 个敌人；
 *  - 蓄力模式轻点（未蓄力）：同正常单束；
 *  - 蓄力模式按住：每秒消耗 chargeRoundsPerSecond 发弹匣弹药并累计等量层数（默认 20 发/s、最多 50 层，按帧累加实现，满蓄约 2.5 秒）；
 *    蓄力按「级」结算：每累计满 5 发所需的时间（约 7.5 帧）一次性扣减 5 发弹匣弹药并累加 5 层，而非逐发扣减；
 *    蓄力过程中弹匣余量不足以支付下一档（< 5 发，即打空）时立即发射当前层数，不等松手；
 *  - 纵向攻击判定：纵向攻击范围直接取武器数据 bulletsize（普通 45 / 满配 45）及配件修正，不再运行时倍乘；
 *  - 蓄力时枪口出现随蓄力层数增强的动态静电电弧（仅表现，每帧重绘，停蓄即消失）；
 *  - 音效：射击 wolf2_lk_fire.wav；蓄力循环 159237（经 sounds/cfx/laser_charge.swf 载体循环播放，松手/取消/暂停即停）；
 *    满蓄力（50 层）射击改用 wolf2_lk_fire_full.wav；
 *  - 松手时若累计 >= minChargeRounds：发射 1 束强化能量激光束：
 *      伤害 = 基础威力 × (1 + 0.5 × floor(层数/5))（每 5 发一级 +0.5 倍，满 50 层为 6.0 倍），
 *      特例：只蓄到 5 发（仅 1 级）时伤害为原威力的一半（0.5 倍，满配 1800→900），
 *      仅满层（50 层）时伤害类型变为真伤，未满层仍为魔法/能。
 * 控制器只接管玩家主控单位的长枪槽；不修改单位其它属性或全局函数表。
 */
class org.flashNight.arki.lkwdkw.LkwdLaserChargeController {
    private static var SLOT:String = "长枪";
    private static var KIND:String = "能量激光束";
    private static var TRUE_DAMAGE:String = "真伤";
    private static var MAGIC_DAMAGE:String = "魔法";
    private static var MAGIC_TYPE:String = "能";
    private static var CHARGE_TIER_ROUNDS:Number = 5;
    private static var CHARGE_STEP_ROUNDS:Number = 5;
    private static var CHARGE_BONUS_PER_TIER:Number = 0.5;
    private static var CHARGE_ONLY_ONE_TIER_BONUS:Number = 0.5;
    private static var NORMAL_PIERCE_LIMIT:Number = 3;
    private static var DEFAULT_RPS:Number = 5;
    private static var DEFAULT_MAX:Number = 50;
    private static var DEFAULT_MIN:Number = 1;
    private static var DEFAULT_COST:Number = 10;
    private static var FIRE_SOUND:String = "wolf2_lk_fire.wav";
    private static var FIRE_SOUND_FULL:String = "wolf2_lk_fire_full.wav";
    private static var CHARGE_SOUND_VOL:Number = 0.8;
    private static var CHARGE_SOUND_LIBS:Array = ["sounds/cfx/laser_charge.swf", "../sounds/cfx/laser_charge.swf"];

    private var ref:Object;
    private var unit:MovieClip;
    private var equipment:Object;
    private var dispatcher:Object;
    private var active:Boolean;
    private var world:Object;
    private var oldAttack:Function;
    private var wrappedAttack:Function;
    private var startBinding:Object;
    private var oldFire:Function;
    private var wrappedFire:Function;

    private var chargeEnabled:Boolean;
    private var chargeMode:Boolean;
    private var toggleAllowed:Boolean;
    private var ammoCostPerShot:Number;
    private var shotIntervalFrames:Number;
    private var frame:Number;
    private var nextShotFrame:Number;
    private var waitForRelease:Boolean;

    private var charging:Boolean;
    private var chargeRounds:Number;
    private var chargeWaitFrames:Number;
    private var chargeAgeFrames:Number;
    private var sawHold:Boolean;
    private var roundsPerSecond:Number;
    private var maxChargeRounds:Number;
    private var minChargeRounds:Number;
    private var chargeSoundOn:Boolean;
    private var chargeFxLayer:MovieClip;

    /** 预加载蓄力循环音载体（sounds/cfx/laser_charge.swf），避免首次蓄力时音效延迟。 */
    public static function preloadChargeSound():Void {
        var list:Array = _root.__lkwdChargeSoundLibs;
        if (list != null) return;
        list = [];
        _root.__lkwdChargeSoundLibs = list;
        var host:MovieClip = _root;
        var i:Number = 0;
        for (i = 0; i < CHARGE_SOUND_LIBS.length; i++) {
            try {
                var m:MovieClip = host.createEmptyMovieClip("__lkwdChargeLib" + i, host.getNextHighestDepth());
                if (m != null) {
                    m.loadMovie(String(CHARGE_SOUND_LIBS[i]));
                    list.push(m);
                }
            } catch (eLoad:Error) {}
        }
    }

    private static function effectVolume():Number {
        var m:Object = _root.soundEffectManager;
        if (m != null && typeof m.getGlobalVolume == "function") {
            var v:Number = Number(m.getGlobalVolume());
            if (!isNaN(v)) return v;
        }
        return 100;
    }

    private static function chargeSoundStart(vol:Number):Boolean {
        var list:Array = _root.__lkwdChargeSoundLibs;
        if (list == null) return false;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.lkwdChargeStart == "function") {
                try { mv.lkwdChargeStart(vol); return true; } catch (eS:Error) {}
            }
        }
        return false;
    }

    private static function chargeSoundStop():Void {
        var list:Array = _root.__lkwdChargeSoundLibs;
        if (list == null) return;
        var i:Number = 0;
        for (i = 0; i < list.length; i++) {
            var mv:Object = list[i];
            if (mv != null && typeof mv.lkwdChargeStop == "function") {
                try { mv.lkwdChargeStop(); } catch (eT:Error) {}
            }
        }
    }

    public static function initialize(ref:Object, param:Object):Void {
        if (ref == null || String(ref.装备类型) != SLOT) return;
        var unit:MovieClip = ref.自机;
        if (unit == null) return;
        preloadChargeSound();
        var map:Object = unit.__lkwdLaserMap;
        if (map == null) {
            map = {};
            unit.__lkwdLaserMap = map;
        }
        var previous:Object = map[SLOT];
        if (previous != null) {
            try { previous.dispose(); } catch (ePrev:Error) {}
        }
        var ctl:LkwdLaserChargeController = new LkwdLaserChargeController(ref, param || {});
        map[SLOT] = ctl;
        unit.__lkwdLaserController = ctl;
        ref.laserChargeController = ctl;
    }

    public function LkwdLaserChargeController(ownerRef:Object, param:Object) {
        ref = ownerRef;
        unit = ownerRef.自机;
        equipment = unit[SLOT];
        dispatcher = unit.dispatcher;
        active = true;
        world = _root.gameworld;
        oldAttack = null;
        wrappedAttack = null;
        startBinding = null;
        oldFire = null;
        wrappedFire = null;

        var ce:Object = param.chargeEnabled;
        chargeEnabled = (ce == undefined || ce == null) ? true : LkwdShotSupport.readBool(ce);
        var tg:Object = param.chargeToggleAllowed;
        toggleAllowed = (tg == undefined || tg == null) ? false : LkwdShotSupport.readBool(tg);
        // 满配激光动力枪默认正常模式；Q 切换后的模式写入装备 value 持久化，过图/读档后恢复上次模式。
        var savedCharge:Object = null;
        if (equipment != null && equipment.value != null) savedCharge = equipment.value.lkwdLaserChargeMode;
        if (toggleAllowed) chargeMode = (savedCharge === true);
        else chargeMode = chargeEnabled;
        ammoCostPerShot = Math.floor(LkwdShotSupport.readNumber(param.ammoCostPerShot, DEFAULT_COST, 1));
        frame = 0;
        nextShotFrame = 0;
        waitForRelease = (unit.动作A == true);

        charging = false;
        chargeRounds = 0;
        chargeWaitFrames = 0;
        chargeAgeFrames = 0;
        sawHold = false;
        chargeSoundOn = false;
        chargeFxLayer = null;

        roundsPerSecond = LkwdShotSupport.readNumber(param.chargeRoundsPerSecond, DEFAULT_RPS, 0.5);
        maxChargeRounds = Math.floor(LkwdShotSupport.readNumber(param.maxChargeRounds, DEFAULT_MAX, 1));
        minChargeRounds = Math.floor(LkwdShotSupport.readNumber(param.minChargeRounds, DEFAULT_MIN, 1));
        if (minChargeRounds > maxChargeRounds) minChargeRounds = maxChargeRounds;

        shotIntervalFrames = 30;
        var ms:Number = 1000;
        try {
            var attr:Object = unit.长枪属性;
            if (attr != null && attr.interval != undefined) {
                var iv:Number = Number(attr.interval);
                if (isFinite(iv) && iv > 0) ms = iv;
            }
        } catch (eIv:Error) {}
        shotIntervalFrames = Math.max(1, Math.round(ms / LkwdShotSupport.FRAME_MS));

        if (ownerRef.是否为主角 == true) {
            oldAttack = unit.攻击;
            if (typeof oldAttack == "function") {
                wrappedAttack = LkwdLaserChargeController.bindPrimary(this, oldAttack, null);
                unit.攻击 = wrappedAttack;
            }
            // 接管原生时间轴开火回调：避免射击动作帧再触发一次原生长枪射击（双发/多扣 1 发弹药）。
            oldFire = unit.长枪射击;
            if (typeof oldFire == "function") {
                wrappedFire = LkwdLaserChargeController.bindNativeFire(this, oldFire);
                unit.长枪射击 = wrappedFire;
            }
            ref.wasLkwdLaserQ = false;
            ref.lkwdLaserChargeMode = chargeMode;
            try {
                if (typeof _root.按键输入检测 == "function" && _root.武器变形键 != undefined) {
                    ref.wasLkwdLaserQ = _root.按键输入检测(unit, _root.武器变形键) ? true : false;
                }
            } catch (eQ:Error) {}
        }
        var lc:Object = {};
        lc["动作"] = cleanup;
        lc["额外参数"] = this;
        if (ref.生命周期函数列表 == null) ref.生命周期函数列表 = [];
        ref.生命周期函数列表.push(lc);
    }

    private static function bindPrimary(self:LkwdLaserChargeController, original:Function, binding:Object):Function {
        return function(request:Object) {
            if (self == null || !self.active) {
                original.call(this, request);
                return;
            }
            if (binding != null) {
                if (self.startBinding !== binding || binding.man !== self.unit.man) {
                    if (request != null) original.call(this, request);
                    return;
                }
            } else if (this !== self.unit) {
                original.call(this, request);
                return;
            }
            self.handleAttack(this, original, request);
        };
    }

    /** 原生时间轴（man 射击动作帧）调用的 unit.长枪射击：控制器拥有长枪时抑制其原生开火。 */
    private static function bindNativeFire(self:LkwdLaserChargeController, original:Function):Function {
        return function(muzzlePosition:MovieClip, bulletProps:Object):Boolean {
            if (self == null || !self.active) return original.call(this, muzzlePosition, bulletProps);
            if (!self.ownsEquipment()) return original.call(this, muzzlePosition, bulletProps);
            if (self.unit.__borrowedLongGunShot != null) return original.call(this, muzzlePosition, bulletProps);
            if (String(self.unit.攻击模式) != "长枪") return original.call(this, muzzlePosition, bulletProps);
            return false;
        };
    }

    private static function cleanup(controller:LkwdLaserChargeController):Void {
        controller.dispose();
    }

    private function ownsEquipment():Boolean {
        if (!active || unit == null) return false;
        if (unit._parent == undefined) return false;
        if (unit[SLOT] !== equipment) return false;
        if (unit.version !== ref.版本号) return false;
        if (unit.dispatcher !== dispatcher) return false;
        return true;
    }

    private function combatReady():Boolean {
        if (_root.暂停 == true) return false;
        if (!(unit.hp > 0) || unit.倒地 == true) return false;
        if (ShootCore.isPresentationControlled(unit)) return false;
        if (_root.gameworld.__stageIntroExecutionHeld === true) return false;
        return true;
    }

    private function ammoLeft():Number {
        if (equipment == null || equipment.value == null) return 0;
        var cap:Number = Number(unit[SLOT + "弹匣容量"]);
        if (!isFinite(cap)) return 0;
        var left:Number = cap - Number(equipment.value.shot || 0);
        return left > 0 ? left : 0;
    }

    private function hasAmmo():Boolean {
        return ammoLeft() > 0;
    }

    private function canAffordShot():Boolean {
        if (chargeMode) return ammoLeft() > 0;
        return ammoLeft() >= ammoCostPerShot;
    }

    private function toast(msg:String):Void {
        if (ref.是否为主角 == true && typeof _root.发布消息 == "function") {
            try { _root.发布消息(msg); } catch (eMsg:Error) {}
        }
    }

    private function handleToggleKey():Void {
        if (!toggleAllowed || !chargeEnabled) return;
        var keyConst:Number = 81;
        var k:Object = _root.武器变形键;
        if (k != undefined && isFinite(Number(k))) keyConst = Number(k);
        var rise:Boolean = false;
        try {
            rise = KeyEdgeTrigger.onRise(ref, unit, keyConst, "wasLkwdLaserQ");
        } catch (eKey:Error) {
            rise = false;
        }
        if (!rise) return;
        if (!combatReady()) return;
        if (String(unit.攻击模式) != SLOT) return;
        chargeMode = !chargeMode;
        cancelCharge();
        waitForRelease = false;
        ref.lkwdLaserChargeMode = chargeMode;
        // 模式持久化到装备 value：过图/读档后由构造器恢复，不再自动回到默认模式。
        if (equipment != null && equipment.value != null) equipment.value.lkwdLaserChargeMode = chargeMode;
        LkwdShotSupport.playSound("wolf2_kp_charge.wav");
        if (chargeMode) toast("激光动力枪：已切换至蓄力模式");
        else toast("激光动力枪：已切换至正常模式");
        try {
            if (_root.存档系统 != null) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        } catch (eSave:Error) {}
    }

    private function triggerReload(man:Object):Void {
        if (man == null) return;
        if (typeof man.开始换弹 == "function") {
            try { man.开始换弹(); } catch (eReload:Error) {}
        }
    }

    private function publishAmmo():Void {
        LkwdShotSupport.publishAmmo(unit, dispatcher, SLOT, equipment, ShootCore.primaryParams);
    }

    private function observeStart():Void {
        var man:MovieClip = unit.man;
        if (man == null) return;
        var original:Function = man.开始射击;
        if (String(unit.攻击模式) == SLOT && startBinding != null && man === startBinding.man
                && original === startBinding.wrapper) return;
        releaseStart();
        if (String(unit.攻击模式) != SLOT || typeof original != "function") return;
        var binding:Object = {man: man, original: original};
        binding.wrapper = LkwdLaserChargeController.bindPrimary(this, original, binding);
        startBinding = binding;
        man.开始射击 = binding.wrapper;
    }

    private function releaseStart():Void {
        var b:Object = startBinding;
        if (b == null) return;
        startBinding = null;
        try {
            if (b.man != null && b.man.开始射击 === b.wrapper) b.man.开始射击 = b.original;
        } catch (eRel:Error) {}
    }

    private function handleAttack(receiver:Object, original:Function, request:Object) {
        if (request != null) {
            return original.call(receiver, request);
        }
        if (!ownsEquipment() || unit.__borrowedLongGunShot != null) {
            return original.call(receiver, request);
        }
        if (String(unit.攻击模式) != SLOT) {
            cancelCharge();
            return original.call(receiver, request);
        }
        if (_root.暂停 == true) return;
        if (!combatReady()) {
            cancelCharge();
            return;
        }
        var man:MovieClip = unit.man;
        if (man == null) return;
        if (man.换弹标签) {
            cancelCharge();
            return;
        }
        if (man.射击许可标签 === false || unit.动作C) {
            cancelCharge();
            return;
        }
        if (!canAffordShot()) {
            cancelCharge();
            triggerReload(man);
            return;
        }
        if (chargeMode) {
            if (charging) return;
            if (frame < nextShotFrame) return;
            beginCharge();
            return;
        }
        // 正常模式：按住射击键按 interval 持续连射。
        tryNormalShot();
    }

    private function tryNormalShot():Void {
        if (_root.暂停 == true) return;
        if (!active || !ownsEquipment() || !combatReady()) return;
        if (unit.__borrowedLongGunShot != null) return;
        if (String(unit.攻击模式) != SLOT) return;
        if (unit.动作A != true) return;
        var man:MovieClip = unit.man;
        if (man == null) return;
        if (man.换弹标签) return;
        if (man.射击许可标签 === false || unit.动作C) return;
        if (frame < nextShotFrame) return;
        if (!canAffordShot()) {
            triggerReload(man);
            return;
        }
        fireBeam(false, 0);
    }

    private function beginCharge():Void {
        charging = true;
        chargeRounds = 0;
        chargeWaitFrames = 0;
        chargeAgeFrames = 0;
        sawHold = false;
        LkwdShotSupport.releaseSemiLock(unit, ShootCore.primaryParams);
        startChargeSound();
    }

    private function cancelCharge():Void {
        charging = false;
        chargeRounds = 0;
        chargeWaitFrames = 0;
        chargeAgeFrames = 0;
        sawHold = false;
        stopChargeSound();
        hideChargeStatic();
    }

    private function startChargeSound():Void {
        if (chargeSoundOn) return;
        var vol:Number = LkwdLaserChargeController.effectVolume();
        if (!(vol > 0)) return;
        var scaled:Number = vol * CHARGE_SOUND_VOL;
        if (scaled > 100) scaled = 100;
        if (LkwdLaserChargeController.chargeSoundStart(scaled)) chargeSoundOn = true;
    }

    private function stopChargeSound():Void {
        if (!chargeSoundOn) return;
        chargeSoundOn = false;
        LkwdLaserChargeController.chargeSoundStop();
    }

    private function hideChargeStatic():Void {
        var layer:MovieClip = chargeFxLayer;
        chargeFxLayer = null;
        if (layer != null) {
            try { if (layer._parent != undefined) layer.removeMovieClip(); } catch (eFx:Error) {}
        }
    }

    private static function fillDisc(mc:Object, cx:Number, cy:Number, r:Number, color:Number, alpha:Number):Void {
        var n:Number = 12;
        var i:Number = 0;
        mc.beginFill(color, alpha);
        for (i = 0; i <= n; i++) {
            var ang:Number = 6.283185307179586 * i / n;
            var px:Number = cx + Math.cos(ang) * r;
            var py:Number = cy + Math.sin(ang) * r;
            if (i == 0) mc.moveTo(px, py);
            else mc.lineTo(px, py);
        }
        mc.endFill();
    }

    private static function strokeBolt(mc:Object, pts:Array, w:Number, color:Number, alpha:Number):Void {
        var n:Number = pts.length;
        if (n < 4) return;
        mc.lineStyle(w, color, alpha);
        mc.moveTo(pts[0], pts[1]);
        var i:Number = 2;
        while (i + 1 < n) {
            mc.lineTo(pts[i], pts[i + 1]);
            i += 2;
        }
    }

    /** 蓄力时在枪口绘制动态静电：蓝色光晕 + 随机锯齿电弧 + 闪烁火花，强度随蓄力层数增强。 */
    private function drawChargeStatic():Void {
        var gw:MovieClip = _root.gameworld;
        if (gw == null) { hideChargeStatic(); return; }
        var man:Object = unit != null ? unit.man : null;
        if (man == null) { hideChargeStatic(); return; }
        var rawMuzzle:Object = LkwdShotSupport.muzzleOf(man, ShootCore.primaryParams);
        if (rawMuzzle == null || isNaN(rawMuzzle._x)) { hideChargeStatic(); return; }
        var muzzle:MovieClip = MovieClip(rawMuzzle);
        var tmp:Object = {};
        WeaponFireCore.updateMuzzlePosition(unit, muzzle, tmp);
        var x:Number = Number(tmp.shootX);
        var y:Number = Number(tmp.shootY);
        if (!isFinite(x) || !isFinite(y)) { hideChargeStatic(); return; }

        var layer:MovieClip = chargeFxLayer;
        if (layer == null || layer._parent !== gw) {
            chargeFxLayer = null;
            var hd:Number = -1;
            var node:Object = unit;
            var guard:Number = 0;
            while (node != null && node !== gw && guard < 32) {
                guard++;
                var up:Object = node._parent;
                if (up == null) break;
                if (up === gw) {
                    if (typeof node.getDepth == "function") hd = Number(node.getDepth());
                    break;
                }
                node = up;
            }
            var d:Number = -1;
            if (hd >= -16000) {
                d = hd + 2;
                var tries:Number = 0;
                while (tries < 48 && gw.getInstanceAtDepth(d) != undefined) { d++; tries++; }
                if (gw.getInstanceAtDepth(d) != undefined) d = -1;
            }
            if (d < 0) d = gw.getNextHighestDepth();
            layer = gw.createEmptyMovieClip("__lkwdChargeFx", d);
            if (layer == null) return;
            chargeFxLayer = layer;
        }
        layer.clear();
        layer._x = x;
        layer._y = y;

        var p:Number = 0;
        if (maxChargeRounds > 0) p = chargeRounds / maxChargeRounds;
        if (p < 0) p = 0;
        if (p > 1) p = 1;
        var full:Boolean = (chargeRounds >= maxChargeRounds);
        var power:Number = 0.45 + 0.55 * p;
        var seed:Number = (frame * 131 + 17) % 233280;

        // 1) 枪口光晕（随蓄力变亮变大）
        var glowR:Number = 10 + 13 * p;
        if (full) glowR += 3;
        LkwdLaserChargeController.fillDisc(layer, 0, 0, glowR * 1.55, 0x1B58FF, 10 + 8 * power);
        LkwdLaserChargeController.fillDisc(layer, 0, 0, glowR, 0x2E9BFF, 16 + 14 * power);
        LkwdLaserChargeController.fillDisc(layer, 0, 0, glowR * 0.5, 0xBFE8FF, 24 + 22 * power);

        // 2) 随机锯齿电弧（每次重绘）
        var bolts:Number = 3 + Math.floor(p * 3);
        if (full) bolts += 1;
        var i:Number = 0;
        var k:Number = 0;
        for (i = 0; i < bolts; i++) {
            seed = (seed * 9301 + 49297) % 233280;
            var a0:Number = 6.283185307179586 * (seed / 233280) + i * 1.7;
            seed = (seed * 9301 + 49297) % 233280;
            var len:Number = (13 + 15 * p) * (0.65 + 0.7 * (seed / 233280));
            if (full) len *= 1.18;
            var segs:Number = 5;
            var stepLen:Number = len / segs;
            var pts:Array = [];
            pts.push(0);
            pts.push(0);
            var cx:Number = 0;
            var cy:Number = 0;
            for (k = 1; k <= segs; k++) {
                seed = (seed * 9301 + 49297) % 233280;
                var ang:Number = a0 + ((seed / 233280) - 0.5) * 0.95;
                seed = (seed * 9301 + 49297) % 233280;
                var segL:Number = stepLen * (0.65 + 0.7 * (seed / 233280));
                cx += Math.cos(ang) * segL;
                cy += Math.sin(ang) * segL;
                pts.push(cx);
                pts.push(cy);
            }
            LkwdLaserChargeController.strokeBolt(layer, pts, 3.4, 0x1B58FF, 22 + 16 * power);
            LkwdLaserChargeController.strokeBolt(layer, pts, 1.9, 0x4FC3FF, 58 + 22 * power);
            LkwdLaserChargeController.strokeBolt(layer, pts, 0.9, 0xEDFBFF, 85 + 15 * power);
        }

        // 3) 游离火花
        var sparks:Number = 3 + (full ? 2 : 1);
        for (i = 0; i < sparks; i++) {
            seed = (seed * 9301 + 49297) % 233280;
            var sa:Number = 6.283185307179586 * (seed / 233280);
            seed = (seed * 9301 + 49297) % 233280;
            var sr:Number = (8 + 15 * p) * (0.5 + 0.7 * (seed / 233280));
            seed = (seed * 9301 + 49297) % 233280;
            var ra:Number = 0.8 + 1.5 * (seed / 233280);
            LkwdLaserChargeController.fillDisc(layer, Math.cos(sa) * sr, Math.sin(sa) * sr, ra, 0xDFF5FF, 60 + 30 * power);
        }
        if (full) LkwdLaserChargeController.fillDisc(layer, 0, 0, 5.5, 0xFFFFFF, 70);
    }

    public function tick():Void {
        if (!active) return;
        if (!ownsEquipment()) {
            dispose();
            return;
        }
        if (_root.gameworld !== world) {
            dispose();
            return;
        }
        if (ref.是否为主角 != true) return;
        if (_root.gameworld.__stageIntroExecutionHeld === true) return;
        if (_root.暂停 == true) {
            // 暂停时蓄力循环音与枪口静电一并停住；解除暂停后若仍在蓄力会自动恢复。
            stopChargeSound();
            hideChargeStatic();
            return;
        }
        frame++;
        observeStart();
        handleToggleKey();
        if (waitForRelease && unit.动作A != true) waitForRelease = false;
        if (!chargeMode) {
            stopChargeSound();
            hideChargeStatic();
            tryNormalShot();
            return;
        }
        if (!charging) return;
        var man:Object = unit.man;
        if (String(unit.攻击模式) != SLOT || !combatReady() || man == null
                || man.换弹标签 || man.射击许可标签 === false) {
            cancelCharge();
            return;
        }
        chargeAgeFrames++;
        if (unit.动作A === true) {
            sawHold = true;
            // 蓄力循环音 + 枪口动态静电：音量跟随音效音量设置；静音时停止循环。
            var ev:Number = LkwdLaserChargeController.effectVolume();
            if (!(ev > 0)) stopChargeSound();
            else if (!chargeSoundOn) startChargeSound();
            drawChargeStatic();
            // 按帧累加蓄力：每帧 +roundsPerSecond 发，满 30×5 触发一次扣减，一次扣 5 发并累加 5 层
            // （20 发/秒 ÷ 5 发/次 = 4 次/秒 ≈ 每 7.5 帧 1 次；10 次共 75 帧 ≈ 2.5 秒，总蓄力时间不变）。
            if (chargeRounds + CHARGE_STEP_ROUNDS <= maxChargeRounds && ammoLeft() >= CHARGE_STEP_ROUNDS) {
                chargeWaitFrames += roundsPerSecond;
                if (chargeWaitFrames >= 30 * CHARGE_STEP_ROUNDS) {
                    chargeWaitFrames -= 30 * CHARGE_STEP_ROUNDS;
                    var si:Number = 0;
                    for (si = 0; si < CHARGE_STEP_ROUNDS; si++) WeaponAmmoRuntime.consume(unit, SLOT, equipment);
                    chargeRounds += CHARGE_STEP_ROUNDS;
                    publishAmmo();
                    if (chargeRounds + CHARGE_STEP_ROUNDS > maxChargeRounds || ammoLeft() < CHARGE_STEP_ROUNDS) chargeWaitFrames = 0;
                }
            } else {
                chargeWaitFrames = 0;
            }
            // 蓄力中弹匣已打空（余量不足以支付下一档 5 发）：立刻按当前层数发射，不等松手。
            if (ammoLeft() < CHARGE_STEP_ROUNDS) {
                var exhaustedRounds:Number = chargeRounds;
                cancelCharge();
                if (exhaustedRounds >= minChargeRounds) fireBeam(true, exhaustedRounds);
                else fireBeam(false, 0);
            }
            return;
        }
        if (!sawHold && chargeAgeFrames < 2) return;
        var rounds:Number = chargeRounds;
        cancelCharge();
        if (rounds >= minChargeRounds) fireBeam(true, rounds);
        else fireBeam(false, 0);
    }

    /** charged=false 普通单束（消耗 ammoCostPerShot 发）；charged=true 蓄力强化真伤束（按层数倍率）。 */
    private function fireBeam(charged:Boolean, rounds:Number):Void {
        if (!active || !ownsEquipment() || !combatReady()) return;
        if (String(unit.攻击模式) != SLOT) return;
        var man:Object = unit.man;
        if (man == null || man.换弹标签 || man.射击许可标签 === false || unit.动作C) return;
        if (!charged && ammoLeft() < ammoCostPerShot) {
            triggerReload(man);
            return;
        }
        var params:Object = ShootCore.primaryParams;
        var template:Object = man[params.shootBulletAttrKey];
        if (template == null) return;

        var offset:Number = 0;
        var frameName:String = "射击" + params.prefix;
        if (_root.控制目标 === unit._name && !unit.上下移动射击) {
            if (unit.下行) {
                offset = 30;
                frameName = "下射击" + params.prefix;
            } else if (unit.上行) {
                offset = -30;
                frameName = "上射击" + params.prefix;
            }
        }
        if (typeof man.prepareStandardShotPose == "function") man.prepareStandardShotPose(frameName);
        else if (typeof man.gotoAndPlay == "function") man.gotoAndPlay(frameName);
        if (man.换弹标签 || man.射击许可标签 === false) return;

        var muzzle:MovieClip = null;
        var rawMuzzle:Object = LkwdShotSupport.muzzleOf(man, params);
        if (rawMuzzle != null && !isNaN(rawMuzzle._x)) muzzle = MovieClip(rawMuzzle);

        var prop:Object = LkwdShotSupport.copyObject(template);
        prop.发射者 = unit._name;
        prop.子弹种类 = KIND;
        prop.霰弹值 = 1;
        prop.子弹散射度 = 0;
        prop.角度偏移 = offset;
        prop.声音 = FIRE_SOUND;
        if (charged) {
            prop.魔法伤害属性 = MAGIC_TYPE;
            var base:Number = Number(prop.子弹威力);
            if (!(base > 0)) base = 3000;
            var tiers:Number = Math.floor(rounds / CHARGE_TIER_ROUNDS);
            var bonus:Number = 1 + CHARGE_BONUS_PER_TIER * tiers;   // 每 5 发一级 +0.5 倍，满 50 发为 1 + 0.5×10 = 6.0 倍
            // 特例：只蓄力 5 发（仅 1 级）时伤害只有原威力的一半（0.5 倍）。
            if (rounds <= CHARGE_STEP_ROUNDS) bonus = CHARGE_ONLY_ONE_TIER_BONUS;
            prop.子弹威力 = Math.round(base * bonus);
            prop.__lkwdCharged = rounds;
            if (rounds >= maxChargeRounds) {
                // 仅满蓄力（50 层 = 消耗 50 发）变为真伤；未满层保持魔法/能。
                prop.伤害类型 = TRUE_DAMAGE;
                prop.__lkwdMaxCharged = true;
                prop.魔法伤害属性 = MAGIC_TYPE;
                prop.声音 = FIRE_SOUND_FULL;
            } else {
                prop.伤害类型 = MAGIC_DAMAGE;
                prop.魔法伤害属性 = MAGIC_TYPE;
            }
        } else if (!(Number(prop.子弹威力) > 0)) {
            prop.子弹威力 = 3000;
        }
        if (muzzle != null) {
            WeaponFireCore.updateMuzzlePosition(unit, muzzle, prop);
            WeaponFireCore.applyAimingLogic(unit, SLOT, prop, muzzle);
        } else {
            prop.shootX = unit._x;
            prop.shootY = unit._y - 45;
            prop.shootZ = unit.Z轴坐标;
        }
        var created:Object = null;
        try {
            created = _root.子弹区域shoot传递(prop);
        } catch (eShot:Error) {
            trace("[LkwdLaser] beam failed: " + eShot);
        }
        if (!charged) {
            if (created == null) return;
            // 正常模式激光束最多穿透 3 个敌人（射线处理在帧末，创建后立即收紧预算）。
            try { created.pierceLimit = NORMAL_PIERCE_LIMIT; } catch (ePl:Error) {}
            var i:Number = 0;
            for (i = 0; i < ammoCostPerShot; i++) WeaponAmmoRuntime.consume(unit, SLOT, equipment);
        } else if (created != null) {
            try { created.__lkwdMaxCharged = (rounds >= maxChargeRounds); } catch (ePl2:Error) {}
        }
        nextShotFrame = frame + shotIntervalFrames;
        waitForRelease = true;
        publishAmmo();
        if (created != null) commitShotRecoil(man, 1);
    }

    /** 成功发射后提交持枪后坐：让手臂/枪身随发射抖动，和原生 ShootCore 成功射击的收尾一致。 */
    private function commitShotRecoil(man:Object, count:Number):Void {
        if (man == null || unit == null || unit[SLOT] !== equipment) return;
        var token:Object = man.__gunPoseToken;
        if (token == null || typeof man.commitGunPoseShot != "function") return;
        if (man.换弹标签) return;
        try {
            man.commitGunPoseShot(SLOT, unit[SLOT], token, count);
        } catch (eRecoil:Error) {}
    }

    public function dispose():Void {
        if (!active) return;
        active = false;
        cancelCharge();
        releaseStart();
        if (wrappedAttack != null && unit != null && unit.攻击 === wrappedAttack) {
            unit.攻击 = oldAttack;
        }
        if (wrappedFire != null && unit != null && unit.长枪射击 === wrappedFire) {
            unit.长枪射击 = oldFire;
        }
        var map:Object = unit != null ? unit.__lkwdLaserMap : null;
        if (map != null && map[SLOT] === this) delete map[SLOT];
        if (unit != null && unit.__lkwdLaserController === this) delete unit.__lkwdLaserController;
        if (ref != null && ref.laserChargeController === this) delete ref.laserChargeController;
    }
}
