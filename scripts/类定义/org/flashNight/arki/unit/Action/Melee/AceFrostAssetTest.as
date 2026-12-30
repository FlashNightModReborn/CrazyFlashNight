/** #610 实际发布 阿特拉斯素材.swf 回归：杰克霜精 20% 变身 / 同屏上限 3 只 / 王牌霜精三招召唤冰块。 */
class org.flashNight.arki.unit.Action.Melee.AceFrostAssetTest {
    private static var library:MovieClip, driver:MovieClip;
    private static var loader:MovieClipLoader, listener:Object;
    private static var passed:Number, failed:Number, ticks:Number;
    private static var phase:Number, waitTicks:Number, finished:Boolean;
    private static var rateCalls:Array, loadedSpawns:Array, iceSummons:Array;
    private static var forceRateResult:Boolean;
    private static var origAttachMovie:Function;
    private static var jackRefs:Array, aceRefs:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] AceFrostAssetTest: " + label); }
    }

    public static function runAllTests():Void {
        passed = failed = ticks = phase = waitTicks = 0;
        finished = false;
        rateCalls = [];
        loadedSpawns = [];
        iceSummons = [];
        jackRefs = [];
        aceRefs = [];
        forceRateResult = true;

        library = _root.createEmptyMovieClip("__aceFrostLib", _root.getNextHighestDepth());
        driver = _root.createEmptyMovieClip("__aceFrostDriver", _root.getNextHighestDepth());
        library._visible = false;

        _root.gameworld = library;
        _root.暂停 = false;
        _root.控制目标 = "__no_player";
        _root.是否阴影 = false;
        _root.敌人死亡计数 = 0;
        _root.播放音效 = function():Void {};
        _root.发布消息 = function():Void {};
        _root.效果 = function():Void {};
        _root.add2map = function():Void {};
        _root.敌人函数 = { 释放波次计数:function():Void {} };
        _root.子弹属性初始化 = function(mc:MovieClip):Object { return { 区域定位area:mc.area }; };
        _root.子弹区域shoot传递 = function():Void {};

        _root.成功率 = function(pct:Number):Boolean {
            AceFrostAssetTest.onRateCall(pct);
            return AceFrostAssetTest.getForceRateResult();
        };

        _root.加载游戏世界人物 = function(kind:String, name:String, depth:Number, initObj:Object):MovieClip {
            return AceFrostAssetTest.onSpawnWorldUnit(kind, name, depth, initObj);
        };

        _root.初始化敌人模板 = function():Void {
            if (this.hp满血值 == undefined) this.hp满血值 = 1000;
            if (this.hp == undefined) this.hp = this.hp满血值;
            this.mp = 0;
            this.空手攻击力 = 200;
            if (this.等级 == undefined) this.等级 = 30;
            this.状态 = "空手站立";
            this.攻击模式 = "空手";
            this.方向 = "右";
            this.攻击目标 = "heroTarget";
            this.行走X速度 = 5;
            this.Z轴坐标 = this._y;
            this.是否为敌人 = true;
            this.倒地 = this.浮空 = this.硬直中 = this.刚体 = false;
            this.x轴攻击范围 = 120;
            this.y轴攻击范围 = 30;
            this.swapDepths = function():Void {};
            this.行走 = function():Void {};
            this.移动 = function():Void {};
            this.计算经验值 = function():Void {};
            this.方向改变 = function(d:String):Void { this.方向 = d; };
            this.状态改变 = function(s:String):Void {
                this.状态 = s;
                this.gotoAndStop(s);
            };
            this.动画完毕 = function():Void {
                this.fixtureDone = Number(this.fixtureDone || 0) + 1;
                this.状态改变(this.hp <= 0 ? "血腥死" : this.攻击模式 + "站立");
                this.倒地 = false;
            };
            this.stop();
        };

        listener = {
            onLoadInit:function(mc:MovieClip):Void { AceFrostAssetTest.onSwfLoaded(mc); },
            onLoadError:function(mc:MovieClip, err:String):Void {
                AceFrostAssetTest.check(false, "load 阿特拉斯素材.swf failed: " + err);
                AceFrostAssetTest.finish();
            }
        };
        loader = new MovieClipLoader();
        loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/new/阿特拉斯素材.swf", library), "load published 阿特拉斯素材.swf");
        driver.onEnterFrame = function():Void { AceFrostAssetTest.tick(); };
    }

    public static function onRateCall(pct:Number):Void {
        rateCalls.push(pct);
    }

    public static function getForceRateResult():Boolean {
        return forceRateResult;
    }

    public static function onSpawnWorldUnit(kind:String, name:String, depth:Number, initObj:Object):MovieClip {
        loadedSpawns.push({ kind:kind, name:name, displayName:initObj.名字, isAceFlag:initObj.__是王牌霜精, x:initObj._x, y:initObj._y });
        var mc:MovieClip = origAttachMovie.call(library, kind, name, depth, initObj);
        if (mc != undefined) {
            mc.兵种 = kind;
            mc.hp满血值 = 19522;
            mc.hp = 19522;
        }
        return mc;
    }

    public static function onSwfLoaded(mc:MovieClip):Void {
        origAttachMovie = library.attachMovie;
        library.attachMovie = function(id:String, name:String, depth:Number, initObj:Object):MovieClip {
            if (id == "敌人-冰水晶" || id == "敌人-特殊冰块") {
                AceFrostAssetTest.recordIceSummon(id, name, initObj);
                return null;
            }
            return AceFrostAssetTest.callOrigAttach(id, name, depth, initObj);
        };
        // Create living hero target in gameworld
        var target:MovieClip = library.createEmptyMovieClip("heroTarget", library.getNextHighestDepth());
        target._x = 420;
        target._y = 360;
        target.Z轴坐标 = 360;
        target.hp = 5000;
        target.hp满血值 = 5000;

        phase = 1;
        waitTicks = 0;
    }

    public static function callOrigAttach(id:String, name:String, depth:Number, initObj:Object):MovieClip {
        return origAttachMovie.call(library, id, name, depth, initObj);
    }

    public static function recordIceSummon(id:String, name:String, initObj:Object):Void {
        iceSummons.push({
            kind:id,
            name:name,
            x:initObj._x,
            y:initObj._y,
            source:initObj.产生源,
            hostile:initObj.是否为敌人
        });
    }

    private static function clearTestUnits():Void {
        var i:Number;
        for (i = 0; i < jackRefs.length; i++) {
            if (jackRefs[i] != undefined) jackRefs[i].removeMovieClip();
        }
        for (i = 0; i < aceRefs.length; i++) {
            if (aceRefs[i] != undefined) aceRefs[i].removeMovieClip();
        }
        jackRefs = [];
        aceRefs = [];
        for (var k:String in library) {
            var u = library[k];
            if (typeof u == "movieclip" && k != "heroTarget") {
                u.removeMovieClip();
            }
        }
    }

    private static function spawnJack(name:String, customRate):MovieClip {
        var init:Object = { _x:200, _y:360, Z轴坐标:360, 等级:30, 名字:"杰克霜精", 是否为敌人:true, 身高:170, 兵种:"敌人-杰克霜精" };
        if (customRate !== undefined) init.可变身概率 = customRate;
        var u:MovieClip = origAttachMovie.call(library, "敌人-杰克霜精", name, library.getNextHighestDepth(), init);
        u.hp满血值 = 500;
        u.hp = 500;
        jackRefs.push(u);
        return u;
    }

    private static function spawnAce(name:String, hpVal:Number):MovieClip {
        var init:Object = { _x:260, _y:360, Z轴坐标:360, 等级:30, 名字:"王牌霜精", 是否为敌人:true, 身高:170, 兵种:"敌人-王牌霜精" };
        var u:MovieClip = origAttachMovie.call(library, "敌人-王牌霜精", name, library.getNextHighestDepth(), init);
        u.hp满血值 = 1000;
        u.hp = hpVal;
        aceRefs.push(u);
        return u;
    }

    private static function countSummons(kind:String, sourceName:String):Number {
        var n:Number = 0;
        for (var i:Number = 0; i < iceSummons.length; i++) {
            var s:Object = iceSummons[i];
            if (s.kind == kind && (sourceName == null || s.source == sourceName)) n++;
        }
        return n;
    }

    public static function tick():Void {
        if (finished) return;
        ticks++;
        if (ticks > 900) {
            check(false, "timeout at phase " + phase);
            finish();
            return;
        }

        // Phase 1: Default 20% rate + explicit 0 disable check
        if (phase == 1) {
            rateCalls = [];
            forceRateResult = false;
            var jDefault:MovieClip = spawnJack("jack_default", undefined);
            var jZero:MovieClip = spawnJack("jack_zero", 0);
            jDefault.hp = 0;
            jDefault.gotoAndStop("血腥死");
            jZero.hp = 0;
            jZero.gotoAndStop("血腥死");
            phase = 2;
            waitTicks = 0;
            return;
        }
        if (phase == 2) {
            waitTicks++;
            if (waitTicks < 2) return;
            check(rateCalls.length == 1, "only default jack queried successRate (zero skipped), got " + rateCalls.length);
            check(rateCalls[0] == 20, "default transform rate is 20%, got " + rateCalls[0]);
            check(library.jack_default.__王牌霜精变身中 !== true, "failed roll does not mark transforming");
            check(library.jack_zero.__王牌霜精变身中 !== true, "rate=0 does not mark transforming");
            clearTestUnits();
            // Phase 3: 6 concurrent jacks die with forceRateResult=true -> only 3 enter transforming!
            rateCalls = [];
            loadedSpawns = [];
            forceRateResult = true;
            for (var i:Number = 0; i < 6; i++) {
                var jk:MovieClip = spawnJack("jack_cap_" + i, undefined);
                jk.hp = 0;
                jk.gotoAndStop("血腥死");
            }
            phase = 3;
            waitTicks = 0;
            return;
        }
        if (phase == 3) {
            waitTicks++;
            if (waitTicks < 3) return;
            var transformingCount:Number = 0;
            var i3:Number;
            for (i3 = 0; i3 < 6; i3++) {
                var jc:MovieClip = library["jack_cap_" + i3];
                if (jc != undefined && jc.__王牌霜精变身中 === true) {
                    transformingCount++;
                    // Find the death animation child clip (_totalframes >= 189) and fast-forward to F188 (1-based 189)
                    for (var ck:String in jc) {
                        var ch = jc[ck];
                        if (typeof ch == "movieclip" && ch._totalframes >= 189) {
                            ch.gotoAndPlay(188);
                            break;
                        }
                    }
                }
            }
            check(transformingCount == 3, "concurrent transform cap strictly allows 3 of 6 jacks, got " + transformingCount);
            phase = 4;
            waitTicks = 0;
            return;
        }
        if (phase == 4) {
            waitTicks++;
            if (waitTicks < 6) return;
            check(loadedSpawns.length == 3, "exactly 3 Ace Frosts spawned at F188, got " + loadedSpawns.length);
            if (loadedSpawns.length > 0) {
                check(loadedSpawns[0].kind == "敌人-王牌霜精", "spawned kind is 敌人-王牌霜精");
                check(loadedSpawns[0].displayName == "王牌霜精", "transformed display name upgraded to 王牌霜精, got " + loadedSpawns[0].displayName);
                check(loadedSpawns[0].isAceFlag === true, "transformed unit carries __是王牌霜精=true");
            }
            // Now 3 alive Ace Frosts exist -> another dying jack MUST NOT transform!
            var extraJack:MovieClip = spawnJack("jack_blocked_by_alive3", 100);
            extraJack.hp = 0;
            extraJack.gotoAndStop("血腥死");
            phase = 5;
            waitTicks = 0;
            return;
        }
        if (phase == 5) {
            waitTicks++;
            if (waitTicks < 3) return;
            check(library.jack_blocked_by_alive3.__王牌霜精变身中 !== true, "4th transform blocked while 3 alive Ace Frosts exist");
            // Kill 1 of the 3 alive Ace Frosts -> next dying jack MUST be allowed to transform!
            var killedOne:Boolean = false;
            for (var k5:String in library) {
                var u5 = library[k5];
                if (typeof u5 == "movieclip" && u5.__是王牌霜精 === true && Number(u5.hp) > 0) {
                    u5.hp = 0;
                    killedOne = true;
                    break;
                }
            }
            check(killedOne, "killed 1 alive Ace Frost to free slot");
            var recoverJack:MovieClip = spawnJack("jack_recover_slot", 100);
            recoverJack.hp = 0;
            recoverJack.gotoAndStop("血腥死");
            phase = 6;
            waitTicks = 0;
            return;
        }
        if (phase == 6) {
            waitTicks++;
            if (waitTicks < 3) return;
            check(library.jack_recover_slot.__王牌霜精变身中 === true, "transform re-enabled once alive Ace Frost drops below 3");
            clearTestUnits();

            // Phase 7: Ace Frost skill timeline ice summon tests (all 3 moves, full HP & low HP, 2 concurrent Aces for unique naming)
            iceSummons = [];
            var a1:MovieClip = spawnAce("ace_full_jump", 1000);
            var a2:MovieClip = spawnAce("ace_low_jump", 500);
            a1.近战招式 = "跳踢腿"; a1.gotoAndStop("近战");
            a2.近战招式 = "跳踢腿"; a2.gotoAndStop("近战");
            phase = 7;
            waitTicks = 0;
            return;
        }
        if (phase == 7) {
            waitTicks++;
            if (waitTicks < 45) return;
            check(countSummons("敌人-冰水晶", "ace_full_jump") == 1, "跳踢腿 full HP summons 1 冰水晶, got " + countSummons("敌人-冰水晶", "ace_full_jump"));
            check(countSummons("敌人-冰水晶", "ace_low_jump") == 2, "跳踢腿 <2/3 HP summons 2 冰水晶, got " + countSummons("敌人-冰水晶", "ace_low_jump"));

            // Verify zero NaN & unique instance names across concurrent Aces
            var seenNames:Object = {};
            var dupFound:Boolean = false;
            var nanFound:Boolean = false;
            for (var s7:Number = 0; s7 < iceSummons.length; s7++) {
                var nm:String = String(iceSummons[s7].name);
                if (nm.indexOf("NaN") >= 0) nanFound = true;
                if (seenNames[nm] === true) dupFound = true;
                seenNames[nm] = true;
            }
            check(!nanFound, "summon instance names contain no NaN");
            check(!dupFound, "concurrent Ace Frost summons have unique instance names");

            clearTestUnits();
            iceSummons = [];
            var b1:MovieClip = spawnAce("ace_full_punch", 1000);
            var b2:MovieClip = spawnAce("ace_mid_punch", 600);
            var b3:MovieClip = spawnAce("ace_low_punch", 250);
            b1.近战招式 = "骑士拳"; b1.gotoAndStop("近战");
            b2.近战招式 = "骑士拳"; b2.gotoAndStop("近战");
            b3.近战招式 = "骑士拳"; b3.gotoAndStop("近战");
            phase = 8;
            waitTicks = 0;
            return;
        }
        if (phase == 8) {
            waitTicks++;
            if (waitTicks < 85) return;
            check(countSummons("敌人-冰水晶", "ace_full_punch") == 1, "骑士拳 full HP summons 1 冰水晶, got " + countSummons("敌人-冰水晶", "ace_full_punch"));
            check(countSummons("敌人-冰水晶", "ace_mid_punch") == 2, "骑士拳 <2/3 HP summons 2 冰水晶, got " + countSummons("敌人-冰水晶", "ace_mid_punch"));
            check(countSummons("敌人-冰水晶", "ace_low_punch") == 2, "骑士拳 <1/3 HP summons 2 冰水晶, got " + countSummons("敌人-冰水晶", "ace_low_punch"));
            check(countSummons("敌人-特殊冰块", "ace_low_punch") == 1, "骑士拳 <1/3 HP summons 1 特殊冰块, got " + countSummons("敌人-特殊冰块", "ace_low_punch"));

            clearTestUnits();
            iceSummons = [];
            var c1:MovieClip = spawnAce("ace_full_kick", 1000);
            var c2:MovieClip = spawnAce("ace_low_kick", 500);
            c1.近战招式 = "骑士踢"; c1.gotoAndStop("近战");
            c2.近战招式 = "骑士踢"; c2.gotoAndStop("近战");
            phase = 9;
            waitTicks = 0;
            return;
        }
        if (phase == 9) {
            waitTicks++;
            if (waitTicks < 75) return;
            check(countSummons("敌人-特殊冰块", "ace_full_kick") == 1, "骑士踢 full HP summons 1 特殊冰块, got " + countSummons("敌人-特殊冰块", "ace_full_kick"));
            check(countSummons("敌人-特殊冰块", "ace_low_kick") == 2, "骑士踢 <2/3 HP summons 2 特殊冰块, got " + countSummons("敌人-特殊冰块", "ace_low_kick"));
            check(iceSummons.length > 0 && iceSummons[0].x == 420 && iceSummons[0].y == 360, "summoned ice targets enemy coordinates (420, 360)");

            clearTestUnits();

            // Phase 10: 倒地期间 hp 清零不提前清理；起身播完后转入血腥死并复用变身判定。
            // 新 attach 的帧 1 脚本要到下一帧才执行，生成后隔一拍再设状态/清血。
            rateCalls = [];
            loadedSpawns = [];
            forceRateResult = true;
            spawnJack("jack_ground_transform", undefined);
            phase = 10;
            waitTicks = 0;
            return;
        }
        if (phase == 10) {
            waitTicks++;
            var groundUnit:MovieClip = library.jack_ground_transform;
            if (waitTicks == 2) {
                groundUnit.状态改变("倒地");
                groundUnit.hp = 0;
                return;
            }
            if (waitTicks < 60) return;
            check(groundUnit != undefined, "grounded death stays alive through get-up until get-up completes");
            if (groundUnit != undefined) {
                check(groundUnit.状态 == "血腥死", "grounded death transitions to 血腥死 after get-up, got " + groundUnit.状态);
                check(groundUnit.__王牌霜精变身中 === true, "grounded death with successful roll enters transformation");
            }
            check(rateCalls.length == 1 && rateCalls[0] == 20, "grounded death rolls default 20% via 血腥死, got calls=" + rateCalls.join(","));
            clearTestUnits();

            rateCalls = [];
            forceRateResult = false;
            spawnJack("jack_ground_no_transform", undefined);
            phase = 11;
            waitTicks = 0;
            return;
        }
        if (phase == 11) {
            waitTicks++;
            var gnf:MovieClip = library.jack_ground_no_transform;
            if (waitTicks == 2) {
                gnf.状态改变("倒地");
                gnf.hp = 0;
                return;
            }
            if (waitTicks < 60) return;
            check(gnf != undefined && gnf.状态 == "血腥死", "grounded death still enters 血腥死 when transform roll fails");
            check(gnf == undefined || gnf.__王牌霜精变身中 !== true, "failed roll on grounded death does not mark transforming");
            check(rateCalls.length == 1 && rateCalls[0] == 20, "failed grounded roll queried default 20% once, got calls=" + rateCalls.join(","));
            phase = 12;
            waitTicks = 0;
            return;
        }
        if (phase == 12) {
            waitTicks++;
            if (waitTicks < 30) return;
            check(library.jack_ground_no_transform == undefined, "grounded non-transform death removes unit after 血腥死 a0 finishes");
            clearTestUnits();
            finish();
        }
    }

    public static function finish():Void {
        if (finished) return;
        finished = true;
        delete driver.onEnterFrame;
        trace("AceFrostAssetTest: " + passed + " passed, " + failed + " failed");
        if (typeof _root.aceFrostAssetComplete == "function") _root.aceFrostAssetComplete();
    }
}
