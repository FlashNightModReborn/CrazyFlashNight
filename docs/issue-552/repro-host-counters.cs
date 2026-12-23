// Compiled by repro-host-counters.cjs into tmp only. This is a source/manifest
// replay; the real Windows decoder tests remain in the unchanged Host runner.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Xml.Linq;
using CF7Launcher.Data;
using CF7Launcher.Tests.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

static class Program
{
    static readonly List<object> Evidence = new();
    static void Pass(string name) { Evidence.Add(new { name, result = "pass" }); Console.WriteLine("PASS: " + name); }
    static string Reject(Action action, string message)
    {
        var error = Record.Exception(action);
        Assert.NotNull(error); Assert.Contains(message, error.Message);
        return error.GetType().Name + ": " + error.Message;
    }
    static void Candidate(string root) => NpcShopSourceCoverageTests.AssertCurrentCoverage(root, MapDefinition.Load(root));
    static void Baseline(string root) { BaselineNpc.Root = root; new BaselineNpc().PolicyCoversAllCurrentMaterialAndRecipeSourceShopsAndBindsEveryInput(); }
    static HashSet<string> SourceItems(string root)
    {
        var values = XDocument.Load(Path.Combine(root, "data/dictionaries/material_catalog.xml"))
            .Root.Elements("Material").Select(x => x.Element("Name").Value).ToHashSet(StringComparer.Ordinal);
        foreach (var file in XDocument.Load(Path.Combine(root, "data/crafting/list.xml")).Root.Elements("list"))
            foreach (var recipe in JArray.Parse(File.ReadAllText(Path.Combine(root, "data/crafting", file.Value.Trim() + ".json"))))
                foreach (string item in (JArray)recipe["materials"]) values.Add(item.Split('#')[0]);
        return values;
    }
    static string Item(JProperty row) => row.Value.Type == JTokenType.String ? (string)row.Value : (string)row.Value["name"];
    static void Main(string[] args)
    {
        string repo = args[0], output = args[1];
        Baseline(repo); Candidate(repo); Pass("current NPC source coverage: baseline and candidate");
        var tests = new NpcShopSourceCoverageTests();
        tests.AuthoredProcurementSourcesMayGrowShrinkAndKeepAdditionalRestrictivePolicies();
        tests.MissingProcurementPolicyFailsWithTheAuthoredShopIdentity();
        tests.MissingShopSourceAndUnknownPolicyReferencesRemainHardFailures();
        Pass("actual NPC fixture tests: add/remove, missing rule/source, unknown reference");
        using (var copy = new SourceCopy(repo))
        {
            string listPath = Path.Combine(copy.Root, "data/shops/list.xml");
            var list = XDocument.Load(listPath);
            var sample = JObject.Parse(File.ReadAllText(Path.Combine(copy.Root, "data/shops", list.Root.Elements("shops").First().Value.Trim())));
            const string id = "ci552-authored-source";
            sample["shopId"] = id;
            sample["catalog"] = new JObject { ["authored-material"] = SourceItems(copy.Root).First() };
            string shopPath = Path.Combine(copy.Root, "data/shops/ci552-authoring.json");
            File.WriteAllText(shopPath, sample.ToString());
            list.Root.Add(new XElement("shops", "ci552-authoring.json")); list.Save(listPath);
            string policyPath = Path.Combine(copy.Root, NpcShopAccessPolicy.RelativePath);
            var policy = JObject.Parse(File.ReadAllText(policyPath));
            policy["shops"][id] = new JObject { ["mode"] = "local" }; File.WriteAllText(policyPath, policy.ToString());
            string old = Reject(() => Baseline(copy.Root), "38"); Candidate(copy.Root);
            Evidence.Add(new { name = "NPC legal new source 37 -> 38", baselineFailure = old, candidate = "pass" });
            ((JObject)policy["shops"]).Remove(id); File.WriteAllText(policyPath, policy.ToString());
            Evidence.Add(new { name = "NPC missing access policy", candidateFailure = Reject(() => Candidate(copy.Root), id) });
            policy["shops"][id] = new JObject { ["mode"] = "local" }; File.WriteAllText(policyPath, policy.ToString());
            File.Delete(shopPath);
            Evidence.Add(new { name = "NPC missing source file", candidateFailure = Reject(() => Candidate(copy.Root), "ci552-authoring.json") });
        }
        using (var copy = new SourceCopy(repo))
        {
            var sourceItems = SourceItems(copy.Root);
            var shop = XDocument.Load(Path.Combine(copy.Root, "data/shops/list.xml")).Root.Elements("shops")
                .Select(x => (path: Path.Combine(copy.Root, "data/shops", x.Value.Trim()), data: JObject.Parse(File.ReadAllText(Path.Combine(copy.Root, "data/shops", x.Value.Trim())))))
                .First(x => ((JObject)x.data["catalog"]).Properties().Any(p => sourceItems.Contains(Item(p)))
                    && ((JObject)x.data["catalog"]).Properties().Any(p => !sourceItems.Contains(Item(p))));
            foreach (var row in ((JObject)shop.data["catalog"]).Properties().Where(p => sourceItems.Contains(Item(p))).ToArray()) row.Remove();
            File.WriteAllText(shop.path, shop.data.ToString());
            string old = Reject(() => Baseline(copy.Root), "36"); Candidate(copy.Root);
            Evidence.Add(new { name = "NPC legal removal from procurement set 37 -> 36; existing restriction retained", shop = (string)shop.data["shopId"], baselineFailure = old, candidate = "pass" });
        }
        string liveBuff = Path.Combine(repo, "launcher/web/assets/buff-icons");
        BaselineBuff.Keys(liveBuff); BuffManifestProbe.ManifestKeys(liveBuff);
        new BuffManifestProbe().ManifestRosterMayGrowAndShrinkButMissingResourcesOrDuplicateKeysFail();
        Pass("actual Buff manifest preflight and fixture tests");
        string buff = Directory.CreateTempSubdirectory("cfn552-buff-replay-").FullName;
        try
        {
            foreach (var file in Directory.EnumerateFiles(liveBuff)) File.Copy(file, Path.Combine(buff, Path.GetFileName(file)));
            string manifestPath = Path.Combine(buff, "manifest.json");
            var original = JObject.Parse(File.ReadAllText(manifestPath));
            var first = original.Properties().First(p => p.Name != "_meta");
            var added = (JObject)original.DeepClone(); added["ci552-added"] = first.Value.DeepClone(); added["_meta"]["count"] = 48;
            File.WriteAllText(manifestPath, added.ToString());
            string old = Reject(() => BaselineBuff.Keys(buff), "48"); Assert.Equal(48, BuffManifestProbe.ManifestKeys(buff).Length);
            Evidence.Add(new { name = "Buff legal alias identity 47 -> 48", baselineFailure = old, candidate = "pass" });
            var removed = (JObject)original.DeepClone(); removed.Remove(first.Name); removed["_meta"]["count"] = 46;
            File.WriteAllText(manifestPath, removed.ToString());
            old = Reject(() => BaselineBuff.Keys(buff), "46"); Assert.Equal(46, BuffManifestProbe.ManifestKeys(buff).Length);
            Evidence.Add(new { name = "Buff legal identity removal 47 -> 46", baselineFailure = old, candidate = "pass" });
            original[first.Name]["f1"] = "missing.webp"; File.WriteAllText(manifestPath, original.ToString());
            Evidence.Add(new { name = "Buff missing resource", candidateFailure = Reject(() => BuffManifestProbe.ManifestKeys(buff), "missing.webp") });
            File.WriteAllText(manifestPath, "{_meta:{count:1},same:{f1:'missing.webp'},same:{f1:'missing.webp'}}");
            Evidence.Add(new { name = "Buff duplicate key", candidateFailure = Reject(() => BuffManifestProbe.ManifestKeys(buff), "same") });
        }
        finally { Directory.Delete(buff, true); }
        string report = Path.Combine(output, "results.json");
        File.WriteAllText(report, System.Text.Json.JsonSerializer.Serialize(new { baselineRef = args[2],
            graphicsBoundary = "Pure manifest preflight only here. The actual 24/45/64 pixel decoder addition/removal/corrupt-image test runs in Windows Launcher.Tests.", evidence = Evidence },
            new System.Text.Json.JsonSerializerOptions { WriteIndented = true }));
        Console.WriteLine("PASS: report: " + report);
    }
    sealed class SourceCopy : IDisposable
    {
        public string Root { get; } = Directory.CreateTempSubdirectory("cfn552-npc-replay-").FullName;
        public SourceCopy(string repo)
        {
            var paths = new HashSet<string>(new[] { MapDefinition.RelativePath, NpcShopAccessPolicy.RelativePath,
                "data/shops/list.xml", "data/crafting/list.xml", "data/dictionaries/material_catalog.xml", "launcher/web/assets/tablet/contacts.json" });
            foreach (var row in XDocument.Load(Path.Combine(repo, "data/shops/list.xml")).Root.Elements("shops")) paths.Add("data/shops/" + row.Value.Trim());
            foreach (var row in XDocument.Load(Path.Combine(repo, "data/crafting/list.xml")).Root.Elements("list")) paths.Add("data/crafting/" + row.Value.Trim() + ".json");
            foreach (string file in paths) { string dest = Path.Combine(Root, file); Directory.CreateDirectory(Path.GetDirectoryName(dest)); File.Copy(Path.Combine(repo, file), dest); }
        }
        public void Dispose() => Directory.Delete(Root, true);
    }
}
