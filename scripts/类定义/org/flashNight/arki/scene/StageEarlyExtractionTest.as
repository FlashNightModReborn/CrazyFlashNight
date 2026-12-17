/** 阶段撤离信标 (<EarlyExtraction>) 与深潜分层奖励 (<MinSubStage>) 确定性回归。 */
import org.flashNight.arki.scene.StageInfo;
import org.flashNight.arki.scene.StageManager;
import org.flashNight.arki.scene.StageReturnFlow;

class org.flashNight.arki.scene.StageEarlyExtractionTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var cases:Number = 0;

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        cases = 0;
        trace("=== StageEarlyExtractionTest start ===");

        testParseEarlyExtraction(); cases++;
        testStageInfoIntegration(); cases++;
        testRewardSubStageFiltering(); cases++;
        testBeaconVectorDrawing(); cases++;
        testBeaconInteractionFencesAndVictory(); cases++;
        testRadio(); cases++;

        trace("StageEarlyExtractionTest Tests Passed: " + passed);
        trace("StageEarlyExtractionTest Tests Failed: " + failed);
        if (failed > 0 || passed != 36 || cases != 6) {
            throw new Error("StageEarlyExtractionTest failed: " + failed
                + " failures, " + passed + "/36 assertions, " + cases + "/6 cases");
        }
        trace("StageEarlyExtractionTest Cases Passed: 6/6");
        trace("=== StageEarlyExtractionTest end ===");
    }

    private static function testParseEarlyExtraction():Void {
        check(StageInfo.parseEarlyExtraction(null, null) == null,
            "C01 null data returns null");
        check(StageInfo.parseEarlyExtraction({BasicInformation:{PlayerX:200, PlayerY:400}}, {PlayerX:200, PlayerY:400}) == null,
            "C01 SubStage without EarlyExtraction returns null");
        check(StageInfo.parseEarlyExtraction({EarlyExtraction:"false"}, {PlayerX:200, PlayerY:400}) == null,
            "C01 explicit false EarlyExtraction returns null");

        var explicitSpec:Object = StageInfo.parseEarlyExtraction({
            EarlyExtraction:{
                x:"620",
                y:"445",
                distX:"95",
                distZ:"75",
                Label:"战术撤离信标",
                Hint:"外围侦察目标已达成"
            }
        }, {PlayerX:140, PlayerY:420});
        check(explicitSpec != null && explicitSpec.x == 620 && explicitSpec.y == 445
                && explicitSpec.distX == 95 && explicitSpec.distZ == 75
                && explicitSpec.label == "战术撤离信标"
                && explicitSpec.hint == "外围侦察目标已达成",
            "C01 explicit EarlyExtraction normalizes coordinates, ranges, label and hint");

        var fallbackSpec:Object = StageInfo.parseEarlyExtraction({
            EarlyExtraction:{}
        }, {PlayerX:"310", PlayerY:"460"});
        check(fallbackSpec != null && fallbackSpec.x == 310 && fallbackSpec.y == 460
                && fallbackSpec.distX == 85 && fallbackSpec.distZ == 70
                && fallbackSpec.label == "撤离信标" && fallbackSpec.hint == "",
            "C01 empty EarlyExtraction falls back to PlayerX/PlayerY and default radii");

        check(StageInfo.parseEarlyExtraction({EarlyExtraction:{}}, {}) == null,
            "C01 missing coordinates without BasicInformation fallback returns null");
    }

    private static function testStageInfoIntegration():Void {
        var withoutBeacon:StageInfo = new StageInfo({
            BasicInformation:{Background:"flashswf/backgrounds/gk24_1_BG.swf", PlayerX:180, PlayerY:430},
            Wave:{SubWave:{id:0, Enemy:{Name:"测试靶机", Level:1}}}
        });
        check(withoutBeacon.earlyExtraction == null,
            "C02 regular StageInfo leaves earlyExtraction null");

        var withBeacon:StageInfo = new StageInfo({
            BasicInformation:{Background:"flashswf/backgrounds/gk24_5_BG.swf", PlayerX:140, PlayerY:420},
            EarlyExtraction:{x:620, y:445, distX:95, distZ:75, Label:"战术撤离信标"},
            Wave:{SubWave:{id:0, Enemy:{Name:"测试靶机", Level:1}}}
        });
        check(withBeacon.earlyExtraction != null && withBeacon.earlyExtraction.x == 620
                && withBeacon.earlyExtraction.y == 445
                && withBeacon.earlyExtraction.label == "战术撤离信标",
            "C02 StageInfo constructor populates earlyExtraction for optional escalation room");
    }

    private static function testRewardSubStageFiltering():Void {
        var configured:Array = [
            ["电脑芯片", 30, 5],
            ["高能电池", 45, 5],
            ["未知金属", 30, 3],
            ["未知金属", 65, 2, 6],
            ["电脑芯片", 75, 3, 6],
            ["高强度合金", 55, 2, 6]
        ];

        var atStart:Array = StageManager.filterRewardsForSubStage(configured, 0);
        check(atStart.length == 3 && atStart[0].length == 3 && atStart[2][0] == "未知金属" && atStart[2][2] == 3,
            "C03 initial SubStage 0 exposes only base 3-element reward tuples");

        var atRoom5Extract:Array = StageManager.filterRewardsForSubStage(configured, 4);
        check(atRoom5Extract.length == 3 && atRoom5Extract[1][0] == "高能电池" && atRoom5Extract[1].length == 3,
            "C03 Room 5 (SubStage 4) early extraction excludes MinSubStage=6 deep-dive bonus slots");

        var atRoom7Finale:Array = StageManager.filterRewardsForSubStage(configured, 6);
        check(atRoom7Finale.length == 6 && atRoom7Finale[3][0] == "未知金属"
                && atRoom7Finale[3].length == 3 && atRoom7Finale[5][0] == "高强度合金",
            "C03 Room 7 (SubStage 6) unlocks all deep-dive bonus slots as strict 3-element tuples");

        check(StageManager.filterRewardsForSubStage(null, 4).length == 0,
            "C03 null reward table safely returns empty array");
    }

    private static function testBeaconVectorDrawing():Void {
        var clip:MovieClip = _root.createEmptyMovieClip("__earlyExtractDrawTest", 61234);
        try {
            StageManager.drawEarlyExtractionBeacon(clip, "战术撤离信标", false);
            check(clip.ringPad != undefined && clip.badgeBg != undefined && clip.labelField != undefined,
                "C04 drawEarlyExtractionBeacon creates vector pad, badge and labelField");
            check(String(clip.labelField.text).indexOf("战术撤离信标") >= 0
                    && String(clip.labelField.text).indexOf("可达标撤离") >= 0,
                "C04 idle beacon displays standard extraction prompt");

            StageManager.drawEarlyExtractionBeacon(clip, "战术撤离信标", true);
            check(String(clip.labelField.text).indexOf("按互动键") >= 0
                    && String(clip.labelField.text).indexOf("战术撤离信标") >= 0,
                "C04 highlighted beacon switches to interaction prompt");
        } finally {
            clip.removeMovieClip();
        }
    }

    private static function testBeaconInteractionFencesAndVictory():Void {
        var manager:StageManager = StageManager.getInstance();
        var rawManager:Object = manager;
        var prevWorld:MovieClip = _root.gameworld;
        var prevTarget:String = _root.控制目标;
        var prevPause = _root.暂停;
        var prevTrans = _root.场景转换中;
        var prevFinishFn = _root.关卡结束;
        var prevRewards = _root.关卡可获得奖励品;
        var prevEndFrame = _root.关卡地图帧值;

        var world:MovieClip = _root.createEmptyMovieClip("__earlyExtractWorldTest", 61235);
        var hero:MovieClip = world.createEmptyMovieClip("hero_test", 1);
        var beacon:MovieClip = world.createEmptyMovieClip("beacon_test", 2);
        var finishCount:Number = 0;

        try {
            _root.gameworld = world;
            _root.控制目标 = "hero_test";
            _root.暂停 = false;
            _root.场景转换中 = false;
            _root.关卡结束 = function():Void {
                finishCount++;
            };

            var stageInfo4:StageInfo = new StageInfo({
                BasicInformation:{Background:"flashswf/backgrounds/gk24_5_BG.swf", PlayerX:140, PlayerY:420, EndFrame:"地图-废城"},
                EarlyExtraction:{x:620, y:445, distX:95, distZ:75, Label:"战术撤离信标"}
            });
            var stageInfo5:StageInfo = new StageInfo({
                BasicInformation:{Background:"flashswf/backgrounds/deep-zone/gk24_sector24_BG.swf", PlayerX:130, PlayerY:450}
            });

            manager.isActive = true;
            manager.isCleared = false;
            manager.isFinished = false;
            manager.isFailed = false;
            rawManager["stageMode"] = "action";
            rawManager["stageInfoList"] = [stageInfo4, stageInfo5];
            manager.currentStage = 4;
            rawManager["currentStageInfo"] = stageInfo4;
            rawManager["activeStageRewards"] = [
                ["电脑芯片", 30, 5],
                ["高能电池", 45, 5],
                ["未知金属", 30, 3],
                ["未知金属", 65, 2, 6],
                ["高强度合金", 55, 2, 6]
            ];
            manager.gameworld = world;
            world.允许通行 = true;

            var owner:Object = StageReturnFlow.worldIdentity(world);
            var token:Object = {};
            var state:Object = {
                manager:manager,
                world:world,
                owner:owner,
                token:token,
                expectedStage:4,
                bx:620,
                by:445,
                distX:95,
                distZ:75,
                label:"战术撤离信标"
            };
            beacon.__earlyExtractToken = token;
            beacon.__earlyExtractState = state;
            beacon.enableInteractionKey = true;

            hero._x = 620;
            hero._y = 445;
            hero.Z轴坐标 = 445;
            hero.hp = 500;

            // 1. 未清场时拒绝
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0 && world.允许通行 === true,
                "C05 unclear room rejects early extraction interaction");

            // 2. 已清场但暂停中拒绝
            manager.isCleared = true;
            _root.暂停 = true;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 paused game rejects early extraction interaction");
            _root.暂停 = false;

            // 3. 转场中拒绝
            _root.场景转换中 = true;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 active scene transition rejects early extraction interaction");
            _root.场景转换中 = false;

            // 4. 主角死亡拒绝
            hero.hp = 0;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 dead hero rejects early extraction interaction");
            hero.hp = 500;

            // 5. 超出交互半径拒绝
            hero._x = 760;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 out-of-range hero rejects early extraction interaction");

            // 6. SubStage 索引漂移拒绝
            hero._x = 640;
            manager.currentStage = 5;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 mismatched SubStage index rejects stale beacon interaction");
            manager.currentStage = 4;

            // 7. Token 失效拒绝
            beacon.__earlyExtractToken = {};
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0,
                "C05 mismatched token rejects forged/stale beacon interaction");
            beacon.__earlyExtractToken = token;

            // 结算被关闭时必须完整保留撤离和右门两条路线。
            world.__combatAdmitted = false;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0 && world.允许通行 && beacon.enableInteractionKey,
                "C05 not admitted keeps both exit choices");
            delete world.__combatAdmitted;
            world.__stageIntroExecutionHeld = true;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0 && world.允许通行 && beacon.enableInteractionKey,
                "C05 intro hold keeps both exit choices");
            delete world.__stageIntroExecutionHeld;
            rawManager["stageMode"] = "warlord";
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(!manager.isFinished && finishCount == 0 && world.允许通行 && beacon.enableInteractionKey,
                "C05 typed-result mode cannot lose its exits");
            rawManager["stageMode"] = "action";

            // 拒绝过图时不能先销毁信标。只替换测试世界的淡出入口，不发起真实转场。
            var savedFade = _root.淡出动画;
            var savedRecord = _root.转场景记录数据;
            var savedSpawn = _root.场景进入位置名;
            var requests:Number = 0;
            try {
                rawManager["stageInfoList"] = [null,null,null,null,stageInfo4,stageInfo5];
                rawManager["earlyExtractionHandle"] = {clip:beacon, token:token};
                _root.转场景记录数据 = function():Void {};
                _root.淡出动画 = {淡出跳转帧:function(f:String):Boolean { requests++;return false; }};
                var moved:Boolean = manager.nextStage(null);
                check(!moved && requests == 1 && rawManager["earlyExtractionHandle"].clip === beacon
                        && beacon.enableInteractionKey && world.允许通行 && !manager.isFinished,
                    "C05 a refused transition leaves the beacon interactive");
            } finally {
                _root.淡出动画 = savedFade;
                _root.转场景记录数据 = savedRecord;
                _root.场景进入位置名 = savedSpawn;
                rawManager["earlyExtractionHandle"] = null;
            }

            // 8. 合法撤离：锁定门通行、禁用二次按键并触发一次标准通关结算
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(manager.isFinished === true && finishCount == 1
                    && world.允许通行 === false && beacon.enableInteractionKey === false,
                "C05 valid interaction latches exit door, disables key and finishes stage once");
            check(_root.关卡可获得奖励品 instanceof Array && _root.关卡可获得奖励品.length == 3,
                "C05 early extraction at SubStage 4 settles only base rewards without MinSubStage=6 bonus");

            // 9. 幂等重入保护：再次触发不再重复结算
            beacon.enableInteractionKey = true;
            StageManager.handleEarlyExtractionInteract(beacon, state);
            check(finishCount == 1,
                "C05 duplicate interaction after finish is idempotent");
        } finally {
            manager.clear();
            world.removeMovieClip();
            _root.gameworld = prevWorld;
            _root.控制目标 = prevTarget;
            _root.暂停 = prevPause;
            _root.场景转换中 = prevTrans;
            _root.关卡结束 = prevFinishFn;
            _root.关卡可获得奖励品 = prevRewards;
            _root.关卡地图帧值 = prevEndFrame;
        }
    }

    private static function testRadio():Void {
        var spec:Object = StageInfo.parseEarlyExtraction({}, {EarlyExtraction:{
            x:858, y:254, Presentation:"FieldRadio", Label:"传回资料并撤离"}});
        check(spec.fieldRadio === true && spec.hint === "", "C06 optional radio has no global hint");
        var clip:MovieClip = _root.createEmptyMovieClip("__fieldRadioTest", 61236);
        var actor:MovieClip = _root.createEmptyMovieClip("__fieldRadioActor", 61237);
        var previousTarget = _root.控制目标;
        var previousKey = _root.互动键;
        var previousDisplay = _root.keyshow;
        try {
            clip.__earlyExtractState = spec;
            _root.控制目标 = actor._name;
            actor._x = -80;
            _root.互动键 = 69;
            _root.keyshow = function(code:Number):String { return String.fromCharCode(code); };
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, false);
            check(!clip._visible && clip.ringPad == undefined && clip.labelField == undefined,
                "C06 remote radio has no marker");
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, true);
            var field:TextField = clip.labelField;
            check(clip._visible && field.text == spec.label && clip.keyCap.text == "E",
                "C06 near radio uses current key and label");
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, true);
            check(clip.labelField === field && clip.badgeBg == undefined,
                "C06 repeated highlights reuse the existing prompt");
            var x0:Number = field._x;
            actor._x = 80;
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, true);
            var x1:Number = field._x;
            actor._x = -5;
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, true);
            check(x0 > 0 && x1 < 0 && field._x == x1 && clip.keyCap._xscale > 0,
                "C06 prompt stays opposite the hero without mirroring or jitter");
            _root.互动键 = 70;
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, true);
            check(clip.keyCap.text == "F", "C06 changing the key updates the prompt");
            StageManager.drawEarlyExtractionBeacon(clip, spec.label, false);
            check(!clip._visible, "C06 unhighlight hides the prompt");
        } finally {
            _root.控制目标 = previousTarget;
            actor.removeMovieClip();
            _root.互动键 = previousKey;
            _root.keyshow = previousDisplay;
            clip.removeMovieClip();
        }
    }

    private static function check(condition:Boolean, label:String):Void {
        if (condition) {
            passed++;
        } else {
            failed++;
            trace("[FAIL] " + label);
        }
    }
}
