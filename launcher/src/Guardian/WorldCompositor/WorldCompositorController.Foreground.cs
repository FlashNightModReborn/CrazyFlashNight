using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using CF7Launcher.Audio;

namespace CF7Launcher.Guardian.WorldCompositor;

internal sealed partial class NativeCompositorSession
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private unsafe delegate int MapPoseDelegate(IntPtr handle,float* items,int count,ulong scene,int epoch,int frame);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate int MapStatsDelegate(IntPtr handle,[Out] ulong[] buffer,int count);
    private readonly CombatFxAtlasDelegate _mapAtlas;
    private readonly MapPoseDelegate _mapPose;
    private readonly MapStatsDelegate _mapStats;
    private bool _mapReady;
    internal bool EnsureMapArt(MapArtwork art)
    {
        if (_mapReady)return true;
        if (_session==IntPtr.Zero || _mapAtlas==null || _mapPose==null)return false;
        return _mapReady=_mapAtlas(_session,art.Pixels,art.Width,art.Height,art.Pixels.Length)==1;
    }
    internal unsafe bool StageMap(MapPerformance pose,long scene,int epoch,int frame)
    {
        if (!_mapReady || _session==IntPtr.Zero)return false;
        fixed(float* p=pose.Quads)return _mapPose(_session,p,pose.Count,(ulong)scene,epoch,frame)==1;
    }
    internal unsafe void ClearMap()
    {
        if(_mapReady && _session!=IntPtr.Zero)_mapPose(_session,null,0,0,-1,-1);
    }
    internal bool ReadMap(ulong[] stats) => _mapReady && _mapStats!=null && _session!=IntPtr.Zero &&
        _mapStats(_session,stats,stats.Length)==1;
}

internal sealed partial class WorldCompositorController
{
    private readonly string _mapRoot;
    private readonly bool _mapDisabled=Environment.GetEnvironmentVariable("CF7_FOREGROUND_OFF")=="1";
    private readonly bool _mapDiagnostics=Environment.GetEnvironmentVariable("CF7_FOREGROUND_DIAGNOSTICS")=="1";
    private Task<MapArtwork> _mapLoad;
    private MapPerformance _performance;
    private MapCue _mapCue;
    private long _mapScene;
    private int _mapTick=-1,_mapReports;
    private bool _mapFailed,_mapPoseSubmitted;
    private readonly ulong[] _mapStats=new ulong[6];
    private Task<float> _meter;
    private long _meterAt;
    private float _music;

    // Same lock as projectile capture and world lighting. A hold revokes ownership
    // immediately, even if a transition is interrupted before another F packet.
    private void AdoptMapLocked(WorldLightingFrame frame)
    {
        var cue=frame.Ready && !_mapDisabled ? frame.Foreground : null;
        if(_mapScene!=frame.Scene || cue?.Profile!=_mapCue?.Profile || cue?.Epoch!=_mapCue?.Epoch ||
            cue?.Stage!=_mapCue?.Stage || cue?.Room!=_mapCue?.Room || cue?.Url!=_mapCue?.Url) {
            ClearMapLocked();
            if(cue!=null) {
                _mapScene=frame.Scene;
                _mapLoad??=Task.Run(()=>new MapArtwork(_mapRoot));
                LogManager.Log($"event=map_foreground_request scene={frame.Scene} profile={cue.Profile} epoch={cue.Epoch} url={cue.Url}");
            }
        }
        if(cue!=null && (_mapCue?.Members!=cue.Members || _mapCue.Wave!=cue.Wave || _mapCue.Ended!=cue.Ended))
            LogManager.Log($"event=map_foreground_cue scene={frame.Scene} profile={cue.Profile} wave={cue.Wave} members={cue.Members} ended={cue.Ended}");
        _mapCue=cue;
    }
    private void ClearMapLocked()
    {
        RetireMapPoseLocked();
        if(_mapCue!=null){
            LogManager.Log($"event=map_foreground_retired scene={_mapScene} profile={_mapCue.Profile}");
        }
        _mapCue=null;_mapScene=0;_mapTick=-1;_mapReports=0;_performance=null;
        _meter=null;_meterAt=0;_music=0;_mapFailed=false;
    }
    private void RetireMapPoseLocked(bool force=false)
    {
        if(!_mapPoseSubmitted && !force)return;
        _mapPoseSubmitted=false;
        try { _native?.ClearMap(); }
        catch(Exception error) {
            _mapFailed=true;
            LogManager.Log("event=map_foreground_disabled reason=clear_"+error.Message);
        }
    }

    // Observe the existing audio owner, never synchronously wait for the device
    // on the socket or presentation threads. Discard meter results on scene change.
    private float MusicLevel()
    {
        if(_meter?.IsCompleted==true) {
            _music=_meter.IsCompletedSuccessfully?_meter.Result:0;
            _meter=null;
        }
        long now=Stopwatch.GetTimestamp();
        if(_meter==null && now-_meterAt>=Stopwatch.Frequency/12) {
            _meterAt=now;
            _meter=Task.Run(static ()=>{
                try {
                    var audio=AudioEngine.ReadBgmPlayback();
                    float peak=Math.Max(audio.PeakLeft,audio.PeakRight);
                    return audio.BgmPlaying && !audio.BgmPaused && float.IsFinite(peak)
                        ? Math.Clamp(peak,0f,1f) : 0f;
                } catch(Exception){return 0f;}
            });
        }
        return _music;
    }

    private void StageMapLocked(BulletVisualFrame frame,float x,float y,float scale)
    {
        var cue=_mapCue;
        if(cue==null || _mapFailed)return;
        if(_mapTick<0 || _transitionInputHeld || _shakePanelBlocked ||
            _lighting.Pending || _lighting.WaitingForCapture || _lighting.ReadyScene!=_mapScene ||
            !MapForegroundCatalog.FrameMatches(cue.Epoch,frame.Epoch,frame.Frame,frame.ChainEpoch,frame.ChainFrame) ||
            _mapLoad?.IsCompleted!=true) { RetireMapPoseLocked();return; }
        try {
            var art=_mapLoad.GetAwaiter().GetResult();
            var profile=art.Catalog.Resolve(cue.Profile,cue.Stage,cue.Room,cue.Url,cue.Wave);
            if(profile==null) { RetireMapPoseLocked();return; }
            if(!_native.EnsureMapArt(art))throw new InvalidOperationException("missing_atlas_extension");
            _performance??=new MapPerformance(art.Pieces,art.Catalog);
            float level=profile.Template is "concert" or "riot" ? MusicLevel() : 0;
            int count=_performance.Draw(cue,_mapTick,x,y,scale,level);
            if(count==0) { RetireMapPoseLocked();return; }
            if(!_native.StageMap(_performance,_mapScene,frame.Epoch,frame.Frame))throw new InvalidOperationException("pose_rejected");
            _mapPoseSubmitted=true;
            if(_mapReports++==0)
                LogManager.Log($"event=map_foreground_active scene={_mapScene} profile={cue.Profile} tick={_mapTick} count={count} epoch={frame.Epoch} frame={frame.Frame}");
            if(_mapDiagnostics && _mapReports%15==1 && _native.ReadMap(_mapStats))
                LogManager.Log(FormattableString.Invariant($"event=map_foreground_sample scene={_mapScene} profile={cue.Profile} tick={_mapTick} count={count} frame={frame.Frame} level={level:F3} cameraX={x:F2} cameraY={y:F2} zoom={scale:F4} draws={_mapStats[0]} uploads={_mapStats[1]} samples={_mapStats[2]} visible={_mapStats[3]} gpuUs={_mapStats[4]} errors={_mapStats[5]}"));
        } catch(Exception ex) {
            // Never send optional art faults down the projectile failure path.
            _mapFailed=true;RetireMapPoseLocked(true);
            LogManager.Log("event=map_foreground_disabled reason="+ex.Message);
        }
    }
}
