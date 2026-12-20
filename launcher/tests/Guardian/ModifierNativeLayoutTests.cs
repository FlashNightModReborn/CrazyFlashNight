using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Xunit;

namespace Launcher.Tests.Guardian
{
    public sealed class ModifierNativeLayoutTests
    {
        [Fact]
        public void NativeSurfacePaintsWithoutAWebView()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = new Size(1016, 550);
            using var bitmap = surface.RenderFrame();
            Assert.Equal(1016, bitmap.Width);
            Assert.Equal(550, bitmap.Height);
            Assert.Equal(0, bitmap.GetPixel(0, 0).A);
            Assert.Equal(204, bitmap.GetPixel(500, 300).A);
        }

        [Fact]
        public void SurfaceUsesTheNativeDesignSizeAtEveryClientSize()
        {
            var client = new Size(1016, 550);
            float scale = ModifierNativeLayout.ScaleFor(client);
            Assert.InRange(scale, 1.19f, 1.21f);
            PointF offset = ModifierNativeLayout.OffsetFor(client, scale);
            Assert.InRange(offset.X, 3.0f, 4.0f);
            Assert.InRange(offset.Y, 1.5f, 2.6f);
        }

        [Fact]
        public void LogicalAndClientCoordinatesRoundTrip()
        {
            var client = new Size(1016, 550);
            Rectangle source = ModifierNativeLayout.ItemCell(17);
            Point center = new Point(source.X + source.Width / 2, source.Y + source.Height / 2);
            Rectangle clientCell = ModifierNativeLayout.ToClient(source, client);
            Point logical = ModifierNativeLayout.ToLogical(
                new Point(clientCell.X + clientCell.Width / 2, clientCell.Y + clientCell.Height / 2), client);
            Assert.InRange(logical.X, center.X - 2, center.X + 2);
            Assert.InRange(logical.Y, center.Y - 2, center.Y + 2);
        }

        [Fact]
        public void ItemGridResolvesExactlyTheEightByEightSurface()
        {
            Assert.Equal(0, ModifierNativeLayout.ItemIndexAt(new Point(179, 145)));
            Assert.Equal(7, ModifierNativeLayout.ItemIndexAt(new Point(179 + 7 * 28, 145)));
            Assert.Equal(56, ModifierNativeLayout.ItemIndexAt(new Point(179, 145 + 7 * 28)));
            Assert.Equal(63, ModifierNativeLayout.ItemIndexAt(new Point(179 + 7 * 28, 145 + 7 * 28)));
            Assert.Equal(-1, ModifierNativeLayout.ItemIndexAt(new Point(403, 145)));
            Assert.Equal(-1, ModifierNativeLayout.ItemIndexAt(new Point(179, 369)));
        }

        [Fact]
        public void UnitRowsResolveExactlyEightRows()
        {
            Assert.Equal(0, ModifierNativeLayout.UnitIndexAt(new Point(183, 139)));
            Assert.Equal(7, ModifierNativeLayout.UnitIndexAt(new Point(183, 139 + 7 * 28)));
            Assert.Equal(-1, ModifierNativeLayout.UnitIndexAt(new Point(183, 139 + 8 * 28)));
            Assert.Equal(-1, ModifierNativeLayout.UnitIndexAt(new Point(354, 139)));
        }

        [Fact]
        public void EveryVisibleTabHasAnExactHitRegion()
        {
            Assert.Equal("economy", ModifierNativeLayout.TabAt(new Point(80, 170)));
            Assert.Equal("items", ModifierNativeLayout.TabAt(new Point(80, 225)));
            Assert.Equal("level", ModifierNativeLayout.TabAt(new Point(80, 280)));
            Assert.Equal("units", ModifierNativeLayout.TabAt(new Point(80, 335)));
            Assert.Null(ModifierNativeLayout.TabAt(new Point(180, 170)));
        }

        [Fact]
        public void PaginationFallbacksMatchTheDrawnArtRects()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            var art = new ModifierArtCatalog(Path.Combine(repository.FullName, "launcher", "web"));
            AssertNav(art, "items", "item_first", ModifierNativeLayout.ItemFirst);
            AssertNav(art, "items", "item_prev", ModifierNativeLayout.ItemPrevious);
            AssertNav(art, "items", "item_next", ModifierNativeLayout.ItemNext);
            AssertNav(art, "items", "item_last", ModifierNativeLayout.ItemLast);
            AssertNav(art, "units", "unit_first", ModifierNativeLayout.UnitFirst);
            AssertNav(art, "units", "unit_prev", ModifierNativeLayout.UnitPrevious);
            AssertNav(art, "units", "unit_next", ModifierNativeLayout.UnitNext);
            AssertNav(art, "units", "unit_last", ModifierNativeLayout.UnitLast);
        }

        [Fact]
        public void PageClampingKeepsTypedPagesInsideTheAvailableRange()
        {
            Assert.Equal(0, ModifierNativeLayout.PageCount(0, 64));
            Assert.Equal(4, ModifierNativeLayout.PageCount(200, 64));
            Assert.Equal(1, ModifierNativeLayout.ClampPage(1, 200, 64));
            Assert.Equal(2, ModifierNativeLayout.ClampPage(2, 200, 64));
            Assert.Equal(4, ModifierNativeLayout.ClampPage(99, 200, 64));
            Assert.Equal(1, ModifierNativeLayout.ClampPage(0, 200, 64));
            Assert.Equal(1, ModifierNativeLayout.ClampPage(-5, 0, 64));
            Assert.Equal(1, ModifierNativeLayout.ClampPage(99, 0, 64));
        }

        [Fact]
        public void PageInputsSitOutsideTheNavigationButtonArt()
        {
            Assert.True(ModifierNativeLayout.ItemPage.Left >= ModifierNativeLayout.ItemLast.Right);
            Assert.True(ModifierNativeLayout.ItemPageLabel.Right <= ModifierNativeLayout.ItemPage.Left);
            Assert.True(ModifierNativeLayout.ItemPage.Right <= ModifierNativeLayout.ItemPageTotal.Left);
            Assert.True(ModifierNativeLayout.UnitPage.Left >= ModifierNativeLayout.UnitLast.Right);
            Assert.True(ModifierNativeLayout.UnitPageLabel.Right <= ModifierNativeLayout.UnitPage.Left);
            Assert.True(ModifierNativeLayout.UnitPage.Right <= ModifierNativeLayout.UnitPageTotal.Left);
            Assert.True(ModifierNativeLayout.ItemPageTotal.Right <= ModifierNativeLayout.Width);
            Assert.True(ModifierNativeLayout.UnitPageTotal.Right <= ModifierNativeLayout.Width);
        }

        [Fact]
        public void UnitPaginationLeavesTheJumpButtonUncovered()
        {
            Assert.True(ModifierNativeLayout.UnitFirst.Left >= ModifierNativeLayout.UnitGrid.Left);
            Assert.True(ModifierNativeLayout.UnitPageLabel.Left >= ModifierNativeLayout.UnitLast.Right);
            Assert.True(ModifierNativeLayout.UnitPageLabel.Right <= ModifierNativeLayout.UnitPage.Left);
            Assert.True(ModifierNativeLayout.UnitPage.Right <= ModifierNativeLayout.UnitPageTotal.Left);
            Assert.True(ModifierNativeLayout.UnitPageTotal.Right <= ModifierNativeLayout.UnitJump.Left - 8);
            Assert.True(ModifierNativeLayout.UnitJump.Right <= ModifierNativeLayout.UnitMerc.Left - 8);
            Assert.True(ModifierNativeLayout.UnitLevelPlus.Right <= ModifierNativeLayout.UnitSpawn.Left);
            Assert.Equal(ModifierNativeLayout.UnitLevel.Left, ModifierNativeLayout.UnitCount.Left);
            Assert.True(ModifierNativeLayout.ItemQuery.Bottom <= 339);
            Assert.True(ModifierNativeLayout.UnitLevel.Bottom < ModifierNativeLayout.UnitCount.Top);
            Assert.True(ModifierNativeLayout.UnitLevel.Left >= 451 && ModifierNativeLayout.UnitLevel.Right <= 489);
        }

        [Fact]
        public void HostileCheckboxUsesTheAuthoredSquareCenter()
        {
            Assert.Equal(516, ModifierNativeLayout.UnitHostile.Left + ModifierNativeLayout.UnitHostile.Width / 2);
            Assert.Equal(304, ModifierNativeLayout.UnitHostile.Top + ModifierNativeLayout.UnitHostile.Height / 2);
        }

        private static void AssertNav(ModifierArtCatalog art, string page, string action, Rectangle expected)
        {
            RectangleF asset = art.AssetRect(page, action);
            Assert.False(asset.IsEmpty);
            float offset = page == "units" ? ModifierNativeLayout.UnitActionOffsetX(action) : 0;
            Assert.InRange(Math.Abs(asset.Left - (expected.Left - offset)), 0f, 1.5f);
            Assert.InRange(Math.Abs(asset.Top - expected.Top), 0f, 1.5f);
            Assert.InRange(Math.Abs(asset.Width - expected.Width), 0f, 1.5f);
            Assert.InRange(Math.Abs(asset.Height - expected.Height), 0f, 1.5f);
        }

        [Fact]
        public void ArtCatalogSeparatesButtonImagesFromTheirSourceHitRects()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");
            var art = new ModifierArtCatalog(webRoot);
            RectangleF moneyImage = art.AssetRect("economy", "money");
            RectangleF moneyHit = art.HitRect("economy", "money");
            Assert.False(moneyImage.IsEmpty);
            Assert.False(moneyHit.IsEmpty);
            Assert.NotEqual(moneyImage, moneyHit);
            Assert.True(moneyHit.Contains(moneyHit.X + moneyHit.Width / 2, moneyHit.Y + moneyHit.Height / 2));
            foreach (string tabName in new[] { "economy", "items", "level", "units" })
            {
                Assert.EndsWith($"tab-{tabName}-over.png", art.ButtonImage("economy", "tab:" + tabName, false, false));
                Assert.EndsWith($"tab-{tabName}-up.png", art.ButtonImage("economy", "tab:" + tabName, true, false));
            }
            Assert.True(art.ButtonFlipX("units", "unit_prev"));
            Assert.False(art.ButtonFlipX("units", "unit_next"));
            Assert.True(art.AssetRect("economy", "tab:items").Left >= 0);
            Assert.True(art.UnitFrameMask.Bottom <= ModifierNativeLayout.Height);
            for (int i = 0; i < 8; i++) Assert.False(art.UnitRow(i).IsEmpty);
            using var background = new Bitmap(art.Background("economy"));
            Assert.Equal(204, background.GetPixel(400, 200).A);
            using var items = new Bitmap(art.Background("items"));
            Color guide = items.GetPixel(193, 145);
            Assert.False(guide.R > 150 && guide.G > 150 && guide.B < 100);
            using var tab = new Bitmap(art.ButtonImage("economy", "tab:economy", false, false));
            bool opaqueWhite = false;
            for (int y = 0; y < tab.Height && !opaqueWhite; y++)
                for (int x = 0; x < tab.Width; x++)
                    if (tab.GetPixel(x, y).A == 255) { opaqueWhite = true; break; }
            Assert.True(opaqueWhite);
        }

        [Fact]
        public void ModifierOverlayTargetRectUsesOnePointThreeFiveScaleAndClampsToWorkingArea()
        {
            Assert.Equal(1016, ModifierOverlay.LegacyBaseWidth);
            Assert.Equal(550, ModifierOverlay.LegacyBaseHeight);
            Assert.Equal(1372, ModifierOverlay.BaseWidth);
            Assert.Equal(743, ModifierOverlay.BaseHeight);

            var owner = new Rectangle(100, 50, 1280, 720);
            var fullHdWork = new Rectangle(0, 0, 1920, 1040);
            Rectangle rect96 = ModifierOverlay.ComputeTargetRect(owner, fullHdWork, 96, Rectangle.Empty);
            Assert.Equal(1372, rect96.Width);
            Assert.Equal(743, rect96.Height);
            Assert.True(fullHdWork.Contains(rect96));

            var qhdWork = new Rectangle(0, 0, 2560, 1392);
            Rectangle rect120 = ModifierOverlay.ComputeTargetRect(owner, qhdWork, 120, Rectangle.Empty);
            Assert.Equal(1715, rect120.Width);
            Assert.Equal(929, rect120.Height);
            Assert.True(qhdWork.Contains(rect120));

            double baseAspect = 1372.0 / 743.0;
            var smallWork = new Rectangle(0, 0, 1366, 728);
            Rectangle clampedSmall = ModifierOverlay.ComputeTargetRect(owner, smallWork, 96, Rectangle.Empty);
            Assert.True(smallWork.Contains(clampedSmall));
            Assert.Equal(728, clampedSmall.Height);
            Assert.InRange(clampedSmall.Width / (double)clampedSmall.Height, baseAspect - 0.01, baseAspect + 0.01);

            var highDpiOverflow = new Rectangle(0, 0, 1920, 1020);
            Rectangle clampedDpi = ModifierOverlay.ComputeTargetRect(owner, highDpiOverflow, 144, new Rectangle(900, 700, 1372, 743));
            Assert.True(highDpiOverflow.Contains(clampedDpi));
            Assert.InRange(clampedDpi.Width / (double)clampedDpi.Height, baseAspect - 0.01, baseAspect + 0.01);
        }

        [Fact]
        public void ModifierLayoutScalesCleanlyAtOnePointThreeFiveSize()
        {
            var baseClient = new Size(1016, 550);
            var scaledClient = new Size(1372, 743);
            float baseScale = ModifierNativeLayout.ScaleFor(baseClient);
            float scaled = ModifierNativeLayout.ScaleFor(scaledClient);
            Assert.InRange(scaled, 1.61f, 1.63f);
            Assert.InRange(scaled / baseScale, 1.34f, 1.36f);

            Rectangle[] probes =
            {
                ModifierNativeLayout.EconomyTab,
                ModifierNativeLayout.ItemCell(17),
                ModifierNativeLayout.UnitRow(3)
            };
            foreach (Rectangle source in probes)
            {
                Rectangle clientRect = ModifierNativeLayout.ToClient(source, scaledClient);
                Point center = new Point(clientRect.X + clientRect.Width / 2, clientRect.Y + clientRect.Height / 2);
                Point logical = ModifierNativeLayout.ToLogical(center, scaledClient);
                Assert.True(source.Contains(logical), $"Expected {logical} inside {source}");
            }
        }

        [Fact]
        public void ComputeAnimationDeltaTracksElapsedWallTimeAndClamps()
        {
            Assert.Equal(16, ModifierNativeSurface.ComputeAnimationDelta(0, 1000, 16));
            Assert.Equal(33, ModifierNativeSurface.ComputeAnimationDelta(0, 1000, 33));
            Assert.Equal(18, ModifierNativeSurface.ComputeAnimationDelta(1000, 1018, 16));
            Assert.Equal(1, ModifierNativeSurface.ComputeAnimationDelta(1000, 1000, 16));
            Assert.Equal(120, ModifierNativeSurface.ComputeAnimationDelta(1000, 1500, 16));
        }
    }
}
