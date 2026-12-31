using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save;

public sealed class SettingsRecoveryGateTests : IDisposable
{
    private const string Slot = "cf7_agent_settings";
    private readonly string root = Directory.CreateTempSubdirectory("cf7-settings-read-").FullName;
    private readonly JsonSaveStore store;
    private readonly SettingsRecoveryGate gate;

    public SettingsRecoveryGateTests()
    {
        store = new JsonSaveStore(root);
        gate = new SettingsRecoveryGate(store, root, "owned.swf");
    }

    public void Dispose()
    {
        store.Dispose();
        Directory.Delete(root, true);
    }

    internal static JObject Snapshot(double zoom = 1.2, JToken receipt = null)
    {
        var data = SaveMigratorTests.BuildValidMydata();
        var (settings, keys) = SettingsCanonicalTests.Vector();
        settings["basicZoomScale"] = zoom;
        data["0"][10] = new JArray(keys.Select(k => new JArray("label", k["id"], k["keyCode"])));
        data["others"] = new JObject { ["设置"] = settings };
        data["ext"] = new JObject { ["settingsReceipt"] = receipt ?? new JObject
            { ["schema"] = 1, ["future"] = "preserve", ["saveOwnerId"] = "owner.before" } };
        return data;
    }

    private void Save(JObject data)
    {
        var request = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "test", "create",
            "op", 1, "", data.ToString(Formatting.None));
        Assert.Equal("confirmed", store.Create(request, () => true).Status);
    }

    [Fact]
    public async Task KnownProjectionDoesNotConfirmAnOldOperationOrInventSettings()
    {
        Save(Snapshot());
        var before = store.Read(Slot);
        Assert.True(gate.MayWrite(Slot));
        Assert.False(gate.MayWriteCached(Slot));
        var current = await gate.InspectAsync(Slot, before);
        Assert.True(current.Allowed, current.Error);
        Assert.True(gate.MayWriteCached(Slot));
        var metadata = current.BootstrapMetadata();
        Assert.Equal("cold_read_current", (string)metadata["recoveryConfirmation"]);
        Assert.Null(metadata["recoveryMapping"]);
        Assert.Equal("4fb6357741c1110d8f82c10b1e0c93e09359d1a84e5b81cea42e070d5fdaa13a",
            SettingsCanonical.Digest((string)metadata["rawCanonical"]));
        Assert.NotEqual("owner.before", current.Owner);
        Assert.Equal(before, store.Read(Slot));
        Assert.Null(before.BusinessData()["others"]["设置"]["levelUpPolicy"]);
        foreach (var replacement in new[] { current.AsReplacement(), gate.PrepareReplacement(Slot),
            gate.InspectReplacement(Slot, before.BusinessData()) })
        {
            Assert.True(replacement.Allowed);
            Assert.NotEqual(current.Owner, replacement.Owner);
            Assert.NotEqual(current.Epoch, replacement.Epoch);
            Assert.Equal(JTokenType.Null, replacement.BootstrapMetadata()["rawCanonical"].Type);
            Assert.Equal("none", (string)replacement.BootstrapMetadata()["recoveryConfirmation"]);
        }
    }

    [Theory]
    [InlineData(1.24)]
    [InlineData(1.25)]
    public void NonCanonicalZoomIsNeverRoundedIntoAConfirmation(double zoom)
    {
        Save(Snapshot(zoom));
        var result = gate.Inspect(Slot, store.Read(Slot));
        Assert.True(result.Allowed);
        Assert.Null(result.RawCanonical);
        Assert.Equal("none", (string)result.BootstrapMetadata()["recoveryConfirmation"]);
    }

    // Encode a pre-existing v1 file independently of the current write gate.
    internal static string SeedPriorVersion(JsonSaveStore store, string slot, JObject image)
    {
        var request = new JsonSaveRequest(slot, JsonSaveStore.NewSaveId(), 0, "seed", "create",
            "seed", 1, "", image.ToString(Formatting.None));
        var header = request.Binding();
        header["v"] = 1;
        header["rev"] = 1;
        header["patch"] = request.Patch;
        string digest = SettingsCanonical.Digest(header.ToString(Formatting.None) + request.Data).ToUpperInvariant();
        header["digest"] = digest;
        File.WriteAllText(Path.Combine(store.SavesDir, slot + ".json"),
            "{\"_store\":" + header.ToString(Formatting.None) + "," + request.Data[1..]);
        return digest;
    }

    public static TheoryData<string> UnsupportedReceipts => new()
    {
        "{\"schema\":77}", "{\"schema\":\"1\"}", "{\"schema\":1.5}", "{}",
        "\"1\"", "false", "0", "[]", "[{\"schema\":77}]"
    };

    [Theory]
    [MemberData(nameof(UnsupportedReceipts))]
    public void UnsupportedReceiptCannotBePublishedByANewOrExistingRole(string json)
    {
        var request = new JsonSaveRequest(Slot, JsonSaveStore.NewSaveId(), 0, "bad", "create",
            "op", 1, "", Snapshot(receipt: JToken.Parse(json)).ToString(Formatting.None));
        Assert.Equal("not_committed", store.Create(request, () => true).Status);
        Assert.False(File.Exists(Path.Combine(root, Slot + ".json")));
        var digest = SeedPriorVersion(store, Slot, Snapshot());
        var current = store.Read(Slot);
        Assert.Equal(digest, current.Digest);
        request = request with { SaveId = current.SaveId, BaseRev = 1, Kind = "manual" };
        Assert.Equal("not_committed", store.Commit(request, () => true).Status);
        Assert.Equal(current, store.Read(Slot));
    }

    [Theory]
    [MemberData(nameof(UnsupportedReceipts))]
    public void UnknownReceiptStillBlocksWhenProjectionIsNotCanonical(string json)
    {
        var future = Snapshot(1.25, JToken.Parse(json));
        SeedPriorVersion(store, Slot, future);
        var file = Path.Combine(root, Slot + ".json");
        var original = File.ReadAllBytes(file);
        Assert.Equal("settings_receipt_schema_unsupported", gate.Inspect(Slot, null).Error);
        Assert.False(gate.InspectReplacement(Slot, future).Allowed);
        Assert.False(gate.MayWrite(Slot));
        Assert.False(gate.MayWriteCached(Slot));
        Assert.Throws<InvalidOperationException>(() => gate.PrepareReplacement(Slot));
        Assert.True(gate.MayWrite("other"));
        Assert.Equal(original, File.ReadAllBytes(file));
    }

    [Theory]
    [InlineData("updated")]
    [InlineData("removed")]
    [InlineData("newlyOccupied")]
    [InlineData("wrongDigest")]
    public async Task ColdSettingsCannotBindAnotherRevisionOfTheSameSlot(string change)
    {
        Save(Snapshot());
        var admitted = store.Read(Slot);
        switch (change)
        {
            case "updated":
                var next = new JsonSaveRequest(Slot, admitted.SaveId, admitted.Rev, "later", "manual",
                    "later", 1, "", Snapshot(1.1).ToString(Formatting.None));
                Assert.Equal("confirmed", store.Commit(next, () => true).Status);
                break;
            case "removed": File.Delete(Path.Combine(root, Slot + ".json")); break;
            case "newlyOccupied": admitted = null; break;
            case "wrongDigest": admitted = admitted with { Digest = new string('0', 64) }; break;
        }
        var result = await gate.InspectAsync(Slot, admitted);
        Assert.False(result.Allowed);
        Assert.Null(result.RawCanonical);
        Assert.False(gate.MayWriteCached(Slot));
        if (change != "removed")
            Assert.True((await gate.InspectAsync(Slot, store.Read(Slot))).Allowed);
    }

    [Fact]
    public void EmptySlotIsAllowedButUnreadableHeadStaysBlocked()
    {
        Assert.True(gate.Inspect(Slot, null).Allowed);
        File.WriteAllText(Path.Combine(root, Slot + ".json"), "{");
        Assert.Equal("snapshot_unavailable", gate.Inspect(Slot, null).Error);
        Assert.False(gate.MayWriteCached(Slot));
        Assert.False(gate.MayWrite(Slot));
        Assert.True(gate.Inspect("other", null).Allowed);
    }
}
