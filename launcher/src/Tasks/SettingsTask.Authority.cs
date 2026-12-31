using System;
using System.Collections.Generic;
using System.Threading;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    public sealed partial class SettingsTask
    {
        // Volatile panel intent. Durability and cold recovery belong exclusively to the role image.
        private sealed class Change
        {
            internal SettingsWriteIntent Intent;
            internal string Attempt, Phase = "Dispatching";
            internal JsonSaveRequest Candidate;
            internal string ArchiveStatus;
            internal bool Closed => Phase is "Confirmed" or "NotApplied" or "NotSent";
        }
        private sealed class AuthorityCall
        {
            internal int Id, Connection, ActionEpoch;
            internal AuthorityCall ObservedRelease;
            internal string WebId,Command,Panel,Binding,Owner,Epoch,EpochPrefix,Attempt,Canonical;
            internal SettingsSaveContext Context;
            internal SettingsWriteIntent Intent;
            internal Change Change, Previous;
            internal JObject Payload;
            internal Action<string> Sink;
            internal bool Write;
            internal int TransportCalled;
            internal int ReplySeen;
        }
        private bool _backendV2,_metadataBlocked;
        private SettingsSaveContext _settingsContext;
        private string _authorityBinding,_authorityOwner,_authorityEpoch,_authorityEpochPrefix;
        private Change _change;
        private JObject _authorityState;
        private JObject _authoritySnapshot;
        private int _authorityWriteId;
        private bool _authorityBusy;
        private bool _requiresReconcile;
        private AuthorityCall _control;
        private bool _releasing;
        private Timer _controlTimer;
        private Func<int> _connectionGeneration = () => 0;

#if CF7_TEST_SEAMS
        internal void RetryAuthorityControlForTests() => RetryAuthorityGate();
        internal int RetainedAuthorityCallsForTests { get { lock(_lock)return _authorityCalls.Count; } }
        internal (string Phase,string Attempt,string Operation) ChangeForTests
        { get { lock (_lock) return (_change?.Phase, _change?.Attempt, _change?.Intent.Operation); } }
#endif
        private Func<Action<string>> _authoritySinkProvider;
        private readonly Dictionary<int,AuthorityCall> _authorityCalls=new();
        internal SettingsSaveContext CurrentSaveContext { get { lock (_lock) return _settingsContext; } }
        internal bool HasUnresolvedAuthority
        {
            get { lock (_lock) return _requiresReconcile || _metadataBlocked || _authorityBusy
                || _control!=null || _change is { Closed:false }; }
        }

        internal bool MayChangeSlot(string slot)
        {
            lock (_lock) return slot != _settingsContext?.Slot || !HasUnresolvedAuthority;
        }

        // Called inside the archive's serialized publication boundary. No waiting for
        // a settings_response, which is itself emitted only after the archive reply.
        internal bool AdmitArchive(JsonSaveRequest request, SleepTask sleep=null)
        {
            lock (_lock)
            {
                if (_disposed || _metadataBlocked || !_backendV2 || request.Slot != _settingsContext?.Slot)
                    return false;
                if (request.Kind != "settings")
                    return request.Patch == "" && !HasUnresolvedAuthority;
                if (request.OperationId.StartsWith("sleep.",StringComparison.Ordinal))
                    return !HasUnresolvedAuthority && sleep?.AdmitModeChange(request)==true;
                var change = _change;
                if (change == null || change.Phase is not ("Dispatching" or "Unknown")
                    || change.ArchiveStatus != null || change.Candidate != null && change.Candidate != request
                    || !_authorityCalls.TryGetValue(_authorityWriteId, out var writer)
                    || writer.Change != change || !IsCurrentAuthorityCall(writer)
                    || writer.Connection != _connectionGeneration() || Volatile.Read(ref writer.TransportCalled) != 1)
                    return false;
                var intent = change.Intent;
                if (request.OperationId != intent.Operation || request.Attempt != 1
                    || request.Patch != new JObject { ["saveAttemptId"] = change.Attempt }.ToString(Formatting.None))
                    return false;
                var data = JsonSaveSnapshot.ParseBusinessData(request.Data);
                if (!SettingsCanonical.TryEncodeRawSave(data, out var canonical)
                    || SettingsCanonical.Digest(canonical) != intent.Digest
                    || data["ext"]?["settingsReceipt"] is not JObject receipt
                    || !MatchesIntent(receipt, intent, change.Attempt)) return false;
                change.Candidate = request;
                return true;
            }
        }

        private static bool MatchesIntent(JObject receipt, SettingsWriteIntent intent, string attempt)
        {
            // Compare scalar types as well as values. Capture includes both the keys
            // and clock projection, never the preview volume.
            var expected = new JObject {
                ["schema"] = SettingsCanonicalSchema.ReceiptSchema, ["digestSchema"] = SettingsCanonicalSchema.DigestSchema,
                ["contextId"] = intent.Context.ContextId, ["saveOwnerId"] = intent.Owner,
                ["originNamespaceDigest"] = intent.Context.OriginNamespaceDigest, ["sourceAuthorityEpoch"] = intent.Epoch,
                ["stateToken"] = intent.Operation, ["operationToken"] = intent.Operation,
                ["saveAttemptId"] = attempt, ["revision"] = intent.BaseRevision + 1,
                ["originMutationRequestDigest"] = intent.MutationDigest, ["settingsDigest"] = intent.Digest
            };
            return JToken.DeepEquals(receipt, expected);
        }

        internal void ArchiveSettled(JsonSaveResult result)
        {
            lock (_lock)
                if (result.Request != null && result.Request == _change?.Candidate
                    && result.Status is "confirmed" or "not_committed")
                {
                    _change.ArchiveStatus = result.Status;
                    // A replay cannot acquire the next attempt. Release the potentially large payload.
                    _change.Candidate = null;
                }
        }
        internal void SetAuthorityResponseLeaseProvider(Func<Action<string>> provider) { _authoritySinkProvider=provider; }
        internal void BindAuthoritySource(SettingsRecoveryAdmission admission,bool supportsV2)
        {
            lock(_lock) {
                if (_settingsContext == admission.Context && _authorityOwner == admission.Owner
                    && _authorityEpochPrefix == admission.Epoch && _backendV2 == supportsV2) return;
                _pendingCalls.Clear();
                _settingsContext=admission.Context;_authorityOwner=admission.Owner;_authorityEpochPrefix=admission.Epoch;
                _authorityEpoch=admission.Epoch+".1";_authorityBinding=Guid.NewGuid().ToString("N");_backendV2=supportsV2;
                _authorityCalls.Clear(); _change = null;
                _authorityState=null;_authoritySnapshot=null;_lastProjectedKeys=null;
                _actionNeedsSnapshot=false;_actionPending=false;
                _metadataBlocked=!admission.Allowed;_requiresReconcile=!admission.Allowed;_authorityBusy=false;
                ClearAuthorityControl();
            }
        }
        private Action<string> FreezeAuthoritySink()=>_authoritySinkProvider?.Invoke() ?? _postToWeb;
        private static void DeliverAuthorityResponse(AuthorityCall call,string response)
        {
            // The observer cannot change the archive result.
            try { call.Sink?.Invoke(response); }
            catch(Exception error) { LogManager.Log("[SettingsTask] authority response delivery failed: "+error.Message); }
        }
        private void AuthorityOnUi(Action action)
        { if(_invokeOnUI!=null)_invokeOnUI(action);else action(); }
        private bool IsCurrentAuthorityCall(AuthorityCall call)=>!_disposed && call.Binding==_authorityBinding
            && _settingsContext?.ContextId==call.Context.ContextId;
        private void HandleAuthorityRequest(string webId,string command,string panel,string action,JObject normalized)
        {
            AuthorityCall call;
            lock(_lock) {
                if(_pendingCalls.IsKnownWebCallId(webId))return;
                if (!_backendV2) {
                    RejectAndRemember(webId,command,panel,"protocol_mismatch");
                    return;
                }
                if(_disposed || _settingsContext==null || command is "apply" or "save" && (_metadataBlocked || _requiresReconcile || _control!=null)
                    || command is "apply" or "save" && (_authorityBusy || _actionPending)
                    || command=="reconcile" && _authorityBusy && _pendingCalls.TryPeek(_authorityWriteId,out _)
                    || command is "apply" or "save" or "preview" && _authorityState==null) {
                    if(_pendingCalls.TryRememberRejected(webId))RespondError(webId,command,panel,
                        _metadataBlocked ? "settings_metadata_unavailable" : "reconcile_required");
                    return;
                }
                call=new AuthorityCall { WebId=webId,Command=command,Panel=panel,Binding=_authorityBinding,Owner=_authorityOwner,Connection=_connectionGeneration(),
                    Epoch=_authorityEpoch,EpochPrefix=_authorityEpochPrefix,Context=_settingsContext,Sink=FreezeAuthoritySink(),Write=command is "apply" or "save",
                    Payload=(JObject)normalized.DeepClone(), Previous=_change, ActionEpoch=_reconcileEpoch, ObservedRelease=_releasing ? _control : null };
                call.Payload["v"]=2;call.Payload["contextId"]=call.Context.ContextId;call.Payload["saveOwnerId"]=call.Owner;call.Payload["authorityEpoch"]=call.Epoch;
                if(command=="apply") {
                    if((normalized["settings"] as JObject)?.Count!=SettingsCanonicalSchema.Settings.Length) {
                        if(_pendingCalls.TryRememberRejected(webId))RespondError(webId,command,panel,"invalid_settings");return;
                    }
                    if(!SettingsCanonical.Integer(normalized["expectedRevision"],0,SettingsCanonical.MaxSafeInteger,false,out long revision)
                        || revision!=(long)_authorityState["revision"]
                        || !SettingsCanonical.TryEncode(normalized["settings"] as JObject,normalized["keys"] as JArray,false,out call.Canonical)
                        || _change is { Closed:false }) {
                        if(_pendingCalls.TryRememberRejected(webId))RespondError(webId,command,panel,"stale_revision");return;
                    }
                    call.Attempt="save."+Guid.NewGuid().ToString("N");
                    call.Intent=new SettingsWriteIntent(call.Context,call.Owner,call.Epoch,"op."+Guid.NewGuid().ToString("N"),
                        (string)_authorityState["stateToken"],revision,SettingsCanonical.Digest(call.Canonical));
                    call.Payload["baseStateToken"]=call.Intent.BaseState;call.Payload["operationToken"]=call.Intent.Operation;
                    call.Payload["saveAttemptId"]=call.Attempt;call.Payload["settingsDigest"]=call.Intent.Digest;
                    call.Payload["originMutationRequestDigest"]=call.Intent.MutationDigest;call.Payload["expectedCanonical"]=call.Canonical;
                } else if(command=="save" || command=="reconcile") {
                    if(_change==null) { if(_pendingCalls.TryRememberRejected(webId))RespondError(webId,command,panel,"reconcile_required");return; }
                    call.Intent=_change.Intent;
                    call.Attempt=command=="save" ? "save."+Guid.NewGuid().ToString("N") : _change.Attempt;
                    call.Payload["operationToken"]=call.Intent.Operation;
                    call.Payload["sourceAuthorityEpoch"]=call.Intent.Epoch;
                    call.Payload["originMutationRequestDigest"]=call.Intent.MutationDigest;
                    call.Payload["saveAttemptId"]=call.Attempt;
                    if(command=="save") {
                        if(_change.Phase!="AppliedUnconfirmed" || (string)_authorityState["stateToken"]!=call.Intent.Operation
                            || (long)_authorityState["revision"]!=call.Intent.BaseRevision+1) {
                            if(_pendingCalls.TryRememberRejected(webId))RespondError(webId,command,panel,"stale_save_target");return;
                        }
                        call.Payload["stateToken"]=call.Intent.Operation;
                        call.Payload["expectedRevision"]=call.Intent.BaseRevision+1;
                        call.Payload["settingsDigest"]=call.Intent.Digest;
                    }
                } else if(command=="preview")call.Payload["stateToken"]=_authorityState["stateToken"].DeepClone();
                var pending=new PendingRequest { Authority=call };
                if(!_pendingCalls.TryBegin(webId,pending,out call.Id))return;
                _authorityCalls.Add(call.Id,call);
                if(call.Write) {
                    _authorityBusy=true; _authorityWriteId=call.Id;
                    _change=new Change { Intent=call.Intent, Attempt=call.Attempt };
                }
                if(call.Write || command=="reconcile") call.Change=_change;
            }
            SendAuthorityCall(call,action);
        }
        private void SendAuthorityCall(AuthorityCall call,string action)
        {
            bool started = false;
            lock (_lock) {
                if (_disposed || !IsCurrentAuthorityCall(call) || _panelInstanceId != call.Panel
                    || !_pendingCalls.TryPeek(call.Id, out _)) {
                    if (call.Write) SettleAuthorityNotSent(call);
                    return;
                }
                try {
                    // Panel close must observe the socket's decision about whether writing started.
                    if (call.Connection == _connectionGeneration()) {
                        var message = PanelBridge.BuildFlashCommand(action, call.Id, call.Payload);
                        call.TransportCalled = 1;
                        if (SendForConnection(message, call.Connection, out started)) return;
                    }
                } catch { }
                if (!started) {
                    if (call.Write) SettleAuthorityNotSent(call, true);
                    else _authorityCalls.Remove(call.Id);
                }
            }
            if (!_pendingCalls.TryComplete(call.Id, out _)) return;
            if (!started) PostAuthorityError(call, "not_sent");
            else HandleAuthorityPendingEnded(call, PanelPendingCallEndReason.DeliveryUnknown);
        }
        private bool SendForConnection(JObject message, int connection, out bool started)
        {
            started = false;
            string wire = message.ToString(Formatting.None) + "\0";
            if (_sendForGeneration != null) return _sendForGeneration(wire, connection, out started);
            started = true;
            return _trySend(wire);
        }
        private bool SettleAuthorityNotSent(AuthorityCall call, bool socketDeclined=false)
        {
            if (call.TransportCalled != 0 && !socketDeclined) return call.TransportCalled < 0;
            call.TransportCalled = -1;
            lock (_lock)
            {
                if (IsCurrentAuthorityCall(call) && _change==call.Change) {
                    if (_control == call) ClearAuthorityControl();
                    _change = call.Previous;
                    _authorityBusy=false;_requiresReconcile=false;
                }
                _authorityCalls.Remove(call.Id);
            }
            return true;
        }
        private void HandleAuthorityPendingEnded(AuthorityCall call,PanelPendingCallEndReason reason,string responseError=null)
        {
            lock (_lock) {
                if(call.Write && IsCurrentAuthorityCall(call) && call.Change == _change && !SettleAuthorityNotSent(call)
                    && Volatile.Read(ref call.ReplySeen)==0) {
                    _requiresReconcile=true;_authorityBusy=false;
                    _change.Phase="Unknown";
                    SendAuthorityGate(call,"hold");
                }
            }
            if(reason!=PanelPendingCallEndReason.Cleared && !_disposed) {
                // Only apply/save registered a change. A failed observation must
                // neither invent one nor conceal an older operation's existing hold.
                string error=call.Write ? (reason==PanelPendingCallEndReason.Timeout ? "timeout" : "delivery_unknown")
                    : responseError ?? (call.Command is "snapshot" or "reconcile"
                        ? (reason==PanelPendingCallEndReason.Timeout ? "read_timeout" : "read_failed")
                        : call.Command=="cancel" ? "audio_restore_unconfirmed" : "audio_preview_unconfirmed");
                PostAuthorityError(call,error);
            }
            if(!call.Write)lock(_lock)_authorityCalls.Remove(call.Id);
        }
        private bool CanReconcileAuthorityLocked() => _change!=null && _change.Intent.Context==_settingsContext
            && _change.Intent.Owner==_authorityOwner;
        // Panel lifetime does not own a dispatched write. Re-send only its identical
        // control message until the matching attempt is observed and its lease released.
        private void ClearAuthorityControl()
        {
            _control = null;
            _releasing = false;
            _controlTimer?.Dispose();
            _controlTimer = null;
        }
        private void SendAuthorityGate(AuthorityCall call, string admission)
        {
            if (!IsCurrentAuthorityCall(call) || call.Intent == null || call.Change != _change) return;
            _control = call;
            _releasing = admission == "release";
            _controlTimer ??= new Timer(_ => RetryAuthorityGate(), null, 2000, 2000);
            RetryAuthorityGate();
        }
        private void RetryAuthorityGate()
        {
            lock (_lock) {
                var call = _control;
                if (call == null || !IsCurrentAuthorityCall(call) || !_pendingCalls.IsReady()) return;
                var payload = new JObject {
                    ["v"]=2, ["contextId"]=call.Context.ContextId, ["saveOwnerId"]=call.Owner,
                    ["authorityEpoch"]=call.Epoch, ["sourceAuthorityEpoch"]=call.Intent.Epoch,
                    ["operationToken"]=call.Intent.Operation, ["saveAttemptId"]=call.Attempt,
                    ["originMutationRequestDigest"]=call.Intent.MutationDigest,
                    ["admission"]=_releasing ? "release" : "hold"
                };
                try {
                    SendForConnection(PanelBridge.BuildFlashCommand("settingsAuthorityGate", call.Id, payload),
                        _connectionGeneration(), out _);
                } catch { }
            }
        }
        private void HandleAuthorityGate(int id, JObject message)
        {
            lock (_lock) {
                var call = _control;
                if (call == null || call.Id != id || !IsCurrentAuthorityCall(call) || call.Change != _change
                    || !SettingsV2Response.TryParse(message, "authority_gate", out var gate)
                    || !gate.Success || gate.RequiresReconcile || gate.Context != call.Context.ContextId
                    || gate.Owner != call.Owner || gate.Epoch != call.Epoch
                    || gate.Envelope["holdActive"]?.Type != JTokenType.Boolean
                    || (bool)gate.Envelope["holdActive"] == _releasing
                    || !MatchesResponseAttempt(gate, call)) return;
                if (_releasing) { ClearAuthorityControl(); return; }
                // A lost game reply can be resolved by the same read-only evidence.
                // Require both the actual store result and a terminal game disposition.
                var outcome = gate.Outcome;
                bool durable = (bool)outcome["durable"];
                if (_change.Candidate != null || durable != (_change.ArchiveStatus == "confirmed")
                    || durable && (string)outcome["confirmation"] != "archive_confirmed"
                    || (string)outcome["attemptState"] is "unknown" or "in_flight"
                    || (string)outcome["applyState"] is not ("applied" or "not_applied")) return;
                _change.Phase = durable ? "Confirmed" :
                    (string)outcome["applyState"] == "applied" ? "AppliedUnconfirmed" : "NotApplied";
                _requiresReconcile = false;
                _authorityCalls.Remove(_authorityWriteId);
                SendAuthorityGate(call, "release");
            }
        }
        private static bool MatchesResponseAttempt(SettingsV2Response parsed, AuthorityCall call)
        {
            var intent = call.Intent;
            return (string)parsed.Outcome["operationToken"] == intent.Operation
                && (string)parsed.Outcome["originMutationRequestDigest"] == intent.MutationDigest
                && (string)parsed.Outcome["sourceAuthorityEpoch"] == intent.Epoch
                && (string)parsed.Outcome["targetStateToken"] == intent.Operation
                && (string)parsed.Outcome["saveAttemptId"] == call.Attempt;
        }
        private void PostAuthorityError(AuthorityCall call,string error)
        {
            JObject response;
            lock(_lock) {
                var root=call.Change;
                bool knownApplied=root?.Phase is "AppliedUnconfirmed" or "Confirmed";
                bool confirmed=root?.Phase=="Confirmed";
                var outcome=new JObject {
                    ["operationToken"]=call.Intent?.Operation,
                    ["sourceAuthorityEpoch"]=call.Intent?.Epoch,
                    ["originMutationRequestDigest"]=call.Intent?.MutationDigest,
                    ["targetStateToken"]=call.Intent?.Operation,
                    ["saveAttemptId"]=root==null ? JValue.CreateNull() : new JValue(call.Attempt),
                    ["applyState"]=root==null ? "none" : knownApplied ? "applied" : "unknown",
                    ["applied"]=knownApplied ? new JValue(true) : JValue.CreateNull(),["attemptState"]=root==null ? "none" : confirmed ? "confirmed" : "unknown",
                    ["durable"]=confirmed,["confirmation"]=confirmed ? "archive_confirmed" : "none",
                    ["error"]=error,["resolution"]=root==null ? "none" : knownApplied ? "applied" : "unresolved" };
                response=BuildError(call.WebId,call.Command,call.Panel,error);response["v"]=2;response["operation"]=call.Command;
                response["contextId"]=call.Context.ContextId;response["saveOwnerId"]=call.Owner;response["authorityEpoch"]=call.Epoch;
                bool current=IsCurrentAuthorityCall(call);
                bool unresolvedWrite=call.Write && error!="not_sent";
                if (call.Write && error=="not_sent") {
                    outcome["applyState"]=call.Command=="apply" ? "not_applied" : "applied";
                    outcome["applied"]=call.Command=="save";
                    outcome["attemptState"]="not_sent";outcome["resolution"]=outcome["applyState"].DeepClone();
                }
                bool blocked=unresolvedWrite || _requiresReconcile || _authorityBusy || _control!=null;
                response["requiresReconcile"]=unresolvedWrite || current && _requiresReconcile;
                response["writeAdmission"]=!current || !_backendV2 ? "blocked_by_context" : _metadataBlocked ? "blocked_by_metadata"
                    : blocked ? "blocked_by_operation" : _authorityState==null ? "blocked_by_context" : "allowed";
                response["reconcileAvailable"]=current && CanReconcileAuthorityLocked();
                response["state"]=call.Command!="snapshot" && _authoritySnapshot!=null && current ? _authorityState?.DeepClone() : JValue.CreateNull();
                if(response["state"] is JObject state && (string)response["writeAdmission"]!="allowed")state["needsSaveRetry"]=false;
                response["snapshot"]=response["state"].Type==JTokenType.Null ? JValue.CreateNull() : _authoritySnapshot.DeepClone();
                response["outcome"]=outcome;response["warnings"]=new JArray("current_authority_unavailable");
            }
            AuthorityOnUi(()=>DeliverAuthorityResponse(call,response.ToString(Formatting.None)));
        }
        private bool HandleAuthorityResponse(int id,JObject message)
        {
            if (message?["operation"]?.Type == JTokenType.String && (string)message["operation"] == "authority_gate") {
                HandleAuthorityGate(id, message);
                return true;
            }
            AuthorityCall call;
            lock(_lock)if(!_authorityCalls.TryGetValue(id,out call))return false;
            if (call.Connection != _connectionGeneration() || Volatile.Read(ref call.TransportCalled) != 1) return true;
            bool valid=SettingsV2Response.TryParse(message,call.Command,out var parsed,out string responseError);
            if(valid && (parsed.Context!=call.Context.ContextId || parsed.Owner!=call.Owner
                || (call.Command=="snapshot" ? !ValidAuthorityEpoch(parsed.Epoch,call.EpochPrefix) : parsed.Epoch!=call.Epoch))) {
                valid=false;responseError="context_changed";
            }
            if(!valid) {
                LogManager.Log("[SettingsTask] authority response rejected cmd="+call.Command+" error="+responseError);
                if(_pendingCalls.TryComplete(id,out _))HandleAuthorityPendingEnded(call,PanelPendingCallEndReason.DeliveryUnknown,responseError);
                return true;
            }
            if(call.Write || call.Command=="reconcile") {
                var intent=call.Intent;
                if(!MatchesResponseAttempt(parsed, call)
                    || parsed.State!=null && parsed.Epoch==intent.Epoch
                    && (string)parsed.State["stateToken"]==intent.Operation
                    && (long)parsed.State["revision"]!=intent.BaseRevision+1) {
                    if(_pendingCalls.TryComplete(id,out _))HandleAuthorityPendingEnded(call,PanelPendingCallEndReason.DeliveryUnknown);
                    return true;
                }
            }
            if(call.Command=="apply" && (string)parsed.Outcome["applyState"]=="applied" && parsed.Snapshot!=null
                && (!SettingsCanonical.TryEncode((JObject)parsed.Snapshot["settings"],(JArray)parsed.Snapshot["keys"],false,out string actual)
                    || actual!=call.Canonical)) {
                if(_pendingCalls.TryComplete(id,out _))HandleAuthorityPendingEnded(call,PanelPendingCallEndReason.DeliveryUnknown);
                return true;
            }
            lock (_lock)
            {
                if(!IsCurrentAuthorityCall(call) || call.Change!=null && call.Change!=_change) return true;
                if (call.Change!=null) {
                    bool committed=call.Change.ArchiveStatus=="confirmed";
                    bool reported=(bool)parsed.Outcome["durable"];
                    if (call.Write && parsed.Success != reported || reported!=committed || reported && (string)parsed.Outcome["confirmation"]!="archive_confirmed"
                        || call.Change.Candidate!=null || (string)parsed.Outcome["attemptState"]=="in_flight") {
                        if(_pendingCalls.TryComplete(id,out _))
                            HandleAuthorityPendingEnded(call,PanelPendingCallEndReason.DeliveryUnknown);
                        return true;
                    }
                }
                if (Interlocked.Exchange(ref call.ReplySeen,1) != 0) return true;
                _pendingCalls.TryComplete(id,out _);
                if (call.Change!=null) {
                    string applied=(string)parsed.Outcome["applyState"];
                    call.Change.Phase = (bool)parsed.Outcome["durable"] ? "Confirmed"
                        : applied=="not_applied" ? "NotApplied" : applied=="applied" ? "AppliedUnconfirmed" : "Unknown";
                    if(call.Change.Phase!="Unknown" && !parsed.RequiresReconcile && _control!=null)
                        SendAuthorityGate(call,"release");
                    if(call.Change.Phase!="Unknown") _authorityCalls.Remove(_authorityWriteId);
                }
                _authorityCalls.Remove(id);
                {
                        if(call.Write || call.Command=="reconcile") { _authorityBusy=false; }
                        bool wouldDowngrade=_authorityState!=null && parsed.State!=null && (string)_authorityState["stateToken"]==(string)parsed.State["stateToken"]
                            && (bool)_authorityState["durable"] && !(bool)parsed.State["durable"];
                        if(!wouldDowngrade && parsed.State!=null && (_authorityState==null || parsed.Epoch!=_authorityEpoch || (long)parsed.State["revision"]>=(long)_authorityState["revision"])) {
                            _authorityState=(JObject)parsed.State.DeepClone();_authorityEpoch=parsed.Epoch;
                            if(parsed.Snapshot!=null){_authoritySnapshot=(JObject)parsed.Snapshot.DeepClone();if(parsed.Snapshot["keys"] is JArray v2Keys)_lastProjectedKeys=(JArray)v2Keys.DeepClone();}
                        }
                        if (call.Command=="snapshot" && parsed.Success && call.ActionEpoch==_reconcileEpoch)
                        _actionNeedsSnapshot=false;
                    if(call.Command=="snapshot" && parsed.Success && _releasing && call.ObservedRelease==_control
                        && parsed.Envelope["holdActive"]?.Type==JTokenType.Boolean
                            && !(bool)parsed.Envelope["holdActive"] && !_metadataBlocked && !_requiresReconcile)ClearAuthorityControl();
                    if(call.Change!=null && !parsed.RequiresReconcile)_requiresReconcile=false;
                        else if(!(call.Command=="snapshot" && !parsed.Success && parsed.WriteAdmission=="blocked_by_context"
                            && (string)parsed.Outcome["applyState"]=="none" && !CanReconcileAuthorityLocked()))
                            _requiresReconcile|=parsed.RequiresReconcile;
                    }
                    var web=(JObject)parsed.Envelope.DeepClone();web.Remove("task");web["type"]="panel_resp";web["panel"]="settings";web["domain"]="settings";
                    web["cmd"]=call.Command;web["callId"]=call.WebId;web["panelInstanceId"]=call.Panel;
                    if(call.Command is "snapshot" or "reconcile")web["hostPrefs"]=BuildHostPrefs();
                    {
                        web["requiresReconcile"]=_requiresReconcile;
                        web["reconcileAvailable"]=CanReconcileAuthorityLocked();
                        if(_metadataBlocked)web["writeAdmission"]="blocked_by_metadata";
                        else if(_requiresReconcile)web["writeAdmission"]="blocked_by_operation";
                        else if(_control!=null)web["writeAdmission"]="blocked_by_operation";
                        if((bool)web["requiresReconcile"] || (string)web["writeAdmission"]!="allowed")
                            if(web["state"] is JObject blockedState)blockedState["needsSaveRetry"]=false;
                    }
                string response = web.ToString(Formatting.None);
                AuthorityOnUi(()=>DeliverAuthorityResponse(call,response));
            }
            return true;
        }
        private static bool ValidAuthorityEpoch(string epoch,string prefix)
        {
            return epoch.StartsWith(prefix+".",StringComparison.Ordinal)
                && long.TryParse(epoch.Substring(prefix.Length+1),out long generation) && generation>0;
        }
    }
}
