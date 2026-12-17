import org.flashNight.arki.scene.SceneManager;
import org.flashNight.arki.unit.UnitUtil;
import org.flashNight.arki.unit.Cf6BodyScaleRules;
import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;

/**
 * 单体敌人的入场控制。只接受调用公共敌人模板、站立时无独立战斗循环的链接。
 * 从装载到作战始终是 gameworld 的同一直接子级。演出只拥有 pose 和取消权，
 * 正式出生仍须经过 WaveSpawner 的出生点限流、预约和 WaveSpawnLedger.commit。
 */
class org.flashNight.arki.scene.WaveArrival {
    public var owner:MovieClip;
    public var unit:MovieClip;
    public var ready:Boolean;
    public var closed:Boolean;
    public var wave:Number;
    private var world:MovieClip;
    private var identity:Object;
    private var depthOwner:Object;
    private var carrierOwner:Object;
    private var generation:Number;
    private var tempName:String;
    private var linkage:String;
    private var facing:String;
    private var bodyScale:Number;
    private var combatMode:String;
    private var pausedBody:MovieClip;

    public function WaveArrival(carrier:MovieClip, waveIndex:Number, entry:Number, epoch:Number, id:String, dir:String) {
        owner = carrier;
        carrierOwner = carrier.__dmOwner;
        world = carrier._parent;
        identity = world.__stageReturnWorldIdentity;
        generation = epoch;
        wave = waveIndex;
        tempName = "__arrival_" + epoch + "_" + waveIndex + "_" + entry;
        linkage = id;
        facing = dir === "左" ? "左" : "右";
        ready = closed = false;
    }

    public function load(params:Object):Boolean {
        if (world[tempName] != undefined) return false;
        // 装备槽保留。战斗身份、出生票和生命只在正式准入时出现。
        delete params.是否为敌人;
        delete params.hp;
        delete params.产生源;
        params.__waveArrival = this;
        params._visible = false;
        params.方向 = facing;
        var clip:MovieClip = _root.加载游戏世界人物(linkage, tempName, world.getNextHighestDepth(), params);
        if (clip == undefined || clip.__waveArrival !== this) return false;
        unit = clip;
        var scene:SceneManager = SceneManager.instance;
        scene.declareDepth(clip, "Background", undefined, 0, false);
        depthOwner = scene.captureWorldClip(clip);
        return depthOwner != null && depthOwner.policy === "Background";
    }

    /** 模板第一帧只构造外观。不要提前发布初始化事件、注册 AI、碰撞或目标缓存。 */
    public static function hold(u:MovieClip):Boolean {
        var slot:WaveArrival = u.__waveArrival;
        if (!(slot instanceof WaveArrival) || slot.world !== u._parent || slot.tempName !== u._name) return false;
        if (slot.closed || slot.ready) return true;
        // 部分旧站立帧直接 swapDepths(_y)。只在此实例入场期间屏蔽，落地交回深度管理器。
        u.swapDepths = function():Void {};
        if (!u.状态改变) u.状态改变 = _root.敌人函数.状态改变;
        if (!u.攻击模式) u.攻击模式 = "空手";
        u.状态 = u.攻击模式 + "站立";
        var height:Number = isNaN(u.身高) ? 175 : u.身高;
        slot.bodyScale = Cf6BodyScaleRules.heightScale(u.兵种, height, UnitUtil.getHeightPercentage(height));
        DressupInitializer.prepareArrivalAppearance(u);
        u.gotoAndStop(u.状态);
        // 换到双持等独立帧段可能重建名牌。保留持械姿态，正式接管前不启用战斗模式。
        u.人物文字信息._visible = false;
        slot.combatMode = u.攻击模式;
        delete u.攻击模式;
        slot.ready = true;
        return true;
    }

    public static function isCarrierReady(carrier:MovieClip):Boolean {
        var handle:Object = carrier.__dmOwner;
        return handle != null && handle.loading === undefined && handle.mode !== "retiring";
    }

    public function heldBy(carrier:MovieClip):Boolean {
        // AVM1 的旧路径可能转指向同名新元件，额外比对原始深度所有者。
        return !closed && owner === carrier && isCarrierReady(carrier) && carrier.__dmOwner === carrierOwner
            && carrier._parent === world && world[carrier._name] === carrier;
    }

    private function ownsBody():Boolean {
        return !closed && world.__stageReturnWorldIdentity === identity && unit._parent === world
            && unit.__waveArrival === this && unit.__dmOwner === depthOwner;
    }

    /** 载具可选择机械锁止，保持当前这一个身体的待机帧，交接时继续播放。 */
    public function lockIdle():Void {
        if (!ready || pausedBody != null || !ownsBody() || !heldBy(owner) || unit.man._totalframes <= 1) return;
        pausedBody = unit.man;
        pausedBody.stop();
    }

    /** scale 为正常战斗身高的比例，mask 跟随场景元件，允许省略。 */
    public function pose(x:Number, y:Number, scale:Number, mask:MovieClip):Void {
        if (!ready || !ownsBody() || !heldBy(owner)) return;
        unit.人物文字信息._visible = false;
        if (unit.__arrivalMask !== mask) {
            unit.setMask(mask);
            unit.__arrivalMask = mask;
        }
        unit._x = x;
        unit._y = y;
        unit._yscale = bodyScale * scale;
        unit._xscale = facing === "左" ? -unit._yscale : unit._yscale;
        unit._visible = true;
    }

    public function admit(id:String, name:String, params:Object):MovieClip {
        if (!ready || !ownsBody() || !heldBy(owner)
                || id !== linkage || params.__waveSpawnTicket.generation !== generation
                || params.cf6SpawnOrdinal !== 0 || world !== _root.gameworld) return null;
        var u:MovieClip = SceneManager.instance.renameWorldClip(unit, name);
        if (u == undefined || u.__waveArrival !== this) return null;
        // 先交还所有权，初始化回调即使触发切图也不能由载具撤掉已经交接的身体。
        closed = true;
        unit = null;
        u.__waveSpawnTicket = params.__waveSpawnTicket;
        u.cf6SpawnWave = params.cf6SpawnWave;
        u.cf6SpawnEntry = params.cf6SpawnEntry;
        u.cf6SpawnOrdinal = params.cf6SpawnOrdinal;
        u.是否为敌人 = params.是否为敌人;
        u.攻击模式 = combatMode;
        u.产生源 = params.产生源;
        if (params.hp !== undefined) u.hp = params.hp;
        u._x = params._x;
        u._y = params._y;
        if (u.__arrivalMask != null) u.setMask(null);
        delete u.__arrivalMask;
        delete u.__waveArrival;
        delete u.swapDepths;
        u._visible = true;
        if (pausedBody != null && pausedBody === u.man) pausedBody.play();
        releaseReferences();
        _root.初始化敌人模板.call(u);
        return u;
    }

    public function cancel():Void {
        if (closed) return;
        var valid:Boolean = ownsBody();
        closed = true;
        if (valid) {
            unit._visible = false;
            unit.setMask(null);
            SceneManager.instance.destroyWorldClip(unit, depthOwner);
        }
        releaseReferences();
    }

    private function releaseReferences():Void {
        unit = pausedBody = owner = world = null;
        depthOwner = carrierOwner = identity = null;
    }
}
