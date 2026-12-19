using System;
using System.IO;
using System.Linq;
using CF7Launcher.Save;
using CF7Launcher.Config;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class FlashLocalStorageSettingsTests : IDisposable
    {
        // 实采现役 flashplayer_sa 写出的 #local\settings.sol 原始字节样本：
        // 10 MB (klimit = 10240.0 = 40 C4 00 00 00 00 00 00)
        private static readonly byte[] RealFlashLocal10Mb = Convert.FromHexString(
            "00BF000000665443534F000400000000000E6C6F63616C2F73657474696E677300000000" +
            "0005616C6C6F77010000" +
            "0006616C77617973010000" +
            "00066B6C696D69740040C400000000000000" +
            "000B616C6C6F77736563757265010000" +
            "000C616C77617973736563757265010000");

        // 无限制 (klimit = -2.0 = C0 00 00 00 00 00 00 00)
        private static readonly byte[] RealFlashLocalUnlimited = Convert.FromHexString(
            "00BF000000665443534F000400000000000E6C6F63616C2F73657474696E677300000000" +
            "0005616C6C6F77010000" +
            "0006616C77617973010000" +
            "00066B6C696D697400C00000000000000000" +
            "000B616C6C6F77736563757265010000" +
            "000C616C77617973736563757265010000");

        private readonly string _root = Path.Combine(Path.GetTempPath(), "cf7-flash-quota-" + Guid.NewGuid().ToString("N"));

        public FlashLocalStorageSettingsTests()
        {
            Directory.CreateDirectory(_root);
        }

        [Fact]
        public void FreshMachineDefaultsTo100KbWarningAndCreatesExactCanonicalLocalSol()
        {
            var initial = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.True(initial.Ok);
            Assert.False(initial.Unlimited);
            Assert.Equal(100.0, initial.LimitKb);
            Assert.Equal(100 * 1024L, initial.LimitBytes);
            Assert.Equal("flash_default", initial.Source);
            Assert.Equal("warning", initial.Status);
            Assert.True(initial.NeedsAttention);

            var updated = FlashLocalStorageSettings.SetLocalLimitKb(FlashLocalStorageSettings.LimitUnlimitedKb, _root);
            Assert.True(updated.Ok);
            Assert.True(updated.Unlimited);
            Assert.Equal(-2.0, updated.LimitKb);
            Assert.Null(updated.LimitBytes);
            Assert.Equal("local_settings", updated.Source);
            Assert.Equal("ok", updated.Status);
            Assert.False(updated.NeedsAttention);

            byte[] written = File.ReadAllBytes(FlashLocalStorageSettings.GetLocalSettingsSolPath(_root));
            Assert.Equal(RealFlashLocalUnlimited, written);
        }

        [Fact]
        public void PatchingReal10MbLocalSolToUnlimitedMatchesLiveFlashBytesExactly()
        {
            string localSol = FlashLocalStorageSettings.GetLocalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(localSol));
            File.WriteAllBytes(localSol, RealFlashLocal10Mb);

            // 构造 10.07 MB 已用 SOL 触发 exceeded（复现现网 10339 KB 撞墙）
            string solDir = Path.Combine(FlashLocalStorageSettings.GetSharedObjectsRoot(_root), "L5HT6R75", "localhost", "game.swf");
            Directory.CreateDirectory(solDir);
            File.WriteAllBytes(Path.Combine(solDir, "big.sol"), new byte[10 * 1024 * 1024 + 70 * 1024]);

            var before = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.True(before.Ok);
            Assert.False(before.Unlimited);
            Assert.Equal(10240.0, before.LimitKb);
            Assert.Equal("exceeded", before.Status);
            Assert.True(before.NeedsAttention);
            Assert.Equal(1, before.UsedFiles);

            var after = FlashLocalStorageSettings.SetLocalLimitKb(-2.0, _root);
            Assert.True(after.Ok);
            Assert.True(after.Unlimited);
            Assert.Equal("ok", after.Status);
            Assert.False(after.NeedsAttention);

            byte[] actualBytes = File.ReadAllBytes(localSol);
            Assert.Equal(RealFlashLocalUnlimited, actualBytes);
        }

        [Fact]
        public void PreservesUnknownPropertiesAndSplicesDomainsLocalInGlobalSettingsSol()
        {
            string globalSol = FlashLocalStorageSettings.GetGlobalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(globalSol));

            // 构造含 defaultklimit=100、未知字符串属性、不含 local 的 domains 对象的全局 settings.sol
            var globalDoc = new FlashLocalStorageSettings.SolDocument("settings");
            globalDoc.SetNumber("defaultklimit", 100.0);
            globalDoc.Properties.Add(new FlashLocalStorageSettings.SolProperty
            {
                Name = "customCamera",
                RawValue = new byte[] { 0x02, 0x00, 0x04, (byte)'T', (byte)'e', (byte)'s', (byte)'t' }
            });
            // domains = { "127.0.0.1": true }
            globalDoc.Properties.Add(new FlashLocalStorageSettings.SolProperty
            {
                Name = "domains",
                RawValue = new byte[]
                {
                    0x03,
                    0x00, 0x09, (byte)'1',(byte)'2',(byte)'7',(byte)'.',(byte)'0',(byte)'.',(byte)'0',(byte)'.',(byte)'1',
                    0x01, 0x01,
                    0x00, 0x00, 0x09
                }
            });
            File.WriteAllBytes(globalSol, globalDoc.Serialize());

            var before = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.Equal("default_settings", before.Source);
            Assert.Equal(100.0, before.LimitKb);

            var after = FlashLocalStorageSettings.SetLocalLimitKb(1024.0, _root);
            Assert.True(after.Ok);
            Assert.Equal(1024.0, after.LimitKb);
            Assert.Equal("local_settings", after.Source);

            byte[] globalAfterBytes = File.ReadAllBytes(globalSol);
            Assert.True(FlashLocalStorageSettings.SolDocument.TryParse(globalAfterBytes, out var parsedGlobal, out _));
            Assert.True(parsedGlobal.TryGetNumber("defaultklimit", out double defKb));
            Assert.Equal(100.0, defKb);
            // 未知属性原样保真
            Assert.Contains(parsedGlobal.Properties, p => p.Name == "customCamera" && p.RawValue.Length == 7);
            // domains 已写入 local=true，再次调用不再产生变更
            Assert.True(parsedGlobal.TryEnsureDomainFlag("domains", "local", true, out bool changedAgain));
            Assert.False(changedAgain);
        }

        [Fact]
        public void CorruptOrAmf3LocalSolFailsClosedWithoutOverwriting()
        {
            string localSol = FlashLocalStorageSettings.GetLocalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(localSol));
            byte[] corrupt = new byte[] { 0x00, 0xBF, 0x00, 0x00, 0x00, 0x10, 0x54, 0x43, 0x53, 0x4F, 0x99, 0x88 };
            File.WriteAllBytes(localSol, corrupt);

            var read = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.False(read.Ok);
            Assert.True(read.NeedsAttention);

            var write = FlashLocalStorageSettings.SetLocalLimitKb(-2.0, _root);
            Assert.False(write.Ok);
            Assert.StartsWith("sol_parse_failed:", write.Error);
            Assert.Equal(corrupt, File.ReadAllBytes(localSol));
        }

        [Theory]
        [InlineData(-1.0)]
        [InlineData(0.0)]
        [InlineData(50.0)]
        [InlineData(99999.0)]
        [InlineData(double.NaN)]
        public void InvalidPresetLimitIsRejectedWithoutCreatingFiles(double badLimit)
        {
            var res = FlashLocalStorageSettings.SetLocalLimitKb(badLimit, _root);
            Assert.False(res.Ok);
            Assert.Equal("invalid_limit", res.Error);
            Assert.False(File.Exists(FlashLocalStorageSettings.GetLocalSettingsSolPath(_root)));
        }

        [Fact]
        public void BlockedZeroLimitAndHeadroomClassificationWorkAccurately()
        {
            string localSol = FlashLocalStorageSettings.GetLocalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(localSol));
            var doc = new FlashLocalStorageSettings.SolDocument("local/settings");
            doc.SetNumber("klimit", 0.0);
            File.WriteAllBytes(localSol, doc.Serialize());

            var blocked = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.True(blocked.Ok);
            Assert.Equal("blocked", blocked.Status);
            Assert.True(blocked.NeedsAttention);

            // 1 MB 上限 + 850 KB 已用 (>= 80%) → warning
            doc.SetNumber("klimit", 1024.0);
            File.WriteAllBytes(localSol, doc.Serialize());
            string solDir = Path.Combine(FlashLocalStorageSettings.GetSharedObjectsRoot(_root), "HASH1", "localhost", "a.swf");
            Directory.CreateDirectory(solDir);
            File.WriteAllBytes(Path.Combine(solDir, "save.sol"), new byte[850 * 1024]);

            var warn = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.Equal("warning", warn.Status);
            Assert.True(warn.NeedsAttention);

            // 升到 10 MB 后 → ok
            var ok = FlashLocalStorageSettings.SetLocalLimitKb(10240.0, _root);
            Assert.True(ok.Ok);
            Assert.Equal("ok", ok.Status);
            Assert.False(ok.NeedsAttention);

            // FlashStorageEnvironment.Snapshot 包含 localStorageQuota 诊断字段
            JObject snap = FlashStorageEnvironment.Snapshot(_root);
            Assert.NotNull(snap["localStorageQuota"]);
            Assert.Equal(10240.0, snap["localStorageQuota"].Value<double>("limitKb"));
        }

        // 仅按 #499 已公开的 11 字段结构生成，不含玩家全局设备偏好或原始文件。
        private static byte[] RepresentativeLocal(double limit = -2)
        {
            var doc = new FlashLocalStorageSettings.SolDocument("local/settings");
            doc.SetBool("allow", true);
            doc.SetBool("always", true);
            doc.SetNumber("klimit", limit);
            foreach (string key in new[] { "allowsecure", "alwayssecure", "p2pallow", "p2palways", "hstsEnabled" })
                doc.SetBool(key, false);
            doc.Properties.Add(new FlashLocalStorageSettings.SolProperty { Name = "hstsMaxAge", RawValue = new byte[] { 2, 0, 1, 48 } });
            doc.SetBool("hstsIncSubDomain", false);
            doc.Properties.Add(new FlashLocalStorageSettings.SolProperty { Name = "hstsStartTime", RawValue = new byte[] { 2, 0, 1, 48 } });
            return doc.Serialize();
        }

        private string WriteLocal(byte[] bytes)
        {
            string path = FlashLocalStorageSettings.GetLocalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllBytes(path, bytes);
            return path;
        }

        private string WriteGlobal(double defaultLimit = 100)
        {
            var doc = new FlashLocalStorageSettings.SolDocument("settings");
            doc.SetNumber("defaultklimit", defaultLimit);
            doc.Properties.Add(new FlashLocalStorageSettings.SolProperty { Name = "domains", RawValue = new byte[] { 3, 0, 0, 9 } });
            string path = FlashLocalStorageSettings.GetGlobalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllBytes(path, doc.Serialize());
            return path;
        }

        [Theory]
        [InlineData(100.0)]
        [InlineData(1024.0)]
        [InlineData(10240.0)]
        [InlineData(-2.0)]
        public void RepresentativeElevenFieldFixturePreservesEveryUnrelatedByte(double target)
        {
            byte[] before = RepresentativeLocal();
            Assert.Equal(209, before.Length);
            Assert.Equal(203, before[5]);
            string path = WriteLocal(before);
            var result = FlashLocalStorageSettings.SetLocalLimitKb(target, _root);
            Assert.True(result.Ok);
            Assert.Equal("completed", result.WriteState);
            Assert.Equal(target, result.LimitKb);
            Assert.Equal(RepresentativeLocal(target), File.ReadAllBytes(path));
            // 相同显式设置可重入，既无格式扩张也不改变旁支字段。
            Assert.True(FlashLocalStorageSettings.SetLocalLimitKb(target, _root).Ok);
            Assert.Equal(RepresentativeLocal(target), File.ReadAllBytes(path));
        }

        [Theory]
        [InlineData("length_plus")]
        [InlineData("length_minus")]
        [InlineData("truncated")]
        [InlineData("unknown_amf")]
        [InlineData("amf3")]
        public void UnknownLocalNeverFallsBackAndWritePreservesOriginal(string fault)
        {
            byte[] bytes = RepresentativeLocal();
            if (fault == "length_plus") bytes[5]++;
            if (fault == "length_minus") bytes[5]--;
            if (fault == "truncated") bytes = bytes.Take(bytes.Length - 1).ToArray();
            if (fault == "unknown_amf") bytes[43] = 0x11; // allow 的 AMF0 marker
            if (fault == "amf3") bytes[35] = 3; // SOL 的 AMF version
            string path = WriteLocal(bytes);
            WriteGlobal();
            var current = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.False(current.Ok);
            Assert.Null(current.LimitKb);
            Assert.Null(current.LimitBytes);
            Assert.Equal("unknown", current.Status);
            Assert.Equal(100.0, current.GlobalDefaultLimitKb);
            Assert.Equal(JTokenType.Null, current.ToJson()["limitKb"].Type);
            Assert.False(current.ToJson().Value<bool>("quotaKnown"));
            Assert.False(FlashLocalStorageSettings.SetLocalLimitKb(-2, _root).Ok);
            Assert.Equal(bytes, File.ReadAllBytes(path));
        }

        [Fact]
        public void CorruptGlobalRemainsIndependentWhenLocalIsExplicitButBlocksFallbackAndWrites()
        {
            WriteLocal(RepresentativeLocal());
            string global = WriteGlobal();
            byte[] broken = new byte[] { 0, 1, 2, 3 };
            File.WriteAllBytes(global, broken);
            var explicitLocal = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.True(explicitLocal.Ok);
            Assert.True(explicitLocal.Unlimited);
            Assert.Equal("local_settings", explicitLocal.Source);
            Assert.NotNull(explicitLocal.GlobalError);
            Assert.Null(explicitLocal.GlobalDefaultLimitKb);
            Assert.True(explicitLocal.NeedsAttention);
            byte[] originalLocal = File.ReadAllBytes(FlashLocalStorageSettings.GetLocalSettingsSolPath(_root));
            var write = FlashLocalStorageSettings.SetLocalLimitKb(1024, _root);
            Assert.Equal("not_started", write.WriteState);
            Assert.False(write.Ok);
            Assert.Equal(originalLocal, File.ReadAllBytes(FlashLocalStorageSettings.GetLocalSettingsSolPath(_root)));
            Assert.Equal(broken, File.ReadAllBytes(global));
            WriteLocal(RepresentativeLocal(-1));
            Assert.Equal("unknown", FlashLocalStorageSettings.ReadStatus(_root).Status);
            File.Delete(FlashLocalStorageSettings.GetLocalSettingsSolPath(_root));
            Assert.Equal("unknown", FlashLocalStorageSettings.ReadStatus(_root).Status);
        }

        [Theory]
        [InlineData(-3.0)]
        [InlineData(-1.6)]
        [InlineData(double.NaN)]
        [InlineData(double.PositiveInfinity)]
        public void UnknownQuotaValuesAreNotUnlimitedOrDefault(double value)
        {
            WriteLocal(RepresentativeLocal(value));
            var result = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.False(result.Ok);
            Assert.False(result.Unlimited);
            Assert.Null(result.LimitKb);
            Assert.Equal("unknown", result.Status);
        }

        [Fact]
        public void LocalMinusOneUsesGlobalAndLowHeadroomIsNotExceeded()
        {
            WriteLocal(RepresentativeLocal(-1));
            WriteGlobal(1024);
            string usage = Path.Combine(FlashLocalStorageSettings.GetSharedObjectsRoot(_root), "fixture", "localhost");
            Directory.CreateDirectory(usage);
            File.WriteAllBytes(Path.Combine(usage, "save.sol"), new byte[1000 * 1024]);
            var status = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.Equal("default_settings", status.Source);
            Assert.Equal(1024.0, status.LimitKb);
            Assert.Equal("low_headroom", status.Status);
            File.WriteAllBytes(Path.Combine(usage, "save.sol"), new byte[1024 * 1024]);
            Assert.Equal("exceeded", FlashLocalStorageSettings.ReadStatus(_root).Status);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void PartialSecondFileFailureIsReportedAndCanBeExplicitlyRetried(bool unconfirmed)
        {
            WriteLocal(RepresentativeLocal(100));
            string global = WriteGlobal();
            byte[] before = File.ReadAllBytes(global);
            var result = FlashLocalStorageSettings.SetLocalLimitKb(1024, _root, (path, bytes) =>
            {
                if (path == global)
                {
                    if (unconfirmed) throw new FileCommitUnconfirmedException("fixture", new IOException("fixture"));
                    throw new IOException("fixture");
                }
                DurableFileWriter.WriteAllBytes(path, bytes);
            });
            Assert.False(result.Ok);
            Assert.Equal(unconfirmed ? "partial_unknown" : "partial", result.WriteState);
            Assert.Equal(1024.0, result.LimitKb);
            Assert.Equal(before, File.ReadAllBytes(global));
            var refreshed = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.Null(refreshed.WriteState); // 读取事实不是上次 mutation 的成功回执
            Assert.True(FlashLocalStorageSettings.SetLocalLimitKb(1024, _root).Ok);
        }

        [Fact]
        public void FirstFileUnconfirmedIsNotReportedAsNotStarted()
        {
            WriteLocal(RepresentativeLocal(100));
            var result = FlashLocalStorageSettings.SetLocalLimitKb(1024, _root, (path, bytes) =>
            {
                throw new FileCommitUnconfirmedException("fixture", new IOException("fixture"));
            });
            Assert.False(result.Ok);
            Assert.Equal("unknown", result.WriteState);
        }

        [Theory]
        [InlineData("length")]
        [InlineData("short")]
        [InlineData("changing")]
        [InlineData("io")]
        public void TransientSamplesRecoverWithinBoundWithoutRelaxingParser(string fault)
        {
            int samples = 0;
            byte[] good = RepresentativeLocal();
            Assert.True(FlashLocalStorageSettings.TryReadSolSamples(() =>
            {
                samples++;
                if (samples == 1)
                {
                    if (fault == "io") throw new IOException("fixture");
                    if (fault == "short" || fault == "changing") return new UnstableStream(good, fault);
                    var bad = (byte[])good.Clone(); bad[5]--;
                    return new MemoryStream(bad);
                }
                return new MemoryStream(good);
            }, "local", out var parsed, out var error));
            Assert.Equal(2, samples);
            Assert.Null(error);
            Assert.Equal(11, parsed.Properties.Count);
        }

        [Fact]
        public void StableBadLengthStopsAtThreeSamplesAndUnknownAmfIsNeverRetried()
        {
            byte[] bytes = RepresentativeLocal(); bytes[5]--;
            int samples = 0;
            Assert.False(FlashLocalStorageSettings.TryReadSolSamples(() =>
            {
                samples++;
                return new MemoryStream(bytes);
            }, "local", out _, out var error));
            Assert.Equal(3, samples);
            Assert.Equal("body_length_mismatch", error);
            bytes = RepresentativeLocal(); bytes[43] = 0x11;
            samples = 0;
            Assert.False(FlashLocalStorageSettings.TryReadSolSamples(() =>
            {
                samples++;
                return new MemoryStream(bytes);
            }, "local", out _, out error));
            Assert.Equal(1, samples);
            Assert.Equal("bad_amf0_value", error);
        }

        [Theory]
        [InlineData("local")]
        [InlineData("global")]
        public void DuplicateQuotaPropertiesFailClosedWithoutChangingEitherFile(string role)
        {
            string local = WriteLocal(RepresentativeLocal(100));
            string global = WriteGlobal();
            string target = role == "local" ? local : global;
            Assert.True(FlashLocalStorageSettings.SolDocument.TryParse(File.ReadAllBytes(target), out var doc, out _));
            doc.Properties.Add(new FlashLocalStorageSettings.SolProperty
            {
                Name = role == "local" ? "klimit" : "defaultklimit",
                RawValue = Convert.FromHexString("00C000000000000000")
            });
            File.WriteAllBytes(target, doc.Serialize());
            byte[] beforeLocal = File.ReadAllBytes(local), beforeGlobal = File.ReadAllBytes(global);
            Assert.False(FlashLocalStorageSettings.SolDocument.TryParse(File.ReadAllBytes(target), out _, out var error));
            Assert.Equal("duplicate_property", error);
            var read = FlashLocalStorageSettings.ReadStatus(_root);
            if (role == "local") Assert.Null(read.LimitKb);
            else
            {
                Assert.Equal(100.0, read.LimitKb); // explicit local survives an independent bad global
                Assert.Equal("global_duplicate_property", read.GlobalError);
            }
            var write = FlashLocalStorageSettings.SetLocalLimitKb(1024, _root);
            Assert.False(write.Ok);
            Assert.Equal("not_started", write.WriteState);
            Assert.Equal(beforeLocal, File.ReadAllBytes(local));
            Assert.Equal(beforeGlobal, File.ReadAllBytes(global));
        }

        [Fact]
        public void GlobalWithoutDomainsPropertyIsSafelyPatchedPreservingOtherFields()
        {
            string local = WriteLocal(RepresentativeLocal(100));
            var globalDoc = new FlashLocalStorageSettings.SolDocument("settings");
            globalDoc.SetNumber("defaultklimit", 100.0);
            globalDoc.Properties.Add(new FlashLocalStorageSettings.SolProperty
            {
                Name = "customRaw",
                RawValue = new byte[] { 0x02, 0x00, 0x02, (byte)'o', (byte)'k' }
            });
            string global = FlashLocalStorageSettings.GetGlobalSettingsSolPath(_root);
            Directory.CreateDirectory(Path.GetDirectoryName(global));
            File.WriteAllBytes(global, globalDoc.Serialize());

            var write = FlashLocalStorageSettings.SetLocalLimitKb(10240, _root);
            Assert.True(write.Ok);
            Assert.Equal("completed", write.WriteState);
            Assert.Equal(10240.0, write.LimitKb);
            Assert.True(FlashLocalStorageSettings.SolDocument.TryParse(File.ReadAllBytes(global), out var parsed, out _));
            Assert.True(parsed.TryEnsureDomainFlag("domains", "local", true, out bool changedAgain));
            Assert.False(changedAgain);
            Assert.Equal(new byte[] { 0x02, 0x00, 0x02, (byte)'o', (byte)'k' },
                parsed.Properties.Single(p => p.Name == "customRaw").RawValue);
        }

        [Theory]
        [InlineData("bool")]
        [InlineData("neg3")]
        public void UnknownExistingLocalKlimitIsPreservedWithoutOverwrite(string shape)
        {
            var doc = new FlashLocalStorageSettings.SolDocument("local/settings");
            doc.SetBool("allow", true);
            if (shape == "bool") doc.SetBool("klimit", true);
            else doc.SetNumber("klimit", -3.0);
            string local = WriteLocal(doc.Serialize());
            byte[] beforeLocal = File.ReadAllBytes(local);

            var status = FlashLocalStorageSettings.ReadStatus(_root);
            Assert.False(status.Ok);
            Assert.Equal("unknown", status.Status);
            Assert.Null(status.LimitKb);

            var write = FlashLocalStorageSettings.SetLocalLimitKb(10240, _root);
            Assert.False(write.Ok);
            Assert.Equal("sol_parse_failed:local_unknown_limit", write.Error);
            Assert.Equal("not_started", write.WriteState);
            Assert.Equal(beforeLocal, File.ReadAllBytes(local));
        }

        [Fact]
        public void NonBooleanGlobalDomainLocalEntryFailsClosedPreservingBytes()
        {
            string local = WriteLocal(RepresentativeLocal(100));
            string global = WriteGlobal();
            Assert.True(FlashLocalStorageSettings.SolDocument.TryParse(File.ReadAllBytes(global), out var doc, out _));
            doc.Properties.Single(p => p.Name == "domains").RawValue = new byte[]
            {
                3,
                0, 5, (byte)'l', (byte)'o', (byte)'c', (byte)'a', (byte)'l', 2, 0, 3, (byte)'y', (byte)'e', (byte)'s',
                0, 0, 9
            };
            File.WriteAllBytes(global, doc.Serialize());
            byte[] beforeLocal = File.ReadAllBytes(local), beforeGlobal = File.ReadAllBytes(global);

            var write = FlashLocalStorageSettings.SetLocalLimitKb(10240, _root);
            Assert.False(write.Ok);
            Assert.Equal("global_domains_unsupported", write.Error);
            Assert.Equal("not_started", write.WriteState);
            Assert.Equal(beforeLocal, File.ReadAllBytes(local));
            Assert.Equal(beforeGlobal, File.ReadAllBytes(global));
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void PostCommitReadbackDriftOrCorruptionDoesNotReportCompleted(bool revertToOldLimit)
        {
            string local = WriteLocal(RepresentativeLocal(100));
            WriteGlobal();
            byte[] oldLocal = File.ReadAllBytes(local);

            var write = FlashLocalStorageSettings.SetLocalLimitKb(10240, _root, (path, bytes) =>
            {
                File.WriteAllBytes(path, bytes);
                if (string.Equals(path, local, StringComparison.OrdinalIgnoreCase))
                {
                    File.WriteAllBytes(path, revertToOldLimit ? oldLocal : new byte[] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 });
                }
            });

            Assert.False(write.Ok);
            Assert.Equal("unknown", write.WriteState);
            Assert.True(write.NeedsAttention);
            if (revertToOldLimit)
            {
                Assert.Equal("readback_mismatch", write.Error);
                Assert.Equal(100.0, write.LimitKb);
            }
            else
            {
                Assert.StartsWith("readback_failed:", write.Error);
                Assert.Null(write.LimitKb);
            }
        }

        [Fact]
        public void DuplicateLocalDomainFailsClosedEvenWhenFirstValueAlreadyMatches()
        {
            string local = WriteLocal(RepresentativeLocal(100));
            string global = WriteGlobal();
            Assert.True(FlashLocalStorageSettings.SolDocument.TryParse(File.ReadAllBytes(global), out var doc, out _));
            doc.Properties.Single(p => p.Name == "domains").RawValue = new byte[]
            {
                3,
                0, 5, (byte)'l', (byte)'o', (byte)'c', (byte)'a', (byte)'l', 1, 1,
                0, 5, (byte)'l', (byte)'o', (byte)'c', (byte)'a', (byte)'l', 1, 0,
                0, 0, 9
            };
            File.WriteAllBytes(global, doc.Serialize());
            byte[] beforeLocal = File.ReadAllBytes(local), beforeGlobal = File.ReadAllBytes(global);
            var write = FlashLocalStorageSettings.SetLocalLimitKb(1024, _root);
            Assert.False(write.Ok);
            Assert.Equal("global_domains_unsupported", write.Error);
            Assert.Equal("not_started", write.WriteState);
            Assert.Equal(beforeLocal, File.ReadAllBytes(local));
            Assert.Equal(beforeGlobal, File.ReadAllBytes(global));
        }

        private sealed class UnstableStream : MemoryStream
        {
            private readonly string fault;
            private bool read;
            internal UnstableStream(byte[] bytes, string fault) : base(bytes) { this.fault = fault; }
            public override long Length => base.Length + (read && fault == "changing" ? 1 : 0);
            public override int Read(byte[] buffer, int offset, int count)
            {
                if (read && fault == "short") return 0;
                read = true;
                return base.Read(buffer, offset, fault == "short" ? count - 1 : count);
            }
        }

        public void Dispose()
        {
            string resolved = Path.GetFullPath(_root);
            if (!resolved.StartsWith(Path.GetFullPath(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("fixture cleanup escaped temporary root");
            if (Directory.Exists(resolved)) Directory.Delete(resolved, true);
        }
    }
}
