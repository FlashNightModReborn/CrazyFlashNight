using System;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public partial class GameLaunchFlow
    {
        private sealed record RecoveryCommand(RuntimeHandoff.Recovery Offer, int? Index);
        private sealed record RecoveryTicket(string Id, long Issued, RuntimeHandoff.Recovery Offer);
        private RecoveryTicket _recoveryTicket;

        // Web can request a preview, or return a single index for the exact offer.
        // Only the host may choose physical inputs, generate the target and write it.
        internal bool StartFromRecoveryRequest(string slot, JObject message, bool deferJs, bool requireFlash)
        {
            RecoveryCommand command = null;
            lock (_stateLock)
            {
                var ticket = _recoveryTicket;
                if (message["recoveryVersion"] != null || message["recoveryTicket"] != null)
                {
                    if (_launchChoice != null || _resolvingChoice != null || !ChoiceAvailableLocked() ||
                        ticket == null || ticket.Offer.Slot != slot ||
                        Environment.TickCount64 - ticket.Issued > 300000 ||
                        message["recoveryTicket"]?.Type != JTokenType.String || (string)message["recoveryTicket"] != ticket.Id ||
                        !SettingsCanonical.Integer(message["recoveryVersion"], 0, ticket.Offer.Choices.Count - 1, false, out long index)
                        || message["recoveryView"] != null) return false;
                    command = new RecoveryCommand(ticket.Offer,(int)index);
                }
                else if (message["recoveryView"] != null)
                {
                    if (message["recoveryView"].Type != JTokenType.Boolean || !(bool)message["recoveryView"] ||
                        _saveCtx?.Archive?.Handoff?.NeedsRecovery(slot) != true) return false;
                    command = new RecoveryCommand(null,null);
                }
                _recoveryTicket = null;
            }
            if (command == null) StartGameFromBootstrap(slot,deferJs,requireFlash);
            else StartWithRecoveryCommand(slot,false,true,null,false,"load",null,false,command);
            return true;
        }

        private void RecoveryMessage(JObject message)
        {
            message["type"] = "bootstrap";
            message["cmd"] = "save_recovery";
            _bootstrapPanel?.PostToWeb(message.ToString(Formatting.None));
        }

        private void ShowRecovery(RuntimeHandoff.Recovery plan, bool history)
        {
            var ticket = new RecoveryTicket(Guid.NewGuid().ToString("N"), Environment.TickCount64, plan);
            lock (_stateLock) _recoveryTicket = ticket;
            var versions = new JArray();
            foreach (var choice in plan.Choices)
            {
                var actor = choice.Data["0"] as JArray;
                versions.Add(new JObject {
                    ["source"] = choice.Source, ["history"] = choice.History,
                    ["name"] = actor?[0]?.ToString(), ["level"] = actor?[3]?.ToString(),
                    ["saved"] = choice.Data["lastSaved"]?.ToString(), ["story"] = choice.Data["3"]?.ToString(),
                    ["zoom"] = ((choice.Data["others"] as JObject)?["设置"] as JObject)?["basicZoomScale"]?.ToString()
                });
            }
            RecoveryMessage(new JObject {
                ["slot"] = plan.Slot, ["ticket"] = ticket.Id, ["versions"] = versions,
                ["reason"] = history ? "browse" : plan.Reason
            });
        }

        private SolResolveResult ResolveWithRecovery(ref string slot)
        {
            var handoff = _saveCtx.Archive?.Handoff;
            var command = _resolvingChoice?.Recovery;
            if (handoff == null)
                return _saveCtx.Resolver.Resolve(slot, _saveCtx.SwfPath, seedShadow:false);
            if (command == null)
            {
                try
                {
                    return handoff.Begin(slot) ?? _saveCtx.Resolver.Resolve(slot, _saveCtx.SwfPath, seedShadow:false);
                }
                catch (InvalidOperationException ex) when (handoff.NeedsRecovery(slot) && _bootstrapPanel != null)
                {
                    LogManager.Log("[LaunchFlow] handoff inspection requested: " + ex.GetBaseException().Message);
                }
            }
            if (DeferChoiceUntilPrewarmClosed()) return null;
            try
            {
                var plan = command?.Offer ?? handoff.InspectRecovery(slot);
                if (!CanCommitLaunchChoice()) return null;
                if (command?.Index == null && (plan.Automatic == null || command != null))
                {
                    ShowRecovery(plan, command != null);
                    return null;
                }
                slot = handoff.Recover(plan, command?.Index);
                var resolved = handoff.Begin(slot);
                if (resolved?.Kind != DecisionKind.Snapshot)
                    throw new InvalidOperationException("recovery_readback_failed");
                RecoveryMessage(new JObject {
                    ["slot"] = slot, ["applied"] = true, ["reason"] = command == null ? plan.Reason : "copy"
                });
                return resolved;
            }
            catch (Exception ex)
            {
                LogManager.Log("[LaunchFlow] recovery blocked: " + ex);
                throw new InvalidOperationException("runtime_handoff_conflict", ex);
            }
        }
    }
}
