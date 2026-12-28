using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    // One checkout owns two independent SOL namespaces. A handoff never writes
    // the peer. Only the selected VM's JSON may be adopted, under the archive FIFO.
    // The receipt binds BOTH sides to the last clean exit, including unchanged,
    // stale SOL files. A timestamp alone cannot distinguish those from a flush.
    internal sealed class RuntimeHandoff
    {
        readonly SaveResolutionContext ctx;
        readonly bool es;
        readonly string trialSlot, profile, store;
        readonly ISolFileLocator fpLocator, esLocator;
        readonly ISolParser parser;
        readonly object gate = new();
        readonly Dictionary<string, Session> active = new(StringComparer.OrdinalIgnoreCase);
        bool closed;
        string Backend => es ? "swf2es" : "fp20";

        sealed class Session
        {
            internal string Slot, Directory, Receipt;
            internal FileStream Lease;
            internal JObject Start;
            internal long Generation;
        }

        internal RuntimeHandoff(SaveResolutionContext context, bool es, string trialSlot = null,
            ISolFileLocator fpLocator = null, ISolParser parser = null)
        {
            ctx = context;
            this.es = es;
            this.trialSlot = trialSlot;
            profile = Path.Combine(ctx.ProjectRoot, "tmp", "swf2es-dev", "profile");
            store = Path.Combine(ctx.ProjectRoot, "saves", ".runtime-handoff");
            this.fpLocator = fpLocator ?? new SolFileLocator();
            esLocator = new SolFileLocator(Path.Combine(profile, "SharedObjects"));
            this.parser = parser ?? new NativeSolParser();
        }

        internal bool Allowed(string slot) => trialSlot != null ? trialSlot == slot
            : slot != null && !slot.StartsWith("cf7_agent_r4_", StringComparison.OrdinalIgnoreCase);
        bool Eligible(string slot) => Allowed(slot) && SaveSlotKey.IsValidExisting(slot)
            && !slot.StartsWith("bookrun_", StringComparison.OrdinalIgnoreCase);
        string Saves(bool side) => Path.Combine(side ? profile : ctx.ProjectRoot, "saves");
        string Json(bool side, string slot) => Path.Combine(Saves(side), slot + ".json");
        string Sol(bool side, string slot) => (side ? esLocator : fpLocator).FindSolFile(slot, ctx.SwfPath);
        static string Key(bool side, bool sol = false) => (side ? "es" : "fp") + (sol ? "Sol" : "Json");
        static bool Tomb(string dir, string slot) => File.Exists(Path.Combine(dir, slot + ".tombstone"));
        internal bool Protected(string slot) => Eligible(slot) &&
            (File.Exists(Path.Combine(store, slot, "state.json")) || File.Exists(Json(!es, slot)) || Tomb(Saves(!es), slot));

        // Invoked from the archive FIFO. Never acquire the game session's gate here:
        // it can be waiting for this very FIFO. An editor transaction takes a separate
        // nonblocking per-slot lease; competing live sessions fail before any write.
        internal string Edit(string slot, Func<string> perform)
        {
            var editor = new RuntimeHandoff(ctx, es, trialSlot, fpLocator, parser);
            try
            {
                Require(editor.Begin(slot)?.Kind == DecisionKind.Snapshot, "edit_requires_snapshot");
                string reply = perform();
                Require(editor.Finish(true, editor: true), "edit_unconfirmed");
                return reply;
            }
            finally { editor.Finish(false, editor: true); }
        }

        internal bool HasPeerSlot(string slot) => Eligible(slot) && File.Exists(Json(!es, slot))
            && !Tomb(Saves(!es), slot) && !Tomb(Saves(es), slot);
        internal IEnumerable<string> PeerSlots()
        {
            if (!Directory.Exists(Saves(!es))) yield break;
            foreach (var path in Directory.EnumerateFiles(Saves(!es), "*.json"))
            {
                string slot = Path.GetFileNameWithoutExtension(path);
                if (HasPeerSlot(slot)) yield return slot;
            }
        }

        // Welcome previews are read-only. Never apply an edit/undo token to a peer image.
        internal string Preview(string slot)
        {
            if (!HasPeerSlot(slot)) return null;
            string remote = Json(!es, slot);
            if (!File.Exists(Json(es, slot))) return remote;
            try
            {
                string file = Path.Combine(store, slot, "state.json");
                if (!File.Exists(file)) return null;
                var state = Read(file);
                return (string)state["phase"] == "commit" && (string)state["owner"] != Backend
                    && (string)state["sha256"] == Stamp(remote) ? remote : null;
            }
            catch { return null; }
        }

        internal string LastSlot()
        {
            if (trialSlot != null) return null;
            try
            {
                string file = Path.Combine(store, "last");
                if (!File.Exists(file)) return null;
                string slot = File.ReadAllText(file);
                return HasPeerSlot(slot) ? slot : null;
            }
            catch { return null; }
        }

        static void Require(bool ok, string reason)
        {
            if (!ok) throw new InvalidOperationException(reason);
        }

        static bool Exists(string path)
        {
            if (path == null) return false;
            try
            {
                var attrs = File.GetAttributes(path);
                Require((attrs & FileAttributes.ReparsePoint) == 0, "linked_path");
                return true;
            }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }
        }

        static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));
        internal static string Stamp(string file) => Exists(file) ? Hash(File.ReadAllBytes(file)) : "-";

        static JObject Read(string file)
        {
            using var reader = new JsonTextReader(new StringReader(File.ReadAllText(file, new UTF8Encoding(false, true))))
                { DateParseHandling = DateParseHandling.None };
            var obj = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            Require(!reader.Read(), "trailing_json");
            return obj;
        }

        static void Write(string file, JObject body)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(body.ToString(Formatting.None));
            DurableFileWriter.WriteAllBytes(file, bytes);
            Require(Stamp(file) == Hash(bytes), "unconfirmed_receipt");
        }

        void CheckAdmission(string slot)
        {
            Require(ctx.Archive.CanMutateSlot(slot) && ctx.CanMutate(slot), "settings_pending");
            foreach (bool side in new[] { false, true })
                Require(!Exists(Path.Combine(Saves(side), slot + ".tombstone")), "deleted");
            string path = Path.GetFullPath(ctx.SwfPath);
            string intent = Path.Combine(profile, "SharedObjects", "SWF2ES71", "localhost",
                path[Path.GetPathRoot(path).Length..], slot + ".sol.intent");
            Require(!Exists(intent), "unconfirmed_sol");
            string dir = !es ? Path.Combine(profile, "SettingsWriteJournal") : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CF7FlashNight", "SettingsWriteJournal",
                SettingsCanonical.Digest(Path.GetFullPath(ctx.ProjectRoot).ToUpperInvariant()));
            if (!Exists(dir)) return;
            using var journal = new SettingsWriteJournal(dir);
            var record = journal.Read(new SettingsSaveContext(ctx.ProjectRoot, ctx.SwfPath, slot).ContextId);
            Require(record == null || (string)record["rootOperationState"] is "Confirmed" or "NotApplied" or "NotSent",
                "peer_settings_pending");
        }

        JObject Images(string slot)
        {
            var images = new JObject();
            foreach (bool side in new[] { false, true })
            {
                images[Key(side)] = Stamp(Json(side, slot));
                images[Key(side, true)] = Stamp(Sol(side, slot));
            }
            return images;
        }

        static bool Present(JObject images, bool side) =>
            (string)images[Key(side)] != "-" || (string)images[Key(side, true)] != "-";

        // Only a real, validated v3 flush may supersede an admitted JSON. On a tie
        // the VM can have written live references after emitting its shadow.
        JObject Snapshot(bool side, string slot, JObject images, bool allowSol, out string source)
        {
            source = "json";
            JObject shadow = null;
            if ((string)images[Key(side)] != "-")
            {
                shadow = Read(Json(side, slot));
                SaveMigrator.NormalizeResolvedSnapshot(shadow);
                Require((string)shadow["version"] == "3.0" && SaveMigrator.ValidateResolvedSnapshot(shadow), "invalid_json");
            }
            if (allowSol && (string)images[Key(side, true)] != "-")
            {
                string path = Sol(side, slot);
                using var input = File.OpenRead(path);
                Require(Convert.ToHexString(SHA256.HashData(input)) == (string)images[Key(side, true)], "sol_changed");
                var result = parser.Parse(path);
                var so = result.ReturnCode == SolParseResult.RC_OK ? result.Data : null;
                var data = so?["test"] as JObject;
                var bundles = new[] { "tasks", "pets", "shop" }.ToDictionary(k => k, k => data?[k] as JObject);
                Require((string)data?["version"] == "3.0" && (bool?)so["_deleted"] != true
                    && SolResolver.TryNormalizeFlushedV3(so, data, out _), "invalid_sol");
                // The legacy normalizer rebuilds these bundles from dual-write keys.
                // Keep extensions from this same validated SOL, never splice two saves.
                foreach (var bundle in bundles)
                    if (bundle.Value != null && data[bundle.Key] is JObject normalized)
                        foreach (var p in bundle.Value.Properties())
                            if (normalized.Property(p.Name) == null) normalized[p.Name] = p.Value.DeepClone();
                if (shadow == null || string.CompareOrdinal((string)data["lastSaved"], (string)shadow["lastSaved"]) >= 0)
                {
                    source = "sol";
                    return data;
                }
            }
            Require(shadow != null, "missing_json");
            return shadow;
        }

        // Preserve the raw predecessor before a projection replaces it. Content
        // addressing deduplicates both sides and retries. Never mutate a SOL here.
        void Adopt(Session s, JObject data, JObject expected)
        {
            string file = Json(es, s.Slot);
            string old = (string)expected[Key(es)];
            Require(JToken.DeepEquals(expected, Images(s.Slot)), "changed_during_read");
            if (old != "-")
            {
                if (JToken.DeepEquals(data, Read(file))) return;
                var bytes = File.ReadAllBytes(file);
                Require(Hash(bytes) == old, "target_changed");
                string copy = Path.Combine(s.Directory, old + ".bak");
                if (!Exists(copy)) DurableFileWriter.TryCreateNewBytes(copy, bytes);
                Require(Stamp(copy) == old, "backup_failed");
            }
            Require(ctx.Archive.TryAdoptShadowSync(s.Slot, data, old, out _, out string error),
                error ?? "projection_failed");
            Require(JToken.DeepEquals(data, Read(file)), "projection_mismatch");
            expected[Key(es)] = Stamp(file);
            Require(JToken.DeepEquals(expected, Images(s.Slot)), "peer_changed");
        }

        void Record(Session s, string phase, JObject images, string source)
        {
            string sha = (string)images[Key(es)];
            Write(s.Receipt, new JObject {
                ["schema"] = 1, ["slot"] = s.Slot, ["generation"] = s.Generation, ["phase"] = phase,
                ["owner"] = Backend, ["sha256"] = sha, ["images"] = images.DeepClone()
            });
            LogManager.Log($"event=runtime_handoff phase={phase} slot={s.Slot} backend={Backend} generation={s.Generation} source={source} sha256={sha}");
        }

        internal SolResolveResult Begin(string slot, bool creating = false, bool inGame = false)
        {
            if (!Eligible(slot)) return null;
            lock (gate)
            {
                var s = new Session { Slot = slot, Directory = Path.Combine(store, slot) };
                try
                {
                    Require(!closed, "handoff_closed");
                    if (active.TryGetValue(slot, out var previous))
                    {
                        if (creating && !Present(previous.Start, es)) return null;
                        var now = Images(slot);
                        // The front door retries a durably created character as a load.
                        // No old SOL existed at that point. Require a real flush.
                        bool newRole = !Present(previous.Start, es) && (string)now[Key(es, true)] != "-";
                        if (!inGame && !newRole) Require(JToken.DeepEquals(previous.Start, now), "already_active");
                        foreach (bool sol in new[] { false, true })
                            Require((string)now[Key(!es, sol)] == (string)previous.Start[Key(!es, sol)], "peer_changed");
                        CheckAdmission(slot);
                        bool flushed = (string)now[Key(es, true)] != (string)previous.Start[Key(es, true)];
                        return ctx.Resolver.FromHandoff(slot, Snapshot(es, slot, now, flushed, out _));
                    }
                    s.Receipt = Path.Combine(s.Directory, "state.json");
                    if (!creating && !Exists(s.Receipt) && !HasPeerSlot(slot) &&
                        (Tomb(Saves(es), slot) || !File.Exists(Json(es, slot)) && Sol(es, slot) == null && Sol(!es, slot) == null)) return null;
                    foreach (string dir in new[] { Saves(false), Path.Combine(ctx.ProjectRoot, "tmp"),
                        Path.Combine(ctx.ProjectRoot, "tmp", "swf2es-dev"), profile, Saves(true), store, s.Directory })
                        Exists(dir);
                    Exists(Path.Combine(s.Directory, "writer.lock"));
                    Directory.CreateDirectory(s.Directory);
                    s.Lease = File.Open(Path.Combine(s.Directory, "writer.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                    CheckAdmission(slot);
                    var images = Images(slot);
                    if (creating)
                    {
                        Require(!Exists(s.Receipt) && !Present(images, es) && !Present(images, !es), "slot_exists");
                        s.Generation = 1;
                        Record(s, "create", images, "new");
                        s.Start = images;
                        active.Add(slot, s);
                        return null;
                    }
                    JObject data;
                    string source;
                    if (Exists(s.Receipt))
                    {
                        var prior = Read(s.Receipt);
                        var owner = (string)prior["owner"];
                        Require((int?)prior["schema"] == 1 && (string)prior["slot"] == slot
                            && owner is "fp20" or "swf2es" && (string)prior["phase"] is "commit" or "begin"
                            && (long?)prior["generation"] > 0, "invalid_receipt");
                        Require(JToken.DeepEquals(prior["images"], images), "diverged_or_interrupted");
                        Require((string)prior["sha256"] == (string)images[Key(owner == "swf2es")], "invalid_digest");
                        s.Generation = (long)prior["generation"];
                        data = Snapshot(owner == "swf2es", slot, images, false, out _);
                        source = owner == Backend ? "local" : "peer";
                    }
                    else
                    {
                        bool local = Present(images, es);
                        // Preserve legacy migration and repair flows for an unpaired local slot.
                        if (local && !Present(images, !es))
                        {
                            var normal = ctx.Resolver.Resolve(slot, ctx.SwfPath, false);
                            if (normal.Kind != DecisionKind.Snapshot || (string)normal.Snapshot["version"] != "3.0")
                                return normal;
                        }
                        data = Snapshot(local ? es : !es, slot, images, true, out source);
                        if (local && Present(images, !es))
                            Require(Equivalent(data, Snapshot(!es, slot, images, true, out _)), "independent_saves");
                        if (!local) source = "peer";
                    }
                    var resolution = ctx.Resolver.FromHandoff(slot, data);
                    Require(resolution.Kind == DecisionKind.Snapshot, "repair_required");
                    s.Generation = checked(s.Generation + 1);
                    Record(s, "prepare", images, source);
                    Adopt(s, data, images);
                    s.Start = images;
                    Record(s, "begin", images, source);
                    active.Add(slot, s);
                    return resolution;
                }
                catch (Exception ex)
                {
                    LogManager.Log($"event=runtime_handoff phase=blocked slot={slot} backend={Backend} reason={ex.Message}");
                    throw new InvalidOperationException("存档交接未确认，请保留两端存档并检查启动日志。", ex);
                }
                finally { if (s.Start == null || !active.ContainsKey(slot)) s.Lease?.Dispose(); }
            }
        }

        static bool Equivalent(JToken a, JToken b)
        {
            if (a is JObject obj && b is JObject other)
                return obj.Count == other.Count && obj.Properties().All(p => Equivalent(p.Value, other[p.Name]));
            if (a is JArray arr && b is JArray right)
                return arr.Count == right.Count && arr.Zip(right, Equivalent).All(x => x);
            if (a?.Type is JTokenType.Float or JTokenType.Integer && b?.Type is JTokenType.Float or JTokenType.Integer)
                return (decimal)a == (decimal)b;
            return JToken.DeepEquals(a, b);
        }

        internal bool Finish(bool cleanExit, bool forcedFp = false, bool editor = false)
        {
            lock (gate)
            {
                closed = true;
                bool success = true;
                ctx.Archive.DrainShadows();
                foreach (var s in active.Values)
                {
                    try
                    {
                        Require(cleanExit, "exit_unconfirmed");
                        CheckAdmission(s.Slot);
                        var current = Images(s.Slot);
                        if (!Present(s.Start, es) && !Present(current, es)) continue; // cancelled create
                        foreach (bool sol in new[] { false, true })
                            Require((string)current[Key(!es, sol)] == (string)s.Start[Key(!es, sol)], "peer_changed");
                        bool flushed = (string)current[Key(es, true)] != (string)s.Start[Key(es, true)];
                        Require(!flushed || (string)current[Key(es, true)] != "-", "sol_disappeared");
                        var data = Snapshot(es, s.Slot, current, flushed, out var source);
                        // The legacy FP20 projector can require an owned hard stop.
                        // In that case a changed role needs independent, matching
                        // evidence from the two durable images before publication.
                        if (forcedFp && !JToken.DeepEquals(current, s.Start))
                        {
                            Require(!es && (string)current[Key(false, true)] != "-", "forced_exit_missing_sol");
                            var onlySol = (JObject)current.DeepClone();
                            onlySol[Key(false)] = "-";
                            Require(Equivalent(Snapshot(false, s.Slot, onlySol, true, out _),
                                Snapshot(false, s.Slot, current, false, out _)), "forced_exit_unconfirmed");
                        }
                        Require(ctx.Resolver.FromHandoff(s.Slot, data).Kind == DecisionKind.Snapshot, "repair_required");
                        Adopt(s, data, current);
                        Record(s, "commit", current, source);
                        if (trialSlot == null && !editor)
                            DurableFileWriter.WriteAllText(Path.Combine(store, "last"), s.Slot, new UTF8Encoding(false));
                    }
                    catch (Exception ex)
                    {
                        success = false;
                        LogManager.Log($"event=runtime_handoff phase=blocked slot={s.Slot} backend={Backend} reason={ex.Message}");
                    }
                    finally { s.Lease.Dispose(); }
                }
                active.Clear();
                return success;
            }
        }
    }
}

