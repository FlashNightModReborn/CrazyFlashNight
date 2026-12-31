using System;
using System.IO;
using System.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks;

public partial class ArchiveTask
{
    // Bootstrap-only entry points. None of these commands are registered with
    // the game socket. Read-only views never migrate a role or grant a writer.
    private sealed record ImportOffer(string Id, long Issued, string Data);
    private ImportOffer _importOffer;
    private sealed record HistoryOffer(string Id, long Issued, string Slot, string Current, string[] History);
    private HistoryOffer _historyOffer;

    internal JObject OfferJsonHistory(string slot) => RunOnFifo(() =>
    {
        _historyOffer = null;
        var view = PreviewJsonSlot(slot);
        if (view.Current == null) throw new InvalidOperationException("no_json_history");
        var backups = ListJsonHistory(view.Current);
        var versions = new JArray();
        foreach (var image in backups)
        {
            var data = image.BusinessData();
            var actor = (JArray)data["0"];
            versions.Add(new JObject
            {
                ["source"] = (image.SaveId == view.Current.SaveId ? "本地备份" : "替换前的角色") + " · 版本 " + image.Rev,
                ["history"] = true,
                ["name"] = actor[0].ToString(), ["level"] = actor[3].ToString(),
                ["saved"] = data["lastSaved"]?.ToString(), ["story"] = data["3"]?.ToString()
            });
        }
        _historyOffer = new(JsonSaveStore.NewSaveId(), Environment.TickCount64, slot, view.Token,
            backups.Select(i => i.Digest).ToArray());
        return new JObject { ["slot"] = slot, ["ticket"] = _historyOffer.Id, ["versions"] = versions };
    });

    internal JsonSaveSnapshot AcceptJsonHistory(string slot, string ticket, long index) => RunOnFifo(() =>
    {
        var offer = _historyOffer;
        if (offer == null || ticket != offer.Id || slot != offer.Slot || index < 0
            || index >= offer.History.Length || Environment.TickCount64 - offer.Issued > 300000)
            throw new InvalidOperationException("history_expired");
        _historyOffer = null;
        var current = Reviewed(slot, offer.Current).Current;
        var backup = ListJsonHistory(current).Single(i => i.Digest == offer.History[index]);
        return RestoreJsonSlot(current, backup);
    });

    internal void ExportJsonCopy(string path, string data)
    {
        string file = Path.GetFullPath(path);
        if (!string.Equals(Path.GetExtension(file), ".json", StringComparison.OrdinalIgnoreCase)
            || file[Path.GetPathRoot(file).Length..].Contains(':')) throw new InvalidDataException("invalid_export_path");
        LegacySaveImporter.CheckBackupPath(file);
        for (string dir = Path.GetDirectoryName(file); dir != null; dir = Path.GetDirectoryName(dir))
            if (string.Equals(Path.GetFileName(dir), "saves", StringComparison.OrdinalIgnoreCase)
                || string.Equals(dir, SavesDir, StringComparison.OrdinalIgnoreCase)
                || LegacyImporter?.ProtectedFolder(dir) == true || File.Exists(Path.Combine(dir, ".writer.lock")))
                throw new InvalidOperationException("protected_export_path");
        DurableFileWriter.WriteAllText(file, data, new System.Text.UTF8Encoding(false, true));
    }

    internal JsonRoleView PreviewJsonSlot(string slot, bool includeDeleted = false) => RunOnFifo(() =>
    {
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidDataException("invalid_permanent_slot");
        return LegacyImporter?.Preview(_jsonStore, slot, includeDeleted)
            ?? JsonRoleView.From(_jsonStore.Read(slot, includeDeleted: includeDeleted));
    });

    private JsonRoleView Reviewed(string slot, string token, bool rebuilding = false)
    {
        if (string.IsNullOrEmpty(token) || !MaintenanceAllowed(slot))
            throw new InvalidOperationException("maintenance_not_admitted");
        _jsonStore.ResolvePendingPublication(slot);
        var view = PreviewJsonSlot(slot, includeDeleted: rebuilding);
        if (token != view.Token || JsonRole.Enrollments(slot, view.Data).Any())
            throw new InvalidOperationException("role_changed_or_active");
        return view;
    }

    internal JsonSaveSnapshot InspectRebuild(string slot, string token) => RunOnFifo(() =>
    {
        var view = Reviewed(slot, token, rebuilding: true);
        if (view.Damaged) throw new InvalidOperationException("save_review_required");
        var expected = Materialize(view);
        RequireInactive(expected, rebuilding: true);
        return expected;
    });

    private JsonSaveSnapshot Materialize(JsonRoleView view, JObject repair = null)
    {
        if (view.Current != null) return view.Current;
        if (LegacySaveImporter.IsLegacyDeletedView(view))
        {
            if (repair != null) throw new InvalidDataException("legacy_deleted");
            return LegacyImporter.AdmitDeleted(_jsonStore, view.Slot, view.Token,
                () => MaintenanceAllowed(view.Slot, publishing: true));
        }
        return LegacyImporter.Admit(_jsonStore, view.Slot, false, view.Token, repair,
            () => MaintenanceAllowed(view.Slot, publishing: true));
    }

    private static JObject ParseExternal(string data, bool importing)
    {
        if (data == null || data.Length > 16 * 1024 * 1024) throw new InvalidDataException("invalid_data");
        using var document = System.Text.Json.JsonDocument.Parse(data,
            new System.Text.Json.JsonDocumentOptions { AllowDuplicateProperties = false });
        var body = JsonSaveSnapshot.ParseBusinessData(data);
        if (importing) LegacySaveImporter.NormalizeMaps(body);
        if (!SettingsRecoveryGate.SupportsReceipt(body))
            throw new InvalidDataException(SettingsRecoveryGate.UnsupportedReceipt);
        if (!SaveMigrator.ValidateResolvedSnapshot(body) || SaveCorruptionScanner.Scan(body).Total != 0)
            throw new InvalidDataException("invalid_snapshot");
        if (importing)
        {
            SaveMigrator.FillMissingMainProgress((JObject)body["tasks"]["task_chains_progress"], body["3"]);
            JsonRole.Detach(body);
        }
        return body;
    }

    internal JsonSaveSnapshot ApplyJsonEdit(string slot, string token, string data, bool repair = false) => RunOnFifo(() =>
    {
        var view = Reviewed(slot, token);
        if (repair != view.Damaged) throw new InvalidDataException("repair_required");
        var changed = ParseExternal(data, false);
        if (JsonRole.Enrollments(slot, changed).Any() || !JsonRole.SameBookState(view.Data, changed))
            throw new InvalidDataException("book_history_changed");
        changed["lastSaved"] = DateTime.UtcNow.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);
        if (repair && view.Current == null)
        {
            JsonRole.PreserveBookState(view.Data, changed);
            return Materialize(view, changed);
        }
        var current = Materialize(view);
        JsonRole.PreserveBookState(view.Current == null ? current.BusinessData() : view.Data, changed);
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, current.SaveId, current.Rev, id, repair ? "repair" : "edit",
            id, 1, "", changed.ToString(Formatting.None));
        var result = _jsonStore.Commit(request, () => MaintenanceAllowed(slot, publishing: true), current.Digest);
        if (result.Status != "confirmed") throw new IOException("update_" + result.Status);
        return _jsonStore.Read(slot);
    });

    internal string PrepareJsonImport(string text) => RunOnFifo(() =>
    {
        _importOffer = null;
        var snapshot = ParseExternal(text, true);
        _importOffer = new(JsonSaveStore.NewSaveId(), Environment.TickCount64, snapshot.ToString(Formatting.None));
        return _importOffer.Id;
    });

    private JsonSaveSnapshot AcceptImport(string slot, string token, string ticket)
    {
        var offer = _importOffer;
        if (offer == null || offer.Id != ticket || Environment.TickCount64 - offer.Issued > 300000)
            throw new InvalidOperationException("import_expired");
        _importOffer = null;
        JsonSaveSnapshot replacing = null;
        if (token != null)
        {
            var view = Reviewed(slot, token);
            if (view.Damaged) throw new InvalidDataException("repair_required");
            replacing = Materialize(view);
            RequireInactive(replacing);
        }
        else
        {
            if (!SaveSlotKey.IsValid(slot) || SlotExistsSync(slot) || !MaintenanceAllowed(slot))
                throw new InvalidOperationException("slot_reserved");
            InspectRole(slot, true);
        }
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, id, 0, offer.Id, "import", offer.Id, 1, "", offer.Data);
        var result = _jsonStore.Create(request, () => MaintenanceAllowed(slot, publishing: true), replacing);
        if (result.Status != "confirmed") throw new IOException("import_" + result.Status);
        return _jsonStore.Read(slot);
    }

    internal void DispatchJsonMaintenance(string command, JObject message, Action<JObject> respond)
    {
        var request = (JObject)message.DeepClone();
        string slot = Text(request, "slot");
        var reply = new JObject { ["slot"] = slot, ["success"] = false };
        lock (_jsonGate)
        {
            if (_jsonClose == null)
            {
                _opQueue.Add(() =>
                {
                    try
                    {
                        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot)) throw new InvalidDataException("invalid_slot");
                        JsonSaveStore.ValidateSlot(slot);
                        string token = Text(request, "saveToken");
                        switch (command)
                        {
                            case "load":
                                {
                                    var view = PreviewJsonSlot(slot);
                                    reply["data"] = view.Current?.Data ?? view.Data.ToString(Formatting.None);
                                    reply["saveToken"] = view.Token;
                                    reply["corrupt"] = view.Damaged;
                                }
                                break;
                            case "export":
                                reply["data"] = JsonRole.Detach(PreviewJsonSlot(slot).Data).ToString(Formatting.None);
                                break;
                            case "load_raw":
                                {
                                    reply["data"] = _jsonStore.ReadRawForExport(slot);
                                    reply["corrupt"] = true;
                                }
                                break;
                            case "history_list":
                                var offer = OfferJsonHistory(slot);
                                reply["ticket"] = offer["ticket"];
                                reply["versions"] = offer["versions"];
                                break;
                            case "history_restore":
                                if (!SettingsCanonical.Integer(request["version"], 0, int.MaxValue, false, out long index))
                                    throw new InvalidDataException("invalid_history_index");
                                reply["saveToken"] = AcceptJsonHistory(slot, Text(request, "ticket"), index).Digest;
                                break;
                            case "save":
                                reply["saveToken"] = ApplyJsonEdit(slot, token, Text(request, "data")).Digest;
                                break;
                            case "undo_edit":
                                var current = Reviewed(slot, Text(request, "undoToken")).Current;
                                if (current?.Request.Kind != "edit") throw new InvalidOperationException("undo_unavailable");
                                var previous = ListJsonHistory(current).Single(current.Follows);
                                reply["saveToken"] = RestoreJsonSlot(current, previous).Digest;
                                break;
                            case "delete":
                                var selected = Reviewed(slot, token);
                                if (selected.Damaged) throw new InvalidDataException("repair_required");
                                DeleteJsonSlot(Materialize(selected));
                                reply["tombstoned"] = true;
                                break;
                            case "import_commit":
                                reply["saveToken"] = AcceptImport(slot, token, Text(request, "importTicket")).Digest;
                                break;
                            default: throw new InvalidOperationException("unsupported_maintenance");
                        }
                        reply["success"] = true;
                    }
                    catch (Exception ex)
                    {
                        LogManager.Log("[Archive] maintenance blocked: " + ex.GetType().Name);
                        reply["error"] = "save_review_required";
                    }
                    respond(reply);
                });
                return;
            }
        }
        reply["error"] = "archive_closed";
        respond(reply);
    }
}
