using CF7Launcher.AgentHarness;
using Xunit;

namespace CF7Launcher.Tests.AgentRuntime
{
    public sealed class StageSelectPanelAdmissionTests
    {
        [Theory]
        [InlineData("stage-select", "stage-select", "tasks")]
        [InlineData("stage-select", null, "tasks")]
        [InlineData("stage-select", "help", "tasks")]
        [InlineData(null, "stage-select", "intelligence")]
        [InlineData("map", "stage-select", "help")]
        [InlineData("stage-select", "stage-select", "cutscene-test")]
        [InlineData("stage-select", "stage-select", "bookshelf")]
        [InlineData("stage-select", "stage-select", "egg-stage-select")]
        [InlineData("stage-select", "stage-select", "materials")]
        public void ToolReplacementMustCloseTheStageDoorFirst(string source, string current, string target)
        {
            Assert.True(AgentHarnessPanelOpener.RequiresStageSelectClose(source, current, target));
        }

        [Theory]
        [InlineData(null, null, "tasks")]
        [InlineData("map", "map", "tasks")]
        [InlineData("tasks", "tasks", "help")]
        [InlineData("stage-select", "stage-select", "stage-select")]
        [InlineData("stage-select", "stage-select", "stage-select-test")]
        [InlineData("stage-select", "stage-select", "warlord-test")]
        [InlineData("egg-stage-select", "egg-stage-select", "help")]
        public void OrdinaryNavigationAndStageAliasesAreUnaffected(string source, string current, string target)
        {
            Assert.False(AgentHarnessPanelOpener.RequiresStageSelectClose(source, current, target));
        }
    }
}
