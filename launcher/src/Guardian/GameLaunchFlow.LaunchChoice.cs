using System;
using System.Threading;

namespace CF7Launcher.Guardian
{
    public partial class GameLaunchFlow
    {
        // The projector may spend 90s compiling before it connects. Once AS2 has sent
        // bootstrap_handshake it has a separate 60s timeout. Never use the cold-start
        // allowance to extend the lifetime of an already parked AS2 request.
        internal const int HeldHandshakeBudgetMs = 45000;
        private long _prewarmStartedMs;
        private System.Threading.Timer _heldDeadlineTimer;
        private sealed record HeldDeadline(string Attempt, int Generation, long ReceivedMs);
        private HeldDeadline _heldDeadline;
        private bool _recyclingPrewarm;

        internal static bool HeldHandshakeExpired(long now, long received) =>
            now - received >= HeldHandshakeBudgetMs;

        private void ArmHeldDeadlineLocked()
        {
            CancelHeldDeadlineLocked();
            _heldDeadline = new(_currentAttemptId, _heldHandshakeGeneration, _heldHandshakeReceivedMs);
            _heldDeadlineTimer = new System.Threading.Timer(OnHeldDeadlineFired, _heldDeadline,
                HeldHandshakeBudgetMs, Timeout.Infinite);
        }

        private void CancelHeldDeadlineLocked()
        {
            _heldDeadline = null;
            _heldDeadlineTimer?.Dispose();
            _heldDeadlineTimer = null;
        }

        private void OnHeldDeadlineFired(object state)
        {
            lock (_stateLock)
            {
                if (state is not HeldDeadline token || !ReferenceEquals(token, _heldDeadline)
                    || token.Attempt != _currentAttemptId || token.Generation != _heldHandshakeGeneration
                    || _pendingSlot != null || _state != State.PrewarmHandshakeHeld) return;
                DegradePrewarmFailureLocked("held_deadline", true);
            }
        }

        private bool ExpirePrewarmLocked()
        {
            if (_recyclingPrewarm) return true;
            if (_pendingSlot != null || _state is not (State.WaitingConnect or State.WaitingHandshake or State.PrewarmHandshakeHeld))
                return false;
            long now = Environment.TickCount64;
            bool held = _state == State.PrewarmHandshakeHeld;
            if (held && HeldHandshakeExpired(now, _heldHandshakeReceivedMs))
                DegradePrewarmFailureLocked("held_deadline", true);
            else if (_prewarmDeadlineTimer != null && now - _prewarmStartedMs >= PREWARM_DEADLINE_MS)
                DegradePrewarmFailureLocked("deadline", true);
            return _recyclingPrewarm;
        }

        // Keep the user's intent independent of _pendingSlot. The latter authorizes
        // a real handshake and cannot be published until the save has been admitted.
        private sealed class LaunchChoice
        {
            internal string Slot;
            internal RecoveryCommand Recovery;
            internal Action Resume;
            internal Action Cancel;
            internal bool IntroComplete;
            internal bool Deferred;
            internal string FirstFailure;
        }

        private LaunchChoice _launchChoice;
        private LaunchChoice _resolvingChoice;

        private bool ChoiceAvailableLocked() =>
            _form?.IsShutdownAdmissionClosed != true && _pendingSlot == null
            && (_recyclingPrewarm || (!_prewarmAborting && _state is
                State.Idle or State.WaitingConnect or State.WaitingHandshake or State.PrewarmHandshakeHeld));

        // Once a Reset has committed, only that Reset may resume this click. A manual
        // cancellation, shutdown, or failed process stop drops the continuation instead.
        private bool AdmitChoiceLocked(LaunchChoice choice, Action resume)
        {
            if (!ReferenceEquals(_launchChoice, choice) || !ChoiceAvailableLocked() || choice.Deferred)
                return false;
            choice.Resume = resume;
            if (!ExpirePrewarmLocked()) return true;
            choice.Deferred = true;
            return false;
        }

        private bool CanCommitLaunchChoice() =>
            _socketServer.RunWithConnectionTransitionFence(CheckChoiceBeforeWrite);

        // Connection transition -> state is the same lock order as held consumption.
        // Neither lock may be retained during a disk operation or a recovery prompt.
        private bool CheckChoiceBeforeWrite()
        {
            lock (_stateLock)
            {
                var choice = _resolvingChoice;
                if (choice == null || !AdmitChoiceLocked(choice, choice.Resume)) return false;
                if (_state != State.PrewarmHandshakeHeld || IsHeldHandshakeGenerationCurrentLocked()) return true;
                // The old socket has already been retired but the replacement has not
                // yet installed its callback. A stale connection cannot admit a write.
                choice.Deferred = true;
                DegradePrewarmFailureLocked("stale_handshake", false);
                return false;
            }
        }

        // ResolveWithRecovery calls this before opening the chooser. An interactive
        // decision must not spend a finite VM handshake budget or hold its socket.
        private bool DeferChoiceUntilPrewarmClosed()
        {
            lock (_stateLock)
            {
                var choice = _resolvingChoice;
                if (choice == null || !ReferenceEquals(choice, _launchChoice) || !ChoiceAvailableLocked()) return true;
                if (_state == State.Idle) return false;
                choice.FirstFailure = "runtime_handoff_conflict";
                choice.Deferred = true;
                DegradePrewarmFailureLocked(choice.FirstFailure, true);
                return true;
            }
        }

        private void ReturnToPicker(LaunchChoice choice)
        {
            lock (_stateLock)
            {
                if (!ReferenceEquals(choice, _launchChoice) || choice.Deferred) return;
                _launchChoice = null;
                _settingsAdmission = null;
                LogManager.Log("[LaunchFlow] recovery_cancelled");
                if (_state == State.Idle)
                {
                    SetState(State.Idle, "");  // release the web loading overlay and selection latch
                    return;
                }
            }
            Reset(null, "recovery_cancelled");
        }

        private void FailChoice(LaunchChoice choice, string reason)
        {
            lock (_stateLock)
            {
                if (!ReferenceEquals(choice, _launchChoice)) return;
                if (_state != State.Idle && ChoiceAvailableLocked())
                {
                    choice.FirstFailure = reason;
                    choice.Deferred = true;
                    choice.Resume = () => FailChoice(choice, reason);
                    DegradePrewarmFailureLocked(reason, true);
                    return;
                }
                _launchChoice = null;
            }
            TransitionToErrorCore(reason, false, choice.Slot);
        }
    }
}
