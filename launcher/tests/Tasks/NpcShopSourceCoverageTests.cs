using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Xml.Linq;
using CF7Launcher.Data;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    // Test-local relationship check: source membership is authored content. A
    // procurement source without an explicit policy is a privilege bypass,
    // because production preserves the existing behavior of unscoped shops.
    public sealed class NpcShopSourceCoverageTests
    {
        internal static void AssertCurrentCoverage(string root, JObject definition)
        {
            var materials = XDocument.Load(Path.Combine(root, "data/dictionaries/material_catalog.xml"))
                .Root.Elements("Material").Select(x => x.Element("Name").Value).ToHashSet(StringComparer.Ordinal);
            var inputs = XDocument.Load(Path.Combine(root, "data/crafting/list.xml")).Root.Elements("list")
                .SelectMany(x => JArray.Parse(File.ReadAllText(Path.Combine(root, "data/crafting", x.Value.Trim() + ".json"))))
                .SelectMany(x => (JArray)x["materials"]).Select(x => ((string)x).Split('#')[0]).ToHashSet(StringComparer.Ordinal);
            var shopFiles = XDocument.Load(Path.Combine(root, "data/shops/list.xml")).Root.Elements("shops")
                .Select(x => "data/shops/" + x.Value.Trim()).ToArray();
            var candidates = shopFiles.Select(file => JObject.Parse(File.ReadAllText(Path.Combine(root, file))))
                .Where(x => ((JObject)x["catalog"]).Properties().Any(p => {
                    string name = p.Value.Type == JTokenType.String ? (string)p.Value : (string)p.Value["name"];
                    return materials.Contains(name) || inputs.Contains(name);
                })).Select(x => (string)x["shopId"]).ToHashSet(StringComparer.Ordinal);
            var policy = JObject.Parse(File.ReadAllText(Path.Combine(root, NpcShopAccessPolicy.RelativePath)));
            foreach (string shop in candidates)
                Assert.True(policy["shops"]?[shop] is JObject,
                    $"data/shops/remote-access.json: procurement source '{shop}' has no explicit access policy; add its authored rule and rerun NpcShopAccessPolicyTests");

            // Load performs real shop/contact/NPC/placement referential checks.
            // Every listed source, including optional non-procurement rules,
            // must remain bound to the production content identity.
            var loaded = NpcShopAccessPolicy.Load(root, definition);
            var expectedFiles = shopFiles.Concat(new[] { NpcShopAccessPolicy.RelativePath,
                "data/shops/list.xml", "launcher/web/assets/tablet/contacts.json" }).ToHashSet(StringComparer.Ordinal);
            Assert.True(expectedFiles.SetEquals(loaded.SourceHashes.Keys), "NPC policy source hash closure differs from authored input list");
            foreach (string file in expectedFiles)
                Assert.Equal(Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(Path.Combine(root, file)))), loaded.SourceHashes[file]);
            var projection = loaded.Project(definition, new JObject());
            foreach (var row in ((JObject)policy["shops"]).Properties())
                Assert.Equal(row.Value.Value<string>("mode") == "fixed", projection.Value<bool>(row.Name));
        }

        [Fact]
        public void AuthoredProcurementSourcesMayGrowShrinkAndKeepAdditionalRestrictivePolicies()
        {
            using var fixture = new SourceFixture();
            fixture.Write("source-a");
            AssertCurrentCoverage(fixture.Root, fixture.Definition);
            fixture.Write("source-a", "source-b", "source-c");
            AssertCurrentCoverage(fixture.Root, fixture.Definition);
            fixture.Write("source-b");
            AssertCurrentCoverage(fixture.Root, fixture.Definition);
            // A shop may stop selling recipe materials without losing its
            // existing restriction. It may later re-enter the source set.
            var shop = JObject.Parse(File.ReadAllText(fixture.ShopPath("source-b")));
            shop["catalog"] = new JObject { ["other"] = "unrelated item" };
            File.WriteAllText(fixture.ShopPath("source-b"), shop.ToString());
            AssertCurrentCoverage(fixture.Root, fixture.Definition);
        }

        [Fact]
        public void MissingProcurementPolicyFailsWithTheAuthoredShopIdentity()
        {
            using var fixture = new SourceFixture();
            fixture.Write("source-a", "source-b");
            var path = Path.Combine(fixture.Root, NpcShopAccessPolicy.RelativePath);
            var policy = JObject.Parse(File.ReadAllText(path));
            ((JObject)policy["shops"]).Remove("source-b");
            File.WriteAllText(path, policy.ToString());
            var error = Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => AssertCurrentCoverage(fixture.Root, fixture.Definition));
            Assert.Contains("source-b", error.Message);
        }

        [Fact]
        public void MissingShopSourceAndUnknownPolicyReferencesRemainHardFailures()
        {
            using var fixture = new SourceFixture();
            fixture.Write("source-a");
            var path = Path.Combine(fixture.Root, NpcShopAccessPolicy.RelativePath);
            var policy = JObject.Parse(File.ReadAllText(path));
            policy["shops"]["unknown-shop"] = new JObject { ["mode"] = "local" };
            File.WriteAllText(path, policy.ToString());
            Assert.Throws<InvalidDataException>(() => AssertCurrentCoverage(fixture.Root, fixture.Definition));
            fixture.Write("source-a");
            File.Delete(fixture.ShopPath("source-a"));
            var error = Assert.Throws<FileNotFoundException>(() => AssertCurrentCoverage(fixture.Root, fixture.Definition));
            Assert.Equal(fixture.ShopPath("source-a"), error.FileName);
        }

        private sealed class SourceFixture : IDisposable
        {
            public string Root { get; } = Directory.CreateTempSubdirectory("cfn-shop-source-test-").FullName;
            public JObject Definition { get; } = JObject.Parse("{placements:{},npcs:{}}");
            public SourceFixture()
            {
                void Text(string file, string value) {
                    var path = Path.Combine(Root, file); Directory.CreateDirectory(Path.GetDirectoryName(path));
                    File.WriteAllText(path, value);
                }
                Text("data/dictionaries/material_catalog.xml", "<root><Material><Name>test material</Name></Material></root>");
                Text("data/crafting/list.xml", "<root><list>test</list></root>");
                Text("data/crafting/test.json", "[{materials:['test recipe input#2']}]");
                Text("launcher/web/assets/tablet/contacts.json", "[]");
                Directory.CreateDirectory(Path.Combine(Root, "data/shops"));
            }
            public string ShopPath(string id) => Path.Combine(Root, "data", "shops", id + ".json");
            public void Write(params string[] ids)
            {
                new XDocument(new XElement("root", ids.Select(id => new XElement("shops", id + ".json"))))
                    .Save(Path.Combine(Root, "data/shops/list.xml"));
                var rules = new JObject();
                foreach (string id in ids) {
                    File.WriteAllText(ShopPath(id), new JObject { ["shopId"] = id,
                        ["catalog"] = new JObject { ["material"] = "test material", ["input"] = new JObject { ["name"] = "test recipe input" } } }.ToString());
                    rules[id] = new JObject { ["mode"] = "local" };
                }
                File.WriteAllText(Path.Combine(Root, NpcShopAccessPolicy.RelativePath),
                    new JObject { ["schema"] = "npc-shop-access.v1", ["shops"] = rules }.ToString(Formatting.Indented));
            }
            public void Dispose() => Directory.Delete(Root, true);
        }
    }
}
