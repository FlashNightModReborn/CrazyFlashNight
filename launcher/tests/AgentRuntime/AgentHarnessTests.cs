using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.AgentHarness;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using SkiaSharp;
using Xunit;

namespace CF7Launcher.Tests.AgentRuntime
{
    public sealed class AgentHarnessTests
    {
        private static string FindRepoRoot()
        {
            string dir = AppContext.BaseDirectory;
            for (int i = 0; i < 10 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "crossdomain.xml")))
                    return dir;
                dir = Path.GetDirectoryName(dir);
            }
            throw new DirectoryNotFoundException("Could not locate repo root containing crossdomain.xml");
        }

        [Fact]
        public void SlotRegexAllowsOnlyDedicatedAgentSlots()
        {
            Assert.True(AgentHarnessPolicy.IsValidAgentSlot("cf7_agent_test_01"));
            Assert.True(AgentHarnessPolicy.IsValidAgentSlot("cf7_agent_A-Z_9"));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot(null));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot(""));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot("slot_1"));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot("crazyflasher7_saves"));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot("cf7_agent_../evil"));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot("bookrun_01"));
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot("cf7_agent_slot\n"));
        }

        [Fact]
        public void HumanArenaSampleRequiresMatchingExplicitIsolatedSlotAndLeavesNormalRandom()
        {
            const string slot = "cf7_agent_cfn520_fixed_01234567";
            const string normal = "cf7_agent_cfn520_normal_01234567";
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(true, normal + "0"));
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(false, slot));
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(true, null));
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(true, "cf7_agent_cfn520_template"));
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(true, slot + "/other"));
            Assert.Null(AgentHarnessPolicy.ArenaAcceptanceSlot(true, "slot1"));
            Assert.Equal(slot, AgentHarnessPolicy.ArenaAcceptanceSlot(true, slot));
            Assert.Equal(normal, AgentHarnessPolicy.ArenaAcceptanceSlot(true, normal));
            Assert.False(AgentHarnessPolicy.UseArenaSample(normal, normal));
            Assert.False(AgentHarnessPolicy.UseArenaSample(slot, normal));
            Assert.False(AgentHarnessPolicy.UseArenaSample(slot, null));
            Assert.False(AgentHarnessPolicy.UseArenaSample(slot, "cf7_agent_cfn520_fixed_01234566"));
            Assert.True(AgentHarnessPolicy.UseArenaSample(slot, slot));
        }

        [Fact]
        public void OnlyConnectedHarnessMayHandOffBackgroundIntro()
        {
            var harness = SceneTransitionPresentationPolicy.AgentHarness;
            Assert.True(harness.AllowsBackgroundIntro(true,true,false,false));
            Assert.False(harness.AllowsBackgroundIntro(false,true,false,false));
            Assert.False(harness.AllowsBackgroundIntro(true,false,false,false));
            Assert.False(harness.AllowsBackgroundIntro(true,true,true,false));
            Assert.False(harness.AllowsBackgroundIntro(true,true,false,true));
            Assert.False(SceneTransitionPresentationPolicy.Interactive.AllowsBackgroundIntro(true,true,false,false));
            Assert.False(SceneTransitionPresentationPolicy.ArenaWorker.AllowsBackgroundIntro(true,true,false,false));
        }

        [Fact]
        public void PreparationRejectsStaleTargetAndArbitraryInput()
        {
            var w = JObject.Parse(@"{'slot':'bookrun_test','scene':{'inCombat':true,'stageName':'test'},
                'hero':{'present':true,'hp':200},'dialogue':{'active':false},
                'wave':{'subStage':1,'index':0,'finished':false},'units':[{'faction':'enemy','hp':30}]}");
            var p = JObject.Parse(@"{'expectedSlot':'bookrun_test','expectedStage':'test','expectedSubStage':1,'expectedWave':0}");
            string Cmd(string s) => AgentHarnessController.PreparationCommand(s,p,w);
            Assert.Equal("heal",Cmd("assist_heal"));
            Assert.Equal("killall",Cmd("assist_clear"));
            Assert.Null(Cmd("#eval:1"));
            foreach (var field in new[] {"expectedSlot","expectedStage","expectedSubStage","expectedWave"})
            {
                var tmp = p[field];
                p[field] = 5;
                Assert.Null(Cmd("assist_clear"));
                p[field] = tmp;
            }
            w["units"][0]["hp"] = 0;
            Assert.Null(Cmd("assist_clear"));
            w["wave"]["finished"] = true;
            Assert.Null(Cmd("assist_heal"));
            w["wave"]["finished"] = false;
            w["dialogue"]["active"] = true;
            Assert.Null(Cmd("assist_heal"));
        }

        [Fact]
        public void BookDebugRequestIsClosedToA13Type61AndNumericSeed()
        {
            var request = JObject.Parse(@"{'act':'configure_book_debug','seed':457,'startMap':13,
                'bookId':'cf6-sting','routeId':'type61'}");
            Assert.True(AgentHarnessController.IsBookDebugRequest(request));
            foreach (var row in new (string field, JToken value)[]
            {
                ("act", "open_panel"), ("seed", "457"), ("seed", 0), ("seed", 2147483647),
                ("seed", 457.5), ("startMap", 12), ("startMap", "13"),
                ("bookId", "repair-campus"), ("routeId", "historical")
            })
            {
                var bad = (JObject)request.DeepClone();
                bad[row.field] = row.value;
                Assert.False(AgentHarnessController.IsBookDebugRequest(bad));
            }
            Assert.False(AgentHarnessController.IsBookDebugRequest(null));
        }

        [Fact]
        public void BookDialogueRequiresLiveEpochAndDurableActiveOrigin()
        {
            const string owner = "cf7_agent_own";
            const string run = "bookrun_0123456789abcdef01234567";
            const string other = "bookrun_0123456789abcdef01234568";
            bool admitted = false;
            bool Active(string parent, string child) => admitted && parent == owner && child == run;
            var live = new JObject {
                ["sessionEpoch"] = "session", ["ok"] = true, ["sub"] = "world_snapshot",
                ["data"] = new JObject { ["slot"] = run, ["dialogue"] = new JObject { ["active"] = true } }
            };
            bool Allowed() => AgentHarnessController.HasBookDialogueProof(Active, owner, run, "session", live);

            Assert.False(Allowed());
            Assert.False(AgentHarnessController.HasBookDialogueProof(null, owner, run, "session", live));
            admitted = true;
            Assert.True(Allowed());
            Assert.False(AgentHarnessPolicy.IsValidAgentSlot(run));
            Assert.False(AgentHarnessController.HasBookDialogueProof(Active, "cf7_agent_own2", run, "session", live));
            Assert.False(AgentHarnessController.HasBookDialogueProof(Active, "player", run, "session", live));
            Assert.False(AgentHarnessController.HasBookDialogueProof(Active, owner, run, "old", live));
            Assert.False(AgentHarnessController.HasBookDialogueProof(Active, owner, run, "session", null));
            foreach (string invalid in new[] { "bookrun_../x", other, run.ToUpperInvariant(), run + "\n", owner, "" })
                Assert.False(AgentHarnessController.HasBookDialogueProof(Active, owner, invalid, "session", live));
            foreach (var row in new (string field, JToken value)[] {
                ("ok", false), ("ok", "true"), ("sub", "world_act"), ("data.slot", other),
                ("data.dialogue.active", false), ("data.dialogue.active", "true"), ("data", JValue.CreateNull())
            })
            {
                var bad = (JObject)live.DeepClone();
                bad.SelectToken(row.field).Replace(row.value);
                Assert.False(AgentHarnessController.HasBookDialogueProof(Active, owner, run, "session", bad));
            }
            admitted = false;
            Assert.False(Allowed());
        }

        [Fact]
        public void PolicyParseValidatesModeExclusivityAndStateLifecycle()
        {
            string repoRoot = FindRepoRoot();
            string tempDir = Path.Combine(Path.GetTempPath(), "cf7_ah_policy_" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tempDir);
            try
            {
                string cfgPath = Path.Combine(tempDir, "launch.json");
                string stateRoot = Path.Combine(tempDir, "state");
                string stateFile = Path.Combine(stateRoot, "harness-state.json");
                var cfg = new JObject
                {
                    ["schema"] = "cf7-agent-harness.v1",
                    ["projectRoot"] = repoRoot,
                    ["pipeName"] = "cf7-ah-test-" + Guid.NewGuid().ToString("N").Substring(0, 8),
                    ["sessionEpoch"] = "epoch-" + Guid.NewGuid().ToString("N"),
                    ["autoStartSlot"] = "cf7_agent_unit_slot",
                    ["stateRoot"] = stateRoot,
                    ["stateFilePath"] = stateFile,
                    ["allowHeadlessFallback"] = true,
                    ["headlessSceneFallbackDelayMs"] = 500
                };
                File.WriteAllText(cfgPath, cfg.ToString(), new UTF8Encoding(false));

                Assert.Throws<InvalidOperationException>(() => AgentHarnessPolicy.Parse(
                    new[] { "--agent-harness", cfgPath, "--bus-only" },
                    repoRoot,
                    repoRoot,
                    isolatedRuntimeCandidate: true));

                Assert.Throws<InvalidOperationException>(() => AgentHarnessPolicy.Parse(
                    new[] { "--agent-harness", cfgPath, "--arena-worker", cfgPath },
                    repoRoot,
                    repoRoot,
                    isolatedRuntimeCandidate: true));

                using (var policy = AgentHarnessPolicy.Parse(
                    new[] { "--agent-harness", cfgPath, "--project-root", repoRoot },
                    repoRoot,
                    repoRoot,
                    isolatedRuntimeCandidate: true))
                {
                    Assert.NotNull(policy);
                    Assert.Equal("cf7_agent_unit_slot", policy.AutoStartSlot);
                    Assert.Null(policy.ArenaPreviewRandom);
                    Assert.False(policy.AllowsArenaLogicProbe("1"));
                    Assert.Equal(500, policy.HeadlessSceneFallbackDelayMs);
                    Assert.True(policy.AllowHeadlessFallback);

                    policy.PublishStateFile(12345, 23456);
                    Assert.True(File.Exists(stateFile));
                    JObject stateDoc = JObject.Parse(File.ReadAllText(stateFile, Encoding.UTF8));
                    Assert.Equal(12345, stateDoc.Value<int>("httpPort"));
                    Assert.Equal(23456, stateDoc.Value<int>("socketPort"));
                    Assert.Equal(policy.PipeName, stateDoc.Value<string>("pipeName"));
                }

                Assert.False(File.Exists(stateFile));
                cfg["arenaFixture"] = "rank10-reserves-v1";
                cfg["arenaFixtureSlot"] = "cf7_agent_cfn520_fixed_abcdef12";
                cfg["autoStartSlot"] = "cf7_agent_cfn520_fixed_abcdef12";
                File.WriteAllText(cfgPath, cfg.ToString(), new UTF8Encoding(false));
                string[] args = { "--agent-harness", cfgPath };
                Assert.Throws<InvalidOperationException>(() => AgentHarnessPolicy.Parse(args, repoRoot, repoRoot, false));
                using (var isolated = AgentHarnessPolicy.Parse(args, repoRoot, repoRoot, true))
                {
                    Assert.True(isolated.AllowsArenaLogicProbe("1"));
                    Assert.False(isolated.AllowsArenaLogicProbe(null));
                    Assert.False(isolated.AllowsArenaLogicProbe("0"));
                    var control = new Random(110);
                    for (int i = 0; i < 32; ++i)
                        Assert.Equal(control.Next(1, 1001), isolated.ArenaPreviewRandom(1, 1000));
                }
                cfg["allowHeadlessFallback"] = false;
                File.WriteAllText(cfgPath, cfg.ToString(), new UTF8Encoding(false));
                using (var anchored = AgentHarnessPolicy.Parse(args, repoRoot, repoRoot, true))
                    Assert.False(anchored.AllowsArenaLogicProbe("1"));
                cfg["arenaFixtureSlot"] = "cf7_agent_cfn520_fixed_00000001";
                File.WriteAllText(cfgPath, cfg.ToString(), new UTF8Encoding(false));
                Assert.Throws<InvalidOperationException>(() => AgentHarnessPolicy.Parse(args, repoRoot, repoRoot, true));
                cfg["arenaFixtureSlot"] = cfg["autoStartSlot"].Value<string>();
                cfg["arenaFixture"] = 110;
                File.WriteAllText(cfgPath, cfg.ToString(), new UTF8Encoding(false));
                Assert.Throws<InvalidOperationException>(() => AgentHarnessPolicy.Parse(args, repoRoot, repoRoot, true));
            }
            finally
            {
                try { Directory.Delete(tempDir, recursive: true); } catch { }
            }
        }

        [Fact]
        public void SceneTransitionPresentationPolicyPreservesInteractiveAndUnblocksHarnessHeadless()
        {
            var reportProj = new JObject
            {
                ["version"] = 3,
                ["report"] = new JObject { ["runId"] = "r1" },
                ["reportVisible"] = true
            };
            var v1Proj = new JObject { ["version"] = 1 };

            Assert.False(SceneTransitionPresentationPolicy.Interactive.NonActivating);
            Assert.False(SceneTransitionPresentationPolicy.Interactive.AllowsHeadlessPresentation);
            Assert.False(SceneTransitionPresentationPolicy.Interactive.CanPresentCurtain(
                admitted: true, ownerVisible: true, ownerMinimized: false, connected: true,
                foregroundOwned: false, backgroundQualified: true));

            Assert.True(SceneTransitionPresentationPolicy.ArenaWorker.NonActivating);
            Assert.False(SceneTransitionPresentationPolicy.ArenaWorker.AllowsHeadlessPresentation);
            Assert.True(SceneTransitionPresentationPolicy.ArenaWorker.AllowsBackgroundCurtain(
                v1Proj, connected: true, retainedSettlement: false, bookshelfActive: false, exclusive: false));
            Assert.False(SceneTransitionPresentationPolicy.ArenaWorker.AllowsBackgroundCurtain(
                reportProj, connected: true, retainedSettlement: false, bookshelfActive: false, exclusive: false));
            Assert.False(SceneTransitionPresentationPolicy.ArenaWorker.CanPresentCurtain(
                admitted: true, ownerVisible: true, ownerMinimized: true, connected: true,
                foregroundOwned: false, backgroundQualified: true));

            Assert.True(SceneTransitionPresentationPolicy.AgentHarness.NonActivating);
            Assert.True(SceneTransitionPresentationPolicy.AgentHarness.AllowsHeadlessPresentation);
            Assert.True(SceneTransitionPresentationPolicy.AgentHarness.AllowsBackgroundCurtain(
                reportProj, connected: true, retainedSettlement: true, bookshelfActive: true, exclusive: false));
            Assert.True(SceneTransitionPresentationPolicy.AgentHarness.CanPresentCurtain(
                admitted: true, ownerVisible: true, ownerMinimized: true, connected: true,
                foregroundOwned: false, backgroundQualified: true));
            Assert.True(SceneTransitionPresentationPolicy.AgentHarness.CanPresentSurface(
                ownerVisible: true, ownerMinimized: true, foregroundOwned: false, backgroundQualified: true));
        }

        [Fact]
        public void ExitRequiresTheMatchingCurrentManualCommit()
        {
            const string slot = "cf7_agent_exit";
            const string id = "11111111111111111111111111111111";
            const string commit = id + ".2.123.42";
            var data = new JObject
            {
                ["slot"] = slot, ["saveId"] = id, ["commitId"] = commit, ["digest"] = new string('B', 64),
                ["status"] = "confirmed", ["covered"] = true, ["rev"] = 3L, ["receiptRev"] = 3L,
                ["phase"] = "idle", ["dirty"] = false, ["pendingRequest"] = false
            };
            var reply = new JObject
            {
                ["sub"] = "flush_save", ["ok"] = true, ["requestId"] = "ah_42",
                ["sessionEpoch"] = "session", ["data"] = data
            };
            bool Current(int gen, string owner, string key, string saveId, long rev, string digest) =>
                gen == 7 && owner == slot && key == commit && saveId == id && rev == 3 && digest == new string('B', 64);
            bool Check(JObject response) => AgentHarnessController.ConfirmsSave(response, "session", slot, 7, Current);
            Assert.True(Check(reply));
            Assert.False(AgentHarnessController.ConfirmsSave(reply, "session", slot, 8, Current));
            Assert.False(AgentHarnessController.ConfirmsSave(reply, "session", slot, 7, null));
            Assert.False(AgentHarnessController.ConfirmsSave(reply, "session", slot, 7, (_, _, _, _, _, _) => false));
            Assert.False(Check(null));
            foreach (var (field, wrong) in new (string, JToken)[]
            {
                ("sessionEpoch", "old"), ("sub", "world_snapshot"), ("ok", "true"), ("data", false)
            })
            {
                var copy = (JObject)reply.DeepClone();
                copy[field] = wrong;
                Assert.False(Check(copy));
            }
            foreach (var (field, wrong) in new (string, JToken)[]
            {
                ("status", "unknown"), ("status", "not_committed"), ("slot", "cf7_agent_old"),
                ("saveId", new string('2', 32)), ("operationId", "other"), ("commitId", "old"),
                ("covered", false), ("covered", 1), ("rev", 4), ("receiptRev", 2),
                ("phase", "unknown"), ("phase", JValue.CreateNull()), ("pendingRequest", true), ("dirty", true),
                ("dirty", 0), ("pendingRequest", JValue.CreateNull()), ("digest", new string('A', 64)),
                ("receiptRev", "3"), ("digest", ""), ("commitId", JValue.CreateNull())
            })
            {
                var copy = (JObject)reply.DeepClone();
                copy["data"][field] = wrong;
                Assert.False(Check(copy));
            }
        }

        [Fact]
        public async Task EventHubWatermarksWaitersLogTapAndAs2CorrelationWork()
        {
            using var hub = new AgentHarnessEventHub();
            long seq0 = hub.CurrentEventSeq;

            var waiter = hub.WaitForAsync(
                seq0,
                AgentHarnessEventHub.BuildFilter(new JObject { ["kind"] = "scene_transition" }),
                3000);

            hub.HandleLogLine("[ArchiveTask] checkpoint message is diagnostic only");
            Assert.False(waiter.IsCompleted);
            hub.HandleLogLine("event=scene_transition_finished");
            var res = await waiter;
            Assert.True(res.Matched);
            Assert.Equal("scene_transition", res.Event.Kind);
            Assert.True(res.LastSeq > seq0);

            JObject logs = hub.QueryLogs(0, 50, "diagnostic only", null);
            Assert.Equal(1, logs.Value<int>("count"));

            var as2Tcs = hub.RegisterAs2Waiter("req_42");
            hub.CompleteAs2Response(new JObject
            {
                ["requestId"] = "req_42",
                ["sub"] = "world_snapshot",
                ["ok"] = true,
                ["data"] = new JObject { ["frame"] = 100 }
            });
            JObject as2Resp = await as2Tcs.Task;
            Assert.True(as2Resp.Value<bool>("ok"));
            Assert.Equal(100, as2Resp["data"].Value<int>("frame"));
        }

        [Fact]
        public async Task PipeServerEnforcesSessionEpochAndRunsOnResponseWrittenAfterFlush()
        {
            string pipeName = "cf7-ah-pipe-" + Guid.NewGuid().ToString("N").Substring(0, 12);
            const string epoch = "secret_epoch_12345";
            int callbackCount = 0;

            using var server = new AgentHarnessPipeServer(
                pipeName,
                epoch,
                (method, @params, ct) =>
                {
                    if (method == "echo")
                    {
                        var result = new JObject { ["ok"] = true, ["msg"] = @params?.Value<string>("msg") ?? "" };
                        return Task.FromResult<(JObject, Action)>((result, () => Interlocked.Increment(ref callbackCount)));
                    }
                    return Task.FromResult<(JObject, Action)>((new JObject { ["ok"] = false, ["error"] = "unknown" }, null));
                });
            server.Start();

            using var client = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            await client.ConnectAsync(3000);
            using var writer = new StreamWriter(client, new UTF8Encoding(false), 1024, leaveOpen: true) { NewLine = "\n", AutoFlush = true };
            using var reader = new StreamReader(client, new UTF8Encoding(false), false, 1024, leaveOpen: true);

            // 1. Mismatched epoch rejected
            await writer.WriteLineAsync(new JObject
            {
                ["id"] = "1",
                ["sessionEpoch"] = "wrong_epoch",
                ["method"] = "echo",
                ["params"] = new JObject { ["msg"] = "hi" }
            }.ToString(Newtonsoft.Json.Formatting.None));
            JObject badResp = JObject.Parse(await reader.ReadLineAsync());
            Assert.False(badResp.Value<bool>("ok"));
            Assert.Equal("session_epoch_mismatch", badResp.Value<string>("error"));
            Assert.Equal(0, Volatile.Read(ref callbackCount));

            // 2. Valid epoch accepted and callback fires
            await writer.WriteLineAsync(new JObject
            {
                ["id"] = "2",
                ["sessionEpoch"] = epoch,
                ["method"] = "echo",
                ["params"] = new JObject { ["msg"] = "hello" }
            }.ToString(Newtonsoft.Json.Formatting.None));
            JObject goodResp = JObject.Parse(await reader.ReadLineAsync());
            Assert.True(goodResp.Value<bool>("ok"));
            Assert.Equal("hello", goodResp["result"].Value<string>("msg"));

            await Task.Delay(50);
            Assert.Equal(1, Volatile.Read(ref callbackCount));
        }

        [Fact]
        public void WorldScreenshotEnforcesTmpRootAndNegotiatesCompositeAndRawFrames()
        {
            string tempRoot = Path.Combine(Path.GetTempPath(), "cf7_ah_wshot_" + Guid.NewGuid().ToString("N"));
            string projectRoot = Path.Combine(tempRoot, "repo");
            string stateRoot = Path.Combine(projectRoot, "tmp", "agent-harness", "sessions", "s1");
            Directory.CreateDirectory(stateRoot);
            try
            {
                Assert.True(AgentHarnessController.IsPathUnderAllowedRoots(
                    Path.Combine(projectRoot, "tmp", "nv", "a.png"), projectRoot, stateRoot));
                Assert.False(AgentHarnessController.IsPathUnderAllowedRoots(
                    Path.Combine(projectRoot, "tmp_evil", "a.png"), projectRoot, stateRoot));
                Assert.False(AgentHarnessController.IsPathUnderAllowedRoots(
                    Path.Combine(projectRoot, "saves", "a.png"), projectRoot, stateRoot));

                // Reject outside tmp/
                JObject rejected = AgentHarnessController.CaptureWorldScreenshotCore(
                    projectRoot,
                    stateRoot,
                    new JObject { ["outputPath"] = Path.Combine(projectRoot, "saves", "leak.png") },
                    (_, _) => new WorldCompositorController.LutLabGrabResult(NativeCompositorSession.GrabOk, 2, 2),
                    null);
                Assert.False(rejected.Value<bool>("ok"));
                Assert.Equal("screenshot_path_must_be_under_tmp", rejected.Value<string>("error"));

                // Negotiate size on GrabBufferTooSmall and verify exact opaque RGB roundtrip + Replay BGRA
                bool? observedComposite = null;
                int calls = 0;
                WorldCompositorController.LutLabGrabResult MockGrab(bool composite, byte[] buf)
                {
                    observedComposite = composite;
                    calls++;
                    const int w = 2, h = 2;
                    if (buf == null || buf.Length < w * h * 4)
                        return new WorldCompositorController.LutLabGrabResult(NativeCompositorSession.GrabBufferTooSmall, w, h);
                    // Pixel (0,0): B=10,G=200,R=40,A=0 -> alpha ignored by SKAlphaType.Opaque => (40,200,10,255)
                    byte[] sample = {
                        10, 200, 40, 0,
                        250, 20, 15, 255,
                        0, 0, 255, 128,
                        255, 255, 255, 255
                    };
                    Buffer.BlockCopy(sample, 0, buf, 0, sample.Length);
                    return new WorldCompositorController.LutLabGrabResult(NativeCompositorSession.GrabOk, w, h);
                }

                JObject okComposite = AgentHarnessController.CaptureWorldScreenshotCore(
                    projectRoot,
                    stateRoot,
                    new JObject { ["outputPath"] = "tmp/nv/comp.png", ["composite"] = true, ["saveRawBgra"] = true },
                    MockGrab,
                    () => new JObject { ["nightVisionActive"] = true, ["nightVisionProfile"] = "夜视仪" });

                Assert.True(okComposite.Value<bool>("ok"));
                Assert.Equal(true, observedComposite);
                Assert.Equal(2, calls);
                Assert.Equal(2, okComposite.Value<int>("width"));
                Assert.Equal(2, okComposite.Value<int>("height"));
                Assert.Equal("夜视仪", okComposite["visualState"]?.Value<string>("nightVisionProfile"));

                string pngPath = okComposite.Value<string>("outputPath");
                Assert.True(File.Exists(pngPath));
                using (var decoded = SKBitmap.Decode(pngPath))
                {
                    Assert.NotNull(decoded);
                    Assert.Equal(2, decoded.Width);
                    Assert.Equal(2, decoded.Height);
                    SKColor p00 = decoded.GetPixel(0, 0);
                    Assert.Equal(40, p00.Red);
                    Assert.Equal(200, p00.Green);
                    Assert.Equal(10, p00.Blue);
                    Assert.Equal(255, p00.Alpha);
                    SKColor p10 = decoded.GetPixel(1, 0);
                    Assert.Equal(15, p10.Red);
                    Assert.Equal(20, p10.Green);
                    Assert.Equal(250, p10.Blue);
                }

                string bgraPath = okComposite.Value<string>("rawBgraPath");
                Assert.True(File.Exists(bgraPath));
                byte[] bgraFile = File.ReadAllBytes(bgraPath);
                Assert.Equal(8 + 16, bgraFile.Length);
                Assert.Equal(2u, BitConverter.ToUInt32(bgraFile, 0));
                Assert.Equal(2u, BitConverter.ToUInt32(bgraFile, 4));
                Assert.Equal(200, bgraFile[8 + 1]);

                // Raw source frame mode + error mapping
                JObject noViewport = AgentHarnessController.CaptureWorldScreenshotCore(
                    projectRoot,
                    stateRoot,
                    new JObject { ["composite"] = false },
                    (c, _) =>
                    {
                        observedComposite = c;
                        return new WorldCompositorController.LutLabGrabResult(NativeCompositorSession.GrabNoWorldViewport, 0, 0);
                    },
                    null);
                Assert.False(noViewport.Value<bool>("ok"));
                Assert.Equal(false, observedComposite);
                Assert.Equal("no_world_viewport", noViewport.Value<string>("error"));
            }
            finally
            {
                try { Directory.Delete(tempRoot, recursive: true); } catch { }
            }
        }
    }
}
