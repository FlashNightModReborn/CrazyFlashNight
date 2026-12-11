using System.Collections.Generic;
using System.Reflection;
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
        private static AudioCoordinatorSnapshotV2 PlayingSample(bool paused = false,
            bool ended = false, string requestId = "jukebox.request", ulong ready = 1,
            ulong device = 1, string session = "session")
        {
            var state = new AudioCoordinatorQualificationStateV2 { SourceRequestId = requestId };
            typeof(AudioCoordinatorQualificationStateV2).GetField("BgmPaused",
                BindingFlags.Instance | BindingFlags.NonPublic)?.SetValue(state, paused);
            typeof(AudioCoordinatorQualificationStateV2).GetField("BgmEnded",
                BindingFlags.Instance | BindingFlags.NonPublic)?.SetValue(state, ended);
            return new AudioCoordinatorSnapshotV2(
                AudioCoordinatorStatusV2.Ready, session, ready, device, "", "", 0, 0, 0, 0, "",
                peakLeft: 0.25f, peakRight: 0.75f, cursorSeconds: 12.5f, lengthSeconds: 194.5f,
                bgmPlaying: !paused && !ended, decoderBackend: "builtin", preReadyDrops: 0, recoveryDrops: 0,
                staleGenerationDrops: 0, unknownIdCount: 0, throttledCount: 0,
                startFailureCount: 0, playedCount: 0, sfxHandles: null, qualification: state);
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
            Assert.False((bool?)packet["paused"]);
        }

        [Fact]
        public async Task ReopenedPausedPanelReceivesAuthoritativePauseOnFirstSample()
        {
            var messages = new List<string>();
            using var feed = new JukeboxPlaybackFeed(false,
                () => PlayingSample(paused: true), messages.Add);
            feed.SetPanel("jukebox", "before");
            await feed.PublishSampleAsync();
            feed.SetPanel(null, null);
            feed.SetPanel("jukebox", "after");
            await feed.PublishSampleAsync();
            Assert.Equal(2, messages.Count);
            JObject packet = JObject.Parse(messages[1]);
            Assert.Equal(0, (int)packet["p"]);
            Assert.True((bool?)packet["paused"]);
        }

        [Fact]
        public void NaturalEndMessageRetainsExactRequestAndAudioTuple()
        {
            var completed = PlayingSample(ended: true, ready: 9_007_199_254_740_993UL,
                device: ulong.MaxValue);
            object[] args = { completed, completed, null };
            MethodInfo method = typeof(JukeboxPlaybackFeed).GetMethod("TryCreateTrackEndMessage",
                BindingFlags.Static | BindingFlags.NonPublic);
            Assert.True(method?.Invoke(null, args) is true);
            JObject packet = JObject.Parse((string)args[2]);
            Assert.Equal("cmd", (string)packet["task"]);
            Assert.Equal("jukeboxTrackEnd", (string)packet["action"]);
            Assert.Equal("jukebox.request", (string)packet["requestId"]);
            Assert.Equal("session", (string)packet["audioSessionId"]);
            Assert.Equal(JTokenType.String, packet["audioReadyGeneration"].Type);
            Assert.Equal(JTokenType.String, packet["deviceGeneration"].Type);
            Assert.Equal("9007199254740993", (string)packet["audioReadyGeneration"]);
            Assert.Equal("18446744073709551615", (string)packet["deviceGeneration"]);
            Assert.Equal(6, packet.Count);
        }

        [Theory]
        [InlineData("request")]
        [InlineData("ready")]
        [InlineData("device")]
        [InlineData("session")]
        [InlineData("playing")]
        [InlineData("stopped")]
        public void NaturalEndMessageRejectsSupersededNotification(string changed)
        {
            var completed = PlayingSample(ended: true);
            var current = PlayingSample(ended: changed != "playing" && changed != "stopped",
                requestId: changed == "request" ? "jukebox.next" :
                    changed == "stopped" ? null : "jukebox.request",
                ready: changed == "ready" ? 2UL : 1UL,
                device: changed == "device" ? 2UL : 1UL,
                session: changed == "session" ? "another" : "session");
            object[] args = { completed, current, null };
            MethodInfo method = typeof(JukeboxPlaybackFeed).GetMethod("TryCreateTrackEndMessage",
                BindingFlags.Static | BindingFlags.NonPublic);
            Assert.False(method?.Invoke(null, args) is true);
            Assert.Null(args[2]);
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
