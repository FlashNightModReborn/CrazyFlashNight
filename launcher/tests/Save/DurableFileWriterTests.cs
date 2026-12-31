using System;
using System.IO;
using System.Text;
using CF7Launcher.Save;
using Xunit;

namespace CF7Launcher.Tests.Save
{
    public sealed class DurableFileWriterTests : IDisposable
    {
        private readonly string root = Path.Combine(Path.GetTempPath(), "cf7-durable-" + Guid.NewGuid().ToString("N"));
        public DurableFileWriterTests() { Directory.CreateDirectory(root); }
        private string Target => Path.Combine(root, "测试存档.json");
        private static readonly Encoding Utf8 = new UTF8Encoding(false);

        [Fact]
        public void NewAndReplacementAreReadableWithoutArtifacts()
        {
            DurableFileWriter.WriteAllText(Target, "旧数据", Utf8);
            DurableFileWriter.WriteAllText(Target, "新数据", Utf8);
            Assert.Equal("新数据", File.ReadAllText(Target));
            Assert.Single(Directory.GetFiles(root));
        }

        [Fact]
        public void CommitRejectedPreservesPriorBytesAndRecoveryCopy()
        {
            File.WriteAllText(Target, "old", Utf8);
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllText(Target, "new", Utf8,
                (temporary, target) => { throw new IOException("injected replacement denial"); }));
            Assert.Equal("old", File.ReadAllText(Target));
            Assert.Equal("old", File.ReadAllText(Assert.Single(Directory.GetFiles(root, "*.previous-*"))));
            Assert.Empty(Directory.GetFiles(root, "*.tmp-*"));
        }

        [Fact]
        public void PartialReplacementFailureRestoresMissingTarget()
        {
            File.WriteAllText(Target, "old", Utf8);
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllText(Target, "new", Utf8,
                (temporary, target) => { File.Delete(target); throw new IOException("injected partial replacement"); }));
            Assert.Equal("old", File.ReadAllText(Target));
            Assert.Single(Directory.GetFiles(root));
        }

        [Fact]
        public void ThrowAfterCommitIsReconciledAsSuccess()
        {
            File.WriteAllText(Target, "old", Utf8);
            DurableFileWriter.WriteAllText(Target, "new", Utf8, (temporary, target) =>
            {
                File.Replace(temporary, target, null);
                throw new IOException("injected unknown return after commit");
            });
            Assert.Equal("new", File.ReadAllText(Target));
            Assert.Single(Directory.GetFiles(root));
        }

        [Fact]
        public void UnreadableCommittedTargetRemainsUnconfirmedWithPriorCopy()
        {
            File.WriteAllText(Target, "old", Utf8);
            FileStream held = null;
            try
            {
                Assert.Throws<FileCommitUnconfirmedException>(() => DurableFileWriter.WriteAllText(Target, "new", Utf8,
                    (temporary, target) =>
                    {
                        File.Replace(temporary, target, null);
                        held = new FileStream(target, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                        throw new IOException("committed but readback is inaccessible");
                    }));
            }
            finally { held?.Dispose(); }
            Assert.Equal("new", File.ReadAllText(Target));
            Assert.Equal("old", File.ReadAllText(Assert.Single(Directory.GetFiles(root, "*.previous-*"))));
        }

        [Fact]
        public void LockedPriorFileIsNotTruncated()
        {
            File.WriteAllText(Target, "old", Utf8);
            using (new FileStream(Target, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                Assert.Throws<IOException>(() => DurableFileWriter.WriteAllText(Target, "new", Utf8));
            Assert.Equal("old", File.ReadAllText(Target));
            Assert.Single(Directory.GetFiles(root));
        }

        [Fact]
        public void NewFileMoveFailureDoesNotInventCommittedTarget()
        {
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllText(Target, "new", Utf8,
                (temporary, target) => { throw new IOException("injected move denial"); }));
            Assert.False(File.Exists(Target));
            Assert.Empty(Directory.GetFiles(root));
        }

        [Theory]
        [InlineData("first")]
        [InlineData("other")]
        public void CreateOnlyKeepsOnePublisherWithoutBackupArtifacts(string contender)
        {
            Assert.True(DurableFileWriter.TryCreateNewBytes(Target, Utf8.GetBytes("first")));
            Assert.False(DurableFileWriter.TryCreateNewBytes(Target, Utf8.GetBytes(contender)));
            Assert.Equal("first", File.ReadAllText(Target, Utf8));
            Assert.Equal(Target, Assert.Single(Directory.GetFiles(root)));
        }

        [Fact]
        public void CreateOnlyDoesNotInventSuccessForADirectory()
        {
            Directory.CreateDirectory(Target);
            var error = Record.Exception(() => DurableFileWriter.TryCreateNewBytes(Target, Utf8.GetBytes("blocked")));
            Assert.True(error is IOException || error is UnauthorizedAccessException);
            Assert.Empty(Directory.GetFiles(root));
            Assert.True(Directory.Exists(Target));
        }

        [Fact]
        public void ConditionalReplacementKeepsExactPriorBytesAcrossDeniedPublicationAndRetry()
        {
            string backup = Target + ".history";
            byte[] initial = Utf8.GetBytes("上一版");
            byte[] next = Utf8.GetBytes("下一版");
            File.WriteAllBytes(Target, initial);
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllBytes(Target, next,
                expectedCurrent: initial, retainedBackup: backup, beforePublish: () => throw new IOException("revoked")));
            Assert.Equal(initial, File.ReadAllBytes(Target));
            Assert.Equal(initial, File.ReadAllBytes(backup));
            DurableFileWriter.WriteAllBytes(Target, next, expectedCurrent: initial, retainedBackup: backup);
            Assert.Equal(next, File.ReadAllBytes(Target));
            Assert.Equal(initial, File.ReadAllBytes(backup));
            Assert.Empty(Directory.GetFiles(root, "*.tmp-*"));
        }

        [Theory]
        [InlineData("changed", null)]
        [InlineData(null, null)]
        [InlineData("old", "other")]
        public void ConditionalReplacementNeverOverwritesDivergentFiles(string current, string priorBackup)
        {
            string backup = Target + ".history";
            if (current != null) File.WriteAllText(Target, current, Utf8);
            if (priorBackup != null) File.WriteAllText(backup, priorBackup, Utf8);
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllBytes(Target, Utf8.GetBytes("new"),
                expectedCurrent: Utf8.GetBytes("old"), retainedBackup: backup));
            Assert.Equal(current, File.Exists(Target) ? File.ReadAllText(Target) : null);
            Assert.Equal(priorBackup ?? "old", File.ReadAllText(backup));
        }

        [Fact]
        public void CreateDeniedImmediatelyBeforeMovePublishesNothing()
        {
            Assert.Throws<IOException>(() => DurableFileWriter.TryCreateNewBytes(Target, Utf8.GetBytes("new"),
                () => throw new IOException("revoked")));
            Assert.Empty(Directory.GetFiles(root));
        }

        [Fact]
        public void FinalApprovalCannotHideAThirdPartyReplacement()
        {
            string backup = Target + ".history";
            File.WriteAllText(Target, "first", Utf8);
            Assert.Throws<IOException>(() => DurableFileWriter.WriteAllBytes(Target, Utf8.GetBytes("second"),
                expectedCurrent: Utf8.GetBytes("first"), retainedBackup: backup,
                beforePublish: () => File.WriteAllText(Target, "external", Utf8)));
            Assert.Equal("first", File.ReadAllText(backup));
            Assert.Equal("external", File.ReadAllText(Target));
        }

        public void Dispose()
        {
            string resolved = Path.GetFullPath(root);
            if (!resolved.StartsWith(Path.GetFullPath(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("fixture cleanup escaped temporary root");
            Directory.Delete(resolved, true);
        }
    }
}
