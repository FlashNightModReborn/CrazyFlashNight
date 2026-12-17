import org.flashNight.arki.spatial.move.Mover;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;

/** 斗兽标定专用。只写普通输入，不调用伤害、发射或命中函数，不改变单位战斗属性。 */
class org.flashNight.arki.merc.HumanoidTrial {
    public static function prepare(init:Object, type:String):Boolean {
        var arm:String = init.aiPressureArm;
        if (arm != "legacy" && arm != "budget" && arm != "respond" && arm != "full"
                && arm != "spacing" && arm != "snapshot") return false;
        var driver:String = "auto";
        // 内部键不能从 Parameters 跨过 clone。只有专用对照载体可模拟角斗场佣兵或受控陪练。
        if (type == "兵种26" && init.aiPressureRole == "opponent") {
            init.__mercArenaOpponent = true;
            if (init.aiPressureInput == "hold" || init.aiPressureInput == "pulse" || init.aiPressureInput == "track"
                    || init.aiPressureInput == "idle") driver = init.aiPressureInput;
        }
        init._aiAudit = {arm:arm, actor:String(init.名字), merc:!!init.__mercArenaOpponent, driver:driver, tape:"", scans:[], hpFrames:0, hpTrail:[],
            ticks:0, warnings:0, events:0, light:0, recentHazard:0, stagger:0, health:0,
            steady:0, steadyScans:[], omittedSteady:0, preparations:[], omittedPreparations:0,
            fireWindows:[], unobservedFire:0, rejoined:0, firstRejoin:0,
            reloadGaps:[], omittedReloadGaps:0,
            source:0, damage:0, control:0, partial:0, unknown:0, other:0,
            pinned:0, stale:0, defense:0, special:0, critical:0, held:0,
            responded:0, retreat:0, drops:0, input:0, cover:0, coverBlocked:0,
            fires:0, hits:0, start:0, firstFire:0, firstHit:0, peak:0,
            maxSilence:0, silence:0, disabled:0, rawPower:0, def:0, stability:0,
            seed:0, maxCost:0, hook:0, chain:0, attribute:0, poison:0,
            sustained:0, spacing:0, instances:0, omittedFrames:0, omittedScans:0, enter:0,
            inRetreat:0, blockedAmmo:0, blockedLane:0, blockedRange:0, blockedRisk:0, continueChecks:0,
            kept:0, coverReleased:0, repeated:0, firstHeld:0, firstResponse:0, firstLight:0,
            actualMaxHp:0, warningCrossings:0, avoidedCrossings:0, firstInstance:0, spacingChecks:0, spacingValid:0,
            spacingX:0};
        init._aiAudit.start = AIEnvironment.getFrame();
        var direction:String = init.aiMotionPolicy;
        var stage:String = init.aiMotionStage;
        if (driver == "auto" && (arm == "legacy" || arm == "budget")
                && (direction == "watch" || direction == "side" || direction == "press" || direction == "back")
                && (stage == "approach" || stage == "entry" || stage == "evade")) {
            init._aiAudit.motion = {policy:direction, stage:stage, rows:[], trials:0, changes:0, omitted:0};
        }
        if (driver == "auto" && arm == "budget" && stage == "lane"
                && (direction == "watch" || direction == "step" || direction == "arc"
                    || direction == "late" || direction == "wide" || direction == "live" || direction == "solo")) {
            init._aiAudit.motion = {policy:direction, stage:stage, rows:[], lane:[], trials:0, changes:0, omitted:0,
                laneChecks:[0,0,0,0,0,0,0,0,0,0,0,0,0,0]};
        }
        init._aiAudit.spacingBlocks = {state:0, rigid:0, firing:0, cooldown:0, danger:0, command:0,
            target:0, invalid:0, lane:0, close:0, outside:0, contact:0, wall:0};
        return true;
    }

    public static function drive(self:MovieClip):Boolean {
        var a:Object = self._aiAudit;
        if (a == null || (a.driver != "hold" && a.driver != "pulse" && a.driver != "idle" && a.driver != "track")
                || !AIEnvironment.isFireTrial(self) || self.__mercArenaOpponent !== true
                || !AIEnvironment.mayAssessFire(self)) return false;
        self.动作A = self.动作B = false;
        self.左行 = self.右行 = self.上行 = self.下行 = false;
        if (a.driver == "idle") return true;
        if (self.倒地 || self.状态 == "击倒" || self.状态 == "被击" || self.浮空 || self.man.换弹标签) return true;
        var enemy:Object = TargetCacheManager.findNearestEnemy(self, 1);
        if (enemy == null || !(enemy.hp > 0) || enemy._parent !== self._parent
                || enemy.是否为敌人 === self.是否为敌人) return true;
        var mode:String = self.长枪 ? "长枪" : "手枪";
        if (self.攻击模式 != mode && !(mode == "手枪" && (self.攻击模式 == "双枪" || self.攻击模式 == "手枪2"))) {
            self.攻击模式切换(mode);
            return true;
        }
        self.方向改变(enemy._x > self._x ? "右" : "左");
        var dz:Number = enemy.Z轴坐标 - self.Z轴坐标;
        if (Math.abs(dz) > 16) {
            self.上行 = dz < 0;
            self.下行 = dz > 0;
            // track 保持攻击和追线两种意图。移动权限、瞄准、换弹和后摇仍由角色自己执行。
            if (a.driver != "track") return true;
        }
        var now:Number = AIEnvironment.getFrame();
        if (a.driver == "pulse" && (now - a.start) % 36 >= 16) return true;
        self.动作A = true;
        self.动作B = self.攻击模式 == "双枪";
        return true;
    }

    // 只读标定轨迹。按实际扣发时的枪、开火窗与横距分段，避免把按键、技能弹和连续射击混计。
    public static function recordShot(u:MovieClip):Void {
        var a:Object = u._aiAudit;
        var d:Object = u.unitAI.data;
        var t:MovieClip = d.target;
        if (!AIEnvironment.isFireTrial(u) || t == null || t._parent !== u._parent || !(t.hp > 0)
                || isNaN(t._x) || isNaN(t.Z轴坐标) || !(d.xrange > 0)) {
            a.unobservedFire++;
            return;
        }
        var x:Number = Math.abs(t._x - u._x);
        var z:Number = Math.abs(t.Z轴坐标 - u.Z轴坐标);
        var mode:String = u.攻击模式;
        var gun:String = mode == "长枪" ? u.长枪.name : (mode == "手枪2" ? u.手枪2.name : u.手枪.name);
        var log:Array = a.fireWindows;
        var prev:Array = log[log.length-1];
        var band:Number = x > 900 ? 2 : (x > 600 ? 1 : 0);
        if (prev != null && prev[1] == mode && prev[2] == gun && prev[3] == d.xrange && prev[6] == band) {
            prev[7]++;
        } else if (log.length < 32) {
            log.push([Math.max(0, AIEnvironment.getFrame() - a.start),String(mode),String(gun),
                Math.round(d.xrange),Math.round(x),Math.round(z),band,1]);
        } else a.unobservedFire++;
    }

    // 前后两次更新均未读到实际换弹，原帧锁尚有余量。后续可能重新选择换弹。
    public static function recordReloadRelease(self:MovieClip, until:Number):Void {
        var now:Number = AIEnvironment.getFrame();
        if (!(until > now)) return;
        var a:Object = self._aiAudit;
        if (a.reloadGaps.length >= 16) { a.omittedReloadGaps++; return; }
        a.reloadGaps.push([Math.max(0, now - a.start), Math.ceil(until - now)]);
    }

    public static function recordPreparation(d:UnitAIData, name:String, context:String, frame:Number):Void {
        var a:Object = d.self._aiAudit;
        if (a.preparations.length >= 16) { a.omittedPreparations++; return; }
        // -1 尚未观测到生效，-2 不属于按常驻 ID 验证的一次性增益。
        a.preparations.push([Math.max(0, frame - a.start),name,context,
            Math.round(d.absdiff_x),Math.round(d.absdiff_z),AIEnvironment.getPreBuffMarks()[name].global ? -1 : -2]);
    }

    public static function record(self:MovieClip, data:UnitAIData, enabled:Boolean):Void {
        var a:Object = self._aiAudit;
        if (a.ticks == 0) {
            // 以初始化后的实际实体回读身份，不把清单上的预期当作实测。
            a.actor = String(self.名字);
            a.merc = self.__mercArenaOpponent === true || self.是否为佣兵 === true;
            a.actualMaxHp = Math.max(0, Math.round(self.hp满血值 || 0));
            a.seed = self.aiSeed || 0;
            a.def = Math.max(0, Math.round(self.防御力 || 0));
        }
        if (a.motion != null) recordMove(self, data, a);
        a.ticks++;
        if (!enabled) a.disabled++;
        if (self.impactStaggerBoundary > a.stability) a.stability = Math.ceil(self.impactStaggerBoundary);
        if (self.动作A || self.动作B) a.input++;
        if (self.倒地 || self.状态 == "被击" || self.状态 == "击倒" || self.浮空) {
            a.drops++;
            a.silence = 0;
        } else if (data.target != null && data.target.hp > 0 && self.hp > 0
                && data.absdiff_x <= data.xrange && data.absdiff_z <= data.zrange
                && !self.man.换弹标签 && !data.standby && !AIEnvironment.isPaused()) {
            a.silence++;
            if (a.silence > a.maxSilence) a.maxSilence = a.silence;
        } else {
            a.silence = 0;
        }
    }

    // 本函数在判定完成后采样。记录两种压力的差，在相同轨迹上做更保守的首次分歧筛选。
    public static function recordWarning(data:UnitAIData, frame:Number, why:String, btETA:Number, loss:Number,
                                         urgency:Number, oldAdd:Number, btUrgency:Number):Void {
        var self:MovieClip = data.self;
        var audit:Object = self._aiAudit;
        var fire:Object = self._aiIncoming;
        var p:Object = data.personality;
        var btCount:Number = data.btCount;
        audit.warnings++;
        audit.events += btCount;
        audit[why]++;
        if (btCount > audit.peak) audit.peak = btCount;
        if (fire.peakRaw > audit.rawPower) audit.rawPower = fire.peakRaw;
        if (fire.projected > audit.maxCost) audit.maxCost = Math.ceil(fire.projected);
        if (btCount >= 3) audit.sustained++;
        var offset:Number = Math.max(0, frame - audit.start);
        if (btUrgency < oldAdd) {
            if (audit.held == 0) audit.firstHeld = offset;
            audit.held++;
        }
        if (data.softFireFrame == frame) {
            if (audit.responded == 0) audit.firstResponse = offset;
            audit.responded++;
        }
        if (why == "steady") {
            // 与原低风险样本分开。以下伤害均按满血折算，另存六帧近端成本与潜在遮挡成本。
            if (audit.steadyScans.length < 128) {
                var scale:Number = 1000000 / data.hpMax;
                audit.steadyScans.push([offset,btCount,Math.round(btETA * 100),
                    Math.round(data.hp * scale),Math.round(loss * 1000000),
                    Math.round(fire.maxHit * scale),Math.round(fire.projected * scale),
                    Math.round((self.remainingImpactForce + fire.impact) * 1000000
                        / Math.min(self.impactStaggerBoundary, self.韧性上限)),
                    Math.round(urgency * 1000000),Math.round(oldAdd * 1000000),
                    Math.round(btUrgency * 1000000),Math.round(p.retreatEnterThreshold * 1000000) || 0,
                    Math.round(fire.nearCost * scale),Math.round(fire.nearCovered * scale),Math.round(p.勇气 * 1000000)]);
            } else audit.omittedSteady++;
        }
        if (why == "light") {
            if (audit.motion != null) {
                self._aiLightTick = frame;
                self._aiLightScan = data.btFrame;
            }
            if (audit.light == 1) audit.firstLight = offset;
            var gate:Number = p.retreatEnterThreshold;
            if (isNaN(gate)) gate = 0.6;
            if (urgency <= gate && urgency + oldAdd > gate) {
                audit.warningCrossings++;
                if (urgency + btUrgency <= gate) audit.avoidedCrossings++;
            }
            // 只留通过安全门的采样。数值以百万分比记，供离线收紧阈值的首次分歧筛选。
            if (audit.scans != null && audit.scans.length < 128) {
                audit.scans.push([offset, btCount, Math.round(btETA * 100),
                    Math.round(data.hp * 1000000 / data.hpMax), Math.round(loss * 1000000),
                    Math.round(fire.maxHit * 1000000 / data.hp), Math.round(fire.projected * 1000000 / data.hp),
                    Math.round((self.remainingImpactForce + fire.impact) * 1000000
                        / Math.min(self.impactStaggerBoundary, self.韧性上限)),
                    Math.round(urgency * 1000000), Math.round(oldAdd * 1000000),
                    Math.round(btUrgency * 1000000), Math.round(gate * 1000000),
                    data.softFireFrame == frame ? 1 : 0, Math.round(p.勇气 * 1000000)]);
            } else audit.omittedScans++;
        }
    }

    // 只在指明走位对照的标定单位上运行。避弹保留已有 Z 意图，接近 / 临门对照只试一步。
    // 原始、试验、最终按键与下一次更新的实际位置分开记录。技能和撤退门均无改写权限。
    public static function steer(data:UnitAIData, axisX:Number, axisZ:Number, phase:Number):Object {
        var u:MovieClip = data.self;
        var frame:Number = AIEnvironment.getFrame();
        var p:Object = {x:axisX, z:axisZ, oldX:axisX, oldZ:axisZ, phase:phase, frame:frame};
        if (!AIEnvironment.isFireTrial(u) || !AIEnvironment.mayAssessFire(u)) return p;
        u._aiMoveTick = p;
        var m:Object = u._aiAudit.motion;
        var t:MovieClip = data.target;
        if (m == null || m.stage == "lane" || m.rows.length >= 192 || u._aiLightTick !== frame || u._aiLightScan !== u._btFrame
                || t == null || t !== u._btShooter || t._parent !== u._parent || !(t.hp > 0)
                || (u.攻击模式 != "空手" && u.攻击模式 != "兵器")
                || !(data.xrange > 0 && data.zrange > 0) || !(data.absdiff_x > 0)
                || u.射击中 || u.动作A || u.动作B || u.浮空 || u.倒地 || u.man.换弹标签
                || u.状态 == "被击" || u.状态 == "击倒" || u.状态 == "倒地"
                || u.状态 == "技能" || u.状态 == "战技" || u.状态 == "攻击模式切换"
                || frame < u._pureMoveUntilFrame || frame < data._unstuckUntilFrame
                || data.arbiter.getExecutor().isBodyCommitted(frame)
                || data.arbiter.getExecutor().isAnimLocked() || data.arbiter.getRepositionDir() > 0
                || !(data.bndLeftDist > 80 && data.bndRightDist > 80
                    && data.bndUpDist > 80 && data.bndDownDist > 80)) return p;

        var focus:String = AIEnvironment.getFocusTarget(u);
        if (focus && focus != "无") return p;
        var toward:Number = data.diff_x > 0 ? 1 : -1;
        var sidestep:Number = axisZ;
        var gap:Number = data.absdiff_x - data.xrange;
        if (m.stage == "evade") {
            // 仅比较本来会斜向后撤的更新，不额外触发走位。
            if (phase == 1 || axisZ == 0 || axisX * toward >= 0) return p;
        } else {
            // 接近过程仅在首次符合条件时注入一轮按键。不改已有分路、出手或站位。
            if (phase != 1 || m.trials > 0 || axisX != toward || axisZ != 0
                    || !(gap > 0) || !(data.absdiff_z <= data.zrange)
                    || (m.stage == "entry" ? gap > 96 : gap <= 96)) return p;
            sidestep = data.diff_z != 0 ? (data.diff_z > 0 ? -1 : 1)
                : (data.bndUpDist >= data.bndDownDist ? -1 : 1);
        }
        // 各组使用相同的空间准入。不会挑选仅对一个方案畅通的地形。
        if (!Mover.isDirectionWalkable(u, -1, sidestep, 32)
                || !Mover.isDirectionWalkable(u, 0, sidestep, 32)
                || !Mover.isDirectionWalkable(u, 1, sidestep, 32)) return p;
        p.trial = true;
        m.trials++;
        if (m.policy == "watch") return p;
        p.z = sidestep;
        p.x = m.policy == "back" ? -toward : (m.policy == "press" && gap > 0 ? toward : 0);
        if (p.x != axisX || p.z != axisZ) m.changes++;
        return p;
    }

    // 记录每次错线、保持与回切。这里的距离是当时可用的起手上界，不能当作必定命中。
    public static function recordLane(u:MovieClip, frame:Number, x:Number, oldZ:Number, z:Number, route:Object):Void {
        var m:Object = u._aiAudit.motion;
        if (m == null || m.stage != "lane" || m.rows.length >= 192) return;
        u._aiMoveTick = {x:x,z:z,oldX:x,oldZ:oldZ,phase:1,frame:frame,trial:route.phase > 0};
        m.laneChecks[route.reason]++;
        if (route.reason == 13) {
            if (m.openLine == null) m.openLine = [];
            m.openLine.push([m.rows.length,Math.round(route.reach),Math.round(route.stepX),route.observed]);
        }
        if (route.phase == 0) return;
        m.trials++;
        if (z != oldZ) m.changes++;
        if (route.phase == 4) {
            if (m.clearance == null) m.clearance = [];
            m.clearance.push([m.rows.length,u._btCount,Math.ceil(route.margin),Math.round(u._btMinETA*100)]);
        }
        m.lane.push([m.rows.length,route.phase,Math.round(route.reach),route.band,
            Math.round(route.stepX),Math.round(route.stepZ),Math.round(route.returnAt)]);
    }

    private static function recordMove(u:MovieClip, d:UnitAIData, a:Object):Void {
        var m:Object = a.motion;
        if (m.rows.length >= 192) { m.omitted++; return; }
        var frame:Number = AIEnvironment.getFrame();
        var p:Object = u._aiMoveTick;
        if (p == null || p.frame != frame) p = null;
        var t:MovieClip = d.target;
        var valid:Boolean = t != null && t.hp > 0 && t._parent === u._parent;
        var flags:Number = valid ? 1 : 0;
        if (u._btCount > 0 && frame >= u._btFrame && frame <= u._btFrame + 1) flags |= 2;
        if (u._aiLightTick === frame && u._aiLightScan === u._btFrame) flags |= 4;
        if (u.浮空 || u.倒地 || u.状态 == "击倒" || u.状态 == "被击" || u.状态 == "倒地") flags |= 8;
        if (u.man.换弹标签 || u.状态 == "技能" || u.状态 == "战技") flags |= 16;
        if (a.inRetreat) flags |= 32;
        if (u.动作A || u.动作B || d.shooting) flags |= 64;
        if (p != null && p.trial) flags |= 128;
        if (p != null && (p.x != p.oldX || p.z != p.oldZ)) flags |= 256;
        if (valid && d.targetShooting) flags |= 512;
        if (valid && Math.abs(t._x - u._x) <= d.xrange && Math.abs(t.Z轴坐标 - u.Z轴坐标) <= d.zrange) flags |= 1024;
        if (frame < d._unstuckUntilFrame) flags |= 2048;
        var mode:Number = u.攻击模式 == "空手" ? 1 : (u.攻击模式 == "兵器" ? 2 : 0);
        m.rows.push([a.tape.length / 3, frame - a.start, p == null ? 0 : p.phase, mode, flags,
            Math.round(u._x) || 0, Math.round(u.Z轴坐标) || 0, valid ? Math.round(t._x) : 0,
            valid ? (Math.round(t.Z轴坐标) || 0) : 0, Math.round(d.xrange) || 0, Math.round(d.zrange) || 0,
            Math.round(u.hp) || 0, valid ? Math.round(t.hp) : 0,
            p == null ? 0 : p.oldX, p == null ? 0 : p.oldZ, p == null ? 0 : p.x, p == null ? 0 : p.z,
            (u.右行 ? 1 : 0) - (u.左行 ? 1 : 0), (u.下行 ? 1 : 0) - (u.上行 ? 1 : 0)]);
    }

    // 仅标定帧钟。所有原生队员的时间从同一帧对齐。读取物理状态，不用 AI 的撤退选择删分母。
    // 3 位十六进制 / 帧，最多前 1200 帧。记录与战斗对象分离，死亡后补零，跨局不留引用。
    public static function snapshot(rows:Array, now:Number):Void {
        for (var i:Number = 0; i < rows.length; i++) {
            var r:Object = rows[i];
            var a:Object = r.pressure;
            if (a == null) continue;
            if (a.tape.length >= 3600) { a.omittedFrames++; continue; }
            var u:MovieClip = r.mc;
            var bits:Number = 0;
            if (u != null && u.hp > 0 && u._parent === _root.gameworld && u._aiAudit === a) {
                bits = 1;
                if (a.preparations.length > 0) {
                    var cast:Array = a.preparations[a.preparations.length-1];
                    if (cast[5] == -1 && u.buffManager.getBuffById(cast[1]) != null)
                        cast[5] = Math.max(cast[0], now - a.start);
                }
                if (u.浮空 || u.倒地 || u.状态 == "击倒" || u.状态 == "被击" || u.状态 == "倒地") bits |= 2;
                if (u.硬直中 && !(bits & 2)) bits |= 2048;
                if (u.man.换弹标签 || u.状态 == "技能" || u.状态 == "战技") bits |= 4;
                var age:Number = now - u._btFrame;
                if (u._btCount > 0 && age >= 0 && age <= 1) bits |= 8;
                var d:UnitAIData = u.unitAI.data;
                var enemy:MovieClip = d.target;
                if (enemy != null && enemy.hp > 0 && enemy._parent === u._parent
                        && Math.abs(enemy._x - u._x) <= d.xrange
                        && Math.abs(enemy.Z轴坐标 - u.Z轴坐标) <= d.zrange) bits |= 16;
                if (a.inRetreat) bits |= 32;
                if (!AIEnvironment.mayAssessFire(u) || d.standby) bits |= 64;
            }
            // 只记录开局 160 帧的连续生命变化。角色离场、跨帧、读取失败后不补零或外推。
            // 首次结算可能被护盾吸收，也可能没有整数扣血。使用共同帧钟，保留治疗。
            if (a.hpFrames < 160 && a.hpFrames * 3 == a.tape.length && u != null && u._aiAudit === a
                    && u._parent === _root.gameworld && !isNaN(u.hp)
                    && (r.lastClock == undefined || r.lastClock + 1 == now)) {
                var hpNow:Number = Math.max(0, Math.round(u.hp));
                if (a.hpFrames == 0 || hpNow != r.trialHp) a.hpTrail.push([a.hpFrames,hpNow]);
                r.trialHp = hpNow;
                a.hpFrames++;
            }
            // 回执按上一次帧钟之后的增量记一次。不用输入、候选或预警替代出手。
            if (a.fires > (r.lastShots || 0)) bits |= 128;
            if (a.instances > (r.lastInstances || 0)) bits |= 256;
            if (a.hits > (r.lastHits || 0)) bits |= 512;
            if (r.lastClock != undefined && r.lastClock + 1 != now) bits |= 1024;
            r.lastShots = a.fires;
            r.lastInstances = a.instances;
            r.lastHits = a.hits;
            r.lastClock = now;
            a.tape += ("00" + bits.toString(16)).substr(-3);
        }
    }
}
