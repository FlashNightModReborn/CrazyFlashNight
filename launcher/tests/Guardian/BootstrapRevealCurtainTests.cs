using System.Drawing;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class BootstrapRevealCurtainTests
    {
        [Fact]
        public void CurtainColor_MatchesWebHandoffObsidian()
        {
            Assert.Equal(Color.FromArgb(6, 9, 12), BootstrapRevealCurtain.CurtainColor);
        }

        [Fact]
        public void ComputeFadeAlpha_HoldsOpaqueThenEasesOutMonotonicallyToZero()
        {
            const int holdMs = BootstrapRevealCurtain.DefaultHoldMs;
            const int fadeMs = BootstrapRevealCurtain.DefaultFadeMs;

            Assert.Equal((byte)255, BootstrapRevealCurtain.ComputeFadeAlpha(-10, holdMs, fadeMs));
            Assert.Equal((byte)255, BootstrapRevealCurtain.ComputeFadeAlpha(0, holdMs, fadeMs));
            Assert.Equal((byte)255, BootstrapRevealCurtain.ComputeFadeAlpha(holdMs, holdMs, fadeMs));

            byte prev = 255;
            for (int ms = holdMs + 10; ms < holdMs + fadeMs; ms += 15)
            {
                byte cur = BootstrapRevealCurtain.ComputeFadeAlpha(ms, holdMs, fadeMs);
                Assert.True(cur <= prev, $"Alpha must decrease monotonically: {cur} > {prev} at {ms}ms");
                prev = cur;
            }

            // Quadratic ease-out at midpoint: (1 - 0.5)^2 = 0.25 -> ~64
            byte mid = BootstrapRevealCurtain.ComputeFadeAlpha(holdMs + fadeMs * 0.5, holdMs, fadeMs);
            Assert.InRange(mid, (byte)60, (byte)68);

            Assert.Equal((byte)0, BootstrapRevealCurtain.ComputeFadeAlpha(holdMs + fadeMs, holdMs, fadeMs));
            Assert.Equal((byte)0, BootstrapRevealCurtain.ComputeFadeAlpha(holdMs + fadeMs + 500, holdMs, fadeMs));
            Assert.Equal((byte)0, BootstrapRevealCurtain.ComputeFadeAlpha(10, 0, 0));
            Assert.Equal((byte)255, BootstrapRevealCurtain.ComputeFadeAlpha(0, -20, 100));
        }

        [Fact]
        public void TryCover_FailsClosedForNullHiddenOrUncreatedControls()
        {
            Assert.Null(BootstrapRevealCurtain.TryCover(null, null, () => true));

            using var owner = new Form();
            using var anchor = new Panel();
            owner.Controls.Add(anchor);

            Assert.Null(BootstrapRevealCurtain.TryCover(owner, null, () => true));
            Assert.Null(BootstrapRevealCurtain.TryCover(null, anchor, () => true));

            // Uncreated handles and hidden owner must no-op without spawning a window.
            Assert.Null(BootstrapRevealCurtain.TryCover(owner, anchor, () => true));

            owner.Dispose();
            Assert.Null(BootstrapRevealCurtain.TryCover(owner, anchor, () => true));
        }

        [Fact]
        public void TryCover_ExternalUnknownOrRetiredSessionNeverCreatesCurtain() =>
            R1UiAdapterTests.Sta(() =>
            {
                using var owner = new Form();
                using var anchor = new Panel { Dock = DockStyle.Fill };
                owner.Controls.Add(anchor);
                owner.Show();
                Assert.True(owner.IsHandleCreated);
                Assert.True(anchor.IsHandleCreated);

                // Owner geometry/visibility alone are not presentation permission.
                Assert.Null(BootstrapRevealCurtain.TryCover(owner, anchor, () => false));
                Assert.Null(BootstrapRevealCurtain.TryCover(owner, anchor, null));
                Assert.Null(BootstrapRevealCurtain.TryCover(owner, anchor,
                    () => throw new System.InvalidOperationException("retired session")));
                Assert.Empty(owner.OwnedForms);
            });

        [Fact]
        public void CurtainNoLongerInfersSessionFromFlashChildFocus()
        {
            const System.Reflection.BindingFlags flags = System.Reflection.BindingFlags.NonPublic
                | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static
                | System.Reflection.BindingFlags.Instance;
            Assert.Null(typeof(BootstrapRevealCurtain).GetMethod("GetForegroundWindow", flags));
            Assert.Null(typeof(BootstrapRevealCurtain).GetMethod("IsChild", flags));
        }

        [Fact]
        public void ExistingCurtainRetiresOnLostPermissionWithoutActivationNotification() =>
            R1UiAdapterTests.Sta(() =>
            {
                using var owner = new Form();
                using var anchor = new Panel { Dock = DockStyle.Fill };
                owner.Controls.Add(anchor);
                owner.Show();
                bool permitted = true;
                int completed = 0;
                // Construct the real lifecycle independently of the machine's animation setting.
                var constructor = typeof(BootstrapRevealCurtain).GetConstructor(
                    System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic,
                    null, new[] { typeof(Form), typeof(Control), typeof(System.Func<bool>), typeof(System.Action) }, null);
                using var curtain = (BootstrapRevealCurtain)constructor.Invoke(new object[] {
                    owner, anchor, new System.Func<bool>(() => permitted), new System.Action(() => completed++) });
                _ = curtain.Handle;
                curtain.BeginFadeOut();
                permitted = false;
                // A geometry callback cannot re-raise a curtain after the session/attempt ends.
                curtain.SyncBoundsAndOrder();
                Assert.True(curtain.IsDisposed);
                Assert.Equal(1, completed);
                curtain.CancelAndDispose();
                Assert.Equal(1, completed);
                Assert.Empty(owner.OwnedForms);
            });
    }
}
