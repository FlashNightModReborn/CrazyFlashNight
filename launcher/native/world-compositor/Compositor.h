#pragma once
#include <windows.h>
#include <unknwn.h>
#include <cstdint>

// Shared world-renderer / diagnostic harness C ABI. D3D/WinRT objects belong to the worker thread.
// lut-set-v1（2026-09-25）：新增 ProbeSetLut/ProbeClearLut——生产 3D LUT 光照路径
//（32^3 RGBA8 整块上传，PS 三线性采样；上传即启用，清除即回退矩阵/Gamma 路径）。
// bullet-v1（2026-09-26）：新增 ProbeSetBulletStyles/ProbeSetBulletFrame——首批子弹候选
// 的原生三角形叠加（世界视口内、天气/氛围之后、同一 grade/LUT；setter 只复制快照）。
// combat-fx-v1：ABI 6 增加预乘 BGRA 图集与装饰粒子两层快照；原生不持有玩法状态。
// light-v1（2026-09-28）：ABI 8 灯记录扩为 12 floats——xy、length|radius、energy、RGB、
// kind（0 径向枪火 / 1 锥光 / 2 定宽束）、单位方向 xy、halfWidth、reserved 0；kind 0 语义不变。
// light-v2（2026-09-28）：ABI 9 灯记录扩为 16 floats——前 12 项同上，追加世界 nearXY、
// nearRadius(0..320)、nearEnergy(0..2)；radius/energy 必须同零或同正，仅 kind 1 锥光可携带
// 同色近身补光，kind 0/2 末 4 项必须全 0。
// ABI 10 追加穿刺精灵图集与射线；保留 ABI 9 的局部光合同，世界/天气共享低分辨率光场。
// ABI 12 保留记录尺寸，Tesla style 0 的槽 27 携带逐发年龄，持续通道相位独立延续。
// ABI 11 的 Bagua style 10 用单条记录携带结构颜色/连杆和持有期；
// [13]=visualDuration,[14]=spineRGB24,[17]=nDiagonals,[18]=linkerStride,[19]=mixedRGB24。
// 旧 style 42 不再产生；此语义变化要求与 Host 配套，拒绝旧 ABI 10 混用。
struct ProbeStats {
    uint32_t size, state;
    int32_t error;
    uint32_t vendor, device, featureLevel, width, height;
    uint64_t received, presented, superseded, resizes, cpuReadbacks;
    double ageMs, maxAgeMs, submitMs, presentMs, lastFrameQpcMs;
    uint32_t proofCount, proofMode, proofMaxError, proofDistinct;
    uint32_t inputPixels[3], outputPixels[3];
    wchar_t adapter[128];
    wchar_t message[256];
};
// Optional ABI 13 extension. Counts source textures separately from successful
// swap-chain submissions. None of these counters is physical scan-out.
struct ProbeSourceCounters {
    uint32_t size, mode, generation, sequence; // 0 WGC, 1..4 legacy trials, 5 DComp HUD, 6 GPU world
    uint32_t width, height, reason, wgcSessionAttempts; // formerly reserved
    uint64_t wgcFrames, wgcConsumed, gpuFrames, gpuDiscarded, gpuConsumed;
    uint64_t freshPresents, repeatPresents, fallbacks, failures;
};
static_assert(sizeof(ProbeSourceCounters)==104,"Source counter ABI");
// Optional diagnostic extension; the stats/layout are unchanged in ABI 5.
struct ProbeContentStats {
    uint32_t size, count, proofCount, width, height, maxRgbError;
    uint64_t inputHash, outputHash;
};
// WGC observation and the last successful submission. All fields are sampled under one lock.
struct ProbeCaptureStatus {
    uint32_t size, version;
    uint64_t generation, extentRevision, observedFrames, acceptedMapping;
    uint64_t presentedGeneration, presentedExtentRevision, presentedMapping, presentSerial;
    int32_t width, height, itemWidth, itemHeight, poolWidth, poolHeight, outputWidth, outputHeight;
    double frameQpcMs, presentedFrameQpcMs;
};
static_assert(sizeof(ProbeCaptureStatus)==120,"Capture status ABI");
// Optional diagnostics: counts actual worker work, not GPU duration or game FPS.
// Existing ABI 12 stats and rendering exports keep their layouts unchanged.
struct ProbeWorkStats {
    uint32_t size, reserved;
    uint64_t compositions, lightDraws, lightCacheHits, fxUploads;
};
// Bullet identity diagnostics: QPC timestamps share the capture clock, but do not
// identify the source's AS2 logical frame. presentedFlags: bit0 fresh WGC frame,
// bit1 nonempty bullet snapshot. Unknown/cleared identities are -1.
struct ProbeBulletSyncStats {
    uint32_t size, presentedFlags;
    int32_t submittedOrdinaryEpoch, submittedOrdinaryFrame, submittedChainEpoch, submittedChainFrame;
    int32_t presentedOrdinaryEpoch, presentedOrdinaryFrame, presentedChainEpoch, presentedChainFrame;
    uint64_t submittedVersion, presentedVersion, coalescedVersions, presentedCount;
    double submittedQpcMs, presentedSubmittedQpcMs, presentedCaptureQpcMs, presentedQpcMs;
};
static_assert(sizeof(ProbeBulletSyncStats)==104,"Bullet sync diagnostic layout");
// Optional source-tag diagnostic. A getter requests at most one asynchronous
// 16-byte GPU result per second; it never waits for capture or GPU completion.
// status: 0 pending, 1 matched, 2 invalid tag, 3 no history, 4 hole in history,
// 5 source older than retained history, 6 source ahead, 7 epoch mismatch, 8 probe error.
struct ProbeBulletSourceStats {
    uint32_t size,status,tagValid,historyCount;
    int32_t sourceEpoch,sourceFrame,matchedOrdinaryEpoch,matchedOrdinaryFrame,matchedChainEpoch,matchedChainFrame;
    uint32_t matchedItems,sourceWidth,sourceHeight,reserved;
    uint64_t sampleNumber;
    double captureQpcMs,sampleQpcMs;
};
static_assert(sizeof(ProbeBulletSourceStats)==80,"Bullet source diagnostic layout");
// postprocess-v1: additive extension; existing ABI 12 layouts stay intact.
struct ProbePostprocessStats {
    uint32_t size,casEnabled,feedbackEnabled,historyValid;
    float appliedSharpness,inputScale,historyWeight,reserved;
    uint64_t historyUpdates,historyResets,historyBytes,passes;
};
static_assert(sizeof(ProbePostprocessStats)==64,"Postprocess diagnostic layout");
// postprocess-v2: requested 0 is legacy output CAS, 1 is adaptive L CAS.
// Applied 1: source CAS then resize (>=1.5x); 2: source-neighborhood output CAS.
// Existing v1 export/layout and main ABI remain available.
struct ProbeCasStageStats {
    uint32_t size,requestedStage,appliedStage,reserved;
    uint64_t draws,cacheHits,textureBytes;
};
static_assert(sizeof(ProbeCasStageStats)==40,"CAS source-stage diagnostic layout");
// Last 256 successful submissions. Intervals exclude deliberate idle/hold;
// submission timestamps are not physical scanout or a measurement of DWM/MPO.
struct ProbeTimingStats {
    uint32_t size,count,intervalCount,freshCount;
    uint64_t presented;
    double lastPresentQpcMs,intervalP50Ms,intervalP95Ms,intervalP99Ms,intervalMaxMs;
    double submitP95Ms,presentP95Ms,freshAgeP95Ms;
};
// Optional DirectVisual diagnostic. Counts are instances on successful overlay
// presents, not unique spawns or evidence of physical scanout.
struct ProbeDirectFxStats {
    uint32_t size,enabled;
    uint64_t presents,spriteFrames,sprites,casings,muzzles,impacts,blood,clears;
    uint64_t proofReads,proofPixels,invalidPremul,proofErrors;
    uint64_t updates,coalesced;
    double maxChangeMs; // Changed host snapshot to overlay Present, not world sync.
};
static_assert(sizeof(ProbeDirectFxStats)==128,"Direct FX diagnostic layout");
// Five logical HUD layers, copied on submission. GPU work stays on Capture's worker.
struct ProbeHudRasterStats {
    uint32_t size, visibleLayers;
    uint64_t accepted, copiedBytes, uploads, uploadedBytes, draws;
};
static_assert(sizeof(ProbeHudRasterStats)==48,"HUD raster diagnostic layout");
// Optional per-plane totals since capture creation. Plane 5 is only the lower
// strip of logical layer 4. Counts distinguish producer submissions from D3D
// updates. copiedBytes includes patch copies discarded on a full-frame fallback.
struct ProbeHudLayerStats {
    uint32_t size,layer;
    uint64_t fullAccepted,patchAccepted,clears,patchFallbacks,copiedBytes;
    uint64_t fullUploads,patchUploads,uploadedBytes,textureCreates;
};
static_assert(sizeof(ProbeHudLayerStats)==80,"HUD layer diagnostic layout");
// Explicit diagnostic extension; disabled in normal gameplay. GPU timestamps
// split world/effects from HUD upload/draw, excluding Present and WGC capture.
// CPU allocation/copy spans are recorded separately. Existing ABI 12 is intact.
struct ProbeHudCostStats {
    uint32_t size,enabled,retained,started;
    uint64_t completed,disjoint,dropped,errors;
    double worldMsTotal,hudMsTotal,worldP50Ms,worldP95Ms,worldP99Ms,hudP50Ms,hudP95Ms,hudP99Ms;
    uint64_t copySamples,copyBytes;
    double allocationCpuMs,copyCpuMs;
    uint64_t poolReuses,poolAllocations,cachedBytes;
};
static_assert(sizeof(ProbeHudCostStats)==168,"HUD cost diagnostic layout");
// Opt-in presentation breakdown for the same sampling epoch as ProbeHudCostStats.
// Wake counters classify each composition admitted and finished during the epoch.
struct ProbePresentationDiagStats {
    uint32_t size;                       // 0: sizeof == 232
    uint32_t enabled;                    // 4
    uint32_t retainedWorldPreBlit;       // 8
    uint32_t retainedShakeBlitActive;    // 12
    uint64_t completed;                  // 16
    uint64_t activeBlitSamples;          // 24
    uint64_t zeroBypassSamples;          // 32
    double   worldPreBlitMsTotal;        // 40
    double   worldPreBlitP50Ms;          // 48
    double   worldPreBlitP95Ms;          // 56
    double   worldPreBlitP99Ms;          // 64
    double   shakeBlitActiveMsTotal;     // 72
    double   shakeBlitActiveP50Ms;       // 80
    double   shakeBlitActiveP95Ms;       // 88
    double   shakeBlitActiveP99Ms;       // 96
    double   shakeBlitBypassMsTotal;     // 104
    uint64_t shakeStageCreates;          // 112
    uint64_t shakeStageAllocFails;       // 120
    double   shakeStageCreateCpuMsTotal; // 128
    double   shakeStageCreateCpuMaxMs;   // 136
    uint64_t bulletHistoryDraws;         // 144
    uint64_t bulletBatchesUploaded;      // 152
    uint64_t bulletUploadBytes;          // 160
    uint64_t rayDraws;                   // 168
    uint64_t rayBatchesUploaded;         // 176
    uint64_t rayUploadBytes;             // 184
    uint64_t wakeFreshSource;            // 192
    uint64_t wakeHudVersion;             // 200
    uint64_t wakeShake;                  // 208
    uint64_t wakeFrozenPresenceOnly;     // 216
    uint64_t wakeOther;                  // 224
};
static_assert(sizeof(ProbePresentationDiagStats) == 232, "Presentation diagnostic layout");
static_assert(sizeof(ProbeTimingStats)==88,"Presentation timing diagnostic layout");
// Passive active-window world freshness gap diagnostics (additive ABI 13).
// Read under mutex_ only; never signals worker, acquires presentationMutex_, or triggers GPU work.
struct ProbeWorldGapStats {
    uint32_t size;                  // 0:  sizeof == 80
    uint32_t route;                 // 4:  0 = wgc, 1 = visual_only, 2 = GPU world or root
    uint64_t freshWorldFrames;      // 8:  successful presents where sourceSerial != lastPresentedSerial
    uint64_t repeatPresents;        // 16: successful presents where sourceSerial == lastPresentedSerial
    uint64_t over67Count;           // 24: new-world intervals > 66.7 ms while active & !held
    uint64_t over100Count;          // 32: new-world intervals >= 100.0 ms while active & !held
    uint64_t over250Count;          // 40: new-world intervals >= 250.0 ms while active & !held
    double   excess67MsTotal;       // 48: sum of max(0.0, gap - 66.7)
    double   windowLongestGapMs;    // 56: max gap since last poll (including live ongoing gap)
    double   sessionLongestGapMs;   // 64: cumulative max active gap (persisted before anchor clear)
    double   currentNoNewWorldMs;   // 72: live elapsed ms since last new-world present while active & !held
};
static_assert(sizeof(ProbeWorldGapStats) == 80, "World gap diagnostic layout");
struct ProbeSceneLightStats {
    uint32_t size,count,width,height;
    uint64_t builds,cacheHits,updates;
};
static_assert(sizeof(ProbeSceneLightStats)==40,"Scene light diagnostic layout");
static_assert(sizeof(ProbeWorkStats)==40, "Diagnostic work layout");
static_assert(sizeof(ProbeContentStats)==40, "Diagnostic content layout");
struct ProbeWorldShakeStats {
    uint32_t size;             // sizeof(ProbeWorldShakeStats) == 88
    uint32_t enabled;          // 1 if shake stage is healthy (0 if RT allocation fault-locked)
    uint32_t activeCount;      // currently active impulse slots (0..8)
    uint32_t currentGrant;     // latest admitted/active grant (0 when cleared/revoked)
    int32_t  lastOffsetX;      // last presented integer physical pixel offset X
    int32_t  lastOffsetY;      // last presented integer physical pixel offset Y
    uint32_t tailPending;      // 1 if zero-offset identity tail frame is still pending
    uint32_t reserved;
    uint64_t accepted;         // impulses admitted into slots
    uint64_t rejectedGrant;    // impulses rejected due to stale/mismatched grant
    uint64_t droppedCapacity;  // impulses dropped or evicted due to 8-slot cap
    uint64_t clears;           // total clear operations executed
    uint64_t activePasses;     // frames rendered via worldShakeRT + final blit
    uint64_t tailPasses;       // zero-offset identity tail frames presented
    uint64_t rtBytes;          // current allocated world shake RT bytes (0 if unallocated)
};
static_assert(sizeof(ProbeWorldShakeStats) == 88, "World shake diagnostic layout");
extern "C" {
__declspec(dllexport) int __cdecl ProbeSetWorldShakeProfiles(void* handle, const float* profiles,
    int32_t count, float maxTotalOffsetStagePx);
__declspec(dllexport) int __cdecl ProbeSetWorldShakeGrant(void* handle, int32_t grant, int32_t clearState);
__declspec(dllexport) int __cdecl ProbeSubmitWorldShake(void* handle, int32_t grant,
    const float* impulses, int32_t count, float cameraX, float cameraY, float cameraScale);
__declspec(dllexport) int __cdecl ProbeGetWorldShakeStats(void* handle, ProbeWorldShakeStats* stats);
__declspec(dllexport) int __cdecl ProbeSetPostprocess(void* handle,int casEnabled,float sharpness,int feedbackEnabled);
__declspec(dllexport) int __cdecl ProbeSetPostprocessV3(void* handle,int casEnabled,float sharpness,int feedbackEnabled,int casStage,int fixedStrength);
__declspec(dllexport) int __cdecl ProbeSetPostprocessV2(void* handle,int casEnabled,float sharpness,int feedbackEnabled,int casStage);
__declspec(dllexport) int __cdecl ProbeGetCasStageStats(void* handle,ProbeCasStageStats* stats);
__declspec(dllexport) int __cdecl ProbeResetFeedback(void* handle);
__declspec(dllexport) int __cdecl ProbeGetPostprocessStats(void* handle,ProbePostprocessStats* stats);
__declspec(dllexport) int __cdecl ProbeSetHudRaster(void* handle, int layer, const void* pixels,
    int width, int height, int stride, int x, int y);
// Each set bit names a HUD layer that can accept retained XYWH patches.
// Earlier binaries with ProbeSetHudRasterRects only support the focus layer (3).
__declspec(dllexport) uint32_t __cdecl ProbeGetHudRasterRectLayerMask();
// Rectangles are relative to the visible source, in XYWH order.
// 1 = patches accepted, 2 = a new full frame is needed, 0 = invalid or failed.
__declspec(dllexport) int __cdecl ProbeSetHudRasterRects(void* handle,int layer,const void* pixels,
    int width,int height,int stride,int x,int y,const int* rectangles,int count);
__declspec(dllexport) int __cdecl ProbeGetDirectFxStats(void* handle,ProbeDirectFxStats* stats);
// Impact range includes blood. These optional exports leave the original frame ABI intact.
__declspec(dllexport) int __cdecl ProbeSetDirectFxFrame(void* handle,const float* items,int count,int casings,
    int impacts,int blood,const float* lights,int lightCount,float maximumResponse,float x,float y,float scale);
__declspec(dllexport) int __cdecl ProbeGetHudRasterStats(void* handle, ProbeHudRasterStats* stats);
__declspec(dllexport) int __cdecl ProbeGetHudLayerStats(void* handle,int layer,ProbeHudLayerStats* stats);
// Two vertically disjoint XYWH regions of the visible main HUD, upper first.
// Bit 0 replaces the upper strip, bit 1 the lower. Zero return keeps both
// previous planes intact; the caller can resubmit the complete layer 4.
__declspec(dllexport) int __cdecl ProbeSetHudRasterBands(void* handle,const void* pixels,
    int width,int height,int stride,int x,int y,const int* bands,int mask);
// enabled=1 starts a new measurement epoch; enabled=0 stops new samples while
// already queued GPU queries may finish. Neither operation resets scene state.
__declspec(dllexport) int __cdecl ProbeSetHudCostSampling(void* handle,int enabled);
__declspec(dllexport) int __cdecl ProbeGetHudCostStats(void* handle,ProbeHudCostStats* stats);
__declspec(dllexport) int __cdecl ProbeGetPresentationDiagStats(void* handle, ProbePresentationDiagStats* stats);
// Optional additive ABI 13 extension. One lazy, immutable premultiplied BGRA atlas.
// 16 floats per quad. A frame is consumed only by the matching full F5/F8 identity.
__declspec(dllexport) int __cdecl ProbeSetMapAtlas(void* handle,const uint8_t* pixels,int width,int height,int length);
__declspec(dllexport) int __cdecl ProbeSetMapPose(void* handle,const float* items,int count,uint64_t scene,int epoch,int frame);
__declspec(dllexport) int __cdecl ProbeReadMapStats(void* handle,uint64_t* values,int count);
// Optional additive ABI 13 night-vision unit mask. 8 floats per unit (world xmin,ymin,
// xmax,ymax, class 0..3, heat 0..1, 0, 0), at most 64; pending until the next F5/F8
// BulletFrame with the same identity, then drawn only for a source tag match.
__declspec(dllexport) int __cdecl ProbeSetUnitMask(void* handle,const float* items,int count,uint64_t scene,int epoch,int frame);
// style[8] = separation 0..1 (0 disables units), feather 0.5..8 stage px, unit chroma tag 0/1, white-hot floor 0..1,
// exposure key 0..1 (0 disables), exposure floor .3..1, grain 0..0.15, vignette 0..0.5.
__declspec(dllexport) int __cdecl ProbeSetNightVisionUnits(void* handle,const float* style,int count);
// values[8] = nvFrames, syncFrames, armedFrames, unitPasses, attached, identityMiss, latchedFrames, lastUnits.
__declspec(dllexport) int __cdecl ProbeReadUnitMaskStats(void* handle,uint64_t* values,int count);
// Required scene-light-v1 extension; existing ABI12 record layouts are unchanged.
// Up to 128 cached world lights, rendered in bounded batches of 16. No camera
// in this snapshot: panning/zooming samples the existing world-space field.
__declspec(dllexport) int __cdecl ProbeSetSceneLights(void* handle,const float* lights,int count,float maximumResponse);
__declspec(dllexport) int __cdecl ProbeGetSceneLightStats(void* handle,ProbeSceneLightStats* stats);
__declspec(dllexport) void* __cdecl ProbeStartWorld(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless);
// Candidate-only unified scene. Caller owns the visual's device/Commit and must
// stop this capture before retiring its scene. This entry's signature is
// unchanged from ABI 3; new visual style exports require paired ABI 5 binaries.
__declspec(dllexport) void* __cdecl ProbeStartVisual(HWND source, DWORD sourcePid, HWND output, IUnknown* visual);
__declspec(dllexport) void* __cdecl ProbeStartWorldVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless, IUnknown* visual);
// Opt-in paired developer entry. In texture-only mode source is the player
// client HWND (input geometry/liveness only), not the captured owner window.
__declspec(dllexport) void* __cdecl ProbeStartDevHudVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, HANDLE surface);
// Isolated root-only ABI. The output's client rectangle is the input/positioning authority.
__declspec(dllexport) void* __cdecl ProbeStartGpuRoot(DWORD producerPid, HWND output, IUnknown* worldVisual, const wchar_t* id);
__declspec(dllexport) int __cdecl ProbeGpuRootAttached(void* capture);
// Returns the last root Present's matching pair or zeroes. PTS is the producer's
// VideoFrame timestamp (microseconds), not the time this process received it.
__declspec(dllexport) int __cdecl ProbeGetRootPresentedPts(void* session, uint64_t* mapping, uint64_t* pts);
// Private GPU source. The source HWND provides identity and client-space layout only.
__declspec(dllexport) void* __cdecl ProbeStartGpuWorld(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, IUnknown* worldVisual, const wchar_t* id);
__declspec(dllexport) void* __cdecl ProbeStartInterpolatedWorldVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless, IUnknown* visual);
__declspec(dllexport) int __cdecl ProbeRequestBorderless();
__declspec(dllexport) int __cdecl ProbeSetMatrix(void* handle, const float* settings);
// Additive ABI-12 camera extension; paired Host/DLL required. Scene fenced, 16 finite floats.
__declspec(dllexport) int __cdecl ProbeSetNightVision(void* handle,const float* settings,int count,int64_t scene,
    const float* grade,int useLut,const uint8_t* upload,int byteCount);
// lut-set-v1：上传 32^3 RGBA8
//（131072 字节，R 最快）并启用 LUT 采样路径；rgba=null 或长度语义不符返回 0。
// ProbeClearLut 关断 LUT 路径（回退矩阵/Gamma，缓冲保留）。配套 Host 严格 Export 拒绝旧 DLL。
__declspec(dllexport) int __cdecl ProbeSetLut(void* handle, const uint8_t* rgba);
__declspec(dllexport) void __cdecl ProbeClearLut(void* handle);
__declspec(dllexport) void __cdecl ProbeSetActive(void* handle, int active);
// Purely visual weather overlay, drawn by the
// capture worker over the same surface: type 0 none, 1 rain, 2 snow, 3 dust,
// 4 fog, 5 slash; intensity must be finite in [0,1]; quality 0..3
// (0 = full detail, 3 = suppressed). Seed reseeds the procedural layout.
__declspec(dllexport) int __cdecl ProbeSetWeather(void* handle, int type, float intensity, int quality, uint32_t seed);
// Required authored visual style. params[16] = primary RGB/size,
// secondary RGB/alpha, speed/wind/splash size/alpha, splash start/edge fade,
// two reserved zeros. Count is bounded by the native safety ceiling.
__declspec(dllexport) int __cdecl ProbeSetWeatherStyle(void* handle, int type, int count, const float* params);
// Camera from the existing AS2 F packet; world-space ground band from
// world_lighting. Coordinates are in the 1024x576 Flash stage/world units.
__declspec(dllexport) int __cdecl ProbeSetWeatherCamera(void* handle, float x, float y, float scale, float groundMin, float groundMax);
// Named atmosphere look 0 none, 1 alert, 2 medical, 3 industrial, 4 toxic,
// 5 corrosion, 6 cold iron, 7 ambush, 8 banquet, 9 blood moon, 10 incense,
// 11 custom. params[12] = custom RGB/alpha/radial/pulse/radians/s/min/max.
// Named looks require ProbeSetAtmosphereStyle before activation.
__declspec(dllexport) int __cdecl ProbeSetAtmosphere(void* handle, int preset, const float* params);
// Authored atmosphere catalog: primary RGB/base, secondary RGB/edge,
// motion/rate/frequency XY, focus XY/falloff/mix. Flash has no draw fallback.
__declspec(dllexport) int __cdecl ProbeSetAtmosphereStyle(void* handle, int family, const float* params);
// ABI 10: styles[32*count]: triangle v0.xy,v1.xy,v2.xy, fill RGB, glow RGB,
// blur XY, hasGlow, kind(0 triangle/1 sprite), offsetXY/sizeXY, UV rect, 8 reserved zeros.
// count<=16; styles==null only with count 0, which clears.
__declspec(dllexport) int __cdecl ProbeSetBulletStyles(void* handle, const float* styles, int count);
__declspec(dllexport) int __cdecl ProbeSetBulletAtlas(void* handle,const uint8_t* pixels,int width,int height,int length);
__declspec(dllexport) int __cdecl ProbeBulletReady(void* handle);
__declspec(dllexport) int __cdecl ProbeSetRayFrame(void* handle,const float* items,int count,float cameraX,float cameraY,float cameraScale);
// items[8*count]: style index, world x/y, rotation deg, scale %, alpha %,
// reserved 0. count<=16384; count 0 clears. GPU upload batches remain <=1024.
// stage = camera + world*cameraScale. Ray frames use 32-float records, <=4096, batches <=256.
__declspec(dllexport) int __cdecl ProbeSetBulletFrame(void* handle, const float* items, int count, float cameraX, float cameraY, float cameraScale);
// Additive identity extension. The legacy setter remains available with unknown (-1)
// identities; paired hosts use V2 and may query submitted vs actually presented snapshots.
__declspec(dllexport) int __cdecl ProbeSetBulletFrameV2(void* handle, const float* items, int count, float cameraX, float cameraY, float cameraScale,
    int ordinaryEpoch, int ordinaryFrame, int chainEpoch, int chainFrame);
__declspec(dllexport) int __cdecl ProbeGetBulletSyncStats(void* handle, ProbeBulletSyncStats* stats);
__declspec(dllexport) int __cdecl ProbeGetBulletSourceStats(void* handle, ProbeBulletSourceStats* stats);
// Atlas upload is one-time per resource generation; ready confirms GPU creation.
__declspec(dllexport) int __cdecl ProbeSetCombatFxAtlas(void* handle,const uint8_t* pixels,int width,int height,int length);
__declspec(dllexport) int __cdecl ProbeCombatFxReady(void* handle);
// 16 floats/item: xy/rotation/alpha; scaleXY/brightness/worldLit; local offset/size; UV rect.
// First casings items draw below bullets; remaining items draw above bullets. count<=512.
// lights[16*lightCount]: world xy, length|radius, energy, RGB, kind 0/1/2,
// unit dir xy, halfWidth (directional only), reserved 0, near x/y/radius/energy
// (kind 1 only; radius/energy both zero or both positive). lightCount<=16.
__declspec(dllexport) int __cdecl ProbeSetCombatFxFrame(void* handle,const float* items,int count,int casings,
    const float* lights,int lightCount,float maximumResponse,float cameraX,float cameraY,float cameraScale);
__declspec(dllexport) uint32_t __cdecl ProbeGetAbiVersion();
__declspec(dllexport) void* __cdecl ProbeStart(HWND source, DWORD sourcePid, HWND output, uint32_t vendor);
__declspec(dllexport) int __cdecl ProbeSetCrop(void* handle, int x, int y, int width, int height);
__declspec(dllexport) int __cdecl ProbeSetViewport(void* handle, int x, int y, int width, int height, double notBefore);
__declspec(dllexport) int __cdecl ProbeSetClientGeometry(void* handle, int offsetX, int offsetY, int fullWidth, int fullHeight);
__declspec(dllexport) int __cdecl ProbeSetViewportGeometry(void* handle, int x, int y, int width, int height,
    int offsetX, int offsetY, int fullWidth, int fullHeight, int captureWidth, int captureHeight, double notBefore);
__declspec(dllexport) void __cdecl ProbeHoldViewport(void* handle);
__declspec(dllexport) int __cdecl ProbeSetSharpness(void* handle, float value);
__declspec(dllexport) void __cdecl ProbeSetMode(void* handle, int mode);
__declspec(dllexport) void __cdecl ProbeRequestProof(void* handle);
// Dev-only LUT lab readback: newest captured (pre-grade) frame into a caller BGRA8 buffer.
// 1 ok; 0 invalid argument; -1 no valid frame (inactive/occluded/minimized/pool not ready);
// -2 buffer too small or size query (buffer=null), out dims filled; -3 busy; -4 worker timeout; -5 GPU readback failed.
__declspec(dllexport) int __cdecl ProbeGrabLatestFrame(void* handle, uint8_t* buffer, uint32_t bufferSize, uint32_t* outWidth, uint32_t* outHeight);
// Explicit test/lab readback after every compositor pass; same result codes as source grab.
__declspec(dllexport) int __cdecl ProbeGrabCompositeFrame(void* handle, uint8_t* buffer, uint32_t bufferSize, uint32_t* outWidth, uint32_t* outHeight);
__declspec(dllexport) void __cdecl ProbeRequestContentProof(void* handle);
__declspec(dllexport) int __cdecl ProbeGetContentStats(void* handle, ProbeContentStats* stats);
__declspec(dllexport) int __cdecl ProbeGetStats(void* handle, ProbeStats* stats);
__declspec(dllexport) int __cdecl ProbeGetWorkStats(void* handle, ProbeWorkStats* stats);
__declspec(dllexport) int __cdecl ProbeGetTimingStats(void* handle, ProbeTimingStats* stats);
__declspec(dllexport) int __cdecl ProbeGetWorldGapStats(void* handle, ProbeWorldGapStats* stats);
__declspec(dllexport) int __cdecl ProbeSetDevTextureId(void* handle, const wchar_t* id);
__declspec(dllexport) int __cdecl ProbeSetDevRenderHeight(void* handle, int height);
__declspec(dllexport) int __cdecl ProbeGetDevPresentedSize(void* handle, int* width, int* height, double* frameQpcMs);
__declspec(dllexport) int __cdecl ProbeGetSourceCounters(void* handle, ProbeSourceCounters* stats);
__declspec(dllexport) int __cdecl ProbeGetCaptureStatus(void* handle, ProbeCaptureStatus* status);
__declspec(dllexport) int __cdecl ProbeCommitCaptureViewport(void* handle, uint64_t generation, uint64_t extentRevision,
    uint64_t mapping, int x, int y, int width, int height, int offsetX, int offsetY, int fullWidth, int fullHeight,
    int captureWidth, int captureHeight, double notBefore);
__declspec(dllexport) int __cdecl ProbeRefreshCaptureItem(void* handle, uint64_t generation, uint64_t extentRevision);
// New paired hosts require actual WGC content size.
__declspec(dllexport) int __cdecl ProbeGetCaptureSize(void* handle, int32_t* width, int32_t* height, uint64_t* generation);
// Diagnostic scene geometry: dimensions of the last successfully presented output.
__declspec(dllexport) int __cdecl ProbeGetOutputSize(void* handle, int32_t* width, int32_t* height);
__declspec(dllexport) void __cdecl ProbeStop(void* handle);
}
