using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    internal sealed class SettingsSaveContext
    {
        internal readonly string ContextId,OriginNamespaceDigest,Slot,SwfPath;
        internal SettingsSaveContext(string installRoot,string swfPath,string slot)
        {
            if(!SaveSlotKey.TryValidateExisting(slot,out var exactSlot)||slot.Any(char.IsControl))throw new ArgumentException("Invalid settings slot");
            Slot=exactSlot; SwfPath=Path.GetFullPath(Path.IsPathRooted(swfPath) ? swfPath : Path.Combine(installRoot,swfPath));
            OriginNamespaceDigest=SettingsCanonical.Digest("cf7.settings.origin.v1|"+SwfPath.Replace('\\','/').ToUpperInvariant());
            ContextId="ctx."+SettingsCanonical.Digest("cf7.settings.context.v1|"+Path.GetFullPath(installRoot).ToUpperInvariant()
                +"|"+OriginNamespaceDigest+"|"+slot);
        }
    }
    internal sealed class SettingsWriteIntent
    {
        internal readonly SettingsSaveContext Context;
        internal readonly string Owner,Epoch,Operation,BaseState,Digest,MutationDigest;
        internal readonly long BaseRevision;
        internal SettingsWriteIntent(SettingsSaveContext context,string owner,string epoch,string operation,string baseState,long baseRevision,string digest)
        {
            Context=context;Owner=owner;Epoch=epoch;Operation=operation;BaseState=baseState;BaseRevision=baseRevision;Digest=digest;
            MutationDigest=SettingsCanonical.MutationDigest(context.ContextId,owner,epoch,operation,baseState,baseRevision,digest);
        }
    }

    internal sealed class SettingsRecoveryAdmission
    {
        internal SettingsSaveContext Context;
        internal bool Allowed;
        internal string Error, RawCanonical;
        internal string Owner = "owner." + Guid.NewGuid().ToString("N");
        internal string Epoch = "vm." + Guid.NewGuid().ToString("N");

        internal SettingsRecoveryAdmission AsReplacement() =>
            new() { Context = Context, Allowed = Allowed, Error = Error };

        internal JObject BootstrapMetadata()=>new JObject {
            ["protocol"]=SettingsCanonicalSchema.Protocol,
            ["canonicalSchema"]=SettingsCanonicalSchema.CanonicalSchema,["receiptSchema"]=SettingsCanonicalSchema.ReceiptSchema,
            ["digestSchema"]=SettingsCanonicalSchema.DigestSchema,["keySchema"]=SettingsCanonicalSchema.KeySchema,
            ["contractFingerprint"]=SettingsCanonicalSchema.ContractFingerprint,
            ["contextId"]=Context.ContextId,["saveOwnerId"]=Owner,["originNamespaceDigest"]=Context.OriginNamespaceDigest,
            ["authorityEpoch"]=Epoch,["slot"]=Context.Slot,["writeAdmission"]=Allowed ? "allowed" : "blocked_by_operation",
            ["recoveryConfirmation"] = RawCanonical == null ? "none" : "cold_read_current",
            ["rawCanonical"] = RawCanonical == null ? JValue.CreateNull() : new JValue(RawCanonical)
        };
    }

    // Settings are projected from the same JSON head as the character. A cold
    // projection only confirms the current values, never an old dispatch attempt.
    internal sealed class SettingsRecoveryGate
    {
        private readonly JsonSaveStore _store;
        private readonly string _installRoot, _swfPath;
        private readonly ConcurrentDictionary<string, bool> _admissions = new(StringComparer.Ordinal);

        internal SettingsRecoveryGate(JsonSaveStore store, string installRoot, string swfPath)
        {
            _store = store;
            _installRoot = installRoot;
            _swfPath = swfPath;
        }

        internal SettingsSaveContext Context(string slot) => new(_installRoot, _swfPath, slot);
        internal Task<SettingsRecoveryAdmission> InspectAsync(string slot, JsonSaveSnapshot admitted) =>
        Task.Run(() => Inspect(slot, admitted));

        internal const string UnsupportedReceipt = "settings_receipt_schema_unsupported";

        internal static bool SupportsReceipt(JObject snapshot)
        {
            var receipt = (snapshot?["ext"] as JObject)?["settingsReceipt"];
            return SaveMigrator.IsAbsent(receipt)
                || receipt is JObject obj && SettingsCanonical.Integer(obj["schema"], 1, 1, true, out _);
        }

        // The role and its settings must be the same revision. Null means
    // the caller reviewed an empty slot, never "accept any current head".
    internal SettingsRecoveryAdmission Inspect(string slot, JsonSaveSnapshot admitted)
    {
        JsonSaveSnapshot current;
        try { current = _store.Read(slot); }
        catch (FileNotFoundException e) when (e.Message == "slot_absent") { current = null; }
        catch (InvalidDataException e) when (e.Message == UnsupportedReceipt)
        {
            return Admit(slot, UnsupportedReceipt, null);
        }
        catch { return Admit(slot, "snapshot_unavailable", null); }

        if (current != admitted) return Admit(slot, "save_recovery_required", null);
        return admitted == null ? Admit(slot, null, null) : InspectSnapshot(slot, admitted.BusinessData(), false);
    }

    internal SettingsRecoveryAdmission InspectReplacement(string slot, JObject snapshot) =>
            InspectSnapshot(slot, snapshot, true);

        private SettingsRecoveryAdmission InspectSnapshot(string slot, JObject snapshot, bool replacing)
        {
            if (snapshot == null) return Admit(slot, "snapshot_unavailable", null);
            if (!SupportsReceipt(snapshot)) return Admit(slot, UnsupportedReceipt, null);

            string raw = null;
            if (!replacing && SettingsCanonical.TryEncodeRawSave(snapshot, out string canonical)) raw = canonical;
            return Admit(slot, null, raw);
        }

        private SettingsRecoveryAdmission Admit(string slot, string error, string raw)
        {
            var admission = new SettingsRecoveryAdmission
            {
                Context = Context(slot), Error = error, Allowed = error == null, RawCanonical = raw
            };
            _admissions[admission.Context.ContextId] = admission.Allowed;
            return admission;
        }

        internal bool MayWrite(string slot)
        {
            try { return !_admissions.TryGetValue(Context(slot).ContextId, out bool allowed) || allowed; }
            catch { return false; }
        }

        internal bool MayWriteCached(string slot)
        {
            try { return _admissions.TryGetValue(Context(slot).ContextId, out bool allowed) && allowed; }
            catch { return false; }
        }

        internal SettingsRecoveryAdmission PrepareReplacement(string slot)
        {
            if (!MayWrite(slot)) throw new InvalidOperationException("settings_recovery_required");
            return new SettingsRecoveryAdmission { Context = Context(slot), Allowed = true };
        }
    }
}
