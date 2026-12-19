using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;
using System.Xml.Linq;
using CF7Launcher.Fonts;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.Hud.PlayerInfo;
using CF7Launcher.Guardian.Hud.Dialogue;
using Newtonsoft.Json.Linq;
using SkiaSharp;
using Xunit;

namespace CF7Launcher.Tests.Guardian.Hud.PlayerInfo;

public sealed class PlayerHudVisualTests
{
    [Fact]
    public void EquipmentBattleIconReplacesOnlyInnerSymbolAndKeepsCooldownFeedback()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            var packet = PlayerHudStateTests.Full(); packet["groups"]["combat"]["mode"] = "兵器";
            packet["groups"]["vitals"]["decorations"] = false;
            using var generic = new Bitmap(1024, 576, PixelFormat.Format32bppPArgb);
            using var equipment = new Bitmap(1024, 576, PixelFormat.Format32bppPArgb);
            using var cooling = new Bitmap(1024, 576, PixelFormat.Format32bppPArgb);
            var origin = anchor.PointToScreen(Point.Empty);
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet), 1));
            using (var g = Graphics.FromImage(generic)) bottom.Paint(g, 1, origin);
            packet["seq"] = 2; packet["groups"]["combat"]["weapon"]["itemIconKey"] = "键盘镰刀";
            packet["groups"]["combat"]["weapon"]["sourceItem"] = "键盘镰刀";
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet), 2));
            using (var g = Graphics.FromImage(equipment)) bottom.Paint(g, 1, origin);
            var slot = Rectangle.Ceiling(PlayerHudBottomWidget.WeaponRect); var changed = 0;
            for (var y = 504; y < 576; y++) for (var x = 0; x < 1024; x++)
            {
                if (generic.GetPixel(x, y) == equipment.GetPixel(x, y)) continue;
                changed++; Assert.True(slot.Contains(x, y), $"Battle glyph escaped its slot at {x},{y}");
            }
            Assert.InRange(changed, 20, 676);
            packet["seq"] = 3; packet["groups"]["cooldowns"][0] = new JArray(0, 15, 30);
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet), 3));
            using (var g = Graphics.FromImage(cooling)) bottom.Paint(g, 1, origin);
            var shade = 0;
            for (var y = slot.Top + 2; y < slot.Top + 10; y++) for (var x = slot.Left + 2; x < slot.Right - 2; x++)
                if (cooling.GetPixel(x, y).R < equipment.GetPixel(x, y).R) shade++;
            Assert.True(shade > 10, "Cooldown shading must stay above the generated glyph.");
        });
    }

    public static IEnumerable<object[]> AuthoredAssets => PlayerHudArtData.Ids.Select(id => new object[] { id });
    [Fact]
    public void ResourceColorsMatchTheirNamedAuthoredAssets()
    {
        var root = FindRoot(); XNamespace ns = "http://ns.adobe.com/xfl/2008/";
        Color Source(string symbol) => ColorTranslator.FromHtml((string)XDocument.Load(Path.Combine(root,
            "flashswf", "arts", "新版人物文字信息", "LIBRARY", "素材-新版人物文字信息", symbol + ".xml"))
            .Descendants(ns + "SolidColor").Single().Attribute("color"));
        Assert.Equal(Source("盾槽条").ToArgb(), PlayerHudResourceStyle.Shield.ToArgb());
        Assert.Equal(Source("韧性条").ToArgb(), PlayerHudResourceStyle.Poise.ToArgb());
        var xpColors = XDocument.Load(Path.Combine(root,"flashswf","UI","玩家信息界面","LIBRARY","sprite","Symbol 1859.xml"))
            .Descendants(ns+"DOMLayer").Single(l => (string)l.Attribute("name") == "经验条满")
            .Descendants(ns+"GradientEntry").Select(e => ColorTranslator.FromHtml((string)e.Attribute("color")).ToArgb()).ToArray();
        Assert.Equal(new[] { PlayerHudResourceStyle.ExperienceDark.ToArgb(),PlayerHudResourceStyle.ExperienceLight.ToArgb() },xpColors);
        XNamespace svg="http://www.w3.org/2000/svg";
        using var ornamentBytes=new MemoryStream(PlayerHudArtData.Get("bottom-ornaments"));
        var arcColors=XDocument.Load(ornamentBytes).Descendants(svg+"path")
            .Where(p=>((string)p.Attribute("d")).StartsWith("M38.725 -41.65",StringComparison.Ordinal))
            .Select(p=>(string)p.Attribute("stroke")).ToArray();
        Assert.Equal(new[] { "#333333", "#CCCCCC" },arcColors);
    }

    [Theory]
    [InlineData("rigid")]
    [InlineData("air")]
    [InlineData("down")]
    public void InactivePoiseDoesNotPaintAnOrdinaryRiskMarker(string phase)
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            var packet = PlayerHudStateTests.Full();
            packet["groups"]["vitals"]["poiseDetail"] = new JObject { ["threshold"] = 0.5, ["hasStaggerBand"] = true, ["phase"] = "buffer" };
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet), 1));
            using var normal = new Bitmap(1024, 576, PixelFormat.Format32bppPArgb);
            using var inactive = new Bitmap(1024, 576, PixelFormat.Format32bppPArgb);
            var origin = anchor.PointToScreen(Point.Empty);
            using (var g = Graphics.FromImage(normal)) bottom.Paint(g, 1, origin);
            packet["seq"] = 2; packet["groups"]["vitals"]["poiseDetail"]["phase"] = phase;
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet), 2));
            using (var g = Graphics.FromImage(inactive)) bottom.Paint(g, 1, origin);
            int MarkerPixels(Bitmap bitmap)
            {
                var count = 0;
                var bar=PlayerHudResourceLayout.PoiseBar;
                var marker=bar.Left+bar.Width/2;
                for (var x = (int)marker-2; x < marker+2; x++) for (var y = (int)bar.Top-2; y < bar.Top+1; y++)
                    if (bitmap.GetPixel(x, y).B > 190) count++;
                return count;
            }
            Assert.True(MarkerPixels(normal) > 0); Assert.Equal(0, MarkerPixels(inactive));
        });
    }
    [Theory]
    [MemberData(nameof(AuthoredAssets))]
    public void AuthoredArtUsesStrictRendererAndProducesVisiblePixels(string id)
    {
        using var cache = new PlayerHudArtCache();
        var image = cache.Get(id, 68, 68);
        var visible = 0;
        for (var y = 0; y < image.Height; y++) for (var x = 0; x < image.Width; x++) if (image.GetPixel(x, y).A > 10) visible++;
        Assert.True(visible > 30, id + " is unexpectedly empty");
        Assert.Same(image, cache.Get(id, 68, 68));
    }

    [Fact]
    public void AmmoColorReflectsEmptyAndLowMagazineThresholdsWhilePreservingSpecialSources()
    {
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(null));
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(new(30, 15, 15, 0, 0, 0, 60, 1.0, 0)));
        Assert.Equal(Color.FromArgb(245, 172, 92), PlayerHudBottomWidget.AmmoColor(new(30, 6, 6, 0, 0, 0, 60, 1.0, 0)));
        Assert.Equal(Color.FromArgb(242, 108, 92), PlayerHudBottomWidget.AmmoColor(new(30, 0, 0, 0, 0, 0, 60, 1.0, 0)));
        Assert.Equal(Color.FromArgb(255, 204, 112), PlayerHudBottomWidget.AmmoColor(new(30, 1, 0, 0, 1, 0, 60, 1.0, 0)));
        // Full magazines (e.g. 50 / 0, 60 / 0, 17 / 0, 1 / 0 when capacity is 1) stay neutral grey
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(null, "50", 50));
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(null, "60", 60));
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(null, "17", 17));
        Assert.Equal(Color.FromArgb(204, 204, 204), PlayerHudBottomWidget.AmmoColor(null, "1", 1));
        // Low loaded rounds (<= 20% or last round of multi-shot magazine) turn warm amber
        Assert.Equal(Color.FromArgb(245, 172, 92), PlayerHudBottomWidget.AmmoColor(null, "10", 50));
        Assert.Equal(Color.FromArgb(245, 172, 92), PlayerHudBottomWidget.AmmoColor(null, "12", 60));
        Assert.Equal(Color.FromArgb(245, 172, 92), PlayerHudBottomWidget.AmmoColor(null, "3", 17));
        Assert.Equal(Color.FromArgb(245, 172, 92), PlayerHudBottomWidget.AmmoColor(null, "1", 2));
        // Empty loaded rounds turn coral red
        Assert.Equal(Color.FromArgb(242, 108, 92), PlayerHudBottomWidget.AmmoColor(null, "0", 50));
    }

    [Fact]
    public void TerminalActionErrorFadesOutWhilePendingWriteMessagePersists()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            var sent = new List<JObject>();
            using var controller = new PlayerHudController(raw => { sent.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, () => true, action => action());
            var packet = PlayerHudStateTests.Full();
            packet["groups"]["vitals"]["hp"][0] = 0;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(packet));
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            using var receipt = new PlayerHudReceiptWidget(anchor, controller);
            var top = HudZoneLayout.CurrentComboTop();
            var target = new PlayerHudTarget("drug", 0, "药剂0", 1, 4, 0, PlayerHudBottomWidget.DrugRect(0), controller.Generation);
            Assert.True(controller.Act(target));
            Assert.True(receipt.Visible);
            Assert.False(receipt.TryHitTest(receipt.ScreenBounds.Location));
            Assert.Equal(top + 22f, HudZoneLayout.CurrentComboTop());
            Assert.True(controller.WritePending);
            // In-flight write message must not auto-fade
            receipt.Tick(3000);
            Assert.True(receipt.Visible);
            Assert.False(bottom.WantsAnimationTick);

            var id = sent.Single(p => (string)p["action"] == "playerHudAction")["actionId"].Value<string>();
            var errAck = new JObject { ["v"] = 1, ["result"] = new JObject { ["actionId"] = id, ["success"] = false, ["error"] = "bag_full", ["changed"] = false } };
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(errAck));
            Assert.False(controller.WritePending);
            Assert.NotEmpty(controller.Message);
            Assert.True(receipt.WantsAnimationTick);
            Assert.False(bottom.WantsAnimationTick);
            receipt.Tick(PlayerHudReceiptWidget.TotalMs);
            Assert.False(receipt.Visible);
            Assert.False(receipt.WantsAnimationTick);
            Assert.Equal(top, HudZoneLayout.CurrentComboTop());
        });
    }

    [Fact]
    public void OnlyTheAuthoredUnequipButtonWritesAndAChangedSlotCancelsTheGesture()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            var sent = new List<JObject>();
            using var controller = new PlayerHudController(raw => { sent.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, () => true, action => action());
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(PlayerHudStateTests.Full()));
            Assert.Equal("playerHudSync", (string)Assert.Single(sent)["action"]); sent.Clear();
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            var origin = anchor.PointToScreen(Point.Empty);
            MouseEventArgs At(RectangleF r) => new(MouseButtons.Left, 1, origin.X + (int)(r.X + r.Width / 2), origin.Y + (int)(r.Y + r.Height / 2), 0);
            void Click(RectangleF r)
            {
                var at = At(r); bottom.OnMouseEvent(at, MouseEventKind.Down); bottom.OnMouseEvent(at, MouseEventKind.Up); bottom.OnMouseEvent(at, MouseEventKind.Click);
            }
            Click(PlayerHudBottomWidget.SkillRect(0)); Assert.Empty(sent);
            var button = At(PlayerHudBottomWidget.UnequipRect(0));
            bottom.OnMouseEvent(button, MouseEventKind.Down);
            var changed = PlayerHudStateTests.Full(1, 2); changed["groups"]["loadout"]["revision"] = 4;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(changed));
            bottom.OnMouseEvent(button, MouseEventKind.Up); bottom.OnMouseEvent(button, MouseEventKind.Click); Assert.Empty(sent);
            Click(PlayerHudBottomWidget.UnequipRect(0));
            Assert.Single(sent); Assert.Equal("playerHudAction", (string)sent[0]["action"]);
            Assert.Equal(1, (int)sent[0]["slot"]); Assert.Equal(4, (int)sent[0]["revision"]);
        });
    }

    [Fact]
    public void PausedAndDeadSnapshotsDoNotReplayReadyFlashes()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            var data = PlayerHudStateTests.Full(); data["groups"]["vitals"]["decorations"] = false; data["groups"]["vitals"]["paused"] = true;
            data["groups"]["vitals"]["hp"][0] = 0;
            data["groups"]["cooldowns"][17] = new JArray(0, 29, 30);
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(data)); Assert.False(bottom.WantsAnimationTick);
            data["seq"] = 2; data["groups"]["cooldowns"][17] = new JArray(1, 0, 30);
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(data)); Assert.False(bottom.WantsAnimationTick);
            data["seq"] = 3; data["groups"]["vitals"]["paused"] = true;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(data)); bottom.Tick(500); Assert.False(bottom.WantsAnimationTick);
            data["seq"] = 4; data["groups"]["vitals"]["paused"] = false;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(data)); Assert.False(bottom.WantsAnimationTick);
            bottom.Tick(300); Assert.False(bottom.WantsAnimationTick);
            var repaints = 0; bottom.RepaintRequested += (_, _) => repaints++;
            for (var i = 0; i < 100; i++) bottom.Tick(33);
            Assert.Equal(0, repaints);
        });
    }

    [Fact]
    public void NameStaysStillAndDoesNotRequestIdleFrames()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
            var packet = PlayerHudStateTests.Full(); packet["groups"]["vitals"]["paused"] = true;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(packet));
            Assert.False(bottom.WantsAnimationTick);
            var repaints = 0; bottom.RepaintRequested += (_, _) => repaints++;
            bottom.Tick(34); Assert.Equal(0,repaints);
            packet["seq"] = 2; packet["groups"]["vitals"]["decorations"] = false;
            controller.TakeUiData("pi:" + PlayerHudStateTests.Encode(packet));
            Assert.False(bottom.WantsAnimationTick);
            repaints = 0; bottom.Tick(34); Assert.Equal(0,repaints);
        });
    }

    [Fact]
    public void NativeDialogueReappearanceRestoresActualWindowOrderWithNoBuffs()
    {
        RunOnSta(()=>
        {
            RuntimeFontCatalog.Configure(FindRoot());
            using var owner=new Form {ClientSize=new Size(1024,576),Location=new Point(-20000,-20000),StartPosition=FormStartPosition.Manual};
            using var anchor=new Panel {Dock=DockStyle.Fill};owner.Controls.Add(anchor);owner.Show();
            using var main=new NativeHudOverlay(owner,anchor);
            var dialogue=new NativeDialogueWidget(anchor);main.AddWidget(dialogue);
            var controller=new PlayerHudController(_=>true,()=>true,a=>a());
            var packet=PlayerHudStateTests.Full();packet["groups"]["buffs"]=new JArray();
            controller.TakeUiData("pi:"+PlayerHudStateTests.Encode(packet));
            using var resources=PlayerInfoSplitSurface.CreateLive(owner,anchor,controller.State);
            using var runtime=new PlayerHudRuntime(owner,anchor,resources,controller,Path.Combine(FindRoot(),"launcher","web","icons"),main);
            var bottom=(NativeHudOverlay)typeof(PlayerHudRuntime).GetField("_bottom",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime);
            var buffs=(NativeHudOverlay)typeof(PlayerHudRuntime).GetField("_buffs",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime);
            main.SetReady();runtime.SetReady();
            ShowDialogue("nd:stack1");
            PumpUntil(()=>resources.Counters.CommitSuccessCount>0 && IsWindowVisible(main.Handle) && IsWindowVisible(bottom.Handle));
            Assert.False(IsWindowVisible(buffs.Handle));
            AssertAbove(main.Handle,resources.Handle);AssertAbove(resources.Handle,bottom.Handle);
            // Deliberately disturb the relative stack while retaining foreground.
            var foreground=GetForegroundWindow();
            Assert.True(SetWindowPos(resources.Handle,IntPtr.Zero,0,0,0,0,0x0013|0x0200));
            AssertAbove(resources.Handle,main.Handle);
            main.Suspend();main.Resume();
            PumpUntil(()=>IsWindowVisible(main.Handle));
            AssertAbove(main.Handle,resources.Handle);AssertAbove(resources.Handle,bottom.Handle);
            Assert.Equal(foreground,GetForegroundWindow());
            owner.Location=new Point(-19700,-19800);
            Assert.True(resources.Counters.Shown);AssertAbove(main.Handle,resources.Handle);
            runtime.Suspend();Assert.False(resources.Counters.Shown);
            runtime.Resume();PumpUntil(()=>resources.Counters.Shown);
            AssertAbove(main.Handle,resources.Handle);AssertAbove(resources.Handle,bottom.Handle);
            var beforeResize=resources.Counters.CommitSuccessCount;
            owner.ClientSize=new Size(1280,720);
            Assert.True(resources.Counters.Shown);
            // UpdateLayeredWindow owns physical bounds; WinForms can retain its old managed Size cache.
            PumpUntil(()=>resources.Counters.CommitSuccessCount>beforeResize && PhysicalBounds(resources.Handle)==resources.Counters.TightPhysicalBounds,
                ()=>$"resize: managed={resources.Size}, physical={PhysicalBounds(resources.Handle)}, expected={resources.Counters.TightPhysicalBounds}, commits={resources.Counters.CommitSuccessCount}");
            AssertAbove(main.Handle,resources.Handle);AssertAbove(resources.Handle,bottom.Handle);
            owner.WindowState=FormWindowState.Minimized;
            Application.DoEvents();Assert.False(resources.Counters.Shown);
            owner.WindowState=FormWindowState.Normal;owner.Activate();
            PumpUntil(()=>resources.Counters.Shown && IsWindowVisible(main.Handle), () =>
                $"restore: owner={owner.WindowState}/{owner.Visible}, resource={resources.Counters}, main={IsWindowVisible(main.Handle)}, mainOwner={main.OwnerVisibleForTest}, bottomOwner={bottom.OwnerVisibleForTest}, dialogueSuppressed={dialogue.SuppressedForTest}");
            AssertAbove(main.Handle,resources.Handle);AssertAbove(resources.Handle,bottom.Handle);

            void ShowDialogue(string id)=>dialogue.ShowFrame(new NativeDialogueFrame {RequestId=id,SceneId="stack-scene",Revision=1,LineCount=1,Name="测试",Title="",Text="对话层级测试",PortraitKey="",Expression="",ImageAction="keep",ImagePath=""});
        });
    }
    private static void PumpUntil(Func<bool> done, Func<string> diagnostic = null)
    {
        var wait=Stopwatch.StartNew();
        while(!done() && wait.ElapsedMilliseconds<15000){Application.DoEvents();Thread.Sleep(10);}
        Assert.True(done(),"native HUD presentation timed out " + diagnostic?.Invoke());
    }
    private static void AssertAbove(IntPtr higher,IntPtr lower)
    {
        for(var h=GetWindow(lower,3);h!=IntPtr.Zero;h=GetWindow(h,3))if(h==higher)return;
        Assert.Fail("Expected HWND "+higher+" above "+lower);
    }
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd,uint cmd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
    [StructLayout(LayoutKind.Sequential)] private struct WindowRect { public int Left,Top,Right,Bottom; }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd,out WindowRect rect);
    private static Rectangle PhysicalBounds(IntPtr hwnd)
    {
        Assert.True(GetWindowRect(hwnd,out var rect));
        return Rectangle.FromLTRB(rect.Left,rect.Top,rect.Right,rect.Bottom);
    }

    [Fact]
    public void HiddenBuffAndResourceWindowsNeverBecomeOrderingAnchors()
    {
        foreach(var hidden in new[]{new[]{2},new[]{3},new[]{2,3}})
        {
            var z=new List<int>{4,3,2,1}; // hidden HWNDs start ABOVE the dialogue HUD
            var visible=new HashSet<int>(new[]{1,2,3,4}.Except(hidden));
            PlayerHudRuntime.RestoreStack((IntPtr)1,(IntPtr)2,(IntPtr)3,(IntPtr)4,(window,previous)=>
            {
                int w=window.ToInt32();if(!visible.Contains(w))return false;
                Assert.Contains(previous.ToInt32(),visible);
                z.Remove(w);z.Insert(z.IndexOf(previous.ToInt32())+1,w);return true;
            });
            Assert.Equal(new[]{1,2,3,4}.Where(visible.Contains),z.Where(visible.Contains));
        }
    }

    [Fact]
    public void EveryInitialPresentationOrderRestoresGaugesAboveTheChassis()
    {
        var orders = new[] { new[]{2,3,4}, new[]{2,4,3}, new[]{3,2,4}, new[]{3,4,2}, new[]{4,2,3}, new[]{4,3,2} };
        foreach (var order in orders)
        {
            // Model ShowWindow raising a newly presented owned window, including an
            // asynchronously rasterized resource surface arriving after its siblings.
            var z = new List<int> { 1, 2, 3, 4 }; var visible = new HashSet<int> { 1 };
            foreach (var shown in order)
            {
                visible.Add(shown); z.Remove(shown); z.Insert(0, shown);
                PlayerHudRuntime.RestoreStack((IntPtr)1, (IntPtr)2, (IntPtr)3, (IntPtr)4, (window, previous) =>
                {
                    var w = window.ToInt32(); if (!visible.Contains(w)) return false;
                    z.Remove(w); z.Insert(z.IndexOf(previous.ToInt32()) + 1, w); return true;
                });
                if (visible.Contains(3) && visible.Contains(4)) Assert.True(z.IndexOf(3) < z.IndexOf(4));
            }
            Assert.Equal(new[]{1,2,3,4}, z);
        }
    }

    [Fact]
    public void SegmentedShieldRingTracksShieldIndependentlyOfMp()
    {
        RuntimeFontCatalog.Configure(FindRoot());
        var state = new PlayerHudState(); state.Receive(PlayerHudStateTests.Encode(PlayerHudStateTests.Full()), 1);
        var value = state.Snapshot.Vitals with { ShieldPresent = true, ShieldReady = true, Shield = 400, ShieldMax = 400, Mp = 0 };
        var assets = PlayerInfoSvgAssetContract.LoadProductionEmbedded(minimumRaster:false);
        var plan = PlayerInfoRasterPlanner.Create(assets, new Rectangle(0,0,1024,576), 1);
        using var batch = new PlayerInfoSvgRasterizer().Bake(plan, CancellationToken.None);
        Bitmap Draw(PlayerHudVitals v)
        {
            var model = new PlayerInfoAnimationModel(); model.ApplyProduction(v);
            using var widget = new PlayerInfoWidget(assets, model) { LiveVitals = v };
            var image = new Bitmap(plan.TightPhysicalBounds.Width, plan.TightPhysicalBounds.Height, PixelFormat.Format32bppPArgb);
            widget.Paint(image, batch, plan); return image;
        }
        using var fullShieldEmptyMp = Draw(value);
        using var fullBoth = Draw(value with { Mp = value.MpMax });
        using var emptyShieldFullMp = Draw(value with { Mp = value.MpMax, Shield = 0 });
        var changed = 0; var cyan = 0;
        for (var y = 475; y < 554; y++) for (var x = 0; x < 84; x++)
        {
            var dx=x-(37.75+PlayerHudResourceLayout.HpOffsetX);var dy=y-514.65;
            var radius=Math.Sqrt(dx*dx+dy*dy);
            if(radius<33.7 || radius>39)continue;
            var px = x - plan.TightPhysicalBounds.Left; var py = y - plan.TightPhysicalBounds.Top;
            Assert.Equal(fullShieldEmptyMp.GetPixel(px,py), fullBoth.GetPixel(px,py));
            var pixel = fullBoth.GetPixel(px,py);
            if (pixel != emptyShieldFullMp.GetPixel(px,py))
            {
                changed++;
                // Rim antialiasing and the HP glow also cover edge pixels.
                if (pixel.R < 5 && pixel.G > 80)
                {
                    cyan++;
                    Assert.InRange(Math.Abs(pixel.G - pixel.B), 0, 1);
                }
            }
        }
        Assert.True(changed > 30, "Shield capacity must drive the segmented ring independently of MP");
        Assert.True(cyan > 30, "The shield fill must keep the approved cyan hue");
    }

    [Fact]
    public void FullResourcesRemainQuietAcrossFlashTierDropAndPause()
    {
        RuntimeFontCatalog.Configure(FindRoot());
        var state = new PlayerHudState(); state.Receive(PlayerHudStateTests.Encode(PlayerHudStateTests.Full()), 1);
        var values = state.Snapshot.Vitals with { Hp = 7017, HpMax = 7017, Paused = true, Decorations = true };
        var assets = PlayerInfoSvgAssetContract.LoadProductionEmbedded(minimumRaster:false);
        var plan = PlayerInfoRasterPlanner.Create(assets, new Rectangle(0,0,1920,1080), 1);
        using var batch = new PlayerInfoSvgRasterizer().Bake(plan, CancellationToken.None);
        var model = new PlayerInfoAnimationModel(); model.ApplyProduction(values);
        using var widget = new PlayerInfoWidget(assets, model) { LiveVitals = values };
        Bitmap Paint()
        {
            var image = new Bitmap(plan.TightPhysicalBounds.Width,plan.TightPhysicalBounds.Height,PixelFormat.Format32bppPArgb);
            widget.Paint(image,batch,plan); return image;
        }
        using var before = Paint();
        Assert.False(model.WantsAnimationTick);
        Assert.False(widget.AdvanceLiveDecoration(2100));
        using var animated = Paint();
        Assert.True(DifferentPixels(before,animated,new Rectangle(0,0,before.Width,before.Height)) == 0);
        widget.LiveVitals = values with { Decorations = false };
        Assert.False(widget.AdvanceLiveDecoration(10000));
        using var disabled = Paint();
        Assert.True(DifferentPixels(animated,disabled,new Rectangle(0,0,before.Width,before.Height)) == 0);
        widget.LiveVitals = values with { Hp = 0 };
        Assert.False(widget.AdvanceLiveDecoration(1000));
        widget.LiveVitals = values; widget.ResetLiveClock();
        using var reset = Paint();
        Assert.Equal(0,DifferentPixels(before,reset,new Rectangle(0,0,before.Width,before.Height)));
        if (Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE") == "1")
        {
            var output = Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE_DIR") ?? Path.Combine(FindRoot(),"tmp","player-info-full");
            Directory.CreateDirectory(output);
            before.Save(Path.Combine(output,"hud-hp-motion-frame-000.png"));
            animated.Save(Path.Combine(output,"hud-hp-motion-frame-063.png"));
        }
    }

    [Theory]
    [InlineData("motifs", 0, 50, 100)]
    [InlineData("grid", 0, 5, 11)]
    [InlineData("light", 0, 90, 216)]
    public void EachAuthoredHpClipChangesAndRepeatsItsOwnLoop(string clip, int first, int later, int repeat)
    {
        using var motion = new PlayerHudHpMotion();
        SKColor[] Paint(int frame)
        {
            using var bitmap = new SKBitmap(188,188);
            using var canvas = new SKCanvas(bitmap);
            canvas.Clear(new SKColor(180,0,0)); canvas.Translate(94,94); canvas.Scale(2);
            if (clip == "motifs") motion.DrawMotifs(canvas,frame);
            else if (clip == "grid") motion.DrawGrid(canvas,frame);
            else motion.DrawLight(canvas,frame);
            return bitmap.Pixels;
        }
        var start = Paint(first); var next = Paint(later);
        Assert.True(start.Zip(next,(a,b) => a != b).Count(changed => changed) > 20, clip);
        Assert.Equal(start,Paint(repeat));
    }

    [Fact]
    public void ShieldPlaqueDoesNotMoveCombatReadingsOrLevelAndExperience()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024,576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor,controller,Path.Combine(root,"launcher","web","icons"));
            var packet = PlayerHudStateTests.Full();
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),1));
            using var depleted = new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
            var origin = anchor.PointToScreen(Point.Empty);
            using (var g = Graphics.FromImage(depleted)) bottom.Paint(g,1,origin);
            packet["seq"] = 2; packet["groups"]["vitals"]["shieldPresent"] = false;
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),2));
            using var absent = new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(absent)) bottom.Paint(g,1,origin);
            Assert.Equal(0,DifferentPixels(depleted,absent,new Rectangle(0,504,286,72)));
            var assets=PlayerInfoSvgAssetContract.LoadProductionEmbedded(minimumRaster:false);
            var plan=PlayerInfoRasterPlanner.Create(assets,new Rectangle(0,0,1024,576),1,liveReadouts:true);
            using var batch=new PlayerInfoSvgRasterizer().Bake(plan,CancellationToken.None);
            Bitmap Resources(PlayerHudVitals values)
            {
                var model=new PlayerInfoAnimationModel();model.ApplyProduction(values);
                using var widget=new PlayerInfoWidget(assets,model){LiveVitals=values};
                var result=new Bitmap(plan.TightPhysicalBounds.Width,plan.TightPhysicalBounds.Height,PixelFormat.Format32bppPArgb);
                widget.Paint(result,batch,plan);return result;
            }
            var values=controller.State.Snapshot.Vitals;
            using var noShield=Resources(values);
            using var zeroShield=Resources(values with { ShieldPresent=true });
            using var otherMaximum=Resources(values with { ShieldPresent=true,ShieldMax=values.ShieldMax+1 });
            using var unready=Resources(values with { ShieldReady=false });
            var plaque=Rectangle.Round(PlayerHudResourceLayout.ShieldPlaque);
            plaque.Offset(-plan.TightPhysicalBounds.Left,-plan.TightPhysicalBounds.Top);
            Assert.True(DifferentPixels(noShield,zeroShield,plaque)>500);
            Assert.True(DifferentPixels(zeroShield,unready,plaque)>50);
            // Both shields are empty and show 0%; only the displayed upper limit changes.
            Assert.True(DifferentPixels(zeroShield,otherMaximum,plaque)>5);
        });
    }

    [Fact]
    public void LiveHpSeparatorDoesNotRetainTheAuthoredSmallPercentSign()
    {
        using var rule = SKPath.ParseSvgPathData(PlayerHudHpMotionData.SeparatorPath);
        Assert.InRange(rule.Bounds.Height,0.34f,0.36f);
        Assert.InRange(rule.Bounds.Width,45.19f,45.21f);
        Assert.InRange(rule.Bounds.Top,-0.001f,0.001f);
    }

    [Fact]
    public void ExperiencePercentAndNumbersUseTheSameLevelInterval()
    {
        var state = new PlayerHudState(); state.Receive(PlayerHudStateTests.Encode(PlayerHudStateTests.Full()),1);
        var values = state.Snapshot.Vitals with { Experience=1200000, ExperienceStart=1000000, ExperienceEnd=1400000 };
        var (earned,required) = PlayerHudResourceStyle.LevelExperience(values);
        Assert.Equal("50%",PlayerHudResourceStyle.Percent(earned,required));
        Assert.Equal("200000/400000",PlayerHudResourceStyle.ExperienceReadout(values));
        values = values with { ExperienceEnd=1000000 };
        (earned,required) = PlayerHudResourceStyle.LevelExperience(values);
        Assert.Equal("--",PlayerHudResourceStyle.Percent(earned,required));
        Assert.Equal("1200000",PlayerHudResourceStyle.ExperienceReadout(values));
    }

    [Fact]
    public void OverflowExperienceClampsOnlyTheGaugePercentage()
    {
        var state = new PlayerHudState(); state.Receive(PlayerHudStateTests.Encode(PlayerHudStateTests.Full()),1);
        var values = state.Snapshot.Vitals with { Level=40, Experience=40000000, ExperienceStart=30075233, ExperienceEnd=33280500 };
        Assert.Equal("100%",PlayerHudResourceStyle.ExperiencePercent(values));
        Assert.Equal(40000000,values.Experience);
        var (earned,required)=PlayerHudResourceStyle.LevelExperience(values);
        Assert.True(earned>required); // readout retains the authoritative overflow for accounting
        Assert.Contains("9924767",PlayerHudResourceStyle.ExperienceReadout(values));
        Assert.Equal("--",PlayerHudResourceStyle.ExperiencePercent(values with {ExperienceEnd=values.ExperienceStart}));
    }

    [Fact]
    public void PoiseRiskNotchesRemainDistinctWithoutChangingTheBufferGrid()
    {
        RunOnSta(() =>
        {
            var root = FindRoot(); RuntimeFontCatalog.Configure(root);
            using var owner = new Form { ClientSize = new Size(1024,576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            using var controller = new PlayerHudController(_ => true, () => true, action => action());
            using var bottom = new PlayerHudBottomWidget(anchor,controller,Path.Combine(root,"launcher","web","icons"));
            var packet = PlayerHudStateTests.Full();
            packet["groups"]["vitals"]["poise"] = 1;
            packet["groups"]["vitals"]["poiseDetail"] = new JObject { ["threshold"]=0.5, ["hasStaggerBand"]=true, ["phase"]="buffer" };
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),1));
            using var bitmap = new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
            using (var g=Graphics.FromImage(bitmap)) bottom.Paint(g,1,anchor.PointToScreen(Point.Empty));
            packet["seq"]=2;packet["groups"]["vitals"]["poiseDetail"]["hasStaggerBand"]=false;
            packet["groups"]["vitals"]["poiseDetail"]["threshold"]=0;
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),2));
            using var noRisk=new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
            using (var g=Graphics.FromImage(noRisk)) bottom.Paint(g,1,anchor.PointToScreen(Point.Empty));
            bool SolidAt(Bitmap image,int x,int y)
            {
                var c=image.GetPixel(x,y); return c.R*0.299+c.G*0.587+c.B*0.114 > 150;
            }
            var bar=PlayerHudResourceLayout.PoiseBar;
            var boundary=bar.Left+bar.Width/2;
            var shapeDifferences = 0;
            for(var y=(int)bar.Bottom-3;y<bar.Bottom;y++) for(var x=(int)bar.Left;x<boundary-2;x++)
                if (SolidAt(bitmap,x,y) != SolidAt(noRisk,x,y)) shapeDifferences++;
            Assert.True(shapeDifferences>15,"Risk notches must survive discarding hue");
            Assert.False(SolidAt(bitmap,(int)boundary,(int)bar.Top+4));
            var buffer=Rectangle.FromLTRB((int)Math.Ceiling(boundary+3),(int)bar.Top,(int)bar.Right,(int)Math.Ceiling(bar.Bottom));
            Assert.Equal(0,DifferentPixels(bitmap,noRisk,buffer));
        });
    }

    [Fact]
    public void DetailsEntryIsSeparateFromSkillActionsAndUsesOnlyLocalSnapshotDetails()
    {
        RunOnSta(() =>
        {
            var root=FindRoot();RuntimeFontCatalog.Configure(root);
            using var owner=new Form { ClientSize=new Size(1024,576) };
            using var anchor=new Panel { Dock=DockStyle.Fill };
            owner.Controls.Add(anchor);owner.CreateControl();anchor.CreateControl();
            var sent=new List<JObject>();
            using var controller=new PlayerHudController(raw=>{sent.Add(JObject.Parse(raw.TrimEnd('\0')));return true;},()=>true,action=>action());
            controller.TakeUiData("pi:"+PlayerHudStateTests.Encode(PlayerHudStateTests.Full()));sent.Clear();
            using var bottom=new PlayerHudBottomWidget(anchor,controller,Path.Combine(root,"launcher","web","icons"));
            using var resourceTooltip=new PlayerHudResourceTooltip(anchor,controller);
            var details=PlayerHudBottomWidget.DetailsRect;
            Assert.True(PlayerHudBottomWidget.DetailsFace.Top>=518.05f);
            Assert.True(PlayerHudBottomWidget.DetailsFace.Bottom<=527.15f);
            Assert.True(details.Contains(PlayerHudBottomWidget.DetailsFace));
            using(var source=new MemoryStream(PlayerHudArtData.Get("skill-panel")))
            {
                XNamespace svg="http://www.w3.org/2000/svg";
                var stripe=XDocument.Load(source).Descendants(svg+"path").Single(p=>(string)p.Attribute("fill")=="url(#g2)");
                var points=System.Text.RegularExpressions.Regex.Matches((string)stripe.Attribute("d"),@"-?\d+(?:\.\d+)?")
                    .Select(m=>float.Parse(m.Value,System.Globalization.CultureInfo.InvariantCulture)).ToArray();
                var outline=PlayerHudBottomWidget.DetailsOutline;
                for(var i=0;i<4;i++)
                {
                    Assert.Equal(points[i*2]+592.9f,outline[i].X,3);
                    Assert.Equal(points[i*2+1]+528.9f,outline[i].Y,3);
                }
            }
            for(var i=0;i<12;i++)
            {
                Assert.False(details.IntersectsWith(PlayerHudBottomWidget.SkillRect(i)));
                Assert.False(details.IntersectsWith(PlayerHudBottomWidget.UnequipRect(i)));
            }
            var origin=anchor.PointToScreen(Point.Empty);
            var at=new MouseEventArgs(MouseButtons.Left,1,origin.X+(int)(details.Left+details.Width/2),origin.Y+(int)(details.Top+details.Height/2),0);
            bottom.OnMouseEvent(at,MouseEventKind.Move);
            bottom.OnMouseEvent(at,MouseEventKind.Down);bottom.OnMouseEvent(at,MouseEventKind.Up);bottom.OnMouseEvent(at,MouseEventKind.Click);
            Assert.Empty(sent);
            Assert.Equal("player-hud-resources",resourceTooltip.Widget.ActiveDocument.Owner);
            Assert.Equal(details.X,resourceTooltip.Widget.ActiveDocument.AnchorRect.Value.X);
            Assert.False(bottom.TryHitTest(new Point(origin.X+266,origin.Y+560)));
            Assert.False(bottom.TryHitTest(new Point(origin.X+910,origin.Y+522)));
        });
    }

    [Fact]
    public void FullMpAndPoiseFollowTheSameTenSlantedColumns()
    {
        RunOnSta(() =>
        {
            var root=FindRoot();RuntimeFontCatalog.Configure(root);
            using var owner=new Form { ClientSize=new Size(1920,1080) };
            using var anchor=new Panel { Dock=DockStyle.Fill };
            owner.Controls.Add(anchor);owner.CreateControl();anchor.CreateControl();
            using var controller=new PlayerHudController(_=>true,()=>true,action=>action());
            var packet=PlayerHudStateTests.Full();packet["groups"]["vitals"]["mp"]=new JArray(600,600);
            packet["groups"]["vitals"]["poise"]=1;
            packet["groups"]["vitals"]["poiseDetail"]=new JObject{["threshold"]=0,["hasStaggerBand"]=false,["phase"]="buffer"};
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),1));
            using var bottom=new PlayerHudBottomWidget(anchor,controller,Path.Combine(root,"launcher","web","icons"));
            using var bitmap=new Bitmap(1920,1080,PixelFormat.Format32bppPArgb);
            var assets=PlayerInfoSvgAssetContract.LoadProductionEmbedded(minimumRaster:false);
            var plan=PlayerInfoRasterPlanner.Create(assets,new Rectangle(0,0,1920,1080),1,liveReadouts:true);
            using var batch=new PlayerInfoSvgRasterizer().Bake(plan,CancellationToken.None);
            var model=new PlayerInfoAnimationModel();model.ApplyProduction(controller.State.Snapshot.Vitals);
            using var widget=new PlayerInfoWidget(assets,model){LiveVitals=controller.State.Snapshot.Vitals};
            using var resources=new Bitmap(plan.TightPhysicalBounds.Width,plan.TightPhysicalBounds.Height,PixelFormat.Format32bppPArgb);
            widget.Paint(resources,batch,plan);
            using(var g=Graphics.FromImage(bitmap))
            { bottom.Paint(g,1,anchor.PointToScreen(Point.Empty));g.DrawImageUnscaled(resources,plan.TightPhysicalBounds.Location); }
            List<(int Start,int End)> Runs(RectangleF bar,bool mp)
            {
                var scale=1080f/576;var result=new List<(int,int)>();var start=-1;
                var y=(int)((bar.Top+bar.Height/2)*scale);
                for(var x=(int)(bar.Left*scale)-2;x<(bar.Right*scale)+3;x++)
                {
                    var p=bitmap.GetPixel(x,y);
                    var filled=mp ? p.G>160&&p.B>160&&p.R+p.G+p.B>450 : p.R>180&&p.G>130&&p.B<100;
                    if(filled&&start<0)start=x;
                    if(!filled&&start>=0){result.Add((start,x-1));start=-1;}
                }
                return result;
            }
            var blue=Runs(PlayerHudResourceLayout.MpBar,true);var yellow=Runs(PlayerHudResourceLayout.PoiseBar,false);
            Assert.Equal(10,blue.Count);Assert.Equal(10,yellow.Count);
            var expectedOffset=(PlayerHudResourceLayout.PoiseBar.Left-PlayerHudResourceLayout.MpBar.Left)*1080/576;
            Assert.Equal(new RectangleF(120.2f,540.6f,152,8.5f),PlayerHudResourceLayout.MpBar);
            Assert.Equal(new RectangleF(115.34f,552,152,8),PlayerHudResourceLayout.PoiseBar);
            Assert.True(PlayerHudResourceLayout.ShieldPlaque.Bottom<PlayerHudResourceLayout.MpBar.Top);
            for(var i=0;i<10;i++)
            { Assert.InRange(Math.Abs(yellow[i].Start-blue[i].Start-expectedOffset),0,2.5f);Assert.InRange(Math.Abs(yellow[i].End-blue[i].End-expectedOffset),0,2.5f); }
        });
    }

    private static int DifferentPixels(Bitmap a, Bitmap b, Rectangle area)
    {
        var result = 0;
        for (var y = area.Top; y < area.Bottom; y++) for (var x = area.Left; x < area.Right; x++)
            if (a.GetPixel(x,y) != b.GetPixel(x,y)) result++;
        return result;
    }

    [Fact]
    public void HotkeyCaptionsStayInTheirSlotAndSpaceAliasesDoNotChangeTheBinding()
    {
        RunOnSta(() =>
        {
            var root=FindRoot();RuntimeFontCatalog.Configure(root);
            using var owner=new Form { ClientSize=new Size(1024,576) };
            using var anchor=new Panel { Dock=DockStyle.Fill };
            owner.Controls.Add(anchor);owner.CreateControl();anchor.CreateControl();
            using var controller=new PlayerHudController(_=>true,()=>true,action=>action());
            using var bottom=new PlayerHudBottomWidget(anchor,controller,Path.Combine(root,"launcher","web","icons"));
            var packet=PlayerHudStateTests.Full();
            packet["groups"]["loadout"]["skills"][0]["keyLabel"]="";
            Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),1));
            using var blank=new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
            var origin=anchor.PointToScreen(Point.Empty);
            using(var g=Graphics.FromImage(blank))bottom.Paint(g,1,origin);
            var caption=Rectangle.Ceiling(PlayerHudBottomWidget.HotkeyRect(PlayerHudBottomWidget.SkillRect(0)));
            Bitmap first=null;
            try
            {
                var sequence=2;
                foreach(var raw in new[]{"Spacebar","空格","Ctrl+Shift+F12"})
                {
                    packet["seq"]=sequence;packet["groups"]["loadout"]["skills"][0]["keyLabel"]=raw;
                    Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(packet),sequence++));
                    Assert.Equal(raw,controller.State.Snapshot.Loadout.Skills[0].Hotkey);
                    using var painted=new Bitmap(1024,576,PixelFormat.Format32bppPArgb);
                    using(var g=Graphics.FromImage(painted))bottom.Paint(g,1,origin);
                    var changes=0;
                    for(var y=530;y<576;y++)for(var x=590;x<640;x++)
                        if(painted.GetPixel(x,y)!=blank.GetPixel(x,y))
                        { Assert.True(caption.Contains(x,y),"Hotkey ink escaped its slot caption");changes++; }
                    Assert.True(changes>20);
                    if(raw=="Spacebar") first=(Bitmap)painted.Clone();
                    else if(raw=="空格")Assert.Equal(0,DifferentPixels(first,painted,caption));
                }
            }
            finally { first?.Dispose(); }
        });
    }

    private static string FindRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null && !File.Exists(Path.Combine(directory.FullName, "fonts", "fonts.xml"))) directory = directory.Parent;
        Assert.NotNull(directory); return directory.FullName;
    }
    private static void RunOnSta(Action body)
    {
        Exception failure = null;
        var worker = new Thread(() => { try { body(); } catch (Exception ex) { failure = ex; } });
        worker.SetApartmentState(ApartmentState.STA); worker.Start();
        Assert.True(worker.Join(TimeSpan.FromSeconds(45)), "HUD verification did not complete");
        if (failure != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    [Theory]
    [InlineData("switch", 1024, 576)]
    [InlineData("weapon", 1024, 576)]
    [InlineData("switch", 1920, 1080)]
    [InlineData("weapon", 1920, 1080)]
    public void CooldownStaysVisibleOverTheSwitchDotsAndWeaponArt(string kind, int width, int height)
    {
        Exception failure = null;
        var worker = new Thread(() =>
        {
            try
            {
                var directory = new DirectoryInfo(AppContext.BaseDirectory);
                while (directory != null && !File.Exists(Path.Combine(directory.FullName, "fonts", "fonts.xml"))) directory = directory.Parent;
                Assert.NotNull(directory);
                RuntimeFontCatalog.Configure(directory.FullName);
                using var owner = new Form { ClientSize = new Size(width, height) };
                using var anchor = new Panel { Dock = DockStyle.Fill };
                owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
                using var controller = new PlayerHudController(_ => true, () => true, action => action());
                var data = PlayerHudStateTests.Full();
                data["groups"]["combat"]["mode"] = "手枪";
                Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(data), 1));
                using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(directory.FullName, "launcher", "web", "icons"));
                using var ready = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
                using var cooling = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
                var origin = anchor.PointToScreen(Point.Empty);
                using (var g = Graphics.FromImage(ready)) bottom.Paint(g, 1, origin);
                data["seq"] = 2;
                data["groups"]["cooldowns"][kind == "switch" ? 17 : 0] = new JArray(0, 10, 30);
                Assert.True(controller.State.Receive(PlayerHudStateTests.Encode(data), 2));
                using (var g = Graphics.FromImage(cooling)) bottom.Paint(g, 1, origin);
                var rect = kind == "switch" ? PlayerHudBottomWidget.SwitchRect : PlayerHudBottomWidget.WeaponRect;
                var scale = height / 576f;
                long brightBefore = 0, brightAfter = 0;
                for (var y = (int)((rect.Top + 4) * scale); y < (int)((rect.Top + 15) * scale); y++)
                for (var x = (int)((rect.Left + 3) * scale); x < (int)((rect.Right - 3) * scale); x++)
                {
                    var a = ready.GetPixel(x, y); var b = cooling.GetPixel(x, y);
                    if (a.R + a.G + a.B < 400) continue;
                    brightBefore += a.R + a.G + a.B;
                    brightAfter += b.R + b.G + b.B;
                }
                Assert.True(brightBefore > 1000, kind + " must have visible authored foreground");
                Assert.True(brightAfter < brightBefore * 0.65, kind + " foreground hides the cooldown shade");
                if (kind == "switch")
                {
                    var strip=PlayerHudBottomWidget.CooldownTrackRect(rect);
                    Assert.False(strip.IntersectsWith(PlayerHudBottomWidget.HotkeyRect(rect)));
                    var elapsed = cooling.GetPixel((int)((strip.Left + 2) * scale), (int)((strip.Top + 1) * scale));
                    var remaining = cooling.GetPixel((int)((strip.Right - 2) * scale), (int)((strip.Top + 1) * scale));
                    Assert.True(elapsed.R + elapsed.G > remaining.R + remaining.G + 150, kind + " needs a readable progress strip");
                }
                else
                {
                    var horizonY = (int)Math.Round((rect.Top + 1 + (rect.Height - 2) * (1 - 10 / 30.0)) * scale);
                    var horizon = cooling.GetPixel((int)((rect.Left + 4) * scale), horizonY);
                    var readyPixel = ready.GetPixel((int)((rect.Left + 4) * scale), horizonY);
                    Assert.True(horizon.R > readyPixel.R + 40 && horizon.G > readyPixel.G + 30, "weapon cooldown uses the unified amber horizon line");
                }
            }
            catch (Exception ex) { failure = ex; }
        });
        worker.SetApartmentState(ApartmentState.STA); worker.Start();
        Assert.True(worker.Join(TimeSpan.FromSeconds(45)), "Cooldown render did not complete");
        if (failure != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    [Theory]
    [InlineData(1024, 576)]
    [InlineData(1920, 1080)]
    [InlineData(2560, 1440)]
    [InlineData(1024, 576, true)]
    [InlineData(1920, 1080, true)]
    [InlineData(1024, 576, false, false)]
    [InlineData(1920, 1080, false, false)]
    [InlineData(1024, 576, false, true, true)]
    [InlineData(1920, 1080, false, true, true)]
    [InlineData(1024, 576, false, true, false, true)]
    [InlineData(1920, 1080, false, true, false, true)]
    public void FullHudPaintsAtActualPhysicalSizeAndLeavesGameplaySpaceTransparent(int width, int height, bool overflow = false, bool shield = true, bool longReadings = false, bool depleted = false)
    {
        Exception failure = null;
        var worker = new Thread(() =>
        {
            try { Render(width, height, overflow, shield, longReadings, depleted); } catch (Exception ex) { failure = ex; }
        });
        worker.SetApartmentState(ApartmentState.STA); worker.Start();
        Assert.True(worker.Join(TimeSpan.FromSeconds(45)), "HUD render did not complete");
        if (failure != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    [Theory]
    [InlineData(1024,576,0)]
    [InlineData(1024,576,750)]
    [InlineData(1600,900,0)]
    [InlineData(1600,900,750)]
    public void ResourceWarningsComposeWithRealIconsAndCooldownAtSupportedSizes(int width,int height,int warningClock)
        => RunOnSta(() => Render(width,height,false,true,false,false,true,warningClock));

    [Fact]
    public void RepeatedAuthoritativePaintsCarryDueAnimationWithoutExtraSubmissions()
    {
        RunOnSta(() =>
        {
            RuntimeFontCatalog.Configure(FindRoot());
            using var owner = new Form { ClientSize = new Size(1024,576), Location = new Point(-20000,-20000), StartPosition = FormStartPosition.Manual };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.Show();
            var state = new PlayerHudState();
            var packet = PlayerHudStateTests.Full();
            packet["groups"]["vitals"]["hp"] = new JArray(1000,1000);
            packet["groups"]["vitals"]["mp"] = new JArray(1000,1000);
            Assert.True(state.Receive(PlayerHudStateTests.Encode(packet), 1));
            using var surface = PlayerInfoSplitSurface.CreateLive(owner,anchor,state);
            surface.SetReady();
            PumpUntil(() => surface.Counters.CommitSuccessCount > 0);
            var type = typeof(PlayerInfoSplitSurface);
            const BindingFlags instance = BindingFlags.Instance | BindingFlags.NonPublic;
            var widget = (PlayerInfoWidget)type.GetProperty("Widget",instance).GetValue(surface);
            var dispatchPaint = type.GetMethod("RenderPostedOnUiThread",instance);
            var previousClock = type.GetField("_lastAnimationTimestamp",instance);
            var before = surface.Counters;
            int initialGauge = widget.VisualState.Hp.CurrentVirtualFrame;
            // Deliver only the posted authority paints. WM_TIMER never runs during this burst.
            // Backdate the first tick to model an existing UI stall. Subsequent updates stay
            // inside a logical frame so the decoration cannot request a second presentation.
            for (int i=0;i<8;i++)
            {
                packet["seq"] = i+2;
                packet["groups"]["vitals"]["hp"] = new JArray(200-i,1000);
                Assert.True(state.Receive(PlayerHudStateTests.Encode(packet), i+2));
                if(i==0) previousClock.SetValue(surface, Stopwatch.GetTimestamp() - Stopwatch.Frequency/5);
                dispatchPaint.Invoke(surface,null);
                Assert.Equal((double)(200-i),widget.VisualState.Hp.ClampedCurrent);
            }
            Assert.True(widget.VisualState.Hp.CurrentVirtualFrame > initialGauge);
            if(!PlayerHudMotionSettings.ReducedMotion) Assert.True(widget.LiveFrame >= 5);
            Assert.Equal(8L, surface.Counters.RepaintRequestCount - before.RepaintRequestCount);
            Assert.Equal(8L, surface.Counters.CommitSuccessCount - before.CommitSuccessCount);
        });
    }

    [Fact]
    public void ResourceOnlyDeltaReachesTheLiveMpSurfaceWithoutAVitalChange()
    {
        RunOnSta(() =>
        {
            RuntimeFontCatalog.Configure(FindRoot());
            using var owner = new Form { ClientSize = new Size(1024, 576) };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
            var state = new PlayerHudState(); var initial = PlayerHudStateTests.Full();
            initial["groups"]["resources"] = PlayerHudResourceHintsTests.Hints();
            Assert.True(state.Receive(PlayerHudStateTests.Encode(initial), 1));
            using var surface = PlayerInfoSplitSurface.CreateLive(owner, anchor, state);
            var widget = (PlayerInfoWidget)typeof(PlayerInfoSplitSurface).GetProperty("Widget", BindingFlags.Instance | BindingFlags.NonPublic).GetValue(surface);
            Assert.Equal(0, widget.Denial.MpAlpha);
            initial["seq"] = 2;
            initial["groups"]["resources"]["feedback"] = new JObject { ["serial"] = 1, ["kind"] = "skill", ["slot"] = 1, ["reason"] = "mp" };
            Assert.True(state.Receive(PlayerHudStateTests.Encode(initial), 2));
            Assert.True(widget.Denial.MpAlpha > 0);
            surface.Suspend(); Assert.Equal(0, widget.Denial.MpAlpha);
        });
    }

    private static void Render(int width, int height, bool overflow, bool shield, bool longReadings, bool depleted, bool warnings = false, int warningClock = 100)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null && !File.Exists(Path.Combine(directory.FullName, "fonts", "fonts.xml"))) directory = directory.Parent;
        Assert.NotNull(directory);
        var root = directory.FullName;
        RuntimeFontCatalog.Configure(root);
        using var owner = new Form { ClientSize = new Size(width, height), StartPosition = FormStartPosition.Manual, Location = new Point(0, 0) };
        using var anchor = new Panel { Dock = DockStyle.Fill };
        owner.Controls.Add(anchor); owner.CreateControl(); anchor.CreateControl();
        using var controller = new PlayerHudController(_ => true, () => true, action => action());
        var data = PlayerHudStateTests.Full(); var groups = data["groups"];
        groups["vitals"]["name"] = "铁皮突击队长";
        groups["vitals"]["level"] = 42; groups["vitals"]["hp"] = new JArray(8250, 12800);
        groups["vitals"]["mp"] = new JArray(4150, 10000); groups["vitals"]["shield"] = new JArray(1600, 2400);
        groups["vitals"]["shieldPresent"] = shield;
        groups["vitals"]["poiseDetail"] = new JObject { ["threshold"] = 0.2928932188, ["hasStaggerBand"] = true, ["phase"] = "buffer" };
        if (overflow)
        {
            groups["vitals"]["hp"] = new JArray(1400, 1000); groups["vitals"]["mp"] = new JArray(1750, 1000);
            groups["vitals"]["shield"] = new JArray(250, 1000);
            groups["vitals"]["poise"] = 0.35;
            groups["vitals"]["poiseDetail"] = new JObject { ["threshold"] = 0.6464466094, ["hasStaggerBand"] = true, ["phase"] = "stagger" };
            groups["vitals"]["name"] = "溢出恢复与护盾衰减";
        }
        if (longReadings)
        {
            groups["vitals"]["hp"] = new JArray(7017,7017); groups["vitals"]["mp"] = new JArray(1206,4634);
            groups["vitals"]["shield"] = new JArray(8355,8355); groups["vitals"]["poise"] = 1;
            groups["vitals"]["level"] = 99;
            groups["vitals"]["sp"] = 2515;
            groups["vitals"]["experience"] = new JArray(123456789,100000000,150000000);
            groups["vitals"]["poiseDetail"]["threshold"] = 0.5;
        }
        if (depleted)
        {
            groups["vitals"]["hp"]=new JArray(0,7017);groups["vitals"]["mp"]=new JArray(0,4634);
            groups["vitals"]["shield"]=new JArray(0,8355);groups["vitals"]["poise"]=0;
            groups["vitals"]["poiseDetail"]["phase"]="down";
            groups["vitals"]["level"]=99;
        }
        groups["combat"]["mode"] = "长枪副武器"; groups["combat"]["ammo"] = new JArray("75", "4", "1", "6");
        var skills = XDocument.Load(Path.Combine(root, "data", "skills", "skills.xml")).Descendants("Skill")
            .Where(s => !string.IsNullOrWhiteSpace((string)s.Element("Name"))).Take(12).Select(s => (string)s.Element("Name")).ToArray();
        for (var i = 0; i < 12; i++)
        {
            groups["loadout"]["skills"][i]["skillKey"] = skills[i]; groups["loadout"]["skills"][i]["iconKey"] = skills[i];
            groups["loadout"]["skills"][i]["keyLabel"]=new[]{"Spacebar","U","I","O","P","L","H","G","C","B","N","M"}[i];
            groups["cooldowns"][i + 1] = new JArray(i % 3 == 0 ? 0 : 1, 4 + i, 30);
        }
        var drugs = new[] { "普通hp药剂", "普通mp药剂", "普通hp药剂", "普通mp药剂" };
        for (var i = 0; i < 4; i++) { groups["loadout"]["drugs"][i]["name"] = drugs[i]; groups["loadout"]["drugs"][i]["icon"] = drugs[i]; }
        if(longReadings)
            for(var i=0;i<4;i++)groups["loadout"]["drugs"][i]["count"]=new[]{9999,41006,int.MaxValue,1}[i];
        groups["cooldowns"][0] = new JArray(0, 10, 30);
        groups["cooldowns"][17] = new JArray(0, 10, 30);
        groups["cooldowns"][1]=new JArray(0,60,360);
        groups["cooldowns"][13]=new JArray(0,0,240);
        if(longReadings)
            for(var i=13;i<17;i++)groups["cooldowns"][i]=new JArray(1,0,240);
        groups["buffs"]=new JArray(
            new JObject{["id"]="1:example-a",["timed"]=true,["total"]=300,["remaining"]=270},
            new JObject{["id"]="1:example-b",["timed"]=true,["total"]=300,["remaining"]=150},
            new JObject{["id"]="1:example-c",["timed"]=true,["total"]=300,["remaining"]=60},
            new JObject{["id"]="1:example-d",["timed"]=false,["total"]=0,["remaining"]=0});
        var buffNames = new[] { "霸体减伤", "铁布衫", "蜘蛛网", "兴奋剂" };
        var buffDescriptions = new[] { "降低受到的伤害；同类减伤取最强效果。", "提高防御力；同类防御倍率取最强效果。", "蛛网影响下的行动限制。", "提高空手攻击力和移动速度，在本场景内有效。" };
        for (var i=0;i<4;i++) groups["buffs"][i]["info"]=new JObject {
            ["name"]=buffNames[i], ["description"]=buffDescriptions[i], ["polarity"]=i==2?"harm":"benefit", ["stacks"]=0 };
        groups["vitals"]["shieldDetail"] = PlayerHudResourceFactsTests.Shield(depleted?"health":"waiting");
        groups["vitals"]["shieldDetail"]["strength"] = longReadings?99999999:8355;
        groups["vitals"]["poiseVisual"] = new JObject{["airborne"]=false,["rigid"]=false,["down"]=false};
        if (warnings)
        {
            groups["vitals"]["mp"] = new JArray(0,10000);
            groups["combat"]["mode"] = "兵器";
            groups["resources"] = PlayerHudResourceHintsTests.Hints("last", "mp");
            groups["resources"]["switchBlocked"] = true;
            for (var i=0;i<12;i++)
            {
                groups["resources"]["skills"][i] = new JObject{["state"]=i%3==0?"ready":i%3==1?"last":"blocked",["reason"]=i%3==0?"":"mp"};
                var icon = new[] { "闪现", "铁布衫", "小跳" }[i/3%3];
                groups["loadout"]["skills"][i]["iconKey"] = icon;
                groups["loadout"]["skills"][i]["skillKey"] = icon;
                groups["cooldowns"][i+1] = i>=9 ? new JArray(0,24,60) : new JArray(1,0,0);
            }
            groups["resources"]["drugs"][0] = new JObject{["state"]="blocked",["reason"]="item"};
            groups["loadout"]["drugs"][0]["count"] = 250;
            groups["resources"]["drugs"][1] = new JObject{["state"]="last",["reason"]="item"};
            groups["resources"]["weapon"] = new JObject{["state"]="blocked",["reason"]="item"};
        }
        controller.TakeUiData("pi:"+PlayerHudStateTests.Encode(data));
        Assert.NotNull(controller.State.Snapshot);
        using var bottom = new PlayerHudBottomWidget(anchor, controller, Path.Combine(root, "launcher", "web", "icons"));
        using var buffs = new PlayerHudBuffWidget(anchor, controller); buffs.Tick(400);
        if (warnings)
        {
            data["seq"]=2;
            groups["resources"]["feedback"] = new JObject{["serial"]=1,["kind"]="skill",["slot"]=3,["reason"]="mp"};
            controller.TakeUiData("pi:"+PlayerHudStateTests.Encode(data)); bottom.Tick(warningClock);
        }
        using var canvas = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
        var origin = anchor.PointToScreen(Point.Empty);
        using (var graphics = Graphics.FromImage(canvas))
        {
            graphics.Clear(Color.Transparent);
            bottom.Paint(graphics, 1, origin);
            var assets = PlayerInfoSvgAssetContract.LoadProductionEmbedded(minimumRaster: false);
            var plan = PlayerInfoRasterPlanner.Create(assets, new Rectangle(0, 0, width, height), 1, liveReadouts:true);
            using var batch = new PlayerInfoSvgRasterizer().Bake(plan, CancellationToken.None);
            var animation = new PlayerInfoAnimationModel(); animation.ApplyProduction(controller.State.Snapshot.Vitals);
            using var resourceWidget = new PlayerInfoWidget(assets, animation) { LiveVitals = controller.State.Snapshot.Vitals };
            if (warnings)
            {
                resourceWidget.Denial.Observe(controller.State.Snapshot with {Resources=null});
                resourceWidget.Denial.Observe(controller.State.Snapshot); resourceWidget.AdvanceLiveDecoration(100);
            }
            using var resources = new Bitmap(plan.TightPhysicalBounds.Width, plan.TightPhysicalBounds.Height, PixelFormat.Format32bppPArgb);
            resourceWidget.Paint(resources, batch, plan); graphics.DrawImageUnscaled(resources, plan.TightPhysicalBounds.Location);
            buffs.Paint(graphics, 1, origin);
        }
        if (warnings)
        {
            var folder=Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE_DIR");
            if (!string.IsNullOrEmpty(folder))
            {
                Directory.CreateDirectory(folder);
                var name = "hud-resource-warnings-" + width + "-" + warningClock;
                canvas.Save(Path.Combine(folder,name+".png"));
                var warningScale = height / 576f;
                using var strip = canvas.Clone(Rectangle.FromLTRB((int)(302 * warningScale), (int)(526 * warningScale), width, height), PixelFormat.Format32bppPArgb);
                strip.Save(Path.Combine(folder,name+"-strip.png"));
            }
            Assert.Equal(0, canvas.GetPixel(width / 2, height / 2).A);
            return;
        }
        Assert.Equal(0, canvas.GetPixel(width / 2, height / 2).A);
        var scale = height / 576f;
        // The old capture on black hid both the missing chassis and rectangle leaks.
        foreach (var x in new[] { 180, 285, 482, 588, 1000 })
            Assert.Equal(255, canvas.GetPixel((int)(x * scale), (int)(566 * scale)).A);
        foreach (var point in new[] { new Point(5, 472), new Point(77, 474), new Point(250, 489), new Point(250, 500) })
            Assert.Equal(0, canvas.GetPixel((int)(point.X * scale), (int)(point.Y * scale)).A);
        // Four real Buffs occupy the new deck rail, clear of the resource plaque below.
        Assert.True(canvas.GetPixel((int)(120 * scale), (int)(498 * scale)).A > 230);
        int VisibleReadingPixels(RectangleF region)
        {
            var ink = 0;
            for (var y = (int)(region.Top * scale); y < (int)(region.Bottom * scale); y++)
            for (var x = (int)(region.Left * scale); x < (int)(region.Right * scale); x++)
            {
                var pixel = canvas.GetPixel(x, y);
                if (pixel.G > 125 && pixel.B > 125) ink++;
            }
            return ink;
        }
        var shieldDigits = VisibleReadingPixels(new RectangleF(162, 517, 73, 9));
        if (shield) Assert.True(shieldDigits > 12 * scale * scale, "The live shield capacity must appear in its bay");
        else Assert.Equal(0, shieldDigits);
        // Current, maximum and percentage text must remain readable around the new bars.
        foreach (var region in new[] { new RectangleF(20+PlayerHudResourceLayout.HpOffsetX, 522, 35, 10), new RectangleF(180, 527, 54, 13),
            new RectangleF(18+PlayerHudResourceLayout.HpOffsetX, 496, 40, 16), new RectangleF(90, 534, 29, 11) })
            Assert.True(VisibleReadingPixels(region) > 12 * scale * scale, "Resource reading is missing: " + region);
        Assert.False(bottom.TryHitTest(new Point(origin.X + width / 2, origin.Y + height / 2)));
        var bottomTop = PlayerHudBottomWidget.VisibleColdSkills(controller.State.Snapshot).Length > 0 ? 483 : 512;
        Assert.Equal((int)Math.Ceiling((576 - bottomTop) * scale), bottom.ScreenBounds.Height);
        if (longReadings && width==1024)
        {
            // The approved 9.2 px Aero readout sits on a 571.1 baseline and aligns to x=293.
            Assert.Equal("23\u2009456\u2009789 / 50\u2009000\u2009000", PlayerHudResourceStyle.ExperienceGaugeText(controller.State.Snapshot.Vitals));
            Assert.True(VisibleReadingPixels(new RectangleF(91,564,19,8)) > 4, "Missing EXP label at minimum resolution");
            Assert.True(VisibleReadingPixels(new RectangleF(112,564,27,8)) > 7, "Missing level percentage");
            Assert.True(VisibleReadingPixels(new RectangleF(235,564,58,8)) > 20, "Missing right-aligned exact level progress");
        }
        if (Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE") == "1")
        {
            var output = Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE_DIR") ?? Path.Combine(root, "tmp", "player-info-full"); Directory.CreateDirectory(output);
            var suffix = (depleted ? "empty-" : longReadings ? "long-" : overflow ? "overflow-" : !shield ? "no-shield-" : "") + width;
            canvas.Save(Path.Combine(output, "hud-preview-" + suffix + ".png"), ImageFormat.Png);
            using var bright = new Bitmap(width, height, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(bright))
            {
                g.Clear(Color.FromArgb(175, 200, 220));
                using var tile = new SolidBrush(Color.FromArgb(222, 228, 234));
                for (var y = 0; y < height; y += 32) for (var x = 0; x < width; x += 32)
                    if ((x / 32 + y / 32) % 2 == 0) g.FillRectangle(tile, x, y, 32, 32);
                g.DrawImageUnscaled(canvas, 0, 0);
            }
            bright.Save(Path.Combine(output, "hud-bright-" + suffix + ".png"), ImageFormat.Png);
            if(longReadings)
            {
                var buffCrop=Rectangle.FromLTRB(0,0,(int)Math.Ceiling(130*scale),(int)Math.Ceiling(36*scale));
                using var buffPreview=bright.Clone(buffCrop,PixelFormat.Format32bppPArgb);
                buffPreview.Save(Path.Combine(output,"hud-buffs-"+width+".png"),ImageFormat.Png);
                using var tooltip=new PlayerHudResourceTooltip(anchor,controller);
                controller.ShowTooltip(new PlayerHudTarget("resources",0,"",data["epoch"].Value<long>(),0,0,
                    PlayerHudBottomWidget.DetailsRect,controller.Generation));
                using var detailsPreview=(Bitmap)bright.Clone();
                using(var g=Graphics.FromImage(detailsPreview))tooltip.Widget.Paint(g,1,origin);
                var tip=tooltip.Widget.ScreenBounds;tip.Offset(-origin.X,-origin.Y);
                Assert.True(new Rectangle(0,0,width,height).Contains(tip));
                Assert.False(tooltip.Widget.Scrollable);
                using var detailCrop=detailsPreview.Clone(tip,PixelFormat.Format32bppPArgb);
                detailCrop.Save(Path.Combine(output,"hud-resource-details-"+width+".png"),ImageFormat.Png);
                detailsPreview.Save(Path.Combine(output,"hud-with-details-"+width+".png"),ImageFormat.Png);
                controller.HideTooltip();
                using var buffTooltip=new PlayerHudResourceTooltip(anchor,controller,true);
                var buff=controller.State.Snapshot.BuffCards[0];
                controller.ShowTooltip(new PlayerHudTarget("buff",0,buff.Id,data["epoch"].Value<long>(),0,0,
                    PlayerHudBuffWidget.SlotRect(0),controller.Generation));
                using var buffDetails=(Bitmap)bright.Clone();
                using(var g=Graphics.FromImage(buffDetails))buffTooltip.Widget.Paint(g,1,origin);
                var buffTip=buffTooltip.Widget.ScreenBounds;buffTip.Offset(-origin.X,-origin.Y);
                Assert.True(new Rectangle(0,0,width,height).Contains(buffTip));
                using var buffDetailCrop=buffDetails.Clone(Rectangle.Union(buffCrop,buffTip),PixelFormat.Format32bppPArgb);
                buffDetailCrop.Save(Path.Combine(output,"hud-buff-details-"+width+".png"),ImageFormat.Png);
                controller.HideTooltip();
            }
            // Focused preview uses the same production composition at native output size.
            using var strip = new Bitmap(width, (int)Math.Ceiling(108 * scale), PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(strip)) g.DrawImageUnscaled(bright, 0, strip.Height - height);
            strip.Save(Path.Combine(output, "hud-resource-strip-" + suffix + ".png"), ImageFormat.Png);
            using var resourcePreview = new Bitmap((int)Math.Ceiling(300 * scale), strip.Height, PixelFormat.Format32bppPArgb);
            using (var g = Graphics.FromImage(resourcePreview)) g.DrawImageUnscaled(strip, 0, 0);
            resourcePreview.Save(Path.Combine(output, "hud-resources-" + suffix + ".png"), ImageFormat.Png);
            if (longReadings)
            {
                var crop=Rectangle.FromLTRB((int)(592*scale),(int)(508*scale),width,(int)Math.Ceiling(533*scale));
                using var header=bright.Clone(crop,PixelFormat.Format32bppPArgb);
                header.Save(Path.Combine(output,"hud-skill-header-"+width+".png"),ImageFormat.Png);
                var skillCrop=Rectangle.FromLTRB(crop.Left,crop.Top,width,height);
                using var skillStrip=bright.Clone(skillCrop,PixelFormat.Format32bppPArgb);
                skillStrip.Save(Path.Combine(output,"hud-skill-strip-"+width+".png"),ImageFormat.Png);
            }
        }
    }

    [Theory]
    [InlineData(1024,576)]
    [InlineData(1600,900)]
    [InlineData(2560,1440)]
    public void GroupedBuffRendersActivationAndActualCorrections(int width,int height)
    {
        RunOnSta(()=>
        {
            RuntimeFontCatalog.Configure(FindRoot());
            using var owner=new Form {ClientSize=new Size(width,height)};
            using var anchor=new Panel {Dock=DockStyle.Fill};owner.Controls.Add(anchor);owner.CreateControl();anchor.CreateControl();
            using var controller=new PlayerHudController(_=>true,()=>true,action=>action());
            var packet=PlayerHudStateTests.Full();
            packet["groups"]["buffs"]=new JArray(PlayerHudStateTests.DetailedBuff("controller",primary:true,active:true),
                PlayerHudStateTests.DetailedBuff("effect",active:true));
            controller.TakeUiData("pi:"+PlayerHudStateTests.Encode(packet));
            var card=Assert.Single(controller.State.Snapshot.BuffCards);
            using var widget=new PlayerHudBuffWidget(anchor,controller);widget.Tick(400);
            using var tooltip=new PlayerHudResourceTooltip(anchor,controller,true);
            controller.ShowTooltip(new PlayerHudTarget("buff",0,card.Id,1,0,0,
                PlayerHudBuffWidget.SlotRect(0),controller.Generation));
            var origin=anchor.PointToScreen(Point.Empty);
            using var canvas=new Bitmap(width,height,PixelFormat.Format32bppPArgb);
            using(var graphics=Graphics.FromImage(canvas))
            {
                graphics.Clear(Color.Transparent);widget.Paint(graphics,1,origin);tooltip.Widget.Paint(graphics,1,origin);
            }
            Assert.Equal(0,canvas.GetPixel(width/2,height/2).A);
            Assert.True(new Rectangle(origin,owner.ClientSize).Contains(tooltip.Widget.ScreenBounds));
            Assert.False(tooltip.Widget.Scrollable);
            var text=string.Concat(tooltip.Widget.ActiveDocument.Sections.Select(section=>section.PlainText));
            Assert.Contains("爆发中",text);Assert.Contains("空手攻击力：+100",text);Assert.Contains("装备刀锋利度加成：-70",text);
            var folder=Environment.GetEnvironmentVariable("CF7_PLAYER_HUD_CAPTURE_DIR");
            if(!string.IsNullOrEmpty(folder))
            {
                Directory.CreateDirectory(folder);
                using var preview=new Bitmap(width,height,PixelFormat.Format32bppPArgb);
                using(var graphics=Graphics.FromImage(preview))
                {
                    graphics.Clear(Color.FromArgb(55,61,63));graphics.DrawImageUnscaled(canvas,0,0);
                }
                preview.Save(Path.Combine(folder,"hud-wristblade-"+width+".png"),ImageFormat.Png);
            }
        });
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void PlayerHudTooltipsStayInTooltipBandRegardlessOfRegistrationOrder(bool registerMainWidgetsAfterRuntime)
    {
        RunOnSta(()=>
        {
            string root=FindRoot();
            RuntimeFontCatalog.Configure(root);
            using var owner=new Form {ClientSize=new Size(1024,576)};
            using var anchor=new Panel {Dock=DockStyle.Fill};owner.Controls.Add(anchor);owner.CreateControl();anchor.CreateControl();
            using var main=new NativeHudOverlay(owner,anchor);
            using var icons=new CF7Launcher.Guardian.Hud.Loot.LootIconCatalog(Path.Combine(root,"launcher","web","icons"));
            var toast=new CF7Launcher.Guardian.Hud.ToastWidget(anchor);
            var loot=new CF7Launcher.Guardian.Hud.Loot.LootFeedWidget(anchor,icons);
            var notch=new CF7Launcher.Guardian.Hud.NotchWidget(anchor,new CF7Launcher.Guardian.FpsRingBuffer(60),root,()=>{},()=>{},()=>{},_=>{});
            var nativeTooltip=new CF7Launcher.Guardian.Hud.Tooltip.NativeTooltipWidget(anchor,icons);
            var npcMenu=new CF7Launcher.Guardian.Hud.NpcMenuWidget(anchor);
            var guidance=new CF7Launcher.Guardian.Hud.Guidance.NativeGuidanceWidget(anchor,
                CF7Launcher.Guardian.Hud.Guidance.GuidanceCatalog.FromJson(File.ReadAllText(Path.Combine(root,"launcher","data","guidance-catalog.json"))));
            var dialogue=new CF7Launcher.Guardian.Hud.Dialogue.NativeDialogueWidget(anchor);
            var mainWidgets=new CF7Launcher.Guardian.Hud.INativeHudWidget[]{toast,loot,notch,nativeTooltip,npcMenu,guidance,dialogue};

            if(!registerMainWidgetsAfterRuntime)
                foreach(var w in mainWidgets)main.AddWidget(w);

            var controller=new PlayerHudController(_=>true,()=>true,action=>action());
            using var resources=PlayerInfoSplitSurface.CreateLive(owner,anchor,controller.State);
            var runtime=new PlayerHudRuntime(owner,anchor,resources,controller,Path.Combine(root,"launcher","web","icons"),main);

            if(registerMainWidgetsAfterRuntime)
                foreach(var w in mainWidgets)main.AddWidget(w);

            var widgetsField=typeof(NativeHudOverlay).GetField("_widgets",BindingFlags.Instance|BindingFlags.NonPublic);
            var mainList=(List<CF7Launcher.Guardian.Hud.INativeHudWidget>)widgetsField.GetValue(main);
            var bottom=(NativeHudOverlay)typeof(PlayerHudRuntime).GetField("_bottom",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime);
            var buffs=(NativeHudOverlay)typeof(PlayerHudRuntime).GetField("_buffs",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime);
            var bottomList=(List<CF7Launcher.Guardian.Hud.INativeHudWidget>)widgetsField.GetValue(bottom);
            var buffsList=(List<CF7Launcher.Guardian.Hud.INativeHudWidget>)widgetsField.GetValue(buffs);
            var resTooltip=((PlayerHudResourceTooltip)typeof(PlayerHudRuntime).GetField("_resourceTooltip",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime)).Widget;
            var buffTooltip=((PlayerHudResourceTooltip)typeof(PlayerHudRuntime).GetField("_buffTooltip",BindingFlags.Instance|BindingFlags.NonPublic).GetValue(runtime)).Widget;

            Assert.DoesNotContain(resTooltip,bottomList);
            Assert.DoesNotContain(buffTooltip,buffsList);
            int resIdx=mainList.IndexOf(resTooltip);
            int buffIdx=mainList.IndexOf(buffTooltip);
            Assert.True(resIdx>=0 && buffIdx>=0);
            Assert.True(resIdx>mainList.IndexOf(toast) && resIdx>mainList.IndexOf(loot) && resIdx>mainList.IndexOf(notch) && resIdx>mainList.IndexOf(nativeTooltip));
            Assert.True(buffIdx>mainList.IndexOf(toast) && buffIdx>mainList.IndexOf(loot) && buffIdx>mainList.IndexOf(notch) && buffIdx>mainList.IndexOf(nativeTooltip));
            Assert.True(resIdx<mainList.IndexOf(npcMenu) && resIdx<mainList.IndexOf(guidance) && resIdx<mainList.IndexOf(dialogue));
            Assert.True(buffIdx<mainList.IndexOf(npcMenu) && buffIdx<mainList.IndexOf(guidance) && buffIdx<mainList.IndexOf(dialogue));

            runtime.Dispose();
            Assert.DoesNotContain(resTooltip,mainList);
            Assert.DoesNotContain(buffTooltip,mainList);
            resources.BeginShutdown().GetAwaiter().GetResult();
        });
    }
}
