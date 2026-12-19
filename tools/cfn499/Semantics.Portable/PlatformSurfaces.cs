// Only process logging and the unused native-socket constructor surface are
// replaced. Tests inject the existing transport delegate. Task, tracker, journal,
// file writer, canonical encoding and cold-recovery code are linked unchanged.
using System;

namespace CF7Launcher.Guardian
{
    internal static class LogManager
    {
        internal static void Log(string message) { }
    }
}

namespace CF7Launcher.Bus
{
    public sealed class XmlSocketServer
    {
        public bool IsClientReady => throw new NotSupportedException("Use the owned test transport delegate.");
        public bool TrySend(string message) => throw new NotSupportedException("No native socket in portable tests.");
    }
}
