import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.Action.Input.UnitActionIntentService;
import org.flashNight.arki.scene.SceneInteractionManager;
import org.flashNight.arki.dialogue.NativeDialogueService;
import org.flashNight.arki.unit.Action.Skill.EmergencyInjectionService;

/**
 * AgentHarnessService — 受 `--agent-harness` 独占激活的 AS2 测试线束服务。
 *
 * 安全不变量：
 * 1. 默认彻底惰性（_bound=false）；正常玩家对局、ArenaWorker 与普通 AgentRuntime v1 零行为变化。
 * 2. 强制校验 _root.savePath 必须以 "cf7_agent_" 开头；任一帧检测到非 cf7_agent_ 槽位立即自解绑。
 * 3. 提供锁定桌面/后台模式下仍确定性工作的 world_snapshot 与虚拟键位/导航输入（不修改原生 Key.isDown）。
 */
class org.flashNight.neur.Server.AgentHarnessService {

    private static var _installed:Boolean = false;
    private static var _bound:Boolean = false;
    private static var _sessionEpoch:String = "";
    private static var _boundSlot:String = "";
    private static var _json:LiteJSON = null;

    // 虚拟 8 位动作/移动掩码（对应 通信_fs_帧计时器.键盘输入控制目标）与帧有效期
    private static var _heldMask:Number = 0;
    private static var _heldMaskUntilFrame:Number = 0;
    // 虚拟键码 -> 过期帧号（>=0；0 表示常驻直到 release_all/解绑）
    private static var _virtualKeys:Object = {};

    // 目标点自动导航状态
    private static var _navActive:Boolean = false;
    private static var _navTargetX:Number = 0;
    private static var _navTargetZ:Number = 0;
    private static var _navTolerance:Number = 25;
    private static var _navRun:Boolean = false;
    private static var _navDeadlineFrame:Number = 0;
    private static var _navMask:Number = 0;
    private static var _navRequestId:String = "";

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["agentHarnessCmd"] = function(params:Object):Void {
            org.flashNight.neur.Server.AgentHarnessService.handleCommand(params);
        };
        if (_root._agentHarnessBridge == undefined) {
            _root._agentHarnessBridge = {
                sampleMask: function(hero:MovieClip, currentFrame:Number):Number {
                    return org.flashNight.neur.Server.AgentHarnessService.sampleMask(hero, currentFrame);
                },
                isKeyDown: function(keycode:Number):Boolean {
                    return org.flashNight.neur.Server.AgentHarnessService.isVirtualKeyDown(keycode);
                }
            };
        }
        syncRootFlag();
    }

    public static function onTransportDisconnected():Void {
        resetVirtualInput();
        _bound = false;
        _sessionEpoch = "";
        _boundSlot = "";
        syncRootFlag();
    }

    private static function isBoundHarnessSlot(slot:String):Boolean {
        if (slot == undefined || slot == null) return false;
        var s:String = String(slot);
        if (s === _boundSlot) return true;
        if (s.indexOf("bookrun_") == 0
                && _root._saveExt != undefined && _root._saveExt.bookRun != undefined) {
            var origin:String = String(_root._saveExt.bookRun.originSlot || "");
            return origin === _boundSlot;
        }
        return false;
    }

    public static function isActive():Boolean {
        if (!_bound) return false;
        var slot:String = (_root.savePath == undefined || _root.savePath == null) ? "" : String(_root.savePath);
        if (!isBoundHarnessSlot(slot)) {
            // 非隔离测试槽位禁止保留虚拟输入/线束状态
            resetVirtualInput();
            if (slot != "") {
                _bound = false;
                _sessionEpoch = "";
                _boundSlot = "";
                syncRootFlag();
            }
            return false;
        }
        return true;
    }

    private static function syncRootFlag():Void {
        _root._agentHarnessActive = (_bound === true);
        // Exclusive only on the named, authenticated gun-replay clone.
        // Standard play, manual acceptance, bookrun and all other clients
        // keep the existing keyboard and virtual-input merge.
        _root.__gunReplaySlot=(_bound===true && _boundSlot.indexOf("cf7_agent_guns_")==0) ? _boundSlot : "";
    }

    // Keep fixture-only code out of the boot frame. Original timer
    // methods still own admission, polling and projection of the mask.
    public static function mergeControlMask(unit:Object,raw:Number,virtualMask:Number):Number {
        if (_root.__gunReplaySlot && _root.savePath===_root.__gunReplaySlot && _root._agentHarnessActive===true) {
            if ((raw & ~virtualMask)!=0) unit.__gunIgnoredFrames=(unit.__gunIgnoredFrames|0)+1;
            unit.__gunIsolatedTicks=(unit.__gunIsolatedTicks|0)+1;
            return virtualMask;
        }
        return raw | virtualMask;
    }

    public static function ensureR1GatePointerFixture():Void {
        var cell:Object = _root.GameInput;
        if (cell == null || cell.passiveActive !== true) return;
        var saveSlot:String = String(_root.savePath || "");
        if (saveSlot.indexOf("cf7_agent_r1_gate_") !== 0) return;
        if (cell.r1PointerCounts == undefined) {
            cell.r1PointerCounts = {button:0, mc:0, npc:0, door:0, wheel:0};
        }
        if (cell.r1UiWrapped !== true && typeof _root.加载外部UI == "function") {
            var origLoadUi:Function = _root.加载外部UI;
            cell.r1OrigLoadUi = origLoadUi;
            _root.加载外部UI = function(url:String) {
                if (String(_root.savePath || "").indexOf("cf7_agent_r1_gate_") === 0 && _root.GameInput.passiveActive === true) {
                    var targetUrl:String = String(url || "");
                    if (targetUrl.indexOf("睡觉界面.swf") >= 0) {
                        if (!_root.暂停 && _root.GameInput.gateOpen === true) ++_root.GameInput.r1PointerCounts.button;
                        return;
                    }
                    if (targetUrl.indexOf("书架界面.swf") >= 0) {
                        if (!_root.暂停 && _root.GameInput.gateOpen === true) ++_root.GameInput.r1PointerCounts.mc;
                        return;
                    }
                }
                return origLoadUi.apply(this, arguments);
            };
            cell.r1UiWrapped = true;
        }
        if (cell.r1MouseListener == undefined) {
            var listener:Object = {};
            listener.onMouseWheel = function(delta:Number):Void {
                if (delta != 0 && !_root.暂停 && _root.GameInput.gateOpen === true) {
                    ++_root.GameInput.r1PointerCounts.wheel;
                }
            };
            listener.onMouseDown = function():Void {
                var c:Object = _root.GameInput;
                c.r1DoorArmed = (!_root.暂停 && c.gateOpen === true && c.r1DoorClip != null
                    && _root.鼠标代理 != undefined && _root.鼠标代理.命中目标(c.r1DoorClip, false) === true);
            };
            listener.onMouseUp = function():Void {
                var c:Object = _root.GameInput;
                if (c.r1DoorArmed === true && !_root.暂停 && c.gateOpen === true && c.r1DoorClip != null
                        && _root.鼠标代理 != undefined && _root.鼠标代理.命中目标(c.r1DoorClip, false) === true) {
                    ++c.r1PointerCounts.door;
                }
                c.r1DoorArmed = false;
            };
            Mouse.addListener(listener);
            cell.r1MouseListener = listener;
        }
        if (_root.gameworld != undefined && (cell.r1StageTargets == null || cell.r1StageTargets._parent !== _root)) {
            var holder:MovieClip = _root.createEmptyMovieClip("__r1PointerTargets", 65528);
            var npc:MovieClip = holder.createEmptyMovieClip("npc", 1);
            npc._x = 460;
            npc._y = 500;
            var npcArea:MovieClip = npc.createEmptyMovieClip("area", 1);
            npcArea.beginFill(0x000000, 0);
            npcArea.moveTo(0, 0);
            npcArea.lineTo(48, 0);
            npcArea.lineTo(48, 48);
            npcArea.lineTo(0, 48);
            npcArea.endFill();
            npcArea.useHandCursor = false;
            npcArea.onRelease = function():Void {
                if (!_root.暂停 && _root.GameInput.gateOpen === true) ++_root.GameInput.r1PointerCounts.npc;
            };
            var door:MovieClip = holder.createEmptyMovieClip("door", 2);
            door._x = 540;
            door._y = 500;
            door.beginFill(0x000000, 0);
            door.moveTo(0, 0);
            door.lineTo(48, 0);
            door.lineTo(48, 48);
            door.lineTo(0, 48);
            door.endFill();
            cell.r1StageTargets = holder;
            cell.r1NpcClip = npc;
            cell.r1DoorClip = door;
        }
    }

    public static function resetVirtualInput():Void {
        _heldMask = 0;
        _heldMaskUntilFrame = 0;
        _virtualKeys = {};
        _navActive = false;
        _navMask = 0;
        _navDeadlineFrame = 0;
        _navRequestId = "";
    }

    private static function currentFrame():Number {
        var f:Number = (_root.帧计时器 != undefined) ? Number(_root.帧计时器.当前帧数) : 0;
        return isNaN(f) ? 0 : f;
    }

    public static function isVirtualKeyDown(keycode:Number):Boolean {
        if (!_bound || _root.GameInput.passiveActive === true) return false;
        if (keycode == undefined || isNaN(keycode)) return false;
        if (!isActive()) return false;
        var exp = _virtualKeys[String(keycode)];
        if (exp == undefined) return false;
        var expFrame:Number = Number(exp);
        if (expFrame > 0 && currentFrame() > expFrame) {
            delete _virtualKeys[String(keycode)];
            return false;
        }
        return true;
    }

    public static function sampleMask(hero:MovieClip, frameNo:Number):Number {
        if (_root.GameInput.passiveActive === true || !isActive()) return 0;
        var now:Number = (frameNo == undefined || isNaN(frameNo)) ? currentFrame() : frameNo;
        if (_heldMask != 0 && _heldMaskUntilFrame > 0 && now > _heldMaskUntilFrame) {
            _heldMask = 0;
            _heldMaskUntilFrame = 0;
        }
        if (_navActive) {
            updateNavigation(hero, now);
        } else {
            _navMask = 0;
        }
        return (_heldMask | _navMask);
    }

    private static function updateNavigation(hero:MovieClip, now:Number):Void {
        if (hero == undefined || hero == null) {
            _navActive = false;
            _navMask = 0;
            emitEvent("nav_failed", { reason: "hero_missing", requestId: _navRequestId });
            return;
        }
        if (_navDeadlineFrame > 0 && now > _navDeadlineFrame) {
            _navActive = false;
            _navMask = 0;
            emitEvent("nav_timeout", {
                requestId: _navRequestId,
                x: Math.round(Number(hero._x)),
                z: Math.round(isNaN(Number(hero.Z轴坐标)) ? Number(hero._y) : Number(hero.Z轴坐标))
            });
            return;
        }
        var hx:Number = Number(hero._x);
        var hz:Number = isNaN(Number(hero.Z轴坐标)) ? Number(hero._y) : Number(hero.Z轴坐标);
        var dx:Number = _navTargetX - hx;
        var dz:Number = _navTargetZ - hz;
        var tol:Number = _navTolerance > 2 ? _navTolerance : 2;
        if (Math.abs(dx) <= tol && Math.abs(dz) <= tol) {
            _navActive = false;
            _navMask = 0;
            emitEvent("nav_completed", {
                requestId: _navRequestId,
                x: Math.round(hx),
                z: Math.round(hz)
            });
            return;
        }
        var m:Number = 0;
        if (dx < -tol) m = m | 1;
        else if (dx > tol) m = m | 2;
        if (dz < -tol) m = m | 4;
        else if (dz > tol) m = m | 8;
        if (_navRun) m = m | 128;
        _navMask = m;
    }

    public static function handleCommand(params:Object):Void {
        var reqId:String = (params != undefined && params.requestId != undefined) ? String(params.requestId) : "";
        var sub:String = (params != undefined && params.sub != undefined) ? String(params.sub) : "";
        if (sub == "") {
            sendResponse(reqId, sub, false, "missing_subcommand", null);
            return;
        }
        if (sub == "bind") {
            handleBind(reqId, params);
            return;
        }
        if (sub == "unbind") {
            onTransportDisconnected();
            sendResponse(reqId, sub, true, "", { bound: false });
            return;
        }
        var slot:String = (_root.savePath == undefined || _root.savePath == null) ? "" : String(_root.savePath);
        if (!_bound || !isBoundHarnessSlot(slot)) {
            sendResponse(reqId, sub, false, "harness_not_bound_or_unsafe_slot", { slot: slot, bound: _bound });
            return;
        }
        if (sub == "world_snapshot") {
            if (params.pauseOnly === true) {
                // This route neither enumerates actors nor calls the player information barrier.
                sendResponse(reqId, sub, true, "", _root.server.pauseDiagnostics("snapshot","requested",true,_root.暂停 === true));
            } else sendResponse(reqId, sub, true, "", buildWorldSnapshot(params));
            return;
        }
        if (sub == "world_act") {
            handleWorldAct(reqId, params);
            return;
        }
        if (sub == "flush_save") {
            var sm:org.flashNight.neur.Server.SaveManager = org.flashNight.neur.Server.SaveManager.getInstance();
            var result:String = sm.checkpoint("manual_save", {kind:"manual", context:{
                requestId:reqId, slot:slot, epoch:_sessionEpoch}, done:saveComplete});
            if (result != "pending") sendResponse(reqId,sub,false,result,sm.saveStatus());
            return;
        }
        sendResponse(reqId, sub, false, "unknown_subcommand", null);
    }

    private static function saveComplete(status:String, proof:Object, context:Object):Void {
        if (!_bound || context.epoch !== _sessionEpoch || context.slot !== _root.savePath
                || !isBoundHarnessSlot(context.slot)) return;
        var current:Object = org.flashNight.neur.Server.SaveManager.getInstance().saveStatus();
        current.commitId = proof.commitId;
        current.digest = proof.digest;
        current.receiptRev = proof.rev;
        current.covered = proof.covered;
        current.status = status;
        sendResponse(context.requestId, "flush_save", status == "confirmed",
            status == "confirmed" ? "" : "save_not_committed", current);
    }

    private static function handleBind(reqId:String, params:Object):Void {
        var reqSlot:String = (params.slot != undefined) ? String(params.slot) : "";
        var epoch:String = (params.sessionEpoch != undefined) ? String(params.sessionEpoch) : "";
        var currentSlot:String = (_root.savePath == undefined || _root.savePath == null) ? "" : String(_root.savePath);
        if (reqSlot.length <= 10 || reqSlot.indexOf("cf7_agent_") != 0 || epoch == "") {
            sendResponse(reqId, "bind", false, "invalid_harness_slot_or_epoch", null);
            return;
        }
        if (currentSlot != "" && currentSlot !== reqSlot) {
            sendResponse(reqId, "bind", false, "active_slot_does_not_match_bind", { savePath: currentSlot });
            return;
        }
        install();
        resetVirtualInput();
        _bound = true;
        _boundSlot = reqSlot;
        _sessionEpoch = epoch;
        syncRootFlag();
        sendResponse(reqId, "bind", true, "", {
            bound: true,
            slot: (currentSlot != "" ? currentSlot : reqSlot),
            sessionEpoch: _sessionEpoch
        });
    }

    public static function buildWorldSnapshot(params:Object):Object {
        var gw:MovieClip = _root.gameworld;
        var hero:MovieClip = TargetCacheManager.findHero();
        var sceneObj:Object = (_root.agent != undefined && typeof _root.agent.投影场景段 == "function")
            ? _root.agent.投影场景段()
            : {
                stageFlag: (_root.关卡标志 == undefined) ? "" : String(_root.关卡标志),
                stageName: (_root.当前关卡名 == undefined) ? "" : String(_root.当前关卡名),
                entrance: (_root.场景进入位置名 == undefined) ? "" : String(_root.场景进入位置名),
                inCombat: (_root.当前为战斗地图 === true)
            };
        var stageManager:Object = org.flashNight.arki.scene.StageManager.instance;
        sceneObj.bookMapId = (stageManager != null && typeof stageManager.currentBookMapId == "function")
            ? String(stageManager.currentBookMapId()) : "";

        var heroObj:Object = { present: false };
        var hx:Number = 0;
        var hz:Number = 0;
        if (hero != undefined && hero != null) {
            hx = isNaN(Number(hero._x)) ? 0 : Number(hero._x);
            hz = isNaN(Number(hero.Z轴坐标)) ? (isNaN(Number(hero._y)) ? 0 : Number(hero._y)) : Number(hero.Z轴坐标);
            heroObj = {
                present: true,
                id: String(hero._name),
                displayName: (_root.角色名 == undefined) ? "" : String(_root.角色名),
                x: Math.round(hx),
                y: Math.round(Number(hero._y)),
                z: Math.round(hz),
                direction: (hero.方向 == undefined) ? "" : String(hero.方向),
                visible: hero._visible !== false,
                directionLocked: hero.锁定方向 === true,
                cardinalLightShots: isNaN(Number(hero.回归枢机之光发射数)) ? 0 : Math.round(Number(hero.回归枢机之光发射数)),
                state: (hero.状态 == undefined) ? "" : String(hero.状态),
                attackMode: (hero.攻击模式 == undefined) ? "" : String(hero.攻击模式),
                hp: isNaN(Number(hero.hp)) ? 0 : Math.round(Number(hero.hp)),
                maxHp: isNaN(Number(hero.hp满血值)) ? 0 : Math.round(Number(hero.hp满血值)),
                mp: isNaN(Number(hero.mp)) ? 0 : Math.round(Number(hero.mp)),
                maxMp: isNaN(Number(hero.mp满血值)) ? 0 : Math.round(Number(hero.mp满血值)),
                reloading: (hero.man != undefined && hero.man.换弹标签 === true),
                virtualMask: _heldMask | _navMask,
                navActive: _navActive,
                combatResources: projectCombatResources(hero)
            };
            // 仅读取已绑定会话里的角色探针。游戏路由不依赖自动化桥。
            if (_bound && isBoundHarnessSlot(_root.savePath) && hero === gw[_root.控制目标]) {
                // 仅观察已绑定测试档。标量副本不能反向驱动动作，也不携带 clip、回调或代次令牌。
                var pace:Object = hero.man.__attackTempo;
                var cooldowns:Array = [];
                org.flashNight.arki.unit.Action.Skill.ManualCooldownService.writeHudSnapshot(
                    ["quick:1", "weapon:shared", "drug:0", "drug:1", "drug:2", "drug:3", "drug:switch"], cooldowns);
                heroObj.combatLoad = {
                    weight:Number(hero.重量), progress:org.flashNight.arki.unit.CombatLoad.sample(hero),
                    reloadFactor:Number(hero.man.__reloadIdentity.loadFactor) || 1,
                    burden:Number(hero.man.reloadBurden) || 0, timers:cooldowns,
                    mode:pace == null ? "" : String(pace.key),
                    cost:Number(pace.cost) || 0, steps:Number(pace.steps) || 0, holds:Number(pace.holds) || 0,
                    source:Number(hero.man._currentframe) || 0,
                    stage:Number(hero.man.__huofengAction.stage) || 0
                };
                // 最多四发，仅复制独立的标量记录；同一发后续穿刺不改已返回的快照。
                var history:Array=hero.__scopeShotHistory;
                // 连射测量窗口内不重复序列化四发历史，松开主攻后再取样。
                if (history!=null && (_heldMask & 16)==0) {
                    var shots:Array=[];
                    for (var shotIndex:Number=0; shotIndex<history.length; shotIndex++) {
                        var source:Object=history[shotIndex], row:Object={};
                        for (var field:String in source) {
                            var value=source[field];
                            if (typeof value=="boolean" || typeof value=="string"
                                    || (typeof value=="number" && isFinite(value))) row[field]=value;
                        }
                        shots.push(row);
                    }
                    heroObj.scopeShots=shots;
                }
                // Read-only snapshots of the currently bound visual components.
                // No MovieClip escapes the harness and no driver is advanced.
                heroObj.magazineDrops=org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop.inspect(gw);
                org.flashNight.arki.unit.Action.Shoot.GunPartRig.inspect(hero,heroObj);
                var pose:Object = hero.man.__gunPoseProbe;
                var aim:Object = hero.__tacticalAimSession;
                heroObj.gunPose = {
                    mode: String(hero.man.__persistentGunMode || ""), ready: pose.ready === true,
                    fault: String(hero.__gunRigFault || ""),
                    retired: hero.__gunRigUnavailable === true, attaches: Number(hero.__persistentGunAttachCount) || 0,
                    reload: hero.man.换弹标签 ? true : false, reloadSamples: Number(pose.reloadSamples) || 0,
                    frame: Number(hero.man._currentframe) || 0, reloadPosition: Number(pose.reloadPosition) || 0,
                    mainSpent: Number(hero[hero.攻击模式=="双枪" ? "手枪" : hero.攻击模式].value.shot) || 0,
                    offSpent: Number(hero.手枪2.value.shot) || 0,
                    advances: Number(pose.advances) || 0, commits: Number(pose.commits) || 0,
                    rejected: Number(pose.rejected) || 0, mouse: hero.__tacticalMouseAim === true,
                    reason: String(aim.lastReason || ""), projections: Number(aim.projectionCount) || 0,
                    left: aim.trigger === true, right: aim.secondary === true,
                    commitsMain: Number(pose.commitsMain) || 0, commitsSub: Number(pose.commitsSub) || 0,
                    rightAngle: Number(hero.man.__gunAimBasis.second.appliedAngle) || 0,
                    scope: aim.scope != null, angle: Number(hero.man.__gunAimBasis.appliedAngle) || 0
                };
            }
        }

        var units:Array = [];
        var pickups:Array = [];
        var doors:Array = [];
        if (gw != undefined && gw != null) {
            for (var k:String in gw) {
                var child = gw[k];
                if (typeof child != "movieclip") continue;
                if (hero != null && child === hero) continue;
                // Interceptable bullets are direct world children. Reuse this snapshot
                // walk and the existing eight-projectile limit, without an extra scan.
                if (hero != null && child.unitBulletConfig != undefined && child._parent === gw
                        && child.发射者名 === hero._name && heroObj.combatResources.projectiles.length < 8) {
                    heroObj.combatResources.projectiles.push(projectProjectile(child));
                }
                var cx:Number = Number(child._x);
                var cy:Number = Number(child._y);
                if (isNaN(cx) || isNaN(cy)) continue;
                var cz:Number = isNaN(Number(child.Z轴坐标)) ? cy : Number(child.Z轴坐标);
                var dist:Number = Math.round(Math.abs(cx - hx) + Math.abs(cz - hz));

                if (child.hp != undefined && !isNaN(Number(child.hp)) && Number(child.hp满血值) > 0) {
                    var faction:String = (child.是否为敌人 === true) ? "enemy" : ((child.是否为敌人 === false) ? "ally" : "neutral");
                    var uName:String = (child.名字 != undefined) ? String(child.名字) : ((child.兵种 != undefined) ? String(child.兵种) : String(child._name));
                    units.push({
                        id: String(child._name),
                        name: uName,
                        faction: faction,
                        level: isNaN(Number(child.等级)) ? 0 : Math.round(Number(child.等级)),
                        hp: Math.round(Number(child.hp)),
                        maxHp: Math.round(Number(child.hp满血值)),
                        x: Math.round(cx),
                        y: Math.round(cy),
                        z: Math.round(cz),
                        dist: dist,
                        state: (child.状态 == undefined) ? "" : String(child.状态),
                        direction: (child.方向 == undefined) ? "" : String(child.方向),
                        interactive: (typeof child.互动 == "function" || child.NPC对话已绑定 === true || child.enableInteractionKey === true)
                    });
                    // 复用现有快照遍历，只向已绑定的测试槽投影标量，绝不序列化 AI / 门 / 路径引用。
                    // 只读：在已绑定测试槽中分开验证关卡来源、决策状态与实际动画。
                    if (_bound && child.使用人形怪AI === true && isBoundHarnessSlot(String(_root.savePath))) {
                        var brain:Object = child.unitAI.stateMachine;
                        units[units.length - 1].humanoid = {
                            id:child.单位编号 | 0, stageKey:String(child._stageHumanoidKey),
                            ai:String(child.unitAI.type), decision:String(brain.getActiveStateName()),
                            weapon:String(child.攻击模式), target:String(child.攻击目标),
                            skillCount:child.已学技能表.length | 0, skill:String(child.技能名),
                            animation:child.man._currentframe | 0,
                            bodyFrame:child._currentframe | 0,
                            shooting:child.射击中 == true || child.长枪射击ing == true,
                            gunSpent:child.长枪.value.shot | 0,
                            packs:child.血包数量 | 0, packPercent:child.血包恢复比例 | 0,
                            packInterval:child.血包使用间隔 | 0, packFrame:child.上次使用血包时间 | 0,
                            legacyCapacity:child.长枪属性数组[14][0] | 0,
                            legacyAmmoKey:!isNaN(child.长枪射击次数[child.长枪]),
                            primary:child.动作A === true, secondary:child.动作B === true
                        };
                        // 仅绑定的隔离档按需开启。短队列覆盖相邻快照之间的决策，序号可检测丢样。
                        if (brain.getActiveStateName() == "StoryAttack") {
                            if (child.__storyHealProbe == null) child.__storyHealProbe = {total:0, recent:[]};
                            units[units.length - 1].humanoid.healChecks = child.__storyHealProbe.recent;
                        }
                    }
                    if (_bound && child.unitAI.type == "Mecenary" && isBoundHarnessSlot(String(_root.savePath))) {
                        units[units.length - 1].navigation = mercNavigationSnapshot(child);
                    }
                } else if (child.物品名 != undefined || child.掉落物 == true) {
                    if (pickups.length < 25) {
                        pickups.push({
                            id: String(child._name),
                            itemName: (child.物品名 == undefined) ? String(child._name) : String(child.物品名),
                            x: Math.round(cx),
                            y: Math.round(cy),
                            dist: dist
                        });
                    }
                } else if (child.目标场景 != undefined || child.切换场景 != undefined || String(child._name).indexOf("门") >= 0) {
                    if (doors.length < 20) {
                        doors.push({
                            id: String(child._name),
                            target: (child.目标场景 != undefined) ? String(child.目标场景) : "",
                            x: Math.round(cx),
                            y: Math.round(cy),
                            width: Math.round(Number(child._width)),
                            height: Math.round(Number(child._height)),
                            direction: (gw.门朝向 == undefined) ? "" : String(gw.门朝向),
                            dist: dist
                        });
                    }
                }
            }
        }
        units.sort(function(a:Object, b:Object):Number {
            return Number(a.dist) - Number(b.dist);
        });
        if (units.length > 40) units.length = 40;

        var interactions:Array = [];
        var sim:SceneInteractionManager = SceneInteractionManager.instance;
        if (sim != null && sim.interactionInfoList instanceof Array) {
            var ilist:Array = sim.interactionInfoList;
            for (var ii:Number = 0; ii < ilist.length && interactions.length < 25; ii++) {
                var info:Object = ilist[ii];
                if (info == null || info.mc == null) continue;
                if (info.mc.enableInteractionKey !== true) continue;
                interactions.push({
                    id: String(info.mc._name),
                    x: Math.round(Number(info.x)),
                    y: Math.round(Number(info.y)),
                    isCurrent: (sim.currentMC === info.mc)
                });
            }
        }

        var dlgActive:Boolean = false;
        var dlgSnap:Object = null;
        try {
            dlgActive = NativeDialogueService.hasActiveSession() === true;
            if (dlgActive) dlgSnap = NativeDialogueService.getSessionSnapshot();
        } catch (dlgErr) {}

        var snap:Object = {
            slot: (_root.savePath == undefined) ? "" : String(_root.savePath),
            frame: currentFrame(),
            paused: (_root.暂停 === true),
            scene: sceneObj,
            saveStatus: org.flashNight.neur.Server.SaveManager.getInstance().saveStatus(),
            worldPresent: (gw != undefined && gw != null),
            bounds: {
                xmin: Number(_root.Xmin),
                xmax: Number(_root.Xmax),
                ymin: Number(_root.Ymin),
                ymax: Number(_root.Ymax)
            },
            money: isNaN(Number(_root.金钱)) ? 0 : Number(_root.金钱),
            kpoint: isNaN(Number(_root.虚拟币)) ? 0 : Number(_root.虚拟币),
            hero: heroObj,
            units: units,
            pickups: pickups,
            doors: doors,
            interactions: interactions,
            dialogue: { active: dlgActive, snapshot: dlgSnap }
        };

        if (_bound && gw != null && isBoundHarnessSlot(snap.slot)) {
            var nav:Object = gw.__navigationService;
            var counts:Object = gw.__mercExitCounts;
            if (nav != null || counts != null) {
                snap.navigation = {frame:_root.server.gameFrame, completed:nav.completed | 0,
                    gridBuilds:nav.gridBuilds | 0, peakQueue:nav.peakQueue | 0, wait:nav.maxWaitFrames | 0,
                    arrived:counts.arrived | 0, timeout:counts.timeout | 0, standSync:counts.standSync | 0};
            }
        }

        // 只在隔离测试槽被绑定时投影普通数值。禁止把 MC、来源或票据交给序列化器。
        // 仅响应已绑定的验收槽快照。只读战斗计数，绝不导出机密阵容或逐帧扫描场景。
        if (_bound && gw != null && isBoundHarnessSlot(snap.slot) && snap.slot.indexOf("cf7_agent_cfn520_") == 0) {
            var rosterState:Object = _root.角斗场roster状态;
            if (rosterState != undefined && rosterState.阵容 instanceof Array
                    && typeof _root.角斗场roster当前活体数 == "function") {
                snap.arena = {
                    total:rosterState.阵容.length,
                    spawned:rosterState.已生成数,
                    pending:rosterState.阵容.length - rosterState.待刷索引,
                    alive:_root.角斗场roster当前活体数(),
                    blocked:rosterState.生成受阻 === true,
                    victoryFrozen:org.flashNight.arki.scene.WaveSpawner.instance.finishRequirement === _root.角斗场roster判胜冻结值
                };
            }
        }
        var ledger:Object = gw.__waveSpawnLedger;
        if (_bound && ledger != null && ledger.open === true && ledger.observe === true
                && ledger.identity === gw.__stageReturnWorldIdentity) {
            var sp:Object = org.flashNight.arki.scene.WaveSpawner.instance;
            var stageManager:Object = org.flashNight.arki.scene.StageManager.instance;
            if (sp.gameworld === gw && sp.isActive === true && stageManager.gameworld === gw) {
                var wheel:Object = org.flashNight.arki.scene.WaveSpawnWheel.instance.getTimeWheelStatus();
                snap.wave = {subStage:stageManager.currentStage, index:sp.currentWave, total:sp.totalWave,
                    pending:sp.hasPendingWave(), finished:sp.isFinished, tick:sp.tickCount,
                    seconds:sp.countDownTime, fastFrame:wheel.fastFrame, pointer:wheel.currentPointer,
                    retry:wheel.retryCount, active:ledger.allies, peak:ledger.peakAllies,
                    peakWithActors:ledger.peakTotalAllies, admitted:ledger.admittedAllies,
                    actors:ledger.admittedActors, rejected:ledger.rejected, committed:ledger.committed,
                    released:ledger.released, flashMs:getTimer()};
            }
        }
        if (params != undefined && params.includePlayer === true && _root.agent != undefined && typeof _root.agent.构建存档投影 == "function") {
            snap.player = _root.agent.构建存档投影(snap.slot);
        }
        if (params.includePlayer === true && isActive() && heroObj.present === true) {
            // 仅绑定的隔离槽按需读取。UID 不持有旧体引用，避免把 MC/装备实例或存档暴露给序列化器。
            var ids:Object = org.flashNight.naki.DataStructures.Dictionary;
            var effects:Object = {};
            var manager:Object = hero.buffManager;
            if (typeof manager.getBuffById == "function") {
                var labels:Array = ["兴奋剂","铁布衫","霸体减伤_霸体","霸体减伤_觉醒霸体","狮子之力"];
                for (var j:Number=0;j<labels.length;j++) {
                    var effect:Object = manager.getBuffById(labels[j]);
                    if (effect != null) effects[labels[j]] = effect.getId();
                }
                effects.libra = manager.hasBuffWithIdPrefix("天秤转换_");
            }
            snap.growth = {level:Number(_root.等级),actorLevel:Number(hero.等级),xp:Number(_root.经验值),
                sp:Number(_root.技能点数),worth:Number(_root.身价),start:Number(_root.上次升级需要经验值),
                end:Number(_root.升级需要经验值),policy:String(_root.levelUpPolicy),
                deferred:org.flashNight.arki.unit.PlayerGrowthRules.isDeferred(),
                actor:ids.getStaticUID(hero),world:ids.getStaticUID(gw),
                body:hero.__playerStatBody == null ? null : ids.getStaticUID(hero.__playerStatBody),
                manager:manager == null ? null : ids.getStaticUID(manager),
                dispatcher:hero.dispatcher == null ? null : ids.getStaticUID(hero.dispatcher),
                effects:effects,blade:String(hero.刀),defense:Number(hero.防御力),
                speed:Number(hero.行走X速度),power:Number(hero.伤害加成)};
        }
        return snap;
    }

    private static function handleWorldAct(reqId:String, params:Object):Void {
        var act:String = (params.act != undefined) ? String(params.act) : "";
        var hero:MovieClip = TargetCacheManager.findHero();
        var now:Number = currentFrame();

        if (act == "release_all") {
            resetVirtualInput();
            sendResponse(reqId, "world_act", true, "", { act: act, frame: now });
            return;
        }
        if (act == "hold_mask" || act == "tap_mask") {
            var m:Number = Number(params.mask);
            if (isNaN(m) || m < 0) {
                sendResponse(reqId, "world_act", false, "invalid_mask", null);
                return;
            }
            var frames:Number = normalizeDuration(params.durationFrames, act == "tap_mask" ? 3 : 30);
            _heldMask = m & 255;
            _heldMaskUntilFrame = (frames > 0) ? (now + frames) : 0;
            sendResponse(reqId, "world_act", true, "", { act: act, mask: _heldMask, untilFrame: _heldMaskUntilFrame });
            return;
        }
        if (act == "hold_keys" || act == "tap_key" || act == "tap_keys") {
            var keys:Array = [];
            if (params.keys instanceof Array) {
                keys = params.keys;
            } else if (params.key != undefined) {
                keys = [params.key];
            }
            var dur:Number = normalizeDuration(params.durationFrames, act == "hold_keys" ? 30 : 3);
            var exp:Number = (dur > 0) ? (now + dur) : 0;
            var maskAcc:Number = 0;
            var keyCodesApplied:Array = [];
            for (var i:Number = 0; i < keys.length; i++) {
                var kStr:String = String(keys[i]);
                if (kStr == "reload" || kStr == "换弹") {
                    if (hero != null) {
                        UnitActionIntentService.submit(
                            hero,
                            UnitActionIntentService.CHANNEL_COMBAT,
                            UnitActionIntentService.KIND_PRIMARY_RELOAD,
                            now,
                            2,
                            null,
                            1
                        );
                    }
                    continue;
                }
                var bit:Number = maskBitForKeyName(kStr);
                if (bit > 0) maskAcc = maskAcc | bit;
                var code:Number = keyCodeForName(kStr, hero);
                if (!isNaN(code) && code > 0) {
                    _virtualKeys[String(code)] = exp;
                    keyCodesApplied.push(code);
                }
            }
            if (maskAcc > 0) {
                _heldMask = (_heldMask | maskAcc) & 255;
                _heldMaskUntilFrame = exp;
            }
            sendResponse(reqId, "world_act", true, "", {
                act: act,
                mask: _heldMask,
                keyCodes: keyCodesApplied,
                untilFrame: exp
            });
            return;
        }
        if (act == "move_to") {
            var tx:Number = Number(params.x);
            var tz:Number = Number(params.z);
            if (isNaN(tx) || isNaN(tz)) {
                sendResponse(reqId, "world_act", false, "invalid_target_coords", null);
                return;
            }
            if (hero == undefined || hero == null) {
                sendResponse(reqId, "world_act", false, "hero_missing", null);
                return;
            }
            var maxFrames:Number = normalizeDuration(params.maxFrames, 180);
            var tol:Number = (params.tolerance != undefined && !isNaN(Number(params.tolerance))) ? Number(params.tolerance) : 25;
            _navTargetX = tx;
            _navTargetZ = tz;
            _navTolerance = tol;
            _navRun = (params.run === true);
            _navDeadlineFrame = now + maxFrames;
            _navRequestId = reqId;
            _navActive = true;
            sendResponse(reqId, "world_act", true, "", {
                act: act,
                navActive: true,
                targetX: tx,
                targetZ: tz,
                deadlineFrame: _navDeadlineFrame
            });
            return;
        }
        // Fixed scene previews for the bound agent slot. No user path, scene
        // progression, rewards, arbitrary commands or special input policy.
        if (act == "preview_cutscene") {
            var sample:String = String(params.target);
            var samplePath:String = null;
            if (org.flashNight.arki.scene.CutsceneService.isMotionMovie(sample)) {
                samplePath = "flashswf/movies/" + sample + ".swf";
            }
            if (sample == "general") samplePath = "flashswf/movies/movie_gk_21_5.swf";
            if (sample == "rock") samplePath = "flashswf/movies/movie_gk_15_5.swf";
            if (sample == "glitch" || sample == "glitch_live") samplePath = "flashswf/movies/故障转场.swf";
            if (samplePath == null || params.expectedSlot !== _boundSlot || _root.savePath !== _boundSlot
                    || hero == null || _root._webPanelPauseLease != undefined) {
                sendResponse(reqId, "world_act", false, "preview_rejected", null);
                return;
            }
            _root.最上层加载外部动画(samplePath, sample != "glitch_live");
            sendResponse(reqId, "world_act", true, "", { act:act, sample:sample, frame:now });
            return;
        }
        if (act == "retained_cache") {
            var cacheOrigin:String = _boundSlot;
            var cacheRun:Object = _root._saveExt.bookRun;
            if (!isActive() || cacheOrigin.indexOf("cf7_agent_") !== 0 || params.expectedSlot !== cacheOrigin
                    || params.currentSlot !== _root.savePath || (_root.savePath !== cacheOrigin &&
                        (cacheRun == null || cacheRun.originSlot !== cacheOrigin || cacheRun.slot !== _root.savePath
                        || cacheRun.bookId !== "cf6-sting" || cacheRun.outcome !== "active"))
                    || (params.enabled !== undefined && (typeof params.enabled !== "boolean"
                        || !org.flashNight.arki.scene.StaticForegroundCache.setForProbe(params.enabled, cacheOrigin)))) {
                sendResponse(reqId, "world_act", false, "foreground_probe_rejected", null);
                return;
            }
            var cacheWorld:MovieClip = _root.gameworld;
            var cacheSession:Object = cacheWorld.__cf6Mechanism;
            var cacheReport:Object = org.flashNight.arki.scene.StaticForegroundCache.status();
            cacheReport.frame = now;
            cacheReport.ms = getTimer();
            cacheReport.scene = cacheWorld.场景名;
            cacheReport.map = cacheSession.mapId;
            cacheReport.clips = [];
            if (cacheSession.layers instanceof Array && cacheSession.layers.length <= 256) {
                for (var ci:Number = 0; ci < cacheSession.layers.length; ci++) {
                    var layer:Object = cacheSession.layers[ci];
                    if (layer.spec.role === "foreground") cacheReport.clips.push(
                        org.flashNight.arki.scene.StaticForegroundCache.inspectClip(layer.holder.art));
                }
            } else if (params.instances instanceof Array && params.instances.length <= 16) {
                // Read only direct authored children. Never use a caller-supplied path or change eligibility.
                for (var bi:Number = 0; bi < params.instances.length; bi++) {
                    var itemName:String = params.instances[bi];
                    if (typeof itemName !== "string" || itemName.length > 96 || itemName.charAt(0) === "_") continue;
                    var itemClip:MovieClip = cacheWorld[itemName];
                    if (typeof itemClip === "movieclip" && itemClip._parent === cacheWorld && itemClip._name === itemName)
                        cacheReport.clips.push(org.flashNight.arki.scene.StaticForegroundCache.inspectClip(itemClip));
                }
            }
            sendResponse(reqId, "world_act", true, "", cacheReport);
            return;
        }
        if (act == "configure_book_debug") {
            var debugSeed:Number = Number(params.seed);
            var startMap:Number = Number(params.startMap);
            if (params.bookId !== "cf6-sting" || params.routeId !== "type61"
                    || isNaN(debugSeed) || debugSeed < 1 || debugSeed >= 2147483647 || Math.floor(debugSeed) != debugSeed
                    || startMap != 13 || typeof _root.书中调试 != "function") {
                sendResponse(reqId, "world_act", false, "book_debug_rejected", null);
                return;
            }
            var configured:Boolean = _root.书中调试(debugSeed, startMap, "cf6-sting", "type61") === true;
            sendResponse(reqId, "world_act", configured, configured ? "" : "book_debug_rejected", {
                act: act, seed: debugSeed, startMap: startMap, bookId: "cf6-sting", routeId: "type61"
            });
            return;
        }
        if (act == "assist_debug_clear") {
            var run:Object = (_root._saveExt != undefined) ? _root._saveExt.bookRun : null;
            var manager:Object = org.flashNight.arki.scene.StageManager.instance;
            if (run == null || run.debug !== true || run.outcome != "active"
                    || String(run.originSlot) !== _boundSlot || String(run.slot) !== String(_root.savePath)
                    || manager == null || typeof manager.debugClearStage != "function") {
                sendResponse(reqId, "world_act", false, "debug_clear_rejected", null);
                return;
            }
            manager.debugClearStage();
            sendResponse(reqId, "world_act", true, "", {
                act: act, bookMapId: manager.currentBookMapId(), cleared: manager.isCleared === true
            });
            return;
        }
        if (act == "pickup") {
            if (hero == undefined || hero == null || typeof hero.拾取 != "function") {
                sendResponse(reqId, "world_act", false, "pickup_unavailable", null);
                return;
            }
            hero.拾取();
            sendResponse(reqId, "world_act", true, "", { act: act, frame: now });
            return;
        }
        if (act == "interact") {
            var sim:SceneInteractionManager = SceneInteractionManager.instance;
            if (sim != null && sim.currentMC != null) {
                sim.interact();
                sendResponse(reqId, "world_act", true, "", { act: act, via: "scene_interaction" });
                return;
            }
            var ikCode:Number = keyCodeForName("互动键", hero);
            if (!isNaN(ikCode) && ikCode > 0) {
                _virtualKeys[String(ikCode)] = now + 3;
            }
            sendResponse(reqId, "world_act", true, "", { act: act, via: "virtual_key", keyCode: ikCode });
            return;
        }
        if (act == "open_panel") {
            openPanelFromHarness(reqId, params);
            return;
        }
        sendResponse(reqId, "world_act", false, "unknown_world_act", { act: act });
    }

    private static function openPanelFromHarness(reqId:String, params:Object):Void {
        var panel:String = (params.panel != undefined) ? String(params.panel) : "";
        var cmds:Object = _root.gameCommands;
        if (panel == "" || cmds == undefined) {
            sendResponse(reqId, "world_act", false, "panel_or_commands_unavailable", { panel: panel });
            return;
        }
        var ok:Boolean = false;
        if (panel == "workbench") {
            if (typeof cmds["openInventoryWorkbench"] == "function") {
                ok = cmds["openInventoryWorkbench"]({
                    profile: String(params.profile || "battlebox"),
                    view: String(params.view || "inventory"),
                    source: "agent_control"
                }) !== false;
            }
        } else if (panel == "arena") {
            if (typeof cmds["openArenaForAgent"] == "function") {
                ok = cmds["openArenaForAgent"]({}) === true;
            }
        } else if (panel == "gym") {
            if (typeof cmds["openGymForAgent"] == "function") {
                ok = cmds["openGymForAgent"]() === true;
            }
        } else if (panel == "bookshelf") {
            if (typeof cmds["openBookshelfForAgent"] == "function") {
                ok = cmds["openBookshelfForAgent"]() === true;
            }
        } else if (panel == "npc-dungeon") {
            // A background harness has no pointer for the native NPC menu. Resolve
            // its task from the live NPC just as NativeMenuBridge does. This only
            // opens the panel. Admission, payment and stage start stay in Tasks.
            var targetName:String = String(params.target || "");
            var world:Object = _root.gameworld;
            if (isActive() && _boundSlot.indexOf("cf7_agent_") == 0 && _root.savePath === _boundSlot
                    && params.expectedSlot === _boundSlot && _root.当前为战斗地图 !== true
                    && _root.暂停 !== true && targetName != "" && world != null
                    && typeof cmds["openWebDungeon"] == "function") {
                var npc:MovieClip = world[targetName];
                if (typeof npc == "movieclip" && npc._parent === world && npc._name === targetName
                        && npc._visible === true && npc.NPC初始化完毕 === true
                        && npc.NPC任务_任务_关卡路径 && params.expectedStage === npc.NPC任务_任务_关卡路径) {
                    var taskData:Object = _root.getTaskData(npc.NPC任务_任务_关卡路径);
                    if (taskData.id != null) ok = cmds["openWebDungeon"]({taskId:taskData.id}) === true;
                }
            }
        } else if (panel == "npcshop") {
            if (typeof cmds["openNpcShop"] == "function") {
                if (params.shopId != undefined && String(params.shopId) != "") {
                    ok = cmds["openNpcShop"]({ shopId: String(params.shopId), source: "world_npc" }) === true;
                } else if (_root.shops != undefined) {
                    for (var sid:String in _root.shops) {
                        if (cmds["openNpcShop"]({ shopId: sid, source: "world_npc" }) === true) {
                            ok = true;
                            break;
                        }
                    }
                }
            }
        } else if (panel == "crafting") {
            if (typeof cmds["openCraftingWorkbench"] == "function") {
                ok = cmds["openCraftingWorkbench"]({
                    category: String(params.category || "武器合成"),
                    source: "crafting_entry"
                }) === true;
            }
        } else if (panel == "stage-select") {
            if (typeof cmds["openWebStageSelect"] == "function") {
                ok = cmds["openWebStageSelect"]({
                    source: "agent_harness",
                    frameLabel: String(params.frameLabel || _root.关卡地图帧值 || "基地门口"),
                    returnFrameLabel: String(params.returnFrameLabel || _root.关卡地图帧值 || "基地门口")
                }) === true;
            }
        } else if (panel == "hairdresser") {
            if (typeof cmds["openHairdresser"] == "function") ok = cmds["openHairdresser"]() === true;
        } else if (panel == "modifier") {
            if (typeof cmds["openModifier"] == "function") ok = cmds["openModifier"]() === true;
        } else if (panel == "settings") {
            if (typeof cmds["openSettings"] == "function") ok = cmds["openSettings"]() === true;
        } else if (panel == "sleep") {
            if (typeof cmds["openSleepForAgent"] == "function") ok = cmds["openSleepForAgent"]() === true;
        } else if (panel == "subway") {
            if (typeof cmds["openSubwayForAgent"] == "function") ok = cmds["openSubwayForAgent"]() === true;
        } else if (panel == "egg-stage-select") {
            if (typeof cmds["openEggStageSelectForAgent"] == "function") ok = cmds["openEggStageSelectForAgent"]() === true;
        } else if (panel == "surgery") {
            if (typeof cmds["openSurgeryForAgent"] == "function") ok = cmds["openSurgeryForAgent"]() === true;
        } else if (panel == "garage") {
            if (typeof cmds["openGarageForAgent"] == "function") {
                ok = cmds["openGarageForAgent"]({ vehicleId: String(params.vehicleId || "bicycle") }) === true;
            }
        } else {
            sendResponse(reqId, "world_act", false, "unsupported_as2_panel", { panel: panel });
            return;
        }
        sendResponse(reqId, "world_act", ok, ok ? "" : "open_panel_rejected", { act: "open_panel", panel: panel });
    }

    private static function normalizeDuration(raw, fallback:Number):Number {
        if (raw == undefined || raw == null) return fallback;
        var n:Number = Number(raw);
        if (isNaN(n)) return fallback;
        if (n <= 0) return 0;
        if (n > 600) return 600;
        return Math.floor(n);
    }

    private static function maskBitForKeyName(name:String):Number {
        if (name == "left" || name == "左" || name == "左键") return 1;
        if (name == "right" || name == "右" || name == "右键") return 2;
        if (name == "up" || name == "上" || name == "上键") return 4;
        if (name == "down" || name == "下" || name == "下键") return 8;
        if (name == "A" || name == "a" || name == "attack" || name == "shoot" || name == "A键" || name == "攻击" || name == "射击") return 16;
        if (name == "B" || name == "b" || name == "B键" || name == "重击") return 32;
        if (name == "C" || name == "c" || name == "jump" || name == "dodge" || name == "C键" || name == "跳跃" || name == "闪避") return 64;
        if (name == "run" || name == "shift" || name == "奔跑" || name == "奔跑键") return 128;
        return 0;
    }

    private static function projectProjectile(clip:MovieClip):Object {
        var shot:Object = {id:clip._name, type:clip.子弹种类, asset:clip.baseAsset};
        // #506/#508 仅在隔离测试槽请求快照时读取单位弹，保留世界坐标和装备结算后的初值。
        if (clip.unitBulletConfig != undefined) {
            shot.shootX = clip.shootX;
            shot.shootY = clip.shootY;
            shot.shootZ = clip.shootZ;
            shot.z = clip.Z轴坐标;
            shot.velocity = clip.子弹速度;
            shot.hitPoint = clip.hitPoint;
            shot.hitPointMax = clip.hitPointMax;
        }
        if (typeof clip.area == "movieclip" && clip.area._parent === clip) {
            var bounds:Object = clip.area.getBounds(clip);
            shot.areaWidth = bounds.xMax - bounds.xMin;
            shot.areaHeight = bounds.yMax - bounds.yMin;
        }
        // Only read existing state on a requested harness snapshot. Do not tick
        // a projectile or create a visual record just to observe it.
        var trail:Object = clip.__sam4TrailOwner;
        if (trail != null) shot.trail = trail.flame.__sam4TrailOwner === trail && trail.flame._visible;
        var ball:Object = clip.__sam4Sbc;
        if (ball != null) {
            shot.charge = clip.samChargeStage;
            shot.rolling = ball.phase == 1;
            shot.contacts = ball.hits;
            shot.age = ball.age;
            shot.rollAge = ball.rollAge;
            shot.ground = ball.ground;
            shot.radius = ball.radius;
            shot.ballScale = clip._yscale;
            if (typeof clip.area == "movieclip") {
                var areaRect:Object = clip.area.getBounds(clip._parent);
                shot.worldWidth = areaRect.xMax - areaRect.xMin;
                shot.areaCenterY = (areaRect.yMin + areaRect.yMax) / 2;
            }
            if (typeof clip.球体 == "movieclip") {
                var ballRect:Object = clip.球体.getBounds(clip._parent);
                shot.ballCenterY = (ballRect.yMax + ballRect.yMin) / 2;
            }
        }
        shot.x = Math.round(clip._x);
        shot.y = Math.round(clip._y);
        return shot;
    }

    /** 隔离线束只读投影：不调用弹药ensure/修复，不推进套装周期或触发持久写。 */
    public static function projectCombatResources(hero:Object):Object {
        var slots:Array = ["手枪", "手枪2"];
        var weapons:Array = [];
        for (var i:Number = 0; i < slots.length; i++) {
            var slot:String = slots[i];
            var item:Object = hero[slot];
            var value:Object = item.value;
            var ammo:Object = value.ammoState;
            weapons.push({slot:slot, name:item.name == undefined ? "" : String(item.name),
                capacity:hero[slot + "弹匣容量"], shot:value.shot, chamber:ammo.chamber,
                ghost:ammo.ghost, reward:ammo.reward});
        }
        var state:Object = hero.__titaniumType61Status;
        var titanium:Object = null;
        if (state) titanium = {state:state.state, capacity:state.capacity, maximum:state.maximum,
            ammoSynthesized:state.ammoSynthesized, ammoMpSpent:state.ammoMpSpent,
            baseMpEarned:state.baseMpEarned, mpSpent:state.mpSpent, healed:state.healed, charged:state.charged};
        var unifiedState:Object = hero.__unified61Status;
        var unified:Object = unifiedState == null ? null : {
            state:unifiedState.state, capacity:unifiedState.capacity, maximum:unifiedState.maximum};
        var memory:Object = hero.__emergencyInjectionMemory;
        var injector:Object = hero.__emergencyInjector;
        var emergency:Object = {authorization:EmergencyInjectionService.snapshot(_root),
            installed:injector != undefined, crisisUsed:memory.used === true,
            attempts:memory == null ? 0 : memory.attempts,
            doses:memory == null ? 0 : memory.doses,
            observedDrops:memory == null ? 0 : memory.observedDrops,
            lastBefore:injector.lastBefore, lastAfter:injector.lastAfter, lastError:injector.lastError};
        var shots:Array = [];
        var region:MovieClip = hero._parent.子弹区域;
        for (var key:String in region) {
            var clip:MovieClip = region[key];
            if (typeof clip != "movieclip" || clip._parent !== region || clip.发射者 !== hero._name) continue;
            shots.push(projectProjectile(clip));
            if (shots.length == 8) break;
        }
        // 隔离快照仅观察现有租约，不申请图层、不改变普通游戏的弹体生命周期。
        var overlayLease:Object = hero._parent.__sam4DisplayLease;
        if (overlayLease != null && shots.length < 8) {
            var overlay:MovieClip = overlayLease.layer;
            if (overlay != null && overlay !== region && overlay._parent === hero._parent
                    && overlay.__sam4DisplayLease === overlayLease) {
                for (var overlayKey:String in overlay) {
                    var overlayShot:MovieClip = overlay[overlayKey];
                    if (typeof overlayShot != "movieclip" || overlayShot._parent !== overlay
                            || overlayShot.发射者 !== hero._name) continue;
                    var observed:Object = projectProjectile(overlayShot);
                    observed.displayLayer = "Overlay";
                    shots.push(observed);
                    if (shots.length == 8) break;
                }
            }
        }
        var gun:Object = hero.长枪;
        var longGun:Object = gun == null ? null : {name:gun.name, shot:gun.value.shot,
            capacity:hero.长枪弹匣容量, rayMode:gun.value.xl2DeathRayMode === true};
        // 只读已提交的通道。快照丢帧时仍可对照累计次数和最后成功帧。
        var lane:Object = hero._fireCadence_keepshooting;
        if (longGun != null && lane != null && lane.weapon === gun && lane.clock === _root.server) {
            longGun.cadence = {frame:lane.lastFrame, count:lane.count, interval:lane.phase.intervalMs, delay:lane.phase.plannedFrames};
        }
        if (longGun != null && hero.__sam4SbcBodyHeight > 0) longGun.bodyHeight = hero.__sam4SbcBodyHeight;
        var turretRef:Object = hero.__ancientTurret.长枪;
        if (turretRef != null && longGun != null && turretRef.ancientRegistry === hero.__ancientTurret) {
            longGun.turret = {active:turretRef.turretOn === true, phase:turretRef.state,
                recall:turretRef.controlToken.active === true, art:turretRef.art != null && turretRef.art._parent != undefined,
                mode:turretRef.ancientMode, inflight:turretRef.shotBullets.length};
        }
        var rays:Object = hero._parent.__sam4DeathRayVisual.__sam4RayState;
        var visibleBeams:Number = 0;
        if (rays != null) {
            for (var j:Number = 0; j < rays.pool.length && j < 10; j++) {
                var beam:Object = rays.pool[j];
                if (beam.used && beam.mc._visible && beam.mc._alpha > 0 && beam.len > 0) visibleBeams++;
            }
        }
        return {weapons:weapons, longGun:longGun, visibleBeams:visibleBeams, gameFrame:_root.server.gameFrame,
            titanium:titanium, unified:unified, emergencyInjection:emergency,
            longGunBullet:hero.长枪属性.bullet, primaryBullet:hero.man.子弹属性.子弹种类, projectiles:shots};
    }

    private static function keyCodeForName(name:String, hero:MovieClip):Number {
        if (name == "left" || name == "左" || name == "左键") return Number(hero != null ? hero.左键 : _root.左键);
        if (name == "right" || name == "右" || name == "右键") return Number(hero != null ? hero.右键 : _root.右键);
        if (name == "up" || name == "上" || name == "上键") return Number(hero != null ? hero.上键 : _root.上键);
        if (name == "down" || name == "下" || name == "下键") return Number(hero != null ? hero.下键 : _root.下键);
        if (name == "A" || name == "a" || name == "attack" || name == "shoot" || name == "A键" || name == "攻击" || name == "射击") return Number(hero != null ? hero.A键 : _root.A键);
        if (name == "B" || name == "b" || name == "B键" || name == "重击") return Number(hero != null ? hero.B键 : _root.B键);
        if (name == "C" || name == "c" || name == "jump" || name == "dodge" || name == "C键" || name == "跳跃" || name == "闪避") return Number(hero != null ? hero.C键 : _root.C键);
        if (name == "run" || name == "shift" || name == "奔跑" || name == "奔跑键") return isNaN(Number(_root.奔跑键)) ? 16 : Number(_root.奔跑键);
        if (name == "interact" || name == "互动" || name == "互动键") return isNaN(Number(_root.互动键)) ? 69 : Number(_root.互动键);
        if (name == "weapon_skill" || name == "武器技能" || name == "武器技能键") return Number(_root.武器技能键);
        if (name == "weapon_transform" || name == "武器变形" || name == "武器变形键") return Number(_root.武器变形键);
        if (name == "switch_weapon" || name == "切换武器" || name == "切换武器键") return Number(_root.切换武器键 != undefined ? _root.切换武器键 : (hero != null ? hero.切换武器键 : NaN));
        if (name == "drug_switch" || name == "药剂切换" || name == "药剂组切换键") return Number(_root["药剂组切换键"]);
        if (name.indexOf("quick_skill_") == 0) return Number(_root["快捷技能栏键" + name.substr(12)]);
        if (name.indexOf("技能") == 0) return Number(_root["快捷技能栏键" + name.substr(2)]);
        if (name.indexOf("drug_") == 0) return Number(_root["快捷物品栏键" + name.substr(5)]);
        if (name.indexOf("药剂") == 0) return Number(_root["快捷物品栏键" + name.substr(2)]);
        if (name.indexOf("key:") == 0) return Number(name.substr(4));
        var direct:Number = Number(name);
        return (!isNaN(direct) && direct > 0) ? direct : NaN;
    }

    private static function emitEvent(kind:String, data:Object):Void {
        if (_root.server == undefined || typeof _root.server.sendSocketMessage != "function") return;
        if (_json == undefined) _json = new LiteJSON();
        var env:Object = {
            task: "agent_harness_event",
            payload: {
                sessionEpoch: _sessionEpoch,
                kind: kind,
                frame: currentFrame(),
                data: data
            }
        };
        _root.server.sendSocketMessage(_json.stringifySafe(env));
    }

    private static function sendResponse(reqId:String, sub:String, ok:Boolean, error:String, data:Object):Void {
        if (_root.server == undefined || typeof _root.server.sendSocketMessage != "function") return;
        if (_json == undefined) _json = new LiteJSON();
        var env:Object = {
            task: "agent_harness_response",
            payload: {
                requestId: reqId,
                sessionEpoch: _sessionEpoch,
                sub: sub,
                ok: ok,
                error: error,
                data: data
            }
        };
        _root.server.sendSocketMessage(_json.stringifySafe(env));
    }
    private static function mercNavigationSnapshot(child:MovieClip):Object {
        var machine:Object = child.unitAI.stateMachine;
        var data:Object = child.unitAI.data;
        var req:Object = data.__navigationRequest;
        var follow:Object = child.__groundNavigation;
        var door:MovieClip = data.target;
        return {
            state:String(machine.getActiveStateName()), reason:String(machine.navigationReason),
            kind:String(child.兵种), control:child.操控编号 == undefined ? -1 : Number(child.操控编号),
            template:child.移动 === _root.主角函数.移动 ? "human"
                : (child.移动 === _root.敌人函数.移动 ? "enemy" : "custom"),
            target:door == null ? "" : String(door._name),
            request:req == null ? "" : String(req.status), pathReason:req == null ? "" : String(req.reason),
            index:follow == null ? -1 : follow.index, steps:req.path.length | 0,
            retryFrame:data.__doorRetryFrame | 0,
            retryReason:data.__doorRetryReason == null ? "" : String(data.__doorRetryReason),
            raw:(child.左行 ? 1 : 0) | (child.右行 ? 2 : 0) | (child.上行 ? 4 : 0) | (child.下行 ? 8 : 0),
            step:follow == null ? 0 : follow._preparedMask | 0
        };
    }
}
