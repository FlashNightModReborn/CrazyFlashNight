// Phase A Step A1: BootstrapForm → BootstrapPanel
// UserControl 版本，宿主 GuardianForm 负责 window chrome / OnFormClosing / 退出 owner
// - WebView2 hosting + PostToWeb 封送到 UI 线程
// - 初始化失败走 BootstrapInitFailed 事件，由宿主 Form ForceExit（不在 panel 内 Close）
// - Ready 过渡：SetPanelVisible(false) 替代原 HideForReady
// - 文件对话框：ShowDialog(this.FindForm())

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using CF7Launcher.Diagnostic;
using CF7Launcher.Fonts;
using CF7Launcher.Guardian.InputOwnership;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Guardian
{
    public class BootstrapPanel : UserControl
    {
        private const string BootstrapDocumentUrl = "https://bootstrap.local/bootstrap.html";
        [DllImport("user32.dll")]
        private static extern IntPtr GetFocus();
        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        private static extern bool IsChild(IntPtr parent, IntPtr child);

        private readonly string _webDir;
        private readonly bool _webView2DisableGpu;
        private readonly string _webView2AdditionalArgs;
        private readonly bool _webView2DeveloperMode;
        private WebView2 _webView;
        private bool _disposed;
        private bool _webViewRetired;
        private bool _initialNavigationCompleted;
        private readonly string _inputInstanceId = "bootstrap." + Guid.NewGuid().ToString("N");
        private ITextInputAuthority _textAuthority;
        private WebTextFocusBinding _documentFields;
        private Form _focusOwner;
        private ulong _navigationId;
        private bool _documentReady;
        private Func<IDisposable>
            _humanOnlySecurityScopeFactory;

        public event Action<string> OnJsMessage;
        internal event Action<JObject> DevBackendCommand;
        internal bool DevBackendChanging;
        internal bool DevDocumentActive => _documentReady && Visible && !_disposed && !_webViewRetired
            && TryGetCoreWebView2()?.Source == BootstrapDocumentUrl;
        public event Action InitialNavigationCompleted;
        [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
        internal Func<string> CheckoutEquipmentReference { get; set; }

        /// <summary>
        /// WebView2 引擎初始化失败（fatal）。宿主 Form 订阅此事件调 ForceExit。
        /// 传递的 string 是失败原因（用于日志/诊断）。
        /// </summary>
        public event Action<string> BootstrapInitFailed;

        public BootstrapPanel(string webDir)
            : this(webDir, false, "", false)
        {
        }

        public BootstrapPanel(string webDir, bool webView2DisableGpu, string webView2AdditionalArgs)
            : this(webDir, webView2DisableGpu, webView2AdditionalArgs, false)
        {
        }

        public BootstrapPanel(
            string webDir,
            bool webView2DisableGpu,
            string webView2AdditionalArgs,
            bool webView2DeveloperMode)
        {
            _webDir = webDir;
            _webView2DisableGpu = webView2DisableGpu;
            _webView2AdditionalArgs = webView2AdditionalArgs ?? "";
            _webView2DeveloperMode = webView2DeveloperMode;

            this.AutoScaleMode = AutoScaleMode.None;
            this.BackColor = System.Drawing.Color.FromArgb(24, 24, 26);

            _webView = new WebView2 { DefaultBackgroundColor = this.BackColor };
            _webView.Dock = DockStyle.Fill;
            _webView.GotFocus += OnWebFocusEntered;
            _webView.Enter += OnWebFocusEntered;
            _webView.LostFocus += OnWebFocusLeft;
            _webView.Leave += OnWebFocusLeft;
            _webView.HandleCreated += OnWebFocusEntered;
            _webView.HandleDestroyed += (_, _) => RetireDocumentFields("bootstrap_web_handle_destroyed");
            this.Controls.Add(_webView);

            // 延迟到 Load 事件触发 WebView2 init：
            // 1) 此时 GuardianForm 已完成 BootstrapInitFailed 订阅（ctor 内抛异常无订阅者会丢信号）
            // 2) 此时 Application.Run 消息循环已启动（ForceExit 的 ExitThread 才真正生效）
            // 两者合起来保证 fail-closed 语义：init 失败 = 弹错框 + 进程终结，而不是弹错框 + 继续跑
            this.Load += OnPanelLoad;
        }

        internal void BindInputAuthority(ITextInputAuthority textAuthority, IUiPointerAuthority pointerAuthority)
        {
            if (_disposed || _webViewRetired || ReferenceEquals(_textAuthority, textAuthority)) return;
            RetireDocumentFields("bootstrap_authority_changed");
            _textAuthority = textAuthority;
            SyncFocusOwner();
            SyncDocumentFields();
        }

        private void SyncFocusOwner()
        {
            var owner = _textAuthority != null && IsHandleCreated && !_disposed && !_webViewRetired
                ? FindForm() : null;
            if (ReferenceEquals(_focusOwner, owner)) return;
            if (_focusOwner != null)
            {
                _focusOwner.Activated -= OnWebFocusEntered;
                _focusOwner.Deactivate -= OnWebFocusLeft;
            }
            _focusOwner = owner;
            if (owner != null)
            {
                owner.Activated += OnWebFocusEntered;
                owner.Deactivate += OnWebFocusLeft;
            }
        }

        private IntPtr ObserveEditorWindow()
        {
            if (_focusOwner?.IsHandleCreated != true || GetForegroundWindow() != _focusOwner.Handle
                || _webView?.IsHandleCreated != true || !_webView.Visible) return IntPtr.Zero;
            IntPtr focus = GetFocus();
            IntPtr browser = _webView.Handle;
            return focus != IntPtr.Zero && (focus == browser || IsChild(browser, focus)) ? focus : IntPtr.Zero;
        }

        private void SyncDocumentFields()
        {
            if (_textAuthority == null || _documentFields != null || !_documentReady || !Visible
                || !IsHandleCreated || _webView?.IsHandleCreated != true) return;
            var core = TryGetCoreWebView2();
            if (core?.Source != BootstrapDocumentUrl) return;
            var fields = new WebTextFocusBinding(_textAuthority, _inputInstanceId, "bootstrap.frontdoor.");
            _documentFields = fields;
            _ = fields.InstallAsync(core, BootstrapDocumentUrl);
        }

        private void RetireDocumentFields(string reason)
        {
            var fields = _documentFields;
            _documentFields = null;
            fields?.CaptureExit(reason, requestGame: false)?.Invoke();
        }

        private void OnWebFocusEntered(object sender, EventArgs e) => SyncDocumentFields();

        private void OnWebFocusLeft(object sender, EventArgs e)
        {
            var fields = _documentFields;
            if (fields == null || !IsHandleCreated) return;
            long turn = fields.FocusTurn;
            var exit = fields.CaptureExit("bootstrap_focus_lost", requestGame: false, detach: false);
            void ConfirmDeparture()
            {
                if (!ReferenceEquals(_documentFields, fields))
                {
                    exit?.Invoke();
                    return;
                }
                if (fields.FocusTurn != turn || ObserveEditorWindow() != IntPtr.Zero) return;
                _documentFields = null;
                exit?.Invoke();
            }
            try { BeginInvoke((Action)ConfirmDeparture); }
            catch (InvalidOperationException) { ConfirmDeparture(); }
        }

        protected override void OnParentChanged(EventArgs e)
        {
            base.OnParentChanged(e);
            var previous = _focusOwner;
            SyncFocusOwner();
            if (ReferenceEquals(previous, _focusOwner)) return;
            RetireDocumentFields("bootstrap_owner_changed");
            SyncDocumentFields();
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            if (!Visible) RetireDocumentFields("bootstrap_hidden");
            base.OnVisibleChanged(e);
            if (Visible) SyncDocumentFields();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            SyncFocusOwner();
            SyncDocumentFields();
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            RetireDocumentFields("bootstrap_handle_destroyed");
            base.OnHandleDestroyed(e);
            SyncFocusOwner();
        }

        private bool _initStarted;
        private void OnPanelLoad(object sender, EventArgs e)
        {
            if (_initStarted) return;
            _initStarted = true;
            InitWebView2Async();
        }

        private async void InitWebView2Async()
        {
            var web = _webView;
            string userDataDir = null;
            long initStart = Stopwatch.GetTimestamp();
            try
            {
                StartupDiagnostics.Mark("bootstrap.webview2.init_start", "webDir=" + _webDir);
                userDataDir = Path.Combine(
                    Path.GetDirectoryName(_webDir), "webview2_userdata");
                ProbeUserDataDirWritable(userDataDir);

                long envStart = Stopwatch.GetTimestamp();
                StartupDiagnostics.Mark("bootstrap.webview2.create_environment_start", "userDataDir=" + userDataDir);
                CoreWebView2Environment env =
                    await FixedWebViewRuntime.CreateAsync(userDataDir, CreateWebView2EnvironmentOptions());
                if (_disposed || !ReferenceEquals(_webView, web)) return;
                PerfTrace.Duration("bootstrap.webview2.create_environment", envStart);
                StartupDiagnostics.Mark("bootstrap.webview2.create_environment_ok");

                long ensureStart = Stopwatch.GetTimestamp();
                StartupDiagnostics.Mark("bootstrap.webview2.ensure_core_start");
                await web.EnsureCoreWebView2Async(env);
                if (_disposed || !ReferenceEquals(_webView, web)) return;
                FixedWebViewRuntime.ValidateCore(_webView.CoreWebView2);
                PerfTrace.Duration("bootstrap.webview2.ensure_core", ensureStart);
                StartupDiagnostics.Mark("bootstrap.webview2.ensure_core_ok");

                WebView2BrowserPolicy.Apply(
                    _webView.CoreWebView2.Settings,
                    _webView2DeveloperMode,
                    "BootstrapPanel");

                _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "bootstrap.local", _webDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                RuntimeFontCatalog.RegisterWebResources(_webView.CoreWebView2, "BootstrapPanel");
                if (CheckoutEquipmentReference != null)
                {
                    _webView.CoreWebView2.AddWebResourceRequestedFilter(
                        "https://bootstrap.local/generated/archive-equipment.json*",
                        CoreWebView2WebResourceContext.All);
                    _webView.CoreWebView2.WebResourceRequested += OnArchiveEquipmentRequested;
                }

                _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
                _webView.CoreWebView2.NavigationStarting += OnNavigationStarting;
                _webView.CoreWebView2.NavigationCompleted += OnNavigationCompleted;

                StartupDiagnostics.Mark("bootstrap.webview2.navigate_start", BootstrapDocumentUrl);
                PerfTrace.Mark("bootstrap.webview2.navigate_start");
                _webView.CoreWebView2.Navigate(BootstrapDocumentUrl);

                LogManager.Log("[Bootstrap] WebView2 engine ready");
                PerfTrace.Duration("bootstrap.webview2.init_total", initStart);
                StartupDiagnostics.Mark("bootstrap.webview2.init_ok");
            }
            catch (Exception ex)
            {
                if (_disposed || !ReferenceEquals(_webView, web)) return;
                // Fail-closed：日志落盘 + 自诊断弹窗 + 触发 BootstrapInitFailed
                string logPath = LogManager.LogFilePath ?? "(未启用文件日志)";
                string userData = userDataDir ?? "(未构造)";
                PerfTrace.Duration("bootstrap.webview2.init_total", initStart, "fail:" + ex.GetType().Name);
                try
                {
                    // LogManager 文件写入 AutoFlush=true，Log 同步写入磁盘
                    LogManager.Log("[Bootstrap] WebView2 init FATAL: userDataDir=" + userData
                        + " ex=" + ex.ToString());
                }
                catch { }

                try
                {
                    IWin32Window owner = this.FindForm();
                    if (owner == null) owner = this;
                    StartupFailureReporter.ReportTerminalFailure(
                        owner,
                        ResolveProjectRootFromWebDir(),
                        "bootstrap_webview2_init_failed",
                        "CF7-LAUNCH-BOOTSTRAP-WEBVIEW2",
                        "启动页面初始化失败",
                        ex.GetType().Name + ": " + ex.Message
                            + "\r\nuserDataDir=" + userData
                            + "\r\nlauncherLog=" + logPath,
                        "请先关闭启动器后重试。如果问题持续存在，请修复 WebView2 Runtime，并确认 launcher\\webview2_userdata 目录可写。",
                        null,
                        null,
                        null);
                }
                catch { }

                Action<string> handler = BootstrapInitFailed;
                if (handler != null)
                {
                    try { handler(ex.Message); }
                    catch (Exception hex)
                    {
                        LogManager.Log("[Bootstrap] BootstrapInitFailed handler error: " + hex.Message);
                    }
                }
            }
        }

        private string ResolveProjectRootFromWebDir()
        {
            try
            {
                DirectoryInfo web = new DirectoryInfo(_webDir);
                if (web.Parent != null && web.Parent.Parent != null)
                    return web.Parent.Parent.FullName;
            }
            catch { }
            return null;
        }

        private static void ProbeUserDataDirWritable(string userDataDir)
        {
            long start = Stopwatch.GetTimestamp();
            try
            {
                Directory.CreateDirectory(userDataDir);
                string testPath = Path.Combine(userDataDir,
                    ".cf7-write-test-" + Process.GetCurrentProcess().Id + ".tmp");
                File.WriteAllText(testPath, "ok");
                File.Delete(testPath);
                StartupDiagnostics.Mark("bootstrap.webview2.user_data_writable", "path=" + userDataDir);
                PerfTrace.Duration("bootstrap.webview2.user_data_writable", start, "ok");
            }
            catch (Exception ex)
            {
                StartupDiagnostics.Warn("bootstrap.webview2.user_data_not_writable",
                    ex.GetType().Name + ": " + ex.Message + " path=" + userDataDir);
                PerfTrace.Duration("bootstrap.webview2.user_data_writable", start, "fail:" + ex.GetType().Name);
            }
        }

        private async void OnArchiveEquipmentRequested(object sender, CoreWebView2WebResourceRequestedEventArgs args)
        {
            var func = CheckoutEquipmentReference;
            if (func == null || !Uri.TryCreate(args.Request?.Uri, UriKind.Absolute, out var uri)
                || !string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase)
                || !string.Equals(uri.Host, "bootstrap.local", StringComparison.OrdinalIgnoreCase)
                || !string.Equals(uri.AbsolutePath, "/generated/archive-equipment.json", StringComparison.Ordinal))
                return;
            CoreWebView2Deferral deferral;
            try { deferral = args.GetDeferral(); }
            catch { return; }
            try
            {
                string reference;
                try { reference = await System.Threading.Tasks.Task.Run(func); }
                catch (Exception ex)
                {
                    LogManager.Log("[Bootstrap] Equipment reference unavailable: " + ex.GetBaseException().Message);
                    reference = "{\"version\":1,\"items\":{}}";
                }
                if (_disposed || _webView?.CoreWebView2 == null) return;
                // Do not dispose stream here; WebView2 reads it asynchronously when completing the deferral.
                var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(reference), false);
                args.Response = _webView.CoreWebView2.Environment.CreateWebResourceResponse(
                    stream, 200, "OK", "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\n");
            }
            catch (Exception ex)
            {
                LogManager.Log("[Bootstrap] Equipment reference response failed: " + ex.Message);
            }
            finally
            {
                try { deferral.Complete(); } catch { }
            }
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (e.Cancel || !ReferenceEquals(sender, TryGetCoreWebView2())) return;
            _navigationId = e.NavigationId;
            _documentReady = false;
            RetireDocumentFields("bootstrap_navigation");
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            var core = TryGetCoreWebView2();
            if (core == null || !ReferenceEquals(sender, core) || e.NavigationId != _navigationId) return;
            _documentReady = e.IsSuccess && core.Source == BootstrapDocumentUrl;
            SyncDocumentFields();
            string detail = "success=" + e.IsSuccess + " status=" + e.WebErrorStatus;
            if (e.IsSuccess)
            {
                StartupDiagnostics.Mark("bootstrap.webview2.navigation_completed", detail);
                if (!_initialNavigationCompleted)
                {
                    _initialNavigationCompleted = true;
                    InitialNavigationCompleted?.Invoke();
                }
            }
            else
            {
                StartupDiagnostics.Warn("bootstrap.webview2.navigation_failed", detail);
            }
            PerfTrace.Mark("bootstrap.webview2.navigation_completed", detail);
            LogManager.Log("[Bootstrap] WebView2 navigation completed " + detail);
        }

        private CoreWebView2EnvironmentOptions CreateWebView2EnvironmentOptions()
        {
            List<string> args = new List<string>();
            if (_webView2DisableGpu)
            {
                args.Add("--disable-gpu");
                args.Add("--disable-gpu-rasterization");
                args.Add("--disable-accelerated-2d-canvas");
            }

            if (!string.IsNullOrWhiteSpace(_webView2AdditionalArgs))
                args.Add(_webView2AdditionalArgs.Trim());

            if (args.Count == 0)
            {
                LogManager.Log("[Bootstrap] WebView2 perf options: disableGpu=false");
                return null;
            }

            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            options.AdditionalBrowserArguments = string.Join(" ", args.ToArray());
            LogManager.Log("[Bootstrap] WebView2 perf options: disableGpu=" + _webView2DisableGpu
                + " args=" + options.AdditionalBrowserArguments);
            return options;
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (_webViewRetired || !ReferenceEquals(sender, TryGetCoreWebView2())) return;
            string raw;
            try { raw = e.TryGetWebMessageAsString(); }
            catch { raw = e.WebMessageAsJson; }

            if (raw.Contains(WebTextFocusBinding.MessageType, StringComparison.Ordinal))
            {
                JObject message = null;
                try { message = JObject.Parse(raw); }
                catch (Newtonsoft.Json.JsonException) { }
                if (message?["type"]?.Type == JTokenType.String
                    && (string)message["type"] == WebTextFocusBinding.MessageType)
                {
                    if (_documentReady && Visible && e.Source == BootstrapDocumentUrl && _documentFields is { } fields)
                        fields.Observe(message, _focusOwner?.IsHandleCreated == true ? _focusOwner.Handle : IntPtr.Zero,
                            ObserveEditorWindow(), requestGameOnBlur: false);
                    return;
                }
            }

            if (DevBackendCommand != null && raw.Length <= 512 && raw.Contains("dev_backend_", StringComparison.Ordinal))
            {
                if (e.Source != BootstrapDocumentUrl || !DevDocumentActive) return;
                JObject command;
                try { command = JObject.Parse(raw); }
                catch (Newtonsoft.Json.JsonException) { return; }
                if (command["type"]?.Type == JTokenType.String && (string)command["type"] == "bootstrap"
                    && command["cmd"]?.Type == JTokenType.String
                    && (string)command["cmd"] is "dev_backend_status" or "dev_backend_switch")
                {
                    DevBackendCommand(command);
                    return;
                }
            }
            if (DevBackendChanging) return;
            LogManager.Log("[Bootstrap] JS→C#: " + raw);

            if (OnJsMessage != null)
                OnJsMessage(raw);
        }

        public void PostToWeb(string json)
        {
            if (_webView == null || _disposed) return;
            // 封送到 UI 线程（WebView2 CoreWebView2 只能在创建线程访问）
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action<string>(PostToWebCore), json); }
                catch (Exception ex) { LogManager.Log("[Bootstrap] PostToWeb BeginInvoke failed: " + ex.Message); }
            }
            else
            {
                PostToWebCore(json);
            }
        }

        private void PostToWebCore(string json)
        {
            CoreWebView2 core = TryGetCoreWebView2();
            if (core == null) return;
            try { core.PostWebMessageAsJson(json); }
            catch (Exception ex) { LogManager.Log("[Bootstrap] PostToWeb failed: " + ex.Message); }
        }

        /// <summary>
        /// Ready 过渡：隐藏 panel 而非关闭（不变式 #1）。UI 线程安全。
        /// </summary>
        public void SetPanelVisible(bool visible)
        {
            if (this.IsHandleCreated && this.InvokeRequired)
            {
                try { this.BeginInvoke(new Action<bool>(SetPanelVisible), visible); } catch { }
                return;
            }

            if (visible)
            {
                if (_webViewRetired)
                {
                    LogManager.Log("[Bootstrap] reveal request ignored after one-way retirement");
                    return;
                }
                this.Visible = true;
            }
            else
            {
                // Bootstrap → Flash 是单向生命周期；仓库没有回显启动页的调用。
                // 在 FlashHostPanel 显示前同步销毁 WebView2 owner，避免异步
                // ExecuteScript/TrySuspend 留下最长数秒的双 GPU context 重叠窗。
                RetireWebViewForGameplay();
                this.Visible = false;
            }
        }

        internal void FocusWebInput()
        {
            if (!_webViewRetired && _webView?.CanFocus == true)
                _webView.Focus();
        }

        private void RetireWebViewForGameplay()
        {
            if (_webViewRetired)
                return;
            _webViewRetired = true;
            RetireDocumentFields("bootstrap_gameplay_reveal");
            SyncFocusOwner();
            WebView2 retired = _webView;
            _webView = null;
            LogManager.Log("[Bootstrap] one-way WebView2 retirement start");
            try
            {
                if (retired != null)
                    retired.Visible = false;
            }
            catch (Exception ex) { LogManager.Log("[Bootstrap] hide before retirement failed: " + ex.Message); }
            try
            {
                if (retired != null)
                    this.Controls.Remove(retired);
            }
            catch (Exception ex) { LogManager.Log("[Bootstrap] detach before retirement failed: " + ex.Message); }
            try
            {
                if (retired != null)
                    retired.Dispose();
            }
            catch (Exception ex) { LogManager.Log("[Bootstrap] WebView2 retirement failed: " + ex.Message); }
            LogManager.Log("[Bootstrap] one-way WebView2 retirement completed");
        }

        internal Microsoft.Web.WebView2.Core.CoreWebView2 InternalCoreWebView2 => TryGetCoreWebView2();

        private CoreWebView2 TryGetCoreWebView2()
        {
            if (_disposed || _webView == null || _webView.IsDisposed)
                return null;

            try { return _webView.CoreWebView2; }
            catch (ObjectDisposedException) { return null; }
            catch (InvalidOperationException) { return null; }
        }

        // ==================== 文件对话框 helper ====================
        // Handle 由 WebView2 WebMessageReceived 事件在 UI 线程触发，
        // ShowDialog 以宿主 Form 作为 owner。

        internal void SetHumanOnlySecurityScopeFactory(
            Func<IDisposable> factory)
        {
            _humanOnlySecurityScopeFactory = factory;
        }

        /// <summary>打开文件对话框，返回选中路径；用户取消返回 null。</summary>
        public string ShowOpenFileDialog(string filter, string title)
        {
            using (IDisposable securityScope =
                _humanOnlySecurityScopeFactory?.Invoke())
            using (OpenFileDialog dlg = new OpenFileDialog())
            {
                dlg.Filter = filter;
                dlg.Title = title;
                Form owner = this.FindForm();
                if (dlg.ShowDialog(owner) == DialogResult.OK) return dlg.FileName;
            }
            return null;
        }

        /// <summary>保存文件对话框，返回选中路径；用户取消返回 null。</summary>
        public string ShowSaveFileDialog(string filter, string title, string defaultName)
        {
            using (IDisposable securityScope =
                _humanOnlySecurityScopeFactory?.Invoke())
            using (SaveFileDialog dlg = new SaveFileDialog())
            {
                dlg.Filter = filter;
                dlg.Title = title;
                if (!string.IsNullOrEmpty(defaultName))
                    dlg.FileName = defaultName;
                Form owner = this.FindForm();
                if (dlg.ShowDialog(owner) == DialogResult.OK) return dlg.FileName;
            }
            return null;
        }

        protected override void Dispose(bool disposing)
        {
            if (_disposed) { base.Dispose(disposing); return; }
            _disposed = true;
            if (disposing)
            {
                RetireDocumentFields("bootstrap_disposed");
                SyncFocusOwner();
                _humanOnlySecurityScopeFactory = null;
                try { if (_webView != null) _webView.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
