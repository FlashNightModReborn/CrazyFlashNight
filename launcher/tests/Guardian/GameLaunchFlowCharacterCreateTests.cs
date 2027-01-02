using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class GameLaunchFlowCharacterCreateTests
    {
        private const string OpenRequestId = "open-request-character-create-tests";

        private static bool OpenCharacterCreate(
            GameLaunchFlow flow,
            string mode,
            string slotKey,
            out string attemptId,
            out string openedSlotKey,
            out string error)
        {
            string token=null;
            if (mode=="rebuild")
            {
                var archive=GetPrivateField<SaveResolutionContext>(flow,"_saveCtx")?.Archive;
                try { token=archive?.PreviewJsonSlot(slotKey).Token; }
                catch (Exception) { token="unavailable-slot"; }
            }
            return flow.OpenCharacterCreate(
                mode,
                slotKey,
                OpenRequestId,
                out attemptId,
                out openedSlotKey,
                out error, saveToken:token);
        }

        private static bool SubmitCharacterCreate(
            GameLaunchFlow flow,
            string attemptId,
            string slotKey,
            string displayName,
            JObject draft,
            out string error)
        {
            return flow.SubmitCharacterCreate(
                OpenRequestId,
                attemptId,
                slotKey,
                true,
                displayName,
                draft,
                out error);
        }

        private static bool SubmitCharacterCreateFollowingCharacterName(
            GameLaunchFlow flow,
            string attemptId,
            string slotKey,
            JObject draft,
            out string error)
        {
            return flow.SubmitCharacterCreate(
                OpenRequestId,
                attemptId,
                slotKey,
                false,
                null,
                draft,
                out error);
        }

        [Fact]
        public void StartingFreshCannotReplaceAnOccupiedSlotOrTouchItsLegacySource()
        {
            using var harness = new Harness();
            const string slot = "slot_fresh";
            harness.SeedRole(slot, "旧角色", 8);
            string solPath = harness.CreateSolFile(slot);
            harness.PreparePrewarmAttempt("attempt-fresh");

            harness.Flow.StartFreshGame(slot, false, true);
            Assert.Equal("旧角色", (string)harness.Store.Read(slot).BusinessData()["0"][0]);
            Assert.Null(GetPrivateField<string>(harness.Flow,"_pendingSlot"));
            Assert.True(File.Exists(Path.Combine(
                harness.Archive.SavesDir, slot + ".json")));
            Assert.True(File.Exists(solPath));
        }
        [Fact]
        public async System.Threading.Tasks.Task RecoveryAwareCreateWaitsForAdmissionAndKeepsSynchronousLaunchContract()
        {
            using var harness=new Harness();harness.EnableSettingsRecovery();
            harness.PreparePrewarmAttempt("attempt-recovery-create");
            var result=await harness.Flow.OpenCharacterCreateWithRecoveryAsync("new",null,OpenRequestId);
            Assert.True(result.ok,result.error);Assert.Equal("attempt-recovery-create",result.attempt);
            Assert.True(SaveSlotKey.IsValid(result.slot));Assert.Equal("starting",harness.LastStatePhase());
            var admission=GetPrivateField<SettingsRecoveryAdmission>(harness.Flow,"_settingsAdmission");
            Assert.Equal(result.slot,admission.Context.Slot);Assert.True(admission.Allowed);
        }
        [Fact]
        public void RefusedPickerChoiceReleasesOnlyThatChoiceAndNeverStartsAPlayer()
        {
            using var harness = new Harness();
            const string slot = "cf7_agent_changed";
            var path = Path.Combine(harness.Archive.SavesDir, slot + ".json");
            File.WriteAllText(path, "{");
            var refused = new List<string>();
            harness.Flow.StartGameFromBootstrap(slot, false, true, refused.Add);
            Assert.Equal("save_recovery_required", Assert.Single(refused));
            Assert.Equal("Idle", harness.Flow.CurrentState);
            Assert.True(harness.Flow.AvailableForOfflineEdit);
            Assert.Null(GetPrivateField<string>(harness.Flow,"_pendingSlot"));
            Assert.Equal("{", File.ReadAllText(path));
            harness.Flow.StartGameFromBootstrap("cf7_agent_absent", false, true, refused.Add);
            Assert.Equal(2, refused.Count);
            Assert.Empty(harness.As2);
            Assert.Empty(harness.LastPlayed);
        }

        [Fact]
        public void RefusedPickerChoiceDetailedSuppliesStructuredDetailCodeAndActions()
        {
            using var harness = new Harness();
            const string slot = "cf7_agent_detailed_bad";
            var path = Path.Combine(harness.Archive.SavesDir, slot + ".json");
            File.WriteAllText(path, "{");
            string reason = null;
            JObject detail = null;
            harness.Flow.StartGameFromBootstrapDetailed(slot, false, true, (r, d) => { reason = r; detail = d; });
            Assert.Equal("save_recovery_required", reason);
            Assert.NotNull(detail);
            Assert.Equal("invalid_json", (string)detail["detailCode"]);
            Assert.Equal("import_format", (string)detail["errorCategory"]);
            Assert.Contains("export_diagnostic", ((JArray)detail["actions"]).Select(t => (string)t));
            Assert.Equal("Idle", harness.Flow.CurrentState);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public async System.Threading.Tasks.Task RecoveryCreateResetCancelsDroppedUiCallbackWithoutLaunchingLater(bool prewarm)
        {
            using var harness=new Harness();harness.EnableSettingsRecovery();
            if (prewarm) harness.PreparePrewarmAttempt("attempt-cancelled-recovery");
            Action queued=null;var dispatched=new System.Threading.Tasks.TaskCompletionSource<bool>(System.Threading.Tasks.TaskCreationOptions.RunContinuationsAsynchronously);
            harness.Flow.SettingsRecoveryUiDispatchForTests=action=> { queued=action;dispatched.TrySetResult(true); };
            var create=harness.Flow.OpenCharacterCreateWithRecoveryAsync("new",null,OpenRequestId);
            await dispatched.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(harness.Flow.AvailableForOfflineEdit);
            if (prewarm) harness.Flow.Reset(null,"owned-recovery-cancel");
            else
            {
                Assert.Equal("Idle", harness.Flow.CurrentState);
                CF7Launcher.Guardian.Handlers.LifecycleCommandHandler.HandleCancelLaunch(harness.Flow);
                Assert.True(harness.Flow.AvailableForOfflineEdit);
            }
            var result=await create.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(result.ok);Assert.Equal("launch_cancelled",result.error);
            queued();Assert.Null(GetPrivateField<string>(harness.Flow,"_pendingSlot"));Assert.Empty(harness.As2);
        }
        [Fact]
        public async System.Threading.Tasks.Task RecoveryCreateRefusesLiveContextBeforeReadingSettings()
        {
            using var harness=new Harness();harness.EnableSettingsRecovery();
            const string slot="cf7_agent_live_settings";
            harness.SetState(GameLaunchFlow.State.Ready);
            var result=await harness.Flow.OpenCharacterCreateWithRecoveryAsync("rebuild",slot,OpenRequestId);
            Assert.False(result.ok);Assert.Equal("not_idle",result.error);
            Assert.Empty(harness.As2);
        }

        [Fact]
        public async System.Threading.Tasks.Task FutureSettingsCannotRebuildOrLaunchLaterAfterRejection()
        {
            using var harness=new Harness();harness.EnableSettingsRecovery();
            const string slot="cf7_agent_rebuild_unknown";
            var image=TestSaveData.BuildSnapshot("original",8);
            image["ext"]=new JObject { ["settingsReceipt"]=new JObject { ["schema"]=99 } };
            string token = SettingsRecoveryGateTests.SeedPriorVersion(harness.Store, slot, image);
            string file = Path.Combine(harness.Archive.SavesDir, slot + ".json");
            var original = File.ReadAllBytes(file);
            harness.PreparePrewarmAttempt("attempt-blocked-create");
            var result=await harness.Flow.OpenCharacterCreateWithRecoveryAsync("rebuild",slot,OpenRequestId,
                token);
            Assert.False(result.ok);
            Assert.Null(GetPrivateField<string>(harness.Flow,"_pendingSlot"));Assert.Empty(harness.As2);
            Assert.Equal(original, File.ReadAllBytes(file));
        }

        [Fact]
        public void CreateFlow_LateDurableConvergesOnce_AndScenePacketIsFinalGate()
        {
            using var harness = new Harness();
            const string attempt = "attempt-create";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            Assert.Equal(attempt, openedAttempt);
            Assert.True(SaveSlotKey.IsValid(slotKey));
            Assert.Equal("starting", harness.LastStatePhase());
            JObject starting = harness.Web.Last(x => x.Value<string>("phase") == "starting");
            Assert.Equal(OpenRequestId, starting.Value<string>("openRequestId"));

            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));

            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            Assert.Equal(attempt, snapshotRequest.Value<string>("attemptId"));
            Assert.Equal(slotKey, snapshotRequest.Value<string>("slotKey"));
            string snapshotCallId = snapshotRequest.Value<string>("callId");
            Assert.False(string.IsNullOrEmpty(snapshotCallId));
            Assert.Null(snapshotRequest["payload"]);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            harness.Send(BuildSnapshotResponse(
                attempt, slotKey, "wrong-snapshot-call-id"));
            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("cmd") == "character_create_snapshot");
            harness.Send(BuildSnapshotResponse(attempt, slotKey, snapshotCallId));
            JObject snapshot = Assert.Single(
                harness.Web.Where(x => x.Value<string>("cmd")
                    == "character_create_snapshot"));
            Assert.Equal(OpenRequestId, snapshot.Value<string>("openRequestId"));
            Assert.IsType<JObject>(snapshot["appearanceCatalog"]["faces"]["male"]);
            Assert.IsType<JObject>(snapshot["appearanceCatalog"]["faces"]["female"]);
            Assert.Null(snapshot["payload"]);

            JObject draft = BuildDraft();
            Assert.True(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, " 一周目 ", draft, out error), error);
            Assert.Empty(harness.LastPlayed);
            Assert.False(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "一周目", draft, out error));
            Assert.Equal("submit_already_pending", error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));
            string createCallId = createRequest.Value<string>("callId");
            Assert.False(string.IsNullOrEmpty(createCallId));
            Assert.NotEqual(snapshotCallId, createCallId);
            Assert.False(harness.Flow.CharacterCreateEntryPending);

            InvokePrivate(
                harness.Flow,
                "OnCharacterCreateDefinitiveTimeout",
                attempt,
                slotKey,createCallId);
            Assert.Equal("unknown", harness.LastStatePhase());
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_characterCreateDefinitiveTimer"));
            Assert.Equal(createCallId, GetPrivateField<string>(
                harness.Flow, "_characterCreateCallId"));
            InvokePrivate(
                harness.Flow,
                "OnCharacterCreateDefinitiveTimeout",
                attempt,
                slotKey,createCallId);
            Assert.Equal(2,harness.As2.Count(x => (string)x["action"]=="characterCreateStatus"
                && (string)x["callId"]==createCallId && x["draft"]==null));
            Assert.Single(harness.Web.Where(x =>
                x.Value<string>("phase") == "unknown"
                && x.Value<string>("error") == "definitive_response_timeout"));

            harness.Send(BuildCreateResponse(
                attempt, slotKey, createCallId, "durable", true, false));
            Assert.Empty(harness.LastPlayed);
            harness.Send(BuildCreateResponse(
                attempt, slotKey, "wrong-call-id", "durable", true, true));
            Assert.Empty(harness.LastPlayed);
            harness.Send(BuildCreateResponse(
                "attempt-stale", slotKey, createCallId, "durable", true, true));
            Assert.Empty(harness.LastPlayed);
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            // A successful panel response without a Host commit can never start the tutorial.
            var forged=BuildCreateResponse(attempt,slotKey,createCallId,"durable",true,true);
            forged["saveId"]=new string('a',32);forged["commitId"]="unpublished";forged["rev"]=1;
            harness.Send(forged);
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            Assert.Equal("not_committed", harness.Publish(slotKey, "wrong-operation"));
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            Assert.Equal("confirmed", harness.Publish(slotKey, createCallId));
            // No VM round trip for publication. A tutorial autosave and a
            // late or duplicate VM message must not swallow the scene gate.
            Assert.Equal("confirmed", harness.Publish(slotKey, "tutorial", 1));
            Assert.Equal(2, harness.Store.Read(slotKey).Rev);
            harness.Send(BuildCreateResponse(
                attempt, slotKey, createCallId, "durable", true, true));
            Assert.Single(harness.Web.Where(row => (string)row["phase"] == "durable"));
            Assert.Empty(harness.LastPlayed);
            Assert.Equal("durable", harness.LastStatePhase());
            Assert.True(harness.Flow.CharacterCreateEntryPending);
            Assert.Equal("一周目", harness.Archive.SlotCatalog.ReadAll()[slotKey]);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:1|ga:attempt-stale"));
            Assert.False(harness.Flow.RevealPerformed);
            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:1|ga:" + attempt + "|s:0"));
            Assert.False(harness.Flow.RevealPerformed);
            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:0|s:1|ga:" + attempt));
            Assert.True(harness.Flow.RevealPerformed);
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            Assert.Equal("scene_ready", harness.LastStatePhase());
            Assert.Equal(new string[] { slotKey }, harness.LastPlayed);
        }

        [Fact]
        public void CreateFlow_DefaultDisplayName_RemainsCharacterNameFollower()
        {
            using var harness = new Harness();
            const string attempt = "attempt-display-follow";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt,
                slotKey,
                snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreateFollowingCharacterName(
                harness.Flow,
                attempt,
                slotKey,
                BuildDraft(),
                out error), error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));

            Assert.Equal("confirmed", harness.Publish(slotKey, createRequest.Value<string>("callId")));
            Assert.Empty(harness.LastPlayed);

            Assert.False(harness.Archive.SlotCatalog.ReadAll().ContainsKey(slotKey));
            JObject durableState = harness.Web.Last(x => x.Value<string>("phase")
                == "durable");
            Assert.False(durableState.Value<bool>("displayNameCustomized"));
            Assert.True(durableState.Value<bool>("metadataSaved"));
            Assert.Empty(harness.LastPlayed);
            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
            Assert.Equal(new string[] { slotKey }, harness.LastPlayed);
        }

        [Fact]
        public void Rebuild_DefaultDisplayName_RemovesPriorOverrideOnlyAfterDurable()
        {
            using var harness = new Harness();
            const string attempt = "attempt-rebuild-display-follow";
            const string slot = "slot_rebuild_display_follow";
            harness.SeedRole(slot, "旧角色", 8);
            string normalized;
            string error;
            Assert.True(harness.Archive.SlotCatalog.TrySetDisplayName(
                slot,
                "旧自定义名",
                out normalized,
                out error), error);
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string openedSlot;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "rebuild", slot, out openedAttempt, out openedSlot, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt,
                slot,
                snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreateFollowingCharacterName(
                harness.Flow,
                attempt,
                slot,
                BuildDraft(),
                out error), error);
            Assert.Equal("旧自定义名", harness.Archive.SlotCatalog.ReadAll()[slot]);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));

            string priorId=harness.Store.Read(slot).SaveId;
            Assert.Equal("旧角色",(string)harness.Store.Read(slot).BusinessData()["0"][0]);
            Assert.Equal("confirmed", harness.Publish(slot, createRequest.Value<string>("callId")));

            Assert.False(harness.Archive.SlotCatalog.ReadAll().ContainsKey(slot));
            var current=harness.Store.Read(slot);
            Assert.NotEqual(priorId,current.SaveId);
            Assert.Equal(1,current.Rev);
            Assert.Contains(harness.Archive.ListJsonHistory(current),old=>old.SaveId==priorId
                && (string)old.BusinessData()["0"][0]=="旧角色");
            Assert.Empty(harness.LastPlayed);
        }

        [Theory]
        [InlineData("extra_field")]
        [InlineData("missing_field")]
        [InlineData("short_empty")]
        [InlineData("short_control")]
        [InlineData("short_oversized")]
        [InlineData("html_control")]
        [InlineData("html_oversized")]
        [InlineData("row_not_object")]
        public void Snapshot_MalformedRichAppearanceRow_IsRejected(
            string malformedCase)
        {
            using var harness = new Harness();
            const string attempt = "attempt-malformed-appearance";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            JObject response = BuildSnapshotResponse(
                attempt,
                slotKey,
                snapshotRequest.Value<string>("callId"));
            JArray rows = (JArray)response["appearanceCatalog"]["upper"]["male"];
            JObject row = rows[0] as JObject;
            switch (malformedCase)
            {
                case "extra_field":
                    row["unexpected"] = true;
                    break;
                case "missing_field":
                    row.Remove("iconName");
                    break;
                case "short_empty":
                    row["name"] = "";
                    break;
                case "short_control":
                    row["itemType"] = "服装\n注入";
                    break;
                case "short_oversized":
                    row["identifier"] = new string('x', 161);
                    break;
                case "html_control":
                    row["descHTML"] = "说明\u0001注入";
                    break;
                case "html_oversized":
                    row["introHTML"] = new string('x', 131073);
                    break;
                case "row_not_object":
                    rows[0] = "not-an-object";
                    break;
                default:
                    throw new InvalidOperationException(malformedCase);
            }

            harness.Send(response);

            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("cmd") == "character_create_snapshot");
            JObject rejected = harness.Web.Last(x => x.Value<string>("cmd")
                == "character_create_state");
            Assert.Equal("rejected", rejected.Value<string>("phase"));
            Assert.Equal("snapshot_projection_invalid", rejected.Value<string>("error"));
            Assert.Equal(OpenRequestId, rejected.Value<string>("openRequestId"));
            Assert.False(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "畸形目录", BuildDraft(), out error));
            Assert.Equal("snapshot_not_ready", error);
        }

        [Theory]
        [InlineData("upper", "male")]
        [InlineData("upper", "female")]
        [InlineData("lower", "male")]
        [InlineData("lower", "female")]
        [InlineData("footwear", "male")]
        [InlineData("footwear", "female")]
        public void Snapshot_AllRichAppearanceCatalogsAndGenders_AreHostValidated(
            string catalog,
            string gender)
        {
            using var harness = new Harness();
            const string attempt = "attempt-rich-catalog-matrix";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject request = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            JObject response = BuildSnapshotResponse(
                attempt,
                slotKey,
                request.Value<string>("callId"));
            ((JObject)response["appearanceCatalog"][catalog][gender][0])
                ["unexpected"] = true;

            harness.Send(response);

            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("cmd") == "character_create_snapshot");
            JObject rejected = harness.Web.Last(x => x.Value<string>("cmd")
                == "character_create_state");
            Assert.Equal("snapshot_projection_invalid", rejected.Value<string>("error"));
            Assert.Equal(OpenRequestId, rejected.Value<string>("openRequestId"));
        }

        [Fact]
        public async System.Threading.Tasks.Task Rebuild_InspectsReviewedRoleThenOpensAnEmptyDraft()
        {
            using var h=new Harness(); h.EnableSettingsRecovery();
            const string slot="cf7_agent_rebuild_known";
            h.SeedRole(slot,"旧角色",9);
            var old=h.Store.Read(slot);
            h.PreparePrewarmAttempt("attempt-rebuild-reviewed");
            var result=await h.Flow.OpenCharacterCreateWithRecoveryAsync("rebuild",slot,OpenRequestId,old.Digest);
            Assert.True(result.ok,result.error);
            var admission=GetPrivateField<SettingsRecoveryAdmission>(h.Flow,"_settingsAdmission");
            Assert.True(admission.Allowed);
            Assert.Equal(slot,admission.Context.Slot);
            Assert.Equal("empty",(string)h.Flow.BuildAgentSaveStatus()["decision"]);
            Assert.Equal(old,h.Store.Read(slot));
        }

        [Fact]
        public void Rebuild_AdmissionDoesNotReplaceTheCharacterWhenDraftIsCancelled()
        {
            using var h=new Harness();
            const string slot="slot_rebuild_old";
            h.SeedRole(slot,"旧角色",9);
            var old=h.Store.Read(slot);
            h.PreparePrewarmAttempt("attempt-cancel");
            Assert.True(OpenCharacterCreate(h.Flow,"rebuild",slot,out _,out _,out var error),error);
            Assert.Equal(old,h.Store.Read(slot));
            h.Flow.Reset(null,"cancel_draft");
            Assert.Equal(old,h.Store.Read(slot));
            Assert.Empty(h.Archive.ListJsonHistory(old));
        }
        [Fact]
        public void Rebuild_MalformedRoleFileFailsBeforeLaunchOrMutation()
        {
            using var harness = new Harness();
            const string slot = "slot_corrupt";
            string shadowPath = Path.Combine(
                harness.Archive.SavesDir, slot + ".json");
            File.WriteAllText(shadowPath, "{malformed");
            harness.PreparePrewarmAttempt("attempt-corrupt");

            string attemptId;
            string openedSlot;
            string error;
            Assert.False(OpenCharacterCreate(harness.Flow,
                "rebuild", slot, out attemptId, out openedSlot, out error));
            Assert.Equal("rebuild_snapshot_unverifiable", error);
            Assert.Null(attemptId);
            Assert.True(File.Exists(shadowPath));
            Assert.Equal("{malformed", File.ReadAllText(shadowPath));
            Assert.Empty(harness.As2);
            Assert.Empty(harness.Web);
        }

        [Fact]
        public void Rebuild_RemovedSlotIsNotImplicitlyResurrected()
        {
            using var h=new Harness();
            const string slot="slot_rebuild_deleted";
            h.SeedRole(slot,"旧角色",9);
            h.Archive.DeleteJsonSlot(h.Store.Read(slot));
            h.PreparePrewarmAttempt("attempt-deleted");
            Assert.False(OpenCharacterCreate(h.Flow,"rebuild",slot,out _,out _,out _));
            Assert.Empty(h.As2);
            Assert.True(h.Store.Read(slot, includeDeleted:true).Deleted);
            Assert.Throws<InvalidDataException>(() => h.Store.Read(slot));
        }

        [Fact]
        public async System.Threading.Tasks.Task Rebuild_ExplicitlyReviewedDeletionOnlyOpensANewDraft()
        {
            using var h=new Harness(); h.EnableSettingsRecovery();
            const string slot="cf7_agent_rebuild_deleted";
            h.SeedRole(slot,"旧角色",9);
            h.Archive.DeleteJsonSlot(h.Store.Read(slot));
            var deleted=h.Store.Read(slot,includeDeleted:true);
            h.PreparePrewarmAttempt("attempt-deleted-reviewed");
            var result=await h.Flow.OpenCharacterCreateWithRecoveryAsync("rebuild",slot,OpenRequestId,deleted.Digest);
            Assert.True(result.ok,result.error);
            Assert.Equal("empty",(string)h.Flow.BuildAgentSaveStatus()["decision"]);
            Assert.Equal(deleted,h.Store.Read(slot,includeDeleted:true));
            Assert.Throws<InvalidDataException>(() => h.Store.Read(slot));
        }

        [Fact]
        public void Rebuild_StaleListTokenPreservesTheNewerCharacter()
        {
            using var h=new Harness();
            const string slot="cf7_agent_rebuild_newer";
            h.SeedRole(slot,"旧角色",9);
            var shown=h.Archive.PreviewJsonSlot(slot);
            var next=TestSaveData.BuildSnapshot("新进度",10).ToString(Formatting.None);
            var request=new JsonSaveRequest(slot,shown.Current.SaveId,shown.Current.Rev,"qa.next","manual","qa",1,"",next);
            Assert.Equal("confirmed",h.Store.Commit(request,()=>true).Status);
            h.PreparePrewarmAttempt("attempt-rebuild-newer");
            Assert.False(h.Flow.OpenCharacterCreate("rebuild",slot,OpenRequestId,out _,out _,out _,saveToken:shown.Token));
            Assert.Equal("新进度",(string)h.Store.Read(slot).BusinessData()["0"][0]);
            Assert.Empty(h.As2);
        }

        [Fact]
        public void CreateFlow_LateDenialReleasesOnlyAnUnpublishedDraft()
        {
            using var h=new Harness();
            const string attempt="attempt-denied";
            h.PreparePrewarmAttempt(attempt);
            Assert.True(OpenCharacterCreate(h.Flow,"new",null,out _,out string slot,out string error),error);
            h.SetState(GameLaunchFlow.State.WaitingGameReady);
            h.SendBootstrap("bootstrap_ready",attempt);
            h.SendBootstrap("bootstrap_reveal_ready",attempt);
            var read=h.As2.Single(x=>(string)x["action"]=="characterCreationSnapshot");
            h.Send(BuildSnapshotResponse(attempt,slot,(string)read["callId"]));
            var draft=BuildDraft();
            Assert.True(SubmitCharacterCreate(h.Flow,attempt,slot,"新角色",draft,out error),error);
            var id=(string)h.As2.Last()["callId"];
            h.Archive.BindJsonSlot(slot,1);
            InvokePrivate(h.Flow,"OnCharacterCreateDefinitiveTimeout",attempt,slot,id);
            Assert.Equal("unknown",h.LastStatePhase());
            var denied=BuildCreateResponse(attempt,slot,id,"rejected",false,false);
            denied["retryable"]=true; denied["error"]="save_failed";
            h.Send(denied);
            Assert.Equal("rejected",h.LastStatePhase());
            Assert.True((bool)h.Web.Last()["unpublished"]);
            Assert.Equal(id,(string)h.Web.Last()["submissionId"]);
            Assert.Null(GetPrivateField<Timer>(h.Flow,"_characterCreateDefinitiveTimer"));
            Assert.True(SubmitCharacterCreate(h.Flow,attempt,slot,"新角色",draft,out error),error);
            var retry=(string)h.As2.Last()["callId"];
            Assert.NotEqual(id,retry);
            h.Send(denied);
            InvokePrivate(h.Flow,"OnCharacterCreateDefinitiveTimeout",attempt,slot,id);
            Assert.Equal("submitting",h.LastStatePhase());
            Assert.Equal(retry,GetPrivateField<string>(h.Flow,"_characterCreateCallId"));
        }

        [Fact]
        public void Rebuild_MissingSafeSlotCannotBypassHostKeyAllocation()
        {
            using var harness = new Harness();
            harness.PreparePrewarmAttempt("attempt-missing-rebuild");

            string attemptId;
            string openedSlot;
            string error;
            Assert.False(OpenCharacterCreate(harness.Flow,
                "rebuild",
                "caller_chosen_slot",
                out attemptId,
                out openedSlot,
                out error));
            Assert.Equal("slot_not_found", error);
            Assert.Null(attemptId);
            Assert.Empty(harness.As2);
            Assert.Empty(harness.Web);
        }

        [Fact]
        public void TitleBeforeReady_DraftEditingHasNoSceneDeadline()
        {
            using var harness = new Harness();
            const string attempt = "attempt-long-draft";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));

            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            InvokePrivate(
                harness.Flow,
                "OnFrontdoorSceneWatchdogFired",
                attempt);

            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
        }

        [Fact]
        public void DurableBeforeReady_ArmsSceneDeadlineOnlyWhenReady()
        {
            using var harness = new Harness();
            const string attempt = "attempt-durable-before-ready";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt, slotKey, snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "提前持久化", BuildDraft(), out error), error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));
            Assert.Equal("confirmed", harness.Publish(slotKey, createRequest.Value<string>("callId")));

            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            Assert.Equal("durable", harness.LastStatePhase());

            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);

            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            Assert.False(harness.Flow.RevealPerformed);
        }

        [Fact]
        public void FrontdoorTitleWatchdog_TimesOutBeforeTitleReceipt()
        {
            using var harness = new Harness();
            const string attempt = "attempt-title-timeout";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            InvokePrivate(harness.Flow, "OnFlashRevealWatchdogFired", attempt);

            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("phase") == "durable_scene_error");

            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.Empty(harness.As2);
            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
        }

        [Fact]
        public void SnapshotDeadline_RejectsOnceAndIgnoresLateExactSnapshot()
        {
            using var harness = new Harness();
            const string attempt = "attempt-snapshot-timeout";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            string callId = snapshotRequest.Value<string>("callId");
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_characterCreateSnapshotTimer"));

            InvokePrivate(
                harness.Flow,
                "OnCharacterCreateSnapshotTimeout",
                attempt,
                slotKey,
                callId);
            InvokePrivate(
                harness.Flow,
                "OnCharacterCreateSnapshotTimeout",
                attempt,
                slotKey,
                callId);

            JObject rejected = Assert.Single(harness.Web.Where(x =>
                x.Value<string>("phase") == "rejected"
                && x.Value<string>("error") == "snapshot_response_timeout"));
            Assert.Equal(OpenRequestId, rejected.Value<string>("openRequestId"));
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_characterCreateSnapshotTimer"));
            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.Empty(harness.LastPlayed);

            int webCountAtTimeout = harness.Web.Count;
            harness.Send(BuildSnapshotResponse(attempt, slotKey, callId));
            Assert.Equal(webCountAtTimeout, harness.Web.Count);
            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("cmd") == "character_create_snapshot");
        }

        [Fact]
        public void ResetInvalidatesQueuedSnapshotDeadlineCallback()
        {
            using var harness = new Harness();
            const string attempt = "attempt-reset-snapshot-deadline";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            string callId = snapshotRequest.Value<string>("callId");
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_characterCreateSnapshotTimer"));

            harness.Flow.Reset(null, "snapshot_deadline_test_reset");
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_characterCreateSnapshotTimer"));
            int webCountAtReset = harness.Web.Count;
            InvokePrivate(
                harness.Flow,
                "OnCharacterCreateSnapshotTimeout",
                attempt,
                slotKey,
                callId);
            harness.Send(BuildSnapshotResponse(attempt, slotKey, callId));

            Assert.Equal(webCountAtReset, harness.Web.Count);
            Assert.Empty(harness.LastPlayed);
            Assert.False(harness.Flow.RevealPerformed);
        }

        [Fact]
        public void FrontdoorLoad_CannotDisableMandatoryTitleWatchdog()
        {
            using var harness = new Harness();
            const string attempt = "attempt-title-required";
            const string slot = "slot_title_required";
            harness.SeedRole(slot, "标题门测试", 3);
            harness.PreparePrewarmAttempt(attempt);

            harness.Flow.StartGameFromBootstrap(slot, false, false);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);

            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow,
                "_flashRevealWatchdog"));
            Assert.Empty(harness.As2);
            InvokePrivate(harness.Flow, "OnFlashRevealWatchdogFired", attempt);
            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.Empty(harness.LastPlayed);
        }

        [Fact]
        public void TerminalError_IgnoresLateExactCreateReceipts()
        {
            using var harness = new Harness();
            const string attempt = "attempt-late-after-error";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt,
                slotKey,
                snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "迟到回执", BuildDraft(), out error), error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));
            string createCallId = createRequest.Value<string>("callId");

            InvokePrivate(harness.Flow, "TransitionToError", "forced_test_error");
            var stopped = Assert.Single(harness.Web.Where(x => (string)x["phase"] == "interrupted"));
            Assert.Equal(OpenRequestId, (string)stopped["openRequestId"]);
            Assert.Equal(attempt, (string)stopped["attemptId"]);
            Assert.Equal(slotKey, (string)stopped["slotKey"]);
            Assert.Equal(createCallId, (string)stopped["submissionId"]);
            Assert.False((bool)stopped["retryable"]);
            Assert.Null(stopped["unpublished"]);
            int webCountAtError = harness.Web.Count;
            harness.Send(BuildCreateResponse(
                attempt, slotKey, createCallId, "durable", true, true));
            JObject rejected = BuildCreateResponse(
                attempt, slotKey, createCallId, "rejected", false, false);
            rejected["error"] = "late_rejection";
            harness.Send(rejected);
            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));

            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.Equal(webCountAtError, harness.Web.Count);
            Assert.False(harness.Archive.SlotCatalog.ReadAll().ContainsKey(slotKey));
            Assert.Empty(harness.LastPlayed);
            Assert.False(harness.Flow.RevealPerformed);
        }

        [Fact]
        public void TerminalError_IgnoresLateExactSnapshot()
        {
            using var harness = new Harness();
            const string attempt = "attempt-late-snapshot-error";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));

            InvokePrivate(harness.Flow, "TransitionToError", "forced_snapshot_error");
            int webCountAtError = harness.Web.Count;
            harness.Send(BuildSnapshotResponse(
                attempt,
                slotKey,
                snapshotRequest.Value<string>("callId")));

            Assert.Equal(webCountAtError, harness.Web.Count);
            Assert.DoesNotContain(
                harness.Web,
                x => x.Value<string>("cmd") == "character_create_snapshot");
            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void DurableCreate_RecoversUntilActualReveal(bool sceneReceived)
        {
            using var harness = new Harness();
            const string attempt = "attempt-durable-scene-timeout";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt, slotKey, snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "超时测试", BuildDraft(), out error), error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));
            Assert.Equal("confirmed", harness.Publish(slotKey, createRequest.Value<string>("callId")));
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            if (sceneReceived)
            {
                SetPrivateField(harness.Flow, "_revealWaitingJs", true);
                harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
                Assert.False(harness.Flow.RevealPerformed);
                Assert.Equal("durable", harness.LastStatePhase());
                InvokePrivate(harness.Flow, "TransitionToError", "flash_exited_pre_reveal");
                harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
            }
            else InvokePrivate(harness.Flow, "OnFrontdoorSceneWatchdogFired", attempt);

            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.False(harness.Flow.CharacterCreateEntryPending);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            JObject sceneError = Assert.Single(
                harness.Web.Where(x => x.Value<string>("phase")
                    == "durable_scene_error"));
            Assert.Equal(sceneReceived ? "load" : "timeout", sceneError.Value<string>("error"));
            Assert.Equal(OpenRequestId, sceneError.Value<string>("openRequestId"));
            if (sceneReceived) Assert.Equal(new[] { slotKey }, harness.LastPlayed);
            else Assert.Empty(harness.LastPlayed);
        }

        [Fact]
        public void DurableStageRejected_EmitsOneDurableSceneErrorAndNeverReplaysCreate()
        {
            using var harness = new Harness();
            const string attempt = "attempt-stage-rejected";
            harness.PreparePrewarmAttempt(attempt);

            string openedAttempt;
            string slotKey;
            string error;
            Assert.True(OpenCharacterCreate(harness.Flow,
                "new", null, out openedAttempt, out slotKey, out error), error);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject snapshotRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreationSnapshot"));
            harness.Send(BuildSnapshotResponse(
                attempt,
                slotKey,
                snapshotRequest.Value<string>("callId")));
            Assert.True(SubmitCharacterCreate(harness.Flow,
                attempt, slotKey, "教学失败槽位", BuildDraft(), out error), error);
            JObject createRequest = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "characterCreate"));
            string createCallId = createRequest.Value<string>("callId");
            Assert.Equal("confirmed", harness.Publish(slotKey, createCallId));

            JObject rejected = BuildCreateResponse(
                attempt, slotKey, createCallId, "rejected", false, false);
            rejected["durable"] = true;
            rejected["error"] = "tutorial_stage_failed";
            harness.Send(rejected);
            harness.Send(rejected);

            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            JObject sceneError = Assert.Single(
                harness.Web.Where(x => x.Value<string>("phase")
                    == "durable_scene_error"));
            Assert.Equal("load", sceneError.Value<string>("error"));
            Assert.Equal("tutorial_stage_failed", sceneError.Value<string>("detail"));
            Assert.Equal(OpenRequestId, sceneError.Value<string>("openRequestId"));
            Assert.Single(harness.As2.Where(x => x.Value<string>("action")
                == "characterCreate"));
            Assert.Empty(harness.LastPlayed);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_flashRevealWatchdog"));
        }

        [Fact]
        public void NormalBootstrapStart_PushesResolvedEntryAndWaitsForExactScene()
        {
            using var harness = new Harness();
            const string attempt = "attempt-load";
            const string slot = "slot_load";
            harness.SeedRole(slot, "读取角色", 12);
            harness.PreparePrewarmAttempt(attempt);

            harness.Flow.StartGameFromBootstrap(slot, false, true);
            var status = harness.Flow.BuildAgentSaveStatus();
            Assert.Equal("snapshot", (string)status["decision"]);
            Assert.Equal("json", (string)status["source"]);
            var loaded = GetPrivateField<JsonSaveSnapshot>(harness.Flow, "_admittedSnapshot");
            Assert.Equal(slot, loaded.Slot);
            var admitted = Assert.IsType<JObject>(status["admitted"]);
            Assert.Equal(4, admitted.Count);
            Assert.Equal(loaded.SaveId, (string)admitted["saveId"]);
            Assert.Equal(loaded.Rev, (long)admitted["rev"]);
            Assert.Equal(loaded.Request.CommitId, (string)admitted["commitId"]);
            Assert.Equal(loaded.Digest, (string)admitted["digest"]);
            Assert.Empty(harness.LastPlayed);

            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            JObject entry = Assert.Single(
                harness.As2.Where(x => x.Value<string>("action")
                    == "frontdoorEnterResolvedSave"));
            Assert.Equal(slot, entry.Value<string>("slotKey"));
            Assert.False(string.IsNullOrEmpty(entry.Value<string>("callId")));
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:stale"));
            Assert.False(harness.Flow.RevealPerformed);
            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:1|ga:" + attempt));
            Assert.True(harness.Flow.RevealPerformed);
            Assert.Equal(new string[] { slot }, harness.LastPlayed);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            InvokePrivate(
                harness.Flow,
                "OnFrontdoorSceneWatchdogFired",
                attempt);
            InvokePrivate(
                harness.Flow,
                "OnFlashRevealWatchdogFired",
                attempt);
            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.True(harness.Flow.RevealPerformed);
            Assert.Equal(new string[] { slot }, harness.LastPlayed);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void NormalBootstrapLoad_WaitsForAcceptedEmbedAndTechnicalReady(bool titleFirst)
        {
            using var harness = new Harness();
            const string attempt = "attempt-pending-load";
            const string slot = "slot_pending_load";
            harness.SeedRole(slot, "待入场角色", 12);
            harness.PreparePrewarmAttempt(attempt);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.Embedding);

            if (!titleFirst)
                harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            if (titleFirst)
                harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.True(harness.Flow.HasAcceptedTitleReceipt(attempt));
            Assert.Equal(nameof(GameLaunchFlow.State.Embedding), harness.Flow.CurrentState);
            Assert.Empty(harness.As2);
            Assert.Null(GetPrivateField<Timer>(harness.Flow, "_frontdoorSceneWatchdog"));

            // Exercise the real completion path as called after the window commit.
            InvokePrivate(harness.Flow, "CompleteEmbedLocked");
            Assert.Equal(nameof(GameLaunchFlow.State.Ready), harness.Flow.CurrentState);
            JObject entry = Assert.Single(harness.As2);
            Assert.Equal("frontdoorEnterResolvedSave", entry.Value<string>("action"));
            Assert.Equal(attempt, entry.Value<string>("attemptId"));
            Assert.Equal(slot, entry.Value<string>("slotKey"));
            Assert.False(harness.Flow.RevealPerformed);
            Assert.NotNull(GetPrivateField<Timer>(harness.Flow, "_frontdoorSceneWatchdog"));
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.Same(entry, Assert.Single(harness.As2));
            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
            Assert.True(harness.Flow.RevealPerformed);
            Assert.Equal(slot, Assert.Single(harness.LastPlayed));
        }

        [Fact]
        public void NormalBootstrapLoad_IgnoresEarlySceneUntilItsExactEntryWasSent()
        {
            using var harness = new Harness();
            const string attempt = "attempt-early-scene";
            const string slot = "slot_early_scene";
            harness.SeedRole(slot, "待加载角色", 12);
            harness.PreparePrewarmAttempt(attempt);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.Embedding);
            var scene = new UiDataPacket("s:1|ga:" + attempt);

            harness.Flow.ObserveUiData(scene);
            Assert.Empty(harness.LastPlayed);
            Assert.True(GetPrivateField<bool>(harness.Flow, "_revealWaitingScene"));
            InvokePrivate(harness.Flow, "CompleteEmbedLocked");
            Assert.Equal(nameof(GameLaunchFlow.State.WaitingGameReady), harness.Flow.CurrentState);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.Empty(harness.As2);
            harness.Flow.ObserveUiData(scene);
            Assert.Empty(harness.LastPlayed);
            harness.SendBootstrap("bootstrap_ready", attempt);
            Assert.Single(harness.As2);
            Assert.False(harness.Flow.RevealPerformed);
            harness.Flow.ObserveUiData(scene);
            harness.Flow.ObserveUiData(scene);
            Assert.True(harness.Flow.RevealPerformed);
            Assert.Equal(slot, Assert.Single(harness.LastPlayed));
        }

        [Fact]
        public void NormalBootstrapLoad_RetiredTitleAndSceneCannotApplyToReplacementAttempt()
        {
            using var harness = new Harness();
            const string prior = "attempt-old-load";
            const string current = "attempt-next-load";
            const string slot = "slot_retired_load";
            harness.SeedRole(slot, "隔离角色", 12);
            harness.PreparePrewarmAttempt(prior);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.Embedding);
            harness.SendBootstrap("bootstrap_reveal_ready", prior);
            Assert.Empty(harness.As2);
            Assert.True(harness.Flow.HasAcceptedTitleReceipt(prior));
            InvokePrivate(harness.Flow, "TransitionToError", "retire_fixture_attempt");

            harness.PreparePrewarmAttempt(current);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.Embedding);
            harness.SendBootstrap("bootstrap_ready", current);
            harness.SendBootstrap("bootstrap_reveal_ready", prior);
            InvokePrivate(harness.Flow, "CompleteEmbedLocked");
            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + prior));
            Assert.False(harness.Flow.HasAcceptedTitleReceipt(prior));
            Assert.Empty(harness.As2);
            Assert.Empty(harness.LastPlayed);
            harness.SendBootstrap("bootstrap_reveal_ready", current);
            Assert.Equal(current, Assert.Single(harness.As2).Value<string>("attemptId"));
        }

        [Fact]
        public void NormalBootstrapSceneWatchdog_TimesOutFailClosed()
        {
            using var harness = new Harness();
            const string attempt = "attempt-load-timeout";
            const string slot = "slot_load_timeout";
            harness.SeedRole(slot, "读取超时", 12);
            harness.PreparePrewarmAttempt(attempt);

            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            InvokePrivate(
                harness.Flow,
                "OnFrontdoorSceneWatchdogFired",
                attempt);

            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:1|ga:" + attempt));
            Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);
        }

        [Theory]
        [InlineData("current", "slot_failure", true)]
        [InlineData("stale", "slot_failure", false)]
        [InlineData("current", "foreign_slot", false)]
        public void SceneFailureReceipt_RequiresExactPendingEntry(string receivedAttempt, string receivedSlot, bool accepted)
        {
            using var harness = new Harness();
            const string attempt = "current";
            const string slot = "slot_failure";
            harness.SeedRole(slot, "场景失败", 12);
            harness.PreparePrewarmAttempt(attempt);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            var message = new JObject { ["task"]="scene_initialization_failed", ["v"]=1,
                ["attemptId"]=receivedAttempt, ["slotKey"]=receivedSlot, ["reason"]="fixture_numeric_failure" };
            harness.Send(message);
            Assert.Equal(accepted ? GameLaunchFlow.State.Error.ToString() : GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);
            if (accepted)
            {
                Assert.Null(GetPrivateField<Timer>(harness.Flow, "_frontdoorSceneWatchdog"));
                harness.Send(message);
                harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
                Assert.Equal(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
                Assert.False(harness.Flow.RevealPerformed);
            }
        }

        [Fact]
        public void SceneFailureReceipt_AfterCompletedEntryCannotKillGameplay()
        {
            using var harness = new Harness();
            const string attempt = "completed";
            const string slot = "slot_completed";
            harness.SeedRole(slot, "已进入", 12);
            harness.PreparePrewarmAttempt(attempt);
            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            harness.Flow.ObserveUiData(new UiDataPacket("s:1|ga:" + attempt));
            harness.Send(new JObject { ["task"]="scene_initialization_failed", ["v"]=1,
                ["attemptId"]=attempt, ["slotKey"]=slot, ["reason"]="late" });
            Assert.Equal(GameLaunchFlow.State.Ready.ToString(), harness.Flow.CurrentState);
            Assert.True(harness.Flow.RevealPerformed);
        }

        [Fact]
        public void ResetInvalidatesQueuedSceneWatchdogCallback()
        {
            using var harness = new Harness();
            const string attempt = "attempt-reset-watchdog";
            const string slot = "slot_reset_watchdog";
            harness.SeedRole(slot, "重置测试", 12);
            harness.PreparePrewarmAttempt(attempt);

            harness.Flow.StartGameFromBootstrap(slot, false, true);
            harness.SetState(GameLaunchFlow.State.WaitingGameReady);
            harness.SendBootstrap("bootstrap_ready", attempt);
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.NotNull(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));

            harness.Flow.Reset(null, "watchdog_test_reset");
            Assert.Null(GetPrivateField<Timer>(
                harness.Flow, "_frontdoorSceneWatchdog"));
            InvokePrivate(
                harness.Flow,
                "OnFrontdoorSceneWatchdogFired",
                attempt);

            Assert.NotEqual(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);

            harness.Flow.ObserveUiData(new UiDataPacket(
                "s:1|ga:" + attempt));
            harness.SendBootstrap("bootstrap_reveal_ready", attempt);
            Assert.NotEqual(GameLaunchFlow.State.Error.ToString(), harness.Flow.CurrentState);
            Assert.False(harness.Flow.RevealPerformed);
            Assert.Empty(harness.LastPlayed);
        }

        private static JObject BuildSnapshotResponse(
            string attemptId,
            string slotKey,
            string callId)
        {
            JObject defaults = new JObject
            {
                ["height"] = 170,
                ["faceIdentifier"] = "face_a",
                ["hairIdentifier"] = "hair_a",
                ["upperIdentifier"] = "upper_a",
                ["lowerIdentifier"] = "lower_a",
                ["footwearIdentifier"] = "foot_a",
                ["difficulty"] = "normal"
            };
            return new JObject
            {
                ["task"] = "character_create_response",
                ["callId"] = callId,
                ["v"] = 1,
                ["operation"] = "snapshot",
                ["phase"] = "snapshot",
                ["success"] = true,
                ["attemptId"] = attemptId,
                ["slotKey"] = slotKey,
                ["constraints"] = new JObject
                {
                    ["displayNameMin"] = 1,
                    ["displayNameMax"] = 32,
                    ["characterNameMin"] = 1,
                    ["characterNameMax"] = 12,
                    ["heightMin"] = 150,
                    ["heightMax"] = 200
                },
                ["defaults"] = new JObject
                {
                    ["male"] = defaults.DeepClone(),
                    ["female"] = defaults.DeepClone()
                },
                ["appearanceCatalog"] = new JObject
                {
                    ["faces"] = new JObject
                    {
                        ["male"] = new JObject
                        {
                            ["identifier"] = "face_a",
                            ["name"] = "男脸"
                        },
                        ["female"] = new JObject
                        {
                            ["identifier"] = "face_b",
                            ["name"] = "女脸"
                        }
                    },
                    ["upper"] = BuildAppearanceCatalog(
                        "upper_a", "上装"),
                    ["lower"] = BuildAppearanceCatalog(
                        "lower_a", "下装"),
                    ["footwear"] = BuildAppearanceCatalog(
                        "foot_a", "鞋靴")
                },
                ["hairCatalog"] = new JArray(),
                ["difficulties"] = new JArray("normal")
            };
        }

        private static JObject BuildAppearanceCatalog(
            string identifier,
            string name)
        {
            return new JObject
            {
                ["male"] = new JArray(BuildAppearanceRow(identifier, name + "男")),
                ["female"] = new JArray(BuildAppearanceRow(identifier, name + "女"))
            };
        }

        private static JObject BuildAppearanceRow(
            string identifier,
            string name)
        {
            return new JObject
            {
                ["identifier"] = identifier,
                ["name"] = name,
                ["iconName"] = name + "图标",
                ["itemType"] = "服装",
                ["introHTML"] = "<b>权威简介</b>\r\n\t可换装",
                ["descHTML"] = "权威说明\r\n可免费选择"
            };
        }

        private static JObject BuildCreateResponse(
            string attemptId,
            string slotKey,
            string callId,
            string phase,
            bool success,
            bool durable)
        {
            return new JObject
            {
                ["task"] = "character_create_response",
                ["callId"] = callId,
                ["v"] = 1,
                ["operation"] = "create",
                ["phase"] = phase,
                ["success"] = success,
                ["durable"] = durable,
                ["attemptId"] = attemptId,
                ["slotKey"] = slotKey
            };
        }

        private static JObject BuildDraft()
        {
            return new JObject
            {
                ["characterName"] = "新角色",
                ["gender"] = "male",
                ["height"] = 170,
                ["faceIdentifier"] = "face_a",
                ["hairIdentifier"] = "hair_a",
                ["upperIdentifier"] = "upper_a",
                ["lowerIdentifier"] = "lower_a",
                ["footwearIdentifier"] = "foot_a",
                ["difficulty"] = "normal"
            };
        }

        private static T GetPrivateField<T>(object target, string name)
        {
            FieldInfo field = target.GetType().GetField(
                name,
                BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(field);
            return (T)field.GetValue(target);
        }

        private static void SetPrivateField<T>(object target, string name, T value)
        {
            FieldInfo field = target.GetType().GetField(
                name,
                BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(field);
            field.SetValue(target, value);
        }

        private static void InvokePrivate(
            object target,
            string name,
            params object[] arguments)
        {
            MethodInfo method = target.GetType().GetMethod(
                name,
                BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(method);
            method.Invoke(target, arguments);
        }

        private sealed class Harness : IDisposable
        {
            private readonly string _root;
            private readonly string _shareRoot;
            private readonly string _swfPath;
            private readonly ProcessManager _processManager;
            private readonly XmlSocketServer _server;
            private readonly MessageRouter _router;

            internal Harness()
            {
                _root = Path.Combine(
                    Path.GetTempPath(),
                    "cf7-frontdoor-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(_root);
                _shareRoot = Path.Combine(_root, "shared-objects");
                Directory.CreateDirectory(_shareRoot);
                _swfPath = Path.Combine(_root, "game", "main.swf");
                Directory.CreateDirectory(Path.GetDirectoryName(_swfPath));

                Store = new JsonSaveStore(Path.Combine(_root,"saves"));
                Archive = new ArchiveTask(Store);
                var locator = new SolFileLocator(_shareRoot);
                var saveContext = new SaveResolutionContext(locator, Archive, _swfPath, _root);

                _router = new MessageRouter();
                _server = new XmlSocketServer(
                    _router,
                    AllowLoopbackXmlSocketPeerAuthority.Instance);
                _processManager = new ProcessManager(
                    "unused-flash.exe",
                    "unused.swf");
                Flow = new GameLaunchFlow(
                    _server,
                    _router,
                    _processManager,
                    new WindowManager(),
                    null,
                    null,
                    null,
                    null,
                    saveContext,
                    60000,
                    delegate(string slot) { LastPlayed.Add(slot); });
                Flow.CharacterCreateWebPostForTests = delegate(JObject value)
                {
                    Web.Add(value);
                };
                Flow.CharacterCreateAs2PushForTests = delegate(JObject value)
                {
                    As2.Add(value);
                };
            }

            internal ArchiveTask Archive { get; }
            internal JsonSaveStore Store { get; }
            internal void EnableSettingsRecovery()
            {
                var saves=GetPrivateField<SaveResolutionContext>(Flow,"_saveCtx");
                saves.SettingsRecovery=new SettingsRecoveryGate(Store,_root,_swfPath);
                Flow.SettingsRecoveryUiDispatchForTests=action=>action();
            }
            internal GameLaunchFlow Flow { get; }
            internal List<JObject> Web { get; } = new List<JObject>();
            internal List<JObject> As2 { get; } = new List<JObject>();
            internal List<string> LastPlayed { get; } = new List<string>();

            internal void PreparePrewarmAttempt(string attemptId)
            {
                SetPrivateField(
                    Flow,
                    "_state",
                    GameLaunchFlow.State.WaitingConnect);
                SetPrivateField(Flow, "_currentAttemptId", attemptId);
                SetPrivateField<string>(Flow, "_pendingSlot", null);
            }

            internal void SetState(GameLaunchFlow.State state)
            {
                SetPrivateField(Flow, "_state", state);
            }

            internal void SeedRole(string slot, string characterName, int level)
                => SeedJson(slot,TestSaveData.BuildSnapshot(characterName,level));

            internal void SeedJson(string slot,JObject data)
            {
                var request=new JsonSaveRequest(slot,JsonSaveStore.NewSaveId(),0,"seed","create",
                    "seed",1,"",data.ToString(Formatting.None));
                Assert.Equal("confirmed",Store.Create(request,()=>true).Status);
            }

            // Exercise the real archive FIFO on the same synthetic connection as the create reply.
            internal string Publish(string slot, string operation, int baseRev = 0)
            {
                var binding = Archive.BindJsonSlot(slot, 1);
                var request = new JsonSaveRequest(slot, (string)binding["saveId"], baseRev,
                    Guid.NewGuid().ToString("N"), baseRev == 0 ? "create" : "background",
                    operation, 1, "", TestSaveData.BuildSnapshot("新角色", 1).ToString(Formatting.None));
                var payload = request.Binding();
                payload["op"] = "commit";
                payload["data"] = request.Data;
                payload["patch"] = "";
                payload["grant"] = binding["grant"];
                var ready = new System.Threading.Tasks.TaskCompletionSource<string>();
                Archive.HandleAsync(new JObject { ["task"] = "archive", ["payload"] = payload }, 1,
                    json => ready.TrySetResult(json));
                var proof = JObject.Parse(ready.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult());
                return (string)proof["status"];
            }

            internal string CreateSolFile(string slot)
            {
                string hash = Path.Combine(_shareRoot, "hash-a");
                string root = Path.GetPathRoot(_swfPath);
                string rest = _swfPath.Substring(root != null ? root.Length : 0);
                string path = Path.Combine(hash, "localhost");
                string[] parts = rest.Split(
                    new char[] { '\\', '/' },
                    StringSplitOptions.RemoveEmptyEntries);
                for (int i = 0; i < parts.Length; i++)
                    path = Path.Combine(path, parts[i]);
                Directory.CreateDirectory(path);
                string solPath = Path.Combine(path, slot + ".sol");
                File.WriteAllBytes(solPath, new byte[] { 1, 2, 3 });
                Assert.NotNull(new SolFileLocator(_shareRoot).FindSolFile(
                    slot, _swfPath));
                return solPath;
            }

            internal void SendBootstrap(string task, string attemptId)
            {
                Send(new JObject
                {
                    ["task"] = task,
                    ["attemptId"] = attemptId
                });
            }

            internal void Send(JObject message)
            {
                _router.ProcessMessage(message.ToString(Formatting.None),
                    (string)message["task"]=="character_create_response" ? 1 : 0, null);
            }

            internal string LastStatePhase()
            {
                return Web.Last(x => x.Value<string>("cmd")
                    == "character_create_state").Value<string>("phase");
            }

            public void Dispose()
            {
                DisposeTimer("_characterCreateSnapshotTimer");
                DisposeTimer("_characterCreateDefinitiveTimer");
                DisposeTimer("_flashRevealWatchdog");
                DisposeTimer("_frontdoorSceneWatchdog");
                _processManager.Dispose();
                _server.Dispose();
                Assert.True(Archive.CloseJsonStore(10000));
                try { Directory.Delete(_root, true); }
                catch { }
            }

            private void DisposeTimer(string fieldName)
            {
                Timer timer = GetPrivateField<Timer>(Flow, fieldName);
                if (timer != null) timer.Dispose();
            }
        }
    }
}
