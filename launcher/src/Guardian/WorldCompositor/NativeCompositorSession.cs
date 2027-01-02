using System;
using System.IO;
using System.Buffers;
using System.Runtime.InteropServices;

namespace CF7Launcher.Guardian.WorldCompositor
{
    // Explicit app-local world renderer module; never search PATH or another runtime for a substitute.
    internal sealed partial class NativeCompositorSession : IDisposable
    {
        internal const string ModuleName = "FlashCompositorNative.dll";
        private IntPtr _module, _session;
        private readonly StopDelegate _stop;
        private readonly ReadDelegate _read;
        private readonly WorkReadDelegate _readWork;
        private readonly TimingReadDelegate _readTiming;
        private readonly WorldGapReadDelegate _readWorldGap;
        private readonly SourceReadDelegate _readSource;
        private readonly HudRasterDelegate _hudRaster;
        private readonly HudRasterRectsDelegate _hudRasterRects;
        private readonly HudRasterBandsDelegate _hudRasterBands;
        private readonly HudLayerReadDelegate _readHudLayer;
        private readonly uint _hudRasterRectLayerMask;
        private readonly HudRasterReadDelegate _readHudRaster;
        private readonly DirectFxReadDelegate _readDirectFx;
        private readonly DirectFxFrameDelegate _directFxFrame;
        private readonly HudCostSetDelegate _setHudCostSampling;
        private readonly HudCostReadDelegate _readHudCost;
        private readonly CaptureSizeDelegate _captureSize;
        private readonly CaptureStatusDelegate _captureStatus;
        private readonly CommitCaptureDelegate _commitCapture;
        private readonly RefreshCaptureDelegate _refreshCapture;
        private readonly CropDelegate _crop;
        private readonly ClientGeometryDelegate _clientGeometry;
        private readonly ModeDelegate _mode;
        private readonly MatrixDelegate _matrix;
        private readonly ActiveDelegate _active;
        private readonly ViewportDelegate _viewport;
        private readonly ViewportGeometryDelegate _viewportGeometry;
        private readonly SharpnessDelegate _sharpness;
        private readonly PostprocessDelegate _postprocess;
        private readonly FeedbackResetDelegate _resetFeedback;
        private readonly PostprocessReadDelegate _readPostprocess;
        private readonly CasStageReadDelegate _readCasStage;
        private readonly StopDelegate _holdViewport;
        // Dev-only LUT lab export; absent on older companion builds (grab reports unavailable).
        private readonly GrabDelegate _grab,_grabComposite;
        private readonly WorldShakeSetProfilesDelegate _setWorldShakeProfiles;
        private readonly WorldShakeSetGrantDelegate _setWorldShakeGrant;
        private readonly WorldShakeSubmitDelegate _submitWorldShake;
        private readonly WorldShakeReadDelegate _readWorldShake;
        // lut-set-v1 生产 LUT 路径（32^3 RGBA8 整块上传 + 清除回退矩阵）。
        // Additive exports require the paired native DLL.
        // 严格 Export 拒绝未配套旧 DLL（与 ProbeGetCaptureSize 同模式）。
        private readonly LutDelegate _lut;
        private readonly StopDelegate _clearLut;
        private readonly NightVisionDelegate _nightVision;
        private readonly WeatherDelegate _weather;
        private readonly WeatherCameraDelegate _weatherCamera;
        private readonly AtmosphereDelegate _atmosphere;
        private readonly WeatherStyleDelegate _weatherStyle;
        private readonly AtmosphereStyleDelegate _atmosphereStyle;
        private readonly BulletStylesDelegate _bulletStyles;
        private readonly BulletFrameV2Delegate _bulletFrame;
        private readonly BulletSyncReadDelegate _bulletSyncRead;
        private readonly BulletSourceReadDelegate _bulletSourceRead;
        private readonly CombatFxAtlasDelegate _bulletAtlas;
        private readonly CombatFxReadyDelegate _bulletReady;
        private readonly BulletFrameDelegate _rayFrame;
        private readonly CombatFxAtlasDelegate _combatFxAtlas;
        private readonly CombatFxReadyDelegate _combatFxReady;
        private readonly CombatFxFrameDelegate _combatFxFrame;
        private readonly SceneLightsDelegate _sceneLights;
        private readonly SceneLightsReadDelegate _sceneLightsRead;

        internal NativeCompositorSession(string modulePath, IntPtr source, uint pid, IntPtr output, uint vendor = 0, bool borderless = false,
            IntPtr sharedWorldVisual = default, bool interpolateMotion = false, bool textureOnly = false,
            Microsoft.Win32.SafeHandles.SafeFileHandle hudSurface = null, string gpuSession = null)
        {
            try
            {
                _module = NativeLibrary.Load(Path.GetFullPath(modulePath));
                if (Export<VersionDelegate>("ProbeGetAbiVersion")() != 13) throw new InvalidOperationException("Compositor ABI version mismatch");
                _stop = Export<StopDelegate>("ProbeStop"); _read = Export<ReadDelegate>("ProbeGetStats");
                _readWork=TryExport<WorkReadDelegate>("ProbeGetWorkStats");
                _readTiming=TryExport<TimingReadDelegate>("ProbeGetTimingStats");
                _readWorldGap=TryExport<WorldGapReadDelegate>("ProbeGetWorldGapStats");
                _readSource=TryExport<SourceReadDelegate>("ProbeGetSourceCounters");
                _readPresentationDiag = TryExport<PresentationDiagReadDelegate>("ProbeGetPresentationDiagStats");
                _hudRaster=TryExport<HudRasterDelegate>("ProbeSetHudRaster");
                _hudRasterRects=TryExport<HudRasterRectsDelegate>("ProbeSetHudRasterRects");
                if (_hudRasterRects != null)
                    _hudRasterRectLayerMask = TryExport<VersionDelegate>("ProbeGetHudRasterRectLayerMask")?.Invoke() ?? (1u << 3);
                _readHudRaster=TryExport<HudRasterReadDelegate>("ProbeGetHudRasterStats");
                _hudRasterBands=TryExport<HudRasterBandsDelegate>("ProbeSetHudRasterBands");
                _readHudLayer=TryExport<HudLayerReadDelegate>("ProbeGetHudLayerStats");
                _setHudCostSampling=TryExport<HudCostSetDelegate>("ProbeSetHudCostSampling");
                _readHudCost=TryExport<HudCostReadDelegate>("ProbeGetHudCostStats");
                _captureSize=Export<CaptureSizeDelegate>("ProbeGetCaptureSize"); // reject an old unpaired DLL
                _captureStatus=Export<CaptureStatusDelegate>("ProbeGetCaptureStatus");
                _commitCapture=Export<CommitCaptureDelegate>("ProbeCommitCaptureViewport");
                _refreshCapture=Export<RefreshCaptureDelegate>("ProbeRefreshCaptureItem");
                _crop = Export<CropDelegate>("ProbeSetCrop"); _mode = Export<ModeDelegate>("ProbeSetMode");
                _clientGeometry=TryExport<ClientGeometryDelegate>("ProbeSetClientGeometry");
                _matrix=Export<MatrixDelegate>("ProbeSetMatrix"); _active=Export<ActiveDelegate>("ProbeSetActive");
                _viewport=Export<ViewportDelegate>("ProbeSetViewport"); _viewportGeometry=TryExport<ViewportGeometryDelegate>("ProbeSetViewportGeometry"); _sharpness=Export<SharpnessDelegate>("ProbeSetSharpness");
                _postprocess=Export<PostprocessDelegate>("ProbeSetPostprocessV3");
                _resetFeedback=Export<FeedbackResetDelegate>("ProbeResetFeedback");
                _readPostprocess=Export<PostprocessReadDelegate>("ProbeGetPostprocessStats");
                _readCasStage=Export<CasStageReadDelegate>("ProbeGetCasStageStats");
                _holdViewport=Export<StopDelegate>("ProbeHoldViewport");
                _grab=TryExport<GrabDelegate>("ProbeGrabLatestFrame");
                _grabComposite=TryExport<GrabDelegate>("ProbeGrabCompositeFrame");
                _setWorldShakeProfiles=TryExport<WorldShakeSetProfilesDelegate>("ProbeSetWorldShakeProfiles");
                _setWorldShakeGrant=TryExport<WorldShakeSetGrantDelegate>("ProbeSetWorldShakeGrant");
                _submitWorldShake=TryExport<WorldShakeSubmitDelegate>("ProbeSubmitWorldShake");
                _readWorldShake=TryExport<WorldShakeReadDelegate>("ProbeGetWorldShakeStats");
                _lut=Export<LutDelegate>("ProbeSetLut"); _clearLut=Export<StopDelegate>("ProbeClearLut");
                _nightVision=Export<NightVisionDelegate>("ProbeSetNightVision");
                _weather=Export<WeatherDelegate>("ProbeSetWeather"); // paired native presentation capability
                _weatherCamera=Export<WeatherCameraDelegate>("ProbeSetWeatherCamera");
                _atmosphere=Export<AtmosphereDelegate>("ProbeSetAtmosphere");
                _weatherStyle=Export<WeatherStyleDelegate>("ProbeSetWeatherStyle");
                _atmosphereStyle=Export<AtmosphereStyleDelegate>("ProbeSetAtmosphereStyle");
                _bulletStyles=Export<BulletStylesDelegate>("ProbeSetBulletStyles");
                _bulletFrame=Export<BulletFrameV2Delegate>("ProbeSetBulletFrameV2");
                _bulletSyncRead=Export<BulletSyncReadDelegate>("ProbeGetBulletSyncStats");
                _bulletSourceRead=TryExport<BulletSourceReadDelegate>("ProbeGetBulletSourceStats");
                _bulletAtlas=Export<CombatFxAtlasDelegate>("ProbeSetBulletAtlas");
                _bulletReady=Export<CombatFxReadyDelegate>("ProbeBulletReady");
                _rayFrame=Export<BulletFrameDelegate>("ProbeSetRayFrame");
                _combatFxAtlas=Export<CombatFxAtlasDelegate>("ProbeSetCombatFxAtlas");
                _combatFxReady=Export<CombatFxReadyDelegate>("ProbeCombatFxReady");
                _combatFxFrame=Export<CombatFxFrameDelegate>("ProbeSetCombatFxFrame");
                _sceneLights=Export<SceneLightsDelegate>("ProbeSetSceneLights");
                _sceneLightsRead=Export<SceneLightsReadDelegate>("ProbeGetSceneLightStats");
                _mapAtlas=TryExport<CombatFxAtlasDelegate>("ProbeSetMapAtlas");
                _mapPose=TryExport<MapPoseDelegate>("ProbeSetMapPose");
                _mapStats=TryExport<MapStatsDelegate>("ProbeReadMapStats");
                _unitMask=NativeUnitMaskBinding.Resolve(TryExportAddress);
                if (gpuSession != null) {
                    if (textureOnly || interpolateMotion || hudSurface != null || sharedWorldVisual == IntPtr.Zero ||
                        !Guid.TryParseExact(gpuSession, "N", out _)) throw new InvalidOperationException("Invalid GPU world route.");
                    _session=CF7Launcher.Config.DevSwfBackend.GpuRoot
                        ? Export<StartRootDelegate>("ProbeStartGpuRoot")(pid,output,sharedWorldVisual,gpuSession)
                        : Export<StartGpuWorldDelegate>("ProbeStartGpuWorld")(
                        source,pid,output,vendor,sharedWorldVisual,gpuSession);
                } else if (textureOnly) {
                    if (sharedWorldVisual == IntPtr.Zero || interpolateMotion || hudSurface == null || hudSurface.IsInvalid)
                        throw new InvalidOperationException("DComp requires the shared HUD surface");
                    _readDirectFx=TryExport<DirectFxReadDelegate>("ProbeGetDirectFxStats");
                    _directFxFrame=TryExport<DirectFxFrameDelegate>("ProbeSetDirectFxFrame");
                    _session=Export<StartDevHudDelegate>("ProbeStartDevHudVisual")
                        (source,pid,output,vendor,hudSurface);
                } else _session = sharedWorldVisual == IntPtr.Zero
                    ? Export<StartDelegate>("ProbeStartWorld")(source,pid,output,vendor,borderless ? 1 : 0)
                    : Export<StartVisualDelegate>(interpolateMotion ? "ProbeStartInterpolatedWorldVisual" : "ProbeStartWorldVisual")
                        (source,pid,output,vendor,borderless ? 1 : 0,sharedWorldVisual);
                if (_session == IntPtr.Zero) throw new InvalidOperationException("Compositor initialization failed");
            }
            catch { Dispose(); throw; }
        }
        private T Export<T>(string name) where T : Delegate => Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(_module,name));
        private T TryExport<T>(string name) where T : Delegate
        {
            IntPtr address;
            try { address = NativeLibrary.GetExport(_module, name); } catch { return null; }
            return address == IntPtr.Zero ? null : Marshal.GetDelegateForFunctionPointer<T>(address);
        }
        internal bool WorldShakeAvailable => _session != IntPtr.Zero && _setWorldShakeGrant != null
            && _submitWorldShake != null && _readWorldShake != null;

        internal unsafe void SetWorldShakeProfiles(WorldShakeCatalog catalog)
        {
            if (_session == IntPtr.Zero || _setWorldShakeProfiles == null || catalog == null) return;
            float[] packed = catalog.PackNativeProfiles();
            fixed (float* ptr = packed)
            {
                if (_setWorldShakeProfiles(_session, ptr, catalog.Profiles.Length, catalog.MaxTotalOffsetStagePx) != 1)
                    throw new InvalidOperationException("Native world shake profile table rejected.");
            }
        }

        internal void SetWorldShakeGrant(int grant, bool clearState)
        {
            if (WorldShakeAvailable && _setWorldShakeGrant(_session, grant, clearState ? 1 : 0) != 1)
                throw new InvalidOperationException("Native world shake grant rejected.");
        }

        internal unsafe void SubmitWorldShake(int grant, ReadOnlySpan<CombatFxShakeImpulse> impulses,
            float cameraX, float cameraY, float cameraScale)
        {
            if (!WorldShakeAvailable || impulses.IsEmpty) return;
            if (impulses.Length > CombatFxShakeImpulse.MaxPerFrame) throw new ArgumentOutOfRangeException(nameof(impulses));
            float* packed = stackalloc float[impulses.Length * 4];
            for (int i = 0; i < impulses.Length; i++)
            {
                ref readonly CombatFxShakeImpulse impulse = ref impulses[i];
                packed[i * 4] = impulse.Profile;
                packed[i * 4 + 1] = impulse.X;
                packed[i * 4 + 2] = impulse.Y;
                packed[i * 4 + 3] = 0;
            }
            if (_submitWorldShake(_session, grant, packed, impulses.Length, cameraX, cameraY, cameraScale) != 1)
                throw new InvalidOperationException("Native world shake submission rejected.");
        }

        internal WorldShakeStats? ReadWorldShake()
        {
            if (!WorldShakeAvailable) return null;
            var stats = new WorldShakeStats { Size = (uint)Marshal.SizeOf<WorldShakeStats>() };
            return _readWorldShake(_session, ref stats) == 1 ? stats : null;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct WorldShakeStats
        {
            internal uint Size, Enabled, ActiveCount, CurrentGrant;
            internal int LastOffsetX, LastOffsetY;
            internal uint TailPending, Reserved;
            internal ulong Accepted, RejectedGrant, DroppedCapacity, Clears, ActivePasses, TailPasses, RtBytes;
        }

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private unsafe delegate int WorldShakeSetProfilesDelegate(IntPtr session, float* profiles, int count, float maxTotalOffsetStagePx);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int WorldShakeSetGrantDelegate(IntPtr session, int grant, int clearState);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private unsafe delegate int WorldShakeSubmitDelegate(IntPtr session, int grant, float* impulses, int count,
            float cameraX, float cameraY, float cameraScale);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int WorldShakeReadDelegate(IntPtr session, ref WorldShakeStats stats);

        internal const int GrabOk = 1, GrabInvalidArgument = 0, GrabNoFrame = -1, GrabBufferTooSmall = -2,
            GrabBusy = -3, GrabTimeout = -4, GrabGpuError = -5, GrabExportUnavailable = -6,
            // C# 侧合成码（不进原生 ABI）：合成器未呈现或世界视口裁剪未建立，
            // 此时原生回读会退化为整窗内容（含标题栏），不允许当作世界帧抓出。
            GrabNoWorldViewport = -7;
        // 与 Compositor.cpp 的 BulletItemCap/RayItemCap 镜像的硬上限；配对能力合同另验。
        internal const int NativeBulletItemLimit = 16384, NativeRayItemLimit = 4096;
        internal void NightVision(NightVisionProfile profile, long scene, float[] grade, bool useLut, byte[] upload)
        {
            if (_session == IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            if (grade==null || grade.Length!=16 || (upload!=null && upload.Length!=WorldLutBaker.RgbaBytes))
                throw new ArgumentException("Invalid night camera grade");
            if (_nightVision(_session,profile.Native,profile.Native.Length,scene,grade,useLut?1:0,upload,upload?.Length??0)!=1)
                throw new ArgumentException("Night vision camera rejected");
        }
        // Dev-only LUT lab：buffer=null 为尺寸查询（返回 GrabBufferTooSmall 并给出宽高）。
        internal int GrabLatestFrame(byte[] buffer, out int width, out int height)
            => GrabFrame(_grab,buffer,out width,out height);
        internal int GrabCompositeFrame(byte[] buffer,out int width,out int height)
            => GrabFrame(_grabComposite,buffer,out width,out height);
        private int GrabFrame(GrabDelegate grab,byte[] buffer,out int width,out int height)
        {
            width = 0; height = 0;
            if (_session == IntPtr.Zero) return GrabNoFrame;
            if (grab == null) return GrabExportUnavailable;
            uint w, h;
            int result = grab(_session, buffer, buffer == null ? 0u : (uint)buffer.Length, out w, out h);
            if (result == GrabOk || result == GrabBufferTooSmall) { width = checked((int)w); height = checked((int)h); }
            return result;
        }
        internal Stats Read()
        {
            var value = new Stats { Size = (uint)Marshal.SizeOf<Stats>() };
            if (_session == IntPtr.Zero || _read(_session,ref value) != 1) throw new InvalidOperationException("Compositor stats unavailable");
            return value;
        }
        internal WorkStats? ReadWork()
        {
            if (_readWork==null || _session==IntPtr.Zero) return null;
            var value=new WorkStats { Size=(uint)Marshal.SizeOf<WorkStats>() };
            return _readWork(_session,ref value)==1 ? value : null;
        }
        internal TimingStats? ReadTiming()
        {
            if (_readTiming==null || _session==IntPtr.Zero) return null;
            var value=new TimingStats { Size=(uint)Marshal.SizeOf<TimingStats>() };
            return _readTiming(_session,ref value)==1 ? value : null;
        }
        internal bool WorldGapAvailable => _session != IntPtr.Zero && _readWorldGap != null;
        internal WorldGapStats? ReadWorldGap()
        {
            if (_readWorldGap==null || _session==IntPtr.Zero) return null;
            var value=new WorldGapStats { Size=(uint)Marshal.SizeOf<WorldGapStats>() };
            return _readWorldGap(_session,ref value)==1 ? value : null;
        }
        internal bool TryAttachDevSource(string id)
        {
            if (_session==IntPtr.Zero || _readSource==null || id?.Length!=32) return false;
            return TryExport<SourceAttachDelegate>("ProbeSetDevTextureId")?.Invoke(_session,id)==1;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int DevHeight(IntPtr s,int height);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int DevShown(IntPtr s,out int width,out int height,out double stamp);
        private DevHeight _devHeight;
        private DevShown _devShown;
        [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
        private delegate IntPtr StartRootDelegate(uint pid,IntPtr output,IntPtr visual,string id);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int RootPtsDelegate(IntPtr session,out ulong mapping,out ulong pts);
        private RootPtsDelegate _rootPts;
        internal bool RootPresented(ulong mapping,ulong minimum)
        {
            if(_session==IntPtr.Zero || minimum==0 || mapping==0)return false;
            return (_rootPts ??= Export<RootPtsDelegate>("ProbeGetRootPresentedPts"))(_session,out var shown,out var pts)==1
                && shown==mapping && pts>=minimum;
        }
        internal void SetDevRenderHeight(int height)
        {
            if(_session==IntPtr.Zero || (_devHeight ??= Export<DevHeight>("ProbeSetDevRenderHeight"))(_session,height)!=1)
                throw new InvalidOperationException("Development render height refused.");
        }
        internal (int Width,int Height,double FrameQpcMs) ReadDevPresentedSize()
        {
            if(_session==IntPtr.Zero || (_devShown ??= Export<DevShown>("ProbeGetDevPresentedSize"))(_session,out int w,out int h,out double stamp)!=1)
                return default;
            return (w,h,stamp);
        }
        internal SourceCounters? ReadSource()
        {
            if (_readSource==null || _session==IntPtr.Zero) return null;
            var value=new SourceCounters { Size=(uint)Marshal.SizeOf<SourceCounters>() };
            return _readSource(_session,ref value)==1 ? value : null;
        }
        // An optional, versioned side channel. Never required for ordinary WGC.
        [StructLayout(LayoutKind.Sequential)]
        private struct PacingSample
        {
            internal ulong Sequence,Source,Arrivals,Drained,IdleVisits,HeldVisits,Early,Flags;
            internal double PresentMs,Interval,TakeMs,AgeMs,IdleMs,GateMs;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PacingEnable(IntPtr session,int mode);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private unsafe delegate int PacingRead(IntPtr session,ulong after,PacingSample* samples,int capacity,int size);
        private PacingRead _pacingRead;
        private string _pacingMode;
        private ulong _pacingCursor;
        internal bool TryEnableDevPacing(string mode)
        {
            if (_session==IntPtr.Zero || _pacingRead!=null || (mode!="baseline" && mode!="arrival")) return false;
            var read=TryExport<PacingRead>("ProbeReadDevPacingV1");
            if(read==null || TryExport<PacingEnable>("ProbeEnableDevPacing")?.Invoke(_session,mode=="arrival"?2:1)!=1)return false;
            _pacingMode=mode;
            _pacingRead=read;
            return true;
        }
        internal unsafe string ReadDevPacingLog()
        {
            if(_pacingRead==null || _session==IntPtr.Zero)return null;
            const int limit=256;
            PacingSample* rows=stackalloc PacingSample[limit];
            int count=_pacingRead(_session,_pacingCursor,rows,limit,sizeof(PacingSample));
            if(count==0)return null;
            if(count<0 || count>limit)return "event=dev_frame_pacing error=read";
            var end=rows[count-1];
            ulong missed=rows[0].Sequence-_pacingCursor-1;
            _pacingCursor=end.Sequence;
            var values=new System.Text.StringBuilder();
            int fresh=0,long100=0,long250=0;
            // One entry per source's first successful Present. Negative marks
            // an unknown/first interval. A repeated frame never resets this clock.
            for(int i=0;i<count;++i) {
                var p=rows[i];
                if((p.Flags&1)==0)continue;
                if(p.Interval>=100)long100++;
                if(p.Interval>=250)long250++;
                if(fresh++>0)values.Append(',');
                values.AppendFormat(System.Globalization.CultureInfo.InvariantCulture,
                    "{0:F2}/{1:F2}/{2:F2}/{3:F2}/{4}",p.PresentMs,p.Interval,p.TakeMs,p.AgeMs,p.Flags);
            }
            return FormattableString.Invariant($"event=dev_frame_pacing mode={_pacingMode} seq={end.Sequence} source={end.Source} missed={missed} fresh={fresh} repeat={count-fresh} long100={long100} long250={long250} arrivals={end.Arrivals} early={end.Early} drained={end.Drained} idle={end.IdleVisits} held={end.HeldVisits} idleMs={end.IdleMs:F2} samples={values}");
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct SourceCounters
        {
            internal uint Size,Mode,Generation,Sequence,Width,Height,Reason,WgcSessionAttempts;
            internal ulong WgcFrames,WgcConsumed,GpuFrames,GpuDiscarded,GpuConsumed;
            internal ulong FreshPresents,RepeatPresents,Fallbacks,Failures;
        }
        internal void SetHudRaster(int layer,IntPtr pixels,int width,int height,int stride,int x,int y)
        {
            if (_session==IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            if (_hudRaster==null) throw new NotSupportedException("Paired opaque HUD raster export is required.");
            if (_hudRaster(_session,layer,pixels,width,height,stride,x,y)!=1)
                throw new ArgumentException("Opaque HUD raster rejected.");
        }
        internal bool HudRasterDamageAvailable => _hudRasterRects != null;
        internal bool SupportsRasterDamageFor(int layer) => (_hudRasterRectLayerMask & (1u << layer)) != 0;
        internal bool TrySetHudRasterRects(int layer,IntPtr pixels,int width,int height,int stride,
            int x,int y,int[] rectangles,int count)
        {
            if (_session==IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            if (count < 1 || count > 16 || rectangles.Length < count * 4) throw new ArgumentOutOfRangeException(nameof(count));
            int result=_hudRasterRects(_session,layer,pixels,width,height,stride,x,y,rectangles,count);
            if(result==0) throw new ArgumentException("Opaque HUD raster damage rejected.");
            return result==1;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudRasterRectsDelegate(
            IntPtr handle,int layer,IntPtr pixels,int width,int height,int stride,int x,int y,[In] int[] rectangles,int count);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudRasterBandsDelegate(
            IntPtr handle,IntPtr pixels,int width,int height,int stride,int x,int y,[In] int[] bands,int mask);
        internal bool HudBandsAvailable => _hudRasterBands!=null;
        internal bool TrySetHudRasterBands(IntPtr pixels,int width,int height,int stride,int x,int y,int[] bands,int mask)
            => _session!=IntPtr.Zero && HudBandsAvailable && bands is { Length: 8 } && mask is >=1 and <=3
                && _hudRasterBands(_session,pixels,width,height,stride,x,y,bands,mask)==1;
        internal HudLayerStats? ReadHudLayer(int layer)
        {
            if (_session==IntPtr.Zero || _readHudLayer==null || layer<0 || layer>5) return null;
            var stats=new HudLayerStats {Size=(uint)Marshal.SizeOf<HudLayerStats>()};
            return _readHudLayer(_session,layer,ref stats)==1 && stats.Layer==(uint)layer ? stats : null;
        }
        internal HudRasterStats ReadHudRaster()
        {
            var value=new HudRasterStats {Size=(uint)Marshal.SizeOf<HudRasterStats>()};
            if (_session==IntPtr.Zero || _readHudRaster==null || _readHudRaster(_session,ref value)!=1)
                throw new InvalidOperationException("Opaque HUD raster statistics unavailable.");
            return value;
        }
        internal bool HudCostSamplingAvailable => _setHudCostSampling!=null && _readHudCost!=null;
        internal void SetHudCostSampling(bool enabled)
        {
            if(!HudCostSamplingAvailable || _session==IntPtr.Zero || _setHudCostSampling(_session,enabled?1:0)!=1)
                throw new InvalidOperationException("Explicit HUD cost sampling unavailable.");
        }
        internal HudCostStats ReadHudCost()
        {
            var value=new HudCostStats {Size=(uint)Marshal.SizeOf<HudCostStats>()};
            if(!HudCostSamplingAvailable || _session==IntPtr.Zero || _readHudCost(_session,ref value)!=1)
                throw new InvalidOperationException("HUD cost statistics unavailable.");
            return value;
        }
        internal System.Drawing.Size ReadCaptureSize()
        {
            if(_session==IntPtr.Zero || _captureSize(_session,out int width,out int height,out ulong generation)!=1)
                throw new InvalidOperationException("Capture geometry unavailable");
            CaptureGeneration=generation;
            return new System.Drawing.Size(width,height);
        }
        internal ulong CaptureGeneration {get;private set;}
        [StructLayout(LayoutKind.Sequential)]
        internal struct CaptureStatus
        {
            internal uint Size,Version;
            internal ulong Generation,ExtentRevision,ObservedFrames,AcceptedMapping;
            internal ulong PresentedGeneration,PresentedExtentRevision,PresentedMapping,PresentSerial;
            internal int Width,Height,ItemWidth,ItemHeight,PoolWidth,PoolHeight,OutputWidth,OutputHeight;
            internal double FrameQpcMs,PresentedFrameQpcMs;

            internal readonly bool HasPresentation(ulong generation,ulong extent,ulong mapping,double fence,System.Drawing.Size output)
                => generation!=0 && extent!=0 && mapping!=0 && Width>0 && Height>0 && PresentSerial!=0
                    && output.Width>0 && output.Height>0 && Generation==generation && ExtentRevision==extent
                    && AcceptedMapping==mapping && PresentedMapping==mapping
                    && PresentedGeneration==generation && PresentedExtentRevision==extent
                    && PresentedFrameQpcMs>=fence && OutputWidth==output.Width && OutputHeight==output.Height;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int CaptureStatusDelegate(IntPtr handle,ref CaptureStatus status);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int CommitCaptureDelegate(IntPtr handle,ulong generation,ulong extent,ulong mapping,
            int x,int y,int width,int height,int offsetX,int offsetY,int fullWidth,int fullHeight,int captureWidth,int captureHeight,double fence);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int RefreshCaptureDelegate(IntPtr handle,ulong generation,ulong extent);
        internal CaptureStatus ReadCaptureStatus()
        {
            var status=new CaptureStatus {Size=(uint)Marshal.SizeOf<CaptureStatus>()};
            if(_session==IntPtr.Zero || _captureStatus(_session,ref status)!=1 || status.Version!=1)
                throw new InvalidOperationException("Capture status unavailable");
            CaptureGeneration=status.Generation;
            return status;
        }
        internal bool TryCommitCapture(WorldGeometrySnapshot geometry,CaptureStatus status,ulong mapping,double fence)
        {
            var crop=geometry.Crop;var offset=geometry.ClientOffset;var full=geometry.FullClientSize;
            return _commitCapture(_session,status.Generation,status.ExtentRevision,mapping,crop.X,crop.Y,crop.Width,crop.Height,
                offset.X,offset.Y,full.Width,full.Height,geometry.CaptureFrame.Width,geometry.CaptureFrame.Height,fence)==1;
        }
        internal bool RefreshCaptureItem(CaptureStatus status)
            => _refreshCapture(_session,status.Generation,status.ExtentRevision)==1;
        internal void Crop(System.Drawing.Rectangle rect)
        {
            if (_session == IntPtr.Zero || _crop(_session,rect.X,rect.Y,rect.Width,rect.Height) != 1)
                throw new InvalidOperationException("Invalid compositor crop");
        }
        internal void ClientGeometry(System.Drawing.Point offset,System.Drawing.Size fullClientSize)
        {
            if (_session == IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            if (_clientGeometry != null && _clientGeometry(_session,offset.X,offset.Y,fullClientSize.Width,fullClientSize.Height) != 1)
                throw new InvalidOperationException("Invalid compositor client geometry");
        }
        internal static int RequestBorderless(string modulePath)
        {
            IntPtr module=NativeLibrary.Load(Path.GetFullPath(modulePath));
            try { return Marshal.GetDelegateForFunctionPointer<PermissionDelegate>(NativeLibrary.GetExport(module,"ProbeRequestBorderless"))(); }
            finally { NativeLibrary.Free(module); }
        }
        internal void Viewport(System.Drawing.Rectangle rect,double notBefore)
        {
            if (_session == IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            if (_viewport(_session,rect.X,rect.Y,rect.Width,rect.Height,notBefore)!=1) throw new InvalidOperationException("Invalid render viewport");
        }
        internal void Viewport(WorldGeometrySnapshot geometry,double notBefore)
        {
            if (_session == IntPtr.Zero) throw new ObjectDisposedException(nameof(NativeCompositorSession));
            var crop=geometry.Crop;
            var offset=geometry.ClientOffset;
            var fullClient=geometry.FullClientSize;
            var capture=geometry.CaptureFrame.Size;
            if (_viewportGeometry!=null)
            {
                if (_viewportGeometry(_session,crop.X,crop.Y,crop.Width,crop.Height,
                    offset.X,offset.Y,fullClient.Width,fullClient.Height,
                    capture.Width,capture.Height,notBefore)!=1)
                    throw new InvalidOperationException("Invalid render viewport geometry");
                return;
            }
            Viewport(crop,notBefore);
            ClientGeometry(offset,fullClient);
        }
        internal void HoldViewport() { _holdViewport(_session); }
        internal void Sharpness(float value) { if (_sharpness(_session,value)!=1) throw new InvalidOperationException("Invalid sharpness"); }
        internal void Postprocess(bool cas,float strength,bool feedback,int stage=0,bool fixedStrength=false) {
            if(_postprocess(_session,cas?1:0,strength,feedback?1:0,stage,fixedStrength?1:0)!=1)
                throw new InvalidOperationException("Postprocess options rejected");
        }
        internal void ResetFeedback() {
            if(_resetFeedback(_session)!=1)throw new InvalidOperationException("Feedback reset rejected");
        }
        internal PostprocessStats ReadPostprocess() {
            var value=new PostprocessStats {Size=(uint)Marshal.SizeOf<PostprocessStats>()};
            if(_readPostprocess(_session,ref value)!=1)throw new InvalidOperationException("Postprocess statistics unavailable");
            return value;
        }
        internal CasStageStats ReadCasStage() {
            var value=new CasStageStats {Size=(uint)Marshal.SizeOf<CasStageStats>()};
            if(_readCasStage(_session,ref value)!=1)throw new InvalidOperationException("CAS stage statistics unavailable");
            return value;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct CasStageStats {
            public uint Size,RequestedStage,AppliedStage,Reserved;
            public ulong Draws,CacheHits,TextureBytes;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct PostprocessStats {
            public uint Size,CasEnabled,FeedbackEnabled,HistoryValid;
            public float AppliedSharpness,InputScale,HistoryWeight,Reserved;
            public ulong HistoryUpdates,HistoryResets,HistoryBytes,Passes;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PostprocessDelegate(IntPtr session,int cas,float strength,int feedback,int stage,int fixedStrength);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int CasStageReadDelegate(IntPtr session,ref CasStageStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int FeedbackResetDelegate(IntPtr session);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PostprocessReadDelegate(IntPtr session,ref PostprocessStats stats);
        internal void Matrix(float[] values) { if (_matrix(_session,values)!=1) throw new InvalidOperationException("Invalid lighting matrix"); }
        // lut-set-v1：整块 32^3 RGBA8（131072 字节）上传并启用 LUT 路径；变更时才调用（勿逐帧）。
        // 严格导出：未配套 ABI 5 DLL 在建会话时即拒绝。
        internal void SetLut(byte[] rgba)
        {
            if (rgba==null || rgba.Length!=32768*4 || _lut(_session,rgba)!=1)
                throw new InvalidOperationException("Invalid lighting LUT");
        }
        internal void ClearLut() { if (_session!=IntPtr.Zero) _clearLut(_session); }
        internal void Active(bool active) { if (_session!=IntPtr.Zero) _active(_session,active ? 1 : 0); }
        internal void Mode(int mode) { if (_session != IntPtr.Zero) _mode(_session,mode); }
        internal void Weather(int type,float intensity,int quality,uint seed)
        {
            if (_session == IntPtr.Zero || _weather(_session,type,intensity,quality,seed)!=1)
                throw new InvalidOperationException("Invalid native weather state");
        }
        internal void WeatherCamera(float x,float y,float scale,float groundMin,float groundMax)
        {
            if (_session == IntPtr.Zero || _weatherCamera(_session,x,y,scale,groundMin,groundMax)!=1)
                throw new InvalidOperationException("Invalid native weather camera");
        }
        internal void Atmosphere(int preset,float[] parameters)
        {
            if (_session==IntPtr.Zero || parameters==null || parameters.Length!=12
                || _atmosphere(_session,preset,parameters)!=1)
                throw new InvalidOperationException("Invalid native atmosphere state");
        }
        internal void WeatherStyle(int type,int count,float[] parameters)
        {
            if (_session==IntPtr.Zero || parameters==null || parameters.Length!=16
                || _weatherStyle(_session,type,count,parameters)!=1)
                throw new InvalidOperationException("Invalid native weather style");
        }
        internal void AtmosphereStyle(int family,float[] parameters)
        {
            if (_session==IntPtr.Zero || parameters==null || parameters.Length!=16
                || _atmosphereStyle(_session,family,parameters)!=1)
                throw new InvalidOperationException("Invalid native atmosphere style");
        }
        internal void BulletStyles(BulletVisualCatalog catalog)
        {
            if (_session == IntPtr.Zero || catalog == null) throw new InvalidOperationException("Bullet catalog unavailable");
            if (_bulletStyles(_session, PackBulletStyles(catalog), catalog.Styles.Count) != 1)
                throw new InvalidOperationException("Native bullet styles rejected");
            if(catalog.AtlasBgraPremultiplied!=null)
                BulletAtlas(catalog.AtlasBgraPremultiplied,catalog.AtlasWidth,catalog.AtlasHeight);
        }
        internal static float[] PackBulletStyles(BulletVisualCatalog catalog)
        {
            float[] values = new float[catalog.Styles.Count * 32];
            for (int i = 0; i < catalog.Styles.Count; i++)
            {
                BulletVisualStyle style = catalog.Styles[i];
                int at = i * 32;
                if(!style.IsSprite) Array.Copy(style.VerticesPx, 0, values, at, 6);
                var flight = style.IsSprite ? BulletFlightProfile.Resolve(style.Id) : null;
                PackColor(values, at + 6, flight?.Core ?? style.FillRgb);
                PackColor(values, at + 9, flight?.Rim ?? style.GlowRgb);
                values[at + 12] = style.GlowX;
                values[at + 13] = style.GlowY;
                values[at + 14] = style.GlowX > 0 || style.GlowY > 0 ? 1 : 0;
                if (!style.IsSprite) continue;
                var sprite = style.Sprite;
                var bounds = sprite;
                if (flight != null)
                {
                    if (!catalog.TryOrdinary(flight.Anchor, out var anchor) || !anchor.IsSprite)
                        throw new InvalidDataException("Missing flight anchor for " + style.Id);
                    bounds = anchor.Sprite;
                    values[at + 24] = (int)flight.Shape;
                    values[at + 25] = flight.PeriodTicks;
                    values[at + 26] = flight.TailLength;
                    values[at + 27] = flight.HalfHeight;
                }
                values[at + 15] = 1;
                values[at + 16] = bounds.OffsetX; values[at + 17] = bounds.OffsetY;
                values[at + 18] = bounds.Width; values[at + 19] = bounds.Height;
                values[at + 20] = sprite.U0; values[at + 21] = sprite.V0;
                values[at + 22] = sprite.U1; values[at + 23] = sprite.V1;
            }
            return values;
        }
        private static void PackColor(float[] values, int offset, int rgb)
        {
            values[offset] = ((rgb >> 16) & 255) / 255f;
            values[offset + 1] = ((rgb >> 8) & 255) / 255f;
            values[offset + 2] = (rgb & 255) / 255f;
        }
        internal void BulletAtlas(byte[] pixels,int width,int height)
        {
            if(_session==IntPtr.Zero || pixels==null
                || _bulletAtlas(_session,pixels,width,height,pixels.Length)!=1)
                throw new InvalidOperationException("Native bullet atlas rejected");
        }
        internal bool BulletResourcesReady => _session!=IntPtr.Zero && _bulletReady(_session)==1;
        internal void RayFrame(RayVisualDrawFrame frame,float x,float y,float scale) {
            if(_session==IntPtr.Zero || frame==null || frame.Count<0 || frame.Count>NativeRayItemLimit
                || frame.Data.Length<frame.Count*32 || _rayFrame(_session,frame.Data,frame.Count,x,y,scale)!=1)
                throw new InvalidOperationException("Native ray frame rejected");
        }
        internal void ClearRayFrame() { if(_session!=IntPtr.Zero) _rayFrame(_session,null,0,0,0,1); }
        internal void BulletFrame(BulletVisualFrame frame, float cameraX, float cameraY, float cameraScale)
        {
            if (_session == IntPtr.Zero || frame == null) throw new InvalidOperationException("Bullet frame unavailable");
            int count = frame.NativeOwned ? frame.InstanceCount : 0;
            if (count > NativeBulletItemLimit) throw new InvalidOperationException("Native bullet frame rejected");
            float[] values = ArrayPool<float>.Shared.Rent(Math.Max(1, count * 8));
            try
            {
                if(count>0) PackBulletFrame(frame,values);
                if (_bulletFrame(_session, values, count, cameraX, cameraY, cameraScale,
                    frame.Epoch,frame.Frame,frame.ChainEpoch,frame.ChainFrame) != 1)
                    throw new InvalidOperationException("Native bullet frame rejected");
                Issue205Probe.Current?.Native(frame.Epoch,frame.Frame,frame.ChainEpoch,frame.ChainFrame);
            }
            finally { ArrayPool<float>.Shared.Return(values); }
        }
        internal static void PackBulletFrame(BulletVisualFrame frame,float[] values)
        {
            if(values.Length<frame.InstanceCount*8) throw new ArgumentException("Bullet packing buffer too small",nameof(values));
            frame.ReadSegments(out var first,out var second);
            PackBulletSegment(first,values,0);PackBulletSegment(second,values,first.Length*8);
        }
        private static void PackBulletSegment(ReadOnlySpan<BulletVisualInstance> items,float[] values,int at)
        {
            foreach(ref readonly var item in items) {
                values[at]=item.Style;values[at+1]=item.X;values[at+2]=item.Y;
                values[at+3]=item.Rotation;values[at+4]=item.ScaleX;values[at+5]=item.ScaleY;
                values[at+6]=item.Alpha;values[at+7]=0;at+=8;
            }
        }
        internal void ClearBulletFrame()
        {
            if (_session != IntPtr.Zero && _bulletFrame(_session, Array.Empty<float>(), 0, 0, 0, 1,-1,-1,-1,-1) != 1)
                throw new InvalidOperationException("Native bullet clear rejected");
        }
        internal BulletSyncStats ReadBulletSync()
        {
            var value=new BulletSyncStats {Size=(uint)Marshal.SizeOf<BulletSyncStats>()};
            if(_session==IntPtr.Zero || _bulletSyncRead(_session,ref value)!=1)
                throw new InvalidOperationException("Bullet sync stats unavailable");
            return value;
        }
        internal BulletSourceStats? ReadBulletSource()
        {
            if(_session==IntPtr.Zero || _bulletSourceRead==null)return null;
            var value=new BulletSourceStats {Size=(uint)Marshal.SizeOf<BulletSourceStats>()};
            return _bulletSourceRead(_session,ref value)==1?value:null;
        }
        internal static string BulletSourceStatus(uint status) => status switch {
            0=>"pending",1=>"matched",2=>"tag_invalid",3=>"history_empty",4=>"history_gap",
            5=>"source_older_than_history",6=>"source_ahead",7=>"epoch_mismatch",8=>"probe_error",_=>"unknown"
        };
        internal void CombatFxAtlas(CombatFxCatalog catalog)
        {
            if(catalog==null) throw new ArgumentNullException(nameof(catalog));
            CombatFxAtlas(catalog.PremultipliedBgra,catalog.Width,catalog.Height);
        }
        internal void CombatFxAtlas(byte[] pixels,int width,int height)
        {
            if (_session==IntPtr.Zero || pixels==null
                || _combatFxAtlas(_session,pixels,width,height,pixels.Length)!=1)
                throw new InvalidOperationException("Native effect atlas rejected");
        }
        internal bool CombatFxReady => _session!=IntPtr.Zero && _combatFxReady(_session)==1;
        internal void CombatFxFrame(CombatFxDrawFrame frame,float x,float y,float scale)
        {
            if (_session==IntPtr.Zero || frame==null || frame.Count<0 || frame.Count>512
                || frame.Data.Length<frame.Count*16 || frame.CasingCount<0 || frame.CasingCount>frame.Count
                || frame.LightCount<0 || frame.LightCount>CombatFxEngine.LightLimit
                || (frame.Lights==null ? 0 : frame.Lights.Length)<frame.LightCount*CombatFxEngine.LightStride
                || (_directFxFrame!=null
                    ? _directFxFrame(_session,frame.Data,frame.Count,frame.CasingCount,frame.ImpactCount,frame.BloodCount,
                        frame.Lights,frame.LightCount,frame.MaximumLightResponse,x,y,scale)
                    : _combatFxFrame(_session,frame.Data,frame.Count,frame.CasingCount,frame.Lights,frame.LightCount,
                        frame.MaximumLightResponse,x,y,scale))!=1)
                throw new InvalidOperationException("Native decorative frame rejected");
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct DirectFxStats
        {
            public uint Size,Enabled;
            public ulong Presents,SpriteFrames,Sprites,Casings,Muzzles,Impacts,Blood,Clears;
            public ulong ProofReads,ProofPixels,InvalidPremul,ProofErrors;
            public ulong Updates,Coalesced;
            public double MaxChangeMs;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int DirectFxReadDelegate(IntPtr handle,ref DirectFxStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int DirectFxFrameDelegate(IntPtr handle,[In] float[] items,int count,int casings,int impacts,
            int blood,[In] float[] lights,int lightCount,float maximumResponse,float x,float y,float scale);
        internal DirectFxStats? ReadDirectFx()
        {
            if (_session==IntPtr.Zero || _readDirectFx==null) return null;
            var stats=new DirectFxStats {Size=(uint)Marshal.SizeOf<DirectFxStats>()};
            return _readDirectFx(_session,ref stats)==1 ? stats : null;
        }
        internal void ClearCombatFxFrame()
        {
            if (_session!=IntPtr.Zero && _combatFxFrame(_session,Array.Empty<float>(),0,0,Array.Empty<float>(),0,0,0,0,1)!=1)
                throw new InvalidOperationException("Native decorative frame clear rejected");
        }
        public void Dispose()
        {
            if (_session != IntPtr.Zero) { _stop(_session); _session=IntPtr.Zero; }
            if (_module != IntPtr.Zero) { NativeLibrary.Free(_module); _module=IntPtr.Zero; }
        }
        internal void SceneLightField(float[] lights,int count,float response)
        {
            if(_session==IntPtr.Zero || count<0 || count>SceneLightCatalog.Limit || lights==null || lights.Length<count*16
                || _sceneLights(_session,lights,count,response)!=1)throw new InvalidOperationException("Native scene light field rejected");
        }
        internal SceneLightsStats ReadSceneLights()
        {
            var stats=new SceneLightsStats {Size=(uint)Marshal.SizeOf<SceneLightsStats>()};
            if(_session==IntPtr.Zero || _sceneLightsRead(_session,ref stats)!=1)throw new InvalidOperationException("Scene light counters unavailable");return stats;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct SceneLightsStats {internal uint Size,Count,Width,Height;internal ulong Builds,CacheHits,Updates;}
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int SceneLightsDelegate(IntPtr handle,[In] float[] lights,int count,float response);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int SceneLightsReadDelegate(IntPtr handle,ref SceneLightsStats stats);
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
        internal struct Stats
        {
            public uint Size, State; public int Error;
            public uint Vendor, Device, FeatureLevel, Width, Height;
            public ulong Received, Presented, Superseded, Resizes, CpuReadbacks;
            public double AgeMs, MaxAgeMs, SubmitMs, PresentMs, LastFrameQpcMs;
            public uint ProofCount, ProofMode, ProofMaxError, ProofDistinct;
            [MarshalAs(UnmanagedType.ByValArray,SizeConst=3)] public uint[] InputPixels;
            [MarshalAs(UnmanagedType.ByValArray,SizeConst=3)] public uint[] OutputPixels;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Adapter;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)] public string Message;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct WorkStats
        {
            public uint Size, Reserved;
            public ulong Compositions, LightDraws, LightCacheHits, FxUploads;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct BulletSyncStats
        {
            public uint Size, PresentedFlags;
            public int SubmittedOrdinaryEpoch, SubmittedOrdinaryFrame, SubmittedChainEpoch, SubmittedChainFrame;
            public int PresentedOrdinaryEpoch, PresentedOrdinaryFrame, PresentedChainEpoch, PresentedChainFrame;
            public ulong SubmittedVersion, PresentedVersion, CoalescedVersions, PresentedCount;
            public double SubmittedQpcMs, PresentedSubmittedQpcMs, PresentedCaptureQpcMs, PresentedQpcMs;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct BulletSourceStats
        {
            public uint Size,Status,TagValid,HistoryCount;
            public int SourceEpoch,SourceFrame,MatchedOrdinaryEpoch,MatchedOrdinaryFrame,MatchedChainEpoch,MatchedChainFrame;
            public uint MatchedItems,SourceWidth,SourceHeight,Reserved;
            public ulong SampleNumber;
            public double CaptureQpcMs,SampleQpcMs;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct TimingStats
        {
            public uint Size, Count, IntervalCount, FreshCount;
            public ulong Presented;
            public double LastPresentQpcMs, IntervalP50Ms, IntervalP95Ms, IntervalP99Ms, IntervalMaxMs;
            public double SubmitP95Ms, PresentP95Ms, FreshAgeP95Ms;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct WorldGapStats
        {
            public uint Size, Route;
            public ulong FreshWorldFrames, RepeatPresents, Over67Count, Over100Count, Over250Count;
            public double Excess67MsTotal, WindowLongestGapMs, SessionLongestGapMs, CurrentNoNewWorldMs;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct HudRasterStats
        {
            public uint Size,VisibleLayers;
            public ulong Accepted,CopiedBytes,Uploads,UploadedBytes,Draws;
        }
        [StructLayout(LayoutKind.Sequential)]
        internal struct HudLayerStats
        {
            public uint Size,Layer;
            public ulong FullAccepted,PatchAccepted,Clears,PatchFallbacks,CopiedBytes;
            public ulong FullUploads,PatchUploads,UploadedBytes,TextureCreates;
            public readonly ulong Uploads => FullUploads+PatchUploads;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudLayerReadDelegate(
            IntPtr handle,int layer,ref HudLayerStats stats);
        [StructLayout(LayoutKind.Sequential)]
        internal struct HudCostStats
        {
            public uint Size,Enabled,Retained,Started;
            public ulong Completed,Disjoint,Dropped,Errors;
            public double WorldMsTotal,HudMsTotal,WorldP50Ms,WorldP95Ms,WorldP99Ms,HudP50Ms,HudP95Ms,HudP99Ms;
            public ulong CopySamples,CopyBytes;
            public double AllocationCpuMs,CopyCpuMs;
            public ulong PoolReuses,PoolAllocations,CachedBytes;
        }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudCostSetDelegate(IntPtr handle,int enabled);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudCostReadDelegate(IntPtr handle,ref HudCostStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudRasterDelegate(
            IntPtr handle,int layer,IntPtr pixels,int width,int height,int stride,int x,int y);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int HudRasterReadDelegate(
            IntPtr handle,ref HudRasterStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate uint VersionDelegate();
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int ViewportDelegate(IntPtr handle,int x,int y,int width,int height,double notBefore);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int ViewportGeometryDelegate(IntPtr handle,int x,int y,int width,int height,int offsetX,int offsetY,int fullWidth,int fullHeight,int captureWidth,int captureHeight,double notBefore);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int SharpnessDelegate(IntPtr handle,float value);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int PermissionDelegate();
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int MatrixDelegate(IntPtr handle,[In] float[] values);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void ActiveDelegate(IntPtr handle,int active);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr StartDelegate(IntPtr source,uint pid,IntPtr output,uint vendor,int borderless);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr StartVisualDelegate(IntPtr source,uint pid,IntPtr output,uint vendor,int borderless,IntPtr visual);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)] private delegate IntPtr StartGpuWorldDelegate(IntPtr source, uint pid, IntPtr output, uint vendor, IntPtr worldVisual, string session);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr StartDevHudDelegate(IntPtr source, uint pid, IntPtr output, uint vendor, Microsoft.Win32.SafeHandles.SafeFileHandle hudSurface);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void StopDelegate(IntPtr handle);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int ReadDelegate(IntPtr handle,ref Stats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int WorkReadDelegate(IntPtr handle,ref WorkStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int TimingReadDelegate(IntPtr handle,ref TimingStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int WorldGapReadDelegate(IntPtr handle,ref WorldGapStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int SourceReadDelegate(IntPtr handle,ref SourceCounters stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int SourceAttachDelegate(IntPtr handle,[MarshalAs(UnmanagedType.LPWStr)] string id);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CaptureSizeDelegate(IntPtr handle,out int width,out int height,out ulong generation);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CropDelegate(IntPtr handle,int x,int y,int width,int height);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int ClientGeometryDelegate(IntPtr handle,int offsetX,int offsetY,int fullWidth,int fullHeight);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void ModeDelegate(IntPtr handle,int mode);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int GrabDelegate(IntPtr handle,[In,Out] byte[] buffer,uint bufferSize,out uint width,out uint height);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int LutDelegate(IntPtr handle,[In] byte[] rgba);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int NightVisionDelegate(IntPtr handle,[In] float[] settings,int count,long scene,
            [In] float[] grade,int useLut,[In] byte[] upload,int byteCount);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int WeatherDelegate(IntPtr handle,int type,float intensity,int quality,uint seed);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int WeatherCameraDelegate(IntPtr handle,float x,float y,float scale,float groundMin,float groundMax);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int AtmosphereDelegate(IntPtr handle,int preset,[In] float[] parameters);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int WeatherStyleDelegate(IntPtr handle,int type,int count,[In] float[] parameters);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int AtmosphereStyleDelegate(IntPtr handle,int family,[In] float[] parameters);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int BulletStylesDelegate(IntPtr handle,[In] float[] styles,int count);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int BulletFrameDelegate(IntPtr handle,[In] float[] items,int count,float cameraX,float cameraY,float cameraScale);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int BulletFrameV2Delegate(IntPtr handle,[In] float[] items,int count,float cameraX,float cameraY,float cameraScale,
            int ordinaryEpoch,int ordinaryFrame,int chainEpoch,int chainFrame);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int BulletSyncReadDelegate(IntPtr handle,ref BulletSyncStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int BulletSourceReadDelegate(IntPtr handle,ref BulletSourceStats stats);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CombatFxAtlasDelegate(IntPtr handle,[In] byte[] pixels,int width,int height,int length);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CombatFxReadyDelegate(IntPtr handle);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CombatFxFrameDelegate(IntPtr handle,[In] float[] items,int count,int casings,
            [In] float[] lights,int lightCount,float maximumResponse,float cameraX,float cameraY,float cameraScale);
    }
}
