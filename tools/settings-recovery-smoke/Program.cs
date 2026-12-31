using System;
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// One fresh process per write or inspection. Resolve the candidate's own
// dependencies, including Newtonsoft.Json, without linking a second Core.
internal static class Program
{
    private const BindingFlags Members = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
    private static Assembly core;
    private static object New(string type, params object[] args) =>
        Activator.CreateInstance(core.GetType("CF7Launcher.Save." + type, true), Members, null, args, null);
    private static object Call(object obj, string method, params object[] args) =>
        (obj.GetType().GetMethod(method, Members) ?? throw new MissingMethodException(method)).Invoke(obj, args);
    private static T Field<T>(object obj, string name) =>
        (T)(obj.GetType().GetField(name, Members) ?? throw new MissingFieldException(name)).GetValue(obj);
    private static JsonNode Json(object obj) => JsonNode.Parse(obj.ToString());
    private static string Sha(string file) =>
        Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();

    private static void Load(string candidate, JsonObject report)
    {
        string runtime = Path.Combine(candidate, "runtime");
        report["candidateMetadata"] = Json(File.ReadAllText(Path.Combine(candidate, "runtime-build-metadata.v2.json")));
        AssemblyLoadContext.Default.Resolving += (_, name) => {
            string file = Path.Combine(runtime, name.Name + ".dll");
            return File.Exists(file) ? AssemblyLoadContext.Default.LoadFromAssemblyPath(file) : null;
        };
        string path = Path.Combine(runtime, "CRAZYFLASHER7MercenaryEmpire.Core.dll");
        core = AssemblyLoadContext.Default.LoadFromAssemblyPath(path);
        if (!string.Equals(Path.GetFullPath(core.Location), path, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Loaded Core path differs from selected candidate");
        report["loadedCorePath"] = core.Location;
        report["coreSha256"] = Sha(path);
        report["coreMvid"] = core.ManifestModule.ModuleVersionId.ToString();
    }

    private static void Inspect(object store, string root, string slot, JsonObject report)
    {
        object gate = New("SettingsRecoveryGate", store, root, "owned.swf");
        report["cachedBefore"] = (bool)Call(gate, "MayWriteCached", slot);
        object snapshot = null;
        try { snapshot = Call(store, "Read", slot, false, false); }
        catch (TargetInvocationException error) when (error.InnerException is
            FileNotFoundException or InvalidDataException or System.Text.Json.JsonException)
        {
            // Inspect re-reads under the store lock. Only genuine absence admits an empty slot.
        }
        object admission = Call(gate, "Inspect", slot, snapshot);
        report["allowed"] = Field<bool>(admission, "Allowed");
        report["error"] = Field<string>(admission, "Error");
        report["mayWrite"] = (bool)Call(gate, "MayWrite", slot);
        report["cachedAfter"] = (bool)Call(gate, "MayWriteCached", slot);
        report["bootstrap"] = Json(Call(admission, "BootstrapMetadata"));
        report["replacement"] = Json(Call(Call(admission, "AsReplacement"), "BootstrapMetadata"));
    }

    private static int Main(string[] args)
    {
        if (args.Length != 3 || !Regex.IsMatch(args[2], @"\A(seed|[1-5]-(current|older))\z"))
            throw new ArgumentException("candidate-root fresh-case-directory step");
        string candidate = Path.GetFullPath(args[0]), root = Path.GetFullPath(args[1]);
        string slot = Path.GetFileName(root), saves = Path.Combine(root, "json");
        string head = Path.Combine(saves, slot + ".json"), output = Path.Combine(root, args[2]);
        bool seed = args[2] == "seed";
        if (!Regex.IsMatch(slot, @"\Acf7_set_[a-f0-9]{20}\z") || Directory.Exists(output)
            || seed == Directory.Exists(saves) || File.GetAttributes(root).HasFlag(FileAttributes.ReparsePoint)
            || (!seed && File.GetAttributes(saves).HasFlag(FileAttributes.ReparsePoint)))
            throw new ArgumentException("Expected a new step in an isolated, nonce-bound JSON fixture");
        Directory.CreateDirectory(output);
        var report = new JsonObject {
            ["schema"] = "cf7-settings-candidate-recovery-probe.v2", ["startedUtc"] = DateTime.UtcNow,
            ["candidateRoot"] = candidate, ["slot"] = slot, ["pid"] = Environment.ProcessId, ["step"] = args[2]
        };
        try
        {
            Load(candidate, report);
            if (core.GetType("CF7Launcher.Save.JsonSaveStore") == null)
                throw new MissingMemberException("Candidate has no JSON store");
            using var store = (IDisposable)New("JsonSaveStore", saves);
            if (seed)
            {
                string data = File.ReadAllText(Path.Combine(root, "image.json"));
                object request = New("JsonSaveRequest", slot, Guid.NewGuid().ToString("N"), 0L,
                    "seed", "create", "seed", 1L, "", data);
                object result = Call(store, "Create", request, (Func<bool>)(() => true), null);
                report["result"] = Json(Call(result, "ToJson"));
            }
            else
            {
                report["sourceBeforeSha256"] = File.Exists(head) ? Sha(head) : null;
                Inspect(store, root, slot, report);
            }
            report["sourceAfterSha256"] = File.Exists(head) ? Sha(head) : null;
            report["status"] = "observed";
            return 0;
        }
        catch (Exception error)
        {
            bool incompatible = error is MissingMemberException or TypeLoadException or TargetParameterCountException;
            report["status"] = incompatible ? "incompatible" : "failed";
            report["exception"] = (error.InnerException ?? error).ToString();
            return incompatible ? 3 : 1;
        }
        finally
        {
            report["completedUtc"] = DateTime.UtcNow;
            File.WriteAllText(Path.Combine(output, "report.json"), report.ToJsonString());
            Console.WriteLine(output);
        }
    }
}
