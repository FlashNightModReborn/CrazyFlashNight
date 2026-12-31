using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using CF7Launcher.Config;
using CF7Launcher.Save;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Save;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class SettingsAuthorityTaskTests
    {
        internal sealed class Harness : IDisposable
        {
            internal readonly string DirectoryPath=Path.Combine(Path.GetTempPath(),"cf7-settings-authority-"+Guid.NewGuid().ToString("N"));
            internal readonly ConcurrentQueue<JObject> Flash=new(),Web=new();
            internal readonly SettingsTask Task;
            internal readonly SettingsSaveContext Context;
            internal bool SendResult=true,FailWebDelivery;
            internal Harness(int timeout=10000)
            {
                Context=new SettingsSaveContext(DirectoryPath,"owned.swf","cf7_agent_settings");
                Task=new SettingsTask(()=>true,message=> { Flash.Enqueue(JObject.Parse(message.TrimEnd('\0')));return SendResult; },
                    new UserPrefs(DirectoryPath,DirectoryPath),()=>true,timeout);
                Task.SetPostToWeb(json=>Web.Enqueue(JObject.Parse(json)));
                Task.SetAuthorityResponseLeaseProvider(()=> {
                    string panel=Task.PanelInstanceId;
                    return json=> { if(FailWebDelivery)throw new InvalidOperationException("owned UI delivery failure");
                        if(Task.PanelInstanceId==panel)Web.Enqueue(JObject.Parse(json)); };
                });
                Task.BindAuthoritySource(new SettingsRecoveryAdmission { Context=Context,Allowed=true,Owner="owner.fixture",Epoch="vm.fixture" },true);
                Task.BindPanelInstance("settings.A");
            }
            internal void Request(string command,JObject payload,string id)
                =>Task.HandleWebRequest(command,new JObject { ["domain"]="settings",["cmd"]=command,["callId"]=id,
                    ["panelInstanceId"]=Task.PanelInstanceId,["payload"]=payload });
            internal JObject LastFlash()=>Flash.ToArray().Last();
            internal string Record()=>Task.ChangeForTests.Phase;
            internal JObject LastWeb()=>Web.ToArray().Last();

            internal JsonSaveRequest Candidate(JObject request)
            {
                var apply=Flash.ToArray().Last(m=>(string)m["action"]=="settingsApply" &&
                    (string)m["operationToken"]==(string)request["operationToken"]);
                var keys=new JArray(((JArray)apply["keys"]).OfType<JObject>()
                    .Select(k=>new JArray("",k["id"].DeepClone(),k["keyCode"].DeepClone())));
                var actor=new JArray();
                for(int i=0;i<10;i++)actor.Add(JValue.CreateNull());
                actor.Add(keys);
                string operation=(string)request["operationToken"];
                var receipt=new JObject {
                    ["schema"]=1,["digestSchema"]=1,["contextId"]=Context.ContextId,
                    ["saveOwnerId"]="owner.fixture",["originNamespaceDigest"]=Context.OriginNamespaceDigest,
                    ["sourceAuthorityEpoch"]="vm.fixture.1",["stateToken"]=operation,["operationToken"]=operation,
                    ["saveAttemptId"]=request["saveAttemptId"].DeepClone(),["revision"]=8,
                    ["originMutationRequestDigest"]=apply["originMutationRequestDigest"].DeepClone(),
                    ["settingsDigest"]=apply["settingsDigest"].DeepClone()
                };
                var data=new JObject { ["0"]=actor,["ext"]=new JObject { ["settingsReceipt"]=receipt },
                    ["others"]=new JObject { ["设置"]=apply["settings"].DeepClone() } };
                string patch=new JObject { ["saveAttemptId"]=request["saveAttemptId"].DeepClone() }.ToString(Newtonsoft.Json.Formatting.None);
                return new JsonSaveRequest(Context.Slot,"fixture",1,"commit."+operation,"settings",operation,1,
                    patch,data.ToString(Newtonsoft.Json.Formatting.None));
            }
            internal bool Publish(JObject request)
            {
                var candidate=Candidate(request);
                if(!Task.AdmitArchive(candidate))return false;
                Task.ArchiveSettled(new JsonSaveResult(candidate,"confirmed",2,"","D"));
                return true;
            }
            internal void Snapshot(string id="web.snapshot")
            {
                Request("snapshot",new JObject { ["v"]=1 },id);
                Reply(LastFlash(),"snapshot",false);
            }
            internal JObject ApplyPayload()
            {
                var vector=SettingsCanonicalTests.Vector();
                vector.settings["levelUpPolicy"]="immediate";
                return new JObject { ["v"]=1,["keySchemaVersion"]=2,["expectedRevision"]=7,["settings"]=vector.settings,["keys"]=vector.keys };
            }
            internal void Reply(JObject request,string command,bool confirmed,long? revisionOverride=null,Action<JObject> mutate=null,bool publish=true)
            {
                var vector=SettingsCanonicalTests.Vector();
                vector.settings["levelUpPolicy"]="immediate";
                bool target=command is "apply" or "save" or "reconcile" or "authority_gate";
                if(target && confirmed && publish && Record()!="Confirmed") Assert.True(Publish(request));
                string token=target ? (string)request["operationToken"] : "base.fixture";
                var response=SettingsV2ResponseTests.SaveResponse();
                response["operation"]=command;response["callId"]=request["callId"].DeepClone();
                response["contextId"]=Context.ContextId;response["saveOwnerId"]="owner.fixture";response["authorityEpoch"]="vm.fixture.1";
                response["success"]=!target || confirmed;response["state"]["stateToken"]=token;
                response["holdActive"]=false;
                response["state"]["revision"]=revisionOverride ?? (target ? 8 : 7);
                response["state"]["durable"]=confirmed;response["state"]["persistenceState"]=confirmed ? "confirmed" : "unconfirmed";
                response["state"]["confirmation"]=confirmed ? "archive_confirmed" : "none";
                response["state"]["needsSaveRetry"]=target && !confirmed;
                var outcome=(JObject)response["outcome"];
                if(target) {
                    outcome["operationToken"]=token;outcome["targetStateToken"]=token;
                    outcome["sourceAuthorityEpoch"]=request["sourceAuthorityEpoch"]?.DeepClone() ?? request["authorityEpoch"].DeepClone();
                    outcome["originMutationRequestDigest"]=request["originMutationRequestDigest"].DeepClone();outcome["saveAttemptId"]=request["saveAttemptId"].DeepClone();
                    outcome["durable"]=confirmed;outcome["confirmation"]=confirmed ? "archive_confirmed" : "none";
                    outcome["attemptState"]=confirmed ? "confirmed" : "returned_unconfirmed";outcome["error"]=confirmed ? JValue.CreateNull() : new JValue("save_failed");
                } else {
                    foreach(var field in new[] {"operationToken","sourceAuthorityEpoch","originMutationRequestDigest","targetStateToken","saveAttemptId","applied"})outcome[field]=JValue.CreateNull();
                    outcome["applyState"]="none";outcome["attemptState"]="none";outcome["resolution"]="none";outcome["error"]=JValue.CreateNull();
                }
                if(command!="save") {
                    for(int i=0;i<vector.keys.Count;i++) { vector.keys[i]["index"]=i;vector.keys[i]["label"]="label";vector.keys[i]["keyName"]="key"; }
                    response["snapshot"]=new JObject { ["keySchemaVersion"]=2,["revision"]=response["state"]["revision"].DeepClone(),
                        ["settings"]=vector.settings,["keys"]=vector.keys,["defaultKeys"]=vector.keys.DeepClone(),
                        ["allowedKeyCodes"]=new JArray(vector.keys.Select(k=>new JObject { ["code"]=k["keyCode"].DeepClone(),["name"]="key" })),
                        ["challengeMode"]=false,["modeLabel"]="standard",["cheatHelp"]=new JArray(),["previewActive"]=false,["keyMigrationNotice"]="",
                        ["forceControls"]=new JObject { ["returnBaseAvailable"]=false,["tryReviveAvailable"]=false,["resurrectionRestricted"]=false } };
                }
                mutate?.Invoke(response);Task.HandleFlashResponse(response,null);
            }
            internal bool OrdinaryWrite()
                => Task.AdmitArchive(new JsonSaveRequest(Context.Slot,"fixture",2,"commit.ordinary",
                    "background","ordinary",1,"","{}"));
            internal void Gate(JObject control, bool confirmed, Action<JObject> mutate=null)
            {
                Reply(control, "authority_gate", confirmed, mutate: response => {
                    response["success"]=true;
                    response["snapshot"]=JValue.CreateNull();response["state"]=JValue.CreateNull();
                    response["warnings"]=new JArray("current_authority_unavailable");
                    response["holdActive"]=(string)control["admission"]=="hold";
                    mutate?.Invoke(response);
                }, publish:false);
            }
            public void Dispose() { Task.Dispose(); }
        }
        [Fact] public void ReliableDispatchPrecedesTransportAndSaveOnlyKeepsOriginalIntent()
        {
            using var h=new Harness();h.Snapshot();
            h.Request("apply",h.ApplyPayload(),"web.apply");
            var apply=h.LastFlash();Assert.Equal("Dispatching",h.Record());
            Assert.Equal("settingsApply", (string)apply["action"]);
            Assert.Equal(2, (int)apply["v"]);
            Assert.Equal(2, (int)apply["keySchemaVersion"]);
            Assert.Equal(36, ((JArray)apply["keys"]).Count);
            Assert.Equal(1, (int)apply["settings"]["性能等级上限"]);
            Assert.Equal("immediate", (string)apply["settings"]["levelUpPolicy"]);
            h.Reply(apply,"apply",false);Assert.Equal("AppliedUnconfirmed",h.Record());
            h.Request("save",new JObject { ["v"]=1 },"web.save");var save=h.LastFlash();
            Assert.Equal(2, (int)save["v"]);
            Assert.Equal("settingsSave",(string)save["action"]);Assert.Null(save["settings"]);Assert.Null(save["keys"]);
            Assert.Equal((string)apply["operationToken"],(string)save["operationToken"]);
            Assert.NotEqual((string)apply["saveAttemptId"],(string)save["saveAttemptId"]);
            h.Reply(save,"save",true);Assert.Equal("Confirmed",h.Record());
            Assert.True((bool)h.LastWeb()["outcome"]["applied"]);
            Assert.True((bool)h.LastWeb()["outcome"]["durable"]);
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
        }
        [Fact] public void TransportFalseIsUnknownAndSuccessfulOrdinarySnapshotCannotUnlock()
        {
            using var h=new Harness();h.Snapshot();h.SendResult=false;
            h.Request("apply",h.ApplyPayload(),"web.apply");
            Assert.Equal("Unknown",h.Record());
            h.SendResult=true;h.Snapshot("web.snapshot.after");
            var snapshot=h.Web.ToArray().Last();Assert.True((bool)snapshot["requiresReconcile"]);
            Assert.Equal("blocked_by_operation",(string)snapshot["writeAdmission"]);
            int sent=h.Flash.Count;h.Request("save",new JObject { ["v"]=1 },"web.blocked");Assert.Equal(sent,h.Flash.Count);
        }
        [Fact] public void AlteredAttemptOrRawProjectionCannotBorrowAdmission()
        {
            using var h=new Harness();h.Snapshot();
            h.Request("apply",h.ApplyPayload(),"web.apply");var request=h.LastFlash();
            var c=h.Candidate(request);
            Assert.False(h.Task.AdmitArchive(c with { Patch="{}" }));
            Assert.False(h.Task.AdmitArchive(c with { Attempt=2 }));
            Assert.False(h.Task.AdmitArchive(c with { OperationId=c.OperationId+".x" }));
            Assert.False(h.Task.AdmitArchive(c with { Kind="background", Patch="" }));
            Assert.False(h.Task.AdmitArchive(c with { Slot=c.Slot+".x" }));
            var data=JObject.Parse(c.Data);data["ext"]["settingsReceipt"]["revision"]=9;
            Assert.False(h.Task.AdmitArchive(c with { Data=data.ToString() }));
            data=JObject.Parse(c.Data);data["0"][10][0][2]=10000;
            Assert.False(h.Task.AdmitArchive(c with { Data=data.ToString() }));
            data=JObject.Parse(c.Data);data["others"]["设置"]["setGlobalVolume"]=101;
            Assert.False(h.Task.AdmitArchive(c with { Data=data.ToString() }));
            Assert.True(h.Task.AdmitArchive(c));
            Assert.False(h.Task.AdmitArchive(c with { CommitId="other" }));
            h.Task.ArchiveSettled(new JsonSaveResult(c,"not_committed",1,"refused",""));
            Assert.False(h.Task.AdmitArchive(c));
            h.Reply(request,"apply",false);
            Assert.Equal("AppliedUnconfirmed",h.Record());
            Assert.False(h.Task.MayChangeSlot(c.Slot));
            Assert.True(h.Task.MayChangeSlot("another"));
        }
        [Fact] public void LateSuccessSettlesOriginalIntentAndCannotEnterReplacementPanel()
        {
            using var h=new Harness();h.Snapshot();h.Request("apply",h.ApplyPayload(),"web.apply");
            var apply=h.LastFlash();h.Task.BindPanelInstance("settings.B");int before=h.Web.Count;
            Assert.Equal(1,h.Task.RetainedAuthorityCallsForTests);
            h.Reply(apply,"apply",true);
            Assert.Equal("Confirmed",h.Record());Assert.Equal(before,h.Web.Count);
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
            var release=h.LastFlash();
            Assert.Equal("release",(string)release["admission"]);Assert.False(h.OrdinaryWrite());
            h.Gate(release,true,r=>r["outcome"]["saveAttemptId"]="save.foreign");
            h.Gate(release,true,r=>r["holdActive"]=true);
            h.Gate(release,true,r=>r["authorityEpoch"]="vm.fixture.2");
            h.Gate(release,true,r=>r["callId"]=0);
            Assert.True(h.Task.HasUnresolvedAuthority);
            h.Task.RetryAuthorityControlForTests();
            Assert.True(JToken.DeepEquals(h.LastFlash(),release));
            h.Gate(release,true);
            Assert.False(h.Task.HasUnresolvedAuthority);Assert.True(h.OrdinaryWrite());
            Assert.Equal(before,h.Web.Count);
        }
        [Fact] public void ClosedPanelLostReplyCanSettleByExactStoreAndGameEvidence()
        {
            using var h=new Harness();h.Snapshot();
            h.Request("apply",h.ApplyPayload(),"web.apply");
            var write=h.LastFlash();h.Task.HandleAuthoritativePanelClosed("settings.A");
            var hold=h.Flash.ToArray().Last(m=>(string)m["admission"]=="hold");
            h.Gate(hold,true);
            Assert.True(h.Task.HasUnresolvedAuthority);Assert.False(h.OrdinaryWrite());
            Assert.True(h.Publish(write));
            h.Gate(hold,true);
            var release=h.LastFlash(); Assert.Equal("release",(string)release["admission"]);
            h.Gate(release,true);
            Assert.Equal("Confirmed",h.Record());Assert.True(h.OrdinaryWrite());
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
        }
        [Fact] public void UnstartedWriteRestoresPriorChangeWithoutHoldingGame()
        {
            using var h=new Harness();h.Snapshot();
            h.Task.SetGenerationWriterForTests((string data,int gen,out bool started)=>{started=false;return false;});
            h.Request("apply",h.ApplyPayload(),"web.declined");
            Assert.Null(h.Record());Assert.True(h.OrdinaryWrite());
            Assert.Equal("not_sent",(string)h.Web.ToArray().Last()["error"]);
            Assert.False((bool)h.Web.ToArray().Last()["requiresReconcile"]);
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
            h.Task.SetGenerationWriterForTests(null);
            h.Request("apply",h.ApplyPayload(),"web.accepted");h.Reply(h.LastFlash(),"apply",false);
            var original=h.Task.ChangeForTests;
            h.Task.SetGenerationWriterForTests((string data,int gen,out bool started)=>{started=false;return false;});
            h.Request("save",new JObject { ["v"]=1 },"web.retry.declined");
            Assert.Equal(original,h.Task.ChangeForTests);
            Assert.DoesNotContain(h.Flash,m=>(string)m["action"]=="settingsAuthorityGate");
        }
        [Theory]
        [InlineData("return_base")]
        [InlineData("try_revive")]
        public void LostAuxiliaryReplyNeedsOnlyFreshActionSnapshot(string cmd)
        {
            using var h=new Harness();h.Snapshot();
            var payload=new JObject { ["v"]=1 };
            h.Request(cmd,payload,"web.action");var action=h.LastFlash();
            Assert.True(h.Task.HandleAuthoritativePanelClosed("settings.A"));
            Assert.False(h.Task.HasUnresolvedAuthority);Assert.True(h.OrdinaryWrite());
            h.Task.BindPanelInstance("settings.B");
            h.Task.HandleFlashResponse(new JObject { ["callId"]=action["callId"],["v"]=1,["success"]=true },null);
            int before=h.Flash.Count;
            h.Request(cmd,payload,"web.stale");Assert.Equal(before,h.Flash.Count);
            h.Snapshot("web.reopen");
            h.Request(cmd,payload,"web.safe.new");Assert.Equal(before+2,h.Flash.Count);
            Assert.True(h.OrdinaryWrite());
        }
        [Fact] public void ConfirmedSaveRetiresAllEarlierAttemptsWithoutReplayingApply()
        {
            using var h=new Harness();h.Snapshot();
            h.Request("apply",h.ApplyPayload(),"web.apply");var apply=h.LastFlash();
            h.Reply(apply,"apply",false);
            for(int i=0;i<3;i++) {
                h.Request("save",new JObject { ["v"]=1 },"web.save."+i);
                h.Reply(h.LastFlash(),"save",i==2);
            }
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
            Assert.Single(h.Flash,m=>(string)m["action"]=="settingsApply");
            var sequence=h.Task.ChangeForTests.Attempt;
            h.Reply(apply,"apply",false);
            Assert.Equal(sequence,h.Task.ChangeForTests.Attempt);
            Assert.Equal("Confirmed",h.Record());
        }
        [Fact] public void UiDeliveryFailureCannotRetainConfirmedCallsOrPoisonNextIntentWork()
        {
            using var h=new Harness();h.Snapshot();
            h.Request("apply",h.ApplyPayload(),"web.apply");
            h.FailWebDelivery=true;h.Reply(h.LastFlash(),"apply",true);
            Assert.Equal("Confirmed",h.Record());
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
            h.FailWebDelivery=false;h.Snapshot("web.next");
            Assert.Equal("web.next",(string)h.Web.ToArray().Last()["callId"]);
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
        }
        [Fact] public void DisposeReleasesCallbacksAfterUnknownIntent()
        {
            using var h=new Harness();h.Snapshot();h.SendResult=false;
            h.Request("apply",h.ApplyPayload(),"web.unknown");
            Assert.Equal(1,h.Task.RetainedAuthorityCallsForTests);
            h.Task.Dispose();
            Assert.Equal(0,h.Task.RetainedAuthorityCallsForTests);
            Assert.Equal("Unknown",h.Record());
        }
        [Fact] public void SameTargetWrongRevisionCannotConfirmOriginalIntent()
        {
            using var h=new Harness();h.Snapshot();h.Request("apply",h.ApplyPayload(),"web.bad.revision");
            h.Reply(h.LastFlash(),"apply",true,revisionOverride:99);
            Assert.Equal("Unknown",h.Record());Assert.True(h.Task.HasUnresolvedAuthority);
            Assert.Equal("hold",(string)h.LastFlash()["admission"]);
        }
        [Fact] public void SuccessAloneCannotConfirmUntilHostProvesTheSameAttempt()
        {
            using var h=new Harness();h.Snapshot();h.Request("apply",h.ApplyPayload(),"web.apply");
            var request=h.LastFlash();var c=h.Candidate(request);
            Assert.True(h.Task.AdmitArchive(c));
            h.Task.ArchiveSettled(new JsonSaveResult(c with { CommitId="other" },"confirmed",2,"","D"));
            h.Reply(request,"apply",true,publish:false);
            Assert.Equal("Unknown",h.Record());Assert.True(h.Task.HasUnresolvedAuthority);
            h.Task.ArchiveSettled(new JsonSaveResult(c,"confirmed",2,"","D"));
            h.Request("reconcile",new JObject { ["v"]=1 },"web.query");
            h.Reply(h.LastFlash(),"reconcile",true,publish:false);
            Assert.Equal("Confirmed",h.Record());
            h.Snapshot("web.control.ack");
            Assert.False(h.Task.HasUnresolvedAuthority);
        }
        [Theory]
        [InlineData("shape","malformed_response")]
        [InlineData("version","protocol_mismatch")]
        [InlineData("context","context_changed")]
        [InlineData("legacy_live","malformed_response")]
        public void RejectedSnapshotCannotInventASaveOrAnOperationQuery(string fault,string error)
        {
            using var h=new Harness();h.Request("snapshot",new JObject { ["v"]=1 },"web.bad.read");
            h.Reply(h.LastFlash(),"snapshot",false,mutate:response=> {
                if(fault=="shape")response["state"]["durable"]="false";
                else if(fault=="version")response["v"]=3;
                else if(fault=="context")response["contextId"]="ctx.foreign";
                else ((JObject)response["snapshot"]["settings"]).Remove("levelUpPolicy");
            });
            var failed=h.Web.ToArray().Last();
            Assert.Equal(error,(string)failed["error"]);Assert.False((bool)failed["requiresReconcile"]);
            Assert.Equal("blocked_by_context",(string)failed["writeAdmission"]);Assert.False((bool)failed["reconcileAvailable"]);
            Assert.Equal(JTokenType.Null,failed["state"].Type);Assert.Equal(JTokenType.Null,failed["snapshot"].Type);
            Assert.Equal("none",(string)failed["outcome"]["applyState"]);Assert.Null(h.Record());Assert.False(h.Task.HasUnresolvedAuthority);
            Assert.DoesNotContain(h.Flash,m=>(string)m["action"]=="settingsAuthorityGate");
            h.Snapshot("web.retry.read");Assert.Equal("allowed",(string)h.Web.ToArray().Last()["writeAdmission"]);
        }
        [Fact] public async Task SnapshotTransportFailureAndTimeoutAreReadFailuresWithNoIntent()
        {
            using var h=new Harness(timeout:30);h.SendResult=false;
            h.Request("snapshot",new JObject { ["v"]=1 },"web.read.send");
            Assert.Equal("read_failed",(string)h.Web.ToArray().Last()["error"]);
            h.SendResult=true;h.Request("snapshot",new JObject { ["v"]=1 },"web.read.timeout");
            for(int i=0;i<100 && h.Web.Count<2;i++)await System.Threading.Tasks.Task.Delay(10);
            var timedOut=h.Web.ToArray().Last();Assert.Equal("web.read.timeout",(string)timedOut["callId"]);
            Assert.Equal("read_timeout",(string)timedOut["error"]);Assert.False((bool)timedOut["requiresReconcile"]);
            Assert.False((bool)timedOut["reconcileAvailable"]);Assert.Null(h.Record());Assert.False(h.Task.HasUnresolvedAuthority);
        }
        [Fact] public void UnavailableReadContextDoesNotBecomeAPersistenceOperation()
        {
            using var h=new Harness();h.Request("snapshot",new JObject { ["v"]=1 },"web.unavailable");
            h.Reply(h.LastFlash(),"snapshot",false,mutate:response=> {
                response["success"]=false;response["requiresReconcile"]=true;response["writeAdmission"]="blocked_by_context";
                response["state"]=JValue.CreateNull();response["snapshot"]=JValue.CreateNull();
                response["outcome"]["error"]="settings_authority_unavailable";response["warnings"]=new JArray("current_authority_unavailable");
            });
            var failed=h.Web.ToArray().Last();Assert.False((bool)failed["requiresReconcile"]);
            Assert.False((bool)failed["reconcileAvailable"]);Assert.False(h.Task.HasUnresolvedAuthority);Assert.Null(h.Record());
            h.Snapshot("web.available");Assert.Equal("allowed",(string)h.Web.ToArray().Last()["writeAdmission"]);
        }
        [Fact] public void AColdLegacyPayloadCannotBecomeANewLiveWriteIntent()
        {
            using var h=new Harness();h.Snapshot();var payload=h.ApplyPayload();
            ((JObject)payload["settings"]).Remove("levelUpPolicy");int sent=h.Flash.Count;
            h.Request("apply",payload,"web.legacy.apply");
            Assert.Equal(sent,h.Flash.Count);Assert.Null(h.Record());Assert.False(h.Task.HasUnresolvedAuthority);
            Assert.Equal("invalid_settings",(string)h.Web.ToArray().Last()["error"]);
        }
        [Fact] public void FailedReadAndReopenRetainTheOriginalUnknownOperationForExactQuery()
        {
            using var h=new Harness();h.Snapshot();h.SendResult=false;
            h.Request("apply",h.ApplyPayload(),"web.unknown");h.SendResult=true;
            var original=h.Task.ChangeForTests; var sequence=original.Attempt;
            h.Task.BindPanelInstance("settings.B");h.Request("snapshot",new JObject { ["v"]=1 },"web.failed.reopen");
            h.Reply(h.LastFlash(),"snapshot",false,mutate:r=>r["state"]["durable"]="false");
            var failed=h.Web.ToArray().Last();Assert.True((bool)failed["requiresReconcile"]);Assert.True((bool)failed["reconcileAvailable"]);
            Assert.Equal("blocked_by_operation",(string)failed["writeAdmission"]);Assert.Equal(sequence,h.Task.ChangeForTests.Attempt);
            h.Snapshot("web.reopened");var fresh=h.Web.ToArray().Last();
            Assert.True((bool)fresh["reconcileAvailable"]);Assert.True((bool)fresh["requiresReconcile"]);
            Assert.Equal("none",(string)fresh["outcome"]["applyState"]);
            h.Request("reconcile",new JObject { ["v"]=1 },"web.exact.query");
            Assert.Equal(original.Operation,(string)h.LastFlash()["operationToken"]);
            h.Reply(h.LastFlash(),"reconcile",true);Assert.Equal("Confirmed",h.Record());
        }
        [Theory][InlineData("preview","audio_preview_unconfirmed")][InlineData("cancel","audio_restore_unconfirmed")]
        public void AudioLeaseFailuresKeepExplicitRecoveryWithoutCreatingAPersistentIntent(string command,string error)
        {
            using var h=new Harness();h.Snapshot();h.SendResult=false;
            var payload=new JObject { ["v"]=1 };
            if(command=="preview") { payload["globalVolume"]=50;payload["bgmVolume"]=40;payload["sample"]="none"; }
            h.Request(command,payload,"web.audio.failed");
            Assert.Equal(2, (int)h.LastFlash()["v"]);
            Assert.Equal(command == "preview" ? "settingsPreviewAudio" : "settingsCancel", (string)h.LastFlash()["action"]);
            var failed=h.Web.ToArray().Last();Assert.Equal(error,(string)failed["error"]);
            Assert.False((bool)failed["requiresReconcile"]);Assert.False((bool)failed["reconcileAvailable"]);
            Assert.Null(h.Record());Assert.False(h.Task.HasUnresolvedAuthority);
            Assert.DoesNotContain(h.Flash,m=>(string)m["action"]=="settingsAuthorityGate");
        }
        [Fact] public void BadProtocolAfterDispatchStillMeansUnknownWriteAndCannotEraseItsIntent()
        {
            using var h=new Harness();h.Snapshot();h.Request("apply",h.ApplyPayload(),"web.dispatched");
            h.Reply(h.LastFlash(),"apply",true,mutate:r=>r["v"]=3);
            Assert.Equal("Unknown",h.Record());
            var failed=h.Web.ToArray().Last();Assert.Equal("delivery_unknown",(string)failed["error"]);Assert.True((bool)failed["requiresReconcile"]);
            Assert.True((bool)failed["reconcileAvailable"]);Assert.Equal("hold",(string)h.LastFlash()["admission"]);
            var sequence=h.Task.ChangeForTests.Attempt;
            h.Request("reconcile",new JObject { ["v"]=1 },"web.bad.query");
            h.Reply(h.LastFlash(),"reconcile",true,mutate:r=>r["state"]["durable"]="true",publish:false);
            Assert.Equal(sequence,h.Task.ChangeForTests.Attempt);Assert.True(h.Task.HasUnresolvedAuthority);
            Assert.Equal("malformed_response",(string)h.Web.ToArray().Last()["error"]);
        }
    }
}
