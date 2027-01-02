using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

namespace CF7Launcher.Config
{
    // Only interactive Git can opt in. Never taken from a save, catalog, website, or config.toml.
    internal static class DevSwfBackend
    {
        internal const string Mode = "swf2es-0.1.78";
        internal const string GpuMode = Mode + "-gpu";
        internal const string TrialSlotKey = "CF7_DEV_TRIAL_SLOT";
        internal const string VisualMode = Mode + "-visual";
        internal const string RestartKey = "CF7_GIT_MAIN_RESTART";
        internal const string RememberKey = "CF7_GIT_REMEMBER_SELECTION";
        internal const string SafeKey = "CF7_GIT_SAFE_FP20";
        internal static DevBackendPreference Preference { get; private set; }
        internal static bool Candidate { get; private set; }
        internal static bool Enabled { get; private set; }
        internal static bool CanChoose { get; private set; }
        internal static bool DirectVisual { get; private set; }
        internal static bool GpuWorld { get; private set; }
        // GPU has exactly one presentation route. A caller cannot choose a visible source window.
        internal static bool GpuRoot => GpuWorld;
        internal static bool UsesPlayerGeometry => DirectVisual || GpuWorld;
        internal static bool InternalDrs => Enabled;
        internal static bool Comparing => Enabled;
        internal static string FrameSource => GpuWorld ? "gpu-world" : DirectVisual ? "texture-only" : "wgc";
        // Preparing or rejecting a launch must not revoke a running producer.
        // Process identity and the random texture namespace change atomically.
        private sealed record TextureOwner(Process Child, uint Pid, string Id);
        private static TextureOwner _texture;
        internal static string TextureId => Volatile.Read(ref _texture)?.Id;
        internal static string TextureFor(Process child)
        {
            var owner = Volatile.Read(ref _texture);
            return owner != null && ReferenceEquals(owner.Child, child) ? owner.Id : null;
        }
        internal static string TextureFor(uint pid)
        {
            var owner = Volatile.Read(ref _texture);
            return owner != null && owner.Pid == pid ? owner.Id : null;
        }
        internal static void PublishTexture(Process child, string id) =>
            Volatile.Write(ref _texture, new TextureOwner(child, (uint)child.Id, id));
        internal static void RetireTexture(Process child)
        {
            var owner = Volatile.Read(ref _texture);
            if (owner != null && ReferenceEquals(owner.Child, child))
                Interlocked.CompareExchange(ref _texture, null, owner);
        }
        // Latched after validating the slot and isolated preferences, before
        // constructing the welcome page. The web document never selects it.
        internal static bool TrialActive { get; private set; }
        internal static string TrialSlot { get; private set; }
        internal static bool TrialLocked => TrialActive && !SwitchableTrial;
        internal static bool SwitchableTrial { get; private set; }
        private static string _trialDirectory;
        internal static bool IsSwitchableSlot(string slot) =>
            slot != null && System.Text.RegularExpressions.Regex.IsMatch(slot, @"\Acf7_agent_r4_rc1_[a-f0-9]{6}\z");

        // The verified Core owns the sidecar, even when an isolated candidate points at
        // a different project root. Never execute an arbitrary checkout-local tmp binary.
        private static string Bin => Path.Combine(AppContext.BaseDirectory, "swf2es");
        internal static string Projector => Path.Combine(Bin, "CF7.Swf2Es.Dev.exe");
        internal static bool Installed() =>
            File.Exists(Projector)
            && File.Exists(Path.Combine(Bin, "player", "index.html"))
            && File.Exists(Path.Combine(Bin, "player", "player.js"))
            && File.Exists(Path.Combine(Bin, "player", "codegen.wasm"));

        internal static string StateRoot(string root) =>
            Enabled ? Path.Combine(root, "tmp", "swf2es-dev", "profile") : root;

        // Validate one-shot requests first. A deployed Git checkout ignores all
        // developer overrides and accepts only a known welcome-page restart.
        internal static string Resolve(bool candidate, bool eligible, string restart, string requested,
            string source, string visual, bool trial = false)
        {
            if (!candidate)
            {
                if (string.IsNullOrEmpty(restart)) return "fp20";
                if (eligible && restart is "fp20" or Mode or GpuMode) return restart;
                throw new InvalidOperationException("Invalid Git player restart.");
            }
            if (trial && !eligible)
                throw new InvalidOperationException("A comparison slot requires an interactive Git checkout.");
            if (string.IsNullOrEmpty(requested) || requested == "fp20") return "fp20";
            if (!eligible || requested != Mode)
                throw new InvalidOperationException("swf2es requires an interactive Git checkout.");
            if (source == "gpu-world" && (string.IsNullOrEmpty(visual) || visual == "0")) return GpuMode;
            if (source == "texture-only" && visual == "1") return VisualMode;
            if (string.IsNullOrEmpty(source) || source == "wgc") return Mode;
            throw new InvalidOperationException("Unknown development frame source.");
        }

        internal static void Configure(string root, bool candidate, bool ordinary)
        {
            Candidate = candidate;
            TrialActive = false;
            TrialSlot = null;
            SwitchableTrial = false;
            _trialDirectory = null;
            Preference = null;
            Volatile.Write(ref _texture, null);
            bool deployed = string.Equals(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory),
                Path.Combine(Path.GetFullPath(root), "runtime"), StringComparison.OrdinalIgnoreCase);
            CanChoose = ordinary && (candidate || deployed) && SteamOwnershipCheck.IsDevRepository(root);
            string next = Consume(RestartKey);
            string remember = Consume(RememberKey);
            bool safe = Consume(SafeKey) == "1";
            string requested = Environment.GetEnvironmentVariable("CF7_DEV_MAIN_BACKEND");
            bool trial = candidate && !string.IsNullOrEmpty(Environment.GetEnvironmentVariable(TrialSlotKey));
            string selected = Resolve(candidate, CanChoose, next, requested,
                Environment.GetEnvironmentVariable("CF7_DEV_MAIN_SOURCE"),
                Environment.GetEnvironmentVariable("CF7_DEV_VISUAL"), trial);
            // Validate the slot before reading or updating any launch preference.
            string isolated = TrialPreferences(root);
            if (SwitchableTrial && selected == VisualMode)
                throw new InvalidOperationException("Direct visual is unavailable in a selectable trial.");
            bool oneShot = !string.IsNullOrEmpty(candidate ? requested : next);
            if (safe || (SwitchableTrial && GraphicsLaunch.Safe))
                selected = "fp20";
            else if (CanChoose && !TrialLocked && (!oneShot || remember == selected))
            {
                Preference = new DevBackendPreference(root,
                    isolated ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    oneShot ? selected : null, Installed(), defaultWgc: candidate, graphicsSafe: GraphicsLaunch.Safe);
                selected = Preference.Selected;
            }
            if (GraphicsLaunch.Safe && selected is VisualMode or GpuMode) selected = Mode;
            Enabled = selected != "fp20";
            DirectVisual = selected == VisualMode;
            GpuWorld = selected == GpuMode;

            // Keep producer-only trial settings out of a normal Git launch. Only a
            // validated candidate can request isolated per-trial preferences.
            if (!candidate && CanChoose)
            {
                foreach (string name in Environment.GetEnvironmentVariables().Keys)
                    if (name.StartsWith("CF7_DEV_", StringComparison.OrdinalIgnoreCase))
                        Environment.SetEnvironmentVariable(name, null);
            }
            // Pin the producer and Guardian to the same single-root schedule.
            // Inherited profiling options incompatible with fresh frames must not override it.
            Environment.SetEnvironmentVariable("CF7_DEV_GPU_ROOT", GpuRoot ? "1" : null);
            Environment.SetEnvironmentVariable("CF7_DEV_GPU_ROOT_CONTROLLER", GpuRoot ? "active" : null);
            Environment.SetEnvironmentVariable("CF7_DEV_GPU_PACING", GpuRoot ? "arrival" : null);
            Environment.SetEnvironmentVariable("CF7_DEV_GPU_ROOT_PACE", GpuRoot ? "fresh" : null);
            if (GpuRoot)
            {
                Environment.SetEnvironmentVariable("CF7_DEV_PHASE_PROFILE", null);
                Environment.SetEnvironmentVariable("CF7_DEV_SKIP_UNCHANGED", null);
            }
            if (!Enabled) return;
            if (!Installed()) throw new FileNotFoundException("Git 测试版缺少已验证的播放器组件，请更新后重试。", Projector);
            Environment.SetEnvironmentVariable("CF7_DEV_MAIN_BACKEND", Mode);
            Environment.SetEnvironmentVariable("CF7_DEV_MAIN_SOURCE", FrameSource);
            Environment.SetEnvironmentVariable("CF7_DEV_COMPARE", "1");
            Environment.SetEnvironmentVariable("CF7_DEV_GPU_WORLD", GpuWorld ? "1" : "0");
            Environment.SetEnvironmentVariable("CF7_DEV_VISUAL", DirectVisual ? "1" : "0");
            Environment.SetEnvironmentVariable("CF7_DEV_VISUAL_HUD", DirectVisual ? "1" : "0");
            Environment.SetEnvironmentVariable("CF7_DEV_INTERNAL_DRS", "1");
            Environment.SetEnvironmentVariable("CF7_DEV_VISUAL_HEARTBEAT", "0");
            foreach (string part in new[] { "tmp", "tmp/swf2es-dev", "tmp/swf2es-dev/profile",
                         "tmp/swf2es-dev/profile/saves", "tmp/swf2es-dev/profile/SharedObjects" })
            {
                var folder = Directory.CreateDirectory(Path.Combine(root, part));
                if ((folder.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Development profile cannot use directory links.");
            }
        }

        private static string Consume(string key)
        {
            string value = Environment.GetEnvironmentVariable(key);
            Environment.SetEnvironmentVariable(key, null);
            return value;
        }

        // Optional, disposable preferences for real launcher A/B runs. Never load
        // an arbitrary path or substitute a different save root or automatic action.
        // New clones are placed at the legacy import path. Only the ordinary
        // save authority can create slots-v1 during admission. Never synthesize
        // a head or rename a save to make the initial launch pass.
        internal static bool HasSwitchableSave(string root, string slot)
        {
            if (!IsSwitchableSlot(slot)) return false;
            string head = Path.Combine(CF7Launcher.Save.SaveResolutionContext.SavesPath(root), slot + ".json");
            string legacy = Path.Combine(CF7Launcher.Save.SaveResolutionContext.LegacyPath(root), slot + ".json");
            string source = File.Exists(head) ? head : legacy;
            return File.Exists(source) && CF7Launcher.Guardian.PathGuard.IsSafeNonReparseUnderRoot(source, root);
        }

        internal static string TrialPreferences(string root)
        {
            if (!Candidate || !CanChoose) return null;
            if (TrialActive) return _trialDirectory;
            string slot = Environment.GetEnvironmentVariable(TrialSlotKey);
            if (string.IsNullOrEmpty(slot)) return null;
            bool switchable = IsSwitchableSlot(slot);
            if (!switchable && !System.Text.RegularExpressions.Regex.IsMatch(slot, @"\Acf7_agent_r4_[fgw][0-9]{1,3}_[a-f0-9]{6}\z"))
                throw new InvalidOperationException("Invalid comparison slot.");
            string save = Path.Combine(CF7Launcher.Save.SaveResolutionContext.SavesPath(root), slot + ".json");
            if (switchable)
            {
                if (!HasSwitchableSave(root, slot))
                    throw new InvalidOperationException("Missing isolated trial save.");
            }
            else if (!File.Exists(save)
                && !File.Exists(Path.Combine(CF7Launcher.Save.SaveResolutionContext.LegacyPath(root), slot + ".json"))
                && !File.Exists(Path.Combine(root, "tmp", "swf2es-dev", "profile", "saves", slot + ".json")))
                throw new InvalidOperationException("Missing comparison slot.");
            var path = root;
            foreach (string part in new[] { "tmp", "runtime-dev", "trials", slot })
            {
                path = Path.Combine(path, part);
                if (!System.IO.Directory.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Invalid comparison preference directory.");
            }
            _trialDirectory = path;
            SwitchableTrial = switchable;
            TrialSlot = slot;
            TrialActive = true;
            return path;
        }

        internal static void PrepareTexture(ProcessStartInfo start)
        {
            start.Environment.Remove("CF7_DEV_TEXTURE_ID");
            if (UsesPlayerGeometry) start.Environment["CF7_DEV_TEXTURE_ID"] = Guid.NewGuid().ToString("N");
        }

        internal static string PreparedTexture(ProcessStartInfo start)
        {
            if (!UsesPlayerGeometry) return null;
            if (!start.Environment.TryGetValue("CF7_DEV_TEXTURE_ID", out string id)
                || !Guid.TryParseExact(id, "N", out var parsed) || id != parsed.ToString("N"))
                throw new InvalidOperationException("Missing development texture identity.");
            return id;
        }

        internal static void Prepare(ProcessStartInfo start, string root, int socketPort, int httpPort)
        {
            if (!Enabled || !string.Equals(start.FileName, Projector, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Unexpected dev projector.");
            PrepareTexture(start);
            start.Environment["CF7_DEV_PARENT"] = Environment.ProcessId.ToString();
            start.Environment["CF7_DEV_PROJECT"] = root;
            start.Environment["CF7_DEV_SOCKET"] = socketPort.ToString();
            start.Environment["CF7_DEV_HTTP"] = httpPort.ToString();
            start.Environment["CF7_DEV_BROWSER"] = FixedWebViewRuntime.DevelopmentBrowserFolder;
        }
    }
}
