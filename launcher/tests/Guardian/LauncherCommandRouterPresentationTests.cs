using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json.Linq;
using Xunit;
using Target = CF7Launcher.Guardian.LauncherCommandRouter.CharacterBuildPreparationTarget;

namespace CF7Launcher.Tests.Guardian
{
    public partial class LauncherCommandRouterTests
    {
        // Uses the real Router, Host queue, loadout finalize/recoverDetach parser and typed
        // opener admission. Only dispatch and transport are controlled; no navigation model.
        private sealed class PresentationHandoffHarness : IDisposable
        {
            internal readonly Capture Capture = new Capture();
            internal readonly Queue<Action> Pumps = new Queue<Action>();
            internal readonly List<string> Flash = new List<string>();
            internal readonly List<JObject> Commands = new List<JObject>();
            internal readonly LauncherCommandRouter Router;
            internal readonly PanelHostController Host;
            internal readonly CharacterBuildTask Task;
            internal string BuildInstance;

            internal PresentationHandoffHarness()
            {
                Router = MakeRouter(Capture);
                Host = new PanelHostController(Pumps.Enqueue, action => action());
                Task = new CharacterBuildTask(payload => { Flash.Add(payload.TrimEnd('\0')); return true; });
                Router.SetPanelHost(Host);
                Router.SetCharacterBuildTask(Task);
                Router.CharacterBuildPreparationNavigationTimeoutMs = 60000;
                Router.SkillOpenTimeoutMs = 60000;
                Router.MaterialPanelOpenTimeoutMs = 60000;
                Router.NativeEquipmentBuildOpenTimeoutMs = 60000;
                Router.SetGameCommandSenderForTests(payload => { Commands.Add(ParseWire(payload)); return true; });
                Task.SetCoordinatorSettled(() => Router.TryCompleteCharacterBuildPreparationNavigation());
            }

            internal void RetireBuild(Target target, Action sourceOpened = null)
            {
                BuildInstance = OpenHostBuild(Router, Host, Pumps);
                sourceOpened?.Invoke();
                Assert.True(Task.BindPanelInstance(BuildInstance));
                PrimeCharacterBuild(Task, BuildInstance, 9);
                FinalizeCharacterBuild(Task, BuildInstance, 9);
                Commands.Clear();
                Assert.True(Router.TryArmCharacterBuildPreparationNavigation(BuildInstance, target));
                Assert.True(Task.BeginNormalCloseBarrier(BuildInstance));
                CloseHostCurrent(Host, Pumps);
            }

            internal void SettleBuild()
            {
                Assert.True(Task.ContinueDetachRecoveryAfterVisualRetired(0));
                Task.HandleFlashResponse(CharacterBuildRecoveryAck(JObject.Parse(Flash.Last()), 9), null);
            }

            internal void AcceptTarget(Target target)
            {
                if (target == Target.Skills)
                    RequestNativeSkillManage(Router, Commands.Single(x => x.Value<string>("action") == "skillPanelOpen")
                        .Value<string>("openRequestId"));
                else if (target == Target.Materials)
                    RequestNativeMaterials(Router, "crafting", "nativehud_materials", "{\"view\":\"materials\"}",
                        Commands.Single(x => x.Value<string>("action") == "openMaterialUI").Value<string>("openRequestId"));
            }

            public void Dispose()
            {
                Router.CancelAllPanelNavigationIntents("test_cleanup");
                Task.Dispose();
                Host.Dispose();
            }
        }

        [Theory]
        [InlineData((int)Target.Skills)]
        [InlineData((int)Target.Materials)]
        [InlineData((int)Target.Intelligence)]
        public void PresentationHandoff_VisualIdleAndTargetQueueDoNotReturnWorldOrInput(int targetValue)
        {
            Target target = (Target)targetValue;
            using var h = new PresentationHandoffHarness();
            var samples = new List<(string Stage, bool OldDemand, bool NewDemand)>();
            void Sample(string stage)
            {
                bool oldDemand = !h.Host.IsPanelOpen;
                samples.Add((stage, oldDemand, oldDemand && !h.Host.HasPresentationHandoff));
            }
            h.RetireBuild(target, () => Sample("build_open"));
            Sample("source_retired");

            // The old visual and lease are idle for the exact business settlement. They do
            // not authorize world presentation or game input during the handoff.
            Assert.True(h.Host.IsIdleForTrackedOpen);
            Assert.Null(h.Host.ActivePanelName);
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
            Assert.True(h.Task.RequiresDetachRecovery);
            h.SettleBuild();
            Sample("business_settled");
            Assert.False(h.Task.HasBoundPanel);
            Assert.False(h.Task.RequiresDetachRecovery);
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);

            h.AcceptTarget(target);
            Sample("target_queued");
            Assert.False(h.Router.HasPendingPresentationHandoff);
            Assert.Null(h.Host.ActivePanelName);
            Assert.Single(h.Pumps);
            // Consuming the Router wait transfers suppression to the actual queued open,
            // including Intelligence's synchronous path without a target wait/timer.
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
            DrainPumps(h.Pumps);
            Sample("target_open");
            Assert.Equal(target == Target.Skills ? "skills" : target == Target.Materials ? "crafting" : "intelligence",
                h.Host.ActivePanelName);
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);

            CloseHostCurrent(h.Host, h.Pumps);
            Sample("target_closed");
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Host.GameOwnsInput);
            // These are policy eligibility edges sampled from the actual Host journey, not
            // measured Native.Active calls, WGC generations, input epochs or pause ACKs.
            Assert.Equal(2, RisingEdges(samples.Select(x => x.OldDemand)));
            Assert.Equal(1, RisingEdges(samples.Select(x => x.NewDemand)));
        }

        private static int RisingEdges(IEnumerable<bool> samples)
        {
            int count = 0;
            bool previous = false;
            foreach (bool value in samples)
            {
                if (value && !previous) ++count;
                previous = value;
            }
            return count;
        }

        [Theory]
        [InlineData("web_navigation", 0)]
        [InlineData("socket_disconnected", 0)]
        [InlineData("host_shutdown", 0)]
        [InlineData("world_source_reset", 0)]
        [InlineData("scene_replaced", 0)]
        [InlineData("socket_disconnected", 1)]
        [InlineData("socket_disconnected", 2)]
        public void PresentationHandoff_CancelledTypedWaitReleasesAndRejectsLateEcho(string reason, int phase)
        {
            using var h = new PresentationHandoffHarness();
            h.RetireBuild(Target.Materials);
            h.SettleBuild();
            if (phase != 0) h.AcceptTarget(Target.Materials);
            if (phase == 2)
            {
                h.Host.SetOpenGate(_ => false);
                DrainPumps(h.Pumps);
            }
            Assert.True(h.Host.HasPresentationHandoff);
            h.Router.CancelAllPanelNavigationIntents(reason);
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Host.GameOwnsInput);
            DrainPumps(h.Pumps);
            h.AcceptTarget(Target.Materials);
            Assert.Empty(h.Pumps);
            Assert.Null(h.Host.ActivePanelName);
            Assert.False(h.Host.HasPresentationHandoff);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void PresentationHandoff_ProductionSourceOrSceneRetirementCancelsWaitButHeartbeatsDoNot(bool resetSource)
        {
            using var h = new PresentationHandoffHarness();
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner);
            var retired = new List<string>();
            controller.PresentationContextRetired = reason =>
            {
                retired.Add(reason);
                h.Router.CancelAllPanelNavigationIntents(reason);
            };
            WorldLightingFrame Frame(long sequence, long scene) => new WorldLightingFrame
            {
                Sequence = sequence, Scene = scene, Ready = true, Mode = "光照", Light = 7,
                Parameters = new double[] { 1, 1, 1, 1, 0, 0, 0, 0 }
            };
            controller.Adopt(Frame(1, 41)); // First source/scene observation is not retirement.
            h.RetireBuild(Target.Materials);
            h.SettleBuild();
            controller.Adopt(Frame(2, 41));
            Assert.Empty(retired);
            Assert.True(h.Host.HasPresentationHandoff);
            if (resetSource) controller.ResetSource();
            else controller.Adopt(Frame(3, 42));
            Assert.Equal(resetSource ? "world_source_reset" : "world_scene_changed", Assert.Single(retired));
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Host.GameOwnsInput);
            h.AcceptTarget(Target.Materials);
            Assert.Empty(h.Pumps);
            if (resetSource) controller.ResetSource();
            else controller.Adopt(Frame(4, 42));
            Assert.Single(retired);
        }

        [Theory]
        [InlineData((int)Target.Skills, false)]
        [InlineData((int)Target.Materials, false)]
        [InlineData((int)Target.Intelligence, false)]
        [InlineData((int)Target.Skills, true)]
        [InlineData((int)Target.Materials, true)]
        [InlineData((int)Target.Intelligence, true)]
        public void PresentationHandoff_SourceRetirementRevokesQueuedTargetAndPreservesNewEpoch(
            int targetValue, bool resetSource)
        {
            Target target = (Target)targetValue;
            using var h = new PresentationHandoffHarness();
            using var owner = new Form();
            using var controller = WorldCompositorTests.RenderController(owner);
            controller.PresentationContextRetired = h.Router.CancelAllPanelNavigationIntents;
            WorldLightingFrame Frame(long sequence, long scene) => new WorldLightingFrame
            {
                Sequence = sequence, Scene = scene, Ready = true, Mode = "光照", Light = 7,
                Parameters = new double[] { 1, 1, 1, 1, 0, 0, 0, 0 }
            };
            controller.Adopt(Frame(1, 41));
            h.RetireBuild(target);
            h.SettleBuild();
            h.AcceptTarget(target);
            int retiredEpoch = (int)ReadPrivate(h.Router, "_panelNavigationLifecycleEpoch");
            Assert.Single(h.Pumps);
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Router.HasPendingPresentationHandoff); // The typed wait is already consumed.

            if (resetSource) controller.ResetSource();
            else controller.Adopt(Frame(2, 42));
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Host.GameOwnsInput);
            DrainPumps(h.Pumps); // The already scheduled old pump must not resurrect the target.
            Assert.Null(h.Host.ActivePanelName);

            h.Commands.Clear();
            h.Router.Dispatch("MATERIALS");
            h.AcceptTarget(Target.Materials);
            Assert.True(h.Host.HasPresentationHandoff);
            // A late duplicate cleanup carries the old existing epoch and cannot steal the new
            // request's input stamp or cancel its source. No second epoch authority is introduced.
            h.Host.RetireNavigationOpens(retiredEpoch);
            Assert.True(h.Host.HasPresentationHandoff);
            DrainPumps(h.Pumps);
            Assert.Equal("crafting", h.Host.ActivePanelName);
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
        }

        [Fact]
        public void PresentationHandoff_CancelAllPreservesTrackedOpenExactReplaceAndCloseCommit()
        {
            using var h = new PresentationHandoffHarness();
            Assert.True(h.Host.TryOpenTrackedPanel("crafting", "{}", "tracked.source", () => true, null));
            h.Router.CancelAllPanelNavigationIntents("socket_disconnected");
            Assert.True(h.Host.HasPresentationHandoff);
            DrainPumps(h.Pumps);
            Assert.Equal("tracked.source", h.Host.ActivePanelInstanceId);

            int replaceCommits = 0, replaceAborts = 0, closeCommits = 0;
            var plan = new PreparedPanelReplace("npcshop", "exact.target", "{}",
                () => replaceCommits++, () => replaceAborts++);
            Assert.True(h.Host.TryReplacePanelExact("crafting", "tracked.source", plan, () => true, null));
            h.Router.CancelAllPanelNavigationIntents("world_scene_changed");
            Assert.True(h.Host.HasPresentationHandoff);
            DrainPumps(h.Pumps);
            Assert.Equal(1, replaceCommits);
            Assert.Equal(0, replaceAborts);
            Assert.Equal("exact.target", h.Host.ActivePanelInstanceId);

            bool? closed = null;
            Assert.True(h.Host.TryClosePanelExact("npcshop", "exact.target", false,
                () => true, () => closeCommits++, value => closed = value));
            h.Router.CancelAllPanelNavigationIntents("world_source_reset");
            DrainPumps(h.Pumps);
            Assert.True(closed);
            Assert.Equal(1, closeCommits);
            Assert.Null(h.Host.ActivePanelName);
            Assert.True(h.Host.GameOwnsInput);
        }

        [Theory]
        [InlineData((int)Target.Materials)]
        [InlineData((int)Target.Intelligence)]
        public void PresentationHandoff_ChildReturnKeepsSuppressionUntilFreshBuildIsQueued(int targetValue)
        {
            Target target = (Target)targetValue;
            using var h = new PresentationHandoffHarness();
            h.RetireBuild(target);
            h.SettleBuild();
            h.AcceptTarget(target);
            DrainPumps(h.Pumps);
            string panel = h.Host.ActivePanelName;
            string instance = h.Host.ActivePanelInstanceId;
            Assert.True(h.Router.TryArmPreparationChildCharacterBuildNavigation(panel, instance));
            CloseHostCurrent(h.Host, h.Pumps);
            Assert.True(h.Host.IsIdleForTrackedOpen);
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
            Assert.True(h.Router.TryCompletePreparationChildCharacterBuildNavigation(panel, instance));
            Assert.True(h.Host.HasPresentationHandoff);
            string request = h.Commands.Single(x => x.Value<string>("action") == "openInventoryWorkbench")
                .Value<string>("openRequestId");
            h.Router.RequestOpenPanel("workbench", "nativehud_equipment", null, null, null, null, null,
                "{\"profile\":\"battlebox\",\"view\":\"build\"}", request);
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.Null(h.Host.ActivePanelName);
            Assert.Single(h.Pumps);
            DrainPumps(h.Pumps);
            Assert.Equal("workbench", h.Host.ActivePanelName);
            Assert.NotEqual(h.BuildInstance, h.Host.ActivePanelInstanceId);
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
        }

        [Fact]
        public void PresentationHandoff_TargetTimeoutTransfersToBoundedRollbackThenReleases()
        {
            using var h = new PresentationHandoffHarness();
            h.RetireBuild(Target.Materials);
            h.SettleBuild();
            object wait = ReadPrivate(h.Router, "_materialOpen");
            InvokePrivate(h.Router, "OnMaterialOpenTimeout", ReadPrivate(wait, "Generation"),
                ReadPrivate(wait, "LifecycleEpoch"));
            Assert.Null(h.Router.PendingMaterialOpenRequestId);
            Assert.Single(h.Commands.Where(x => x.Value<string>("action") == "openInventoryWorkbench"));
            Assert.True(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
            Assert.True(h.Router.CancelPendingNativeEquipmentBuildOpenIntent("rollback_rejected"));
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Host.GameOwnsInput);
            // A late target echo cannot resurrect the failed forward or consume a new owner.
            h.AcceptTarget(Target.Materials);
            Assert.Empty(h.Pumps);
            Assert.Null(h.Host.ActivePanelName);
        }

        [Fact]
        public void PresentationHandoff_SettleTimeoutRetiresPresentationButKeepsBusinessInputBarrier()
        {
            using var h = new PresentationHandoffHarness();
            h.RetireBuild(Target.Skills);
            object intent = ReadPrivate(h.Router, "_characterBuildPreparationNavigation");
            InvokePrivate(h.Router, "OnCharacterBuildPreparationNavigationTimeout",
                ReadPrivate(intent, "Generation"), ReadPrivate(intent, "LifecycleEpoch"),
                h.BuildInstance, Target.Skills);
            Assert.Equal("rollback_after_settle", h.Router.PendingCharacterBuildPreparationPhase);
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.True(h.Task.RequiresDetachRecovery);
            Assert.False(h.Host.GameOwnsInput);
            h.Router.CancelAllPanelNavigationIntents("socket_disconnected");
            Assert.False(h.Host.HasPresentationHandoff);
            Assert.False(h.Host.GameOwnsInput);
            h.SettleBuild();
            Assert.True(h.Host.GameOwnsInput);
            Assert.Empty(h.Pumps);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void PresentationHandoff_PumpDispatchFailureRetiresQueuedOwner(bool skipFirstCallback)
        {
            var pumps = new Queue<Action>();
            using var host = new PanelHostController(pumps.Enqueue, action => action());
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            Assert.True(host.HasPresentationHandoff);
            Assert.False(host.GameOwnsInput);
            InvokePrivate(host, "FailPendingPumpDispatch", skipFirstCallback);
            Assert.False(host.HasPresentationHandoff);
            Assert.True(host.GameOwnsInput);
            DrainPumps(pumps); // The old scheduled pump cannot revive an abandoned request.
            Assert.Null(host.ActivePanelName);
        }

        [Fact]
        public void PresentationHandoff_ActualRejectedDispatchReturnsIdle()
        {
            using var host = new PanelHostController(
                _ => throw new InvalidOperationException("dispatcher_unavailable"), action => action());
            Assert.False(host.TryOpenPanel("help", "{}", null, null));
            Assert.False(host.HasPresentationHandoff);
            Assert.True(host.GameOwnsInput);
        }

        [Fact]
        public void PresentationHandoff_AdmissionAndCancellationPublishBothEdgesOutsideQueueLock()
        {
            var pumps = new Queue<Action>();
            using var host = new PanelHostController(pumps.Enqueue, action => action());
            var demand = new List<bool>();
            object queueLock = ReadPrivate(host, "_queueLock");
            host.FocusAdmissionChanged = () =>
            {
                Assert.False(System.Threading.Monitor.IsEntered(queueLock));
                demand.Add(!host.IsPanelOpen && !host.HasPresentationHandoff);
            };
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            Assert.Equal(new[] { false }, demand);
            // No pump/render tick runs between the two transitions.
            InvokePrivate(host, "FailPendingPumpDispatch", true);
            Assert.Equal(new[] { false, true }, demand);
            Assert.True(host.GameOwnsInput);
        }

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(2)]
        public void PresentationHandoff_DiscardedDeferredOpenDoesNotLeaveGhostOwner(int retirement)
        {
            using var host = new PanelHostController(action => action(), action => action());
            host.SetOpenGate(_ => false);
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            Assert.True(host.HasPresentationHandoff);
            if (retirement == 0) host.FailUnavailableOpenRequests();
            else if (retirement == 1) Assert.True(host.DiscardDeferredBarrierOpen());
            else host.ClearReturnStack();
            Assert.False(host.HasPresentationHandoff);
            Assert.True(host.GameOwnsInput);
        }

        [Fact]
        public void PresentationHandoff_DeferredRetirementCannotClearNewerQueuedInputOwner()
        {
            var pumps = new Queue<Action>();
            bool queuePump = false;
            using var host = new PanelHostController(
                action => { if (queuePump) pumps.Enqueue(action); else action(); }, action => action());
            host.SetOpenGate(_ => false);
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            queuePump = true;
            Assert.True(host.TryOpenPanel("settings", "{}", null, null));
            host.ClearReturnStack();
            Assert.True(host.HasPresentationHandoff);
            Assert.False(host.GameOwnsInput);
            host.SetOpenGate(_ => true);
            DrainPumps(pumps);
            Assert.Equal("settings", host.ActivePanelName);
            Assert.False(host.HasPresentationHandoff);
        }

        [Fact]
        public void PresentationHandoff_VisualRetireConsumesDeferredOwner()
        {
            using var host = new PanelHostController(action => action(), action => action());
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            string instance = host.ActivePanelInstanceId;
            host.SetOpenGate(_ => false);
            Assert.True(host.TryOpenPanel("settings", "{}", null, null));
            Assert.True(host.HasPresentationHandoff);
            Assert.True(host.TryRetirePanelVisualExact("help", instance, _ => { }));
            Assert.Null(host.ActivePanelName);
            Assert.False(host.HasPresentationHandoff);
            Assert.True(host.GameOwnsInput);
        }

        [Fact]
        public void PresentationHandoff_CircuitBreakerRetiresDroppedQueuedOwners()
        {
            var pumps = new Queue<Action>();
            using var host = new PanelHostController(pumps.Enqueue, action => action());
            Assert.True(host.TryOpenPanel("help", "{}", null, null));
            Assert.True(host.TryOpenPanel("settings", "{}", null, null));
            typeof(PanelHostController).GetField("_consecutiveFailures", BindingFlags.Instance | BindingFlags.NonPublic)
                .SetValue(host, 4);
            InvokePrivate(host, "ResetToClosedState");
            Assert.False(host.HasPresentationHandoff);
            Assert.True(host.GameOwnsInput);
            DrainPumps(pumps);
            Assert.Null(host.ActivePanelName);
        }

        private static object ReadPrivate(object owner, string name) => owner.GetType()
            .GetField(name, BindingFlags.Instance | BindingFlags.NonPublic).GetValue(owner);

        private static void InvokePrivate(object owner, string name, params object[] args) => owner.GetType()
            .GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(owner, args);
    }
}
