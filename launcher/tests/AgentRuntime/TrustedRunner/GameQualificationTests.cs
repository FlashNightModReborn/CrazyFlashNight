using System;
using System.IO;
using CF7Launcher.AgentRuntime.Contracts;
using CF7Launcher.AgentRuntime.TrustedRunner;
using Xunit;

namespace CF7Launcher.Tests.AgentRuntime.TrustedRunner
{
    public sealed class GameQualificationTests
    {
        [Theory]
        [InlineData("cf7_agent_review1110", 10)]
        [InlineData("cf7_agent_i2051110", 80)]
        public void QualificationIsCandidateOnlyAndLifetimeIsSlotBound(string slot, int minutes)
        {
            Assert.True(TrustedRegressionSlots.IsQualification(slot));
            Assert.Equal(TimeSpan.FromMinutes(minutes), TrustedRegressionSlots.MaximumLifetime(slot));
            Assert.Equal(slot, TrustedUnattendedRunnerOptions.Parse(new[] {
                "--agent-unattended-runner", "--adapter", "jsonl", "--slot", slot }).Slot);
            TrustedUnattendedRunnerOptions.ValidateRuntimeBinding(slot, "isolated_candidate",
                @"C:\repo\tmp\runtime-candidates\v2\c-0123456789ab-0123456789-i205");
            Assert.Throws<InvalidDataException>(() =>
                TrustedUnattendedRunnerOptions.ValidateRuntimeBinding(slot, "formal_runtime", @"C:\repo"));
        }

        [Theory]
        [InlineData("cf7_agent_152_a28")]
        [InlineData("cf7_agent_a5_material_shop_run")]
        [InlineData("cf7_agent_i2051110_near")]
        public void OrdinaryAndNearMatchSlotsNeverReceiveLongWindow(string slot)
        {
            Assert.False(TrustedRegressionSlots.IsQualification(slot));
            Assert.Equal(TimeSpan.FromMinutes(10), TrustedRegressionSlots.MaximumLifetime(slot));
        }

        [Theory]
        [InlineData("q205:shift+d+j", true)]
        [InlineData("q205:d+r", true)]
        [InlineData("q205:shift+e+r", true)]
        [InlineData("q205:s+a+j", true)]
        [InlineData("q205:shift+e+5", true)]
        [InlineData("q205:alt+f4", false)]
        [InlineData("q205:ctrl+a", false)]
        [InlineData("q205:shift+d+j+k", false)]
        [InlineData("q205:j+shift+d", false)]
        [InlineData("q205:escape", false)]
        [InlineData("j", false)]
        public void GesturesAreClosedAndCannotBecomeGeneralKeyboard(string token, bool allowed)
        {
            Assert.Equal(allowed, GameQualificationInput.TryResolve(token, out _));
        }

        [Theory]
        [InlineData("qseq:-@1;shift+e+space@0001;w+a+s@1998", 2000, true)]
        [InlineData("qseq:-@2000", 2000, true)]
        [InlineData("qseq:f@180", 180, true)]
        [InlineData("qseq:shift+f@350;e@1600", 1950, true)]
        [InlineData("qseq:e+space@350;shift@1600", 1950, true)]
        [InlineData("qseq:j+shift@25", 25, false)]
        [InlineData("qseq:r+r@25", 25, false)]
        [InlineData("qseq:e+r@25", 25, false)]
        [InlineData("qseq:w+a+s+d@25", 25, false)]
        [InlineData("qseq:alt@25", 25, false)]
        [InlineData("qseq:ctrl@25", 25, false)]
        [InlineData("qseq:escape@25", 25, false)]
        [InlineData("qseq:f4@25", 25, false)]
        [InlineData("qseq:tab@25", 25, false)]
        [InlineData("qseq:win@25", 25, false)]
        [InlineData("qseq:e@+25", 25, false)]
        [InlineData("qseq:e@-25", 25, false)]
        [InlineData("qseq:e@ 25", 25, false)]
        [InlineData("qseq:e@25\0", 25, false)]
        [InlineData("qseq:e@25;", 25, false)]
        [InlineData("qseq:e@0", 1, false)]
        [InlineData("qseq:e@2000;-@1", 2000, false)]
        [InlineData("qseq:-@1;-@1;-@1;-@1;-@1;-@1;-@1", 7, false)]
        public void SequencesAreClosedAndCanonical(string token, int durationMs, bool allowed)
        {
            Assert.Equal(allowed, GameQualificationInput.TryParseSequence(token, durationMs, out var steps));
            if (!allowed) Assert.Null(steps);
        }
    }
}
