import flash.display.BitmapData;
import flash.geom.Matrix;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.KillEventComponent;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.DeathEventComponent;
import org.flashNight.arki.unit.UnitComponent.Status.ImpactStateHandler;
import org.flashNight.arki.component.Damage.DamageResult;

/** Actual published CF6 zombie timelines (敌人-CF6普通男僵尸 and 敌人-CF6女僵尸) in Antigravity专用素材.swf.
 * Initialization and outgoing damage are fixtures; no player profile or persistence is touched.
 */
class org.flashNight.arki.unit.Action.Melee.Cf6ZombieAssetTest {
    private static var library:MovieClip, driver:MovieClip;
    private static var loader:MovieClipLoader, listener:Object;
    private static var passed:Number, failed:Number, ticks:Number, ready:Boolean, finished:Boolean;
    private static var cases:Array, staticUnits:Array, randomDeathUnits:Array;
    private static var fatalLandings:Array;
    private static var airborneRangedKills:Array;
    private static var earlyDownKills:Array;
    private static var lateDownKills:Array;
    private static var thrownKills:Array;
    private static var groundMeleeKills:Array;
    private static var flyTaskFired:Number;
    private static var savedGore:Object;
    private static var links:Array = ["敌人-CF6普通男僵尸", "敌人-CF6女僵尸"];

    private static function check(ok:Boolean, name:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] Cf6ZombieAssetTest: " + name); }
    }

    private static function checkDeathEventRouting():Void {
        var saved:Object = _root.敌人属性表;
        _root.敌人属性表 = {带死亡行为: {死亡动作必播: true}, 普通单位: {}};
        var unit:MovieClip = library.createEmptyMovieClip("deathEventProbe", library.getNextHighestDepth());
        unit.兵种 = "带死亡行为";
        unit.dispatcher = new EventDispatcher();
        unit.状态改变 = function(next:String):Void { this.状态 = next; this.transitions++; };
        DeathEventComponent.initialize(unit);
        var routes:Array = [
            ["带死亡行为", "击倒", 0, false, 1], ["带死亡行为", "倒地", 0, false, 1],
            ["带死亡行为", "血腥死", 0, false, 0], ["普通单位", "倒地", 0, false, 0],
            ["带死亡行为", "倒地", 1, false, 0], ["带死亡行为", "倒地", 0, true, 0]
        ];
        for (var i:Number = 0; i < routes.length; i++) {
            var r:Array = routes[i];
            unit.兵种 = r[0]; unit.状态 = r[1]; unit.hp = r[2]; unit.respawn = r[3]; unit.transitions = 0;
            unit.Z轴坐标 = 140; unit._y = 73; unit.垂直速度 = -6;
            unit.dispatcher.publish("death", unit);
            unit.dispatcher.publish("death", unit);
            var grounded:Boolean = r[0] == "带死亡行为" && r[2] <= 0 && !r[3];
            check(unit._y == (grounded ? 140 : 73) && unit.垂直速度 == (grounded ? 0 : -6),
                  "death event position " + r);
            check(unit.transitions == r[4] && unit.状态 == (r[4] ? "血腥死" : r[1]), "death event route " + r);
        }
        unit.removeMovieClip();
        _root.敌人属性表 = saved;
    }

    public static function runAllTests():Void {
        passed = failed = ticks = 0;
        ready = finished = false;
        cases = [];
        staticUnits = [];
        randomDeathUnits = [];
        fatalLandings = [];
        airborneRangedKills = [];
        earlyDownKills = [];
        lateDownKills = [];
        thrownKills = [];
        groundMeleeKills = [];
        flyTaskFired = 0;
        savedGore = _root.血腥开关;
        library = _root.createEmptyMovieClip("__cf6ZombieLibrary", _root.getNextHighestDepth());
        driver = _root.createEmptyMovieClip("__cf6ZombieDriver", _root.getNextHighestDepth());
        library._visible = false;
        _root.gameworld = library;
        _root.暂停 = false;
        _root.控制目标 = "__no_player";
        _root.控制目标全自动 = false;
        _root.是否阴影 = true;
        _root.播放音效 = function():Void {};
        _root.发布消息 = function():Void {};
        _root.效果 = function():Void {};
        _root.add2map2 = function():Void {};
        _root.add2map = function():Void {};
        _root.初始化思考标签 = function(mc:MovieClip):Void {
            mc._name = "思考标签";
            mc.stop();
            mc._visible = false;
        };
        _root.敌人二级函数 = {
            攻击时移动: function():Void {},
            X轴追踪移动: function():Void {},
            Z轴追踪移动: function():Void {},
            计算攻击角度: function():Void {},
            固定角度移动: function():Void {}
        };
        _root.子弹区域shoot = function(
            sound:String, pellet:Number, spread:Number, effect:String,
            bulletType:String, power:Number, speed:Number, zRange:Number,
            hitEffect:String, shooterName:String, sx:Number, sy:Number,
            sz:Number, friendly:Boolean, knockdown:Number, spark:String
        ):Void {
            var actor:MovieClip = Cf6ZombieAssetTest.library[shooterName];
            if (actor != undefined && actor.fixtureCase != undefined) {
                Cf6ZombieAssetTest.capture({
                    fixtureCase: actor.fixtureCase,
                    子弹种类: bulletType,
                    子弹威力: power,
                    Z轴攻击范围: zRange,
                    击倒率: knockdown
                });
            }
        };
        _root.初始化敌人模板 = function():Void {
            this.hp = this.hp满血值 = 1000;
            this.mp = 0;
            this.空手攻击力 = 100;
            this.等级 = 30;
            this.状态 = "空手站立";
            this.攻击模式 = "空手";
            this.方向 = "右";
            this.攻击目标 = "无";
            this.Z轴坐标 = this._y = 200;
            this._x = 200;
            this.fixtureDone = 0;
            this.fixtureDeaths = 0;
            this.fixtureAttackMoves = 0;
            this.fixtureSoundConfigured = false;
            this.倒地 = this.浮空 = this.硬直中 = false;
            this.swapDepths = function():Void {};
            this.行走 = function():Void {};
            this.击飞浮空 = function():Void { this.fixtureAirborne = true; };
            this.击飞倒地 = function():Void {
                this._y = this.Z轴坐标;
                this.垂直速度 = 0;
                this.倒地 = true;
                this.fixtureGrounded = true;
            };
            this.移动 = function(dir:String, speed:Number):Void {
                if (dir == this.方向 && (speed == 5 || speed == 25)) {
                    this.fixtureAttackMoves++;
                }
            };
            this.配置音效 = function(soundType:String, targetRef:MovieClip):Void {
                if (soundType == "僵尸" && targetRef === this) {
                    this.fixtureSoundConfigured = true;
                }
            };
            this.方向改变 = function(dir:String):Void {
                this.方向 = dir;
                if (this.man) this.man._xscale = dir == "左" ? -100 : 100;
            };
            this.状态改变 = function(next:String):Void {
                this.状态 = next;
                this.gotoAndStop(next);
                if (this.man) this.man._xscale = this.方向 == "左" ? -100 : 100;
            };
            this.动画完毕 = function():Void {
                this.fixtureDone++;
                this.man.stop();
            };
            this.死亡检测 = function():Void {
                if (this.fixtureDeaths == 0) this.fixtureFirstDeathFrame = this.man._currentframe;
                this.fixtureDeaths++;
                if (this.状态 == "血腥死" || this.hp <= 0) {
                    this.man.stop();
                }
            };
            this.stop();
        };
        listener = {
            onLoadInit: function(mc:MovieClip):Void {
                Cf6ZombieAssetTest.loaded(mc);
            },
            onLoadError: function(mc:MovieClip, error:String):Void {
                Cf6ZombieAssetTest.check(false, "load " + error);
                Cf6ZombieAssetTest.finish();
            }
        };
        loader = new MovieClipLoader();
        loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/new/Antigravity专用素材.swf", library), "load actual published Antigravity专用素材.swf");
        driver.onEnterFrame = function():Void {
            Cf6ZombieAssetTest.tick();
        };
    }

    private static function loaded(mc:MovieClip):Void {
        mc.stop();
        var states:Array = ["空手站立", "空手行走", "空手跑", "躲闪", "击倒", "被投"];
        var moves:Array = ["attack", "hit0", "hit1", "down", "death0", "death1", "death2"];
        var expectedShots:Array = [2, 0, 0, 0, 0, 0, 0];
        for (var v:Number = 0; v < 2; v++) {
            for (var g:Number = 0; g < 2; g++) {
                var landing:MovieClip = library.attachMovie(links[v], "cf6LethalLanding_" + v + "_" + g, library.getNextHighestDepth(), {fixtureCase: -1});
                check(landing != null, "attach lethal landing " + links[v]);
                fatalLandings.push({unit: landing, gore: g == 1, firstDownCheck: v == 0 ? 11 : 25});
            }
            var airRanged:MovieClip = library.attachMovie(links[v], "cf6AirborneRanged_" + v, library.getNextHighestDepth(), {fixtureCase: -1});
            check(airRanged != null, "attach airborne ranged probe " + links[v]);
            airborneRangedKills.push({unit: airRanged, variant: v, firstDownCheck: v == 0 ? 11 : 25});

            var earlyDown:MovieClip = library.attachMovie(links[v], "cf6EarlyDownKill_" + v, library.getNextHighestDepth(), {fixtureCase: -1});
            check(earlyDown != null, "attach early-down kill probe " + links[v]);
            earlyDownKills.push({unit: earlyDown, variant: v, firstDownCheck: v == 0 ? 11 : 25, downWindow: v == 0 ? 15 : 29});

            var lateDown:MovieClip = library.attachMovie(links[v], "cf6LateDownKill_" + v, library.getNextHighestDepth(), {fixtureCase: -1});
            check(lateDown != null, "attach late-down kill probe " + links[v]);
            lateDownKills.push({unit: lateDown, variant: v, downWindow: v == 0 ? 15 : 29, jumpFrame: v == 0 ? 35 : 45});

            var thrownKill:MovieClip = library.attachMovie(links[v], "cf6ThrownKill_" + v, library.getNextHighestDepth(), {fixtureCase: -1});
            check(thrownKill != null, "attach thrown kill probe " + links[v]);
            thrownKills.push({unit: thrownKill, variant: v});

            var groundKill:MovieClip = library.attachMovie(links[v], "cf6GroundMeleeKill_" + v, library.getNextHighestDepth(), {fixtureCase: -1});
            check(groundKill != null, "attach ground melee kill probe " + links[v]);
            groundMeleeKills.push({unit: groundKill, variant: v});

            for (var si:Number = 0; si < states.length; si++) {
                var staticUnit:MovieClip = library.attachMovie(links[v], "cf6Static_" + v + "_" + si, library.getNextHighestDepth(), {fixtureCase: -1});
                check(staticUnit != null, "attach static probe " + links[v] + " " + states[si]);
                staticUnits.push({unit: staticUnit, variant: v, state: states[si]});
            }
            for (var facing:Number = 0; facing < 2; facing++) {
                for (var j:Number = 0; j < moves.length; j++) {
                    add(v, facing, moves[j], expectedShots[j]);
                }
            }
        }
        for (var rd:Number = 0; rd < 36; rd++) {
            var randUnit:MovieClip = library.attachMovie(links[1], "cf6FemaleRandDeath_" + rd, library.getNextHighestDepth(), {fixtureCase: -1});
            check(randUnit != null, "attach female random death probe " + rd);
            randomDeathUnits.push(randUnit);
        }
        ready = true;
        ticks = 0;
    }

    private static function add(variant:Number, facing:Number, move:String, expected:Number):Void {
        var index:Number = cases.length;
        var actor:MovieClip = library.attachMovie(links[variant], "cf6Case" + index, library.getNextHighestDepth(), {fixtureCase: index});
        check(actor != null, "attach " + links[variant] + " / " + move + " / " + facing);
        cases.push({
            actor: actor,
            variant: variant,
            facing: facing,
            move: move,
            expected: expected,
            shots: 0,
            powerOk: true,
            rangeOk: true,
            knockdownOk: true
        });
    }

    private static function capture(p:Object):Void {
        var c:Object = cases[p.fixtureCase];
        if (c == undefined) return;
        c.shots++;
        if (p.子弹威力 != 100) c.powerOk = false;
        if (p.Z轴攻击范围 != 30) c.rangeOk = false;
        if (p.击倒率 != 10) c.knockdownOk = false;
    }

    private static function checkVectorRender(actor:MovieClip, key:String):Void {
        var source:MovieClip = actor.man;
        var b:Object = source.getBounds(source);
        check(b.xMax > b.xMin && b.yMax > b.yMin, "nonempty native bounds " + key);
        var scale:Number = Math.min(200 / (b.xMax - b.xMin), 200 / (b.yMax - b.yMin));
        var m:Matrix = new Matrix(scale, 0, 0, scale, 10 - b.xMin * scale, 10 - b.yMin * scale);
        var bd:BitmapData = new BitmapData(220, 220, true, 0);
        bd.draw(source, m);
        var visible:Number = 0;
        for (var y:Number = 0; y < 220; y += 3) {
            for (var x:Number = 0; x < 220; x += 3) {
                if ((bd.getPixel32(x, y) >>> 24) > 128) visible++;
            }
        }
        check(visible > 200, "actual Flash vector pixels " + key + " (" + visible + ")");
        bd.dispose();

        // Also rasterize in actor space (ground at y = 180) to prove upper body AND lower body (legs/boots) are visibly rendered
        var actorBd:BitmapData = new BitmapData(200, 200, true, 0);
        var actorMat:Matrix = new Matrix(1, 0, 0, 1, 100 + source._x, 180 + source._y);
        actorBd.draw(source, actorMat);
        var upperPixels:Number = 0;
        var lowerPixels:Number = 0;
        for (var ay:Number = 65; ay <= 125; ay += 2) {
            for (var ax:Number = 40; ax <= 160; ax += 2) {
                if ((actorBd.getPixel32(ax, ay) >>> 24) > 128) upperPixels++;
            }
        }
        for (var ly:Number = 140; ly <= 178; ly += 2) {
            for (var lx:Number = 40; lx <= 160; lx += 2) {
                if ((actorBd.getPixel32(lx, ly) >>> 24) > 128) lowerPixels++;
            }
        }
        check(upperPixels > 30, "upper body raster pixels " + key + " (" + upperPixels + ")");
        check(lowerPixels > 25, "lower body leg/boot raster pixels " + key + " (" + lowerPixels + ")");
        actorBd.dispose();
    }

    private static function tick():Void {
        if (finished) return;
        ticks++;
        if (!ready) {
            if (ticks > 300) {
                check(false, "load timeout");
                finish();
            }
            return;
        }
        if (ticks == 3) {
            _root.血腥开关 = true;
            for (var si:Number = 0; si < staticUnits.length; si++) {
                var sp:Object = staticUnits[si];
                var u:MovieClip = sp.unit;
                if (sp.state == "空手站立") {
                    check(u.fixtureSoundConfigured === true, "zombie sound config called with explicit target " + links[sp.variant]);
                }
                u.状态改变(sp.state);
            }
            // Launch all 28 timeline cases (2 variants * 2 facings * 7 moves)
            for (var i:Number = 0; i < cases.length; i++) {
                var c:Object = cases[i];
                var actor:MovieClip = c.actor;
                actor.fixtureDone = 0;
                actor.fixtureDeaths = 0;
                actor.fixtureAttackMoves = 0;
                c.shots = 0;
                c.powerOk = c.rangeOk = c.knockdownOk = true;
                actor.方向改变(c.facing == 0 ? "右" : "左");
                if (c.move == "attack") {
                    actor.状态改变("空手攻击");
                } else if (c.move.substr(0, 3) == "hit") {
                    actor.状态改变("被击");
                    actor.man.gotoAndPlay("a" + c.move.substr(3));
                } else if (c.move == "down") {
                    actor.状态改变("倒地");
                } else if (c.move.substr(0, 5) == "death") {
                    actor.状态改变("血腥死");
                    actor.man.gotoAndPlay("a" + c.move.substr(5));
                }
            }
            for (var rdLaunch:Number = 0; rdLaunch < randomDeathUnits.length; rdLaunch++) {
                var ruLaunch:MovieClip = randomDeathUnits[rdLaunch];
                ruLaunch.fixtureDone = 0;
                ruLaunch.fixtureDeaths = 0;
                ruLaunch.方向改变("右");
                ruLaunch.状态改变("血腥死");
            }
            var lethalBullet:MovieClip = library.createEmptyMovieClip("cf6LethalBullet", library.getNextHighestDepth());
            lethalBullet.击倒率 = 0;
            lethalBullet.水平击退速度 = 0;
            lethalBullet.垂直击退速度 = 0;
            for (var gm:Number = 0; gm < groundMeleeKills.length; gm++) {
                var groundUnit:MovieClip = groundMeleeKills[gm].unit;
                groundUnit.dispatcher = new EventDispatcher();
                groundUnit.状态改变("空手站立");
                groundUnit.浮空 = false;
                groundUnit.倒地 = false;
                groundUnit.hp = 0;
                ImpactStateHandler.handleImpactState(groundUnit, lethalBullet, new DamageResult(), "右", true);
            }
            var wheel:EnhancedCooldownWheel = EnhancedCooldownWheel.I();
            for (var tk:Number = 0; tk < thrownKills.length; tk++) {
                var thrownUnit:MovieClip = thrownKills[tk].unit;
                thrownUnit.dispatcher = new EventDispatcher();
                thrownUnit.状态改变("被投");
                thrownUnit.浮空 = false;
                thrownUnit.倒地 = false;
                thrownUnit.硬直中 = true;
                thrownUnit._y = 135;
                thrownUnit.垂直速度 = -9;
                thrownUnit.hp = 0;
                var activeBefore:Number = wheel.getActiveTaskCount();
                thrownUnit.flyID = wheel.addTask(function():Void { Cf6ZombieAssetTest.flyTaskFired++; }, 33, true);
                check(thrownUnit.flyID != null && wheel.getActiveTaskCount() == activeBefore + 1,
                    "thrown kill fixture registers real flyID task " + tk);
                KillEventComponent.onKill(thrownUnit);
                check(thrownUnit.flyID == null && wheel.getActiveTaskCount() == activeBefore,
                    "grounded/thrown death clears residual flyID via _global wheel " + tk);
            }
            for (var n:Number = 0; n < fatalLandings.length; n++) {
                var falling:MovieClip = fatalLandings[n].unit;
                falling.状态改变("击倒");
                falling.浮空 = true;
                falling.hp = 0;
                ImpactStateHandler.handleImpactState(falling, lethalBullet, new DamageResult(), "右", true);
                check(falling.状态 == "击倒", "airborne lethal hit stays in flight until landing " + n);
            }
            for (var ar:Number = 0; ar < airborneRangedKills.length; ar++) {
                var airUnit:MovieClip = airborneRangedKills[ar].unit;
                airUnit.dispatcher = new EventDispatcher();
                airUnit.状态改变("击倒");
                airUnit.浮空 = true;
                airUnit.hp = 0;
                airUnit.垂直速度 = -8;
                // Real engine order: BulletQueueProcessor dispatches hit before kill.
                ImpactStateHandler.handleImpactState(airUnit, lethalBullet, new DamageResult(), "右", true);
                KillEventComponent.onKill(airUnit);
            }
            for (var ed:Number = 0; ed < earlyDownKills.length; ed++) {
                var edUnit:MovieClip = earlyDownKills[ed].unit;
                edUnit.dispatcher = new EventDispatcher();
                edUnit.状态改变("倒地");
            }
            for (var ld:Number = 0; ld < lateDownKills.length; ld++) {
                var ldUnit:MovieClip = lateDownKills[ld].unit;
                ldUnit.dispatcher = new EventDispatcher();
                ldUnit.状态改变("倒地");
            }
        }
        if (ticks == 6 || ticks == 12) {
            _root.血腥开关 = ticks == 6;
            for (var l:Number = 0; l < fatalLandings.length; l++) {
                var arrival:Object = fatalLandings[l];
                if (arrival.gore != _root.血腥开关) continue;
                arrival.unit.浮空 = false;
                arrival.unit.状态改变("倒地");
            }
            if (ticks == 6) {
                for (var arl:Number = 0; arl < airborneRangedKills.length; arl++) {
                    var arUnit:MovieClip = airborneRangedKills[arl].unit;
                    arUnit.浮空 = false;
                    arUnit.状态改变("倒地");
                }
                for (var edk:Number = 0; edk < earlyDownKills.length; edk++) {
                    var edEntry:Object = earlyDownKills[edk];
                    var edTarget:MovieClip = edEntry.unit;
                    check(edTarget.倒地 === true && edTarget.man._currentframe > 0 && edTarget.man._currentframe < edEntry.downWindow,
                        "early-down kill probe is inside pre-corpse window " + edk);
                    edTarget.hp = 0;
                    KillEventComponent.onKill(edTarget);
                    check(edTarget.状态 == "倒地", "early-down non-hit kill stays in down state until settled frame " + edk);
                }
                for (var ldj:Number = 0; ldj < lateDownKills.length; ldj++) {
                    var ldJump:Object = lateDownKills[ldj];
                    ldJump.unit.man.gotoAndPlay(ldJump.jumpFrame);
                }
            }
        }
        if (ticks == 8) {
            _root.血腥开关 = true;
            for (var ldk:Number = 0; ldk < lateDownKills.length; ldk++) {
                var ldEntry:Object = lateDownKills[ldk];
                var ldTarget:MovieClip = ldEntry.unit;
                check(ldTarget.状态 == "倒地" && ldTarget.倒地 === true && ldTarget.man._currentframe >= ldEntry.downWindow,
                    "late-down kill probe is in get-up phase past corpse window " + ldk + " (f=" + ldTarget.man._currentframe + ")");
                ldTarget.hp = 0;
                ldTarget._y = 140;
                KillEventComponent.onKill(ldTarget);
                check(ldTarget.状态 == "血腥死" && ldTarget.倒地 === false && ldTarget._y == ldTarget.Z轴坐标,
                    "late-down kill past corpse window enters standing death without loop trap " + ldk);
            }
        }
        if (ticks == 4) {
            for (var sj:Number = 0; sj < staticUnits.length; sj++) {
                var spCheck:Object = staticUnits[sj];
                var uCheck:MovieClip = spCheck.unit;
                check(uCheck.man != undefined && uCheck.man._width > 0 && uCheck.man._height > 0, links[spCheck.variant] + " state " + spCheck.state + " has man clip");
                if (spCheck.state == "空手站立") {
                    checkVectorRender(uCheck, spCheck.variant == 0 ? "cf6-male-zombie" : "cf6-female-zombie");
                } else if (spCheck.state == "击倒") {
                    check(uCheck.fixtureAirborne === true, links[spCheck.variant] + " knockdown onLoad callback");
                }
            }
            var hitA0:Number = 0;
            var hitA1:Number = 0;
            var hitA2:Number = 0;
            for (var rdFrame:Number = 0; rdFrame < randomDeathUnits.length; rdFrame++) {
                var ruFrame:MovieClip = randomDeathUnits[rdFrame];
                var cf:Number = ruFrame.man._currentframe;
                check(cf >= 1 && cf <= 191, "female natural death frame in range " + rdFrame + " (" + cf + ")");
                if (cf <= 79) hitA0++;
                else if (cf <= 148) hitA1++;
                else hitA2++;
            }
            check(hitA0 > 0 && hitA1 > 0 && hitA2 > 0, "female natural onLoad hits all branches a0=" + hitA0 + " a1=" + hitA1 + " a2=" + hitA2);
            for (var gmc:Number = 0; gmc < groundMeleeKills.length; gmc++) {
                var gmUnit:MovieClip = groundMeleeKills[gmc].unit;
                check(gmUnit.状态 == "血腥死" && gmUnit.fixtureAirborne !== true,
                    "grounded lethal hit enters native death animation " + gmc);
            }
            for (var tkc:Number = 0; tkc < thrownKills.length; tkc++) {
                var tkUnit:MovieClip = thrownKills[tkc].unit;
                check(tkUnit.状态 == "血腥死" && tkUnit._y == tkUnit.Z轴坐标 && tkUnit.垂直速度 == 0
                    && tkUnit.浮空 === false && tkUnit.倒地 === false && tkUnit.硬直中 === false && tkUnit.flyID == null,
                    "thrown kill grounds body and enters native death animation " + tkc);
            }
            for (var arc:Number = 0; arc < airborneRangedKills.length; arc++) {
                var arCheck:MovieClip = airborneRangedKills[arc].unit;
                check(arCheck.状态 == "击倒" && arCheck.浮空 === true && arCheck._killed === true && arCheck.垂直速度 == 0,
                    "airborne ranged hit+kill stays in knockdown fall instead of mid-air standing death " + arc);
            }
        }
        if (ticks == 105) {
            checkDeathEventRouting();
            for (var fl:Number = 0; fl < fatalLandings.length; fl++) {
                var landed:Object = fatalLandings[fl];
                check(landed.unit.状态 == "倒地" && landed.unit.fixtureDeaths == 1
                    && landed.unit.fixtureFirstDeathFrame == landed.firstDownCheck
                    && landed.unit.man._currentframe == landed.firstDownCheck,
                    "airborne lethal landing settles on grounded prone pose regardless of gore " + fl
                    + " (gore=" + landed.gore + ", state=" + landed.unit.状态 + ", frame=" + landed.unit.fixtureFirstDeathFrame + ")");
            }
            for (var arf:Number = 0; arf < airborneRangedKills.length; arf++) {
                var arFin:Object = airborneRangedKills[arf];
                check(arFin.unit.状态 == "倒地" && arFin.unit.fixtureDeaths == 1
                    && arFin.unit.fixtureFirstDeathFrame == arFin.firstDownCheck
                    && arFin.unit.man._currentframe == arFin.firstDownCheck,
                    "airborne ranged kill settles on grounded prone pose after landing " + arf);
            }
            for (var edf:Number = 0; edf < earlyDownKills.length; edf++) {
                var edFin:Object = earlyDownKills[edf];
                check(edFin.unit.状态 == "倒地" && edFin.unit.fixtureDeaths == 1
                    && edFin.unit.fixtureFirstDeathFrame == edFin.firstDownCheck
                    && edFin.unit.man._currentframe == edFin.firstDownCheck,
                    "early-down non-hit kill settles on grounded prone pose " + edf);
            }
            for (var ldf:Number = 0; ldf < lateDownKills.length; ldf++) {
                var ldFin:MovieClip = lateDownKills[ldf].unit;
                check(ldFin.状态 == "血腥死" && ldFin.fixtureDeaths == 1 && ldFin.man._width > 0 && ldFin.man._height > 0,
                    "late-down kill finishes one native death branch " + ldf);
            }
            for (var tkf:Number = 0; tkf < thrownKills.length; tkf++) {
                var tkFin:MovieClip = thrownKills[tkf].unit;
                check(tkFin.状态 == "血腥死" && tkFin.fixtureDeaths == 1 && tkFin.flyID == null
                    && tkFin.man._width > 0 && tkFin.man._height > 0,
                    "thrown kill finishes one native death branch " + tkf);
            }
            check(flyTaskFired == 0, "cleared residual flyID tasks never fire (" + flyTaskFired + ")");
            for (var gmf:Number = 0; gmf < groundMeleeKills.length; gmf++) {
                var gmFin:MovieClip = groundMeleeKills[gmf].unit;
                check(gmFin.状态 == "血腥死" && gmFin.fixtureDeaths == 1 && gmFin.man._width > 0 && gmFin.man._height > 0,
                    "grounded lethal hit finishes one native death branch " + gmf);
            }
            for (var k:Number = 0; k < cases.length; k++) {
                var item:Object = cases[k];
                var act:MovieClip = item.actor;
                check(item.shots == item.expected, "actual emission " + k + " " + item.move + " = " + item.shots + " / " + item.expected);
                check(item.powerOk && item.rangeOk && item.knockdownOk, "hitbox contract " + k + " " + item.move);
                if (item.move == "attack") {
                    check(act.fixtureAttackMoves >= 1, "attack lunge move called " + k);
                    check(act.fixtureDone == 1, "attack terminal callback " + k);
                } else if (item.move.substr(0, 3) == "hit") {
                    check(act.fixtureDone == 1, "hit terminal callback " + k + " " + item.move);
                } else if (item.move == "down") {
                    check(act.fixtureGrounded === true, "down onLoad callback " + k);
                    check(act.fixtureDeaths == 2, "down death-check callbacks " + k + " = " + act.fixtureDeaths);
                    check(act.fixtureDone == 1, "down terminal callback " + k);
                } else if (item.move.substr(0, 5) == "death") {
                    check(act.fixtureDeaths == 1, "death terminal callback " + k + " " + item.move + " = " + act.fixtureDeaths);
                }
                check(act.man._width > 0 && act.man._height > 0, "body persists through terminal frame " + k + " " + item.move);
            }
            for (var rdEnd:Number = 0; rdEnd < randomDeathUnits.length; rdEnd++) {
                var ruEnd:MovieClip = randomDeathUnits[rdEnd];
                check(ruEnd.fixtureDeaths == 1, "female natural death terminal callback " + rdEnd + " = " + ruEnd.fixtureDeaths);
                check(ruEnd.man._width > 0 && ruEnd.man._height > 0, "female natural death body persists " + rdEnd);
            }
            finish();
        }
    }

    private static function finish():Void {
        if (finished) return;
        finished = true;
        _root.血腥开关 = savedGore;
        delete driver.onEnterFrame;
        if (loader != null) loader.removeListener(listener);
        trace("Cf6ZombieAssetTest: " + passed + " passed, " + failed + " failed; " + cases.length + " actual timeline cases");
        library.removeMovieClip();
        driver.removeMovieClip();
        _root.cf6ZombieAssetComplete();
    }
}
