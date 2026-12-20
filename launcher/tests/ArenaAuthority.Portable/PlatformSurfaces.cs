using System;
using Newtonsoft.Json.Linq;
// Only platform transport/calibration/tooltip surfaces are replaced. Selection, source parsing,
// identity, command construction and response/timeout processing compile directly from production.
namespace CF7Launcher { internal static class LogManager { internal static void Log(string value) { } } }
namespace CF7Launcher.Bus { public sealed class XmlSocketServer { public bool IsClientReady => throw new NotSupportedException(); public void Send(string value) => throw new NotSupportedException(); } }
namespace CF7Launcher.Guardian { internal sealed class PortableNamespace { } }
namespace CF7Launcher.Tasks
{
    public sealed class ArenaCalibrationTask
    {
        public void SetBatchCompletedHandler(Action<JObject> value) => throw new NotSupportedException();
        public JObject StartSingleDeferred(JObject control, Action<JObject> started, out Action worker) => throw new NotSupportedException();
        public string HandleControl(JObject control) => throw new NotSupportedException();
    }
}
namespace CF7Launcher.Tooltips
{
    internal sealed class TooltipResponseOwner
    {
        internal static TooltipResponseOwner NoPending => null;
        internal static TooltipResponseOwner Create(string a, string b, object c, string d, int e, object f, Func<bool> active, Action stale) => new TooltipResponseOwner();
    }
}
