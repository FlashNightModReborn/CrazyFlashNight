import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.unit.CharacterIdentityRules;
import org.flashNight.arki.ui.PanelRequestEnvelope;
import org.flashNight.arki.unit.UnitComponent.Dressup.LiveAppearanceUpdater;

/** 医务室整形领域。一个 AS2 token 只接受一次身份写与扣费；保存重试不重放业务写。 */
class org.flashNight.arki.ui.PlasticSurgeryPanelService {
    private static var _installed:Boolean = false;
    private static var _draftOnly:Boolean = false;
    private static var _draftContextOwner:Object = {};
    private static var _sequence:Number = 0;
    private static var _session:Object = null;
    private static var _last:Object = null;
    private static var _lastOwner:Object;
    private static var _lastSlot:String;
    private static var _lastSaveId:String;
    private static var _json:LiteJSON;
    private static var COST:Number = 5;
    private static var SLOTS:Array = ["头部装备", "上装装备", "下装装备", "手部装备", "脚部装备", "颈部装备", "长枪", "手枪", "手枪2", "刀", "手雷"];

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["plasticSurgerySnapshot"] = function(params) { org.flashNight.arki.ui.PlasticSurgeryPanelService.handle("snapshot", params); };
        _root.gameCommands["plasticSurgeryCommit"] = function(params) { org.flashNight.arki.ui.PlasticSurgeryPanelService.handle("commit", params); };
        _root.gameCommands["plasticSurgeryQuery"] = function(params) { org.flashNight.arki.ui.PlasticSurgeryPanelService.handle("query", params); };
        _root.gameCommands["openSurgeryForAgent"] = function():Boolean { return _root._agentHarnessActive === true && org.flashNight.arki.ui.PlasticSurgeryPanelService.openPanel(); };
    }

    /** 仅专用冷启动入口在安装前锁定。普通 install、重置编辑 session 均不能重新授予写能力。 */
    public static function installDraftOnly():Boolean {
        if (_installed) return _draftOnly;
        _draftOnly = true;
        install();
        return true;
    }

    public static function openPanel():Boolean {
        if (typeof _root.server.sendSocketMessage != "function") return false;
        return _root.server.sendSocketMessage(PanelRequestEnvelope.build("surgery", "world_plastic_surgery", [], []));
    }

    public static function handle(command:String, params:Object):Void {
        var previous:Object = _session == null ? null : _session.saving;
        var result:Object = execute(command, params);
        if ((command == "commit") && _session != null && _session.saving != null && _session.saving !== previous) {
            _session.saving.callId = Number(params.callId);
            return;
        }
        sendResult(result,Number(params.callId));
    }

    private static function sendResult(result:Object, callId:Number):Void {
        result.task = "plastic_surgery_response";
        result.callId = callId;
        if (_json == undefined) _json = new LiteJSON();
        if (typeof _root.server.sendSocketMessage == "function") _root.server.sendSocketMessage(_json.stringifySafe(result));
    }

    public static function execute(command:String, params:Object):Object {
        if (command != "snapshot" && command != "commit" && command != "query") return fail("unsupported_cmd");
        // 在 token/session、缓存成功与任何持久写之前拒绝直接调用和命令旁路。
        if (command == "commit" && _draftOnly) return fail("read_only_capability");
        if (params == null || params.v !== 1) return fail("unsupported_version");
        if (command == "snapshot") return snapshot();
        if (typeof params.token != "string") return fail("invalid_payload");
        if (_last != null && params.token === _last.token) {
            if (_lastSaveId !== SaveManager.getInstance().saveStatus().saveId || _lastOwner !== contextOwner() || _lastSlot !== String(_root.savePath)) return fail("context_changed");
            if (command == "commit" && !CharacterIdentityRules.same(params.draft, _last.current)) return fail("token_conflict");
            return copyResult(_last, command);
        }
        if (_session == null || params.token !== _session.token) return fail("stale_token");
        if (command == "query") {
            if (!sameContext()) return fail("context_changed");
            return resultForSession("query");
        }
        return commit(params);
    }

    private static function profile():Object {
        return {characterName:String(_root.角色名), gender:_root.性别 == "女" ? "female" : "male", height:Number(_root.身高)};
    }

    private static function contextError():String {
        var actor:Object = _root.gameworld[_root.控制目标];
        if (!LiveAppearanceUpdater.isReady(actor)) return "actor_unavailable";
        if (_root.性别 != "男" && _root.性别 != "女") return "invalid_gender";
        var invalid:String = CharacterIdentityRules.validate(profile());
        if (invalid != "") return invalid;
        if (typeof _root.虚拟币 != "number" || isNaN(_root.虚拟币)
                || _root.虚拟币 < 0 || _root.虚拟币 > 9007199254740991 || Math.floor(_root.虚拟币) != _root.虚拟币) return "invalid_balance";
        if (!_draftOnly && (typeof _root.存档系统.markDirty != "function"
                || typeof SaveManager.getInstance().checkpoint != "function")) return "save_unavailable";
        if (!_draftOnly && typeof _root.记录玩家货币变化 != "function") return "currency_unavailable";
        return "";
    }

    private static function sameContext():Boolean {
        if (_session == null || _session.saveOwner !== contextOwner()
                || (!_draftOnly && _session.saveId !== SaveManager.getInstance().saveStatus().saveId) || _session.slotKey !== String(_root.savePath)) return false;
        if (_session.phase == "save_pending") return CharacterIdentityRules.same(profile(), _session.draft);
        return _session.actor === _root.gameworld[_root.控制目标] && _session.world === _root.gameworld;
    }

    private static function contextOwner():Object {
        return _draftOnly ? _draftContextOwner : _root.存档系统;
    }

    private static function snapshot():Object {
        var invalid:String = contextError();
        if (invalid != "") return fail(invalid);
        if (_session != null && _session.phase == "save_pending") {
            if (!sameContext()) return fail("context_changed");
            return resultForSession("snapshot");
        }
        _session = {
            token:"surgery." + getTimer() + "." + (++_sequence),
            actor:_root.gameworld[_root.控制目标], world:_root.gameworld, saveOwner:contextOwner(),
            saveId:_draftOnly ? null : SaveManager.getInstance().saveStatus().saveId,
            baseline:profile(), draft:profile(), phase:"editing", slotKey:String(_root.savePath)
        };
        return resultForSession("snapshot");
    }

    private static function portrait():Object {
        var actor:Object = _root.gameworld[_root.控制目标];
        var equipment:Object = {};
        for (var i:Number = 0; i < SLOTS.length; i++) {
            var item:Object = actor[SLOTS[i]];
            if (item != null && typeof item.name == "string") equipment[SLOTS[i]] = String(item.name);
        }
        return {equipment:equipment, hair:String(_root.发型), face:String(_root.脸型)};
    }

    private static function resultForSession(operation:String):Object {
        var value:Object = {
            success:true, v:1, operation:operation, token:_session.token, phase:_session.phase,
            current:profile(), draft:CharacterIdentityRules.copy(_session.draft),
            cost:COST, balance:Number(_root.虚拟币), portrait:portrait(),
            changed:_session.phase != "editing", saved:_session.phase == "applied"
        };
        if (_session.phase == "save_pending") { value.success = false; value.error = "save_pending"; }
        return value;
    }

    private static function commit(params:Object):Object {
        var invalid:String = CharacterIdentityRules.validate(params.draft);
        if (invalid != "") return fail(invalid);
        if (!sameContext()) return fail("context_changed");
        if (_session.phase != "editing") {
            if (!CharacterIdentityRules.same(params.draft, _session.draft)) return fail("token_conflict");
            return savePrepared();
        }
        invalid = contextError();
        if (invalid != "") return fail(invalid);
        if (!CharacterIdentityRules.same(profile(), _session.baseline)) return fail("stale_state");
        if (CharacterIdentityRules.same(profile(), params.draft)) return fail("no_change");
        if (_root.虚拟币 < COST) return fail("insufficient_funds");

        var originalSession:Object = _session;
        if (!SaveManager.getInstance().canBeginCheckpoint()) return fail("save_unavailable");
        try { if (!SaveManager.markDirtyForOwner(_session.saveOwner)) return fail("context_changed"); }
        catch (dirtyError) { return fail("save_unavailable"); }
        if (_session !== originalSession || !sameContext()) return fail("context_changed");
        var old:Object = captureIdentity();
        // 外观代码可能调用装备订阅者；领域边界捕获异常并恢复身份，不进入完整单位初始化。
        try {
            applyIdentity(params.draft);
            if (!LiveAppearanceUpdater.refresh(_session.actor)) throw new Error("appearance_refresh_failed");
        } catch (refreshError) {
            restoreIdentity(old);
            try { LiveAppearanceUpdater.refresh(_session.actor); } catch (restoreError) { }
            return fail("refresh_failed");
        }
        _session.draft = CharacterIdentityRules.copy(params.draft);
        _session.phase = "save_pending";
        // 后续只保存同槽已应用资料，不持有已离场 MovieClip，也不再刷新或扣费。
        _session.actor = null; _session.world = null;
        _root.虚拟币 -= COST;
        // 播报是已提交事实的消费者；失败不能让已扣费操作重放。
        try {
            _root.记录玩家货币变化(0, -COST, {source:"appearance_service", reason:"plastic_surgery", mergeScope:"operation", operationId:_session.token});
        } catch (feedError) { trace("[PlasticSurgery] currency feed failed after commit"); }
        try { if (typeof _root.获取虚拟币值 == "function") _root.获取虚拟币值(); }
        catch (balanceUiError) { trace("[PlasticSurgery] balance display remains stale"); }
        return savePrepared();
    }

    private static function savePrepared():Object {
        // 重试只执行同一份已应用状态的保存，绝不再次扣费、换皮或随机化。
        if (!sameContext()) return fail("context_changed");
        var s:Object = _session;
        if (s.saving == null && SaveManager.getInstance().canBeginCheckpoint()) {
            var pending:Object = {session:s, operation:"commit"};
            s.saveAttempt = s.saveAttempt == undefined ? 1 : s.saveAttempt + 1;
            s.saving = pending;
            if (SaveManager.getInstance().checkpoint("ui.plastic_surgery_paid", {kind:"asset", operationId:s.token,
                    attempt:s.saveAttempt, context:pending, done:saveComplete}) != "pending") s.saving = null;
        }
        return resultForSession("commit");
    }

    private static function saveComplete(status:String, proof:Object, pending:Object):Void {
        var s:Object = pending.session;
        if (_session !== s || proof == null || (status !== "confirmed" && status !== "not_committed")
                || proof.slot !== s.slotKey || proof.saveId !== s.saveId || s.saveId !== SaveManager.getInstance().saveStatus().saveId
                 || s.saving !== pending || proof.operationId !== s.token || proof.attempt !== s.saveAttempt) return;
        s.saving = null;
        if (!sameContext()) return;
        if (status === "confirmed") s.phase = "applied";
        var result:Object = resultForSession("commit");
        if (status === "confirmed") {
            _last = copyResult(result, "commit");
            _lastOwner = s.saveOwner; _lastSaveId = s.saveId; _lastSlot = s.slotKey;
            _session = null;
        }
        if (pending.callId != undefined && proof.replyLive === true) sendResult(result, pending.callId);
    }

    private static function applyIdentity(draft:Object):Void {
        _root.角色名 = draft.characterName;
        _root.性别 = draft.gender == "female" ? "女" : "男";
        _root.身高 = draft.height;
        _root.脸型 = _root.性别 + "变装-基本脸型";
        _session.actor.名字 = _root.角色名;
        _session.actor.性别 = _root.性别;
        _session.actor.身高 = _root.身高;
        _session.actor.脸型 = _root.脸型;
    }

    private static function captureIdentity():Object {
        var actor:Object = _session.actor;
        return {rootName:_root.角色名, rootGender:_root.性别, rootHeight:_root.身高, rootFace:_root.脸型,
            name:actor.名字, gender:actor.性别, height:actor.身高, face:actor.脸型,
            hp:actor.hp, mp:actor.mp};
    }

    private static function restoreIdentity(old:Object):Void {
        _root.角色名 = old.rootName; _root.性别 = old.rootGender; _root.身高 = old.rootHeight; _root.脸型 = old.rootFace;
        var actor:Object = _session.actor;
        actor.名字 = old.name; actor.性别 = old.gender; actor.身高 = old.height; actor.脸型 = old.face;
        actor.hp = old.hp; actor.mp = old.mp;
    }

    private static function copyResult(source:Object, operation:String):Object {
        var result:Object = {};
        for (var key:String in source) if (key != "task" && key != "callId") result[key] = source[key];
        result.operation = operation;
        result.current = CharacterIdentityRules.copy(source.current);
        result.draft = CharacterIdentityRules.copy(source.draft);
        return result;
    }

    private static function fail(error:String):Object { return {success:false, v:1, error:error}; }
    public static function _resetForTests():Void { _session = null; _last = null; _lastOwner = null; _lastSlot = null; _lastSaveId = null; }
}
