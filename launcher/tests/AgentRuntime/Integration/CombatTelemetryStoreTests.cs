using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.AgentRuntime.Audit;
using CF7Launcher.AgentRuntime.Contracts;
using CF7Launcher.AgentRuntime.Domain;
using CF7Launcher.AgentRuntime.Gateway;
using CF7Launcher.AgentRuntime.Input;
using CF7Launcher.AgentRuntime.Integration;
using CF7Launcher.AgentRuntime.Observation;
using CF7Launcher.AgentRuntime.Security;
using CF7Launcher.AgentRuntime.Sessions;
using CF7Launcher.AgentRuntime.Transport;
using CF7Launcher.AgentRuntime.TrustedRunner;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Tests.AgentRuntime.Observation;
using CF7Launcher.Tests.AgentRuntime.Security;
using CF7Launcher.Tests.AgentRuntime.Sessions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.AgentRuntime.Integration
{
    public sealed class CombatTelemetryStoreTests
    {
        private const string Slot = "cf7_agent_review1110";
        private const string Method = AgentCapabilitiesV1.QualificationTelemetryRead;

        [Theory]
        [InlineData(RuntimeMode.IsolatedCandidate, Slot, true)]
        [InlineData(RuntimeMode.IsolatedCandidate, "cf7_agent_i2051110", true)]
        [InlineData(RuntimeMode.IsolatedCandidate, "cf7_agent_152_a28", false)]
        [InlineData(RuntimeMode.IsolatedCandidate, "cf7_agent_a5_material_shop_run", false)]
        [InlineData(RuntimeMode.IsolatedCandidate, "cf7_agent_review1110_near", false)]
        [InlineData(RuntimeMode.FormalRuntime, Slot, false)]
        [InlineData(RuntimeMode.UnqualifiedDev, Slot, false)]
        [InlineData(RuntimeMode.IsolatedCandidate, null, false)]
        public void StoreAndRunnerGrantRequireTheExactCandidateCohort(RuntimeMode mode, string slot, bool enabled)
        {
            using var store = CombatTelemetryStore.Start(mode, slot);
            Assert.Equal(enabled, CombatTelemetryStore.Current?.Enabled == true);

            var advertised = LauncherAgentRuntimeHost.BuildSessionCapabilities(
                qualified: mode != RuntimeMode.UnqualifiedDev, hairEnabled: false,
                structuredEnabled: true, activationEnabled: true,
                candidateQualification: TrustedRegressionSlots.IsCandidateQualification(mode, slot));
            Assert.Equal(enabled, advertised.Contains(Method));
            Assert.DoesNotContain(Method, LauncherAgentRuntimeHost.EnrollmentCapabilities(advertised));
            Assert.Equal(enabled, LauncherUnattendedCredentialBootstrap.SelectAllowedCapabilities(
                mode, slot, new[] { Method, AgentCapabilitiesV1.SessionStatus }).Contains(Method));
            Assert.DoesNotContain(Method, LauncherUnattendedCredentialBootstrap.SelectAllowedCapabilities(
                mode, slot, new[] { AgentCapabilitiesV1.SessionStatus }));
        }

        [Fact]
        public void TimelyReaderSeesEverySequenceThroughRetentionRollover()
        {
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            for (int seq = 1; seq <= 257; seq++)
            {
                Assert.True(store.ReceiveEvent(Fields(seq)));
                var page = store.Snapshot(seq - 1, 1);
                Assert.Equal(seq, Assert.Single((JArray)page["events"]).Value<int>("seq"));
                Assert.Equal(0, page.Value<int>("rejectedCount"));
            }
            var late = store.Snapshot(0, 1);
            Assert.Equal(1, late.Value<int>("evictedCount"));
            Assert.Equal(2, late.Value<int>("oldestSeq"));
            Assert.Equal(2, late["events"][0].Value<int>("seq"));
        }

        [Fact]
        public void RingPagesAndCopiesAcceptedEventsAndHostInput()
        {
            var inputState = new JObject { ["keyboardEpoch"] = 17 };
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot, () => inputState);
            for (int seq = 1; seq <= 258; seq++)
                Assert.True(store.ReceiveEvent(Fields(seq)));
            inputState["keyboardEpoch"] = 18;

            JObject page = store.Snapshot(maxEvents: 2);
            Assert.Equal(CombatTelemetryStore.Schema, page.Value<string>("schema"));
            Assert.True(page.Value<bool>("enabled"));
            Assert.Equal(258, page.Value<long>("latestSeq"));
            Assert.Equal(258, page.Value<long>("receivedCount"));
            Assert.Equal(2, page.Value<long>("droppedCount"));
            Assert.Equal(17, page["hostInput"].Value<int>("keyboardEpoch"));
            Assert.Equal(new long[] { 3, 4 }, ((JArray)page["events"]).Select(row => row.Value<long>("seq")));
            Assert.True(page["events"][0].Value<long>("hostMonotonicMs") >= 0);
            page["hostInput"]["keyboardEpoch"] = 900;
            page["events"][1]["kind"] = "caller edit";
            Assert.Equal(17, store.Snapshot()["hostInput"].Value<int>("keyboardEpoch"));
            Assert.Equal("action", store.Snapshot(afterSeq: 3, maxEvents: 1)["events"][0].Value<string>("kind"));
            Assert.Equal(256, ((JArray)store.Snapshot(maxEvents: 256)["events"]).Count);
            Assert.Empty((JArray)store.Snapshot(afterSeq: QualificationTelemetryReadParametersV1.MaximumAfterSeq)["events"]);
            Assert.Throws<ArgumentOutOfRangeException>(() => store.Snapshot(afterSeq: 9_007_199_254_740_992L));

            store.Dispose();
            Assert.Null(CombatTelemetryStore.Current);
            Assert.False(store.ReceiveEvent(Fields(259)));
            Assert.False(store.Snapshot().Value<bool>("enabled"));
        }

        [Fact]
        public void BatchIsAtomicAndRejectsNonMonotonicOrOversizedEvents()
        {
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            Assert.True(store.ReceiveEvent(Fields(1)));
            Assert.False(store.ReceiveEvent(Fields(1)));
            Assert.False(store.ReceiveEvent(new Dictionary<string, string> { ["seq"] = "2" }));
            Assert.False(store.ReceiveEvent(Fields(2, new string('x', 161))));
            var unknown = Fields(2);
            unknown["hostMonotonicMs"] = "1";
            Assert.False(store.ReceiveEvent(unknown));
            Assert.False(store.ReceiveBatch(new JObject
            {
                ["events"] = new JArray(Event(2), Event(3), Event(2))
            }));
            Assert.False(store.ReceiveBatch(new JObject
            {
                ["events"] = new JArray(Enumerable.Range(2, 17).Select(seq => Event(seq)))
            }));
            Assert.False(store.ReceiveBatch(new JObject
            {
                ["events"] = new JArray(Event(2), Event(1026))
            }));
            Assert.True(store.ReceiveBatch(new JObject
            {
                ["events"] = new JArray(Event(2), Event(1025))
            }));
            JObject snapshot = store.Snapshot();
            Assert.Equal(1025, snapshot.Value<long>("latestSeq"));
            Assert.Equal(3, snapshot.Value<long>("receivedCount"));
            Assert.Equal(26, snapshot.Value<long>("droppedCount"));
            Assert.Equal(JTokenType.Null, snapshot["hostInput"].Type);
            Assert.True(snapshot["events"][1].Value<bool>("eDown"));
        }

        [Fact]
        public async Task HttpSnapshotReturnsNotFoundWhileAuthenticatedPipeReadsAcceptedEvents()
        {
            using var server = new HttpApiServer(0, Path.GetTempPath(), null);
            using var client = StartHttpClient(server);
            Assert.Equal("{\"enabled\":false}", await client.GetStringAsync("config"));
            using var disabledRead = await client.GetAsync("snapshot");
            using var disabledWrite = await client.PostAsync("event", Form("seq=1&kind=action"));
            Assert.Equal(HttpStatusCode.NotFound, disabledRead.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, disabledWrite.StatusCode);

            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            JObject config = JObject.Parse(await client.GetStringAsync("config"));
            Assert.True(config.Value<bool>("enabled"));
            string token = config.Value<string>("token");
            Assert.Matches("^[0-9a-f]{32}$", token);
            Assert.Equal(store.IngestToken, token);
            using var accepted = await client.PostAsync("event", Form($"seq=1&kind=action&note=a+b%26c&token={token}"));
            Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
            Assert.Equal("{\"accepted\":true}", await accepted.Content.ReadAsStringAsync());
            using var activeRead = await client.GetAsync("snapshot?afterSeq=0&limit=1");
            Assert.Equal(HttpStatusCode.NotFound, activeRead.StatusCode);

            using var fixture = new DispatcherFixture();
            JsonElement snapshot = await fixture.ReadOverAuthenticatedPipe(new { afterSeq = 0, limit = 1 });
            Assert.Equal(CombatTelemetryStore.Schema, snapshot.GetProperty("schema").GetString());
            JsonElement row = Assert.Single(snapshot.GetProperty("events").EnumerateArray());
            Assert.Equal("a b&c", row.GetProperty("note").GetString());
            Assert.False(row.TryGetProperty("token", out _));
            store.Dispose();
            Assert.Equal("{\"enabled\":false}", await client.GetStringAsync("config"));
            using var nextStore = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            Assert.NotEqual(token, nextStore.IngestToken);
            using var oldToken = await client.PostAsync("event", Form($"seq=1&kind=action&token={token}"));
            Assert.Equal(HttpStatusCode.Forbidden, oldToken.StatusCode);
        }

        [Fact]
        public async Task HttpRejectsInvalidTokensAndOversizedSequenceJumpsWithoutAdvancingWatermark()
        {
            using var server = new HttpApiServer(0, Path.GetTempPath(), null);
            using var client = StartHttpClient(server);
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            string token = store.IngestToken;
            string wrongToken = (token[0] == '0' ? "1" : "0") + token.Substring(1);
            using var empty = await client.PostAsync("event", null);
            Assert.Equal(HttpStatusCode.Forbidden, empty.StatusCode);
            Assert.Equal("{\"accepted\":false}", await empty.Content.ReadAsStringAsync());
            foreach (string body in new[] { "", "seq=1&kind=action", $"seq=1&kind=action&token={wrongToken}" })
            {
                using var rejected = await client.PostAsync("event", Form(body));
                Assert.Equal(HttpStatusCode.Forbidden, rejected.StatusCode);
                Assert.Equal("{\"accepted\":false}", await rejected.Content.ReadAsStringAsync());
            }
            JObject snapshot = store.Snapshot();
            Assert.Equal(0, snapshot.Value<long>("latestSeq"));
            Assert.Equal(0, snapshot.Value<long>("droppedCount"));
            Assert.Empty((JArray)snapshot["events"]);

            using var accepted = await client.PostAsync("event", Form($"seq=1&kind=action&token={token}"));
            Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
            using var jump = await client.PostAsync("event", Form($"seq=1026&kind=action&token={token}"));
            Assert.Equal(HttpStatusCode.BadRequest, jump.StatusCode);
            Assert.Equal("{\"accepted\":false}", await jump.Content.ReadAsStringAsync());
            Assert.Equal(1, store.Snapshot().Value<long>("latestSeq"));
            Assert.Single((JArray)store.Snapshot()["events"]);
            using var bounded = await client.PostAsync("event", Form($"seq=1025&kind=action&token={token}"));
            Assert.Equal(HttpStatusCode.OK, bounded.StatusCode);
            Assert.Equal(1025, store.Snapshot().Value<long>("latestSeq"));
        }

        [Fact]
        public async Task HttpBoundsFormIngestion()
        {
            using var server = new HttpApiServer(0, Path.GetTempPath(), null);
            using var client = StartHttpClient(server);
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            using var duplicate = await client.PostAsync("event", Form($"seq=2&%73eq=3&kind=action&token={store.IngestToken}"));
            Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);

            string oversized = $"seq=2&kind=action&token={store.IngestToken}&note=" + new string('x', 8192);
            using var knownLength = await client.PostAsync("event", Form(oversized));
            Assert.Equal(HttpStatusCode.BadRequest, knownLength.StatusCode);
            using var chunked = new HttpRequestMessage(HttpMethod.Post, "event") { Content = Form(oversized) };
            chunked.Headers.TransferEncodingChunked = true;
            using var unknownLength = await client.SendAsync(chunked);
            Assert.Equal(HttpStatusCode.BadRequest, unknownLength.StatusCode);
            Assert.Equal("{\"accepted\":false}", await unknownLength.Content.ReadAsStringAsync());
            Assert.Equal(0, store.Snapshot().Value<long>("latestSeq"));
        }

        [Fact]
        public async Task SlotDeactivationStopsConfigurationAndInFlightIngestion()
        {
            using var server = new HttpApiServer(0, Path.GetTempPath(), null);
            using var client = StartHttpClient(server);
            bool slotActive = true;
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot,
                hostInputState: () =>
                {
                    Volatile.Write(ref slotActive, false);
                    return null;
                },
                isActiveSlotAllowed: () => Volatile.Read(ref slotActive));
            Assert.Equal(store.IngestToken, JObject.Parse(await client.GetStringAsync("config")).Value<string>("token"));

            string body = $"seq=1&kind=action&token={store.IngestToken}";
            using var switchedWhileWriting = await client.PostAsync("event", Form(body));
            Assert.Equal(HttpStatusCode.Forbidden, switchedWhileWriting.StatusCode);
            Assert.Equal("{\"accepted\":false}", await switchedWhileWriting.Content.ReadAsStringAsync());
            Assert.Equal("{\"enabled\":false}", await client.GetStringAsync("config"));
            using var inactive = await client.PostAsync("event", Form(body));
            Assert.Equal(HttpStatusCode.Forbidden, inactive.StatusCode);
            Assert.Equal(0, store.Snapshot().Value<long>("latestSeq"));
            Assert.Empty((JArray)store.Snapshot()["events"]);
        }

        [Fact]
        public async Task DisposalDoesNotWaitOnTheActiveSlotCallback()
        {
            using var resumeSlotCheck = new ManualResetEventSlim();
            var checkingSlot = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            bool readyToAppend = false;
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot,
                hostInputState: () =>
                {
                    readyToAppend = true;
                    return null;
                },
                isActiveSlotAllowed: () =>
                {
                    if (readyToAppend)
                    {
                        checkingSlot.SetResult();
                        resumeSlotCheck.Wait(TimeSpan.FromSeconds(10));
                    }
                    return true;
                });
            Task<bool> write = Task.Run(() => store.ReceiveEvent(Fields(1)));
            try
            {
                await checkingSlot.Task.WaitAsync(TimeSpan.FromSeconds(5));
                await Task.Run(store.Dispose).WaitAsync(TimeSpan.FromSeconds(5));
            }
            finally
            {
                resumeSlotCheck.Set();
            }
            Assert.False(await write);
            Assert.Empty((JArray)store.Snapshot()["events"]);
        }

        [Fact]
        public async Task HttpCapsInFlightWritesAndReopensCapacityAfterTheyFinish()
        {
            using var server = new HttpApiServer(0, Path.GetTempPath(), null);
            using var client = StartHttpClient(server);
            using var release = new ManualResetEventSlim();
            var eightArrived = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            int arrived = 0;
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot, () =>
            {
                if (Interlocked.Increment(ref arrived) == 8)
                    eightArrived.TrySetResult();
                release.Wait(TimeSpan.FromSeconds(10));
                return null;
            });
            string body = $"seq=1&kind=action&token={store.IngestToken}";
            var writes = Enumerable.Range(0, 8).Select(_ => client.PostAsync("event", Form(body))).ToArray();
            try
            {
                await eightArrived.Task.WaitAsync(TimeSpan.FromSeconds(5));
                using var overflow = await client.PostAsync("event", Form(body));
                Assert.Equal(HttpStatusCode.TooManyRequests, overflow.StatusCode);
                Assert.Equal("{\"accepted\":false}", await overflow.Content.ReadAsStringAsync());
            }
            finally
            {
                release.Set();
                foreach (var response in await Task.WhenAll(writes))
                    response.Dispose();
            }

            using var next = await client.PostAsync("event", Form($"seq=2&kind=action&token={store.IngestToken}"));
            Assert.Equal(HttpStatusCode.OK, next.StatusCode);
            Assert.Equal(2, store.Snapshot().Value<long>("latestSeq"));
        }

        [Fact]
        public async Task RpcReadsWithoutALeaseAndRejectsOtherPrincipalsOrAttempts()
        {
            using var fixture = new DispatcherFixture();
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            Assert.True(store.ReceiveEvent(Fields(1)));
            Assert.True(store.ReceiveEvent(Fields(2)));
            AgentRuntimeDispatchResult result = await fixture.Read(fixture.Principal(), new { afterSeq = 1, limit = 1 });
            Assert.True(result.Success, result.ReasonCode);
            Assert.Null(result.BinaryChunk);
            Assert.Null(result.ResponseCompletion);
            Assert.Equal(CombatTelemetryStore.Schema, result.Result.GetProperty("schema").GetString());
            Assert.Equal(JsonValueKind.Null, result.Result.GetProperty("hostInput").ValueKind);
            Assert.Equal(2, result.Result.GetProperty("events")[0].GetProperty("seq").GetInt64());
            Assert.Equal("capability_denied", (await fixture.Read(fixture.Principal(
                kind: AgentPrincipalKind.DeveloperAgent), new { })).ReasonCode);
            Assert.Equal("capability_denied", (await fixture.Read(fixture.Principal(
                kind: AgentPrincipalKind.WingsPersona, mode: AgentSessionMode.PlayerAssist), new { })).ReasonCode);
            Assert.Equal("capability_denied", (await fixture.Read(fixture.Principal(
                slot: "cf7_agent_a5_material_shop_run"), new { })).ReasonCode);
            Assert.Equal("capability_denied", (await fixture.Read(fixture.Principal(
                capabilities: new[] { AgentCapabilitiesV1.SessionStatus }), new { })).ReasonCode);
            Assert.Equal("unsupported_for_surface", (await fixture.Read(fixture.Principal(
                attempt: "another_attempt"), new { })).ReasonCode);
            store.Dispose();
            Assert.Equal("unsupported_for_surface", (await fixture.Read(fixture.Principal(), new { })).ReasonCode);
        }

        [Fact]
        public async Task RpcPagesEscapedEventsWithinTheFrameBudget()
        {
            using var fixture = new DispatcherFixture();
            using var store = CombatTelemetryStore.Start(RuntimeMode.IsolatedCandidate, Slot);
            string escaped = new string((char)1, 160);
            for (int seq = 1; seq <= 128; seq++)
            {
                var fields = Fields(seq, escaped);
                foreach (string field in new[] { "actor", "actorUID", "action", "actionUID", "phase",
                    "globalTarget", "localTarget", "targetUID", "result", "reason" })
                    fields[field] = escaped;
                Assert.True(store.ReceiveEvent(fields));
            }

            var page = await fixture.Read(fixture.Principal(), new { limit = 128 });
            Assert.True(page.Success, page.ReasonCode);
            var events = page.Result.GetProperty("events");
            Assert.InRange(events.GetArrayLength(), 1, 127);
            Assert.True(Encoding.UTF8.GetByteCount(page.Result.GetRawText()) < AgentProtocolV1.MaximumJsonFrameBytes);
            Assert.Equal(128, page.Result.GetProperty("latestSeq").GetInt64());
            long afterSeq = events.GetArrayLength();
            var next = await fixture.Read(fixture.Principal(), new { afterSeq });
            Assert.True(next.Success, next.ReasonCode);
            Assert.Equal(afterSeq + 1, next.Result.GetProperty("events")[0].GetProperty("seq").GetInt64());
        }

        private static HttpClient StartHttpClient(HttpApiServer server)
        {
            Assert.True(server.StartWorkerPort());
            return new HttpClient(new HttpClientHandler { UseProxy = false })
            {
                BaseAddress = new Uri($"http://localhost:{server.Port}/combat-telemetry/"),
                Timeout = TimeSpan.FromSeconds(10)
            };
        }

        private static StringContent Form(string body) =>
            new StringContent(body, Encoding.UTF8, "application/x-www-form-urlencoded");

        private static Dictionary<string, string> Fields(long seq, string note = "") =>
            new Dictionary<string, string>
            {
                ["seq"] = seq.ToString(CultureInfo.InvariantCulture), ["kind"] = "action", ["note"] = note
            };

        private static JObject Event(long seq) =>
            new JObject { ["seq"] = seq, ["kind"] = "action", ["eDown"] = true };

        private sealed class DispatcherFixture : IDisposable
        {
            private const string Attempt = "telemetry_attempt_fixture";
            private readonly string _buildIdentity = new string('a', 64);
            private readonly ManualAgentRuntimeClock _clock = new();
            private readonly SessionSnapshot _session;
            private readonly RegistryMinimalSessionReferenceProvider _sessionReferences;
            private readonly AgentConnectionAuthenticator _authenticator;
            private readonly PipeFixtureBinding _bindings = new();
            private readonly PixelContentHandleStore _content;
            private readonly ObservationCaptureBroker _captures;
            private readonly AgentRuntimeRevocationCoordinator _revocations;
            private readonly HairAppearanceModifierTransaction _hair;
            private readonly ScopedAgentRuntimeAuditLedgerManager _audit;
            private readonly AgentRuntimeMethodDispatcher _dispatcher;

            internal DispatcherFixture()
            {
                var clock = _clock;
                var launcher = new SessionProcessIdentity(101, clock.UtcNow, Path.GetFullPath("Core.exe"));
                var flash = new SessionProcessIdentity(202, clock.UtcNow.AddSeconds(1), Path.GetFullPath("Flash.exe"));
                var owner = new SessionRegistryHostOwner(launcher);
                var registry = new SessionSurfaceRegistry(owner, new RecordingSessionSurfaceHostValidator());
                var sessions = new SessionSurfaceHostController(registry, owner, new RuntimeQualificationRegistration
                {
                    RuntimeMode = RuntimeMode.IsolatedCandidate,
                    BuildIdentity = _buildIdentity,
                    PayloadClosure = new string('b', 64),
                    ActualProcessPath = launcher.ExecutablePath
                }, new string('c', 64), new[] { Method }, Slot, SessionMode.UnattendedTest);
                sessions.SetAttempt(Attempt, flash, Slot, null);
                _session = registry.GetSnapshot().Sessions.Single();
                _sessionReferences = new RegistryMinimalSessionReferenceProvider(registry, Attempt);

                var enrollment = new PersistentDeveloperEnrollmentStore(Path.GetTempPath(), clock);
                var verifier = new HostPrincipalEnrollmentVerifier(enrollment);
                var credentials = new PrincipalCredentialAuthority(clock, verifier);
                _authenticator = new AgentConnectionAuthenticator(enrollment, verifier, credentials, _bindings);
                var grants = new ObservationGrantBroker(clock, credentials, registry);
                var leases = new WriteLeaseBroker(clock, credentials, registry);
                _revocations = new AgentRuntimeRevocationCoordinator(credentials, grants, leases);
                _content = new PixelContentHandleStore(clock, grants, new RecordingPixelAuditSink());
                _captures = new ObservationCaptureBroker(clock, grants, new SessionSurfaceObservationAuthority(registry),
                    new RecordingFrameSourceFactory(), new RecordingFlashFallback(), _content);
                _audit = new ScopedAgentRuntimeAuditLedgerManager(clock, credentials, new RegistryAgentAuditScopeAuthority(registry));
                var observations = new AgentObservationEnvelopeStore();
                var ledger = new ActionIdempotencyLedger();
                var actions = new AgentRuntimeActionExecutionBroker(_captures, observations, leases, ledger, _revocations,
                    new UnexpectedActionPerformer(), _audit);
                _hair = new HairAppearanceModifierTransaction(new FailClosedHairdresserDomainAdapter(),
                    new FailClosedHairRestorePointStore(), new HairAppearanceConsentBroker(clock), clock);
                var targets = new RegistryAgentHairDomainTargetAuthority(registry);
                _dispatcher = new AgentRuntimeMethodDispatcher(registry, _sessionReferences,
                    grants, _captures, _content, observations, leases, new FailClosedAgentWriteLeaseLifecycle(), _revocations, ledger,
                    actions, _hair, new AgentHairPreviewStore(), targets, new AgentHairConsentIssuanceService(_hair,
                        new FailClosedAgentHairConsentPresenter(), registry, grants, targets), new FailClosedAgentRuntimeHostMethodService());
            }

            internal PrincipalCredential Principal(AgentPrincipalKind kind = AgentPrincipalKind.UnattendedTestRunner,
                AgentSessionMode mode = AgentSessionMode.UnattendedTest, string slot = Slot,
                string attempt = Attempt, string[] capabilities = null) =>
                new PrincipalCredential("credential_fixture", "principal_fixture", "client_fixture", kind, mode,
                    1, 0, 60000, DateTimeOffset.UtcNow, capabilities ?? new[] { Method }, new[] { "target_fixture" },
                    "issuer_fixture", null, _buildIdentity, attempt, slot);

            internal Task<AgentRuntimeDispatchResult> Read(PrincipalCredential principal, object parameters) =>
                _dispatcher.DispatchAsync(new AgentRuntimeDispatchContext("connection_fixture", principal),
                    new AgentJsonRpcRequest { Method = Method, Params = JsonSerializer.SerializeToElement(parameters) },
                    CancellationToken.None);

            internal async Task<JsonElement> ReadOverAuthenticatedPipe(object parameters)
            {
                using var process = Process.GetCurrentProcess();
                string proof = AgentRendezvousStore.GenerateOpaqueId();
                string clientId = AgentRendezvousStore.GenerateOpaqueId();
                _authenticator.RegisterUnattendedProof(proof, new UnattendedCredentialEvidence
                {
                    ClientInstanceId = clientId,
                    RunnerPolicyId = "telemetry_test_runner",
                    RunnerProcessId = (uint)process.Id,
                    RunnerProcessStartTimeUtc = process.StartTime.ToUniversalTime(),
                    RunnerExecutablePath = Environment.ProcessPath,
                    RunnerExecutableSha256 = new string('d', 64),
                    RunnerExecutableSize = new FileInfo(Environment.ProcessPath).Length,
                    RuntimeExecutablePath = Environment.ProcessPath,
                    RequestNonce = AgentRendezvousStore.GenerateOpaqueId(),
                    BuildIdentity = _buildIdentity,
                    PayloadClosure = _session.RuntimeQualification.PayloadClosure,
                    SessionId = _session.SessionId,
                    AttemptId = Attempt,
                    AttemptGeneration = _session.AttemptGeneration.Value,
                    Slot = Slot,
                    CanonicalSavePath = Path.Combine(Path.GetTempPath(), Slot + ".json"),
                    RunnerDeadlineMonotonic = _clock.MonotonicMilliseconds + 60_000,
                    AllowedCapabilities = new[] { Method },
                    AllowedTargets = new[] { "telemetry_target_fixture" }
                }, "telemetry_runner_receipt");

                var ticket = new PipeFixtureTicket();
                var gateway = new AgentRuntimeGateway(ticket, new AgentConnectionAuthenticationAuthority(_authenticator),
                    new AgentConnectionResourceAuthority(_revocations, _bindings), _clock, _sessionReferences,
                    _dispatcher, AgentRendezvousStore.GenerateOpaqueId());
                await using var host = new AgentRuntimeNamedPipeHost(AgentRendezvousStore.GenerateOpaqueId(), gateway);
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                _ = host.RunAsync(timeout.Token);
                var codec = new AgentFrameCodec(1);
                await using (var unauthenticated = ConnectPipe())
                {
                    await unauthenticated.ConnectAsync(timeout.Token);
                    var rejected = await Call(unauthenticated, Method, parameters);
                    Assert.Equal("authentication_failed", rejected.GetProperty("error").GetProperty("data")
                        .GetProperty("reasonCode").GetString());
                }

                await using var client = ConnectPipe();
                await client.ConnectAsync(timeout.Token);
                var welcome = await Call(client, AgentMethodsV1.RuntimeHello, new
                {
                    protocolVersion = AgentProtocolV1.Version,
                    clientInstanceId = clientId,
                    clientKind = "test_harness",
                    requestedCapabilities = new[] { Method },
                    nonce = AgentRendezvousStore.GenerateOpaqueId(),
                    connectionToken = ticket.Value,
                    credentialProof = proof
                });
                Assert.True(welcome.TryGetProperty("result", out var authenticated), welcome.GetRawText());
                Assert.Equal(Method, Assert.Single(authenticated.GetProperty("grantedCapabilities").EnumerateArray()).GetString());
                var response = await Call(client, Method, parameters);
                Assert.True(response.TryGetProperty("result", out var snapshot), response.GetRawText());
                return snapshot;

                NamedPipeClientStream ConnectPipe() => new(".", host.PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);

                async Task<JsonElement> Call(Stream stream, string method, object args)
                {
                    byte[] request = JsonSerializer.SerializeToUtf8Bytes(new { jsonrpc = "2.0", id = method, method, @params = args });
                    await codec.WriteAsync(stream, new AgentFrame(1, AgentFrameKind.JsonRpc, 0, request), timeout.Token);
                    await stream.FlushAsync(timeout.Token);
                    AgentFrame frame = await codec.ReadAsync(stream, timeout.Token);
                    Assert.NotNull(frame);
                    Assert.Equal(AgentFrameKind.JsonRpc, frame.Kind);
                    using var document = JsonDocument.Parse(frame.Payload);
                    return document.RootElement.Clone();
                }
            }

            public void Dispose()
            {
                _authenticator.Dispose();
                _hair.Dispose();
                _audit.Dispose();
                _captures.Dispose();
                _content.Dispose();
                _revocations.Dispose();
            }
        }

        private sealed class PipeFixtureTicket : IAgentConnectionTicketAuthority
        {
            internal string Value { get; } = AgentRendezvousStore.GenerateOpaqueId();
            private int _consumed;

            public bool TryConsumeAndRotate(string presentedTicket, out string reasonCode)
            {
                bool accepted = presentedTicket == Value && Interlocked.Exchange(ref _consumed, 1) == 0;
                reasonCode = accepted ? null : "authentication_failed";
                return accepted;
            }
        }

        private sealed class PipeFixtureBinding : IUnattendedCredentialBindingAuthority
        {
            public bool TryAuthorizeEvidence(UnattendedCredentialEvidence evidence, AgentProcessSecurityIdentity peerIdentity,
                out string reasonCode)
            {
                bool accepted = peerIdentity?.ProcessId == evidence.RunnerProcessId
                    && peerIdentity.ProcessStartTimeUtc == evidence.RunnerProcessStartTimeUtc;
                reasonCode = accepted ? null : "authentication_failed";
                return accepted;
            }

            public void BindPrincipal(PrincipalCredential principal, UnattendedCredentialEvidence evidence) { }

            public bool IsPrincipalAuthorized(PrincipalCredential principal) => principal.Slot == Slot;
        }

        private sealed class UnexpectedActionPerformer : IAgentRuntimeActionPerformer
        {
            public Task<AgentActionPerformance> PerformAsync(AgentRuntimeDispatchContext context,
                ActionEnvelope action, WriteLease lease, CancellationToken cancellationToken) =>
                throw new InvalidOperationException("Telemetry must not enter the action performer.");
        }
    }
}
