using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

namespace CF7Launcher.Guardian.WorldCompositor;

// Optional native unit-mask exports. Missing exports (older companion DLL) keep the
// session usable and simply disable night-vision unit separation.
internal sealed class NativeUnitMaskBinding
{
    internal const string MaskExport = "ProbeSetUnitMask", StyleExport = "ProbeSetNightVisionUnits", StatsExport = "ProbeReadUnitMaskStats";
    internal const int StatsCount = 8;
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    internal delegate int UnitMaskDelegate(IntPtr handle, IntPtr items, int count, ulong scene, int epoch, int frame);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    internal delegate int UnitStyleDelegate(IntPtr handle, IntPtr style, int count);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    internal delegate int UnitStatsDelegate(IntPtr handle, [Out] ulong[] values, int count);
    private readonly UnitMaskDelegate _mask;
    private readonly UnitStyleDelegate _style;
    private readonly UnitStatsDelegate _stats;
    internal static readonly NativeUnitMaskBinding Unavailable = new(null, null, null);
    private NativeUnitMaskBinding(UnitMaskDelegate mask, UnitStyleDelegate style, UnitStatsDelegate stats)
    { _mask = mask; _style = style; _stats = stats; }
    // Mask and style are a pair: one without the other cannot produce a valid frame.
    internal bool Available => _mask != null && _style != null;
    internal bool StatsAvailable => Available && _stats != null;

    internal static NativeUnitMaskBinding Resolve(Func<string, IntPtr> resolve)
    {
        IntPtr mask = resolve(MaskExport), style = resolve(StyleExport), stats = resolve(StatsExport);
        if (mask == IntPtr.Zero || style == IntPtr.Zero) return Unavailable;
        return new NativeUnitMaskBinding(Marshal.GetDelegateForFunctionPointer<UnitMaskDelegate>(mask),
            Marshal.GetDelegateForFunctionPointer<UnitStyleDelegate>(style),
            stats == IntPtr.Zero ? null : Marshal.GetDelegateForFunctionPointer<UnitStatsDelegate>(stats));
    }

    internal unsafe bool Stage(IntPtr handle, UnitMaskFrame units, long scene, int epoch, int frame)
    {
        if (!Available || handle == IntPtr.Zero || units == null || scene <= 0 || epoch < 0 || frame < 0) return false;
        if (units.Count == 0) return _mask(handle, IntPtr.Zero, 0, (ulong)scene, epoch, frame) == 1;
        fixed (float* items = units.Items) return _mask(handle, (IntPtr)items, units.Count, (ulong)scene, epoch, frame) == 1;
    }

    internal unsafe bool SetStyle(IntPtr handle, float[] style)
    {
        if (!Available || handle == IntPtr.Zero || !NightVisionProfile.ValidUnitStyle(style)) return false;
        fixed (float* values = style) return _style(handle, (IntPtr)values, style.Length) == 1;
    }

    internal bool ReadStats(IntPtr handle, ulong[] values)
        => StatsAvailable && handle != IntPtr.Zero && values != null && values.Length >= StatsCount
            && _stats(handle, values, StatsCount) == 1;
}

internal sealed partial class NativeCompositorSession
{
    private readonly NativeUnitMaskBinding _unitMask = NativeUnitMaskBinding.Unavailable;
    private IntPtr TryExportAddress(string name)
    {
        try { return NativeLibrary.GetExport(_module, name); } catch { return IntPtr.Zero; }
    }
    internal bool UnitMaskAvailable => _session != IntPtr.Zero && _unitMask.Available;
    internal bool StageUnitMask(UnitMaskFrame units, long scene, int epoch, int frame)
        => _unitMask.Stage(_session, units, scene, epoch, frame);
    internal bool NightVisionUnits(float[] style) => _unitMask.SetStyle(_session, style);
    internal bool ReadUnitMaskStats(ulong[] values) => _unitMask.ReadStats(_session, values);
}

internal sealed partial class WorldCompositorController
{
    // Written on the UI timer, read by the socket thread under _weatherCameraLock.
    private bool _unitSeparationActive, _unitMaskFaulted, _unitMaskUnavailableLogged;
    private long _unitScene;
    private long _unitMaskStaged, _unitMaskIncoherent, _unitMaskRejected, _unitMaskReports;
    private long _unitMaskLoggedStaged, _unitMaskLoggedIncoherent;
    private readonly ulong[] _unitMaskStats = new ulong[NativeUnitMaskBinding.StatsCount];
    private readonly ulong[] _unitMaskLoggedStats = new ulong[NativeUnitMaskBinding.StatsCount];
    private readonly Dictionary<string, int> _unitSourceStatus = new(StringComparer.Ordinal);
    private ulong _unitSourceSample;

    // Reuse the generation-bound weather handshake. Older SWFs ignore the new key;
    // older Hosts must never see U1 because they treat 0x0B as part of F8 or F9.
    internal string WeatherCapabilities(bool available) =>
        FormatWeatherCapabilities(available, _native?.UnitMaskAvailable == true && !_unitMaskFaulted);

    internal static string FormatWeatherCapabilities(bool available, bool unitMask) =>
        !available ? "{\"task\":\"weather_caps\",\"native\":false}\0"
        : unitMask ? "{\"task\":\"weather_caps\",\"native\":true,\"unitMaskVersion\":1}\0"
        : "{\"task\":\"weather_caps\",\"native\":true}\0";

    // Called with each applied camera profile. Older DLLs degrade to no separation.
    private void ApplyNightVisionUnits(NightVisionProfile night, long scene)
    {
        bool wanted = night.SeparatesUnits;
        bool active = false;
        if (_native != null && _native.UnitMaskAvailable) {
            if (_native.NightVisionUnits(night.UnitStyle())) active = wanted;
            else LogManager.Log("event=unit_mask_style_rejected profile=" + night.Name);
        } else if ((wanted || night.HasCameraExtras) && !_unitMaskUnavailableLogged) {
            _unitMaskUnavailableLogged = true;
            LogManager.Log("event=unit_mask_unavailable reason=missing_native_export profile=" + night.Name);
        }
        lock (_weatherCameraLock) {
            _unitSeparationActive = active && !_unitMaskFaulted;
            _unitScene = active ? scene : 0;
            _unitSourceStatus.Clear();
        }
        if (active || night.HasCameraExtras) LogManager.Log(FormattableString.Invariant(
            $"event=unit_mask_profile profile={night.Name} separation={night.UnitSeparation:F2} feather={night.UnitFeather:F2} tag={night.TagsUnits} hotFloor={night.UnitHotFloor:F3} exposureKey={night.ExposureKey:F2} exposureFloor={night.ExposureFloor:F2} grain={night.Grain:F3} vignette={night.Vignette:F2} scene={scene}"));
    }

    private void ResetUnitSeparation()
    {
        lock (_weatherCameraLock) { _unitSeparationActive = false; _unitScene = 0; }
    }

    // Same lock and identity as the map foreground: the native snapshot adopts the
    // pending units only when the following BulletFrame carries this exact F5/F8 pair.
    private void StageUnitMaskLocked(BulletVisualFrame frame)
    {
        var units = frame.Units;
        if (units == null || !_unitSeparationActive || _native == null) return;
        if (frame.Epoch < 0 || frame.Frame < 0 || frame.ChainEpoch < 0 || frame.ChainFrame != frame.Frame) {
            _unitMaskIncoherent++;
            return;
        }
        try {
            if (_native.StageUnitMask(units, _unitScene, frame.Epoch, frame.Frame)) {
                if (_unitMaskStaged++ == 0)
                    LogManager.Log("event=unit_mask_active scene=" + _unitScene + " units=" + units.Count + " epoch=" + frame.Epoch + " frame=" + frame.Frame);
            } else if (_unitMaskRejected++ == 0) LogManager.Log("event=unit_mask_pose_rejected units=" + units.Count);
        } catch (Exception error) {
            // Optional art: never route through the projectile failure path.
            _unitMaskFaulted = true; _unitSeparationActive = false;
            LogManager.Log("event=unit_mask_disabled reason=" + error.Message);
        }
    }

    // Once per controller log tick while separation is active: CPU submission counters,
    // native per-frame counters and one sampled GPU source-tag status.
    private void LogUnitMaskDiagnostics()
    {
        if (!_unitSeparationActive || _native == null) return;
        long staged, incoherent;
        lock (_weatherCameraLock) { staged = _unitMaskStaged; incoherent = _unitMaskIncoherent; }
        bool native = _native.ReadUnitMaskStats(_unitMaskStats);
        var tag = _native.ReadBulletSource();
        string status = "unavailable";
        if (tag is { } sample && sample.SampleNumber != 0 && sample.SampleNumber != _unitSourceSample) {
            _unitSourceSample = sample.SampleNumber;
            status = NativeCompositorSession.BulletSourceStatus(sample.Status);
            _unitSourceStatus[status] = _unitSourceStatus.TryGetValue(status, out int seen) ? seen + 1 : 1;
        }
        var d = new ulong[NativeUnitMaskBinding.StatsCount];
        for (int i = 0; i < d.Length; i++) d[i] = native ? _unitMaskStats[i] - _unitMaskLoggedStats[i] : 0;
        if (native) Array.Copy(_unitMaskStats, _unitMaskLoggedStats, d.Length);
        string tally = string.Join(",", _unitSourceStatus.Keys) + ":" + string.Join(",", _unitSourceStatus.Values);
        LogManager.Log(string.Create(CultureInfo.InvariantCulture,
            $"event=unit_mask_sync report={++_unitMaskReports} staged={staged - _unitMaskLoggedStaged} incoherent={incoherent - _unitMaskLoggedIncoherent} rejected={_unitMaskRejected} nativeStats={native} nvFrames={d[0]} syncFrames={d[1]} armedFrames={d[2]} unitPasses={d[3]} attached={d[4]} identityMiss={d[5]} allocFailures={d[6]} lastUnits={(native ? _unitMaskStats[7] : 0)} sourceTag={status} sourceTally={tally}"));
        _unitMaskLoggedStaged = staged; _unitMaskLoggedIncoherent = incoherent;
    }
}
