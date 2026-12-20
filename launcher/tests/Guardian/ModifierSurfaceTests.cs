using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.Tooltip;
using CF7Launcher.Guardian.InputOwnership;
using CF7Launcher.Tests.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;
using Xunit.Abstractions;

namespace Launcher.Tests.Guardian
{
    public sealed class ModifierSurfaceTests
    {
        private readonly ITestOutputHelper _output;

        public ModifierSurfaceTests(ITestOutputHelper output) => _output = output;

        [Fact]
        public void ModifierUsesNativeSurfaceWithoutWebView()
        {
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, "owned", "owned", task);
            Assert.Equal("modifier", surface.PanelName);
            Assert.False(surface.Active);
            surface.PrepareAsync().GetAwaiter().GetResult();
            Assert.True(surface.Ready);
            Assert.NotNull(typeof(ModifierNativeSurface).GetField(
                "_tooltip", BindingFlags.Instance | BindingFlags.NonPublic)?.GetValue(surface));
        }

        [Fact]
        public void ItemIconsUseTheSharedAnimatedTimeline()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var icons = new LootIconCatalog(Path.Combine(repository.FullName, "launcher", "web", "icons"));
            var description = icons.DescribeForPlayback("金钱", true);
            Assert.NotNull(description);
            Assert.True(description.Animated);
            Assert.NotEqual(description.Sample(0, true), description.Sample(TimeSpan.TicksPerSecond, true));
            byte[] Draw(int content)
            {
                using var bitmap = new Bitmap(64, 64);
                using (var graphics = Graphics.FromImage(bitmap))
                    Assert.True(icons.TryDrawPlayback(graphics, new Rectangle(0, 0, 64, 64), description, content, 1f));
                using var stream = new MemoryStream();
                bitmap.Save(stream, System.Drawing.Imaging.ImageFormat.Png);
                return stream.ToArray();
            }
            Assert.NotEqual(Draw(description.Sample(0, true)),
                Draw(description.Sample(TimeSpan.TicksPerSecond / 2, true)));
        }

        [Fact]
        public void ItemCellsDoNotPaintSyntheticQuantity()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner,
                Path.Combine(repository.FullName, "launcher", "web"), "owned", task);
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { "items" });
            typeof(ModifierNativeSurface).GetMethod("ApplyItems", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { new JObject
                {
                    ["success"] = true, ["page"] = 1, ["pageSize"] = 64, ["total"] = 1, ["revision"] = 1,
                    ["items"] = new JArray(new JObject
                    {
                        ["id"] = 1, ["name"] = "测试物品", ["displayName"] = "测试物品",
                        ["icon"] = "", ["type"] = "", ["use"] = ""
                    })
                } });
            using var frame = surface.RenderFrame();
            SaveModifierFrame(frame, "modifier-items.png");
            Rectangle cell = ModifierNativeLayout.ToClient(ModifierNativeLayout.ItemCell(0), surface.ClientSize);
            for (int y = Math.Max(0, cell.Bottom - 12); y < Math.Min(frame.Height, cell.Bottom); y++)
                for (int x = Math.Max(0, cell.Right - 12); x < Math.Min(frame.Width, cell.Right); x++)
                {
                    Color pixel = frame.GetPixel(x, y);
                    Assert.False(pixel.A > 0 && pixel.R > 200 && pixel.G > 150 && pixel.B < 80,
                        $"Unexpected yellow quantity at {x},{y}: {pixel}");
                }
        }

        [Fact]
        public void UnitPageDoesNotPaintOverJumpButton()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner,
                Path.Combine(repository.FullName, "launcher", "web"), "owned", task);
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { "units" });
            typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { new JObject
                {
                    ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 32, ["revision"] = 1,
                    ["units"] = new JArray(new JObject
                    {
                        ["id"] = 1, ["name"] = "测试兵种", ["spriteName"] = "", ["key"] = "",
                        ["level"] = 1, ["hostile"] = false
                    })
                } });
            using var frame = surface.RenderFrame();
            SaveModifierFrame(frame, "modifier-units.png");
            Rectangle boundary = ModifierNativeLayout.ToClient(new Rectangle(
                ModifierNativeLayout.UnitJump.Left - 8, ModifierNativeLayout.UnitPageTotal.Top,
                8, ModifierNativeLayout.UnitPageTotal.Height), surface.ClientSize);
            for (int y = Math.Max(0, boundary.Top); y < Math.Min(frame.Height, boundary.Bottom); y++)
                for (int x = Math.Max(0, boundary.Left); x < Math.Min(frame.Width, boundary.Right); x++)
                {
                    Color pixel = frame.GetPixel(x, y);
                    Assert.False(pixel.A > 0 && pixel.R > 200 && pixel.G > 150 && pixel.B < 80,
                        $"Unexpected page text over jump button at {x},{y}: {pixel}");
                }
        }

        [Fact]
        public void UnitJumpButtonUsesTheTypedPage()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner,
                Path.Combine(repository.FullName, "launcher", "web"), "owned", task);
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { "units" });
            typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { new JObject
                {
                    ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 32, ["revision"] = 1,
                    ["units"] = new JArray()
                } });
            var input = (TextBox)typeof(ModifierNativeSurface).GetField(
                "_unitPageInput", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            input.Text = "2";
            Point center = new Point(ModifierNativeLayout.UnitJump.X + ModifierNativeLayout.UnitJump.Width / 2,
                ModifierNativeLayout.UnitJump.Y + ModifierNativeLayout.UnitJump.Height / 2);
            string hit = (string)typeof(ModifierNativeSurface).GetMethod("HitAction",
                BindingFlags.Instance | BindingFlags.NonPublic).Invoke(surface, new object[] { center });
            Assert.Equal("unit_jump", hit);
            typeof(ModifierNativeSurface).GetMethod("ExecuteAction", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { hit });
            Assert.Equal(2, typeof(ModifierNativeSurface).GetField(
                "_unitPage", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface));
        }

        [Fact]
        public void HarnessProjectsAndOperatesNativeUnitControls()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner,
                Path.Combine(repository.FullName, "launcher", "web"), "owned", task);
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            typeof(ModifierNativeSurface).GetMethod("ApplySnapshot", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { new JObject
                {
                    ["success"] = true, ["revision"] = 1,
                    ["state"] = new JObject { ["saveAvailable"] = true, ["challengeMode"] = false }
                } });
            Assert.True(surface.ActForAgent(new JObject { ["action"] = "click", ["selector"] = "[data-tab=\"units\"]" })
                .Value<bool>("success"));
            typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { new JObject
                {
                    ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 1, ["revision"] = 1,
                    ["units"] = new JArray(new JObject
                    {
                        ["id"] = 1, ["name"] = "测试兵种", ["spriteName"] = "", ["key"] = "",
                        ["level"] = 1, ["hostile"] = true
                    })
                } });
            Assert.True(surface.ActForAgent(new JObject { ["action"] = "click", ["ref"] = "unit:0" }).Value<bool>("success"));
            Assert.True(surface.ActForAgent(new JObject { ["action"] = "fill", ["selector"] = "#mw-unit-level", ["value"] = "100" })
                .Value<bool>("success"));
            Assert.True(surface.ActForAgent(new JObject { ["action"] = "fill", ["ref"] = "unit-count", ["value"] = "1" })
                .Value<bool>("success"));

            JObject snapshot = surface.SnapshotForAgent();
            Assert.Equal("modifier_native", snapshot.Value<string>("surfaceKind"));
            Assert.Equal("100", snapshot.Value<string>("unitLevel"));
            Assert.Equal("1", snapshot.Value<string>("unitCount"));
            Assert.Equal(1, snapshot["selectedUnit"].Value<long>("id"));
            Assert.False(snapshot["elements"].First(e => e.Value<string>("ref") == "unit_spawn").Value<bool>("disabled"));
            Assert.Equal("unsupported_native_action", surface.ActForAgent(new JObject
            {
                ["action"] = "eval_readonly", ["script"] = "({})"
            }).Value<string>("error"));
        }

        private static void SaveModifierFrame(Image frame, string name)
        {
            string root = Environment.GetEnvironmentVariable("CF7_EVIDENCE_ROOT");
            if (string.IsNullOrWhiteSpace(root)) return;
            Directory.CreateDirectory(root);
            frame.Save(Path.Combine(root, name), System.Drawing.Imaging.ImageFormat.Png);
        }

        [Fact]
        public void TooltipKeepsModifierScaleAndResolvesNpcPortraits()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner,
                Path.Combine(repository.FullName, "launcher", "web"), "owned", task);
            surface.ClientSize = new Size(1016, 550);
            object tooltip = typeof(ModifierNativeSurface).GetField(
                "_tooltip", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            float scale = (float)tooltip.GetType().GetMethod("CurrentScale",
                BindingFlags.Instance | BindingFlags.NonPublic).Invoke(tooltip, null);
            Assert.InRange(scale, 1.19f, 1.21f);
            object catalog = typeof(ModifierNativeSurface).GetField(
                "_iconCatalog", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            object[] arguments = { "Boy", null };
            bool loaded = (bool)catalog.GetType().GetMethod("TryGetNpc",
                BindingFlags.Instance | BindingFlags.NonPublic).Invoke(catalog, arguments);
            Assert.True(loaded);
            Assert.NotNull(arguments[1]);
        }

        [Fact]
        public void LayeredSurfaceCommitsAlphaAndKeepsTooltipAboveInputs()
        {
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, "owned", "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            var observer = new CommitObserver();
            surface.SetCommitObserver(observer);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            surface.Invalidate();
            Assert.NotNull(observer.Last);
            Assert.True(observer.Last.Succeeded);
            Assert.Equal(1016, observer.Last.Width);
            Assert.Equal(550, observer.Last.Height);

            typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { "items" });
            var inputs = (Form)typeof(ModifierNativeSurface).GetField(
                "_inputOverlay", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            Assert.True(inputs.Visible);
            Assert.Equal(24, ModifierNativeLayout.ItemQuery.Height);
            Assert.Equal(24, ModifierNativeLayout.ItemQuantity.Height);
            Assert.Equal(24, ModifierNativeLayout.TaskId.Height);
            Assert.Equal(22, ModifierNativeLayout.UnitLevel.Height);
            Assert.Equal(22, ModifierNativeLayout.UnitCount.Height);

            var tooltip = (NativeTooltipWidget)typeof(ModifierNativeSurface).GetField(
                "_tooltip", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            Assert.True(tooltip.Show(new JObject
            {
                ["version"] = 1, ["requestId"] = "modifier.layering.test",
                ["document"] = new JObject
                {
                    ["version"] = 1, ["title"] = "层级测试", ["profile"] = "dense",
                    ["sections"] = new JArray()
                }
            }));
            surface.Invalidate();
            Assert.True(tooltip.Visible);
            Assert.False(inputs.Visible);
            tooltip.Reset();
            surface.Invalidate();
            Assert.True(inputs.Visible);
            surface.SuspendPanel();
        }

        [Fact]
        public void OwnerAndInputFocusTransitionsRemainInsideModifier()
        {
            using var owner = new Form();
            using var unrelated = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, "owned", "owned", task);
            var inputs = (Form)typeof(ModifierNativeSurface).GetField(
                "_inputOverlay", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            Assert.True(surface.OwnsFocus(surface.Handle));
            Assert.True(surface.OwnsFocus(inputs.Handle));
            Assert.True(surface.OwnsFocus(owner.Handle));
            Assert.False(surface.OwnsFocus(unrelated.Handle));
        }

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

        [DllImport("user32.dll")]
        private static extern IntPtr GetThreadDesktop(uint threadId);

        [DllImport("user32.dll", EntryPoint = "GetUserObjectInformationW", SetLastError = true)]
        private static extern bool GetDesktopInformation(IntPtr desktop, int index, out int value,
            int size, out uint needed);

        private static string DescribeWindow(IntPtr window)
        {
            uint thread = GetWindowThreadProcessId(window, out uint pid);
            return $"0x{window.ToInt64():X}/pid={pid}/tid={thread}";
        }

        private static bool WaitForForeground(IntPtr handle)
        {
            var wait = Stopwatch.StartNew();
            do
            {
                Application.DoEvents();
                if (GetForegroundWindow() == handle) return true;
                Thread.Sleep(10);
            } while (wait.ElapsedMilliseconds < 500);
            return GetForegroundWindow() == handle;
        }

        [SkippableFact]
        public void ModifierEditorReleasesItsLeaseOnEscapeAndClickOutsideTheEditor()
        {
            const string pending = "not run: panel show, search input, Escape, click, lease release";
            using var process = Process.GetCurrentProcess();
            string initial = $"session={process.SessionId} testPid={process.Id} foregroundBefore={DescribeWindow(GetForegroundWindow())}";
            Skip.IfNot(Environment.UserInteractive, $"BLOCKED non-interactive session; {initial}; {pending}");
            using var owner = new Form { Text = "CF7 modifier focus test", ShowInTaskbar = false,
                StartPosition = FormStartPosition.CenterScreen, ClientSize = new Size(1016, 550) };
            uint ownerThread = GetWindowThreadProcessId(owner.Handle, out uint ownerPid);
            Assert.Equal((uint)process.Id, ownerPid);
            const int uoiIo = 6;
            bool readDesktop = GetDesktopInformation(GetThreadDesktop(ownerThread), uoiIo, out int receivesInput,
                sizeof(int), out _);
            string context = $"{initial} owner={DescribeWindow(owner.Handle)} desktopQuery={readDesktop} receivesInput={receivesInput}";
            Skip.IfNot(readDesktop && receivesInput != 0, $"BLOCKED inactive input desktop; {context}; {pending}");
            owner.Show();
            bool requested = SetForegroundWindow(owner.Handle);
            bool acquired = WaitForForeground(owner.Handle);
            string activation = $"{context} SetForegroundWindow={requested} foregroundAfter={DescribeWindow(GetForegroundWindow())}";
            _output.WriteLine(activation);
            Skip.IfNot(acquired, $"BLOCKED initial foreground unavailable; {activation}; {pending}");

            var authority = R1UiAdapterTests.StartGameAuthority();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, "owned", "owned", task);
            surface.BindInputAuthority(authority, authority);
            try
            {
                Assert.True((bool)typeof(ModifierNativeSurface).GetProperty("ShowWithoutActivation",
                    BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface));
                Assert.True(surface.ResumePanel(owner.RectangleToScreen(owner.ClientRectangle)));
                Assert.True(WaitForForeground(owner.Handle), $"Panel show lost foreground to {DescribeWindow(GetForegroundWindow())}");
                _output.WriteLine($"panel shown, owner foreground={DescribeWindow(owner.Handle)}");

                typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                    .Invoke(surface, new object[] { "items" });
                var input = (TextBox)typeof(ModifierNativeSurface).GetField(
                    "_itemQuery", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                Assert.True(input.Focus());
                Application.DoEvents();
                TextInputLease first = Assert.IsType<TextInputLease>(authority.CurrentTextLease);
                Assert.Equal("modifier.edit.itemQuery", first.EndpointId);
                R1UiAdapterTests.SettleGameCancel(authority);

                SendMessage(input.Handle, 0x0102 /* WM_CHAR */, (IntPtr)'q', IntPtr.Zero);
                Assert.Equal("q", input.Text);
                var editClick = Message.Create(input.Handle, 0x0201, (IntPtr)1, IntPtr.Zero);
                Assert.False(surface.PreFilterMessage(ref editClick));
                Assert.Equal<TextInputLease?>(first, authority.CurrentTextLease);

                var escape = Message.Create(input.Handle, 0x0100, (IntPtr)(int)Keys.Escape, IntPtr.Zero);
                Assert.True(surface.PreFilterMessage(ref escape));
                Assert.Null(authority.CurrentTextLease);
                Assert.True(authority.IsGameKeyboardAdmitted);
                Assert.True(authority.TryTakeOutput(out _)); // Consume the new grant before another acquisition.

                Assert.True(input.Focus());
                Application.DoEvents();
                TextInputLease second = Assert.IsType<TextInputLease>(authority.CurrentTextLease);
                Assert.Equal(first.EndpointId, second.EndpointId);
                Assert.NotEqual(first.LeaseId, second.LeaseId);
                R1UiAdapterTests.SettleGameCancel(authority);

                IntPtr point = (IntPtr)((10 << 16) | 10);
                SendMessage(surface.Handle, 0x0201 /* WM_LBUTTONDOWN */, (IntPtr)1, point);
                SendMessage(surface.Handle, 0x0202 /* WM_LBUTTONUP */, IntPtr.Zero, point);
                Application.DoEvents();
                Assert.Null(authority.CurrentTextLease);
                Assert.True(authority.IsGameKeyboardAdmitted);
                Assert.True(surface.Active);
            }
            finally { surface.SuspendPanel(); }
        }

        private sealed class CommitObserver : ILayeredWindowCommitObserver
        {
            internal LayeredWindowCommitResult Last;
            public void OnCommit(LayeredWindowCommitResult result) { Last = result; }
        }

        [Fact]
        public void TryLoadFullBodyLoadsOfflineEnemyFullBodySprite()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            MethodInfo method = typeof(ModifierNativeSurface).GetMethod(
                "TryLoadFullBody", BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(method);

            object[] directArgs = { "敌人-终结者T800", null };
            Assert.True((bool)method.Invoke(surface, directArgs));
            using var directImage = directArgs[1] as Image;
            Assert.NotNull(directImage);
            Assert.True(directImage.Width > 0);
            Assert.True(directImage.Height > 0);

            object[] aliasArgs = { "敌人-拟态投影", null };
            Assert.True((bool)method.Invoke(surface, aliasArgs));
            using var aliasImage = aliasArgs[1] as Image;
            Assert.NotNull(aliasImage);
            Assert.True(aliasImage.Width > 0);
            Assert.True(aliasImage.Height > 0);
        }

        [Fact]
        public void TryLoadFullBodyForUnitResolvesProtagonistTemplateByUnitKey()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            MethodInfo method = typeof(ModifierNativeSurface).GetMethod(
                "TryLoadFullBodyForUnit", BindingFlags.Instance | BindingFlags.NonPublic);
            Assert.NotNull(method);

            object[] pigArgs = { "联合军.Pig.地铁站NPC", "主角-男", null };
            Assert.True((bool)method.Invoke(surface, pigArgs));
            using var pigImage = pigArgs[2] as Image;
            Assert.NotNull(pigImage);
            Assert.True(pigImage.Width > 0 && pigImage.Height > 0);

            object[] ancientArgs = { "彩蛋.远古流年.友军", "主角-男", null };
            Assert.True((bool)method.Invoke(surface, ancientArgs));
            using var ancientImage = ancientArgs[2] as Image;
            Assert.NotNull(ancientImage);
            Assert.True(ancientImage.Width > 0 && ancientImage.Height > 0);
            Assert.NotEqual(pigImage.Size, ancientImage.Size);

            object[] fallbackArgs = { "不存在的key", "敌人-终结者T800", null };
            Assert.True((bool)method.Invoke(surface, fallbackArgs));
            using var fallbackImage = fallbackArgs[2] as Image;
            Assert.NotNull(fallbackImage);
            Assert.True(fallbackImage.Width > 0 && fallbackImage.Height > 0);
        }

        [Fact]
        public void PortraitManifestResolvesAcceptedUnitPortrait()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            MethodInfo method = typeof(ModifierNativeSurface).GetMethod(
                "TryLoadPortrait", BindingFlags.Instance | BindingFlags.NonPublic);
            object[] arguments = { "敌人-终结者T800", null };
            bool loaded = (bool)method.Invoke(surface, arguments);
            using var image = arguments[1] as Image;
            Assert.True(loaded);
            Assert.NotNull(image);
            Assert.True(image.Width > 0);
            Assert.True(image.Height > 0);
        }

        [Fact]
        public void UnitAndItemTabsRenderPageJumpHintBesideStatus()
        {
            Assert.Equal("输入页码数字后按回车键跳转", ModifierNativeSurface.PageJumpHintForTab("units"));
            Assert.Equal("输入页码数字后按回车键跳转", ModifierNativeSurface.PageJumpHintForTab("items"));
            Assert.Null(ModifierNativeSurface.PageJumpHintForTab("economy"));
            Assert.Null(ModifierNativeSurface.PageJumpHintForTab("level"));

            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));

            bool HasSoftGoldPixels(Bitmap bitmap, Rectangle logicalRect)
            {
                Rectangle rect = ModifierNativeLayout.ToClient(logicalRect, surface.ClientSize);
                int left = Math.Max(0, rect.Left);
                int top = Math.Max(0, rect.Top);
                int right = Math.Min(bitmap.Width, rect.Right);
                int bottom = Math.Min(bitmap.Height, rect.Bottom);
                for (int y = top; y < bottom; y++)
                    for (int x = left; x < right; x++)
                    {
                        Color px = bitmap.GetPixel(x, y);
                        if (px.A > 120 && px.R >= 160 && px.G >= 140 && px.B >= 80
                            && px.R > px.G && px.G > px.B && (px.R - px.B) >= 35)
                            return true;
                    }
                return false;
            }

            using (var econ = surface.RenderFrame())
            {
                Assert.False(HasSoftGoldPixels(econ, new Rectangle(296, 403, 356, 20)));
            }

            MethodInfo setTab = typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo setStatus = typeof(ModifierNativeSurface).GetMethod("SetStatus", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyUnits = typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyItems = typeof(ModifierNativeSurface).GetMethod("ApplyItems", BindingFlags.Instance | BindingFlags.NonPublic);

            setTab.Invoke(surface, new object[] { "units" });
            setStatus.Invoke(surface, new object[] { "正在读取兵种目录…", "pending" });
            applyUnits.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 32, ["revision"] = 1,
                ["units"] = new JArray(new JObject
                {
                    ["id"] = 1, ["name"] = "测试兵种", ["spriteName"] = "", ["key"] = "",
                    ["level"] = 1, ["hostile"] = false
                })
            } });
            using (var unitsFrame = surface.RenderFrame())
            {
                SaveModifierFrame(unitsFrame, "modifier-units-hint.png");
                Assert.True(HasSoftGoldPixels(unitsFrame, new Rectangle(296, 403, 356, 20)));
                Assert.False(HasSoftGoldPixels(unitsFrame, new Rectangle(656, 403, 120, 20)));
            }

            setTab.Invoke(surface, new object[] { "items" });
            setStatus.Invoke(surface, new object[] { "正在读取物品目录…", "pending" });
            applyItems.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 64, ["total"] = 64, ["revision"] = 1,
                ["items"] = new JArray(new JObject
                {
                    ["id"] = 1, ["name"] = "测试物品", ["displayName"] = "测试物品",
                    ["icon"] = "", ["type"] = "", ["use"] = ""
                })
            } });
            using (var itemsFrame = surface.RenderFrame())
            {
                SaveModifierFrame(itemsFrame, "modifier-items-hint.png");
                Assert.True(HasSoftGoldPixels(itemsFrame, new Rectangle(296, 403, 356, 20)));
                Assert.False(HasSoftGoldPixels(itemsFrame, new Rectangle(656, 403, 120, 20)));
            }
        }

        [Fact]
        public void SearchInputShowsPlaceholderOnlyWhenEmptyAndNotComposing()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            var sentFrames = new System.Collections.Generic.List<string>();
            using var owner = new Form();
            using var task = new ModifierTask(() => true, text => { sentFrames.Add(text); return true; });
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));
            Assert.True(surface.TryPost(new JObject
            {
                ["type"] = "panel_cmd",
                ["panel"] = "modifier",
                ["cmd"] = "open",
                ["initData"] = new JObject
                {
                    ["panelInstanceId"] = "mod.panel.placeholder",
                    ["token"] = "modifier.placeholder.1"
                }
            }.ToString()));
            typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, new object[] { "items" });

            var query = (ModifierTextBox)typeof(ModifierNativeSurface).GetField(
                "_itemQuery", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            Assert.Equal("输入物品名", ModifierNativeSurface.SearchPlaceholder);
            Assert.Equal("输入物品名", query.HintText);
            Assert.Equal("", query.Text);
            Assert.True(query.IsShowingHint);

            query.Text = "药剂";
            Assert.False(query.IsShowingHint);
            query.Text = "";
            Assert.True(query.IsShowingHint);

            IntPtr handle = query.Handle;
            Assert.NotEqual(IntPtr.Zero, handle);
            SendMessage(handle, 0x010D, IntPtr.Zero, IntPtr.Zero);
            Assert.Equal("", query.Text);
            Assert.False(query.IsShowingHint);

            SendMessage(handle, 0x010E, IntPtr.Zero, IntPtr.Zero);
            Assert.True(query.IsShowingHint);

            sentFrames.Clear();
            typeof(ModifierNativeSurface).GetField("_itemLoading", BindingFlags.Instance | BindingFlags.NonPublic)
                .SetValue(surface, false);
            typeof(ModifierNativeSurface).GetMethod("SearchItems", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(surface, null);
            Assert.Single(sentFrames);
            JObject payload = JObject.Parse(sentFrames[0].TrimEnd('\0'));
            Assert.Equal("modifierItems", payload.Value<string>("action"));
            Assert.Equal("", payload.Value<string>("query"));
            surface.SuspendPanel();
        }

        [Fact]
        public void AllModifierInputsRenderCrispWhiteOuterBordersWithoutOverlap()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = new Size(1016, 550);
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, 1016, 550)));

            var overlay = (ModifierInputOverlay)typeof(ModifierNativeSurface).GetField(
                "_inputOverlay", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            string[] fieldNames = { "_itemQuery", "_itemQuantity", "_itemPageInput", "_taskId", "_unitLevel", "_unitCount", "_unitPageInput" };
            var allInputs = new ModifierTextBox[fieldNames.Length];
            for (int i = 0; i < fieldNames.Length; i++)
            {
                var input = (ModifierTextBox)typeof(ModifierNativeSurface).GetField(
                    fieldNames[i], BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                allInputs[i] = input;
                Assert.Equal(BorderStyle.None, input.BorderStyle);
                Assert.True(overlay.TryGetInputFrame(input, out Rectangle frame), $"Missing frame for {fieldNames[i]}");
                Assert.True(frame.Width >= 4 && frame.Height >= 4);
                Assert.True(input.Left >= frame.Left + 1 && input.Right <= frame.Right - 1,
                    $"{fieldNames[i]} X outside white border: input={input.Bounds} frame={frame}");
                Assert.True(input.Top >= frame.Top + 1 && input.Bottom <= frame.Bottom - 1,
                    $"{fieldNames[i]} Y outside white border: input={input.Bounds} frame={frame}");
            }

            static void AssertWhiteBorder(Bitmap bitmap, Rectangle frame, string label)
            {
                int midX = frame.X + frame.Width / 2;
                int midY = frame.Y + frame.Height / 2;
                Color top = bitmap.GetPixel(midX, frame.Top);
                Color bottom = bitmap.GetPixel(midX, frame.Bottom - 1);
                Color left = bitmap.GetPixel(frame.Left, midY);
                Color right = bitmap.GetPixel(frame.Right - 1, midY);
                Assert.True(top.A == 255 && top.R == 255 && top.G == 255 && top.B == 255, $"{label} top={top}");
                Assert.True(bottom.A == 255 && bottom.R == 255 && bottom.G == 255 && bottom.B == 255, $"{label} bottom={bottom}");
                Assert.True(left.A == 255 && left.R == 255 && left.G == 255 && left.B == 255, $"{label} left={left}");
                Assert.True(right.A == 255 && right.R == 255 && right.G == 255 && right.B == 255, $"{label} right={right}");
            }

            static Bitmap RenderOverlayBitmap(ModifierInputOverlay target, Size size)
            {
                var bitmap = new Bitmap(size.Width, size.Height, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                using (var graphics = Graphics.FromImage(bitmap))
                {
                    graphics.Clear(Color.Black);
                    target.PaintInputFrames(graphics);
                }
                return bitmap;
            }

            MethodInfo setTab = typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyItems = typeof(ModifierNativeSurface).GetMethod("ApplyItems", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyUnits = typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic);

            setTab.Invoke(surface, new object[] { "items" });
            applyItems.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 64, ["total"] = 1, ["revision"] = 1,
                ["items"] = new JArray(new JObject
                {
                    ["id"] = 1, ["name"] = "普通hp药剂", ["displayName"] = "普通HP药剂",
                    ["icon"] = "", ["type"] = "", ["use"] = ""
                })
            } });
            using (var itemsSurface = surface.RenderFrame())
            using (var itemsOverlay = RenderOverlayBitmap(overlay, surface.ClientSize))
            {
                SaveModifierFrame(itemsSurface, "modifier-items-inputs.png");
                for (int i = 0; i < 3; i++)
                {
                    Assert.True(overlay.TryGetInputFrame(allInputs[i], out Rectangle frame));
                    AssertWhiteBorder(itemsSurface, frame, "surface:" + fieldNames[i]);
                    AssertWhiteBorder(itemsOverlay, frame, "overlay:" + fieldNames[i]);
                }
                Assert.True(overlay.TryGetInputFrame(allInputs[0], out Rectangle queryFrame));
                bool hasHintPixels = false;
                for (int y = queryFrame.Top + 2; y < queryFrame.Bottom - 2 && !hasHintPixels; y++)
                    for (int x = queryFrame.Left + 2; x < queryFrame.Right - 2; x++)
                    {
                        Color px = itemsSurface.GetPixel(x, y);
                        if (px.A > 120 && px.R >= 80 && px.G >= 80 && px.B >= 80) { hasHintPixels = true; break; }
                    }
                Assert.True(hasHintPixels, "Expected placeholder text pixels inside search box");
            }

            setTab.Invoke(surface, new object[] { "level" });
            using (var levelSurface = surface.RenderFrame())
            using (var levelOverlay = RenderOverlayBitmap(overlay, surface.ClientSize))
            {
                SaveModifierFrame(levelSurface, "modifier-level-inputs.png");
                Assert.True(overlay.TryGetInputFrame(allInputs[3], out Rectangle taskFrame));
                AssertWhiteBorder(levelSurface, taskFrame, "surface:_taskId");
                AssertWhiteBorder(levelOverlay, taskFrame, "overlay:_taskId");
            }

            setTab.Invoke(surface, new object[] { "units" });
            applyUnits.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 1, ["revision"] = 1,
                ["units"] = new JArray(new JObject
                {
                    ["id"] = 1, ["name"] = "测试兵种", ["spriteName"] = "", ["key"] = "",
                    ["level"] = 1, ["hostile"] = false
                })
            } });
            using (var unitsSurface = surface.RenderFrame())
            using (var unitsOverlay = RenderOverlayBitmap(overlay, surface.ClientSize))
            {
                SaveModifierFrame(unitsSurface, "modifier-units-inputs.png");
                for (int i = 4; i < 7; i++)
                {
                    Assert.True(overlay.TryGetInputFrame(allInputs[i], out Rectangle frame));
                    AssertWhiteBorder(unitsSurface, frame, "surface:" + fieldNames[i]);
                    AssertWhiteBorder(unitsOverlay, frame, "overlay:" + fieldNames[i]);
                }
            }
            surface.SuspendPanel();
        }

        [Fact]
        public void ModifierSurfaceScalesInputsToOnePointThreeFiveWhileKeepingTooltipAtLegacyScale()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            Assert.InRange(ModifierNativeSurface.TooltipScaleFor(new Size(1372, 743), 96), 1.19f, 1.21f);
            Assert.InRange(ModifierNativeSurface.TooltipScaleFor(new Size(1715, 929), 120), 1.49f, 1.51f);
            Assert.InRange(ModifierNativeSurface.TooltipScaleFor(new Size(2058, 1115), 144), 1.79f, 1.81f);
            var compactSize = new Size(800, 430);
            Assert.Equal(ModifierNativeLayout.ScaleFor(compactSize),
                ModifierNativeSurface.TooltipScaleFor(compactSize, 96), 3);

            float baseFontPx = ModifierNativeSurface.InputFontPixelSizeFor(new Size(1016, 550));
            float scaled96FontPx = ModifierNativeSurface.InputFontPixelSizeFor(new Size(1372, 743));
            Assert.InRange(scaled96FontPx / baseFontPx, 1.34f, 1.36f);

            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();

            double dpiScale = Math.Max(96, surface.DeviceDpi) / 96.0;
            var scaledSize = new Size(
                Math.Max(1, (int)Math.Round(ModifierOverlay.BaseWidth * dpiScale)),
                Math.Max(1, (int)Math.Round(ModifierOverlay.BaseHeight * dpiScale)));
            float expectedInputPx = ModifierNativeSurface.InputFontPixelSizeFor(scaledSize);
            float expectedTooltipScale = ModifierNativeSurface.TooltipScaleFor(scaledSize, surface.DeviceDpi);

            surface.ClientSize = scaledSize;
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            try
            {
                using var frame = surface.RenderFrame();
                Assert.Equal(scaledSize.Width, frame.Width);
                Assert.Equal(scaledSize.Height, frame.Height);

                object tooltip = typeof(ModifierNativeSurface).GetField(
                    "_tooltip", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                float tooltipScale = (float)tooltip.GetType().GetMethod("CurrentScale",
                    BindingFlags.Instance | BindingFlags.NonPublic).Invoke(tooltip, null);
                Assert.InRange(tooltipScale, expectedTooltipScale - 0.01f, expectedTooltipScale + 0.01f);
                Assert.True(tooltipScale < ModifierNativeLayout.ScaleFor(scaledSize) - 0.3f,
                    $"Expected tooltip scale {tooltipScale} to stay unscaled below surface scale {ModifierNativeLayout.ScaleFor(scaledSize)}");

                var overlay = (ModifierInputOverlay)typeof(ModifierNativeSurface).GetField(
                    "_inputOverlay", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                string[] fieldNames = { "_itemQuery", "_itemQuantity", "_itemPageInput", "_taskId", "_unitLevel", "_unitCount", "_unitPageInput" };
                foreach (string name in fieldNames)
                {
                    var input = (ModifierTextBox)typeof(ModifierNativeSurface).GetField(
                        name, BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                    Assert.Equal(GraphicsUnit.Pixel, input.Font.Unit);
                    Assert.InRange(input.Font.Size, expectedInputPx - 0.1f, expectedInputPx + 0.1f);
                    Assert.True(overlay.TryGetInputFrame(input, out Rectangle inputFrame), $"Missing frame for {name}");
                    Assert.True(input.Left >= inputFrame.Left + 1 && input.Right <= inputFrame.Right - 1,
                        $"{name} X outside frame at 1.35x: input={input.Bounds} frame={inputFrame}");
                    Assert.True(input.Top >= inputFrame.Top + 1 && input.Bottom <= inputFrame.Bottom - 1,
                        $"{name} Y outside frame at 1.35x: input={input.Bounds} frame={inputFrame}");
                    if (name == "_itemPageInput" || name == "_unitPageInput")
                        Assert.Equal(0, input.HorizontalMargin);
                    else
                        Assert.True(input.HorizontalMargin >= 5, $"Expected scaled margin for {name}, got {input.HorizontalMargin}");
                }
            }
            finally
            {
                surface.SuspendPanel();
            }
        }

        [Fact]
        public void ArrowButtonTriggersTitleDragAndSyncsInputOverlayOnMove()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            var scaledSize = new Size(ModifierOverlay.BaseWidth, ModifierOverlay.BaseHeight);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = scaledSize;
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            try
            {
                MethodInfo hitAction = typeof(ModifierNativeSurface).GetMethod("HitAction", BindingFlags.Instance | BindingFlags.NonPublic);
                var arrowLowerLogical = new Point(175, 48);
                Assert.Equal("drag", hitAction.Invoke(surface, new object[] { arrowLowerLogical }));
                Point arrowClient = ModifierNativeLayout.ToClient(new Rectangle(arrowLowerLogical.X, arrowLowerLogical.Y, 1, 1), scaledSize).Location;
                Assert.True(surface.IsTitleDragPoint(arrowClient));

                var closeLogical = new Point(630, 42);
                Assert.Equal("close", hitAction.Invoke(surface, new object[] { closeLogical }));
                Point closeClient = ModifierNativeLayout.ToClient(new Rectangle(closeLogical.X, closeLogical.Y, 1, 1), scaledSize).Location;
                Assert.False(surface.IsTitleDragPoint(closeClient));

                typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic)
                    .Invoke(surface, new object[] { "items" });
                var inputs = (Form)typeof(ModifierNativeSurface).GetField(
                    "_inputOverlay", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
                Assert.True(inputs.Visible);

                var movedLocation = new Point(-31850, -31900);
                surface.Location = movedLocation;
                Assert.Equal(movedLocation, inputs.Location);
            }
            finally
            {
                surface.SuspendPanel();
            }
        }

        [Fact]
        public void ReopeningModifierPreservesTabPageAndInputsWithinSession()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            var sentFrames = new System.Collections.Generic.List<string>();
            using var owner = new Form();
            using var task = new ModifierTask(() => true, text => { sentFrames.Add(text); return true; });
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            var scaledSize = new Size(ModifierOverlay.BaseWidth, ModifierOverlay.BaseHeight);
            surface.ClientSize = scaledSize;

            MethodInfo setTab = typeof(ModifierNativeSurface).GetMethod("SetTab", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyItems = typeof(ModifierNativeSurface).GetMethod("ApplyItems", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo jumpItemPage = typeof(ModifierNativeSurface).GetMethod("JumpItemPage", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo applyUnits = typeof(ModifierNativeSurface).GetMethod("ApplyUnits", BindingFlags.Instance | BindingFlags.NonPublic);
            MethodInfo jumpUnitPage = typeof(ModifierNativeSurface).GetMethod("JumpUnitPage", BindingFlags.Instance | BindingFlags.NonPublic);
            FieldInfo activeTabField = typeof(ModifierNativeSurface).GetField("_activeTab", BindingFlags.Instance | BindingFlags.NonPublic);
            FieldInfo itemPageField = typeof(ModifierNativeSurface).GetField("_itemPage", BindingFlags.Instance | BindingFlags.NonPublic);
            FieldInfo unitPageField = typeof(ModifierNativeSurface).GetField("_unitPage", BindingFlags.Instance | BindingFlags.NonPublic);

            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            Assert.True(surface.TryPost(new JObject
            {
                ["type"] = "panel_cmd",
                ["panel"] = "modifier",
                ["cmd"] = "open",
                ["initData"] = new JObject { ["panelInstanceId"] = "mod.keep.1", ["token"] = "modifier.keep.1" }
            }.ToString()));

            setTab.Invoke(surface, new object[] { "items" });
            applyItems.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 64, ["total"] = 320, ["revision"] = 1,
                ["items"] = new JArray()
            } });
            var itemQuery = (ModifierTextBox)typeof(ModifierNativeSurface).GetField("_itemQuery", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            var itemQuantity = (ModifierTextBox)typeof(ModifierNativeSurface).GetField("_itemQuantity", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            var itemPageInput = (ModifierTextBox)typeof(ModifierNativeSurface).GetField("_itemPageInput", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            itemQuery.Text = "药剂";
            itemQuantity.Text = "5";
            jumpItemPage.Invoke(surface, new object[] { 3 });

            surface.SuspendPanel();
            sentFrames.Clear();

            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            Assert.True(surface.TryPost(new JObject
            {
                ["type"] = "panel_cmd",
                ["panel"] = "modifier",
                ["cmd"] = "open",
                ["initData"] = new JObject { ["panelInstanceId"] = "mod.keep.2", ["token"] = "modifier.keep.2" }
            }.ToString()));

            Assert.Equal("items", activeTabField.GetValue(surface));
            Assert.Equal(3, itemPageField.GetValue(surface));
            Assert.Equal("3", itemPageInput.Text);
            Assert.Equal("药剂", itemQuery.Text);
            Assert.Equal("5", itemQuantity.Text);
            Assert.Contains(sentFrames, raw => JObject.Parse(raw.TrimEnd('\0')).Value<string>("action") == "modifierSnapshot");
            Assert.Contains(sentFrames, raw =>
            {
                JObject p = JObject.Parse(raw.TrimEnd('\0'));
                return p.Value<string>("action") == "modifierItems"
                    && p.Value<int>("page") == 3
                    && p.Value<string>("query") == "药剂";
            });

            setTab.Invoke(surface, new object[] { "units" });
            applyUnits.Invoke(surface, new object[] { new JObject
            {
                ["success"] = true, ["page"] = 1, ["pageSize"] = 8, ["total"] = 32, ["revision"] = 2,
                ["units"] = new JArray()
            } });
            jumpUnitPage.Invoke(surface, new object[] { 2 });
            var unitPageInput = (ModifierTextBox)typeof(ModifierNativeSurface).GetField("_unitPageInput", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);

            surface.SuspendPanel();
            sentFrames.Clear();

            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            Assert.True(surface.TryPost(new JObject
            {
                ["type"] = "panel_cmd",
                ["panel"] = "modifier",
                ["cmd"] = "open",
                ["initData"] = new JObject { ["panelInstanceId"] = "mod.keep.3", ["token"] = "modifier.keep.3" }
            }.ToString()));

            Assert.Equal("units", activeTabField.GetValue(surface));
            Assert.Equal(2, unitPageField.GetValue(surface));
            Assert.Equal("2", unitPageInput.Text);
            Assert.Contains(sentFrames, raw =>
            {
                JObject p = JObject.Parse(raw.TrimEnd('\0'));
                return p.Value<string>("action") == "modifierUnits" && p.Value<int>("page") == 2;
            });
            surface.SuspendPanel();

            using var freshSurface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            Assert.Equal("economy", activeTabField.GetValue(freshSurface));
            Assert.Equal(1, itemPageField.GetValue(freshSurface));
            Assert.Equal(1, unitPageField.GetValue(freshSurface));
            var freshQuery = (ModifierTextBox)typeof(ModifierNativeSurface).GetField("_itemQuery", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(freshSurface);
            Assert.Equal("", freshQuery.Text);
        }

        [Fact]
        public void HoveringLeftTabsSwitchesTabTextToBlack()
        {
            DirectoryInfo repository = new DirectoryInfo(AppContext.BaseDirectory);
            while (repository != null && !File.Exists(Path.Combine(
                repository.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                repository = repository.Parent;
            Assert.NotNull(repository);
            string webRoot = Path.Combine(repository.FullName, "launcher", "web");

            var art = new ModifierArtCatalog(webRoot);
            var scaledSize = new Size(ModifierOverlay.BaseWidth, ModifierOverlay.BaseHeight);
            using var owner = new Form();
            using var task = new ModifierTask(() => true, _ => true);
            using var surface = new ModifierNativeSurface(owner, webRoot, "owned", task);
            surface.PrepareAsync().GetAwaiter().GetResult();
            surface.ClientSize = scaledSize;
            Assert.True(surface.ResumePanel(new Rectangle(-32000, -32000, scaledSize.Width, scaledSize.Height)));
            try
            {
                MethodInfo onMouseMove = typeof(ModifierNativeSurface).GetMethod("OnMouseMove", BindingFlags.Instance | BindingFlags.NonPublic);
                (int darkCount, int whiteCount) SampleTabGlyphPixels(Bitmap bitmap, RectangleF assetRect)
                {
                    var textLogical = new Rectangle(
                        (int)Math.Round(assetRect.X + assetRect.Width * 0.25f),
                        (int)Math.Round(assetRect.Y + assetRect.Height * 0.28f),
                        Math.Max(1, (int)Math.Round(assetRect.Width * 0.45f)),
                        Math.Max(1, (int)Math.Round(assetRect.Height * 0.44f)));
                    Rectangle clientRect = ModifierNativeLayout.ToClient(textLogical, scaledSize);
                    int dark = 0;
                    int white = 0;
                    for (int y = Math.Max(0, clientRect.Top); y < Math.Min(bitmap.Height, clientRect.Bottom); y++)
                        for (int x = Math.Max(0, clientRect.Left); x < Math.Min(bitmap.Width, clientRect.Right); x++)
                        {
                            Color px = bitmap.GetPixel(x, y);
                            if (px.A > 200 && px.R < 40 && px.G < 40 && px.B < 40) dark++;
                            if (px.A > 200 && px.R > 220 && px.G > 220 && px.B > 220) white++;
                        }
                    return (dark, white);
                }

                onMouseMove.Invoke(surface, new object[] { new MouseEventArgs(MouseButtons.None, 0, 10, 10, 0) });
                using (var unhovered = surface.RenderFrame())
                {
                    foreach (string tab in new[] { "economy", "items", "level", "units" })
                    {
                        RectangleF rect = art.AssetRect("economy", "tab:" + tab);
                        var (dark, white) = SampleTabGlyphPixels(unhovered, rect);
                        Assert.True(dark <= 2, $"Expected no black text pixels while unhovered on {tab}, got {dark}");
                        Assert.True(white > 50, $"Expected white text pixels while unhovered on {tab}, got {white}");
                    }
                }

                foreach (string tab in new[] { "economy", "items", "level", "units" })
                {
                    RectangleF rect = art.AssetRect("economy", "tab:" + tab);
                    Point centerClient = ModifierNativeLayout.ToClient(new Rectangle(
                        (int)Math.Round(rect.X + rect.Width / 2f),
                        (int)Math.Round(rect.Y + rect.Height / 2f), 1, 1), scaledSize).Location;
                    onMouseMove.Invoke(surface, new object[] { new MouseEventArgs(MouseButtons.None, 0, centerClient.X, centerClient.Y, 0) });
                    using var hovered = surface.RenderFrame();
                    var (dark, _) = SampleTabGlyphPixels(hovered, rect);
                    Assert.True(dark > 50, $"Expected black text pixels while hovering {tab}, got {dark}");
                }
            }
            finally
            {
                surface.SuspendPanel();
            }
        }
    }
}
