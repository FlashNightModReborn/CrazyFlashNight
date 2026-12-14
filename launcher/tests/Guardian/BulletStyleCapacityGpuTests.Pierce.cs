using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed partial class BulletStyleCapacityGpuTests
{
    [SharedWorldGpuFact]
    public void PierceFlights_ReplayPublishedWeaponsFromFlashThroughNativeDraw()
    {
        // Feed the unmodified F5 payloads from run-pierce-bullet-tests.ps1.
        string trace = Environment.GetEnvironmentVariable("CF7_TEST_PIERCE_TRACE")
            ?? throw new InvalidOperationException("Set CF7_TEST_PIERCE_TRACE to the fresh Flash trace.");
        string[] packets = File.ReadLines(trace).Where(line => line.StartsWith("PierceFlight ", StringComparison.Ordinal))
            .Select(line => line["PierceFlight ".Length..].TrimEnd()).ToArray();
        Assert.Equal(3, packets.Length);
        string root = RequiredDirectory("CF7_TEST_PIERCE_ROOT");
        var catalog = BulletVisualCatalog.Load(root);
        string module = CandidateModule();
        RunOnSource(async (source, target) =>
        {
            using var gallery = new Gallery(module, catalog, source, target);
            await gallery.Start();
            var rows = new List<object>();
            byte[] previous = null;
            foreach (string payload in packets)
            {
                Assert.True(BulletVisualWireQ2.TryParse(payload, catalog.Styles.Count, out var frame));
                Assert.Equal(16, frame.NormalCount);
                gallery.Submit(payload, $"1|40|{frame.SnapshotSequence}|{frame.Frame}");
                byte[] image = null;
                await gallery.ReadPixels(frame.Epoch, frame.Frame, 16, 0, 40, pixels =>
                {
                    image = (byte[])pixels.Clone();
                    return 0;
                });
                for (int i = 0; i < frame.NormalCount; i++)
                {
                    var item = frame.InstanceAt(i);
                    int column = i % 4;
                    Assert.Equal(new[] { 2, 15, 16, 2 }[column], item.Style);
                    Assert.Equal(80 + column * 245, item.X);
                    Assert.Equal(80 + i / 4 * 135, item.Y);
                    int cold = 0, hot = 0, visible = 0, moving = 0;
                    for (int y = (int)item.Y - 14; y <= item.Y + 14; y++)
                    for (int x = (int)item.X - 24; x < item.X + 96; x++)
                    {
                        int p = (StageWidth * y + x) * 4;
                        int b = image[p], g = image[p + 1], r = image[p + 2];
                        if (b - r > 60) cold++;
                        if (r - b > 60) hot++;
                        if (g > 100) visible++;
                        if (previous != null && (Math.Abs(previous[p] - b) + Math.Abs(previous[p + 1] - g)
                            + Math.Abs(previous[p + 2] - r)) > 30) moving++;
                    }
                    Assert.True(visible > 30, $"invisible row {i}, frame {frame.Frame}");
                    Assert.Equal(column == 1, cold > 30);
                    Assert.Equal(column == 2, hot > 30);
                    if (previous != null) Assert.Equal(column is 1 or 2, moving > 8);
                    rows.Add(new { frame.Frame, i, item.Style, cold, hot, visible, moving });
                }
                previous = image;
                string output = Environment.GetEnvironmentVariable("CF7_TEST_PROJECTILE_GALLERY_EVIDENCE");
                if (!string.IsNullOrWhiteSpace(output))
                {
                    using var bitmap = new Bitmap(StageWidth, StageHeight, PixelFormat.Format32bppRgb);
                    var data = bitmap.LockBits(new Rectangle(0, 0, StageWidth, StageHeight),
                        ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
                    try { Marshal.Copy(image, 0, data.Scan0, image.Length); }
                    finally { bitmap.UnlockBits(data); }
                    bitmap.Save(Path.ChangeExtension(output, $"{frame.Frame}.png"), ImageFormat.Png);
                }
            }
            Assert.Empty(gallery.Rejections);
            Assert.Equal(3, gallery.Submitted);
            WriteEvidence(new { module, nativeSha256 = Hash(module), catalog.Sha256, gallery.Adapter, traceSha256 = Hash(trace), rows });
        });
    }
}
