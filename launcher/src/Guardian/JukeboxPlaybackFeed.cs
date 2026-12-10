using System;
using System.Globalization;
using System.Threading.Tasks;
using System.Windows.Forms;
using CF7Launcher.Audio;
using Newtonsoft.Json;

namespace CF7Launcher.Guardian
{
    internal sealed class JukeboxPlaybackFeed : IDisposable
    {
        private readonly Timer _timer;
        private readonly Func<AudioCoordinatorSnapshotV2> _readPlayback;
        private readonly Action<string> _postToWeb;
        private string _panelInstance;
        private bool _reading;

        internal JukeboxPlaybackFeed(bool disableVisualizers,
            Func<AudioCoordinatorSnapshotV2> readPlayback, Action<string> postToWeb)
        {
            _readPlayback = readPlayback;
            _postToWeb = postToWeb;
            // 低特效仍要更新播放时间。
            _timer = new Timer { Interval = disableVisualizers ? 250 : 60 };
            _timer.Tick += async (_, _) => await PublishSampleAsync();
        }

        internal void SetPanel(string panel, string instance)
        {
            _panelInstance = panel == "jukebox" ? instance : null;
            _timer.Enabled = !string.IsNullOrEmpty(_panelInstance);
        }

        internal async Task PublishSampleAsync()
        {
            string instance = _panelInstance;
            if (string.IsNullOrEmpty(instance) || _reading) return;
            _reading = true;
            try
            {
                // 音频 owner 可能正在重建设备；避免阻塞 UI，也不堆积采样请求。
                var sample = await Task.Run(_readPlayback);
                if (_panelInstance != instance) return;
                _postToWeb(JsonConvert.SerializeObject(new
                {
                    type = "audio",
                    l = sample.PeakLeft,
                    r = sample.PeakRight,
                    p = sample.BgmPlaying ? 1 : 0,
                    paused = sample.BgmPaused,
                    c = sample.CursorSeconds,
                    d = sample.LengthSeconds
                }));
            }
            finally { _reading = false; }
        }

        internal static bool TryCreateTrackEndMessage(
            AudioCoordinatorSnapshotV2 completed,
            AudioCoordinatorSnapshotV2 current,
            out string message)
        {
            message = null;
            if (completed == null || current == null ||
                !completed.IsReady || !current.IsReady ||
                !completed.BgmEnded || !current.BgmEnded ||
                string.IsNullOrEmpty(completed.SourceRequestId) ||
                !string.Equals(completed.SourceRequestId, current.SourceRequestId,
                    StringComparison.Ordinal) ||
                !string.Equals(completed.AudioSessionId, current.AudioSessionId,
                    StringComparison.Ordinal) ||
                completed.AudioReadyGeneration != current.AudioReadyGeneration ||
                completed.DeviceGeneration != current.DeviceGeneration)
                return false;

            message = JsonConvert.SerializeObject(new
            {
                task = "cmd",
                action = "jukeboxTrackEnd",
                requestId = completed.SourceRequestId,
                audioSessionId = completed.AudioSessionId,
                audioReadyGeneration = completed.AudioReadyGeneration.ToString(CultureInfo.InvariantCulture),
                deviceGeneration = completed.DeviceGeneration.ToString(CultureInfo.InvariantCulture)
            });
            return true;
        }

        public void Dispose()
        {
            _panelInstance = null;
            _timer.Dispose();
        }
    }
}
