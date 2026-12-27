import org.flashNight.sara.util.*;
import org.flashNight.naki.RandomNumberEngine.*;
import org.flashNight.gesh.xml.LoadXml.*;
import org.flashNight.neur.Server.*; 
import org.flashNight.gesh.object.*;
import org.flashNight.arki.bullet.BulletComponent.Loader.*;
import org.flashNight.arki.bullet.BulletComponent.Shell.*;
import org.flashNight.arki.audio.AudioBridge;
import org.flashNight.arki.unit.Action.Shoot.GunVisualData;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

class org.flashNight.arki.bullet.BulletComponent.Shell.ShellSystem {
    // 弹壳映射表（由数据加载）
    private static var shellMap:Object = {};
    // 弹壳池映射
    private static var shellPools:Object = {};
    // 当前弹壳总数与上限
    private static var currentShellCount:Number = 0;
    private static var maxShellCount:Number = 25;

    // ---- 标准模式（MPN 改编）物理常量 ----
    // 参考 Madness: Project Nexus (Classic) 的 MadnessParticle(category=="casing")：
    // 抛物线 → 弹性弹跳 → 滚动 → 落地烘焙；落地后转静态位图，零每帧开销而视觉长存。
    private static var STD_GRAVITY:Number = 2.8;           // 每帧重力加速度（MPN 同值）
    private static var STD_ELASTICITY:Number = 0.6;        // 垂直弹跳能量保留（MPN 0.7，略收敛）
    private static var STD_BOUNCE_HFRICTION:Number = 0.72; // 每次弹跳水平衰减
    private static var STD_ROT_DAMP:Number = 0.7;          // 每次弹跳旋转衰减
    private static var STD_SETTLE_VY:Number = 5;           // 落地下行速度低于此则停跳
    private static var STD_ROLL_FRICTION:Number = 0.82;    // 滚动阶段水平/旋转逐帧衰减
    private static var STD_REST_VX:Number = 1.5;           // 水平速度低于此则静止烘焙
    private static var STD_ROT_CLAMP:Number = 35;          // 旋转角速度限幅（MPN ±35）
    private static var STD_VX_MIN:Number = 2.5;            // 抛壳水平初速下限
    private static var STD_VX_MAX:Number = 6;              // 抛壳水平初速上限
    private static var STD_VY_MIN:Number = -12;            // 抛壳垂直初速(向上)区间端
    private static var STD_VY_MAX:Number = -22;            // 抛壳垂直初速(向上)区间端
    private static var STD_ROT_INIT:Number = 30;           // 初始旋转角速度幅度
    private static var STD_FUSE:Number = 120;              // 标准模式保险丝(帧)
    private static var LEGACY_FUSE:Number = 60;            // 原版模式保险丝(帧)

    private static var initialized:Boolean = false;
    
    // 用于存放所有正在进行物理模拟的活动弹壳
    private static var activeShells:Array = [];
    // 用于存储全局更新任务的唯一ID
    private static var globalUpdateTaskID:Number;
    // 标志位，用于确保全局更新任务只被启动一次
    private static var isUpdateLoopRunning:Boolean = false;

    /**
     * 初始化方法：注册InfoLoader回调，将数据加载整合到ShellSystem内部
     */
    public static function initialize():Void {
        InfoLoader.getInstance().onLoad(function(data:Object):Void {
            ShellSystem.onShellDataLoad(data);
        });
    }

    /**
     * 设置弹壳总数上限
     */
    public static function setMaxShellCountLimit(limit:Number):Void {
        maxShellCount = limit;
    }

    /**
     * 获取弹壳总数上限
     */
    public static function getMaxShellCountLimit():Number {
        return maxShellCount;
    }

    /**
     * 当加载完成 InfoLoader 数据后调用此方法
     * 用于设置 shellMap，并初始化弹壳池
     */
    public static function onShellDataLoad(data:Object):Void {
        shellMap = data.shellData;
        initializeBulletPools();
    }

    /**
     * 初始化弹壳池
     * 在重新加载 _root.gameworld 后需要再次调用该函数
     */
    public static function initializeBulletPools():Void {
        var 游戏世界 = _root.gameworld;
        if (!游戏世界)
            return; // 确保游戏世界存在

        // _root.服务器.发布服务器消息("[ShellSystem] initializeBulletPools: 重置系统状态");
        activeShells = [];
        stopUpdateLoop();
        currentShellCount = 0;
        shellPools = {};
        游戏世界.可用弹壳池 = {}; // 兼容旧逻辑

        // 原生路径只保留配置；旧显示池在首次实际回退时按材质创建。

        _global.ASSetPropFlags(游戏世界, ["可用弹壳池"], 1, false);
        initialized = true;
        // 原生弹壳不需要 AS2 更新任务；首次实际创建旧显示弹壳时才启动。
    }

    private static function poolFor(shellType:String):ObjectPool {
        var existing:ObjectPool = shellPools[shellType];
        if (existing != undefined) return existing;
        var parent:MovieClip = _root.gameworld.效果;
        if (!parent) return undefined;
        var create:Function = function(parentClip:MovieClip):MovieClip {
            var prototype:MovieClip = parentClip.attachMovie(shellType, "prototype_" + shellType, parentClip.getNextHighestDepth());
            prototype._visible = false;
            return prototype;
        };
        var reset:Function = function():Void {
            this._visible = true;
            this.__isDestroyed = false;
            this.__isRecycled = false;
            this.__scheduledRecycle = false;
            this.__hitGround = false;
        };
        var release:Function = function():Void { this._visible = false; };
        existing = new ObjectPool(create, reset, release, parent, 30, 0, true, true, []);
        shellPools[shellType] = existing;
        _root.gameworld.可用弹壳池[shellType] = existing;
        return existing;
    }

    /** 只接收主武器实际发射模板或本次姿态回执。副武器使用独立挂点。 */
    private static function locateSkin(owner:MovieClip, props:Object, receipt:Object):MovieClip {
        var man:MovieClip = owner.man;
        if (!man._parent || props == null) return null;
        var mode:String = owner.攻击模式;
        var dual:Boolean = mode == "双枪";
        var token:Object = man.__gunPoseToken;
        var second:Boolean = dual && (props === man.子弹属性2 || (receipt != null && receipt === token.手枪2));
        var slot:String = dual ? (second ? "手枪2" : "手枪") : mode;
        if (slot != "长枪" && slot != "手枪" && slot != "手枪2") return null;
        if (!second && props !== man.子弹属性 && (receipt == null || receipt !== token[slot])) return null;
        var skin:MovieClip = owner[slot + "_引用"];
        var rig:Object = skin.__gunParts;
        if (rig == null || rig.modOwner !== owner[slot] || rig.modSlot != slot
                || skin !== (second ? man.枪2.枪.装扮 : man.枪.枪.装扮)
                || rig.profile.anchors.ejectionPort == null || !skin._parent) return null;
        return skin;
    }

    // Harness-only comparison of emitted coordinates against independently
    // projected artwork. Do not move any display object or resample input.
    public static function observeBore(owner:MovieClip,props:Object,receipt:Object,bullet:Object,fx:Object,launch:Number):Void {
        if (!_root._agentHarnessActive) return;
        var skin:MovieClip=locateSkin(owner,props,receipt);
        if (skin==null) return;
        var rig:Object=skin.__gunParts;
        var device:MovieClip=rig.modLayer.muzzleDevice;
        var expected:Object=rig.profile.anchors.muzzle.visualTip;
        var pt:Object={x:expected.x,y:expected.y};
        var ext:Boolean=device!=null && device._parent===rig.modLayer && device.__boreLength>0;
        if (ext) {
            pt.x=device.__boreLength;pt.y=0;device.localToGlobal(pt);
        } else skin.localToGlobal(pt);
        _root.gameworld.globalToLocal(pt);
        var pin:Object={x:rig.nativeX,y:rig.nativeY};
        skin.localToGlobal(pin);_root.gameworld.globalToLocal(pin);
        var dx:Number=pt.x-props.shootX;var dy:Number=pt.y-props.shootY;
        var err:Number=Math.sqrt(dx*dx+dy*dy);
        var q:Object=rig.bore;
        if (q==null) q=rig.bore={samples:0,instances:0,peak:0,birth:0,flash:0,native:0,bad:0,marked:0,livePin:0,liveBirth:0};
        q.samples++;
        // Freeze the actual coordinates only for the isolated probe. A
        // receipt can install a different display pose later in this tick.
        if (_root.__gunReplaySlot && _root.__gunReplaySlot===_root.savePath) {
            // Same isolated receipt, two independent measurements: actual
            // pre-spread factory input now and the restored visual axis later.
            if (isFinite(launch)) {
                var radians:Number=launch*0.0174532925199433;
                q.launchDeg=Math.atan2(Math.sin(radians),Math.abs(Math.cos(radians)))*57.29577951308232;
            }
            rig.__paintSample={frame:_root.帧计时器.当前帧数,
                x:props.shootX,y:props.shootY,fx:fx==null ? props.shootX : fx.x,fy:fx==null ? props.shootY : fx.y};
        }
        q.device=ext;q.left=owner._xscale<0;
        q.dx=dx;q.dy=dy;
        if (!isFinite(err)) {q.bad++;return;}
        // The reference PNG may show a collapsed barrel. Keep its error
        // separate from the live, script-owned mark on an animated gun.
        var socket:MovieClip=skin.枪口位置;
        if (socket!=null && socket._parent===skin) {
            var liveSite:Object={x:0,y:0};
            socket.localToGlobal(liveSite);
            _root.gameworld.globalToLocal(liveSite);
            if (isFinite(liveSite.x+liveSite.y)) {
                q.marked++;
                var mx:Number=liveSite.x-props.shootX;
                var my:Number=liveSite.y-props.shootY;
                q.livePin=Math.max(q.livePin,Math.sqrt(mx*mx+my*my));
                if (bullet!=null && isFinite(bullet.shootX) && isFinite(bullet.shootY)) {
                    mx=liveSite.x-bullet.shootX;my=liveSite.y-bullet.shootY;
                    q.liveBirth=Math.max(q.liveBirth,Math.sqrt(mx*mx+my*my));
                }
            }
        }
        q.peak=Math.max(q.peak,err);
        q.native=Math.max(q.native,Math.abs(pin.y-pt.y));
        if (bullet!=null && isFinite(bullet.shootX) && isFinite(bullet.shootY)) {
            dx=bullet.shootX-pt.x;dy=bullet.shootY-pt.y;
            q.birth=Math.max(q.birth,Math.sqrt(dx*dx+dy*dy));q.instances++;
        }
        if (fx==null) q.flash=Math.max(q.flash,err);
        else {
            dx=fx.x-pt.x;dy=fx.y-pt.y;
            q.flash=Math.max(q.flash,Math.sqrt(dx*dx+dy*dy));
        }
    }

    /** A bound placement publishes the calibrated bore to both emission
     * and effects. Older placements may only provide an art reference. */
    public static function flashPoint(owner:MovieClip, props:Object, receipt:Object):Object {
        var skin:MovieClip=locateSkin(owner,props,receipt);
        if (skin==null) return null;
        var rig:Object=skin.__gunParts;
        var tip:Object=rig.profile.anchors.muzzle.visualTip;
        if (rig.profile.nativeBore) return null;
        if (rig.outlet!=null) {
            if (_root._agentHarnessActive) rig.flashSamples=(rig.flashSamples|0)+1;
            return {x:props.shootX,y:props.shootY};
        }
        var point:Object={x:tip.x,y:tip.y};
        var device:MovieClip=rig.modLayer.muzzleDevice;
        if (device!=null && device._parent===rig.modLayer) {
            var bounds:Object=device.getBounds(skin);
            if (bounds.xMax>point.x && bounds.xMax<point.x+90) point.x=bounds.xMax;
        }
        // A posed shot keeps the old analytical bore until its receipt.
        // Only the display origin receives the precomputed visual offset.
        if (rig.displayDx || rig.displayDy) {
            point.x+=rig.displayDx;point.y+=rig.displayDy;
        }
        skin.localToGlobal(point);
        _root.gameworld.globalToLocal(point);
        if (!isFinite(point.x+point.y)) return null;
        if (_root._agentHarnessActive) rig.flashSamples=(rig.flashSamples|0)+1;
        return point;
    }

    /** Resolve an override only for the bound hand. Global shell definitions,
     * unowned shots, subweapons and the noShell flag retain their old meaning. */
    private static function caseInfo(kind:String,rig:Object,owner:MovieClip):Object {
        var info:Object=shellMap[kind];
        if (rig==null || rig.caseArt==null) return info;
        var art:Object=rig.caseArt;
        if (art.silent) {
            // The guitar's default flamethrower has no ejection. Its actual
            // machine gun form uses an existing, explicitly cased projectile.
            if (rig.id=="枪-长枪-吉他喷火器" && kind=="加强普通子弹" && info!=null &&
                owner!=null && owner.__rockQueenRefs!=null && owner.长枪===rig.modOwner) {
                var guitar:Object=owner.__rockQueenRefs.guitar;
                if (guitar!=null && guitar.rockAlive===true && guitar.自机===owner &&
                    guitar.rockItem===owner.长枪 && guitar.weaponMode=="机枪" &&
                    rig.skin.动画._currentframe==13) return info;
            }
            if (_root._agentHarnessActive) {
                rig.caseDisplay="none";
                rig.casesBlocked=(rig.casesBlocked|0)+1;
            }
            return null;
        }
        if (info==null && art.kind===kind) info=art;
        return info;
    }

    /** 换图、换枪、同路径重建后旧任务失效。不得跨帧持有已入池的子弹。 */
    private static function pumpEject(owner:MovieClip, skin:MovieClip, rig:Object, item:Object,
                                      kind:String, count:Number, force:Boolean):Void {
        if (skin.__gunParts !== rig || owner[rig.modSlot] !== item || !skin._parent
                || owner[rig.modSlot + "_引用"] !== skin || !owner._parent || _root.暂停) return;
        var info:Object = caseInfo(kind,rig,owner);
        if (info == null || org.flashNight.arki.render.CombatFxBridge.consumeShellWithoutProjection(info.弹壳)) return;
        var port:Object = projectPort(skin);
        if (port != null) emitShell(info, port.x, port.y, owner._xscale, count, force, port);
    }

    /** 同一枪身局部坐标，含姿态旋转、镜像和当前世界缩放。P90 下抛也变换方向向量。 */
    private static function projectPort(skin:MovieClip):Object {
        var world:MovieClip = _root.gameworld;
        var source:Object = skin.__gunParts.profile.anchors.ejectionPort;
        if (!world || !isFinite(source.x + source.y)) return null;
        var rig:Object=skin.__gunParts;
        var point:Object = {x:source.x+(rig.displayDx||0), y:source.y+(rig.displayDy||0)};
        skin.localToGlobal(point);
        world.globalToLocal(point);
        if (!isFinite(point.x + point.y)) return null;
        // Project the authored local vector, including near-vertical ports
        // on rotary guns. Side-ejecting and backward ports use normal FX.
        if (source.ejectDirDeg>64 && source.ejectDirDeg<111) {
            var rad:Number=source.ejectDirDeg*0.0174532925199433;
            var down:Object = {x:source.x+(rig.displayDx||0)+50*Math.cos(rad),
                y:source.y+(rig.displayDy||0)+50*Math.sin(rad)};
            skin.localToGlobal(down);
            world.globalToLocal(down);
            var dx:Number = down.x - point.x;
            var dy:Number = down.y - point.y;
            var len:Number = Math.sqrt(dx * dx + dy * dy);
            if (!(len > 0.001) || !isFinite(len)) return null;
            point.dx = dx / len;
            point.dy = dy / len;
        }
        if (_root._agentHarnessActive) {
            var state:Object=skin.__gunParts;
            state.portSamples=(state.portSamples|0)+1;
            state.portDown=point.dy;
            state.lastPortFrame=_root.帧计时器.当前帧数;
        }
        return point;
    }

    /** Charge one ejection per committed shot. Opening is authorized by
     * the existing reload section; a repeated render cannot eject twice. */
    public static function releaseHeld(owner:MovieClip,rig:Object,gate:Object):Void {
        if (!_root.gameworld || _root.暂停 || owner[rig.modSlot]!==rig.modOwner
                || rig.skin.__gunParts!==rig || owner[rig.modSlot+"_引用"]!==rig.skin) return;
        var info:Object=caseInfo(rig.caseKind,rig,owner);
        var count:Number=Math.min(rig.cases|0,rig.profile.rounds|0);
        rig.cases=0;
        if (info==null || !(count>0) || org.flashNight.arki.render.CombatFxBridge.consumeShellWithoutProjection(info.弹壳)) return;
        var src:Object=rig.profile.anchors.magazine.wellCenter;
        var pt:Object={x:src.x,y:src.y,spill:true};
        if (gate!=null && isFinite(gate.x+gate.y)) {
            pt.x=gate.x;pt.y=gate.y;
        } else if (rig.cylinder!=null && rig.cylinder._visible) {
            pt.x=rig.cylinder._x;pt.y=rig.cylinder._y;
        }
        rig.skin.localToGlobal(pt);_root.gameworld.globalToLocal(pt);
        if (!isFinite(pt.x+pt.y)) return;
        // Empty chambers tip down under gravity. Keep the existing global
        // effects budget; do not launch them through the upward brass path.
        pt.dx=owner._xscale<0 ? 0.58 : -0.58;
        pt.dy=0.82;
        if (_root._agentHarnessActive) rig.caseReleaseCount=(rig.caseReleaseCount|0)+count;
        var population:Number=activeShells.length;
        emitShell(info,pt.x,pt.y,owner._xscale,count,false,pt);
        if (_root._agentHarnessActive)
            rig.spawnedCases=(rig.spawnedCases|0)+Math.max(0,activeShells.length-population);
    }

    /** Probe values describe FX requests, not guaranteed spawns after culling. */
    public static function inspectSubweapon(owner:MovieClip):Object {
        if (!_root._agentHarnessActive || owner == null) return null;
        var state:Object = owner.长枪副武器状态;
        if (state == null) return null;
        var q:Object = state.__caseProbe;
        if (q == null) return null;
        return {name:q.name, kind:q.kind, when:q.when, port:q.port, requests:q.requests,
                total:q.total, count:q.count, pending:state.__caseTray == null ? 0 : state.__caseTray.count};
    }

    private static function noteSubweapon(state:Object, rule:Object, name:String, when:String,
                                          port:String, count:Number):Void {
        var q:Object = state.__caseProbe;
        if (q == null) q = state.__caseProbe = {requests:0, total:0};
        q.name = name;
        q.kind = rule.casing == null ? "-" : rule.casing;
        q.when = when;
        q.port = port;
        q.count = count;
        if (count > 0) {
            q.requests++;
            q.total += count;
        }
    }

    // Author the fixed port in skin space. Removable hardware lives under
    // the root or a moving cut, and may have its own scale and translation.
    private static function subPort(owner:MovieClip, name:String, rule:Object):Object {
        var skin:MovieClip = owner.长枪_引用;
        var man:MovieClip = owner.man;
        if (skin == null || !skin._parent || man == null || man._parent !== owner
                || skin !== man.枪.枪.装扮 || owner.攻击模式 != "长枪") return null;
        var rig:Object = skin.__gunParts;
        if (rig == null || rig.carried || rig.retired || rig.modSlot != "长枪" || rig.modOwner !== owner.长枪
                || rig.owner == null || rig.owner !== skin.__dressupPlacementIdentity || rig.root == null
                || rig.root.__atlasOwner !== rig.owner || rig.root.__gunArtGeneration !== rig.stamp
                || rig.root._parent !== skin._parent) return null;
        var point:Object;
        if (rule.skin != null) {
            if (rule.skin !== skin.__gunAtlasId || rule.skin !== rig.id) return null;
            point = {x:rule.x, y:rule.y, port:"native"};
        } else {
            var layer:MovieClip = rig.modLayer;
            if (layer != null && rig.modStamp != null && layer.__subStamp === rig.modStamp
                    && layer.__subWeapon === name && layer.__subPort != null) {
                var marker:MovieClip = layer.__subPort;
                var group:MovieClip = marker._parent._parent;
                if (group != null && group.__gunGearOwner === rig.modStamp &&
                        (group._parent === rig.root || rig.barrel != null && group._parent === rig.barrel
                         && rig.barrel._parent === rig.root)) {
                    point = {x:0, y:0, port:"mod"};
                    marker.localToGlobal(point);
                    skin.globalToLocal(point);
                }
            }
            // Short or blocked rails may retain the original drawing.
            if (point == null) {
                var rail:Object = rig.profile.anchors.modSockets.underbarrelRail.mountPoint;
                if (rail == null) return null;
                point = {x:rail.x, y:rail.y, port:"rail"};
            }
        }
        if (rig.displayDx || rig.displayDy) {
            point.x += rig.displayDx;
            point.y += rig.displayDy;
        }
        skin.localToGlobal(point);
        _root.gameworld.globalToLocal(point);
        return isFinite(point.x + point.y) ? point : null;
    }

    private static function emitSubweapon(owner:MovieClip, rule:Object, count:Number, spill:Boolean,
                                          x:Number, y:Number, scale:Number, force:Boolean):Void {
        if (!_root.gameworld || _root.暂停 || !(count > 0)
                || org.flashNight.arki.render.CombatFxBridge.consumeShellWithoutProjection(rule.casing)) return;
        var name:String = owner.长枪副武器配置.name;
        var pt:Object = subPort(owner,name,rule);
        if (spill) {
            // A reload has no shot coordinates. Never reuse the previous
            // frame's port or muzzle after a placement has gone away.
            if (pt == null) return;
            pt.spill = true;
            pt.dx = scale < 0 ? 0.58 : -0.58;
            pt.dy = 0.82;
        }
        var info:Object = shellMap[rule.bullet];
        if (info == null || info.弹壳 !== rule.casing) {
            info = {弹壳:rule.casing, 模拟方式:"标准", myX:60, myY:0};
        }
        if (_root._agentHarnessActive) noteSubweapon(owner.长枪副武器状态,rule,name,
                spill ? "reload" : "shot",pt == null ? "legacy" : pt.port,count);
        emitShell(info,x,y,scale,count,force,pt);
    }

    /** Only actual created rounds enter the tray, never the stored shot
     * count (empty at spawn), reserve checks, linked spends or dry fire. */
    private static function subShot(owner:MovieClip, kind:String, count:Number, x:Number,
                                    y:Number, scale:Number, force:Boolean):Boolean {
        var state:Object = owner.长枪副武器状态;
        var cfg:Object = owner.长枪副武器配置;
        if (cfg == null || owner.长枪 == null || owner.长枪副武器 == null
                || cfg.name !== owner.长枪副武器.name || cfg.bullet !== kind) return false;
        var rule:Object = GunVisualData.subweapon(cfg.name);
        if (rule == null || rule.bullet !== kind || rule.reserve !== cfg.reserveName) return false;
        if (rule.mode == "shot") {
            // A vertical chain represents a burst. The live projectile's
            // spread can already be reduced to one by its penetration budget.
            // Horizontal pellet groups still eject just one casing.
            if (kind.indexOf("纵向") == 0 && cfg.split > 1) count = cfg.split | 0;
            emitSubweapon(owner,rule,count,false,x,y,scale,force);
        } else if (rule.mode == "reload") {
            var tray:Object = state.__caseTray;
            if (tray == null || tray.host !== owner.长枪 || tray.rule !== rule || tray.item !== owner.长枪副武器) {
                tray = state.__caseTray = {rule:rule, host:owner.长枪, item:owner.长枪副武器, count:0};
            }
            tray.count = Math.min(tray.count + 1,state.capacity);
            if (_root._agentHarnessActive) noteSubweapon(state,rule,cfg.name,"held","none",0);
        } else if (_root._agentHarnessActive) noteSubweapon(state,rule,cfg.name,"none","none",0);
        return true;
    }

    /** The reload commit consumes the tray once before calling us. */
    public static function releaseSubweapon(owner:MovieClip, tray:Object):Void {
        if (tray.host !== owner.长枪 || tray.item !== owner.长枪副武器 || owner.攻击模式 != "长枪") return;
        var cfg:Object = owner.长枪副武器配置;
        var rule:Object = tray.rule;
        if (rule !== GunVisualData.subweapon(cfg.name) || cfg.bullet !== rule.bullet
                || cfg.reserveName !== rule.reserve || rule.mode != "reload") return;
        emitSubweapon(owner,rule,tray.count,true,0,0,owner._xscale,false);
    }

    public static function launchShell(bullet:MovieClip, myX:Number, myY:Number, xscale:Number, 必然触发:Boolean,
                                      owner:MovieClip, props:Object, receipt:Object):Void {
        if (bullet == null || bullet.noShell) return;
        var kind:String = bullet.子弹种类;
        #include "../macros/FLAG_VERTICAL.as"
        var count:Number = ((bullet.flags & FLAG_VERTICAL) != 0) ? bullet.霰弹值 : 1;
        if (owner != null && props != null && owner.长枪副武器状态 != null
                && owner.长枪副武器状态.__caseTemplate === props && props === owner.man.副武器子弹属性
                && subShot(owner,kind,count,myX,myY,xscale,必然触发)) return;
        var skin:MovieClip = locateSkin(owner, props, receipt);
        var rig:Object=skin!=null ? skin.__gunParts : null;
        var info:Object = caseInfo(kind,rig,owner);
        if (info == null || org.flashNight.arki.render.CombatFxBridge.consumeShellWithoutProjection(info.弹壳)) return;
        var port:Object = null;
        if (skin != null) {
            if (_root._agentHarnessActive) rig.caseDisplay=info.弹壳;
            if (rig.profile.holdCase) {
                rig.cases=Math.min((rig.cases|0)+1,rig.profile.rounds);
                rig.caseKind=kind;
                return;
            }
            var delay:Number=rig.modOwner.name=="Mossberg500" ? 3 : rig.profile.delayEject;
            if (delay>0) {
                var task:Number = EnhancedCooldownWheel.I().addGameFrameTask(pumpEject, delay,
                    [owner, skin, rig, rig.modOwner, kind, count, 必然触发]);
                if (task != null) return;
            }
            port = projectPort(skin);
        }
        emitShell(info, myX, myY, xscale, count, 必然触发, port);
    }

    private static function emitShell(info:Object, myX:Number, myY:Number, xscale:Number, shellCount:Number,
                                      必然触发:Boolean, port:Object):Void {
        var nativeScale:Number = xscale * 0.01;
        var baseX:Number = port != null ? port.x : myX - nativeScale * info.myX;
        var baseY:Number = port != null ? port.y : myY + Math.abs(nativeScale) * info.myY;
        var directional:Boolean = port != null && port.dy !== undefined;
        if (directional) {
            // 原生协议没有下抛向量。仅该表现改用原有 AS2 弹壳池，不重复提交出生。
            org.flashNight.arki.render.VisualRandom.eventSeed(2);
            if (_root.暂停 || org.flashNight.arki.render.WorkerProjectionPolicy.isNone("combatDecoration")) return;
        } else if (org.flashNight.arki.render.CombatFxBridge.tryShell(info.弹壳, baseX, baseY,
                xscale, shellCount, baseY + 100)) return;

        if (!initialized) {
            // 如果未初始化，则尝试初始化
            initializeBulletPools();
            if (!initialized) {
                return; // 初始化失败，直接返回
            }
        }
        var engine:BaseRandomNumberEngine = org.flashNight.arki.render.VisualRandom.getEngine();
        
        // 视野渲染剔除：计算弹壳的屏幕坐标
        var gameWorld:MovieClip = _root.gameworld;
        if (!gameWorld)
            return;
        
        var sx:Number = gameWorld._xscale * 0.01;
        var locX:Number = gameWorld._x + (port != null ? baseX : myX) * sx;
        var locY:Number = gameWorld._y + (port != null ? baseY : myY) * sx;
        
        // 视野外剔除
        if (locX < 0 || locX > Stage.width || locY < 0 || locY > Stage.height) {
            return;
        }

        if (activeShells.length < maxShellCount || engine.successRate(maxShellCount) || 必然触发) {
            var 弹壳种类:String = info.弹壳;
            if (!弹壳种类)
                return;

            var pool:ObjectPool = poolFor(弹壳种类);
            if (!pool) {
                return; // 池不存在，避免重复初始化
            }

            var yScale:Number = Math.abs(xscale);
            var hasMultipleShells:Boolean = shellCount > 1;
            
            // 根据shellCount生成对应数量的弹壳
            for (var i:Number = 0; i < shellCount; i++) {
                if (activeShells.length >= maxShellCount && !必然触发) {
                    break; // 如果达到上限且非必然触发，停止生成
                }
                
                var 弹壳:MovieClip = pool.getObject();
                
                // 为多个弹壳添加轻微的位置偏移，避免重叠
                var offsetX:Number = hasMultipleShells ? engine.randomFloatOffset(8) : 0;
                var offsetY:Number = hasMultipleShells ? engine.randomFloatOffset(4) : 0;
                
                弹壳._x = baseX + offsetX;
                弹壳._y = baseY + offsetY;
                弹壳._visible = true;
                弹壳._xscale = xscale;
                弹壳._yscale = yScale;

                // 存储子弹类型
                弹壳.弹壳种类 = 弹壳种类;
                // 按 XML simulationMethod 选择物理模式：
                //   原版 = 低成本快回收（纵向联弹系，避免极端吞吐撞活动上限）
                //   其它(默认标准) = MPN 改编（抛物线+弹跳+滚动+烘焙）
                弹壳.__simStandard = (info.模拟方式 != "原版");

                // 初始化物理状态并添加到活动列表
                initializeShellPhysicsState(弹壳);
                if (directional) {
                    var speed:Number = port.spill ? engine.randomFloat(1.2,3.5) : engine.randomFloat(6,10);
                    弹壳.水平速度 = port.dx * speed + engine.randomFloatOffset(port.spill ? 1.1 : 1.5);
                    弹壳.垂直速度 = port.dy * speed;
                    if (port.spill) 弹壳.旋转速度*=0.36;
                }
                activeShells.push(弹壳);
                startUpdateLoop();
                // _root.服务器.发布服务器消息("[ShellSystem] launchShell: 添加弹壳到活动列表, activeShells.length=" + activeShells.length + ", currentShellCount=" + currentShellCount);

                ++currentShellCount;
            }
        }
    }

    /**
     * 初始化弹壳物理状态 (重构后版本，不创建独立任务)
     */
    private static function initializeShellPhysicsState(弹壳:MovieClip):Void {
        var engine:BaseRandomNumberEngine = org.flashNight.arki.render.VisualRandom.getEngine();
        弹壳.Z轴坐标 = 弹壳._y + 100;   // 地面线（落点），位于出膛点下方 100px
        弹壳.swapDepths(弹壳.Z轴坐标);
        弹壳.存活帧 = 0;              // 记录已执行 tick 次数

        if (弹壳.__simStandard) {
            // ---- 标准模式（MPN 改编）：背向抛壳，强上抛初速 + 随机翻滚 ----
            var dir:Number = (弹壳._xscale < 0) ? -1 : 1; // 朝向符号，弹壳向身后侧弹出
            弹壳.水平速度 = -dir * engine.randomFloat(STD_VX_MIN, STD_VX_MAX);
            弹壳.垂直速度 = engine.randomFloat(STD_VY_MIN, STD_VY_MAX); // 向上(负值)
            弹壳.旋转速度 = engine.randomFloat(-STD_ROT_INIT, STD_ROT_INIT);
            弹壳.__rolling = false;     // 是否进入落地滚动阶段
            弹壳.__fuse = STD_FUSE;
        } else {
            // ---- 原版模式：低成本，快速回收 ----
            弹壳.水平速度 = engine.randomFloatOffset(4);
            弹壳.垂直速度 = engine.randomFloat(-8, -20);
            弹壳.旋转速度 = engine.randomFloat(-10, 10);
            弹壳.__fuse = LEGACY_FUSE;
        }
    }

    /**
     * 启动全局更新循环
     */
    private static function startUpdateLoop():Void {
        if (!isUpdateLoopRunning) {
            isUpdateLoopRunning = true;
            globalUpdateTaskID = EnhancedCooldownWheel.I().addTask(updateAllShells, 33, true);
        }
    }

    /**
     * 停止全局更新循环
     */
    private static function stopUpdateLoop():Void {
        if (globalUpdateTaskID != undefined && globalUpdateTaskID != null) {
            EnhancedCooldownWheel.I().removeTask(globalUpdateTaskID);
            globalUpdateTaskID = null;
        }
        isUpdateLoopRunning = false;
    }

    /**
     * 全局弹壳更新函数 - 核心批处理逻辑
     */
    private static function updateAllShells():Void {
        // The wall-clock wheel also ticks while a panel pauses the world.
        // Preserve age, contact sound and the landing stamp until play resumes.
        if (_root.暂停) return;
        // 缓存常用对象引用以减少属性访问开销
        var engine:BaseRandomNumberEngine = org.flashNight.arki.render.VisualRandom.getEngine();
        var cooldownWheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();

        // 使用向后循环遍历活动弹壳，确保在遍历时安全移除元素
        for (var i:Number = activeShells.length - 1; i >= 0; --i) {
            var 弹壳:MovieClip = activeShells[i];
            var shouldRemove:Boolean = false;

            // 保险丝：每帧先 ++，到达模式各自上限帧直接强制回收（兜底，正常路径在落地烘焙时即返回）
            if (++弹壳.存活帧 >= 弹壳.__fuse) {
                shouldRemove = true;
            } else if (弹壳.__simStandard) {
                shouldRemove = simulateStandardShell(弹壳);
            } else {
                shouldRemove = simulateLegacyShell(弹壳, engine);
            }

            // 统一处理删除和回收逻辑
            if (shouldRemove) {
                // 使用交换并弹出技巧进行O(1)删除操作
                if (i < activeShells.length - 1) {
                    activeShells[i] = activeShells[activeShells.length - 1];
                }
                activeShells.pop();
                --currentShellCount;
                // 延迟释放到对象池
                弹壳.__scheduledRecycle = true;
                cooldownWheel.addDelayedTask(33, recycleShell, 弹壳);
            }
        }
        if (activeShells.length == 0) stopUpdateLoop();
    }

    /**
     * 标准模式物理（MPN 改编）：抛物线 → 弹性弹跳 → 滚动 → 落地烘焙。
     * @return Boolean 是否应回收（已 add2map3 烘焙）
     */
    private static function simulateStandardShell(弹壳:MovieClip):Boolean {
        if (弹壳.__rolling) {
            // 落地后滚动：水平/旋转逐帧衰减，停下即烘焙
            弹壳._x += 弹壳.水平速度;
            弹壳.水平速度 *= STD_ROLL_FRICTION;
            弹壳.旋转速度 *= STD_ROLL_FRICTION;
            弹壳._rotation += 弹壳.旋转速度;
            if (弹壳.水平速度 < STD_REST_VX && 弹壳.水平速度 > -STD_REST_VX) {
                _root.add2map3(弹壳, 2);
                return true;
            }
            return false;
        }

        // 空中：重力抛物线
        弹壳.垂直速度 += STD_GRAVITY;
        弹壳._x += 弹壳.水平速度;
        弹壳._y += 弹壳.垂直速度;

        // 旋转限速，避免视觉抖动过快
        if (弹壳.旋转速度 > STD_ROT_CLAMP) 弹壳.旋转速度 = STD_ROT_CLAMP;
        else if (弹壳.旋转速度 < -STD_ROT_CLAMP) 弹壳.旋转速度 = -STD_ROT_CLAMP;
        弹壳._rotation += 弹壳.旋转速度;

        if (弹壳._y >= 弹壳.Z轴坐标) {
            弹壳._y = 弹壳.Z轴坐标;
            // 首次触地播放弹壳落地音效
            if (!弹壳.__hitGround) {
                弹壳.__hitGround = true;
                AudioBridge.playSound("shell-hit-ground.mp3");
            }
            if (弹壳.垂直速度 < STD_SETTLE_VY) {
                // 落地能量耗尽：转入滚动；若水平也几近静止则直接烘焙
                弹壳.垂直速度 = 0;
                if (弹壳.水平速度 < STD_REST_VX && 弹壳.水平速度 > -STD_REST_VX) {
                    _root.add2map3(弹壳, 2);
                    return true;
                }
                弹壳.__rolling = true;
            } else {
                // 弹跳：垂直反向衰减，水平/旋转随之衰减
                弹壳.垂直速度 *= -STD_ELASTICITY;
                弹壳.水平速度 *= STD_BOUNCE_HFRICTION;
                弹壳.旋转速度 *= STD_ROT_DAMP;
            }
        }
        return false;
    }

    /**
     * 原版模式物理：低成本快回收，适配纵向联弹极端吞吐。
     * @return Boolean 是否应回收（已 add2map3 烘焙）
     */
    private static function simulateLegacyShell(弹壳:MovieClip, engine:BaseRandomNumberEngine):Boolean {
        if (弹壳._y - 弹壳.Z轴坐标 < -5) {
            弹壳.垂直速度 += 4;
            弹壳._x += 弹壳.水平速度;
            弹壳._y += 弹壳.垂直速度;
            弹壳._rotation += 弹壳.旋转速度;
        } else {
            // 首次触地播放弹壳落地音效
            if (!弹壳.__hitGround) {
                弹壳.__hitGround = true;
                AudioBridge.playSound("shell-hit-ground.mp3");
            }
            弹壳.垂直速度 = 弹壳.垂直速度 / -2 - engine.randomIntegerStrict(0, 5);
            // 透视缩放效果：根据旋转角度调整水平缩放，模拟3D旋转的透视感
            // 公式简化为：0.75 + 0.25 * sin(θ)，取值范围 [0.5, 1.0]
            // 当弹壳正面朝向时缩放为1.0，侧面时缩放为0.5，产生压扁效果
            弹壳._xscale *= ((Math.sin(弹壳._rotation * 0.0174533) + 1) * 0.5) * 0.5 + 0.5;
            if (弹壳.垂直速度 < -10) {
                弹壳.水平速度 += engine.randomFloatOffset(4)
                弹壳.旋转速度 *= engine.randomFluctuation(50);
                弹壳._x += 弹壳.水平速度;
                弹壳._y = 弹壳.Z轴坐标 - 6;
                弹壳._rotation += 弹壳.旋转速度;
            } else {
                // 弹壳彻底静止，调度回收
                _root.add2map3(弹壳, 2);
                return true;
            }
        }
        return false;
    }

    /**
     * 回收弹壳方法
     */
    private static function recycleShell(弹壳:MovieClip):Void {
        // _root.服务器.发布服务器消息("[ShellSystem] recycleShell: 开始回收弹壳 " + 弹壳 + ", __isRecycled=" + 弹壳.__isRecycled + ", __scheduledRecycle=" + 弹壳.__scheduledRecycle);
        
        // **防止过时延迟任务的强化保护**
        if (弹壳.__isRecycled) {
            // _root.服务器.发布服务器消息("[ShellSystem] recycleShell: 弹壳已回收，跳过 " + 弹壳);
            return;
        }
        
        // **检查是否为过时的延迟任务**
        if (!弹壳.__scheduledRecycle) {
            // _root.服务器.发布服务器消息("[ShellSystem] recycleShell: 弹壳未标记为待回收，可能是过时任务，跳过 " + 弹壳);
            return;
        }
        
        弹壳.__isRecycled = true;
        
        var 弹壳种类:String = 弹壳.弹壳种类;
        var pool:ObjectPool = shellPools[弹壳种类];
        if (pool) {
            pool.releaseObject(弹壳);
        }

        // 移除危险的备用清理机制
        // 在当前设计下，弹壳应该已经在 updateAllShells 中被移除
        // 这个循环可能会错误地移除已被复用的弹壳实例
        // _root.服务器.发布服务器消息("[ShellSystem] recycleShell: 跳过activeShells清理，避免竞态条件 " + 弹壳);

        // currentShellCount 已经在 updateAllShells 中同步减少，这里不再重复减少
        // _root.服务器.发布服务器消息("[ShellSystem] recycleShell: 完成回收，currentShellCount=" + currentShellCount + ", activeShells.length=" + activeShells.length);
    }
}
