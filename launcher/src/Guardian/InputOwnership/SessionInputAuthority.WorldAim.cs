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
    private bool _aimAcceptsLeft, _aimDownReported, _aimTap;
    private uint _aimGesture;
    private long _aimPressedAt;

    private void ResetAimPress()
    {
        _aimGesture = 0;
        _aimDownReported = _aimTap = false;
    }

    // Called under the same dispatch lock as the actual posted world ticket.
    // No keyboard bit or second capture. A drag can continue only its own Down.
    internal void ObserveWorldAimPacket(Point point, int message, int buttons, uint gesture)
    {
        lock (_gate)
        {
            if (message == 0x200 && buttons == 0)
            {
                if (_aimGesture != 0) InvalidateWorldAim();
                if (!_aimTap) ObserveWorldAim(point);
                return;
            }
            if (!_aimAcceptsLeft || !WantsWorldAimSample || gesture == 0)
            {
                InvalidateWorldAim();
                return;
            }
            if (message is 0x201 or 0x203 && buttons == 1 && _aimGesture == 0)
            {
                ResetAimPress();
                _aimGesture = gesture;
                _aimPressedAt = Environment.TickCount64;
            }
            else if (gesture != _aimGesture || (message != 0x200 || buttons != 1) &&
                     (message != 0x202 || buttons != 0))
            {
                InvalidateWorldAim();
                return;
            }
            if (message == 0x202)
            {
                if (_aimDownReported || Environment.TickCount64 - _aimPressedAt > 150)
                {
                    InvalidateWorldAim();
                    return;
                }
                // Short down/up between polls. Retain the release point once.
                _aimGesture = 0;
                _aimTap = true;
            }
            ObserveWorldAim(point);
        }
    }

    internal bool WantsWorldAimSample
    {
        get { lock (_gate) return _game && _worldAimRequest > 0 &&
            Environment.TickCount64 - _worldAimRequestedAt is >= 0 and <= 250; }
    }

    internal void ObserveWorldAim(Point stage256)
    {
        lock (_gate)
        {
            if (!PointerAvailable || !WorldPointerAvailable || stage256.X < 0 || stage256.X >= 1024 * 256 ||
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
        bool left = fields.Length == 8 && fields[7] == "L1";
        if (!left && fields.Length != 7 || !Number(fields[4], out int epoch) || epoch != _epoch ||
            !Number(fields[5], out int request) || request <= _worldAimRequest ||
            !Number(fields[6], out int scope) || scope < _worldAimScope || !PointerAvailable || !WorldPointerAvailable ||
            _pointerEpoch > int.MaxValue || _geometry > int.MaxValue || _worldAimSequence == int.MaxValue)
            return false;
        // A new manual/scene scope requires a fresh admitted hover after its
        // request. Never carry a stationary point across an AS2 owner change.
        if (scope != _worldAimScope || left != _aimAcceptsLeft || !WantsWorldAimSample)
        {
            _worldAimPoint = null;
            ResetAimPress();
        }
        _aimAcceptsLeft = left;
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
        bool valid = PointerAvailable && WorldPointerAvailable && _worldAimPoint.HasValue &&
            _worldAimPointerEpoch == _pointerEpoch && _worldAimGeometry == _geometry &&
            Environment.TickCount64 - _worldAimObservedAt is >= 0 and <= 250;
        Point point = valid ? _worldAimPoint.Value : Point.Empty;
        int trigger = valid ? (_aimTap ? 2 : _aimGesture != 0 ? 1 : 0) : 0;
        if (trigger == 1) _aimDownReported = true;
        if (!valid || trigger == 2) ResetAimPress();
        string suffix = _aimAcceptsLeft ? (trigger == 1 ? "|1" : trigger == 2 ? "|2" : "|0") : "";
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
        _aimAcceptsLeft = false;
        _worldAimRequest = _worldAimScope = _worldAimSequence = 0;
    }
}
