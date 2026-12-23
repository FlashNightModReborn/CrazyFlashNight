#nullable enable
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Fonts;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.Hud.PlayerInfo;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian.Hud.PlayerInfo;

public sealed class PlayerHudBuffIconTests
{
    [Fact]
    public void AllManifestBuffIconsDecodeCleanlyAtHudSizes()
        => AssertIconsDecode(BuffIconsDir(RepoRoot()));

    private static void AssertIconsDecode(string dir)
    {
        var keys = ManifestKeys(dir);

        using var cache = PlayerHudIconCache.TryCreate(dir);
        Assert.NotNull(cache);

        foreach (var size in new[] { 24, 45, 64 })
        {
            foreach (var key in keys)
            {
                var bitmap = cache!.TryGet(key, size);
                Assert.NotNull(bitmap);
                Assert.Equal(size, bitmap!.Width);
                Assert.Equal(size, bitmap.Height);
                // Authored stencil cutouts may include the center. A declared
                // icon must contribute some visible pixels at each HUD size.
                Assert.True(HasVisiblePixel(bitmap), $"Buff icon '{key}' at {size}px has no visible pixels");
            }
        }
        Assert.Null(cache!.TryGet("nonexistent_buff_icon_key", 32));
    }

    private static bool HasVisiblePixel(Bitmap bitmap)
    {
        for (int y = 0; y < bitmap.Height; y++)
            for (int x = 0; x < bitmap.Width; x++)
                if (bitmap.GetPixel(x, y).A > 0) return true;
        return false;
    }

    [Fact]
    public void HollowAuthoredIconPassesRealCacheButEmptyOrBrokenArtFails()
    {
        var dir = Directory.CreateTempSubdirectory("cfn-buff-hollow-").FullName;
        try
        {
            const string key = "ci_hollow", imageName = "hollow.png";
            var imagePath = Path.Combine(dir, imageName);
            File.WriteAllText(Path.Combine(dir, "manifest.json"), new JObject
            {
                ["_meta"] = new JObject { ["count"] = 1 },
                [key] = new JObject { ["f1"] = imageName }
            }.ToString());
            // Independent hand-drawn stencil, not an expected image generated
            // by the cache. The central cutout is deliberate authored content.
            using (var image = new Bitmap(128, 128, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(image))
                {
                    g.Clear(Color.Transparent);
                    using var shape = new GraphicsPath(FillMode.Alternate);
                    shape.AddPolygon(new[] { new Point(64, 14), new Point(102, 36), new Point(102, 80),
                        new Point(64, 102), new Point(26, 80), new Point(26, 36) });
                    shape.AddPolygon(new[] { new Point(64, 34), new Point(84, 46), new Point(84, 70),
                        new Point(64, 82), new Point(44, 70), new Point(44, 46) });
                    using var ink = new SolidBrush(Color.FromArgb(255, 61, 213, 255));
                    g.FillPath(ink, shape);
                }
                image.Save(imagePath, ImageFormat.Png);
            }
            using (var cache = PlayerHudIconCache.TryCreate(dir))
            {
                Assert.NotNull(cache);
                foreach (var size in new[] { 24, 45, 64 })
                {
                    var bitmap = cache!.TryGet(key, size);
                    Assert.NotNull(bitmap);
                    Assert.Equal((byte)0, bitmap!.GetPixel(size / 2, size / 2).A);
                    // Frozen #552 counterexample: replay the former center gate
                    // only on this explicit fixture, never on live artwork.
                    Assert.ThrowsAny<Xunit.Sdk.XunitException>(() =>
                        Assert.True(bitmap.GetPixel(size / 2, size / 2).A > 0,
                            $"Buff icon '{key}' at {size}px has transparent center"));
                }
            }
            AssertIconsDecode(dir);

            using (var empty = new Bitmap(128, 128, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(empty)) g.Clear(Color.Transparent);
                empty.Save(imagePath, ImageFormat.Png);
            }
            var blank = Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => AssertIconsDecode(dir));
            Assert.Contains("no visible pixels", blank.Message);
            File.WriteAllBytes(imagePath, new byte[] { 0 });
            Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => AssertIconsDecode(dir));
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void AuthoredIconAdditionAndRemovalDecodeButBrokenArtStillFails()
    {
        var source = BuffIconsDir(RepoRoot());
        var dir = Directory.CreateTempSubdirectory("cfn-buff-authoring-").FullName;
        try
        {
            foreach (var file in Directory.EnumerateFiles(source))
                File.Copy(file, Path.Combine(dir, Path.GetFileName(file)));
            var fileName = Path.Combine(dir, "manifest.json");
            var original = JObject.Parse(File.ReadAllText(fileName));
            var authored = (JObject)original.DeepClone();
            var imageName = "ci-authored.png";
            using (var image = new Bitmap(2, 2))
            {
                using (var g = Graphics.FromImage(image)) g.Clear(Color.Orange);
                image.Save(Path.Combine(dir, imageName), ImageFormat.Png);
            }
            var addedKey = "ci_author_added_" + Guid.NewGuid().ToString("N");
            authored[addedKey] = new JObject { ["f1"] = imageName };
            authored["_meta"]!["count"] = authored.Properties().Count(p => p.Name != "_meta");
            File.WriteAllText(fileName, authored.ToString());
            AssertIconsDecode(dir);
            var reduced = (JObject)original.DeepClone();
            reduced.Properties().FirstOrDefault(p => p.Name != "_meta")?.Remove();
            reduced["_meta"]!["count"] = reduced.Properties().Count(p => p.Name != "_meta");
            File.WriteAllText(fileName, reduced.ToString());
            AssertIconsDecode(dir);
            File.WriteAllText(fileName, authored.ToString());
            File.WriteAllBytes(Path.Combine(dir, imageName), new byte[] { 0 });
            Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => AssertIconsDecode(dir));
        }
        finally { Directory.Delete(dir, true); }
    }

    // The manifest owns the authored roster; each declared resource must exist.
    // Real bitmap decoding/resizing remains in the Windows consumer test above.
    internal static string[] ManifestKeys(string dir)
    {
        var manifest = JObject.Parse(File.ReadAllText(Path.Combine(dir, "manifest.json")),
            new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
        var keys = manifest.Properties().Where(p => p.Name != "_meta").Select(p => p.Name).ToArray();
        Assert.Equal(manifest["_meta"]?.Value<int>("count"), (int?)keys.Length);
        var root = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        foreach (var key in keys)
        {
            var file = manifest[key]?.Value<string>("f1");
            Assert.False(string.IsNullOrWhiteSpace(file), $"Buff icon '{key}' has no f1 resource");
            var path = Path.GetFullPath(Path.Combine(dir, file!));
            Assert.True(path.StartsWith(root, StringComparison.OrdinalIgnoreCase), $"Buff icon '{key}' escapes its asset directory");
            Assert.True(File.Exists(path), $"Buff icon '{key}' references missing resource '{file}'");
        }
        return keys;
    }

    [Fact]
    public void ManifestRosterMayGrowAndShrinkButMissingResourcesOrDuplicateKeysFail()
    {
        var dir = Directory.CreateTempSubdirectory("cfn-buff-manifest-").FullName;
        try
        {
            // This fixture exercises only manifest ownership. Pixel decoding is
            // deliberately covered by AllManifestBuffIconsDecodeCleanlyAtHudSizes.
            File.WriteAllText(Path.Combine(dir, "authored.resource"), "manifest-only fixture");
            var manifest = JObject.Parse("{_meta:{count:1},first:{f1:'authored.resource'}}");
            var file = Path.Combine(dir, "manifest.json");
            void Save() => File.WriteAllText(file, manifest.ToString());
            Save(); Assert.Single(ManifestKeys(dir));
            manifest["second"] = new JObject { ["f1"] = "authored.resource" };
            manifest["_meta"]!["count"] = 2;
            Save(); Assert.Equal(2, ManifestKeys(dir).Length);
            manifest.Remove("first"); manifest["_meta"]!["count"] = 1;
            Save(); Assert.Single(ManifestKeys(dir));
            manifest["second"]!["f1"] = "missing.webp";
            Save();
            var missing = Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => ManifestKeys(dir));
            Assert.Contains("second", missing.Message); Assert.Contains("missing.webp", missing.Message);
            File.WriteAllText(file, "{_meta:{count:1},same:{f1:'authored.resource'},same:{f1:'authored.resource'}}");
            Assert.Throws<Newtonsoft.Json.JsonReaderException>(() => ManifestKeys(dir));
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void BuffWidgetDrawsIconArtAndRepaintsSingleCardOnIconChange() => Sta(() =>
    {
        const int width = 1920, height = 1080;
        var repoRoot = RepoRoot();
        RuntimeFontCatalog.Configure(repoRoot);
        using var anchor = new Panel { Size = new Size(width, height) };
        using var controller = new PlayerHudController(_ => true, () => true, action => action());
        using var widget = new PlayerHudBuffWidget(anchor, controller, BuffIconsDir(repoRoot));

        var packet = PlayerHudStateTests.Full();
        var cards = new JArray
        {
            new JObject
            {
                ["id"] = "atk", ["timed"] = true, ["total"] = 600, ["remaining"] = 580,
                ["icon"] = "buff_atk_damage",
                ["info"] = new JObject { ["name"] = "攻击强化", ["description"] = "伤害加成", ["polarity"] = "benefit", ["stacks"] = 0 }
            },
            new JObject
            {
                ["id"] = "combo", ["timed"] = true, ["total"] = 600, ["remaining"] = 560,
                ["icon"] = "buff_combo_blade",
                ["info"] = new JObject { ["name"] = "冷兵器连携", ["description"] = "连携层数", ["polarity"] = "benefit", ["stacks"] = 8 }
            }
        };
        packet["groups"]!["buffs"] = cards;
        int seq = 0;
        void Send()
        {
            packet["seq"] = ++seq;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(packet));
            Assert.Equal(seq, controller.State.Snapshot!.Sequence);
        }

        Send();
        var origin = anchor.PointToScreen(Point.Empty);
        var viewport = RightHudLayout.ViewportFromPanelSize(width, height);
        float scale = viewport.Height / 576f;

        using var retained = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
        void Render(Bitmap target, Rectangle[] rects)
        {
            using var dirty = new Region();
            dirty.MakeEmpty();
            foreach (var rect in rects)
            {
                var local = rect;
                local.Offset(-origin.X, -origin.Y);
                dirty.Union(local);
            }
            using var g = Graphics.FromImage(target);
            g.SetClip(dirty, CombineMode.Intersect);
            g.CompositingMode = CompositingMode.SourceCopy;
            g.FillRectangle(Brushes.Transparent, 0, 0, width, height);
            g.CompositingMode = CompositingMode.SourceOver;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            widget.Paint(g, 1, origin);
        }

        var fullRect = new[] { new Rectangle(origin, new Size(width, height)) };
        Render(retained, fullRect);

        // Verify orange plate artwork is rendered inside slot 0
        var slot0 = PlayerHudBuffWidget.SlotRect(0);
        int left = viewport.Left + (int)Math.Ceiling((slot0.Left + 3f) * scale);
        int right = viewport.Left + (int)Math.Floor((slot0.Right - 3f) * scale);
        int top = viewport.Top + (int)Math.Ceiling((slot0.Top + 3f) * scale);
        int bottom = viewport.Top + (int)Math.Floor((slot0.Bottom - 6f) * scale);
        int orangePixels = 0;
        for (int y = top; y < bottom; y++)
            for (int x = left; x < right; x++)
            {
                var c = retained.GetPixel(x, y);
                if (c.A > 200 && c.R > 120 && c.R > c.B + 25) orangePixels++;
            }
        Assert.True(orangePixels > 40, $"Expected orange icon pixels in slot 0, got {orangePixels}");

        EventArgs? damage = null;
        widget.RepaintRequested += (_, args) => damage = args;

        void VerifySingleCardChange(Action mutate)
        {
            damage = null;
            mutate();
            Send();
            var regions = Assert.IsType<HudRepaintRegions>(damage);
            Assert.Single(regions.Bounds);
            Render(retained, regions.Bounds);
            using var reference = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
            Render(reference, fullRect);
            var actualBytes = Pixels(retained);
            var refBytes = Pixels(reference);
            Assert.Equal(refBytes.Length, actualBytes.Length);
            for (int i = 0; i < actualBytes.Length; i++)
                Assert.True(actualBytes[i] == refBytes[i], $"Pixel mismatch at byte {i} on packet {seq}");
        }

        VerifySingleCardChange(() => cards[1]["icon"] = "buff_combo_blade_detonate");
        VerifySingleCardChange(() => cards[1]["icon"] = "");
    });

    [Fact]
    public void RenderShowcasePreviewWhenRequested()
    {
        var outPath = Environment.GetEnvironmentVariable("CF7_BUFF_ICON_PREVIEW_PATH");
        if (string.IsNullOrWhiteSpace(outPath)) return;

        Sta(() =>
        {
            const int width = 1920, height = 1080;
            var repoRoot = RepoRoot();
            RuntimeFontCatalog.Configure(repoRoot);
            using var anchor = new Panel { Size = new Size(width, height) };
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var widget = new PlayerHudBuffWidget(anchor, controller, BuffIconsDir(repoRoot));

            var packet = PlayerHudStateTests.Full();
            var cards = new JArray
            {
                Card("c01", "buff_atk_damage", "伤害强化", "benefit", 0, 1800, 900, source: new JObject { ["kind"] = "drug", ["key"] = "强化剂", ["slot"] = 5 }),
                Card("c02", "buff_crit_rate", "暴击强化", "benefit", 0, 1800, 1500),
                Card("c03", "buff_combo_blade", "冷兵器连携", "benefit", 12, 600, 480),
                Card("c04", "buff_combo_blade_detonate", "连携引爆", "benefit", 20, 300, 180),
                Card("c05", "buff_combo_fist", "空手连携", "benefit", 8, 600, 520),
                Card("c06", "buff_res_energy", "能量抗性", "benefit", 0, 600, 360, role: "eres"),
                Card("c07", "buff_res_all", "全属性抗", "benefit", 0, 300, 240, source: new JObject { ["kind"] = "drug", ["key"] = "全抗剂", ["slot"] = 6 }),
                Card("c08", "buff_regen_hp", "生命缓释", "benefit", 0, 300, 210),
                Card("c09", "debuff_poison", "中毒", "harm", 0, 300, 75, role: "poison"),
                Card("c10", "debuff_def_down", "破防", "harm", 0, 300, 120),
                Card("c11", "debuff_vulnerable", "易伤", "harm", 0, 300, 240),
                Card("c12", "debuff_slow_root", "蛛网减速", "harm", 0, 180, 60),
                Card("c13", "buff_set_huofeng_flail", "火凤链锤", "neutral", 0, 0, 0, active: true),
                Card("c14", "buff_set_unified61_shield", "缓冲护盾", "benefit", 0, 0, 0, active: false),
                Card("c15", "buff_skill_lion_might", "狮子之力", "benefit", 0, 0, 0),
                Card("c16", "", "复合状态", "neutral", 0, 0, 0)
            };
            packet["groups"]!["buffs"] = cards;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(packet));
            Assert.NotNull(controller.State.Snapshot);
            Assert.True(widget.Visible);

            var origin = anchor.PointToScreen(Point.Empty);
            using var canvas = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(canvas))
            {
                g.Clear(Color.FromArgb(255, 22, 26, 30));
                g.SmoothingMode = SmoothingMode.AntiAlias;
                widget.Paint(g, 1, origin);
            }

            var fullOut = Path.IsPathRooted(outPath) ? outPath : Path.Combine(repoRoot, outPath);
            Directory.CreateDirectory(Path.GetDirectoryName(fullOut)!);
            canvas.Save(fullOut, ImageFormat.Png);
            Assert.True(File.Exists(fullOut));
        });
    }

    private static JObject Card(string id, string icon, string name, string polarity, int stacks, double total, double remaining,
        string? role = null, JObject? source = null, bool? active = null)
    {
        var row = new JObject
        {
            ["id"] = id,
            ["timed"] = total > 0,
            ["total"] = total,
            ["remaining"] = remaining,
            ["info"] = new JObject { ["name"] = name, ["description"] = name + " 测试", ["polarity"] = polarity, ["stacks"] = stacks }
        };
        if (icon.Length > 0) row["icon"] = icon;
        if (!string.IsNullOrEmpty(role)) row["role"] = role;
        if (source != null) row["source"] = source;
        if (active.HasValue)
            row["activation"] = new JObject { ["active"] = active.Value, ["remaining"] = 0, ["total"] = 0, ["activeLabel"] = "激活", ["inactiveLabel"] = "待机" };
        return row;
    }

    private static string RepoRoot()
    {
        var current = new DirectoryInfo(AppContext.BaseDirectory);
        while (current != null && !Directory.Exists(Path.Combine(current.FullName, "data", "items"))) current = current.Parent;
        return current?.FullName ?? throw new DirectoryNotFoundException("Repository root");
    }

    private static string BuffIconsDir(string repoRoot) =>
        Path.Combine(repoRoot, "launcher", "web", "assets", "buff-icons");

    private static byte[] Pixels(Bitmap image)
    {
        var data = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
        try
        {
            var bytes = new byte[data.Stride * data.Height];
            Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
            return bytes;
        }
        finally { image.UnlockBits(data); }
    }

    private static void Sta(Action body)
    {
        Exception? error = null;
        var thread = new Thread(() => { try { body(); } catch (Exception e) { error = e; } });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        Assert.True(thread.Join(15000));
        if (error != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error).Throw();
    }
}
