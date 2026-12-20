using System;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using CF7Launcher.Bus;
using CF7Launcher.Config;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class GameLaunchFlowFlashStorageTests
    {
        private sealed class Harness : IDisposable
        {
            internal readonly string Root = Path.Combine(Path.GetTempPath(), "cf7-quota-admission-" + Guid.NewGuid().ToString("N"));
            internal readonly GameLaunchFlow Flow;
            internal readonly object StateLock;
            private readonly XmlSocketServer _server;
            private readonly ProcessManager _process;
            private readonly MethodInfo _setState = typeof(GameLaunchFlow).GetMethod("SetState", BindingFlags.Instance | BindingFlags.NonPublic);

            internal Harness()
            {
                var router = new MessageRouter();
                _server = new XmlSocketServer(router, AllowLoopbackXmlSocketPeerAuthority.Instance);
                _process = new ProcessManager("unused-flash.exe", "unused.swf");
                Flow = new GameLaunchFlow(_server, router, _process, null, null, null, null, null, null);
                StateLock = typeof(GameLaunchFlow).GetField("_stateLock", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(Flow);
                Directory.CreateDirectory(Root);
            }

            internal void Transition(GameLaunchFlow.State state)
            {
                lock (StateLock) _setState.Invoke(Flow, new object[] { state, "quota_admission_test" });
            }

            public void Dispose()
            {
                _server.Dispose();
                _process.Dispose();
                Directory.Delete(Root, true);
            }
        }

        [Theory]
        [InlineData(GameLaunchFlow.State.Spawning)]
        [InlineData(GameLaunchFlow.State.WaitingConnect)]
        [InlineData(GameLaunchFlow.State.PrewarmHandshakeHeld)]
        [InlineData(GameLaunchFlow.State.Ready)]
        [InlineData(GameLaunchFlow.State.Resetting)]
        public void NonIdleRejectsBeforeStorageIsTouched(GameLaunchFlow.State state)
        {
            using var h = new Harness();
            h.Transition(state);
            int writes = 0;
            Assert.False(h.Flow.TrySetFlashStorageLimit(-2, out var status, h.Root, (_, _) => writes++));
            Assert.Null(status);
            Assert.Equal(0, writes);
            Assert.Empty(Directory.GetFileSystemEntries(h.Root));
        }

        [Fact]
        public void IdleCommitsThroughTheRealStorageWriterInAnOwnedTemporaryDirectory()
        {
            using var h = new Harness();
            Assert.True(h.Flow.TrySetFlashStorageLimit(1024, out var status, h.Root));
            Assert.True(status.Ok);
            Assert.Equal("completed", status.WriteState);
            Assert.Equal(1024.0, FlashLocalStorageSettings.ReadStatus(h.Root).LimitKb);
            Assert.True(File.Exists(FlashLocalStorageSettings.GetLocalSettingsSolPath(h.Root)));
            Assert.Equal("Idle", h.Flow.CurrentState);
        }

        [Fact]
        public async Task LaunchStateTransitionWaitsForTheEntireQuotaCommit()
        {
            using var h = new Harness();
            using var enteredWrite = new ManualResetEventSlim();
            using var allowCommit = new ManualResetEventSlim();
            using var probedTransition = new ManualResetEventSlim();
            var write = Task.Run(() =>
            {
                bool admitted = h.Flow.TrySetFlashStorageLimit(10240, out var result, h.Root, (path, bytes) =>
                {
                    Assert.True(Monitor.IsEntered(h.StateLock));
                    enteredWrite.Set();
                    if (!allowCommit.Wait(TimeSpan.FromSeconds(5))) throw new TimeoutException("Test did not release quota commit.");
                    DurableFileWriter.WriteAllBytes(path, bytes);
                });
                return (admitted, result);
            });
            Task transition = null;
            try
            {
                Assert.True(enteredWrite.Wait(TimeSpan.FromSeconds(5)));
                transition = Task.Run(() =>
                {
                    bool entered = Monitor.TryEnter(h.StateLock);
                    if (entered) Monitor.Exit(h.StateLock);
                    probedTransition.Set();
                    Assert.False(entered);
                    // This is the actual state transition used by the launch path;
                    // the test never starts Flash or touches the user's AppData.
                    h.Transition(GameLaunchFlow.State.Spawning);
                });
                Assert.True(probedTransition.Wait(TimeSpan.FromSeconds(5)));
                Assert.False(transition.IsCompleted);
            }
            finally
            {
                allowCommit.Set();
                await write.WaitAsync(TimeSpan.FromSeconds(5));
                if (transition != null) await transition.WaitAsync(TimeSpan.FromSeconds(5));
            }

            var completed = await write;
            Assert.True(completed.admitted);
            Assert.True(completed.result.Ok);
            Assert.Equal("completed", completed.result.WriteState);
            Assert.Equal(10240.0, FlashLocalStorageSettings.ReadStatus(h.Root).LimitKb);
            Assert.Equal("Spawning", h.Flow.CurrentState);
        }
    }
}
