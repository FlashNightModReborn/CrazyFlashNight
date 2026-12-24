// This portable suite never creates a WinForms window or opens a player log.
// Only the UI log sink is replaced. Authorization, parsing and resource mapping
// compile from production source; tests inject the existing content/access ports.
namespace CF7Launcher.Guardian
{
    internal static class LogManager
    {
        internal static void Log(string message) { }
    }
}
