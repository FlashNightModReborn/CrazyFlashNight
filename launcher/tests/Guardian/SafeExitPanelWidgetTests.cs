using Newtonsoft.Json.Linq;
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class SafeExitPanelWidgetTests
    {
        private class Capture
        {
            public List<Keys> SentKeys = new List<Keys>();
            public List<string> Posts = new List<string>();
            public int Exit;
            public int Sends;
            public List<JObject> Cancels = new List<JObject>();
            public JObject Last;
            public bool Current=true;
            public bool Send(string wire)
            {
                var message = JObject.Parse(wire.TrimEnd('\0'));
                if ((string)message["phase"] == "cancel")
                {
                    Cancels.Add(message);
                    return true; // No response. Last still identifies the in-flight write/check.
                }
                Sends++;
                Last=message;
                return true;
            }
            public JObject Reply(bool covered=true) => new JObject {
                ["task"]="safe_exit_response", ["phase"]=Last["phase"],
                ["operationId"]=Last["operationId"], ["covered"]=covered,
                ["commitId"]="commit", ["saveId"]="role", ["rev"]=9 };
        }

        private static LauncherCommandRouter MakeRouter(Capture c)
        {
            return new LauncherCommandRouter(
                socketServer: null,
                onSendKey: k => c.SentKeys.Add(k),
                onToggleFullscreen: () => { },
                onToggleLog: () => { },
                onForceExit: () => c.Exit++,
                postToWeb: s => c.Posts.Add(s));
        }

        private static SafeExitPanelWidget MakeWidget(out LauncherCommandRouter router, out Capture cap)
        {
            cap = new Capture();
            router = MakeRouter(cap);
            // Control 实例无需 handle；ScreenBounds 不参与本测试断言（用 Visible 间接判定）
            Control anchor = new Control();
            SafeExitPanelWidget w = new SafeExitPanelWidget(anchor, router);
            w.ForceGameReady(true);
            // 模拟 NativeHudOverlay 的唯一组合 owner：每次 transaction demand 变化后
            // 重新计算一次，并把同一个投影送回 widget。
            w.BoundsOrVisibilityChanged += delegate
            {
                NativeHudOverlay.ResolveAndProjectRightContextSlotOwner(null, w);
            };
            router.OnSafeExitArm = w.Arm;
            router.OnSafeExitSendFailed = w.FailAttempt;
            router.TryConsumeSafeExitConfirm =
                w.TryAuthorizeExitConfirm;
            var c=cap;
            router.SetGameCommandSenderForTests(c.Send);
            router.PresentSafeExit = w.AcceptReceipt;
            router.IsCurrentExitCommit = (generation,operation,commit,saveId,rev) =>
                c.Current && generation==0 && operation==(string)c.Last["operationId"]
                && commit=="commit" && saveId=="role" && rev==9;
            return w;
        }

        private static void AssertCancel(Capture capture, JObject request)
        {
            string op = (string)request["operationId"];
            Assert.Matches("^[0-9a-f]{32}$", op);
            Assert.True(JToken.DeepEquals(new JObject {
                ["task"]="cmd", ["action"]="safeExit", ["phase"]="cancel", ["operationId"]=op
            }, Assert.Single(capture.Cancels)));
        }

        [Theory]
        [InlineData(null, "存盘成功")]
        [InlineData("false", "存盘成功")]
        [InlineData("\"true\"", "存盘成功")]
        [InlineData("true", "已存·已暂停")]
        public void PauseHintNeedsAnExplicitAcknowledgementAndDoesNotChangeTheExitProof(string ack, string text)
        {
            var panel = MakeWidget(out var router, out var capture);
            router.Dispatch("SAFEEXIT");
            Assert.True(JToken.DeepEquals(new JValue(true), capture.Last["pauseForExit"]));
            var saved = capture.Reply();
            if (ack != null) saved["pausedForExit"] = JToken.Parse(ack);
            router.AcceptSafeExitResponse(saved, 0);
            Assert.Equal(text, panel.ReceiptText);
            var decision = router.CurrentSafeExit;
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal("check", (string)capture.Last["phase"]);
            Assert.True(JToken.DeepEquals(new JValue(true), capture.Last["pauseForExit"]));
            router.CancelSafeExit(decision, "stale_decision");
            router.AcceptSafeExitResponse(saved, 0);
            Assert.True(panel.IsSavingState);
            router.AcceptSafeExitResponse(capture.Reply(), 0);
            router.CancelSafeExit(decision, "stale_decision");
            panel.HandleUiData(new UiDataPacket("s:0"));
            Assert.Equal(1, capture.Exit);
            Assert.Empty(capture.Cancels);
        }

        [Theory]
        [InlineData("user")]
        [InlineData("idle")]
        [InlineData("slot")]
        [InlineData("disconnect")]
        [InlineData("not_ready")]
        [InlineData("replaced")]
        public void RetiringADecisionCancelsExactlyItsOperationAndNeverChecks(string reason)
        {
            var panel = MakeWidget(out var router, out var capture);
            router.Dispatch("SAFEEXIT");
            var saved = capture.Reply();
            router.AcceptSafeExitResponse(saved, 0);
            var decision = router.CurrentSafeExit;
            switch (reason)
            {
                case "user":
                    panel.InternalDownIndex = 0;
                    panel.TryFireButtonClick(0);
                    break;
                case "idle": panel.Tick(5000); break;
                case "slot": panel.ApplySlotOwner(RightContextSlotOwner.StageDecision); break;
                case "disconnect": router.SafeExitConnectionForTests = _ => false; panel.Tick(1); break;
                case "not_ready": panel.HandleUiData(new UiDataPacket("s:0|s:1|sv:2")); break;
                case "replaced": router.Dispatch("SAFEEXIT"); break;
            }
            router.CancelSafeExit(decision, "stale");
            router.AcceptSafeExitResponse(saved, 0);
            router.Dispatch("EXIT_CONFIRM");
            AssertCancel(capture, saved);
            Assert.Equal(0, capture.Exit);
            if (reason == "replaced")
            {
                Assert.Equal(2, capture.Sends);
                Assert.NotEqual((string)saved["operationId"], (string)capture.Last["operationId"]);
                Assert.True(panel.IsSavingState);
            }
            else
            {
                Assert.Equal(1, capture.Sends);
                Assert.False(panel.IsArmed);
                Assert.Null(router.CurrentSafeExit);
            }
        }

        [Theory]
        [InlineData(0, 25000)]
        [InlineData(14000, 29000)]
        public void HoverNeverExtendsTheGameLeaseEvenWithoutAnimationTicks(int receiptAt, int deadline)
        {
            var panel = MakeWidget(out var router, out var capture);
            long now = 0;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            var saved = capture.Reply();
            now = receiptAt;
            router.AcceptSafeExitResponse(saved, 0);
            panel.SetHoverForTest(1);
            now = deadline - 1;
            panel.Tick(1);
            Assert.True(panel.IsDoneState);
            now++;
            panel.InternalDownIndex = 1;
            panel.TryFireButtonClick(1);
            router.Dispatch("EXIT_CONFIRM");
            Assert.False(panel.Visible);
            AssertCancel(capture, saved);
            Assert.Equal(1, capture.Sends);
            Assert.Equal(0, capture.Exit);
        }

        [Fact]
        public void HoverKeepsOnlyTheUnusedPartOfTheFiveSecondsWhenAnimationWasSuspended()
        {
            var panel = MakeWidget(out var router, out var capture);
            long now = 0;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            router.AcceptSafeExitResponse(capture.Reply(), 0);
            now = 4000;
            panel.SetHoverForTest(1);
            now = 13000;
            panel.SetHoverForTest(-1);
            Assert.Equal(1000, panel.DoneAutoDismissRemainingMsForTest);
            now += 1000;
            router.Dispatch("EXIT_CONFIRM");
            AssertCancel(capture, capture.Last);
            Assert.False(panel.IsArmed);
            Assert.Equal(1, capture.Sends);
            Assert.Equal(0, capture.Exit);
        }

        [Fact]
        public void ReentrantExplicitSaveDuringCancelDoesNotInheritThePreviousFailure()
        {
            var panel = MakeWidget(out var router, out var capture);
            router.Dispatch("SAFEEXIT");
            var previous = capture.Reply(false);
            router.SetGameCommandSenderForTests(wire =>
            {
                capture.Send(wire);
                if (capture.Sends == 1 && capture.Cancels.Count == 1) router.Dispatch("SAFEEXIT");
                return true;
            });
            router.AcceptSafeExitResponse(previous, 0);
            AssertCancel(capture, previous);
            Assert.True(panel.IsSavingState);
            Assert.Equal(2, capture.Sends);
            router.AcceptSafeExitResponse(capture.Reply(), 0);
            Assert.True(panel.IsDoneState);
        }

        [Theory]
        [InlineData("save", "missing")]
        [InlineData("save", "reentrant")]
        [InlineData("save", "throw")]
        [InlineData("save", "not_ready")]
        [InlineData("save", "late")]
        [InlineData("check", "missing")]
        [InlineData("check", "throw")]
        [InlineData("check", "not_ready")]
        [InlineData("check", "late")]
        [InlineData("check", "disconnect")]
        [InlineData("check", "send")]
        [InlineData("check", "verify")]
        public void UnavailableReceiptRevokesThePhaseEvenIfAValidResponseArrivesLater(string phase, string fault)
        {
            var panel = MakeWidget(out var router, out var capture);
            long now = 0;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            if (phase == "check")
            {
                router.AcceptSafeExitResponse(capture.Reply(), 0);
                if (fault == "send")
                    router.SetGameCommandSenderForTests(wire => { capture.Send(wire); return false; });
                router.Dispatch("EXIT_CONFIRM");
            }
            var saved = capture.Reply();
            switch (fault)
            {
                case "missing": router.PresentSafeExit = _ => false; break;
                case "reentrant":
                    router.PresentSafeExit = final =>
                    {
                        panel.AcceptReceipt(final);
                        router.Dispatch("EXIT_CONFIRM");
                        return false;
                    };
                    break;
                case "throw": router.PresentSafeExit = _ => throw new InvalidOperationException(); break;
                case "verify": router.IsCurrentExitCommit = (_, _, _, _, _) => throw new InvalidOperationException(); break;
                case "not_ready": panel.HandleUiData(new UiDataPacket("s:0|s:1")); break;
                case "late": now += LauncherCommandRouter.SafeExitTimeoutMs; break;
                case "disconnect": router.SafeExitConnectionForTests = _ => false; break;
            }
            router.AcceptSafeExitResponse(saved, 0);
            router.AcceptSafeExitResponse(saved, 0);
            router.Dispatch("EXIT_CONFIRM");
            AssertCancel(capture, saved);
            Assert.Null(router.CurrentSafeExit);
            Assert.False(panel.TryAuthorizeExitConfirm());
            Assert.Equal(phase == "check" ? 2 : 1, capture.Sends);
            Assert.Equal(0, capture.Exit);
        }

        [Fact]
        public void ArmedWithoutCompositionOwner_HasNoVisualGeometryOrHitBox()
        {
            Capture cap = new Capture();
            LauncherCommandRouter router = MakeRouter(cap);
            SafeExitPanelWidget w = new SafeExitPanelWidget(new Control(), router);
            w.ForceGameReady(true);

            w.Arm();

            Assert.True(w.RequestsTransactionDecision);
            Assert.Equal(RightContextSlotOwner.Hidden, w.SlotOwnerForTest);
            Assert.False(w.Visible);
            Assert.False(w.PaintsTransactionDecisionForTest);
            Assert.False(w.SlotHitBoxActiveForTest);
            Assert.Equal(Rectangle.Empty, w.ScreenBounds);
            Assert.False(w.TryHitTest(Point.Empty));

            w.ApplySlotOwner(RightContextSlotOwner.TransactionDecision);
            Assert.True(w.Visible);
            Assert.True(w.PaintsTransactionDecisionForTest);

            w.ApplySlotOwner(RightContextSlotOwner.ActionableNotice);
            Assert.False(w.Visible);
            Assert.False(w.SlotHitBoxActiveForTest);
        }

        private static IReadOnlyDictionary<string, string> Snapshot(params string[] kvPieces)
        {
            // pieces 形如 "sv:1" / "s:1"。key = ":" 前段；value = 整段（与 UiData 现有契约一致）。
            Dictionary<string, string> dict = new Dictionary<string, string>();
            foreach (string p in kvPieces)
            {
                int colon = p.IndexOf(':');
                string k = colon > 0 ? p.Substring(0, colon) : p;
                dict[k] = p;
            }
            return dict;
        }

        // ── HIGH 回归：sv-only 不能显示面板 ──
        [Fact]
        public void Sv1_WithoutArm_DoesNotShowPanel()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            // 模拟普通自动存盘：sv:1 直接来，没有 SAFEEXIT click 的 Arm
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.False(w.Visible);
            Assert.False(w.IsArmed);
            Assert.False(w.IsSavingState);
        }

        [Fact]
        public void Sv2_WithoutArm_DoesNotShowPanel()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            w.OnUiDataChanged(Snapshot("sv:2"), new HashSet<string> { "sv" });
            Assert.False(w.Visible);
            Assert.False(w.IsDoneState);
        }

        [Fact]
        public void PriorUnarmedSv2_ThenArm_StartsFreshSaving()
        {
            // 高优先级回归：普通存盘（自动存盘/商店关闭/升级）先把 unarmed widget 推到 Done。
            // 玩家随后点 SAFEEXIT，Arm() 必须强制复位到 Saving，
            // 否则 Visible 立刻显示「取消/退出」按钮，早于本次 safeExit 真正的 sv:1/2，存在数据丢失风险。
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            // 模拟普通商店关闭存盘：unarmed 状态下 sv:1 → sv:2 推达
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            w.OnUiDataChanged(Snapshot("sv:2"), new HashSet<string> { "sv" });
            Assert.False(w.Visible);
            Assert.False(w.IsDoneState);

            // 玩家点 SAFEEXIT
            w.Arm();
            Assert.True(w.Visible);
            Assert.True(w.IsArmed);
            Assert.True(w.IsSavingState); // 必须强制复位到 Saving
            Assert.False(w.IsDoneState);  // 不能保留旧 Done
        }

        // ── Arm 路径正常显示 ──
        [Fact]
        public void Arm_ThenSv1_ShowsSavingPanel()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            Assert.True(w.Visible);
            Assert.True(w.IsArmed);
            Assert.True(w.IsSavingState); // Arm() 立刻进 Saving 防 sv:1 race
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.Visible);
            Assert.True(w.IsSavingState);
        }


        [Theory]
        [InlineData("sv:2")]
        [InlineData("sv:1|sv:2")]
        [InlineData("sv:3|sv:2|sv:1|sv:2")]
        public void BackgroundEventsCannotConfirmExit(string events)
        {
            var w=MakeWidget(out var router,out var cap);
            router.Dispatch("SAFEEXIT");
            w.HandleUiData(new UiDataPacket(events));
            router.Dispatch("EXIT_CONFIRM");
            Assert.True(w.IsSavingState);
            Assert.False(w.TryAuthorizeExitConfirm());
            Assert.Equal(0,cap.Exit);
            router.AcceptSafeExitResponse(cap.Reply(),0);
            Assert.True(w.IsDoneState);
        }

        [Fact]
        public void StaleSessionAndOtherGenerationCannotConsumeRetry()
        {
            var w=MakeWidget(out var router,out var cap);
            router.Dispatch("SAFEEXIT");var stale=cap.Reply();
            router.AcceptSafeExitResponse(cap.Reply(covered: false), 0);
            Assert.True(w.IsFailedState);
            router.Dispatch("SAFEEXIT");
            Assert.NotEqual((string)stale["operationId"],(string)cap.Last["operationId"]);
            router.AcceptSafeExitResponse(stale,0);
            router.AcceptSafeExitResponse(cap.Reply(),1);
            Assert.True(w.IsSavingState);
            w.Tick(16000);
            router.AcceptSafeExitResponse(cap.Reply(),0);
            Assert.True(w.IsFailedState);
            Assert.Equal(0,cap.Exit);
        }

        [Fact]
        public void DoubleClickSafeExit_WhileSaveInFlight_CoalescesWithoutOverwritingOperationId()
        {
            var w = MakeWidget(out var router, out var cap);
            int arms = 0;
            router.OnSafeExitArm += () => arms++;
            long now = 100;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            var first = cap.Reply();
            router.Dispatch("SAFEEXIT");
            Assert.Equal(1, cap.Sends);
            Assert.Equal(1, arms);
            Assert.Equal((string)first["operationId"], (string)cap.Last["operationId"]);
            now += LauncherCommandRouter.SafeExitTimeoutMs - 1;
            router.AcceptSafeExitResponse(first, 0);
            Assert.True(w.IsDoneState);
            router.Dispatch("EXIT_CONFIRM");
            var check = cap.Reply();
            Assert.Equal("check", (string)check["phase"]);
            Assert.Equal((string)first["operationId"], (string)check["operationId"]);
            now += 2;
            router.Dispatch("SAFEEXIT");
            Assert.Equal(2, cap.Sends);
            Assert.Equal(2, arms);
            router.AcceptSafeExitResponse(check, 0);
            Assert.Equal(1, cap.Exit);
        }

        [Fact]
        public void SafeExit_AfterTimeoutOrCancel_StartsFreshOperation()
        {
            var w = MakeWidget(out var router, out var cap);
            long now = 0;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            var stale = cap.Reply();
            now += LauncherCommandRouter.SafeExitTimeoutMs - 1;
            router.Dispatch("SAFEEXIT");
            Assert.Equal(1, cap.Sends);
            now++;
            router.Dispatch("SAFEEXIT");
            var retry = cap.Reply();
            Assert.Equal(2, cap.Sends);
            Assert.NotEqual((string)stale["operationId"], (string)retry["operationId"]);
            router.AcceptSafeExitResponse(stale, 0);
            Assert.True(w.IsSavingState);
            router.AcceptSafeExitResponse(retry, 0);
            Assert.True(w.IsDoneState);
            w.InternalDownIndex = 0;
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.Cancelled, w.TryFireButtonClick(0));
            router.Dispatch("SAFEEXIT");
            Assert.Equal(3, cap.Sends);
            Assert.Equal("save", (string)cap.Last["phase"]);
            Assert.NotEqual((string)retry["operationId"], (string)cap.Last["operationId"]);
            Assert.True(w.IsSavingState);
            Assert.Equal(0, cap.Exit);
        }

        [Fact]
        public void RejectedCheckKeepsThePriorSaveDistinctAndNeverReplaysTheWrite()
        {
            var widget = MakeWidget(out var router, out var cap);
            router.Dispatch("SAFEEXIT");
            Assert.Equal("存盘中…", widget.ReceiptText);
            router.AcceptSafeExitResponse(cap.Reply(), 0);
            Assert.Equal("存盘成功", widget.ReceiptText);
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal("退出复核中…", widget.ReceiptText);
            router.AcceptSafeExitResponse(cap.Reply(false), 0);
            Assert.Equal("已存·未退出", widget.ReceiptText);
            Assert.Equal(2, cap.Sends);
            Assert.Equal(0, cap.Exit);
            Assert.False(widget.TryAuthorizeExitConfirm());
            string prior = (string)cap.Last["operationId"];
            router.Dispatch("SAFEEXIT");
            Assert.NotEqual(prior, (string)cap.Last["operationId"]);
            router.AcceptSafeExitResponse(cap.Reply(false), 0);
            Assert.Equal("存盘未确认", widget.ReceiptText);
            Assert.Equal(0, cap.Exit);
        }

        [Theory]
        [InlineData("rev")]
        [InlineData("commitId")]
        [InlineData("saveId")]
        [InlineData("dirty")]
        [InlineData("newPublish")]
        public void FinalCoverageIsCheckedWhenThePlayerConfirms(string drift)
        {
            var w=MakeWidget(out var router,out var cap);
            router.Dispatch("SAFEEXIT");var saved=cap.Reply();
            router.AcceptSafeExitResponse(saved,0);
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal("check",(string)cap.Last["phase"]);
            Assert.Equal((string)saved["operationId"],(string)cap.Last["operationId"]);
            Assert.Equal("commit",(string)cap.Last["commitId"]);
            Assert.True(w.IsSavingState);
            router.AcceptSafeExitResponse(saved,0);
            var check=cap.Reply(drift!="dirty");
            if(drift=="rev")check["rev"]=10;
            if(drift=="commitId"||drift=="saveId")check[drift]="changed";
            if(drift=="newPublish")cap.Current=false;
            router.AcceptSafeExitResponse(check,0);
            router.AcceptSafeExitResponse(cap.Reply(),0);
            Assert.Equal(0,cap.Exit);
            Assert.True(w.IsFailedState);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void BothSavePhasesStayFencedByTheSameSavingPanelDeadline(bool final)
        {
            var widget = MakeWidget(out var router, out var cap);
            router.Dispatch("SAFEEXIT");
            if (final)
            {
                router.AcceptSafeExitResponse(cap.Reply(), 0);
                router.Dispatch("EXIT_CONFIRM");
            }
            widget.Tick(LauncherCommandRouter.SafeExitTimeoutMs - 1);
            Assert.True(widget.IsSavingState);
            widget.Tick(1);
            Assert.True(widget.IsFailedState);
            AssertCancel(cap, cap.Last);
            router.AcceptSafeExitResponse(cap.Reply(), 0);
            Assert.False(widget.IsDoneState);
            Assert.Equal(0, cap.Exit);
        }

        [Theory]
        [InlineData("role",10,true,1)]
        [InlineData("role",10,false,0)]
        [InlineData("another",10,true,0)]
        [InlineData("role",11,true,0)]
        [InlineData("role",9,true,0)]
        public void FlowClockRefreshRequiresImmediateSuccessorFromSameExit(
            string role, int revision, bool stored, int expected)
        {
            var widget=MakeWidget(out var router,out var cap);
            router.Dispatch("SAFEEXIT");
            var saved=cap.Reply();
            router.AcceptSafeExitResponse(saved,0);
            router.Dispatch("EXIT_CONFIRM");
            Assert.True(widget.IsSavingState);
            var second=cap.Reply();
            second["commitId"]="time.refresh";second["rev"]=revision;second["saveId"]=role;
            router.IsCurrentExitCommit=(gen,op,id,slot,rev)=> stored && gen==0
                && op==(string)saved["operationId"] && id=="time.refresh" && slot==role && rev==revision;
            router.AcceptSafeExitResponse(second,0);
            router.AcceptSafeExitResponse(second,0);
            Assert.Equal(expected,cap.Exit);
        }

        [Theory]
        [InlineData("covered")]
        [InlineData("missingRev")]
        [InlineData("commitId")]
        [InlineData("saveId")]
        [InlineData("staleHead")]
        public void UnprovenSaveFailsClosedAndOnlyFreshRetryCanExit(string drift)
        {
            var w = MakeWidget(out var router, out var cap);
            router.Dispatch("SAFEEXIT");
            var first = cap.Reply();
            switch (drift)
            {
                case "covered": first["covered"] = "true"; break;
                case "missingRev": first.Remove("rev"); break;
                case "commitId": first["commitId"] = "other"; break;
                case "saveId": first["saveId"] = "other"; break;
                case "staleHead": cap.Current = false; break;
            }
            router.AcceptSafeExitResponse(first, 0);
            Assert.True(w.IsFailedState);
            Assert.False(w.TryAuthorizeExitConfirm());
            Assert.Equal(0, cap.Exit);
            Assert.Empty(cap.Posts);
            cap.Current = true;
            router.Dispatch("SAFEEXIT");
            router.AcceptSafeExitResponse(first, 0);
            Assert.True(w.IsSavingState);
            router.AcceptSafeExitResponse(cap.Reply(), 0);
            Assert.True(w.IsDoneState);
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal("check", (string)cap.Last["phase"]);
            Assert.Equal(0, cap.Exit);
            router.AcceptSafeExitResponse(cap.Reply(), 0);
            Assert.Equal(1, cap.Exit);
        }

        [Fact]
        public void FailedRetry_RequiresItsOwnResponse()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            long now = 0;
            router.SafeExitNowMsForTests = () => now;
            router.Dispatch("SAFEEXIT");
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            now += LauncherCommandRouter.SafeExitTimeoutMs;
            w.FailAttempt();

            Assert.True(w.Visible);
            Assert.True(w.IsFailedState);
            Assert.False(w.IsDoneState);
            Assert.False(w.WantsAnimationTick);

            w.InternalDownIndex = 1;
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(1);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.Retried, outcome);
            Assert.Equal(0, cap.Exit);
            Assert.True(w.IsArmed);
            Assert.True(w.IsSavingState);

            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            now += LauncherCommandRouter.SafeExitTimeoutMs;
            w.FailAttempt();
            Assert.True(w.IsFailedState);

            w.InternalDownIndex = 1;
            outcome = w.TryFireButtonClick(1);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.Retried, outcome);
            Assert.True(w.IsSavingState);
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            w.FailAttempt();

            Assert.True(w.IsFailedState);
            Assert.Equal(3, cap.Sends);
            Assert.Equal(3, cap.Cancels.Count);
            Assert.Equal(0, cap.Exit);
            Assert.Empty(cap.Posts);
        }

        [Fact]
        public void SafeExitSendFalseImmediatelyFailsNativeWithoutExiting()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w =
                MakeWidget(out router, out cap);
            router.SetGameCommandSenderForTests(
                wire =>
                {
                    cap.Send(wire);
                    return false;
                });

            router.Dispatch("SAFEEXIT");

            Assert.Equal(1, cap.Sends);
            AssertCancel(cap, cap.Last);
            Assert.True(w.Visible);
            Assert.True(w.IsArmed);
            Assert.True(w.IsFailedState);
            Assert.False(w.IsSavingState);
            Assert.Equal(0, cap.Exit);
            Assert.Empty(cap.Posts);
        }

        [Fact]
        public void SafeExitSendThrowImmediatelyFailsNativeWithoutExiting()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w =
                MakeWidget(out router, out cap);
            router.SetGameCommandSenderForTests(
                wire =>
                {
                    cap.Send(wire);
                    throw new System.InvalidOperationException(
                        "safe exit transport down");
                });

            router.Dispatch("SAFEEXIT");

            Assert.Equal(1, cap.Sends);
            AssertCancel(cap, cap.Last);
            Assert.True(w.Visible);
            Assert.True(w.IsArmed);
            Assert.True(w.IsFailedState);
            Assert.Equal(0, cap.Exit);
            Assert.Empty(cap.Posts);
        }

        [Fact]
        public void DoneRow_RightmostPixelStillHitsExitButton()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));

            Assert.Equal(1, w.HitButtonForTest(203, 16, new System.Drawing.Rectangle(0, 0, 204, 32)));
        }

        [Fact]
        public void DoneRow_AutoDismissesAfterFiveSecondsWithoutExiting()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));

            Assert.Equal(5000, SafeExitPanelWidget.DoneAutoDismissMsForTest);
            Assert.Equal(5000, w.DoneAutoDismissRemainingMsForTest);
            Assert.True(w.WantsAnimationTick);

            w.Tick(4999);
            Assert.True(w.Visible);
            Assert.Equal(0, cap.Exit);

            w.Tick(1);
            Assert.False(w.Visible);
            Assert.False(w.IsArmed);
            Assert.True(w.IsDismissed);
            Assert.False(w.IsDoneState);
            Assert.Equal(0, cap.Exit);
        }

        [Fact]
        public void DoneRow_ButtonHoverPausesAutoDismissUntilPointerLeaves()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));

            w.SetHoverForTest(1);
            Assert.False(w.WantsAnimationTick);
            w.Tick(5000);
            Assert.True(w.Visible);
            Assert.Equal(5000, w.DoneAutoDismissRemainingMsForTest);

            w.SetHoverForTest(-1);
            Assert.True(w.WantsAnimationTick);
            w.Tick(5000);
            Assert.False(w.Visible);
            Assert.Equal(0, cap.Exit);
        }

        // ── 取消 → 重开 ──
        [Fact]
        public void Cancel_DisarmsAndDismisses_ThenRearmRestores()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));
            // 模拟：down + up 都命中 EXIT_CANCEL (idx 0)
            w.InternalDownIndex = 0;
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(0);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.Cancelled, outcome);
            Assert.False(w.Visible);
            Assert.False(w.IsArmed);
            Assert.True(w.IsDismissed);
            Assert.Equal(0, cap.Exit); // 取消不应调 ForceExit

            // 重新 Arm 应该恢复显示
            w.Arm();
            Assert.True(w.Visible);
            Assert.False(w.IsDismissed);
        }

        // ── EXIT_CONFIRM dispatch ──
        [Fact]
        public void ExitConfirm_DispatchesAndDisarms()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            router.Dispatch("SAFEEXIT");
            router.AcceptSafeExitResponse(cap.Reply(),0);
            w.InternalDownIndex = 1; // EXIT_CONFIRM
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(1);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.Confirmed, outcome);
            Assert.Equal(0,cap.Exit);
            Assert.True(w.IsSavingState);
            var verified=cap.Reply();
            router.AcceptSafeExitResponse(verified,0);
            router.AcceptSafeExitResponse(verified,0);
            Assert.False(w.IsArmed);
            Assert.Equal(1, cap.Exit);

            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal(1, cap.Exit);
        }

        [Fact]
        public void RawExitConfirm_IsRejectedWhenUnarmedSavingOrFailed()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w =
                MakeWidget(out router, out cap);

            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal(0, cap.Exit);

            w.Arm();
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal(0, cap.Exit);
            Assert.True(w.IsArmed);
            Assert.True(w.IsSavingState);

            w.FailAttempt();
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal(0, cap.Exit);
            Assert.True(w.IsArmed);
            Assert.True(w.IsFailedState);
        }

        private sealed class PacketRoute : IDisposable
        {
            private readonly SafeExitPanelWidget _widget;
            private readonly Form _owner;
            private readonly Control _anchor;
            private readonly NativeHudOverlay _hud;

            public PacketRoute(SafeExitPanelWidget widget, bool native)
            {
                _widget = widget;
                if (!native) return;
                _owner = new Form();
                _anchor = new Control();
                _hud = new NativeHudOverlay(_owner, _anchor);
                _hud.AddWidget(widget);
                // 仅创建隐藏窗口和消息队列，走真实 HandleUiData / BeginInvoke 分发。
                _ = _hud.Handle;
            }

            public void Send(string raw)
            {
                var packet = new UiDataPacket(raw);
                if (_hud == null) _widget.HandleUiData(packet);
                else
                {
                    _hud.HandleUiData(packet);
                    Application.DoEvents();
                }
            }

            public void Dispose()
            {
                _hud?.Dispose();
                _anchor?.Dispose();
                _owner?.Dispose();
            }
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void BothHudRoutesIgnoreSaveFeedbackButRetireOnGameChange(bool native)
        {
            var w=MakeWidget(out var router,out var cap);
            using var route=new PacketRoute(w,native);
            router.Dispatch("SAFEEXIT");
            route.Send("s:1|sv:1|sv:2|sv:3|sv:1|sv:2");
            Assert.True(w.IsSavingState);Assert.False(w.TryAuthorizeExitConfirm());
            router.AcceptSafeExitResponse(cap.Reply(),0);
            Assert.True(w.IsDoneState);
            route.Send("sv:3|sv:1");
            Assert.True(w.IsDoneState);
            route.Send("s:0|s:1|sv:2");
            Assert.False(w.IsArmed);
            router.Dispatch("EXIT_CONFIRM");
            Assert.Equal(0,cap.Exit);
        }
        [Fact]
        public void DownCancelUpExit_DoesNotTrigger()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));
            // 玩家按住 EXIT_CANCEL（idx 0）拖到 EXIT_CONFIRM（idx 1）松开
            w.InternalDownIndex = 0;
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(1);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.MismatchedDownUp, outcome);
            Assert.True(w.IsArmed); // 状态不变
            Assert.Equal(0, cap.Exit); // 不可触发退出
        }

        [Fact]
        public void DownExitUpCancel_DoesNotTrigger()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));
            w.InternalDownIndex = 1; // EXIT_CONFIRM
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(0); // 松开在 EXIT_CANCEL
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.MismatchedDownUp, outcome);
            Assert.False(w.IsDismissed);
            Assert.True(w.IsArmed);
        }

        [Fact]
        public void NoDown_UpClick_DoesNotTrigger()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));
            // 按下不在 widget 内（_downIndex 默认 -1），松开命中 EXIT_CONFIRM
            SafeExitPanelWidget.ClickOutcome outcome = w.TryFireButtonClick(1);
            Assert.Equal(SafeExitPanelWidget.ClickOutcome.MismatchedDownUp, outcome);
            Assert.Equal(0, cap.Exit);
        }

        [Fact]
        public void SaveStateChange_ClearsPendingButtonGesture()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.FailAttempt();
            w.InternalDownIndex = 1;
            w.Arm();
            Assert.True(w.AcceptReceipt(false));

            Assert.Equal(-1, w.InternalDownIndex);
            Assert.Equal(
                SafeExitPanelWidget.ClickOutcome.MismatchedDownUp,
                w.TryFireButtonClick(1));
            Assert.Equal(0, cap.Exit);
        }

        // ── s:0 完整复位 ──
        [Fact]
        public void GameNotReady_DisarmsAndResets()
        {
            LauncherCommandRouter router; Capture cap;
            SafeExitPanelWidget w = MakeWidget(out router, out cap);
            w.Arm();
            w.OnUiDataChanged(Snapshot("sv:1"), new HashSet<string> { "sv" });
            Assert.True(w.AcceptReceipt(false));
            Assert.True(w.Visible);
            // 游戏切到未就绪
            w.OnUiDataChanged(Snapshot("s:0"), new HashSet<string> { "s" });
            Assert.False(w.Visible);
            Assert.False(w.IsArmed);
            Assert.False(w.IsDoneState);
            Assert.False(w.IsSavingState);
        }

        // ── 解析 helper（保留旧覆盖） ──
        [Theory]
        [InlineData("sv:1", 1)]
        [InlineData("sv:2", 2)]
        [InlineData("sv:3", 3)]
        [InlineData("sv:0", 0)]
        [InlineData("1", 1)]
        [InlineData("", 0)]
        [InlineData(null, 0)]
        public void ParseSv_PrefixedAndBare(string input, int expected)
        {
            Assert.Equal(expected, UiValueParser.ParseUiIntValue(input, 0));
        }
    }
}
