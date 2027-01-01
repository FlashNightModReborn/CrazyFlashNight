using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class NativeHudShutdownTests
{
    [Fact]
    public void MotionDisposalCannotRepaintDisposedWidgetsOrRecreateBitmap()
    {
        using var owner = new Form();
        using var hud = new HiddenHud(owner);
        var first = new Widget();
        var motion = new StageMotionWidget(() => first.ScreenBounds);
        hud.AddWidget(first);
        hud.AddWidget(motion);
        using var frame = new MemoryStream(new byte[StageMotionWidget.Bytes]);
        motion.Present(frame);
        hud.SetReady();
        Assert.True(first.Paints > 0 && motion.Paints > 0);
        Assert.NotNull(Field(hud, "_composedBitmap"));

        // The owner releases its forms before Program performs explicit cleanup.
        // A live motion frame announces its disappearance from inside Dispose.
        owner.Dispose();

        Assert.True(hud.IsDisposed);
        Assert.False(motion.Visible);
        Assert.Equal(1, first.Disposals);
        Assert.Equal(0, first.PaintsAfterDisposal);
        Assert.False(first.SubscribedAtDisposal);
        Assert.Null(Field(hud, "_composedBitmap"));
    }

    [Fact]
    public void LateCallbacksAndRepeatedDisposalStayRetired()
    {
        using var owner = new Form();
        using var hud = new HiddenHud(owner);
        var first = new Widget();
        var tooltip = new Widget();
        hud.AddWidget(first);
        hud.AddWidget(tooltip);
        hud.SetReady();
        var callbacks = first.CaptureCallbacks();
        first.RequestRepaint();
        Assert.True((bool)Field(hud, "_renderPending"));

        hud.Dispose();
        // A delegate already copied by a producer can run after unsubscription.
        callbacks();
        hud.RemoveWidget(tooltip);
        hud.Resume();
        hud.SetReady();
        hud.Dispose();

        Assert.False((bool)Field(hud, "_ready"));
        Assert.False((bool)Field(hud, "_renderPending"));
        Assert.False((bool)Field(hud, "_authorityPending"));
        Assert.Null(Field(hud, "_composedBitmap"));
        Assert.Equal(0, first.PaintsAfterDisposal);
        Assert.Equal(1, first.Disposals);
        Assert.Equal(1, tooltip.Disposals);
    }

    [Fact]
    public void PanelResumeStillRepaintsLiveWidgets()
    {
        using var owner = new Form();
        using var hud = new HiddenHud(owner);
        var widget = new Widget();
        hud.AddWidget(widget);
        hud.SetReady();
        int paints = widget.Paints;
        Assert.True(paints > 0);

        hud.Suspend();
        widget.CaptureCallbacks()();
        Assert.Equal(paints, widget.Paints);
        hud.Resume();
        Assert.True(widget.Paints > paints);
        Assert.Equal(0, widget.Disposals);
    }

    private static object Field(NativeHudOverlay hud, string name) =>
        typeof(NativeHudOverlay).GetField(name, BindingFlags.Instance | BindingFlags.NonPublic).GetValue(hud);

    private sealed class HiddenHud(Form owner) : NativeHudOverlay(owner, owner)
    {
        protected override bool CanShowOverlayNow => false;
    }

    private sealed class Widget : INativeHudWidget, IDisposable
    {
        public Rectangle ScreenBounds => new(20, 20, 64, 48);
        public bool Visible => true;
        public bool WantsAnimationTick => false;
        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged;
        internal int Paints, PaintsAfterDisposal, Disposals;
        internal bool SubscribedAtDisposal;

        public void Paint(Graphics g, float dpr, Point origin)
        {
            Paints++;
            if (Disposals != 0) PaintsAfterDisposal++;
        }

        public bool TryHitTest(Point point) => false;
        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind) { }
        public void Tick(int deltaMs) { }

        internal void RequestRepaint() => RepaintRequested?.Invoke(this, HudRepaintRegions.AuthoritativeWidget);

        internal Action CaptureCallbacks()
        {
            var bounds = BoundsOrVisibilityChanged;
            var repaint = RepaintRequested;
            var animation = AnimationStateChanged;
            return () =>
            {
                bounds?.Invoke(this, EventArgs.Empty);
                repaint?.Invoke(this, EventArgs.Empty);
                animation?.Invoke(this, EventArgs.Empty);
            };
        }

        public void Dispose()
        {
            Disposals++;
            SubscribedAtDisposal = BoundsOrVisibilityChanged != null ||
                RepaintRequested != null || AnimationStateChanged != null;
        }
    }
}
