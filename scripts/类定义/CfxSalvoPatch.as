// CfxSalvoPatch -- XPML21 guided-rocket F skill "sequential launch" runtime patch (MTASC build).
//
// The shipped Sam4Xpml21Controller spawns up to 5 rockets in a single frame. This patch never
// touches the original class bytes: it wraps the registered skill descriptor at runtime.
//   1. swaps _root["子弹区域shoot传递"] for one salvo and collects the rockets (ammo / targets /
//      fan angles / mp are still settled exactly once by the original release);
//   2. fires the first rocket immediately, then queues the rest on _root["帧计时器"] every 120 ms;
//   3. recomputes the muzzle world position per shot and restores its own flash / sound.

class CfxSalvoPatch {

    static var BOOT_FLAG:String = "__cfxXpml21SalvoBootstrap";
    static var HOOK_FLAG:String = "__cfxSeqPatch";
    static var DESC_FLAG:String = "__cfxSeq";
    static var SEND_FLAG:String = "__cfxSendCount";
    static var HERO_FLAG:String = "__cfxHeroHook";

    static var interval:Number = 120;
    static var retry:Number = 100;
    // The shipped release fans the salvo out on rigid ±6 degree steps. The wanted feel is a
    // straight stream: one shared heading with a small random wobble per rocket.
    static var jitterDeg:Number = 4;

    static var busy:Boolean = false;
    static var busyAt:Number = 0;
    static var seq:Number = 0;
    static var unit:Object = null;
    // A salvo is 5 shots at `interval`; if the queue is dropped (scene change / scheduler reset)
    // the lock has to expire instead of blocking the skill forever.
    static var grace:Number = 1700;
    // The real game root, captured at boot: the module clip's own _root is not it
    // until _lockroot is turned off.
    static var root:Object = null;

    // ------------------------------------------------------------ self-diagnosis
    // Writes to a SharedObject so a single play session tells us exactly where the
    // patch stopped. Bounded so it can never spam the local store.
    static var diagSo:SharedObject = null;
    static var diagLog:String = "";
    static var diagSeq:Number = 0;
    static var lastFail:String = "";
    static var releaseCalls:Number = 0;
    static var shots:Number = 0;

    static function diag(s:String):Void {
        CfxSalvoPatch.diagSeq = CfxSalvoPatch.diagSeq + 1;
        if (CfxSalvoPatch.diagSeq > 120) return;
        CfxSalvoPatch.diagLog = CfxSalvoPatch.diagLog + " | " + s;
        // 启动握手前尚无槽位归属。隔离验收只留内存日志，不刷新所有槽共用的诊断 SOL。
        if (_root._bootstrapSavePathReady !== true || _root._agentHarnessActive === true
                || String(_root.savePath).indexOf("cf7_agent_") == 0) return;
        if (CfxSalvoPatch.diagSo == null) CfxSalvoPatch.diagSo = SharedObject.getLocal("cfxSalvoDiag");
        CfxSalvoPatch.diagSo.data.log = CfxSalvoPatch.diagLog;
        CfxSalvoPatch.diagSo.flush();
    }

    // ------------------------------------------------------------------ bootstrap

    static function boot(scope:Object):Void {
        if (scope == undefined || scope == null) scope = _root;
        scope._lockroot = false;
        CfxSalvoPatch.diag("boot");
        var first:Boolean = _root[CfxSalvoPatch.BOOT_FLAG] != true;
        _root[CfxSalvoPatch.BOOT_FLAG] = true;
        if (!first) {
            // The logic module was reloaded: class definitions are fresh, re-attach once.
            CfxSalvoPatch.tryInstall();
            return;
        }
        // Frame polling is used on purpose: it needs no timer API and stops the moment the
        // hooks are in place (or after ~100 s, in which case installSkill stays hooked).
        var tick:MovieClip = _root["createEmptyMovieClip"]("__cfxSalvoPoll", 55320);
        tick.onEnterFrame = function():Void {
            if (CfxSalvoPatch.tryInstall() == true) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                CfxSalvoPatch.diag("installed beats=" + CfxSalvoPatch.beats);
                return;
            }
            CfxSalvoPatch.beats = CfxSalvoPatch.beats + 1;
            if (CfxSalvoPatch.beats > 3000) {
                delete this.onEnterFrame;
                this.removeMovieClip();
                CfxSalvoPatch.diag("giveup " + CfxSalvoPatch.lastFail);
            }
        };
    }

    static var pollId:Number = 0;
    static var beats:Number = 0;
    static var fast:Boolean = true;

    /** Fast poll until the skill surface exists, then a slow watchdog for installs that bypass
     *  the class hook (e.g. a later equip). Stops after ~5 minutes instead of running forever. */
    static function poll():Boolean {
        if (CfxSalvoPatch.tryInstall() != true) return false;
        if (CfxSalvoPatch.fast == true) {
            CfxSalvoPatch.fast = false;
            if (pollId != 0) clearInterval(pollId);
            pollId = setInterval(CfxSalvoPatch, "poll", 5000);
        }
        CfxSalvoPatch.beats = CfxSalvoPatch.beats + 1;
        if (CfxSalvoPatch.beats > 60 && pollId != 0) {
            clearInterval(pollId);
            pollId = 0;
        }
        return true;
    }

    // --------------------------------------------------------------------- helpers

    /** True while a salvo is still being delivered. Expires so a dropped queue cannot lock the skill. */
    static function blocked():Boolean {
        if (CfxSalvoPatch.busy != true) return false;
        if (getTimer() - CfxSalvoPatch.busyAt < CfxSalvoPatch.grace) return true;
        CfxSalvoPatch.busy = false;
        CfxSalvoPatch.unit = null;
        CfxSalvoPatch.seq = CfxSalvoPatch.seq + 1;
        return false;
    }

    static function util():Object {
        var g:Object = _global.org;
        if (g == undefined || g == null) return null;
        g = g.flashNight;
        if (g == undefined || g == null) return null;
        g = g.arki;
        if (g == undefined || g == null) return null;
        g = g.unit;
        if (g == undefined || g == null) return null;
        g = g.UnitComponent;
        if (g == undefined || g == null) return null;
        g = g.Dressup;
        if (g == undefined || g == null) return null;
        g = g.EquipmentUtil;
        if (g == undefined || g == null) return null;
        return g;
    }

    // ----------------------------------------------------------------- skill patch

    static function rewrite(desc:Object):Void {
        if (desc == undefined || desc == null) return;
        if (desc[CfxSalvoPatch.DESC_FLAG] == true) return;
        var release:Function = desc["释放"];
        if (typeof release != "function") {
            CfxSalvoPatch.diag("rewrite noRelease");
            return;
        }
        CfxSalvoPatch.diag("rewrite ok");
        desc[CfxSalvoPatch.DESC_FLAG] = true;
        var permit:Function = desc["释放许可判定"];
        if (typeof permit == "function") {
            desc["释放许可判定"] = function(u:Object) {
                if (CfxSalvoPatch.blocked() == true) return false;
                return permit.call(desc, u);
            };
        }
        desc["释放"] = function(u:Object) {
            if (u == undefined || CfxSalvoPatch.blocked() == true) return false;
            CfxSalvoPatch.releaseCalls = CfxSalvoPatch.releaseCalls + 1;
            if (CfxSalvoPatch.releaseCalls <= 8) CfxSalvoPatch.diag("release#" + CfxSalvoPatch.releaseCalls + " shots=" + CfxSalvoPatch.shots);
            var send:Function = _root["子弹区域shoot传递"];
            if (typeof send != "function") return false;
            var queue:Array = [];
            var capture:Function = function(prop:Object) {
                queue.push(prop);
                return prop;
            };
            var result:Object;
            _root["子弹区域shoot传递"] = capture;
            try {
                result = release.call(desc, u);
            } finally {
                // 只撤回本次捕获。重入时后继安装的发送函数必须原样保留。
                if (_root["子弹区域shoot传递"] === capture) _root["子弹区域shoot传递"] = send;
            }
            if (result != true) return result;
            if (queue.length == 0) {
                CfxSalvoPatch.diag("q=0");
                return result;
            }
            CfxSalvoPatch.straighten(queue);
            if (queue.length == 1) {
                CfxSalvoPatch.diag("q=1 notIntercepted");
                CfxSalvoPatch.playShotPose(u);
                send(queue[0]);
                return result;
            }
            var timer:Object = _root["帧计时器"];
            if (timer == undefined || timer == null || typeof timer["添加单次任务"] != "function") {
                var i:Number = 0;
                CfxSalvoPatch.playShotPose(u);
                for (i = 0; i < queue.length; i++) send(queue[i]);
                return result;
            }
            CfxSalvoPatch.diag("q=" + queue.length);
            CfxSalvoPatch.seq = CfxSalvoPatch.seq + 1;
            var tag:Number = CfxSalvoPatch.seq;
            CfxSalvoPatch.busy = true;
            CfxSalvoPatch.busyAt = getTimer();
            CfxSalvoPatch.unit = u;
            CfxSalvoPatch.playShotPose(u);
            send(queue[0]);
            var k:Number = 1;
            for (k = 1; k < queue.length; k++) {
                timer["添加单次任务"](CfxSalvoPatch.deferredShot,
                    CfxSalvoPatch.interval * k, queue[k], tag);
            }
            timer["添加单次任务"](CfxSalvoPatch.endBurst,
                CfxSalvoPatch.interval * queue.length + 20, tag);
            return result;
        };
    }

    // ---------------------------------------------------------------- shot pipeline

    /** Give the stream a straight, uneven feel without touching which target each rocket takes.
     *
     *  The shipped release stepped 角度偏移 by 6° per rocket, which read as a rigid fan. Here every
     *  rocket keeps the same nominal heading plus a small random wobble. Target binding stays as the
     *  controller computed it (round-robin over the picked targets), so a salvo still covers several
     *  enemies — they only leave the muzzle as a straight, irregular stream and then turn away. */
    static function straighten(queue:Array):Void {
        if (queue == undefined || queue == null || queue.length == 0) return;
        var i:Number = 0;
        for (i = 0; i < queue.length; i++) {
            var p:Object = queue[i];
            if (p == undefined || p == null) continue;
            p["角度偏移"] = (Math.random() * 2 - 1) * CfxSalvoPatch.jitterDeg;
        }
    }

    /** Play one gun-fire pose on the unit's current body, exactly like a single shot does.
     *
     *  ShootCore drives the animation with `man.gotoAndPlay("射击")` right before it spawns the
     *  bullet; the skill path spawns bullets directly, which is why the character stood still.
     *  The pose runs frames 6..12 and returns to 空闲 on its own, so it can be re-triggered per shot. */
    static function playShotPose(u:Object):Void {
        if (u == undefined || u == null) return;
        var man:Object = u["man"];
        if (man == undefined || man == null) return;
        // Jumping the timeline during reload would strand 换弹标签 and lock every later shot.
        if (man["换弹标签"] == true) return;
        if (typeof man["prepareStandardShotPose"] == "function") {
            man["prepareStandardShotPose"]("射击");
            return;
        }
        if (typeof man["gotoAndPlay"] == "function") man["gotoAndPlay"]("射击");
    }

    static function endBurst(tag:Number):Void {
        if (CfxSalvoPatch.seq != tag) return;
        CfxSalvoPatch.busy = false;
        CfxSalvoPatch.unit = null;
    }

    static function deferredShot(prop:Object, tag:Number):Void {
        if (CfxSalvoPatch.seq != tag) return;
        var u:Object = CfxSalvoPatch.unit;
        if (u == undefined || u == null) {
            CfxSalvoPatch.busy = false;
            return;
        }
        var timer:Object = _root["帧计时器"];
        if (_root["暂停"] == true) {
            timer["添加单次任务"](CfxSalvoPatch.deferredShot, CfxSalvoPatch.retry, prop, tag);
            return;
        }
        var world:Object = _root["gameworld"];
        if (world != undefined && world != null && world[u._name] !== u) {
            CfxSalvoPatch.endBurst(tag);
            return;
        }
        if (!(u.hp > 0) || u["倒地"] == true) {
            CfxSalvoPatch.endBurst(tag);
            return;
        }
        var ref:Object = u.__sam4Xpml21;
        if (ref == undefined || ref == null) {
            CfxSalvoPatch.endBurst(tag);
            return;
        }
        var skin:Object = u[String(ref.xpmlSlot) + "_引用"];
        if (skin == undefined || skin == null) {
            CfxSalvoPatch.endBurst(tag);
            return;
        }
        var muzzle:Object = skin["枪口位置"];
        if (muzzle == undefined || muzzle == null) {
            CfxSalvoPatch.endBurst(tag);
            return;
        }
        var tool:Object = CfxSalvoPatch.util();
        if (tool != null) {
            var shooter:Object = tool.MuzzleWorldShoot;
            if (shooter != undefined && shooter != null) shooter.populate(muzzle, u, prop);
        }
        var man:Object = u.man;
        if (man != undefined && man != null) {
            var template:Object = man["子弹属性"];
            if (template != undefined && template != null) {
                if (prop["声音"] == "") prop["声音"] = template["声音"];
                if (prop["发射效果"] == "") prop["发射效果"] = template["发射效果"];
            }
        }
        CfxSalvoPatch.playShotPose(u);
        _root["子弹区域shoot传递"](prop);
    }

    // ------------------------------------------------------------------ observers

    /** Counts every bullet the game spawns, so "did the skill actually go through
     *  _root.子弹区域shoot传递" can be answered offline. Installed once. */
    static function hookSend():Void {
        if (_root[CfxSalvoPatch.SEND_FLAG] == true) return;
        var orig:Function = _root["子弹区域shoot传递"];
        if (typeof orig != "function") return;
        _root[CfxSalvoPatch.SEND_FLAG] = true;
        _root["子弹区域shoot传递"] = function(prop:Object):Object {
            CfxSalvoPatch.shots = CfxSalvoPatch.shots + 1;
            return orig(prop);
        };
        CfxSalvoPatch.diag("hooked send");
    }

    /** The skill list may hand a *copy* of the descriptor to the unit. If the unit's
     *  descriptor is not the registered one, patch it on the way in instead. */
    static function hookHero():Void {
        var hero:Object = _root["主角函数"];
        if (hero == undefined || hero == null) return;
        if (hero[CfxSalvoPatch.HERO_FLAG] == true) return;
        var oldRelease:Function = hero["释放主动战技"];
        if (typeof oldRelease != "function") return;
        hero[CfxSalvoPatch.HERO_FLAG] = true;
        hero["释放主动战技"] = function():Object {
            var official:Object = _root["主动战技函数"]["长枪"]["制导火箭"];
            var mode:String = this["攻击模式"];
            var sk:Object = this["主动战技"][mode];
            var fn:Object = (sk == undefined || sk == null) ? null : sk["战技函数"];
            // 只处理当前 XPML21 的制导火箭副本，普通战技和炮台不属于齐射补丁。
            var xpml:Object = this.__sam4Xpml21;
            if (mode == "长枪" && sk != null && sk.名字 == "制导火箭"
                    && xpml != null && xpml.自机 === this && xpml.item === this.长枪
                    && xpml.版本号 === this.version && xpml.xpmlDispatcher === this.dispatcher
                    && (arguments[0] === undefined || (arguments[0] === sk && arguments[1] === mode))
                    && fn != null && fn !== official) {
                if (fn[CfxSalvoPatch.DESC_FLAG] != true) {
                    CfxSalvoPatch.diag("alt desc -> rewrite");
                    CfxSalvoPatch.rewrite(fn);
                }
            }
            return oldRelease.apply(this, arguments);
        };
        CfxSalvoPatch.diag("hooked hero");
    }

    // ------------------------------------------------------------------- install

    static function tryInstall():Boolean {
        var step:String = "";
        var skills:Object = _root["主动战技函数"];
        var lq:Object = null;
        var timer:Object = null;
        var tool:Object = null;
        var C:Object = null;
        if (skills == undefined || skills == null) {
            step = "noSkills";
        } else {
            lq = skills["长枪"];
            if (lq == undefined || lq == null) step = "noLq";
        }
        if (step == "") {
            timer = _root["帧计时器"];
            if (timer == undefined || timer == null) step = "noTimer";
        }
        if (step == "") {
            tool = CfxSalvoPatch.util();
            if (tool == null) step = "noUtil";
        }
        if (step == "") {
            C = tool.Sam4Xpml21Controller;
            if (C == undefined || C == null) step = "noClass";
        }
        if (step != "") {
            if (CfxSalvoPatch.lastFail != step) {
                CfxSalvoPatch.lastFail = step;
                CfxSalvoPatch.diag("wait " + step);
            }
            return false;
        }
        if (C[CfxSalvoPatch.HOOK_FLAG] != true) {
            C[CfxSalvoPatch.HOOK_FLAG] = true;
            var oldInstall:Function = C.installSkill;
            C.installSkill = function(root:Object) {
                oldInstall.call(C, root);
                CfxSalvoPatch.diag("installSkill ran");
                CfxSalvoPatch.rewrite(root["主动战技函数"]["长枪"]["制导火箭"]);
            };
            CfxSalvoPatch.diag("hooked installSkill");
        }
        CfxSalvoPatch.rewrite(lq["制导火箭"]);
        CfxSalvoPatch.hookSend();
        CfxSalvoPatch.hookHero();
        return true;
    }
}
