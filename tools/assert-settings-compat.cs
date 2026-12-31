// Read-only artifact admission for the save handshake and settings contract. No target code
// is loaded/executed: MetadataReader reads literal constants from the actual Core.
// Usage: dotnet run tools/assert-settings-compat.cs -- <source-root> <core-root> <swf-root> [frozen-commit]
// SWF capabilities come only from the canonical publisher's portable CS6 receipt.
#:property PublishAot=false
#nullable enable
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

try
{
    if (args.Length != 3 && args.Length != 4) throw new ArgumentException("Expected source-root, core-root, swf-root and optional frozen commit.");
    var sourceRoot = Path.GetFullPath(args[0]);
    var coreRoot = Path.GetFullPath(args[1]);
    var swfRoot = Path.GetFullPath(args[2]);
    var revision = args.Length == 4 ? args[3] : null;
    if (revision != null && !Regex.IsMatch(revision, @"\A(?:[0-9a-f]{40}|[0-9a-f]{64})\z"))
        throw new ArgumentException("Tag admission requires an already frozen full commit OID.");
    byte[] Source(string relative) => revision == null ? File.ReadAllBytes(Path.Combine(sourceRoot, relative)) : GitBlob(sourceRoot, revision + ":" + relative);
    string SourceText(string relative) => new UTF8Encoding(false, true).GetString(Source(relative));
    var coreBytes = File.ReadAllBytes(Path.Combine(coreRoot, "runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll"));
    var core = ReadConstants(coreBytes);
    var generated = SourceText("launcher/src/Save/SettingsCanonical.Schema.cs");
    var evidenceBytes = File.ReadAllBytes(Path.Combine(swfRoot, "scripts/asLoader.settings-compat.json"));
    // The runtime request freezes the complete Git tree. Refuse an untracked or
    // locally restamped proof, which release-tree-materialized cannot bind.
    if (!TextBytesEqual(GitBlob(sourceRoot, (revision ?? "") + ":scripts/asLoader.settings-compat.json"), evidenceBytes))
        throw new InvalidDataException("Settings evidence must match the tracked frozen input; commit the publisher receipt with its three SWFs.");
    using var doc = JsonDocument.Parse(evidenceBytes);
    var evidence = doc.RootElement;
    Unique(evidence);
    if (evidence.GetProperty("schema").GetString() != "cf7-asloader-settings-compatibility.v1" ||
        evidence.GetProperty("state").GetString() != "compiled")
        throw new InvalidDataException("Missing supported CS6 settings build evidence; rebuild with publish-asloader-modules.ps1.");
    Hash(evidence.GetProperty("sourceSnapshotId").GetString());
    var contract = evidence.GetProperty("contract");
    Unique(contract);
    foreach (var field in new[] { "Protocol", "CanonicalSchema", "ReceiptSchema", "DigestSchema", "KeySchema", "ContractFingerprint" })
    {
        var property = char.ToLowerInvariant(field[0]) + field[1..];
        var value = field == "ContractFingerprint" ? contract.GetProperty(property).GetString()!
            : contract.GetProperty(property).GetInt32().ToString(CultureInfo.InvariantCulture);
        var pattern = field == "ContractFingerprint" ? @"\bconst\s+string\s+ContractFingerprint\s*=\s*""([0-9a-f]{64})""\s*;"
            : @"\bconst\s+int\s+" + field + @"\s*=\s*(\d+)\s*;";
        var matches = Regex.Matches(generated, pattern);
        if (matches.Count != 1 || matches[0].Groups[1].Value != value || !core.TryGetValue(field, out var actual) || actual != value)
            throw new InvalidDataException("protocol_mismatch: actual Core, compiled SWF evidence and frozen source disagree on " + field);
    }
    // Settings capabilities alone cannot distinguish a SOL writer from a
    // JSON writer. The boot source below is already bound to CS6 by textSha256.
    var frozenHandshake = SourceText("launcher/src/Guardian/GameLaunchFlow.SettingsRecovery.cs");
    var hostProtocol = Regex.Matches(frozenHandshake, @"(?m)^\s*internal\s+const\s+int\s+SaveStoreProtocol\s*=\s*([1-9]\d*)\s*;");
    if (hostProtocol.Count != 1 || !core.TryGetValue("SaveStoreProtocol", out var storeProtocol)
        || hostProtocol[0].Groups[1].Value != storeProtocol)
        throw new InvalidDataException("protocol_mismatch: actual Core does not implement the frozen save store protocol.");
    var modules = evidence.GetProperty("modules");
    Unique(modules);
    var files = new Dictionary<string, string> { ["resident"] = "asLoader.swf", ["shared"] = "asLoaderShared.swf", ["boot"] = "asLoaderLogic.swf" };
    if (modules.EnumerateObject().Count() != files.Count) throw new InvalidDataException("Expected exactly three compiled modules.");
    foreach (var (name, file) in files)
    {
        var row = modules.GetProperty(name);
        Unique(row);
        var digest = Hash(row.GetProperty("sha256").GetString());
        var bytes = File.ReadAllBytes(Path.Combine(swfRoot, "scripts", file));
        if (Sha(bytes) != digest) throw new InvalidDataException("Actual SWF differs from CS6 settings evidence: " + file);
        var origin = row.GetProperty("compileOrigin");
        Unique(origin);
        if (origin.GetProperty("module").GetString() != name || origin.GetProperty("sha256").GetString() != digest ||
            !Regex.IsMatch(origin.GetProperty("run").GetString() ?? "", @"\A[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}\z") ||
            origin.GetProperty("compilerErrors").GetInt32() != 0 || origin.GetProperty("compilerWarnings").GetInt32() != 0 ||
            origin.GetProperty("retry32K").GetInt32() != 0) throw new InvalidDataException("Invalid native compile origin for " + name);
        foreach (var key in new[] { "buildKey", "compilerSha256", "outputSha256", "consoleSha256", "effectiveInputsSha256" })
            Hash(origin.GetProperty(key).GetString());
    }
    var inputs = evidence.GetProperty("compiledInputs");
    Unique(inputs);
    if (inputs.EnumerateObject().Count() != 2) throw new InvalidDataException("Expected schema and bootstrap compile bindings.");
    foreach (var role in new[] { "schema", "bootstrap" })
    {
        var input = inputs.GetProperty(role);
        Unique(input);
        if (!files.ContainsKey(input.GetProperty("module").GetString() ?? "")) throw new InvalidDataException("Unbound compiled settings owner.");
        var path = input.GetProperty("path").GetString() ?? "";
        var suffix = role == "schema" ? "/org/flashNight/neur/Server/SettingsCanonicalSchema.as" : "scripts/通信/通信_fs_bootstrap.as";
        if (path.Contains("..") || path.Contains('\\') || (role == "schema" ? !path.EndsWith(suffix, StringComparison.Ordinal) : path != suffix))
            throw new InvalidDataException("Unexpected compiled settings input.");
        Hash(input.GetProperty("sha256").GetString());
        var sourcePath = role == "schema" ? "scripts/类定义/org/flashNight/neur/Server/SettingsCanonicalSchema.as" : suffix;
        if (Hash(input.GetProperty("textSha256").GetString()) != Sha(TextBytes(Source(sourcePath))))
            throw new InvalidDataException("Compiled settings input differs from frozen source: " + sourcePath);
        if (role == "bootstrap")
        {
            var boot = Regex.Replace(SourceText(sourcePath), @"(?s)/\*.*?\*/|//[^\r\n]*", "");
            var handshake = Regex.Matches(boot, @"\bsendTaskWithCallback\s*\(\s*""bootstrap_handshake""\s*,\s*\{([^{}]*)\}");
            var field = handshake.Count == 1
                ? Regex.Matches(handshake[0].Groups[1].Value, @"(?:^|,)\s*saveStoreProtocol\s*:\s*([1-9]\d*)\s*(?=,|$)") : null;
            if (field?.Count != 1 || field[0].Groups[1].Value != storeProtocol)
                throw new InvalidDataException("protocol_mismatch: compiled bootstrap and actual Core disagree on saveStoreProtocol.");
        }
    }
    // Web is loose content. Derive the read/write consumers from the current
    // entry pages and lazy registry; ordinary coherent Web edits need no Core rebuild.
    var webFiles = new HashSet<string>(StringComparer.Ordinal) { "bootstrap.html", "overlay.html", "modules/panels-lazy-registry.js" };
    foreach (var page in new[] { "bootstrap.html", "overlay.html" })
    {
        var html = Regex.Replace(SourceText("launcher/web/" + page), @"<!--[\s\S]*?-->", "");
        foreach (Match match in Regex.Matches(html, @"<script\b[^>]*\bsrc\s*=\s*['""]([^'""]+)['""]", RegexOptions.IgnoreCase))
            webFiles.Add(match.Groups[1].Value.Split('?', '#')[0]);
    }
    var registry = SourceText("launcher/web/modules/panels-lazy-registry.js");
    var lazy = Regex.Match(registry, @"Panels\.registerLazy\(\s*['""]settings['""],\s*\[([^\]]+)\]", RegexOptions.Singleline);
    if (!lazy.Success) throw new InvalidDataException("Settings lazy consumer registry is missing.");
    foreach (Match match in Regex.Matches(lazy.Groups[1].Value, @"['""]([^'""]+)['""]")) webFiles.Add(match.Groups[1].Value);
    foreach (var relative in webFiles)
    {
        if (relative.Contains(':') || relative.StartsWith('/') || relative.Contains("..") || relative.Contains('\\'))
            throw new InvalidDataException("Unsupported settings Web dependency: " + relative);
        if (!TextBytesEqual(Source("launcher/web/" + relative), File.ReadAllBytes(Path.Combine(swfRoot, "launcher/web", relative))))
            throw new InvalidDataException("Actual settings Web consumer differs from frozen source: " + relative);
    }
    Console.WriteLine("[SettingsCompatibility] OK actual Core + three SWFs + frozen publisher provenance receipt + Web consumers=" + webFiles.Count + "; saveStoreProtocol=" + storeProtocol + "; coreSha256=" + Sha(coreBytes) + " evidenceSha256=" + Sha(evidenceBytes));
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine("[SettingsCompatibility] FAIL " + ex.Message);
    return 1;
}

static Dictionary<string, string> ReadConstants(byte[] bytes)
{
    using var stream = new MemoryStream(bytes, writable: false);
    using var pe = new PEReader(stream);
    if (!pe.HasMetadata) throw new BadImageFormatException("Core has no CLI metadata.");
    var reader = pe.GetMetadataReader();
    var values = new Dictionary<string, string>(StringComparer.Ordinal);
    foreach (var handle in reader.TypeDefinitions)
    {
        var type = reader.GetTypeDefinition(handle);
        var owner = reader.GetString(type.Namespace) + "." + reader.GetString(type.Name);
        bool handshake = owner == "CF7Launcher.Guardian.GameLaunchFlow";
        if (!handshake && owner != "CF7Launcher.Save.SettingsCanonicalSchema") continue;
        foreach (var fieldHandle in type.GetFields())
        {
            var field = reader.GetFieldDefinition(fieldHandle);
            if (handshake != (reader.GetString(field.Name) == "SaveStoreProtocol")) continue;
            if ((field.Attributes & FieldAttributes.Literal) == 0 || field.GetDefaultValue().IsNil) continue;
            var constant = reader.GetConstant(field.GetDefaultValue());
            var blob = reader.GetBlobReader(constant.Value);
            var value = constant.TypeCode switch
            {
                ConstantTypeCode.Int32 => blob.ReadInt32().ToString(CultureInfo.InvariantCulture),
                ConstantTypeCode.String => blob.ReadUTF16(blob.Length),
                _ => throw new InvalidDataException("Unsupported generated settings literal.")
            };
            values.Add(reader.GetString(field.Name), value);
        }
    }
    return values;
}
static string Sha(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
static byte[] GitBlob(string root, string objectName)
{
    var psi = new ProcessStartInfo("git") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
    foreach (var arg in new[] { "--no-replace-objects", "-C", root, "cat-file", "blob", objectName }) psi.ArgumentList.Add(arg);
    using var git = Process.Start(psi)!;
    using var output = new MemoryStream();
    var errors = git.StandardError.ReadToEndAsync();
    git.StandardOutput.BaseStream.CopyTo(output);
    if (!git.WaitForExit(15000) || git.ExitCode != 0)
        throw new InvalidDataException("Cannot read frozen settings source: " + objectName);
    _ = errors.GetAwaiter().GetResult();
    return output.ToArray();
}
static byte[] TextBytes(byte[] bytes) => new UTF8Encoding(false, true).GetBytes(new UTF8Encoding(false, true).GetString(bytes).Replace("\r\n", "\n"));
static bool TextBytesEqual(byte[] left, byte[] right) => TextBytes(left).AsSpan().SequenceEqual(TextBytes(right));
static string Hash(string? value) => value != null && Regex.IsMatch(value, @"\A[0-9a-f]{64}\z") ? value : throw new InvalidDataException("Invalid SHA-256 evidence binding.");
static void Unique(JsonElement value)
{
    var names = new HashSet<string>(StringComparer.Ordinal);
    foreach (var item in value.EnumerateObject()) if (!names.Add(item.Name)) throw new InvalidDataException("Duplicate evidence property: " + item.Name);
}
