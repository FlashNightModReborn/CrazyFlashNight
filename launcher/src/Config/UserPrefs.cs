using System;
using System.IO;
using Newtonsoft.Json.Linq;
using CF7Launcher.Guardian;

namespace CF7Launcher.Config
{
    /// <summary>
    /// 用户级可变偏好。持久化到 %LOCALAPPDATA%/CF7FlashNight/launcher_user_prefs.json。
    /// 和 AppConfig (config.toml, 只读机器配置) 分离: 用户偏好随游玩变化, 频繁读写.
    ///
    /// 当前字段 (Phase 2b):
    ///   LastPlayedSlot  — 上次启动的槽位名 (欢迎页默认槽位)
    ///   IntroEnabled    — "加载片头动画" 复选框状态
    ///   SfxEnabled      — Web Audio UI 音效 (hover / click / confirm / error 等), 默认 true
    ///   AmbientEnabled  — Web Audio 环境 hum (Idle 态背景低频 drone), 默认 false
    ///   TutorialsAutoOpen — 自动打开场景教程页面，默认 true；手动帮助不受影响
    ///   UiFontScale     — 引导页字号缩放倍率, 网页侧作用于 :root --fs-scale (bootstrap/welcome.css)
    ///                    允许值 [FontScaleMin..FontScaleMax], 默认 FontScaleDefault (略放大基线)
    ///   SuppressedHighDpiWarningRaw — 用户选择不再提示的高 DPI 兼容性 raw value
    ///   MapDisplayPreference — 小地图显示偏好: auto/off/compact/expanded；与 AS2 mm 运行态分离
    ///   HitNumberMode — 打击伤害数字行为: off/balanced/total/classic/detail；默认 balanced
    ///   HitNumberWorldRowLimit — 世界内同时保留的攻击行全局上限；0 表示不设产品上限
    ///   ReducedPresentation — "精简演出": 跳过漫画运镜与页级结构淡入等装饰性演出，默认 false
    ///
    /// 未来扩展: 往 Load/Save 加字段, 并在 JSON schema 里读容错默认值.
    /// </summary>
    public class UserPrefs
    {
        public const double FontScaleMin = 0.7;
        public const double FontScaleMax = 1.9;
        public const double FontScaleDefault = 1.35;
        public const string HitNumberModeDefault = "balanced";
        public const int HitNumberWorldRowLimitDefault = 24;
        public const int HitNumberWorldRowLimitMax = 1000;

        public string LastPlayedSlot { get; set; }
        internal JObject LastPlayedBySlot { get; private set; } = new JObject();
        internal void RecordPlayed(string slot)
        {
            LastPlayedSlot = slot;
            LastPlayedBySlot[slot] = DateTime.UtcNow.ToString("o");
        }
        public bool IntroEnabled { get; set; }
        public bool SfxEnabled { get; set; }
        public bool AmbientEnabled { get; set; }
        public bool TutorialsAutoOpen { get; set; }
        public double UiFontScale { get; set; }
        public string SuppressedHighDpiWarningRaw { get; set; }
        public string MapDisplayPreference { get; set; }
        public string HitNumberMode { get; set; }
        public string HudMotionMode { get; set; } = "full";
        public string MouseFireMode { get; set; } = "both";
        public string MouseTurnMode { get; set; } = "aim";
        public bool MouseSwap { get; set; }
        /// <summary>issue #442：关闭玩家受击强制转向；默认 false 保持原版受击面向攻击源行为。</summary>
        public bool DisableHitTurn { get; set; }
        public int HitNumberWorldRowLimit { get; set; }
        public bool ReducedPresentation { get; set; }
        public bool CasEnabled { get; set; } = true;
        public bool MotionFeedbackEnabled { get; set; }
        // Missing means inherit config.toml. Explicit off must override even an older auto/on setting.
        public string GpuPreference { get; set; }
        public bool DisplayMonitorEnabled { get; set; }
        /// <summary>游戏内设置页/插话配置窗的「启动游戏时自动启动终端」；默认不自动拉起。</summary>
        public bool RagTerminalAutoStart { get; set; }
        public PerformancePolicy Performance { get; set; } = PerformancePolicy.Default;
        public PerformancePolicy PreviousPerformance { get; set; }

        private readonly string _path;
        private readonly string _legacyPath;

        public UserPrefs(string projectRoot)
            : this(projectRoot, null)
        {
        }

        internal UserPrefs(string projectRoot, string preferenceDirectory)
        {
            _legacyPath = Path.Combine(projectRoot, "launcher_user_prefs.json");
            try
            {
                string localDir = preferenceDirectory ?? Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "CF7FlashNight");
                Directory.CreateDirectory(localDir);
                _path = Path.Combine(localDir, "launcher_user_prefs.json");
            }
            catch (Exception ex)
            {
                LogManager.Log("[UserPrefs] appdata unavailable, fallback to project root: " + ex.Message);
                _path = _legacyPath;
            }
            LastPlayedSlot = null;
            IntroEnabled = false;
            SfxEnabled = true;
            AmbientEnabled = false;
            TutorialsAutoOpen = true;
            UiFontScale = FontScaleDefault;
            SuppressedHighDpiWarningRaw = null;
            MapDisplayPreference = "auto";
            HitNumberMode = HitNumberModeDefault;
            HitNumberWorldRowLimit = HitNumberWorldRowLimitDefault;
            ReducedPresentation = false;
            Load();
        }

        public static double ClampFontScale(double v)
        {
            if (double.IsNaN(v) || double.IsInfinity(v)) return FontScaleDefault;
            if (v < FontScaleMin) return FontScaleMin;
            if (v > FontScaleMax) return FontScaleMax;
            return v;
        }

        public static string NormalizeMapDisplayPreference(string value)
        {
            string normalized = (value ?? "").Trim().ToLowerInvariant();
            if (normalized == "off" || normalized == "compact" || normalized == "expanded")
                return normalized;
            return "auto";
        }

        public static string NormalizeMouseFireMode(string value) =>
            value == "off" || value == "left" ? value : "both";

        public static string NormalizeMouseTurnMode(string value) =>
            value == "off" || value == "fire" ? value : "aim";

        public static string NormalizeHudMotionMode(string value) =>
            value == "reduced" || value == "static" ? value : "full";

        public static string NormalizeHitNumberMode(string value)
        {
            string normalized = (value ?? "").Trim().ToLowerInvariant();
            if (normalized == "off" || normalized == "detail"
                || normalized == "classic" || normalized == "total") return normalized;
            return HitNumberModeDefault;
        }

        public static int NormalizeHitNumberWorldRowLimit(int value)
        {
            if (value < 0) return HitNumberWorldRowLimitDefault;
            return Math.Min(value, HitNumberWorldRowLimitMax);
        }

        private void Load()
        {
            string readPath = null;
            if (File.Exists(_path)) readPath = _path;
            else if (File.Exists(_legacyPath)) readPath = _legacyPath;
            if (readPath == null) return;
            try
            {
                string text = File.ReadAllText(readPath);
                JObject obj = JObject.Parse(text);
                Performance = PerformancePolicy.TryParse(obj["performance"], out var performance)
                    ? performance : PerformancePolicy.Default;
                PreviousPerformance = PerformancePolicy.TryParse(obj["previousPerformance"], out var previousPerformance)
                    ? previousPerformance : null;
                LastPlayedSlot = obj.Value<string>("lastPlayedSlot");
                LastPlayedBySlot = obj["lastPlayedBySlot"] as JObject ?? new JObject();
                bool? intro = obj.Value<bool?>("introEnabled");
                if (intro.HasValue) IntroEnabled = intro.Value;
                bool? sfx = obj.Value<bool?>("sfxEnabled");
                if (sfx.HasValue) SfxEnabled = sfx.Value;
                bool? ambient = obj.Value<bool?>("ambientEnabled");
                if (ambient.HasValue) AmbientEnabled = ambient.Value;
                if (obj["tutorialsAutoOpen"]?.Type == JTokenType.Boolean)
                    TutorialsAutoOpen = obj.Value<bool>("tutorialsAutoOpen");
                double? scale = obj.Value<double?>("uiFontScale");
                if (scale.HasValue) UiFontScale = ClampFontScale(scale.Value);
                SuppressedHighDpiWarningRaw = obj.Value<string>("suppressedHighDpiWarningRaw");
                MapDisplayPreference = NormalizeMapDisplayPreference(obj.Value<string>("mapDisplayPreference"));
                HitNumberMode = NormalizeHitNumberMode(obj.Value<string>("hitNumberMode"));
                HudMotionMode = NormalizeHudMotionMode(obj.Value<string>("hudMotionMode"));
                MouseFireMode = NormalizeMouseFireMode(obj["mouseFireMode"]?.Type == JTokenType.String ? obj.Value<string>("mouseFireMode") : null);
                MouseTurnMode = NormalizeMouseTurnMode(obj["mouseTurnMode"]?.Type == JTokenType.String ? obj.Value<string>("mouseTurnMode") : null);
                MouseSwap = obj["mouseSwap"]?.Type == JTokenType.Boolean && obj.Value<bool>("mouseSwap");
                DisableHitTurn = obj["disableHitTurn"]?.Type == JTokenType.Boolean && obj.Value<bool>("disableHitTurn");
                int? hitNumberLimit = obj.Value<int?>("hitNumberWorldRowLimit");
                if (hitNumberLimit.HasValue)
                    HitNumberWorldRowLimit = NormalizeHitNumberWorldRowLimit(hitNumberLimit.Value);
                if (obj["reducedPresentation"]?.Type == JTokenType.Boolean)
                    ReducedPresentation = obj.Value<bool>("reducedPresentation");
                if (obj["casEnabled"]?.Type == JTokenType.Boolean)
                    CasEnabled = obj.Value<bool>("casEnabled");
                if (obj["motionFeedbackEnabled"]?.Type == JTokenType.Boolean)
                    MotionFeedbackEnabled = obj.Value<bool>("motionFeedbackEnabled");
                if (obj["gpuPreference"]?.Type == JTokenType.String &&
                    GraphicsLaunch.Valid(obj.Value<string>("gpuPreference")))
                    GpuPreference = obj.Value<string>("gpuPreference");
                DisplayMonitorEnabled = obj["displayMonitor"]?.Type == JTokenType.Boolean && obj.Value<bool>("displayMonitor");
                if (obj["ragTerminalAutoStart"]?.Type == JTokenType.Boolean)
                    RagTerminalAutoStart = obj.Value<bool>("ragTerminalAutoStart");
                if (readPath == _legacyPath && _path != _legacyPath)
                {
                    // One-shot migration: stop mutating repo-root prefs after first successful read.
                    Save();
                }
            }
            catch (Exception ex)
            {
                LogManager.Log("[UserPrefs] load failed (using defaults): " + ex.Message);
                LastPlayedSlot = null;
                IntroEnabled = false;
                SfxEnabled = true;
                AmbientEnabled = false;
                TutorialsAutoOpen = true;
                UiFontScale = FontScaleDefault;
                SuppressedHighDpiWarningRaw = null;
                MapDisplayPreference = "auto";
                HitNumberMode = HitNumberModeDefault;
                HudMotionMode = "full";
                MouseFireMode = "both";
                MouseTurnMode = "aim";
                MouseSwap = false;
                DisableHitTurn = false;
                HitNumberWorldRowLimit = HitNumberWorldRowLimitDefault;
                ReducedPresentation = false;
                CasEnabled = true;
                MotionFeedbackEnabled = false;
                RagTerminalAutoStart = false;
                Performance = PerformancePolicy.Default;
                PreviousPerformance = null;
            }
        }

        /// <summary>落盘到 appdata/launcher_user_prefs.json。
        /// 返回 true 表示落盘成功; false 表示磁盘写入失败 (日志已记)。
        /// 调用方 (ConfigCommandHandler) 据此回 {ok:false, error:"save_failed"},
        /// 避免前端以为设置已持久化、下次启动却回退。</summary>
        public bool Save()
        {
            try
            {
                JObject obj = new JObject();
                if (!string.IsNullOrEmpty(LastPlayedSlot)) obj["lastPlayedSlot"] = LastPlayedSlot;
                if (LastPlayedBySlot.Count > 0) obj["lastPlayedBySlot"] = LastPlayedBySlot.DeepClone();
                obj["introEnabled"] = IntroEnabled;
                obj["sfxEnabled"] = SfxEnabled;
                obj["ambientEnabled"] = AmbientEnabled;
                obj["tutorialsAutoOpen"] = TutorialsAutoOpen;
                obj["uiFontScale"] = UiFontScale;
                obj["mapDisplayPreference"] = NormalizeMapDisplayPreference(MapDisplayPreference);
                obj["hitNumberMode"] = NormalizeHitNumberMode(HitNumberMode);
                obj["hudMotionMode"] = NormalizeHudMotionMode(HudMotionMode);
                obj["mouseFireMode"] = NormalizeMouseFireMode(MouseFireMode);
                obj["mouseTurnMode"] = NormalizeMouseTurnMode(MouseTurnMode);
                obj["mouseSwap"] = MouseSwap;
                obj["disableHitTurn"] = DisableHitTurn;
                obj["hitNumberWorldRowLimit"] =
                    NormalizeHitNumberWorldRowLimit(HitNumberWorldRowLimit);
                obj["reducedPresentation"] = ReducedPresentation;
                obj["casEnabled"] = CasEnabled;
                obj["motionFeedbackEnabled"] = MotionFeedbackEnabled;
                if (GraphicsLaunch.Valid(GpuPreference)) obj["gpuPreference"] = GpuPreference;
                obj["displayMonitor"] = DisplayMonitorEnabled;
                obj["ragTerminalAutoStart"] = RagTerminalAutoStart;
                obj["performance"] = Performance.ToJson();
                obj["previousPerformance"] = PreviousPerformance?.ToJson();
                if (!string.IsNullOrEmpty(SuppressedHighDpiWarningRaw))
                    obj["suppressedHighDpiWarningRaw"] = SuppressedHighDpiWarningRaw;
                CF7Launcher.Save.DurableFileWriter.WriteAllText(_path,
                    obj.ToString(Newtonsoft.Json.Formatting.Indented), new System.Text.UTF8Encoding(false));
                return true;
            }
            catch (Exception ex)
            {
                LogManager.Log("[UserPrefs] save failed: " + ex.Message);
                return false;
            }
        }
    }
}
