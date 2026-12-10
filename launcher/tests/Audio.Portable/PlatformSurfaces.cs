// Portable tests execute the production audio owner/catalog with the original
// xUnit fake-native ports. These adapters replace only process logging and the
// WinForms message-loop timer; they do not simulate a device or a Windows UI.
using System;

namespace CF7Launcher.Guardian
{
    internal static class LogManager
    {
        internal static void Log(string message) { }
    }

    internal static class PerfTrace
    {
        internal static void Mark(string name, string detail) { }
    }
}

namespace System.Windows.Forms
{
    internal sealed class Timer : IDisposable
    {
        public int Interval { get; set; }
        public bool Enabled { get; set; }
        // Feed tests invoke PublishSampleAsync directly; a Linux timer must not
        // impersonate WinForms UI dispatch. Real UI scheduling remains native QA.
        public event EventHandler Tick { add { } remove { } }
        public void Dispose() { Enabled = false; }
    }
}
