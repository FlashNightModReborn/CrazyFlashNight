using System.Drawing;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public class NativePanelBackdropClickRoutingTests
    {
        [Fact]
        public void NoPanelRectSet_AllClicksRouteToOutside()
        {
            // panel rect 未设：早期 panel 打开过程的防御性默认——所有 click 视为外部
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(null, new Point(100, 100)));
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(null, new Point(0, 0)));
        }

        [Fact]
        public void ClickInsidePanelRect_Swallowed()
        {
            // panel rect = (200,150,400,300)；click 在中心
            var rect = new Rectangle(200, 150, 400, 300);
            Assert.False(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(400, 300)));
            Assert.False(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(200, 150))); // 左上角
            Assert.False(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(599, 449))); // 右下角内 1px
        }

        [Fact]
        public void ClickOutsidePanelRect_RoutesToOutside()
        {
            var rect = new Rectangle(200, 150, 400, 300);
            // 各方向外
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(50, 200)));   // 左
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(700, 200))); // 右
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(300, 50)));  // 上
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(300, 500))); // 下
        }

        [Fact]
        public void ClickOnPanelRectBoundary_OutsideEdgeIsExclusive()
        {
            // Rectangle.Contains 把右/下边界视为外部（半开区间）。验证此契约不被未来重构破坏
            var rect = new Rectangle(0, 0, 100, 100);
            Assert.False(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(50, 50))); // 内
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(100, 50))); // 右边界 = 外
            Assert.True(NativePanelBackdrop.ShouldFireOutsidePanelClick(rect, new Point(50, 100))); // 下边界 = 外
        }

        [Fact]
        public void BackdropCoverageRect_CoversFullHostClientInUltrawideAndLetterboxWindows()
        {
            // issue #565：2560x1334 窗口中 16:9 舞台居于 X=94..2466，Backdrop 必须并入全客户区以完全遮住两侧 Flash 溢出
            var anchor16x9 = new Rectangle(94, 34, 2372, 1334);
            var fullHost = new Rectangle(0, 34, 2560, 1334);
            Rectangle coverage = PanelHostController.ResolveBackdropCoverageRect(anchor16x9, fullHost);
            Assert.Equal(fullHost, coverage);
            Assert.Equal(new Point(94, 0), new Point(anchor16x9.X - coverage.X, anchor16x9.Y - coverage.Y));

            // 窄屏上下 letterbox 同样全覆盖
            var narrowAnchor = new Rectangle(100, 180, 1024, 576);
            var narrowHost = new Rectangle(100, 100, 1024, 736);
            Rectangle narrowCoverage = PanelHostController.ResolveBackdropCoverageRect(narrowAnchor, narrowHost);
            Assert.Equal(narrowHost, narrowCoverage);

            // 宿主客户区不可用时安全回退 anchorRect
            Assert.Equal(anchor16x9, PanelHostController.ResolveBackdropCoverageRect(anchor16x9, Rectangle.Empty));

            // 动态缩放时，composed 绘制矩形严格收敛到当前 16:9 舞台区，防止旧尺寸截图溢出到上下/左右黑边
            Assert.Equal(new Rectangle(94, 0, 2372, 1334), NativePanelBackdrop.ResolveComposedDrawRect(fullHost, anchor16x9));
            Assert.Equal(new Rectangle(0, 80, 1024, 576), NativePanelBackdrop.ResolveComposedDrawRect(narrowHost, narrowAnchor));
        }

        [Fact]
        public void PanelSwitchBackdropHandoff_HoldsOnlyForSafeSuccessorSwitches()
        {
            // issue #564：面板切换（Navigate / ReturnStack / 队列紧邻 Open）保持 Backdrop 不隐藏，杜绝闪回 Flash
            Assert.True(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.Navigate, false, false, true, AuthorityCommitState.NotStarted));
            Assert.True(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.ReturnStack, false, false, true, AuthorityCommitState.Committed));
            Assert.True(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.ReturnGame, true, false, true, AuthorityCommitState.NotStarted));

            // 常规关闭回游戏、CleanupOnly、转场结算、未知写权威或 Backdrop 本身未显示时，绝不保留遮罩
            Assert.False(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.ReturnGame, false, false, true, AuthorityCommitState.NotStarted));
            Assert.False(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.CleanupOnly, true, false, true, AuthorityCommitState.NotStarted));
            Assert.False(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.Navigate, true, true, true, AuthorityCommitState.NotStarted));
            Assert.False(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.Navigate, true, false, false, AuthorityCommitState.NotStarted));
            Assert.False(PanelHostController.ShouldHoldBackdropForPanelSwitch(
                ClosePlanKind.Navigate, true, false, true, AuthorityCommitState.Unknown));
        }
    }
}
