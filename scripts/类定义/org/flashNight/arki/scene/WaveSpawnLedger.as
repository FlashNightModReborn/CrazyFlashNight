import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.aven.Coordinator.EventCoordinator;

/** 波次容量只认出生提交时的归属；不以死亡时阵营、名字或产生源重新寻址。 */
class org.flashNight.arki.scene.WaveSpawnLedger {
    public static function beginWorld(world:MovieClip):Object {
        var identity:Object = StageReturnFlow.worldIdentity(world);
        var ledger:Object = world.__waveSpawnLedger;
        if (ledger != undefined && ledger.identity === identity && ledger.open === true) return ledger;
        ledger = {world:world, identity:identity, open:true, allies:0, reserved:0, totalAllies:0,
            observe:(_root._agentHarnessActive === true || _root.__waveSpawnDiagnostics === true),
            admittedAllies:0, admittedActors:0, peakAllies:0, peakTotalAllies:0, rejected:0, committed:0, released:0};
        world.__waveSpawnLedger = ledger;
        _global.ASSetPropFlags(world, "__waveSpawnLedger", 1, 0);
        return ledger;
    }

    public static function retireWorld(world:MovieClip):Void {
        var ledger:Object = world.__waveSpawnLedger;
        if (ledger != undefined) ledger.open = false;
    }

    private static function current(ledger:Object):Boolean {
        return ledger != undefined && ledger.open === true && ledger.world === _root.gameworld
            && ledger.world.__stageReturnWorldIdentity === ledger.identity
            && ledger.world.__waveSpawnLedger === ledger;
    }

    /** 0 保留中立/未分类；不把 null、空串或第三方阵营擅自转换成敌友。 */
    public static function faction(info:Object):Number {
        var value = info.Attribute.是否为敌人;
        if (info.Parameters.是否为敌人 !== undefined) value = info.Parameters.是否为敌人;
        if (value === true || value === "true") return 1;
        if (value === false || value === "false") return -1;
        return 0;
    }

    private static function source(ledger:Object, clip:MovieClip):Object {
        var owner:Object = clip.__waveSpawnSource;
        if (owner != undefined && owner.ledger === ledger) return owner;
        owner = {ledger:ledger, clip:clip, hostileReserved:0, allyReserved:0,
            hostileAlive:clip.僵尸型敌人场上实际人数 > 0 ? Number(clip.僵尸型敌人场上实际人数) : 0,
            allyAlive:clip.友军场上实际人数 > 0 ? Number(clip.友军场上实际人数) : 0,
            hostileTotal:clip.僵尸型敌人总个数 > 0 ? Number(clip.僵尸型敌人总个数) : 0};
        clip.__waveSpawnSource = owner;
        _global.ASSetPropFlags(clip, "__waveSpawnSource", 1, 0);
        if (!(clip.僵尸型敌人场上实际人数 > 0)) clip.僵尸型敌人场上实际人数 = 0;
        if (!(clip.友军场上实际人数 > 0)) clip.友军场上实际人数 = 0;
        return owner;
    }

    /** 在配额登记时标记普通波次源，未登记演员不能先于首只出生偷扣它。 */
    public static function prepareSource(world:MovieClip, clip:MovieClip):Void {
        source(world.__waveSpawnLedger, clip);
    }

    /** 配额/存活真值属于普通对象。旧素材裸写只改变兼容投影，不改变判胜和准入。 */
    public static function addHostileQuota(world:MovieClip, clip:MovieClip, quantity:Number):Void {
        var owner:Object = source(world.__waveSpawnLedger, clip);
        owner.hostileTotal += quantity;
        clip.僵尸型敌人总个数 = owner.hostileTotal;
    }

    public static function hostileCount(clip:MovieClip):Number {
        var owner:Object = clip.__waveSpawnSource;
        if (owner != undefined && current(owner.ledger)) return owner.hostileTotal;
        return Number(clip.僵尸型敌人总个数); // 自管竞技/标定等仍允许原负计数
    }

    /** 拒绝在 clone/身份对象分配之前完成；临时预约覆盖 attach/初始化重入。 */
    public static function canSpawn(world:MovieClip, clip:MovieClip, side:Number,
            managed:Boolean, limit:Number, localLimit:Number):Boolean {
        var ledger:Object = world.__waveSpawnLedger;
        if (!current(ledger)) return false;
        var owner:Object = clip.__waveSpawnSource;
        var pending:Number = 0;
        var owned:Boolean = owner != undefined && owner.ledger === ledger;
        if (owned)
            pending = side === 1 ? owner.hostileReserved : owner.allyReserved;
        var alive:Number = owned ? (side === 1 ? owner.hostileAlive : owner.allyAlive)
            : (side === 1 ? Number(clip.僵尸型敌人场上实际人数) : Number(clip.友军场上实际人数));
        if (!(alive > 0)) alive = 0;
        var accepted:Boolean = !(side !== 0 && localLimit > 0 && alive + pending >= localLimit)
            && !(managed && limit > 0 && ledger.allies + ledger.reserved >= limit);
        if (!accepted && ledger.observe) ledger.rejected++;
        return accepted;
    }

    public static function reserve(world:MovieClip, clip:MovieClip, side:Number, managed:Boolean):Object {
        var ledger:Object = world.__waveSpawnLedger;
        var owner:Object = source(ledger, clip);
        var ticket:Object = {ledger:ledger, source:owner, side:side, managed:managed,
            reserved:true, committed:false, released:false};
        if (side === 1) owner.hostileReserved++;
        else if (side === -1) owner.allyReserved++;
        if (managed) ledger.reserved++;
        return ticket;
    }

    private static function unreserve(ticket:Object):Void {
        if (!ticket.reserved) return;
        ticket.reserved = false;
        if (ticket.side === 1) ticket.source.hostileReserved--;
        else if (ticket.side === -1) ticket.source.allyReserved--;
        if (ticket.managed) ticket.ledger.reserved--;
    }

    private static function onUnload(ticket:Object):Function {
        return function():Void { WaveSpawnLedger.release(ticket, false); };
    }

    public static function commit(ticket:Object, born:MovieClip):Boolean {
        unreserve(ticket);
        var ledger:Object = ticket.ledger;
        if (ticket.released || !current(ledger) || born == undefined || born.__waveSpawnTicket !== ticket
                || born._parent !== ledger.world || born._name === undefined
                || ledger.world[born._name] !== born || born._deInitialized === true
                || ticket.source.clip.__waveSpawnSource !== ticket.source) return false;
        if (ticket.committed) return true;
        ticket.committed = true;
        var clip:MovieClip = ticket.source.clip;
        if (ticket.side === 1) clip.僵尸型敌人场上实际人数 = ++ticket.source.hostileAlive;
        else if (ticket.side === -1) {
            clip.友军场上实际人数 = ++ticket.source.allyAlive;
            ledger.totalAllies++;
        }
        if (ticket.managed) ledger.allies++;
        if (ledger.observe) {
            ledger.committed++;
            if (ticket.managed) ledger.admittedAllies++;
            else if (ticket.side === -1) ledger.admittedActors++;
            ledger.peakAllies = Math.max(ledger.peakAllies, ledger.allies);
            ledger.peakTotalAllies = Math.max(ledger.peakTotalAllies, ledger.totalAllies);
        }
        EventCoordinator.addUnloadCallback(born, onUnload(ticket));
        return true;
    }

    /** 释放可在 remove/onUnload 之后消费捕获的普通对象，旧 MC 重绑定不会改写新世界。 */
    public static function release(ticket:Object, keepTotal:Boolean):Void {
        if (ticket == undefined || ticket.released) return;
        ticket.released = true;
        unreserve(ticket);
        if (!ticket.committed || !current(ticket.ledger)) return;
        var owner:Object = ticket.source;
        var clip:MovieClip = owner.clip;
        var sourceMatches:Boolean = clip.__waveSpawnSource === owner;
        var ledger:Object = ticket.ledger;
        if (ticket.side === 1) {
            if (owner.hostileAlive > 0) owner.hostileAlive--;
            if (!keepTotal && owner.hostileTotal > 0) owner.hostileTotal--;
            if (sourceMatches) {
                clip.僵尸型敌人场上实际人数 = owner.hostileAlive;
                clip.僵尸型敌人总个数 = owner.hostileTotal;
            }
        } else if (ticket.side === -1) {
            if (owner.allyAlive > 0) owner.allyAlive--;
            if (sourceMatches) clip.友军场上实际人数 = owner.allyAlive;
            if (ledger.totalAllies > 0) ledger.totalAllies--;
        }
        if (ticket.managed && ledger.allies > 0) ledger.allies--;
        if (ledger.observe) ledger.released++;
    }

    public static function releaseUnit(unit:MovieClip, keepTotal:Boolean):Boolean {
        var ticket:Object = unit.__waveSpawnTicket;
        if (ticket == undefined) return false;
        release(ticket, keepTotal);
        return true;
    }

    /** 只撤回本票尚未提交的出生；同步 close/re-init 或异常不得留下无归属身体。 */
    public static function abortBirth(ticket:Object):Void {
        release(ticket, false);
        if (ticket.committed || !current(ticket.ledger)) return;
        var world:MovieClip = ticket.ledger.world;
        var unit:MovieClip = world[ticket.name];
        if (unit != undefined && unit.__waveSpawnTicket === ticket && unit._parent === world)
            unit.removeMovieClip();
    }

    /** 只有当代且仍由此身体持有的活票，才有资格报告不可恢复的换形失败。 */
    public static function ownsHandoff(unit:MovieClip):Boolean {
        var ticket:Object = unit.__waveSpawnTicket;
        if (ticket == undefined || ticket.released || !ticket.committed || !current(ticket.ledger)) return false;
        var spawner:WaveSpawner = WaveSpawner.instance;
        return spawner != null && spawner.scheduleGeneration === ticket.generation
            && spawner.isCurrentScene() && !spawner.isFinished
            && unit._parent === ticket.ledger.world && ticket.ledger.world[unit._name] === unit
            && ticket.source.clip.__waveSpawnSource === ticket.source;
    }

    /** noCount 换形显式交接同一个逻辑配额；旧身体卸载不能释放继任者。 */
    public static function transfer(unit:MovieClip, successor:MovieClip):Boolean {
        var old:Object = unit.__waveSpawnTicket;
        if (old == undefined) return true; // 非波次特殊模式保留其自身计数合同
        // 只认第一次成功交接时留下的普通对象凭证，不能以同名 MC 冒认后继。
        if (old.released) {
            return old.handoff != undefined && current(old.ledger) && successor != undefined
                && successor.__waveHandoff === old.handoff;
        }
        if (!ownsHandoff(unit) || successor == undefined || successor._parent !== old.ledger.world
                || successor._name === undefined || old.ledger.world[successor._name] !== successor
                || successor.__waveSpawnTicket != undefined) return false;
        old.handoff = {};
        successor.__waveHandoff = old.handoff;
        // 后继已完成初始化后先行死亡/业务退场，是一个已结算的逻辑终态。
        // 其旧式死亡因尚无 ticket 不能扣普通源；此处消费原票而不是卡住旧体。
        if (successor.__deathFinalized === true || successor._deInitialized === true) {
            release(old, false);
            return true;
        }
        var next:Object = {ledger:old.ledger, generation:old.generation, source:old.source, side:old.side, managed:old.managed,
            reserved:false, committed:true, released:false};
        old.released = true;
        successor.__waveSpawnTicket = next;
        EventCoordinator.addUnloadCallback(successor, onUnload(next));
        return true;
    }

    /** 角斗/标定等自管源保留原合同；无登记单位不得扣普通波次的容量。 */
    public static function releaseLegacyDeath(unit:MovieClip, noCount:Boolean):Void {
        if (unit.__legacySpawnReleased === true || unit.是否为敌人 !== true || noCount || unit.__waveSpawnTicket != undefined
                || unit._parent !== _root.gameworld) return;
        var clip:Object = unit._parent[unit.产生源];
        if (clip == undefined || clip.__waveSpawnSource != undefined) return;
        unit.__legacySpawnReleased = true;
        clip.僵尸型敌人场上实际人数--;
        clip.僵尸型敌人总个数--;
    }
}
