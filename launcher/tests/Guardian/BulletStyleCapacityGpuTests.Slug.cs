using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text.Json;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed partial class BulletStyleCapacityGpuTests
{
    [SharedWorldGpuFact]
    public void SlugStages_ReadBackFiveExportedFramesAtNoncontiguousQ2Slots()
    {
        string root = RequiredDirectory("CF7_TEST_SLUG_GALLERY");
        var catalog = BulletVisualCatalog.Load(root);
        using var expected = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, "expected.json")));
        using var packets = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, "cases.json")));
        var styles = expected.RootElement.GetProperty("slots").EnumerateArray()
            .Select(row => row.GetProperty("style").GetInt32()).ToArray();
        Assert.Equal(new[] {16, 63, 127, 223, 255}, styles);
        Assert.Equal(expected.RootElement.GetProperty("catalog_sha256").GetString(), catalog.Sha256, true);
        string module = CandidateModule();
        RunOnSource(async (source, target) =>
        {
            using var gallery = new Gallery(module, catalog, source, target);
            await gallery.Start();
            using var full = new WorkerProjectionTests.Fixture(none: false, bulletDigest: catalog.Sha256, generation: Generation);
            full.Install();
            Assert.False(full.Projection.IsNone("ordinaryBullet", Generation));
            gallery.UseProjection(full.Projection);
            var rows = new List<object>();
            Point witness = default;
            foreach (var test in packets.RootElement.EnumerateArray())
            {
                int frame = test.GetProperty("frame").GetInt32();
                int count = test.GetProperty("count").GetInt32();
                int mask = test.GetProperty("mask").GetInt32();
                var points = test.GetProperty("samples").EnumerateArray().Select(point => new
                {
                    X = point[0].GetInt32(), Y = point[1].GetInt32(),
                    Color = Color.FromArgb(point[2].GetInt32(), point[3].GetInt32(), point[4].GetInt32())
                }).ToArray();
                Assert.Equal(count * 8, points.Length);
                witness = new Point(points[4].X, points[4].Y);
                gallery.Submit(test.GetProperty("ordinary").GetString(), test.GetProperty("chain").GetString());
                int maximum = await gallery.ReadPixels(7, frame, count, 0, 40, pixels =>
                    points.Max(point => PixelError(pixels, point.X, point.Y, point.Color, 1f)));
                rows.Add(new { frame, mask, count, maximum });
            }
            // Keeping the previous frozen pose for the next source tick requires
            // a matching snapshot, even when the five resource slots are unchanged.
            await gallery.ReadWithoutMatches(7, 621, witness.X, witness.Y);
            gallery.ResetScene();
            gallery.Submit("Q2|1|7|50|622|1|0|R;255,512,275", "1|40|50|622");
            Assert.Equal(21, gallery.Submitted);
            gallery.Submit("Q2|1|8|1|622|0|0|R", "1|41|1|622");
            await gallery.ReadPixels(8, 622, 0, 0, 41, pixels => PixelError(pixels, witness.X, witness.Y, Backdrop, 0f));
            Assert.Empty(gallery.Rejections);
            using var mixedDigest = new WorkerProjectionTests.Fixture(bulletDigest: catalog.Sha256, generation: Generation + 1);
            var wrong = mixedDigest.Prepared();
            wrong["catalogBindings"]["bulletStyles"] = "sha256:" + new string('0', 64);
            Assert.Null(mixedDigest.Projection.Prepared(wrong, Generation + 1));
            Assert.Single(mixedDigest.Faults);
            using var none = new WorkerProjectionTests.Fixture(bulletDigest: catalog.Sha256, generation: Generation + 1);
            none.Install();
            Assert.True(none.Projection.IsNone("ordinaryBullet", Generation + 1));
            gallery.UseProjection(none.Projection);
            gallery.Submit("Q2|1|9|1|623|1|0|R;255,512,275", "1|42|1|623", Generation + 1);
            Assert.Equal("unexpected_projection_after_none:ordinaryBullet", Assert.Single(none.Faults));
            Assert.Equal(22, gallery.Submitted);
            await gallery.ReadWithoutMatches(9, 623, witness.X, witness.Y);
            WriteEvidence(new { module, nativeSha256 = Hash(module), catalogSha256 = catalog.Sha256, styles,
                pngSha256 = Hash(Path.Combine(root, BulletVisualCatalog.AtlasPath)), adapter = gallery.Adapter, rows,
                full = full.Projection.IsReady, none = none.Faults[0], mixedDigest = mixedDigest.Faults[0] });
        });
    }

}
