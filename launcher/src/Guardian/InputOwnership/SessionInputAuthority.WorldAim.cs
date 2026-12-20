using System;
using System.Drawing;

namespace CF7Launcher.Guardian.InputOwnership;

// Read-only projection of the existing admitted world hover. This channel never
// creates a pointer ticket, changes keyboard admission or submits a fire edge.
// Older AS2 peers see no new packet: only an exact WorldAimRequest arms replies.
internal sealed partial class SessionInputAuthority
{
    private Point? _worldAimPoint;
    private long _worldAimPointerEpoch, _worldAimGeometry;
    private long _worldAimObservedAt;
    private long _worldAimRequestedAt;
    private int _worldAimRequest, _worldAimScope, _worldAimSequence;
    private InputWireRecord? _worldAimOutput;
    private bool _aimAcceptsLeft, _aimAcceptsBoth;
    private string _mouseFireMode = "both";
    private int _mouseTurn = 2;
    private bool _mouseSwap;
    private AimButton _leftAim, _rightAim;
    private bool _cursorIdle;
    private Point? _cursorScreen;

    // UI cursor activity and the compositor's periodic hover are different
    // signals. Only actual displacement or a posted button Down can wake aim.
    internal void ObserveCursorPosition(Point screen)
    {
        lock (_gate)
        {
            if (_cursorScreen.HasValue && _cursorScreen.Value != screen) _cursorIdle = false;
            _cursorScreen = screen;
        }
    }

    internal bool TryIdleWorldAim()
    {
        lock (_gate)
        {
            if (WantsWorldAimSample && (_leftAim.Gesture != 0 || _rightAim.Gesture != 0 ||
                _leftAim.Tap || _rightAim.Tap)) return false;
            _cursorIdle = true;
            InvalidateWorldAim();
            return true;
        }
    }

    // The physical gesture is shared by a chord. Each button still needs its
    // own admitted Down, one release and a separate short-tap lifetime.
    private struct AimButton
    {
        public uint Gesture;
        public bool Tap;
        private bool _reported;
        private long _pressedAt;

        public bool Down(uint gesture)
        {
            if (Gesture != 0) return false;
            this = new AimButton { Gesture = gesture, _pressedAt = Environment.TickCount64 };
            return true;
        }

        public bool Up(uint gesture)
        {
            if (Gesture != gesture) return false;
            Tap = !_reported && Environment.TickCount64 - _pressedAt is >= 0 and <= 150;
            Gesture = 0;
            return true;
        }

        public int Read()
        {
            if (Tap) { Tap = false; return 2; }
            if (Gesture == 0) return 0;
            _reported = true;
            return 1;
        }
    }

    internal void ConfigureWorldAim(string fireMode, string turnMode, bool swap)
    {
        lock (_gate)
        {
            _mouseFireMode = fireMode;
            _mouseTurn = turnMode == "aim" ? 2 : turnMode == "fire" ? 1 : 0;
            _mouseSwap = swap;
            if (_aimAcceptsBoth) InvalidateWorldAim();
        }
    }

    internal bool WantsWorldAimRight
    {
        get { lock (_gate) return _aimAcceptsBoth && _mouseFireMode == "both" && WantsWorldAimSample; }
    }

    private void ResetAimPress() => _leftAim = _rightAim = default;

    // Called under the dispatch lock of the posted world ticket. No keyboard
    // bit, independent capture or inferred press from a move's button flags.
    internal void ObserveWorldAimPacket(Point point, int message, int buttons, uint gesture)
    {
        lock (_gate)
        {
            if (message == 0x200 && buttons == 0)
            {
                if (_leftAim.Gesture != 0 || _rightAim.Gesture != 0) InvalidateWorldAim();
                if (!_leftAim.Tap && !_rightAim.Tap) ObserveWorldAim(point);
                return;
            }
            if (!_aimAcceptsLeft || !WantsWorldAimSample || gesture == 0 ||
                (_leftAim.Gesture != 0 && gesture != _leftAim.Gesture) ||
                (_rightAim.Gesture != 0 && gesture != _rightAim.Gesture))
            {
                InvalidateWorldAim();
                return;
            }
            bool ok = message switch
            {
                0x200 => true,
                0x201 or 0x203 => _leftAim.Down(gesture),
                0x202 => _leftAim.Up(gesture),
                0x204 or 0x206 => WantsWorldAimRight && _rightAim.Down(gesture),
                0x205 => WantsWorldAimRight && _rightAim.Up(gesture),
                _ => false
            };
            int held = (_leftAim.Gesture == 0 ? 0 : 1) | (_rightAim.Gesture == 0 ? 0 : 2);
            // In LR1 a normal in-world Up ends the hold on the next sample.
            // A synthetic revoke here used to overwrite an already sampled Down
            // in the writer slot or on the Flash side in the same frame.
            // HUD, geometry, focus and mismatched gestures still cancel at once.
            if (!ok || buttons != held || (!_aimAcceptsBoth && held == 0 && !_leftAim.Tap && !_rightAim.Tap))
            {
                InvalidateWorldAim();
                return;
            }
            // Wake synchronously on the first admitted click, even at the same pixel.
            // Do not stop answering LR1 while idle: right-click routing needs the grant.
            if (message is 0x201 or 0x203 or 0x204 or 0x206) _cursorIdle = false;
            // A timer refresh before the next poll must not move a tap to a
            // different target. Its partner may still be holding the trigger.
            if (message != 0x200 || (!_leftAim.Tap && !_rightAim.Tap)) ObserveWorldAim(point);
        }
    }

    internal bool WantsWorldAimSample
    {
        get { lock (_gate) return _game && _worldAimRequest > 0 &&
            (!_aimAcceptsBoth || _mouseFireMode != "off") &&
            Environment.TickCount64 - _worldAimRequestedAt is >= 0 and <= 250; }
    }

    internal void ObserveWorldAim(Point stage256)
    {
        lock (_gate)
        {
            if (_cursorIdle || !PointerAvailable || !WorldPointerAvailable || stage256.X < 0 || stage256.X >= 1024 * 256 ||
                stage256.Y < 0 || stage256.Y >= 576 * 256)
            {
                InvalidateWorldAim();
                return;
            }
            _worldAimPoint = stage256;
            _worldAimPointerEpoch = _pointerEpoch;
            _worldAimGeometry = _geometry;
            _worldAimObservedAt = Environment.TickCount64;
        }
    }

    internal void InvalidateWorldAim()
    {
        lock (_gate)
        {
            ResetAimPress();
            if (!_worldAimPoint.HasValue)
            {
                if (!_game) _worldAimOutput = null;
                return;
            }
            _worldAimPoint = null;
            // An unsent positive reply cannot survive a geometry/HUD change.
            _worldAimOutput = null;
            if (_worldAimRequest > 0 && _game) QueueWorldAimReply();
        }
    }

    private bool ReceiveWorldAimRequest(string[] fields)
    {
        bool both = fields.Length == 8 && fields[7] == "LR1";
        bool left = both || (fields.Length == 8 && fields[7] == "L1");
        if (!left && fields.Length != 7 || !Number(fields[4], out int epoch) || epoch != _epoch ||
            !Number(fields[5], out int request) || request <= _worldAimRequest ||
            !Number(fields[6], out int scope) || scope < _worldAimScope || !PointerAvailable || !WorldPointerAvailable ||
            _pointerEpoch > int.MaxValue || _geometry > int.MaxValue || _worldAimSequence == int.MaxValue)
            return false;
        // A new manual/scene scope requires a fresh admitted hover after its
        // request. Never carry a stationary point across an AS2 owner change.
        if (scope != _worldAimScope || left != _aimAcceptsLeft || both != _aimAcceptsBoth || !WantsWorldAimSample)
        {
            _worldAimPoint = null;
            ResetAimPress();
        }
        _aimAcceptsLeft = left;
        _aimAcceptsBoth = both;
        _worldAimRequest = request;
        _worldAimScope = scope;
        _worldAimRequestedAt = Environment.TickCount64;
        QueueWorldAimReply();
        return true;
    }

    private void QueueWorldAimReply()
    {
        if (!_bound || !_game || _worldAimSequence == int.MaxValue ||
            _pointerEpoch > int.MaxValue || _geometry > int.MaxValue) return;
        bool valid = !_cursorIdle && PointerAvailable && WorldPointerAvailable && _worldAimPoint.HasValue &&
            (!_aimAcceptsBoth || _mouseFireMode != "off") &&
            _worldAimPointerEpoch == _pointerEpoch && _worldAimGeometry == _geometry &&
            Environment.TickCount64 - _worldAimObservedAt is >= 0 and <= 250;
        Point point = valid ? _worldAimPoint.Value : Point.Empty;
        if (!valid) ResetAimPress();
        int primary = _leftAim.Read(), secondary = _rightAim.Read();
        if (_aimAcceptsBoth && _mouseFireMode == "both" && _mouseSwap)
            (primary, secondary) = (secondary, primary);
        string suffix = _aimAcceptsBoth
            ? FormattableString.Invariant($"|{primary}|{secondary}|{(valid ? _mouseTurn : 0)}")
            : _aimAcceptsLeft ? "|" + primary : "";
        // A single coalesced slot; cancellation controls retain their priority.
        _worldAimOutput = new(_connection, FormattableString.Invariant(
            $"I1|WorldAim|{CurrentSessionId}|{_connection}|{_epoch}|{_worldAimRequest}|{_worldAimScope}|{++_worldAimSequence}|{_pointerEpoch}|{_geometry}|{(valid ? 1 : 0)}|{point.X}|{point.Y}{suffix}"));
        WakeWriter();
    }

    private void ClearWorldAim()
    {
        _worldAimPoint = null;
        _worldAimOutput = null;
        ResetAimPress();
        _aimAcceptsLeft = _aimAcceptsBoth = false;
        _worldAimRequest = _worldAimScope = _worldAimSequence = 0;
    }
}
