using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Audio;
using Xunit;

namespace CF7Launcher.Tests.Audio
{
    public sealed class AudioCatalogQualificationBinderV2Tests
    {
        [Fact]
        public async Task HotRefresh_RetriesTransientTrackWithoutResettingPlayingBgmOrNativeEpoch()
        {
            using (var fixture = new Fixture())
            {
                fixture.AddTrack("working");
                using (var catalog = fixture.CreateCatalog())
                using (var coordinator = fixture.CreateCoordinator())
                {
                    await catalog.WaitForCurrentQualificationAsync();
                    Bind(catalog, coordinator);
                    await Initialize(fixture, coordinator);
                    await StartBgm(coordinator);
                    AudioCoordinatorSnapshotV2 before = coordinator.Snapshot;
                    int shutdowns = fixture.Native.ShutdownCount;
                    int bgmCalls = fixture.Native.SubmitBgmCount;

                    fixture.AddTrack("retry");
                    fixture.Probe.Handler = input => Task.FromResult(
                        new MusicCatalogProbeResultV2(MusicCatalogProbeOutcomeV2.NotReady,
                            input.CacheKey, input.CapabilityDigest, false));
                    await catalog.RefreshForTestsAsync();
                    Assert.False(catalog.IsTrackAvailableForPlayback("retry"));
                    Assert.True(catalog.IsTrackAvailableForPlayback("working"));

                    var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    fixture.Probe.Handler = async input =>
                    {
                        started.TrySetResult(true);
                        await release.Task;
                        return MusicCatalogProbeResultV2.CompatibleSignalPresent(input);
                    };
                    Task refresh = catalog.RefreshForTestsAsync();
                    await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
                    try
                    {
                        Assert.False(catalog.QualificationSnapshotV2.IsComplete);
                        Assert.False(catalog.IsTrackAvailableForPlayback("retry"));
                        Assert.True(coordinator.Snapshot.IsReady);
                        Assert.Equal(before.SourceRequestId, coordinator.Snapshot.SourceRequestId);
                        Assert.Equal(before.AudioReadyGeneration, coordinator.Snapshot.AudioReadyGeneration);
                        Assert.Equal(before.DeviceGeneration, coordinator.Snapshot.DeviceGeneration);
                        Assert.Equal(1, fixture.Native.InitializeCount);
                        Assert.Equal(shutdowns, fixture.Native.ShutdownCount);
                        Assert.Equal(bgmCalls, fixture.Native.SubmitBgmCount);
                    }
                    finally { release.TrySetResult(true); }
                    await refresh;
                    Assert.True(catalog.IsTrackAvailableForPlayback("retry"));
                    Assert.True(catalog.IsTrackAvailableForPlayback("working"));
                    Assert.Equal(3, fixture.Probe.Calls); // working once, retry fails then succeeds
                    Assert.Equal(before.SourceRequestId, coordinator.Snapshot.SourceRequestId);
                    Assert.Equal(1, fixture.Native.InitializeCount);
                    Assert.Equal(shutdowns, fixture.Native.ShutdownCount);
                    Assert.Equal(bgmCalls, fixture.Native.SubmitBgmCount);
                }
            }
        }

        [Fact]
        public async Task WatcherSupersedingInitialQualification_FollowsCurrentPassAndPublishesReadyOnce()
        {
            using (var fixture = new Fixture())
            {
                fixture.AddTrack("working");
                using (var catalog = fixture.CreateCatalog())
                using (var coordinator = fixture.CreateCoordinator())
                {
                    await catalog.WaitForCurrentQualificationAsync();
                    fixture.AddTrack("new");
                    var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    int calls = 0;
                    fixture.Probe.Handler = async input =>
                    {
                        if (Interlocked.Increment(ref calls) == 1)
                        {
                            started.TrySetResult(true);
                            await release.Task; // Deliberately ignores supersession cancellation.
                        }
                        return MusicCatalogProbeResultV2.CompatibleSignalPresent(input);
                    };
                    int readyCount = 0;
                    var ready = ReadyTask(coordinator, () => Interlocked.Increment(ref readyCount));
                    Bind(catalog, coordinator);
                    Assert.False(coordinator.Initialize(fixture.Root));
                    await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
                    Task replacement = catalog.RefreshForTestsAsync();
                    release.TrySetResult(true);
                    await replacement;
                    await ready.WaitAsync(TimeSpan.FromSeconds(5));
                    Assert.Equal(1, Volatile.Read(ref readyCount));
                    Assert.Equal(1, fixture.Native.InitializeCount);
                    Assert.True(catalog.IsTrackAvailableForPlayback("new"));
                    Assert.True(coordinator.Snapshot.IsReady);
                }
            }
        }

        [Fact]
        public async Task DeviceRecovery_ReprobesTransientTrackAndRejectsOldRuntimeTuple()
        {
            using (var fixture = new Fixture())
            {
                fixture.AddTrack("working");
                fixture.AddTrack("retry");
                fixture.Probe.Handler = input => Task.FromResult(
                    Path.GetFileNameWithoutExtension(input.NormalizedPath) == "retry"
                        ? new MusicCatalogProbeResultV2(MusicCatalogProbeOutcomeV2.Throttled,
                            input.CacheKey, input.CapabilityDigest, false)
                        : MusicCatalogProbeResultV2.CompatibleSignalPresent(input));
                using (var catalog = fixture.CreateCatalog())
                using (var coordinator = fixture.CreateCoordinator())
                {
                    await catalog.WaitForCurrentQualificationAsync();
                    AudioCatalogQualificationRequestV2 initialRequest = null;
                    Bind(catalog, coordinator, request =>
                    {
                        if (initialRequest == null) initialRequest = request;
                    });
                    await Initialize(fixture, coordinator);
                    await StartBgm(coordinator);
                    AudioCoordinatorSnapshotV2 before = coordinator.Snapshot;
                    var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    fixture.Probe.Handler = async input =>
                    {
                        started.TrySetResult(true);
                        await release.Task;
                        return MusicCatalogProbeResultV2.CompatibleSignalPresent(input);
                    };
                    Task ready = ReadyTask(coordinator);
                    Assert.False(coordinator.RecoverDevice());
                    await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
                    try
                    {
                        AudioCoordinatorSnapshotV2 pending = coordinator.Snapshot;
                        Assert.False(pending.IsReady);
                        Assert.Equal(before.AudioReadyGeneration + 1UL, pending.AudioReadyGeneration);
                        Assert.Equal(before.DeviceGeneration + 1UL, pending.DeviceGeneration);
                        Assert.False(Complete(coordinator, initialRequest, true));
                        Assert.Same(pending, coordinator.Snapshot);
                    }
                    finally { release.TrySetResult(true); }
                    await ready.WaitAsync(TimeSpan.FromSeconds(5));
                    Assert.True(catalog.IsTrackAvailableForPlayback("retry"));
                    Assert.True(catalog.IsTrackAvailableForPlayback("working"));
                    Assert.Equal(2, fixture.Native.InitializeCount);
                    Assert.Equal(before.SourceRequestId, coordinator.Snapshot.SourceRequestId);
                    Assert.Equal(4, fixture.Probe.Calls); // stable track reused across all three passes
                }
            }
        }

        private static void Bind(MusicCatalog catalog, AudioCoordinator coordinator,
            Action<AudioCatalogQualificationRequestV2> observed = null)
        {
            Assert.True(AudioCatalogQualificationBinderV2.Configure(catalog,
                hook => coordinator.ConfigureCatalogQualificationHook(request =>
                {
                    if (observed != null) observed(request);
                    hook(request);
                }),
                (request, accepted) => Complete(coordinator, request, accepted)));
        }

        private static bool Complete(AudioCoordinator coordinator,
            AudioCatalogQualificationRequestV2 request, bool accepted)
        {
            return coordinator.CompleteCatalogQualification(request.AudioSessionId,
                request.AudioReadyGeneration, request.DeviceGeneration,
                request.CapabilityDigest, accepted);
        }

        private static async Task Initialize(Fixture fixture, AudioCoordinator coordinator)
        {
            Task ready = ReadyTask(coordinator);
            Assert.False(coordinator.Initialize(fixture.Root));
            await ready.WaitAsync(TimeSpan.FromSeconds(5));
        }

        private static Task ReadyTask(AudioCoordinator coordinator, Action observed = null)
        {
            var completion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            coordinator.SnapshotChanged += snapshot =>
            {
                if (!snapshot.IsReady) return;
                if (observed != null) observed();
                completion.TrySetResult(true);
            };
            return completion.Task;
        }

        private static async Task StartBgm(AudioCoordinator coordinator)
        {
            var started = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            AudioCoordinatorSnapshotV2 ready = coordinator.Snapshot;
            coordinator.DispatchBgm(new AudioBgmRequestV2("binder.playing.bgm",
                ready.AudioSessionId, ready.AudioReadyGeneration, AudioWireV2.BgmPlay,
                "sounds/album/working.wav", true, 0.5d, 0d, null), result =>
                {
                    if (result.CompletionState == "started") started.TrySetResult(true);
                });
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        }

        private sealed class Fixture : IDisposable
        {
            internal readonly string Root = Path.Combine(Path.GetTempPath(),
                "cf7-catalog-binder-tests", Guid.NewGuid().ToString("N"));
            internal readonly ProbePort Probe = new ProbePort();
            internal readonly AudioCoordinatorTests.FakeAudioNativeV2 Native =
                new AudioCoordinatorTests.FakeAudioNativeV2(new List<string>());

            internal void AddTrack(string title)
            {
                string album = Path.Combine(Root, "sounds", "album");
                Directory.CreateDirectory(album);
                byte[] bytes = new byte[32];
                System.Text.Encoding.ASCII.GetBytes("RIFF").CopyTo(bytes, 0);
                System.Text.Encoding.ASCII.GetBytes("WAVE").CopyTo(bytes, 8);
                File.WriteAllBytes(Path.Combine(album, title + ".wav"), bytes);
            }

            internal MusicCatalog CreateCatalog()
            {
                return new MusicCatalog(Root, Probe,
                    new MusicCatalogProbePolicyV2(TimeSpan.FromMilliseconds(5),
                        TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(3),
                        536870912L, 65536, 8388608UL, 96000UL, 1, 1u), false);
            }

            internal AudioCoordinator CreateCoordinator()
            {
                return new AudioCoordinator(Native,
                    (root, token) => new AudioPreloadResultV2(new List<AudioCatalogItemV2>(), 0, 0),
                    (session, ready, device, catalog, token) => { }, false);
            }

            public void Dispose() { if (Directory.Exists(Root)) Directory.Delete(Root, true); }
        }

        private sealed class ProbePort : IMusicCatalogRuntimeProbePortV2
        {
            internal int Calls;
            internal Func<MusicCatalogProbeInputV2, Task<MusicCatalogProbeResultV2>> Handler =
                input => Task.FromResult(MusicCatalogProbeResultV2.CompatibleSignalPresent(input));
            public string CapabilityDigest { get { return new string('A', 64); } }
            public Task<MusicCatalogProbeResultV2> ProbeAsync(MusicCatalogProbeInputV2 input,
                CancellationToken cancellationToken)
            {
                Interlocked.Increment(ref Calls);
                return Handler(input);
            }
        }
    }
}
