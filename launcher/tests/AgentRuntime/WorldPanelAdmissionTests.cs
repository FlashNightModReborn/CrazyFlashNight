using System;
using System.Threading.Tasks;
using CF7Launcher.AgentHarness;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.AgentRuntime
{
    public sealed class WorldPanelAdmissionTests
    {
        [Theory]
        [InlineData("stage-select", "stage-select", "settings")]
        [InlineData("stage-select", null, "settings")]
        [InlineData("map", "stage-select", "settings")]
        [InlineData("stage-select", "stage-select", "workbench")]
        [InlineData("stage-select", "stage-select", "gym")]
        [InlineData("stage-select", "stage-select", "bookshelf")]
        [InlineData("stage-select", "stage-select", "npc-dungeon")]
        [InlineData("stage-select", "stage-select", "npcshop")]
        [InlineData("stage-select", "stage-select", "crafting")]
        [InlineData("stage-select", "stage-select", "hairdresser")]
        [InlineData("stage-select", "stage-select", "sleep")]
        [InlineData("stage-select", "stage-select", "subway")]
        [InlineData("stage-select", "stage-select", "egg-stage-select")]
        [InlineData("stage-select", "stage-select", "surgery")]
        [InlineData("stage-select", "stage-select", "garage")]
        public async Task RejectsBeforeAs2Send(string source, string current, string panel)
        {
            var cmd = new JObject { ["act"] = "open_panel", ["panel"] = panel };
            var result = await AgentHarnessController.DispatchWorldActionAsync(source, current, cmd,
                () => throw new InvalidOperationException("Unexpected AS2 send"));
            Assert.True(JToken.DeepEquals(
                new JObject { ["ok"] = false, ["error"] = "stage_select_close_required" }, result));
        }

        [Theory]
        [InlineData(null, "open_panel", "settings")]
        [InlineData("egg-stage-select", "open_panel", "settings")]
        [InlineData("stage-select", "open_panel", "stage-select")]
        [InlineData("stage-select", "open_panel", "arena")]
        [InlineData("stage-select", "open_panel", "modifier")]
        [InlineData("stage-select", "open_panel", "tasks")]
        [InlineData("stage-select", "open_panel", null)]
        [InlineData("stage-select", "retained_cache", "settings")]
        public async Task PreservesOriginalDispatch(string active, string action, string panel)
        {
            var cmd = new JObject { ["act"] = action, ["panel"] = panel };
            var reply = new JObject();
            int sent = 0;
            var result = await AgentHarnessController.DispatchWorldActionAsync(active, active, cmd,
                () => { sent++; return Task.FromResult(reply); });
            Assert.Same(reply, result);
            Assert.Equal(1, sent);
        }
    }
}
