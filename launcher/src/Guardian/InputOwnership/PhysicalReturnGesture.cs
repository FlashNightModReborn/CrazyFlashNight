using System;

namespace CF7Launcher.Guardian.InputOwnership;

internal enum ReturnPointerRoute { Normal, PassToWindow, Consume }

// A one-click transport fence, not an input authority. Only a non-injected LL
// Down can arm it; only the receiving window may spend its activation receipt.
// SessionInputAuthority still owns all cancellation, neutral and business grants.
internal sealed class PhysicalReturnGesture
{
    internal const int MaxAgeMs = 500;
    private int _ownedButtons;
    private int _passedButtons;
    private int _pendingDown;
    private uint _pendingTime;
    internal bool BlocksInput => _ownedButtons != 0;
    internal bool HasActivation => _pendingDown != 0;
    internal int PendingOsReleaseButtons { get; private set; }

    // An OS snapshot can confirm an already observed real Up, never manufacture
    // one. This prevents admission from reconciling the pre-Up asynchronous state.
    internal void ObserveOsButtons(int heldButtons) => PendingOsReleaseButtons &= heldButtons;

    internal ReturnPointerRoute Observe(int message, uint data, uint flags, uint time,
        bool returnHit, bool mayBegin)
    {
        int down = DownFamily(message);
        bool up = message is 0x202 or 0x205 or 0x208 or 0x20C;
        int bit = ButtonBit(message, data);
        bool injected = (flags & 3) != 0;
        if (BlocksInput)
        {
            if (up && (_ownedButtons & bit) != 0)
            {
                if (injected) return ReturnPointerRoute.Consume;
                bool passedDown = (_passedButtons & bit) != 0;
                _ownedButtons &= ~bit;
                _passedButtons &= ~bit;
                InvalidateActivation();
                if (passedDown) PendingOsReleaseButtons |= bit;
                // A Down delivered to Windows needs its real Up there too;
                // LL consumption would leave asynchronous button state down.
                // PassToWindow still bypasses all Host business routing.
                return passedDown ? ReturnPointerRoute.PassToWindow : ReturnPointerRoute.Consume;
            }
            if (down != 0)
            {
                InvalidateActivation();
                // A new external drag keeps its own Down/Up. Never consume its Up.
                if ((_ownedButtons & bit) != 0 || (returnHit && !injected))
                {
                    if (!injected) _ownedButtons |= bit;
                    return ReturnPointerRoute.Consume;
                }
            }
            if (message is 0x20A or 0x20E && returnHit) return ReturnPointerRoute.Consume;
            return ReturnPointerRoute.PassToWindow;
        }
        if (PendingOsReleaseButtons != 0) return ReturnPointerRoute.PassToWindow;
        if (down == 0 || injected || !returnHit || !mayBegin) return ReturnPointerRoute.Normal;
        _ownedButtons = bit;
        _passedButtons = bit;
        _pendingDown = down;
        _pendingTime = time;
        // Preserve OS targeting/last-input semantics. The receiver eats this Down.
        return ReturnPointerRoute.PassToWindow;
    }

    internal bool TakeActivation(int message, uint now, uint? queuedTime = null)
    {
        if (_pendingDown == 0 || DownFamily(message) != _pendingDown) return false;
        int age = unchecked((int)(now - _pendingTime));
        bool current = BlocksInput && age >= 0 && age <= MaxAgeMs
            && (!queuedTime.HasValue || queuedTime.Value == _pendingTime);
        InvalidateActivation(); // Spend before any reentrant user32 call, even on rejection.
        return current;
    }

    internal void InvalidateActivation() => _pendingDown = 0;
    internal static int DownFamily(int message) => message switch
    {
        0x201 or 0x203 => 0x201, 0x204 or 0x206 => 0x204,
        0x207 or 0x209 => 0x207, 0x20B or 0x20D => 0x20B, _ => 0
    };
    private static int ButtonBit(int message, uint data) => message is >= 0x20B and <= 0x20D
        ? ((data >> 16) == 1 ? 32 : 64) : message is >= 0x207 and <= 0x209
            ? 16 : message is >= 0x204 and <= 0x206 ? 2 : 1;
}
