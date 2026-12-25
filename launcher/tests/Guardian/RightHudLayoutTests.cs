using System.Drawing;
using CF7Launcher.Guardian.Hud;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class RightHudLayoutTests
    {
        [Theory]
        [InlineData(1024, 576)]
        [InlineData(1600, 900)]
        [InlineData(1920, 1080)]
        public void TopTools_UsesSignedRightOffsetAndWidth(int width, int height)
        {
            Rectangle viewport = new Rectangle(0, 0, width, height);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle tools = RightHudLayout.TopToolsRectFromViewport(viewport, scale);

            int expectedW = WidgetScaler.Px(RightHudLayout.ClusterWidthBase, scale);
            int expectedH = WidgetScaler.Px(RightHudLayout.ToolBarHeightBase, scale);
            int expectedRightOffset = WidgetScaler.Px(RightHudLayout.RightOffsetBase, scale);

            Assert.Equal(expectedW, tools.Width);
            Assert.Equal(expectedH, tools.Height);
            Assert.Equal(width - expectedRightOffset, tools.Right);
            Assert.Equal(width - expectedW - expectedRightOffset, tools.X);
            Assert.Equal(0, tools.Y);
        }

        [Theory]
        [InlineData(1024, 576, EffectiveMapDisplayMode.Compact, true)]
        [InlineData(1600, 900, EffectiveMapDisplayMode.Expanded, false)]
        [InlineData(1920, 1080, EffectiveMapDisplayMode.Hidden, true)]
        public void ContextHeight_IsOptionalStatusPlusMap(int width, int height, EffectiveMapDisplayMode mapMode, bool showNotice)
        {
            Rectangle viewport = new Rectangle(0, 0, width, height);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle context = RightHudLayout.ContextPanelRectFromViewport(viewport, scale, mapMode, showNotice);

            int mapGap = showNotice && mapMode != EffectiveMapDisplayMode.Hidden ? WidgetScaler.Px(6, scale) : 0;
            int expectedH = showNotice ? WidgetScaler.Px(RightHudLayout.StatusSlotHeightBase, scale) : 0;
            if (mapMode == EffectiveMapDisplayMode.Compact) expectedH += WidgetScaler.Px(RightHudLayout.CompactMapHeightBase, scale);
            if (mapMode == EffectiveMapDisplayMode.Expanded) expectedH += WidgetScaler.Px(RightHudLayout.ExpandedMapHeightBase, scale);

            Assert.Equal(WidgetScaler.Px(RightHudLayout.ClusterWidthBase, scale), context.Width);
            Assert.Equal(WidgetScaler.Px(32, scale) + WidgetScaler.Px(2, scale), context.Y);
            Assert.Equal(expectedH + mapGap, context.Height);
        }

        [Fact]
        public void NoticePrecedesExpandedMapInSecondRow()
        {
            Rectangle viewport = new Rectangle(0, 0, 1024, 576);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle context = RightHudLayout.ContextPanelRectFromViewport(viewport, scale, EffectiveMapDisplayMode.Expanded, true);
            Rectangle status = RightHudLayout.StatusSlotRectFromContext(context, scale, true);
            Rectangle map = RightHudLayout.MapRectFromContext(context, scale, EffectiveMapDisplayMode.Expanded, true);

            Assert.Equal(context.Top, status.Top);
            Assert.Equal(34, status.Top);
            Assert.Equal(78, map.Top);
            Assert.Equal(WidgetScaler.Px(RightHudLayout.ExpandedMapHeightBase, scale), map.Height);
        }

        [Fact]
        public void MapWithoutNotice_StartsImmediatelyBelowActionRow()
        {
            Rectangle viewport = new Rectangle(0, 0, 1024, 576);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle tools = RightHudLayout.TopToolsRectFromViewport(viewport, scale);
            Rectangle context = RightHudLayout.ContextPanelRectFromViewport(
                viewport, scale, EffectiveMapDisplayMode.Expanded, false);
            Rectangle map = RightHudLayout.MapRectFromContext(
                context, scale, EffectiveMapDisplayMode.Expanded, false);
            Rectangle status = RightHudLayout.StatusSlotRectFromContext(context, scale, false);

            Assert.True(status.IsEmpty);
            Assert.Equal(tools.Bottom + RightHudLayout.ContextGapBase, map.Top);
            Assert.Equal(context, map);
        }

        [Theory]
        [InlineData(RightContextSlotOwner.Hidden, false)]
        [InlineData(RightContextSlotOwner.ContextHint, true)]
        [InlineData(RightContextSlotOwner.ActionableNotice, true)]
        [InlineData(RightContextSlotOwner.TransactionDecision, true)]
        [InlineData(RightContextSlotOwner.StageDecision, true)]
        public void ConditionalSlotGeometry_ExistsOnlyForAnExactOwner(
            RightContextSlotOwner owner,
            bool expectedVisible)
        {
            Rectangle viewport = new Rectangle(0, 0, 1024, 576);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            bool hasOwner = owner != RightContextSlotOwner.Hidden;
            Rectangle context = RightHudLayout.ContextPanelRectFromViewport(
                viewport,
                scale,
                EffectiveMapDisplayMode.Hidden,
                hasOwner);
            Rectangle status = RightHudLayout.StatusSlotRectFromContext(
                context,
                scale,
                hasOwner);

            Assert.Equal(expectedVisible, !status.IsEmpty);
            if (!expectedVisible)
            {
                Assert.True(context.IsEmpty);
                Assert.True(status.IsEmpty);
            }
            else
            {
                Assert.Equal(
                    WidgetScaler.Px(RightHudLayout.StatusSlotHeightBase, scale),
                    status.Height);
            }
        }

        [Fact]
        public void SafeExit_UsesSameRightOffset()
        {
            Rectangle viewport = new Rectangle(0, 0, 1024, 576);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            int statusHeight = WidgetScaler.Px(RightHudLayout.StatusSlotHeightBase, scale);
            Rectangle safe = RightHudLayout.SafeExitRectFromViewport(viewport, scale, statusHeight);

            Assert.Equal(WidgetScaler.Px(RightHudLayout.SafeExitTotalWidthBase, scale), safe.Width);
            Assert.Equal(1024 - WidgetScaler.Px(RightHudLayout.RightOffsetBase, scale), safe.Right);
            Assert.Equal(WidgetScaler.Px(RightHudLayout.ToolBarHeightBase, scale)
                + WidgetScaler.Px(RightHudLayout.ContextGapBase, scale), safe.Y);
            Assert.Equal(statusHeight, safe.Height);
            Assert.Equal(RightHudLayout.TopToolsRectFromViewport(viewport, scale).Left, safe.Left);
        }

        [Fact]
        public void DesignWidth_NotchAndRightActionRowKeepTwelvePixelGap()
        {
            Rectangle viewport = new Rectangle(0, 0, 1024, 576);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle actions = RightHudLayout.TopToolsRectFromViewport(viewport, scale);
            int notchWidth = RightHudLayout.SafeNotchMaxWidthFromViewport(viewport, scale, 280);
            int notchRight = viewport.Left + (viewport.Width + notchWidth) / 2;

            Assert.Equal(294, actions.Width);
            Assert.Equal(724, actions.Left);
            Assert.Equal(400, notchWidth);
            Assert.True(actions.Left - notchRight >= WidgetScaler.Px(RightHudLayout.NotchRightGapBase, scale));
        }

        [Fact]
        public void ActionRow_UsesWideTextButtonsThenCompactIconButtons()
        {
            Rectangle tools = new Rectangle(724, 0, 294, 32);
            float scale = 1f;

            Assert.Equal(42, RightHudLayout.ActionButtonRectFromTools(tools, scale, 0).Width);
            Assert.Equal(42, RightHudLayout.ActionButtonRectFromTools(tools, scale, 3).Width);
            Assert.Equal(31, RightHudLayout.ActionButtonRectFromTools(tools, scale, 4).Width);
            Assert.Equal(31, RightHudLayout.ActionButtonRectFromTools(tools, scale, 6).Width);
            Assert.Equal(33, RightHudLayout.ActionButtonRectFromTools(tools, scale, 7).Width);
            Assert.Equal(724, RightHudLayout.ActionButtonRectFromTools(tools, scale, 0).Left);
            Assert.Equal(766, RightHudLayout.ActionButtonRectFromTools(tools, scale, 1).Left);
            Assert.Equal(808, RightHudLayout.ActionButtonRectFromTools(tools, scale, 2).Left);
            Assert.Equal(850, RightHudLayout.ActionButtonRectFromTools(tools, scale, 3).Left);
            Assert.Equal(892, RightHudLayout.ActionButtonRectFromTools(tools, scale, 4).Left);
            Assert.Equal(923, RightHudLayout.ActionButtonRectFromTools(tools, scale, 5).Left);
            Assert.Equal(954, RightHudLayout.ActionButtonRectFromTools(tools, scale, 6).Left);
            Assert.Equal(985, RightHudLayout.ActionButtonRectFromTools(tools, scale, 7).Left);
            Assert.Equal(1018, RightHudLayout.ActionButtonRectFromTools(tools, scale, 7).Right);
            Assert.Equal(0, RightHudLayout.ActionButtonIndexAt(tools, scale, 724));
            Assert.Equal(2, RightHudLayout.ActionButtonIndexAt(tools, scale, 808));
            Assert.Equal(3, RightHudLayout.ActionButtonIndexAt(tools, scale, 850));
            Assert.Equal(4, RightHudLayout.ActionButtonIndexAt(tools, scale, 892));
            Assert.Equal(6, RightHudLayout.ActionButtonIndexAt(tools, scale, 954));
            Assert.Equal(7, RightHudLayout.ActionButtonIndexAt(tools, scale, 1017));
            Assert.Equal(-1, RightHudLayout.ActionButtonIndexAt(tools, scale, 1018));
        }

        [Theory]
        [InlineData(1024, 576)]
        [InlineData(1600, 900)]
        [InlineData(1920, 1080)]
        public void SafeNotchWidth_NeverCrossesRightActionGap(int width, int height)
        {
            Rectangle viewport = new Rectangle(0, 0, width, height);
            float scale = RightHudLayout.ScaleForViewport(viewport);
            Rectangle actions = RightHudLayout.TopToolsRectFromViewport(viewport, scale);
            int collapsed = WidgetScaler.Px(280, scale);
            int notchWidth = RightHudLayout.SafeNotchMaxWidthFromViewport(viewport, scale, collapsed);
            int notchRight = viewport.Left + (viewport.Width + notchWidth) / 2;

            Assert.True(actions.Left - notchRight >= WidgetScaler.Px(RightHudLayout.NotchRightGapBase, scale));
        }
    }
}
