using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Threading.Channels;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.WorldCompositor;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class CapturePauseReplayFactAttribute : FactAttribute
{
    public CapturePauseReplayFactAttribute()
    {
        if (Environment.GetEnvironmentVariable("CF7_CAPTURE_PAUSE_SWF") == null)
            Skip = "Requires a freshly compiled world-lighting TestLoader and the standalone Flash Player.";
    }
}

public sealed class CapturePauseNativeReplayTests
{
    private static readonly Encoding Utf8 = new UTF8Encoding(false);

    // Only this loopback origin serves the compiled test movie and answers Flash's socket policy request.
    private static async Task ServeClient(TcpClient client, byte[] movie, int port,
        ChannelWriter<(TcpClient, JObject)> ready, CancellationToken stop)
    {
        try {
            var stream = client.GetStream();
            using var header = new MemoryStream();
            var one = new byte[1];
            while (header.Length < 8192 && await stream.ReadAsync(one, stop) == 1) {
                if (one[0] == 0) break;
                header.WriteByte(one[0]);
                if (one[0] == '\n' && header.Length >= 4 &&
                    Encoding.ASCII.GetString(header.GetBuffer(), (int)header.Length - 4, 4) == "\r\n\r\n") break;
            }
            string request = Utf8.GetString(header.ToArray());
            if (request.StartsWith("GET /capture.swf?", StringComparison.Ordinal)) {
                await stream.WriteAsync(Utf8.GetBytes($"HTTP/1.1 200 OK\r\nContent-Type: application/x-shockwave-flash\r\nContent-Length: {movie.Length}\r\nConnection: close\r\n\r\n"), stop);
                await stream.WriteAsync(movie, stop);
            } else if (request.StartsWith("<policy-file-request/>", StringComparison.Ordinal)) {
                await stream.WriteAsync(Utf8.GetBytes($"<cross-domain-policy><allow-access-from domain=\"127.0.0.1\" to-ports=\"{port}\"/></cross-domain-policy>\0"), stop);
            } else if (request.StartsWith("{", StringComparison.Ordinal)) {
                var hello = JObject.Parse(request);
                if ((string)hello["type"] == "ready" && ready.TryWrite((client, hello))) return;
            }
        } catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException) {
            // FP20 may abandon a policy connection when it already has a valid policy.
        }
        client.Dispose();
    }

    [CapturePauseReplayFact]
    public async Task ExactReleaseCrossesXmlSocketAfterSceneChangeAndResumesAtAPhysicalFrame()
    {
        string swf = Path.GetFullPath(Environment.GetEnvironmentVariable("CF7_CAPTURE_PAUSE_SWF"));
        string project = Path.GetFullPath(Environment.GetEnvironmentVariable("CF7_CAPTURE_PAUSE_ROOT"));
        string projector = Path.Combine(project, "Adobe Flash Player 20.exe");
        byte[] movie = File.ReadAllBytes(swf);
        using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(95));
        var stop = budget.Token;
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var ready = Channel.CreateBounded<(TcpClient, JObject)>(3);
        var accept = Task.Run(async () => {
            try {
                while (!stop.IsCancellationRequested) {
                    var connection = await listener.AcceptTcpClientAsync(stop);
                    _ = ServeClient(connection, movie, port, ready.Writer, stop);
                }
            } catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        });
        using var player = Process.Start(new ProcessStartInfo(projector) {
            UseShellExecute = false, ArgumentList = { $"http://127.0.0.1:{port}/capture.swf?cf7CapturePort={port}" }
        });
        var transcript = new JArray();
        TcpClient peer = null;
        try {
            JObject hello;
            (peer, hello) = await ready.Reader.ReadAsync(stop).ConfigureAwait(false);
            transcript.Add(new JObject { ["fromFlash"] = hello.DeepClone() });
            var wire = peer.GetStream();
            wire.ReadTimeout = 12000;
            wire.WriteTimeout = 12000;
            JObject Receive(string type) {
                using var buffer = new MemoryStream();
                int nextByte;
                while ((nextByte = wire.ReadByte()) >= 0 && nextByte != 0) {
                    Assert.True(buffer.Length < 16384);
                    buffer.WriteByte((byte)nextByte);
                }
                var value = JObject.Parse(Utf8.GetString(buffer.ToArray()));
                transcript.Add(new JObject { ["fromFlash"] = value.DeepClone() });
                Assert.Equal(type, (string)value["type"]);
                return value;
            }
            void Send(JObject value) {
                transcript.Add(new JObject { ["toFlash"] = value.DeepClone() });
                wire.Write(Utf8.GetBytes(value.ToString(Formatting.None) + "\0"));
            }
            JObject Reconnect() {
                peer.Dispose();
                var connected = ready.Reader.ReadAsync(stop).AsTask().WaitAsync(TimeSpan.FromSeconds(12)).GetAwaiter().GetResult();
                peer = connected.Item1;
                wire = peer.GetStream();
                wire.ReadTimeout = 12000;
                wire.WriteTimeout = 12000;
                transcript.Add(new JObject { ["fromFlash"] = connected.Item2.DeepClone() });
                var detached = (JObject)connected.Item2["detached"];
                Assert.False((bool)detached["input"]["connected"]);
                return detached;
            }
            using var owner = new GuardianForm();
            using var controller = new WorldCompositorController(owner, owner, () => IntPtr.Zero, () => false,
                _ => {}, project, () => false, _ => {});
            controller.UpdatePresentationDemand(true, "native_pause_replay");
            var sent = new List<JObject>();
            int epoch = 1;
            var pause = new CaptureRecoveryPause(() => epoch, (message, _) => {
                sent.Add(JObject.Parse(message.TrimEnd('\0')));
                return true;
            });
            controller.ConfigureCaptureRecoveryPause(pause);
            void Set(string field, object value) => typeof(WorldCompositorController)
                .GetField(field, BindingFlags.NonPublic | BindingFlags.Instance).SetValue(controller, value);
            void Scene(long scene) {
                var payload = JObject.Parse("{\"version\":1,\"sequence\":1,\"ready\":true,\"paused\":false,\"immediate\":true,\"sourceNeutral\":true,\"mode\":\"光照\",\"light\":3.2,\"parameters\":[1,1,1,1,0,0,0,0]}");
                payload["scene"] = scene;
                Assert.True(WorldLightingFrame.TryParse(payload, out var frame));
                Set("_frame", frame);
            }
            long scene = (long)hello["scene"];
            player.Refresh();
            Assert.NotEqual(IntPtr.Zero, player.MainWindowHandle);
            Set("_flash", player.MainWindowHandle);
            Set("_active", true);
            Scene(scene);
            controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, false);
            Send(Assert.Single(sent));
            var hold = (JObject)Receive("ack")["payload"];
            Assert.True(pause.Accept(hold));
            controller.EndCaptureWait();
            var delayed = sent[1];
            Assert.False((bool)delayed["hold"]);
            Send(new JObject { ["fixture"] = "advance" });
            var next = (JObject)Receive("advance")["value"];
            Assert.Equal(scene + 1, (long)next["capture"]["currentScene"]);
            Assert.Equal((string)hold["claim"], (string)next["capture"]["claim"]);
            Assert.True((bool)next["effective"]);
            Assert.Equal((long)hold["effectiveGameFrame"], (long)next["clocks"]["gameFrame"]);
            Scene(scene + 1);
            controller.BeginCaptureWait(CaptureWaitReason.ScenePresentation, false);
            controller.EndCaptureWait();
            Assert.Equal(2, sent.Count);
            Assert.Equal("None", (string)JObject.FromObject(controller.PauseDiagnostics())["waitReason"]);
            Send(delayed);
            var released = (JObject)Receive("ack")["payload"];
            Assert.Equal("", (string)released["claim"]);
            Assert.False((bool)released["paused"]);
            Assert.True((long)released["effectiveGameFrame"] > (long)hold["effectiveGameFrame"]);
            // Deliberately lose only the first ACK. The normal Host retry must not ask for another Hold.
            pause.Pump(double.MaxValue);
            Assert.Equal(3, sent.Count);
            Assert.True(JToken.DeepEquals(delayed, sent[2]));
            Send(sent[2]);
            Assert.True(pause.Accept((JObject)Receive("ack")["payload"]));
            Send(new JObject { ["fixture"] = "sample" });
            var after = Receive("sample")["value"];
            Assert.Equal(0, (int)after["pause"]["total"]);
            Assert.Equal(scene, (long)after["capture"]["prior"]["scene"]);
            Assert.False((bool)after["effective"]);
            // Reconnect with a real TCP/Flash detach while an exact claim is held.
            controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, false);
            Send(sent[^1]);
            var first = (JObject)Receive("ack")["payload"];
            Assert.True(pause.Accept(first));
            epoch = 0;
            var duringDetach = Reconnect();
            Assert.Equal((string)first["claim"], (string)duringDetach["capture"]["claim"]);
            Assert.True((bool)duringDetach["effective"]);
            epoch = 2;
            controller.BeginCaptureWait(CaptureWaitReason.GeometryInvalid, false);
            Send(sent[^1]);
            var taken = (JObject)Receive("ack")["payload"];
            Assert.Equal(2, (int)taken["connection"]);
            Assert.True((long)taken["operation"] > (long)first["operation"]);
            Assert.Equal((string)first["claim"], (string)taken["claim"]);
            Assert.False(pause.Accept(first));
            Assert.True(pause.Accept(taken));
            controller.EndCaptureWait();
            Send(sent[^1]);
            var lost = (JObject)Receive("ack")["payload"];
            Assert.False((bool)lost["paused"]);
            Send(new JObject { ["fixture"] = "advance" });
            Receive("advance");
            Send(new JObject { ["fixture"] = "advance" });
            var advanced = Receive("advance")["value"];
            Assert.Equal(scene + 3, (long)advanced["capture"]["currentScene"]);
            epoch = 0;
            var releasedAtDetach = Reconnect();
            Assert.Equal(0, (int)releasedAtDetach["pause"]["total"]);
            epoch = 3;
            pause.Pump(double.MaxValue);
            Assert.False(pause.Accept(lost));
            Send(sent[^1]);
            var confirmed = (JObject)Receive("ack")["payload"];
            Assert.Equal(3, (int)confirmed["connection"]);
            Assert.Equal((long)lost["operation"], (long)confirmed["operation"]);
            Assert.False((bool)confirmed["hold"]);
            Assert.True(pause.Accept(confirmed));
            Send(new JObject { ["fixture"] = "finish" });
        } finally {
            peer?.Dispose();
            budget.Cancel();
            await accept.ConfigureAwait(false);
            if (!player.HasExited && (!player.CloseMainWindow() || !player.WaitForExit(3000)))
                if (!player.HasExited) player.Kill(); // Only the exact standalone fixture just started above.
            string proof = Environment.GetEnvironmentVariable("CF7_CAPTURE_PAUSE_PROOF");
            if (!string.IsNullOrEmpty(proof)) {
                var core = typeof(GuardianForm).Assembly.Location;
                File.WriteAllText(proof, new JObject {
                    ["swf"] = swf, ["swfSha256"] = Convert.ToHexString(SHA256.HashData(movie)),
                    ["core"] = core, ["coreSha256"] = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(core))),
                    ["projector"] = projector, ["projectorSha256"] = Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(projector))),
                    ["transport"] = "loopback XMLSocket", ["events"] = transcript
                }.ToString(Formatting.Indented), Utf8);
            }
        }
    }
}
