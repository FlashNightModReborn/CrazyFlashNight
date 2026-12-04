using System;
using System.Collections.Generic;
using CF7Launcher.Tasks;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Launcher.Tests.Tasks
{
    public sealed class BookshelfTaskTests
    {
        [Theory]
        [InlineData("switch")]
        [InlineData("return")]
        public void RegressionScopeRejectsPlayerDestinationBeforeResolution(string kind)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted, _ => throw new InvalidOperationException("must not read a player destination"));
            task.SetAutomationSlotAdmission(slot => slot == "cf7_agent_152_a28");
            var request = Request("commit", kind:kind);
            request["payload"]["target"] = "crazyflasher7_saves";
            task.HandleWebRequest("commit", request);
            Assert.Empty(sent);
            Assert.Equal("automation_slot_denied", posted[0].Value<string>("error"));
        }

        [Fact]
        public void RegressionScopeRejectsUnobservedBookOriginAndCannotBeRebound()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.SetAutomationSlotAdmission(slot => slot == "cf7_agent_152_a28");
            Assert.Throws<InvalidOperationException>(() => task.SetAutomationSlotAdmission(_ => true));
            var request = Request("commit", kind:"play");
            request["payload"]["target"] = "repair-campus";
            task.HandleWebRequest("commit", request);
            Assert.Empty(sent);
            Assert.Equal("automation_slot_denied", posted[0].Value<string>("error"));
        }

        [Fact]
        public void ReturnPresentationIsAdmittedByValidatedReceiptAndKeepsRecoveryIdentity()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); var phases = new List<string>();
            using var task = Create(sent, posted);
            task.SetReturnPresentation((instance, receipt) => { Assert.Equal("bookshelf.panel.1", instance); phases.Add(receipt.Value<string>("phase")); });
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            Assert.True(task.IsReturning); Assert.Empty(phases);
            task.HandleFlashResponse(Response(sent[0], "switching", active:"bookrun_fixture", kind:"return"), _ => { });
            Assert.Equal(new[] { "switching" }, phases); Assert.True(task.IsReturning);
            task.HandleWebRequest("query", Request("query", "call.2"));
            task.HandleFlashResponse(Response(sent[1], "applied", kind:"return"), _ => { });
            Assert.Equal(new[] { "switching", "applied" }, phases); Assert.False(task.IsReturning);
        }
        [Theory]
        [InlineData("foreign_kind")][InlineData("foreign_token")][InlineData("bad_record")]
        public void MalformedReturnCannotSuppressLoadingOrReleaseItsWriteFence(string fault)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); int projections = 0;
            using var task = Create(sent, posted); task.SetReturnPresentation((_, _) => projections++);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", kind:"return");
            if (fault == "foreign_kind") receipt["kind"] = "switch";
            else if (fault == "foreign_token") receipt["token"] = "bookshelf.foreign";
            else receipt["records"] = new JObject { ["bestMs"] = -1, ["clears"] = 1, ["history"] = new JArray() };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(0, projections); Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void HistoryIsOnlyAReadProjectionAndPendingResultCannotClaimPaidSP()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", kind:"return");
            receipt["records"] = new JObject { ["bestMs"] = 600000, ["clears"] = 3, ["history"] = new JArray() };
            receipt["returningResult"] = new JObject { ["runId"] = "bookrun_fixture", ["bookId"] = "repair-campus",
                ["outcome"] = "victory", ["elapsedMs"] = 700000, ["completedAt"] = 0, ["debug"] = false,
                ["sp"] = 45, ["reason"] = "pending" };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error")); Assert.True(task.IsReturning);
        }
        [Fact]
        public void WastelandStartUsesCanonicalPlayAndReturnsToTaskPanel()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                var university = new JObject { ["slot"] = "bookrun_university_existing", ["originSlot"] = "slot_a", ["bookId"] = "repair-campus", ["outcome"] = "active" };
                using var task = Create(sent, posted, slot => SolResolveResult.NewSnapshot(new JObject { ["version"] = "3.0",
                    ["ext"] = new JObject { ["bookshelf"] = new JObject { ["active"] = university } } }, "sol"));
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks",
                    ["cmd"] = "wastelandRecruitStart", ["callId"] = "recruit.1", ["panelInstanceId"] = "tasks.panel.1",
                    ["token"] = "bookshelf.recruit.1", ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(2), ["quickSkills"] = new JArray("小跳", "", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent);
                Assert.Equal("bookshelfCommit", sent[0].Value<string>("action"));
                Assert.Equal("play", sent[0].Value<string>("kind"));
                Assert.Equal("wasteland-recruit", sent[0].Value<string>("target"));
                Assert.StartsWith("bookrun_", sent[0].Value<string>("runSlot"));
                Assert.Equal(6, ((JArray)sent[0]["route"]).Count);
                Assert.Equal(2, ((JArray)sent[0]["skills"])[0].Value<int>("level"));
                Assert.Equal("小跳", ((JArray)sent[0]["quickSkills"])[0].Value<string>());
                var response = Response(sent[0], "switching", sent[0].Value<string>("runSlot"), "play", "wasteland-recruit");
                response["bookId"] = "wasteland-recruit";
                task.HandleFlashResponse(response, _ => { });
                Assert.Equal("tasks", posted[0].Value<string>("panel"));
                Assert.True(posted[0].Value<bool>("success"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandResumeResolvesExactRunAndRejectsForgedRoute()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            var active = new JObject { ["slot"] = "bookrun_recruit_existing", ["originSlot"] = "slot_a", ["bookId"] = "wasteland-recruit", ["startedAt"] = 1000, ["nextMapIndex"] = 0 };
            var savedRun = (JObject)active.DeepClone(); savedRun["startedAt"] = 1400; savedRun["nextMapIndex"] = 2;
            try
            {
                using var task = Create(sent, posted, slot => SolResolveResult.NewSnapshot(new JObject { ["version"] = "3.0",
                    ["ext"] = slot == "slot_a" ? new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } }
                        : new JObject { ["bookRun"] = savedRun } }, "sol"));
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.resume", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["resume"] = true, ["runSlot"] = "bookrun_recruit_existing" });
                Assert.True(sent.Count == 1, "resume rejected: " + string.Join(";", posted.ConvertAll(p => p.Value<string>("error"))));
                Assert.Equal("checkpoint", sent[0].Value<string>("kind"));
                Assert.Equal("bookrun_recruit_existing", sent[0].Value<string>("runSlot"));
                Assert.Equal("bookrun_recruit_existing", sent[0]["snapshot"]?["ext"]?["bookRun"]?.Value<string>("slot"));
                Assert.Equal(2, sent[0]["snapshot"]?["ext"]?["bookRun"]?.Value<int>("nextMapIndex"));
                int count = sent.Count;
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["route"] = new JArray("m0", "m1") });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_route", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }
        [Fact]
        public void WastelandDeleteUsesExactActiveRunAndRejectsForgedSlot()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            var active = new JObject { ["slot"] = "bookrun_recruit_existing", ["originSlot"] = "slot_a", ["bookId"] = "wasteland-recruit", ["outcome"] = "active" };
            var savedRun = (JObject)active.DeepClone();
            try
            {
                using var task = Create(sent, posted, slot => SolResolveResult.NewSnapshot(new JObject { ["version"] = "3.0",
                    ["ext"] = slot == "slot_a" ? new JObject { ["wastelandRecruit"] = new JObject { ["active"] = active } }
                        : new JObject { ["bookRun"] = savedRun } }, "sol"));
                task.HandleWastelandDelete(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                    ["callId"] = "recruit.delete", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["runSlot"] = "bookrun_recruit_existing" });
                Assert.Single(sent);
                Assert.Equal("settle", sent[0].Value<string>("kind"));
                Assert.Equal("bookrun_recruit_existing", sent[0].Value<string>("target"));
                task.HandleFlashResponse(Response(sent[0], "applied", "slot_a", "settle", "bookrun_recruit_existing"), _ => { });
                Assert.Equal("tasks", posted[0].Value<string>("panel"));
                Assert.True(posted[0].Value<bool>("success"));
                int count = sent.Count;
                task.HandleWastelandDelete(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitDelete",
                    ["callId"] = "recruit.delete.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["runSlot"] = "bookrun_forged" });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_target", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandStartValidatesLoadoutBeforeForwarding()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.loadout", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.1",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["loadout"] = new JArray(new JObject { ["name"] = "普通hp药剂", ["count"] = 2 }),
                    ["skills"] = RecruitSkills(), ["quickSkills"] = EmptyQuickSkills() });
                Assert.Single(sent);
                Assert.Equal(2, ((JArray)sent[0]["loadout"])[0].Value<int>("count"));
                int count = sent.Count;
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.loadout.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["loadout"] = new JArray(new JObject { ["name"] = "弹簧", ["count"] = 1 }) });
                Assert.Equal(count, sent.Count);
                Assert.Equal("invalid_loadout", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        [Fact]
        public void WastelandStartRejectsUnknownSkillsAndDuplicateQuickSlots()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            string previous = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
            CF7Launcher.RagTerminal.AgentSaveContext.Set("slot_a");
            try
            {
                using var task = Create(sent, posted);
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.skill.ok", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.skill.ok",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(1), ["quickSkills"] = new JArray("小跳", "", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent);
                var invalidSkills = RecruitSkills(1); invalidSkills[0]["name"] = "闪现";
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.skill.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.skill.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = invalidSkills, ["quickSkills"] = EmptyQuickSkills() });
                Assert.Single(sent); Assert.Equal("invalid_skills", posted[posted.Count - 1].Value<string>("error"));
                task.HandleWastelandRequest(new JObject { ["type"] = "panel", ["panel"] = "tasks", ["cmd"] = "wastelandRecruitStart",
                    ["callId"] = "recruit.quick.bad", ["panelInstanceId"] = "tasks.panel.1", ["token"] = "bookshelf.recruit.quick.bad",
                    ["route"] = new JArray("m0", "m1", "m2", "m3", "m4", "m5"),
                    ["skills"] = RecruitSkills(1), ["quickSkills"] = new JArray("小跳", "小跳", "", "", "", "", "", "", "", "", "", "") });
                Assert.Single(sent); Assert.Equal("invalid_quick_skills", posted[posted.Count - 1].Value<string>("error"));
            }
            finally { if (previous == null) CF7Launcher.RagTerminal.AgentSaveContext.Clear(); else CF7Launcher.RagTerminal.AgentSaveContext.Set(previous); }
        }

        private static JArray RecruitSkills(int jumpLevel = 0) => new JArray(
            new JObject { ["name"] = "小跳", ["level"] = jumpLevel },
            new JObject { ["name"] = "兴奋剂", ["level"] = 0 },
            new JObject { ["name"] = "铁布衫", ["level"] = 0 });
        private static JArray EmptyQuickSkills() => new JArray("", "", "", "", "", "", "", "", "", "", "", "");
        private static JObject Read(string text) => JObject.Parse(text.TrimEnd('\0'));
        private static JObject Request(string cmd, string call = "call.1", string token = "bookshelf.test.1", string kind = "switch", string target = "slot_b")
        {
            var payload = new JObject { ["v"] = 1, ["token"] = token };
            if (cmd == "commit") { payload["kind"] = kind; payload["target"] = target; }
            return new JObject { ["type"] = "panel", ["panel"] = "bookshelf", ["domain"] = "bookshelf", ["cmd"] = cmd,
                ["panelInstanceId"] = "bookshelf.panel.1", ["callId"] = call, ["payload"] = payload };
        }
        private static BookshelfTask Create(List<JObject> sent, List<JObject> posted, Func<string, SolResolveResult> resolve = null)
        {
            var task = new BookshelfTask(() => true, text => { sent.Add(Read(text)); return true; }, 10000,
                () => new JArray(new JObject { ["slot"] = "slot_b", ["name"] = "B" }),
                resolve ?? (_ => SolResolveResult.NewSnapshot(new JObject { ["version"] = "3.0" }, "sol")));
            task.SetPostToWeb(text => posted.Add(Read(text)));
            return task;
        }
        private static JObject Response(JObject wire, string phase = "applied", string active = "slot_b", string kind = "switch", string target = "slot_b")
            => new JObject { ["task"] = "bookshelf_response", ["callId"] = wire["callId"], ["v"] = 1,
                ["operation"] = wire.Value<string>("action") == "bookshelfQuery" ? "query" : "commit",
                ["token"] = wire["token"], ["phase"] = phase, ["success"] = phase != "expired" && phase != "save_pending",
                ["activeSlot"] = active, ["role"] = "B", ["inRun"] = kind == "play", ["unlocked"] = true,
                ["canSwitch"] = phase == "applied", ["kind"] = kind, ["target"] = target };

        [Theory]
        [InlineData("slot_b", true)][InlineData("cf7_a12", true)][InlineData("bookrun_test", false)]
        [InlineData("BOOKRUN_test", false)][InlineData("../slot", false)][InlineData(null, false)]
        public void PermanentCatalogRejectsInternalAndUnsafeSlots(string slot, bool valid)
            => Assert.Equal(valid, BookshelfTask.IsPermanentSlot(slot));

        [Fact]
        public void LeeUnknownWriteSurvivesReaderCloseAndRecoversWithoutReplaying()
        {
            var sent=new List<JObject>(); var posted=new List<JObject>(); var replies=new List<JObject>();
            using var task=Create(sent,posted);
            JObject Lee(string cmd,string call) { var p=Request(cmd,call,kind:"play",target:"lee-trial"); p["panel"]="intelligence"; return p; }
            Action<string> sink=text=>replies.Add(Read(text));
            task.HandleLeeWebRequest("commit",Lee("commit","lee.1"),sink);
            task.HandleFlashResponse(new JObject { ["callId"]=sent[0]["callId"], ["success"]=true },null);
            Assert.True(replies[0].Value<bool>("requiresReconcile"));
            task.ClearPending();
            task.HandleLeeWebRequest("commit",Lee("commit","lee.2"),sink);
            Assert.Single(sent); Assert.True(replies[1].Value<bool>("requiresReconcile"));
            task.HandleLeeWebRequest("query",Lee("query","lee.3"),sink);
            Assert.Equal(2,sent.Count); Assert.Equal("bookshelfQuery",sent[1].Value<string>("action"));
            Assert.Equal("play",sent[1].Value<string>("reconcileKind"));
            task.HandleFlashResponse(Response(sent[1],"expired",kind:"play",target:"lee-trial"),null);
            Assert.False(replies[2].Value<bool>("requiresReconcile")); Assert.Empty(posted);
        }
        [Fact]
        public void LeeResultViewIsAnExactPresentationVariant()
        {
            Assert.Equal("lee-result", BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"view\":\"lee-result\"}").Value<string>("view"));
            Assert.Null(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"view\":\"foreign\"}"));
        }
        [Fact]
        public void OpenRequiresExactWorldSession()
        {
            Assert.NotNull(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\"}"));
            Assert.Null(BookshelfTask.BuildOpenData("world_sleep", "{\"token\":\"bookshelf.test.1\"}"));
            Assert.Null(BookshelfTask.BuildOpenData("world_bookshelf", "{\"token\":\"bookshelf.test.1\",\"snapshot\":{}}"));
        }
        [Fact]
        public void CanonicalSaveIsInjectedWithoutAcceptingWebSaveContent()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            var bad = Request("commit"); bad["payload"]["snapshot"] = new JObject();
            task.HandleWebRequest("commit", bad); Assert.Empty(sent);
            task.HandleWebRequest("commit", Request("commit", "call.2"));
            Assert.Equal("3.0", sent[0]["snapshot"].Value<string>("version"));
            Assert.Equal("bookshelfCommit", sent[0].Value<string>("action"));
        }
        [Theory]
        [InlineData(DecisionKind.Empty)][InlineData(DecisionKind.Deleted)][InlineData(DecisionKind.Corrupt)]
        [InlineData(DecisionKind.Repairable)][InlineData(DecisionKind.NeedsMigration)]
        public void SwitchNeverAdoptsUnresolvedSave(DecisionKind kind)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted, _ => new SolResolveResult { Kind = kind, WireDecision = kind.ToString() });
            task.HandleWebRequest("commit", Request("commit")); Assert.Empty(sent);
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void MissingTemporaryResultHasExplicitRecoveryProof()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted, _ => SolResolveResult.NewEmpty());
            task.HandleWebRequest("commit", Request("commit", kind:"settle", target:"bookrun_missing"));
            Assert.True(sent[0].Value<bool>("missingRun")); Assert.Null(sent[0]["snapshot"]);
        }
        [Theory]
        [InlineData("repair-campus")][InlineData("lee-trial")][InlineData("cf6-sting")][InlineData("cf6-sting.type61")]
        public void PlayUsesHostGeneratedRunSlotAndDeduplicates(string bookId)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            Assert.Single(sent); Assert.StartsWith("bookrun_", sent[0].Value<string>("runSlot"));
            Assert.True(SaveSlotKey.IsValid(sent[0].Value<string>("runSlot")));
        }
        [Theory]
        [InlineData("lee-trial-unknown")][InlineData("../lee-trial")][InlineData("")]
        [InlineData("cf6-sting-61")][InlineData("CF6-sting")][InlineData("../cf6-sting")]
        public void UnknownTrialCannotMintARunSlot(string bookId)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:bookId));
            Assert.Empty(sent); Assert.Equal("invalid_payload", posted[0].Value<string>("error"));
        }
        [Theory]
        [InlineData("type61",true)]
        [InlineData("historical",false)]
        [InlineData("plan61",false)]
        [InlineData(null,false)]
        public void Type61PlayReceiptMustMatchTheRequestedRoute(string route, bool valid)
        {
            var sent=new List<JObject>();var posted=new List<JObject>();
            using var task=Create(sent,posted);
            task.HandleWebRequest("commit",Request("commit",kind:"play",target:"cf6-sting.type61"));
            var receipt=Response(sent[0],"switching",sent[0].Value<string>("runSlot"),"play","cf6-sting.type61");
            receipt["bookId"]="cf6-sting";
            if(route!=null)receipt["routeId"]=route;
            task.HandleFlashResponse(receipt,_=>{});
            Assert.Equal(valid,posted[0].Value<string>("error")!="malformed_response");
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("cf6-sting",0,true)]
        [InlineData("repair-campus",0,false)]
        [InlineData("cf6-sting",45,false)]
        public void Type61HistoryKeepsTheSameClosedZeroRewardContract(string bookId,int sp,bool valid)
        {
            var sent=new List<JObject>();var posted=new List<JObject>();
            using var task=Create(sent,posted);
            task.HandleWebRequest("commit",Request("commit",kind:"return"));
            var receipt=Response(sent[0],"switching",active:"bookrun_fixture",kind:"return");
            receipt["cf6Type61Records"]=new JObject { ["bestMs"]=7000,["clears"]=1,["history"]=new JArray(
                new JObject { ["runId"]="bookrun_type61",["bookId"]=bookId,["outcome"]="victory",
                    ["elapsedMs"]=7000,["completedAt"]=10,["sp"]=sp,["reason"]="clear",["debug"]=false }) };
            task.HandleFlashResponse(receipt,_=>{});
            Assert.Equal(valid,posted[0].Value<string>("error")!="malformed_response");
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData(0, "debug", true, true)]
        [InlineData(0, "pending", true, true)]
        [InlineData(1, "debug", true, false)]
        [InlineData(0, "clear", true, false)]
        [InlineData(0, "debug", false, false)]
        public void TrialReturnRecordCannotClaimRewards(int sp, string reason, bool debug, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["returningResult"] = new JObject { ["runId"]="bookrun_fixture", ["bookId"]="lee-trial",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=0,
                ["sp"]=sp, ["reason"]=reason, ["debug"]=debug };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
        }
        [Theory]
        [InlineData(0, "clear", true)]
        [InlineData(0, "incomplete", true)]
        [InlineData(0, "pending", true)]
        [InlineData(1, "clear", false)]
        [InlineData(-1, "clear", false)]
        public void Cf6HistoricalReturnKeepsLocalProgressOutOfPermanentRewards(int sp, string reason, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["returningResult"] = new JObject { ["runId"]="bookrun_fixture", ["bookId"]="cf6-sting",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=0,
                ["sp"]=sp, ["reason"]=reason, ["debug"]=false };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("valid", true)]
        [InlineData("foreign_book", false)]
        [InlineData("paid_sp", false)]
        [InlineData("private_route", false)]
        [InlineData("duplicate", false)]
        [InlineData("invalid_best", false)]
        public void Cf6HistoryProjectionIsClosedAndCannotBorrowCampusRecords(string fault, bool valid)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            var record = new JObject { ["runId"]="bookrun_historical", ["bookId"]="cf6-sting",
                ["outcome"]="victory", ["elapsedMs"]=7000, ["completedAt"]=10,
                ["sp"]=0, ["reason"]="clear", ["debug"]=false };
            if (fault == "foreign_book") record["bookId"] = "repair-campus";
            if (fault == "paid_sp") record["sp"] = 45;
            if (fault == "private_route") record["routeId"] = "historical";
            var history = new JArray(record);
            if (fault == "duplicate") history.Add(record.DeepClone());
            receipt["cf6Records"] = new JObject { ["bestMs"]=fault == "invalid_best" ? -1 : 7000,
                ["clears"]=1, ["history"]=history };
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal(valid, posted[0].Value<string>("error") != "malformed_response");
            Assert.True(task.IsReturning);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ForeignTrialBookIdentityDoesNotUnlockAnUnknownReturn()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"return"));
            var receipt = Response(sent[0], "switching", active:"bookrun_fixture", kind:"return");
            receipt["inRun"]=true; receipt["bookId"]="foreign";
            task.HandleFlashResponse(receipt, _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error"));
            Assert.True(task.IsReturning); Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ClosedPlayViewStillObservesExactArrivalWithoutReplayingCommit()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"lee-trial"));
            var slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], "switching", active:"slot_a", kind:"play", target:"lee-trial"), _ => {});
            task.ClearPending();
            task.ObservePendingContext();
            Assert.Equal(2, sent.Count);
            Assert.Equal("bookshelfQuery", sent[1].Value<string>("action"));
            Assert.Equal("play", sent[1].Value<string>("reconcileKind"));
            Assert.Equal("lee-trial", sent[1].Value<string>("reconcileTarget"));
            Assert.Null(sent[1]["reconcileDestination"]);
            Assert.Equal(sent[0]["token"], sent[1]["token"]);
            task.ObservePendingContext(); Assert.Equal(2, sent.Count);
            task.HandleFlashResponse(Response(sent[1], active:slot, kind:"play", target:"lee-trial"), _ => {});
            task.ObservePendingContext(); Assert.Equal(2, sent.Count);
            Assert.False(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void ClosedPlayObserverCannotAcceptForeignArrivalOrSurviveDisposal()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"lee-trial"));
            var slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], "switching", active:"slot_a", kind:"play", target:"lee-trial"), _ => {});
            task.ClearPending(); task.ObservePendingContext();
            task.HandleFlashResponse(Response(sent[1], active:"bookrun_foreign", kind:"play", target:"lee-trial"), _ => {});
            Assert.True(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
            task.ObservePendingContext();
            Assert.Equal(3, sent.Count); Assert.Equal("lee-trial", sent[2].Value<string>("reconcileTarget"));
            Assert.Null(sent[2]["reconcileDestination"]);
            Assert.All(sent.GetRange(1, 2), wire => Assert.Equal("bookshelfQuery", wire.Value<string>("action")));
            task.Dispose(); task.ObservePendingContext(); Assert.Equal(3, sent.Count);
        }
        [Fact]
        public void RepeatedPlayTokenKeepsTheSamePhysicalRunIdentity()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"play", target:"repair-campus"));
            string slot = sent[0].Value<string>("runSlot");
            task.HandleFlashResponse(Response(sent[0], active:slot, kind:"play", target:"repair-campus"), _ => { });
            task.HandleWebRequest("commit", Request("commit", "call.2", kind:"play", target:"repair-campus"));
            Assert.Equal(slot, sent[1].Value<string>("runSlot"));
        }
        [Theory]
        [InlineData("switching")][InlineData("save_pending")]
        public void AcceptedButUnfinishedSwitchKeepsLockAcrossClose(string phase)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.HandleFlashResponse(Response(sent[0],phase), _ => { });
            Assert.True(posted[0].Value<bool>("requiresReconcile")); task.ClearPending();
            task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.new")); Assert.Single(sent);
            task.HandleWebRequest("query", Request("query", "call.3"));
            task.HandleFlashResponse(Response(sent[1]), _ => { });
            Assert.False(posted[posted.Count - 1].Value<bool>("requiresReconcile"));
        }
        [Theory]
        [InlineData("slot_c", "switch", "slot_b")][InlineData("slot_b", "return", "slot_b")]
        [InlineData("slot_b", "switch", "slot_c")]
        public void WrongSuccessfulIdentityCannotReleaseUnknownWrite(string slot, string kind, string target)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            task.HandleFlashResponse(Response(sent[0], active:slot,kind:kind,target:target), _ => { });
            Assert.Equal("malformed_response", posted[0].Value<string>("error"));
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
            task.HandleWebRequest("query", Request("query", "call.2")); task.HandleFlashResponse(Response(sent[1]), _ => { });
            Assert.False(posted[1].Value<bool>("requiresReconcile"));
        }
        [Fact]
        public void LastPlayedProjectionRequiresConfirmedPermanentArrival()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); var applied = new List<string>();
            using var task = Create(sent, posted);
            task.SetPermanentSlotApplied(applied.Add);
            task.HandleWebRequest("commit", Request("commit"));
            task.HandleFlashResponse(Response(sent[0], "switching"), _ => { }); Assert.Empty(applied);
            task.HandleWebRequest("query", Request("query", "call.2"));
            task.HandleFlashResponse(Response(sent[1]), _ => { }); Assert.Equal(new[] { "slot_b" }, applied);
            task.HandleWebRequest("commit", Request("commit", "call.3", "bookshelf.run", "play", "repair-campus"));
            task.HandleFlashResponse(Response(sent[2], active:sent[2].Value<string>("runSlot"), kind:"play", target:"repair-campus"), _ => { });
            Assert.Single(applied);
        }
        [Fact]
        public void UnknownDeliveryQueryCarriesRetirementProofAndAcceptsExactNegativeReceipt()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.ClearPending();
            task.HandleWebRequest("query", Request("query", "call.2"));
            Assert.Equal("switch", sent[1].Value<string>("reconcileKind"));
            Assert.Equal("slot_b", sent[1].Value<string>("reconcileTarget"));
            task.HandleFlashResponse(Response(sent[1], "expired", "slot_a"), _ => { });
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
            task.HandleWebRequest("snapshot", Request("snapshot", "call.3", "bookshelf.new"));
            Assert.Equal(3, sent.Count);
        }
        [Fact]
        public void ClearPendingDoesNotTurnUnknownIntoNotExecuted()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit")); task.ClearPending();
            task.HandleFlashResponse(Response(sent[0]), _ => { }); Assert.Empty(posted);
            task.HandleWebRequest("commit", Request("commit", "call.2")); Assert.Single(sent);
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
        }

        [Theory]
        [InlineData("\"pending\"")][InlineData("{}")] [InlineData("null")][InlineData("0")]
        public void MalformedCleanupHintCannotInterruptCanonicalOperationResponse(string hint)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            var response = Response(sent[0]); response["outcomePending"] = JToken.Parse(hint);
            task.HandleFlashResponse(response, _ => { });
            Assert.Single(posted);
            Assert.True(posted[0].Value<bool>("success"));
        }

        [Fact]
        public void SettledJourneyCanAdoptFreshEditingTokenWithoutClosingPanel()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit", kind:"settle", target:"bookrun_old"));
            var done = Response(sent[0], active:"slot_a", kind:"settle", target:"bookrun_old");
            done["nextToken"] = "bookshelf.next"; done["exitRequired"] = false;
            task.HandleFlashResponse(done, _ => { });
            Assert.False(posted[0].Value<bool>("requiresReconcile"));
            Assert.Equal("bookshelf.next", posted[0].Value<string>("nextToken"));
            task.HandleWebRequest("snapshot", Request("snapshot", "call.2", "bookshelf.next"));
            Assert.Equal("bookshelf.next", sent[1].Value<string>("token"));
            task.HandleWebRequest("commit", Request("commit", "call.3", "bookshelf.next", "play", "repair-campus"));
            Assert.Equal("bookshelfCommit", sent[2].Value<string>("action"));
        }

        [Fact]
        public void OriginalAccessRequiresExactCurrentEditingSnapshotAndIsRevokedOnWriteOrClose()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            task.HandleWebRequest("snapshot", Request("snapshot"));
            var state = Response(sent[0], "editing", kind:null, target:null);
            state["operation"] = "snapshot"; state["inRun"] = false; state["pendingRun"] = ""; state["outcomePending"] = false;
            state["canSwitch"] = true;
            task.HandleFlashResponse(state, _ => {});
            Assert.True(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            Assert.False(task.CanOpenOriginal("bookshelf.other", "bookshelf.test.1"));
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.old"));
            task.HandleWebRequest("commit", Request("commit", "call.2"));
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            task.ClearPending(); Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
            Assert.True(posted.Count == 1); // no original request reached the AS2 write protocol
        }

        [Theory]
        [InlineData("inRun")][InlineData("pendingRun")][InlineData("outcomePending")][InlineData("canSwitch")]
        public void OriginalAccessCannotBypassJourneyOrContextAdmission(string blocked)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("snapshot", Request("snapshot"));
            var state = Response(sent[0], "editing", kind:null, target:null);
            state["operation"] = "snapshot"; state["inRun"] = blocked == "inRun";
            state["pendingRun"] = blocked == "pendingRun" ? "bookrun_previous" : "";
            state["outcomePending"] = blocked == "outcomePending"; state["canSwitch"] = blocked != "canSwitch";
            task.HandleFlashResponse(state, _ => {});
            Assert.False(task.CanOpenOriginal("bookshelf.panel.1", "bookshelf.test.1"));
        }

        [Theory]
        [InlineData("save_pending", "bookshelf.next")]
        [InlineData("applied", "bookshelf.test.1")]
        [InlineData("applied", "../forged")]
        public void SuccessorCannotBypassUnfinishedOrMalformedOperation(string phase, string next)
        {
            var sent = new List<JObject>(); var posted = new List<JObject>();
            using var task = Create(sent, posted);
            task.HandleWebRequest("commit", Request("commit"));
            var response = Response(sent[0],phase); response["nextToken"] = next;
            task.HandleFlashResponse(response, _ => { });
            Assert.True(posted[0].Value<bool>("requiresReconcile"));
            Assert.Equal("malformed_response",posted[0].Value<string>("error"));
        }
    }
}
