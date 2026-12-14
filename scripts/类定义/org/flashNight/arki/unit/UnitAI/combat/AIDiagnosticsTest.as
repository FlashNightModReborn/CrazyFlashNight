import org.flashNight.arki.unit.UnitAI.combat.UtilityEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.ThreatAssessor;
import org.flashNight.arki.unit.UnitAI.combat.MovementResolver;
import org.flashNight.arki.spatial.move.Mover;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.UnitAI.combat.WeaponEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.WeaponDpsEstimator;
import org.flashNight.arki.unit.UnitAI.combat.StanceManager;
import org.flashNight.arki.unit.UnitAI.combat.DecisionTrace;
import org.flashNight.arki.unit.UnitAI.combat.scoring.ScoringPipeline;
import org.flashNight.arki.unit.PlayerInfoProvider;

/** Actual AVM1 scoring/selection/cache contracts; no real game or inventory writes. */
class org.flashNight.arki.unit.UnitAI.combat.AIDiagnosticsTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var estimatorCalls:Number = 0;
    private static var logCalls:Number = 0;
    private static var logChars:Number = 0;
    private static var sink:Number = 0;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[FAIL] AIDiagnosticsTest: " + label); }
    }
    public static function runAllTests():Void {
        passed = failed = sink = 0;
        var oldDebug = _root.AI调试模式;
        var oldLevel = _root.AI日志级别;
        var oldClock = _root.帧计时器;
        var oldServer = _root.服务器;
        _root.帧计时器 = {当前帧数:0};
        _root.服务器 = {发布服务器消息:function(msg:String):Void {
            AIDiagnosticsTest.logCalls++;
            AIDiagnosticsTest.logChars += msg.length;
        }};
        testScoringFlags();
        testWeaponFlags();
        testMercPressure();
        testMercEdge();
        benchmarkTrace();
        _root.AI调试模式 = oldDebug;
        _root.AI日志级别 = oldLevel;
        _root.帧计时器 = oldClock;
        _root.服务器 = oldServer;
        trace("AIDiagnosticsTest Tests Passed: " + passed);
        trace("AIDiagnosticsTest Tests Failed: " + failed);
    }
    private static function personality():Object {
        return {勇气:0, 智力:1, stanceMastery:0, stabilityFactor:1,
            weaponSwitchCost:0.2, weaponHysteresis:0.1, evalDepth:5,
            skillBaseBonus:0.15, comboPreference:0.4,
            w_damage:0.7, w_safety:0.3, w_resource:0.2, w_positioning:0.4, w_combo:0.25};
    }
    private static function candidates():Array {
        return [{name:"Attack",type:"attack"},
            {name:"Ranged",type:"skill",skill:{技能等级:7,类型:"火器",功能:"远程输出"}},
            {name:"Dodge",type:"skill",skill:{技能等级:2,类型:"格斗",功能:"躲避"}},
            {name:"Reload",type:"reload",score:0.7},
            {name:"PreBuff",type:"preBuff",score:0.4},
            {name:"Continue",type:"continue",score:0.3}];
    }
    private static function runScoring(debug:Boolean, level:Number, count:Number, record:Boolean):Object {
        _root.AI调试模式 = debug;
        _root.AI日志级别 = level;
        logCalls = logChars = 0;
        var actor:MovieClip = _root.createEmptyMovieClip("__aiScoreFixture", _root.getNextHighestDepth());
        actor.hp = 60; actor.hp满血值 = 100;
        var p:Object = personality();
        var stats:Object = {draws:0,beginCalls:0,modifyCalls:0,endCalls:0,scoredCalls:0};
        var scorer:UtilityEvaluator = new UtilityEvaluator(p);
        var scorerObject:Object = scorer;
        scorerObject._rng = {nextFloat:function():Number {
            var value:Number = ((stats.draws * 37 + 11) % 101) / 101;
            stats.draws++;
            return value;
        }};
        var mod:Object = {
            begin:function(ctx, data, scratch):Void {stats.beginCalls++; scratch.bias = ctx.frame % 3 * 0.01;},
            modify:function(c, ctx, traits, scratch):Number {stats.modifyCalls++; return scratch.bias + c.name.length * 0.001;},
            getName:function():String {return "FixtureMod";}
        };
        var post:Object = {
            begin:function(ctx, data, scratch):Void {stats.beginCalls++;},
            end:function(list, ctx, traits, scratch):Void {
                stats.endCalls++;
                for (var k:Number = 0; k < list.length; k++) {
                    if (list[k].type != "continue") list[k].score -= k * 0.013;
                }
            },
            getName:function():String {return "FixturePost";}
        };
        var pipeline:ScoringPipeline = new ScoringPipeline(scorer,[mod],[post]);
        var decisionTrace:DecisionTrace = new DecisionTrace();
        var traceObject:Object = decisionTrace;
        var originalScored:Function = traceObject.scored;
        traceObject.scored = function(c, dims, mods, posts):Void {
            stats.scoredCalls++;
            originalScored.call(this,c,dims,mods,posts);
        };
        var data = {self:actor,absdiff_x:240,xrange:300};
        var ctx = {frame:0,context:"Fixture",stance:{dimMod:[0.1,-0.1,0.05,0,0.2]},hpRatio:0.6};
        var signature:String = "";
        for (var i:Number = 0; i < count; i++) {
            ctx.frame = i;
            var list:Array = candidates();
            decisionTrace.begin("fixture",ctx,p);
            decisionTrace.setCandidateCounts(list.length,list.length);
            decisionTrace.setSourceSummary("Fixture");
            pipeline.scoreAll(list,ctx,data,actor,p,0.7,decisionTrace);
            var selected:Object = scorer.boltzmannSelect(list,0.7);
            decisionTrace.selected(selected,0.5,0.7);
            decisionTrace.flush();
            sink += selected.score;
            if (record) {
                signature += selected.name + ":";
                for (var j:Number = 0; j < list.length; j++) {
                    signature += list[j].name + "=" + list[j].score + "/" + list[j]._ew + ",";
                }
            }
        }
        var beforeEmpty:Number = stats.draws;
        check(scorer.boltzmannSelect([],0.7) == null, "empty selection " + debug + "/" + level);
        var one:Object = {name:"only",score:1};
        check(scorer.boltzmannSelect([one],0.7) === one && stats.draws == beforeEmpty,
            "empty/single selection consumes no RNG " + debug + "/" + level);
        actor.removeMovieClip();
        return {signature:signature,stats:stats,logs:logCalls,chars:logChars};
    }
    private static function testScoringFlags():Void {
        var full:Object = runScoring(true,3,24,true);
        check(full.logs == 24 && full.chars > 0, "FULL fixture exercised real formatting and log producer");
        var flags:Array = [[false,3],[true,0],[false,0],[false,1],[false,2]];
        for (var i:Number = 0; i < flags.length; i++) {
            var result:Object = runScoring(flags[i][0],flags[i][1],24,true);
            var name:String = flags[i].join("/");
            check(result.signature == full.signature, "scores/order/weights/selected action parity " + name);
            check(result.stats.draws == 24, "exact RNG count " + name);
            check(result.stats.beginCalls == 48 && result.stats.modifyCalls == 120 && result.stats.endCalls == 24,
                "modifier and post execution preserved " + name);
            if (flags[i][1] == 0) {
                check(result.logs == 0 && result.chars == 0, "OFF producer emits zero log characters " + name);
                check(result.stats.scoredCalls == 0, "OFF skips final trace-only traversal " + name);
            }
        }
    }
    private static function cacheSignature(bag:Object):String {
        if (bag == null) return "null";
        var keys:Array = [];
        for (var key:String in bag) keys.push(key);
        keys.sort();
        var result:String = "";
        for (var i:Number = 0; i < keys.length; i++) result += keys[i] + "=" + bag[keys[i]] + ";";
        return result;
    }
    private static function runWeapon(debug:Boolean, level:Number, legacy:Boolean, scenario:Number):Object {
        _root.AI调试模式 = debug; _root.AI日志级别 = level;
        estimatorCalls = logCalls = logChars = 0;
        var actor:MovieClip = _root.createEmptyMovieClip("__aiWeaponFixture",_root.getNextHighestDepth());
        actor.名字 = "fixture"; actor.hp = actor.hp满血值 = 100; actor.攻击模式 = "空手";
        if (scenario > 0) actor.刀 = {name:"fixture"};
        if (scenario > 1) {actor.手枪 = {value:{shot:0}}; actor.手枪弹匣容量 = 12;}
        if (scenario > 2) {actor.长枪 = {value:{shot:0}}; actor.长枪弹匣容量 = 30;}
        if (scenario == 4) {actor.手枪2 = {value:{shot:0}}; actor.手枪2弹匣容量 = 12;}
        actor.switches = 0;
        actor.攻击模式切换 = function(mode:String):Void {
            this.攻击模式 = mode == "手枪" && this.手枪2 ? "双枪" : mode;
            this.switches++;
            PlayerInfoProvider.invalidateDpsCache(this);
        };
        var data = {self:actor,target:null,arbiter:null,_retreatFailCount:0};
        var stance:StanceManager = new StanceManager();
        if (scenario == 5) {
            actor.攻击模式 = "长枪"; actor.长枪.value.shot = 30;
            data.target = {hp:100,hp满血值:100}; data.absdiff_x = 100;
            data.updateSelf = data.updateTarget = function():Void {};
            stance.syncStance("长枪");
        }
        var evaluator:WeaponEvaluator = new WeaponEvaluator(personality(),stance);
        var facade:Object = evaluator;
        // Frozen old behavior: before the change there was no independent post-switch warm-up.
        if (legacy) facade.warmDpsAfterSwitch = function(self:MovieClip,modes:Array):Void {};
        var scores:Array = [];
        var originalScore:Function = facade.finalModeScore;
        facade.finalModeScore = function():Number {
            var value:Number = originalScore.apply(this,arguments);
            if (this._lastWeaponSwitchFrame != _root.帧计时器.当前帧数) scores.push(arguments[1] + "=" + value);
            return value;
        };
        var frames:Array = [0,4,8,16,24,30,32,40,48,56,64,80,88,96,104];
        var signature:String = "";
        for (var i:Number = 0; i < frames.length; i++) {
            _root.帧计时器.当前帧数 = frames[i];
            if (frames[i] == 16 || frames[i] == 48) {
                actor.攻击模式 = "空手";
                PlayerInfoProvider.invalidateDpsCache(actor);
            }
            scores.length = 0;
            evaluator.evaluateWeaponMode(data);
            signature += frames[i] + ":" + actor.攻击模式 + "/" + actor.switches + "/"
                + data.xrange + "/" + data.xdistance + "/" + facade._lastWeaponSwitchFrame
                + "/" + scores.join(",") + "/" + cacheSignature(actor.估算) + "/" + estimatorCalls + "|";
        }
        var result:Object = {signature:signature,computes:estimatorCalls,switches:actor.switches,logs:logCalls};
        actor.removeMovieClip();
        return result;
    }
    private static function testWeaponFlags():Void {
        var estimator:Object = WeaponDpsEstimator;
        var oldUnarmed:Function = estimator.unarmedComboDPS;
        var oldMelee:Function = estimator.meleeComboDPS;
        var oldGun:Function = estimator.gunSustainedDPS;
        var oldReload:Function = estimator.gunReloadSeconds;
        var oldBurst:Function = estimator.gunBurstSeconds;
        estimator.unarmedComboDPS = function():Number {AIDiagnosticsTest.estimatorCalls++; return 10 + _root.帧计时器.当前帧数;};
        estimator.meleeComboDPS = function():Number {AIDiagnosticsTest.estimatorCalls++; return 60 + _root.帧计时器.当前帧数;};
        estimator.gunSustainedDPS = function(unit:MovieClip,mode:String):Number {
            AIDiagnosticsTest.estimatorCalls++;
            return (mode == "长枪" ? 180 : 120) + _root.帧计时器.当前帧数;
        };
        estimator.gunReloadSeconds = function():Number {return 1;};
        estimator.gunBurstSeconds = function():Number {return 2;};
        var witnessedOldDrift:Boolean = false;
        for (var scenario:Number = 0; scenario < 6; scenario++) {
            var oldOn:Object = runWeapon(true,3,true,scenario);
            var oldOff:Object = runWeapon(false,0,true,scenario);
            if (oldOn.signature != oldOff.signature) witnessedOldDrift = true;
            var flags:Array = [[true,3],[false,3],[true,0],[false,0]];
            for (var i:Number = 0; i < flags.length; i++) {
                var result:Object = runWeapon(flags[i][0],flags[i][1],false,scenario);
                check(result.signature == oldOn.signature, "weapon scores/cache stamps/compute count/modes parity " + scenario + "/" + flags[i].join("/"));
                if (!flags[i][0]) check(result.logs == 0, "weapon OFF has no log producer " + scenario + "/" + flags[i][1]);
            }
            if (scenario == 2) check(oldOn.switches > 0 && oldOn.computes > 0, "weapon fixture exercises actual switches and DPS cache");
        }
        check(witnessedOldDrift, "legacy debug OFF reproduces cache-timing divergence");
        var ttlActor:MovieClip = _root.createEmptyMovieClip("__aiTtlFixture",_root.getNextHighestDepth());
        estimatorCalls = 0;
        _root.帧计时器.当前帧数 = 0;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 10 && estimatorCalls == 1, "DPS cache starts on actual read frame");
        _root.帧计时器.当前帧数 = 29;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 10 && estimatorCalls == 1, "DPS cache is retained before the 30-frame boundary");
        _root.帧计时器.当前帧数 = 30;
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 40 && estimatorCalls == 2
            && ttlActor.估算._stamp_unarmed == 30, "DPS cache refreshes exactly at the 30-frame boundary");
        PlayerInfoProvider.invalidateDpsCache(ttlActor);
        check(PlayerInfoProvider.getUnarmedDPS(ttlActor) == 40 && estimatorCalls == 3, "explicit invalidation still recomputes inside the same frame");
        ttlActor.removeMovieClip();
        estimator.unarmedComboDPS = oldUnarmed; estimator.meleeComboDPS = oldMelee;
        estimator.gunSustainedDPS = oldGun; estimator.gunReloadSeconds = oldReload; estimator.gunBurstSeconds = oldBurst;
    }
    private static function benchmarkTrace():Void {
        runScoring(true,3,5,false); runScoring(false,0,5,false);
        var full:Array = []; var off:Array = [];
        for (var rep:Number = 0; rep < 5; rep++) {
            for (var lane:Number = 0; lane < 2; lane++) {
                var isFull:Boolean = ((rep + lane) % 2 == 0);
                var start:Number = getTimer();
                runScoring(isFull,isFull ? 3 : 0,80,false);
                var elapsed:Number = getTimer() - start;
                if (isFull) full.push(elapsed); else off.push(elapsed);
            }
        }
        trace("AS2_HOTPATH_BENCH ai_trace iterations=80 full_ms=" + full.join(",") + " off_ms=" + off.join(",") + " sink=" + sink);
    }

    // The real assessor consumes a controlled UnitAIData-shaped snapshot, without
    // constructing the game world, HUD, player, weapon evaluator or scheduler.
    private static function qaMercStep(threat:ThreatAssessor, snap, frame:Number, age:Number):Number {
        snap.btFrame = frame - age;
        snap.self._btFrame = snap.btFrame;
        snap.self._btCount = snap.btCount;
        snap.self._btDirX = snap.btDirX;
        snap.self._btMinETA = snap.btMinETA;
        snap.self.hp = snap.hp;
        snap.self.hp满血值 = snap.hpMax;
        threat.updateRetreatUrgency(snap, frame);
        threat.updateSpatialAwareness(snap, frame);
        return threat.getRetreatUrgency();
    }

    private static function qaMercWindow(snap):Number {
        var threat:ThreatAssessor = new ThreatAssessor({勇气:0.5});
        var value:Number = 0;
        // Distinct, fresh pressure reports at four-frame intervals. Without the
        // budget the last sample exceeds 0.40. With the budget it reaches 0.28.
        for (var i:Number = 0; i < 10; i++) {
            value = qaMercStep(threat, snap, 100 + i * 4, 0);
        }
        return value;
    }

    private static function testMercPressure():Void {
        var world:MovieClip = _root.createEmptyMovieClip("__aiMercPressure", _root.getNextHighestDepth());
        var actor:MovieClip = world.createEmptyMovieClip("subject", world.getNextHighestDepth());
        var src:MovieClip = world.createEmptyMovieClip("source", world.getNextHighestDepth());
        var wrong:MovieClip = world.createEmptyMovieClip("other", world.getNextHighestDepth());
        var foreign:MovieClip = actor.createEmptyMovieClip("outside", actor.getNextHighestDepth());
        actor.等级 = 35;
        actor.操控编号 = -1;
        actor.是否为敌人 = false;
        actor.是否为佣兵 = true;
        actor.使用人形怪AI = true;
        actor.__mercArenaOpponent = false;
        actor._btShooter = src;
        actor._qaMercCount = 1;
        actor._qaMercNear = 1;
        actor._qaMercLeft = 0;
        actor._qaMercRight = 1;
        actor._qaMercQueries = 0;
        src.hp = wrong.hp = foreign.hp = 1000;
        src.等级 = wrong.等级 = foreign.等级 = 25;
        src.是否为敌人 = wrong.是否为敌人 = foreign.是否为敌人 = true;
        var snap = {self:actor, target:src, hp:1000, hpMax:1000, btCount:1, btDirX:-1, btMinETA:0};
        var cache:Object = TargetCacheManager;
        var oldNear:Function = cache.getEnemyCountInRange;
        var oldCount:Function = cache.getEnemyCount;
        try {
            cache.getEnemyCountInRange = function(t:Object, interval:Number, leftRange:Number, rightRange:Number, excludeSelf:Boolean):Number {
                if (leftRange > 0 && rightRange > 0) return t._qaMercNear;
                return leftRange > 0 ? t._qaMercLeft : t._qaMercRight;
            };
            cache.getEnemyCount = function(t:Object, interval:Number):Number {
                if (interval == 1) t._qaMercQueries++;
                return t._qaMercCount;
            };

            var steady:Number = qaMercWindow(snap);
            check(Math.abs(steady - 0.28) < 0.00001, "merc single visible opponent at exact +10 levels");
            check(actor._qaMercQueries > 0, "merc counts all opponents with interval one");
            actor.是否为佣兵 = false;
            var original:Number = qaMercWindow(snap);
            check(original > 0.40, "unmarked humanoid retains uncapped urgency");
            actor.__mercArenaOpponent = true;
            actor.是否为敌人 = true;
            src.是否为敌人 = false;
            check(qaMercWindow(snap) == steady, "arena opponent marker works across factions");
            actor.__mercArenaOpponent = false;
            actor.是否为佣兵 = true;
            actor.是否为敌人 = false;
            src.是否为敌人 = true;
            actor.操控编号 = 0;
            check(qaMercWindow(snap) == original, "controlled unit does not get merc budget");
            actor.操控编号 = -1;

            actor._qaMercCount = 2;
            check(qaMercWindow(snap) == original, "second distant opponent rejects single-source assumption");
            actor._qaMercCount = 0;
            check(qaMercWindow(snap) == original, "unavailable opponent count is not one");
            actor._qaMercCount = 1;
            actor._qaMercNear = 2;
            check(qaMercWindow(snap) == original, "nearby crowd veto even with inconsistent total");
            actor._qaMercNear = 1;
            actor._qaMercLeft = 1;
            check(qaMercWindow(snap) > original, "encirclement still raises urgency");
            actor._qaMercLeft = 0;

            src.等级 = 26;
            var softWindow:Number = qaMercWindow(snap);
            check(softWindow > steady && softWindow < original, "nine levels give only a brief light warning budget");
            src.等级 = 31;
            check(qaMercWindow(snap) == original, "four levels do not qualify");
            src.等级 = 45;
            check(qaMercWindow(snap) == original, "stronger opponent remains uncapped");
            src.等级 = 0;
            check(qaMercWindow(snap) == original, "unknown opponent level remains uncapped");
            src.等级 = 25;
            src.hp = 0;
            check(qaMercWindow(snap) == original, "dead source is not trusted");
            src.hp = 1000;
            src.是否为敌人 = false;
            check(qaMercWindow(snap) == original, "same side is not opposing pressure");
            delete src.是否为敌人;
            check(qaMercWindow(snap) == original, "unknown side not treated as hostile");
            src.是否为敌人 = true;
            actor._btShooter = wrong;
            check(qaMercWindow(snap) == original, "source differs from current target");
            actor._btShooter = null;
            check(qaMercWindow(snap) == original, "missing source fails closed");
            actor._btShooter = snap.target = foreign;
            check(qaMercWindow(snap) == original, "source in another parent is rejected");
            actor._btShooter = snap.target = src;

            snap.hp = 600;
            check(qaMercWindow(snap) == original, "exactly sixty percent is not healthy");
            snap.hp = 601;
            check(qaMercWindow(snap) == steady, "just above sixty percent allows budget");
            snap.hp = 1000;
            snap.hpMax = 0;
            check(qaMercWindow(snap) == original, "missing hp denominator fails closed");
            snap.hpMax = 1000;
            snap.btCount = 5;
            snap.btDirX = 3;
            check(qaMercWindow(snap) > steady, "opposite directions bypass budget");
            snap.btDirX = 5;
            check(qaMercWindow(snap) == steady, "five same-direction reports qualify");
            snap.btCount = snap.btDirX = 6;
            var dense:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            check(qaMercStep(dense, snap, 80, 0) == steady, "isolated sixth report retains a budget");
            check(qaMercWindow(snap) > steady, "sustained dense pressure breaks the budget");
            snap.btCount = 1;
            snap.btDirX = 1;
            var ageCase:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            check(qaMercStep(ageCase, snap, 100, -1) == 0, "future warning ignored");
            check(qaMercStep(ageCase, snap, 104, 2) == 0, "two-frame-old warning ignored");
            check(Math.abs(qaMercStep(ageCase, snap, 108, 1) - 0.065) < 0.00001, "one-frame-old warning counted");

            // Losing 5.5% is below the existing 7.5% raw courage tolerance but
            // above the 5% memory gate. Re-entering on the same frame must not
            // age that memory. A second four-frame decay would incorrectly cap.
            var burst:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            for (var i:Number = 0; i < 10; i++) qaMercStep(burst, snap, 100 + i * 4, 0);
            snap.hp = 945;
            snap.btCount = snap.btDirX = 0;
            qaMercStep(burst, snap, 140, 0);
            snap.btCount = snap.btDirX = 1;
            var repeated:Number = qaMercStep(burst, snap, 140, 0);
            check(repeated > 0.29, "same-frame refresh keeps recent damage gate");
            check(Math.abs(qaMercStep(burst, snap, 144, 0) - steady) < 0.00001, "later frame may decay below five percent");
            snap.hp = 1000;

            var damage:ThreatAssessor = new ThreatAssessor({勇气:0.5});
            snap.btCount = snap.btDirX = 0;
            qaMercStep(damage, snap, 200, 0);
            snap.hp = 750;
            snap.btCount = snap.btDirX = 1;
            var hit:Number = qaMercStep(damage, snap, 204, 0);
            check(hit > 0.54, "real quarter-health loss and fresh cue remain additive above cap");
            var later:Number = qaMercStep(damage, snap, 248, 0);
            check(Math.abs(later - hit * 0.92) < 0.00001, "budget never erases existing urgency after memory expires");
            check(Math.abs(ThreatAssessor.budgetWarning(0.10, 0.40, 0.5) - 0.18) < 0.00001,
                "budget only clips the incoming increment");
            check(ThreatAssessor.budgetWarning(0.51, 0.30, 0.5) == 0,
                "existing urgency above cap gets no negative increment");
        } finally {
            cache.getEnemyCountInRange = oldNear;
            cache.getEnemyCount = oldCount;
            world.removeMovieClip();
        }
        check(cache.getEnemyCountInRange === oldNear && cache.getEnemyCount === oldCount, "merc cache fixture restored");
    }

    private static function qaEdgeData(actor:MovieClip, enemy:MovieClip, zPos:Number, targetZ:Number) {
        actor._x = 460;
        actor._y = actor.Z轴坐标 = zPos;
        actor.行走X速度 = 6;
        actor.状态 = "兵器行走";
        actor.是否为佣兵 = true;
        actor.__mercArenaOpponent = false;
        actor.操控编号 = -1;
        actor.是否为敌人 = false;
        actor._qaEdgeWalk = true;
        actor._qaEdgeCalls = 0;
        enemy._x = 650;
        enemy._y = enemy.Z轴坐标 = targetZ;
        enemy.hp = 100;
        enemy.是否为敌人 = true;
        var d = {self:actor, target:enemy, x:460, y:zPos, z:zPos, tx:650, ty:targetZ, tz:targetZ,
            diff_x:190, diff_z:targetZ-zPos, absdiff_x:190, absdiff_z:Math.abs(targetZ-zPos),
            xrange:100, zrange:25, targetHP:100, bndLeftDist:460, bndRightDist:1340,
            bndUpDist:zPos-230, bndDownDist:600-zPos,
            _unstuckUntilFrame:0, _unstuckX:0, _unstuckZ:0, _noProgressCount:0,
            _xNoProgressCount:0, _probeFailCount:0, _qaStuck:false};
        d.stuckProbeByCurrentPosition = function():Boolean { return this._qaStuck; };
        d.getStuckCheckCount = function():Number { return 0; };
        return d;
    }

    private static function qaEdgeStep(d, wx:Number, wz:Number, chaseFlag):Number {
        var actor:MovieClip = d.self;
        MovementResolver.clearInput(actor);
        if (chaseFlag == undefined) {
            MovementResolver.applyBoundaryAwareMovement(d, actor, wx, wz);
        } else {
            MovementResolver.applyBoundaryAwareMovement(d, actor, wx, wz, undefined, undefined, chaseFlag);
        }
        if (actor.上行 && actor.下行) return 9;
        return actor.上行 ? -1 : (actor.下行 ? 1 : 0);
    }

    private static function testMercEdge():Void {
        var world:MovieClip = _root.createEmptyMovieClip("__mercBoundaryQA", _root.getNextHighestDepth());
        var actor:MovieClip = world.createEmptyMovieClip("subject", world.getNextHighestDepth());
        var enemy:MovieClip = world.createEmptyMovieClip("foe", world.getNextHighestDepth());
        var motion:Object = Mover;
        var original:Function = motion.isDirectionWalkable;
        var oldFrame = _root.帧计时器.当前帧数;
        var oldMin = _root.Ymin;
        var oldMax = _root.Ymax;
        var hadMin:Boolean = _root.hasOwnProperty("Ymin");
        var hadMax:Boolean = _root.hasOwnProperty("Ymax");
        try {
            _root.帧计时器.当前帧数 = 100;
            _root.Ymin = 230;
            _root.Ymax = 600;
            motion.isDirectionWalkable = function(unit:MovieClip, dx:Number, dz:Number, span:Number):Boolean {
                unit._qaEdgeCalls++;
                return unit._qaEdgeWalk;
            };
            var d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, undefined) == 1, "edge omitted chase flag retains old fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, false) == 1, "edge explicit non-chase retains fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            check(qaEdgeStep(d, 0, -1, true) == -1 && actor._qaEdgeCalls > 0, "merc approaches top edge on clear probe");
            d = qaEdgeData(actor, enemy, 524, 560);
            check(qaEdgeStep(d, 1, 1, true) == 1 && actor.右行, "merc approaches bottom and keeps valid X");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            check(qaEdgeStep(d, 0, -1, true) == 1, "generic humanoid retains edge fallback");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            actor.unitAI = {type:"Hero"};
            check(qaEdgeStep(d, 0, -1, true) == -1, "autonomous Hero can pursue a live opponent at the edge");
            delete actor.unitAI;
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.是否为佣兵 = false;
            actor.__mercArenaOpponent = true;
            actor.是否为敌人 = true;
            enemy.是否为敌人 = false;
            check(qaEdgeStep(d, 0, -1, true) == -1, "arena merc can chase near top");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor.操控编号 = 0;
            check(qaEdgeStep(d, 0, -1, true) == 1, "controlled actor preserves edge margin");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._qaEdgeWalk = false;
            check(qaEdgeStep(d, 0, -1, true) == 1 && actor._qaEdgeCalls > 0, "blocked probe is not overridden");
            d = qaEdgeData(actor, enemy, 306, 270);
            d._qaStuck = true;
            check(qaEdgeStep(d, 0, -1, true) == 1 && d._unstuckUntilFrame > 100, "fresh unstuck selects old escape path");
            d = qaEdgeData(actor, enemy, 306, 270);
            d._unstuckUntilFrame = 120;
            d._unstuckZ = -1;
            check(qaEdgeStep(d, 0, -1, true) == 1, "active unstuck retains old margin");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._x = d.x = d.bndLeftDist = 65;
            d.bndRightDist = 1735;
            check(qaEdgeStep(d, -1, -1, true) == 1 && !actor.左行, "X wall veto");
            d = qaEdgeData(actor, enemy, 306, 270);
            actor._y = d.y = 301;
            d.bndUpDist = 71;
            d.bndDownDist = 299;
            check(qaEdgeStep(d, 0, -1, true) == 1, "airborne Y is not ground Z");
            d = qaEdgeData(actor, enemy, 306, 270);
            enemy.hp = d.targetHP = 0;
            check(qaEdgeStep(d, 0, -1, true) == 1, "dead target veto");
            d = qaEdgeData(actor, enemy, 306, 229);
            check(qaEdgeStep(d, 0, -1, true) == 1, "target beyond top edge veto");
            d = qaEdgeData(actor, enemy, 524, 601);
            check(qaEdgeStep(d, 0, 1, true) == -1, "target beyond bottom edge veto");
            d = qaEdgeData(actor, enemy, 306, 301);
            check(qaEdgeStep(d, 0, -1, true) == 1, "five pixel dead zone veto");
            d = qaEdgeData(actor, enemy, 306, 370);
            check(qaEdgeStep(d, 0, -1, true) == 1, "moving away from target veto");
            d = qaEdgeData(actor, enemy, 310, 270);
            check(qaEdgeStep(d, 0, -1, true) == -1, "at exactly eighty pixels original valid direction survives");
        } finally {
            motion.isDirectionWalkable = original;
            _root.帧计时器.当前帧数 = oldFrame;
            if (hadMin) _root.Ymin = oldMin;
            else delete _root.Ymin;
            if (hadMax) _root.Ymax = oldMax;
            else delete _root.Ymax;
            world.removeMovieClip();
        }
        check(motion.isDirectionWalkable === original, "edge walkability probe restored");
    }
}
