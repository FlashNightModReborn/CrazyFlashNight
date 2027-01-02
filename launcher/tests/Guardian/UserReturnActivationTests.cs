using System;
using System.Collections.Generic;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

// Actual Guardian/owned HWND hit testing and production WndProc/authority paths.
// LL observations below are deterministic stimuli, NOT physical-device evidence.
public sealed class UserReturnActivationTests
{
    private const int Down = 0x201, Up = 0x202, MouseActivate = 0x21;
    private static readonly IntPtr ActivateLeft = new((Down << 16) | 1 /* HTCLIENT */);

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void RealReceiverQuarantinesReturnGestureWithoutGrantingBusiness(bool hud, bool accepted) => Sta(() =>
    {
        using var fixture = new Fixture(hud);
        fixture.Focus.Accept = accepted;
        fixture.Arm();
        Assert.Empty(fixture.Focus.Writes); // LL observation cannot call user32 activation.
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);

        Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Equal(fixture.Root.Handle, Assert.Single(fixture.Focus.Writes));
        Assert.Equal(accepted ? fixture.Root.Handle : IntPtr.Zero, fixture.Focus.Foreground);
        Assert.False(fixture.Authority.ForegroundEligible);
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);
        // A late native Down has no second activation receipt or business privilege.
        SendMessage(fixture.Surface.Handle, Down, new IntPtr(1), new IntPtr((10 << 16) | 10));
        Assert.Single(fixture.Focus.Writes);
        Assert.Empty(fixture.Sink.Sent);
        Assert.DoesNotContain(fixture.Widget.Events,
            kind => kind is MouseEventKind.Down or MouseEventKind.Up or MouseEventKind.Click);

        fixture.Release();
        SendMessage(fixture.Surface.Handle, Up, IntPtr.Zero, new IntPtr((10 << 16) | 10));
        Assert.Empty(fixture.Sink.Sent);
        Assert.DoesNotContain(fixture.Widget.Events,
            kind => kind is MouseEventKind.Down or MouseEventKind.Up or MouseEventKind.Click);
        Assert.Equal(2, fixture.BoundaryChanges);
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted); // ACK/neutral gates remain owned by R1.
        fixture.Focus.Foreground = fixture.Root.Handle;
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.Equal(new IntPtr(3), fixture.MouseActivate());
    });

    [Fact]
    public void OpaqueNoninteractiveHudPassesReturnGestureToTheWorldBelow() => Sta(() =>
    {
        using var fixture = new Fixture();
        var world = Assert.IsType<WorldCompositionSurface>(fixture.Surface);
        var widget = new SolidWidget(world.Bounds, interactive: false);
        using var hud = fixture.ShowHud(widget);
        PlaceAboveDesktop(hud);
        Assert.Same(fixture.Root, hud.Owner);
        Assert.True(IsWindowVisible(hud.Handle));
        Assert.Equal(1, hud.LastPaintedWidgetCount);

        // On this STA, WindowFromPoint must actually probe the opaque HUD pixel
        // before HTTRANSPARENT passes the hit to the world underneath.
        widget.LastHitTest = null;
        Assert.Equal(world.Handle, WindowFromPoint(fixture.Hit));
        Assert.Equal(fixture.Hit, widget.LastHitTest);
        fixture.Arm();
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);
        Assert.Equal(new IntPtr(3), SendMessage(hud.Handle, MouseActivate, fixture.Root.Handle, ActivateLeft));
        Assert.Empty(fixture.Focus.Writes); // Only the world can spend the receipt.
        Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Equal(fixture.Root.Handle, Assert.Single(fixture.Focus.Writes));

        Point client = world.PointToClient(fixture.Hit);
        var position = new IntPtr((client.Y << 16) | (client.X & 0xffff));
        SendMessage(world.Handle, Down, new IntPtr(1), position);
        fixture.Release();
        SendMessage(world.Handle, Up, IntPtr.Zero, position);
        world.Input.Drain();
        Assert.Single(fixture.Focus.Writes);
        Assert.Empty(fixture.Sink.Sent);
        Assert.Empty(widget.Events);
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);
    });

    [Fact]
    public void ReleaseSchedulesTheExistingAdmissionRefreshAfterLeavingTheHook() => Sta(() =>
    {
        using var fixture = new Fixture();
        // This case isolates the queued release edge from unrelated desktop WinEvents.
        fixture.Manager.StopPassiveFocusAudit();
        int refreshes = 0;
        fixture.Manager.PassiveForegroundChanged += () => refreshes++;
        fixture.Arm();
        fixture.MouseActivate();
        fixture.Release();
        Assert.Equal(0, refreshes);
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);

        Application.DoEvents();
        Assert.Equal(1, refreshes);
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted); // Notification is not a grant.
        Assert.Single(fixture.Focus.Writes); // The refresh never retries activation.
    });

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void NativePresentationVisibilityControlsReceiverEligibility(bool hud) => Sta(() =>
    {
        using var fixture = new Fixture(hud);
        // NativeHud's production presentation uses ShowWindow directly; Form.Visible
        // is not the authority for a layered presentation HWND's current visibility.
        ShowWindow(fixture.Surface.Handle, 0 /* SW_HIDE */);
        Assert.False(IsWindowVisible(fixture.Surface.Handle));
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.False(fixture.Manager.UserReturnInputBlocked);
        Assert.Empty(fixture.Focus.Writes);

        ShowWindow(fixture.Surface.Handle, 4 /* SW_SHOWNOACTIVATE */);
        Assert.True(IsWindowVisible(fixture.Surface.Handle));
        Assert.Equal(fixture.Surface.Handle, WindowFromPoint(fixture.Hit));
        fixture.Arm();
        Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Equal(fixture.Root.Handle, Assert.Single(fixture.Focus.Writes));
        fixture.Release();
    });

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void NormalForegroundFirstClickRetainsItsOriginalWindowRoute(bool hud) => Sta(() =>
    {
        using var fixture = new Fixture(hud);
        fixture.Focus.Foreground = fixture.Root.Handle;
        long epoch = fixture.Authority.CurrentKeyboardEpoch;
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.Equal(new IntPtr(3), fixture.MouseActivate());
        Assert.False(fixture.Manager.UserReturnInputBlocked);
        Assert.True(fixture.Authority.IsGameKeyboardAdmitted);
        Assert.Equal(epoch, fixture.Authority.CurrentKeyboardEpoch);
        Assert.Equal(0, fixture.BoundaryChanges);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Fact]
    public void ActivationReceiptIsSpentBeforeAReentrantForegroundCall() => Sta(() =>
    {
        using var fixture = new Fixture();
        bool reentered = false;
        fixture.Focus.BeforeWrite = () =>
        {
            if (reentered) return;
            reentered = true;
            Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        };
        fixture.Arm();
        fixture.MouseActivate();
        Assert.True(reentered);
        Assert.Single(fixture.Focus.Writes);
        fixture.Release();
    });

    [Fact]
    public void OsRefusalCanOnlyRetryAfterAReleasedFreshGesture() => Sta(() =>
    {
        using var fixture = new Fixture();
        fixture.Focus.Accept = false;
        fixture.Arm();
        fixture.MouseActivate();
        fixture.MouseActivate();
        Assert.Single(fixture.Focus.Writes);
        fixture.Release();
        fixture.Focus.Accept = true;
        fixture.Arm();
        fixture.MouseActivate();
        Assert.Equal(2, fixture.Focus.Writes.Count);
        Assert.Equal(fixture.Root.Handle, fixture.Focus.Foreground);
        fixture.Release();
    });

    [Theory]
    [InlineData(1u)]
    [InlineData(2u)]
    public void InjectedObservationsCannotAuthorizeTheNativeMessage(uint flags) => Sta(() =>
    {
        using var fixture = new Fixture();
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down, flags));
        Assert.Equal(new IntPtr(3), fixture.MouseActivate());
        Assert.False(fixture.Manager.UserReturnInputBlocked);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void SameOwnerSurfaceBoundToAnotherAuthorityCannotArm(bool hud) => Sta(() =>
    {
        using var fixture = new Fixture(hud);
        var other = R1UiAdapterTests.StartGameAuthority();
        if (fixture.Surface is WorldCompositionSurface world)
            world.Input.BindPassiveInput(other, () => false, fixture.Manager.HandleUserReturnWindowMessage);
        else ((NativeHudOverlay)fixture.Surface).BindPointerAuthority(other);
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.Equal(new IntPtr(3), fixture.MouseActivate());
        Assert.Empty(fixture.Focus.Writes);
    });

    [Theory]
    [InlineData("shutdown")]
    [InlineData("locked")]
    [InlineData("tray")]
    [InlineData("move")]
    [InlineData("minimized")]
    [InlineData("hidden")]
    [InlineData("text")]
    [InlineData("disconnected")]
    public void UnavailableSessionNeverArmsAUserReturn(string reason) => Sta(() =>
    {
        using var fixture = new Fixture();
        if (reason == "shutdown") Set(fixture.Root, "_closeAlreadyInProgress", true);
        if (reason == "locked") Set(fixture.Root, "_sessionLocked", true);
        if (reason == "tray") Set(fixture.Root, "_trayMenuOpen", true);
        if (reason == "move") SendMessage(fixture.Root.Handle, 0x231 /* WM_ENTERSIZEMOVE */, IntPtr.Zero, IntPtr.Zero);
        if (reason == "minimized") fixture.Root.WindowState = FormWindowState.Minimized;
        if (reason == "hidden") fixture.Root.Hide();
        if (reason == "text") fixture.AcquireText();
        if (reason == "disconnected") fixture.Authority.Disconnect(fixture.Authority.ConnectionIncarnation);
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.False(fixture.Manager.UserReturnInputBlocked);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Fact]
    public void WorkerRootCannotBecomeAnInteractiveActivationTarget() => Sta(() =>
    {
        using var fixture = new Fixture(worker: true);
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.False(fixture.Manager.UserReturnInputBlocked);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Theory]
    [InlineData("connection")]
    [InlineData("geometry")]
    [InlineData("observation")]
    [InlineData("bounds")]
    [InlineData("foreground")]
    [InlineData("text")]
    [InlineData("destroy")]
    [InlineData("age")]
    public void ReceiptCannotOutliveItsExactObservationAndReceiver(string change) => Sta(() =>
    {
        using var fixture = new Fixture();
        fixture.Arm(change == "age" ? PhysicalReturnGesture.MaxAgeMs + 1 : 0);
        using var external = new Form();
        if (change == "connection") fixture.Authority.Connect(2);
        if (change == "geometry") fixture.Authority.ChangeWorldGeometry();
        if (change == "observation") fixture.Authority.ObserveSourceLost("another_boundary");
        if (change == "bounds") fixture.Surface.Left++;
        if (change == "foreground") fixture.Focus.Foreground = external.Handle;
        if (change == "text") fixture.AcquireText();
        if (change == "destroy")
        {
            fixture.Surface.Dispose(); // Real WM_NCDESTROY invalidates the receipt.
            Assert.True(fixture.Manager.HandleUserReturnWindowMessage(fixture.Surface, MouseActivate, ActivateLeft));
        }
        else Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Empty(fixture.Focus.Writes);
        Assert.True(fixture.Manager.UserReturnInputBlocked);
        fixture.Release();
    });

    [Fact]
    public void ForeignWindowHitAndOwnedDialogForegroundDoNotAuthorizeTheWorldBelow() => Sta(() =>
    {
        using var fixture = new Fixture();
        using var unrelated = new QuietDialog { Owner = fixture.Root, FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual, Bounds = fixture.Surface.Bounds, ShowInTaskbar = false };
        unrelated.Show();
        PlaceAboveDesktop(unrelated);
        Assert.Equal(unrelated.Handle, WindowFromPoint(fixture.Hit));
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        unrelated.Hide();
        Assert.Equal(fixture.Surface.Handle, WindowFromPoint(fixture.Hit));
        fixture.Focus.Foreground = unrelated.Handle; // A same-process owned dialog is not external-return consent.
        Assert.Equal(ReturnPointerRoute.Normal, fixture.Observe(Down));
        Assert.Empty(fixture.Focus.Writes);
    });

    [Fact]
    public void AnAlreadyReturnedRootNeedsNoActivationWrite() => Sta(() =>
    {
        using var fixture = new Fixture();
        fixture.Arm();
        fixture.Focus.Foreground = fixture.Root.Handle;
        Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Empty(fixture.Focus.Writes);
        fixture.Release();
    });

    [Fact]
    public void ExternalWindowObservationCanRequestOnlyTheGuardianRoot() => Sta(() =>
    {
        using var fixture = new Fixture();
        using var external = new Form();
        fixture.Focus.Foreground = external.Handle;
        fixture.Arm();
        Assert.Equal(new IntPtr(4), fixture.MouseActivate());
        Assert.Equal(fixture.Root.Handle, Assert.Single(fixture.Focus.Writes));
        Assert.False(fixture.Authority.IsGameKeyboardAdmitted);
        fixture.Release();
    });

    [Theory]
    [InlineData(0x201, 0x202, 1)]
    [InlineData(0x204, 0x205, 2)]
    [InlineData(0x207, 0x208, 16)]
    [InlineData(0x20B, 0x20C, 0x10020)]
    [InlineData(0x20B, 0x20C, 0x20040)]
    public void NativeMenuDismissalCannotStrandCaptureOrLoseItsUp(int down, int up, int data) => Sta(() =>
    {
        IntPtr capture = IntPtr.Zero;
        using var fixture = new Fixture(worldForeground: true, captureWindow: () => capture);
        var world = Assert.IsType<WorldCompositionSurface>(fixture.Surface);
        var p = fixture.Hit;
        // The Flash or system menu owns capture at LL Down. Windows can dismiss
        // it and deliver the original native Down to the exposed presentation HWND.
        capture = fixture.Root.FlashHostPanel.Handle;
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, down, (uint)data));
        capture = IntPtr.Zero;
        Assert.False(world.Capture);
        SendMessage(world.Handle, down, (IntPtr)data, (IntPtr)0x001E001E);
        bool captured = world.Capture;
        bool consumed = world.Input.RouteCapturedPointer(p.X, p.Y, up, (uint)data);
        if (!consumed) SendMessage(world.Handle, up, (IntPtr)(data & 0xffff0000), (IntPtr)0x001E001E);
        Assert.False(captured, "Presentation HWND acquired native capture on the menu dismissal Down");
        Assert.False(consumed, "Game swallowed the Up paired with a Windows Down");
        Assert.False(world.Capture);
        Assert.Empty(fixture.Sink.Sent);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Theory]
    [InlineData(0x201, 0x202, 1)]
    [InlineData(0x204, 0x205, 2)]
    public void ReleaseOfNativePressOverWorldStaysWithWindows(int down, int up, int mask) => Sta(() =>
    {
        IntPtr capture = IntPtr.Zero;
        using var fixture = new Fixture(worldForeground: true, captureWindow: () => capture);
        var world = Assert.IsType<WorldCompositionSurface>(fixture.Surface);
        var p = fixture.Hit;
        capture = fixture.Root.FlashHostPanel.Handle;
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, down, 0));
        capture = IntPtr.Zero; // Menu disappeared before Up, exposing P.
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, up, 0));
        Assert.Empty(fixture.Sink.Sent);
        Assert.True(world.Input.RouteCapturedPointer(p.X, p.Y, down, 0));
        Assert.True(world.Input.RouteCapturedPointer(p.X, p.Y, up, 0));
        world.Input.Drain();
        Assert.Collection(fixture.Sink.Sent, d => { Assert.Equal(down, d.Message); Assert.Equal(mask, d.Flags & mask); },
            u => { Assert.Equal(up, u.Message); Assert.Equal(0, u.Flags & mask); });
    });

    [Theory]
    [InlineData(0x203, 1)]
    [InlineData(0x206, 2)]
    [InlineData(0x209, 16)]
    [InlineData(0x20D, 0x10020)]
    public void NativeDoubleClickCannotCaptureThePassiveSurface(int message, int data) => Sta(() =>
    {
        using var fixture = new Fixture(worldForeground: true);
        SendMessage(fixture.Surface.Handle, message, (IntPtr)data, (IntPtr)0x001E001E);
        Assert.False(fixture.Surface.Capture);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Fact]
    public void ReleaseBarrierCannotClaimAnotherWindowsPressOrItsReleaseOverWorld() => Sta(() =>
    {
        int held = 2;
        using var fixture = new Fixture(worldForeground: true, physicalButtons: () => held);
        var world = Assert.IsType<WorldCompositionSurface>(fixture.Surface);
        using var other = new QuietDialog { FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual, Bounds = world.Bounds };
        other.Show();
        PlaceAboveDesktop(other);
        var p = fixture.Hit;
        Assert.Equal(other.Handle, WindowFromPoint(p)); // Overlap, including the taskbar case.
        world.Input.RetireLegacyHudGesture();
        Assert.True(world.Input.IsDragging);
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, Down, 0));
        other.Hide();
        Assert.Equal(world.Handle, WindowFromPoint(p));
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, Up, 0));
        Assert.True(world.Input.IsDragging); // The original held button still gates business input.
        Assert.Empty(fixture.Sink.Sent);
        held = 0;
        world.Input.FlushMove();
        Assert.False(world.Input.IsDragging);
        Assert.True(world.Input.RouteCapturedPointer(p.X, p.Y, Down, 0));
        Assert.True(world.Input.RouteCapturedPointer(p.X, p.Y, Up, 0));
        world.Input.Drain();
        Assert.Collection(fixture.Sink.Sent, d => Assert.Equal(Down, d.Message), u => Assert.Equal(Up, u.Message));
    });

    [Theory]
    [InlineData(0x201, 0x202, 0x204, 0x205)]
    [InlineData(0x204, 0x205, 0x201, 0x202)]
    public void WorldDragKeepsOnlyItsOwnReleaseOutside(int down, int up, int otherDown, int otherUp) => Sta(() =>
    {
        using var fixture = new Fixture(worldForeground: true);
        var world = Assert.IsType<WorldCompositionSurface>(fixture.Surface);
        var p = fixture.Hit;
        Assert.True(world.Input.RouteCapturedPointer(p.X, p.Y, down, 0));
        world.Input.Drain();
        Assert.True(world.Input.IsDragging);
        Assert.False(world.Input.RouteCapturedPointer(-32000, -32000, otherDown, 0));
        Assert.False(world.Input.RouteCapturedPointer(p.X, p.Y, otherUp, 0));
        Assert.False(world.Input.RouteCapturedPointer(-32000, -32000, 0x20A, 120u << 16));
        Assert.True(world.Input.RouteCapturedPointer(-32000, -32000, up, 0));
        world.Input.Drain();
        Assert.False(world.Input.IsDragging);
        Assert.Collection(fixture.Sink.Sent, d => Assert.Equal(down, d.Message), u => Assert.Equal(up, u.Message));
        Assert.False(world.Capture);
        Assert.Empty(fixture.Focus.Writes);
    });

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void GpuRootLeavesTheWindowFrameNativeAndKeepsTheClientDrag(bool childAnchor) => Sta(() =>
    {
        var work = Screen.PrimaryScreen.WorkingArea;
        using var root = new QuietDialog { FormBorderStyle = FormBorderStyle.Sizable,
            StartPosition = FormStartPosition.Manual, Location = new Point(work.Left + 50, work.Top + 100),
            ClientSize = new Size(400, 200) };
        Control anchor = root;
        if (childAnchor) root.Controls.Add(anchor = new Panel { Dock = DockStyle.Fill });
        root.Show();
        PlaceAboveDesktop(root);
        var sink = new RecordingSink();
        using var input = new WorldPointerSession(root, anchor, () => root.Handle, sink,
            physicalButtons: () => 0, captureWindow: () => IntPtr.Zero, foregroundWindow: () => root.Handle);
        input.BindPassiveInput(R1UiAdapterTests.StartGameAuthority(), () => true);
        input.PresentOutput();

        // WindowFromPoint returns the same root HWND for the title and the caption buttons.
        Point Caption() => root.PointToScreen(new Point(120, -7));
        var title = Caption();
        foreach (var p in new[] { title, root.PointToScreen(new Point(root.ClientSize.Width - 20, -12)),
            root.PointToScreen(new Point(-1, 60)) })
        {
            Assert.Equal(root.Handle, WindowFromPoint(p));
            Assert.False(input.RouteCapturedPointer(p.X, p.Y, Down, 0));
            Assert.False(input.RouteCapturedPointer(p.X, p.Y, Up, 0));
            Assert.False(input.RouteCapturedPointer(p.X, p.Y, 0x204, 0));
            Assert.False(input.RouteCapturedPointer(p.X, p.Y, 0x205, 0));
            Assert.False(input.RouteCapturedPointer(p.X, p.Y, 0x20A, 120u << 16));
        }
        input.Drain();
        Assert.Empty(sink.Sent);
        Assert.False(input.IsDragging);

        // The old title pixel becomes client content after moving the window.
        root.Top -= 40;
        Assert.Equal(anchor.Handle, WindowFromPoint(title));
        var outside = Caption();
        Assert.Equal(root.Handle, WindowFromPoint(outside));
        Assert.False(input.RouteCapturedPointer(outside.X, outside.Y, Down, 0));
        Assert.True(input.RouteCapturedPointer(title.X, title.Y, Down, 0));
        input.Drain();
        Assert.False(input.RouteCapturedPointer(outside.X, outside.Y, 0x200, 0));
        Assert.True(input.RouteCapturedPointer(outside.X, outside.Y, Up, 0));
        input.Drain();
        Assert.Collection(sink.Sent, d => Assert.Equal(Down, d.Message),
            m => Assert.Equal(0x200, m.Message), u => Assert.Equal(Up, u.Message));
        Assert.False(input.IsDragging);
        Assert.False(root.Capture);
    });

    [Fact]
    public void UserReturnAddsNoFlashFocusOrInputQueueAttachmentApi()
    {
        foreach (var method in typeof(WindowManager).GetMethods(BindingFlags.Instance | BindingFlags.Static
            | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
        {
            var import = method.GetCustomAttribute<DllImportAttribute>();
            if (import == null) continue;
            Assert.DoesNotMatch(@"^(SetFocus|AttachThreadInput)$", import.EntryPoint ?? method.Name);
        }
    }

    private static void Sta(Action action) => R1UiAdapterTests.Sta(action);
    private static void Set(GuardianForm target, string field, object value) => typeof(GuardianForm)
        .GetField(field, BindingFlags.Instance | BindingFlags.NonPublic).SetValue(target, value);

    private sealed class QuietRoot(bool worker) : GuardianForm(null, false, "", false, true, worker, false)
    {
        protected override bool ShowWithoutActivation => true;
    }

    private sealed class QuietDialog : Form
    {
        protected override bool ShowWithoutActivation => true;
    }

    // Put each HWND in the owner's topmost group after its own presentation path.
    private static void PlaceAboveDesktop(Form window) =>
        Assert.True(SetWindowPos(window.Handle, (IntPtr)(-1) /* HWND_TOPMOST */, 0, 0, 0, 0,
            0x0213 /* SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER */));

    private sealed class Fixture : IDisposable
    {
        internal readonly GuardianForm Root;
        internal readonly SessionInputAuthority Authority = R1UiAdapterTests.StartGameAuthority();
        internal readonly RecordingFocusApi Focus = new();
        internal readonly RecordingSink Sink = new();
        internal readonly SolidWidget Widget;
        internal readonly WindowManager Manager;
        internal readonly Form Surface;
        internal readonly Point Hit;
        internal int BoundaryChanges;

        internal Fixture(bool hud = false, bool worker = false, bool worldForeground = false,
            Func<int> physicalButtons = null, Func<IntPtr> captureWindow = null)
        {
            Root = new QuietRoot(worker);
            Root.StartPosition = FormStartPosition.Manual;
            var working = Screen.PrimaryScreen.WorkingArea;
            Root.Location = new Point(working.Left + 20, working.Top + 20);
            Root.Show();
            PlaceAboveDesktop(Root);
            var origin = Root.FlashHostPanel.PointToScreen(new Point(24, 24));
            var bounds = new Rectangle(origin, new Size(160, 90));
            Hit = new Point(bounds.Left + 30, bounds.Top + 30);
            Widget = new SolidWidget(bounds);
            Manager = new WindowManager(Focus, IntPtr.Zero);
            Manager.ConfigurePassiveInput(Authority, Root);
            Manager.UserReturnBoundaryChanged = () => BoundaryChanges++;
            if (hud)
            {
                Surface = ShowHud(Widget);
            }
            else
            {
                var world = new WorldCompositionSurface(() => Root.FlashHostPanel.Handle, Sink,
                    physicalButtons: physicalButtons ?? (() => 0), captureWindow: captureWindow ?? (() => IntPtr.Zero),
                    foregroundWindow: () => Root.Handle) { Owner = Root, Bounds = bounds };
                world.Input.BindPassiveInput(Authority, () => worldForeground, Manager.HandleUserReturnWindowMessage);
                world.Show();
                Surface = world;
            }
            PlaceAboveDesktop(Surface);
            Assert.True(IsWindowVisible(Surface.Handle));
            Assert.Equal(Surface.Handle, WindowFromPoint(Hit));
        }

        internal NativeHudOverlay ShowHud(SolidWidget widget)
        {
            var native = new NativeHudOverlay(Root, Root.FlashHostPanel);
            native.BindPointerAuthority(Authority);
            native.UserReturnWindowMessage = Manager.HandleUserReturnWindowMessage;
            native.AddWidget(widget);
            native.SetReady();
            return native;
        }

        internal ReturnPointerRoute Observe(int message, uint flags = 0, int age = 0) =>
            Manager.ObserveUserReturnPointer(message, Hit, 0, flags, unchecked((uint)(Environment.TickCount - age)));
        internal void Arm(int age = 0)
        {
            Assert.Equal(ReturnPointerRoute.PassToWindow, Observe(Down, age: age));
            Assert.True(Manager.UserReturnInputBlocked);
        }
        internal void Release()
        {
            // The original Down reached Windows. Its real Up must also reach
            // Windows to clear async button state, while bypassing Host routing.
            Assert.Equal(ReturnPointerRoute.PassToWindow, Observe(Up));
            Assert.False(Manager.UserReturnInputBlocked);
        }
        internal IntPtr MouseActivate() => SendMessage(Surface.Handle, UserReturnActivationTests.MouseActivate, Root.Handle, ActivateLeft);
        internal void AcquireText()
        {
            const string endpoint = "test.return.editor";
            var lease = Authority.AcquireText(endpoint, Authority.NextInstanceGeneration(endpoint),
                new(Authority.CurrentSessionId, Root.Handle, Root.FlashHostPanel.Handle, 1, true));
            Assert.NotNull(lease);
        }
        public void Dispose()
        {
            Manager.StopWatchdog();
            Manager.StopPassiveFocusAudit();
            Surface.Dispose();
            Root.Dispose();
            LogManager.Init(null, null);
        }
    }

    private sealed class RecordingFocusApi : IFlashFocusWindowApi
    {
        internal IntPtr Foreground;
        internal bool Accept = true;
        internal Action BeforeWrite;
        internal readonly List<IntPtr> Writes = new();
        public IntPtr GetForegroundWindow() => Foreground;
        public bool IsWindow(IntPtr window) => window != IntPtr.Zero;
        public bool SetForegroundWindow(IntPtr window)
        {
            Writes.Add(window);
            BeforeWrite?.Invoke();
            if (Accept) Foreground = window;
            return Accept;
        }
    }

    private sealed class RecordingSink : IWorldPointerSink
    {
        internal readonly List<PointerPacket> Sent = new();
        public PointerPostStatus Send(in PointerPacket packet, Point point) { Sent.Add(packet); return PointerPostStatus.Posted; }
        public bool RaiseMinEpoch(uint epoch) => true;
        public long EndpointConsumedSeq => -1;
    }

    private sealed class SolidWidget(Rectangle bounds, bool interactive = true) : INativeHudWidget
    {
        internal readonly List<MouseEventKind> Events = new();
        internal Point? LastHitTest;
        public Rectangle ScreenBounds => bounds;
        public bool Visible => true;
        public bool WantsAnimationTick => false;
        public event EventHandler BoundsOrVisibilityChanged { add { } remove { } }
        public event EventHandler RepaintRequested { add { } remove { } }
        public event EventHandler AnimationStateChanged { add { } remove { } }
        public void Paint(Graphics graphics, float dpr, Point origin) =>
            graphics.FillRectangle(Brushes.Black, bounds.X - origin.X, bounds.Y - origin.Y, bounds.Width, bounds.Height);
        public bool TryHitTest(Point point)
        {
            LastHitTest = point;
            return interactive && bounds.Contains(point);
        }
        public void Tick(int deltaMs) { }
        public void OnMouseEvent(MouseEventArgs args, MouseEventKind kind) => Events.Add(kind);
    }

    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    private static extern IntPtr SendMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
