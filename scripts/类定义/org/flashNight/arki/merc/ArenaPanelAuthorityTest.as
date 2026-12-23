import org.flashNight.aven.test.*;

import org.flashNight.arki.merc.ArenaController;
import org.flashNight.arki.merc.ArenaPanelService;
import org.flashNight.arki.stageSelect.StageSelectPanelService;

class org.flashNight.arki.merc.ArenaPanelAuthorityTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;

    public static function runAllTests():Void {
        checkQuote(makeQuote("standard", 40, 50, 4, 1, 40, 200000, 100000),
            "standard authority recomputes the level-40 economy boundary");
        checkQuote(makeQuote("hidden", 5, 10, 2, 1.5, 5, 15000, 7500),
            "hidden authority applies its bounded multiplier");
        checkQuote(makeQuote("fallen", 44, 59, 5, 1, 59, 236000, 94000),
            "fallen authority recomputes bench-level reward and deposit");
        checkQuote(makeQuote("escalation", 44, 59, 5, 1, 59, 147500, 148000),
            "escalation authority recomputes wave-base economy");
        checkQuote(makeQuote("custom_pve", 1, 1, 1, 1, 1, 0, 0),
            "custom PVE authority is fixed to zero economy");

        var numericString:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        numericString.levelMin = "5";
        checkRejected(numericString, "numeric strings cannot cross the AS2 authority boundary");

        var wrongExpr:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        wrongExpr.expr = "#0@5-10%3";
        checkRejected(wrongExpr, "forged expressions are rejected");

        var wrongReward:Object = makeQuote("fallen", 44, 59, 5, 1, 59, 236000, 94000);
        wrongReward.reward = 999999999;
        checkRejected(wrongReward, "forged rewards are rejected");

        var missingDigest:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        delete missingDigest.authoritySourceDigest;
        checkRejected(missingDigest, "missing source digest fails closed");

        var fractionalCount:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        fractionalCount.opponentCount = 2.5;
        checkRejected(fractionalCount, "fractional opponent counts fail closed");

        var wrongStandardMultiplier:Object = makeQuote("standard", 5, 10, 2, 1.5, 5, 15000, 7500);
        checkRejected(wrongStandardMultiplier, "standard cards cannot smuggle a hidden multiplier");

        checkAgentArenaOpenContract();
        checkEnemyFormationContract();
        checkBloodProgressionContract();

        trace("ArenaPanelAuthorityTest Tests Passed: " + passed);
        trace("ArenaPanelAuthorityTest Tests Failed: " + failed);
    }

    private static function makeQuote(mode:String, levelMin:Number, levelMax:Number,
        opponentCount:Number, multiplier:Number, benchLevel:Number,
        reward:Number, deposit:Number):Object {
        return {
            authorityId:"test-" + mode,
            authorityMode:mode,
            authoritySourceDigest:"0123456789ABCDEF",
            levelMin:levelMin,
            levelMax:levelMax,
            opponentCount:opponentCount,
            economyMultiplier:multiplier,
            benchLevel:benchLevel,
            expr:"#0@" + levelMin + "-" + levelMax + "%" + opponentCount,
            reward:reward,
            deposit:deposit
        };
    }

    private static function checkQuote(input:Object, label:String):Void {
        var result:Object = ArenaPanelService.buildAuthorityQuote(input);
        check(result != null && result.mode == input.authorityMode
            && result.expr == input.expr && result.reward == input.reward
            && result.deposit == input.deposit, label);
    }

    private static function checkRejected(input:Object, label:String):Void {
        check(ArenaPanelService.buildAuthorityQuote(input) == null, label);
    }

    private static function checkAgentArenaOpenContract():Void {
        var oldServer:Object = _root.server;
        var oldCommands:Object = _root.gameCommands;
        var oldScene:Object = _root.场景转换函数;
        var oldTimer:Object = _root.帧计时器;
        var oldCurrentFrame = _root.Web选关当前帧值;
        var oldReturnFrame = _root.Web选关返回帧值;
        var oldMapFrame = _root.关卡地图帧值;
        var sent:Array = [];

        _root.gameCommands = {};
        _root.场景转换函数 = { Web选关打开中:true, 上次切换帧数:0 };
        _root.帧计时器 = { 当前帧数:7788 };
        _root.Web选关当前帧值 = "基地门口";
        _root.Web选关返回帧值 = "基地门口";
        _root.关卡地图帧值 = "基地门口";
        _root.server = {
            sendSocketMessage:function(payload:String):Boolean {
                sent.push(payload);
                return true;
            }
        };

        StageSelectPanelService.install();
        var opened:Boolean = _root.gameCommands.openArenaForAgent({
            panel:"workbench",
            difficulty:"地狱",
            initData:{ deposit:1 }
        });
        var payload:Object = sent.length == 1 ? new LiteJSON().parse(String(sent[0])) : null;
        check(opened && sent.length == 1 && payload != null
            && payload.task == "panel_request" && payload.panel == "arena"
            && payload.source == "stage_select_arena_redirect"
            && payload.initData.difficulty == "冒险"
            && payload.returnTo == "stage-select"
            && _root.场景转换函数.Web选关打开中 == false
            && _root.场景转换函数.上次切换帧数 == 7788,
            "agent opener ignores input and reuses the production AS2 panel_request route");

        _root.server = undefined;
        check(StageSelectPanelService.handleOpenArenaForAgent({}) == false,
            "agent opener fails closed when the AS2 socket is unavailable");

        _root.server = oldServer;
        _root.gameCommands = oldCommands;
        _root.场景转换函数 = oldScene;
        _root.帧计时器 = oldTimer;
        _root.Web选关当前帧值 = oldCurrentFrame;
        _root.Web选关返回帧值 = oldReturnFrame;
        _root.关卡地图帧值 = oldMapFrame;
    }

    private static function checkEnemyFormationContract():Void {
        var validTwo:Array = [
            { oppIndex: 0, nx: 0.36, ny: 0.88 },
            { oppIndex: 1, nx: 0.65, ny: 0.75 }
        ];
        var sanitizedTwo:Array = ArenaController.sanitizeEnemyFormation(validTwo);
        check(sanitizedTwo != null && sanitizedTwo.length == 2
            && sanitizedTwo[0].oppIndex == 0 && sanitizedTwo[1].oppIndex == 1
            && sanitizedTwo[0].nx == 0.36 && sanitizedTwo[1].ny == 0.75,
            "sanitizeEnemyFormation preserves valid 2-unit slots");

        var validTwelve:Array = [];
        for (var i:Number = 0; i < 12; i++) {
            validTwelve.push({ oppIndex: i, nx: 0.2 + (i % 4) * 0.18, ny: 0.56 + Math.floor(i / 4) * 0.12 });
        }
        var sanitizedTwelve:Array = ArenaController.sanitizeEnemyFormation(validTwelve);
        check(sanitizedTwelve != null && sanitizedTwelve.length == 12
            && sanitizedTwelve[11].oppIndex == 11,
            "sanitizeEnemyFormation accepts maximum 12-unit formation");

        var oversized:Array = validTwelve.concat([{ oppIndex: 11, nx: 0.5, ny: 0.5 }]);
        var badInputs:Array = [
            [],
            { oppIndex: 0, nx: 0.5, ny: 0.5 },
            oversized,
            [{ oppIndex: 0, nx: "0.5", ny: 0.5 }],
            [{ oppIndex: 0, nx: NaN, ny: 0.5 }],
            [{ oppIndex: 0, nx: 0.5, ny: 0.5, extra: 1 }],
            [{ oppIndex: 0, nx: 0.3, ny: 0.7 }, { oppIndex: 0, nx: 0.6, ny: 0.6 }],
            [{ oppIndex: 12, nx: 0.5, ny: 0.5 }],
            [{ oppIndex: -1, nx: 0.5, ny: 0.5 }],
            [{ oppIndex: 0.5, nx: 0.5, ny: 0.5 }],
            [{ oppIndex: 0, nx: -0.01, ny: 0.5 }],
            [{ oppIndex: 0, nx: 0.5, ny: 1.01 }]
        ];
        var badCount:Number = 0;
        for (var b:Number = 0; b < badInputs.length; b++) {
            if (ArenaController.sanitizeEnemyFormation(badInputs[b]) == null) badCount++;
        }
        check(badCount == badInputs.length,
            "sanitizeEnemyFormation rejects empty/non-array/oversized/duplicate/non-finite/out-of-range inputs");

        // 1-unit default merc formation centers vertically at y=435 and faces player left
        var oneMerc:Array = [[10, "A", "id0", 175, "", "", "", "", "", "", "", "", "AK47", "", "", "", "", "男"]];
        var defOne:Array = ArenaController.buildDefaultEnemyFormationFromMercs(oneMerc);
        var spOne:Object = ArenaController.resolveEnemyFormationSpawns(defOne, false, null);
        check(defOne != null && defOne.length == 1
            && defOne[0].nx == 0.50 && defOne[0].ny == 0.88
            && spOne != null && spOne.byIndex[0].x == 1040 && spOne.byIndex[0].y == 435
            && spOne.byIndex[0].facing == "左",
            "1-unit default formation centers vertically at (1040, 435) facing left");

        // Ranged merc (index 0) is ordered behind two melee/monster units (indices 1, 2) matching preview
        var mixedRoster:Array = [
            { 类型: "merc", 佣兵: [10, "Sniper", "m1", 175, "", "", "", "", "", "", "", "", "M4A1", "", "", "", "", "女"] },
            { 兵种: "兵种A", 等级: 20 },
            { 兵种: "兵种B", 等级: 20 }
        ];
        var defMixed:Array = ArenaController.buildDefaultEnemyFormationFromRoster(mixedRoster);
        var spMixed:Object = ArenaController.resolveEnemyFormationSpawns(defMixed, false, null);
        check(defMixed != null && defMixed.length == 3
            && defMixed[0].oppIndex == 0 && defMixed[0].nx == 0.72 && defMixed[0].ny == 0.71
            && defMixed[1].nx == 0.28 && defMixed[1].ny == 0.89
            && defMixed[2].nx == 0.49 && defMixed[2].ny == 0.81
            && spMixed != null
            && spMixed.byIndex[1].x < spMixed.byIndex[2].x && spMixed.byIndex[2].x < spMixed.byIndex[0].x
            && spMixed.byIndex[1].y > spMixed.byIndex[2].y && spMixed.byIndex[2].y > spMixed.byIndex[0].y,
            "default roster formation matches preview support-back / melee-front diagonal geometry");

        var fifteenMercs:Array = [];
        for (var fm:Number = 0; fm < 15; fm++) {
            fifteenMercs.push([10, "M" + fm, "id" + fm, 175, "", "", "", "", "", "", "", "", "", "", "", "", "", "男"]);
        }
        var defCapped:Array = ArenaController.buildDefaultEnemyFormationFromMercs(fifteenMercs);
        check(defCapped != null && defCapped.length == 12 && defCapped[11].oppIndex == 11,
            "buildDefaultEnemyFormationFromMercs caps to 12 on-stage units");

        var rightSpawns:Object = ArenaController.resolveEnemyFormationSpawns(validTwo, false, null);
        check(rightSpawns != null && rightSpawns.enemyOnLeft == false
            && rightSpawns.byIndex[0].x >= 860 && rightSpawns.byIndex[1].x <= 1220
            && rightSpawns.byIndex[0].x < rightSpawns.byIndex[1].x
            && rightSpawns.byIndex[1].y < rightSpawns.byIndex[0].y
            && rightSpawns.byIndex[0].y <= 555 && rightSpawns.byIndex[1].y >= 315
            && rightSpawns.byIndex[0].facing == "左",
            "resolveEnemyFormationSpawns maps right-half formation monotonically inside safe viewport band");

        var leftSpawns:Object = ArenaController.resolveEnemyFormationSpawns(validTwo, true, null);
        check(leftSpawns != null && leftSpawns.enemyOnLeft == true
            && leftSpawns.byIndex[0].x <= 860 && leftSpawns.byIndex[1].x >= 500
            && leftSpawns.byIndex[0].x > leftSpawns.byIndex[1].x
            && (leftSpawns.byIndex[0].x + rightSpawns.byIndex[0].x) == 1720
            && (leftSpawns.byIndex[1].x + rightSpawns.byIndex[1].x) == 1720
            && leftSpawns.byIndex[0].y == rightSpawns.byIndex[0].y
            && leftSpawns.byIndex[0].facing == "右",
            "resolveEnemyFormationSpawns mirrors horizontally and flips facing when enemies spawn left");

        var extremeTwo:Array = [
            { oppIndex: 0, nx: 0.0, ny: 1.0 },
            { oppIndex: 1, nx: 1.0, ny: 0.0 }
        ];
        var clamped:Object = ArenaController.resolveEnemyFormationSpawns(extremeTwo, false,
            { xmin: 400, xmax: 1200, ymin: 300, ymax: 500 });
        check(clamped != null
            && clamped.byIndex[0].x >= 464 && clamped.byIndex[0].x <= 1136
            && clamped.byIndex[1].x >= 464 && clamped.byIndex[1].x <= 1136
            && clamped.byIndex[0].y <= 470 && clamped.byIndex[1].y >= 330,
            "resolveEnemyFormationSpawns clamps coordinates into walkable world bounds");

        // Pre-spawn map bounds & corner-polygon evaluator against jdc_2_BG collision geometry
        var jdcBounds:Object = { xmin: 230, xmax: 1560, ymin: 242, ymax: 620 };
        var cornerPolys:Array = [
            { Point: ["220,240", "220,440", "360,240"] },
            { Point: ["1390,240", "1570,440", "1570,240"] }
        ];
        var outPt:Object = ArenaController.evaluateSafeSpawnPoint(100, 150, jdcBounds, cornerPolys, null, false);
        var leftTriPt:Object = ArenaController.evaluateSafeSpawnPoint(305, 290, jdcBounds, cornerPolys, null, false);
        var rightTriPt:Object = ArenaController.evaluateSafeSpawnPoint(1480, 290, jdcBounds, cornerPolys, null, false);
        var obsList:Array = [{ rect: { xMin: 1000, xMax: 1080, yMin: 400, yMax: 470 } }];
        var obsPt:Object = ArenaController.evaluateSafeSpawnPoint(1040, 435, jdcBounds, cornerPolys, obsList, false);
        var safeOutOk:Boolean = outPt != null && outPt.adjusted === true
            && outPt.x >= 294 && outPt.x <= 1496 && outPt.y >= 278 && outPt.y <= 584;
        var leftTriOk:Boolean = leftTriPt != null && leftTriPt.adjusted === true
            && leftTriPt.x >= 294 && leftTriPt.y >= 278
            && (((leftTriPt.x - 40 - 220) / 140) + ((leftTriPt.y - 20 - 240) / 200)) > 1.0;
        var rightTriOk:Boolean = rightTriPt != null && rightTriPt.adjusted === true
            && rightTriPt.x <= 1496 && rightTriPt.y >= 278
            && (((1570 - (rightTriPt.x + 40)) / 180) + ((rightTriPt.y - 20 - 240) / 200)) > 1.0;
        var obsOk:Boolean = obsPt != null && obsPt.adjusted === true
            && !(obsPt.x >= 960 && obsPt.x <= 1120 && obsPt.y >= 380 && obsPt.y <= 490);
        check(safeOutOk && leftTriOk && rightTriOk && obsOk,
            "evaluateSafeSpawnPoint keeps spawns inside arena bounds and outside corner triangles/obstacles");

        var oldServer:Object = _root.server;
        var oldCommands:Object = _root.gameCommands;
        var oldFormation = _root.角斗场敌方站位;
        var oldXMin = _root.Xmin;
        var oldXMax = _root.Xmax;
        var oldYMin = _root.Ymin;
        var oldYMax = _root.Ymax;

        _root.Xmin = undefined;
        _root.Xmax = undefined;
        _root.Ymin = undefined;
        _root.Ymax = undefined;
        _root.角斗场敌方站位 = validTwo;
        var consumed:Object = ArenaController.consumeActiveEnemyFormationSpawns(false);
        var clearedAfterConsume:Boolean = (_root.角斗场敌方站位 == undefined);
        var secondConsume:Object = ArenaController.consumeActiveEnemyFormationSpawns(false);
        check(consumed != null && rightSpawns != null
            && consumed.byIndex[0].x == rightSpawns.byIndex[0].x
            && clearedAfterConsume && secondConsume == null,
            "consumeActiveEnemyFormationSpawns reads once and clears global state");

        var responses:Array = [];
        _root.gameCommands = {};
        _root.server = {
            sendSocketMessage:function(payload:String):Boolean {
                responses.push(payload);
                return true;
            }
        };
        ArenaPanelService.install();

        var badStandardEnter:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        badStandardEnter.callId = "fmt-bad";
        badStandardEnter.formation = [{ oppIndex: 0, nx: 1.5, ny: 0.5 }];
        ArenaPanelService.handleEnter(badStandardEnter);

        var badHiddenEnter:Object = makeQuote("hidden", 5, 10, 2, 1.5, 5, 15000, 7500);
        badHiddenEnter.callId = "fmt-hidden";
        badHiddenEnter.formation = validTwo;
        ArenaPanelService.handleEnter(badHiddenEnter);

        var oldMoney:Number = _root.金钱;
        _root.金钱 = 0;
        var stdNoFmtEnter:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        stdNoFmtEnter.callId = "fmt-missing-std";
        ArenaPanelService.handleEnter(stdNoFmtEnter);
        _root.金钱 = oldMoney;

        var parser:LiteJSON = new LiteJSON();
        var respMalformed:Object = responses.length >= 1 ? parser.parse(String(responses[0])) : null;
        var respHidden:Object = responses.length >= 2 ? parser.parse(String(responses[1])) : null;
        var respStdMissingFmt:Object = responses.length >= 3 ? parser.parse(String(responses[2])) : null;
        check(responses.length == 3
            && respMalformed != null && respMalformed.success == false
            && respMalformed.error == "invalid_formation"
            && respHidden != null && respHidden.success == false
            && respHidden.error == "invalid_formation"
            && respStdMissingFmt != null && respStdMissingFmt.success == false
            && respStdMissingFmt.error == "insufficient_money",
            "ArenaPanelService.handleEnter rejects malformed/non-standard formations while allowing standard fallback");

        _root.server = oldServer;
        _root.gameCommands = oldCommands;
        _root.角斗场敌方站位 = oldFormation;
        _root.Xmin = oldXMin;
        _root.Xmax = oldXMax;
        _root.Ymin = oldYMin;
        _root.Ymax = oldYMax;
    }

    private static function checkBloodProgressionContract():Void {
        var oldExt:Object = _root._saveExt;
        var oldFlag = _root.竞技场血槽计入;
        var firstSave:Object = {};
        _root._saveExt = firstSave;

        check(ArenaPanelService.getBloodWins() == 0,
            "blood wins default to zero for a save without progression");
        firstSave.arenaBloodWins = NaN;
        var nanZero:Boolean = (ArenaPanelService.getBloodWins() == 0);
        firstSave.arenaBloodWins = -3;
        check(nanZero && ArenaPanelService.getBloodWins() == 0,
            "blood wins normalize non-finite and negative save values to zero");
        delete firstSave.arenaBloodWins;

        _root.竞技场血槽计入 = true;
        ArenaPanelService.recordBloodVictory();
        _root.竞技场血槽计入 = true;
        ArenaPanelService.recordBloodVictory();
        check(firstSave.arenaBloodWins == 2 && _root.竞技场血槽计入 === false,
            "standard and hidden victories each add one blood win");
        ArenaPanelService.recordBloodVictory();
        check(firstSave.arenaBloodWins == 2,
            "repeated victory callbacks cannot count the same arena run twice");
        _root.竞技场血槽计入 = false;
        ArenaPanelService.recordBloodVictory();
        check(firstSave.arenaBloodWins == 2,
            "fallen escalation and custom matches do not share blood progression");

        var secondSave:Object = {arenaBloodWins:7};
        _root._saveExt = secondSave;
        _root.竞技场血槽计入 = true;
        ArenaPanelService.recordBloodVictory();
        check(firstSave.arenaBloodWins == 2 && secondSave.arenaBloodWins == 8,
            "blood wins follow the active save instead of a shared profile");

        _root._saveExt = oldExt;
        _root.竞技场血槽计入 = oldFlag;

        var omittedEligibility:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        var omittedResult:Object = ArenaPanelService.buildAuthorityQuote(omittedEligibility);
        check(omittedResult != null && omittedResult.bloodEligible === false,
            "omitted bloodEligible fails closed to false");

        var stdEligible:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        stdEligible.bloodEligible = true;
        var hiddenEligible:Object = makeQuote("hidden", 5, 10, 2, 1.5, 5, 15000, 7500);
        hiddenEligible.bloodEligible = true;
        var stdRes:Object = ArenaPanelService.buildAuthorityQuote(stdEligible);
        var hidRes:Object = ArenaPanelService.buildAuthorityQuote(hiddenEligible);
        check(stdRes != null && stdRes.bloodEligible === true
            && hidRes != null && hidRes.bloodEligible === true,
            "standard and hidden quotes preserve explicit bloodEligible true");

        var stdIneligible:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        stdIneligible.bloodEligible = false;
        var hiddenIneligible:Object = makeQuote("hidden", 5, 10, 2, 1.5, 5, 15000, 7500);
        hiddenIneligible.bloodEligible = false;
        var stdIneligRes:Object = ArenaPanelService.buildAuthorityQuote(stdIneligible);
        var hidIneligRes:Object = ArenaPanelService.buildAuthorityQuote(hiddenIneligible);
        check(stdIneligRes != null && stdIneligRes.bloodEligible === false
            && hidIneligRes != null && hidIneligRes.bloodEligible === false,
            "standard and hidden quotes preserve explicit bloodEligible false");

        var nonBooleanEligible:Object = makeQuote("standard", 5, 10, 2, 1, 5, 10000, 5000);
        nonBooleanEligible.bloodEligible = "true";
        checkRejected(nonBooleanEligible, "non-boolean bloodEligible is rejected");

        var fallenEligible:Object = makeQuote("fallen", 44, 59, 5, 1, 59, 236000, 94000);
        fallenEligible.bloodEligible = true;
        var escalationEligible:Object = makeQuote("escalation", 44, 59, 5, 1, 59, 147500, 148000);
        escalationEligible.bloodEligible = true;
        var customEligible:Object = makeQuote("custom_pve", 1, 1, 1, 1, 1, 0, 0);
        customEligible.bloodEligible = true;
        check(ArenaPanelService.buildAuthorityQuote(fallenEligible) == null
            && ArenaPanelService.buildAuthorityQuote(escalationEligible) == null
            && ArenaPanelService.buildAuthorityQuote(customEligible) == null,
            "non-standard modes reject bloodEligible true");
    }

    private static function check(value:Boolean, label:String):Void {
        if (value) {
            passed++;
            trace("[PASS] " + label);
        } else {
            failed++;
            trace("[FAIL] " + label);
        }
    }
}
