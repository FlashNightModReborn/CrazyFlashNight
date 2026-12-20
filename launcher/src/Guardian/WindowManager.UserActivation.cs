using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Guardian.WorldCompositor;

namespace CF7Launcher.Guardian;

public partial class WindowManager
{
    private readonly PhysicalReturnGesture _userReturn = new();
    private sealed record UserReturnTarget(Form Surface, IntPtr Window, IntPtr Root,
        SessionInputAuthority Authority, int Connection, long PointerEpoch, long Observation,
        long Geometry, Rectangle Bounds, IntPtr Foreground, Point Point,
        int ButtonMessage, uint HookTime, string MouseId);
    private UserReturnTarget _userReturnTarget;
    internal bool UserReturnInputBlocked
    {
        get
        {
            if (_userReturn.PendingOsReleaseButtons != 0)
            {
                if (!OnInputDesktop()) return true; // Async zero on an inaccessible desktop is unknown.
                // GetAsyncKeyState uses physical L/R, while button messages may
                // be swapped. Both primary keys neutral is a conservative proof
                // for either logical release; never clear against the wrong key.
                bool primaryHeld = PassiveKeyHeld(1) | PassiveKeyHeld(2);
                int held = (primaryHeld ? 3 : 0)
                    | (PassiveKeyHeld(4) ? 16 : 0) | (PassiveKeyHeld(5) ? 32 : 0)
                    | (PassiveKeyHeld(6) ? 64 : 0);
                _userReturn.ObserveOsButtons(held);
            }
            return _userReturn.BlocksInput || _userReturn.PendingOsReleaseButtons != 0;
        }
    }
    internal Action UserReturnBoundaryChanged;

    // Existing WH_MOUSE_LL calls this before HUD/world routing. No activation,
    // capture, SendMessage or Flash-thread call is allowed in this method.
    internal ReturnPointerRoute ObserveUserReturnPointer(int message, Point screen, uint data, uint flags, uint time,
        string mouseId = null)
    {
        // Admission is refreshed only after this hook via the queued callback /
        // existing heartbeat. Its source audit can touch the Flash thread; never
        // run it here even when a second click arrives before admission settles.
        bool wasBlocked = _userReturn.BlocksInput;
        bool down = PhysicalReturnGesture.DownFamily(message) != 0;
        if (!wasBlocked && !down && _userReturn.PendingOsReleaseButtons == 0) return ReturnPointerRoute.Normal;
        IntPtr foreground = _focusApi.GetForegroundWindow();
        Form surface = null;
        bool mayBegin = false;
        if ((down || (wasBlocked && message is 0x20A or 0x20E)) && (flags & 3) == 0)
        {
            // Normal foreground clicks keep the old route, including text/panel clicks.
            if (!wasBlocked && _userReturn.PendingOsReleaseButtons == 0 && IsPassiveInputWindow(foreground))
                return ReturnPointerRoute.Normal;
            surface = ReturnSurfaceAt(screen);
            mayBegin = surface != null && CanAcceptUserReturn()
                && !IsSessionOwnedSource(foreground, _passiveRoot)
                && NoNativeInteraction(foreground) && OnInputDesktop()
                && _focusApi.GetForegroundWindow() == foreground;
        }
        var route = _userReturn.Observe(message, data, flags, time, surface != null, mayBegin);
        if (!wasBlocked && _userReturn.BlocksInput)
        {
            var authority = PassiveInput;
            authority.ObserveSourceLost("user_return_gesture");
            authority.SetBusinessEligible(false, "user_return_gesture");
            // Capture after revocation: the old epoch must never mint this receipt.
            _userReturnTarget = new(surface, surface.Handle, _passiveRoot, authority,
                authority.ConnectionIncarnation, authority.CurrentPointerEpoch,
                authority.ObservationGeneration, authority.CurrentGeometryVersion,
                surface.Bounds, foreground, screen, message, time, mouseId);
            UserReturnBoundaryChanged?.Invoke();
            TraceUserReturn("armed", _userReturnTarget, false, false);
        }
        else if (wasBlocked && !_userReturn.BlocksInput)
        {
            // Advance the existing HUD queued-edge boundary before any re-admission.
            UserReturnBoundaryChanged?.Invoke();
            TraceUserReturn("released", _userReturnTarget, false, false);
            _userReturnTarget = null;
            // Leave the LL callback before sampling OS state. The existing
            // heartbeat remains the fallback; this edge only refreshes the same
            // R1 admission path, and never grants directly or retries activation.
            var root = _sessionRoot;
            if (root?.IsHandleCreated == true && !root.IsDisposed && !root.Disposing)
                try { root.BeginInvoke((Action)(() => {
                    if (!UserReturnInputBlocked && ReferenceEquals(root, _sessionRoot)
                        && !root.IsDisposed && !root.Disposing)
                        PassiveForegroundChanged?.Invoke();
                })); }
                catch (InvalidOperationException) { } // Session closed after release.
        }
        return route;
    }

    // Only these two current, passive presentation consumers participate. Text,
    // Web panels, system windows and the title bar retain their native paths.
    private Form ReturnSurfaceAt(Point point)
    {
        var surface = Control.FromHandle(FocusWindowSnapshot.WindowFromPoint(point)) as Form;
        if (surface == null || !surface.IsHandleCreated || surface.IsDisposed || surface.Disposing
            || !IsWindowVisibleForReturn(surface.Handle) || !ReferenceEquals(surface.Owner, _sessionRoot)) return null;
        return surface switch
        {
            WorldCompositionSurface world when world.OwnsUserReturnInput(PassiveInput) => world,
            NativeHudOverlay hud when hud.OwnsUserReturnInput(_sessionRoot, PassiveInput) => hud,
            _ => null
        };
    }

    private bool CanAcceptUserReturn() => _allowForeground && PassiveInput != null
        && PassiveInput.Bound && PassiveInput.CurrentTextLease == null
        && _sessionRoot is GuardianForm root && root.IsHandleCreated && root.Handle == _passiveRoot
        && !root.ArenaWorkerMode
        && root.Visible && !root.IsDisposed && !root.Disposing && !root.IsShutdownAdmissionClosed
        && !root.IsSessionLocked && !root.NativeInteractionActive && !root.NativeMoveSizeActive
        && root.BootstrapPanel?.Visible != true && _focusApi.IsWindow(_passiveRoot)
        && IsWindowEnabled(_passiveRoot) && !IsIconic(_passiveRoot);

    internal bool HandleUserReturnWindowMessage(Form surface, int message, IntPtr lParam)
    {
        var target = _userReturnTarget;
        if (message == 0x82) // WM_NCDESTROY: a recycled HWND cannot inherit a receipt.
        {
            if (ReferenceEquals(target?.Surface, surface)) _userReturn.InvalidateActivation();
            return false;
        }
        if (!_userReturn.BlocksInput || target == null || !ReferenceEquals(target.Surface, surface)) return false;
        int down = message == 0x21 ? (int)((lParam.ToInt64() >> 16) & 0xffff) : message;
        if (PhysicalReturnGesture.DownFamily(down) == 0) return false;
        // WM_MOUSEACTIVATE is sent, not dequeued: GetMessageTime is not its time.
        uint? queuedTime = message == 0x21 ? null : unchecked((uint)GetMessageTimeForReturn());
        bool receipt = _userReturn.TakeActivation(down, unchecked((uint)Environment.TickCount), queuedTime);
        bool attempted = false, result = false;
        string reason = receipt ? "qualification_changed" : "receipt_rejected";
        if (receipt && CanAcceptUserReturn() && surface.IsHandleCreated && surface.Handle == target.Window
            && _passiveRoot == target.Root && ReferenceEquals(PassiveInput, target.Authority)
            && PassiveInput.ConnectionIncarnation == target.Connection
            && PassiveInput.CurrentPointerEpoch == target.PointerEpoch
            && PassiveInput.ObservationGeneration == target.Observation
            && PassiveInput.CurrentGeometryVersion == target.Geometry && surface.Bounds == target.Bounds
            && ReferenceEquals(ReturnSurfaceAt(target.Point), surface) && OnInputDesktop())
        {
            IntPtr foreground = _focusApi.GetForegroundWindow();
            if (foreground == target.Root) { result = true; reason = "already_root"; }
            else if (foreground == target.Foreground && NoNativeInteraction(foreground)
                && _focusApi.GetForegroundWindow() == foreground)
            {
                attempted = true;
                result = _focusApi.SetForegroundWindow(target.Root);
                reason = result ? "os_accepted" : "os_refused";
            }
            else reason = "foreground_or_native_changed";
        }
        TraceUserReturn(receipt ? "attempt" : "rejected", target, attempted, result, reason);
        // The OS result/readback is diagnostic only. Existing exact-foreground,
        // held-key reconciliation and cancellation ACKs decide subsequent grants.
        return true; // Receiver eats this Down even when Windows denies activation.
    }

    private void InvalidateUserReturnActivation() => _userReturn.InvalidateActivation();

    private bool NoNativeInteraction(IntPtr foreground)
    {
        bool Clear(uint thread)
        {
            if (thread == 0) return false;
            var gui = new GUITHREADINFO { cbSize = Marshal.SizeOf<GUITHREADINFO>() };
            return GetGUIThreadInfo(thread, ref gui) && gui.hwndCapture == IntPtr.Zero
                && gui.hwndMenuOwner == IntPtr.Zero && gui.hwndMoveSize == IntPtr.Zero
                && (gui.flags & 0x1e) == 0;
        }
        return Clear(GetWindowThreadProcessId(_passiveRoot, out _))
            && (foreground == IntPtr.Zero || Clear(GetWindowThreadProcessId(foreground, out _)));
    }

    private static bool OnInputDesktop()
    {
        IntPtr input = OpenInputDesktopForReturn(0, false, 1 /* DESKTOP_READOBJECTS */);
        if (input == IntPtr.Zero) return false;
        try
        {
            string Name(IntPtr desktop)
            {
                var name = new StringBuilder(256);
                return GetUserObjectInformationForReturn(desktop, 2, name, 512, out _) ? name.ToString() : "";
            }
            string active = Name(input);
            return active.Length != 0 && active == Name(GetThreadDesktopForReturn(GetCurrentThreadIdForReturn()));
        }
        finally { CloseDesktopForReturn(input); }
    }

    private void TraceUserReturn(string phase, UserReturnTarget target, bool attempted, bool result, string reason = null)
    {
        if (!FocusTrace.Enabled) return;
        FocusTrace.Record("activation.user_return", new { phase, attempted, result, reason,
            session = target?.Authority.CurrentSessionId, connection = target?.Connection,
            mouseId = target?.MouseId, hookTime = target?.HookTime,
            buttonMessage = target?.ButtonMessage, point = target?.Point,
            observedForeground = target?.Foreground.ToInt64(),
            pointerEpoch = target?.PointerEpoch, observation = target?.Observation,
            blocked = _userReturn.BlocksInput, pendingOsRelease = _userReturn.PendingOsReleaseButtons,
            root = FocusWindowSnapshot.Describe(_passiveRoot),
            receiver = FocusWindowSnapshot.Describe(target?.Window ?? IntPtr.Zero),
            foreground = FocusWindowSnapshot.Describe(_focusApi.GetForegroundWindow()) }, target?.MouseId);
    }

    [DllImport("user32.dll", EntryPoint = "GetMessageTime")] private static extern int GetMessageTimeForReturn();
    [DllImport("user32.dll", EntryPoint = "IsWindowVisible")] private static extern bool IsWindowVisibleForReturn(IntPtr window);
    [DllImport("user32.dll", EntryPoint = "OpenInputDesktop")] private static extern IntPtr OpenInputDesktopForReturn(uint flags, bool inherit, uint access);
    [DllImport("user32.dll", EntryPoint = "CloseDesktop")] private static extern bool CloseDesktopForReturn(IntPtr desktop);
    [DllImport("user32.dll", EntryPoint = "GetThreadDesktop")] private static extern IntPtr GetThreadDesktopForReturn(uint thread);
    [DllImport("kernel32.dll", EntryPoint = "GetCurrentThreadId")] private static extern uint GetCurrentThreadIdForReturn();
    [DllImport("user32.dll", EntryPoint = "GetUserObjectInformationW", CharSet = CharSet.Unicode)]
    private static extern bool GetUserObjectInformationForReturn(IntPtr handle, int index, StringBuilder value, uint size, out uint needed);
}
