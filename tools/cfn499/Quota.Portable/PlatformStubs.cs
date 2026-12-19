// Portable runner only: production quota/parser/writer and xUnit cases are linked unchanged.
// Windows process/Host logging adapters are outside these filesystem tests.
namespace CF7Launcher.Guardian
{
    internal static class LogManager
    {
        internal static void Log(string message) { System.Console.WriteLine(message); }
    }
}
namespace CF7Launcher.ArenaWorker
{
    internal static class ArenaWorkerPolicy
    {
        internal static string CanonicalPath(string path) => System.IO.Path.GetFullPath(path);
    }
}
