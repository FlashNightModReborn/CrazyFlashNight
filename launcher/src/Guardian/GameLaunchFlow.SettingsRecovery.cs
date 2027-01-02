using System;
using System.Threading;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public partial class GameLaunchFlow
    {
        internal const int SaveStoreProtocol = 1;
        private long _settingsRecoveryRequest;
        private readonly object _settingsRecoveryDispatchLock=new();
        private Action _settingsRecoveryCancel;
        private SettingsRecoveryAdmission _settingsAdmission;
        private bool _settingsBackendV2;
        internal bool SettingsBackendV2=>_settingsBackendV2;
        private string _settingsBoundAttempt;
#if CF7_TEST_SEAMS
        internal Action<Action> SettingsRecoveryUiDispatchForTests;
#endif
        private bool DispatchSettingsRecovery(Action action)
        {
#if CF7_TEST_SEAMS
            if(SettingsRecoveryUiDispatchForTests!=null) { SettingsRecoveryUiDispatchForTests(action);return true; }
#endif
            if(_form==null || _form.IsDisposed || _form.Disposing)return false;
            return RunOnUiNextTick(action);
        }
        private long NewSettingsRecoveryRequest(Action cancel=null)
        {
            Action previous;long request;
            lock(_settingsRecoveryDispatchLock) {
                previous=_settingsRecoveryCancel;_settingsRecoveryCancel=cancel;
                request=Interlocked.Increment(ref _settingsRecoveryRequest);
            }
            previous?.Invoke();return request;
        }
        internal async System.Threading.Tasks.Task<(bool ok,string attempt,string slot,string error)> OpenCharacterCreateWithRecoveryAsync(
            string mode,string slot,string openRequest,string saveToken=null)
        {
            if(_saveCtx?.SettingsRecovery==null) {
                bool ok=OpenCharacterCreate(mode,slot,openRequest,out string attempt,out string exact,out string error,saveToken:saveToken);
                return (ok,attempt,exact,error);
            }
            if(!TryValidateCharacterCreateOpenRequestId(openRequest,out _))return (false,null,slot,"open_request_id_invalid");
            if(mode is not ("new" or "rebuild"))return (false,null,slot,"invalid_mode");
            if(mode=="new" && !string.IsNullOrEmpty(slot))return (false,null,slot,"new_slot_key_must_be_host_generated");
            if(mode=="rebuild" && !SaveSlotKey.IsValidExisting(slot))return (false,null,slot,"invalid_slot_key");
            var completion=new System.Threading.Tasks.TaskCompletionSource<(bool,string,string,string)>(System.Threading.Tasks.TaskCreationOptions.RunContinuationsAsynchronously);
            Action cancel=()=>completion.TrySetResult((false,null,slot,"launch_cancelled"));
            var choice = new LaunchChoice { Slot=slot, Cancel=cancel };
            long request;
            lock (_stateLock) {
                if (_launchChoice != null || _resolvingChoice != null || !ChoiceAvailableLocked())
                    return (false,null,slot,"not_idle");
                _launchChoice=choice;
                request=NewSettingsRecoveryRequest(cancel);
                ExpirePrewarmLocked();
            }
            EventHandler ended=(_,_)=>cancel();
            var owner=_form;
            try {
                if(owner!=null) { owner.Disposed+=ended;owner.HandleDestroyed+=ended; }
                var checkedContext=await System.Threading.Tasks.Task.Run(()=> {
                    string target=slot;
                    if(mode=="new" && !TryCreateUnusedSlotKey(out target,out string error))return (admission:(SettingsRecoveryAdmission)null,error);
                    if (mode == "rebuild") {
                        if (string.IsNullOrEmpty(saveToken) || _saveCtx.Archive == null)
                            return (admission:(SettingsRecoveryAdmission)null,error:"rebuild_snapshot_unverifiable");
                        var view = _saveCtx.Archive.PreviewJsonSlot(target, includeDeleted: true);
                        if (view.Token != saveToken || view.Damaged)
                            return (admission:(SettingsRecoveryAdmission)null,error:"rebuild_snapshot_unverifiable");
                        return (admission:_saveCtx.SettingsRecovery.InspectReplacement(target,view.Data),error:(string)null);
                    }
                    return (admission:_saveCtx.SettingsRecovery.Inspect(target, null),error:(string)null);
                }).ConfigureAwait(false);
                if(completion.Task.IsCompleted)return await completion.Task.ConfigureAwait(false);
                void OpenAfterInspection() {
                    try {
                        if(completion.Task.IsCompleted || request!=Interlocked.Read(ref _settingsRecoveryRequest)) { cancel();return; }
                        lock (_stateLock) {
                            if (!AdmitChoiceLocked(choice, OpenAfterInspection)) {
                                if (!choice.Deferred) cancel();
                                return;
                            }
                            _launchChoice=null;
                        }
                        if(checkedContext.admission==null || !checkedContext.admission.Allowed) {
                            completion.TrySetResult((false,null,slot,checkedContext.error ?? checkedContext.admission?.Error ?? "settings_recovery_required"));return;
                        }
                        _settingsAdmission=checkedContext.admission.AsReplacement();
                        bool ok=OpenCharacterCreate(mode,slot,openRequest,out string attempt,out string exact,out string error,true,
                            mode=="new" ? checkedContext.admission.Context.Slot : null,saveToken);
                        completion.TrySetResult((ok,attempt,exact,error));
                    } catch { completion.TrySetResult((false,null,slot,"settings_launch_failed")); }
                }
                if(!DispatchSettingsRecovery(OpenAfterInspection))cancel();
                return await completion.Task.ConfigureAwait(false);
            } catch { return (false,null,slot,"settings_metadata_unavailable"); }
            finally {
                lock (_stateLock) if (ReferenceEquals(_launchChoice, choice)) _launchChoice=null;
                if(owner!=null) { owner.Disposed-=ended;owner.HandleDestroyed-=ended; }
                lock(_settingsRecoveryDispatchLock)if(ReferenceEquals(_settingsRecoveryCancel,cancel))_settingsRecoveryCancel=null;
            }
        }
        internal event Action<SettingsRecoveryAdmission,bool> SettingsSourceBound;
        private void BeginSettingsRecovery(LaunchChoice choice,string slot,Action continueLaunch,bool replacement=false)
        {
            long request;
            lock (_stateLock) {
                if (!ReferenceEquals(_launchChoice, choice) || !ChoiceAvailableLocked()) return;
                request=NewSettingsRecoveryRequest();
            }
            _=InspectSettingsBeforeLaunch(choice,slot,request,continueLaunch,replacement);
        }
        private async System.Threading.Tasks.Task InspectSettingsBeforeLaunch(LaunchChoice choice,string slot,long request,Action continueLaunch,bool replacement)
        {
            SettingsRecoveryAdmission admission;
            try { admission=await _saveCtx.SettingsRecovery.InspectAsync(slot, choice.Snapshot).ConfigureAwait(false); }
            catch (Exception ex) {
                var info = SaveFailureClassifier.Classify(ex);
                var detail = new JObject();
                info.WriteMetadataTo(detail, includeActions: true);
                LogManager.Log("[LaunchFlow] settings metadata inspection failed: slot=" + slot + " detail=" + info.SafeLogText);
                RunOnUi(()=> { if(request==Interlocked.Read(ref _settingsRecoveryRequest))FailChoice(choice,"settings_metadata_unavailable", detail); });
                return;
            }
            if (!DispatchSettingsRecovery(()=> {
                lock (_stateLock) {
                    if(request!=Interlocked.Read(ref _settingsRecoveryRequest) || !ReferenceEquals(_launchChoice,choice))return;
                    _settingsAdmission=replacement && admission.Allowed ? admission.AsReplacement() : admission;
                }
                if(!admission.Allowed) {
                    string err = admission.Error ?? "settings_recovery_required";
                    var detail = new JObject();
                    SaveFailureClassifier.ClassifyCode(err).WriteMetadataTo(detail, includeActions: true);
                    FailChoice(choice, err, detail);
                    return;
                }
                continueLaunch();
            })) {
                lock (_stateLock) if (ReferenceEquals(_launchChoice,choice)) _launchChoice=null;
            }
        }
        private bool ReadSettingsCapabilities(JObject message)
        {
            var payload=message?["payload"] as JObject ?? message;
            return _settingsBackendV2=SettingsCanonical.SupportsLiveProtocol(payload)
                && SettingsCanonical.Integer(payload?["saveStoreProtocol"], SaveStoreProtocol, SaveStoreProtocol, false, out _);
        }
    }
}
