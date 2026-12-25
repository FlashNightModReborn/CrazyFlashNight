using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Xml.Linq;
using CF7Launcher.Bus;
using CF7Launcher.Guardian.HitNumbers;
using CF7Launcher.Guardian.WorldCompositor;
using CF7Launcher.Tasks;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    // Semantic unit-mask channel: F section 0x0B parsing, profile authoring,
    // optional native export binding and the single-packet F5 attachment.
    public sealed class UnitMaskTests
    {
        private const string Wire = "U1|4321|2|99,199,121,241,0,1;299,209,321,251,2,0.5";

        [Theory]
        [InlineData(false, false)]
        [InlineData(false, true)]
        [InlineData(true, false)]
        [InlineData(true, true)]
        public void WeatherHandshakeAdvertisesU1OnlyWithBothCapabilities(bool native, bool exports)
        {
            string wire = WorldCompositorController.FormatWeatherCapabilities(native, exports);
            Assert.Equal(wire.Length - 1, wire.IndexOf('\0'));
            using var doc = System.Text.Json.JsonDocument.Parse(wire[..^1]);
            var message = doc.RootElement;
            Assert.Equal("weather_caps", message.GetProperty("task").GetString());
            Assert.Equal(native, message.GetProperty("native").GetBoolean());
            Assert.Equal(native && exports, message.TryGetProperty("unitMaskVersion", out var version));
            if (native && exports) Assert.Equal(1, version.GetInt32());
        }

        [Fact]
        public void FrameSectionsSliceUnitSectionAfterSceneLights()
        {
            string wire = "F10|20|1\u0001hn\u000230\u0005bullets\u0008chain\u0009light\u000B" + Wire;
            var sections = FrameSections.Parse(wire);
            Assert.Equal(Wire, sections.Units);
            Assert.Equal("light", sections.Lights);
            Assert.Equal("chain", sections.Chains);
            Assert.Equal(sections, FrameSections.Legacy(wire));
            var old = FrameSections.Parse("F10|20|1\x01hn\x09light");
            Assert.Null(old.Units);
            Assert.Equal("light", old.Lights);
        }

        [Fact]
        public void UnitSectionMatchesLegacyForEverySubsetAndDisorder()
        {
            char[] codes = { '\x01', '\x02', '\x03', '\x04', '\x05', '\x06', '\x07', '\x08', '\x09', '\x0B' };
            for (int mask = 0; mask < 1 << codes.Length; mask++)
            {
                var wire = new StringBuilder("F10|20|1");
                for (int i = 0; i < codes.Length; i++)
                    if ((mask & (1 << i)) != 0) { wire.Append(codes[i]); if (i % 2 == 1) wire.Append("p|中"); }
                Assert.Equal(FrameSections.Legacy(wire.ToString()), FrameSections.Parse(wire.ToString()));
            }
            var random = new Random(911);
            for (int test = 0; test < 4000; test++)
            {
                var wire = new StringBuilder("F1|2|1");
                for (int i = 0, n = random.Next(12); i < n; i++)
                {
                    wire.Append(codes[random.Next(codes.Length)]);
                    if (random.Next(2) == 0) wire.Append("x|y");
                }
                Assert.Equal(FrameSections.Legacy(wire.ToString()), FrameSections.Parse(wire.ToString()));
            }
        }

        [Fact]
        public void ParsesBoundedWorldVolumes()
        {
            Assert.True(UnitMaskFrame.TryParse(Wire, out var frame, out string reason), reason);
            Assert.Equal(4321, frame.Frame);
            Assert.Equal(2, frame.Count);
            Assert.Equal(new float[] { 99, 199, 121, 241, 0, 1, 0, 0, 299, 209, 321, 251, 2, .5f, 0, 0 }, frame.Items);
            Assert.True(UnitMaskFrame.TryParse("U1|7|0|", out var empty, out _));
            Assert.Equal(0, empty.Count); Assert.Empty(empty.Items);
            Assert.True(UnitMaskFrame.TryParse("U1|7|1|-50.5,-20,-10,3,3,0", out var negative, out _));
            Assert.Equal(-50.5f, negative.Items[0]);
            var full = "U1|1|64|" + string.Join(";", Enumerable.Range(0, 64).Select(i => $"{i},0,{i + 20},40,1,1"));
            Assert.True(UnitMaskFrame.TryParse(full, out var capped, out _));
            Assert.Equal(64 * UnitMaskFrame.Stride, capped.Items.Length);
        }

        [Theory]
        [InlineData(null, "length")]
        [InlineData("", "length")]
        [InlineData("U2|1|0|", "protocol")]
        [InlineData("U1|-1|0|", "frame")]
        [InlineData("U1|x|0|", "frame")]
        [InlineData("U1|1|65|", "count")]
        [InlineData("U1|1|-1|", "count")]
        [InlineData("U1|1|1|", "missing_unit")]
        [InlineData("U1|1|1|1,2,3,4,0", "fields")]
        [InlineData("U1|1|1|1,2,3,4,0,1,9", "fields")]
        [InlineData("U1|1|1|1,2,3,4,0,1;5,6,7,8,0,1", "extra_unit")]
        [InlineData("U1|1|2|1,2,3,4,0,1", "missing_unit")]
        [InlineData("U1|1|1|1,2,NaN,4,0,1", "number")]
        [InlineData("U1|1|1|1e3,2,3,4,0,1", "number")]
        [InlineData("U1|1|1|5,2,5,4,0,1", "bounds")]
        [InlineData("U1|1|1|1,4,3,4,0,1", "bounds")]
        [InlineData("U1|1|1|1,2,3000000,4,0,1", "bounds")]
        [InlineData("U1|1|1|1,2,3,4,4,1", "class")]
        [InlineData("U1|1|1|1,2,3,4,1.5,1", "class")]
        [InlineData("U1|1|1|1,2,3,4,1,1.2", "heat")]
        [InlineData("U1|1|1|1,2,3,4,1,-0.1", "heat")]
        public void RejectsMalformedPacketsWithoutGuessing(string payload, string expected)
        {
            Assert.False(UnitMaskFrame.TryParse(payload, out var frame, out string reason));
            Assert.Null(frame);
            Assert.Equal(expected, reason);
        }

        [Fact]
        public void PacketUnitsAttachOnlyToTheSameSourceFrameOnce()
        {
            var task = new FrameTask(null, null);
            BulletVisualFrame last = null;
            task.BulletVisualObserved = (frame, x, y, scale) => last = frame;
            var camera = new HitNumberCamera(0, 0, 1);
            BulletVisualFrame Ordinary(int frame) => BulletVisualFrame.Compose(3, frame,
                Array.Empty<BulletVisualInstance>(), Array.Empty<BulletVisualInstance>());
            task.StagePacketUnitMask(Wire);
            task.DispatchProjectileBullets(Ordinary(4321), camera);
            Assert.NotNull(last.Units);
            Assert.Equal(2, last.Units.Count);
            task.DispatchProjectileBullets(Ordinary(4321), camera);
            Assert.Null(last.Units); // consumed by its own packet, never replayed
            task.StagePacketUnitMask(Wire);
            task.DispatchProjectileBullets(Ordinary(4322), camera);
            Assert.Null(last.Units);
            Assert.Equal(1, task.UnitMaskFrameMismatch);
            task.StagePacketUnitMask("U1|4323|1|bad");
            task.DispatchProjectileBullets(Ordinary(4323), camera);
            Assert.Null(last.Units);
            Assert.Equal(1, task.UnitMaskRejected);
            Assert.Equal(1, task.UnitMaskAccepted);
        }

        private static float[] ProfileStyle(string separation, string feather = null, string style = null, string strength = "0.75")
        {
            var doc = XDocument.Load(Path.Combine(VisualAuthoringBoundaryTests.ProjectRoot(), "launcher/tests/Fixtures/NightVision/regression-presets.xml"));
            var effects = doc.Root.Elements("PresetSet").First(s => (string)s.Element("name") == "浅红夜视仪").Element("VisionEffects");
            effects.SetElementValue("UnitSeparation", separation);
            effects.SetElementValue("UnitFeather", feather);
            effects.SetElementValue("UnitStyle", style);
            effects.SetElementValue("UnitStrength", strength);
            string path = Path.GetTempFileName();
            try { doc.Save(path); return NightVisionProfile.Load(path)["浅红夜视仪"].UnitStyle(); }
            finally { File.Delete(path); }
        }

        [Fact]
        public void ProfileAuthoringIsStrictAndOptional()
        {
            Assert.Equal(new float[8], ProfileStyle(null));
            var hot = ProfileStyle("0.6", "4", "whitehot");
            Assert.Equal(.6f, hot[0]); Assert.Equal(4f, hot[1]); Assert.Equal(0f, hot[2]);
            Assert.Equal(.75f * .9f, hot[3], 5);
            var green = ProfileStyle("0.2");
            Assert.Equal(new[] { .2f, NightVisionProfile.DefaultUnitFeather, 0f, 0f, 0f, 0f, 0f, 0f }, green);
            Assert.True(NightVisionProfile.ValidUnitStyle(green) && NightVisionProfile.ValidUnitStyle(hot));
            Assert.Throws<FormatException>(() => ProfileStyle("1.2"));
            Assert.Throws<FormatException>(() => ProfileStyle("-0.1"));
            Assert.Throws<FormatException>(() => ProfileStyle("abc"));
            Assert.Throws<FormatException>(() => ProfileStyle("0.5", "0.2"));
            Assert.Throws<FormatException>(() => ProfileStyle("0.5", "9"));
            Assert.Equal(new float[8], NightVisionProfile.None.UnitStyle());
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { .5f, .2f, 0, 0, 0, 0, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { 0, 3, 0, 0, 0, 0, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { .5f, 3, .5f, 0, 0, 0, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { 0, 0, 0, 0, .4f, 0, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { 0, 0, 0, 0, 0, 0, .2f, 0 }));
            Assert.True(NightVisionProfile.ValidUnitStyle(new float[] { 0, 0, 0, 0, .42f, .72f, .035f, .15f }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { .5f, 3, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[] { .5f, 3, 0, float.NaN, 0, 0, 0, 0 }));
            Assert.False(NightVisionProfile.ValidUnitStyle(new float[3]));
        }

        [Fact]
        public void CurrentAuthoredSeparationFollowsTheTuningPlan()
        {
            var profiles = NightVisionProfile.Load(Path.Combine(VisualAuthoringBoundaryTests.ProjectRoot(), "data/environment/color_engine_preset.xml"));
            foreach (var hot in new[] { "浅红夜视仪", "浅蓝夜视仪" })
            {
                Assert.InRange(profiles[hot].UnitSeparation, .35f, .7f);
                Assert.True(profiles[hot].TagsUnits);
                Assert.True(profiles[hot].UnitHotFloor > 0);
            }
            foreach (var green in new[] { "夜视仪", "浅绿夜视仪" })
            {
                Assert.InRange(profiles[green].UnitSeparation, .1f, .3f);
                Assert.Equal(0, profiles[green].UnitHotFloor);
                Assert.True(profiles[green].TagsUnits);
            }
            foreach (var natural in new[] { "中级夜视仪", "高级夜视仪" })
                Assert.Equal(0, profiles[natural].UnitSeparation); // colour profiles cannot hide a chroma tag
            Assert.Equal(0, profiles["剑圣视觉三阶"].UnitSeparation);
            Assert.Equal(0, profiles["剑圣视觉四阶"].UnitSeparation);
        }

        // Managed stand-ins with the native calling convention: exercise the exact
        // marshaling used against FlashCompositorNative.dll without loading it.
        private static float[] _staged = Array.Empty<float>();
        private static int _stagedCount = -1, _styleCount = -1;
        private static ulong _stagedScene;
        private static int _stagedEpoch, _stagedFrame;
        private static float[] _style = Array.Empty<float>();
        private static int FakeMask(IntPtr handle, IntPtr items, int count, ulong scene, int epoch, int frame)
        {
            _stagedCount = count; _stagedScene = scene; _stagedEpoch = epoch; _stagedFrame = frame;
            _staged = new float[count * 8];
            if (count > 0) Marshal.Copy(items, _staged, 0, _staged.Length);
            return 1;
        }
        private static int FakeStyle(IntPtr handle, IntPtr style, int count)
        {
            _styleCount = count; _style = new float[count];
            Marshal.Copy(style, _style, 0, count);
            return 1;
        }

        [Fact]
        public void MissingExportsDegradeAndPresentExportsMarshalExactly()
        {
            var none = NativeUnitMaskBinding.Resolve(_ => IntPtr.Zero);
            Assert.False(none.Available);
            Assert.True(UnitMaskFrame.TryParse(Wire, out var units, out _));
            var handle = new IntPtr(1);
            Assert.False(none.Stage(handle, units, 5, 1, 4321));
            Assert.False(none.SetStyle(handle, new[] { .5f, 3f, 0, 0, 0, 0, 0, 0 }));
            Assert.False(none.ReadStats(handle, new ulong[8]));
            NativeUnitMaskBinding.UnitMaskDelegate mask = FakeMask;
            NativeUnitMaskBinding.UnitStyleDelegate style = FakeStyle;
            IntPtr maskPtr = Marshal.GetFunctionPointerForDelegate(mask), stylePtr = Marshal.GetFunctionPointerForDelegate(style);
            var half = NativeUnitMaskBinding.Resolve(name => name == NativeUnitMaskBinding.MaskExport ? maskPtr : IntPtr.Zero);
            Assert.False(half.Available); // style export is required alongside the mask export
            var binding = NativeUnitMaskBinding.Resolve(name => name switch {
                NativeUnitMaskBinding.MaskExport => maskPtr,
                NativeUnitMaskBinding.StyleExport => stylePtr,
                _ => IntPtr.Zero });
            Assert.True(binding.Available); Assert.False(binding.StatsAvailable);
            Assert.True(binding.Stage(handle, units, 5, 1, 4321));
            Assert.Equal(2, _stagedCount); Assert.Equal(5ul, _stagedScene);
            Assert.Equal(1, _stagedEpoch); Assert.Equal(4321, _stagedFrame);
            Assert.Equal(units.Items, _staged);
            Assert.False(binding.Stage(handle, units, 0, 1, 4321));
            Assert.False(binding.Stage(IntPtr.Zero, units, 5, 1, 4321));
            Assert.True(binding.SetStyle(handle, new[] { .6f, 4f, 1, .675f, .42f, .72f, .035f, .15f }));
            Assert.Equal(8, _styleCount); Assert.Equal(.675f, _style[3]); Assert.Equal(.15f, _style[7]);
            _styleCount = -1;
            Assert.False(binding.SetStyle(handle, new[] { 1.5f, 4f, 0, 0, 0, 0, 0, 0 }));
            Assert.Equal(-1, _styleCount); // invalid authored style never reaches native
            Assert.False(binding.ReadStats(handle, new ulong[8]));
            GC.KeepAlive(mask); GC.KeepAlive(style);
        }
    }
}
