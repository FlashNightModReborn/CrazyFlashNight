import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.lkwdkw.LkwdShotSupport;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.component.Effect.EffectSystem;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.KeyEdgeTrigger;
import org.flashNight.arki.render.CombatFxBridge;

/**
 * LkwdDieselController - 柴油动力枪 / 柴油动力枪-满配 战斗控制器。
 *
 * 普通型（directAllowed=false, orangeGlow=true, maxChargeRounds=1）：
 *   - 弹种 黏着式油罐（橙色发光）；命中地面/墙壁/敌人只附着不爆炸、不造成伤害；
 *   - 附着 5 秒（attachTimeoutMs）未引爆则逐个爆炸；F 战技【遥控引爆】快速引爆所有已附着油罐，
 *     也可在空中引爆尚在飞行中的油罐（飞行中油罐被引爆时原地爆炸，不再落地/附着）。
 * 满配型（directAllowed=true, maxChargeRounds=5, orangeGlow=true）：
 *   - 初始默认粘弹模式（equipment.value.lkwdDieselDirectMode 未记录时）：弹种 柴油油罐（橙色发光，同普通型），其余同普通型；
 *   - Q 键切换直射模式：弹种 点燃式油罐（飞行时被小火焰包裹），命中敌人或地面立即爆炸并残留 3 秒地火；直射模式禁用 F 战技；
 *     切换结果写入 equipment.value.lkwdDieselDirectMode 持久化，过图/读档后恢复上次模式；
 *   - 【超级增载】按住射击键蓄力，每 chargeIntervalFrames 帧 +1 发（默认 15 帧≈0.5 秒，略微放慢），最多 maxChargeRounds 发；
 *     松手后粘弹模式一次性打出全部蓄下的油罐（扇形散射），直射模式依次发射（消耗对应弹药，连发间隔 VOLLEY_GAP 帧=4≈133ms）。
 *     被遥控引爆排队的飞行中油罐不会停在空中，会继续飞行直到轮到自己爆炸。
 *
 * 油罐为控制器自管弹体（挂 gameWorld.顶层子弹，位于门/前景之上；复用 things.swf 的 柴油动力榴弹罐 素材），
 * 不经过原生 BulletFactory 生命周期；油罐/榴弹爆炸伤害统一为 魔法/冲（非热，普通/满配/直射均同），
 * 仅满配直射模式残留的地火伤害为 魔法/热。爆炸与地火复用原生 子弹区域shoot传递 / injectHit 结算通路。
 * 音效：粘弹模式发射 wolf2_dkw_fire.wav（444298514）、粘弹油罐爆炸 wolf2_dkw_boom.wav（976102030）、
 *   遥控引爆 wolf2_dkw_detonate.wav（320760262）、直射模式射击 wolf2_dkw_direct_fire.wav（462429540）、
 *   直射模式油罐爆炸 wolf2_dkw_direct_boom.wav（17499834）、超级增载蓄力（每蓄上一发时）wolf2_dkw_charge.wav（1031764636）。
 */
class org.flashNight.arki.lkwdkw.LkwdDieselController {
    private static var SLOT:String = "长枪";
    private static var KIND_STICKY:String = "黏着式油罐";
    private static var KIND_DIESEL:String = "柴油油罐";
    private static var KIND_IGNITE:String = "点燃式油罐";
    private static var ART:String = "柴油动力榴弹罐";
    private static var EXPLOSION_KIND:String = "普通爆炸";
    private static var FLAME_FX:String = "烈火燃烧";
    private static var FIRE_BULLET:String = "普通爆炸";
    private static var FALL_KICK:Number = -5;
    private static var FIRE_LIFE:Number = 90;   // 直射地火残留 3 秒（30fps × 3s）
    private static var FX_LOOP_FRAMES:Number = 38; // 烈火燃烧原生动画 46 帧（末帧自删），播到第 38 帧时重播，3 秒内持续燃烧
    private static var FIRE_TICK_FRAMES:Number = 12;
    private static var VOLLEY_GAP:Number = 4; // 蓄力直射连发间隔（帧）：2→4（约 67→133ms/发），2026-12-28 略调长
    private static var STICKY_SPREAD_STEP:Number = 6; // 粘弹模式蓄力散射：每发间隔 6 度，5 发呈 ±12 度扇形
    private static var DET_GAP:Number = 4;
    private static var MAX_FIRE_ZONES:Number = 12;
    // 音效（Wolf2 Dieselkraftwerk）：粘弹/直射模式发射与爆炸分别用不同音效，遥控引爆与超级增载蓄力各有专属音效。
    private static var SND_STICKY_FIRE:String = "wolf2_dkw_fire.wav";
    private static var SND_STICKY_BOOM:String = "wolf2_dkw_boom.wav";
    private static var SND_DETONATE:String = "wolf2_dkw_detonate.wav";
    private static var SND_DIRECT_FIRE:String = "wolf2_dkw_direct_fire.wav";
    private static var SND_DIRECT_BOOM:String = "wolf2_dkw_direct_boom.wav";
    private static var SND_CHARGE:String = "wolf2_dkw_charge.wav";

    private var ref:Object;
    private var unit:MovieClip;
    private var equipment:Object;
    private var dispatcher:Object;
    private var active:Boolean;
    private var world:MovieClip;
    private var oldAttack:Function;
    private var wrappedAttack:Function;
    private var startBinding:Object;
    private var oldFire:Function;
    private var wrappedFire:Function;

    private var maxChargeRounds:Number;
    private var chargeIntervalFrames:Number;
    private var attachTimeoutFrames:Number;
    private var orangeGlow:Boolean;
    private var directAllowed:Boolean;
    private var blastRange:Number;
    private var fireRange:Number;
    private var isFull:Boolean;
    private var directMode:Boolean;
    private var shotIntervalFrames:Number;

    private var frame:Number;
    private var charging:Boolean;
    private var chargeCount:Number;
    private var chargeFrames:Number;
    private var sawHold:Boolean;
    private var chargeAge:Number;
    private var waitForRelease:Boolean;
    private var nextAllowedFrame:Number;
    private var volley:Object;

    private var canisters:Array;
    private var detQueue:Array;
    private var nextDetFrame:Number;
    private var fireZones:Array;
    private var canSeq:Number;
    private var dummyClip:MovieClip;
    private var dummySeq:Number;
    private var gravity:Number;

    // ------------------------------------------------------------------ static entry

    public static function initialize(ref:Object, param:Object):Void {
        if (ref == null || String(ref.装备类型) != SLOT) return;
        var unit:MovieClip = ref.自机;
        if (unit == null) return;
        var map:Object = unit.__lkwdDieselMap;
        if (map == null) {
            map = {};
            unit.__lkwdDieselMap = map;
        }
        var previous:Object = map[SLOT];
        if (previous != null) {
            try { previous.dispose(); } catch (ePrev:Error) {}
        }
        var ctl:LkwdDieselController = new LkwdDieselController(ref, param || {});
        map[SLOT] = ctl;
        unit.__lkwdDieselController = ctl;
        ref.dieselController = ctl;
    }

    /** F 战技【遥控引爆】释放许可判定（由 CfxLkwdkwPatch 注册的 主动战技函数.长枪.遥控引爆 调用）。 */
    public static function skillAvailable(u:MovieClip):Boolean {
        if (u == null) return false;
        if (_root.暂停 == true) return false;
        if (!(Number(u.hp) > 0) || u.倒地 == true) return false;
        var ctl:Object = u.__lkwdDieselController;
        if (ctl == null) return false;
        return ctl.canCastDetonate();
    }

    /** F 战技【遥控引爆】释放（返回 true 视为释放成功，进入 500ms 冷却）。 */
    public static function skillRelease(u:MovieClip):Boolean {
        if (!skillAvailable(u)) return false;
        var ctl:Object = u.__lkwdDieselController;
        return ctl.castDetonate();
    }

    // ------------------------------------------------------------------ construction

    public function LkwdDieselController(ownerRef:Object, param:Object) {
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

        maxChargeRounds = Math.floor(LkwdShotSupport.readNumber(param.maxChargeRounds, 1, 1));
        if (maxChargeRounds > 12) maxChargeRounds = 12;
        chargeIntervalFrames = Math.floor(LkwdShotSupport.readNumber(param.chargeIntervalFrames, 15, 1));
        attachTimeoutFrames = LkwdShotSupport.intervalFrames(param.attachTimeoutMs, 5000);
        orangeGlow = LkwdShotSupport.readBool(param.orangeGlow);
        directAllowed = LkwdShotSupport.readBool(param.directAllowed);
        blastRange = LkwdShotSupport.readNumber(param.blastRange, 80, 1);
        fireRange = LkwdShotSupport.readNumber(param.fireRange, 120, 1);
        isFull = directAllowed;
        // 满配柴油动力枪默认粘弹模式；Q 切换后的模式写入装备 value 持久化，过图/读档后恢复上次模式。
        var savedDirect:Object = null;
        if (equipment != null && equipment.value != null) savedDirect = equipment.value.lkwdDieselDirectMode;
        directMode = directAllowed && (savedDirect === true);
        shotIntervalFrames = 7;

        frame = 0;
        charging = false;
        chargeCount = 0;
        chargeFrames = 0;
        sawHold = false;
        chargeAge = 0;
        waitForRelease = (unit.动作A == true);
        nextAllowedFrame = 0;
        volley = null;

        canisters = [];
        detQueue = [];
        nextDetFrame = 0;
        fireZones = [];
        canSeq = 0;
        dummyClip = null;
        dummySeq = 0;
        gravity = 0.5;

        var intervalMs:Number = 222.2;
        try {
            var attr:Object = unit.长枪属性;
            if (attr != null && attr.interval != undefined) {
                var iv:Number = Number(attr.interval);
                if (isFinite(iv) && iv > 0) intervalMs = iv;
            }
        } catch (eIv:Error) {}
        shotIntervalFrames = Math.max(1, Math.round(intervalMs / LkwdShotSupport.FRAME_MS));

        if (ref.是否为主角 == true) {
            oldAttack = unit.攻击;
            if (typeof oldAttack == "function") {
                wrappedAttack = LkwdDieselController.bindPrimary(this, oldAttack, null);
                unit.攻击 = wrappedAttack;
            }
            // 接管原生时间轴开火回调：油罐由控制器自管，禁止射击动作帧再走一次原生长枪射击。
            oldFire = unit.长枪射击;
            if (typeof oldFire == "function") {
                wrappedFire = LkwdDieselController.bindNativeFire(this, oldFire);
                unit.长枪射击 = wrappedFire;
            }
            ref.wasLkwdDieselQ = false;
            ref.lkwdDirectMode = directMode;
            try {
                if (typeof _root.按键输入检测 == "function" && _root.武器变形键 != undefined) {
                    ref.wasLkwdDieselQ = _root.按键输入检测(unit, _root.武器变形键) ? true : false;
                }
            } catch (eQ:Error) {}
        }
        var lc:Object = {};
        lc["动作"] = cleanup;
        lc["额外参数"] = this;
        if (ref.生命周期函数列表 == null) ref.生命周期函数列表 = [];
        ref.生命周期函数列表.push(lc);
    }

    private static function bindPrimary(self:LkwdDieselController, original:Function, binding:Object):Function {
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
    private static function bindNativeFire(self:LkwdDieselController, original:Function):Function {
        return function(muzzlePosition:MovieClip, bulletProps:Object):Boolean {
            if (self == null || !self.active) return original.call(this, muzzlePosition, bulletProps);
            if (!self.ownsEquipment()) return original.call(this, muzzlePosition, bulletProps);
            if (self.unit.__borrowedLongGunShot != null) return original.call(this, muzzlePosition, bulletProps);
            if (String(self.unit.攻击模式) != "长枪") return original.call(this, muzzlePosition, bulletProps);
            return false;
        };
    }

    private static function cleanup(controller:LkwdDieselController):Void {
        controller.dispose();
    }

    // ------------------------------------------------------------------ ownership / state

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
        if (!(Number(unit.hp) > 0) || unit.倒地 == true) return false;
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

    private function triggerReload(man:Object):Void {
        if (man == null) return;
        if (typeof man.开始换弹 == "function") {
            try { man.开始换弹(); } catch (eReload:Error) {}
        }
    }

    private function publishAmmo():Void {
        LkwdShotSupport.publishAmmo(unit, dispatcher, SLOT, equipment, ShootCore.primaryParams);
    }

    private function isDirectNow():Boolean {
        return directAllowed && directMode;
    }

    private function kindFor(isFire:Boolean):String {
        if (isFire) return KIND_IGNITE;
        if (directAllowed) return KIND_DIESEL;
        return KIND_STICKY;
    }

    private function toast(msg:String):Void {
        if (ref.是否为主角 == true && typeof _root.发布消息 == "function") {
            try { _root.发布消息(msg); } catch (eMsg:Error) {}
        }
    }

    // ------------------------------------------------------------------ input wrapper

    private function handleAttack(receiver:Object, original:Function, request:Object):Void {
        if (request != null) {
            original.call(receiver, request);
            return;
        }
        if (!ownsEquipment() || unit.__borrowedLongGunShot != null) {
            original.call(receiver, request);
            return;
        }
        if (String(unit.攻击模式) != SLOT) {
            cancelCharge();
            original.call(receiver, request);
            return;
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
        if (!hasAmmo()) {
            cancelCharge();
            triggerReload(man);
            return;
        }
        if (volley != null) return;
        if (waitForRelease) {
            if (unit.动作A == true) return;
            waitForRelease = false;
        }
        if (charging) return;
        if (unit.动作A == true) tryBeginCharge();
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
        binding.wrapper = LkwdDieselController.bindPrimary(this, original, binding);
        startBinding = binding;
        man.开始射击 = binding.wrapper;
    }

    private function releaseStart():Void {
        var b:Object = startBinding;
        if (b == null) return;
        if (b.man != null && b.man.开始射击 === b.wrapper) b.man.开始射击 = b.original;
        startBinding = null;
    }

    // ------------------------------------------------------------------ charge / volley

    private function tryBeginCharge():Void {
        if (charging || volley != null) return;
        if (unit.动作A != true) return;
        if (frame < nextAllowedFrame) return;
        if (!hasAmmo()) {
            triggerReload(unit.man);
            return;
        }
        charging = true;
        chargeCount = 1;
        chargeFrames = 0;
        chargeAge = 0;
        sawHold = true;
    }

    private function cancelCharge():Void {
        charging = false;
        chargeCount = 0;
        chargeFrames = 0;
        sawHold = false;
        chargeAge = 0;
    }

    private function startVolley(count:Number):Void {
        if (count < 1) count = 1;
        if (count > maxChargeRounds) count = maxChargeRounds;
        var avail:Number = ammoLeft();
        if (count > avail) count = avail;
        if (count <= 0) {
            triggerReload(unit.man);
            return;
        }
        var isFire:Boolean = isDirectNow();
        if (!isFire) {
            // 粘弹模式蓄力：松手后一次性打出全部蓄下的榴弹，按扇形角度散射（首尾对称）。
            var n:Number = count;
            var stickyKind:String = kindFor(false);
            for (var i:Number = 0; i < n; i++) {
                var spread:Number = (i - (n - 1) * 0.5) * STICKY_SPREAD_STEP;
                if (!launchCanister(stickyKind, false, spread, i == 0)) break;
            }
            volley = null;
            nextAllowedFrame = frame + shotIntervalFrames;
            return;
        }
        var v:Object = {};
        v.remaining = count;
        v.isFire = isFire;
        v.kind = kindFor(isFire);
        v.nextFrame = frame;
        volley = v;
        nextAllowedFrame = frame + shotIntervalFrames;
    }

    private function updateCharge():Void {
        if (_root.暂停 == true) {
            if (charging) {
                cancelCharge();
                if (unit.动作A == true) waitForRelease = true;
            }
            return;
        }
        if (!charging) {
            if (volley != null || waitForRelease) return;
            if (unit.动作A != true) return;
            if (String(unit.攻击模式) != SLOT) return;
            if (!combatReady()) return;
            var man0:Object = unit.man;
            if (man0 == null || man0.换弹标签 || man0.射击许可标签 === false || unit.动作C) return;
            if (unit.__borrowedLongGunShot != null || !hasAmmo()) return;
            var st:String = String(unit.状态);
            if (st.indexOf("长枪") == 0) tryBeginCharge();
            return;
        }
        var man:Object = unit.man;
        if (String(unit.攻击模式) != SLOT || !combatReady() || man == null || man.换弹标签
                || man.射击许可标签 === false || unit.动作C || unit.__borrowedLongGunShot != null) {
            cancelCharge();
            if (unit.动作A == true) waitForRelease = true;
            return;
        }
        if (unit.动作A == true) {
            sawHold = true;
            chargeAge++;
            chargeFrames++;
            if (chargeFrames >= chargeIntervalFrames) {
                chargeFrames = 0;
                var avail:Number = ammoLeft();
                if (chargeCount < maxChargeRounds && chargeCount < avail) {
                    chargeCount++;
                    // 超级增载每蓄上一发播一次蓄力音效（1031764636，时长 0.356s ≈ 蓄力间隔 15 帧/0.5s）。
                    LkwdShotSupport.playSound(SND_CHARGE);
                }
            }
            return;
        }
        var n:Number = chargeCount;
        cancelCharge();
        startVolley(n);
    }

    private function updateVolley():Void {
        var v:Object = volley;
        if (v == null) return;
        if (frame < v.nextFrame) return;
        if (!combatReady() || String(unit.攻击模式) != SLOT) {
            volley = null;
            return;
        }
        var man:Object = unit.man;
        if (man == null || man.换弹标签 || man.射击许可标签 === false) {
            volley = null;
            return;
        }
        if (!hasAmmo()) {
            volley = null;
            triggerReload(man);
            return;
        }
        var ok:Boolean = launchCanister(String(v.kind), v.isFire == true);
        if (!ok) {
            volley = null;
            return;
        }
        v.remaining--;
        if (v.remaining <= 0) volley = null;
        else v.nextFrame = frame + VOLLEY_GAP;
    }

    // ------------------------------------------------------------------ canister launch

    private function launchCanister(kind:String, isFire:Boolean, spreadDeg:Number, playSnd:Boolean):Boolean {
        var man:Object = unit.man;
        if (man == null) return false;
        var params:Object = ShootCore.primaryParams;
        var template:Object = man[params.shootBulletAttrKey];
        if (template == null) return false;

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
        if (man.换弹标签 || man.射击许可标签 === false) return false;

        var prop:Object = LkwdShotSupport.copyObject(template);
        prop.发射者 = unit._name;
        prop.子弹种类 = kind;
        prop.霰弹值 = 1;
        prop.子弹散射度 = 0;
        prop.角度偏移 = offset;
        prop.伤害类型 = "魔法";
        prop.魔法伤害属性 = "冲";

        var velocity:Number = Number(template.子弹速度);
        if (!(velocity > 0) || !isFinite(velocity)) velocity = 20;

        var muzzle:MovieClip = null;
        var rawMuzzle:Object = LkwdShotSupport.muzzleOf(man, params);
        if (rawMuzzle != null && !isNaN(rawMuzzle._x)) muzzle = MovieClip(rawMuzzle);

        var x:Number = 0;
        var y:Number = 0;
        var z:Number = Number(unit.Z轴坐标);
        if (muzzle != null) {
            WeaponFireCore.updateMuzzlePosition(unit, muzzle, prop);
            x = Number(prop.shootX);
            y = Number(prop.shootY);
            z = Number(prop.shootZ);
        }
        if (!isFinite(x) || !isFinite(y)) {
            var dir:Number = (unit.方向 == "左") ? -1 : 1;
            x = Number(unit._x) + dir * 26;
            y = Number(unit._y) - 48;
        }
        if (!isFinite(z)) z = Number(unit._y);

        var angle:Number = offset;
        var rot:Number = isFinite(unit._rotation) ? Number(unit._rotation) : 0;
        if (unit.方向 == "左") angle = 180 + rot - angle;
        else angle = rot + angle;
        if (isFinite(spreadDeg)) angle += spreadDeg;
        angle += (Math.random() - 0.5) * 1.6;

        var rad:Number = angle * Math.PI / 180;
        var vx:Number = Math.cos(rad) * velocity;
        var vy:Number = Math.sin(rad) * velocity;
        var groundY:Number = z;

        // 贴墙开火：地图碰撞按原生口径取 (x, 地面深度 groundY)，不能取屏幕高度 y。
        // 若枪口生成点位于墙体碰撞内，沿水平反方向回退到最近的可飞行点，避免油罐一出膛就吸附在枪口。
        if (wallHit(x, groundY)) {
            var dirX0:Number = (vx >= 0) ? 1 : -1;
            var back0:Number = 4;
            while (back0 <= 120 && wallHit(x - dirX0 * back0, groundY)) back0 += 4;
            if (back0 <= 120) x -= dirX0 * back0;
        }

        var power:Number = Number(template.子弹威力);
        if (!(power > 0) || !isFinite(power)) power = isFull ? 2000 : 1200;

        // 油罐挂顶层子弹（在门与前景之上），避免榴弹贴墙/地面时被前景遮挡。
        var host:MovieClip = LkwdShotSupport.topBulletHost();
        if (host == null) return false;
        canSeq++;
        var d:Number = LkwdShotSupport.allocDepth(host);
        var clip:MovieClip = null;
        try {
            clip = host.attachMovie(ART, "lkwdCan_" + canSeq, d, {_x: x, _y: y});
        } catch (eAtt:Error) {
            clip = null;
        }
        if (clip == null) {
            try {
                clip = host.createEmptyMovieClip("lkwdCan_" + canSeq, d);
                if (clip != null) {
                    clip._x = x;
                    clip._y = y;
                }
            } catch (eEmpty:Error) {
                clip = null;
            }
        }
        if (clip != null) {
            try {
                clip.gotoAndStop(1);
                clip._rotation = angle;
            } catch (ePose:Error) {}
        }

        var glowOn:Boolean = orangeGlow && !isFire;
        var glow:MovieClip = null;
        if (glowOn && clip != null) glow = makeGlow(clip);
        // 直射模式（点燃式油罐）飞行时外裹一圈动态小火焰；粘弹模式保持橙色发光。
        var flameWrap:MovieClip = null;
        if (isFire && clip != null) flameWrap = makeFlameWrap(clip);

        var c:Object = {};
        c.clip = clip;
        c.glow = glow;
        c.glowPhase = Math.random() * 6.28;
        c.flameWrap = flameWrap;
        c.flamePhase = Math.random() * 6.28;
        c.x = x;
        c.y = y;
        c.vx = vx;
        c.vy = vy;
        c.fallSpeed = FALL_KICK;
        c.groundY = groundY;
        c.attachZ = groundY;
        c.rotation = angle;
        c.state = "flying";
        c.kind = kind;
        c.isFire = isFire;
        c.power = power;
        c.attachedEnemy = null;
        c.offX = 0;
        c.offY = 0;
        c.timeoutFrame = 0;
        c.bornFrame = frame;
        c.queued = false;
        c.dead = false;
        c.template = template;
        canisters.push(c);

        try {
            WeaponAmmoRuntime.consume(unit, SLOT, equipment);
            publishAmmo();
        } catch (eUse:Error) {}

        // 发射音效按模式区分：粘弹模式 wolf2_dkw_fire.wav（444298514），直射模式 wolf2_dkw_direct_fire.wav（462429540）。
        if (playSnd !== false) LkwdShotSupport.playSound(isFire ? SND_DIRECT_FIRE : SND_STICKY_FIRE);
        var fxName:String = String(template.发射效果 || "");
        if (fxName != "") {
            // 原生枪口焰约定：scaleX 取射手朝向（左向为负，镜像素材），rotation 取局部偏移（左向时取反）。
            // 不能直接传世界角度，否则左向时镜像与角度叠加会出现枪焰反向。
            var fxRot:Number = (unit.方向 == "左") ? -offset : offset;
            try { emitMuzzle(fxName, x, y, unit._xscale, fxRot); } catch (eFx:Error) {}
        }
        commitShotRecoil(man, 1);
        return true;
    }

    private static function emitMuzzle(linkage:String, x:Number, y:Number, scale:Number, rotation:Number):Void {
        if (CombatFxBridge.tryMuzzle(linkage, x, y, scale, rotation) || !CombatFxBridge.allowDirectVisualFallback()) return;
        // 油罐走独立射击入口。与通用枪口焰共用对象池、镜像和局部角度，不重放弹体或音效。
        var effect:MovieClip = EffectSystem.Effect(linkage, x, y, scale);
        if (effect) effect._rotation = rotation;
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

    private function makeGlow(clip:MovieClip):MovieClip {
        try {
            var g:MovieClip = clip.createEmptyMovieClip("__lkwdGlow", 0);
            drawDisc(g, 20, 0xFF8A22, 26);
            drawDisc(g, 10, 0xFFC24A, 42);
            return g;
        } catch (eGlow:Error) {
            return null;
        }
    }

    /** 直射模式点燃式油罐：外层包裹一颗带拖尾与火星的火球（局部 +x 为飞行前方，每帧重绘）。 */
    private function makeFlameWrap(clip:MovieClip):MovieClip {
        try {
            var w:MovieClip = clip.createEmptyMovieClip("__lkwdFlameWrap", 1);
            drawFlameWrap(w, 0.7);
            return w;
        } catch (eWrap:Error) {
            return null;
        }
    }

    private static function flameSeed(v:Number):Number {
        var x:Number = Math.sin(v * 12.9898 + 0.37) * 43758.5453;
        return x - Math.floor(x);
    }

    private static function flameDisc(w:MovieClip, cx:Number, cy:Number, r:Number, color:Number, alpha:Number):Void {
        w.beginFill(color, alpha);
        var steps:Number = 12;
        var i:Number = 0;
        for (i = 0; i <= steps; i++) {
            var a:Number = i * Math.PI * 2 / steps;
            var px:Number = cx + Math.cos(a) * r;
            var py:Number = cy + Math.sin(a) * r;
            if (i == 0) w.moveTo(px, py);
            else w.lineTo(px, py);
        }
        w.endFill();
    }

    /** 向后拖曳的半透明焰羽（远端渐细、边缘波浪摆动）。 */
    private static function flamePlume(w:MovieClip, phase:Number, len:Number, halfW:Number, color:Number, alpha:Number, seed:Number):Void {
        var n:Number = 7;
        var pts:Array = [];
        var i:Number = 0;
        var t:Number = 0;
        var x:Number = 0;
        var yc:Number = 0;
        var hw:Number = 0;
        // 上缘（从头部到尾部）
        for (i = 0; i <= n; i++) {
            t = i / n;
            x = 1.0 - t * len;
            yc = 3.0 * Math.sin(phase * 0.85 + t * 4.2 + seed) * t;
            hw = halfW * (1.0 - 0.80 * t) * (1.0 + 0.22 * Math.sin(phase * 1.55 + t * 6.5 + seed * 2.1));
            pts.push(x); pts.push(yc + hw);
        }
        // 下缘（从尾部回头部）
        for (i = n; i >= 0; i--) {
            t = i / n;
            x = 1.0 - t * len;
            yc = 3.0 * Math.sin(phase * 0.85 + t * 4.2 + seed) * t;
            hw = halfW * (1.0 - 0.80 * t) * (1.0 + 0.22 * Math.sin(phase * 1.55 + t * 6.5 + seed * 2.1 + 0.9));
            pts.push(x); pts.push(yc - hw);
        }
        w.beginFill(color, alpha);
        for (i = 0; i < pts.length; i += 2) {
            if (i == 0) w.moveTo(pts[i], pts[i + 1]);
            else w.lineTo(pts[i], pts[i + 1]);
        }
        w.endFill();
    }

    /** 细长的火舌丝（尾巴上飘散的几缕）。 */
    private static function flameStreak(w:MovieClip, phase:Number, y0:Number, len:Number, w0:Number, color:Number, alpha:Number, seed:Number):Void {
        var n:Number = 6;
        var pts:Array = [];
        var i:Number = 0;
        var t:Number = 0;
        var x:Number = 0;
        var yc:Number = 0;
        var hw:Number = 0;
        for (i = 0; i <= n; i++) {
            t = i / n;
            x = 0.5 - t * len;
            yc = y0 * (1.0 - 0.35 * t) + 3.2 * Math.sin(phase * 1.6 + t * 5.0 + seed) * t;
            hw = w0 * Math.pow(1.0 - t, 1.15) * (0.65 + 0.35 * Math.sin(phase * 2.3 + t * 7.0 + seed));
            pts.push(x); pts.push(yc + hw);
        }
        for (i = n; i >= 0; i--) {
            t = i / n;
            x = 0.5 - t * len;
            yc = y0 * (1.0 - 0.35 * t) + 3.2 * Math.sin(phase * 1.6 + t * 5.0 + seed) * t;
            hw = w0 * Math.pow(1.0 - t, 1.15) * (0.65 + 0.35 * Math.sin(phase * 2.3 + t * 7.0 + seed + 1.1));
            pts.push(x); pts.push(yc - hw);
        }
        w.beginFill(color, alpha);
        for (i = 0; i < pts.length; i += 2) {
            if (i == 0) w.moveTo(pts[i], pts[i + 1]);
            else w.lineTo(pts[i], pts[i + 1]);
        }
        w.endFill();
    }

    private function drawFlameWrap(w:MovieClip, phase:Number):Void {
        try {
            w.clear();
            // 1) 后方拖尾：外淡内浓的多层焰羽 + 3 缕细火丝（参考火球：前端亮黄核，尾部半透明粉橙羽流）
            flamePlume(w, phase, 46, 14.0, 0xFF4A2A, 15, 0.0);
            flamePlume(w, phase, 38, 11.0, 0xFF6E22, 23, 1.3);
            flamePlume(w, phase, 29, 8.2, 0xFF9028, 32, 2.4);
            flameStreak(w, phase, -5.0, 36, 3.2, 0xFF9A4A, 28, 0.4);
            flameStreak(w, phase, 5.2, 33, 3.0, 0xFFB04A, 26, 1.9);
            flameStreak(w, phase, -0.5, 27, 2.4, 0xFFC860, 24, 3.1);

            // 2) 火球主体：由外向内橙红 → 橙 → 亮黄核
            flameDisc(w, 2.6, 0, 13.0, 0xFF5A14, 55);
            flameDisc(w, 3.2, 0, 12.2, 0xFF7614, 94);
            flameDisc(w, 3.9, 0, 10.4, 0xFFA81C, 98);
            flameDisc(w, 4.8, 0, 8.6, 0xFFD42A, 100);
            // 3) 核心放射状齿纹（参考图里黄核周围的锯齿光纹）
            var n:Number = 10;
            var i:Number = 0;
            for (i = 0; i < n; i++) {
                var a0:Number = i * Math.PI * 2 / n + 0.10 * Math.sin(phase * 1.4 + i * 1.3);
                var a1:Number = a0 - 0.115;
                var a2:Number = a0 + 0.115;
                var rIn:Number = 3.2;
                var rOut:Number = 8.8 + 1.5 * Math.sin(phase * 2.1 + i * 2.3);
                w.beginFill(0xFFC01E, 96);
                w.moveTo(4.8 + Math.cos(a1) * rIn, Math.sin(a1) * rIn);
                w.lineTo(4.8 + Math.cos(a0) * rOut, Math.sin(a0) * rOut);
                w.lineTo(4.8 + Math.cos(a2) * rIn, Math.sin(a2) * rIn);
                w.endFill();
            }
            // 4) 亮黄核与高光
            flameDisc(w, 4.8, 0, 6.0, 0xFFE63C, 100);
            flameDisc(w, 5.6, 0, 4.0, 0xFFF27A, 100);
            flameDisc(w, 6.4, -0.5, 2.2, 0xFFFBCE, 92);

            // 5) 散落的火星粒子（沿尾迹向后飘散、渐隐）
            for (i = 0; i < 8; i++) {
                var s1:Number = flameSeed(i * 1.37 + 0.11);
                var s2:Number = flameSeed(i * 2.11 + 0.53);
                var s3:Number = flameSeed(i * 3.73 + 0.29);
                var life:Number = phase / 17.0 + s1;
                var t:Number = life - Math.floor(life);
                var mx:Number = 1.0 - t * (26 + 22 * s2);
                var spread:Number = (s3 - 0.5) * 2.0;
                var my:Number = spread * (5.0 + t * 16.0) + 1.8 * Math.sin(phase * 1.3 + i * 1.7);
                var mr:Number = (0.75 + 0.85 * s2) * (1.0 - 0.45 * t);
                var mcol:Number = (i % 3 == 0) ? 0xFF8A2A : 0xC6320C;
                flameDisc(w, mx, my, mr, mcol, 8 + 82 * (1.0 - t));
            }
        } catch (eDraw:Error) {}
    }

    private static function drawDisc(mc:MovieClip, r:Number, color:Number, alpha:Number):Void {
        mc.beginFill(color, alpha);
        var steps:Number = 14;
        for (var i:Number = 0; i <= steps; i++) {
            var a:Number = i * Math.PI * 2 / steps;
            var px:Number = Math.cos(a) * r;
            var py:Number = Math.sin(a) * r;
            if (i == 0) mc.moveTo(px, py);
            else mc.lineTo(px, py);
        }
        mc.endFill();
    }

    // ------------------------------------------------------------------ frame update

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
        if (_root.暂停 == true) {
            updateCharge();
            return;
        }
        frame++;
        gravity = resolveGravity();
        observeStart();
        handleToggleKey();
        updateCharge();
        updateVolley();
        updateCanisters();
        updateDetonations();
        updateFireZones();
    }

    private function resolveGravity():Number {
        var g:Number = Number(_root.重力加速度);
        if (!(g > 0) || !isFinite(g)) g = 0.5;
        if (g > 4) g = 4;
        return g;
    }

    private function handleToggleKey():Void {
        if (!directAllowed) return;
        var keyConst:Number = 81;
        var k:Object = _root.武器变形键;
        if (k != undefined && isFinite(Number(k))) keyConst = Number(k);
        var rise:Boolean = false;
        try {
            rise = KeyEdgeTrigger.onRise(ref, unit, keyConst, "wasLkwdDieselQ");
        } catch (eKey:Error) {
            rise = false;
        }
        if (!rise) return;
        if (!combatReady()) return;
        if (String(unit.攻击模式) != SLOT) return;
        directMode = !directMode;
        cancelCharge();
        ref.lkwdDirectMode = directMode;
        // 模式持久化到装备 value：过图/读档后由构造器恢复，不再自动回到默认模式。
        if (equipment != null && equipment.value != null) equipment.value.lkwdDieselDirectMode = directMode;
        LkwdShotSupport.playSound("wolf2_kp_charge.wav");
        if (directMode) toast("柴油动力枪：已切换至直射模式（点燃式油罐）");
        else toast("柴油动力枪：已切换至粘弹模式（柴油油罐）");
        try {
            if (_root.存档系统 != null) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        } catch (eSave:Error) {}
    }

    // ------------------------------------------------------------------ canisters

    private function updateCanisters():Void {
        var len:Number = canisters.length;
        if (len == 0) return;
        var anyFlying:Boolean = false;
        for (var k:Number = 0; k < len; k++) {
            if (canisters[k].state == "flying") {
                anyFlying = true;
                break;
            }
        }
        var enemies:Array = null;
        if (anyFlying) {
            try {
                enemies = TargetCacheManager.findEnemiesInRange(unit, 2, 1500, 1500);
            } catch (eEn:Error) {
                enemies = null;
            }
        }
        var worldW:Number = 2000;
        try {
            var w0:Number = Number(world._width);
            if (isFinite(w0) && w0 > 0) worldW = w0;
        } catch (eW:Error) {}

        for (var i:Number = canisters.length - 1; i >= 0; i--) {
            var c:Object = canisters[i];
            if (c.dead) {
                canisters.splice(i, 1);
                continue;
            }
            if (c.state == "flying") {
                var moveX:Number = c.vx;
                var moveY:Number = c.vy + c.fallSpeed;
                var moveLen:Number = Math.sqrt(moveX * moveX + moveY * moveY);
                var steps:Number = Math.ceil(moveLen / 6);
                if (steps < 1) steps = 1;
                if (steps > 10) steps = 10;
                var stepX:Number = moveX / steps;
                var stepY:Number = moveY / steps;
                var hitMap:Boolean = false;
                var s:Number = 0;
                for (s = 0; s < steps; s++) {
                    var nx:Number = c.x + stepX;
                    var ny:Number = c.y + stepY;
                    if (ny >= c.groundY) {
                        c.x = nx;
                        c.y = c.groundY;
                        hitMap = true;
                        break;
                    }
                    if (wallHit(nx, c.groundY)) {
                        // 撞墙：停在最后一个可飞行点（墙面前），不把油罐嵌入墙体。
                        hitMap = true;
                        break;
                    }
                    c.x = nx;
                    c.y = ny;
                }
                c.fallSpeed += gravity;
                c.rotation = Math.atan2(c.vy + c.fallSpeed, c.vx) * 180 / Math.PI;

                if (c.x < -300 || c.x > worldW + 300 || frame > c.bornFrame + 360) {
                    removeCanisterSilently(c);
                    canisters.splice(i, 1);
                    continue;
                }

                var hitEnemy:MovieClip = null;
                if (enemies != null) {
                    for (var j:Number = 0; j < enemies.length; j++) {
                        var e:Object = enemies[j];
                        if (hitsUnit(c, e)) {
                            hitEnemy = MovieClip(e);
                            break;
                        }
                    }
                }
                if (hitEnemy != null) {
                    if (c.isFire) {
                        explodeCanister(c, c.x, c.y);
                        canisters.splice(i, 1);
                        continue;
                    }
                    c.state = "attached";
                    c.attachedEnemy = hitEnemy;
                    c.offX = c.x - Number(hitEnemy._x);
                    c.offY = c.y - Number(hitEnemy._y);
                    c.attachFace = Number(hitEnemy._xscale) < 0 ? -1 : 1;
                    c.timeoutFrame = frame + attachTimeoutFrames;
                    var ez:Number = Number(hitEnemy.Z轴坐标);
                    c.attachZ = isFinite(ez) ? ez : c.groundY;
                    syncCanisterClip(c);
                    continue;
                }
                if (hitMap) {
                    if (c.isFire) {
                        explodeCanister(c, c.x, c.y);
                        canisters.splice(i, 1);
                        continue;
                    }
                    c.state = "attached";
                    c.attachedEnemy = null;
                    c.timeoutFrame = frame + attachTimeoutFrames;
                    c.attachZ = c.groundY;
                    syncCanisterClip(c);
                    continue;
                }
                syncCanisterClip(c);
            } else if (c.state == "attached") {
                var e2:Object = c.attachedEnemy;
                if (e2 != null) {
                    var alive:Boolean = false;
                    try {
                        alive = (e2._parent != undefined) && (Number(e2.hp) > 0);
                    } catch (eA:Error) {
                        alive = false;
                    }
                    if (alive) {
                        var face:Number = Number(e2._xscale) < 0 ? -1 : 1;
                        if (c.attachFace != undefined && face != c.attachFace) {
                            c.offX = -c.offX;
                            c.attachFace = face;
                        }
                        c.x = Number(e2._x) + c.offX;
                        c.y = Number(e2._y) + c.offY;
                        var ez2:Number = Number(e2.Z轴坐标);
                        if (isFinite(ez2)) c.attachZ = ez2;
                    } else {
                        c.attachedEnemy = null;
                    }
                    syncCanisterClip(c);
                }
                if (!c.queued && frame >= c.timeoutFrame) queueDetonation(c);
            }
        }
    }

    private function hitsUnit(c:Object, e:Object):Boolean {
        if (e == null || e === unit) return false;
        if (!(Number(e.hp) > 0)) return false;
        if (e.防止无限飞 == true) return false;
        if (e.是否为敌人 != true) return false;
        var ez:Number = Number(e.Z轴坐标);
        if (isFinite(ez) && isFinite(c.groundY) && Math.abs(ez - c.groundY) > 36) return false;
        if (!isFinite(Number(e._x)) || !isFinite(Number(e._y))) return false;
        var aabb:Object = e.aabbCollider;
        if (aabb != null) {
            var l:Number = Number(aabb.left);
            var r:Number = Number(aabb.right);
            var t:Number = Number(aabb.top);
            var b:Number = Number(aabb.bottom);
            if (isFinite(l + r + t + b)) {
                return c.x >= l - 6 && c.x <= r + 6 && c.y >= t - 6 && c.y <= b + 6;
            }
        }
        var ex:Number = Number(e._x);
        var ey:Number = Number(e._y);
        return Math.abs(c.x - ex) <= 26 && c.y >= ey - 70 && c.y <= ey + 8;
    }

    /** 原生地图碰撞口径：在水平位置 px、地面深度 depthZ 处探测墙体（与 ExplosionScatter/Ricochet 一致）。 */
    private function wallHit(px:Number, depthZ:Number):Boolean {
        var cl:Object = _root.collisionLayer;
        if (cl == null) return false;
        if (!isFinite(px) || !isFinite(depthZ)) return false;
        try {
            return cl.hitTest(px, depthZ, true) == true;
        } catch (eCol:Error) {
            return false;
        }
    }

    private function syncCanisterClip(c:Object):Void {
        var clip:MovieClip = c.clip;
        if (clip == null) return;
        try {
            clip._x = c.x;
            clip._y = c.y;
            if (c.state == "flying") clip._rotation = c.rotation;
        } catch (eSync:Error) {}
        var g:MovieClip = c.glow;
        if (g != null) {
            c.glowPhase += 0.3;
            try {
                g._alpha = 72 + 24 * Math.sin(c.glowPhase);
                var sc:Number = 100 + 8 * Math.sin(c.glowPhase * 1.3);
                g._xscale = sc;
                g._yscale = sc;
            } catch (eGs:Error) {}
        }
        var w:MovieClip = c.flameWrap;
        if (w != null) {
            c.flamePhase += 0.45;
            drawFlameWrap(w, c.flamePhase);
        }
    }

    private function removeCanisterSilently(c:Object):Void {
        c.dead = true;
        c.queued = true;
        LkwdShotSupport.safeRemove(c.clip);
        c.clip = null;
        c.glow = null;
    }

    // ------------------------------------------------------------------ detonation

    private function queueDetonation(c:Object):Void {
        if (c == null || c.dead || c.queued) return;
        c.queued = true;
        detQueue.push(c);
    }

    private function hasPlacedCanisters():Boolean {
        // 已附着或仍在飞行中的油罐都可被 F【遥控引爆】锁定（支持空中引爆）。
        for (var i:Number = 0; i < canisters.length; i++) {
            var c:Object = canisters[i];
            if (!c.dead && !c.queued && (c.state == "attached" || c.state == "flying")) return true;
        }
        return false;
    }

    private function canCastDetonate():Boolean {
        if (!active || !ownsEquipment()) return false;
        if (isDirectNow()) return false;
        return hasPlacedCanisters();
    }

    private function castDetonate():Boolean {
        if (!canCastDetonate()) return false;
        var count:Number = 0;
        for (var i:Number = 0; i < canisters.length; i++) {
            var c:Object = canisters[i];
            if (!c.dead && !c.queued && (c.state == "attached" || c.state == "flying")) {
                queueDetonation(c);
                count++;
            }
        }
        if (count > 0) {
            if (nextDetFrame > frame) nextDetFrame = frame;
            // 遥控引爆音效（320760262）。
            LkwdShotSupport.playSound(SND_DETONATE);
            return true;
        }
        return false;
    }

    private function updateDetonations():Void {
        if (detQueue.length == 0) return;
        if (frame < nextDetFrame) return;
        while (detQueue.length > 0) {
            var c:Object = detQueue.shift();
            if (c == null || c.dead) continue;
            var idx:Number = -1;
            for (var i:Number = 0; i < canisters.length; i++) {
                if (canisters[i] === c) {
                    idx = i;
                    break;
                }
            }
            var cx:Number = c.x;
            var cy:Number = c.y;
            explodeCanister(c, cx, cy);
            if (idx >= 0) {
                for (var j:Number = canisters.length - 1; j >= 0; j--) {
                    if (canisters[j] === c) canisters.splice(j, 1);
                }
            }
            nextDetFrame = frame + DET_GAP;
            break;
        }
    }

    private function explodeCanister(c:Object, x:Number, y:Number):Void {
        if (c == null || c.dead) return;
        var withFire:Boolean = (c.isFire == true);
        var groundY:Number = c.groundY;
        var az:Number = c.attachZ;
        var power:Number = c.power;
        // 黏在敌人身上：爆炸瞬间按敌人当前位置与 Z 轴坐标重新采样，避免敌人移动后爆炸落空。
        if (c.attachedEnemy != null) {
            var e:Object = c.attachedEnemy;
            var aliveE:Boolean = false;
            try {
                aliveE = (e._parent != undefined) && (Number(e.hp) > 0);
            } catch (eG:Error) {
                aliveE = false;
            }
            if (aliveE) {
                x = Number(e._x) + c.offX;
                y = Number(e._y) + c.offY;
                var ez3:Number = Number(e.Z轴坐标);
                if (isFinite(ez3)) az = ez3;
            }
        }
        removeCanisterSilently(c);
        spawnExplosion(x, y, az, power, c.template, withFire);
        if (withFire) spawnFireZone(x, groundY, az, power);
    }

    private function getDummy(host:MovieClip):MovieClip {
        if (dummyClip != null && dummyClip._parent != undefined) return dummyClip;
        if (host == null) return null;
        dummySeq++;
        var d:Number = LkwdShotSupport.allocDepth(host);
        try {
            dummyClip = host.createEmptyMovieClip("lkwdDummy_" + dummySeq, d);
            if (dummyClip != null) {
                dummyClip._x = 0;
                dummyClip._y = 0;
            }
        } catch (eDummy:Error) {
            dummyClip = null;
        }
        return dummyClip;
    }

    private function spawnExplosion(x:Number, y:Number, z:Number, power:Number, template:Object, isFire:Boolean):Void {
        if (_root.暂停 == true) return;
        if (_root.gameworld !== world) return;
        var host:MovieClip = LkwdShotSupport.bulletHost();
        var dummy:MovieClip = getDummy(host);
        if (dummy == null) return;
        var props:Object = null;
        try {
            props = _root.子弹属性初始化(dummy, EXPLOSION_KIND, unit);
        } catch (eInit:Error) {
            props = null;
        }
        if (props == null) return;
        var p:Number = power;
        if (!(p > 0) || !isFinite(p)) p = isFull ? 2000 : 1200;
        // 爆炸音效按油罐类型区分：黏着式油罐爆炸 wolf2_dkw_boom.wav（976102030），
        // 直射模式点燃式油罐爆炸 wolf2_dkw_direct_boom.wav（17499834）。
        props.声音 = (isFire == true) ? SND_DIRECT_BOOM : SND_STICKY_BOOM;
        props.霰弹值 = 1;
        props.子弹散射度 = 0;
        props.发射效果 = "";
        props.子弹种类 = EXPLOSION_KIND;
        props.子弹威力 = p;
        props.子弹速度 = 0;
        props.Z轴攻击范围 = blastRange;
        props.击中地图效果 = "";
        props.击中后子弹的效果 = "";
        props.击倒率 = 1;
        props.shootX = x;
        props.shootY = y;
        props.shootZ = isFinite(z) ? z : y;
        props.发射者 = unit._name;
        // 油罐/榴弹爆炸统一为 魔法/冲（非热）；仅满配直射残留地火（applyFireTick）为 魔法/热。
        props.伤害类型 = "魔法";
        props.魔法伤害属性 = "冲";
        props.lockShooterAttributes = true;
        props.水平击退速度 = 8;
        props.垂直击退速度 = 0;
        copyCombatFields(props, template);
        try {
            _root.子弹区域shoot传递(props);
        } catch (eShot:Error) {
            trace("[LkwdDiesel] explosion failed: " + eShot);
        }
    }

    private static function copyCombatFields(props:Object, template:Object):Void {
        if (props == null || template == null) return;
        var keys:Array = ["命中率", "固伤", "百分比伤害", "血量上限击溃", "防御粉碎",
            "吸血", "毒", "斩杀", "暴击", "击溃", "nanoToxic", "nanoToxicDecay"];
        for (var i:Number = 0; i < keys.length; i++) {
            var k:String = keys[i];
            if (template[k] !== undefined) props[k] = template[k];
        }
    }

    // ------------------------------------------------------------------ ground fire zones

    private function spawnFireZone(x:Number, groundY:Number, z:Number, power:Number):Void {
        while (fireZones.length >= MAX_FIRE_ZONES) {
            var old:Object = fireZones.shift();
            expireFireZone(old);
        }
        var f:Object = {};
        f.x = x;
        f.y = isFinite(groundY) ? groundY : 0;
        f.z = isFinite(z) ? z : f.y;
        f.power = power > 0 ? power : 2000;
        f.frames = 0;
        f.tickTimer = 8;
        f.fx = null;
        f.fxNextLoop = 0;
        f.fxRetryFrame = 0;
        fireZones.push(f);
        spawnFireVisuals(f);
    }

    /** 每次爆炸触发原生「烈火燃烧」特效；地火 3 秒期间在特效播完前循环重播（保持全程燃烧），结束时移除。 */
    private function spawnFireVisuals(f:Object):Void {
        if (f == null) return;
        if (_root.gameworld !== world) return;
        var e1:MovieClip = null;
        try { e1 = EffectSystem.Effect(FLAME_FX, f.x, f.y, 100, true, false); } catch (eA:Error) { e1 = null; }
        if (e1 != null) {
            f.fx = e1;
            f.fxNextLoop = f.frames + FX_LOOP_FRAMES;
        } else {
            f.fx = null;
            f.fxRetryFrame = f.frames + 6;
        }
    }

    private function updateFireZones():Void {
        if (fireZones.length == 0) return;
        for (var i:Number = fireZones.length - 1; i >= 0; i--) {
            var f:Object = fireZones[i];
            f.frames++;
            var fx:MovieClip = f.fx;
            if (f.frames < FIRE_LIFE) {
                if (fx != null && fx._parent != undefined) {
                    // 烈火燃烧原生动画共 46 帧且末帧 removeMovieClip；在第 FX_LOOP_FRAMES 帧重播续上 3 秒地火。
                    if (f.frames >= f.fxNextLoop) {
                        try { fx.gotoAndPlay(1); } catch (eRp:Error) {
                            f.fx = null;
                            f.fxRetryFrame = f.frames;
                        }
                        f.fxNextLoop = f.frames + FX_LOOP_FRAMES;
                    }
                } else {
                    f.fx = null;
                    // 视野外剔除/对象已回收时按节流重试，保证地火全程有火。
                    if (f.frames >= f.fxRetryFrame) spawnFireVisuals(f);
                }
            }
            f.tickTimer--;
            if (f.tickTimer <= 0) {
                f.tickTimer = FIRE_TICK_FRAMES;
                damageZoneTick(f);
            }
            if (f.frames >= FIRE_LIFE) {
                expireFireZone(f);
                fireZones.splice(i, 1);
            }
        }
    }

    /** 地火判定结束：停止继续重播，让当前这轮「烈火燃烧」自然播完自行消散（末帧 removeMovieClip）。 */
    private function expireFireZone(f:Object):Void {
        if (f == null) return;
        f.fx = null;
    }

    private function damageZoneTick(f:Object):Void {
        if (_root.暂停 == true) return;
        if (_root.gameworld !== world) return;
        if (_root.gameworld.__stageIntroExecutionHeld === true) return;
        var enemies:Array = null;
        try {
            enemies = TargetCacheManager.findEnemiesInRange(unit, 2, 1600, 1600);
        } catch (eEn:Error) {
            return;
        }
        if (enemies == null || enemies.length == 0) return;
        var targets:Array = [];
        for (var i:Number = 0; i < enemies.length; i++) {
            var e:Object = enemies[i];
            if (e == null || e === unit) continue;
            if (!(Number(e.hp) > 0)) continue;
            if (e.防止无限飞 == true) continue;
            if (e.是否为敌人 != true) continue;
            var ex:Number = Number(e._x);
            var ey:Number = Number(e._y);
            if (!isFinite(ex) || !isFinite(ey)) continue;
            // 地火判定范围（已加大）：水平 fireRange(120)、深度 ±60、屏幕高度 -135..+60。
            if (Math.abs(ex - f.x) > fireRange) continue;
            var ez:Number = Number(e.Z轴坐标);
            if (isFinite(ez) && isFinite(f.z) && Math.abs(ez - f.z) > 60) continue;
            if (ey < f.y - 135 || ey > f.y + 60) continue;
            targets.push(e);
        }
        if (targets.length == 0) return;
        var dmg:Number = Math.round(f.power * 0.12);
        if (!(dmg > 0)) dmg = 1;
        for (var j:Number = 0; j < targets.length; j++) {
            applyFireTick(f, MovieClip(targets[j]), dmg);
        }
    }

    private function applyFireTick(f:Object, e:MovieClip, dmg:Number):Void {
        try {
            var data:Object = {};
            data.声音 = "";
            data.霰弹值 = 1;
            data.子弹散射度 = 0;
            data.发射效果 = "";
            data.子弹种类 = FIRE_BULLET;
            data.子弹威力 = dmg;
            data.子弹速度 = 0;
            data.Z轴攻击范围 = 90;
            data.击倒率 = 1;
            data.不硬直 = true;
            data.水平击退速度 = 0;
            data.垂直击退速度 = 0;
            data.命中率 = 100000;
            data.击中地图效果 = "";
            data.击中后子弹的效果 = "";
            // 仅满配直射模式残留的地火为 魔法/热；油罐与榴弹爆炸本体已是 魔法/冲。
            data.伤害类型 = "魔法";
            data.魔法伤害属性 = "热";
            data.发射者 = unit._name;
            data.shootX = f.x;
            data.shootY = Number(e._y) - 20;
            data.shootZ = f.z;
            var b:Object = BulletFactory.createSettlementBullet(data, unit);
            BulletQueueProcessor.injectHit(b, unit, e, Number(e._x), Number(e._y) - 20, 1, true);
        } catch (eTick:Error) {}
    }

    // ------------------------------------------------------------------ dispose

    public function dispose():Void {
        if (!active) return;
        active = false;
        cancelCharge();
        volley = null;
        releaseStart();
        if (wrappedAttack != null && unit != null && unit.攻击 === wrappedAttack) {
            unit.攻击 = oldAttack;
        }
        if (wrappedFire != null && unit != null && unit.长枪射击 === wrappedFire) {
            unit.长枪射击 = oldFire;
        }
        // 已附着油罐：同世界且未暂停时引爆；其余（飞行中 / 场景切换）静默清理。
        var sameWorld:Boolean = (_root.gameworld === world);
        if (canisters != null && canisters.length > 0) {
            var copy:Array = canisters.slice();
            canisters.length = 0;
            for (var i:Number = 0; i < copy.length; i++) {
                var c:Object = copy[i];
                if (c == null || c.dead) continue;
                if (sameWorld && _root.暂停 != true && c.state == "attached") {
                    try { explodeCanister(c, c.x, c.y); } catch (eEx:Error) { removeCanisterSilently(c); }
                } else {
                    removeCanisterSilently(c);
                }
            }
        }
        if (detQueue != null) detQueue.length = 0;
        if (fireZones != null) {
            for (var z:Number = 0; z < fireZones.length; z++) expireFireZone(fireZones[z]);
            fireZones.length = 0;
        }
        if (dummyClip != null) {
            LkwdShotSupport.safeRemove(dummyClip);
            dummyClip = null;
        }
        var map:Object = unit != null ? unit.__lkwdDieselMap : null;
        if (map != null && map[SLOT] === this) delete map[SLOT];
        if (unit != null && unit.__lkwdDieselController === this) delete unit.__lkwdDieselController;
        if (ref != null && ref.dieselController === this) delete ref.dieselController;
    }
}
