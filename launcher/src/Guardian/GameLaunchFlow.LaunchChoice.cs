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
            internal bool StoreAdmitted;
            internal CF7Launcher.Save.JsonSaveSnapshot Snapshot;
            internal Action Resume;
            internal Action Cancel;
            internal Action<string> Refused;
            internal Action<string, Newtonsoft.Json.Linq.JObject> RefusedDetailed;
            internal bool IntroComplete;
            internal bool Deferred;
            internal string FirstFailure;
            internal Newtonsoft.Json.Linq.JObject FirstFailureDetail;
        }

        private LaunchChoice _launchChoice;
        private LaunchChoice _resolvingChoice;

        internal bool AvailableForOfflineEdit
        {
            get
            {
                lock (_stateLock)
                    return _state == State.Idle && !_resetInFlight && _launchChoice == null
                        && _resolvingChoice == null && ChoiceAvailableLocked();
            }
        }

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

        private void FailChoice(LaunchChoice choice, string reason, Newtonsoft.Json.Linq.JObject detail = null)
        {
            bool returnToPicker;
            lock (_stateLock)
            {
                if (!ReferenceEquals(choice, _launchChoice)) return;
                if (_state != State.Idle && ChoiceAvailableLocked())
                {
                    choice.FirstFailure = reason;
                    choice.FirstFailureDetail = detail;
                    choice.Deferred = true;
                    choice.Resume = () => FailChoice(choice, reason, detail);
                    DegradePrewarmFailureLocked(reason, true);
                    return;
                }
                _launchChoice = null;
                // A refused selection before launch has no player to retry. Return the
                // specific request to the picker. A teardown failure still enters Error.
                returnToPicker = (choice.Refused != null || choice.RefusedDetailed != null)
                    && _state == State.Idle && _pendingSlot == null
                    && _currentFlashProcess == null && !_resetInFlight;
            }
            if (!returnToPicker) TransitionToErrorCore(reason, false, choice.Slot);
            else
            {
                string detailCode = detail?["detailCode"]?.ToString();
                LogManager.Log("[LaunchFlow] role admission refused: " + reason
                    + (string.IsNullOrEmpty(detailCode) ? "" : " detailCode=" + detailCode));
                if (choice.RefusedDetailed != null) choice.RefusedDetailed(reason, detail);
                else choice.Refused(reason);
            }
        }
    }
}
