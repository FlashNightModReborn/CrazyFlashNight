import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.component.Shield.AdaptiveShield;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.D12BastionController;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.neur.Event.EventDispatcher;

/**
 * D-12 棱堡链炮原生 AVM1 验证套件：
 * 加载现役 data/items/武器_长枪_压制机枪.xml（Lv60 w=70 cap=150 WL=7 巴雷特子弹）与已发布
 * Antigravity专用素材.swf（直裁图标 + 44 帧主机 + 7 叠加层），端到端验证：
 * 1. 常规巴雷特重管 300→600 RPM 暖机与衰减；
 * 2. Q 切换原生主动战技（D12棱堡护盾 ↔ D12九管炮台）不重置共享 25s 冷却；
 * 3. 护盾战技保留常规射击 + AdaptiveShield + 50% 保守减伤 + 韧性同生命周期与同步撤销；
 * 4. 炮台战技原地锁移（__d12TurretRooted + ShootCore.isPresentationControlled）、松键提前退出、
 *    1.5s 蓄力 + 6000 RPM（3/3/4 纵向加强普通联弹）400 发固定预算与 0.35× 最终威力继承；
 * 5. dispose() 零护盾/减伤/韧性/锁移/视觉泄漏。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.D12BastionControllerTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var pressedKeys:Object;
    private static var finished:Boolean;
    private static var oldRoot:Object;
    private static var itemDef:Object;
    private static var world:MovieClip;
    private static var actor:MovieClip;
    private static var gun:MovieClip;
    private static var icon:MovieClip;
    private static var watchdog:MovieClip;
    private static var loader:MovieClipLoader;
    private static var listener:Object;
    private static var messages:Array;
    private static var firedTurretProps:Array;
    private static var loadedSkillNames:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) {
            passed++;
        } else {
            failed++;
            trace("D12BastionControllerTest FAIL: " + label);
        }
    }

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        pressedKeys = {};
        finished = false;
        messages = [];
        firedTurretProps = [];
        loadedSkillNames = [];

        oldRoot = {
            world:_root.gameworld,
            clock:_root.帧计时器,
            server:_root.server,
            pause:_root.暂停,
            transKey:_root.武器变形键,
            skillKey:_root.武器技能键,
            input:_root.按键输入检测,
            control:_root.控制目标,
            notify:_root.发布消息,
            copy:_root.对象浅拷贝,
            shootDispatch:_root.子弹区域shoot传递,
            activeSkills:_root.主动战技函数
        };

        world = _root.createEmptyMovieClip("__d12BastionTestWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.暂停 = false;
        _root.武器变形键 = 81; // Q
        _root.武器技能键 = 70; // F
        _root.帧计时器 = {
            当前帧数:1,
            帧率:30,
            taskManager:{
                addLifecycleTask:function(owner:Object, label:String, cb:Function, interval:Number, args:Array):Number {
                    return 1;
                }
            },
            移除生命周期任务:function(owner:Object, label:String):Void {}
        };
        _root.按键输入检测 = function(unit:MovieClip, key:Number):Boolean {
            return unit._name == _root.控制目标 && D12BastionControllerTest.pressedKeys[key] === true;
        };
        _root.发布消息 = function(msg:String):Void {
            D12BastionControllerTest.messages.push(msg);
        };
        _root.对象浅拷贝 = function(src:Object):Object {
            var out:Object = {};
            for (var k:String in src) out[k] = src[k];
            return out;
        };
        _root.子弹区域shoot传递 = function(bp:Object, receipt:Object):Void {
            if (receipt == null) return;
            receipt.rounds = bp.霰弹值;
            D12BastionControllerTest.firedTurretProps.push(bp);
        };
        ManualCooldownService.setSchedulerForTests(function(cb:Function):Void {});
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);

        watchdog = _root.createEmptyMovieClip("__d12BastionWatchdog", _root.getNextHighestDepth());
        watchdog.frames = 0;
        watchdog.onEnterFrame = function():Void {
            if (++this.frames >= 600) {
                D12BastionControllerTest.check(false, "async load timeout");
                D12BastionControllerTest.finish();
            }
        };

        var xml:XML = new XML();
        xml.ignoreWhite = true;
        xml.onLoad = function(success:Boolean):Void {
            D12BastionControllerTest.check(success, "load actual 武器_长枪_压制机枪.xml");
            if (!success) {
                D12BastionControllerTest.finish();
                return;
            }
            var items:Array = XMLParser.configureDataAsArray(XMLParser.parseXMLNode(this.firstChild).item);
            for (var i:Number = 0; i < items.length; i++) {
                if (items[i].name == "D-12 棱堡链炮") {
                    D12BastionControllerTest.itemDef = items[i];
                    break;
                }
            }
            D12BastionControllerTest.loadPublishedSwf();
        };
        xml.load("../data/items/武器_长枪_压制机枪.xml");
    }

    private static function loadPublishedSwf():Void {
        check(itemDef != undefined, "D-12 item found in XML");
        check(Number(itemDef.data.level) == 60 && Number(itemDef.data.weight) == 70
            && Number(itemDef.data.capacity) == 150 && Number(itemDef.data.interval) == 100
            && Number(itemDef.data.power) == 1134 && itemDef.data.bullet == "巴雷特子弹",
            "D-12 Lv60 w=70 cap=150 int=100 power=1134 巴雷特子弹 stats");
        check(itemDef.lifecycle.attr_0.skillInteraction == "managed"
            && itemDef.skill.skillname == D12BastionController.SKILL_NAME_SHIELD
            && Number(itemDef.skill.cd) == 25000,
            "D-12 declares managed dual active skill with 25s shared CD");

        actor = world.createEmptyMovieClip("d12Actor", world.getNextHighestDepth());
        listener = {};
        listener.onLoadInit = function(loaded:MovieClip):Void {
            D12BastionControllerTest.gun = loaded.attachMovie(
                "枪-长枪-Antigravity-D12棱堡链炮", "d12Gun", loaded.getNextHighestDepth());
            D12BastionControllerTest.icon = loaded.attachMovie(
                "图标-Antigravity-D12棱堡链炮", "d12Icon", loaded.getNextHighestDepth());
            loaded.onEnterFrame = function():Void {
                delete this.onEnterFrame;
                try {
                    D12BastionControllerTest.runFunctionalAssertions();
                } catch (err) {
                    D12BastionControllerTest.check(false, "unexpected exception: " + err);
                    D12BastionControllerTest.finish();
                }
            };
        };
        listener.onLoadError = function(loaded:MovieClip, err:String):Void {
            D12BastionControllerTest.check(false, "SWF load error: " + err);
            D12BastionControllerTest.finish();
        };
        loader = new MovieClipLoader();
        loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/new/Antigravity专用素材.swf", actor), "submit Antigravity专用素材.swf");
    }

    private static function stepFrames(ref:Object, count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.帧计时器.当前帧数++;
            _root.server.gameFrame++;
            if (actor.shield != null) actor.shield.update(1);
            D12BastionController.tick(ref);
        }
    }

    private static function tapTransformKey(ref:Object):Void {
        pressedKeys[81] = true;
        stepFrames(ref, 1);
        pressedKeys[81] = false;
    }

    private static function runFunctionalAssertions():Void {
        // 1. 验证真实已发布 SWF 元件结构（含实枪直裁 2 帧图标）
        _root.server = {gameFrame:70};
        check(gun != null && gun.枪口位置 != null && gun.动画 != null, "gun root exposes 枪口位置 and 动画");
        check(gun.cacheAsBitmap !== true, "gun root forbids cacheAsBitmap");
        var anim:MovieClip = gun.动画;
        check(anim._totalframes == 44, "anim has 44 keyframes");
        check(Math.abs(anim._xscale - 70.337) < 0.1 && Math.abs(gun.枪口位置._x - 476.9) < 0.1
            && Math.abs(gun.枪口位置._y - 60.5) < 0.1, "130% grip and muzzle registration");
        check(anim.重管._totalframes == 6 && anim.动环 == null && anim.模组._totalframes == 3 && anim.读数._totalframes == 13,
            "one six-pose barrel and collar clip, mode and six-segment display");
        check(anim.光盾 != null && anim.光盾._totalframes == 5, "anim.光盾 has 5 frames");
        check(anim.热低 != null && anim.热低._totalframes == 4, "anim.热低 has 4 frames");
        check(anim.热中 != null && anim.热中._totalframes == 9, "anim.热中 has 9 frames");
        check(anim.热口 != null && anim.热口._totalframes == 9, "anim.热口 has 9 frames");
        check(anim.重焰 != null && anim.重焰._totalframes == 5, "anim.重焰 has 5 frames");
        check(anim.盾焰 != null && anim.盾焰._totalframes == 6, "anim.盾焰 has 6 frames");
        check(anim.炮焰 != null && anim.炮焰._totalframes == 7, "anim.炮焰 has 7 frames");
        check(icon != null && icon._totalframes == 2, "icon has 2 frames (direct-crop F1 + full F2)");

        // 2. 装配受控角色与控制器
        _root.控制目标 = actor._name;
        actor.version = 1;
        actor.hp = 4000;
        actor.hp满血值 = 4000;
        actor.防御力 = 300;
        actor.韧性加成 = 0;
        actor.damageTakenMultiplier = 1;
        actor.攻击模式 = "长枪";
        actor.状态 = "长枪站立";
        actor.倒地 = false;
        actor.浮空 = false;
        actor.换弹中 = false;
        actor.Z轴坐标 = 420;
        actor.hasDressup = true;
        actor.长枪毒 = 220;
        actor.基础击溃 = 0.15;
        actor.被动技能 = {枪械攻击:{启用:true, 等级:10}};
        actor.syncRefs = {};
        actor.dispatcher = new EventDispatcher();
        actor.buffManager = new BuffManager(actor, null);
        actor.shield = AdaptiveShield.createDormant("testUnitShield");
        actor.长枪_引用 = gun;
        actor.长枪弹匣容量 = 150;
        actor.长枪 = {name:"D-12 棱堡链炮", value:{shot:0}};
        actor.长枪数据 = itemDef;
        actor.长枪属性 = {
            level:60, weight:70, capacity:150, split:1, diffusion:3, interval:100,
            velocity:80, bullet:"巴雷特子弹", bulletrename:"强力穿刺子弹",
            sound:"re_sniper_Barret.wav", muzzle:"巴雷特枪火", bullethit:"战术巴雷特击中特效",
            bulletsize:55, power:1134, impact:2, weapontype:"压制机枪"
        };
        actor.主动战技 = {};
        actor.状态改变 = function(s:String):Void { this.状态 = s; };
        actor.装载主动战技 = function(skillDef:Object, slot:String, source:Object):Void {
            this.主动战技[slot] = {
                名字:skillDef.skillname,
                冷却时间:Number(skillDef.cd),
                战技函数:_root.主动战技函数[slot][skillDef.skillname]
            };
            D12BastionControllerTest.loadedSkillNames.push(skillDef.skillname);
        };

        var ref:Object = {
            自机:actor,
            装备类型:"长枪",
            装备名称:"D-12 棱堡链炮",
            版本号:1,
            是否为主角:true,
            标签名:"D12_test_0",
            inputItem:actor.长枪,
            生命周期函数列表:[]
        };
        GunLifecycleBinding.begin(ref);
        var initParam:Object = itemDef.lifecycle.attr_0.init.initParam;
        D12BastionController.init(ref, initParam);
        check(anim.模组._currentframe == 2 && ref.skillShieldDef.iconKey == "Antigravity-D12棱堡护盾"
            && ref.skillTurretDef.iconKey == "Antigravity-D12九管炮台", "distinct skill icons and shield indicator");

        check(ref.skillMode == D12BastionController.SKILL_SHIELD && anim._currentframe == 1, "starts in folded frame 1 with shield skill loaded");
        check(actor.主动战技.长枪.名字 == D12BastionController.SKILL_NAME_SHIELD
            && actor.主动战技.长枪.战技函数 != null, "native shield active skill registered and mounted");
        check(D12BastionController.evaluateInterval(ref) == 200, "cold anti-materiel cadence starts at 200ms (300 RPM)");

        // 3. 常规巴雷特重管 300 -> 600 RPM 暖机与短暂保留衰减
        var baseProps:Object = {子弹种类:"巴雷特子弹", 子弹威力:1134, 霰弹值:1, 子弹散射度:3};
        baseProps.发射效果 = "巴雷特枪火";
        var solo:Object = D12BastionController.prepareShot(ref, gun.枪口位置, baseProps);
        check(solo.props.发射效果 == "" && baseProps.发射效果 == "巴雷特枪火", "single authored flash, base template unchanged");
        for (var s:Number = 0; s < 8; s++) {
            var prep:Object = D12BastionController.prepareShot(ref, gun.枪口位置, baseProps);
            check(prep.roundCost == 1 && prep.props.子弹种类 == "巴雷特子弹", "regular shot " + s + " stays single 巴雷特子弹");
            D12BastionController.commitShot(ref, prep);
            var peak:Number = s % 2 == 0 ? 2 : 4;
            check(anim.重焰._currentframe == peak, "heavy shot " + s + " always begins on a peak");
            if (s == 0) {
                // 连射轮已回执，帧计时器随后才同步。战斗帧没有再推进。
                _root.帧计时器.当前帧数++;
                D12BastionController.tick(ref);
                check(anim.重焰._currentframe == peak && ref.muzzleFxFrames == 2,
                    "late timer projection must not consume the opening flash");
                D12BastionController.syncVisual(ref);
                check(anim.重焰._currentframe == peak, "placement refresh on the firing frame keeps the peak");
            }
            stepFrames(ref, 1);
            check(anim.重焰._currentframe == peak + 1, "heavy shot " + s + " fades on the next tick");
        }
        check(D12BastionController.evaluateInterval(ref) == 100, "regular cadence warms up to 100ms (600 RPM)");
        check(anim.热低._currentframe >= 2 && anim.重焰._currentframe >= 2, "folded heat low and muzzle fx active");
        var fast:Number = countRotation(ref, anim, 10);
        check(D12BastionController.evaluateInterval(ref) == 100, "brief pause retains full warm-up");
        check(fast >= 7 && anim.重管._x == 0 && anim.重焰._currentframe == 1,
            "barrel geometry turns after recoil and muzzle FX have ended");
        stepFrames(ref, 20);
        var slow:Number = countRotation(ref, anim, 10);
        check(slow > 0 && slow < fast, "barrel slows down progressively");
        check(D12BastionController.evaluateInterval(ref) > 100 && D12BastionController.evaluateInterval(ref) < 200, "longer pause decays warm-up smoothly");
        stepFrames(ref, 27);
        check(anim.重管._currentframe == 1 && ref.coast == 0 && countRotation(ref, anim, 8) == 0,
            "cold stop parks the entire assembly and stays parked");
        D12BastionController.commitShot(ref, solo);
        stepFrames(ref, 8);
        var angle:Number = ref.spinPhase;
        check(angle > 0 && ref.coast > 0 && anim.重管._x == 0, "short tap keeps a shorter inertial tail");
        D12BastionController.commitShot(ref, solo);
        check(ref.spinPhase == angle && ref.coast == 0 && anim.重管._x < -2,
            "retrigger preserves angular phase, restarts axial recoil only");

        // 4. 释放原生主动战技「D12棱堡护盾」：展开 -> 偏转盾 + 50% 保守减伤 + 韧性 + 保留常规射击
        var shieldSkillFn:Object = actor.主动战技.长枪.战技函数;
        check(shieldSkillFn.释放许可判定(actor) === true, "shield skill admitted when ready");
        check(shieldSkillFn.释放(actor) === true, "shield skill release succeeds");
        check(ref.activeSkill == D12BastionController.ACTIVE_SHIELD && ref.phase == D12BastionController.PHASE_DEPLOYING, "shield enters deploy animation");
        check(shieldSkillFn.释放许可判定(actor) === false, "cannot re-trigger shield while deploying");
        D12BastionController.commitShot(ref, D12BastionController.prepareShot(ref, gun.枪口位置, baseProps));
        check(anim.重焰._currentframe > 1 && anim.盾焰._currentframe == 1, "deploy does not light the gate before the shield is live");
        stepFrames(ref, 12);
        check(actor.shield.getCapacity() == 1200, "shield capacity = 30% of 4000 HP (1200)");
        check(actor.damageTakenMultiplier == 0.5 && actor.韧性加成 == 60, "shield grants 50% conservative DR + +60 toughness");
        check(anim._currentframe >= 33 && anim._currentframe <= 36 && anim.光盾._currentframe >= 2, "shield cycle & barrier active");

        // 护盾期间常规射击保持不变
        var shieldedShot:Object = D12BastionController.prepareShot(ref, gun.枪口位置, baseProps);
        check(shieldedShot != null && shieldedShot.roundCost == 1 && shieldedShot.props.子弹种类 == "巴雷特子弹", "shield preserves regular 巴雷特子弹 shooting");
        D12BastionController.commitShot(ref, shieldedShot);
        var shieldPeak:Number = anim.盾焰._currentframe;
        check((shieldPeak == 2 || shieldPeak == 4) && anim.光盾._currentframe == 2
            && anim.重焰._currentframe == 1 && anim.炮焰._currentframe == 1, "shield shot lights only the gate at the full arc");
        check(anim.盾下重管._x < -2 && anim.读数._currentframe == 7,
            "shield keeps independent recoil with full health meter");
        _root.帧计时器.当前帧数++;
        D12BastionController.tick(ref);
        check(anim.盾焰._currentframe == shieldPeak && anim.光盾._currentframe == 2,
            "shield flash survives timer projection after the cadence callback");
        stepFrames(ref, 1);
        check(anim.盾焰._currentframe == shieldPeak + 1 && anim.光盾._currentframe == 2,
            "aperture wake stays on the expanded shield");
        stepFrames(ref, 1);
        check(anim.盾焰._currentframe == 6 && anim.重焰._currentframe == 1 && anim.炮焰._currentframe == 1,
            "third tick leaves just the rim highlights");
        stepFrames(ref, 4);
        var shieldPose:Number = anim.盾下重管._currentframe;
        stepFrames(ref, 4);
        check(anim.盾下重管._x == 0 && shieldPose != anim.盾下重管._currentframe
            && anim.重焰._currentframe == 1 && anim.盾焰._currentframe == 1, "shielded barrel coasts while the barrier cycles");
        check(actor.__weaponSkillUntilExit === ref && ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY)
            && !WeaponSkillInputService.canTriggerUnit(actor, true), "reserved until exit without early cooldown");

        // 5. 护盾受击与击碎：同步撤销护盾 + 减伤 + 韧性，进入暗态收回，并触发完整 25s 共享冷却
        var remDmg:Number = actor.shield.absorbDamage(900, false, 3);
        check(remDmg == 0 && actor.shield.getCapacity() == 300 && ref.phase == D12BastionController.PHASE_HIT && anim._currentframe == 37, "shield hit triggers hit_00");
        D12BastionController.commitShot(ref, shieldedShot);
        stepFrames(ref, 1);
        check(anim._currentframe == 38 && anim.盾焰._currentframe > 1 && anim.盾焰._x == 112
            && Math.round(anim.盾焰._xscale) == 86 && anim.光盾._currentframe == 1,
            "aperture follows the dent without doubling the barrier");
        stepFrames(ref, 2);
        check(anim.盾焰._x == 0 && anim.盾焰._xscale == 100 && anim.盾焰._currentframe == 1, "gate recovers from impact");
        check(ref.phase == D12BastionController.PHASE_IDLE && anim.光盾._alpha < 80, "low shield lowers barrier alpha");

        D12BastionController.commitShot(ref, shieldedShot);
        check(anim.光盾._alpha < 80 && anim.盾焰._currentframe > 1, "firing does not hide the low shield warning");
        actor.shield.absorbDamage(400, false, 2);
        check(anim.盾焰._currentframe == 1 && anim.重焰._currentframe == 1, "shatter clears the gate without spawning a second flash");
        check(ref.phase == D12BastionController.PHASE_SHATTER && anim._currentframe == 40, "shield break triggers shatter_00");
        check(actor.shield.getCapacity() == 0 && actor.damageTakenMultiplier == 1 && actor.韧性加成 == 0,
            "break removes shield, 50% DR, and toughness synchronously");
        check(ManualCooldownService.isReady(ManualCooldownService.WEAPON_SKILL_KEY) === false
            && ref.sharedCooldownUntilFrame > _root.帧计时器.当前帧数,
            "shield exit commits full 25s shared cooldown");
        stepFrames(ref, 6);
        check(ref.phase == D12BastionController.PHASE_RETRACTING && anim._currentframe <= 27 && anim._currentframe >= 22, "shatter chains into dark retract");
        stepFrames(ref, 8);
        check(ref.phase == D12BastionController.PHASE_IDLE && anim._currentframe == 1, "dark retract returns to folded frame 1");

        // 6. Q 切换至「D12九管炮台」：装载新战技但不重置共享冷却
        tapTransformKey(ref);
        check(ref.skillMode == D12BastionController.SKILL_TURRET
            && actor.主动战技.长枪.名字 == D12BastionController.SKILL_NAME_TURRET,
            "Q switches active skill slot to D12九管炮台");
        var turretSkillFn:Object = actor.主动战技.长枪.战技函数;
        check(turretSkillFn.释放许可判定(actor) === false, "Q mode switch does not bypass shared 25s cooldown");

        // 7. 冷却结束后释放「D12九管炮台」：原地锁移 + 提前松键中断进 25s 共享冷却
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        pressedKeys[70] = true; // 按住 F
        check(turretSkillFn.释放许可判定(actor) === true && turretSkillFn.释放(actor) === true, "turret skill starts on F hold");
        check(actor.__d12TurretRooted === true && ShootCore.isPresentationControlled(actor) === true,
            "turret locks movement and suppresses regular ShootCore");
        stepFrames(ref, 10);
        check(ref.phase == D12BastionController.PHASE_TURRET_CHARGE && anim._currentframe >= 10, "turret unfolding during 1.5s charge");
        // 提前松开 F -> 立刻放弃蓄力、解绑锁移、作废预算并进 25s 冷却
        pressedKeys[70] = false;
        stepFrames(ref, 1);
        check(ref.activeSkill == D12BastionController.ACTIVE_NONE && ref.phase == D12BastionController.PHASE_FOLDING
            && actor.__d12TurretRooted === undefined && ref.turretRoundsLeft == 0
            && ref.sharedCooldownUntilFrame > _root.帧计时器.当前帧数,
            "early F release aborts turret charge, unlocks movement, and commits shared CD");
        stepFrames(ref, 10);
        check(ref.phase == D12BastionController.PHASE_IDLE && anim._currentframe == 1, "aborted turret folds cleanly back to frame 1");

        // 8. 完整蓄力 1.5s (45f) + 6000 RPM (3/3/4 纵向加强普通联弹) 400 发固定预算 + 0.35x 最终威力继承
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        firedTurretProps = [];
        actor.长枪.value.shot = 0;
        pressedKeys[70] = true;
        ref.turretFxFrame = 5; // 上一次中途停止，下一轮的焰形仍须从首拍开始。
        check(turretSkillFn.释放(actor) === true, "turret skill starts for full burst test");
        stepFrames(ref, 17);
        check(anim.热中._currentframe == 1 && anim.热口._currentframe == 1
            && anim.读数._currentframe > 7, "no floating heat before lock");
        stepFrames(ref, 13);
        check(anim._currentframe >= 16 && anim._currentframe <= 21 && firedTurretProps.length == 0
            && anim.模组._currentframe == 3, "spin-up before firing");
        stepFrames(ref, 15);
        check(ref.phase == D12BastionController.PHASE_TURRET_FIRE, "45-frame (1.5s) charge enters full 6000 RPM firing");
        stepFrames(ref, 3);
        check(firedTurretProps.length == 3
            && firedTurretProps[0].霰弹值 == 3 && firedTurretProps[1].霰弹值 == 3 && firedTurretProps[2].霰弹值 == 4,
            "turret emits exact 3/3/4 per-frame cadence (10 hits/3f = 6000 RPM)");
        var expectedFullPower:Number = ShootInitCore.calculateWeaponPower(actor, "长枪", 1134, false);
        var expectedTurretPower:Number = Math.round(expectedFullPower * 0.35);
        check(firedTurretProps[0].子弹种类 == "纵向机枪联弹-加强普通子弹"
            && firedTurretProps[0].子弹重命名 == "加强普通子弹"
            && firedTurretProps[0].子弹威力 == expectedTurretPower
            && firedTurretProps[0].毒 == 220 && firedTurretProps[0].血量上限击溃 == 0.15,
            "turret uses 纵向机枪联弹-加强普通子弹 with 0.35x post-ShootInitCore power & inherited traits");
        check(anim._currentframe >= 16 && anim._currentframe <= 21
            && anim.热中._currentframe >= 2 && anim.热口._currentframe >= 2 && anim.炮焰._currentframe >= 2,
            "turret firing anim, dual heat rings, and muzzle fx active");

        var seen:Object = {};
        for (var pose:Number = 0; pose < 6; pose++) {
            stepFrames(ref, 1);
            seen[anim._currentframe] = true;
            check(anim.炮焰._currentframe == 2 + (pose + 3) % 6
                && anim.重焰._currentframe == 1 && anim.盾焰._currentframe == 1
                && anim.炮焰._width > 240 && anim.炮焰._height > 145,
                "turret flare size, phase and exclusive display " + pose);
        }
        check(seen[16] && seen[17] && seen[18] && seen[19] && seen[20] && seen[21], "all six firing poses in six ticks");
        check(firedTurretProps[0].发射效果 == "" && firedTurretProps[0].声音 != ""
            && firedTurretProps[1].声音 == "" && firedTurretProps[5].声音 != "", "no double muzzle, sampled burst cadence");
        stepFrames(ref, 111);
        pressedKeys[70] = false;
        var totalTurretRounds:Number = 0;
        for (var i:Number = 0; i < firedTurretProps.length; i++) {
            totalTurretRounds += Number(firedTurretProps[i].霰弹值);
        }
        check(totalTurretRounds == 400 && actor.长枪.value.shot == 0,
            "turret expends exact 400-round fixed skill budget without draining regular mag");
        check(ref.activeSkill == D12BastionController.ACTIVE_NONE && ref.phase == D12BastionController.PHASE_FOLDING
            && actor.__d12TurretRooted === undefined && ref.sharedCooldownUntilFrame > _root.帧计时器.当前帧数,
            "turret budget exhaustion unlocks movement, starts fold, and commits shared 25s CD");
        check(anim.炮焰._currentframe > 1 && anim.热中._currentframe > 1 && actor.__weaponSkillUntilExit == undefined,
            "final volley stays visible but immediately unlocks");
        stepFrames(ref, 1);
        check(anim.炮焰._currentframe == 1 && anim.热口._currentframe > 1 && firedTurretProps.length == 120,
            "cosmetic coast adds no volleys");
        var finalPose:Number = anim._currentframe;
        stepFrames(ref, 4);
        check(ref.coast > 0 && anim._currentframe >= 16 && anim._currentframe <= 21
            && anim._currentframe != finalPose && firedTurretProps.length == 120,
            "turret physically coasts without fire or input lock");
        stepFrames(ref, 45);
        check(anim._currentframe == 1 && anim.热中._currentframe == 1 && anim.热口._currentframe == 1,
            "post-turret fold resets overlays cleanly");

        runInterruptions(ref, turretSkillFn, anim);
        // 9. 护盾在线时按 Q 切模组立即撤盾+减伤+进 CD，以及 dispose() 零泄漏
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        tapTransformKey(ref); // 切回护盾模式
        check(ref.skillMode == D12BastionController.SKILL_SHIELD, "Q toggles back to shield skill");
        check(actor.主动战技.长枪.战技函数.释放(actor) === true, "re-deploy shield for Q-cancel & dispose check");
        stepFrames(ref, 12);
        check(actor.shield.getCapacity() == 1200 && actor.damageTakenMultiplier == 0.5 && actor.韧性加成 == 60,
            "re-deployed shield active with DR & toughness");
        D12BastionController.commitShot(ref, shieldedShot);
        tapTransformKey(ref); // 护盾在线时按 Q 切炮台
        check(anim.盾焰._currentframe == 1 && anim.重焰._currentframe == 1, "Q clears the gate while firing");
        check(actor.shield.getCapacity() == 0 && actor.damageTakenMultiplier == 1 && actor.韧性加成 == 0
            && ref.skillMode == D12BastionController.SKILL_TURRET
            && ref.sharedCooldownUntilFrame > _root.帧计时器.当前帧数,
            "Q switch during active shield strips shield/DR/toughness synchronously and starts shared CD");

        // 再开一次护盾并直接 dispose 验证零泄漏
        stepFrames(ref, 8);
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        tapTransformKey(ref);
        actor.主动战技.长枪.战技函数.释放(actor);
        stepFrames(ref, 2);
        var beforeRetract:Number = anim._currentframe;
        tapTransformKey(ref);
        check(anim._currentframe <= beforeRetract && ref.phase == D12BastionController.PHASE_RETRACTING,
            "early retract never jumps to full deployment");
        stepFrames(ref, 10);
        tapTransformKey(ref);
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        actor.主动战技.长枪.战技函数.释放(actor);
        stepFrames(ref, 12);
        D12BastionController.commitShot(ref, shieldedShot);
        actor.shield.update(240);
        check(anim.盾焰._currentframe == 1, "expiry clears the gate in the same frame");
        check(ref.phase == D12BastionController.PHASE_RETRACTING && actor.韧性加成 == 0
            && actor.damageTakenMultiplier == 1 && actor.shield.getCapacity() == 0, "natural expiry retracts without shattering");
        stepFrames(ref, 9);
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        actor.主动战技.长枪.战技函数.释放(actor);
        stepFrames(ref, 12);
        D12BastionController.commitShot(ref, shieldedShot);
        D12BastionController.dispose(ref);
        check(anim.盾焰._currentframe == 1 && anim.盾焰._x == 0, "dispose clears the shield flash");
        check(actor.shield.getCapacity() == 0 && actor.damageTakenMultiplier == 1 && actor.韧性加成 == 0
            && actor.__d12TurretRooted === undefined && anim._currentframe == 1 && anim.光盾._currentframe == 1,
            "dispose leaves zero shield/DR/toughness/root/visual leaks");

        finish();
    }

    private static function countRotation(ref:Object, anim:MovieClip, ticks:Number):Number {
        var changes:Number = 0;
        var prior:Number = anim.重管._currentframe;
        var monotone:Boolean = true;
        for (var i:Number = 0; i < ticks; i++) {
            stepFrames(ref, 1);
            var pose:Number = anim.重管._currentframe;
            if (pose != prior) {
                if (pose != 1 + prior % 6) monotone = false;
                changes++;
            }
            prior = pose;
        }
        check(monotone, "forward rotation without jumps or backwards frames");
        return changes;
    }

    private static function runInterruptions(ref:Object, skill:Object, anim:MovieClip):Void {
        pressedKeys[70] = true;
        var before:Number = firedTurretProps.length;
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        skill.释放(actor);
        stepFrames(ref, 3);
        actor.状态 = "技能";
        stepFrames(ref, 1);
        check(actor.状态 == "技能" && actor.__d12TurretRooted === undefined && actor.__weaponSkillUntilExit == undefined
            && ref.turretRoundsLeft == 0 && ref.sharedCooldownUntilFrame > _root.帧计时器.当前帧数, "incoming skill takes control immediately");
        actor.状态 = "长枪站立";
        stepFrames(ref, 12);
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        // On the third pre-spin tick the nearest tooth is too close to brake.
        // Stepping on to the next tooth must advance the target as well as the arc.
        skill.释放(actor);
        stepFrames(ref, 27);
        var initial:Number = anim._currentframe;
        pressedKeys[70] = false;
        stepFrames(ref, 2);
        check(initial == 17 && anim._currentframe >= initial && anim._currentframe <= initial + 1
            && actor.__d12TurretRooted === undefined && firedTurretProps.length == before,
            "cancelling slow pre-spin never steps back or fires");
        stepFrames(ref, 40);
        ref.sharedCooldownUntilFrame = 0;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        pressedKeys[70] = true;
        var dispatch:Function = _root.子弹区域shoot传递;
        _root.子弹区域shoot传递 = function(bp:Object, receipt:Object):Void {};
        skill.释放(actor);
        stepFrames(ref, 46);
        check(ref.phase == D12BastionController.PHASE_FOLDING && ref.turretRoundsLeft == 0
            && anim.炮焰._currentframe == 1 && actor.__d12TurretRooted === undefined
            && firedTurretProps.length == before, "missing receipt cancels instead of simulating fire");
        _root.子弹区域shoot传递 = dispatch;
        pressedKeys[70] = false;
        stepFrames(ref, 52);
    }

    private static function finish():Void {
        if (finished) return;
        finished = true;
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        ManualCooldownService.setSchedulerForTests(null);
        if (watchdog != null) {
            delete watchdog.onEnterFrame;
            watchdog.removeMovieClip();
        }
        if (world != null) world.removeMovieClip();
        _root.gameworld = oldRoot.world;
        _root.帧计时器 = oldRoot.clock;
        _root.server = oldRoot.server;
        _root.暂停 = oldRoot.pause;
        _root.武器变形键 = oldRoot.transKey;
        _root.武器技能键 = oldRoot.skillKey;
        _root.按键输入检测 = oldRoot.input;
        _root.控制目标 = oldRoot.control;
        _root.发布消息 = oldRoot.notify;
        _root.对象浅拷贝 = oldRoot.copy;
        _root.子弹区域shoot传递 = oldRoot.shootDispatch;
        _root.主动战技函数 = oldRoot.activeSkills;

        trace("D12BastionControllerTest Tests Passed: " + passed);
        trace("D12BastionControllerTest Tests Failed: " + failed);
        if (typeof _root.d12BastionTestComplete == "function") {
            _root.d12BastionTestComplete();
        }
    }
}
