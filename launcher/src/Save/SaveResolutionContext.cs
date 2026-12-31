using CF7Launcher.Tasks;

namespace CF7Launcher.Save
{
    public class SaveResolutionContext
    {
        // The old launcher unconditionally writes shadows into saves/*.json.
        // It must never be able to replace a current role by writing a shadow.
        internal static string LegacyPath(string projectRoot) =>
            System.IO.Path.GetFullPath(System.IO.Path.Combine(projectRoot, "saves"));
        internal static string SavesPath(string projectRoot) =>
            System.IO.Path.Combine(LegacyPath(projectRoot), "slots-v1");

        public readonly SolFileLocator Locator;
        public readonly ArchiveTask Archive;
        public readonly string SwfPath;
        // ProjectRoot: 由 diagnostic / audio_preview 等 BMH 命令使用。在 v1 加入；
        // 老调用方不传时设为 null，相关命令自行降级（diagnostic 直接报错）。
        public readonly string ProjectRoot;
        internal SettingsRecoveryGate SettingsRecovery;
        internal bool CanMutate(string slot)=>SettingsRecovery?.MayWrite(slot) ?? true;

        public SaveResolutionContext(SolFileLocator locator, ArchiveTask archive, string swfPath, string projectRoot = null)
        {
            Locator = locator;
            Archive = archive;
            SwfPath = swfPath;
            ProjectRoot = projectRoot;
        }
    }
}
