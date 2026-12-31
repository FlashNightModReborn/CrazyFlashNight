using System;

// Only external I/O surfaces are substituted. Every Task, validator, serializer,
// pending tracker and owner-routing method under test comes from production source.
// Tests inject transport delegates; accidentally using the real-socket constructor fails.
namespace CF7Launcher.Bus
{
    public sealed class XmlSocketServer
    {
        public bool IsClientReady => throw new NotSupportedException("No native socket in portable tests");
        public bool TrySend(string payload) => throw new NotSupportedException("No native socket in portable tests");
        public int CurrentGeneration => throw new NotSupportedException("No native socket in portable tests");
        internal bool TrySendIfGen(string data, int expectedGen, out bool writeStarted) => throw new NotSupportedException("No native socket in portable tests");
    }
}

namespace CF7Launcher.Guardian
{
    // Preserve the existing test-sink behavior, including throwing sinks. This host
    // does not claim to test the WinForms/file logging surfaces.
    public static class LogManager
    {
        private static volatile Action<string> _sink;
        public static void SetSink(Action<string> sink) { _sink = sink; }
        public static void ResetSink() { _sink = null; }
        public static void Log(string message) { _sink?.Invoke(message); }
    }
}
