/**
 * 竞技场的准备提示与密集人形阵容首轮更新。暂停租约和 Start 仍由 StageManager 管理。
 * 不保存跨局静态状态，延迟的调用只属于当前游戏世界。
 */
class org.flashNight.arki.scene.ArenaOpening {
    // 提示和放行共用同一剩余时间。挂在舞台上，不跟随世界镜头，不单独跑倒计时。
    public static function showPreparation(s:Object, duration:Number):Void {
        var cue:MovieClip = s.cue;
        if (cue == null) {
            cue = _root.createEmptyMovieClip("__arenaPreparation", _root.getNextHighestDepth());
            s.cue = cue;
            cue.beginFill(0x100F12, 86);
            cue.moveTo(-94, 0);
            cue.lineTo(94, 0);
            cue.lineTo(80, 36);
            cue.lineTo(-80, 36);
            cue.endFill();
            cue.createTextField("caption", 1, -80, 1, 160, 34);
            var fmt:TextFormat = new TextFormat();
            fmt.font = "Microsoft YaHei";
            fmt.size = 20;
            fmt.bold = true;
            fmt.color = 0xFFDB85;
            fmt.align = "center";
            cue.caption.selectable = false;
            cue.caption.setNewTextFormat(fmt);
            cue.caption.text = "准备开战";
            var bar:MovieClip = cue.createEmptyMovieClip("bar", 2);
            bar.beginFill(0xFFBB40, 100);
            bar.moveTo(-80, 36);
            bar.lineTo(80, 36);
            bar.lineTo(80, 39);
            bar.lineTo(-80, 39);
            bar.endFill();
        }
        cue._x = Math.round(Stage.width * 0.5);
        cue._y = Math.round(Stage.height * 0.22);
        cue._visible = true;
        cue.bar._xscale = 100 * s.remaining / duration;
    }

    // 开场暂停期间，跨画面帧注册的单位仍在同一更新槽。密集人形阵容首次换枪
    // 的 gotoAndStop 会相互放大。仅将第一次 AI 调用推迟 0～3 个有效战斗帧，
    // 不移动单位槽，护盾、Buff 和下一轮 AI 仍从原节拍进入。
    public static function armFirstTurn(gameworld:MovieClip, owner:Object):Void {
        var count:Number = 0;
        for (var i:Number = 0; i < _root.敌人同伴数; i++) {
            var opponent:MovieClip = gameworld["敌人同伴" + i];
            if (opponent != null && opponent.unitAI != null && opponent.unitAI.type == "Hero") count++;
        }
        if (count < 8) return;
        gameworld.__arenaFirstTurn = {owner:owner, frame:_root.server.gameFrame + 4,
            enemy:0, ally:0, batches:[null, [], [], []]};
    }

    // 只接走本该在当前槽执行的首次调用。双方各自从零开始，保留各自第一人的原始时机。
    public static function deferFirstTurn(turn:Object, target:MovieClip):Boolean {
        if (turn.frame !== _root.server.gameFrame || target.unitAI == null || target.unitAI.type != "Hero"
                || target._parent !== _root.gameworld || turn.owner !== _root.gameworld.__stageReturnWorldIdentity) return false;
        var index:Number = target.是否为敌人 ? turn.enemy++ : turn.ally++;
        var offset:Number = index % 4;
        if (offset == 0) return false;
        turn.batches[offset].push({actor:target, ai:target.unitAI, dispatcher:target.dispatcher,
            id:target.updateEventComponentID});
        return true;
    }

    public static function tickFirstTurn(manager:Object, turn:Object):Void {
        var gameworld:MovieClip = manager.gameworld;
        var offset:Number = _root.server.gameFrame - turn.frame;
        if (gameworld !== _root.gameworld || gameworld.__stageReturnWorldIdentity !== turn.owner
                || !manager.isActive || manager.isFinished || manager.isFailed || offset >= 4) {
            delete gameworld.__arenaFirstTurn;
            return;
        }
        if (offset <= 0 || !_root.server.gameFrameAdvanced || _root.暂停 === true) return;
        var batch:Array = turn.batches[offset];
        if (batch == null) return;
        turn.batches[offset] = null;
        for (var i:Number = 0; i < batch.length; i++) {
            if (!manager.isActive || manager.isFailed || manager.isFinished || manager.gameworld !== gameworld
                    || gameworld.__arenaFirstTurn !== turn || gameworld !== _root.gameworld
                    || gameworld.__stageReturnWorldIdentity !== turn.owner || _root.暂停 === true) break;
            var row:Object = batch[i];
            var actor:MovieClip = row.actor;
            // AVM1 同名影片可能换代，复核 AI 和注册实例，封印、阵亡或换装后不补打。
            if (actor == null || actor._parent !== gameworld || actor.unitAI !== row.ai || actor.dispatcher !== row.dispatcher
                    || actor.updateEventComponentID !== row.id || !(actor.hp > 0)
                    || actor._封印冻结 === true || actor._warlordActionAiHeld === true) continue;
            try {
                actor.unitAI.update();
            } catch (error) {
                trace("[Arena] first update failed: " + error);
            }
        }
        if (offset == 3 && gameworld.__arenaFirstTurn === turn) delete gameworld.__arenaFirstTurn;
    }
}
