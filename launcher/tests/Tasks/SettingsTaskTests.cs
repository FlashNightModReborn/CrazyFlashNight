using CF7Launcher.Tests.Guardian;
using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using AuthorityHarness = CF7Launcher.Tests.Tasks.SettingsAuthorityTaskTests.Harness;
using CF7Launcher.Config;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    [ResourceCaseGuard]
    public sealed class SettingsTaskTests
    {
        private static readonly string[] KeyIds = new[]
        {
            "上键", "下键", "左键", "右键", "A键", "B键", "C键",
            "键1", "键2", "键3", "键4", "键5",
            "药剂组切换键",
            "快捷物品栏键1", "快捷物品栏键2", "快捷物品栏键3", "快捷物品栏键4",
            "快捷技能栏键1", "快捷技能栏键2", "快捷技能栏键3", "快捷技能栏键4",
            "快捷技能栏键5", "快捷技能栏键6", "快捷技能栏键7", "快捷技能栏键8",
            "快捷技能栏键9", "快捷技能栏键10", "快捷技能栏键11", "快捷技能栏键12",
            "切换武器键", "互动键", "武器技能键", "飞行键", "武器变形键", "奔跑键", "组合键"
        };

        [Fact]
        public void GraphicsPreferences_PersistSeparatelyAndRollbackOnFailure()
        {
            using var h = new Harness();
            int calls = 0;
            h.Task.SetHostPreferenceApplied((k,v) => calls++);
            void Send(string key, JToken value, string id) =>
                h.Send("host_set", new JObject { ["v"]=1, ["key"]=key, ["value"]=value }, id);
            Send("displayMonitor", "true", "graphics.badbool");
            Send("gpuPreference", "nvidia", "graphics.badmode");
            Assert.Equal(0, calls);
            Send("gpuPreference", "eco", "graphics.mode");
            Send("displayMonitor", true, "graphics.meter");
            Assert.Equal(2, calls);
            Assert.True(h.Prefs.Save());
            var reopened = h.ReopenPrefs();
            Assert.Equal("eco", reopened.GpuPreference);
            Assert.True(reopened.DisplayMonitorEnabled);
            h.SaveResult = false;
            Send("gpuPreference", "off", "graphics.rollback");
            Send("displayMonitor", false, "graphics.revert");
            Assert.Equal(2, calls);
            Assert.True(h.Prefs.DisplayMonitorEnabled);
            Assert.Equal("eco", h.Prefs.GpuPreference);
            Assert.Empty(h.Flash);
        }

        private sealed class Harness : IDisposable
        {
            public readonly List<string> Flash = new List<string>();
            public readonly List<JObject> Web = new List<JObject>();
            public readonly UserPrefs Prefs;
            public readonly SettingsTask Task;
            public bool SaveResult = true;
            public string PanelInstance = "settings.instance.1";
            private readonly string prefsDirectory = Path.Combine(Path.GetTempPath(),
                "cf7-settings-fixture-" + Guid.NewGuid().ToString("N"));

            public UserPrefs ReopenPrefs() => new UserPrefs(prefsDirectory, prefsDirectory);

            public Harness()
            {
                Prefs = new UserPrefs(prefsDirectory, prefsDirectory);
                Task = new SettingsTask(
                    () => true,
                    payload => { Flash.Add(payload); return true; },
                    Prefs,
                    () => SaveResult);
                Task.SetPostToWeb(delegate(string json) { Web.Add(JObject.Parse(json)); });
                Assert.True(Task.BindPanelInstance(PanelInstance));
            }

            public JObject Send(string cmd, JObject payload, string callId = "web.settings.1")
            {
                Task.HandleWebRequest(cmd, new JObject
                {
                    ["domain"] = "settings",
                    ["cmd"] = cmd,
                    ["callId"] = callId,
                    ["panelInstanceId"] = PanelInstance,
                    ["payload"] = payload
                });
                if (Flash.Count == 0) return null;
                return JObject.Parse(Flash[Flash.Count - 1].TrimEnd('\0'));
            }

            public void Dispose()
            {
                Task.Dispose();
                if (Directory.Exists(prefsDirectory)) Directory.Delete(prefsDirectory, true);
            }
        }

        [Fact]
        public void Snapshot_RoutesFlatCommand_AndInjectsAuthoritativeHostPrefs()
        {
            using (var h = new Harness())
            {
                h.Prefs.IntroEnabled = true;
                h.Prefs.SfxEnabled = false;
                h.Prefs.MapDisplayPreference = "compact";
                h.Prefs.HitNumberMode = "detail";
                h.Prefs.HitNumberWorldRowLimit = 0;
                h.Prefs.ReducedPresentation = true;
                JObject sent = h.Send("snapshot", new JObject { ["v"] = 1 });
                Assert.NotNull(sent);
                Assert.Equal("cmd", sent.Value<string>("task"));
                Assert.Equal("settingsSnapshot", sent.Value<string>("action"));
                Assert.Equal(1, sent.Value<int>("v"));
                Assert.Null(sent["payload"]);

                int fid = sent.Value<int>("callId");
                JObject response = SnapshotResponse(fid);
                h.Task.HandleFlashResponse(response, delegate { });
                JObject web = Assert.Single(h.Web);
                Assert.Equal("panel_resp", web.Value<string>("type"));
                Assert.Equal("settings", web.Value<string>("domain"));
                Assert.Equal("settings.instance.1", web.Value<string>("panelInstanceId"));
                Assert.Equal("blocked_by_context", (string)web["writeAdmission"]);
                Assert.True(web["hostPrefs"].Value<bool>("introEnabled"));
                Assert.False(web["hostPrefs"].Value<bool>("sfxEnabled"));
                Assert.Equal("compact", web["hostPrefs"].Value<string>("mapDisplayPreference"));
                Assert.Equal("detail", web["hostPrefs"].Value<string>("hitNumberMode"));
                Assert.Equal(0, web["hostPrefs"].Value<int>("hitNumberWorldRowLimit"));
                Assert.True(web["hostPrefs"].Value<bool>("reducedPresentation"));
                Assert.Equal(2, web.Value<int>("keySchemaVersion"));
                Assert.Equal(36, ((JArray)web["keys"]).Count);
                Assert.Equal(string.Empty, web.Value<string>("keyMigrationNotice"));
            }
        }

        [Fact]
        public void Snapshot_RequiresSchemaTwoAndAlwaysBoundedMigrationNotice()
        {
            using (var conflict = new Harness())
            {
                JObject sent = conflict.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response["keyMigrationNotice"] =
                    "已保留原有数字 6 绑定；药剂组切换已分配为 T。";
                conflict.Task.HandleFlashResponse(response, delegate { });
                Assert.Equal(response.Value<string>("keyMigrationNotice"),
                    Assert.Single(conflict.Web).Value<string>("keyMigrationNotice"));
            }

            using (var missingSchema = new Harness())
            {
                JObject sent = missingSchema.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response.Remove("keySchemaVersion");
                missingSchema.Task.HandleFlashResponse(response, delegate { });
                Assert.Equal("malformed_response",
                    Assert.Single(missingSchema.Web).Value<string>("error"));
            }

            using (var missingNotice = new Harness())
            {
                JObject sent = missingNotice.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response.Remove("keyMigrationNotice");
                missingNotice.Task.HandleFlashResponse(response, delegate { });
                Assert.Equal("malformed_response",
                    Assert.Single(missingNotice.Web).Value<string>("error"));
            }

            using (var oversizedNotice = new Harness())
            {
                JObject sent = oversizedNotice.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response["keyMigrationNotice"] = new string('x', 161);
                oversizedNotice.Task.HandleFlashResponse(response, delegate { });
                Assert.Equal("malformed_response",
                    Assert.Single(oversizedNotice.Web).Value<string>("error"));
            }
        }

        [Theory]
        [InlineData("apply")]
        [InlineData("save")]
        [InlineData("preview")]
        [InlineData("reconcile")]
        public void SettingsCommandsNeverFallBackToFlatFlashWrites(string command)
        {
            using var h = new Harness();
            var payload = new JObject { ["v"] = 1 };
            if (command == "apply")
            {
                payload = ApplyPayload();
                payload["settings"]["levelUpPolicy"] = "immediate";
            }
            if (command == "preview")
            {
                payload["globalVolume"] = 80;
                payload["bgmVolume"] = 60;
                payload["sample"] = "none";
            }
            Assert.Null(h.Send(command, payload));
            Assert.Empty(h.Flash);
            Assert.Equal("protocol_mismatch", (string)Assert.Single(h.Web)["error"]);
            Assert.Null(h.Task.ChangeForTests.Phase);
            Assert.False(h.Task.HasUnresolvedAuthority);
        }

        [Theory]
        [InlineData("duplicate")]
        [InlineData("missing_schema")]
        [InlineData("wrong_schema")]
        [InlineData("performance")]
        public void InvalidApplyIsRejectedBeforeDispatch(string fault)
        {
            using var h = new AuthorityHarness();
            h.Snapshot();
            var payload = h.ApplyPayload();
            switch (fault)
            {
                case "duplicate": payload["keys"][35]["keyCode"] = payload["keys"][34]["keyCode"]; break;
                case "missing_schema": payload.Remove("keySchemaVersion"); break;
                case "wrong_schema": payload["keySchemaVersion"] = 1; break;
                case "performance": payload["settings"]["性能等级上限"] = 2; break;
            }
            h.Request("apply", payload, "web.invalid");
            Assert.Single(h.Flash);
            Assert.Equal("invalid_payload", (string)h.LastWeb()["error"]);
            Assert.Null(h.Record());
        }

        [Fact]
        public void HostSet_SavesImmediately_NotifiesObserver_AndRollsBackOnFailure()
        {
            using (var h = new Harness())
            {
                string appliedKey = null;
                JToken appliedValue = null;
                h.Task.SetHostPreferenceApplied(delegate(string key, JToken value)
                {
                    appliedKey = key;
                    appliedValue = value;
                });
                h.Send("host_set", new JObject
                {
                    ["v"] = 1, ["key"] = "mapDisplayPreference", ["value"] = "expanded"
                });
                Assert.Empty(h.Flash);
                Assert.Equal("expanded", h.Prefs.MapDisplayPreference);
                Assert.Equal("mapDisplayPreference", appliedKey);
                Assert.Equal("expanded", appliedValue.Value<string>());
                Assert.True(Assert.Single(h.Web).Value<bool>("success"));

                h.Send("host_set", new JObject
                {
                    ["v"] = 1, ["key"] = "hitNumberMode", ["value"] = "off"
                }, "web.settings.hit-mode");
                Assert.Equal("off", h.Prefs.HitNumberMode);
                Assert.Equal("off", h.Web[1].Value<string>("currentValue"));

                h.Send("host_set", new JObject
                {
                    ["v"] = 1, ["key"] = "hitNumberWorldRowLimit", ["value"] = 0
                }, "web.settings.hit-limit");
                Assert.Equal(0, h.Prefs.HitNumberWorldRowLimit);
                Assert.Equal(0, h.Web[2].Value<int>("currentValue"));

                h.SaveResult = false;
                h.Send("host_set", new JObject
                {
                    ["v"] = 1, ["key"] = "hitNumberMode", ["value"] = "detail"
                }, "web.settings.hit-rollback");
                Assert.Equal("off", h.Prefs.HitNumberMode);
                Assert.Equal("save_failed", h.Web[3].Value<string>("error"));
                Assert.Equal("off", h.Web[3].Value<string>("currentValue"));
            }
        }

        [Theory]
        [InlineData("mouseFireMode", "left", "both", "right")]
        [InlineData("mouseTurnMode", "fire", "aim", "always")]
        [InlineData("mouseSwap", true, false, "false")]
        [InlineData("disableHitTurn", true, false, "false")]
        public void MouseSettingsPersistLocallyAndRejectUnknownOrFailedChanges(string key, object value, object original, object bad)
        {
            using var h = new Harness();
            int notices = 0;
            object Read(UserPrefs p) => key == "mouseFireMode" ? p.MouseFireMode :
                key == "mouseTurnMode" ? p.MouseTurnMode :
                key == "disableHitTurn" ? (object)p.DisableHitTurn : p.MouseSwap;
            void Set(object v, string id) => h.Send("host_set", new JObject {
                ["v"]=1, ["key"]=key, ["value"]=new JValue(v)
            }, "mouse." + id);
            h.Task.SetHostPreferenceApplied((k,v) => { Assert.Equal(key,k); notices++; });
            Assert.Equal(original, Read(h.Prefs));
            Set(bad, "bad");
            Assert.Equal("bad_value",h.Web[0].Value<string>("error"));
            Set(value, "good");
            Assert.True(h.Web[1].Value<bool>("success"));
            Assert.True(h.Prefs.Save());
            Assert.Equal(value, Read(h.ReopenPrefs()));
            h.SaveResult = false;
            Set(original, "failed");
            Assert.Equal("save_failed",h.Web[2].Value<string>("error"));
            Assert.Equal(value, Read(h.Prefs));
            Assert.Equal(value, h.Web[2]["currentValue"].ToObject<object>());
            Assert.Equal(1, notices);
            Assert.Empty(h.Flash);
        }

        [Fact]
        public void TutorialOptOut_IsHostLocalStrictBooleanAndSaveFailurePreservesAuthority()
        {
            using var h = new Harness();h.Prefs.TutorialsAutoOpen = true;
            int notifications = 0;
            h.Task.SetHostPreferenceApplied((key,value) => {
                Assert.Equal("tutorialsAutoOpen",key);Assert.False(value.Value<bool>());notifications++;
            });
            h.Send("host_set",new JObject { ["v"]=1,["key"]="tutorialsAutoOpen",["value"]="false" },"web.settings.tutorial-invalid");
            Assert.Equal("bad_value",h.Web[0].Value<string>("error"));Assert.True(h.Prefs.TutorialsAutoOpen);
            h.Send("host_set",new JObject { ["v"]=1,["key"]="tutorialsAutoOpen",["value"]=false },"web.settings.tutorial-disable");
            Assert.False(h.Prefs.TutorialsAutoOpen);Assert.False(h.Web[1].Value<bool>("currentValue"));Assert.Equal(1,notifications);
            h.SaveResult = false;
            h.Send("host_set",new JObject { ["v"]=1,["key"]="tutorialsAutoOpen",["value"]=true },"web.settings.tutorial-rollback");
            Assert.Equal("save_failed",h.Web[2].Value<string>("error"));Assert.False(h.Web[2].Value<bool>("currentValue"));
            Assert.False(h.Prefs.TutorialsAutoOpen);Assert.Equal(1,notifications);Assert.Empty(h.Flash);
        }

        [Theory]
        [InlineData("casEnabled",false,true)]
        [InlineData("motionFeedbackEnabled",true,false)]
        public void ImageOptionsRejectBadTypesAndRollbackFailedWrites(string key,bool value,bool original)
        {
            using var h=new Harness();int notices=0;
            h.Task.SetHostPreferenceApplied((k,v)=> {Assert.Equal(key,k);Assert.Equal(value,v.Value<bool>());notices++;});
            h.Send("host_set",new JObject {["v"]=1,["key"]=key,["value"]="true"},"image.bad");
            Assert.Equal("bad_value",h.Web[0].Value<string>("error"));
            h.Send("host_set",new JObject {["v"]=1,["key"]=key,["value"]=value},"image.good");
            Assert.Equal(value,h.Web[1].Value<bool>("currentValue"));Assert.Equal(1,notices);
            Assert.Equal(key=="casEnabled"?value:true,h.Prefs.CasEnabled);
            Assert.Equal(key=="motionFeedbackEnabled"?value:false,h.Prefs.MotionFeedbackEnabled);
            h.SaveResult=false;
            h.Send("host_set",new JObject {["v"]=1,["key"]=key,["value"]=original},"image.failed");
            Assert.Equal("save_failed",h.Web[2].Value<string>("error"));
            Assert.Equal(value,h.Web[2].Value<bool>("currentValue"));Assert.Equal(1,notices);Assert.Empty(h.Flash);
            Assert.Equal(key=="casEnabled"?value:true,h.Prefs.CasEnabled);
            Assert.Equal(key=="motionFeedbackEnabled"?value:false,h.Prefs.MotionFeedbackEnabled);
        }

        [Fact]
        public void ReducedPresentation_IsStrictBooleanObservedAndRolledBackOnSaveFailure()
        {
            using var h = new Harness();h.Prefs.ReducedPresentation = false;
            int notifications = 0;
            h.Task.SetHostPreferenceApplied((key,value) => {
                Assert.Equal("reducedPresentation",key);Assert.True(value.Value<bool>());notifications++;
            });
            h.Send("host_set",new JObject { ["v"]=1,["key"]="reducedPresentation",["value"]="true" },"web.settings.rp-invalid");
            Assert.Equal("bad_value",h.Web[0].Value<string>("error"));Assert.False(h.Prefs.ReducedPresentation);
            h.Send("host_set",new JObject { ["v"]=1,["key"]="reducedPresentation",["value"]=true },"web.settings.rp-enable");
            Assert.True(h.Prefs.ReducedPresentation);Assert.True(h.Web[1].Value<bool>("currentValue"));Assert.Equal(1,notifications);
            h.SaveResult = false;
            h.Send("host_set",new JObject { ["v"]=1,["key"]="reducedPresentation",["value"]=false },"web.settings.rp-rollback");
            Assert.Equal("save_failed",h.Web[2].Value<string>("error"));Assert.True(h.Web[2].Value<bool>("currentValue"));
            Assert.True(h.Prefs.ReducedPresentation);Assert.Equal(1,notifications);Assert.Empty(h.Flash);
        }

        [Fact]
        public void HostSet_RejectsUnknownHitModeAndOutOfRangeOrFractionalLimit()
        {
            using (var h = new Harness())
            {
                string originalMode = h.Prefs.HitNumberMode;
                int originalLimit = h.Prefs.HitNumberWorldRowLimit;
                JToken[] invalidModes = { new JValue("summary"), new JValue("Balanced"), new JValue(1) };
                for (int i = 0; i < invalidModes.Length; i++)
                {
                    h.Send("host_set", new JObject
                    {
                        ["v"] = 1,
                        ["key"] = "hitNumberMode",
                        ["value"] = invalidModes[i]
                    }, "web.settings.hit-mode-invalid-" + i);
                    Assert.Equal("bad_value", h.Web[i].Value<string>("error"));
                    Assert.Equal(originalMode, h.Prefs.HitNumberMode);
                }

                JToken[] invalidLimits = { new JValue(-1), new JValue(1001), new JValue(2.5), new JValue("24") };
                for (int i = 0; i < invalidLimits.Length; i++)
                {
                    h.Send("host_set", new JObject
                    {
                        ["v"] = 1,
                        ["key"] = "hitNumberWorldRowLimit",
                        ["value"] = invalidLimits[i]
                    }, "web.settings.hit-limit-invalid-" + i);
                    Assert.Equal("bad_value", h.Web[invalidModes.Length + i].Value<string>("error"));
                    Assert.Equal(originalLimit, h.Prefs.HitNumberWorldRowLimit);
                }
            }
        }

        [Theory]
        [InlineData("classic")]
        [InlineData("total")]
        public void HostSet_AcceptsCompatibilityHitNumberModes(string mode)
        {
            using (var h = new Harness())
            {
                h.Send("host_set", new JObject
                {
                    ["v"] = 1,
                    ["key"] = "hitNumberMode",
                    ["value"] = mode
                }, "web.settings.hit-mode-" + mode);

                Assert.Empty(h.Flash);
                Assert.Equal(mode, h.Prefs.HitNumberMode);
                Assert.Equal(mode, Assert.Single(h.Web).Value<string>("currentValue"));
            }
        }

        [Fact]
        public void HitNumberLedger_IsStrictLocalPagedQueryWithoutFlashTraffic()
        {
            using (var h = new Harness())
            {
                int seenOffset = -1;
                int seenLimit = -1;
                h.Task.SetHitNumberLedgerProvider(delegate(int offset, int limit)
                {
                    seenOffset = offset;
                    seenLimit = limit;
                    return new JObject
                    {
                        ["v"] = 1,
                        ["retainedSegments"] = 2,
                        ["droppedSegments"] = 0,
                        ["bursts"] = new JArray(new JObject
                        {
                            ["targetId"] = "boss",
                            ["burstId"] = "shot",
                            ["segments"] = new JArray(
                                new JObject { ["sequence"] = 1, ["damage"] = 43 },
                                new JObject { ["sequence"] = 2, ["damage"] = 60 })
                        })
                    };
                });

                Assert.Null(h.Send("hit_number_ledger", new JObject
                {
                    ["v"] = 1,
                    ["offset"] = 24,
                    ["limit"] = 12
                }, "web.settings.hit-ledger"));

                Assert.Empty(h.Flash);
                Assert.Equal(24, seenOffset);
                Assert.Equal(12, seenLimit);
                JObject response = Assert.Single(h.Web);
                Assert.True(response.Value<bool>("success"));
                Assert.Equal("hit_number_ledger", response.Value<string>("cmd"));
                Assert.Equal(2, response["ledger"].Value<int>("retainedSegments"));
            }
        }

        [Fact]
        public void HitNumberLedger_RejectsUnavailableOrNonExactPayload()
        {
            using (var unavailable = new Harness())
            {
                unavailable.Send("hit_number_ledger", new JObject
                {
                    ["v"] = 1,
                    ["offset"] = 0,
                    ["limit"] = 24
                }, "web.settings.ledger-unavailable");
                Assert.Equal("hit_number_ledger_unavailable",
                    Assert.Single(unavailable.Web).Value<string>("error"));
            }

            using (var invalid = new Harness())
            {
                invalid.Task.SetHitNumberLedgerProvider(delegate { return new JObject(); });
                invalid.Send("hit_number_ledger", new JObject
                {
                    ["v"] = 1,
                    ["offset"] = 0,
                    ["limit"] = 24,
                    ["extra"] = true
                }, "web.settings.ledger-invalid");
                Assert.Equal("invalid_payload",
                    Assert.Single(invalid.Web).Value<string>("error"));
            }
        }

        [Fact]
        public void ExactInstanceAndClose_RetirePendingAndRestorePreviewThroughFlash()
        {
            using (var h = new Harness())
            {
                h.Task.HandleWebRequest("snapshot", new JObject
                {
                    ["domain"] = "settings", ["cmd"] = "snapshot",
                    ["callId"] = "stale.call", ["panelInstanceId"] = "settings.instance.old",
                    ["payload"] = new JObject { ["v"] = 1 }
                });
                Assert.Equal("panel_instance_expired", Assert.Single(h.Web).Value<string>("error"));
                Assert.True(h.Task.HandleAuthoritativePanelClosed("settings.instance.1"));
                Assert.Null(h.Task.PanelInstanceId);
                JObject close = JObject.Parse(Assert.Single(h.Flash).TrimEnd('\0'));
                Assert.Equal("settingsPanelClosed", close.Value<string>("action"));
                Assert.True(h.Task.HandleAuthoritativePanelClosed("settings.instance.1"));
                Assert.Single(h.Flash);
            }
        }

        [Fact]
        public void WebOverlayRoute_RecognizesSettingsAsDedicatedDomain()
        {
            Assert.Equal(WebOverlayForm.PanelDomainRoute.Settings,
                WebOverlayForm.ResolvePanelDomainRoute("snapshot", "settings"));
            Assert.Equal(WebOverlayForm.PanelDomainRoute.Close,
                WebOverlayForm.ResolvePanelDomainRoute("close", "settings"));
        }

        [Fact]
        public void LegacyDuplicateSnapshot_IsForwardedSoWebCanRepairIt()
        {
            using (var h = new Harness())
            {
                JObject sent = h.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response["keys"][34]["keyCode"] = response["keys"][33]["keyCode"];
                h.Task.HandleFlashResponse(response, delegate { });
                JObject web = Assert.Single(h.Web);
                Assert.True(web.Value<bool>("success"));
                Assert.Equal(web["keys"][33]["keyCode"], web["keys"][34]["keyCode"]);
            }
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void FailedApplySnapshotCannotBypassDurabilityContract(bool durable)
        {
            using var h = new AuthorityHarness();
            h.Snapshot();
            h.Request("apply", h.ApplyPayload(), "web.apply");
            h.Reply(h.LastFlash(), "apply", durable, mutate: r => {
                r["success"] = false;
                r["outcome"]["error"] = "save_failed";
            });
            var web = h.LastWeb();
            Assert.False((bool)web["success"]);
            if (durable)
            {
                // Even an admitted archive cannot make a contradictory game reply authoritative.
                Assert.Equal("delivery_unknown", (string)web["error"]);
                Assert.True((bool)web["requiresReconcile"]);
                Assert.Equal("Unknown", h.Record());
            }
            else
            {
                Assert.Equal("AppliedUnconfirmed", h.Record());
                Assert.Equal("save_failed", (string)web["outcome"]["error"]);
                Assert.True((bool)web["state"]["needsSaveRetry"]);
                Assert.False((bool)web["requiresReconcile"]);
            }
            Assert.False(h.OrdinaryWrite());
        }

        [Theory]
        [InlineData("apply")]
        [InlineData("save")]
        public void FlatSuccessCannotSettleAnAuthorityWrite(string command)
        {
            using var h = new AuthorityHarness();
            h.Snapshot();
            h.Request("apply", h.ApplyPayload(), "web.apply");
            if (command == "save")
            {
                h.Reply(h.LastFlash(), "apply", false);
                h.Request("save", new JObject { ["v"] = 1 }, "web.save");
            }
            var write = h.LastFlash();
            Assert.Equal(2, (int)write["v"]);
            var old = SnapshotResponse((int)write["callId"]);
            old["operation"] = command;
            old["applied"] = true;
            old["durable"] = true;
            old["needsSaveRetry"] = false;
            h.Task.HandleFlashResponse(old, null);
            var web = h.LastWeb();
            Assert.False((bool)web["success"]);
            Assert.Equal("delivery_unknown", (string)web["error"]);
            Assert.True((bool)web["requiresReconcile"]);
            Assert.Equal("Unknown", h.Record());
            Assert.Equal((string)write["operationToken"], h.Task.ChangeForTests.Operation);
            Assert.Equal("hold", (string)h.LastFlash()["admission"]);
        }

        [Fact]
        public void SaveDeliveryUnknownRetainsTheAttemptInsteadOfReapplying()
        {
            using var h = new AuthorityHarness();
            h.Snapshot();
            h.Request("apply", h.ApplyPayload(), "web.apply");
            var apply = h.LastFlash();
            h.Reply(apply, "apply", false);
            h.SendResult = false;
            h.Request("save", new JObject { ["v"] = 1 }, "web.save");
            var web = h.LastWeb();
            Assert.Equal("delivery_unknown", (string)web["error"]);
            Assert.True((bool)web["requiresReconcile"]);
            Assert.Equal("Unknown", h.Record());
            Assert.Equal((string)apply["operationToken"], h.Task.ChangeForTests.Operation);
            Assert.NotEqual((string)apply["saveAttemptId"], h.Task.ChangeForTests.Attempt);
            Assert.Equal(h.Task.ChangeForTests.Attempt, (string)web["outcome"]["saveAttemptId"]);
            Assert.Single(h.Flash, m => (string)m["action"] == "settingsApply");
            Assert.Single(h.Flash, m => (string)m["action"] == "settingsSave");
        }

        [Fact]
        public void MalformedSuccessfulCancel_PreservesPartialRestoreAsUnknownWrite()
        {
            using (var h = new Harness())
            {
                JObject sent = h.Send("cancel", new JObject { ["v"] = 1 });
                h.Task.HandleFlashResponse(new JObject
                {
                    ["task"] = "settings_response",
                    ["callId"] = sent.Value<int>("callId"),
                    ["success"] = true,
                    ["v"] = 1,
                    ["operation"] = "cancel",
                    ["previewRestored"] = false,
                    ["previewActive"] = true
                }, delegate { });
                JObject response = Assert.Single(h.Web);
                Assert.Equal("malformed_response", response.Value<string>("error"));
                Assert.True(response.Value<bool>("requiresReconcile"));
            }
        }

        [Fact]
        public void ProjectedUndefinedKeyLabel_IsRejectedBeforeWebAdoption()
        {
            using (var h = new Harness())
            {
                JObject sent = h.Send("snapshot", new JObject { ["v"] = 1 });
                JObject response = SnapshotResponse(sent.Value<int>("callId"));
                response["keys"][0]["label"] = "undefined";
                h.Task.HandleFlashResponse(response, delegate { });
                JObject web = Assert.Single(h.Web);
                Assert.False(web.Value<bool>("success"));
                Assert.Equal("malformed_response", web.Value<string>("error"));
            }
        }

        [Fact]
        public void RescueControls_AreSingleClickExactVersionRequests()
        {
            using (var h = new Harness())
            {
                JObject returned = h.Send("return_base", new JObject { ["v"] = 1 });
                Assert.NotNull(returned);
                Assert.Equal("settingsReturnBase", returned.Value<string>("action"));
                Assert.Null(returned["confirmed"]);

                int flashCount = h.Flash.Count;
                h.Send("try_revive", new JObject
                {
                    ["v"] = 1, ["confirmed"] = true
                }, "web.settings.stale-confirmation");
                Assert.Equal(flashCount, h.Flash.Count);
                Assert.Equal("invalid_payload", h.Web[h.Web.Count - 1].Value<string>("error"));
            }
        }

        [Fact]
        public void SuccessfulTryRevive_AdoptsCurrentAuthorityContract()
        {
            using (var h = new Harness())
            {
                JObject sent = h.Send("try_revive", new JObject { ["v"] = 1 });
                h.Task.HandleFlashResponse(new JObject
                {
                    ["task"] = "settings_response",
                    ["callId"] = sent.Value<int>("callId"),
                    ["success"] = true,
                    ["v"] = 1,
                    ["operation"] = "try_revive",
                    ["revived"] = true,
                    ["reviveCoins"] = 2,
                    ["closePanel"] = true
                }, delegate { });

                JObject response = Assert.Single(h.Web);
                Assert.True(response.Value<bool>("success"));
                Assert.True(response.Value<bool>("revived"));
                Assert.Equal(2, response.Value<int>("reviveCoins"));
                Assert.True(response.Value<bool>("closePanel"));
                Assert.Null(response["requiresReconcile"]);
            }
        }

        [Fact]
        public void TryReviveSuccess_RejectsLegacyAndInvalidAuthorityShapes()
        {
            using (var legacy = new Harness())
            {
                JObject sent = legacy.Send(
                    "try_revive", new JObject { ["v"] = 1 });
                legacy.Task.HandleFlashResponse(new JObject
                {
                    ["task"] = "settings_response",
                    ["callId"] = sent.Value<int>("callId"),
                    ["success"] = true,
                    ["v"] = 1,
                    ["operation"] = "try_revive",
                    ["promptOpened"] = true,
                    ["restrictionActive"] = false,
                    ["closePanel"] = true
                }, delegate { });
                JObject response = Assert.Single(legacy.Web);
                Assert.Equal("malformed_response", response.Value<string>("error"));
                Assert.True(response.Value<bool>("requiresReconcile"));
            }

            using (var invalidCoins = new Harness())
            {
                JObject sent = invalidCoins.Send(
                    "try_revive", new JObject { ["v"] = 1 });
                invalidCoins.Task.HandleFlashResponse(new JObject
                {
                    ["task"] = "settings_response",
                    ["callId"] = sent.Value<int>("callId"),
                    ["success"] = true,
                    ["v"] = 1,
                    ["operation"] = "try_revive",
                    ["revived"] = true,
                    ["reviveCoins"] = -1,
                    ["closePanel"] = true
                }, delegate { });
                JObject response = Assert.Single(invalidCoins.Web);
                Assert.Equal("malformed_response", response.Value<string>("error"));
                Assert.True(response.Value<bool>("requiresReconcile"));
            }
        }

        [Fact]
        public void TryReviveBeforeEffectRejections_DoNotEnterReconcileRequired()
        {
            foreach (string code in new[] { "no_revive_coin", "actor_alive", "resurrection_restricted", "revive_unavailable" })
            {
                using (var h = new Harness())
                {
                    JObject sent = h.Send("try_revive", new JObject { ["v"] = 1 });
                    h.Task.HandleFlashResponse(new JObject
                    {
                        ["task"] = "settings_response",
                        ["callId"] = sent.Value<int>("callId"),
                        ["success"] = false,
                        ["v"] = 1,
                        ["error"] = code
                    }, delegate { });
                    JObject response = Assert.Single(h.Web);
                    Assert.False(response.Value<bool>("success"));
                    Assert.Equal(code, response.Value<string>("error"));
                    Assert.Null(response["requiresReconcile"]);
                }
            }

            using (var ambiguous = new Harness())
            {
                JObject sent = ambiguous.Send("try_revive", new JObject { ["v"] = 1 });
                ambiguous.Task.HandleFlashResponse(new JObject
                {
                    ["task"] = "settings_response",
                    ["callId"] = sent.Value<int>("callId"),
                    ["success"] = false,
                    ["v"] = 1,
                    ["error"] = "revive_asset_ambiguous"
                }, delegate { });
                JObject response = Assert.Single(ambiguous.Web);
                Assert.False(response.Value<bool>("success"));
                Assert.Equal("revive_asset_ambiguous", response.Value<string>("error"));
                Assert.True(response.Value<bool>("requiresReconcile"));
            }
        }

        [Theory]
        [InlineData("timeout")]
        [InlineData("close")]
        [InlineData("detach")]
        public void UnknownWriteSurvivesReplacementAndSnapshotsUntilExactReconciliation(string reason)
        {
            using var h = new AuthorityHarness(timeout: reason == "timeout" ? 500 : 10000);
            var read = new JObject { ["v"] = 1 };
            h.Snapshot();
            JObject oldRead = null;
            if (reason != "timeout")
            {
                h.Request("snapshot", read, "web.old");
                oldRead = h.LastFlash();
            }
            h.Request("apply", h.ApplyPayload(), "web.apply");
            var apply = h.LastFlash();
            if (reason == "timeout")
            {
                Assert.True(SpinWait.SpinUntil(() => (string)h.LastWeb()["callId"] == "web.apply", 5000));
                Assert.Equal("timeout", (string)h.LastWeb()["error"]);
                Assert.True((bool)h.LastWeb()["requiresReconcile"]);
            }
            else if (reason == "close")
            {
                Assert.True(h.Task.HandleAuthoritativePanelClosed("settings.A"));
            }
            else h.Task.ClearPending();

            Assert.Equal("Unknown", h.Record());
            Assert.True(h.Task.BindPanelInstance("settings.B"));
            int posted = h.Web.Count;
            if (oldRead != null) h.Reply(oldRead, "snapshot", false);
            Assert.Equal(posted, h.Web.Count);
            int sent = h.Flash.Count;
            h.Request("save", read, "web.after");
            Assert.Equal(sent, h.Flash.Count);
            Assert.Equal("reconcile_required", (string)h.LastWeb()["error"]);
            Assert.Equal("settings.B", (string)h.LastWeb()["panelInstanceId"]);

            h.Snapshot("web.current");
            var fresh = h.LastWeb();
            Assert.True((bool)fresh["success"]);
            Assert.True((bool)fresh["requiresReconcile"]);
            Assert.Equal("blocked_by_operation", (string)fresh["writeAdmission"]);
            Assert.Equal("settings.B", (string)fresh["panelInstanceId"]);
            h.Request("save", read, "web.after.read");
            Assert.Equal(sent + 1, h.Flash.Count);
            Assert.False(h.OrdinaryWrite());

            Assert.True(h.Publish(apply));
            h.Request("reconcile", read, "web.query");
            var query = h.LastFlash();
            Assert.Equal("settingsReconcile", (string)query["action"]);
            Assert.Equal((string)apply["operationToken"], (string)query["operationToken"]);
            Assert.Equal((string)apply["saveAttemptId"], (string)query["saveAttemptId"]);
            h.Reply(query, "reconcile", true, publish: false);
            Assert.Equal("Confirmed", h.Record());
            Assert.Equal("release", (string)h.LastFlash()["admission"]);
            h.Gate(h.LastFlash(), true);
            Assert.True(h.OrdinaryWrite());
            Assert.Single(h.Flash, m => (string)m["action"] == "settingsApply");
            Assert.DoesNotContain(h.Flash, m => (string)m["action"] == "settingsSave");
        }

        [Fact]
        public void SnapshotIssuedBeforeAmbiguousActionCannotClearItsEpoch()
        {
            using var h = new Harness();
            var payload = new JObject { ["v"] = 1 };
            var old = h.Send("snapshot", payload, "web.old");
            var action = h.Send("try_revive", payload, "web.action");
            h.Task.HandleFlashResponse(new JObject {
                ["task"] = "settings_response", ["callId"] = action["callId"], ["v"] = 1,
                ["operation"] = "try_revive", ["success"] = false, ["error"] = "revive_asset_ambiguous"
            }, null);
            Assert.True((bool)h.Web[0]["requiresReconcile"]);
            h.Task.HandleFlashResponse(SnapshotResponse((int)old["callId"]), null);
            Assert.True((bool)h.Web[1]["success"]);
            Assert.True((bool)h.Web[1]["requiresReconcile"]);
            h.Send("try_revive", payload, "web.blocked");
            Assert.Equal(2, h.Flash.Count);
            Assert.Equal("reconcile_required", (string)h.Web[2]["error"]);

            var fresh = h.Send("snapshot", payload, "web.fresh");
            h.Task.HandleFlashResponse(SnapshotResponse((int)fresh["callId"]), null);
            Assert.Null(h.Web[3]["requiresReconcile"]);
            h.Send("try_revive", payload, "web.new.action");
            Assert.Equal(4, h.Flash.Count);
            Assert.Null(h.Task.ChangeForTests.Phase);
        }

        [Theory]
        [InlineData("stale_state")]
        [InlineData("stale_revision")]
        [InlineData("invalid_settings")]
        [InlineData("missing_applied")]
        [InlineData("missing_revision")]
        [InlineData("object_applied")]
        [InlineData("text_key_schema")]
        [InlineData("text_success")]
        [InlineData("empty_keys")]
        [InlineData("missing_keys_after_apply")]
        [InlineData("durable_failed_save")]
        [InlineData("object_error")]
        public void RecheckFailureResponseShapeDoesNotThrowOrLoseUnknownWrite(string shape)
        {
            using var h = new AuthorityHarness();
            h.Snapshot();
            h.Request("apply", h.ApplyPayload(), "web.apply");
            var request = h.LastFlash();
            JToken expectedKeys = null;
            void Mutate(JObject r)
            {
                var state = (JObject)r["state"];
                var snapshot = (JObject)r["snapshot"];
                var outcome = (JObject)r["outcome"];
                if (shape is "missing_keys_after_apply" or "durable_failed_save")
                {
                    if (shape == "missing_keys_after_apply")
                    {
                        snapshot.Remove("keys");
                        snapshot.Remove("keySchemaVersion");
                    }
                    else outcome["durable"] = true;
                    return;
                }
                outcome["applyState"] = "not_applied";
                outcome["applied"] = false;
                outcome["attemptState"] = "not_sent";
                outcome["resolution"] = "not_applied";
                outcome["error"] = shape == "stale_revision" ? shape : "stale_state";
                state["revision"] = 7;
                snapshot["revision"] = 7;
                state["stateToken"] = "base.fixture";
                state["needsSaveRetry"] = false;
                expectedKeys = snapshot["keys"].DeepClone();
                switch (shape)
                {
                    case "invalid_settings":
                        outcome["error"] = shape;
                        r["state"] = r["snapshot"] = JValue.CreateNull();
                        r["warnings"] = new JArray("current_authority_unavailable");
                        break;
                    case "missing_applied": outcome.Remove("applied"); break;
                    case "missing_revision": snapshot.Remove("revision"); break;
                    case "object_applied": outcome["applied"] = new JObject(); break;
                    case "text_key_schema": snapshot["keySchemaVersion"] = "2"; break;
                    case "text_success": r["success"] = "false"; break;
                    case "empty_keys": snapshot["keys"] = new JArray(); break;
                    case "object_error": outcome["error"] = new JObject { ["text"] = "stale_state" }; break;
                }
            }
            var error = Record.Exception(() => h.Reply(request, "apply", false, mutate: Mutate));
            Assert.Null(error);
            var web = h.LastWeb();
            Assert.False((bool)web["success"]);
            if (shape is "stale_state" or "stale_revision" or "invalid_settings")
            {
                Assert.Equal(shape, (string)web["outcome"]["error"]);
                Assert.False((bool)web["outcome"]["applied"]);
                Assert.False((bool)web["requiresReconcile"]);
                Assert.Equal("NotApplied", h.Record());
                if (shape is "stale_state" or "stale_revision")
                {
                    Assert.Equal(7, (int)web["state"]["revision"]);
                    Assert.Equal(36, ((JArray)web["snapshot"]["keys"]).Count);
                    Assert.True(JToken.DeepEquals(expectedKeys, web["snapshot"]["keys"]));
                }
                Assert.True(h.OrdinaryWrite());
                return;
            }
            Assert.Equal("Unknown", h.Record());
            Assert.True((bool)web["requiresReconcile"]);
            Assert.Equal("delivery_unknown", (string)web["error"]);
            Assert.Equal((string)request["saveAttemptId"], h.Task.ChangeForTests.Attempt);
            int sent = h.Flash.Count;
            h.Request("save", new JObject { ["v"] = 1 }, "web.blocked");
            Assert.Equal(sent, h.Flash.Count);
            Assert.Equal("reconcile_required", (string)h.LastWeb()["error"]);
        }

        private static JObject ApplyPayload()
        {
            var keys = new JArray();
            int[] codes = {87,83,65,68,74,75,82,49,50,51,52,53,54,55,56,57,48,
                32,85,73,79,80,76,72,71,67,66,78,77,47,69,70,18,81,16,17};
            for (int i = 0; i < KeyIds.Length; i++)
                keys.Add(new JObject { ["id"] = KeyIds[i], ["keyCode"] = codes[i] });
            return new JObject
            {
                ["v"] = 1,
                ["keySchemaVersion"] = 2,
                ["expectedRevision"] = 0,
                ["settings"] = SettingsObject(),
                ["keys"] = keys
            };
        }

        private static JObject SettingsObject()
        {
            return new JObject
            {
                ["setGlobalVolume"] = 80, ["setBGMVolume"] = 60,
                ["性能等级上限"] = 1, ["是否阴影"] = true,
                ["是否视觉元素"] = true,
                ["cameraZoomToggle"] = true, ["basicZoomScale"] = 1.0,
                ["开启昼夜系统"] = true, ["暂停昼夜系统"] = false,
                ["使用滤镜渲染"] = true, ["立绘类型"] = 1,
                ["jukeboxOverride"] = false, ["jukeboxTrueRandom"] = false,
                ["jukeboxPlayMode"] = "albumLoop"
            };
        }

        private static JObject SnapshotResponse(int fid)
        {
            JObject apply = ApplyPayload();
            var keys = new JArray();
            var defaults = new JArray();
            var allowed = new JArray();
            foreach (JObject row in (JArray)apply["keys"])
            {
                keys.Add(new JObject
                {
                    ["index"] = keys.Count,
                    ["id"] = row.Value<string>("id"), ["label"] = row.Value<string>("id"),
                    ["keyCode"] = row.Value<int>("keyCode"), ["keyName"] = "K" + row.Value<int>("keyCode")
                });
                defaults.Add(new JObject
                {
                    ["id"] = row.Value<string>("id"), ["keyCode"] = row.Value<int>("keyCode")
                });
                allowed.Add(new JObject
                {
                    ["code"] = row.Value<int>("keyCode"), ["name"] = "K" + row.Value<int>("keyCode")
                });
            }
            return new JObject
            {
                ["task"] = "settings_response", ["callId"] = fid,
                ["success"] = true, ["v"] = 1,
                ["keySchemaVersion"] = 2, ["operation"] = "snapshot",
                ["revision"] = 0, ["settings"] = SettingsObject(), ["keys"] = keys,
                ["defaultKeys"] = defaults, ["allowedKeyCodes"] = allowed,
                ["challengeMode"] = false, ["modeLabel"] = "困难",
                ["cheatHelp"] = new JArray(), ["forceControls"] = new JObject
                {
                    ["returnBaseAvailable"] = true,
                    ["tryReviveAvailable"] = false,
                    ["resurrectionRestricted"] = false
                },
                ["previewActive"] = false, ["migrationPending"] = false,
                ["keyMigrationNotice"] = string.Empty
            };
        }
    }
}
