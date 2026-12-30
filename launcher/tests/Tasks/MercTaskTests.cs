using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using Newtonsoft.Json.Linq;
using Xunit;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;

namespace CF7Launcher.Tests.Tasks
{
    public partial class MercTaskTests
    {
        private const string PanelInstance = "panel.team.merc.1";

        [Fact]
        public void HandleWebRequest_Disconnected_ReturnsOwnedPanelError()
        {
            string posted = null;
            var task = Bind(new MercTask(
                delegate { return false; }, delegate(string payload) { }));
            task.SetPostToWeb(delegate(string json) { posted = json; });

            task.HandleWebRequest("snapshot", Request("{\"callId\":\"web-1\"}"));

            var resp = JObject.Parse(posted);
            Assert.Equal("panel_resp", resp.Value<string>("type"));
            Assert.Equal("mercs", resp.Value<string>("panel"));
            Assert.Equal("snapshot", resp.Value<string>("cmd"));
            Assert.Equal("web-1", resp.Value<string>("callId"));
            Assert.Equal(PanelInstance, resp.Value<string>("panelInstanceId"));
            Assert.False(resp.Value<bool>("success"));
            Assert.Equal("disconnected", resp.Value<string>("error"));
        }

        [Theory]
        [InlineData("snapshot", "mercSnapshot")]
        [InlineData("hire_list", "mercHireList")]
        [InlineData("deploy", "mercDeploy")]
        [InlineData("dismiss", "mercDismiss")]
        [InlineData("hire", "mercHire")]
        [InlineData("world_hire", "mercWorldHire")]
        [InlineData("revive", "mercRevive")]
        [InlineData("equip_tooltip", "mercEquipTooltip")]
        [InlineData("loadout_deliver", "mercLoadoutDeliver")]
        [InlineData("loadout_replace", "mercLoadoutReplace")]
        [InlineData("loadout_withdraw", "mercLoadoutWithdraw")]
        [InlineData("loadout_candidates", "mercLoadoutCandidates")]
        [InlineData("loadout_tooltip", "mercLoadoutTooltip")]
        [InlineData("loadout_suppress", "mercLoadoutSuppress")]
        public void HandleWebRequest_KnownCommand_ForwardsTrustedAction(
            string cmd, string action)
        {
            string sent = null;
            var task = Bind(new MercTask(
                delegate { return true; },
                delegate(string payload) { sent = payload; }));

            task.HandleWebRequest(cmd, Request(
                "{\"callId\":\"web-2\",\"action\":\"evil\",\"task\":\"evil\",\"page\":2}"));

            var msg = JObject.Parse(sent.TrimEnd('\0'));
            Assert.Equal("cmd", msg.Value<string>("task"));
            Assert.Equal(action, msg.Value<string>("action"));
            Assert.Equal(2, msg.Value<int>("page"));
            Assert.Null(msg["panel"]);
            Assert.Equal(PanelInstance, msg.Value<string>("panelInstanceId"));
        }

        [Fact]
        public void HandleWebRequest_Unsupported_ReturnsOwnedError()
        {
            string posted = null;
            var task = Bind(new MercTask(
                delegate { return true; }, delegate(string payload) { }));
            task.SetPostToWeb(delegate(string json) { posted = json; });

            task.HandleWebRequest("bogus", Request("{\"callId\":\"web-3\"}"));

            var response = JObject.Parse(posted);
            Assert.Equal("unsupported_cmd", response.Value<string>("error"));
            Assert.Equal(PanelInstance, response.Value<string>("panelInstanceId"));
        }

        [Fact]
        public void HandleFlashResponse_RestoresWebCallAndOwner()
        {
            string sent = null;
            string posted = null;
            var task = Bind(new MercTask(
                delegate { return true; },
                delegate(string payload) { sent = payload; }));
            task.SetPostToWeb(delegate(string json) { posted = json; });
            task.HandleWebRequest(
                "deploy", Request("{\"callId\":\"web-4\",\"mercIndex\":1}"));
            int fid = JObject.Parse(sent.TrimEnd('\0')).Value<int>("callId");

            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response",
                ["callId"] = fid,
                ["success"] = true
            }, delegate(string ignored) { });

            var resp = JObject.Parse(posted);
            Assert.Equal("mercs", resp.Value<string>("panel"));
            Assert.Equal("deploy", resp.Value<string>("cmd"));
            Assert.Equal("web-4", resp.Value<string>("callId"));
            Assert.Equal(PanelInstance, resp.Value<string>("panelInstanceId"));
            Assert.Null(resp["task"]);
        }

        [Fact]
        public void HandleFlashResponse_WorldHire_PreservesHiredFlag()
        {
            string sent = null;
            string posted = null;
            var task = Bind(new MercTask(
                delegate { return true; },
                delegate(string payload) { sent = payload; }));
            task.SetPostToWeb(delegate(string json) { posted = json; });
            task.HandleWebRequest("world_hire", Request("{\"callId\":\"web-wh\"}"));
            int fid = JObject.Parse(sent.TrimEnd('\0')).Value<int>("callId");

            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response",
                ["callId"] = fid,
                ["success"] = true,
                ["hired"] = true,
                ["mercName"] = "X"
            }, delegate(string ignored) { });

            var resp = JObject.Parse(posted);
            Assert.Equal("world_hire", resp.Value<string>("cmd"));
            Assert.True(resp.Value<bool>("success"));
            Assert.True(resp.Value<bool>("hired"));
            Assert.Equal(PanelInstance, resp.Value<string>("panelInstanceId"));
        }

        [Theory]
        [InlineData("preset", null, true, false)]
        [InlineData("preset", "{\"reqLevel\":7,\"power\":118.5}", true, false)]
        [InlineData("custody", "{\"defence\":8,\"weight\":2}", true, false)]
        [InlineData("summary", "{\"vampirism\":2.5}", true, false)]
        [InlineData("summary", "{\"power\":NaN}", false, false)]
        [InlineData("custody", "{\"power\":\"8\"}", false, false)]
        [InlineData("preset", "{\"magicdefence\":8}", false, false)]
        [InlineData("preset", "{\"reqLevel\":-1}", false, false)]
        [InlineData("custody", "{\"reqLevel\":1.5}", false, false)]
        [InlineData("summary", "{\"reqLevel\":2147483648}", false, false)]
        [InlineData("custody", "{\"reqLevel\":2}", false, true)]
        public void CompareStats_MercSnapshotValidatesPresetCustodyAndEquippedRows(
            string path, string json, bool valid, bool invalidMetadata)
        {
            JObject sent = null;
            JObject web = null;
            using var task = Bind(new MercTask(() => true, (Action<string>)(value =>
                sent = JObject.Parse(value.TrimEnd('\0')))));
            task.SetPostToWeb(value => web = JObject.Parse(value));
            task.HandleWebRequest("snapshot", Request("{\"callId\":\"merc.compare\"}"));

            JObject brief = EquipmentBrief(withMetadata: true);
            if (path != "custody") brief["raw"] = "测试长枪#5";
            if (invalidMetadata) brief["modSlotUsed"] = "0";
            if (json != null) brief["compareStats"] = JToken.Parse(json);
            var merc = new JObject { ["equips"] = new JArray() };
            if (path == "summary")
            {
                brief["slot"] = 12;
                ((JArray)merc["equips"]).Add(brief);
            }
            else
            {
                merc["loadout"] = EquipLoadout("12", brief, path == "custody");
            }
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response", ["callId"] = sent.Value<int>("callId"),
                ["success"] = true,
                ["snapshot"] = new JObject { ["hiredMercs"] = new JArray(merc) }
            }, null);

            Assert.Equal(valid, web.Value<bool>("success"));
            if (valid)
            {
                JToken result = web["snapshot"]["hiredMercs"][0];
                Assert.True(JToken.DeepEquals(brief, path == "summary"
                    ? result["equips"][0] : result["loadout"]["slots"]["12"][path]));
            }
            else
            {
                Assert.Equal("malformed_response", web.Value<string>("error"));
                Assert.Null(web["snapshot"]);
            }
        }

        [Theory]
        [InlineData("legacy_equipment", true)]
        [InlineData("legacy_preset", true)]
        [InlineData("legacy_custody", true)]
        [InlineData("dead_merc", true)]
        [InlineData("hireable_merc", true)]
        [InlineData("suppressed_preset", true)]
        [InlineData("suppressed_without_preset", false)]
        [InlineData("plain_grenade", true)]
        [InlineData("three_mods", true)]
        [InlineData("missing_rarity", false)]
        [InlineData("missing_tierSlotUsed", false)]
        [InlineData("missing_modSlotCapacity", false)]
        [InlineData("missing_modSlotUsed", false)]
        [InlineData("missing_modSlots", false)]
        [InlineData("standalone_stats", false)]
        [InlineData("missing_raw", false)]
        [InlineData("missing_name", false)]
        [InlineData("unknown_item_key", false)]
        [InlineData("duplicate_slot", false)]
        [InlineData("slot_below_equipment", false)]
        [InlineData("slot_above_grenade", false)]
        [InlineData("slot_string", false)]
        [InlineData("grenade_with_stats", false)]
        [InlineData("grenade_with_metadata", false)]
        [InlineData("grenade_loadout_slot", false)]
        [InlineData("aliased_loadout_slot", false)]
        [InlineData("unknown_loadout_slot_field", false)]
        [InlineData("mod_count_over_used", false)]
        [InlineData("mod_count_over_three", false)]
        public void MercEquipmentBriefsFollowTheProducerClosedSets(string variant, bool accepted)
        {
            bool legacy = variant.StartsWith("legacy_", StringComparison.Ordinal)
                || variant is "plain_grenade" or "grenade_with_stats" or "standalone_stats";
            JObject brief = EquipmentBrief(!legacy);
            brief["raw"] = "测试长枪#5";
            brief["slot"] = 12;
            var merc = new JObject { ["equips"] = new JArray(brief) };
            switch (variant)
            {
                case "legacy_preset":
                    brief.Remove("slot");
                    merc.Remove("equips");
                    merc["loadout"] = EquipLoadout("12", brief, false);
                    break;
                case "legacy_custody":
                    brief.Remove("slot");
                    brief.Remove("raw");
                    merc.Remove("equips");
                    merc["loadout"] = EquipLoadout("12", brief, true);
                    break;
                case "dead_merc":
                case "hireable_merc":
                    var preset = (JObject)brief.DeepClone();
                    preset.Remove("slot");
                    JObject loadout = EquipLoadout("12", preset, false);
                    loadout["canOperate"] = false;
                    loadout["deployState"] = variant == "dead_merc" ? new JValue(-1) : JValue.CreateNull();
                    merc["loadout"] = loadout;
                    break;
                case "suppressed_preset":
                case "suppressed_without_preset":
                    var supPreset = (JObject)brief.DeepClone();
                    supPreset.Remove("slot");
                    merc.Remove("equips");
                    JObject supLoadout = EquipLoadout("12", supPreset, false);
                    supLoadout["slots"]["12"]["state"] = "suppressed";
                    if (variant == "suppressed_without_preset") supLoadout["slots"]["12"]["preset"] = JValue.CreateNull();
                    merc["loadout"] = supLoadout;
                    break;
                case "plain_grenade":
                case "grenade_with_stats":
                case "grenade_with_metadata":
                    brief["slot"] = 16;
                    if (variant == "grenade_with_stats") brief["compareStats"] = new JObject { ["power"] = 8 };
                    break;
                case "three_mods":
                case "mod_count_over_used":
                case "mod_count_over_three":
                    JToken mod = InventoryTaskTests.ItemProjection()["modSlots"][0];
                    var mods = new JArray(mod.DeepClone(), mod.DeepClone(), mod.DeepClone());
                    if (variant == "mod_count_over_three") mods.Add(mod.DeepClone());
                    brief["modSlots"] = mods;
                    brief["modSlotUsed"] = variant == "mod_count_over_used" ? 2 : mods.Count;
                    break;
                case "standalone_stats": brief["compareStats"] = new JObject { ["power"] = 8 }; break;
                case "unknown_item_key": brief["extra"] = true; break;
                case "duplicate_slot": ((JArray)merc["equips"]).Add(brief.DeepClone()); break;
                case "slot_below_equipment": brief["slot"] = 5; break;
                case "slot_above_grenade": brief["slot"] = 17; break;
                case "slot_string": brief["slot"] = "12"; break;
                case "grenade_loadout_slot":
                case "aliased_loadout_slot":
                case "unknown_loadout_slot_field":
                    brief.Remove("slot");
                    merc.Remove("equips");
                    string key = variant == "grenade_loadout_slot" ? "16"
                        : variant == "aliased_loadout_slot" ? "06" : "12";
                    merc["loadout"] = EquipLoadout(key, brief, false);
                    if (variant == "unknown_loadout_slot_field") merc["loadout"]["slots"][key]["extra"] = true;
                    break;
                default:
                    if (variant.StartsWith("missing_", StringComparison.Ordinal))
                        brief.Remove(variant.Substring("missing_".Length));
                    break;
            }

            Assert.Equal(accepted, MercTask.HasValidMercSummary(merc));
        }

        [Theory]
        [InlineData("valid", true)]
        [InlineData("empty_row", false)]
        [InlineData("empty_item", false)]
        [InlineData("unknown_item_key", false)]
        [InlineData("unknown_row_key", false)]
        [InlineData("grenade_eligible_slot", false)]
        public void LoadoutCandidatesAreClosedAndRebuilt(string variant, bool accepted)
        {
            JObject sent = null;
            JObject web = null;
            using var task = Bind(new MercTask(() => true, payload => sent = JObject.Parse(payload.TrimEnd('\0'))));
            task.SetPostToWeb(payload => web = JObject.Parse(payload));
            task.HandleWebRequest("loadout_candidates", Request("{\"callId\":\"merc.candidate\",\"mercIndex\":1,\"scope\":\"backpack\"}"));
            var candidate = new JObject
            {
                ["source"] = new JObject { ["containerId"] = "背包", ["slot"] = 7, ["expectedLease"] = "lease-7" },
                ["item"] = InventoryTaskTests.ItemProjection(), ["eligibleSlots"] = new JArray(12)
            };
            switch (variant)
            {
                case "empty_row": candidate.RemoveAll(); break;
                case "empty_item": candidate["item"] = new JObject(); break;
                case "unknown_item_key": candidate["item"]["raw"] = "hidden"; break;
                case "unknown_row_key": candidate["extra"] = true; break;
                case "grenade_eligible_slot": candidate["eligibleSlots"] = new JArray(16); break;
            }
            var response = new JObject
            {
                ["task"] = "merc_response", ["callId"] = sent.Value<int>("callId"), ["success"] = true,
                ["candidates"] = new JArray(candidate)
            };
            task.HandleFlashResponse(response, null);

            Assert.Equal(accepted, web.Value<bool>("success"));
            if (accepted)
            {
                Assert.NotSame(candidate, response["candidates"][0]);
                Assert.NotSame(candidate["item"], response["candidates"][0]["item"]);
                Assert.True(JToken.DeepEquals(candidate, web["candidates"][0]));
            }
            else
            {
                Assert.Equal("malformed_response", web.Value<string>("error"));
                Assert.Null(web["candidates"]);
            }
        }

        private static JObject EquipmentBrief(bool withMetadata)
        {
            var brief = new JObject { ["name"] = "测试长枪", ["displayname"] = "测试武器", ["icon"] = "测试图标", ["level"] = 5 };
            if (withMetadata)
            {
                brief["rarity"] = "rare";
                brief["tierSlotUsed"] = false;
                brief["modSlotCapacity"] = 3;
                brief["modSlotUsed"] = 0;
                brief["modSlots"] = new JArray();
            }
            return brief;
        }

        private static JObject EquipLoadout(string slot, JObject brief, bool custody) => new JObject
        {
            ["version"] = 1, ["loadoutRevision"] = 0, ["canOperate"] = true, ["equipLocked"] = false,
            ["combatLocked"] = false, ["deployState"] = 0, ["writableSlots"] = new JArray(6, 7, 8, 9, 10, 11, 12, 13, 14, 15),
            ["slots"] = new JObject
            {
                [slot] = new JObject
                {
                    ["state"] = custody ? "custody" : "preset",
                    ["preset"] = custody ? JValue.CreateNull() : brief,
                    ["custody"] = custody ? brief : JValue.CreateNull()
                }
            }
        };

        [Fact]
        public void ExactTeamOwner_RejectsForeignReplacementAndLateResponse()
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var task = Bind(new MercTask(
                delegate { return true; },
                delegate(string payload)
                {
                    sent.Add(JObject.Parse(payload.TrimEnd('\0')));
                }));
            task.SetPostToWeb(delegate(string json)
            {
                posted.Add(JObject.Parse(json));
            });

            task.HandleWebRequest(
                "deploy", Request("{\"callId\":\"web-old\",\"mercIndex\":1}"));
            int oldFid = sent[0].Value<int>("callId");
            Assert.Equal(1, task.PendingCountForTest);

            const string replacement = "panel.team.merc.2";
            Assert.True(task.BindPanelInstance(replacement));
            Assert.Equal(0, task.PendingCountForTest);
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response",
                ["callId"] = oldFid,
                ["success"] = true,
                ["deployed"] = true
            }, delegate(string ignored) { });
            Assert.Empty(posted);

            task.HandleWebRequest(
                "deploy", Request("{\"callId\":\"web-retired\",\"mercIndex\":1}"));
            Assert.Single(posted);
            Assert.Equal("panel_instance_expired", posted[0].Value<string>("error"));
            Assert.Equal(PanelInstance, posted[0].Value<string>("panelInstanceId"));

            JObject active = Request("{\"callId\":\"web-active\",\"mercIndex\":1}");
            active["panelInstanceId"] = replacement;
            task.HandleWebRequest("deploy", active);
            Assert.Equal(2, sent.Count);
            int activeFid = sent[1].Value<int>("callId");
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response",
                ["callId"] = activeFid,
                ["success"] = true
            }, delegate(string ignored) { });
            Assert.Equal(2, posted.Count);
            Assert.Equal(replacement, posted[1].Value<string>("panelInstanceId"));
            Assert.Equal("web-active", posted[1].Value<string>("callId"));

            Assert.True(WebOverlayForm.IsActiveMercPanelOwner(
                "team", replacement, active));
            Assert.False(WebOverlayForm.IsActiveMercPanelOwner(
                "mercs", replacement, active));
            Assert.False(WebOverlayForm.IsActiveMercPanelOwner(
                "team", PanelInstance, active));
        }

        [Fact]
        public void WebOverlayRoute_RequiresActiveMercPanelOwner()
        {
            string source = File.ReadAllText(FindWebOverlaySource());
            int route = source.IndexOf(
                "else if (panel == \"mercs\")", StringComparison.Ordinal);
            Assert.True(route >= 0, "Unable to locate MercTask panel route.");
            string mercRoute = source.Substring(route);
            Assert.Contains(
                "IsActiveMercPanelOwner(activeName, activeInstance, parsed)",
                mercRoute);
            Assert.Contains("_mercTask.HandleWebRequest(cmd, parsed)", mercRoute);
            Assert.Contains("RespondPanelDomainError(parsed, \"panel_instance_expired\")", mercRoute);
        }

        [Theory]
        [InlineData("loadout_deliver", "mercLoadoutDeliver")]
        [InlineData("loadout_replace", "mercLoadoutReplace")]
        [InlineData("loadout_withdraw", "mercLoadoutWithdraw")]
        [InlineData("loadout_candidates", "mercLoadoutCandidates")]
        [InlineData("loadout_tooltip", "mercLoadoutTooltip")]
        [InlineData("loadout_suppress", "mercLoadoutSuppress")]
        public void WebOverlayRoute_LoadoutCommandsReachMercTask(string command, string action)
        {
            // 防漏配回归（战宠事故教训）：5 个托管命令必须同时存在于
            // WebOverlayForm 总允许表与 MercTask cmd→action 映射，
            // 且 action 名拼写与 佣兵装备托管-设计-2026-08-23 §7 一致（防 typo）。
            string source = File.ReadAllText(FindWebOverlaySource());
            const string allowlistStart = "case \"snapshot\":";
            const string allowlistEnd = "string panel = parsed.Value<string>(\"panel\") ?? \"\";";
            int start = source.IndexOf(allowlistStart, StringComparison.Ordinal);
            int end = source.IndexOf(allowlistEnd, start, StringComparison.Ordinal);

            Assert.True(start >= 0, "Unable to locate WebOverlay panel command allowlist.");
            Assert.True(end > start, "Unable to locate end of WebOverlay panel command allowlist.");
            string allowlist = source.Substring(start, end - start);
            Assert.Contains("case \"" + command + "\":", allowlist);

            string mercTaskSource = File.ReadAllText(FindMercTaskSource());
            Assert.Matches(
                "case \"" + command + "\":[\\s\\S]*?action = \"" + action + "\";",
                mercTaskSource);
        }

        [Fact]
        public void ReentrantFlashResponseDuringSend_DoesNotLeavePendingOrTimeout()
        {
            MercTask task = null;
            var posted = new List<JObject>();
            try
            {
                task = new MercTask(
                    delegate { return true; },
                    delegate(string payload)
                    {
                        JObject sent = JObject.Parse(payload.TrimEnd('\0'));
                        task.HandleFlashResponse(new JObject
                        {
                            ["task"] = "merc_response",
                            ["callId"] = sent.Value<int>("callId"),
                            ["success"] = true
                        }, delegate(string ignored) { });
                        return true;
                    },
                    30);
                Bind(task);
                task.SetPostToWeb(delegate(string json)
                {
                    posted.Add(JObject.Parse(json));
                });

                task.HandleWebRequest(
                    "deploy", Request("{\"callId\":\"web-reentrant\",\"mercIndex\":0}"));

                Assert.Equal(0, task.PendingCountForTest);
                Assert.Single(posted);
                Assert.Equal("web-reentrant", posted[0].Value<string>("callId"));
                Assert.Equal(PanelInstance, posted[0].Value<string>("panelInstanceId"));
                Thread.Sleep(100);
                Assert.Single(posted);
            }
            finally
            {
                if (task != null) task.Dispose();
            }
        }

        [Fact]
        public void DeliveryUnknown_ClearsPendingAndSuppressesDuplicateCallId()
        {
            var posted = new List<JObject>();
            using (var task = new MercTask(
                delegate { return true; },
                delegate(string payload) { return false; },
                100))
            {
                Bind(task);
                task.SetPostToWeb(delegate(string json)
                {
                    posted.Add(JObject.Parse(json));
                });
                JObject request = Request(
                    "{\"callId\":\"web-unknown\",\"mercIndex\":0}");

                task.HandleWebRequest("deploy", request);

                Assert.Equal(0, task.PendingCountForTest);
                Assert.Single(posted);
                Assert.Equal("delivery_unknown", posted[0].Value<string>("error"));
                Assert.Equal(PanelInstance, posted[0].Value<string>("panelInstanceId"));

                task.HandleWebRequest("deploy", request);
                Assert.Single(posted);
            }
        }

        private static MercTask Bind(MercTask task)
        {
            Assert.True(task.BindPanelInstance(PanelInstance));
            return task;
        }

        private static JObject Request(string json)
        {
            JObject request = JObject.Parse(json);
            request["panel"] = "mercs";
            request["panelInstanceId"] = PanelInstance;
            return request;
        }

        private static string FindWebOverlaySource()
        {
            DirectoryInfo current = new DirectoryInfo(AppContext.BaseDirectory);
            while (current != null)
            {
                string fromRepository = Path.Combine(
                    current.FullName, "launcher", "src", "Guardian", "WebOverlayForm.cs");
                if (File.Exists(fromRepository)) return fromRepository;

                string fromLauncher = Path.Combine(
                    current.FullName, "src", "Guardian", "WebOverlayForm.cs");
                if (File.Exists(fromLauncher)) return fromLauncher;
                current = current.Parent;
            }
            throw new FileNotFoundException(
                "Unable to locate launcher/src/Guardian/WebOverlayForm.cs.");
        }

        private static string FindMercTaskSource()
        {
            DirectoryInfo current = new DirectoryInfo(AppContext.BaseDirectory);
            while (current != null)
            {
                string fromRepository = Path.Combine(
                    current.FullName, "launcher", "src", "Tasks", "MercTask.cs");
                if (File.Exists(fromRepository)) return fromRepository;

                string fromLauncher = Path.Combine(
                    current.FullName, "src", "Tasks", "MercTask.cs");
                if (File.Exists(fromLauncher)) return fromLauncher;
                current = current.Parent;
            }
            throw new FileNotFoundException(
                "Unable to locate launcher/src/Tasks/MercTask.cs.");
        }
    }
}
