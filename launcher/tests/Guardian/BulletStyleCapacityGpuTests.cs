using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.ExceptionServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.ArenaWorker;
using CF7Launcher.Bus;
using CF7Launcher.Guardian.WorldCompositor;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed partial class BulletStyleCapacityGpuTests
{
    private const int StageWidth = 1024, StageHeight = 576;
    private static readonly Color Backdrop = Color.FromArgb(18, 24, 35);
    private const int Generation = 3;

    [SharedWorldGpuFact]
    public void Capacity256Gallery_AllSlotsMasksMixedReadback()
    {
        string root = RequiredDirectory("CF7_TEST_PROJECTILE_GALLERY");
        var catalog = BulletVisualCatalog.Load(root);
        Assert.Equal(BulletVisualCatalog.StyleCapacity, catalog.Styles.Count);
        using var expected = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, "expected.json")));
        using var packets = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, "packets.json")));
        Assert.Equal(expected.RootElement.GetProperty("catalog_sha256").GetString(), catalog.Sha256, true);
        var swatches = expected.RootElement.GetProperty("swatches").EnumerateArray().Select(row =>
        {
            var rgba = row.GetProperty("center_rgba");
            var point = row.GetProperty("world_center");
            return new Swatch(row.GetProperty("style").GetInt32(), point[0].GetInt32(), point[1].GetInt32(),
                Color.FromArgb(rgba[3].GetInt32(), rgba[0].GetInt32(), rgba[1].GetInt32(), rgba[2].GetInt32()));
        }).ToArray();
        Assert.Equal(Enumerable.Range(0, 256), swatches.Select(swatch => swatch.Style));
        Assert.Equal(256, swatches.Select(swatch => swatch.Color).Distinct().Count());
        string module = CandidateModule();
        RunOnSource(async (source, target) =>
        {
            using var gallery = new Gallery(module, catalog, source, target);
            await gallery.Start();
            var rows = new List<object>();
            foreach (var row in packets.RootElement.GetProperty("f5_masks").EnumerateArray())
            {
                int mask = row.GetProperty("mask").GetInt32();
                string payload = Retag(row.GetProperty("payload").GetString(), 2 + mask, 500 + mask);
                gallery.Submit(payload, $"1|40|{mask + 1}|{500 + mask}");
                int maximum = await gallery.ReadPixels(7, 500 + mask, 256, 0, 40, (pixels) =>
                    SwatchError(pixels, swatches, 0, (mask & 8) == 0 ? 1f : .375f));
                rows.Add(new { mask, count = swatches.Length, maximum });
            }
            var mixed = packets.RootElement.GetProperty("mixed");
            string mixedOrdinary = Retag(mixed.GetProperty("f5").GetString(), 18, 516);
            string mixedChain = mixed.GetProperty("f8").GetString().Replace("1|41|1|500;", "1|41|1|516;", StringComparison.Ordinal);
            gallery.Submit(mixedOrdinary, mixedChain);
            int mixedMaximum = await gallery.ReadPixels(7, 516, 256, 256, 41, pixels =>
                Math.Max(SwatchError(pixels, swatches, -12, 1f), SwatchError(pixels, swatches, 12, 1f)));
            gallery.Submit("Q2|1|6|100|517|0|0|R", "1|40|500|517;bad_body");
            gallery.Submit("Q2|1|8|1|517|0|0|R", "1|42|1|517;bad_body", Generation - 1);
            Assert.Equal(17, gallery.Submitted);
            Assert.Empty(gallery.Rejections);

            gallery.Submit("Q2|1|7|19|517|0|0|R", "1|42|1|517");
            await gallery.ReadPixels(7, 517, 0, 0, 42, pixels =>
                Math.Max(SwatchError(pixels, swatches, -12, 0f), SwatchError(pixels, swatches, 12, 0f)));
            var full = packets.RootElement.GetProperty("full_chain");
            string fullChain = full.GetProperty("f8").GetString().Replace("1|42|1|501;", "1|43|1|518;", StringComparison.Ordinal);
            string ordinaryRows = string.Join(";", Enumerable.Range(0, 1024)
                .Select(i => FormattableString.Invariant($"{i % 256},{swatches[i % 256].X - 12},{swatches[i % 256].Y}")));
            gallery.Submit("Q2|1|7|20|518|1024|0|R;" + ordinaryRows, fullChain);
            int fullMaximum = await gallery.ReadPixels(7, 518, 1024, 15360, 43, pixels =>
                Math.Max(SwatchError(pixels, swatches, -12, 1f), SwatchError(pixels, swatches, 12, 1f)));
            gallery.Submit("Q2|1|7|21|519|1025|0|R;" + ordinaryRows + ";255,44,18", "1|44|1|519");
            Assert.NotEmpty(gallery.Rejections);
            Assert.Equal(19, gallery.Submitted);
            WriteEvidence(new { module, nativeSha256 = Hash(module), catalogSha256 = catalog.Sha256,
                pngSha256 = Hash(Path.Combine(root, BulletVisualCatalog.AtlasPath)), adapter = gallery.Adapter,
                rows, bounds = new { ordinary = 1024, chain = 15360, total = 16384 },
                mixed = new { tick = 516, ordinaryEpoch = 7, chainEpoch = 41, mixedMaximum }, fullMaximum });
        });
    }

    [SharedWorldGpuFact]
    public void Capacity256Pairing_RejectsBothAbiDirectionsAndCapsVersions()
    {
        string candidateNative = CandidateModule();
        string candidateRuntime = Path.GetDirectoryName(candidateNative);
        string previousRuntime = RequiredDirectory("CF7_TEST_PROJECTILE_ABI12_RUNTIME");
        const string coreName = "CRAZYFLASHER7MercenaryEmpire.Core.dll";
        string script = FindFixture("projectile-abi-mismatch-child.ps1");
        string newWithOld = PairingChild(script, Path.Combine(candidateRuntime, coreName),
            Path.Combine(previousRuntime, NativeCompositorSession.ModuleName));
        string oldWithNew = PairingChild(script, Path.Combine(previousRuntime, coreName), candidateNative);
        Assert.NotEqual(newWithOld, oldWithNew);
        string caps1Trace = File.ReadAllText(Environment.GetEnvironmentVariable("CF7_TEST_PROJECTILE_CAPS1_TRACE")
            ?? throw new InvalidOperationException("Missing ABI13 SWF rejection trace"));
        string caps2Trace = File.ReadAllText(Environment.GetEnvironmentVariable("CF7_TEST_PROJECTILE_CAPS2_TRACE")
            ?? throw new InvalidOperationException("Missing ABI12 SWF rejection trace"));
        Assert.Contains("[Q2_CAPS] version=1 ordinary=Vbullet|caps_invalid chain=Vchain|caps_invalid", caps1Trace);
        Assert.Contains("[CAPS1_PAIRING] incoming=2 ordinary=Vbullet|caps_invalid chain=Vchain|caps_invalid", caps2Trace);
        Console.WriteLine(newWithOld);
        Console.WriteLine(oldWithNew);
    }

    private static string FindFixture(string filename)
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder != null; folder = folder.Parent)
        {
            string file = Path.Combine(folder.FullName, "launcher", "tests", "fixtures", filename);
            if (File.Exists(file)) return file;
        }
        throw new FileNotFoundException(filename);
    }

    private static string PairingChild(string script, string core, string module)
    {
        var start = new ProcessStartInfo("pwsh")
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        foreach (string arg in new[] { "-NoProfile", "-NonInteractive", "-File", script, "-Core", core, "-Native", module })
            start.ArgumentList.Add(arg);
        using var child = Process.Start(start) ?? throw new InvalidOperationException("Could not start ABI pairing subprocess");
        var standard = child.StandardOutput.ReadToEndAsync();
        var errors = child.StandardError.ReadToEndAsync();
        if (!child.WaitForExit(20000))
        {
            child.Kill();
            throw new TimeoutException("ABI pairing subprocess");
        }
        string output = standard.GetAwaiter().GetResult();
        Assert.True(child.ExitCode == 0, output + errors.GetAwaiter().GetResult());
        Assert.StartsWith("abi_rejected pid=", output);
        return output.Trim();
    }

    private static string Retag(string payload, int sequence, int frame)
    {
        int end = payload.IndexOf(';');
        var head = payload[..end].Split('|');
        head[3] = sequence.ToString(System.Globalization.CultureInfo.InvariantCulture);
        head[4] = frame.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return string.Join("|", head) + payload[end..];
    }

    private static int SwatchError(byte[] pixels, Swatch[] swatches, int xOffset, float opacity) =>
        swatches.Max(swatch => PixelError(pixels, swatch.X + xOffset, swatch.Y, swatch.Color, opacity));

    private static int PixelError(byte[] pixels, int x, int y, Color color, float opacity)
    {
        static int Difference(byte actual, byte front, byte back, float alpha) =>
            Math.Abs(actual - (int)Math.Round(front * alpha + back * (1f - alpha)));
        int index = (y * StageWidth + x) * 4;
        return Math.Max(Difference(pixels[index], color.B, Backdrop.B, opacity),
            Math.Max(Difference(pixels[index + 1], color.G, Backdrop.G, opacity),
                Difference(pixels[index + 2], color.R, Backdrop.R, opacity)));
    }

    private static void RunOnSource(Func<FrameSource, QuietForm, Task> test)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Exception failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                using var source = new FrameSource { Text = "CF7 projectile gallery source" };
                using var target = new QuietForm { Text = "CF7 projectile gallery output", Location = new Point(48, 48) };
                source.Shown += async (_, _) =>
                {
                    try { target.Show(); await test(source, target); }
                    catch (Exception error) { failure = error; }
                    finally { target.Close(); source.Close(); }
                };
                Application.Run(source);
            }
            catch (Exception error) { failure = error; }
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        Assert.True(thread.Join(TimeSpan.FromSeconds(155)), "Projectile style gallery timed out.");
        if (failure != null) ExceptionDispatchInfo.Capture(failure).Throw();
    }

    private static string CandidateModule()
    {
        string candidate = RequiredDirectory("CF7_TEST_SHARED_WORLD_CANDIDATE");
        string module = Path.Combine(candidate, "runtime", NativeCompositorSession.ModuleName);
        var row = File.ReadLines(Path.Combine(candidate, "runtime", "cf7-runtime-manifest.tsv"))
            .Select(line => line.Split('\t')).Single(parts => parts.Length == 4 && parts[0] == "file"
                && parts[1] == "runtime/" + NativeCompositorSession.ModuleName);
        Assert.Equal(row[3], Hash(module), true);
        return module;
    }

    private static string Hash(string path) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path)));

    private static string RequiredDirectory(string name) =>
        Path.GetFullPath(Environment.GetEnvironmentVariable(name) ?? throw new InvalidOperationException(name + " is required"));

    private static void WriteEvidence(object evidence)
    {
        string output = Environment.GetEnvironmentVariable("CF7_TEST_PROJECTILE_GALLERY_EVIDENCE");
        if (output != null) File.WriteAllText(output, JsonSerializer.Serialize(evidence, new JsonSerializerOptions { WriteIndented = true }));
    }

    private sealed record Swatch(int Style, int X, int Y, Color Color);

    private sealed class Gallery : IDisposable
    {
        private readonly FrameSource source;
        private readonly NativeCompositorSession session;
        private readonly BulletVisualCatalog catalog;
        private readonly FrameTask consumer = new(null, null);
        private readonly byte[] pixels = new byte[StageWidth * StageHeight * 4];
        private BulletVisualFrame last;
        internal int Submitted { get; private set; }
        internal List<ProjectileFrameRejection> Rejections { get; } = new();
        internal string Adapter => session.Read().Adapter;

        internal Gallery(string module, BulletVisualCatalog catalog, FrameSource source, Form target)
        {
            this.source = source;
            this.catalog = catalog;
            session = new NativeCompositorSession(module, source.Handle, (uint)Environment.ProcessId, target.Handle);
            consumer.ConfigureBulletVisualShadow(catalog);
            consumer.ConfigureProjectileVisuals(catalog);
            consumer.BulletVisualRejected = Rejections.Add;
            consumer.ChainVisualRejected = Rejections.Add;
            JObject offer = null;
            var wire = new VisualWireNegotiator(true, (value, _) => { offer = JObject.Parse(value.TrimEnd('\0')); return true; });
            wire.Ready(Generation);
            var select = new JObject { ["task"] = "visual_wire_select", ["version"] = 1, ["token"] = offer["token"],
                ["offerId"] = 1, ["channels"] = new JObject { ["f5"] = "q2", ["scenePose"] = "legacy" }, ["f5QuantProfile"] = "none" };
            Assert.NotNull(wire.Select(select, Generation));
            consumer.SetVisualWire(wire);
            consumer.BulletVisualObserved = (frame, x, y, scale) =>
            {
                session.BulletFrame(frame, x, y, scale);
                last = frame;
                Submitted++;
            };
        }

        internal async Task Start()
        {
            session.Mode(0);
            await Until(() => session.Read().Presented > 0, "initial WGC frame", 15000);
            Assert.Equal(new Size(StageWidth, StageHeight), session.ReadCaptureSize());
            session.Viewport(new Rectangle(0, 0, StageWidth, StageHeight), 0);
            session.Matrix(new float[] { 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 });
            session.Postprocess(false, 0, false);
            session.BulletStyles(catalog);
            await Until(() => session.BulletResourcesReady, "gallery resource upload", 15000);
        }

        internal void Submit(string ordinary, string chain = null, int generation = Generation) =>
            consumer.HandleRaw("0|0|1", "", null, null, ordinary, generation, chainVisualPayload: chain);

        internal void ResetScene() => consumer.ResetProjectileScene();
        internal void UseProjection(WorkerProjectionNegotiator projection) => consumer.SetWorkerProjection(projection);

        internal (ulong Received, ulong Presented, uint FeatureLevel) Counters()
        {
            var value = session.Read();
            return (value.Received, value.Presented, value.FeatureLevel);
        }

        internal async Task ReplaceCatalog(BulletVisualCatalog next)
        {
            session.BulletStyles(next);
            await Until(() => session.BulletResourcesReady, "replacement gallery resource upload", 15000);
        }

        internal void RejectOverwideAtlas() => Assert.Throws<InvalidOperationException>(() =>
            session.BulletAtlas(new byte[2049 * 4], 2049, 1));

        internal async Task ReadWithoutMatches(int epoch, int frame, int x, int y)
        {
            source.DrawTag(epoch, frame);
            await Until(() =>
            {
                int result = session.GrabCompositeFrame(pixels, out int w, out int h);
                return result == NativeCompositorSession.GrabOk && w == StageWidth && h == StageHeight
                    && pixels[(7 * StageWidth + 7) * 4 + 2] == (byte)frame
                    && PixelError(pixels, x, y, Backdrop, 0f) <= 3;
            }, $"source {epoch}/{frame} with no matching projectile snapshot");
        }

        internal async Task<int> ReadPixels(int epoch, int frame, int ordinary, int chain, int chainEpoch, Func<byte[], int> error)
        {
            Assert.NotNull(last);
            Assert.Equal((epoch, frame, ordinary, chain, chainEpoch), (last.Epoch, last.Frame, last.NormalCount, last.ChainCount, last.ChainEpoch));
            if (chainEpoch >= 0) Assert.Equal(frame, last.ChainFrame);
            source.DrawTag(epoch, frame);
            int maximum = 255;
            await Until(() =>
            {
                int result = session.GrabCompositeFrame(pixels, out int w, out int h);
                if (result != NativeCompositorSession.GrabOk || w != StageWidth || h != StageHeight) return false;
                var sync = session.ReadBulletSync();
                if (sync.PresentedOrdinaryEpoch != epoch || sync.PresentedOrdinaryFrame != frame) return false;
                // An empty frame must also show the new source, in case old composites remain cached.
                int sourceWitness = (7 * StageWidth + 7) * 4;
                if (pixels[sourceWitness + 2] != (byte)frame) return false;
                maximum = error(pixels);
                return maximum <= 3;
            }, $"frame {epoch}/{frame}");
            return maximum;
        }

        public void Dispose()
        {
            consumer.Stop();
            session.Dispose();
        }

        private static async Task Until(Func<bool> ready, string step, int timeout = 7000)
        {
            var watch = Stopwatch.StartNew();
            while (!ready())
            {
                if (watch.ElapsedMilliseconds >= timeout) throw new TimeoutException(step);
                await Task.Delay(10);
            }
        }
    }

    private class QuietForm : Form
    {
        internal QuietForm()
        {
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(StageWidth, StageHeight);
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(24, 24);
            ShowInTaskbar = false;
        }
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams
        {
            get { var value = base.CreateParams; value.ExStyle |= 0x08000080; return value; }
        }
    }

    private sealed class FrameSource : QuietForm
    {
        private int epoch, frame;
        internal FrameSource() { DoubleBuffered = true; }
        internal void DrawTag(int newEpoch, int newFrame) { epoch = newEpoch; frame = newFrame; Refresh(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Backdrop);
            int lo = frame & 255, mid = (frame >> 8) & 255, hi = (frame >> 16) & 255;
            int lowEpoch = epoch & 255, highEpoch = (epoch >> 8) & 255;
            var colors = new[] { Color.FromArgb(0x13, 0x57, 0x9B), Color.FromArgb(lo, mid, hi),
                Color.FromArgb(lowEpoch, highEpoch, (lo + mid + hi + lowEpoch + highEpoch + 167) & 255),
                Color.FromArgb(255 - lo, 255 - mid, 255 - hi) };
            for (int i = 0; i < colors.Length; i++)
                using (var brush = new SolidBrush(colors[i])) e.Graphics.FillRectangle(brush, i * 16, 560, 16, 16);
            using var witness = new SolidBrush(Color.FromArgb(lo, 126, 83));
            e.Graphics.FillRectangle(witness, 3, 3, 9, 9);
        }
    }
}
