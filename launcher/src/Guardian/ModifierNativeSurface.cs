using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Media;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.Tasks;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian.Hud.Dialogue;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.Tooltip;
using CF7Launcher.Guardian.InputOwnership;
using Newtonsoft.Json.Linq;
using SkiaSharp;

namespace CF7Launcher.Guardian
{
    internal sealed class ModifierNativeSurface : OverlayBase, IMessageFilter
    {
        private sealed class ItemEntry
        {
            internal long Id;
            internal string Name;
            internal string DisplayName;
            internal string Icon;
            internal string Type;
            internal string Use;
        }

        private sealed class UnitEntry
        {
            internal long Id;
            internal string Name;
            internal string SpriteName;
            internal string Key;
            internal long Level;
            internal bool Hostile;
        }

        internal const string PageJumpHint = "输入页码数字后按回车键跳转";
        internal const string SearchPlaceholder = "输入物品名";

        private static readonly Color Gold = Color.FromArgb(255, 204, 0);
        private static readonly Color SoftGold = Color.FromArgb(216, 195, 138);
        private static readonly Color UnitText = Color.FromArgb(241, 220, 168);
        private static readonly Color HostileText = Color.FromArgb(255, 176, 160);
        private static readonly Color ErrorText = Color.FromArgb(255, 111, 97);
        private static readonly Color OkText = Color.FromArgb(184, 233, 134);
        private static readonly Color PendingText = Color.FromArgb(255, 204, 0);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SetFocus(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetFocus();

        [DllImport("user32.dll")]
        private static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct InputMessageSource
        {
            public uint DeviceType;
            public uint OriginId;
        }

        [DllImport("user32.dll")]
        private static extern bool GetCurrentInputMessageSource(out InputMessageSource source);

        [DllImport("user32.dll")]
        private static extern int GetMessageTime();

        [DllImport("user32.dll")]
        private static extern bool InSendMessage();

        private readonly string _webRoot;
        private readonly ModifierTask _task;
        private readonly object _callGate = new object();
        private readonly Dictionary<string, Action<JObject>> _calls = new Dictionary<string, Action<JObject>>(StringComparer.Ordinal);
        private readonly Dictionary<string, Image> _backgrounds = new Dictionary<string, Image>(StringComparer.Ordinal);
        private readonly Dictionary<string, Image> _artImages = new Dictionary<string, Image>(StringComparer.Ordinal);
        private readonly Dictionary<string, Image> _unitFrames = new Dictionary<string, Image>(StringComparer.Ordinal);
        private readonly HashSet<string> _unitFrameRequests = new HashSet<string>(StringComparer.Ordinal);
        private readonly ModifierArtCatalog _art;
        private readonly LootIconCatalog _iconCatalog;
        private readonly NativeTooltipWidget _tooltip;
        private readonly ModifierInputOverlay _inputOverlay;
        private readonly Dictionary<string, JObject> _tooltipDocuments = new Dictionary<string, JObject>(StringComparer.Ordinal);
        private readonly HashSet<string> _tooltipRequests = new HashSet<string>(StringComparer.Ordinal);
        private readonly ModifierTextBox _itemQuery;
        private readonly ModifierTextBox _itemQuantity;
        private readonly ModifierTextBox _itemPageInput;
        private readonly ModifierTextBox _taskId;
        private readonly ModifierTextBox _unitLevel;
        private readonly ModifierTextBox _unitCount;
        private readonly ModifierTextBox _unitPageInput;
        private readonly ModifierTextBox[] _editors;
        private readonly Timer _armTimer;
        private readonly Timer _animationTimer;
        private readonly SoundPlayer _tabSound;
        private readonly Font _textFont;
        private readonly Font _smallFont;
        private readonly Font _tinyFont;
        private readonly Font _statusFont;
        private Font _inputFont;
        private float _inputFontPixelSize;
        private readonly StringFormat _clip;
        private readonly StringFormat _ellipsis;
        private readonly StringFormat _center;
        private const int TooltipAnimationIntervalMs = 16;
        private const int ItemsIdleAnimationIntervalMs = 33;
        private const int AnimationMaxDeltaMs = 120;

        private string _tooltipItem;
        private long _lastAnimationTickMs;
        private long _lastItemsIconPaintMs;
        private int _repaintBatchDepth;
        private bool _repaintPending;
        private JObject _portraitManifest;
        private bool _portraitManifestLoaded;
        private JObject _fullBodyManifest;
        private bool _fullBodyManifestLoaded;
        private List<ItemEntry> _items;
        private List<UnitEntry> _units;
        private JObject _snapshot;
        private Image _unitFrame;
        private string _unitFrameSprite;
        private string _activeTab = "economy";
        private string _token = "";
        private string _instance = "";
        private string _status = "";
        private string _statusTone = "neutral";
        private string _armedAction;
        private string _pressedAction;
        private string _unresolvedToken;
        private string _unresolvedOperation;
        private int _requestSequence;
        private int _operationSequence;
        private long _revision;
        private int _itemPage = 1;
        private int _itemTotal;
        private int _itemPageSize = 64;
        private int _unitPage = 1;
        private int _unitTotal;
        private int _unitPageSize = 8;
        private int _selectedItem = -1;
        private int _selectedUnit = -1;
        private int _hoverItem = -1;
        private int _hoverUnit = -1;
        private int _hoverAction;
        private int _sessionGeneration;
        private bool _prepared;
        private bool _active;
        private bool _disposed;
        private bool _writeBusy;
        private bool _itemLoading;
        private bool _unitLoading;
        private bool _closeRaised;
        private int? _userCloseGeneration;
        private DateTime _armedUntil;
        private Point _tooltipPoint;
        private Point _pressPoint;
        private bool _trackingLeave;
        private ITextInputAuthority _textAuthority;
        private IUiPointerAuthority _pointerAuthority;
        private PointerGestureTicket? _pointerTicket;
        private string _pointerTarget;
        private TextExitReceipt? _editorExitReceipt;

        internal ModifierNativeSurface(Form owner, string webRoot, string profileRoot, ModifierTask task,
            string dollPortraitsDir = null)
            : base(owner, owner, ModifierNativeLayout.Width, ModifierNativeLayout.Height)
        {
            _webRoot = webRoot ?? throw new ArgumentNullException(nameof(webRoot));
            _task = task ?? throw new ArgumentNullException(nameof(task));
            _art = new ModifierArtCatalog(webRoot);
            _iconCatalog = new LootIconCatalog(Path.Combine(webRoot, "icons"),
                Path.Combine(webRoot, "assets", "enemy-portraits"),
                dollPortraitsDir: dollPortraitsDir ?? DressupRenderAssets.LootPortraitDirectory(webRoot),
                npcPortraitIconsDir: Path.Combine(webRoot, "..", "..", "flashswf", "portraits", "icons"));
            _tooltip = new NativeTooltipWidget(this, _iconCatalog, null,
                () => TooltipScaleFor(ClientSize, DeviceDpi));
            _tooltip.RepaintRequested += delegate
            {
                if (_disposed) return;
                SyncInputOverlay();
                RequestRepaint();
            };
            _tooltip.AnimationStateChanged += delegate
            {
                if (!_disposed) UpdateAnimationTimer();
            };
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.Black;
            DoubleBuffered = true;
            KeyPreview = true;
            base.Text = "CF7 Modifier";
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);

            _textFont = CreateFont(10f, FontStyle.Regular);
            _smallFont = CreateFont(8.5f, FontStyle.Regular);
            _tinyFont = CreateFont(7.5f, FontStyle.Regular);
            _statusFont = CreateFont(8f, FontStyle.Regular);
            _clip = new StringFormat(StringFormatFlags.NoWrap) { Trimming = StringTrimming.EllipsisCharacter };
            _ellipsis = new StringFormat(StringFormatFlags.NoWrap) { Trimming = StringTrimming.EllipsisCharacter };
            _center = new StringFormat(StringFormatFlags.NoWrap)
            {
                Alignment = StringAlignment.Center,
                LineAlignment = StringAlignment.Center,
                Trimming = StringTrimming.EllipsisCharacter
            };
            _armTimer = new Timer { Interval = 3000 };
            _armTimer.Tick += OnArmTimer;
            _animationTimer = new Timer { Interval = ItemsIdleAnimationIntervalMs };
            _animationTimer.Tick += OnAnimationTick;
            _tabSound = null;
            try
            {
                string sound = Path.Combine(_webRoot, "assets", "modifier", "tab-click.wav");
                if (File.Exists(sound)) _tabSound = new SoundPlayer(sound);
            }
            catch { _tabSound = null; }

            _itemQuery = CreateInput("modifier.edit.itemQuery", false);
            _itemQuery.MaxLength = 64;
            _itemQuery.HintText = SearchPlaceholder;
            _itemQuery.HorizontalMargin = 4;
            _itemQuery.Cursor = Cursors.IBeam;
            _itemQuery.TextChanged += delegate
            {
                if (Active && _activeTab == "items" && IsHandleCreated) Invalidate();
            };
            _itemQuery.KeyDown += OnItemQueryKeyDown;
            _itemQuantity = CreateInput("modifier.edit.itemQuantity", true);
            _itemQuantity.MaxLength = 9;
            _itemQuantity.Text = "1";
            _itemPageInput = CreateInput("modifier.edit.itemPageInput", true);
            _itemPageInput.MaxLength = 4;
            _itemPageInput.Text = "1";
            _itemPageInput.KeyDown += OnItemPageKeyDown;
            _itemPageInput.Leave += OnPageInputLeave;
            ConfigurePageInput(_itemPageInput);
            _taskId = CreateInput("modifier.edit.taskId", true);
            _taskId.MaxLength = 3;
            _taskId.Text = "1";
            _unitLevel = CreateInput("modifier.edit.unitLevel", true);
            _unitLevel.MaxLength = 4;
            _unitLevel.Text = "1";
            _unitCount = CreateInput("modifier.edit.unitCount", true);
            _unitCount.MaxLength = 3;
            _unitCount.Text = "1";
            _unitPageInput = CreateInput("modifier.edit.unitPageInput", true);
            _unitPageInput.MaxLength = 4;
            _unitPageInput.Text = "1";
            _unitPageInput.KeyDown += OnUnitPageKeyDown;
            _unitPageInput.Leave += OnPageInputLeave;
            ConfigurePageInput(_unitPageInput);
            _inputOverlay = new ModifierInputOverlay(this);
            _editors = new[] { _itemQuery, _itemQuantity, _itemPageInput, _taskId,
                _unitLevel, _unitCount, _unitPageInput };
            foreach (ModifierTextBox input in _editors)
            {
                _inputOverlay.Controls.Add(input);
                input.GotFocus += OnEditorGotFocus;
                input.Leave += (_, _) => QueueManagedTextExit(input);
                input.LostFocus += (_, _) => QueueManagedTextExit(input);
                input.HandleCreated += (_, _) => StartEditorInstance(input);
                input.HandleDestroyed += (_, _) => RetireEditorInput(input, "modifier_handle_destroyed");
                input.KeyDown += OnEditorKeyDown;
                input.PreviewKeyDown += (_, e) =>
                {
                    if (e.KeyCode == Keys.Tab && input.IsImeComposing)
                        e.IsInputKey = true;
                };
            }
            _inputOverlay.Deactivate += (_, _) =>
            {
                foreach (var input in _editors) QueueManagedTextExit(input);
            };
            Application.AddMessageFilter(this);
            Visible = false;
        }

        internal event Action CloseRequested;

        internal void BindInputAuthority(ITextInputAuthority textAuthority, IUiPointerAuthority pointerAuthority)
        {
            if (_disposed) return;
            if (!ReferenceEquals(_pointerAuthority, pointerAuthority))
            {
                CancelManagedPointer("modifier_authority_changed");
                _pointerAuthority = pointerAuthority;
            }
            if (!ReferenceEquals(_textAuthority, textAuthority))
            {
                RetireTextInputs("modifier_authority_changed");
                _textAuthority = textAuthority;
                _editorExitReceipt = null;
                if (Active) StartEditorInstances();
            }
        }

        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        internal bool Ready { get { return _prepared && !_disposed; } }
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        internal bool Active { get { return _active && Ready; } }
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        internal int SessionGeneration { get { return _sessionGeneration; } }
        [DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
        internal string PanelName { get { return "modifier"; } }

        internal bool HasSessionForeground() => !_disposed && !_owner.IsDisposed && _owner.Visible
            && _owner.WindowState != FormWindowState.Minimized
            && (OwnsFocus(GetForegroundWindow()) || (_textAuthority != null && OwnsFocus(GetFocus())));

        internal bool ShouldKeepHudPresented(IntPtr deactivatingTo)
            => OwnsCurrentPanelForeground(deactivatingTo != IntPtr.Zero ? deactivatingTo : GetForegroundWindow());

        internal bool OwnsCurrentPanelForeground(IntPtr foreground)
        {
            if (!Active || !Visible || !IsHandleCreated || foreground == IntPtr.Zero
                || _token.Length == 0 || _instance.Length == 0) return false;
            if (foreground == Handle) return true;
            if (!_inputOverlay.Visible || !_inputOverlay.IsHandleCreated || foreground != _inputOverlay.Handle) return false;
            return Array.Exists(_editors, editor => editor.Visible && editor.IsHandleCreated && !editor.RecreatingHandle
                && (_textAuthority == null || editor.InputInstanceGeneration > 0));
        }

        internal bool IsUserCloseRequested(int generation) => _userCloseGeneration == generation;

        internal void ReportCloseFocusFailure()
            => SetStatus("暂时无法把前台交回游戏。请再次点击关闭。", "error");

        internal void ReportCloseReceiptUnavailable()
            => SetStatus("已有关闭请求待游戏确认。请稍后再试。", "error");

        protected override bool IsClickThrough { get { return false; } }
        protected override bool ShowWithoutActivation { get { return true; } }

        internal bool OwnsFocus(IntPtr foreground)
        {
            if (foreground == IntPtr.Zero) return false;
            if (foreground == Handle || foreground == _inputOverlay.Handle || foreground == _owner.Handle)
                return true;
            IntPtr root = GetAncestor(foreground, 2);
            return root == Handle || root == _inputOverlay.Handle || root == _owner.Handle;
        }

        protected override bool ShouldKeepPresentedOnOwnerDeactivate => HasSessionForeground();

        protected override void OnOwnerBecameHidden()
        {
            CancelManagedPointer("modifier_owner_hidden");
            if (_textAuthority != null)
            {
                foreach (var input in _editors)
                {
                    QueueManagedTextExit(input);
                    input.InputInstanceGeneration = 0;
                }
            }
            _inputOverlay.Sync(false, Bounds);
        }

        protected override void OnOwnerBecameVisible()
        {
            SyncInputOverlay();
            Invalidate();
        }

        internal Task PrepareAsync()
        {
            if (_disposed) throw new ObjectDisposedException(nameof(ModifierNativeSurface));
            if (InvokeRequired) throw new InvalidOperationException("PrepareAsync must run on the surface UI thread.");
            _prepared = true;
            LoadBackground("economy");
            return Task.CompletedTask;
        }

        internal bool ResumePanel(Rectangle rect)
        {
            if (_disposed) return false;
            CancelManagedPointer("modifier_panel_resumed");
            _editorExitReceipt = null;
            _sessionGeneration++;
            _token = "";
            _instance = "";
            Owner = _owner;
            Bounds = rect;
            _active = true;
            _prepared = true;
            _closeRaised = false;
            StartEditorInstances();
            UpdateInputLayout();
            if (!Visible) Show();
            ShowOverlay();
            UpdateInputVisibility();
            UpdateAnimationTimer();
            Invalidate();
            return true;
        }

        internal void SuspendPanel()
        {
            if (_disposed) return;
            _active = false;
            CancelManagedPointer("modifier_suspended");
            _pressedAction = null;
            _hoverAction = 0;
            _hoverItem = -1;
            _hoverUnit = -1;
            _armTimer.Stop();
            StopAnimationTimer();
            _tooltip.Reset();
            _tooltipItem = null;
            _armedAction = null;
            Capture = false;
            ClearCalls();
            _inputOverlay.Sync(false, Bounds);
            RetireTextInputs("modifier_suspended");
            DismissOverlay();
            if (FocusTrace.Enabled)
                FocusTrace.Record("modifier.suspend", new
                {
                    token = _token, instance = _instance, generation = _sessionGeneration,
                    active = Active, visible = Visible, capture = Capture,
                    inputVisible = _inputOverlay.Visible
                });
        }

        internal bool CommitGeometry(Rectangle rect, int generation)
        {
            if (!Active || generation != _sessionGeneration) return false;
            Bounds = rect;
            UpdateInputLayout();
            Invalidate();
            return true;
        }

        internal void RepositionPanel(Rectangle rect, bool ensureVisible)
        {
            if (_disposed) return;
            Bounds = rect;
            UpdateInputLayout();
            if (ensureVisible && !Visible) Show();
            if (ensureVisible) ShowOverlay();
            Invalidate();
        }

        internal bool TryPost(string json)
        {
            if (_disposed || string.IsNullOrEmpty(json)) return false;
            JObject message;
            try { message = JObject.Parse(json); }
            catch { return false; }
            string type = Text(message["type"]);
            if (string.Equals(type, "panel_cmd", StringComparison.Ordinal))
            {
                if (!string.Equals(Text(message["panel"]), "modifier", StringComparison.Ordinal)) return false;
                string cmd = Text(message["cmd"]);
                if (string.Equals(cmd, "open", StringComparison.Ordinal))
                {
                    JObject data = message["initData"] as JObject;
                    string instance = Text(data?["panelInstanceId"]);
                    string token = Text(data?["token"]);
                    if (string.IsNullOrEmpty(instance) || string.IsNullOrEmpty(token)) return false;
                    OpenSession(instance, token);
                    return true;
                }
                if (string.Equals(cmd, "close", StringComparison.Ordinal) || string.Equals(cmd, "force_close", StringComparison.Ordinal))
                {
                    RequestClose();
                    return true;
                }
                return false;
            }
            if (string.Equals(type, "panel_resp", StringComparison.Ordinal))
            {
                string instance = Text(message["panelInstanceId"]);
                if (!string.IsNullOrEmpty(instance) && !string.Equals(instance, _instance, StringComparison.Ordinal)) return false;
                string callId = Text(message["callId"]);
                if (string.IsNullOrEmpty(callId)) return false;
                Action<JObject> callback;
                lock (_callGate)
                {
                    if (!_calls.TryGetValue(callId, out callback)) return false;
                    _calls.Remove(callId);
                }
                try { callback?.Invoke(message); }
                catch (Exception error) { LogManager.Log("[ModifierNative] response failed: " + error.GetType().Name); }
                return true;
            }
            return false;
        }

        internal void ClearGeometry(string reason)
        {
            if (_disposed) return;
            CancelManagedPointer(reason);
            _pressedAction = null;
            _hoverAction = 0;
            Invalidate();
        }

        internal bool Replay(Rectangle rect, int generation, string reason)
        {
            if (!Active || generation != _sessionGeneration) return false;
            Bounds = rect;
            if (!Visible) Show();
            UpdateInputLayout();
            Invalidate();
            return true;
        }

        private void OpenSession(string instance, string token)
        {
            CancelManagedPointer("modifier_panel_replaced");
            if (!string.IsNullOrEmpty(_instance) && !string.Equals(_instance, instance, StringComparison.Ordinal))
                RetireTextInputs("modifier_panel_replaced");
            _instance = instance;
            _token = token;
            _sessionGeneration++;
            _closeRaised = false;
            _snapshot = null;
            _revision = 0;
            _items = null;
            _units = null;
            _selectedItem = -1;
            _selectedUnit = -1;
            _itemPage = Math.Max(1, _itemPage);
            _unitPage = Math.Max(1, _unitPage);
            _itemTotal = 0;
            _unitTotal = 0;
            _unitFrame = null;
            _unitFrameSprite = null;
            _itemLoading = false;
            _unitLoading = false;
            _writeBusy = false;
            _status = "正在读取…";
            _statusTone = "pending";
            _unresolvedToken = null;
            _unresolvedOperation = null;
            if (string.IsNullOrEmpty(_activeTab)) _activeTab = "economy";
            _hoverItem = -1;
            _hoverUnit = -1;
            _hoverAction = 0;
            _armTimer.Stop();
            StopAnimationTimer();
            _tooltip.Reset();
            _tooltipItem = null;
            _tooltipRequests.Clear();
            _armedAction = null;
            ClearCalls();
            SyncPageInputs();
            LoadBackground(_activeTab);
            UpdateInputVisibility();
            StartEditorInstances();
            UpdateInputLayout();
            UpdateAnimationTimer();
            Invalidate();
            if (FocusTrace.Enabled)
                FocusTrace.Record("modifier.open", new
                {
                    token, instance, generation = _sessionGeneration, bounds = Bounds, dpi = DeviceDpi,
                    surface = FocusWindowSnapshot.Describe(IsHandleCreated ? Handle : IntPtr.Zero),
                    input = FocusWindowSnapshot.Describe(_inputOverlay.IsHandleCreated ? _inputOverlay.Handle : IntPtr.Zero)
                });
            LoadSnapshot(true);
            if (_activeTab == "items") LoadItems();
            else if (_activeTab == "units") LoadUnits();
        }

        private void LoadSnapshot(bool initial)
        {
            if (!Active || _token.Length == 0) return;
            if (initial) SetStatus("正在读取…", "pending");
            SendRequest("snapshot", new JObject { ["v"] = 1, ["token"] = _token }, ApplySnapshot);
        }

        private void ApplySnapshot(JObject response)
        {
            if (!Active) return;
            if (!Bool(response["success"]))
            {
                HandleReadFailure(response);
                return;
            }
            JObject state = response["state"] as JObject;
            if (state == null)
            {
                SetStatus("状态不可用。", "error");
                return;
            }
            _snapshot = response;
            _revision = Math.Max(0, Long(response["revision"]));
            _itemPageSize = (int)Math.Max(1, Math.Min(1000, Long(response["itemPageSize"])));
            _unitPageSize = (int)Math.Max(1, Math.Min(1000, Long(response["unitPageSize"])));
            _itemTotal = (int)Math.Max(0, Math.Min(1000000, Long(response["itemCount"])));
            _unitTotal = (int)Math.Max(0, Math.Min(1000000, Long(response["unitCount"])));
            if (Bool(response["requiresReconcile"]))
                SetUnresolved(Text(response["recoveryToken"]), Text(response["recoveryOperationId"]));
            else
                ClearUnresolved();
            if (Bool(state["challengeMode"])) SetStatus("挑战模式中写操作不可用。", "error");
            else if (!Bool(state["saveAvailable"])) SetStatus("存档系统尚未就绪。", "error");
            else if (_statusTone == "pending") SetStatus("", "neutral");
            UpdateInputVisibility();
            UpdateInputLayout();
            Invalidate();
        }

        private void LoadItems()
        {
            if (!Active || _itemLoading || _token.Length == 0) return;
            _itemLoading = true;
            SetStatus("正在读取物品目录…", "pending");
            string query = (_itemQuery.Text ?? "").Trim();
            if (query.Length > 64) query = query.Substring(0, 64);
            int page = Math.Max(1, Math.Min(9999, _itemPage));
            SendRequest("items", new JObject
            {
                ["v"] = 1,
                ["token"] = _token,
                ["query"] = query,
                ["page"] = page
            }, ApplyItems);
        }

        private void ApplyItems(JObject response)
        {
            _itemLoading = false;
            if (!Active) return;
            if (!Bool(response["success"]))
            {
                HandleReadFailure(response);
                return;
            }
            JArray array = response["items"] as JArray;
            if (array == null)
            {
                SetStatus("物品目录不可用。", "error");
                return;
            }
            var items = new List<ItemEntry>();
            foreach (JToken token in array)
            {
                JObject item = token as JObject;
                if (item == null) continue;
                var entry = new ItemEntry
                {
                    Id = Long(item["id"]),
                    Name = Text(item["name"]) ?? "",
                    DisplayName = Text(item["displayName"]) ?? "",
                    Icon = Text(item["icon"]) ?? "",
                    Type = Text(item["type"]) ?? "",
                    Use = Text(item["use"]) ?? ""
                };
                items.Add(entry);
            }
            _items = items;
            _itemPage = (int)Math.Max(1, Math.Min(9999, Long(response["page"])));
            _itemPageSize = (int)Math.Max(1, Math.Min(1000, Long(response["pageSize"])));
            _itemTotal = (int)Math.Max(0, Math.Min(1000000, Long(response["total"])));
            _revision = Math.Max(_revision, Math.Max(0, Long(response["revision"])));
            _selectedItem = -1;
            CancelChangedPointerTarget();
            _hoverItem = -1;
            _tooltip.Reset();
            _tooltipItem = null;
            SyncPageInputs();
            if (_statusTone == "pending") SetStatus("物品目录已更新。", "ok");
            Invalidate();
        }

        private void LoadUnits()
        {
            if (!Active || _unitLoading || _token.Length == 0) return;
            _unitLoading = true;
            SetStatus("正在读取兵种目录…", "pending");
            int page = Math.Max(1, Math.Min(9999, _unitPage));
            SendRequest("units", new JObject
            {
                ["v"] = 1,
                ["token"] = _token,
                ["query"] = "",
                ["page"] = page
            }, ApplyUnits);
        }

        private void ApplyUnits(JObject response)
        {
            _unitLoading = false;
            if (!Active) return;
            if (!Bool(response["success"]))
            {
                HandleReadFailure(response);
                return;
            }
            JArray array = response["units"] as JArray;
            if (array == null)
            {
                SetStatus("兵种目录不可用。", "error");
                return;
            }
            var units = new List<UnitEntry>();
            foreach (JToken token in array)
            {
                JObject unit = token as JObject;
                if (unit == null) continue;
                units.Add(new UnitEntry
                {
                    Id = Long(unit["id"]),
                    Name = Text(unit["name"]) ?? "",
                    SpriteName = Text(unit["spriteName"]) ?? "",
                    Key = Text(unit["key"]) ?? "",
                    Level = Long(unit["level"]),
                    Hostile = Bool(unit["hostile"])
                });
            }
            _units = units;
            _unitPage = (int)Math.Max(1, Math.Min(9999, Long(response["page"])));
            _unitPageSize = (int)Math.Max(1, Math.Min(1000, Long(response["pageSize"])));
            _unitTotal = (int)Math.Max(0, Math.Min(1000000, Long(response["total"])));
            _revision = Math.Max(_revision, Math.Max(0, Long(response["revision"])));
            _selectedUnit = -1;
            CancelChangedPointerTarget();
            SyncPageInputs();
            if (_statusTone == "pending") SetStatus("兵种目录已更新。", "ok");
            Invalidate();
        }

        private bool TryLoadFullBody(string spriteName, out Image image)
            => TryLoadFullBodyForUnit(null, spriteName, out image);

        private bool TryLoadFullBodyForUnit(string unitKey, string spriteName, out Image image)
        {
            image = null;
            if ((string.IsNullOrEmpty(unitKey) && string.IsNullOrEmpty(spriteName))
                || string.IsNullOrEmpty(_webRoot)) return false;
            if (!_fullBodyManifestLoaded)
            {
                _fullBodyManifestLoaded = true;
                try
                {
                    string manifestPath = Path.Combine(_webRoot, "assets", "enemy-fullbody", "manifest.json");
                    if (File.Exists(manifestPath))
                        _fullBodyManifest = JObject.Parse(File.ReadAllText(manifestPath));
                }
                catch { _fullBodyManifest = null; }
            }
            if (_fullBodyManifest == null) return false;

            JObject entry = null;
            if (!string.IsNullOrEmpty(unitKey))
            {
                entry = (_fullBodyManifest["unitEntries"] as JObject)?[unitKey.Trim()] as JObject;
            }
            if (entry == null && !string.IsNullOrEmpty(spriteName))
            {
                string current = spriteName.Trim();
                JObject aliases = _fullBodyManifest["aliases"] as JObject;
                if (aliases != null)
                {
                    var seen = new HashSet<string>(StringComparer.Ordinal);
                    int hops = 0;
                    while (hops < 8 && seen.Add(current))
                    {
                        string target = Text((aliases[current] as JObject)?["targetPortraitRef"]);
                        if (string.IsNullOrEmpty(target)) break;
                        current = target;
                        hops++;
                    }
                }
                entry = (_fullBodyManifest["entries"] as JObject)?[current] as JObject;
            }

            string url = Text(entry?["url"]);
            if (string.IsNullOrEmpty(url)) return false;
            try
            {
                string root = Path.GetFullPath(Path.Combine(_webRoot, "assets", "enemy-fullbody"));
                string path = Path.GetFullPath(Path.Combine(_webRoot, url.Replace('/', Path.DirectorySeparatorChar)));
                if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || !File.Exists(path)) return false;
                using (Image source = Image.FromFile(path))
                {
                    image = new Bitmap(source);
                }
                return image != null;
            }
            catch { return false; }
        }

        private bool TryLoadPortrait(string spriteName, out Image image)
        {
            image = null;
            if (string.IsNullOrEmpty(spriteName)) return false;
            if (!_portraitManifestLoaded)
            {
                _portraitManifestLoaded = true;
                try
                {
                    string manifestPath = Path.Combine(_webRoot, "assets", "enemy-portraits", "manifest.json");
                    if (File.Exists(manifestPath))
                        _portraitManifest = JObject.Parse(File.ReadAllText(manifestPath));
                }
                catch { _portraitManifest = null; }
            }
            JObject entry = (_portraitManifest?["entries"] as JObject)?[spriteName] as JObject;
            string status = Text(entry?["status"]);
            if (string.IsNullOrEmpty(status) || !string.Equals(status, "ready", StringComparison.Ordinal)) return false;
            JObject variants = entry?["variants"] as JObject;
            JObject variant = null;
            string defaultVariant = Text(entry?["defaultVariant"]);
            if (!string.IsNullOrEmpty(defaultVariant)) variant = variants?[defaultVariant] as JObject;
            if (variant == null && variants != null)
            {
                foreach (JProperty property in variants.Properties())
                {
                    variant = property.Value as JObject;
                    break;
                }
            }
            JObject png = (variant?["subject"] as JObject)?["pngFallback"] as JObject;
            string url = Text(png?["url"]);
            if (string.IsNullOrEmpty(url)) return false;
            try
            {
                string root = Path.GetFullPath(Path.Combine(_webRoot, "assets", "enemy-portraits"));
                string path = Path.GetFullPath(Path.Combine(_webRoot, url.Replace('/', Path.DirectorySeparatorChar)));
                if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || !File.Exists(path)) return false;
                using (Image source = Image.FromFile(path))
                {
                    Rectangle crop = PortraitCrop(png, source.Width, source.Height);
                    if (crop.Width < 1 || crop.Height < 1)
                    {
                        image = new Bitmap(source);
                    }
                    else
                    {
                        image = new Bitmap(crop.Width, crop.Height);
                        using (Graphics graphics = Graphics.FromImage(image))
                            graphics.DrawImage(source, new Rectangle(0, 0, crop.Width, crop.Height), crop, GraphicsUnit.Pixel);
                    }
                }
                return image != null;
            }
            catch { return false; }
        }

        private static Rectangle PortraitCrop(JObject png, int width, int height)
        {
            JArray bounds = png?["visibleBounds"] as JArray;
            if (bounds == null || bounds.Count < 4) return Rectangle.Empty;
            int left = (int)Math.Max(0, Math.Min(width - 1, Long(bounds[0])));
            int top = (int)Math.Max(0, Math.Min(height - 1, Long(bounds[1])));
            int right = (int)Math.Max(left + 1, Math.Min(width, Long(bounds[2])));
            int bottom = (int)Math.Max(top + 1, Math.Min(height, Long(bounds[3])));
            return new Rectangle(left, top, right - left, bottom - top);
        }

        private void RequestUnitFrame(string spriteName)
        {
            if (!Active || string.IsNullOrEmpty(spriteName) || !_unitFrameRequests.Add(spriteName)) return;
            SendRequest("unitFrame", new JObject
            {
                ["v"] = 1,
                ["token"] = _token,
                ["spriteName"] = spriteName
            }, response =>
            {
                _unitFrameRequests.Remove(spriteName);
                if (!Active || !Bool(response["success"])) return;
                int width = (int)Long(response["width"]);
                int height = (int)Long(response["height"]);
                string encoded = Text(response["pixels"]);
                Image image = DecodeUnitFrame(encoded, width, height);
                if (image == null) return;
                _unitFrames[spriteName] = image;
                if (_selectedUnit >= 0 && _units != null && _selectedUnit < _units.Count
                    && string.Equals(_units[_selectedUnit].SpriteName, spriteName, StringComparison.Ordinal)
                    && _unitFrame == null)
                {
                    SetUnitFrame(image, spriteName);
                }
            });
        }

        private void SetUnitFrame(Image image, string spriteName)
        {
            _unitFrame = image;
            _unitFrameSprite = spriteName;
            Invalidate();
        }

        private void SelectUnit(int index)
        {
            if (_units == null || index < 0 || index >= _units.Count) return;
            _selectedUnit = index;
            UnitEntry unit = _units[index];
            _unitLevel.Text = Math.Max(1, unit.Level).ToString();
            _unitCount.Text = "1";
            _unitFrameSprite = null;
            string cacheKey = !string.IsNullOrEmpty(unit.Key) ? unit.Key : unit.SpriteName;
            Image cached;
            if (_unitFrames.TryGetValue(cacheKey, out cached))
            {
                SetUnitFrame(cached, cacheKey);
            }
            else if (TryLoadFullBodyForUnit(unit.Key, unit.SpriteName, out cached))
            {
                _unitFrames[cacheKey] = cached;
                SetUnitFrame(cached, cacheKey);
            }
            else if (TryLoadPortrait(unit.SpriteName, out cached))
            {
                _unitFrames[cacheKey] = cached;
                SetUnitFrame(cached, cacheKey);
            }
            else if (!string.Equals(cacheKey, unit.SpriteName, StringComparison.Ordinal)
                && _unitFrames.TryGetValue(unit.SpriteName, out cached))
            {
                SetUnitFrame(cached, unit.SpriteName);
            }
            else
            {
                _unitFrame = null;
                RequestUnitFrame(unit.SpriteName);
            }
            SetStatus(unit.Name.Length > 0 ? unit.Name : unit.SpriteName, "neutral");
            Invalidate();
        }

        private void SelectItem(int index)
        {
            if (_items == null || index < 0 || index >= _items.Count) return;
            _selectedItem = index;
            ItemEntry item = _items[index];
            SetStatus(item.DisplayName, "neutral");
            Invalidate();
        }

        private void SearchItems()
        {
            _itemPage = 1;
            _items = null;
            _selectedItem = -1;
            CancelChangedPointerTarget();
            LoadItems();
        }

        private void ChangeItemPage(int delta, bool first, bool last)
        {
            int pages = ModifierNativeLayout.PageCount(_itemTotal, _itemPageSize);
            int next = first ? 1 : last ? Math.Max(1, pages) : _itemPage + delta;
            next = ModifierNativeLayout.ClampPage(next, _itemTotal, _itemPageSize);
            if (next == _itemPage && !first && !last) return;
            if (next == _itemPage) { SyncPageInputs(); Invalidate(); return; }
            _itemPage = next;
            _items = null;
            _selectedItem = -1;
            CancelChangedPointerTarget();
            LoadItems();
        }

        private void JumpItemPage(int page)
        {
            page = ModifierNativeLayout.ClampPage(page, _itemTotal, _itemPageSize);
            _itemPageInput.Text = page.ToString();
            if (page == _itemPage) { Invalidate(); return; }
            _itemPage = page;
            _items = null;
            _selectedItem = -1;
            CancelChangedPointerTarget();
            _hoverItem = -1;
            _tooltip.Reset();
            _tooltipItem = null;
            LoadItems();
        }

        private void ChangeUnitPage(int delta, bool first, bool last)
        {
            int pages = ModifierNativeLayout.PageCount(_unitTotal, _unitPageSize);
            int next = first ? 1 : last ? Math.Max(1, pages) : _unitPage + delta;
            next = ModifierNativeLayout.ClampPage(next, _unitTotal, _unitPageSize);
            if (next == _unitPage && !first && !last) return;
            if (next == _unitPage) { SyncPageInputs(); Invalidate(); return; }
            _unitPage = next;
            _units = null;
            _selectedUnit = -1;
            CancelChangedPointerTarget();
            LoadUnits();
        }

        private void JumpUnitPage(int page)
        {
            page = ModifierNativeLayout.ClampPage(page, _unitTotal, _unitPageSize);
            _unitPageInput.Text = page.ToString();
            if (page == _unitPage) { Invalidate(); return; }
            _unitPage = page;
            _units = null;
            _selectedUnit = -1;
            CancelChangedPointerTarget();
            _hoverUnit = -1;
            LoadUnits();
        }

        private void SetTab(string tab)
        {
            if (string.IsNullOrEmpty(tab) || string.Equals(tab, _activeTab, StringComparison.Ordinal)) return;
            CancelManagedPointer("modifier_tab_changed");
            string previous = _activeTab;
            _activeTab = tab;
            if (FocusTrace.Enabled)
                FocusTrace.Record("modifier.page", new
                {
                    token = _token, instance = _instance, generation = _sessionGeneration, previous, tab
                });
            _hoverItem = -1;
            _hoverUnit = -1;
            _hoverAction = 0;
            _pressedAction = null;
            _tooltip.Reset();
            _tooltipItem = null;
            try { _tabSound?.Play(); } catch { }
            UpdateInputVisibility();
            UpdateInputLayout();
            SyncPageInputs();
            UpdateAnimationTimer();
            Invalidate();
            if (tab == "items" && _items == null) LoadItems();
            if (tab == "units" && _units == null) LoadUnits();
        }

        private void IssueWrite(string cmd, JObject extra, bool closeAfter)
        {
            if (!CanWrite())
            {
                SetStatus(_unresolvedToken != null ? "请先核对上次操作。" : "当前不能执行写操作。", "error");
                return;
            }
            string operationId = "mod.native." + (++_operationSequence).ToString() + "." + Guid.NewGuid().ToString("N").Substring(0, 8);
            var payload = new JObject
            {
                ["v"] = 1,
                ["token"] = _token,
                ["operationId"] = operationId,
                ["expectedRevision"] = _revision
            };
            if (extra != null)
            {
                foreach (JProperty property in extra.Properties()) payload[property.Name] = property.Value;
            }
            _writeBusy = true;
            SetStatus("正在请求 AS2…", "pending");
            UpdateInputVisibility();
            Invalidate();
            SendRequest(cmd, payload, response =>
            {
                _writeBusy = false;
                HandleWriteResponse(cmd, operationId, response, closeAfter);
                UpdateInputVisibility();
                Invalidate();
            });
        }

        private void HandleWriteResponse(string cmd, string operationId, JObject response, bool closeAfter)
        {
            if (!Active) return;
            bool success = Bool(response["success"]);
            long revision = Long(response["revision"]);
            if (revision >= 0) _revision = Math.Max(_revision, revision);
            if (success)
            {
                ClearUnresolved();
                long money;
                long kcoin;
                JObject state = _snapshot?["state"] as JObject;
                if (state != null && TryLong(response["money"], out money) && money >= 0) state["money"] = money;
                if (state != null && TryLong(response["kcoin"], out kcoin) && kcoin >= 0) state["kcoin"] = kcoin;
                SetStatus(Text(response["message"]) ?? "已完成。", "ok");
                if (closeAfter || Bool(response["closeAfter"]))
                {
                    RequestClose();
                    return;
                }
                LoadSnapshot(false);
                return;
            }
            string error = Text(response["error"]) ?? "操作未完成。";
            if (string.Equals(error, "not_applied", StringComparison.Ordinal))
            {
                ClearUnresolved();
                SetStatus("上次操作未执行。", "ok");
                LoadSnapshot(false);
                return;
            }
            if (Bool(response["requiresReconcile"]) || string.Equals(error, "apply_ambiguous", StringComparison.Ordinal))
            {
                SetUnresolved(Text(response["recoveryToken"]) ?? _token, Text(response["recoveryOperationId"]) ?? operationId);
                SetStatus("写操作结果未确认，已冻结后续写。", "error");
                return;
            }
            SetStatus(MessageFor(error), "error");
            if (string.Equals(error, "stale_revision", StringComparison.Ordinal)
                || string.Equals(error, "context_changed", StringComparison.Ordinal))
                LoadSnapshot(false);
        }

        private void QueryUnresolved()
        {
            if (!Active || _writeBusy || string.IsNullOrEmpty(_unresolvedToken) || string.IsNullOrEmpty(_unresolvedOperation)) return;
            string token = _unresolvedToken;
            string operation = _unresolvedOperation;
            SetStatus("正在核对…", "pending");
            SendRequest("query", new JObject
            {
                ["v"] = 1,
                ["token"] = token,
                ["operationId"] = operation
            }, response =>
            {
                if (!Active) return;
                bool success = Bool(response["success"]);
                string error = Text(response["error"]) ?? "";
                if (success || string.Equals(error, "not_applied", StringComparison.Ordinal))
                {
                    ClearUnresolved();
                    SetStatus(success ? (Text(response["message"]) ?? "已确认完成。") : "上次操作未执行。", "ok");
                    LoadSnapshot(false);
                }
                else if (Bool(response["requiresReconcile"]) || string.Equals(error, "apply_ambiguous", StringComparison.Ordinal))
                {
                    SetStatus("仍无法确认，请保留现场并重启。", "error");
                }
                else
                {
                    ClearUnresolved();
                    SetStatus(MessageFor(error), "error");
                    LoadSnapshot(false);
                }
            });
        }

        private bool CanWrite()
        {
            if (!Active || _snapshot == null || _writeBusy || _unresolvedToken != null) return false;
            JObject state = _snapshot["state"] as JObject;
            return state != null && !Bool(state["challengeMode"]) && Bool(state["saveAvailable"]);
        }

        private void HandleReadFailure(JObject response)
        {
            string error = Text(response?["error"]) ?? "读取失败。";
            if (Bool(response?["requiresReconcile"]))
                SetUnresolved(Text(response["recoveryToken"]), Text(response["recoveryOperationId"]));
            SetStatus(MessageFor(error), "error");
        }

        private void SetUnresolved(string token, string operation)
        {
            if (string.IsNullOrEmpty(token) || string.IsNullOrEmpty(operation))
            {
                SetStatus("缺少恢复身份，请重启游戏。", "error");
                return;
            }
            _unresolvedToken = token;
            _unresolvedOperation = operation;
            SetStatus("上次操作结果未确认，请先核对。", "error");
        }

        private void ClearUnresolved()
        {
            _unresolvedToken = null;
            _unresolvedOperation = null;
        }

        private void SendRequest(string cmd, JObject payload, Action<JObject> callback)
        {
            if (!Active || _disposed) return;
            string callId = "modifier.native." + (++_requestSequence).ToString() + "." + Guid.NewGuid().ToString("N").Substring(0, 8);
            lock (_callGate) _calls[callId] = callback;
            var message = new JObject
            {
                ["type"] = "panel",
                ["panel"] = "modifier",
                ["domain"] = "modifier",
                ["cmd"] = cmd,
                ["panelInstanceId"] = _instance,
                ["callId"] = callId,
                ["payload"] = payload
            };
            try
            {
                _task.HandleWebRequest(cmd, message);
            }
            catch (Exception error)
            {
                lock (_callGate) _calls.Remove(callId);
                SetStatus("请求未能发送。", "error");
                LogManager.Log("[ModifierNative] request failed: " + error.GetType().Name);
            }
        }

        private void ClearCalls()
        {
            lock (_callGate) _calls.Clear();
        }

        private void RequestClose(bool userInitiated = false)
        {
            if (_disposed || _closeRaised) return;
            _closeRaised = true;
            int generation = _sessionGeneration;
            _userCloseGeneration = userInitiated ? generation : null;
            Action handler = CloseRequested;
            if (FocusTrace.Enabled)
                FocusTrace.Record("modifier.close_requested", new
                {
                    token = _token, instance = _instance, generation, userInitiated,
                    registeredHandler = handler != null
                });
            try { handler?.Invoke(); }
            catch (Exception error) { LogManager.Log("[ModifierNative] close failed: " + error.GetType().Name); }
            finally
            {
                if (_userCloseGeneration == generation) _userCloseGeneration = null;
                if (Active && generation == _sessionGeneration) _closeRaised = false;
            }
        }

        private void OnItemQueryKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode != Keys.Enter || (_textAuthority != null && _itemQuery.IsImeComposing)) return;
            e.SuppressKeyPress = true;
            SearchItems();
        }

        private void OnItemPageKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode != Keys.Enter || (_textAuthority != null && _itemPageInput.IsImeComposing)) return;
            e.SuppressKeyPress = true;
            int page;
            if (!int.TryParse((_itemPageInput.Text ?? "").Trim(), out page)) { SyncPageInputs(); return; }
            JumpItemPage(page);
        }

        private void OnUnitPageKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode != Keys.Enter || (_textAuthority != null && _unitPageInput.IsImeComposing)) return;
            e.SuppressKeyPress = true;
            int page;
            if (!int.TryParse((_unitPageInput.Text ?? "").Trim(), out page)) { SyncPageInputs(); return; }
            JumpUnitPage(page);
        }

        private void OnPageInputLeave(object sender, EventArgs e)
        {
            SyncPageInputs();
        }

        private void SyncPageInputs()
        {
            if (_itemPageInput != null && !_itemPageInput.Focused)
                _itemPageInput.Text = _itemPage.ToString();
            if (_unitPageInput != null && !_unitPageInput.Focused)
                _unitPageInput.Text = _unitPage.ToString();
        }

        private ModifierTextBox CreateInput(string endpointId, bool numeric)
        {
            var input = new ModifierTextBox(endpointId)
            {
                BorderStyle = BorderStyle.None,
                BackColor = Color.Black,
                ForeColor = Gold,
                Font = _smallFont,
                Visible = false,
                TabStop = false,
                Cursor = Cursors.IBeam,
                HorizontalMargin = 4
            };
            if (numeric)
            {
                input.KeyPress += OnNumericKeyPress;
            }
            return input;
        }

        private static void OnNumericKeyPress(object sender, KeyPressEventArgs e)
        {
            if (!char.IsControl(e.KeyChar) && !char.IsDigit(e.KeyChar)) e.Handled = true;
        }

        private void ConfigurePageInput(ModifierTextBox input)
        {
            if (input == null) return;
            input.AutoSize = false;
            input.BorderStyle = BorderStyle.None;
            input.HorizontalMargin = 0;
            input.Cursor = Cursors.IBeam;
            input.TextAlign = HorizontalAlignment.Center;
            input.GotFocus += delegate { input.SelectAll(); };
            input.Click += delegate { input.SelectAll(); };
        }

        private void FocusPageInput(TextBox input)
        {
            if (input == null || !input.Visible) return;
            if (_tooltip.Visible)
            {
                _tooltip.Reset();
                _tooltipItem = null;
            }
            UpdateInputVisibility();
            if (_inputOverlay != null) _inputOverlay.BringToFront();
            input.Focus();
            input.SelectAll();
        }

        private void UpdateInputVisibility()
        {
            if (_itemQuery == null) return;
            bool items = Active && _activeTab == "items";
            bool level = Active && _activeTab == "level";
            bool units = Active && _activeTab == "units";
            _itemQuery.Visible = items;
            _itemQuantity.Visible = items;
            _itemPageInput.Visible = items;
            _taskId.Visible = level;
            _unitLevel.Visible = units;
            _unitCount.Visible = units;
            _unitPageInput.Visible = units;
            SyncInputOverlay();
            if (_inputOverlay != null && _inputOverlay.IsHandleCreated) _inputOverlay.Invalidate();
        }

        private void SyncInputOverlay()
        {
            if (_inputOverlay == null) return;
            bool hasInputs = _activeTab == "items" || _activeTab == "level" || _activeTab == "units";
            _inputOverlay.Sync(Active && hasInputs && !_tooltip.Visible, Bounds);
        }

        internal static float TooltipScaleFor(Size client, int deviceDpi)
        {
            float current = ModifierNativeLayout.ScaleFor(client);
            float dpiScale = Math.Max(96, deviceDpi) / 96f;
            var legacyClient = new Size(
                Math.Max(1, (int)Math.Round(ModifierOverlay.LegacyBaseWidth * dpiScale)),
                Math.Max(1, (int)Math.Round(ModifierOverlay.LegacyBaseHeight * dpiScale)));
            float legacyScale = ModifierNativeLayout.ScaleFor(legacyClient);
            return Math.Min(current, legacyScale);
        }

        internal static float InputFontPixelSizeFor(Size client)
        {
            return Math.Max(8f, (float)Math.Round(9.45f * ModifierNativeLayout.ScaleFor(client), 2));
        }

        private Font EnsureInputFont(Size client)
        {
            float pixelSize = InputFontPixelSizeFor(client);
            if (_inputFont != null && Math.Abs(pixelSize - _inputFontPixelSize) < 0.25f) return _inputFont;
            Font next = CreatePixelFont(pixelSize, FontStyle.Regular);
            Font previous = _inputFont;
            _inputFont = next;
            _inputFontPixelSize = pixelSize;
            if (_editors != null)
            {
                foreach (ModifierTextBox editor in _editors)
                {
                    if (editor != null && !editor.IsDisposed) editor.Font = next;
                }
            }
            previous?.Dispose();
            return next;
        }

        private void PositionInput(ModifierTextBox input, Rectangle logicalRect, Size client)
        {
            Rectangle frame = ModifierNativeLayout.ToClient(logicalRect, client);
            Font font = EnsureInputFont(client);
            if (!ReferenceEquals(input.Font, font)) input.Font = font;
            if (input != _itemPageInput && input != _unitPageInput)
                input.HorizontalMargin = Math.Max(4, (int)Math.Round(4f * ModifierNativeLayout.ScaleFor(client) / 1.2f));
            input.AutoSize = true;
            int preferred = input.PreferredHeight;
            input.AutoSize = false;
            int innerHeight = Math.Min(preferred, Math.Max(1, frame.Height - 2));
            int innerY = frame.Y + 1 + Math.Max(0, (frame.Height - 2 - innerHeight) / 2);
            input.Bounds = new Rectangle(frame.X + 1, innerY, Math.Max(1, frame.Width - 2), innerHeight);
            _inputOverlay?.SetInputFrame(input, frame);
        }

        private void UpdateInputLayout()
        {
            if (_itemQuery == null) return;
            Size size = ClientSize;
            PositionInput(_itemQuery, ModifierNativeLayout.ItemQuery, size);
            PositionInput(_itemQuantity, ModifierNativeLayout.ItemQuantity, size);
            PositionInput(_itemPageInput, ModifierNativeLayout.ItemPage, size);
            PositionInput(_taskId, ModifierNativeLayout.TaskId, size);
            PositionInput(_unitLevel, ModifierNativeLayout.UnitLevel, size);
            PositionInput(_unitCount, ModifierNativeLayout.UnitCount, size);
            PositionInput(_unitPageInput, ModifierNativeLayout.UnitPage, size);
            SyncInputOverlay();
            if (_inputOverlay != null && _inputOverlay.IsHandleCreated) _inputOverlay.Invalidate();
        }

        private static Font CreateFont(float size, FontStyle style)
        {
            try { return new Font("Microsoft YaHei UI", size, style, GraphicsUnit.Point); }
            catch { return new Font(FontFamily.GenericSansSerif, size, style, GraphicsUnit.Point); }
        }

        private static Font CreatePixelFont(float pixelSize, FontStyle style)
        {
            try { return new Font("Microsoft YaHei UI", pixelSize, style, GraphicsUnit.Pixel); }
            catch { return new Font(FontFamily.GenericSansSerif, pixelSize, style, GraphicsUnit.Pixel); }
        }

        private void SetStatus(string text, string tone)
        {
            _status = text ?? "";
            _statusTone = tone ?? "neutral";
            if (IsHandleCreated) Invalidate();
        }

        private static string MessageFor(string error)
        {
            switch (error)
            {
                case "unsupported_domain": return "请求域无效。";
                case "unsupported_cmd": return "命令不受支持。";
                case "unsupported_version": return "协议版本不一致。";
                case "invalid_payload": return "参数无效。";
                case "invalid_owner": return "面板实例已失效。";
                case "disconnected": return "游戏连接不可用。";
                case "timeout": return "AS2 未在时限内确认。";
                case "not_sent": return "请求未能发送。";
                case "client_timeout": return "AS2 未在时限内确认。";
                case "malformed_response": return "回包无法验证。";
                case "reconcile_required": return "请先核对上次操作。";
                case "apply_ambiguous": return "结果未确认。";
                case "stale_token": return "会话已失效。";
                case "stale_revision": return "状态已变化，请刷新。";
                case "context_changed": return "场景或存档已切换。";
                case "invalid_balance": return "余额无法安全写入。";
                case "item_unavailable": return "物品不可生产。";
                case "quantity_overflow": return "数量超过上限。";
                case "pickup_unavailable": return "拾取物系统未就绪。";
                case "actor_unavailable": return "角色不在场景。";
                case "stage_unavailable": return "没有可操作关卡。";
                case "wave_unavailable": return "没有可完成波次。";
                case "task_unavailable": return "任务系统不可用。";
                case "unit_unavailable": return "兵种不可生成。";
                case "merc_pool_empty": return "雇佣池为空。";
                case "merc_pool_invalid": return "雇佣池结构异常。";
                case "spawn_unavailable": return "生成函数未就绪。";
                case "spawn_failed": return "生成失败。";
                case "navigation_unavailable": return "场景转场未就绪。";
                case "not_allowed": return "当前场景不允许。";
                case "challenge_mode": return "挑战模式不可写。";
                case "save_unavailable": return "存档系统未就绪。";
                case "not_applied": return "上次操作未执行。";
                default: return "操作未完成。";
            }
        }

        private static new string Text(JToken token)
        {
            return token != null && token.Type == JTokenType.String ? token.Value<string>() : null;
        }

        private static bool Bool(JToken token)
        {
            return token != null && token.Type == JTokenType.Boolean && token.Value<bool>();
        }

        private static bool TryLong(JToken token, out long value)
        {
            value = 0;
            if (token == null || token.Type != JTokenType.Integer) return false;
            try { value = token.Value<long>(); return true; }
            catch (OverflowException) { return false; }
        }

        private static long Long(JToken token)
        {
            long value;
            return TryLong(token, out value) ? value : 0;
        }

        private Image BackgroundFor(string tab)
        {
            Image image;
            if (_backgrounds.TryGetValue(tab, out image)) return image;
            try
            {
                string path = _art.Background(tab);
                if (path == null) return null;
                using (Image source = Image.FromFile(path)) image = new Bitmap(source);
                _backgrounds[tab] = image;
                return image;
            }
            catch { return null; }
        }

        private void LoadBackground(string tab)
        {
            Image image = BackgroundFor(tab);
            if (image != null) Invalidate();
        }

        private Image ArtImage(string path, bool flipX)
        {
            if (string.IsNullOrEmpty(path)) return null;
            string key = flipX ? path + "#flipX" : path;
            Image image;
            if (_artImages.TryGetValue(key, out image)) return image;
            try
            {
                using (Image source = Image.FromFile(path)) image = new Bitmap(source);
                if (flipX) image.RotateFlip(RotateFlipType.RotateNoneFlipX);
                _artImages[key] = image;
                return image;
            }
            catch { return null; }
        }

        private RectangleF ArtRect(string action, Rectangle fallback, bool asset)
        {
            RectangleF rect = asset ? _art.AssetRect(_activeTab, action) : _art.HitRect(_activeTab, action);
            if (rect.IsEmpty) rect = new RectangleF(fallback.X, fallback.Y, fallback.Width, fallback.Height);
            if (_activeTab == "units") rect.X += ModifierNativeLayout.UnitActionOffsetX(action);
            return rect;
        }

        private bool ArtHit(Rectangle fallback, string action, Point logical)
        {
            // 命中区与绘制使用同一 assetRect：所见即所点。layout 缺失时才回退到内置矩形。
            return ArtRect(action, fallback, true).Contains(logical);
        }

        private RectangleF UnitRow(int index)
        {
            RectangleF row = _art.UnitRow(index);
            return row.IsEmpty ? (RectangleF)ModifierNativeLayout.UnitRow(index) : row;
        }

        private int UnitIndexAt(Point logical)
        {
            for (int i = 0; i < ModifierNativeLayout.UnitRowsPerPage; i++)
                if (UnitRow(i).Contains(logical)) return i;
            return -1;
        }

        private bool DrawItemIcon(Graphics graphics, ItemEntry item, Rectangle destination)
        {
            var description = _iconCatalog.DescribeForPlayback(item.Icon, true);
            int content = description == null ? -1 : description.Sample(
                Environment.TickCount64 * TimeSpan.TicksPerMillisecond, true);
            return description != null
                && _iconCatalog.TryDrawPlayback(graphics, destination, description, content, 1f);
        }

        internal static int ComputeAnimationDelta(long lastTickMs, long nowMs, int fallbackMs)
        {
            if (lastTickMs <= 0) return Math.Max(1, Math.Min(fallbackMs, AnimationMaxDeltaMs));
            long raw = nowMs - lastTickMs;
            if (raw <= 0) return 1;
            return raw >= AnimationMaxDeltaMs ? AnimationMaxDeltaMs : (int)raw;
        }

        private void RequestRepaint()
        {
            if (_repaintBatchDepth > 0)
            {
                _repaintPending = true;
                return;
            }
            _repaintPending = false;
            Invalidate();
        }

        private void BeginRepaintBatch()
        {
            _repaintBatchDepth++;
        }

        private void EndRepaintBatch()
        {
            if (_repaintBatchDepth <= 0) return;
            _repaintBatchDepth--;
            if (_repaintBatchDepth == 0 && _repaintPending)
            {
                _repaintPending = false;
                if (!_disposed) Invalidate();
            }
        }

        private void StopAnimationTimer()
        {
            _animationTimer.Stop();
            _lastAnimationTickMs = 0;
            _lastItemsIconPaintMs = 0;
        }

        private void UpdateAnimationTimer()
        {
            bool wantsTooltipTick = _tooltip.WantsAnimationTick;
            bool run = Active && (_activeTab == "items" || wantsTooltipTick);
            if (run)
            {
                int targetInterval = wantsTooltipTick ? TooltipAnimationIntervalMs : ItemsIdleAnimationIntervalMs;
                if (_animationTimer.Interval != targetInterval) _animationTimer.Interval = targetInterval;
                if (!_animationTimer.Enabled)
                {
                    _lastAnimationTickMs = Environment.TickCount64;
                    _animationTimer.Start();
                }
            }
            else if (_animationTimer.Enabled)
            {
                StopAnimationTimer();
            }
        }

        private void OnAnimationTick(object sender, EventArgs e)
        {
            if (!Active) { StopAnimationTimer(); return; }
            long now = Environment.TickCount64;
            int delta = ComputeAnimationDelta(_lastAnimationTickMs, now, _animationTimer.Interval);
            _lastAnimationTickMs = now;
            BeginRepaintBatch();
            try
            {
                if (_tooltip.WantsAnimationTick) _tooltip.Tick(delta);
                if (_activeTab == "items" && (_lastItemsIconPaintMs == 0 || now - _lastItemsIconPaintMs >= ItemsIdleAnimationIntervalMs))
                {
                    _lastItemsIconPaintMs = now;
                    RequestRepaint();
                }
                UpdateAnimationTimer();
            }
            finally { EndRepaintBatch(); }
        }

        private static Image DecodeUnitFrame(string encoded, int width, int height)
        {
            if (string.IsNullOrEmpty(encoded) || width < 1 || height < 1) return null;
            try
            {
                byte[] source = Convert.FromBase64String(encoded);
                if (source.Length != width * height * 4) return null;
                var bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb);
                BitmapData data = bitmap.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                try
                {
                    byte[] target = new byte[source.Length];
                    for (int i = 0; i < source.Length; i += 4)
                    {
                        target[i] = source[i + 2];
                        target[i + 1] = source[i + 1];
                        target[i + 2] = source[i];
                        target[i + 3] = source[i + 3];
                    }
                    Marshal.Copy(target, 0, data.Scan0, target.Length);
                }
                finally { bitmap.UnlockBits(data); }
                return bitmap;
            }
            catch { return null; }
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            e.Graphics.Clear(Color.Transparent);
        }

        protected override void OnInvalidated(InvalidateEventArgs e)
        {
            base.OnInvalidated(e);
            if (!Active || _disposed || ClientSize.Width < 1 || ClientSize.Height < 1) return;
            using (Bitmap bitmap = RenderFrame())
                CommitBitmap(bitmap, Left, Top, 255);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            PaintSurface(e.Graphics);
        }

        internal Bitmap RenderFrame()
        {
            var bitmap = new Bitmap(Math.Max(1, ClientSize.Width), Math.Max(1, ClientSize.Height),
                PixelFormat.Format32bppPArgb);
            try
            {
                using (Graphics graphics = Graphics.FromImage(bitmap)) PaintSurface(graphics);
                return bitmap;
            }
            catch
            {
                bitmap.Dispose();
                throw;
            }
        }

        private void PaintSurface(Graphics graphics)
        {
            graphics.Clear(Color.Transparent);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            Size client = ClientSize;
            float scale = ModifierNativeLayout.ScaleFor(client);
            PointF offset = ModifierNativeLayout.OffsetFor(client, scale);
            Image background = BackgroundFor(_activeTab) ?? BackgroundFor("economy");
            if (background != null)
                graphics.DrawImage(background, new RectangleF(offset.X, offset.Y, ModifierNativeLayout.Width * scale, ModifierNativeLayout.Height * scale));
            GraphicsState state = graphics.Save();
            graphics.TranslateTransform(offset.X, offset.Y);
            graphics.ScaleTransform(scale, scale);
            DrawButton(graphics, ModifierNativeLayout.Close, "close");
            DrawButton(graphics, ModifierNativeLayout.Drag, "drag");
            DrawTab(graphics, ModifierNativeLayout.EconomyTab, "economy");
            DrawTab(graphics, ModifierNativeLayout.ItemsTab, "items");
            DrawTab(graphics, ModifierNativeLayout.LevelTab, "level");
            DrawTab(graphics, ModifierNativeLayout.UnitsTab, "units");
            if (_activeTab == "economy")
            {
                DrawButton(graphics, ModifierNativeLayout.Money, "money");
                DrawButton(graphics, ModifierNativeLayout.KCoin, "kcoin");
                DrawButton(graphics, ModifierNativeLayout.TestSpace, "test_space");
            }
            else if (_activeTab == "items")
            {
                DrawItems(graphics);
            }
            else if (_activeTab == "level")
            {
                DrawButton(graphics, ModifierNativeLayout.KillAll, "kill_all");
                DrawButton(graphics, ModifierNativeLayout.FinishWave, "finish_wave");
                DrawButton(graphics, ModifierNativeLayout.FinishMap, "finish_map");
                DrawButton(graphics, ModifierNativeLayout.FinishStage, "finish_stage");
                DrawButton(graphics, ModifierNativeLayout.GrantTask, "grant_task");
                DrawButton(graphics, ModifierNativeLayout.UnlockStages, "unlock_stages");
            }
            else if (_activeTab == "units")
            {
                DrawUnits(graphics);
            }
            DrawStatus(graphics);
            graphics.Restore(state);
            DrawInputFramesBackdrop(graphics, client);
            Point origin = IsHandleCreated ? PointToScreen(Point.Empty) : Point.Empty;
            _tooltip.Paint(graphics, DeviceDpi / 96f, origin);
        }

        private void DrawInputFramesBackdrop(Graphics graphics, Size client)
        {
            if (_itemQuery == null || client.Width < 1 || client.Height < 1) return;
            SmoothingMode previous = graphics.SmoothingMode;
            graphics.SmoothingMode = SmoothingMode.None;
            try
            {
                using (var pen = new Pen(ModifierInputOverlay.InputBorderColor, 1f))
                {
                    if (_activeTab == "items")
                    {
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.ItemQuery, client, _itemQuery);
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.ItemQuantity, client, _itemQuantity);
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.ItemPage, client, _itemPageInput);
                    }
                    else if (_activeTab == "level")
                    {
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.TaskId, client, _taskId);
                    }
                    else if (_activeTab == "units")
                    {
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.UnitLevel, client, _unitLevel);
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.UnitCount, client, _unitCount);
                        DrawInputBackdrop(graphics, pen, ModifierNativeLayout.UnitPage, client, _unitPageInput);
                    }
                }
            }
            finally
            {
                graphics.SmoothingMode = previous;
            }
        }

        private void DrawInputBackdrop(Graphics graphics, Pen borderPen, Rectangle logicalRect, Size client, ModifierTextBox input)
        {
            Rectangle frame = ModifierNativeLayout.ToClient(logicalRect, client);
            if (frame.Width < 2 || frame.Height < 2) return;
            graphics.FillRectangle(Brushes.Black, frame);
            graphics.DrawRectangle(borderPen, frame.X, frame.Y, frame.Width - 1, frame.Height - 1);
            if (input == _itemQuery && _itemQuery.IsShowingHint)
            {
                int leftInset = _itemQuery.HorizontalMargin + 1;
                var textRect = new RectangleF(
                    frame.X + leftInset,
                    frame.Y + 1,
                    Math.Max(1f, frame.Width - leftInset - _itemQuery.HorizontalMargin - 1),
                    Math.Max(1f, frame.Height - 2));
                using (var hintFormat = new StringFormat(StringFormatFlags.NoWrap)
                {
                    Alignment = StringAlignment.Near,
                    LineAlignment = StringAlignment.Center,
                    Trimming = StringTrimming.EllipsisCharacter
                })
                {
                    DrawText(graphics, SearchPlaceholder, textRect, EnsureInputFont(client), _itemQuery.HintColor, hintFormat);
                }
            }
        }

        private void DrawTab(Graphics graphics, Rectangle rect, string tab)
        {
            DrawButton(graphics, rect, "tab:" + tab);
        }

        private void DrawButton(Graphics graphics, Rectangle rect, string action)
        {
            bool hover = _hoverAction == ActionId(action);
            bool pressed = hover && string.Equals(_pressedAction, action, StringComparison.Ordinal);
            RectangleF asset = ArtRect(action, rect, true);
            Image image = ArtImage(_art.ButtonImage(_activeTab, action, hover, pressed),
                _art.ButtonFlipX(_activeTab, action));
            if (image != null) graphics.DrawImage(image, asset);
            if (hover) DrawOutline(graphics, ArtRect(action, rect, false), Color.FromArgb(100, Gold));
        }

        private void DrawOutline(Graphics graphics, RectangleF rect, Color color)
        {
            using (var pen = new Pen(color, 1f))
                graphics.DrawRectangle(pen, rect.X + 1, rect.Y + 1, rect.Width - 2, rect.Height - 2);
        }

        private void DrawButtonWithText(Graphics graphics, Rectangle rect, string action, string text)
        {
            DrawButton(graphics, rect, action);
            DrawText(graphics, text, ArtRect(action, rect, true), _smallFont, Color.White, _center);
        }

        private void DrawItemGrid(Graphics graphics)
        {
            Rectangle grid = ModifierNativeLayout.ItemGrid;
            using (var pen = new Pen(Color.FromArgb(140, 59, 59, 57), 1f))
            {
                for (int column = 0; column <= ModifierNativeLayout.ItemColumns; column++)
                {
                    int x = grid.Left + column * ModifierNativeLayout.ItemCellSize;
                    graphics.DrawLine(pen, x, grid.Top, x, grid.Bottom);
                }
                for (int row = 0; row <= ModifierNativeLayout.ItemRows; row++)
                {
                    int y = grid.Top + row * ModifierNativeLayout.ItemCellSize;
                    graphics.DrawLine(pen, grid.Left, y, grid.Right, y);
                }
            }
        }

        private void DrawItems(Graphics graphics)
        {
            DrawButton(graphics, ModifierNativeLayout.ItemFirst, "item_first");
            DrawButton(graphics, ModifierNativeLayout.ItemPrevious, "item_prev");
            DrawButton(graphics, ModifierNativeLayout.ItemNext, "item_next");
            DrawButton(graphics, ModifierNativeLayout.ItemLast, "item_last");
            DrawButton(graphics, ModifierNativeLayout.ItemMinus, "item_minus");
            DrawButton(graphics, ModifierNativeLayout.ItemPlus, "item_plus");
            DrawButton(graphics, ModifierNativeLayout.ItemProduce, "item_produce");
            DrawButton(graphics, ModifierNativeLayout.ItemSearch, "item_search");
            DrawItemGrid(graphics);
            if (_items == null)
            {
                DrawText(graphics, _itemLoading ? "读取中…" : "物品目录未加载。", ModifierNativeLayout.ItemGrid, _smallFont, Gold, _ellipsis);
                return;
            }
            if (_items.Count == 0)
            {
                DrawText(graphics, "没有匹配物品。", ModifierNativeLayout.ItemGrid, _smallFont, Gold, _ellipsis);
            }
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            for (int i = 0; i < _items.Count && i < ModifierNativeLayout.ItemColumns * ModifierNativeLayout.ItemRows; i++)
            {
                Rectangle cell = ModifierNativeLayout.ItemCell(i);
                ItemEntry item = _items[i];
                if (_selectedItem == i)
                {
                    using (var brush = new SolidBrush(Color.FromArgb(32, Gold)))
                        graphics.FillRectangle(brush, cell);
                    using (var pen = new Pen(Gold, 1f))
                        graphics.DrawRectangle(pen, cell.X, cell.Y, cell.Width - 1, cell.Height - 1);
                }
                if (!DrawItemIcon(graphics, item, new Rectangle(cell.X + 2, cell.Y + 2, 24, 24)))
                    DrawText(graphics, "?", new Rectangle(cell.X, cell.Y + 6, cell.Width, 18), _smallFont, Gold, _ellipsis);
            }
            DrawText(graphics, "共" + _itemTotal, ModifierNativeLayout.ItemPageLabel, _smallFont, Gold, _ellipsis);
            DrawText(graphics, "/" + ModifierNativeLayout.PageCount(_itemTotal, _itemPageSize), ModifierNativeLayout.ItemPageTotal, _smallFont, Gold, _ellipsis);
        }

        private void DrawUnits(Graphics graphics)
        {
            DrawButton(graphics, ModifierNativeLayout.UnitFirst, "unit_first");
            DrawButton(graphics, ModifierNativeLayout.UnitPrevious, "unit_prev");
            DrawButton(graphics, ModifierNativeLayout.UnitNext, "unit_next");
            DrawButton(graphics, ModifierNativeLayout.UnitLast, "unit_last");
            DrawButton(graphics, ModifierNativeLayout.UnitLevelMinus, "level_minus");
            DrawButton(graphics, ModifierNativeLayout.UnitLevelPlus, "level_plus");
            DrawButton(graphics, ModifierNativeLayout.UnitCountMinus, "count_minus");
            DrawButton(graphics, ModifierNativeLayout.UnitCountPlus, "count_plus");
            DrawButtonWithText(graphics, ModifierNativeLayout.UnitSpawn, "unit_spawn", "加载兵种");
            DrawButtonWithText(graphics, ModifierNativeLayout.UnitMerc, "unit_merc", "添加佣兵");
            DrawButtonWithText(graphics, ModifierNativeLayout.UnitJump, "unit_jump", "跳到指定页");
            if (_unitFrame != null && !string.Equals(_unitFrameSprite, null, StringComparison.Ordinal))
            {
                RectangleF frame = _art.UnitFrameMask;
                if (frame.IsEmpty) frame = ModifierNativeLayout.UnitFrame;
                float ratio = Math.Min(frame.Width / _unitFrame.Width, frame.Height / _unitFrame.Height);
                float width = Math.Max(1f, _unitFrame.Width * ratio);
                float height = Math.Max(1f, _unitFrame.Height * ratio);
                GraphicsState previewState = graphics.Save();
                graphics.SetClip(frame, CombineMode.Intersect);
                graphics.DrawImage(_unitFrame, frame.X + (frame.Width - width) / 2,
                    frame.Y + (frame.Height - height) / 2, width, height);
                graphics.Restore(previewState);
            }
            if (_units == null)
            {
                DrawText(graphics, _unitLoading ? "读取中…" : "兵种目录未加载。", ModifierNativeLayout.UnitGrid, _smallFont, Gold, _ellipsis);
                return;
            }
            for (int i = 0; i < _units.Count && i < ModifierNativeLayout.UnitRowsPerPage; i++)
            {
                UnitEntry unit = _units[i];
                RectangleF row = UnitRow(i);
                if (_selectedUnit == i)
                    using (var brush = new SolidBrush(Color.FromArgb(32, Gold)))
                        graphics.FillRectangle(brush, row);
                Color nameColor = unit.Hostile ? HostileText : UnitText;
                GraphicsState rowState = graphics.Save();
                graphics.SetClip(row, CombineMode.Intersect);
                DrawText(graphics, unit.Name.Length > 0 ? unit.Name : unit.SpriteName,
                    new RectangleF(row.X + 6, row.Y + 2, row.Width - 12, row.Height - 4), _smallFont, nameColor, _ellipsis);
                graphics.Restore(rowState);
            }
            DrawText(graphics, "共" + _unitTotal + "项", ModifierNativeLayout.UnitPageLabel, _smallFont, Gold, _clip);
            DrawText(graphics, "/" + ModifierNativeLayout.PageCount(_unitTotal, _unitPageSize), ModifierNativeLayout.UnitPageTotal, _smallFont, Gold, _clip);
            DrawHostile(graphics);
        }

        private void DrawHostile(Graphics graphics)
        {
            Rectangle rect = ModifierNativeLayout.UnitHostile;
            bool checkedValue = _selectedUnit >= 0 && _units != null && _selectedUnit < _units.Count && _units[_selectedUnit].Hostile;
            using (var pen = new Pen(SoftGold, 1f)) graphics.DrawRectangle(pen, rect);
            if (checkedValue)
                using (var brush = new SolidBrush(Gold))
                    graphics.FillRectangle(brush, rect.X + 3, rect.Y + 3, rect.Width - 6, rect.Height - 6);
        }

        private static JObject BasicItemDocument(ItemEntry item)
        {
            string name = item.DisplayName.Length > 0 ? item.DisplayName : item.Name;
            string meta = "#" + item.Id + " · " + (item.Type.Length > 0 ? item.Type : "—")
                + " · " + (item.Use.Length > 0 ? item.Use : "—");
            return new JObject
            {
                ["version"] = 1,
                ["title"] = name,
                ["profile"] = "dense",
                ["layoutType"] = "narrow",
                ["icon"] = new JObject { ["kind"] = "item", ["name"] = item.Icon },
                ["sections"] = new JArray
                {
                    new JObject
                    {
                        ["role"] = "description",
                        ["runs"] = new JArray { new JObject { ["text"] = meta, ["color"] = "#D8C38A" } }
                    }
                }
            };
        }

        private void ShowItemTooltip(ItemEntry item)
        {
            if (item == null || !Active) return;
            _tooltipItem = item.Name;
            JObject document;
            if (!_tooltipDocuments.TryGetValue(item.Name, out document)) document = BasicItemDocument(item);
            ShowTooltipDocument(item, (JObject)document.DeepClone());
            if (!_tooltipDocuments.ContainsKey(item.Name) && _tooltipRequests.Add(item.Name))
            {
                SendRequest("itemTooltip", new JObject
                {
                    ["v"] = 1, ["token"] = _token, ["itemName"] = item.Name
                }, response => ApplyItemTooltip(item, response));
            }
        }

        private void ShowTooltipDocument(ItemEntry item, JObject document)
        {
            var payload = new JObject
            {
                ["version"] = 1,
                ["requestId"] = "modifier.item." + item.Name,
                ["sceneId"] = _instance,
                ["owner"] = "modifier",
                ["revision"] = _revision,
                ["document"] = document
            };
            BeginRepaintBatch();
            try
            {
                if (!_tooltip.Show(payload)) return;
                QueueTooltipPointer();
                UpdateAnimationTimer();
                RequestRepaint();
            }
            finally { EndRepaintBatch(); }
        }

        private void HideItemTooltip()
        {
            string requestId = _tooltip.CurrentRequestId;
            if (!string.IsNullOrEmpty(requestId)) _tooltip.Hide(requestId);
            _tooltipItem = null;
            UpdateAnimationTimer();
        }

        private void ApplyItemTooltip(ItemEntry item, JObject response)
        {
            _tooltipRequests.Remove(item.Name);
            if (!Active || !Bool(response["success"])) return;
            JObject document = response["document"] as JObject;
            if (document == null) return;
            _tooltipDocuments[item.Name] = (JObject)document.DeepClone();
            if (string.Equals(_tooltipItem, item.Name, StringComparison.Ordinal))
                ShowTooltipDocument(item, (JObject)document.DeepClone());
        }

        private void QueueTooltipPointer()
        {
            float scale = ModifierNativeLayout.ScaleFor(ClientSize);
            PointF offset = ModifierNativeLayout.OffsetFor(ClientSize, scale);
            var client = new Point((int)Math.Round(offset.X + _tooltipPoint.X * scale),
                (int)Math.Round(offset.Y + _tooltipPoint.Y * scale));
            Point screen = IsHandleCreated ? PointToScreen(client) : client;
            _tooltip.QueuePointerMove(screen.X, screen.Y);
        }

        internal static string PageJumpHintForTab(string tab)
        {
            return tab == "units" || tab == "items" ? PageJumpHint : null;
        }

        private void DrawStatus(Graphics graphics)
        {
            if (_unresolvedToken != null)
            {
                DrawButton(graphics, ModifierNativeLayout.Reconcile, "reconcile");
                DrawText(graphics, "核对", ModifierNativeLayout.Reconcile, _tinyFont, ErrorText, _ellipsis);
            }
            string hint = PageJumpHintForTab(_activeTab);
            if (string.IsNullOrEmpty(_status) && string.IsNullOrEmpty(hint)) return;
            if (string.IsNullOrEmpty(hint))
            {
                Color color = StatusColor(_statusTone);
                DrawText(graphics, _status, new Rectangle(180, 403, 510, 20), _statusFont, color, _ellipsis);
                return;
            }
            if (!string.IsNullOrEmpty(_status))
            {
                float measuredWidth = Math.Min(260f, graphics.MeasureString(_status, _statusFont, 260, _ellipsis).Width);
                Color color = StatusColor(_statusTone);
                DrawText(graphics, _status, new RectangleF(180f, 403f, measuredWidth + 4f, 20f), _statusFont, color, _ellipsis);
                float hintX = Math.Max(296f, 180f + measuredWidth + 14f);
                DrawText(graphics, hint, new RectangleF(hintX, 403f, Math.Max(120f, 652f - hintX), 20f), _statusFont, SoftGold, _ellipsis);
                return;
            }
            DrawText(graphics, hint, new RectangleF(180f, 403f, 472f, 20f), _statusFont, SoftGold, _ellipsis);
        }

        private static Color StatusColor(string tone)
        {
            switch (tone)
            {
                case "ok": return OkText;
                case "error": return ErrorText;
                case "warn":
                case "pending": return PendingText;
                default: return Color.FromArgb(229, 166, 77);
            }
        }

        private void DrawText(Graphics graphics, string text, RectangleF rect, Font font, Color color, StringFormat format)
        {
            if (string.IsNullOrEmpty(text)) return;
            using (var brush = new SolidBrush(color))
                graphics.DrawString(text, font, brush, rect, format ?? _clip);
        }

        private int ActionId(string action)
        {
            int hash = 17;
            for (int i = 0; i < action.Length; i++) hash = hash * 31 + action[i];
            return hash;
        }

        private string HitAction(Point logical)
        {
            if (ArtHit(ModifierNativeLayout.EconomyTab, "tab:economy", logical)) return "tab:economy";
            if (ArtHit(ModifierNativeLayout.ItemsTab, "tab:items", logical)) return "tab:items";
            if (ArtHit(ModifierNativeLayout.LevelTab, "tab:level", logical)) return "tab:level";
            if (ArtHit(ModifierNativeLayout.UnitsTab, "tab:units", logical)) return "tab:units";
            if (ArtHit(ModifierNativeLayout.Close, "close", logical)) return "close";
            if (ArtHit(ModifierNativeLayout.Drag, "drag", logical)) return "drag";
            if (_unresolvedToken != null && ArtHit(ModifierNativeLayout.Reconcile, "reconcile", logical)) return "reconcile";
            if (_activeTab == "economy")
            {
                if (ArtHit(ModifierNativeLayout.Money, "money", logical)) return "money";
                if (ArtHit(ModifierNativeLayout.KCoin, "kcoin", logical)) return "kcoin";
                if (ArtHit(ModifierNativeLayout.TestSpace, "test_space", logical)) return "test_space";
            }
            else if (_activeTab == "items")
            {
                if (ArtHit(ModifierNativeLayout.ItemPageLabel, "item_page_label", logical)
                    || ArtHit(ModifierNativeLayout.ItemPageTotal, "item_page_total", logical)) return "item_page_focus";
                if (ArtHit(ModifierNativeLayout.ItemFirst, "item_first", logical)) return "item_first";
                if (ArtHit(ModifierNativeLayout.ItemPrevious, "item_prev", logical)) return "item_prev";
                if (ArtHit(ModifierNativeLayout.ItemNext, "item_next", logical)) return "item_next";
                if (ArtHit(ModifierNativeLayout.ItemLast, "item_last", logical)) return "item_last";
                if (ArtHit(ModifierNativeLayout.ItemMinus, "item_minus", logical)) return "item_minus";
                if (ArtHit(ModifierNativeLayout.ItemPlus, "item_plus", logical)) return "item_plus";
                if (ArtHit(ModifierNativeLayout.ItemProduce, "item_produce", logical)) return "item_produce";
                if (ArtHit(ModifierNativeLayout.ItemSearch, "item_search", logical)) return "item_search";
                int index = ModifierNativeLayout.ItemIndexAt(logical);
                if (index >= 0) return "item:" + index;
            }
            else if (_activeTab == "level")
            {
                if (ArtHit(ModifierNativeLayout.KillAll, "kill_all", logical)) return "kill_all";
                if (ArtHit(ModifierNativeLayout.FinishWave, "finish_wave", logical)) return "finish_wave";
                if (ArtHit(ModifierNativeLayout.FinishMap, "finish_map", logical)) return "finish_map";
                if (ArtHit(ModifierNativeLayout.FinishStage, "finish_stage", logical)) return "finish_stage";
                if (ArtHit(ModifierNativeLayout.GrantTask, "grant_task", logical)) return "grant_task";
                if (ArtHit(ModifierNativeLayout.UnlockStages, "unlock_stages", logical)) return "unlock_stages";
            }
            else if (_activeTab == "units")
            {
                if (ArtHit(ModifierNativeLayout.UnitPageLabel, "unit_page_label", logical)
                    || ArtHit(ModifierNativeLayout.UnitPageTotal, "unit_page_total", logical)) return "unit_page_focus";
                if (ArtHit(ModifierNativeLayout.UnitFirst, "unit_first", logical)) return "unit_first";
                if (ArtHit(ModifierNativeLayout.UnitPrevious, "unit_prev", logical)) return "unit_prev";
                if (ArtHit(ModifierNativeLayout.UnitNext, "unit_next", logical)) return "unit_next";
                if (ArtHit(ModifierNativeLayout.UnitLast, "unit_last", logical)) return "unit_last";
                if (ArtHit(ModifierNativeLayout.UnitLevelMinus, "level_minus", logical)) return "level_minus";
                if (ArtHit(ModifierNativeLayout.UnitLevelPlus, "level_plus", logical)) return "level_plus";
                if (ArtHit(ModifierNativeLayout.UnitCountMinus, "count_minus", logical)) return "count_minus";
                if (ArtHit(ModifierNativeLayout.UnitCountPlus, "count_plus", logical)) return "count_plus";
                if (ArtHit(ModifierNativeLayout.UnitHostile, "hostile", logical)) return "hostile";
                if (ArtHit(ModifierNativeLayout.UnitSpawn, "unit_spawn", logical)) return "unit_spawn";
                if (ArtHit(ModifierNativeLayout.UnitMerc, "unit_merc", logical)) return "unit_merc";
                if (ArtHit(ModifierNativeLayout.UnitJump, "unit_jump", logical)) return "unit_jump";
                int index = UnitIndexAt(logical);
                if (index >= 0) return "unit:" + index;
            }
            return null;
        }

        internal JObject SnapshotForAgent()
        {
            if (!Active)
                return new JObject { ["success"] = false, ["error"] = "modifier_not_open", ["surfaceKind"] = "modifier_native" };

            var elements = new JArray();
            Action<string, string, string, string, bool, bool, JObject> add = (reference, tag, id, text, disabled, selected, data) =>
            {
                var element = new JObject
                {
                    ["ref"] = reference,
                    ["tag"] = tag,
                    ["id"] = id,
                    ["text"] = text ?? "",
                    ["disabled"] = disabled,
                    ["selected"] = selected
                };
                if (data != null) element["data"] = data;
                elements.Add(element);
            };
            foreach (string tab in new[] { "economy", "items", "level", "units" })
                add("tab:" + tab, "button", "mw-tab-" + tab, tab, false, _activeTab == tab,
                    new JObject { ["tab"] = tab });

            if (_units != null)
            {
                for (int i = 0; i < _units.Count; i++)
                {
                    UnitEntry unit = _units[i];
                    add("unit:" + i, "button", "mw-unit-" + unit.Id,
                        (unit.Name ?? unit.SpriteName ?? "") + " · " + unit.Level + " · " + (unit.Hostile ? "敌" : "友"),
                        _unitLoading, _selectedUnit == i, new JObject
                        {
                            ["unit-id"] = unit.Id,
                            ["name"] = unit.Name ?? "",
                            ["sprite-name"] = unit.SpriteName ?? "",
                            ["level"] = unit.Level,
                            ["hostile"] = unit.Hostile
                        });
                }
            }
            add("unit-level", "input", "mw-unit-level", "", false, false, null);
            elements[elements.Count - 1]["value"] = _unitLevel.Text ?? "";
            add("unit-count", "input", "mw-unit-count", "", false, false, null);
            elements[elements.Count - 1]["value"] = _unitCount.Text ?? "";
            add("hostile", "input", "mw-unit-hostile", "", false, CurrentHostile(), null);
            bool writeDisabled = !CanWrite() || _selectedUnit < 0 || _selectedUnit >= (_units?.Count ?? 0);
            add("unit_spawn", "button", "mw-unit-spawn", "加载兵种", writeDisabled, false, null);
            add("unit_merc", "button", "mw-unit-merc", "添加佣兵", writeDisabled, false, null);

            UnitEntry selected = _selectedUnit >= 0 && _units != null && _selectedUnit < _units.Count ? _units[_selectedUnit] : null;
            return new JObject
            {
                ["success"] = true,
                ["surfaceKind"] = "modifier_native",
                ["activePanel"] = "modifier",
                ["panelInstanceId"] = _instance,
                ["activeTab"] = _activeTab,
                ["status"] = _status ?? "",
                ["statusTone"] = _statusTone ?? "",
                ["writeBusy"] = _writeBusy,
                ["unitLoading"] = _unitLoading,
                ["unresolved"] = _unresolvedToken != null,
                ["unitPage"] = _unitPage,
                ["unitTotal"] = _unitTotal,
                ["unitLevel"] = _unitLevel.Text ?? "",
                ["unitCount"] = _unitCount.Text ?? "",
                ["hostile"] = CurrentHostile(),
                ["selectedUnit"] = selected == null ? null : new JObject
                {
                    ["id"] = selected.Id,
                    ["name"] = selected.Name ?? "",
                    ["spriteName"] = selected.SpriteName ?? "",
                    ["level"] = selected.Level,
                    ["hostile"] = selected.Hostile
                },
                ["elementCount"] = elements.Count,
                ["elements"] = elements
            };
        }

        internal JObject ActForAgent(JObject options)
        {
            if (!Active)
                return new JObject { ["success"] = false, ["error"] = "modifier_not_open", ["surfaceKind"] = "modifier_native" };
            string action = options?.Value<string>("action") ?? "click";
            string reference = options?.Value<string>("ref") ?? options?.Value<string>("selector") ?? "";
            string nativeAction = reference;
            switch (reference)
            {
                case "[data-tab=\"units\"]":
                case ".mw-tab[data-tab=\"units\"]": nativeAction = "tab:units"; break;
                case "#mw-unit-spawn": nativeAction = "unit_spawn"; break;
                case "#mw-unit-merc": nativeAction = "unit_merc"; break;
                case "#mw-unit-hostile": nativeAction = "hostile"; break;
            }

            if (action == "fill")
            {
                ModifierTextBox editor = reference == "unit-level" || reference == "#mw-unit-level" ? _unitLevel
                    : reference == "unit-count" || reference == "#mw-unit-count" ? _unitCount : null;
                string value = options?.Value<string>("value");
                if (editor == null) return new JObject { ["success"] = false, ["error"] = "unsupported_native_input", ["ref"] = reference };
                if (value == null) return new JObject { ["success"] = false, ["error"] = "missing_value", ["ref"] = reference };
                editor.Text = value;
                return new JObject { ["success"] = true, ["surfaceKind"] = "modifier_native", ["action"] = action, ["ref"] = reference, ["value"] = value };
            }
            if (action != "click")
                return new JObject { ["success"] = false, ["error"] = "unsupported_native_action", ["action"] = action };

            if (nativeAction.StartsWith("unit:", StringComparison.Ordinal))
            {
                int index;
                if (!int.TryParse(nativeAction.Substring(5), out index) || _units == null || index < 0 || index >= _units.Count)
                    return new JObject { ["success"] = false, ["error"] = "target_not_found", ["ref"] = reference };
            }
            else if (nativeAction != "tab:economy" && nativeAction != "tab:items" && nativeAction != "tab:level"
                && nativeAction != "tab:units" && nativeAction != "unit_spawn" && nativeAction != "unit_merc" && nativeAction != "hostile")
            {
                return new JObject { ["success"] = false, ["error"] = "target_not_found", ["ref"] = reference };
            }
            ExecuteAction(nativeAction);
            return new JObject { ["success"] = true, ["surfaceKind"] = "modifier_native", ["action"] = action, ["ref"] = reference };
        }

        private void ExecuteAction(string action)
        {
            if (string.IsNullOrEmpty(action)) return;
            if (action.StartsWith("tab:", StringComparison.Ordinal)) { SetTab(action.Substring(4)); return; }
            if (action.StartsWith("item:", StringComparison.Ordinal)) { int index; if (int.TryParse(action.Substring(5), out index)) SelectItem(index); return; }
            if (action.StartsWith("unit:", StringComparison.Ordinal)) { int index; if (int.TryParse(action.Substring(5), out index)) SelectUnit(index); return; }
            switch (action)
            {
                case "close": RequestClose(userInitiated: true); break;
                case "reconcile": QueryUnresolved(); break;
                case "money": IssueWrite("grantMoney", null, false); break;
                case "kcoin": IssueWrite("grantKCoin", null, false); break;
                case "test_space": ArmThenWrite("test_space", "levelAction", new JObject { ["levelAction"] = "test_space" }, true); break;
                case "item_page_focus": FocusPageInput(_itemPageInput); break;
                case "unit_page_focus": FocusPageInput(_unitPageInput); break;
                case "item_first": ChangeItemPage(0, true, false); break;
                case "item_prev": ChangeItemPage(-1, false, false); break;
                case "item_next": ChangeItemPage(1, false, false); break;
                case "item_last": ChangeItemPage(0, false, true); break;
                case "item_minus": Nudge(_itemQuantity, -1, 1, 999999999); break;
                case "item_plus": Nudge(_itemQuantity, 1, 1, 999999999); break;
                case "item_produce": ProduceItem(); break;
                case "item_search": SearchItems(); break;
                case "kill_all": IssueWrite("levelAction", new JObject { ["levelAction"] = "kill_all" }, false); break;
                case "finish_wave": IssueWrite("levelAction", new JObject { ["levelAction"] = "finish_wave" }, false); break;
                case "finish_map": IssueWrite("levelAction", new JObject { ["levelAction"] = "finish_map" }, false); break;
                case "finish_stage": ArmThenWrite("finish_stage", "levelAction", new JObject { ["levelAction"] = "finish_stage" }, true); break;
                case "grant_task": GrantTask(); break;
                case "unlock_stages": IssueWrite("levelAction", new JObject { ["levelAction"] = "unlock_stages" }, false); break;
                case "unit_first": ChangeUnitPage(0, true, false); break;
                case "unit_prev": ChangeUnitPage(-1, false, false); break;
                case "unit_next": ChangeUnitPage(1, false, false); break;
                case "unit_last": ChangeUnitPage(0, false, true); break;
                case "level_minus": Nudge(_unitLevel, -1, 1, 9999); break;
                case "level_plus": Nudge(_unitLevel, 1, 1, 9999); break;
                case "count_minus": Nudge(_unitCount, -1, 1, 100); break;
                case "count_plus": Nudge(_unitCount, 1, 1, 100); break;
                case "hostile": ToggleHostile(); break;
                case "unit_spawn": SpawnUnit(); break;
                case "unit_merc": SpawnMerc(); break;
                case "unit_jump":
                    int page;
                    if (!int.TryParse((_unitPageInput.Text ?? "").Trim(), out page)) { SyncPageInputs(); break; }
                    JumpUnitPage(page);
                    break;
            }
        }

        private void ArmThenWrite(string action, string cmd, JObject extra, bool closeAfter)
        {
            if (string.Equals(_armedAction, action, StringComparison.Ordinal) && DateTime.UtcNow <= _armedUntil)
            {
                _armedAction = null;
                _armTimer.Stop();
                IssueWrite(cmd, extra, closeAfter);
                return;
            }
            _armedAction = action;
            _armedUntil = DateTime.UtcNow.AddSeconds(3);
            _armTimer.Stop();
            _armTimer.Start();
            SetStatus("再次点击确认。", "warn");
        }

        private void OnArmTimer(object sender, EventArgs e)
        {
            _armTimer.Stop();
            _armedAction = null;
            if (_statusTone == "warn") SetStatus("", "neutral");
        }

        private void ProduceItem()
        {
            if (_selectedItem < 0 || _items == null || _selectedItem >= _items.Count)
            {
                SetStatus("请先选择物品。", "warn");
                return;
            }
            int quantity;
            if (!int.TryParse(_itemQuantity.Text, out quantity) || quantity < 1 || quantity > 999999999)
            {
                SetStatus("数量需为 1–999999999。", "error");
                return;
            }
            IssueWrite("spawnItem", new JObject
            {
                ["itemName"] = _items[_selectedItem].Name,
                ["quantity"] = quantity
            }, false);
        }

        private void GrantTask()
        {
            int task;
            if (!int.TryParse(_taskId.Text, out task) || task < 1 || task > 999)
            {
                SetStatus("任务 id 必须是 1–999 的整数。", "error");
                return;
            }
            IssueWrite("grantTask", new JObject { ["taskId"] = task }, false);
        }

        private void SpawnUnit()
        {
            if (_selectedUnit < 0 || _units == null || _selectedUnit >= _units.Count)
            {
                SetStatus("请先选择兵种。", "warn");
                return;
            }
            int level;
            int count;
            if (!int.TryParse(_unitLevel.Text, out level) || level < 1 || level > 9999
                || !int.TryParse(_unitCount.Text, out count) || count < 1 || count > 100)
            {
                SetStatus("等级 1–9999，数量 1–100。", "error");
                return;
            }
            IssueWrite("spawnUnit", new JObject
            {
                ["unitId"] = _units[_selectedUnit].Id,
                ["count"] = count,
                ["level"] = level,
                ["hostile"] = CurrentHostile()
            }, false);
        }

        private void SpawnMerc()
        {
            if (_selectedUnit < 0 || _units == null || _selectedUnit >= _units.Count)
            {
                SetStatus("请先选择兵种。", "warn");
                return;
            }
            int level;
            if (!int.TryParse(_unitLevel.Text, out level) || level < 1 || level > 9999)
            {
                SetStatus("等级 1–9999。", "error");
                return;
            }
            IssueWrite("spawnMerc", new JObject
            {
                ["unitId"] = _units[_selectedUnit].Id,
                ["level"] = level,
                ["hostile"] = CurrentHostile()
            }, false);
        }

        private bool CurrentHostile()
        {
            return _selectedUnit >= 0 && _units != null && _selectedUnit < _units.Count && _units[_selectedUnit].Hostile;
        }

        private void ToggleHostile()
        {
            if (_selectedUnit < 0 || _units == null || _selectedUnit >= _units.Count) return;
            _units[_selectedUnit].Hostile = !_units[_selectedUnit].Hostile;
            Invalidate();
        }

        private static void Nudge(TextBox input, int delta, int min, int max)
        {
            int value;
            if (!int.TryParse(input.Text, out value)) value = min;
            value = Math.Max(min, Math.Min(max, value + delta));
            input.Text = value.ToString();
        }

        private string ExternalTabAt(Point logical)
        {
            if (ArtHit(ModifierNativeLayout.EconomyTab, "tab:economy", logical)) return "economy";
            if (ArtHit(ModifierNativeLayout.ItemsTab, "tab:items", logical)) return "items";
            if (ArtHit(ModifierNativeLayout.LevelTab, "tab:level", logical)) return "level";
            if (ArtHit(ModifierNativeLayout.UnitsTab, "tab:units", logical)) return "units";
            return null;
        }

        private void TrackExternalItem(int index, Point logical)
        {
            if (_items == null || index < 0 || index >= _items.Count) return;
            _tooltipPoint = logical;
            if (_hoverItem != index)
            {
                _hoverItem = index;
                ShowItemTooltip(_items[index]);
                Invalidate();
            }
            QueueTooltipPointer();
        }

        private void StartEditorInstances()
        {
            if (_textAuthority == null) return;
            foreach (var input in _editors) StartEditorInstance(input);
        }

        private void StartEditorInstance(ModifierTextBox input)
        {
            if (_textAuthority == null || !Active || !input.IsHandleCreated || input.InputInstanceGeneration != 0)
                return;
            input.InputInstanceGeneration = _textAuthority.NextInstanceGeneration(input.InputEndpointId);
            if (input.Focused) AcquireManagedText(input);
        }

        private void OnEditorGotFocus(object sender, EventArgs e)
        {
            if (_textAuthority == null) return;
            var input = (ModifierTextBox)sender;
            if (input.RecreatingHandle && input.InputInstanceGeneration == 0) return;
            if (input.InputInstanceGeneration == 0) StartEditorInstance(input);
            else AcquireManagedText(input);
        }

        private void AcquireManagedText(ModifierTextBox input)
        {
            var authority = _textAuthority;
            if (authority == null || !Active || !input.IsHandleCreated || !input.Focused || !_owner.IsHandleCreated) return;
            if (input.TextFocus != null
                && !ReferenceEquals(input.QueuedTextExit, input.TextFocus)
                && ReferenceEquals(input.TextFocus.Authority, authority)
                && input.TextFocus.SessionId == authority.CurrentSessionId
                && input.TextFocus.Lease.InstanceGeneration == input.InputInstanceGeneration
                && authority.CurrentTextLease == input.TextFocus.Lease)
                return;
            string session = authority.CurrentSessionId;
            var observed = new TextFocusObservation(session, _owner.Handle, input.Handle,
                TextInputClaim.NextFocusSerial(), LocalFocusConfirmed: true, ImeComposing: input.IsImeComposing);
            if (authority.AcquireText(input.InputEndpointId, input.InputInstanceGeneration, observed) is { } lease)
            {
                _editorExitReceipt = null;
                input.TextFocus = new TextInputClaim(authority, session, lease);
                input.RememberDraft();
            }
        }

        private void QueueManagedTextExit(ModifierTextBox input)
        {
            if (input.RecreatingHandle)
            {
                RetireEditorInput(input, "modifier_handle_recreating");
                return;
            }
            var captured = input.TextFocus;
            if (captured == null || ReferenceEquals(input.QueuedTextExit, captured)) return;
            input.QueuedTextExit = captured;
            var observed = new TextExitObservation(captured.SessionId, TextInputClaim.NextFocusSerial(),
                "modifier_focus_lost", EditorFocusCleared: true);
            void Release()
            {
                if (ReferenceEquals(input.QueuedTextExit, captured)) input.QueuedTextExit = null;
                if (ReferenceEquals(input.TextFocus, captured))
                {
                    // WinForms Leave can run before the HWND has actually lost focus.
                    if (input.Focused) return;
                    input.TextFocus = null;
                    if (input == _itemPageInput || input == _unitPageInput) SyncPageInputs();
                }
                // A synchronous HWND transfer normally acquires during GotFocus.
                // If Leave was nested in that transfer, qualify the new editor first.
                if (_textAuthority != null && FocusedEditor() is { } next) AcquireManagedText(next);
                if (ReleaseEditorClaim(captured, observed) && Active) RequestGameKeyboardForEditorExit();
            }
            try { BeginInvoke((Action)Release); }
            catch (InvalidOperationException) { Release(); }
        }

        private void RetireTextInputs(string reason)
        {
            if (_textAuthority == null) return;
            foreach (var input in _editors) RetireEditorInput(input, reason);
        }

        private void RetireEditorInput(ModifierTextBox input, string reason)
        {
            input.InputInstanceGeneration = 0;
            var captured = input.TextFocus;
            input.TextFocus = null;
            if (captured == null) return;
            var observed = new TextExitObservation(captured.SessionId, TextInputClaim.NextFocusSerial(),
                reason, EditorFocusCleared: true);
            ReleaseEditorClaim(captured, observed);
        }

        private ModifierTextBox FocusedEditor() => Array.Find(_editors, input => input.Focused);

        private bool ReleaseEditorClaim(TextInputClaim captured, in TextExitObservation observed)
        {
            var receipt = captured.Authority.ReleaseText(captured.Lease, observed);
            if (receipt.Status != TextExitStatus.Released || !ReferenceEquals(captured.Authority, _textAuthority))
                return false;
            _editorExitReceipt = receipt;
            return true;
        }

        private void RequestGameKeyboardForEditorExit()
        {
            var pending = _editorExitReceipt;
            _editorExitReceipt = null;
            if (_textAuthority is not { } authority || pending is not { } exact) return;
            if (Form.ActiveForm is DialogueInterjectConfigWindow config
                && config.DeferGameKeyboardFromEditor(authority, exact)) return;
            authority.RequestGameKeyboard(exact);
        }

        private void ExitManagedText(ModifierTextBox input, string reason, Keys trigger = Keys.None,
            bool cancelDraft = false)
        {
            var captured = input.TextFocus;
            input.TextFocus = null;
            if (_inputOverlay.ActiveControl == input) _inputOverlay.ActiveControl = null;
            if (input.Focused)
            {
                // Clear only this thread's editor focus. Passive Flash gets its keys
                // through the authority, so there is no HWND handoff on this path.
                SetFocus(IntPtr.Zero);
                if (input.Focused)
                {
                    input.TextFocus ??= captured;
                    return;
                }
            }
            if (cancelDraft) input.CancelDraft();
            if (input == _itemPageInput || input == _unitPageInput) SyncPageInputs();
            if (captured != null)
            {
                var observed = new TextExitObservation(captured.SessionId, TextInputClaim.NextFocusSerial(),
                    reason, EditorFocusCleared: true, TriggerVk: (int)trigger);
                ReleaseEditorClaim(captured, observed);
            }
            RequestGameKeyboardForEditorExit();
        }

        private void OnEditorKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode is not (Keys.Escape or Keys.Enter)) return;
            var input = (ModifierTextBox)sender;
            if (input.IsImeComposing) return;
            e.SuppressKeyPress = true;
            if (e.KeyCode == Keys.Escape) ExitManagedText(input, "modifier_escape", Keys.Escape, cancelDraft: true);
            else input.RememberDraft();
        }

        private bool CycleEditor(ModifierTextBox current, bool forward)
        {
            if (current.IsImeComposing) return false;
            int index = Array.IndexOf(_editors, current);
            int direction = forward ? 1 : _editors.Length - 1;
            for (int step = 1; step < _editors.Length; step++)
            {
                var next = _editors[(index + step * direction) % _editors.Length];
                if (next.Visible && next.CanFocus && next.Focus()) break;
            }
            // Even a tab with only one field keeps its keyboard on the editor.
            return true;
        }

        private void ReleaseTextInputFocus()
        {
            var input = FocusedEditor();
            if (input == null && _textAuthority?.CurrentTextLease is { } lease)
                input = Array.Find(_editors, editor => editor.TextFocus?.Lease == lease);
            input ??= _inputOverlay.ActiveControl as ModifierTextBox;
            if (input != null) ExitManagedText(input, "modifier_non_editor_click");
            else RequestGameKeyboardForEditorExit();
        }

        internal void CompleteCloseInput(int generation, bool requestGameKeyboard)
        {
            if (_disposed || Active || generation != _sessionGeneration) return;
            if (requestGameKeyboard) RequestGameKeyboardForEditorExit();
            else _editorExitReceipt = null;
        }

        public bool PreFilterMessage(ref Message message)
        {
            if (_disposed || !Active) return false;
            if (message.Msg == 0x0100
                && Control.FromHandle(message.HWnd) is ModifierTextBox editor && editor.Focused
                && editor.FindForm() == _inputOverlay)
            {
                var key = (Keys)(int)message.WParam.ToInt64();
                if (key == Keys.Tab && (ModifierKeys & (Keys.Control | Keys.Alt)) == Keys.None)
                    return CycleEditor(editor, (ModifierKeys & Keys.Shift) == Keys.None);
                if (key == Keys.Escape && !editor.IsImeComposing)
                {
                    ExitManagedText(editor, "modifier_escape", Keys.Escape, cancelDraft: true);
                    return true;
                }
            }

            bool move = message.Msg == 0x0200;
            bool down = message.Msg == 0x0201;
            if (_pointerAuthority != null && message.Msg == 0x020A)
                return FilterManagedExternalWheel(message);
            if (!move && !down && message.Msg != 0x0202) return false;
            if (!move && (_pointerAuthority != null || _textAuthority != null))
                return FilterManagedExternalClick(message, down);

            // Native edit fields (including their clickable borders) own their own clicks.
            if (down && Control.FromHandle(message.HWnd)?.FindForm() == _inputOverlay) return false;
            Point client;
            try { client = PointToClient(Cursor.Position); }
            catch { return false; }
            if (!ClientRectangle.Contains(client)) return false;
            if (down && OwnsFocus(message.HWnd)) ReleaseTextInputFocus();
            Point logical = ModifierNativeLayout.ToLogical(client, ClientSize);
            if (_activeTab == "items")
            {
                int index = ModifierNativeLayout.ItemIndexAt(logical);
                if (index >= 0 && _items != null && index < _items.Count)
                {
                    if (move)
                    {
                        TrackExternalItem(index, logical);
                        return false;
                    }
                    if (message.HWnd != Handle)
                    {
                        if (down) SelectItem(index);
                        return true;
                    }
                }
            }
            string tab = ExternalTabAt(logical);
            if (tab != null && message.HWnd != Handle)
            {
                if (down) SetTab(tab);
                return true;
            }
            return false;
        }

        private bool FilterManagedExternalClick(Message message, bool down)
        {
            if (!_shown || !_ownerVisible || message.HWnd == Handle || !_owner.IsHandleCreated
                || IsEditorReceiver(message.HWnd)
                || !WindowManager.IsSessionOwnedSource(message.HWnd, _owner.Handle))
                return false;

            long packed = message.LParam.ToInt64();
            var point = new POINT { x = (short)(packed & 0xFFFF), y = (short)((packed >> 16) & 0xFFFF) };
            if (!ClientToScreen(message.HWnd, ref point)) return false;
            Point client = PointToClient(new Point(point.x, point.y));
            if (!ClientRectangle.Contains(client)) return false;

            // Consume both edges of a Modifier click that reached an underlying owned HWND.
            using var trace = FocusTrace.Enabled
                ? FocusTrace.UseGesture(TracePointerMessage(message, client, "owned_filter")) : null;
            var args = new MouseEventArgs(MouseButtons.Left, 1, client.X, client.Y, 0);
            if (down)
            {
                if (IsTitleDragPoint(client))
                {
                    StartTitleDrag(client);
                    return true;
                }
                OnMouseDown(args);
            }
            else OnMouseUp(args);
            return true;
        }

        private bool IsEditorReceiver(IntPtr receiver)
            => _inputOverlay.IsHandleCreated
                && (receiver == _inputOverlay.Handle || GetAncestor(receiver, 2 /* GA_ROOT */) == _inputOverlay.Handle);

        private bool FilterManagedExternalWheel(Message message)
        {
            if (!_shown || !_ownerVisible || message.HWnd == Handle || !_owner.IsHandleCreated
                || IsEditorReceiver(message.HWnd)
                || !WindowManager.IsSessionOwnedSource(message.HWnd, _owner.Handle)) return false;
            long packed = message.LParam.ToInt64(); // Wheel coordinates are already in screen space.
            var screen = new Point((short)(packed & 0xFFFF), (short)((packed >> 16) & 0xFFFF));
            Point client = PointToClient(screen);
            if (!ClientRectangle.Contains(client)) return false;
            foreach (var input in _editors)
            {
                if (input.Visible && _inputOverlay.TryGetInputFrame(input, out var frame) && frame.Contains(client))
                    return false;
            }
            var args = new MouseEventArgs(MouseButtons.None, 0, client.X, client.Y,
                (short)((message.WParam.ToInt64() >> 16) & 0xFFFF));
            OnMouseWheel(args);
            return true;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!Active) return;
            Point logical = ModifierNativeLayout.ToLogical(e.Location, ClientSize);
            string hit = HitAction(logical);
            if (_pointerTicket is { } ticket)
            {
                if (!ClientRectangle.Contains(e.Location) || hit != _pressedAction)
                    CancelManagedPointer("modifier_drag_out");
                else if (PointerTarget(hit) != _pointerTarget)
                    CancelManagedPointer("modifier_target_changed");
                else if (!_pointerAuthority.ValidatePointerCommit(ticket, _pointerTarget))
                    CancelManagedPointer("modifier_pointer_boundary");
            }
            int action = hit == null ? 0 : ActionId(hit);
            bool changed = action != _hoverAction;
            _hoverAction = action;
            _tooltipPoint = logical;
            int item = _activeTab == "items" ? ModifierNativeLayout.ItemIndexAt(logical) : -1;
            int unit = _activeTab == "units" ? UnitIndexAt(logical) : -1;
            BeginRepaintBatch();
            try
            {
                if (item != _hoverItem)
                {
                    if (item >= 0 && _items != null && item < _items.Count) ShowItemTooltip(_items[item]);
                    else HideItemTooltip();
                }
                if (item != _hoverItem || unit != _hoverUnit) changed = true;
                _hoverItem = item;
                _hoverUnit = unit;
                if (_tooltip.Visible) QueueTooltipPointer();
                if (changed) RequestRepaint();
            }
            finally { EndRepaintBatch(); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            CancelManagedPointer("modifier_drag_out");
            if (_trackingLeave) return;
            _trackingLeave = true;
            try
            {
                BeginRepaintBatch();
                try
                {
                    _hoverAction = 0;
                    _hoverItem = -1;
                    _hoverUnit = -1;
                    HideItemTooltip();
                    RequestRepaint();
                }
                finally { EndRepaintBatch(); }
            }
            finally { _trackingLeave = false; }
        }

        protected override void WndProc(ref Message m)
        {
            if (Active && (m.Msg is 0x0201 or 0x0202 or 0x0203))
            {
                long packed = m.LParam.ToInt64();
                var point = new Point((short)(packed & 0xFFFF), (short)((packed >> 16) & 0xFFFF));
                using var trace = FocusTrace.Enabled
                    ? FocusTrace.UseGesture(TracePointerMessage(m, point, "wndproc")) : null;
                if (m.Msg == 0x0201 && IsTitleDragPoint(point))
                {
                    StartTitleDrag(point);
                    return;
                }
                base.WndProc(ref m);
                return;
            }
            base.WndProc(ref m);
        }

        private string TracePointerMessage(Message message, Point client, string source)
        {
            try
            {
                Point screen = PointToScreen(client);
                bool sourceKnown = GetCurrentInputMessageSource(out var inputSource);
                bool queued = sourceKnown && inputSource.DeviceType != 0 && !InSendMessage();
                uint messageTime = unchecked((uint)GetMessageTime());
                var correlation = queued
                    ? FocusTrace.CorrelateNativeMouse(screen, message.Msg, messageTime, true)
                    : FocusTrace.PeekNativeMouseCorrelation(screen, message.Msg);
                FocusTrace.Record("modifier.press", new
                {
                    source, message = message.Msg, mouseId = correlation.MouseId, correlation,
                    messageTime, queued, sourceKnown, inputSource.DeviceType, inputSource.OriginId,
                    instance = _instance, token = _token, generation = _sessionGeneration,
                    receiver = message.HWnd.ToInt64(), root = GetAncestor(message.HWnd, 2).ToInt64(),
                    surface = IsHandleCreated ? Handle.ToInt64() : 0, screen, client,
                    target = PointerTarget(HitAction(ModifierNativeLayout.ToLogical(client, ClientSize))),
                    bounds = Bounds, dpi = DeviceDpi, capture = Capture,
                    receiverWindow = FocusWindowSnapshot.Describe(message.HWnd),
                    windows = FocusWindowSnapshot.At(screen, message.HWnd)
                }, correlation.MouseId);
                return correlation.MouseId;
            }
            catch { return null; }
        }

        private void TracePointer(string name, string target, PointerGestureTicket? ticket, string reason = null,
            bool? accepted = null, int button = 1)
        {
            if (!FocusTrace.Enabled) return;
            object admission = _pointerAuthority is SessionInputAuthority authority
                && (accepted == false || reason is "modifier_commit_rejected" or "modifier_pointer_boundary")
                ? authority.DescribePointerAdmission("modifier.surface", _sessionGeneration, button) : null;
            FocusTrace.Record(name, new
            {
                target, ticket, reason, accepted, button, admission, capture = Capture,
                instance = _instance, token = _token, generation = _sessionGeneration,
                pointerEpoch = _pointerAuthority?.CurrentPointerEpoch,
                worldGeometry = _pointerAuthority?.CurrentGeometryVersion, bounds = Bounds, dpi = DeviceDpi
            });
        }

        internal bool IsTitleDragPoint(Point client)
        {
            if (ClientSize.Width < 1 || ClientSize.Height < 1) return false;
            Point logical = ModifierNativeLayout.ToLogical(client, ClientSize);
            if (ArtHit(ModifierNativeLayout.Drag, "drag", logical)) return true;
            int dragLeft = (int)(ClientSize.Width * (169.0 / ModifierNativeLayout.Width));
            int dragRight = (int)(ClientSize.Width * (610.0 / ModifierNativeLayout.Width));
            int dragHeight = (int)(ClientSize.Height * (40.0 / ModifierNativeLayout.Height));
            return client.X >= dragLeft && client.X < dragRight && client.Y >= 0 && client.Y < dragHeight;
        }

        private void StartTitleDrag(Point point)
        {
            CancelManagedPointer("modifier_title_drag");
            void MoveWindow()
            {
                if (_tooltip.Visible || _tooltipItem != null)
                {
                    _tooltip.Reset();
                    _tooltipItem = null;
                    Invalidate();
                }
                ReleaseTextInputFocus();
                ReleaseCapture();
                SendMessage(Handle, 0x00A1, new IntPtr(2), IntPtr.Zero);
                if (Active && !_disposed) SyncInputOverlay();
            }
            RunSurfaceGesture("modifier.surface.drag", point, 1, MoveWindow);
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (!Active || e.Button != MouseButtons.Left) return;
            if (_pointerAuthority != null)
            {
                BeginManagedPointer(e.Location);
                return;
            }
            ReleaseTextInputFocus();
            Point logical = ModifierNativeLayout.ToLogical(e.Location, ClientSize);
            _pressedAction = HitAction(logical);
            _pressPoint = e.Location;
            if (_pressedAction != null)
            {
                Capture = true;
                Invalidate();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!Active || e.Button != MouseButtons.Left) return;
            if (_pointerAuthority != null)
            {
                CommitManagedPointer(e.Location);
                return;
            }
            string action = _pressedAction;
            _pressedAction = null;
            Capture = false;
            if (action == null) return;
            Point logical = ModifierNativeLayout.ToLogical(e.Location, ClientSize);
            if (!string.Equals(action, HitAction(logical), StringComparison.Ordinal)) return;
            ExecuteAction(action);
        }

        private void BeginManagedPointer(Point client)
        {
            CancelManagedPointer("modifier_new_down");
            if (!Active || !ClientRectangle.Contains(client)) return;
            ReleaseTextInputFocus();
            string action = HitAction(ModifierNativeLayout.ToLogical(client, ClientSize));
            string target = PointerTarget(action);
            if (!_pointerAuthority.TryBeginPointer("modifier.surface", _sessionGeneration,
                1, PointToScreen(client), target, out var ticket))
            {
                TracePointer("modifier.begin", target, null, "authority_rejected", accepted: false);
                if (Capture) Capture = false;
                return;
            }
            _pointerTicket = ticket;
            _pointerTarget = target;
            _pressedAction = action;
            _pressPoint = client;
            Capture = true;
            TracePointer("modifier.begin", target, ticket, accepted: true);
            Invalidate();
        }

        private void CommitManagedPointer(Point client)
        {
            var authority = _pointerAuthority;
            var pending = _pointerTicket;
            string action = _pressedAction;
            string target = _pointerTarget;
            _pointerTicket = null;
            _pointerTarget = null;
            _pressedAction = null;
            Capture = false;
            if (pending is not { } ticket)
            {
                TracePointer("modifier.cancel", null, null, "modifier_unmatched_up");
                return;
            }

            bool inside = ClientRectangle.Contains(client);
            string hit = inside ? HitAction(ModifierNativeLayout.ToLogical(client, ClientSize)) : null;
            string rejection = null;
            if (!inside || hit != action) rejection = "modifier_invalid_up_target";
            else if (PointerTarget(hit) != target) rejection = "modifier_target_changed";
            else if (!authority.ValidatePointerCommit(ticket, target)) rejection = "modifier_commit_rejected";
            if (rejection != null)
            {
                authority.CancelPointer(ticket, rejection);
                TracePointer("modifier.cancel", target, ticket, rejection);
                Invalidate();
                return;
            }
            bool committed = false;
            TracePointer("modifier.commit", target, ticket, accepted: true);
            try
            {
                if (action != null) ExecuteAction(action);
                committed = true;
            }
            finally { authority.EndPointer(ticket, committed); }
        }

        private string PointerTarget(string action)
        {
            if (action == null) return "modifier.surface";
            string target = "modifier.button." + action;
            if (action.StartsWith("item:", StringComparison.Ordinal) && int.TryParse(action.AsSpan(5), out int itemIndex))
                return target + ".name:" + ItemNameAt(itemIndex);
            if (action.StartsWith("unit:", StringComparison.Ordinal) && int.TryParse(action.AsSpan(5), out int unitIndex))
                return target + "." + (UnitIdAt(unitIndex)?.ToString() ?? "empty");
            if (action == "item_produce") return target + ".name:" + ItemNameAt(_selectedItem);
            if (action is "unit_spawn" or "unit_merc") return target + "." + (UnitIdAt(_selectedUnit)?.ToString() ?? "empty");
            return target;
        }

        private string ItemNameAt(int index)
            => _items != null && (uint)index < (uint)_items.Count ? _items[index].Name : null;

        private long? UnitIdAt(int index)
            => _units != null && (uint)index < (uint)_units.Count ? _units[index].Id : null;

        private void CancelChangedPointerTarget()
        {
            if (_pointerTicket.HasValue && PointerTarget(_pressedAction) != _pointerTarget)
                CancelManagedPointer("modifier_target_changed");
        }

        private void CancelManagedPointer(string reason)
        {
            if (_pointerTicket is not { } ticket) return;
            string target = _pointerTarget;
            _pointerTicket = null;
            _pointerTarget = null;
            _pressedAction = null;
            _pointerAuthority.CancelPointer(ticket, reason);
            if (IsHandleCreated && Capture) Capture = false;
            TracePointer("modifier.cancel", target, ticket, reason);
            Invalidate();
        }

        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            base.OnMouseCaptureChanged(e);
            if (_pointerTicket.HasValue && !Capture) CancelManagedPointer("modifier_capture_lost");
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            if (!Active || e.Delta == 0) return;
            RunSurfaceGesture("modifier.surface.wheel", e.Location, 0, () => ScrollSurface(e));
        }

        private void ScrollSurface(MouseEventArgs e)
        {
            Point screen = IsHandleCreated ? PointToScreen(e.Location) : e.Location;
            if (_tooltip.Visible && _tooltip.TryScrollAt(screen, e.Delta)) return;
            if (_hoverAction != 0) return;
            if (_activeTab == "items") ChangeItemPage(e.Delta > 0 ? -1 : 1, false, false);
            else if (_activeTab == "units") ChangeUnitPage(e.Delta > 0 ? -1 : 1, false, false);
        }

        private void RunSurfaceGesture(string target, Point client, int button, Action run)
        {
            var authority = _pointerAuthority;
            if (authority == null)
            {
                run();
                return;
            }
            if (!authority.TryBeginPointer("modifier.surface", _sessionGeneration, button,
                PointToScreen(client), target, out var ticket))
            {
                TracePointer("modifier.begin", target, null, "authority_rejected", accepted: false, button: button);
                return;
            }
            TracePointer("modifier.begin", target, ticket, accepted: true, button: button);
            if (!authority.ValidatePointerCommit(ticket, target))
            {
                authority.CancelPointer(ticket, "modifier_invalid_surface_gesture");
                TracePointer("modifier.cancel", target, ticket, "modifier_invalid_surface_gesture", button: button);
                return;
            }
            bool committed = false;
            TracePointer("modifier.commit", target, ticket, accepted: true, button: button);
            try
            {
                run();
                committed = true;
            }
            finally { authority.EndPointer(ticket, committed); }
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Escape)
            {
                if (_textAuthority != null && FocusedEditor() is { } input)
                {
                    if (!input.IsImeComposing)
                    {
                        e.SuppressKeyPress = true;
                        ExitManagedText(input, "modifier_escape", Keys.Escape, cancelDraft: true);
                    }
                    return;
                }
                e.SuppressKeyPress = true;
                RequestClose(userInitiated: true);
            }
        }

        protected override void OnResize(EventArgs e)
        {
            CancelManagedPointer("modifier_resized");
            base.OnResize(e);
            UpdateInputLayout();
            Invalidate();
        }

        protected override void OnDpiChanged(DpiChangedEventArgs e)
        {
            CancelManagedPointer("modifier_dpi_changed");
            base.OnDpiChanged(e);
            UpdateInputLayout();
            Invalidate();
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            CancelManagedPointer("modifier_moved");
            base.OnLocationChanged(e);
            if (Active && !_disposed) SyncInputOverlay();
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            CancelManagedPointer("modifier_handle_destroyed");
            base.OnHandleDestroyed(e);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!_disposed && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                RequestClose(userInitiated: true);
                return;
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                CancelManagedPointer("modifier_disposed");
                RetireTextInputs("modifier_disposed");
                _disposed = true;
                Application.RemoveMessageFilter(this);
                _inputOverlay?.Dispose();
                _armTimer.Stop();
                _armTimer.Dispose();
                StopAnimationTimer();
                _animationTimer.Dispose();
                _tooltip.Dispose();
                _iconCatalog.Dispose();
                try { _tabSound?.Dispose(); } catch { }
                foreach (Image image in _backgrounds.Values) image.Dispose();
                _backgrounds.Clear();
                foreach (Image image in _artImages.Values) image.Dispose();
                _artImages.Clear();
                foreach (Image image in _unitFrames.Values) image.Dispose();
                _unitFrames.Clear();
                _unitFrame = null;
                _textFont.Dispose();
                _smallFont.Dispose();
                _tinyFont.Dispose();
                _statusFont.Dispose();
                _inputFont?.Dispose();
                _inputFont = null;
                _clip.Dispose();
                _ellipsis.Dispose();
                _center.Dispose();
                ClearCalls();
            }
            base.Dispose(disposing);
        }
    }
}
