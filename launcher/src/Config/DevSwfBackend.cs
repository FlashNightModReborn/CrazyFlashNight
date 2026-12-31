using System;
using System.Diagnostics;
using System.IO;

namespace CF7Launcher.Config
{
    // Only interactive Git can opt in. Never taken from a save, catalog, website, or config.toml.
    internal static class DevSwfBackend
    {
        internal const string Mode = "swf2es-0.1.75";
        internal const string VisualMode = Mode + "-visual";
        internal const string RestartKey = "CF7_GIT_MAIN_RESTART";
        internal const string RememberKey = "CF7_GIT_REMEMBER_SELECTION";
        internal const string SafeKey = "CF7_GIT_SAFE_FP20";
        internal static DevBackendPreference Preference { get; private set; }
        internal static bool Candidate { get; private set; }
        internal static bool Enabled { get; private set; }
        internal static bool CanChoose { get; private set; }
        internal static bool DirectVisual { get; private set; }
        internal static bool TextureOnly => DirectVisual; // Protocol name for visual submission signals only.
        internal static bool InternalDrs => Enabled;
        internal static bool Comparing => Enabled;
        internal static string FrameSource => DirectVisual ? "texture-only" : "wgc";
        internal static string TextureId { get; private set; }
        // Latched after validating the slot and isolated preferences, before
        // constructing the welcome page. The web document never selects it.
        internal static bool TrialActive { get; private set; }
        internal static string TrialSlot { get; private set; }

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
                if (eligible && restart is "fp20" or Mode or VisualMode) return restart;
                throw new InvalidOperationException("Invalid Git player restart.");
            }
            if (trial && !eligible)
                throw new InvalidOperationException("A comparison slot requires an interactive Git checkout.");
            if (string.IsNullOrEmpty(requested) || requested == "fp20") return "fp20";
            if (!eligible || requested != Mode)
                throw new InvalidOperationException("swf2es requires an interactive Git checkout.");
            if (source == "texture-only" && visual == "1") return VisualMode;
            if (string.IsNullOrEmpty(source) || source == "wgc") return Mode;
            throw new InvalidOperationException("Unknown development frame source.");
        }

        internal static void Configure(string root, bool candidate, bool ordinary)
        {
            Candidate = candidate;
            TrialActive = false;
            TrialSlot = null;
            Preference = null;
            TextureId = null;
            bool deployed = string.Equals(Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory),
                Path.Combine(Path.GetFullPath(root), "runtime"), StringComparison.OrdinalIgnoreCase);
            CanChoose = ordinary && (candidate || deployed) && SteamOwnershipCheck.IsDevRepository(root);
            string next = Consume(RestartKey);
            string remember = Consume(RememberKey);
            bool safe = Consume(SafeKey) == "1";
            string requested = Environment.GetEnvironmentVariable("CF7_DEV_MAIN_BACKEND");
            bool trial = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CF7_DEV_TRIAL_SLOT"));
            string selected = Resolve(candidate, CanChoose, next, requested,
                Environment.GetEnvironmentVariable("CF7_DEV_MAIN_SOURCE"),
                Environment.GetEnvironmentVariable("CF7_DEV_VISUAL"), trial);
            bool oneShot = !string.IsNullOrEmpty(candidate ? requested : next);
            if (CanChoose && !trial && !safe && (!oneShot || remember == selected))
            {
                Preference = new DevBackendPreference(root,
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    oneShot ? selected : null, Installed());
                selected = Preference.Selected;
            }
            Enabled = selected != "fp20";
            DirectVisual = selected == VisualMode;

            // Keep producer-only trial settings out of a normal Git launch. Only a
            // validated candidate can request isolated per-trial preferences.
            if (!candidate && CanChoose)
            {
                foreach (string name in Environment.GetEnvironmentVariables().Keys)
                    if (name.StartsWith("CF7_DEV_", StringComparison.OrdinalIgnoreCase))
                        Environment.SetEnvironmentVariable(name, null);
            }
            if (!Enabled) return;
            if (!Installed()) throw new FileNotFoundException("Git 测试版缺少已验证的播放器组件，请更新后重试。", Projector);
            Environment.SetEnvironmentVariable("CF7_DEV_MAIN_BACKEND", Mode);
            Environment.SetEnvironmentVariable("CF7_DEV_MAIN_SOURCE", FrameSource);
            Environment.SetEnvironmentVariable("CF7_DEV_COMPARE", "1");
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
            if (DirectVisual) TextureId = Guid.NewGuid().ToString("N");
        }

        private static string Consume(string key)
        {
            string value = Environment.GetEnvironmentVariable(key);
            Environment.SetEnvironmentVariable(key, null);
            return value;
        }

        // Optional, disposable preferences for real launcher A/B runs. Never load
        // an arbitrary path or substitute a different save root or automatic action.
        internal static string TrialPreferences(string root)
        {
            if (!Candidate || !CanChoose) return null;
            string slot = Environment.GetEnvironmentVariable("CF7_DEV_TRIAL_SLOT");
            if (string.IsNullOrEmpty(slot)) return null;
            if (!System.Text.RegularExpressions.Regex.IsMatch(slot, @"\Acf7_agent_r4_[fgw][0-9]{1,3}_[a-f0-9]{6}\z")
                || (!File.Exists(Path.Combine(CF7Launcher.Save.SaveResolutionContext.SavesPath(root), slot + ".json"))
                    && !File.Exists(Path.Combine(CF7Launcher.Save.SaveResolutionContext.LegacyPath(root), slot + ".json"))
                    && !File.Exists(Path.Combine(root, "tmp", "swf2es-dev", "profile", "saves", slot + ".json"))))
                throw new InvalidOperationException("Invalid comparison slot.");
            var path = root;
            foreach (string part in new[] { "tmp", "runtime-dev", "trials", slot })
            {
                path = Path.Combine(path, part);
                if (!System.IO.Directory.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Invalid comparison preference directory.");
            }
            TrialSlot = slot;
            TrialActive = true;
            return path;
        }

        internal static void Prepare(ProcessStartInfo start, string root, int socketPort, int httpPort)
        {
            if (!Enabled || !string.Equals(start.FileName, Projector, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Unexpected dev projector.");
            start.Environment.Remove("CF7_DEV_TEXTURE_ID");
            if (TextureId != null)
            {
                // A re-prewarmed process must never reopen a previous producer's slots.
                TextureId = Guid.NewGuid().ToString("N");
                start.Environment["CF7_DEV_TEXTURE_ID"] = TextureId;
            }
            start.Environment["CF7_DEV_PARENT"] = Environment.ProcessId.ToString();
            start.Environment["CF7_DEV_PROJECT"] = root;
            start.Environment["CF7_DEV_SOCKET"] = socketPort.ToString();
            start.Environment["CF7_DEV_HTTP"] = httpPort.ToString();
            start.Environment["CF7_DEV_BROWSER"] = FixedWebViewRuntime.DevelopmentBrowserFolder;
        }
    }
}
