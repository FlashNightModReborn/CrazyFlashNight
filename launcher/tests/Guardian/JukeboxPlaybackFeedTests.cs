using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Audio;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class JukeboxPlaybackFeedTests
    {
        private static AudioCoordinatorSnapshotV2 PlayingSample()
        {
            return new AudioCoordinatorSnapshotV2(
                AudioCoordinatorStatusV2.Ready, "session", 1, 1, "", "", 0, 0, 0, 0, "",
                peakLeft: 0.25f, peakRight: 0.75f, cursorSeconds: 12.5f, lengthSeconds: 194.5f,
                bgmPlaying: true, decoderBackend: "builtin", preReadyDrops: 0, recoveryDrops: 0,
                staleGenerationDrops: 0, unknownIdCount: 0, throttledCount: 0,
                startFailureCount: 0, playedCount: 0, sfxHandles: null);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task ExpandedJukeboxReceivesTimeAndBothPeaks(bool disableVisualizers)
        {
            var messages = new List<string>();
            int reads = 0;
            using var feed = new JukeboxPlaybackFeed(disableVisualizers,
                () => { reads++; return PlayingSample(); }, messages.Add);
            feed.SetPanel("help", "other");
            await feed.PublishSampleAsync();
            feed.SetPanel("jukebox", "first");
            await feed.PublishSampleAsync();
            feed.SetPanel(null, null);
            await feed.PublishSampleAsync();

            Assert.Equal(1, reads);
            JObject packet = JObject.Parse(Assert.Single(messages));
            Assert.Equal("audio", (string)packet["type"]);
            Assert.Equal(1, (int)packet["p"]);
            Assert.Equal(0.25, (double)packet["l"]);
            Assert.Equal(0.75, (double)packet["r"]);
            Assert.Equal(12.5, (double)packet["c"]);
            Assert.Equal(194.5, (double)packet["d"]);
        }

        [Fact]
        public async Task ReopenDuringSlowReadDropsOldSampleAndDoesNotQueueMoreReads()
        {
            var messages = new List<string>();
            int reads = 0;
            using var release = new ManualResetEventSlim(false);
            using var feed = new JukeboxPlaybackFeed(false, () =>
            {
                Interlocked.Increment(ref reads);
                Assert.True(release.Wait(5000));
                return PlayingSample();
            }, messages.Add);

            feed.SetPanel("jukebox", "first");
            Task pending = feed.PublishSampleAsync();
            feed.SetPanel(null, null);
            feed.SetPanel("jukebox", "second");
            await feed.PublishSampleAsync();
            release.Set();
            await pending;
            Assert.Equal(1, reads);
            Assert.Empty(messages);

            await feed.PublishSampleAsync();
            Assert.Single(messages);
            Assert.Equal(2, reads);
        }
    }
}
