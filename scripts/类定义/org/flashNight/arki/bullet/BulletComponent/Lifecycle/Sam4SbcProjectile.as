import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.component.Damage.Sam4SbcDamageManager;
import org.flashNight.arki.audio.Sam4SbcSoundVoice;
import org.flashNight.arki.render.Sam4SbcFlameVisual;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.naki.DataStructures.Dictionary;

/**
 * SBC 专用弹体合同。复用工厂的碰撞器/队列/地图检测/安全销毁，无额外帧驱动。
 * 每发一个状态对象和有界命中身份表；不扫描世界、不持有全局活动弹列表。
 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile {
    private static var FLY:Array = [0, 200, 400, 700];
    private static var ROLL:Array = [0, 200, 500, 800];
    private static var PIERCE:Array = [0, 4, 8, 15];
    private static var _hit:Function;
    private static var _map:Function;

    public static function bind(bullet:Object):Void {
        if (bullet.__sam4Sbc != null) return;
        var shooter:Object = _root.gameworld[bullet.发射者名];
        var stage:Number = Math.floor(Number(bullet.samChargeStage));
        if (!isFinite(stage) || (stage != 1 && stage != 2 && stage != 3)) stage = 1;
        bullet.samChargeStage = stage;
        var budget:Number = Number(bullet.sam4PierceLimit);
        if (!(budget > 0) || !isFinite(budget)) budget = PIERCE[stage];
        budget = Math.max(1, Math.floor(budget));
        bullet.pierceLimit = bullet.sam4PierceLimit = bullet.__sam4HitsRemaining = budget;
        var vx:Number = Number(bullet.xmov);
        var vy:Number = Number(bullet.ymov);
        if (!isFinite(vx) || !isFinite(vy) || (vx == 0 && vy == 0)) {
            var rad:Number = Number(bullet._rotation) * Math.PI / 180;
            vx = Math.cos(rad);
            vy = Math.sin(rad);
        }
        var speed:Number = Math.sqrt(vx * vx + vy * vy);
        var elevation:Number = speed > 0 ? -vy / speed : 0;
        var flyScale:Number = Math.max(0.55, Math.min(1.60, 1 + 0.70 * elevation));
        var ground:Number = groundRow(bullet, shooter);
        // B 版：装配的 136 区域与直径 149 的球体共用一次根缩放。不能拿含尾焰的 bbox 算球心。
        // 首帧脚本可能晚于工厂。根尺寸只在创建时决定，不随抬枪、换姿和火衣预算波动。
        var localRadius:Number = Number(bullet.sam4BallRadius);
        if (!(localRadius > 0) || !isFinite(localRadius)) localRadius = 74.5;
        Sam4SbcFlameVisual.rememberBodyHeight(shooter);
        var height:Number = shooter == null ? 0 : Number(shooter.__sam4SbcBodyHeight);
        var scale:Number = Math.abs(Number(bullet._yscale)) / 100;
        if (!(scale > 0) || !isFinite(scale)) scale = 1;
        if (height > 20 && height < 2000) {
            scale = Math.max(0.5, Math.min(2.05, height * 1.4 / (localRadius * 2)));
        }
        bullet._xscale = bullet._yscale = scale * 100;
        var radius:Number = localRadius * scale;
        var state:Object = {world:StageReturnFlow.worldIdentity(_root.gameworld),
            shooter:shooter.dispatcher, phase:0, age:0, lastFrame:-1, lastPrecheck:-1,
            startX:bullet._x, startY:bullet._y, ground:ground, restY:ground-radius,
            radius:radius, localRadius:localRadius, shellScale:scale, distance:FLY[stage] * flyScale * (vx < 0 ? -1 : 1),
            airFrames:Math.max(5, Math.round(15 * flyScale)),
            arc:Math.max(6, Math.min(64, 16 * (1 + 2.6 * elevation))),
            rollDistance:ROLL[stage], rollLeft:ROLL[stage], rollSpeed:0, brake:0, rollAge:0, rollVoice:null, audioHeld:false,
            seen:{}, hits:0, done:false, visualReady:false, dust:0, dustCount:0,
            precheck:bullet.onEnterFrame, remove:bullet.removeMovieClip};
        bullet.__sam4Sbc = state;
        bullet.Z轴坐标 = ground;
        #include "../macros/STATE_LONG_RANGE.as"
        bullet.stateFlags |= STATE_LONG_RANGE;
        // 抛物线+完整滚行取代Sam4的短超时；地图/穿刺预算仍由原队列裁决。
        bullet.__sam4FramesLeft = 0;
        bullet.updateMovement = advance;
        if (_hit == null) {
            _hit = function():Boolean { return Sam4SbcProjectile.handleHit(this); };
            _map = function():Boolean { return Sam4SbcProjectile.detonate(this); };
        }
        bullet.击中时触发函数 = _hit;
        bullet.击中地图时触发函数 = _map;
        if (stage > 1) bullet.damageManager = new Sam4SbcDamageManager(bullet.damageManager, stage);
        bullet.onEnterFrame = createPrecheck(state);
        bullet.removeMovieClip = createRemove(state);
        syncVisual(bullet, state);
    }

    private static function groundRow(bullet:Object, shooter:Object):Number {
        var ground:Number = Number(shooter.Z轴坐标);
        if (isFinite(ground) && shooter._parent != null && bullet._parent != null
                && shooter._parent !== bullet._parent) {
            var point:Object = {x:shooter._x, y:ground};
            shooter._parent.localToGlobal(point);
            bullet._parent.globalToLocal(point);
            ground = point.y;
        }
        if (!isFinite(ground)) ground = Number(bullet.Z轴坐标);
        return isFinite(ground) ? ground : Number(bullet._y);
    }

    private static function createPrecheck(state:Object):Function {
        return function():Boolean {
            // 普通对象token阻断同路径MovieClip重建后旧闭包进入新弹/新世界。
            if (this.__sam4Sbc !== state || state.done) return false;
            if (!Sam4SbcProjectile.isCurrent(this, state)) { this.removeMovieClip(); return false; }
            Sam4SbcProjectile.syncAudioHold(state);
            if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true
                    || _root.server.gameFrameAdvanced !== true) return false;
            var frame:Number = EnhancedCooldownWheel.nowGameFrame();
            if (state.lastPrecheck === frame) return false;
            state.lastPrecheck = frame;
            return state.precheck.call(this);
        };
    }

    private static function createRemove(state:Object):Function {
        return function():Void {
            if (this.__sam4Sbc !== state || state.removed) return;
            state.removed = true;
            Sam4SbcProjectile.release(state);
            delete this.onEnterFrame;
            state.remove.call(this);
        };
    }

    private static function isCurrent(bullet:Object, state:Object):Boolean {
        return state.world === StageReturnFlow.worldIdentity(_root.gameworld)
            && state.shooter != null && _root.gameworld[bullet.发射者名].dispatcher === state.shooter;
    }

    /** BQP的最窄前置门；必须先于伤害、反制、hit/kill。只读，MISS不占身份预算。 */
    public static function acceptsContact(bullet:Object, target:Object):Boolean {
        var state:Object = bullet.__sam4Sbc;
        if (state == null || state.done || !isCurrent(bullet, state)) return false;
        if (target.dispatcher == null) return false;
        // 官方UID分配不保留对象引用。O(1)查表，正数自定义预算不会放大每次查找成本。
        return state.seen[Dictionary.getStaticUID(target.dispatcher)] !== true;
    }

    /** 由正式actual-hit钩子调用；相同dispatcher只在一发炮弹中结算一次。 */
    public static function handleHit(bullet:Object):Boolean {
        var target:Object = bullet.hitTarget;
        if (!acceptsContact(bullet, target)) return false;
        var state:Object = bullet.__sam4Sbc;
        state.seen[Dictionary.getStaticUID(target.dispatcher)] = true;
        state.hits++;
        var toughness:Number = Number(target.韧性);
        if (toughness > 0 && isFinite(toughness)) target.韧性 = Math.max(0, toughness - 40);
        // 直击一次就削韧。不能穿透时原地引爆，不消耗后续穿透次数。
        if (!Sam4PierceDetonate.canSbcPierceTarget(target, bullet.samChargeStage)) return detonate(bullet);
        if (bullet.__sam4HitsRemaining > 0) {
            bullet.__sam4HitsRemaining--;
            if (bullet.__sam4HitsRemaining == 0) return detonate(bullet);
        }
        return false;
    }

    private static function syncVisual(bullet:Object, state:Object):Void {
        if (state.visualReady || bullet.球体 == null || bullet.烈焰层 == null) return;
        bullet._xscale = bullet._yscale = state.shellScale * 100;
        bullet.球体.gotoAndStop(1);
        bullet.烈焰层.gotoAndStop(bullet.samChargeStage || 1);
        // 球体旋转跟随实走距离；局部火衣沿用作者层级和三档回退，无独立帧驱动。
        bullet._rotation = state.distance < 0 ? 180 : 0;
        state.visualReady = true;
        Sam4SbcFlameVisual.bind(bullet, state);
    }

    public static function advance(bullet:Object):Void {
        var state:Object = bullet.__sam4Sbc;
        if (state == null || state.done) return;
        syncAudioHold(state);
        if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true
                || _root.server.gameFrameAdvanced !== true) return;
        if (!isCurrent(bullet, state)) { bullet.removeMovieClip(); return; }
        var frame:Number = EnhancedCooldownWheel.nowGameFrame();
        if (state.lastFrame === frame) return;
        state.lastFrame = frame;
        syncVisual(bullet, state);
        if (state.age < 3 && state.phase == 0) {
            // 引擎在创建帧可能回写根缩放。只在装配窗口内复位，不逐帧重采样身高。
            bullet._xscale = bullet._yscale = state.shellScale * 100;
        }
        var previousX:Number = bullet._x;
        var previousY:Number = bullet._y;
        var ratio:Number;
        if (state.phase == 0) {
            state.age++;
            ratio = Math.min(1, state.age / state.airFrames);
            bullet._x = state.startX + state.distance * ratio;
            bullet._y = state.startY + (state.restY-state.startY)*ratio - 4*state.arc*ratio*(1-ratio);
            if (state.age == state.airFrames) {
                state.phase = 1;
                // 沿用作者的离散制动：先走本帧，再减速。最后一步以剩余路程为上限。
                state.rollSpeed = Math.abs(state.distance) / state.airFrames;
                state.brake = state.rollSpeed * state.rollSpeed / (2 * state.rollLeft);
                playSound("Cannon_Projectile_Impact_1.wav");
                state.rollVoice = new Sam4SbcSoundVoice(MovieClip(bullet), "Sam4CannonRollLoop", true, 0.62);
                if (!state.rollVoice.start()) state.audioFailure = state.rollVoice.getFailure();
                dust(bullet, state, 100);
            }
        } else {
            state.rollAge++;
            var step:Number = Math.min(state.rollSpeed, state.rollLeft);
            if (!(step >= 0.5)) step = state.rollLeft;
            state.rollLeft -= step;
            state.rollSpeed = Math.max(0, step - state.brake);
            var travelled:Number = state.rollDistance - state.rollLeft;
            bullet._x = state.startX + state.distance + (state.distance < 0 ? -travelled : travelled);
            bullet._y = state.restY;
        }
        bullet.xmov = bullet._x - previousX;
        bullet.ymov = bullet._y - previousY;
        if (state.visualReady) bullet.球体._rotation += bullet.xmov / (state.visualRadius || state.radius) * (180 / Math.PI);
        Sam4SbcFlameVisual.update(bullet, state);
        if (state.phase == 1 && state.rollAge > 0) {
            state.dust += Math.abs(bullet.xmov);
            if (state.dust >= 34 && state.dustCount < 24) {
                state.dust %= 34;
                dust(bullet, state, 62);
            }
            if (state.rollLeft <= 0 || state.rollAge >= 120) detonate(bullet);
        }
    }

    private static function dust(bullet:Object, state:Object, scale:Number):Void {
        if (typeof _root.效果 == "function") {
            state.dustCount++;
            _root.效果("灰尘1", bullet._x, state.ground, scale);
        }
    }

    private static function playSound(id:String):Void {
        if (_root.soundEffectManager != null) _root.soundEffectManager.playSound(id, "SBC");
    }

    private static function release(state:Object):Void {
        Sam4SbcFlameVisual.dispose(state);
        if (state.rollVoice != null) {
            state.rollVoice.dispose();
            state.rollVoice = null;
        }
        state.done = true;
        state.seen = null;
        state.shooter = null;
        state.world = null;
    }

    private static function syncAudioHold(state:Object):Void {
        if (state.rollVoice == null) return;
        var held:Boolean = _root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true;
        if (held !== state.audioHeld) {
            state.audioHeld = held;
            state.rollVoice.setPaused(held);
        }
    }

    public static function detonate(bullet:Object):Boolean {
        var state:Object = bullet.__sam4Sbc;
        if (state == null || state.done || bullet._samDetonated === true) return false;
        if (!isCurrent(bullet, state)) { bullet.removeMovieClip(); return false; }
        release(state);
        playSound("ExplosionHuge01.wav");
        // 先由Sam4幂等领取消失，BQP同帧立即停止穿刺；独立XFL拥有唯一爆炸生成。
        return Sam4PierceDetonate.triggerVanish(bullet);
    }
}
