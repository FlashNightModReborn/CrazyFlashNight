using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Xml.Linq;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    // Current authoring is checked against its declarations. Algorithm calibration
    // stays in fixed inputs; these controls do not generate expected solver output.
    public sealed class VisualAuthoringBoundaryTests
    {
        internal static string ProjectRoot()
        {
            for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
                if (File.Exists(Path.Combine(directory.FullName, "launcher/tests/Fixtures/NightVision/regression-presets.xml")))
                    return directory.FullName;
            throw new InvalidOperationException("Missing visual authoring test inputs");
        }

        internal static Dictionary<string, NightVisionProfile> AssertProfileProjection(string path)
        {
            var declarations = XDocument.Load(path).Root.Elements("PresetSet")
                .Where(set => set.Element("VisionEffects") != null).ToArray();
            var profiles = NightVisionProfile.Load(path);
            Assert.Equal(declarations.Length, profiles.Count);
            // ABI order comes from NightVisionStage::Valid / the native shader,
            // independently of NightVisionProfile.Load's array construction.
            string[] slots = { "EdgeStrength", "EdgeWidth", "EdgeSuppression", "EdgeHalo", "EdgeRadius",
                "Retention", "GlareStrength", "EdgeRed", "EdgeGreen", "EdgeBlue", "GlareThreshold",
                "GainFloor", "RecoverySeconds", "AttackSeconds", "ScanStrength" };
            foreach (var declaration in declarations)
            {
                string name = (string)declaration.Element("name");
                var effects = declaration.Element("VisionEffects");
                var profile = profiles[name];
                float Field(string key) => effects.Element(key) == null ? 0
                    : float.Parse(effects.Element(key).Value, CultureInfo.InvariantCulture);
                Assert.Equal(name, profile.Name);
                Assert.Equal((string)effects.Element("Title"), profile.Title);
                Assert.Equal(Field("UnitStrength"), profile.UnitStrength);
                Assert.Equal(Field("ShadowLift"), profile.ShadowLift);
                Assert.Equal(NightVisionProfile.ReadPhosphor(effects), profile.Phosphor);
                Assert.Equal(Field("UnitSeparation"), profile.UnitSeparation);
                Assert.Equal(effects.Element("UnitFeather") == null ? NightVisionProfile.DefaultUnitFeather : Field("UnitFeather"), profile.UnitFeather);
                Assert.True(NightVisionProfile.ValidUnitStyle(profile.UnitStyle()));
                Assert.Equal(16, profile.Native.Length);
                Assert.Equal(1f, profile.Native[0]);
                Assert.Equal(slots.Select(Field), profile.Native.Skip(1));
                // Every authored table entry must reach the real LUT reader. The
                // historical fixture checks exact pixels and matrix semantics.
                foreach (var preset in declaration.Elements("Preset"))
                {
                    double level = double.Parse(preset.Element("level").Value, CultureInfo.InvariantCulture);
                    var lut = WorldLutBaker.BakeFromXml(path, name, level, 1, out string resolved);
                    Assert.Equal(name, resolved); Assert.NotNull(lut);
                    Assert.Equal(WorldLutBaker.RgbaBytes, lut.Length);
                }
            }
            return profiles;
        }

        [Fact] public void CurrentNightVisionProfilesProjectTheirAuthoredValues()
            => AssertProfileProjection(Path.Combine(ProjectRoot(), "data/environment/color_engine_preset.xml"));

        [Fact] public void AuthorsMayAddProfilesAndChangeStylesAndIntensity()
        {
            var document = XDocument.Load(Path.Combine(ProjectRoot(), "launcher/tests/Fixtures/NightVision/regression-presets.xml"));
            var changed = document.Root.Elements("PresetSet").Single(set => (string)set.Element("name") == "浅红夜视仪");
            changed.Element("VisionEffects").SetElementValue("UnitStyle", "natural");
            changed.Element("VisionEffects").SetElementValue("UnitStrength", ".25");
            changed.Element("VisionEffects").SetElementValue("EdgeStrength", ".37");
            var added = new XElement(changed); added.SetElementValue("name", "作者新增模式552");
            document.Root.Add(added);
            string path = Path.GetTempFileName();
            try
            {
                document.Save(path);
                var profiles = AssertProfileProjection(path);
                Assert.Equal(.25f, profiles["浅红夜视仪"].UnitStrength);
                Assert.Equal(.37f, profiles["作者新增模式552"].Native[1]);
            }
            finally { File.Delete(path); }
        }

        [Theory] [InlineData(false)] [InlineData(true)]
        public void InvalidNightVisionNumbersAndDuplicateIdentitiesStillFail(bool duplicate)
        {
            var document = XDocument.Load(Path.Combine(ProjectRoot(), "launcher/tests/Fixtures/NightVision/regression-presets.xml"));
            var first = document.Root.Element("PresetSet");
            if (duplicate) document.Root.Add(new XElement(first));
            else first.Element("VisionEffects").SetElementValue("EdgeStrength", "NaN");
            string path = Path.GetTempFileName();
            try
            {
                document.Save(path);
                var error = Assert.Throws<FormatException>(() => NightVisionProfile.Load(path));
                Assert.Contains(duplicate ? "identity" : "EdgeStrength", error.Message);
            }
            finally { File.Delete(path); }
        }

        internal static void AssertDeclaredEffectVariants(string root, CombatFxCatalog catalog)
        {
            using var document = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(root, CombatFxCatalog.RelativePath)));
            var styles = document.RootElement.GetProperty("styles").EnumerateArray().ToArray();
            float pixelsPerUnit = document.RootElement.GetProperty("pixelsPerUnit").GetSingle();
            Assert.Equal(styles.Length, catalog.Styles.Length);
            for (int index = 0; index < styles.Length; index++)
            {
                var declared = styles[index]; var actual = catalog.Styles[index];
                Assert.Equal(declared.GetProperty("linkage").GetString(), actual.Linkage);
                var frames = declared.GetProperty("frames").EnumerateArray().ToArray();
                Assert.Equal(frames.Length, actual.Frames.Length);
                for (int frame = 0; frame < frames.Length; frame++)
                {
                    var rectangle = frames[frame].GetProperty("rect"); var offset = frames[frame].GetProperty("offset");
                    Assert.Equal(rectangle[2].GetSingle() / pixelsPerUnit, actual.Frames[frame].Width);
                    Assert.Equal(rectangle[3].GetSingle() / pixelsPerUnit, actual.Frames[frame].Height);
                    Assert.Equal(offset[0].GetSingle(), actual.Frames[frame].OffsetX);
                    Assert.Equal(offset[1].GetSingle(), actual.Frames[frame].OffsetY);
                }
                var variants = declared.GetProperty("variants").EnumerateArray().ToArray();
                Assert.Equal(variants.Length, actual.Variants.Length);
                for (int variant = 0; variant < variants.Length; variant++)
                    Assert.Equal(variants[variant].EnumerateArray().Select(frame => frame.GetInt32()), actual.Variants[variant]);
            }
        }

        internal static string EffectFixture(int variants, bool transparent = false, int fixedTicks = 0)
        {
            string root = Directory.CreateTempSubdirectory("cfn-authored-fx-").FullName;
            string atlas = Path.Combine(root, CombatFxCatalog.AtlasPath);
            Directory.CreateDirectory(Path.GetDirectoryName(atlas));
            // Independent one-white-pixel PNG. The fixture declares variant i as
            // i+1 ticks of that frame; neither shape nor duration comes from Load.
            byte[] png = Convert.FromBase64String(transparent
                ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg=="
                : "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==");
            File.WriteAllBytes(atlas, png);
            var data = new {
                schema = "cf7-combat-fx.v1", ticksPerSecond = 30, pixelsPerUnit = transparent ? 2 : 1,
                atlas = new { path = CombatFxCatalog.AtlasPath, width = 1, height = 1, sha256 = Convert.ToHexString(SHA256.HashData(png)) },
                // Runtime does not need source art installed. This synthetic source
                // identity is not presented as a published-asset provenance receipt.
                sources = new[] { new { path = BulletVisualCatalog.SourceSwf, sha256 = new string('0', 64) } },
                styles = new[] { new { index = 0, linkage = "枪火", kind = "muzzle", worldLit = false, skipOriginYZero = false,
                    frames = new[] { new { rect = new[] { 0, 0, 1, 1 }, offset = new[] { 0, 0 } } },
                    variants = Enumerable.Range(1, variants).Select(length => Enumerable.Repeat(0, fixedTicks > 0 ? fixedTicks : length).ToArray()).ToArray() } }
            };
            File.WriteAllText(Path.Combine(root, CombatFxCatalog.RelativePath), JsonSerializer.Serialize(data));
            File.WriteAllText(Path.Combine(root, CombatFxCatalog.LightsPath),
                "{\"schema\":\"cf7-combat-local-lights.v1\",\"maximumResponse\":0.78,\"muzzles\":{\"枪火\":{\"radius\":64,\"energy\":1.5,\"ticks\":4,\"color\":\"#FF8000\"}}}");
            return root;
        }

        [Theory] [InlineData(1)] [InlineData(4)] [InlineData(8)]
        public void AuthoredMuzzleVariantsAreNotLimitedToTheHistoricalThree(int variants)
        {
            string root = EffectFixture(variants);
            try
            {
                var catalog = CombatFxCatalog.Load(root);
                AssertDeclaredEffectVariants(root, catalog);
                Assert.Equal(variants, Assert.Single(catalog.Styles).Variants.Length);
                Assert.Equal(Enumerable.Range(1, variants), catalog.Styles[0].Variants.Select(variant => variant.Length));
            }
            finally { Directory.Delete(root, true); }
        }

        [Theory] [InlineData("frame")] [InlineData("casing")] [InlineData("variant-budget")]
        [InlineData("missing-atlas")] [InlineData("corrupt-atlas")]
        public void InvalidFrameReferencesStaticStampsAndMissingResourcesStillFail(string mutation)
        {
            string root = EffectFixture(4);
            try
            {
                string path = Path.Combine(root, CombatFxCatalog.RelativePath);
                var data = JsonNode.Parse(File.ReadAllText(path));
                if (mutation == "frame") data["styles"][0]["variants"][0][0] = 1;
                if (mutation == "casing") data["styles"][0]["kind"] = "casing";
                if (mutation == "variant-budget") data["styles"][0]["variants"] = JsonSerializer.SerializeToNode(
                    Enumerable.Range(0, 9).Select(_ => new[] { 0 }).ToArray());
                File.WriteAllText(path, data.ToJsonString());
                if (mutation == "missing-atlas") File.Delete(Path.Combine(root, CombatFxCatalog.AtlasPath));
                if (mutation == "corrupt-atlas") File.WriteAllBytes(Path.Combine(root, CombatFxCatalog.AtlasPath), new byte[] { 0 });
                if (mutation == "missing-atlas") Assert.Throws<FileNotFoundException>(() => CombatFxCatalog.Load(root));
                else
                {
                    var error = Assert.Throws<InvalidDataException>(() => CombatFxCatalog.Load(root));
                    Assert.Contains(mutation == "frame" ? "variant frame" : mutation == "casing" ? "static stamp"
                        : mutation == "variant-budget" ? "effect variants" : "integrity mismatch", error.Message);
                }
            }
            finally { Directory.Delete(root, true); }
        }

        [Theory] [InlineData(false)] [InlineData(true)]
        public void DerivedSoundClosureIsRequiredRegardlessOfTheAuthoredCueCount(bool remove)
        {
            string root = EffectFixture(1);
            try
            {
                // Handwritten PCM sample: one silent 16-bit mono frame at 8 kHz.
                byte[] sound = Convert.FromBase64String("UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==");
                string id = "cfnfx-stock-7.wav", relative = "sounds/export/特效/" + id;
                string soundPath = Path.Combine(root, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(soundPath)); File.WriteAllBytes(soundPath, sound);
                string path = Path.Combine(root, CombatFxCatalog.RelativePath);
                var data = JsonNode.Parse(File.ReadAllText(path));
                data["styles"][0]["kind"] = "impact";
                data["styles"][0]["soundAtBirth"] = true;
                data["styles"][0]["variantSounds"] = JsonSerializer.SerializeToNode(new[] { id });
                data["soundAssets"] = JsonSerializer.SerializeToNode(new[] { new { id, path = relative,
                    sourceKey = "stock", sourceSoundId = 7, bytes = sound.Length, sha256 = Convert.ToHexString(SHA256.HashData(sound)) } });
                File.WriteAllText(path, data.ToJsonString());
                var valid = CombatFxCatalog.Load(root);
                Assert.Equal(id, Assert.Single(Assert.Single(valid.Styles).VariantSounds));
                if (remove)
                {
                    File.Delete(soundPath);
                    Assert.Throws<FileNotFoundException>(() => CombatFxCatalog.Load(root));
                }
                else
                {
                    sound[^1] ^= 1; File.WriteAllBytes(soundPath, sound);
                    var error = Assert.Throws<InvalidDataException>(() => CombatFxCatalog.Load(root));
                    Assert.Contains("sound integrity mismatch", error.Message);
                }
            }
            finally { Directory.Delete(root, true); }
        }
    }
}
