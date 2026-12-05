using System;
using System.Diagnostics;
using System.IO;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed partial class BulletStyleCapacityGpuTests
{
    [SharedWorldGpuFact]
    public void Capacity256Atlas_DecodesUploadsReplacesAndRejectsBeyondBudget()
    {
        string root = RequiredDirectory("CF7_TEST_PROJECTILE_ATLAS2048");
        string compactRoot = RequiredDirectory("CF7_TEST_PROJECTILE_GALLERY");
        string module = CandidateModule();
        using var process = Process.GetCurrentProcess();
        long baselineBytes = PrivateBytes();
        string atlasPath = Path.Combine(root, BulletVisualCatalog.AtlasPath);
        long pngBytes = new FileInfo(atlasPath).Length;
        Assert.InRange(pngBytes, 16L * 1024 * 1024, 17L * 1024 * 1024);
        var large = BulletVisualCatalog.Load(root);
        Assert.Equal(256, large.Styles.Count);
        Assert.Equal((2048, 2048, 16 * 1024 * 1024),
            (large.AtlasWidth, large.AtlasHeight, large.AtlasBgraPremultiplied.Length));
        long decodedBytes = PrivateBytes();
        var compact = BulletVisualCatalog.Load(compactRoot);
        object memory = null;
        RunOnSource(async (source, target) =>
        {
            using var gallery = new Gallery(module, large, source, target);
            await gallery.Start();
            long loadedBytes = PrivateBytes();
            gallery.RejectOverwideAtlas();
            await gallery.ReplaceCatalog(compact);
            long replacedBytes = PrivateBytes();
            var counts = gallery.Counters();
            memory = new { loadedBytes, replacedBytes, counts.Received, counts.Presented, counts.FeatureLevel,
                gallery.Adapter };
        });
        long stoppedBytes = PrivateBytes();
        WriteEvidence(new { module, nativeSha256 = Hash(module), pngBytes, pngSha256 = Hash(atlasPath),
            large.AtlasWidth, large.AtlasHeight, decodedBgraBytes = large.AtlasBgraPremultiplied.Length,
            baselineBytes, decodedBytes, stoppedBytes, memory });
        return;

        long PrivateBytes()
        {
            process.Refresh();
            return process.PrivateMemorySize64;
        }
    }
}
