#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "Compositor.h"
#include "RayPassBuckets.h"
#include <d3d11.h>
#include <dxgi1_6.h>
#include <CompositorShaders.g.h>
#include <dcomp.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Authorization.AppCapabilityAccess.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstring>
#include <cmath>
#include <mutex>
#include <thread>
#include <condition_variable>
#include <vector>
#include <tuple>
#include <memory>
#include <optional>
#include <string>
#include "FeedbackHistory.h"
#include "CasSourceStage.h"
#include "NightVisionStage.h"
#include "FrameSyncSurface.h"
#include "DevVisualSource.h"
#include "GpuFrameSource.h"
#include "GpuRootPacing.h"
#include "DevFramePacing.h"
#define CF7_WORLD_SHAKE_D3D11
#include "WorldShakeStage.h"
#undef CF7_WORLD_SHAKE_D3D11

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;

namespace {
struct DirectFxOptions { bool draw, proof; };

// DirectVisual owns the sprite plane in production. Keep pixel readback opt-in
// even when only the proof switch is left over from a diagnostic run.
constexpr DirectFxOptions ResolveDirectFxOptions(bool directVisual, wchar_t draw, wchar_t proof) noexcept {
    return {directVisual && draw != L'0', directVisual && draw == L'1' && proof == L'1'};
}
static_assert(ResolveDirectFxOptions(true, 0, 0).draw && !ResolveDirectFxOptions(true, 0, 0).proof);
static_assert(!ResolveDirectFxOptions(true, 0, L'1').proof);
static_assert(!ResolveDirectFxOptions(true, L'0', L'1').draw && !ResolveDirectFxOptions(true, L'0', L'1').proof);
static_assert(ResolveDirectFxOptions(true, L'1', L'1').proof);
static_assert(!ResolveDirectFxOptions(false, L'1', L'1').draw && !ResolveDirectFxOptions(false, L'1', L'1').proof);

double QpcMs() {
    LARGE_INTEGER now, frequency;
    QueryPerformanceCounter(&now); QueryPerformanceFrequency(&frequency);
    return 1000.0 * static_cast<double>(now.QuadPart) / frequency.QuadPart;
}

struct Settings { float r[4], g[4], b[4], offset[4]; };
Settings ColorMode(int mode) {
    if (mode == 1) return {{.38f,0,0,0},{0,.48f,0,0},{0,0,.72f,0},{.015f,.025f,.06f,1}};
    if (mode == 2) return {{.04252f,.14304f,.01444f,0},{.2126f,.7152f,.0722f,0},{.02126f,.07152f,.00722f,0},{0,.035f,0,1}};
    return {{1,0,0,0},{0,1,0,0},{0,0,1,0},{0,0,0,1}};
}

// This is a safety ceiling. Authored counts live in the external visual catalog.
constexpr int WeatherSafetyCap = 512;
struct WeatherState { int type = 0; float intensity = 0; int quality = 0; uint32_t seed = 0; };
struct WeatherCameraState { float x = 0, y = 0, scale = 1, groundMin = 360, groundMax = 520; };
struct AtmosphereState { int preset = 0; float params[12]{}; };
struct WeatherStyleState { int type = 0, count = 0; float params[16]{}; };
struct AtmosphereStyleState { int family = 0; float params[16]{}; };
constexpr int RayItemCap=4096,RayBatchCap=256;
struct RayFrameState { int count=0;float cameraX=0,cameraY=0,cameraScale=1;float params[RayItemCap*32]{}; };
constexpr int BulletStyleCap = 256;
constexpr int BulletAtlasSideCap = 2048;
// Bullet caps are safety ceilings; each item uses one procedural quad.
constexpr int BulletItemCap = 16384;
constexpr int BulletBatchCap = 1024;
struct BulletStylesState { int count = 0; float params[BulletStyleCap*32]{}; };
// WGC and the socket are independent clocks. Keep bounded immutable packets so
// a newer packet cannot evict the one belonging to the captured source frame.
// Empty packets retain identity but allocate no item storage.
constexpr UINT MapPieceLimit=512;
struct MapAtlas { UINT width=0,height=0; std::vector<uint8_t> pixels; };
struct MapPose { uint64_t scene=0; int epoch=-1,frame=-1; std::vector<float> values; };
struct BulletFrameSnapshot {
    std::shared_ptr<const MapPose> decor;
    // Semantic unit volumes for this exact F5/F8 identity (night-vision unit mask).
    std::shared_ptr<const MapPose> units;
    int ordinaryEpoch=-1,ordinaryFrame=-1,chainEpoch=-1,chainFrame=-1;
    uint64_t version=0;
    double submittedQpcMs=0;
    float cameraX=0,cameraY=0,cameraScale=1;
    std::vector<float> items;
    int count() const noexcept { return static_cast<int>(items.size()/8); }
};
constexpr size_t BulletHistoryCap=8;
#include "MapForegroundGpu.h"

// These buffers belong to the capture worker. Keep up to two spare buffers when
// a batch list shrinks so small count changes can reuse existing allocations.
void PrepareBatchBuffers(ID3D11Device* device, std::vector<com_ptr<ID3D11Buffer>>& buffers,
        size_t neededBatches, UINT batchBytes) {
    const size_t retainedBatches = std::max<size_t>(2, neededBatches);
    if (buffers.size() > retainedBatches) buffers.resize(retainedBatches);
    D3D11_BUFFER_DESC desc{};
    desc.ByteWidth = batchBytes;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    while (buffers.size() < neededBatches) {
        com_ptr<ID3D11Buffer> buffer;
        check_hresult(device->CreateBuffer(&desc, nullptr, buffer.put()));
        buffers.push_back(std::move(buffer));
    }
}

struct BulletHistoryGpuSlot {
    uint64_t snapshotVersion = 0;
    int itemCount = 0;
    std::vector<com_ptr<ID3D11Buffer>> batchBuffers;
};

class BulletHistoryGpuRing {
public:
    const BulletHistoryGpuSlot& Prepare(ID3D11Device* device, ID3D11DeviceContext* context,
            const BulletFrameSnapshot& snapshot, const std::vector<std::shared_ptr<const BulletFrameSnapshot>>& history,
            bool syncActive, uint64_t& uploads) {
        auto& slot = syncActive ? HistorySlot(snapshot.version, history) : unsyncedSlot_;
        const int itemCount = snapshot.count();
        if (snapshot.version != 0 && slot.snapshotVersion == snapshot.version && slot.itemCount == itemCount) return slot;

        const size_t neededBatches = (itemCount + BulletBatchCap - 1) / BulletBatchCap;
        PrepareBatchBuffers(device, slot.batchBuffers, neededBatches, BulletBatchCap * 32);
        float batch[BulletBatchCap * 8];
        for (size_t b = 0; b < neededBatches; ++b) {
            const int offset = static_cast<int>(b) * BulletBatchCap;
            const int count = std::min(BulletBatchCap, itemCount - offset);
            std::memcpy(batch, snapshot.items.data() + offset * 8, static_cast<size_t>(count) * 32);
            if (count < BulletBatchCap) std::memset(batch + count * 8, 0, static_cast<size_t>(BulletBatchCap - count) * 32);
            context->UpdateSubresource(slot.batchBuffers[b].get(), 0, nullptr, batch, 0, 0);
            ++uploads;
        }
        slot.itemCount = itemCount;
        slot.snapshotVersion = snapshot.version;
        return slot;
    }

private:
    BulletHistoryGpuSlot& HistorySlot(uint64_t version,
            const std::vector<std::shared_ptr<const BulletFrameSnapshot>>& history) {
        for (auto& slot : historySlots_) {
            if (version != 0 && slot.snapshotVersion == version) return slot;
        }
        // A missing version in the bounded history guarantees a slot whose
        // snapshot has left that history or has never been populated.
        for (auto& slot : historySlots_) {
            if (std::none_of(history.begin(), history.end(), [&](const auto& snapshot) {
                    return snapshot->version == slot.snapshotVersion;
                })) return slot;
        }
        throw hresult_error(E_UNEXPECTED, L"No GPU slot for retained bullet snapshot");
    }

    std::array<BulletHistoryGpuSlot, BulletHistoryCap> historySlots_{};
    BulletHistoryGpuSlot unsyncedSlot_;
};

struct RayBucketGpu {
    std::vector<int> batchCounts;
    std::vector<com_ptr<ID3D11Buffer>> batchBuffers;
};

class RayBucketGpuCache {
public:
    void Prepare(ID3D11Device* device, ID3D11DeviceContext* context, const RayFrameState& frame,
            uint64_t version, uint64_t& uploads) {
        if (cachedRayVersion == version) return;
        for (auto& indices : indices_) indices.clear();
        bool allTesla = true;
        for (int i = 0; i < frame.count; ++i) {
            const int style = static_cast<int>(frame.params[i * 32 + 15]);
            const int bucket = RayStyleBucket(style);
            indices_[bucket].push_back(i);
            if (bucket == RayBucketOther && style != 0) allTesla = false;
        }
        otherAllTesla = allTesla && !indices_[RayBucketOther].empty();

        // The fixed cbuffer upload reads the full batch, including the padded tail.
        float batch[RayBatchCap * 32];
        for (size_t i = 0; i < buckets.size(); ++i) {
            auto& bucket = buckets[i];
            const auto& indices = indices_[i];
            bucket.batchCounts.clear();
            const size_t neededBatches = (indices.size() + RayBatchCap - 1) / RayBatchCap;
            PrepareBatchBuffers(device, bucket.batchBuffers, neededBatches, RayBatchCap * 128);
            bucket.batchCounts.reserve(neededBatches);
            for (size_t b = 0; b < neededBatches; ++b) {
                const size_t at = b * RayBatchCap;
                const int count = static_cast<int>(std::min(indices.size() - at, static_cast<size_t>(RayBatchCap)));
                for (int k = 0; k < count; ++k) std::memcpy(batch + k * 32, frame.params + indices[at + k] * 32, 128);
                if (count < RayBatchCap) std::memset(batch + count * 32, 0, static_cast<size_t>(RayBatchCap - count) * 128);
                context->UpdateSubresource(bucket.batchBuffers[b].get(), 0, nullptr, batch, 0, 0);
                ++uploads;
                bucket.batchCounts.push_back(count);
            }
        }
        cachedRayVersion = version;
    }

    std::array<RayBucketGpu, 3> buckets;
    bool otherAllTesla = false;

private:
    uint64_t cachedRayVersion = 0;
    std::array<std::vector<int>, 3> indices_;
};

constexpr int CombatFxCap=512;
constexpr int PointLightCap=16;
constexpr int SceneLightCap=128;
struct SceneLightState { int count=0;float maximumResponse=0;float lights[SceneLightCap*16]{}; };
// One bounded world-space cache. Camera/viewport changes only change sampling.
class SceneLightGpu {
public:
    SceneLightGpu(ID3D11Device* d,ID3D11DeviceContext* c,ID3D11Buffer* items,ID3D11Buffer* lightParams,
        ID3D11VertexShader* vs,ID3D11PixelShader* ps,ID3D11BlendState* blend,ID3D11RasterizerState* raster)
        :device(d),context(c),lightItems(items),lightSettings(lightParams),vertex(vs),pixel(ps),blending(blend),rasterizer(raster) {
        D3D11_BUFFER_DESC bd{};bd.ByteWidth=32;bd.BindFlags=D3D11_BIND_CONSTANT_BUFFER;bd.Usage=D3D11_USAGE_DEFAULT;
        check_hresult(device->CreateBuffer(&bd,nullptr,params.put()));
    }
    uint64_t version=UINT64_MAX;int width=0,height=0,count=0;float response=0;
    bool Prepare(const SceneLightState& state,uint64_t next) {
        if(version==next)return false;version=next;count=state.count;response=state.maximumResponse;
        if(count==0)return false;
        float minX=10000000,minY=10000000,maxX=-10000000,maxY=-10000000;
        for(int n=0;n<count;n++) {
            const float* p=state.lights+n*16;
            if(p[7]==0) {minX=std::min(minX,p[0]-p[2]);maxX=std::max(maxX,p[0]+p[2]);minY=std::min(minY,p[1]-p[2]);maxY=std::max(maxY,p[1]+p[2]);}
            else for(int end=0;end<2;end++)for(int side=-1;side<=1;side+=2) {
                float x=p[0]+p[8]*p[2]*end-p[9]*p[10]*side,y=p[1]+p[9]*p[2]*end+p[8]*p[10]*side;
                minX=std::min(minX,x);maxX=std::max(maxX,x);minY=std::min(minY,y);maxY=std::max(maxY,y);
            }
        }
        minX=std::floor(minX/4)*4-4;minY=std::floor(minY/4)*4-4;maxX=std::ceil(maxX/4)*4+4;maxY=std::ceil(maxY/4)*4+4;
        float worldW=maxX-minX,worldH=maxY-minY;
        double density=std::min(.25,std::min(4096.0/worldW,4096.0/worldH));
        density=std::min(density,std::sqrt(1048576.0/(static_cast<double>(worldW)*worldH)));
        int w=std::max(2,static_cast<int>(worldW*density)),h=std::max(2,static_cast<int>(worldH*density));
        ID3D11ShaderResourceView* none=nullptr;context->PSSetShaderResources(6,1,&none);
        if(!texture || w!=width || h!=height) {
            resource=nullptr;target=nullptr;texture=nullptr;
            D3D11_TEXTURE2D_DESC td{};td.Width=w;td.Height=h;td.MipLevels=1;td.ArraySize=1;td.Format=DXGI_FORMAT_R16G16B16A16_FLOAT;
            td.SampleDesc.Count=1;td.Usage=D3D11_USAGE_DEFAULT;td.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
            check_hresult(device->CreateTexture2D(&td,nullptr,texture.put()));
            check_hresult(device->CreateRenderTargetView(texture.get(),nullptr,target.put()));
            check_hresult(device->CreateShaderResourceView(texture.get(),nullptr,resource.put()));width=w;height=h;
        }
        region[0]=minX;region[1]=minY;region[2]=1/worldW;region[3]=1/worldH;
        float sc[8]{minX,minY,1/worldW,1/worldH,0,1,worldW/w,worldH/h};SetParameters(sc);
        float lp[16]{0,0,static_cast<float>(w),static_cast<float>(h),0,0,1,0,1,response,0,0,1,1,1,0};
        context->UpdateSubresource(lightSettings,0,nullptr,lp,0,0);context->VSSetConstantBuffers(4,1,&lightSettings);
        auto rt=target.get();context->OMSetRenderTargets(1,&rt,nullptr);const float zero[]{0,0,0,0};context->ClearRenderTargetView(rt,zero);
        D3D11_VIEWPORT view{0,0,static_cast<float>(w),static_cast<float>(h),0,1};context->RSSetViewports(1,&view);
        context->RSSetState(rasterizer);context->IASetInputLayout(nullptr);context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        context->VSSetShader(vertex,nullptr,0);context->PSSetShader(pixel,nullptr,0);context->OMSetBlendState(blending,nullptr,0xffffffff);
        context->VSSetConstantBuffers(5,1,&lightItems);
        for(int first=0;first<count;first+=PointLightCap) {
            int amount=std::min(PointLightCap,count-first);float batch[PointLightCap*16]{};
            std::memcpy(batch,state.lights+first*16,static_cast<size_t>(amount)*64);
            context->UpdateSubresource(lightItems,0,nullptr,batch,0,0);context->Draw(amount*6,0);
        }
        context->OMSetBlendState(nullptr,nullptr,0xffffffff);return true;
    }
    bool Bind(bool allowed) {
        bool enabled=allowed && count>0 && response>0 && resource;
        float sc[8]{region[0],region[1],region[2],region[3],enabled?1.f:0.f,0,0,0};SetParameters(sc);
        ID3D11RenderTargetView* noTarget=nullptr;context->OMSetRenderTargets(1,&noTarget,nullptr);
        auto srv=enabled?resource.get():nullptr;context->PSSetShaderResources(6,1,&srv);return enabled;
    }
private:
    void SetParameters(const float* data) {context->UpdateSubresource(params.get(),0,nullptr,data,0,0);auto b=params.get();context->VSSetConstantBuffers(6,1,&b);context->PSSetConstantBuffers(6,1,&b);}
    ID3D11Device* device;ID3D11DeviceContext* context;ID3D11Buffer *lightItems,*lightSettings;
    ID3D11VertexShader* vertex;ID3D11PixelShader* pixel;ID3D11BlendState* blending;ID3D11RasterizerState* rasterizer;
    com_ptr<ID3D11Buffer> params;com_ptr<ID3D11Texture2D> texture;com_ptr<ID3D11RenderTargetView> target;com_ptr<ID3D11ShaderResourceView> resource;
    float region[4]{};
};
struct CombatFxState {
    int count=0,casings=0,impacts=0,blood=0,lightCount=0;float maximumLightResponse=0;
    float cameraX=0,cameraY=0,cameraScale=1;float params[CombatFxCap*16]{},lights[PointLightCap*16]{};
};

struct HudRasterPatch {
    int x,y,width,height;
    uint64_t version;
    std::shared_ptr<std::vector<uint8_t>> pixels;
    bool Covers(const HudRasterPatch& old) const {
        return x<=old.x && y<=old.y && x+width>=old.x+old.width && y+height>=old.y+old.height;
    }
};
#include "FocusFillGpu.h"
struct HudRasterFrame {
    std::shared_ptr<const FocusFillFrame> focus;
    std::shared_ptr<std::vector<uint8_t>> pixels;
    std::shared_ptr<const std::vector<HudRasterPatch>> patches;
    int width=0,height=0,x=0,y=0;
    uint64_t version=0,baseVersion=0;
};
// The public raster ABI addresses damage, resources, bottom, buffs and main.
// Only the paired main-HUD submission can publish its lower strip on plane 5.
constexpr size_t HudRasterLayerCount=5;
constexpr size_t HudLowerPlane=HudRasterLayerCount;
constexpr size_t HudPlaneCount=HudRasterLayerCount+1;
constexpr uint32_t HudPatchMask=(1u<<1)|(1u<<3)|(1u<<4);
struct HudUploadCounts {
    uint64_t full,patch,bytes,creates;
};
// Capture::mutex_ protects this cache. A buffer can be borrowed only when the
// cache is its sole owner: published frames and worker snapshots stay immutable.
// Busy/oversized submissions allocate normally; the cache never waits or drops.
class HudPixelCache {
public:
    static constexpr size_t Limit=32u*1024u*1024u;
    std::shared_ptr<std::vector<uint8_t>> Take(size_t layer,size_t bytes) {
        for(auto& entry:layers_[layer]) {
            if(!entry || entry.use_count()!=1)continue;
            if(entry->size()==bytes)return entry;
            retained_-=entry->size();entry.reset();
        }
        return nullptr;
    }
    void Keep(size_t layer,const std::shared_ptr<std::vector<uint8_t>>& pixels) {
        if(pixels->size()>Limit-retained_)return;
        for(auto& entry:layers_[layer])if(!entry) {
            entry=pixels;retained_+=pixels->size();return;
        }
    }
    void Clear(size_t layer) {
        for(auto& entry:layers_[layer])if(entry) {retained_-=entry->size();entry.reset();}
    }
    size_t Bytes() const {return retained_;}
private:
    std::array<std::array<std::shared_ptr<std::vector<uint8_t>>,3>,HudPlaneCount> layers_{};
    size_t retained_=0;
};
std::optional<WorldUiClipPolicy> WorldUiPolicyForHudLayer(size_t layer) noexcept {
    if (layer == 0) return WorldUiClipPolicy::OutputOverscanZeroContentWhenShifted;
    return std::nullopt;
}

bool UsesContentScissor(WorldUiClipPolicy policy, const PresentGeometryContext& presentGeo) noexcept {
    return policy == WorldUiClipPolicy::AlwaysContent || presentGeo.HasShakeOffset();
}

class HudRasterGpu {
    FocusFillGpu focusGpu_;
public:
    void Draw(ID3D11Device* device,ID3D11DeviceContext* context,
        const std::array<HudRasterFrame,HudPlaneCount>& frames,const PresentGeometryContext& presentGeo,
        ProbeHudRasterStats& stats,std::array<HudUploadCounts,HudPlaneCount>& uploads,FocusCounts& focusStats,
        ID3D11RasterizerState* raster,ID3D11RasterizerState* shakeScissorRaster) {
        stats.visibleLayers=0;
        if(!frames[3].focus)focusGpu_.ClearAtlas();
        // Preserve logical layer counts even when the main HUD uses two textures.
        for(size_t i=0;i<HudRasterLayerCount;++i)if(frames[i].pixels)++stats.visibleLayers;
        if(!stats.visibleLayers)return;
        if(!vertex) {
            check_hresult(device->CreateVertexShader(CompositorShaders::HVS.data,CompositorShaders::HVS.size,nullptr,vertex.put()));
            check_hresult(device->CreatePixelShader(CompositorShaders::HPS.data,CompositorShaders::HPS.size,nullptr,pixel.put()));
            D3D11_BUFFER_DESC buffer{};buffer.ByteWidth=32;buffer.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
            check_hresult(device->CreateBuffer(&buffer,nullptr,parameters.put()));
            D3D11_BLEND_DESC blend{};auto& target=blend.RenderTarget[0];
            target.BlendEnable=TRUE;target.SrcBlend=D3D11_BLEND_ONE;target.DestBlend=D3D11_BLEND_INV_SRC_ALPHA;
            target.BlendOp=D3D11_BLEND_OP_ADD;target.SrcBlendAlpha=D3D11_BLEND_ONE;
            target.DestBlendAlpha=D3D11_BLEND_INV_SRC_ALPHA;target.BlendOpAlpha=D3D11_BLEND_OP_ADD;
            target.RenderTargetWriteMask=D3D11_COLOR_WRITE_ENABLE_ALL;
            check_hresult(device->CreateBlendState(&blend,blending.put()));
        }
        const int outputWidth=presentGeo.outputWidth, outputHeight=presentGeo.outputHeight;
        D3D11_VIEWPORT viewport{0,0,static_cast<float>(outputWidth),static_cast<float>(outputHeight),0,1};
        context->RSSetViewports(1,&viewport);
        context->VSSetShader(vertex.get(),nullptr,0);context->PSSetShader(pixel.get(),nullptr,0);
        auto constant=parameters.get();context->VSSetConstantBuffers(0,1,&constant);
        context->OMSetBlendState(blending.get(),nullptr,0xffffffff);
        // The opaque bottom chassis must stay behind the resource gauges.
        for(size_t i:std::array<size_t,HudPlaneCount>{0,2,1,3,4,HudLowerPlane}) {
            const auto& frame=frames[i];if(!frame.pixels)continue;
            auto& layer=layers[i];
            if(!layer.texture || frame.width>layer.width || frame.height>layer.height) {
                layer.width=std::max(layer.width,(frame.width+63)&~63);
                layer.height=std::max(layer.height,(frame.height+63)&~63);
                D3D11_TEXTURE2D_DESC description{};description.Width=layer.width;description.Height=layer.height;
                description.MipLevels=1;description.ArraySize=1;description.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
                description.SampleDesc.Count=1;description.BindFlags=D3D11_BIND_SHADER_RESOURCE;
                layer.resource=nullptr;layer.texture=nullptr;
                check_hresult(device->CreateTexture2D(&description,nullptr,layer.texture.put()));
                check_hresult(device->CreateShaderResourceView(layer.texture.get(),nullptr,layer.resource.put()));
                layer.version=0;layer.baseVersion=0;
                ++uploads[i].creates;
            }
            if(layer.version!=frame.version) {
                if(layer.baseVersion!=frame.baseVersion) {
                    D3D11_BOX region{0,0,0,static_cast<UINT>(frame.width),static_cast<UINT>(frame.height),1};
                    context->UpdateSubresource(layer.texture.get(),0,&region,frame.pixels->data(),frame.width*4,0);
                    layer.baseVersion=frame.baseVersion;layer.version=frame.baseVersion;
                    const uint64_t bytes=static_cast<uint64_t>(frame.width)*frame.height*4;
                    ++stats.uploads;stats.uploadedBytes+=bytes;
                    ++uploads[i].full;uploads[i].bytes+=bytes;
                }
                if(frame.patches)for(const auto& patch:*frame.patches) {
                    if(patch.version<=layer.version)continue;
                    D3D11_BOX box{static_cast<UINT>(patch.x),static_cast<UINT>(patch.y),0,
                        static_cast<UINT>(patch.x+patch.width),static_cast<UINT>(patch.y+patch.height),1};
                    context->UpdateSubresource(layer.texture.get(),0,&box,patch.pixels->data(),patch.width*4,0);
                    ++stats.uploads;stats.uploadedBytes+=patch.pixels->size();
                    ++uploads[i].patch;uploads[i].bytes+=patch.pixels->size();
                }
                layer.version=frame.version;
            }
            const auto worldPolicy=WorldUiPolicyForHudLayer(i);
            const bool clipToContent=worldPolicy && UsesContentScissor(*worldPolicy,presentGeo);
            if(clipToContent) {
                context->RSSetScissorRects(1,&presentGeo.contentClip);
                context->RSSetState(shakeScissorRaster);
            }
            const int x=frame.x+(worldPolicy?presentGeo.shakeDx:0), y=frame.y+(worldPolicy?presentGeo.shakeDy:0);
            float values[8]{static_cast<float>(x),static_cast<float>(y),
                static_cast<float>(frame.width),static_cast<float>(frame.height),
                static_cast<float>(outputWidth),static_cast<float>(outputHeight),0,0};
            context->UpdateSubresource(parameters.get(),0,nullptr,values,0,0);
            auto resource=layer.resource.get();context->PSSetShaderResources(0,1,&resource);
            context->Draw(6,0);++stats.draws;
            if(clipToContent)context->RSSetState(raster);
            if(i==3 && frame.focus && frame.focus->count) {
                focusGpu_.Draw(device,context,frame.focus,outputWidth,outputHeight,focusStats);
                context->VSSetShader(vertex.get(),nullptr,0);context->PSSetShader(pixel.get(),nullptr,0);
                context->VSSetConstantBuffers(0,1,&constant);
            }
        }
        ID3D11ShaderResourceView* empty=nullptr;context->PSSetShaderResources(0,1,&empty);
        context->OMSetBlendState(nullptr,nullptr,0xffffffff);
    }
private:
    struct Layer { com_ptr<ID3D11Texture2D> texture;com_ptr<ID3D11ShaderResourceView> resource;
        int width=0,height=0;uint64_t version=0,baseVersion=0; };
    std::array<Layer,HudPlaneCount> layers;
    com_ptr<ID3D11VertexShader> vertex;com_ptr<ID3D11PixelShader> pixel;
    com_ptr<ID3D11Buffer> parameters;com_ptr<ID3D11BlendState> blending;
};

constexpr uint32_t HudCostSampleCap=256;

void GpuCostPercentiles(std::array<double,HudCostSampleCap>& values,uint32_t count,
        double& p50,double& p95,double& p99) {
    if(!count)return;
    std::sort(values.begin(),values.begin()+count);
    auto index=[count](double percentile) {return static_cast<size_t>(std::ceil((count-1)*percentile));};
    p50=values[index(.5)];p95=values[index(.95)];p99=values[index(.99)];
}

enum class PresentationWakeReason { FreshSource, HudVersion, Shake, FrozenPresenceOnly, Other };

// Opt-in worker-only GPU intervals. Query polling never flushes or waits for
// GPU completion. A full ring drops a measurement, never a rendering frame.
class HudCostSampler {
public:
    enum class Status { Completed, Disjoint, Error, Dropped };
    struct Sample {
        double worldMs, hudMs, worldPreBlitMs, shakeBlitMs;
        bool usedShakeStage;
    };

    bool Started() const {return initialized_;}
    template<class Report>
    void Poll(ID3D11DeviceContext* context,Report report) {
        for(auto& slot:slots_) {
            if(!slot.pending)continue;
            D3D11_QUERY_DATA_TIMESTAMP_DISJOINT clock{};
            HRESULT status=context->GetData(slot.disjoint.get(),&clock,sizeof(clock),D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if(status==S_FALSE)continue;
            if(FAILED(status)) {slot.pending=false;report(slot.epoch,Status::Error,Sample{});continue;}
            if(clock.Disjoint || clock.Frequency==0) {slot.pending=false;report(slot.epoch,Status::Disjoint,Sample{});continue;}
            std::array<uint64_t,4> stamps{};bool complete=true;
            for(size_t i=0;i<stamps.size();i++) {
                status=context->GetData(slot.stamps[i].get(),&stamps[i],sizeof(uint64_t),D3D11_ASYNC_GETDATA_DONOTFLUSH);
                if(status==S_FALSE) {complete=false;break;}
                if(FAILED(status)) {slot.pending=false;report(slot.epoch,Status::Error,Sample{});complete=false;break;}
            }
            if(!complete)continue;
            slot.pending=false;
            if(!std::is_sorted(stamps.begin(),stamps.end())) {report(slot.epoch,Status::Error,Sample{});continue;}
            double scale=1000./static_cast<double>(clock.Frequency);
            report(slot.epoch,Status::Completed,Sample{static_cast<double>(stamps[2]-stamps[0])*scale,
                static_cast<double>(stamps[3]-stamps[2])*scale,static_cast<double>(stamps[1]-stamps[0])*scale,
                static_cast<double>(stamps[2]-stamps[1])*scale,slot.usedShakeStage});
        }
    }
    template<class Report>
    bool Begin(ID3D11Device* device,ID3D11DeviceContext* context,uint64_t epoch,Report report) {
        if(failed_) {report(epoch,Status::Error,Sample{});return false;}
        if(!initialized_) {
            for(auto& slot:slots_) {
                D3D11_QUERY_DESC description{D3D11_QUERY_TIMESTAMP_DISJOINT,0};
                if(FAILED(device->CreateQuery(&description,slot.disjoint.put()))) {failed_=true;report(epoch,Status::Error,Sample{});return false;}
                description.Query=D3D11_QUERY_TIMESTAMP;
                for(auto& stamp:slot.stamps)
                    if(FAILED(device->CreateQuery(&description,stamp.put()))) {failed_=true;report(epoch,Status::Error,Sample{});return false;}
            }
            initialized_=true;
        }
        for(size_t i=0;i<slots_.size();i++) {
            size_t index=(next_+i)%slots_.size();auto& slot=slots_[index];
            if(slot.pending)continue;
            current_=index;next_=(index+1)%slots_.size();slot.epoch=epoch;
            context->Begin(slot.disjoint.get());context->End(slot.stamps[0].get());return true;
        }
        report(epoch,Status::Dropped,Sample{});return false;
    }
    void BeforeShakeBlit(ID3D11DeviceContext* context) {context->End(slots_[current_].stamps[1].get());}
    void WorldComplete(ID3D11DeviceContext* context,bool usedShakeStage) {
        auto& slot=slots_[current_];
        context->End(slot.stamps[2].get());
        slot.usedShakeStage=usedShakeStage;
    }
    void Finish(ID3D11DeviceContext* context) {
        auto& slot=slots_[current_];context->End(slot.stamps[3].get());context->End(slot.disjoint.get());slot.pending=true;
    }
private:
    struct Slot {
        winrt::com_ptr<ID3D11Query> disjoint;
        std::array<winrt::com_ptr<ID3D11Query>,4> stamps;
        uint64_t epoch=0;bool pending=false;
        bool usedShakeStage=false;
    };
    std::array<Slot,8> slots_;
    size_t current_=0,next_=0;
    bool initialized_=false,failed_=false;
};

class Capture {
public:
    enum class Route { Normal, DirectVisual, GpuWorld, GpuRoot };
    Capture(HWND source, DWORD pid, HWND output, uint32_t vendor, int fps = 0, bool borderless = false,
            IUnknown* target = nullptr, Route route = Route::Normal, HANDLE hudSurface = nullptr,
            const wchar_t* gpuId = nullptr)
        : source_(source), output_(output), pid_(pid), vendor_(vendor), route_(route), fps_(fps), borderless_(borderless) {
        stats_.size = sizeof(ProbeStats);
        bulletSyncStats_.submittedOrdinaryEpoch=bulletSyncStats_.submittedOrdinaryFrame
            =bulletSyncStats_.submittedChainEpoch=bulletSyncStats_.submittedChainFrame=-1;
        bulletSyncStats_.presentedOrdinaryEpoch=bulletSyncStats_.presentedOrdinaryFrame
            =bulletSyncStats_.presentedChainEpoch=bulletSyncStats_.presentedChainFrame=-1;
        if (target) check_hresult(target->QueryInterface(__uuidof(IDCompositionVisual), externalVisual_.put_void()));
        if(route==Route::GpuRoot) {
            DWORD uiPid=0;
            if(source || !pid || !output || !GetWindowThreadProcessId(output,&uiPid) ||
               uiPid!=GetCurrentProcessId()) throw hresult_invalid_argument();
            producer_.attach(OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid));
            if(!producer_ || GetProcessId(producer_.get())!=pid || !ValidSource())
                throw hresult_error(E_ACCESSDENIED,L"Cannot pin GPU producer process");
        }
        if(route==Route::GpuWorld || route==Route::GpuRoot) {
            if(!target || !cf7gpu::ValidId(gpuId))throw hresult_invalid_argument();
            devTextureName_=gpuId;
            sourceCounters_.mode=6;
            sourceCounters_.reason=DevVisualSource::Waiting;
        }
        if(route==Route::GpuRoot) {
            const auto mode=cf7gpu::Pacing();
            if(mode!=cf7gpu::PacingMode::Off)
                gpuPacing_=std::make_unique<cf7gpu::RootPacing>(mode==cf7gpu::PacingMode::Arrival);
        }
        if (hudSurface) {
            if (route!=Route::DirectVisual || target) throw hresult_invalid_argument();
            check_bool(DuplicateHandle(GetCurrentProcess(), hudSurface, GetCurrentProcess(),
                devHudSurface_.put(), 0, FALSE, DUPLICATE_SAME_ACCESS));
        }
        worker_ = std::thread([this] { Run(); });
    }
    ~Capture() { stop_ = true; Signal(); if (worker_.joinable()) worker_.join(); }
    bool SetDevTextureId(const wchar_t* id) {
        if(route_!=Route::DirectVisual || !DevVisualSource::ValidId(id)) return false;
        std::lock_guard guard(mutex_);
        if(!devTextureName_.empty() || pacingOwner_) return false; // one producer identity per session
        devTextureName_=std::wstring(L"Local\\CF7Tex_")+id;
        Signal();
        return true;
    }
    bool RootAttached() const {
        return route_==Route::GpuRoot && rootAttached_.load() && ValidSource();
    }
    // Also called for same-size scene changes: no old show receipt can authorize
    // input until the retained texture has been replaced under the new fence.
    void InvalidateRootLocked() {
        // Root transitions bypass CommitGeometryTransaction. Disarm the gap
        // clock here, even on same-extent DRS changes or rapid pause/resume.
        if(!geometry_.held)InvalidateGapAnchorLocked(QpcMs());
        rootPresentedPts_=0;
        ++rootRevision_;
        rootFence_=QpcMs();
        geometry_.held=true;
        captureStatus_.acceptedMapping=0;
        captureStatus_.presentedMapping=0;
        captureStatus_.frameQpcMs=captureStatus_.presentedFrameQpcMs=0;
        devShownAt_=0;devShownW_=devShownH_=0;
        ++historyEpoch_;++nightVisionEpoch_;
        if(stats_.state==1) {
            stats_.state=0;
            wcsncpy_s(stats_.message,L"GPU root awaiting a fresh world",_TRUNCATE);
        }
    }
    bool GetRootPresentedPts(uint64_t& mapping,uint64_t& pts) {
        RECT client{};
        if(!RootAttached() || IsIconic(output_) || !GetClientRect(output_,&client))return false;
        std::lock_guard guard(mutex_);
        const auto& status=captureStatus_;
        if(stop_ || !active_ || stats_.state!=1 || geometry_.held || !rootPresentedPts_ ||
           status.presentedGeneration!=status.generation || status.presentedExtentRevision!=status.extentRevision ||
           status.presentedMapping!=rootRevision_ || status.presentedMapping!=status.acceptedMapping ||
           status.outputWidth!=client.right || status.outputHeight!=client.bottom)return false;
        mapping=status.presentedMapping;
        pts=rootPresentedPts_;
        return true;
    }
    bool SetDevHeight(int height) {
        if(route_==Route::Normal || height<0 || height>4096)return false;
        std::lock_guard guard(mutex_);
        if(route_==Route::GpuRoot) {
            if(!height || stats_.state>=2)return false;
            InvalidateRootLocked();
        }
        if(devHeight_!=height || route_==Route::GpuRoot) {
            devHeight_=height;
            devShownAt_=0;devShownW_=devShownH_=0;
            Signal();
        }
        return true;
    }
    bool GetDevShown(int& width,int& height,double& stamp) {
        if(route_==Route::Normal)return false;
        std::lock_guard guard(mutex_);
        width=devShownW_;height=devShownH_;stamp=devShownAt_;
        return true;
    }
    void SourceCounters(ProbeSourceCounters& result) {
        std::lock_guard guard(mutex_);result=sourceCounters_;
    }
    int ReadGpuPacing(uint64_t after,GpuPacingRow* rows,int capacity) {
        std::lock_guard guard(mutex_);
        return gpuPacing_?gpuPacing_->Read(after,rows,capacity):-1;
    }
    bool EnablePacing(bool arrival) {
        std::lock_guard guard(mutex_);
        if(fps_!=30 || pacingOwner_ || !devTextureName_.empty())return false;
        pacingOwner_=std::make_unique<DevFramePacing>(arrival);
        pacing_.store(pacingOwner_.get());
        return true;
    }
    int ReadPacing(uint64_t after,DevPacingSample* rows,int capacity) {
        std::lock_guard guard(mutex_);
        return pacingOwner_?pacingOwner_->Read(after,rows,capacity):-1;
    }
    void Mode(int mode) { if(mode_!=std::clamp(mode,0,2))++historyEpoch_; mode_ = std::clamp(mode, 0, 2); Signal(); }
    void Active(bool active) {
        {
            std::lock_guard guard(mutex_);
            if(active_!=active) {
                ++historyEpoch_;++nightVisionEpoch_;
                InvalidateGapAnchorLocked(QpcMs());
                if(!active) {
                    shakeEngine_.Clear();
                    shakeResetRequested_=true;
                }
                if(route_==Route::GpuRoot)InvalidateRootLocked();
                active_=active;
            }
        }
        Signal();
    }
    bool SetWorldShakeProfiles(const float* profiles,int32_t count,float maxTotalOffsetStagePx) {
        if(!WorldShakeEngine::ValidProfileTable(profiles,count,maxTotalOffsetStagePx))return false;
        bool needsTail;
        {
            std::lock_guard guard(mutex_);
            if(!shakeEngine_.SetProfiles(profiles,count,maxTotalOffsetStagePx))return false;
            needsTail=shakeEngine_.TailPending();
        }
        if(needsTail)Signal();
        return true;
    }
    bool SetWorldShakeGrant(int32_t grant,bool clearState) {
        if(grant<0 || grant>WorldShakeEngine::kMaxGrant)return false;
        bool needsTail;
        {
            std::lock_guard guard(mutex_);
            shakeEngine_.SetGrant(grant,clearState);
            needsTail=(clearState || grant==0) && shakeEngine_.TailPending();
        }
        if(needsTail)Signal();
        return true;
    }
    bool SubmitWorldShake(int32_t grant,const float* impulses,int32_t count,float cameraX,float cameraY,float cameraScale) {
        bool admitted;
        {
            std::lock_guard guard(mutex_);
            if(!WorldShakeEngine::ValidSubmission(impulses,count,cameraX,cameraY,cameraScale,shakeEngine_.ProfileCount()))return false;
            const bool currentGrant=grant>0 && grant==shakeEngine_.CurrentGrant();
            if(currentGrant && (!active_ || !shakeHealthy_))return true;
            admitted=shakeEngine_.Submit(grant,impulses,count,cameraX,cameraY,cameraScale,currentGrant?QpcMs()/1000.0:0.0);
        }
        if(admitted)Signal();
        return true;
    }
    void WorldShakeStats(ProbeWorldShakeStats& result) {
        std::lock_guard guard(mutex_);
        const auto& counts=shakeEngine_.Counts();
        result={sizeof(ProbeWorldShakeStats),shakeHealthy_?1u:0u,shakeEngine_.ActiveCount(),
            static_cast<uint32_t>(shakeEngine_.CurrentGrant()),shakeEngine_.LastX(),shakeEngine_.LastY(),
            shakeEngine_.TailPending()?1u:0u,0,counts.accepted,counts.rejectedGrant,counts.droppedCapacity,
            counts.clears,counts.activePasses,counts.tailPasses,shakeRtBytes_};
    }
    bool Postprocess(int cas,float sharp,int feedback,int stage=0,bool fixedStrength=false) {
        if((cas!=0 && cas!=1) || (feedback!=0 && feedback!=1)
                || (stage!=0 && stage!=1) || !std::isfinite(sharp) || sharp<0 || sharp>1)return false;
        {std::lock_guard guard(mutex_);
            if(casEnabled_!=(cas!=0) || casSharpness_!=sharp || feedbackEnabled_!=(feedback!=0) || casStage_!=stage || casFixed_!=fixedStrength) {
                casFixed_=fixedStrength;
                casEnabled_=cas!=0;casSharpness_=sharp;feedbackEnabled_=feedback!=0;casStage_=stage;
                ++postprocessVersion_;++historyEpoch_;
            }
        }
        Signal();return true;
    }
    void ResetFeedback() {++historyEpoch_;Signal();}
    void PostprocessStats(ProbePostprocessStats& result) {std::lock_guard guard(mutex_);result=postprocessStats_;}
    void CasStageStats(ProbeCasStageStats& result) {std::lock_guard guard(mutex_);result=casStageStats_;}
    bool Matrix(const float* values) {
        if (!values) return false;
        for (int i=0;i<16;i++) if (!std::isfinite(values[i]) || std::abs(values[i])>32) return false;
        if (values[15]<0.25f || values[15]>4.f) return false;
        { std::lock_guard guard(mutex_); std::memcpy(&customSettings_,values,sizeof(Settings)); ++settingsVersion_; custom_=true; ++historyEpoch_; }
        Signal(); return true;
    }
    // lut-set-v1：整块 32^3 RGBA8 拷贝入库（调用方拥有输入缓冲）；上传即启用 LUT 分支，
    // 工作线程按 lutVersion_ 惰性建/更 Texture3D。ClearLut 关断 LUT 分支（矩阵路径回退），缓冲保留。
    bool SetLut(const uint8_t* rgba) {
        if (!rgba) return false;
        { std::lock_guard guard(mutex_); std::memcpy(lutData_, rgba, LutBytes); ++lutVersion_; lutEnabled_ = true; ++historyEpoch_; }
        Signal(); return true;
    }
    void ClearLut() {
        { std::lock_guard guard(mutex_); lutEnabled_ = false; ++lutVersion_; ++historyEpoch_; }
        Signal();
    }
    bool NightVision(const float* p,int count,int64_t scene,const float* grade,int useLut,const uint8_t* upload,int byteCount) {
        if(!NightVisionStage::Valid(p,count) || scene<0 || (p[0]==1 && scene==0) || !grade
            || (useLut!=0 && useLut!=1) || (upload?byteCount!=static_cast<int>(LutBytes):byteCount!=0) || (upload && !useLut))return false;
        for(int i=0;i<16;i++)if(!std::isfinite(grade[i]) || std::abs(grade[i])>32)return false;
        if(grade[15]<.25f || grade[15]>4)return false;
        {std::lock_guard guard(mutex_);
            if(scene<nightVisionScene_ || (useLut && !upload && !lutEnabled_))return false;
            // Grade, LUT and camera phase commit atomically; a worker must not
            // see a night LUT on the ordinary pre-lighting path during an equip.
            if(upload) {std::memcpy(lutData_,upload,LutBytes);++lutVersion_;++historyEpoch_;}
            if(lutEnabled_!=(useLut!=0)) {lutEnabled_=useLut!=0;++lutVersion_;++historyEpoch_;}
            if(!custom_ || std::memcmp(&customSettings_,grade,sizeof(Settings))!=0) {
                std::memcpy(&customSettings_,grade,sizeof(Settings));custom_=true;++settingsVersion_;++historyEpoch_;
            }
            if(scene!=nightVisionScene_ || std::memcmp(nightVisionSettings_,p,64)!=0) {
                std::memcpy(nightVisionSettings_,p,64);nightVisionScene_=scene;
                ++nightVisionVersion_;++historyEpoch_;
            }
        }
        Signal();return true;
    }
    void RequestProof() { proofRequested_ = true; }
    // Dev-only LUT lab grab. Blocks the caller until the capture worker services the
    // request (or a bounded timeout); the GPU copy stays on the worker thread.
    int GrabLatestFrame(uint8_t* buffer, uint32_t bufferSize, uint32_t* outWidth, uint32_t* outHeight, bool composite=false) {
        if (!outWidth || !outHeight) return 0;
        if (!buffer && bufferSize != 0) return 0;
        *outWidth = 0; *outHeight = 0;
        std::unique_lock lock(grabMutex_);
        if (grabPending_) return -3;
        grabBuffer_ = buffer; grabBufferSize_ = bufferSize;
        grabWidth_ = grabHeight_ = 0; grabResult_ = 0;
        grabComposite_=composite;grabPending_ = true; grabRequested_ = true;
        Signal();
        grabDone_.wait_for(lock, std::chrono::seconds(2), [this] { return !grabPending_; });
        if (grabPending_) {
            // Worker gone or wedged: invalidate so a late service writes nothing.
            grabPending_ = false; grabBuffer_ = nullptr; grabBufferSize_ = 0;
            return -4;
        }
        *outWidth = grabWidth_; *outHeight = grabHeight_;
        return grabResult_;
    }
    void RequestContentProof() { contentRequested_=true; proofRequested_=true; }
    void ContentStats(ProbeContentStats& result) { std::lock_guard guard(mutex_); result=contentStats_; }
    void WorkStats(ProbeWorkStats& result) { std::lock_guard guard(mutex_); result=workStats_; }
    void HudCostSampling(bool enabled) {
        {
            std::lock_guard guard(mutex_);
            if(enabled) {
                ++hudCostEpoch_;hudCostStats_=ProbeHudCostStats{sizeof(ProbeHudCostStats)};
                hudCostNext_=0;
                presentationDiagStats_=ProbePresentationDiagStats{sizeof(ProbePresentationDiagStats)};
            }
            hudCostSampling_=enabled;hudCostStats_.enabled=enabled?1u:0u;
            presentationDiagStats_.enabled=hudCostStats_.enabled;
        }
        Signal();
    }
    void HudCostStats(ProbeHudCostStats& result) {
        std::array<double,HudCostSampleCap> world{},hud{};
        {
            std::lock_guard guard(mutex_);result=hudCostStats_;result.cachedBytes=hudPixelCache_.Bytes();
            for(size_t i=0;i<result.retained;i++) {world[i]=hudCostValues_[i][0];hud[i]=hudCostValues_[i][1];}
        }
        GpuCostPercentiles(world,result.retained,result.worldP50Ms,result.worldP95Ms,result.worldP99Ms);
        GpuCostPercentiles(hud,result.retained,result.hudP50Ms,result.hudP95Ms,result.hudP99Ms);
        Signal(); // Wake an idle worker to retire available queries without a GPU flush.
    }
    void PresentationDiagStats(ProbePresentationDiagStats& result) {
        std::array<double,HudCostSampleCap> worldPreBlit{},shakeBlitActive{};
        {
            std::lock_guard guard(mutex_);result=presentationDiagStats_;
            std::copy_n(worldPreBlitSamples_.begin(),result.retainedWorldPreBlit,worldPreBlit.begin());
            std::copy_n(shakeBlitActiveSamples_.begin(),result.retainedShakeBlitActive,shakeBlitActive.begin());
        }
        GpuCostPercentiles(worldPreBlit,result.retainedWorldPreBlit,
            result.worldPreBlitP50Ms,result.worldPreBlitP95Ms,result.worldPreBlitP99Ms);
        GpuCostPercentiles(shakeBlitActive,result.retainedShakeBlitActive,
            result.shakeBlitActiveP50Ms,result.shakeBlitActiveP95Ms,result.shakeBlitActiveP99Ms);
        Signal();
    }
    void RecordHudGpuCost(uint64_t epoch,HudCostSampler::Status status,const HudCostSampler::Sample& sample) {
        std::lock_guard guard(mutex_);
        if(epoch!=hudCostEpoch_)return;
        if(status==HudCostSampler::Status::Disjoint) {++hudCostStats_.disjoint;return;}
        if(status==HudCostSampler::Status::Error) {++hudCostStats_.errors;return;}
        if(status==HudCostSampler::Status::Dropped) {++hudCostStats_.dropped;return;}
        ++hudCostStats_.completed;hudCostStats_.worldMsTotal+=sample.worldMs;hudCostStats_.hudMsTotal+=sample.hudMs;
        hudCostValues_[hudCostNext_]={sample.worldMs,sample.hudMs};hudCostNext_=(hudCostNext_+1)%hudCostValues_.size();
        hudCostStats_.retained=std::min(HudCostSampleCap,hudCostStats_.retained+1);

        auto& diag=presentationDiagStats_;
        // The cumulative counts are the ring cursors, reset with the epoch.
        worldPreBlitSamples_[diag.completed%HudCostSampleCap]=sample.worldPreBlitMs;
        ++diag.completed;
        diag.worldPreBlitMsTotal+=sample.worldPreBlitMs;
        diag.retainedWorldPreBlit=std::min(HudCostSampleCap,diag.retainedWorldPreBlit+1);
        if(sample.usedShakeStage) {
            shakeBlitActiveSamples_[diag.activeBlitSamples%HudCostSampleCap]=sample.shakeBlitMs;
            ++diag.activeBlitSamples;
            diag.shakeBlitActiveMsTotal+=sample.shakeBlitMs;
            diag.retainedShakeBlitActive=std::min(HudCostSampleCap,diag.retainedShakeBlitActive+1);
        } else {
            ++diag.zeroBypassSamples;
            diag.shakeBlitBypassMsTotal+=sample.shakeBlitMs;
        }
    }
    struct HudCopy {
        HudRasterFrame frame;
        bool measure=false,reused=false;
        uint64_t epoch=0;
        double allocated=0,copied=0;
    };
    static bool ValidHudRaster(int width,int height,int stride,int x,int y) {
        return width>=1 && height>=1 && width<=4096 && height<=4096 && stride>=width*4
            && stride<=16384 && stride%4==0 && x>=0 && y>=0 && x<=16384 && y<=16384;
    }
    void PrepareHudCopy(HudCopy& copy,size_t plane,const uint8_t* pixels,int width,int height,int stride,int x,int y) {
        auto& frame=copy.frame;
        frame.width=width;frame.height=height;frame.x=x;frame.y=y;
        copy.measure=hudCostSampling_.load();copy.epoch=copy.measure?hudCostEpoch_.load():0;
        const double start=copy.measure?QpcMs():0;
        const size_t bytes=static_cast<size_t>(width)*height*4;
        {std::lock_guard guard(mutex_);frame.pixels=hudPixelCache_.Take(plane,bytes);}
        copy.reused=static_cast<bool>(frame.pixels);
        if(!frame.pixels) {
            frame.pixels=std::make_shared<std::vector<uint8_t>>(bytes);
            std::lock_guard guard(mutex_);hudPixelCache_.Keep(plane,frame.pixels);
        }
        const double copyStart=copy.measure?QpcMs():0;
        for(int row=0;row<height;++row)std::memcpy(frame.pixels->data()+static_cast<size_t>(row)*width*4,
            pixels+static_cast<size_t>(row)*stride,static_cast<size_t>(width)*4);
        if(copy.measure) {copy.allocated=copyStart-start;copy.copied=QpcMs()-copyStart;}
    }
    void PublishHudCopyLocked(size_t plane,HudCopy& copy) {
        auto& frame=copy.frame;
        frame.baseVersion=frame.version=hudVersion_;
        hudFrames_[plane]=frame;
        auto& totals=hudLayerStats_[plane];
        if(!frame.pixels) {++totals.clears;hudPixelCache_.Clear(plane);return;}
        const uint64_t bytes=static_cast<uint64_t>(frame.width)*frame.height*4;
        ++totals.fullAccepted;totals.copiedBytes+=bytes;
        hudStats_.copiedBytes+=bytes;
        if(copy.measure && copy.epoch==hudCostEpoch_) {
            ++hudCostStats_.copySamples;hudCostStats_.copyBytes+=bytes;
            hudCostStats_.allocationCpuMs+=copy.allocated;hudCostStats_.copyCpuMs+=copy.copied;
            if(copy.reused)++hudCostStats_.poolReuses;else ++hudCostStats_.poolAllocations;
        }
    }
    bool HudRaster(int layer,const void* pixels,int width,int height,int stride,int x,int y) {
        if(layer<0 || layer>=static_cast<int>(HudRasterLayerCount) || stop_)return false;
        HudCopy copy;
        if(pixels) {
            if(!ValidHudRaster(width,height,stride,x,y))return false;
            PrepareHudCopy(copy,layer,static_cast<const uint8_t*>(pixels),width,height,stride,x,y);
        } else if(width || height || stride || x || y)return false;
        {
            std::lock_guard guard(mutex_);
            if(layer==3) {
                if(pixels)copy.frame.focus=pendingFocus_;
                else {pendingFocus_.reset();focusAtlas_.reset();}
            }
            ++hudVersion_;++hudStats_.accepted;
            PublishHudCopyLocked(layer,copy);
            if(layer==4 && hudFrames_[HudLowerPlane].pixels) {
                HudCopy clear;
                PublishHudCopyLocked(HudLowerPlane,clear);
            }
        }
        Signal();return true;
    }
    bool HudRasterBands(const void* pixels,int width,int height,int stride,int x,int y,const int* bands,int mask) {
        if(stop_ || !pixels || !bands || mask<1 || mask>3 || !ValidHudRaster(width,height,stride,x,y))return false;
        for(int i=0;i<2;++i) {
            const int* r=bands+4*i;
            if(r[0]<0 || r[1]<0 || r[2]<=0 || r[3]<=0 || r[2]>width-r[0] || r[3]>height-r[1]
                || x+r[0]>16384 || y+r[1]>16384)return false;
        }
        if(bands[1]+bands[3]>bands[5])return false;
        // Both immutable copies must be ready before either becomes visible.
        // A single-strip update cannot start a split or retain a moved strip.
        const int kept=mask==1?1:0;
        uint64_t retainedVersion=0;
        if(mask!=3) {
            std::lock_guard guard(mutex_);
            const auto& previous=hudFrames_[4+kept];
            const int* r=bands+4*kept;
            if(!hudFrames_[HudLowerPlane].pixels || !previous.pixels || previous.x!=x+r[0]
                || previous.y!=y+r[1] || previous.width!=r[2] || previous.height!=r[3])return false;
            retainedVersion=previous.version;
        }
        HudCopy copies[2];
        for(int i=0;i<2;++i)if(mask&(1<<i)) {
            const int* r=bands+4*i;
            const auto* src=static_cast<const uint8_t*>(pixels)+size_t(r[1])*stride+size_t(r[0])*4;
            PrepareHudCopy(copies[i],4+i,src,r[2],r[3],stride,x+r[0],y+r[1]);
        }
        {
            std::lock_guard guard(mutex_);
            if(mask!=3 && hudFrames_[4+kept].version!=retainedVersion) {
                // A clear/rebind raced the copy. The caller will rebase from the full image.
                hudLayerStats_[5-kept].copiedBytes+=copies[1-kept].frame.pixels->size();
                return false;
            }
            ++hudVersion_;++hudStats_.accepted;
            for(int i=0;i<2;++i)if(mask&(1<<i))PublishHudCopyLocked(4+i,copies[i]);
        }
        Signal();return true;
    }
    int HudRasterRects(int layer,const void* pixels,int width,int height,int stride,int x,int y,const int* rectangles,int count) {
        if(layer<0 || layer>=static_cast<int>(HudRasterLayerCount) || !(HudPatchMask&(1u<<layer))
            || stop_ || !pixels || !rectangles || count<1 || count>16 || !ValidHudRaster(width,height,stride,x,y))return 0;
        const bool measure=hudCostSampling_.load();
        const auto epoch=measure?hudCostEpoch_.load():0;
        size_t bytes=0;
        std::vector<HudRasterPatch> changes;
        changes.reserve(count);
        for(int i=0;i<count;++i) {
            const int* r=rectangles+i*4;
            if(r[0]<0 || r[1]<0 || r[2]<=0 || r[3]<=0 || r[2]>width-r[0] || r[3]>height-r[1])return 0;
            bytes+=static_cast<size_t>(r[2])*r[3]*4;
            changes.push_back({r[0],r[1],r[2],r[3],0,{}});
        }
        const size_t fullBytes=static_cast<size_t>(width)*height*4;
        if(bytes>=fullBytes || layer==4) {
            std::lock_guard guard(mutex_);
            if(bytes>=fullBytes || hudFrames_[HudLowerPlane].pixels) {
                ++hudLayerStats_[layer].patchFallbacks;return 2;
            }
        }
        double allocateStart=measure?QpcMs():0;
        for(auto& change:changes)
            change.pixels=std::make_shared<std::vector<uint8_t>>(static_cast<size_t>(change.width)*change.height*4);
        double copyStart=measure?QpcMs():0;
        for(auto& change:changes) {
            const auto* source=static_cast<const uint8_t*>(pixels)+size_t(change.y)*stride+size_t(change.x)*4;
            size_t rowBytes=size_t(change.width)*4;
            for(int row=0;row<change.height;++row)
                std::memcpy(change.pixels->data()+size_t(row)*rowBytes,source+size_t(row)*stride,rowBytes);
        }
        double copied=measure?QpcMs()-copyStart:0;
        {
            std::lock_guard guard(mutex_);
            auto& frame=hudFrames_[layer];
            auto& stats=hudLayerStats_[layer];stats.copiedBytes+=bytes;
            if(!frame.pixels || frame.width!=width || frame.height!=height || frame.x!=x || frame.y!=y
                || (layer==4 && hudFrames_[HudLowerPlane].pixels)) {
                ++stats.patchFallbacks;return 2;
            }
            // The GPU can skip any number of producer versions. Keep a complete immutable
            // baseline and the latest still-visible edits in order, including transparent pixels.
            auto patches=std::make_shared<std::vector<HudRasterPatch>>();
            if(frame.patches)*patches=*frame.patches;
            uint64_t version=hudVersion_+1;
            for(auto& change:changes) {
                patches->erase(std::remove_if(patches->begin(),patches->end(),
                    [&](const HudRasterPatch& old) {return change.Covers(old);}),patches->end());
                change.version=version;patches->push_back(std::move(change));
            }
            size_t retained=0;
            for(const auto& patch:*patches)retained+=patch.pixels->size();
            // Rebase from the caller's complete current image if fragmented damage builds up.
            if(patches->size()>64 || retained>fullBytes) {++stats.patchFallbacks;return 2;}
            ++stats.patchAccepted;
            frame.patches=std::move(patches);frame.version=++hudVersion_;
            if (layer==3) frame.focus=pendingFocus_;
            ++hudStats_.accepted;hudStats_.copiedBytes+=bytes;
            if(measure && epoch==hudCostEpoch_) {
                ++hudCostStats_.copySamples;hudCostStats_.copyBytes+=bytes;
                hudCostStats_.allocationCpuMs+=copyStart-allocateStart;hudCostStats_.copyCpuMs+=copied;
                hudCostStats_.poolAllocations+=count;
            }
        }
        Signal();return 1;
    }
    bool StageFocus(const uint8_t* atlas,int w,int h,const int* items,int count) {
        if(stop_ || count<0 || count>4 || (count && !items))return false;
        std::lock_guard guard(mutex_);
        if(!atlas && !w && !h && !count) {pendingFocus_.reset();focusAtlas_.reset();return true;}
        std::shared_ptr<const FocusFillAtlas> material=focusAtlas_;
        if(atlas) {
            if(w<1 || h<1 || w>4096 || h>128)return false;
            auto a=std::make_shared<FocusFillAtlas>();a->width=w;a->height=h;
            a->pixels.assign(atlas,atlas+size_t(w)*h*4);material=a;
        }
        if(count && !material)return false;
        FocusFillFrame frame{};frame.count=count;frame.atlas=material;
        for(int i=0;i<count;++i) {
            const auto r=items+i*8;
            if(r[2]<1 || r[3]<1 || r[4]<0 || r[5]<0 || r[2]>material->width-r[4] || r[3]>material->height-r[5])return false;
        }
        if(count)std::memcpy(frame.items.data(),items,size_t(count)*8*sizeof(int));
        if(pendingFocus_ && pendingFocus_->atlas==material && pendingFocus_->count==count && pendingFocus_->items==frame.items)return true;
        focusAtlas_=material;pendingFocus_=std::make_shared<FocusFillFrame>(std::move(frame));++focusCounts_[0];return true;
    }
    void ReadFocus(uint64_t* values) {for(size_t i=0;i<focusCounts_.size();++i)values[i]=focusCounts_[i].load();}
    void DirectFxStats(ProbeDirectFxStats& result) {std::lock_guard guard(mutex_);result=directFxStats_;}
    void HudRasterStats(ProbeHudRasterStats& result) {std::lock_guard guard(mutex_);result=hudStats_;}
    void HudLayerStats(int plane,ProbeHudLayerStats& result) {
        std::lock_guard guard(mutex_);result=hudLayerStats_[plane];
        result.size=sizeof(ProbeHudLayerStats);result.layer=static_cast<uint32_t>(plane);
    }
    void TimingStats(ProbeTimingStats& result) {
        std::array<TimingSample,256> samples;
        size_t count;
        {
            std::lock_guard guard(mutex_);
            samples=timingSamples_;count=timingCount_;
            result={sizeof(ProbeTimingStats)};
            result.count=static_cast<uint32_t>(count);result.presented=stats_.presented;
            result.lastPresentQpcMs=count ? samples[(timingNext_+255)%256].at : 0;
        }
        std::array<double,256> values;
        auto percentile=[&](double TimingSample::* field,double rank) {
            size_t size=0;
            for(size_t i=0;i<count;i++)if(samples[i].*field>=0)values[size++]=samples[i].*field;
            if(size==0)return 0.;
            std::sort(values.begin(),values.begin()+size);
            return values[static_cast<size_t>(std::ceil(rank*static_cast<double>(size)))-1];
        };
        for(size_t i=0;i<count;i++) {
            result.intervalCount+=samples[i].interval>=0?1:0;
            result.freshCount+=samples[i].age>=0?1:0;
        }
        result.intervalP50Ms=percentile(&TimingSample::interval,.5);
        result.intervalP95Ms=percentile(&TimingSample::interval,.95);
        result.intervalP99Ms=percentile(&TimingSample::interval,.99);
        result.intervalMaxMs=percentile(&TimingSample::interval,1.);
        result.submitP95Ms=percentile(&TimingSample::submit,.95);
        result.presentP95Ms=percentile(&TimingSample::present,.95);
        result.freshAgeP95Ms=percentile(&TimingSample::age,.95);
    }
    void WorldGapStats(ProbeWorldGapStats& result) {
        std::lock_guard guard(mutex_);
        const double live = (active_.load() && !geometry_.held && activeFreshAnchorQpcMs_ > 0.0)
            ? std::max(0.0, QpcMs() - activeFreshAnchorQpcMs_) : 0.0;
        worldGapStats_.sessionLongestGapMs = std::max(worldGapStats_.sessionLongestGapMs, live);
        result = worldGapStats_;
        result.size = sizeof(ProbeWorldGapStats);
        result.route = route_ == Route::DirectVisual ? 1u : (route_ == Route::Normal ? 0u : 2u);
        result.currentNoNewWorldMs = live;
        result.windowLongestGapMs = std::max(windowLongestGapMs_, live);
        windowLongestGapMs_ = 0.0;
    }
    void SceneLightStats(ProbeSceneLightStats& result) { std::lock_guard guard(mutex_); result=sceneLightStats_; }
    bool SceneLights(const float* lights,int count,float response) {
        if(count<0 || count>SceneLightCap || (count>0 && !lights) || !std::isfinite(response) || response<0 || response>.8f)return false;
        for(int n=0;n<count;n++) {
            const float* p=lights+n*16;
            for(int i=0;i<16;i++)if(!std::isfinite(p[i]))return false;
            if(std::abs(p[0])>1000000 || std::abs(p[1])>1000000 || p[2]<1 || p[2]>1024 || p[3]<0 || p[3]>2
                || p[4]<0 || p[4]>1 || p[5]<0 || p[5]>1 || p[6]<0 || p[6]>1
                || (p[7]!=0 && p[7]!=1 && p[7]!=2) || p[11]!=0 || p[12]!=0 || p[13]!=0 || p[14]!=0 || p[15]!=0)return false;
            if(p[7]==0 ? (p[8]!=0 || p[9]!=0 || p[10]!=0) : (std::abs(p[8]*p[8]+p[9]*p[9]-1)>.01f || p[10]<.5f || p[10]>512))return false;
        }
        {std::lock_guard guard(mutex_);
            if(sceneLights_.count==count && sceneLights_.maximumResponse==response
                && (count==0 || std::memcmp(sceneLights_.lights,lights,static_cast<size_t>(count)*64)==0))return true;
            sceneLights_.count=count;sceneLights_.maximumResponse=response;
            if(count>0)std::memcpy(sceneLights_.lights,lights,static_cast<size_t>(count)*64);
            ++sceneLightVersion_;++sceneLightStats_.updates;sceneLightStats_.count=count;
        }
        Signal();return true;
    }
    template<typename BuilderFn>
    bool CommitGeometryTransaction(bool acquirePresentationLock, bool signalWorker, BuilderFn&& buildNext) {
        if(route_==Route::GpuRoot)return false; // no external crop, source or viewport ownership
        std::unique_lock presentation(presentationMutex_, std::defer_lock);
        if (acquirePresentationLock) presentation.lock();
        {
            std::lock_guard guard(mutex_);
            ViewportGeometryState next = geometry_;
            if (!buildNext(geometry_, next)) return false;
            const bool heldChanged = (next.held != geometry_.held);
            geometry_ = next;
            if (heldChanged) InvalidateGapAnchorLocked(QpcMs());
        }
        if (signalWorker) Signal();
        return true;
    }
    bool Crop(int x, int y, int width, int height) {
        return CommitGeometryTransaction(false, false, [&](const ViewportGeometryState& cur, ViewportGeometryState& next) {
            return ViewportGeometryState::TryBuildTransaction(
                cur, x, y, width, height, 0, 0, width, height, 0, 0, cur.notBefore, false, next);
        });
    }
    bool Viewport(int x, int y, int width, int height, double notBefore) {
        return CommitGeometryTransaction(true, true, [&](const ViewportGeometryState& cur, ViewportGeometryState& next) {
            if (!ViewportGeometryState::ValidCrop(x, y, width, height, notBefore)) return false;
            int capW = (x == 0 && y == 0 && notBefore <= 0.0) ? width : 0;
            int capH = (x == 0 && y == 0 && notBefore <= 0.0) ? height : 0;
            int offX = cur.clientOffsetX, offY = cur.clientOffsetY, fullW = cur.clientWidth, fullH = cur.clientHeight;
            if (!ViewportGeometryState::CompatibleCropAndClient(width, height, offX, offY, fullW, fullH)) {
                offX = 0; offY = 0; fullW = width; fullH = height;
            }
            return ViewportGeometryState::TryBuildTransaction(
                cur, x, y, width, height, offX, offY, fullW, fullH, capW, capH, notBefore, true, next);
        });
    }
    bool ClientGeometry(int offsetX, int offsetY, int fullWidth, int fullHeight) {
        return CommitGeometryTransaction(false, true, [&](const ViewportGeometryState& cur, ViewportGeometryState& next) {
            if (!ViewportGeometryState::ValidClient(offsetX, offsetY, fullWidth, fullHeight)) return false;
            int croppedW = cur.CroppedWidth(), croppedH = cur.CroppedHeight();
            if (!cur.held && croppedW > 0) {
                return ViewportGeometryState::TryBuildTransaction(
                    cur, cur.crop.left, cur.crop.top, croppedW, croppedH,
                    offsetX, offsetY, fullWidth, fullHeight, cur.captureWidth, cur.captureHeight, cur.notBefore, false, next);
            }
            next = cur;
            next.clientOffsetX = offsetX; next.clientOffsetY = offsetY;
            next.clientWidth = fullWidth; next.clientHeight = fullHeight;
            return true;
        });
    }
    bool ViewportGeometry(int x, int y, int width, int height,
        int offsetX, int offsetY, int fullWidth, int fullHeight,
        int captureWidth, int captureHeight, double notBefore) {
        return CommitGeometryTransaction(true, true, [&](const ViewportGeometryState& cur, ViewportGeometryState& next) {
            return ViewportGeometryState::TryBuildTransaction(
                cur, x, y, width, height, offsetX, offsetY, fullWidth, fullHeight, captureWidth, captureHeight, notBefore, true, next);
        });
    }
    void HoldViewport() {
        // Return only after any in-flight copy/Present has finished. The caller
        // can now resize its source without an old crop observing new geometry.
        CommitGeometryTransaction(true, false, [this](const ViewportGeometryState& cur, ViewportGeometryState& next) {
            next = cur; next.held = true; captureStatus_.acceptedMapping=0; return true;
        });
        ++historyEpoch_; Signal();
    }
    bool Sharpness(float value) {
        if (!std::isfinite(value) || value<0 || value>.4f) return false;
        sharpness_=value; Signal(); return true;
    }
    // Publishes visual weather state only; all D3D work happens on the worker.
    // Type 0 or intensity 0 clears the overlay; quality 3 suppresses drawing.
    bool Weather(int type, float intensity, int quality, uint32_t seed) {
        if (type < 0 || type > 5 || quality < 0 || quality > 3
            || !std::isfinite(intensity) || intensity < 0.f || intensity > 1.f) return false;
        { std::lock_guard guard(mutex_);
            if (type!=0 && weatherStyle_.type!=type) return false;
            weather_ = {type,intensity,quality,seed}; ++weatherVersion_; }
        Signal(); return true;
    }
    bool WeatherStyle(int type,int count,const float* params) {
        if (type<1 || type>5 || count<0 || count>WeatherSafetyCap || !params) return false;
        for (int i=0;i<16;i++) if (!std::isfinite(params[i])) return false;
        for (int i=0;i<3;i++) if (params[i]<0.f || params[i]>1.f || params[i+4]<0.f || params[i+4]>1.f) return false;
        if (params[3]<0.25f || params[3]>4.f || params[7]<0.f || params[7]>2.f
            || params[8]<0.1f || params[8]>4.f || params[9]<0.f || params[9]>4.f
            || params[10]<0.25f || params[10]>4.f || params[11]<0.f || params[11]>2.f
            || params[12]<0.5f || params[12]>0.95f || params[13]<0.1f || params[13]>4.f
            || params[14]!=0.f || params[15]!=0.f) return false;
        WeatherStyleState state{};state.type=type;state.count=count;
        std::memcpy(state.params,params,sizeof(state.params));
        { std::lock_guard guard(mutex_);weatherStyle_=state;++weatherVersion_; }
        Signal();return true;
    }
    bool WeatherCamera(float x,float y,float scale,float groundMin,float groundMax) {
        if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(scale)
            || !std::isfinite(groundMin) || !std::isfinite(groundMax)
            || scale<=0.f || scale>20.f || std::abs(x)>1000000.f || std::abs(y)>1000000.f
            || std::abs(groundMin)>1000000.f || std::abs(groundMax)>1000000.f || groundMax<=groundMin) return false;
        { std::lock_guard guard(mutex_);
            if(std::abs(x-weatherCamera_.x)>128.f || std::abs(y-weatherCamera_.y)>128.f
                || std::abs(scale-weatherCamera_.scale)>weatherCamera_.scale*.15f)++historyEpoch_;
            weatherCamera_={x,y,scale,groundMin,groundMax}; ++weatherVersion_;
        }
        Signal(); return true;
    }
    bool Atmosphere(int preset,const float* params) {
        if (preset<0 || preset>11 || !params) return false;
        for (int i=0;i<12;i++) if (!std::isfinite(params[i])) return false;
        for (int i=0;i<6;i++) if (params[i]<0.f || params[i]>1.f) return false;
        if (params[6]<0.f || params[6]>30.f || params[7]<0.f || params[7]>1.f
            || params[8]<params[7] || params[8]>1.f) return false;
        AtmosphereState state{}; state.preset=preset;
        std::memcpy(state.params,params,sizeof(state.params));
        { std::lock_guard guard(mutex_);
            if (preset>0 && preset<11 && atmosphereStyle_.family!=preset) return false;
            atmosphere_=state; ++atmosphereVersion_; }
        Signal(); return true;
    }
    bool AtmosphereStyle(int family,const float* params) {
        if (family<1 || family>10 || !params) return false;
        for (int i=0;i<16;i++) if (!std::isfinite(params[i])) return false;
        for (int i=0;i<3;i++) if (params[i]<0.f || params[i]>1.f || params[i+4]<0.f || params[i+4]>1.f) return false;
        if (params[3]<0.f || params[3]>0.5f || params[7]<0.f || params[7]>0.5f
            || params[8]<0.f || params[8]>0.5f || params[9]<0.f || params[9]>20.f
            || params[10]<0.f || params[10]>16.f || params[11]<0.f || params[11]>16.f
            || params[12]<0.f || params[12]>1.f || params[13]<0.f || params[13]>1.f
            || params[14]<0.05f || params[14]>2.f || params[15]<0.f || params[15]>0.5f) return false;
        AtmosphereStyleState state{};state.family=family;
        std::memcpy(state.params,params,sizeof(state.params));
        { std::lock_guard guard(mutex_);atmosphereStyle_=state;++atmosphereVersion_; }
        Signal();return true;
    }
    // Publishes bullet draw state only; all D3D work happens on the worker.
    // count==0 clears the respective snapshot (null params allowed then).
    bool BulletStyles(const float* styles,int count) {
        if (count<0 || count>BulletStyleCap || (count>0 && !styles)) return false;
        BulletStylesState state{};
        for (int s=0;s<count;s++) {
            const float* p=styles+s*32;
            for (int i=0;i<32;i++) if (!std::isfinite(p[i])) return false;
            for (int i=0;i<6;i++) if (std::abs(p[i])>4096.f) return false;
            for (int i=6;i<12;i++) if (p[i]<0.f || p[i]>1.f) return false;
            if (p[12]<0.f || p[12]>255.f || p[13]<0.f || p[13]>255.f
                || (p[14]!=0.f && p[14]!=1.f) || (p[15]!=0.f && p[15]!=1.f)) return false;
            if(p[15]>0.5f && (std::abs(p[16])>4096 || std::abs(p[17])>4096 || p[18]<=0 || p[19]<=0 || p[18]>4096 || p[19]>4096)) return false;
            for(int j=20;j<24;j++) if(p[j]<0 || p[j]>1)return false;
            if(p[15]>0.5f && (p[20]>=p[22] || p[21]>=p[23]))return false;
            // Optional sprite flight profile. The reserved fields stay zero for
            // ordinary sprites and triangles. No additional per-bullet payload.
            if (p[24]!=0.f) {
                if (p[15]!=1.f || (p[24]!=1.f && p[24]!=2.f)
                    || p[25]<4.f || p[25]>256.f || p[25]!=std::floor(p[25])
                    || p[26]<32.f || p[26]>192.f || p[27]<6.f || p[27]>24.f) return false;
            } else if (p[25]!=0.f || p[26]!=0.f || p[27]!=0.f) return false;
            for(int j=28;j<32;j++)if(p[j]!=0)return false;
            std::memcpy(state.params+s*32,p,128);
        }
        state.count=count;
        { std::lock_guard guard(mutex_);bulletStyles_=state;++bulletStylesVersion_;++bulletVersion_; }
        Signal();return true;
    }
    bool SetMapAtlas(const uint8_t* pixels,int w,int h,int bytes) {
        if(!pixels||w<=0||h<=0||w>2048||h>2048||bytes!=w*h*4)return false;
        auto asset=std::make_shared<MapAtlas>();
        asset->width=static_cast<UINT>(w);asset->height=static_cast<UINT>(h);
        asset->pixels.assign(pixels,pixels+bytes);
        std::lock_guard guard(mutex_);
        if(mapAtlas_)return false;
        mapAtlas_=std::move(asset);return true;
    }
    bool SetMapPose(const float* src,int count,uint64_t scene,int epoch,int frame) {
        if(!count) {
            std::lock_guard guard(mutex_);
            mapScene_=0;mapPending_.reset();return true;
        }
        if(!src||count<0||count>static_cast<int>(MapPieceLimit)||!scene||epoch<0||frame<0)return false;
        for(int i=0;i<count;++i) {
            const float* p=src+16*i;
            for(int k=0;k<16;++k)if(!std::isfinite(p[k])||std::abs(p[k])>8192.f)return false;
            if(p[2]<=0||p[3]<=0||p[6]<0||p[6]>1||p[8]<0||p[9]<0||p[10]<=0||p[11]<=0||
               p[8]+p[10]>1.00001f||p[9]+p[11]>1.00001f||p[15]<0||p[15]>1)return false;
        }
        auto pose=std::make_shared<MapPose>();
        pose->scene=scene;pose->epoch=epoch;pose->frame=frame;
        pose->values.assign(src,src+16*count);
        std::lock_guard guard(mutex_);
        if(!mapAtlas_)return false;
        mapPending_=std::move(pose);return true;
    }
    void MapStats(uint64_t* out) {
        out[0]=mapStats_.draws.load();out[1]=mapStats_.uploads.load();out[2]=mapStats_.samples.load();
        out[3]=mapStats_.visible.load();out[4]=mapStats_.gpuUs.load();out[5]=mapStats_.errors.load();
        mapStats_.requested=true;
    }
    // Pending until the following BulletFrame with the same F5/F8 identity; an
    // empty pose is a valid frame with no visible units (clears the mask on match).
    bool SetUnitMask(const float* src,int count,uint64_t scene,int epoch,int frame) {
        if(!scene||epoch<0||frame<0||!NightVisionStage::ValidUnitValues(src,count))return false;
        auto pose=std::make_shared<MapPose>();
        pose->scene=scene;pose->epoch=epoch;pose->frame=frame;
        if(count>0)pose->values.assign(src,src+8*count);
        std::lock_guard guard(mutex_);
        unitPending_=std::move(pose);return true;
    }
    bool NightVisionUnits(const float* style,int count) {
        if(!NightVisionStage::ValidUnitStyle(style,count))return false;
        std::lock_guard guard(mutex_);
        std::memcpy(nightVisionUnits_,style,sizeof(nightVisionUnits_));
        return true;
    }
    void UnitMaskStats(uint64_t* out) {for(size_t i=0;i<unitStats_.size();++i)out[i]=unitStats_[i].load();}
    bool BulletFrame(const float* items,int count,float cameraX,float cameraY,float cameraScale,
        int ordinaryEpoch=-1,int ordinaryFrame=-1,int chainEpoch=-1,int chainFrame=-1) {
        if (count<0 || count>BulletItemCap || (count>0 && !items)) return false;
        if (!std::isfinite(cameraX) || !std::isfinite(cameraY) || !std::isfinite(cameraScale)
            || cameraScale<=0.f || cameraScale>20.f
            || std::abs(cameraX)>1000000.f || std::abs(cameraY)>1000000.f) return false;
        if(ordinaryEpoch<-1 || ordinaryFrame<-1 || chainEpoch<-1 || chainFrame<-1
            || (ordinaryEpoch==-1)!=(ordinaryFrame==-1) || (chainEpoch==-1)!=(chainFrame==-1))return false;
        // The caller keeps items valid for this synchronous call: validate it in
        // place so a rejected frame leaves the published snapshot untouched.
        for (int b=0;b<count;b++) {
            const float* p=items+b*8;
            for (int i=0;i<8;i++) if (!std::isfinite(p[i])) return false;
            if (p[0]!=std::floor(p[0]) || p[0]<0.f || p[0]>=static_cast<float>(BulletStyleCap)
                || std::abs(p[1])>1000000.f || std::abs(p[2])>1000000.f || std::abs(p[3])>1000000.f
                || std::abs(p[4])>10000.f || std::abs(p[5])>10000.f
                || p[6]<0.f || p[6]>100.f || p[7]!=0.f) return false;
        }
        auto snapshot=std::make_shared<BulletFrameSnapshot>();
        snapshot->ordinaryEpoch=ordinaryEpoch;snapshot->ordinaryFrame=ordinaryFrame;
        snapshot->chainEpoch=chainEpoch;snapshot->chainFrame=chainFrame;
        snapshot->cameraX=cameraX;snapshot->cameraY=cameraY;snapshot->cameraScale=cameraScale;
        if(count>0)snapshot->items.assign(items,items+static_cast<size_t>(count)*8);
        double submittedAt=QpcMs();
        { std::lock_guard guard(mutex_);
            for (int b=0;b<count;b++)
                if (static_cast<int>(items[b*8])>=bulletStyles_.count) return false;
            snapshot->submittedQpcMs=submittedAt;
            snapshot->version=++bulletSnapshotVersion_;
            if(mapPending_ && ordinaryEpoch==mapPending_->epoch && ordinaryFrame==mapPending_->frame
                    && chainEpoch>=0 && chainFrame==ordinaryFrame) snapshot->decor=std::move(mapPending_);
            mapPending_.reset();
            mapScene_=snapshot->decor?snapshot->decor->scene:0;
            if(unitPending_) {
                if(ordinaryEpoch==unitPending_->epoch && ordinaryFrame==unitPending_->frame
                        && chainEpoch>=0 && chainFrame==ordinaryFrame) {
                    snapshot->units=std::move(unitPending_);++unitStats_[4];
                } else ++unitStats_[5];
                unitPending_.reset();
            }
            bulletLatest_=snapshot;
            if(ordinaryEpoch<0 || chainEpoch<0) bulletHistory_.clear();
            else {
                if(!bulletHistory_.empty() && (bulletHistory_.back()->ordinaryEpoch!=ordinaryEpoch
                    || bulletHistory_.back()->chainEpoch!=chainEpoch)) bulletHistory_.clear();
                bulletHistory_.erase(std::remove_if(bulletHistory_.begin(),bulletHistory_.end(),[&](const auto& old) {
                    return old->ordinaryFrame==ordinaryFrame && old->chainFrame==chainFrame;
                }),bulletHistory_.end());
                bulletHistory_.push_back(std::move(snapshot));
                if(bulletHistory_.size()>BulletHistoryCap)bulletHistory_.erase(bulletHistory_.begin());
            }
            bulletSyncStats_.submittedOrdinaryEpoch=ordinaryEpoch;bulletSyncStats_.submittedOrdinaryFrame=ordinaryFrame;
            bulletSyncStats_.submittedChainEpoch=chainEpoch;bulletSyncStats_.submittedChainFrame=chainFrame;
            bulletSyncStats_.submittedVersion=bulletSnapshotVersion_;bulletSyncStats_.submittedQpcMs=submittedAt;
            ++bulletVersion_; }
        Signal();return true;
    }
    void BulletSyncStats(ProbeBulletSyncStats& result) {std::lock_guard guard(mutex_);result=bulletSyncStats_;}
    void BulletSourceStats(ProbeBulletSourceStats& result) {
        if (!sourceTagRequested_.exchange(true)) Signal();
        std::lock_guard guard(mutex_);result=bulletSourceStats_;
    }
    bool CombatFxAtlas(const uint8_t* pixels,int width,int height,int length) {
        if(!pixels || width<1 || height<1 || width>4096 || height>4096 || length!=width*height*4) return false;
        auto bytes=std::make_shared<std::vector<uint8_t>>(pixels,pixels+length);
        { std::lock_guard guard(mutex_);fxAtlas_=bytes;fxAtlasW_=width;fxAtlasH_=height;++fxAtlasVersion_;fxReadyVersion_=0; }
        Signal();return true;
    }
    bool BulletAtlas(const uint8_t* pixels,int width,int height,int length) {
        if(!pixels || width<1 || height<1 || width>BulletAtlasSideCap || height>BulletAtlasSideCap
            || length!=width*height*4) return false;
        auto bytes=std::make_shared<std::vector<uint8_t>>(pixels,pixels+length);
        { std::lock_guard guard(mutex_);bulletAtlas_=bytes;bulletAtlasW_=width;bulletAtlasH_=height;++bulletAtlasVersion_;bulletAtlasReady_=0; }
        Signal();return true;
    }
    bool BulletReady() {
        std::lock_guard guard(mutex_);
        for(int i=0;i<bulletStyles_.count;i++)if(bulletStyles_.params[i*32+15]>0.5f)
            return stats_.state==1 && bulletAtlas_ && bulletAtlasReady_.load()==bulletAtlasVersion_;
        return stats_.state==1;
    }
    bool RayFrame(const float* items,int count,float x,float y,float scale) {
        if(count<0 || count>RayItemCap || (count>0 && !items) || !std::isfinite(x) || !std::isfinite(y)
            || !std::isfinite(scale) || std::abs(x)>1000000 || std::abs(y)>1000000 || scale<=0 || scale>20)return false;
        // The caller keeps items valid for this synchronous call: validate it in
        // place so a rejected frame leaves the published snapshot untouched.
        for(int i=0;i<count;i++) {
            const float* p=items+i*32;
            for(int j=0;j<32;j++)if(!std::isfinite(p[j]))return false;
            for(int j=0;j<4;j++)if(std::abs(p[j])>1000000)return false;
            for(int j=4;j<11;j++)if(p[j]<0 || p[j]>1)return false;
            if(p[11]<=0 || p[11]>512 || p[12]<0 || p[12]>1000000000 || p[13]<0 || p[13]>1200
                || p[14]<0 || p[14]>2147483648.f || p[15]!=std::floor(p[15]))return false;
            int style=static_cast<int>(p[15]);if(!((style>=0&&style<12)||(style>=16&&style<28)||style==42))return false;
            for(int j=16;j<32;j++)if(std::abs(p[j])>16777216.f)return false;
        }
        {std::lock_guard guard(mutex_);
            rayFrame_.cameraX=x;rayFrame_.cameraY=y;rayFrame_.cameraScale=scale;
            if(count>0)std::memcpy(rayFrame_.params,items,static_cast<size_t>(count)*128);
            rayFrame_.count=count;++rayVersion_;}Signal();return true;
    }
    bool CombatFxReady() {
        std::lock_guard guard(mutex_);
        return stats_.state==1 && fxAtlas_ && fxReadyVersion_.load()==fxAtlasVersion_;
    }
    bool CombatFxFrame(const float* items,int count,int casings,const float* lights,int lightCount,float maximumResponse,
        float cameraX,float cameraY,float cameraScale,int impacts=0,int blood=0) {
        if(count<0 || count>CombatFxCap || impacts<0 || blood<0 || blood>impacts || casings<0 || casings>count || impacts>count-casings || (count>0 && !items)
            || !std::isfinite(cameraX) || !std::isfinite(cameraY) || !std::isfinite(cameraScale)
            || std::abs(cameraX)>1000000.f || std::abs(cameraY)>1000000.f || cameraScale<=0 || cameraScale>20
            || lightCount<0 || lightCount>PointLightCap || (lightCount>0 && !lights)
            || !std::isfinite(maximumResponse) || maximumResponse<0 || maximumResponse>.8f) return false;
        // The caller keeps items/lights valid for this synchronous call: validate
        // in place so a rejected frame leaves the published snapshot untouched.
        for(int n=0;n<lightCount;n++) {
            const float* p=lights+n*16;
            for(int j=0;j<16;j++) if(!std::isfinite(p[j]))return false;
            if(std::abs(p[0])>1000000 || std::abs(p[1])>1000000 || p[2]<1 || p[2]>1024
                || p[3]<0 || p[3]>2 || p[4]<0 || p[4]>1 || p[5]<0 || p[5]>1 || p[6]<0 || p[6]>1
                || p[7]!=std::floor(p[7]) || p[7]<0 || p[7]>2 || p[11]!=0)return false;
            if(p[7]>0.5f && (p[10]<0.5f || p[10]>512
                || std::abs(p[8]*p[8]+p[9]*p[9]-1)>0.02))return false;
            // ABI 9 near fill: world nearXY bounded like other coordinates,
            // radius 0..320, energy 0..2; radius/energy are both zero or both
            // positive, and only kind 1 may carry a nonzero near field.
            if(std::abs(p[12])>1000000 || std::abs(p[13])>1000000
                || p[14]<0 || p[14]>320 || p[15]<0 || p[15]>2
                || (p[14]==0)!=(p[15]==0))return false;
            if(p[14]==0 && (p[12]!=0 || p[13]!=0))return false;
            if((p[7]<0.5f || p[7]>1.5f)
                && (p[12]!=0 || p[13]!=0 || p[14]!=0 || p[15]!=0))return false;
        }
        for(int n=0;n<count;n++) {
            const float* p=items+n*16;
            for(int i=0;i<16;i++) if(!std::isfinite(p[i])) return false;
            if(std::abs(p[0])>1000000 || std::abs(p[1])>1000000 || std::abs(p[2])>1000000
                || p[3]<0 || p[3]>1 || std::abs(p[4])>10 || std::abs(p[5])>10
                || p[6]<0 || p[6]>1 || (p[7]!=0 && p[7]!=1)
                || std::abs(p[8])>10000 || std::abs(p[9])>10000 || p[10]<=0 || p[11]<=0 || p[10]>10000 || p[11]>10000
                || p[12]<0 || p[13]<0 || p[14]>1 || p[15]>1 || p[14]<=p[12] || p[15]<=p[13]) return false;
        }
        { std::lock_guard guard(mutex_);
            // A light-only refresh must not schedule a transparent-plane present.
            if(directFxStats_.enabled && (count!=fxFrame_.count || (count>0 &&
                (cameraX!=fxFrame_.cameraX || cameraY!=fxFrame_.cameraY || cameraScale!=fxFrame_.cameraScale ||
                 std::memcmp(items,fxFrame_.params,static_cast<size_t>(count)*64)!=0)))) {
                ++directSpriteVersion_;
                directSpriteTime_=QpcMs();
            }
            fxFrame_.cameraX=cameraX;fxFrame_.cameraY=cameraY;fxFrame_.cameraScale=cameraScale;
            if(lightCount>0)std::memcpy(fxFrame_.lights,lights,static_cast<size_t>(lightCount)*64);
            if(count>0)std::memcpy(fxFrame_.params,items,static_cast<size_t>(count)*64);
            fxFrame_.impacts=impacts;fxFrame_.blood=blood;
            fxFrame_.count=count;fxFrame_.casings=casings;fxFrame_.lightCount=lightCount;
            fxFrame_.maximumLightResponse=maximumResponse;++fxVersion_; }
        Signal();return true;
    }
    void Stats(ProbeStats& result) { std::lock_guard guard(mutex_); result = stats_; }
    void CaptureSize(int32_t& width,int32_t& height,uint64_t& generation) {
        std::lock_guard guard(mutex_);
        width=captureStatus_.width; height=captureStatus_.height; generation=captureStatus_.generation;
    }
    void CaptureStatus(ProbeCaptureStatus& result) { std::lock_guard guard(mutex_); result=captureStatus_; }
    bool CommitCaptureViewport(uint64_t generation,uint64_t extentRevision,uint64_t mapping,
        int x,int y,int width,int height,int offsetX,int offsetY,int fullWidth,int fullHeight,
        int captureWidth,int captureHeight,double notBefore) {
        return CommitGeometryTransaction(true,true,[&](const ViewportGeometryState& cur,ViewportGeometryState& next) {
            if (!generation || !extentRevision || !mapping || refreshItem_ || mapping<=cur.mapping
                || generation!=captureStatus_.generation || extentRevision!=captureStatus_.extentRevision
                || captureWidth!=captureStatus_.width || captureHeight!=captureStatus_.height) return false;
            if (!ViewportGeometryState::TryBuildTransaction(cur,x,y,width,height,offsetX,offsetY,fullWidth,fullHeight,
                captureWidth,captureHeight,notBefore,true,next)) return false;
            next.mapping=mapping;
            captureStatus_.acceptedMapping=mapping;
            return true;
        });
    }
    bool RefreshCaptureItem(uint64_t generation,uint64_t extentRevision) {
        if(route_!=Route::Normal)return false;
        return CommitGeometryTransaction(true,true,[&](const ViewportGeometryState&,ViewportGeometryState& next) {
            if (!next.held || !generation || generation!=captureStatus_.generation
                || extentRevision!=captureStatus_.extentRevision || refreshItem_) return false;
            refreshItem_=true;
            return true;
        });
    }
    bool OutputSize(int32_t& width,int32_t& height) { std::lock_guard guard(mutex_); width=presentedOutputW_;height=presentedOutputH_;return stats_.state!=3 && width>0 && height>0; }

private:
    void InvalidateGapAnchorLocked(double nowMs) {
        if (activeFreshAnchorQpcMs_ > 0.0) {
            const double live = std::max(0.0, nowMs - activeFreshAnchorQpcMs_);
            worldGapStats_.sessionLongestGapMs = std::max(worldGapStats_.sessionLongestGapMs, live);
            windowLongestGapMs_ = std::max(windowLongestGapMs_, live);
            activeFreshAnchorQpcMs_ = 0.0;
        }
        ++gapEpoch_;
    }
    void Signal() {
        ++wakeVersion_; wake_.notify_all();
        if(gpuPacing_ && (stop_ || !active_ || grabRequested_))gpuPacing_->Interrupt();
    }
    void SignalArrival() {
        if(auto* pacing=pacing_.load()) {
            std::lock_guard guard(waitMutex_);
            pacing->NotifyArrival();
        }
        Signal();
    }
    void State(uint32_t value, HRESULT error, const wchar_t* message) {
        std::lock_guard guard(mutex_);
        stats_.state = value; stats_.error = error;
        if(route_==Route::GpuRoot && value>=2) {
            InvalidateRootLocked();
            rootAttached_=false;
        }
        if((route_==Route::GpuWorld || route_==Route::GpuRoot) && value==3) {
            ++sourceCounters_.failures;
            sourceCounters_.reason=DevVisualSource::Failed;
        }
        wcsncpy_s(stats_.message, message, _TRUNCATE);
    }
    bool ValidSource() const {
        if(route_==Route::GpuRoot) {
            DWORD uiPid=0;
            return producer_ && WaitForSingleObject(producer_.get(),0)==WAIT_TIMEOUT &&
                GetWindowThreadProcessId(output_,&uiPid)!=0 && uiPid==GetCurrentProcessId();
        }
        DWORD actual = 0;
        GetWindowThreadProcessId(source_, &actual);
        return IsWindow(source_) && actual == pid_;
    }
    void Run() noexcept {
        try {
            init_apartment(apartment_type::multi_threaded);
            // Ensure projected objects are destroyed before apartment teardown.
            try { CaptureLoop(); }
            catch (hresult_error const& e) { State(3, e.code(), e.message().c_str()); }
            catch (std::exception const&) { State(3, E_FAIL, L"Native compositor exception"); }
            catch (...) { State(3, E_FAIL, L"Unknown native compositor failure"); }
            uninit_apartment();
        } catch (...) { State(3, E_FAIL, L"WinRT apartment initialization failed"); }
        std::lock_guard guard(mutex_);
        if(shakeEngine_.NeedsFrame())shakeEngine_.Clear();
        shakeEngine_.ForgetPresentation();
        shakeHealthy_=false;shakeRtBytes_=0;
    }
    void CaptureLoop() {
        State(0,S_OK,L"Creating capture device");
        if (!ValidSource() || !IsWindow(output_)) throw hresult_error(E_INVALIDARG, L"Invalid source/output HWND or PID");
        const bool visualOnly=route_==Route::DirectVisual;
        auto devSwitch=[](const wchar_t* key) -> wchar_t {
            wchar_t value[2]{};
            return GetEnvironmentVariableW(key,value,2)==1 ? value[0] : L'\0';
        };
        const auto [directFxDraw, directFxProof] = ResolveDirectFxOptions(visualOnly,
            devSwitch(L"CF7_DEV_DIRECT_FX_DRAW"), devSwitch(L"CF7_DEV_DIRECT_FX_PROOF"));
        bool presentedSprites=false;
        uint64_t drawnSpriteVersion=0,appliedSpriteVersion=0;
        double spriteChangedAt=0;
        unsigned proofAttempts=0;
        { std::lock_guard guard(mutex_);directFxStats_.enabled=directFxDraw?1u:0u; }
        const bool wgc=route_==Route::Normal;
        if (wgc && !GraphicsCaptureSession::IsSupported()) throw hresult_error(E_NOTIMPL, L"WGC unsupported");
        std::unique_ptr<GpuFrameSource> gpu;
        LUID sourceAdapter{};
        const bool root=route_==Route::GpuRoot;
        auto* trace=gpuPacing_.get();
        const bool arrival=trace && trace->Enabled();
        if(route_==Route::GpuWorld || root) {
            State(0,S_OK,L"Waiting for GPU producer adapter");
            gpu=std::make_unique<GpuFrameSource>(devTextureName_,pid_);
            // Layout may not yet be committed. Only the producer chooses the
            // adapter. No UI lock and no speculative WGC session during startup.
            double deadline=QpcMs()+10000.;
            while(!stop_) {
                if(root && !ValidSource())throw hresult_error(E_ABORT,L"GPU root producer exited during startup");
                if(!active_) {
                    std::unique_lock wait(waitMutex_);
                    wake_.wait_for(wait,std::chrono::milliseconds(100),[this] {return stop_.load() || active_.load();});
                    deadline=QpcMs()+10000.;
                    continue;
                }
                if(!ValidSource())throw hresult_error(E_ABORT,L"GPU source closed during startup");
                if(gpu->TryAdapter(sourceAdapter))break;
                if(QpcMs()>=deadline)
                    throw hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT),L"GPU producer did not publish an adapter");
                std::unique_lock wait(waitMutex_);
                wake_.wait_for(wait,std::chrono::milliseconds(10));
            }
            if(stop_)return;
        }

        if(arrival)trace->Open(devTextureName_); // after page identity validation
        com_ptr<IDXGIFactory1> factory;
        check_hresult(CreateDXGIFactory1(__uuidof(IDXGIFactory1), factory.put_void()));
        // Core already exists when the local preference is read. Resolve the D3D11
        // device here, before creation. Vendor probes retain their explicit selection.
        auto requested = vendor_ ? L'0' : devSwitch(L"CF7_CORE_DXGI_PREFERENCE");
        auto preference = requested == L'2' ? DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE :
            requested == L'1' ? DXGI_GPU_PREFERENCE_MINIMUM_POWER : DXGI_GPU_PREFERENCE_UNSPECIFIED;
        com_ptr<IDXGIFactory6> factory6;
        if (preference != DXGI_GPU_PREFERENCE_UNSPECIFIED) factory6 = factory.try_as<IDXGIFactory6>();
        com_ptr<IDXGIAdapter1> adapter;
        for (UINT index = 0;; ++index) {
            com_ptr<IDXGIAdapter1> candidate;
            HRESULT hr = factory6
                ? factory6->EnumAdapterByGpuPreference(index, preference, __uuidof(IDXGIAdapter1), candidate.put_void())
                : factory->EnumAdapters1(index, candidate.put());
            if (hr == DXGI_ERROR_NOT_FOUND) break;
            check_hresult(hr);
            DXGI_ADAPTER_DESC1 desc{}; check_hresult(candidate->GetDesc1(&desc));
            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
            if (vendor_ && desc.VendorId != vendor_) continue;
            if(gpu && (desc.AdapterLuid.LowPart!=sourceAdapter.LowPart ||
                       desc.AdapterLuid.HighPart!=sourceAdapter.HighPart))continue;
            adapter = candidate;
            std::lock_guard guard(mutex_);
            stats_.vendor = desc.VendorId; stats_.device = desc.DeviceId;
            wcsncpy_s(stats_.adapter, desc.Description, _TRUNCATE);
            break;
        }
        if (!adapter) throw hresult_error(DXGI_ERROR_NOT_FOUND, L"Requested hardware adapter unavailable; no silent fallback");
        com_ptr<ID3D11Device> device;
        com_ptr<ID3D11DeviceContext> context;
        D3D_FEATURE_LEVEL level;
        check_hresult(D3D11CreateDevice(adapter.get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, device.put(), &level, context.put()));
        { std::lock_guard guard(mutex_); stats_.featureLevel = level; }

        auto dxgiDevice = device.as<IDXGIDevice>();
        IDirect3DDevice runtimeDevice{nullptr};
        com_ptr<IGraphicsCaptureItemInterop> interop;
        GraphicsCaptureItem item{nullptr};
        winrt::Windows::Graphics::SizeInt32 size{};
        Direct3D11CaptureFramePool pool{nullptr};
        GraphicsCaptureSession session{nullptr};
        Direct3D11CaptureFramePool::FrameArrived_revoker arrived{};
        if(wgc) {
            com_ptr<IInspectable> inspectable;
            check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgiDevice.get(), inspectable.put()));
            runtimeDevice=inspectable.as<IDirect3DDevice>();
            interop=get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
            check_hresult(interop->CreateForWindow(source_, guid_of<GraphicsCaptureItem>(), put_abi(item)));
            size=item.Size();
            ValidateSize(size.Width, size.Height);
            pool=Direct3D11CaptureFramePool::CreateFreeThreaded(runtimeDevice,
                DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size);
            arrived=pool.FrameArrived(auto_revoke, [this](auto const&, auto const&) { SignalArrival(); });
        }
        auto frameSignature=[&] { return std::make_tuple(IsZoomed(source_)!=FALSE,
            GetWindowLongW(source_,GWL_STYLE)&(WS_CAPTION|WS_THICKFRAME),GetDpiForWindow(source_)); };
        decltype(frameSignature()) sessionFrame{};
        ProbeSourceCounters counters{sizeof(ProbeSourceCounters)};
        if(!wgc) {
            counters.mode=gpu?6u:5u;
            counters.reason=DevVisualSource::Waiting;
        }
        auto invalidateCapture=[&] {
            std::lock_guard presentation(presentationMutex_);
            std::lock_guard guard(mutex_);
            ++captureStatus_.generation;
            captureStatus_.width=captureStatus_.height=0;
            captureStatus_.frameQpcMs=0;
            captureStatus_.itemWidth=captureStatus_.itemHeight=captureStatus_.poolWidth=captureStatus_.poolHeight=0;
            captureStatus_.acceptedMapping=0;
            if(gpu) {
                devShownAt_=0;devShownW_=devShownH_=0;
                gpu->ResetDeadline();
            }
            if (geometry_.mapping) {
                if (!geometry_.held) InvalidateGapAnchorLocked(QpcMs());
                geometry_.held=true;
            }
            refreshItem_=false;
        };
        auto startSession = [&] {
            if(!wgc)throw hresult_error(E_UNEXPECTED,L"WGC disabled for direct world sources");
            ++counters.wgcSessionAttempts;
            sessionFrame=frameSignature();
            session = pool.CreateCaptureSession(item);
            if (auto cursor = session.try_as<IGraphicsCaptureSession2>()) cursor.IsCursorCaptureEnabled(false);
            if (borderless_) if (auto border = session.try_as<IGraphicsCaptureSession3>()) border.IsBorderRequired(false);
            session.StartCapture();
            std::lock_guard guard(mutex_);
            captureStatus_.itemWidth=captureStatus_.poolWidth=size.Width;
            captureStatus_.itemHeight=captureStatus_.poolHeight=size.Height;
        };

        com_ptr<IDXGISwapChain1> swap;
        auto factory2 = factory.as<IDXGIFactory2>();
        DXGI_SWAP_CHAIN_DESC1 swapDesc{};
        swapDesc.Width = 1; swapDesc.Height = 1; swapDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        swapDesc.SampleDesc.Count = 1; swapDesc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        swapDesc.BufferCount = 2; swapDesc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
        swapDesc.AlphaMode = visualOnly ? DXGI_ALPHA_MODE_PREMULTIPLIED : DXGI_ALPHA_MODE_IGNORE;
        com_ptr<IDCompositionDevice> composition;
        com_ptr<IDCompositionTarget> compositionTarget;
        com_ptr<IDCompositionVisual> visual;
        if (devHudSurface_) {
            if (!visualOnly) throw hresult_invalid_argument();
            swapDesc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
            swapDesc.Scaling = DXGI_SCALING_STRETCH;
            auto media = factory.as<IDXGIFactoryMedia>();
            check_hresult(media->CreateSwapChainForCompositionSurfaceHandle(device.get(), devHudSurface_.get(),
                &swapDesc, nullptr, swap.put()));
        } else if (externalVisual_) {
            swapDesc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
            swapDesc.Scaling = DXGI_SCALING_STRETCH;
            check_hresult(factory2->CreateSwapChainForComposition(device.get(), &swapDesc, nullptr, swap.put()));
            check_hresult(externalVisual_->SetContent(swap.get()));
            if(root)rootAttached_=true; // caller may now commit its IDCompositionDevice
        } else if (GetWindowLongPtr(output_, GWL_EXSTYLE) & WS_EX_LAYERED) {
            swapDesc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
            swapDesc.Scaling = DXGI_SCALING_STRETCH;
            check_hresult(factory2->CreateSwapChainForComposition(device.get(), &swapDesc, nullptr, swap.put()));
            check_hresult(DCompositionCreateDevice(dxgiDevice.get(), __uuidof(IDCompositionDevice), composition.put_void()));
            check_hresult(composition->CreateTargetForHwnd(output_, TRUE, compositionTarget.put()));
            check_hresult(composition->CreateVisual(visual.put()));
            check_hresult(visual->SetContent(swap.get()));
            check_hresult(compositionTarget->SetRoot(visual.get()));
            check_hresult(composition->Commit());
        } else {
            check_hresult(factory2->CreateSwapChainForHwnd(device.get(), output_, &swapDesc, nullptr, nullptr, swap.put()));
        }
        check_hresult(factory->MakeWindowAssociation(output_, DXGI_MWA_NO_ALT_ENTER));

        State(0,S_OK,L"Creating shaders from embedded bytecode");
        auto vsCode = CompositorShaders::VS; auto psCode = CompositorShaders::PS;
        auto weatherVsCode = CompositorShaders::WVS;
        auto weatherPsCode = CompositorShaders::WPS;
        auto bulletVsCode = CompositorShaders::BVS;
        auto bulletPsCode = CompositorShaders::BPS;
        com_ptr<ID3D11VertexShader> vs; com_ptr<ID3D11PixelShader> ps;
        check_hresult(device->CreateVertexShader(vsCode.data, vsCode.size, nullptr, vs.put()));
        check_hresult(device->CreatePixelShader(psCode.data, psCode.size, nullptr, ps.put()));
        com_ptr<ID3D11Buffer> constants;
        D3D11_BUFFER_DESC cb{}; cb.ByteWidth = sizeof(Settings); cb.Usage = D3D11_USAGE_DEFAULT; cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        check_hresult(device->CreateBuffer(&cb, nullptr, constants.put()));
        com_ptr<ID3D11Buffer> neutralConstants;
        Settings neutral=ColorMode(0);D3D11_SUBRESOURCE_DATA neutralData{&neutral,0,0};
        check_hresult(device->CreateBuffer(&cb,&neutralData,neutralConstants.put()));
        com_ptr<ID3D11Buffer> samplingConstants;
        cb.ByteWidth=32; check_hresult(device->CreateBuffer(&cb,nullptr,samplingConstants.put()));
        com_ptr<ID3D11Buffer> atmosphereConstants;
        cb.ByteWidth=64; check_hresult(device->CreateBuffer(&cb,nullptr,atmosphereConstants.put()));
        com_ptr<ID3D11Buffer> atmosphereStyleConstants;
        cb.ByteWidth=64; check_hresult(device->CreateBuffer(&cb,nullptr,atmosphereStyleConstants.put()));
        com_ptr<ID3D11SamplerState> sampler;
        D3D11_SAMPLER_DESC sd{}; sd.Filter = fps_>0 ? D3D11_FILTER_MIN_MAG_MIP_LINEAR : D3D11_FILTER_MIN_MAG_MIP_POINT;
        sd.AddressU = sd.AddressV = sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        sd.MaxLOD = D3D11_FLOAT32_MAX;
        check_hresult(device->CreateSamplerState(&sd, sampler.put()));
        // LUT 采样器独立：3D LUT 必须逐像素线性插值（源图采样器在游戏路径是 POINT；
        // 单 mip 链下 MIN_MAG_MIP_LINEAR 即三维线性采样，与既有枚举用法一致）。
        com_ptr<ID3D11SamplerState> lutSampler;
        D3D11_SAMPLER_DESC lsd{}; lsd.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        lsd.AddressU = lsd.AddressV = lsd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        lsd.MaxLOD = 0;
        check_hresult(device->CreateSamplerState(&lsd, lutSampler.put()));
        com_ptr<ID3D11RasterizerState> raster;
        D3D11_RASTERIZER_DESC rd{}; rd.FillMode = D3D11_FILL_SOLID; rd.CullMode = D3D11_CULL_NONE; rd.DepthClipEnable = TRUE;
        check_hresult(device->CreateRasterizerState(&rd, raster.put()));
        com_ptr<ID3D11VertexShader> weatherVs; com_ptr<ID3D11PixelShader> weatherPs;
        check_hresult(device->CreateVertexShader(weatherVsCode.data, weatherVsCode.size, nullptr, weatherVs.put()));
        check_hresult(device->CreatePixelShader(weatherPsCode.data, weatherPsCode.size, nullptr, weatherPs.put()));
        com_ptr<ID3D11Buffer> weatherParams;
        cb.ByteWidth = 64; check_hresult(device->CreateBuffer(&cb, nullptr, weatherParams.put()));
        com_ptr<ID3D11Buffer> weatherStyleParams;
        cb.ByteWidth = 64; check_hresult(device->CreateBuffer(&cb, nullptr, weatherStyleParams.put()));
        com_ptr<ID3D11VertexShader> bulletVs; com_ptr<ID3D11PixelShader> bulletPs;
        check_hresult(device->CreateVertexShader(bulletVsCode.data, bulletVsCode.size, nullptr, bulletVs.put()));
        check_hresult(device->CreatePixelShader(bulletPsCode.data, bulletPsCode.size, nullptr, bulletPs.put()));
        com_ptr<ID3D11Buffer> bulletParams;
        cb.ByteWidth = 32; check_hresult(device->CreateBuffer(&cb, nullptr, bulletParams.put()));
        com_ptr<ID3D11Buffer> bulletStyleParams;
        cb.ByteWidth = BulletStyleCap*128; check_hresult(device->CreateBuffer(&cb, nullptr, bulletStyleParams.put()));
        auto fxVsCode=CompositorShaders::FVS,fxPsCode=CompositorShaders::FPS;
        com_ptr<ID3D11VertexShader> fxVs;com_ptr<ID3D11PixelShader> fxPs;
        check_hresult(device->CreateVertexShader(fxVsCode.data,fxVsCode.size,nullptr,fxVs.put()));
        check_hresult(device->CreatePixelShader(fxPsCode.data,fxPsCode.size,nullptr,fxPs.put()));
        com_ptr<ID3D11Buffer> fxParams,fxItems;
        cb.ByteWidth=32;check_hresult(device->CreateBuffer(&cb,nullptr,fxParams.put()));
        cb.ByteWidth=CombatFxCap*64;check_hresult(device->CreateBuffer(&cb,nullptr,fxItems.put()));
        D3D11_SAMPLER_DESC fxSamplerDesc{};fxSamplerDesc.Filter=D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        fxSamplerDesc.AddressU=fxSamplerDesc.AddressV=fxSamplerDesc.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;
        fxSamplerDesc.MaxLOD=D3D11_FLOAT32_MAX;
        com_ptr<ID3D11SamplerState> fxSampler;check_hresult(device->CreateSamplerState(&fxSamplerDesc,fxSampler.put()));
        com_ptr<ID3D11BlendState> alphaBlend;
        D3D11_BLEND_DESC bd{};
        bd.RenderTarget[0].BlendEnable = TRUE;
        bd.RenderTarget[0].SrcBlend = D3D11_BLEND_SRC_ALPHA;
        bd.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
        bd.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
        bd.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
        bd.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
        bd.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
        bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
        check_hresult(device->CreateBlendState(&bd, alphaBlend.put()));
        com_ptr<ID3D11BlendState> fxBlend;bd.RenderTarget[0].SrcBlend=D3D11_BLEND_ONE;
        check_hresult(device->CreateBlendState(&bd,fxBlend.put()));
        com_ptr<ID3D11Texture2D> fxTexture;com_ptr<ID3D11ShaderResourceView> fxSrv;
        com_ptr<ID3D11Texture2D> bulletTexture;com_ptr<ID3D11ShaderResourceView> bulletSrv;
        auto rayVsCode=CompositorShaders::RVS;
        auto rayPsFlameCode=CompositorShaders::RPSFlame,rayPsScreenCode=CompositorShaders::RPSScreen;
        auto rayPsTeslaCode=CompositorShaders::RPSTesla,rayPsOtherCode=CompositorShaders::RPSOther;
        com_ptr<ID3D11VertexShader> rayVs;
        com_ptr<ID3D11PixelShader> rayPsFlame,rayPsScreen,rayPsTesla,rayPsOther;
        check_hresult(device->CreateVertexShader(rayVsCode.data,rayVsCode.size,nullptr,rayVs.put()));
        check_hresult(device->CreatePixelShader(rayPsFlameCode.data,rayPsFlameCode.size,nullptr,rayPsFlame.put()));
        check_hresult(device->CreatePixelShader(rayPsScreenCode.data,rayPsScreenCode.size,nullptr,rayPsScreen.put()));
        check_hresult(device->CreatePixelShader(rayPsTeslaCode.data,rayPsTeslaCode.size,nullptr,rayPsTesla.put()));
        check_hresult(device->CreatePixelShader(rayPsOtherCode.data,rayPsOtherCode.size,nullptr,rayPsOther.put()));
        com_ptr<ID3D11Buffer> rayParams;
        cb.ByteWidth=32;check_hresult(device->CreateBuffer(&cb,nullptr,rayParams.put()));
        com_ptr<ID3D11BlendState> rayScreenBlend;
        bd.RenderTarget[0].DestBlend=D3D11_BLEND_INV_SRC_COLOR;
        check_hresult(device->CreateBlendState(&bd,rayScreenBlend.put()));
        auto lightVsCode=CompositorShaders::LVS,lightPsCode=CompositorShaders::LPS;
        com_ptr<ID3D11VertexShader> lightVs;com_ptr<ID3D11PixelShader> lightPs;
        check_hresult(device->CreateVertexShader(lightVsCode.data,lightVsCode.size,nullptr,lightVs.put()));
        check_hresult(device->CreatePixelShader(lightPsCode.data,lightPsCode.size,nullptr,lightPs.put()));
        com_ptr<ID3D11Buffer> lightParams,lightItems;
        cb.ByteWidth=64;check_hresult(device->CreateBuffer(&cb,nullptr,lightParams.put()));
        cb.ByteWidth=PointLightCap*64;check_hresult(device->CreateBuffer(&cb,nullptr,lightItems.put()));
        com_ptr<ID3D11BlendState> lightBlend;
        bd.RenderTarget[0].DestBlend=bd.RenderTarget[0].DestBlendAlpha=D3D11_BLEND_ONE;
        check_hresult(device->CreateBlendState(&bd,lightBlend.put()));
        SceneLightGpu sceneGpu(device.get(),context.get(),lightItems.get(),lightParams.get(),lightVs.get(),lightPs.get(),lightBlend.get(),raster.get());
        SceneLightState sceneSnapshot;
        constexpr int LightFieldW=256,LightFieldH=144;
        D3D11_TEXTURE2D_DESC lightDesc{};lightDesc.Width=LightFieldW;lightDesc.Height=LightFieldH;
        lightDesc.MipLevels=1;lightDesc.ArraySize=1;lightDesc.Format=DXGI_FORMAT_R16G16B16A16_FLOAT;
        lightDesc.SampleDesc.Count=1;lightDesc.Usage=D3D11_USAGE_DEFAULT;
        lightDesc.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
        com_ptr<ID3D11Texture2D> lightTexture;
        com_ptr<ID3D11RenderTargetView> lightTarget;com_ptr<ID3D11ShaderResourceView> lightResource;
        check_hresult(device->CreateTexture2D(&lightDesc,nullptr,lightTexture.put()));
        check_hresult(device->CreateRenderTargetView(lightTexture.get(),nullptr,lightTarget.put()));
        check_hresult(device->CreateShaderResourceView(lightTexture.get(),nullptr,lightResource.put()));

        com_ptr<ID3D11Texture2D> texture;
        com_ptr<ID3D11ShaderResourceView> srv;
        com_ptr<ID3D11RenderTargetView> rtv;
        FrameSyncParameters frameSync;
        MapForegroundGpu mapGpu;
        frameSync.Prepare(device.get());
        FrameTagSampler frameTagSampler;
        double lastTagRequestMs=-1000;
        int textureW = 0, textureH = 0, outputW = 0, outputH = 0;
        int appliedMode = -1;
        float appliedSharpness=-1;
        double frameQpcMs = 0;
        DevVisualSource direct;
        std::wstring textureName;
        uint64_t sourceSerial=0,lastPresentedSerial=0;
        uint64_t texturePts=0; // follows this private texture, including HUD-only redraws
        State(0,S_OK,gpu ? L"Waiting for GPU world" : (visualOnly ? L"Waiting for DComp world" : L"Starting WGC capture"));
        invalidateCapture();
        if(wgc)startSession();
        uint64_t appliedSettings = 0;
        // lut-set-v1 工作线程状态：纹理惰性创建，版本驱动的 UpdateSubresource（变更才上传）。
        com_ptr<ID3D11Texture3D> lutTexture;
        com_ptr<ID3D11ShaderResourceView> lutSrv;
        uint64_t appliedLut = 0, lutCopiedVersion = 0;
        bool lutActive = false;
        auto lutWork = std::make_unique<uint8_t[]>(LutBytes);
        uint64_t appliedWeather = 0;
        uint64_t appliedAtmosphere = 0;
        uint64_t appliedBullet = 0, appliedBulletSnapshot = 0;
        uint64_t appliedBulletAtlas=0;
        uint64_t bulletStylesVersion = 0, appliedBulletStylesVersion = 0;
        std::vector<std::shared_ptr<const BulletFrameSnapshot>> bulletHistory;
        // The ~512KB frame snapshots would overflow the worker's 1MB default
        // stack together; heap-allocate once and keep the draw code unchanged.
        BulletStylesState bulletStyles;
        std::shared_ptr<const BulletFrameSnapshot> bulletFrame=std::make_shared<const BulletFrameSnapshot>();
        BulletHistoryGpuRing bulletGpu;
        CombatFxState fxFrame;uint64_t appliedFx=0,appliedFxAtlas=0;
        auto rayFrameStore=std::make_unique<RayFrameState>();auto& rayFrame=*rayFrameStore;uint64_t appliedRay=0;
        RayBucketGpuCache rayCache;
        float weatherTime = 0;
        double lastWeatherDrawMs = 0;
        float atmosphereTime = 0;
        double lastAtmosphereDrawMs = 0;
        auto nextPresent = std::chrono::steady_clock::now();
        double previousTimingPresent=0;
        uint64_t textureGeneration=0,textureExtentRevision=0,textureMapping=0;
        auto resizePool=[&](auto extent) {
            size=extent;
            pool.Recreate(runtimeDevice,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
            RedrawWindow(source_,nullptr,nullptr,RDW_INVALIDATE|RDW_ALLCHILDREN);
            std::lock_guard guard(mutex_);
            captureStatus_.poolWidth=size.Width; captureStatus_.poolHeight=size.Height;
            ++stats_.resizes;
        };
        HudRasterGpu hudGpu;
        HudCostSampler hudCostSampler;
        auto recordHudGpuCost=[this](uint64_t epoch,HudCostSampler::Status status,const HudCostSampler::Sample& sample) {
            RecordHudGpuCost(epoch,status,sample);
        };
        uint64_t appliedHudVersion=0;
        bool lightCacheValid=false,fxItemsDirty=true;
        int cachedLightCount=0;
        uint64_t cachedLightGeneration=0;
        float cachedLightParams[16]{},cachedLights[PointLightCap*16]{};
        FeedbackHistory feedbackHistory;
        CasSourceStage casSource;
        NightVisionStage nightVision;
        WorldShakeStage shakeStage;
        auto resetShakeStage=[&](bool clearImpulses,bool resized) {
            shakeStage.Reset();
            std::lock_guard guard(mutex_);
            shakeHealthy_=true;shakeRtBytes_=0;
            if(clearImpulses)shakeEngine_.Clear();
            if(resized)shakeEngine_.ForgetPresentation();
        };
        ProbeCasStageStats casStageWork{sizeof(ProbeCasStageStats)};
        uint64_t appliedPostprocess=0;
        ProbePostprocessStats postprocessWork{sizeof(ProbePostprocessStats)};
        if(!gpu)State(1, S_OK, L"GPU display path; optional diagnostic readback");
        while (!stop_) {
            if(shakeResetRequested_.exchange(false))resetShakeStage(false,false);
            if(hudCostSampler.Started())hudCostSampler.Poll(context.get(),recordHudGpuCost);
            if (!active_) {
                {
                    std::lock_guard guard(mutex_);
                    InvalidateGapAnchorLocked(QpcMs());
                }
                if(auto* probe=pacing_.load())probe->Suspend();
                if(trace)trace->Suspend();
                if(shakeResetRequested_.exchange(false))resetShakeStage(false,false);
                feedbackHistory.Reset(postprocessWork,true);
                casSource.Reset(casStageWork);
                previousTimingPresent=0;
                lightCacheValid=false;
                if (!wgc) {
                    invalidateCapture();
                    if(gpu) {texture=nullptr;srv=nullptr;}
                } else if (session) {
                    invalidateCapture();
                    session.Close(); session=nullptr; arrived.revoke(); pool.Close();
                }
                std::unique_lock lock(waitMutex_);
                auto resume=[this] {return stop_.load() || active_.load() || grabRequested_.load();};
                if(root) {
                    while(!resume()) {
                        wake_.wait_for(lock,std::chrono::milliseconds(100),resume);
                        if(!stop_ && !ValidSource())throw hresult_error(E_ABORT,L"Paused GPU producer exited");
                    }
                } else wake_.wait(lock,resume);
                if (stop_) break;
                if (!active_) { ServiceGrab(nullptr,nullptr,nullptr,0,0); continue; }
                if (!wgc) continue;
                size=item.Size(); ValidateSize(size.Width,size.Height);
                pool=Direct3D11CaptureFramePool::CreateFreeThreaded(runtimeDevice,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
                arrived=pool.FrameArrived(auto_revoke,[this](auto const&, auto const&) { SignalArrival(); });
                startSession();
            }
            if(arrival) {
                // Match the old visible, changed HUD override as observed at
                // gate entry. Refresh the actual world and HUD snapshots only
                // AFTER waiting. No gate holds either compositor mutex.
                bool boost;
                { std::lock_guard guard(mutex_);
                  boost=hudVersion_!=appliedHudVersion && std::any_of(hudFrames_.begin(),hudFrames_.end(),
                      [](const auto& frame){return static_cast<bool>(frame.pixels);}); }
                trace->Wait(producer_.get(),boost,
                    [this]{return stop_.load() || !active_.load() || grabRequested_.load();},QpcMs);
                if(stop_)break;
                if(!active_)continue;
            }
            uint64_t observedWake=wakeVersion_.load();
            bool casOn,feedbackOn,casFixed;float casStrength;int casStage;uint64_t postprocessVersion;
            {std::lock_guard guard(mutex_);casOn=casEnabled_;feedbackOn=feedbackEnabled_;
                casStrength=casSharpness_;casFixed=casFixed_;casStage=casStage_;postprocessVersion=postprocessVersion_;}
            uint64_t settingsVersion; bool custom; Settings settings; WeatherState weather; WeatherCameraState weatherCamera; uint64_t weatherVersion;
            uint64_t lutVersion; bool lutEnabled;
            float vision[16];uint64_t visionVersion;float visionUnits[8];int64_t visionScene;
            AtmosphereState atmosphere; AtmosphereStyleState atmosphereStyle; uint64_t atmosphereVersion;
            bool directFxPending=false;
            WeatherStyleState weatherStyle; uint64_t bulletVersion,bulletAtlasObserved,fxVersion,fxAtlasVersion,rayVersion;
            { std::lock_guard guard(mutex_); settingsVersion=settingsVersion_; custom=custom_; settings=customSettings_;
                std::memcpy(vision,nightVisionSettings_,64);visionVersion=nightVisionVersion_;
                std::memcpy(visionUnits,nightVisionUnits_,sizeof(visionUnits));visionScene=nightVisionScene_;
                lutVersion=lutVersion_;lutEnabled=lutEnabled_;
                if(lutEnabled && lutVersion!=lutCopiedVersion) {
                    std::memcpy(lutWork.get(),lutData_,LutBytes);lutCopiedVersion=lutVersion;
                }
                weather=weather_; weatherCamera=weatherCamera_; weatherVersion=weatherVersion_;
                weatherStyle=weatherStyle_; atmosphere=atmosphere_;
                atmosphereStyle=atmosphereStyle_; atmosphereVersion=atmosphereVersion_;
                bulletVersion=bulletVersion_;bulletAtlasObserved=bulletAtlasVersion_;
                // The world can be static. Admit a new sprite snapshot, a new
                // atlas or an explicit clear even when the HUD is also idle.
                directFxPending=directFxDraw && (fxFrame_.count>0
                    ? fxAtlas_ && (directSpriteVersion_!=drawnSpriteVersion || fxAtlasVersion_!=appliedFxAtlas)
                    : presentedSprites);
                fxVersion=fxVersion_;fxAtlasVersion=fxAtlasVersion_;rayVersion=rayVersion_; }
            bool weatherOn = weather.type!=0 && weather.intensity>0.f && weather.quality<3
                && weatherStyle.type==weather.type && weatherStyle.count>0 && texture;
            bool atmosphereOn = atmosphere.preset!=0 && (atmosphere.preset==11
                || atmosphereStyle.family==atmosphere.preset) && texture;
            bool bulletsOn = bulletFrame->count()>0 && bulletStyles.count>0 && texture;
            bool fxOn=(fxFrame.count>0 || fxFrame.lightCount>0) && fxSrv && texture;
            uint64_t observedSceneLightVersion;{std::lock_guard guard(mutex_);observedSceneLightVersion=sceneLightVersion_;}
            // Drive time-based animation and asynchronous tag sampling even in unpaced sessions.
            uint64_t observedHudVersion;bool hudVisible,shakeNeedsFrame;
            {std::lock_guard guard(mutex_);observedHudVersion=hudVersion_;
                hudVisible=std::any_of(hudFrames_.begin(),hudFrames_.end(),[](const auto& frame){return static_cast<bool>(frame.pixels);});
                if(shakeEngine_.NeedsFrame())shakeEngine_.Expire(QpcMs()/1000.0);
                shakeNeedsFrame=shakeEngine_.NeedsFrame();}
            int paceFps = fps_>0 ? fps_ : ((shakeNeedsFrame || weatherOn || atmosphereOn || vision[0]==1
                || sourceTagRequested_.load() || frameTagSampler.Pending()) ? 30 : 0);
            // Preserve independent HUD animation responsiveness; static HUD does not force redraw.
            if(hudVisible && observedHudVersion!=appliedHudVersion)paceFps=60;
            auto* pacing=pacing_.load();
            if (paceFps>0 && !arrival) {
                const double beforeWait=trace?QpcMs():0.;
                if(shakeNeedsFrame && previousTimingPresent==0)nextPresent=std::chrono::steady_clock::now();
                std::unique_lock lock(waitMutex_);
                auto interrupted=[this] { return stop_.load() || !active_.load() || grabRequested_.load(); };
                if(pacing)pacing->Wait(wake_,lock,nextPresent,interrupted);
                else wake_.wait_until(lock,nextPresent,interrupted);
                if(trace)trace->Waited(QpcMs()-beforeWait);
                if (stop_) break;
                if (!active_) continue;
            }
            if(root && !ValidSource())throw hresult_error(E_ABORT,L"GPU producer process ended or root was destroyed");
            if(root && grabRequested_.load()) {
                bool stale;
                { std::lock_guard guard(mutex_); stale=!active_ || !devShownAt_ || rootRevision_!=textureMapping; }
                if(stale) { ServiceGrab(nullptr,nullptr,nullptr,0,0); continue; }
            }
            if (grabRequested_.load() && (!grabComposite_.load() || !texture)) {
                ServiceGrab(device.get(),context.get(),texture.get(),textureW,textureH);continue;
            }
            if (!ValidSource()) { State(2, S_OK, L"Source closed"); break; }
            if (!IsWindow(output_)) break;
            bool freshItem;
            { std::lock_guard guard(mutex_); freshItem=refreshItem_; }
            if(wgc && !IsIconic(source_) && (freshItem || frameSignature()!=sessionFrame)) {
                // Recreate the WGC session, not just its buffers. On this path a
                // pool-only resize can retain the old non-client capture origin
                // even though ContentSize already reports the maximized size.
                // Output swapchain/texture and input HWNDs remain intact.
                resetShakeStage(true,false);
                invalidateCapture();
                session.Close();session=nullptr;arrived.revoke();pool.Close();
                if(freshItem) {
                    item=nullptr;
                    check_hresult(interop->CreateForWindow(source_,guid_of<GraphicsCaptureItem>(),put_abi(item)));
                }
                size=item.Size();ValidateSize(size.Width,size.Height);
                pool=Direct3D11CaptureFramePool::CreateFreeThreaded(runtimeDevice,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
                arrived=pool.FrameArrived(auto_revoke,[this](auto const&,auto const&) {SignalArrival();});
                startSession();
                RedrawWindow(source_,nullptr,nullptr,RDW_INVALIDATE|RDW_ALLCHILDREN);
                continue;
            }
            std::unique_lock presentation(presentationMutex_);
            // Both direct sources report client-space geometry. The private
            // raster may be smaller and contains the fitted stage without bars.
            DevVisualSource::Layout layout{};
            if(textureName.empty()) {
                std::lock_guard guard(mutex_);
                if(!devTextureName_.empty()) textureName=devTextureName_;
            }
            uint64_t observedRoot=0;
            bool directFresh=false;
            double directStamp=0;
            RECT sourceBounds{};
            if(!textureName.empty()) {
                const bool sized=GetClientRect(root?output_:source_,&sourceBounds)!=FALSE &&
                    (!root || !IsIconic(output_));
                {
                    std::lock_guard guard(mutex_);
                    if(!wgc) {
                        int w=sized ? sourceBounds.right : 0,h=sized ? sourceBounds.bottom : 0;
                        if(w>0 && h>0) ValidateSize(w,h);
                        if(w!=captureStatus_.width || h!=captureStatus_.height) {
                            ++captureStatus_.extentRevision;
                            captureStatus_.width=w;captureStatus_.height=h;
                            if(root)InvalidateRootLocked();
                            captureStatus_.frameQpcMs=0;
                            captureStatus_.acceptedMapping=0;
                            if(geometry_.mapping) {
                                if (!geometry_.held) InvalidateGapAnchorLocked(QpcMs());
                                geometry_.held=true;
                            }
                        }
                    }
                    if(root) {
                        observedRoot=rootRevision_;
                        const int cw=captureStatus_.width,ch=captureStatus_.height;
                        if(active_ && devHeight_>0 && cw>0 && ch>0 && !captureStatus_.acceptedMapping) {
                            ViewportGeometryState next{};
                            if(!ViewportGeometryState::TryBuildTransaction(geometry_,0,0,cw,ch,0,0,cw,ch,
                                    cw,ch,rootFence_,true,next))throw hresult_error(E_INVALIDARG,L"GPU root viewport rejected");
                            next.mapping=observedRoot;
                            if(geometry_.held!=next.held)InvalidateGapAnchorLocked(QpcMs());
                            geometry_=next;captureStatus_.acceptedMapping=next.mapping;
                            gpu->ResetDeadline();
                        }
                    }
                    const auto& g=geometry_;
                    const bool sameBounds=g.clientWidth==sourceBounds.right && g.clientHeight==sourceBounds.bottom;
                    layout={g.CroppedWidth(),g.CroppedHeight(),g.clientWidth,g.clientHeight,g.clientOffsetX,g.clientOffsetY,
                        g.notBefore,!g.held && g.mapping && g.mapping==captureStatus_.acceptedMapping &&
                        g.captureWidth==captureStatus_.width && g.captureHeight==captureStatus_.height && sized && sameBounds};
                    if(!wgc)layout.renderHeight=devHeight_;
                }
                const double now=QpcMs();
                if(gpu) {
                    directFresh=gpu->Take(device.get(),context.get(),layout,now,frameQpcMs,directStamp,counters,texture,srv,root);
                    if(trace)trace->Taken(now,QpcMs());
                } else directFresh=direct.ObserveVisual(textureName,layout,now,frameQpcMs,directStamp,counters);
            }
            Direct3D11CaptureFrame frame{nullptr};
            if(pacing)pacing->BeforeTake();
            if(wgc) frame=pool.TryGetNextFrame();
            uint64_t drained=0;
            if(frame) {
                for(int i=0;i<2;++i) {
                    auto newer=pool.TryGetNextFrame();
                    if(!newer)break;
                    frame.Close();frame=newer;++drained;
                }
            }
            const double takenAt=pacing && frame ? QpcMs() : 0.;
            if(pacing)pacing->Drained(drained);
            if(frame) counters.wgcFrames+=1+drained;
            double incomingQpcMs=frame ? static_cast<double>(frame.SystemRelativeTime().count())/10000.0 : 0;
            auto content=frame ? frame.ContentSize() : decltype(size){};
            bool hasExtent=content.Width>0 && content.Height>0;
            if(frame && hasExtent)ValidateSize(content.Width,content.Height);
            bool held,textureStale,retryPresent;
            bool admittedGapActive = false;
            uint64_t generation,extentRevision,mapping,admittedGapEpoch = 0;
            {
                std::lock_guard guard(mutex_);
                sourceCounters_=counters;
                if(root && (!active_ || observedRoot!=rootRevision_)) {
                    layout.admitted=false;
                    directFresh=false;
                }
                if(frame) {
                    if(content.Width!=captureStatus_.width || content.Height!=captureStatus_.height) {
                        ++captureStatus_.extentRevision;
                        captureStatus_.width=content.Width;captureStatus_.height=content.Height;
                        captureStatus_.acceptedMapping=0;
                        if(geometry_.mapping) {
                            if (!geometry_.held) InvalidateGapAnchorLocked(QpcMs());
                            geometry_.held=true;
                        }
                    }
                    captureStatus_.frameQpcMs=incomingQpcMs;
                    ++captureStatus_.observedFrames;
                } else if(directFresh) {
                    captureStatus_.frameQpcMs=directStamp;
                    ++captureStatus_.observedFrames;
                }
                generation=captureStatus_.generation;extentRevision=captureStatus_.extentRevision;
                mapping=captureStatus_.acceptedMapping;held=geometry_.held;
                admittedGapActive = active_.load() && !held;
                admittedGapEpoch = gapEpoch_;
                textureStale=geometry_.mapping && (!mapping || textureGeneration!=generation ||
                    textureExtentRevision!=extentRevision || textureMapping!=mapping || frameQpcMs<geometry_.notBefore);
                retryPresent=mapping && captureStatus_.presentedMapping!=mapping;
                if(shakeEngine_.NeedsFrame())shakeEngine_.Expire(QpcMs()/1000.0);
                shakeNeedsFrame=shakeEngine_.NeedsFrame();
            }
            if(frame && !hasExtent) { frame.Close(); continue; }
            // Item.Size seeds a new pool. Only actual frames resize it afterwards.
            if(frame && (content.Width!=size.Width || content.Height!=size.Height)) {
                frame.Close();
                resizePool(content);
                continue;
            }
            const bool fresh=directFresh || static_cast<bool>(frame);
            // A stale/merged hint never earns an extra animation redraw.
            // Re-enter the single gate after releasing the presentation lock.
            const bool suppress=arrival && !fresh && trace->EarlyAttempt() && !grabRequested_;
            if(held || (!fresh && textureStale) || (gpu && !layout.admitted) || suppress) {
                if(frame)frame.Close();
                if(grabRequested_.load())ServiceGrab(device.get(),context.get(),nullptr,0,0);
                if(!suppress || held)previousTimingPresent=0;
                if (held) {
                    std::lock_guard guard(mutex_);
                    InvalidateGapAnchorLocked(QpcMs());
                }
                presentation.unlock();
                if(trace) {
                    trace->Idle(QpcMs(),held || !layout.admitted,layout.admitted && counters.reason==DevVisualSource::Waiting);
                    if(arrival)continue;
                }
                std::unique_lock lock(waitMutex_);
                const double idleAt=(pacing || trace)?QpcMs():0.;
                wake_.wait_for(lock,std::chrono::milliseconds(root && layout.admitted?3:100),[this,observedWake] {return stop_.load() || wakeVersion_.load()!=observedWake;});
                if(pacing)pacing->Idle(QpcMs()-idleAt,true);
                if(trace)trace->Waited(QpcMs()-idleAt);
                continue;
            }
            RECT client{}; GetClientRect(output_, &client);
            if(root && (client.right!=sourceBounds.right || client.bottom!=sourceBounds.bottom || IsIconic(output_))) {
                std::lock_guard guard(mutex_);InvalidateRootLocked();continue;
            }
            const bool sourceTagNeedsFrame = sourceTagRequested_.load() || frameTagSampler.Pending();
            const bool rawIdle=!sourceSerial || (!retryPresent && !directFxPending && outputW==client.right && outputH==client.bottom
                && appliedHudVersion==observedHudVersion);
            if (!fresh && (visualOnly ? rawIdle : (!texture || (!retryPresent && !shakeNeedsFrame && appliedPostprocess==postprocessVersion && !feedbackHistory.Pending()
                    && appliedMode == mode_.load() && !proofRequested_ && !grabRequested_
                    && outputW == client.right && outputH == client.bottom && appliedSettings==settingsVersion
                    && appliedSharpness==sharpness_.load() && appliedLut==lutVersion
                    && appliedWeather==weatherVersion && !weatherOn
                    && appliedAtmosphere==atmosphereVersion && !atmosphereOn
                    && appliedBullet==bulletVersion && appliedBulletAtlas==bulletAtlasObserved
                    && appliedRay==rayVersion && appliedFx==fxVersion && appliedFxAtlas==fxAtlasVersion
                    && !sourceTagNeedsFrame
                    && sceneGpu.version==observedSceneLightVersion && appliedHudVersion==observedHudVersion && vision[0]==0)))) {
                previousTimingPresent=0;
                presentation.unlock();
                if(trace) {
                    trace->Idle(QpcMs(),false,layout.admitted && counters.reason==DevVisualSource::Waiting);
                    if(arrival)continue;
                }
                std::unique_lock lock(waitMutex_);
                // Shared slots have no event; the normal frame limiter above
                // still bounds this poll when no native animation is running.
                const double idleAt=(pacing || trace)?QpcMs():0.;
                wake_.wait_for(lock,std::chrono::milliseconds(textureName.empty()?100:3),[this,observedWake] { return stop_.load() || wakeVersion_.load()!=observedWake; });
                if(pacing)pacing->Idle(QpcMs()-idleAt,false);
                if(trace)trace->Waited(QpcMs()-idleAt);
                continue;
            }
            uint64_t measuredHudEpoch=hudCostSampling_.load()?hudCostEpoch_.load():0;
            auto presentationWake=PresentationWakeReason::Other;
            if(measuredHudEpoch) {
                // Classify the states at the idle gate, before applying any new versions.
                const bool onlyFrozenPresence=!fresh && !retryPresent && !shakeNeedsFrame && appliedPostprocess==postprocessVersion
                    && !feedbackHistory.Pending() && appliedMode==mode_.load() && !proofRequested_ && !grabRequested_
                    && outputW==client.right && outputH==client.bottom && appliedSettings==settingsVersion
                    && appliedSharpness==sharpness_.load() && appliedLut==lutVersion
                    && appliedWeather==weatherVersion && !weatherOn && appliedAtmosphere==atmosphereVersion && !atmosphereOn
                    && appliedBullet==bulletVersion && appliedBulletAtlas==bulletAtlasObserved && appliedRay==rayVersion
                    && appliedFx==fxVersion && appliedFxAtlas==fxAtlasVersion
                    && sceneGpu.version==observedSceneLightVersion && appliedHudVersion==observedHudVersion
                    && vision[0]==0 && (bulletsOn || rayFrame.count>0 || fxOn);
                if(onlyFrozenPresence && !sourceTagNeedsFrame) presentationWake=PresentationWakeReason::FrozenPresenceOnly;
                else if(fresh) presentationWake=PresentationWakeReason::FreshSource;
                else if(shakeNeedsFrame) presentationWake=PresentationWakeReason::Shake;
                else if(appliedHudVersion!=observedHudVersion) presentationWake=PresentationWakeReason::HudVersion;
            }
            double start = QpcMs();
            if(directFresh) {
                if(root)texturePts=gpu->SelectedPts();
                textureW=layout.w;textureH=layout.h;frameQpcMs=directStamp;
                textureGeneration=generation;textureExtentRevision=extentRevision;textureMapping=mapping;
                ++sourceSerial;
            } else if (frame) {
                auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
                com_ptr<ID3D11Texture2D> sourceTexture;
                check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D), sourceTexture.put_void()));
                D3D11_TEXTURE2D_DESC sourceDesc{}; sourceTexture->GetDesc(&sourceDesc);
                // Resize notifications may precede a full-size backing texture. Drop that frame.
                if (content.Width > static_cast<int>(sourceDesc.Width) || content.Height > static_cast<int>(sourceDesc.Height)) {
                    sourceTexture = nullptr; access = nullptr; frame.Close();
                    resizePool(content);
                    continue;
                }
                if (sourceDesc.Format != DXGI_FORMAT_B8G8R8A8_UNORM || sourceDesc.SampleDesc.Count != 1)
                    throw hresult_error(E_INVALIDARG, L"Unexpected capture texture format");
                RECT crop; double cropNotBefore; int cropCapW = 0, cropCapH = 0;
                { std::lock_guard guard(mutex_); crop=geometry_.crop; cropNotBefore=geometry_.notBefore; cropCapW=geometry_.captureWidth; cropCapH=geometry_.captureHeight; }
                // Keep the last swapchain image until a frame newer than the source
                // resize is available. Never crop a queued old frame with new geometry.
                if (incomingQpcMs<cropNotBefore) {
                    sourceTexture=nullptr; access=nullptr; frame.Close();
                    InvalidateRect(source_,nullptr,FALSE);
                    continue;
                }
                if (crop.right == 0) crop = {0,0,content.Width,content.Height};
                if ((cropCapW > 0 && (content.Width != cropCapW || content.Height != cropCapH))
                    || crop.right > content.Width || crop.bottom > content.Height) {
                    sourceTexture = nullptr; access = nullptr; frame.Close();
                    InvalidateRect(source_,nullptr,FALSE);
                    continue;
                }
                frameQpcMs=incomingQpcMs;
                int croppedWidth = crop.right-crop.left, croppedHeight = crop.bottom-crop.top;
                if (textureW != croppedWidth || textureH != croppedHeight) {
                    ID3D11ShaderResourceView* empty = nullptr; context->PSSetShaderResources(0, 1, &empty);
                    srv = nullptr; texture = nullptr;
                    D3D11_TEXTURE2D_DESC td{}; td.Width = croppedWidth; td.Height = croppedHeight;
                    td.MipLevels = 1; td.ArraySize = 1; td.Format = sourceDesc.Format; td.SampleDesc.Count = 1;
                    td.Usage = D3D11_USAGE_DEFAULT; td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
                    check_hresult(device->CreateTexture2D(&td, nullptr, texture.put()));
                    check_hresult(device->CreateShaderResourceView(texture.get(), nullptr, srv.put()));
                    textureW = croppedWidth; textureH = croppedHeight;
                }
                D3D11_BOX box{static_cast<UINT>(crop.left),static_cast<UINT>(crop.top),0,static_cast<UINT>(crop.right),static_cast<UINT>(crop.bottom),1};
                context->CopySubresourceRegion(texture.get(), 0, 0, 0, 0, sourceTexture.get(), 0, &box);
                // Release WGC pool frame promptly. Commands on this one immediate context are ordered.
                sourceTexture = nullptr; access = nullptr; frame.Close();
                textureGeneration=generation;textureExtentRevision=extentRevision;textureMapping=mapping;
                ++counters.wgcConsumed;++sourceSerial;
                if(pacing)pacing->Accepted(takenAt);
            }
            int w = client.right, h = client.bottom;
            if (w <= 0 || h <= 0 || IsIconic(output_)) {
                std::this_thread::sleep_for(std::chrono::milliseconds(16)); continue;
            }
            ValidateSize(w, h);
            if (outputW != w || outputH != h) {
                context->OMSetRenderTargets(0, nullptr, nullptr); rtv = nullptr;
                resetShakeStage(true,true);
                check_hresult(swap->ResizeBuffers(2, w, h, DXGI_FORMAT_B8G8R8A8_UNORM, 0));
                com_ptr<ID3D11Texture2D> back;
                check_hresult(swap->GetBuffer(0, __uuidof(ID3D11Texture2D), back.put_void()));
                check_hresult(device->CreateRenderTargetView(back.get(), nullptr, rtv.put()));
                outputW = w; outputH = h;
            }
            int mode = mode_.load();
            if (mode != appliedMode || settingsVersion != appliedSettings) {
                if (!custom) settings = ColorMode(mode);
                context->UpdateSubresource(constants.get(), 0, nullptr, &settings, 0, 0);
                appliedMode = mode; appliedSettings=settingsVersion;
            }
            // lut-set-v1：版本变化才触碰 GPU（建纹理一次性，之后 UpdateSubresource 整块覆盖）。
            if (lutVersion != appliedLut) {
                if (lutEnabled) {
                    if (!lutTexture) {
                        D3D11_TEXTURE3D_DESC ld{}; ld.Width=LutSize; ld.Height=LutSize; ld.Depth=LutSize;
                        ld.MipLevels=1; ld.Format=DXGI_FORMAT_R8G8B8A8_UNORM;
                        ld.Usage=D3D11_USAGE_DEFAULT; ld.BindFlags=D3D11_BIND_SHADER_RESOURCE;
                        check_hresult(device->CreateTexture3D(&ld, nullptr, lutTexture.put()));
                        check_hresult(device->CreateShaderResourceView(lutTexture.get(), nullptr, lutSrv.put()));
                    }
                    context->UpdateSubresource(lutTexture.get(), 0, nullptr, lutWork.get(),
                        LutSize*4, LutSize*LutSize*4);
                }
                lutActive = lutEnabled && lutSrv != nullptr;
                appliedLut = lutVersion;
            }
            // The pacing wait and WGC dequeue may span an AS2 F packet. Sample
            // its camera and the newest bullet snapshot immediately before
            // drawing; the loop-head copy could be one presented frame behind.
            std::shared_ptr<std::vector<uint8_t>> atlasPixels;int atlasW=0,atlasH=0;
            std::shared_ptr<std::vector<uint8_t>> bulletPixels;int bulletW=0,bulletH=0;uint64_t bulletAtlasVersion=0;
            uint64_t lightCaptureGeneration=0;
            bool bulletHistoryChanged=false;
            std::shared_ptr<const MapAtlas> mapAtlas;
            uint64_t mapScene=0;
            { std::lock_guard guard(mutex_);
                lightCaptureGeneration=captureStatus_.generation;
                mapScene=mapScene_;
                if(mapScene)mapAtlas=mapAtlas_;
                // Keep the weather state/style and their version together. This
                // snapshot follows capture selection under presentationMutex_, so
                // a host repaint fence cannot present a new frame with a weather
                // budget copied before the host submitted that complete target.
                weather=weather_;weatherStyle=weatherStyle_;
                weatherCamera=weatherCamera_; weatherVersion=weatherVersion_;
                weatherOn=weather.type!=0 && weather.intensity>0.f && weather.quality<3
                    && weatherStyle.type==weather.type && weatherStyle.count>0 && texture;
                // Snapshot copies move metadata + count live records only. Draws
                // index params[0..count) and uploads zero-pad the last cbuffer
                // batch, so stale tail bytes need no clearing.
                if (bulletVersion_!=appliedBullet) {
                    if (bulletStylesVersion_!=bulletStylesVersion) {
                        bulletStyles=bulletStyles_;
                        bulletStylesVersion=bulletStylesVersion_;
                    }
                    bulletFrame=bulletLatest_;
                    if(bulletFrame->version>appliedBulletSnapshot) {
                        bulletSyncStats_.coalescedVersions+=bulletFrame->version-appliedBulletSnapshot-1;
                        appliedBulletSnapshot=bulletFrame->version;
                    }
                    bulletHistory=bulletHistory_;appliedBullet=bulletVersion_;bulletHistoryChanged=true; }
                if(fxVersion_!=appliedFx) {
                    if(fxFrame.count!=fxFrame_.count || (fxFrame_.count>0
                        && std::memcmp(fxFrame.params,fxFrame_.params,static_cast<size_t>(fxFrame_.count)*64)!=0))
                        fxItemsDirty=true;
                    fxFrame.cameraX=fxFrame_.cameraX;fxFrame.cameraY=fxFrame_.cameraY;fxFrame.cameraScale=fxFrame_.cameraScale;
                    appliedSpriteVersion=directSpriteVersion_;spriteChangedAt=directSpriteTime_;
                    fxFrame.impacts=fxFrame_.impacts;fxFrame.blood=fxFrame_.blood;
                    fxFrame.count=fxFrame_.count;fxFrame.casings=fxFrame_.casings;fxFrame.lightCount=fxFrame_.lightCount;
                    fxFrame.maximumLightResponse=fxFrame_.maximumLightResponse;
                    if(fxFrame.lightCount>0)std::memcpy(fxFrame.lights,fxFrame_.lights,static_cast<size_t>(fxFrame.lightCount)*64);
                    if(fxFrame.count>0)std::memcpy(fxFrame.params,fxFrame_.params,static_cast<size_t>(fxFrame.count)*64);
                    appliedFx=fxVersion_; }
                if(rayVersion_!=appliedRay) {
                    rayFrame.cameraX=rayFrame_.cameraX;rayFrame.cameraY=rayFrame_.cameraY;
                    rayFrame.cameraScale=rayFrame_.cameraScale;rayFrame.count=rayFrame_.count;
                    if(rayFrame.count>0)std::memcpy(rayFrame.params,rayFrame_.params,static_cast<size_t>(rayFrame.count)*128);
                    appliedRay=rayVersion_; }
                fxAtlasVersion=fxAtlasVersion_;
                if(fxAtlasVersion!=appliedFxAtlas) { atlasPixels=fxAtlas_;atlasW=fxAtlasW_;atlasH=fxAtlasH_; }
                bulletAtlasVersion=bulletAtlasVersion_;
                if(bulletAtlasVersion!=appliedBulletAtlas) { bulletPixels=bulletAtlas_;bulletW=bulletAtlasW_;bulletH=bulletAtlasH_; }
            }
            if(atlasPixels) {
                D3D11_TEXTURE2D_DESC desc{};desc.Width=atlasW;desc.Height=atlasH;desc.MipLevels=1;desc.ArraySize=1;
                desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;desc.SampleDesc.Count=1;desc.Usage=D3D11_USAGE_IMMUTABLE;
                desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
                D3D11_SUBRESOURCE_DATA pixels{atlasPixels->data(),static_cast<UINT>(atlasW*4),0};
                fxSrv=nullptr;fxTexture=nullptr;
                check_hresult(device->CreateTexture2D(&desc,&pixels,fxTexture.put()));
                check_hresult(device->CreateShaderResourceView(fxTexture.get(),nullptr,fxSrv.put()));
                appliedFxAtlas=fxAtlasVersion;fxReadyVersion_=appliedFxAtlas;
            }
            if(bulletPixels) {
                D3D11_TEXTURE2D_DESC desc{};desc.Width=bulletW;desc.Height=bulletH;desc.MipLevels=1;desc.ArraySize=1;
                desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;desc.SampleDesc.Count=1;desc.Usage=D3D11_USAGE_IMMUTABLE;
                desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
                D3D11_SUBRESOURCE_DATA pixels{bulletPixels->data(),static_cast<UINT>(bulletW*4),0};
                bulletSrv=nullptr;bulletTexture=nullptr;
                check_hresult(device->CreateTexture2D(&desc,&pixels,bulletTexture.put()));
                check_hresult(device->CreateShaderResourceView(bulletTexture.get(),nullptr,bulletSrv.put()));
                appliedBulletAtlas=bulletAtlasVersion;bulletAtlasReady_=appliedBulletAtlas;
            }
            if(measuredHudEpoch) {
                // Admit the sample before creating/issuing queries. Disabling
                // diagnostics can then drain every already-admitted sample.
                std::lock_guard guard(mutex_);
                if(hudCostSampling_ && measuredHudEpoch==hudCostEpoch_) ++hudCostStats_.started;
                else measuredHudEpoch=0;
            }
            const bool measureHudGpu=measuredHudEpoch
                && hudCostSampler.Begin(device.get(),context.get(),measuredHudEpoch,recordHudGpuCost);
            int clientOffX=0,clientOffY=0,fullClientW=textureW,fullClientH=textureH;
            if(!gpu) { std::lock_guard guard(mutex_);
                geometry_.ResolveClientForTexture(textureW,textureH,clientOffX,clientOffY,fullClientW,fullClientH);
            }
            float scale = std::min(static_cast<float>(w)/fullClientW, static_cast<float>(h)/fullClientH);
            float clientLeft = (w-fullClientW*scale)/2.f, clientTop = (h-fullClientH*scale)/2.f;
            D3D11_VIEWPORT viewport{clientLeft+clientOffX*scale, clientTop+clientOffY*scale, textureW*scale, textureH*scale, 0, 1};
            // The captured Flash client can itself contain showAll bars. Native
            // world coordinates belong to the centered logical 1024x576 stage,
            // not to that client rectangle. Keep both transforms explicit.
            float stageScale=std::min(static_cast<float>(fullClientW)/1024.f,static_cast<float>(fullClientH)/576.f)*scale;
            D3D11_VIEWPORT contentViewport{clientLeft+(fullClientW*scale-1024.f*stageScale)/2.f,
                clientTop+(fullClientH*scale-576.f*stageScale)/2.f,1024.f*stageScale,576.f*stageScale,0,1};
            if(gpu) {
                // RGBA is the bare stage (including DRS rounding), never the
                // input HWND. Fit exactly once, independently of source pixels.
                stageScale=std::min(w/1024.f,h/576.f);
                viewport=contentViewport=D3D11_VIEWPORT{(w-1024.f*stageScale)/2.f,(h-576.f*stageScale)/2.f,
                    1024.f*stageScale,576.f*stageScale,0.f,1.f};
            }
            bool lightDrawn=false,lightCacheHit=false;
            uint64_t fxUploads=0;
            int32_t shakeDx=0,shakeDy=0;
            bool useShakeStage=false;
            WorldShakeStage::AllocationSample shakeAllocation;
            uint64_t bulletDraws=0,bulletUploads=0,rayDraws=0,rayUploads=0;
            PresentGeometryContext presentGeo{w,h,contentViewport,
                WorldShakeStage::ContentPixels(contentViewport,w,h),0,0};
            bool proof = proofRequested_.exchange(false);
            auto drawFx=[&](int first,int count,bool useGradeLut) {
                if(count<=0 || !fxSrv || proof) return;
                float fp[8]{fxFrame.cameraX,fxFrame.cameraY,fxFrame.cameraScale,useGradeLut?1.f:0.f,
                    static_cast<float>(first),visualOnly?1.f:0.f,0,0};
                context->UpdateSubresource(fxParams.get(),0,nullptr,fp,0,0);
                if(fxItemsDirty) {
                    context->UpdateSubresource(fxItems.get(),0,nullptr,fxFrame.params,0,0);
                    fxItemsDirty=false;++fxUploads;
                }
                context->VSSetShader(fxVs.get(),nullptr,0);context->PSSetShader(fxPs.get(),nullptr,0);
                auto params=fxParams.get(),items=fxItems.get();auto sampler=fxSampler.get();auto resource=fxSrv.get();
                context->VSSetConstantBuffers(1,1,&params);context->PSSetConstantBuffers(1,1,&params);
                context->VSSetConstantBuffers(2,1,&items);context->PSSetShaderResources(2,1,&resource);
                context->PSSetSamplers(2,1,&sampler);context->OMSetBlendState(fxBlend.get(),nullptr,0xffffffff);
                context->Draw(count*6,0);context->OMSetBlendState(nullptr,nullptr,0xffffffff);
            };
            bool spritesDrawn=false;
            uint64_t proofPixels=0,invalidPremul=0;
            if(visualOnly) {
                // WebView2 owns the world and bullets. Composite only F6 sprites
                // below the HUD, in atlas order and the same stage viewport.
                proof=false;
                contentRequested_.store(false);
                auto back=rtv.get();
                    // HudRasterGpu inherits the geometry state normally primed by the world draw.
                    context->RSSetState(raster.get());
                    context->IASetInputLayout(nullptr);
                    context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
                    const float transparent[4]{};
                    context->ClearRenderTargetView(back,transparent);
                context->OMSetRenderTargets(1,&back,nullptr);
                if(directFxDraw && fxFrame.count>0 && fxSrv) {
                    context->RSSetViewports(1,&contentViewport);
                    drawFx(0,fxFrame.count,false);
                    spritesDrawn=true;
                    ID3D11ShaderResourceView* empty=nullptr;
                    context->PSSetShaderResources(2,1,&empty);
                    // Opt-in diagnostic only. Nothing but sprites has touched the
                    // cleared target; never read back in a performance run.
                    if(directFxProof && proofAttempts<3) {
                        ++proofAttempts;
                        try {
                            InspectDirectFx(device.get(),context.get(),back,proofPixels,invalidPremul);
                            std::lock_guard guard(mutex_);
                            ++directFxStats_.proofReads;++stats_.cpuReadbacks;
                        } catch(...) {
                            std::lock_guard guard(mutex_);++directFxStats_.proofErrors;
                        }
                    }
                }
                if(measureHudGpu)hudCostSampler.BeforeShakeBlit(context.get());
            } else { // Full world pipeline
            int syncIdentity[4]{bulletFrame->ordinaryEpoch,bulletFrame->ordinaryFrame,bulletFrame->chainEpoch,bulletFrame->chainFrame};
            bool syncActive=!proof && bulletFrame->ordinaryEpoch>=0 && bulletFrame->ordinaryFrame>=0
                && bulletFrame->chainEpoch>=0 && bulletFrame->chainFrame>=0;
            std::array<FrameCameraHistoryEntry,BulletHistoryCap> camHistory{};
            size_t camHistoryCount=0;
            for(auto it=bulletHistory.rbegin();it!=bulletHistory.rend() && camHistoryCount<BulletHistoryCap;++it) {
                const auto& s=*it;
                camHistory[camHistoryCount++]={s->ordinaryEpoch,s->ordinaryFrame,s->chainEpoch,s->chainFrame,
                    s->cameraX,s->cameraY,s->cameraScale};
            }
            frameSync.SetCameraHistory(camHistory.data(),camHistoryCount);
            frameSync.UpdateParams(context.get(),syncIdentity,textureW,textureH,contentViewport,syncActive,!proof,
                clientOffX,clientOffY,fullClientW,fullClientH);
            // Diagnostic work is explicitly requested by a reader, rate limited,
            // and asynchronous. A slow query never blocks world presentation.
            try {
                ProbeBulletSourceStats sampled{};
                if(frameTagSampler.Poll(context.get(),start,sampled)) {
                    std::lock_guard guard(mutex_);bulletSourceStats_=sampled;++stats_.cpuReadbacks;
                }
                if(sourceTagRequested_ && !frameTagSampler.Pending() && start-lastTagRequestMs>=1000) {
                    sourceTagRequested_=false;lastTagRequestMs=start;
                    std::vector<FrameTagCandidate> candidates;candidates.reserve(bulletHistory.size());
                    for(const auto& s:bulletHistory)candidates.push_back({s->ordinaryEpoch,s->ordinaryFrame,s->chainEpoch,s->chainFrame,
                        static_cast<uint32_t>(s->items.size()/8)});
                    frameTagSampler.Begin(device.get(),context.get(),vs.get(),raster.get(),srv.get(),textureW,textureH,frameQpcMs,std::move(candidates));
                }
            } catch(...) {
                frameTagSampler.Abandon();sourceTagRequested_=false;
                std::lock_guard guard(mutex_);bulletSourceStats_.status=8;
            }
            bool nightOn=vision[0]==1 && !proof;
            bool gradeLutActive=lutActive && !nightOn;
            bool lightsOn=!proof && fxFrame.lightCount>0 && fxFrame.maximumLightResponse>0;
            uint64_t sceneVersion;
            {std::lock_guard guard(mutex_);sceneVersion=sceneLightVersion_;if(sceneVersion!=sceneGpu.version)sceneSnapshot=sceneLights_;}
            bool sceneRebuilt=sceneGpu.Prepare(sceneSnapshot,sceneVersion),sceneOn=sceneGpu.Bind(!proof);
            {std::lock_guard guard(mutex_);sceneLightStats_.builds+=sceneRebuilt?1:0;sceneLightStats_.cacheHits+=sceneOn && !sceneRebuilt?1:0;
                sceneLightStats_.width=sceneGpu.width;sceneLightStats_.height=sceneGpu.height;}
            float palette[3]{1,1,1};
            // Production uses LUT only for ambient "光照". Direct gunfire must not
            // inherit its blue darkness; night vision uses the separate matrix path.
            if((lightsOn || sceneOn) && !lutActive && !nightOn) {
                Settings grade=custom?settings:ColorMode(mode);
                const float* rows[]{grade.r,grade.g,grade.b};
                for(int c=0;c<3;c++)palette[c]=std::pow(std::clamp(rows[c][0]+rows[c][1]+rows[c][2]+rows[c][3]+grade.offset[c],0.f,1.f),1.f/std::max(grade.offset[3],.001f));
                float peak=std::max(.001f,std::max(palette[0],std::max(palette[1],palette[2])));
                for(float& value:palette)value/=peak;
            }
            float lp[16]{contentViewport.TopLeftX,contentViewport.TopLeftY,contentViewport.Width,contentViewport.Height,
                fxFrame.cameraX,fxFrame.cameraY,fxFrame.cameraScale,0,
                lightsOn || sceneOn?1.f:0.f,std::max(fxFrame.maximumLightResponse,sceneOn?sceneGpu.response:0.f),lightsOn?1.f:0.f,0,palette[0],palette[1],palette[2],0};
            context->UpdateSubresource(lightParams.get(),0,nullptr,lp,0,0);
            auto lightBuffer=lightParams.get();context->VSSetConstantBuffers(4,1,&lightBuffer);context->PSSetConstantBuffers(4,1,&lightBuffer);
            ID3D11ShaderResourceView* syncPointSource=srv.get();
            context->VSSetShaderResources(9,1,&syncPointSource);context->PSSetShaderResources(9,1,&syncPointSource);
            ID3D11ShaderResourceView* noLight=nullptr;context->PSSetShaderResources(3,1,&noLight);
            context->RSSetState(raster.get());
            context->IASetInputLayout(nullptr); context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            bool rebuildLight=lightsOn && (!lightCacheValid || (syncActive && (fresh || bulletHistoryChanged))
                || cachedLightCount!=fxFrame.lightCount
                || cachedLightGeneration!=lightCaptureGeneration
                || std::memcmp(cachedLightParams,lp,sizeof(lp))!=0
                || std::memcmp(cachedLights,fxFrame.lights,static_cast<size_t>(fxFrame.lightCount)*64)!=0);
            if(rebuildLight) {
                auto target=lightTarget.get();context->OMSetRenderTargets(1,&target,nullptr);
                const float transparent[]{0,0,0,0};context->ClearRenderTargetView(target,transparent);
                D3D11_VIEWPORT lv{0,0,static_cast<float>(LightFieldW),static_cast<float>(LightFieldH),0,1};
                context->RSSetViewports(1,&lv);
                context->UpdateSubresource(lightItems.get(),0,nullptr,fxFrame.lights,0,0);
                auto items=lightItems.get();context->VSSetConstantBuffers(5,1,&items);
                context->VSSetShader(lightVs.get(),nullptr,0);context->PSSetShader(lightPs.get(),nullptr,0);
                context->OMSetBlendState(lightBlend.get(),nullptr,0xffffffff);
                context->Draw(fxFrame.lightCount*6,0);context->OMSetBlendState(nullptr,nullptr,0xffffffff);
                std::memcpy(cachedLightParams,lp,sizeof(lp));
                std::memcpy(cachedLights,fxFrame.lights,static_cast<size_t>(fxFrame.lightCount)*64);
                cachedLightCount=fxFrame.lightCount;cachedLightGeneration=lightCaptureGeneration;
                lightCacheValid=true;lightDrawn=true;
            }
            else if(lightsOn) lightCacheHit=true;
            else lightCacheValid=false;
            float imageScale=std::max(viewport.Width/textureW,viewport.Height/textureH);
            float adjustedCas=casFixed ? casStrength : std::clamp(casStrength+.08f*std::clamp(imageScale-1.f,0.f,1.f),0.f,1.f);
            postprocessWork.casEnabled=casOn && !proof?1u:0u;
            postprocessWork.appliedSharpness=postprocessWork.casEnabled?adjustedCas:0;
            postprocessWork.inputScale=imageScale;
            casStageWork.requestedStage=static_cast<uint32_t>(casStage);
            // Larger magnification amortizes a source pass. Near 1:1, use a
            // source-pixel CAS neighborhood in the existing world pass instead.
            bool sourceNeighborhood=postprocessWork.casEnabled && casStage==1
                && imageScale>=1.f && imageScale<1.5f;
            auto resource=casSource.Apply(device.get(),context.get(),vs.get(),srv.get(),textureW,textureH,
                postprocessWork.casEnabled && casStage==1 && imageScale>=1.5f,fresh,adjustedCas,casStageWork);
            if(sourceNeighborhood)casStageWork.appliedStage=2;
            {
                std::lock_guard guard(mutex_);
                if(shakeEngine_.NeedsFrame())shakeEngine_.Sample(QpcMs()/1000.0,stageScale,shakeDx,shakeDy);
            }
            D3D11_RECT shakeSamples{};
            if(!proof && (shakeDx!=0 || shakeDy!=0)) {
                shakeSamples=WorldShakeStage::SamplePixels(contentViewport,viewport,w,h);
                if(shakeSamples.left<shakeSamples.right && shakeSamples.top<shakeSamples.bottom) {
                    useShakeStage=shakeStage.EnsureOutputSize(device.get(),w,h,measuredHudEpoch?&shakeAllocation:nullptr);
                    std::lock_guard guard(mutex_);
                    shakeHealthy_=useShakeStage;shakeRtBytes_=shakeStage.Bytes();
                    if(!useShakeStage)shakeEngine_.Clear();
                }
            }
            if(!useShakeStage)shakeDx=shakeDy=0;
            presentGeo.shakeDx=shakeDx;presentGeo.shakeDy=shakeDy;
            com_ptr<ID3D11Texture2D> back;
            if(!useShakeStage)check_hresult(swap->GetBuffer(0,__uuidof(ID3D11Texture2D),back.put_void()));
            auto worldTexture=useShakeStage?shakeStage.Texture():back.get();
            auto target=useShakeStage?shakeStage.Target():rtv.get();
            context->OMSetRenderTargets(1,&target,nullptr);
            const float black[]{0,0,0,1};context->ClearRenderTargetView(target,black);
            context->RSSetViewports(1,&viewport);
            auto field=lightsOn?lightResource.get():nullptr;auto fieldSampler=fxSampler.get();
            context->PSSetShaderResources(3,1,&field);context->PSSetSamplers(3,1,&fieldSampler);
            context->VSSetShader(vs.get(), nullptr, 0); context->PSSetShader(ps.get(), nullptr, 0);
            auto sampling = sampler.get(); auto buffer = nightOn?neutralConstants.get():constants.get();
            context->PSSetShaderResources(0,1,&resource); context->PSSetSamplers(0,1,&sampling); context->PSSetConstantBuffers(0,1,&buffer);
            ID3D11ShaderResourceView* lutResource = lutActive ? lutSrv.get() : nullptr;
            context->PSSetShaderResources(1,1,&lutResource);
            auto lutSamp = lutSampler.get(); context->PSSetSamplers(1,1,&lutSamp);
            appliedSharpness=sharpness_.load();
            float samplingValues[]{1.f/textureW,1.f/textureH,appliedSharpness,gradeLutActive?1.f:0.f,
                sourceNeighborhood?1.f/textureW:1.f/viewport.Width,sourceNeighborhood?1.f/textureH:1.f/viewport.Height,
                casStageWork.appliedStage==1?0.f:static_cast<float>(postprocessWork.casEnabled),adjustedCas};
            context->UpdateSubresource(samplingConstants.get(),0,nullptr,samplingValues,0,0);
            auto samplingBuffer=samplingConstants.get(); context->PSSetConstantBuffers(1,1,&samplingBuffer);
            if (atmosphereOn && !proof) {
                double nowAtmosphereMs=QpcMs();
                float delta=lastAtmosphereDrawMs>0
                    ? std::clamp(static_cast<float>((nowAtmosphereMs-lastAtmosphereDrawMs)/1000.0),0.f,0.10f)
                    : 1.f/30.f;
                lastAtmosphereDrawMs=nowAtmosphereMs;
                atmosphereTime+=delta;
                if (atmosphereTime>8192.f) atmosphereTime-=8192.f;
            } else if (!atmosphereOn) lastAtmosphereDrawMs=0;
            float ap[16]{
                atmosphere.params[0],atmosphere.params[1],atmosphere.params[2],atmosphere.params[3],
                proof ? 0.f : static_cast<float>(atmosphere.preset),atmosphereTime,
                atmosphere.params[4],atmosphere.params[5],
                atmosphere.params[6],atmosphere.params[7],atmosphere.params[8],weatherCamera.scale,
                weatherCamera.x,weatherCamera.y,0,0
            };
            context->UpdateSubresource(atmosphereConstants.get(),0,nullptr,ap,0,0);
            auto atmosphereBuffer=atmosphereConstants.get(); context->PSSetConstantBuffers(2,1,&atmosphereBuffer);
            context->UpdateSubresource(atmosphereStyleConstants.get(),0,nullptr,atmosphereStyle.params,0,0);
            auto lookBuffer=atmosphereStyleConstants.get(); context->PSSetConstantBuffers(3,1,&lookBuffer);
            context->Draw(3,0);
            ID3D11ShaderResourceView* empty = nullptr; context->PSSetShaderResources(0,1,&empty);
            feedbackHistory.Apply(device.get(),context.get(),worldTexture,target,viewport,
                feedbackOn && !proof,fresh,frameQpcMs,QpcMs(),historyEpoch_.load(),postprocessWork);
            // Feedback used b0/t1; restore grade/LUT for the independent native FX.
            context->PSSetConstantBuffers(0,1,&buffer);
            context->PSSetShaderResources(1,1,&lutResource);
            context->PSSetSamplers(1,1,&lutSamp);
            context->RSSetViewports(1,&contentViewport);
            appliedPostprocess=postprocessVersion;
            if(mapAtlas && syncActive)
                mapGpu.Draw(device.get(),context.get(),srv.get(),*mapAtlas,bulletHistory,mapScene,gradeLutActive,mapStats_);
            // Weather overlays the graded world inside the same content viewport,
            // blended after the source pass (not pre-grade composited). The base
            // grade cbuffer and LUT resource stay bound for the weather grade.
            if (weatherOn && !proof) {
                double nowWeatherMs = QpcMs();
                float weatherDelta = lastWeatherDrawMs > 0
                    ? std::clamp(static_cast<float>((nowWeatherMs-lastWeatherDrawMs)/1000.0),0.f,0.10f)
                    : 1.f/30.f;
                lastWeatherDrawMs = nowWeatherMs;
                weatherTime += weatherDelta;
                if (weatherTime > 8192.f) weatherTime -= 8192.f;
                int rainCount=weatherStyle.count;
                if (weather.quality==1) rainCount=rainCount*5/8;
                else if (weather.quality==2) rainCount=rainCount*3/8;
                float wp[16]{weatherTime,weather.intensity,static_cast<float>(weather.type),
                    static_cast<float>(weather.seed & 0xFFFFFFu),contentViewport.Width,contentViewport.Height,static_cast<float>(rainCount),gradeLutActive?1.f:0.f,
                    weatherCamera.x,weatherCamera.y,weatherCamera.scale,weatherCamera.groundMin,
                    weatherCamera.groundMax,576.f,0,0};
                context->UpdateSubresource(weatherParams.get(),0,nullptr,wp,0,0);
                context->UpdateSubresource(weatherStyleParams.get(),0,nullptr,weatherStyle.params,0,0);
                context->VSSetShader(weatherVs.get(),nullptr,0); context->PSSetShader(weatherPs.get(),nullptr,0);
                auto weatherBuffer = weatherParams.get();
                context->VSSetConstantBuffers(1,1,&weatherBuffer); context->PSSetConstantBuffers(1,1,&weatherBuffer);
                auto weatherLookBuffer=weatherStyleParams.get();
                context->VSSetConstantBuffers(2,1,&weatherLookBuffer);context->PSSetConstantBuffers(2,1,&weatherLookBuffer);
                context->OMSetBlendState(alphaBlend.get(),nullptr,0xffffffff);
                int splashCount=weather.type==1 ? std::max(8,rainCount/2) : 0;
                context->Draw((rainCount+splashCount)*6,0);
                context->OMSetBlendState(nullptr,nullptr,0xffffffff);
            } else if (!weatherOn) lastWeatherDrawMs = 0;
            drawFx(0,fxFrame.casings,gradeLutActive);
            frameSync.UpdateParams(context.get(),syncIdentity,textureW,textureH,contentViewport,syncActive,!proof,
                clientOffX,clientOffY,fullClientW,fullClientH);
            auto syncSource=srv.get();context->VSSetShaderResources(4,1,&syncSource);
            // Bullets stay above casings and below short muzzle flashes,
            // alpha blended over world+weather+atmosphere. The base grade
            // cbuffer and LUT resource stay bound for the bullet grade.
            // All retained pictures use this composition's immutable style table.
            // Lazy upload keeps the zero-bullet path free of GPU updates.
            auto drawBulletSnapshot=[&](const BulletFrameSnapshot& snapshot,const int* identity) {
                const int itemCount=snapshot.count();
                if(itemCount==0 || bulletStyles.count==0 || !texture || proof)return;
                frameSync.UpdateParams(context.get(),identity,textureW,textureH,contentViewport,syncActive,!proof,
                    clientOffX,clientOffY,fullClientW,fullClientH);
                float bp[8]{contentViewport.Width,contentViewport.Height,gradeLutActive?1.f:0.f,static_cast<float>(itemCount),
                    snapshot.cameraX,snapshot.cameraY,snapshot.cameraScale,static_cast<float>(bulletStyles.count)};
                if(appliedBulletStylesVersion!=bulletStylesVersion) {
                    context->UpdateSubresource(bulletStyleParams.get(),0,nullptr,bulletStyles.params,0,0);
                    appliedBulletStylesVersion=bulletStylesVersion;
                }
                context->VSSetShader(bulletVs.get(),nullptr,0); context->PSSetShader(bulletPs.get(),nullptr,0);
                auto bulletBuffer=bulletParams.get();
                context->VSSetConstantBuffers(1,1,&bulletBuffer); context->PSSetConstantBuffers(1,1,&bulletBuffer);
                auto bulletStyleBuffer=bulletStyleParams.get();
                context->VSSetConstantBuffers(2,1,&bulletStyleBuffer); context->PSSetConstantBuffers(2,1,&bulletStyleBuffer);
                context->OMSetBlendState(alphaBlend.get(),nullptr,0xffffffff);
                auto bulletResource=bulletSrv.get();auto bulletSampler=fxSampler.get();
                context->PSSetShaderResources(2,1,&bulletResource);context->PSSetSamplers(2,1,&bulletSampler);
                const auto& slot=bulletGpu.Prepare(device.get(),context.get(),snapshot,bulletHistory,syncActive,bulletUploads);
                for(int offset=0,b=0;offset<itemCount;offset+=BulletBatchCap,++b) {
                    int count=std::min(BulletBatchCap,itemCount-offset);bp[3]=static_cast<float>(count);
                    context->UpdateSubresource(bulletParams.get(),0,nullptr,bp,0,0);
                    auto bulletItemBuffer=slot.batchBuffers[b].get();
                    context->VSSetConstantBuffers(3,1,&bulletItemBuffer);
                    context->Draw(count*6,0);
                    ++bulletDraws;
                }
                context->OMSetBlendState(nullptr,nullptr,0xffffffff);
            };
            if(syncActive) {
                // Each vertex shader rejects nonmatching source tags. At most one
                // immutable identity is drawn; never substitute a future/old bullet.
                for(const auto& snapshot:bulletHistory) {
                    int identity[4]{snapshot->ordinaryEpoch,snapshot->ordinaryFrame,snapshot->chainEpoch,snapshot->chainFrame};
                    drawBulletSnapshot(*snapshot,identity);
                }
            } else drawBulletSnapshot(*bulletFrame,syncIdentity);
            ID3D11ShaderResourceView* noSyncSource=nullptr;context->VSSetShaderResources(4,1,&noSyncSource);
            rayCache.Prepare(device.get(),context.get(),rayFrame,appliedRay,rayUploads);
            if(rayFrame.count>0 && texture && !proof) {
                context->VSSetShader(rayVs.get(),nullptr,0);
                auto rp=rayParams.get();
                context->VSSetConstantBuffers(1,1,&rp);context->PSSetConstantBuffers(1,1,&rp);
                auto drawRayPass=[&](int pass,const RayBucketGpu& bucket,ID3D11PixelShader* ps,ID3D11BlendState* blend) {
                    if(bucket.batchCounts.empty()) return;
                    context->PSSetShader(ps,nullptr,0);
                    context->OMSetBlendState(blend,nullptr,0xffffffff);
                    for(size_t b=0;b<bucket.batchCounts.size();++b) {
                        const int count=bucket.batchCounts[b];
                        float params[8]{contentViewport.Width,contentViewport.Height,gradeLutActive?1.f:0.f,static_cast<float>(count),
                            rayFrame.cameraX,rayFrame.cameraY,rayFrame.cameraScale,static_cast<float>(pass)};
                        context->UpdateSubresource(rayParams.get(),0,nullptr,params,0,0);
                        auto ri=bucket.batchBuffers[b].get();
                        context->VSSetConstantBuffers(2,1,&ri);context->PSSetConstantBuffers(2,1,&ri);
                        context->Draw(count*6,0);
                        ++rayDraws;
                    }
                };
                // Pass/blend pairing is unchanged: 0 flame, 1 other/tesla, 2 screen, 3 flame additive.
                drawRayPass(0,rayCache.buckets[RayBucketFlame],rayPsFlame.get(),fxBlend.get());
                drawRayPass(1,rayCache.buckets[RayBucketOther],rayCache.otherAllTesla?rayPsTesla.get():rayPsOther.get(),lightBlend.get());
                drawRayPass(2,rayCache.buckets[RayBucketScreen],rayPsScreen.get(),rayScreenBlend.get());
                drawRayPass(3,rayCache.buckets[RayBucketFlame],rayPsFlame.get(),lightBlend.get());
                context->OMSetBlendState(nullptr,nullptr,0xffffffff);
            }
            drawFx(fxFrame.casings,fxFrame.count-fxFrame.casings,gradeLutActive);
            ID3D11ShaderResourceView* emptyFx=nullptr;context->PSSetShaderResources(2,1,&emptyFx);
            context->VSSetShaderResources(9,1,&emptyFx);context->PSSetShaderResources(9,1,&emptyFx);
            appliedWeather = weatherVersion;
            appliedAtmosphere = atmosphereVersion;
            if(nightOn) {
                // All world lighting and effects are now composed. Unit tint is
                // supplied by Flash's actual actor art, preserving its alpha/occlusion.
                auto grade=constants.get();context->PSSetConstantBuffers(0,1,&grade);
                context->PSSetShaderResources(1,1,&lutResource);context->PSSetSamplers(1,1,&lutSamp);
                // Unit rows follow the FrameSync camera-history order (newest first);
                // b8 still describes this source frame and history.
                NightVisionUnitInput unitInput;
                unitInput.source=srv.get();unitInput.syncActive=syncActive;
                std::memcpy(unitInput.style,visionUnits,sizeof(visionUnits));
                bool anyUnits=false;uint64_t lastUnits=0;
                for(size_t i=0;i<bulletHistory.size() && i<BulletHistoryCap;++i) {
                    const auto& shot=*bulletHistory[bulletHistory.size()-1-i];
                    if(!shot.units || visionScene<=0 || shot.units->scene!=static_cast<uint64_t>(visionScene)
                        || shot.ordinaryFrame!=shot.chainFrame)continue;
                    int count=static_cast<int>(shot.units->values.size()/8);
                    unitInput.rows[i]={shot.version,count?shot.units->values.data():nullptr,count};
                    if(!anyUnits)lastUnits=static_cast<uint64_t>(count);
                    anyUnits=true;
                }
                uint64_t passesBefore=nightVision.UnitPassesForDiagnostics();
                nightVision.Apply(device.get(),context.get(),worldTexture,target,contentViewport,vision,
                    visionVersion,nightVisionEpoch_.load(),QpcMs(),lutActive,&unitInput);
                ++unitStats_[0];
                if(syncActive)++unitStats_[1];
                if(nightVision.UnitsArmedForDiagnostics()){++unitStats_[2];unitStats_[7]=lastUnits;}
                if(nightVision.UnitPassesForDiagnostics()!=passesBefore)++unitStats_[3];
                if(nightVision.AllocationLatched())++unitStats_[6];
            } else if(!proof) nightVision.Reset();
            context->PSSetShaderResources(1,1,&empty);
            if(measureHudGpu)hudCostSampler.BeforeShakeBlit(context.get());
            if(useShakeStage)shakeStage.BlitToBackbuffer(context.get(),rtv.get(),presentGeo,shakeSamples);
            } // Full world pipeline
            if(measureHudGpu)hudCostSampler.WorldComplete(context.get(),useShakeStage);
            std::array<HudRasterFrame,HudPlaneCount> hudFrames;
            {std::lock_guard guard(mutex_);hudFrames=hudFrames_;appliedHudVersion=hudVersion_;}
            ProbeHudRasterStats hudDraw{sizeof(ProbeHudRasterStats)};
            std::array<HudUploadCounts,HudPlaneCount> hudUploads{};
            if(!proof)hudGpu.Draw(device.get(),context.get(),hudFrames,presentGeo,hudDraw,hudUploads,focusCounts_,
                raster.get(),shakeStage.ScissorRaster());
            if(measureHudGpu)hudCostSampler.Finish(context.get());
            {std::lock_guard guard(mutex_);hudStats_.visibleLayers=hudDraw.visibleLayers;
                hudStats_.uploads+=hudDraw.uploads;hudStats_.uploadedBytes+=hudDraw.uploadedBytes;hudStats_.draws+=hudDraw.draws;
                if(hudDraw.uploads)for(size_t i=0;i<HudPlaneCount;++i) {
                    auto& totals=hudLayerStats_[i];const auto& delta=hudUploads[i];
                    totals.fullUploads+=delta.full;totals.patchUploads+=delta.patch;
                    totals.uploadedBytes+=delta.bytes;totals.textureCreates+=delta.creates;
                }
            }
            double submit = QpcMs();
            if (proof) {
                VerifyPixels(device.get(), context.get(), swap.get(), texture.get(), viewport, textureW, textureH, mode,
                    lutActive ? lutWork.get() : nullptr);
                if (contentRequested_.exchange(false))
                    VerifyContent(device.get(), context.get(), swap.get(), texture.get(), viewport, textureW, textureH, mode);
            }
            // Explicit diagnostic only: read the fully composed backbuffer before Present.
            // Normal production frames never incur this GPU-to-CPU copy.
            if(grabRequested_.load() && grabComposite_.load()) {
                com_ptr<ID3D11Texture2D> grabTexture;
                check_hresult(swap->GetBuffer(0,__uuidof(ID3D11Texture2D),grabTexture.put_void()));
                ServiceGrab(device.get(),context.get(),grabTexture.get(),w,h);
            }
            double presentStart = QpcMs();
            if(root) {
                if(!ValidSource())throw hresult_error(E_ABORT,L"GPU producer retired before Present");
                std::lock_guard guard(mutex_);
                if(!active_ || observedRoot!=rootRevision_)continue;
            }
            HRESULT present = swap->Present(1, 0);
            check_hresult(present);
            double end = QpcMs();
            if(arrival)trace->Charged(fresh);
            else if(pacing && paceFps>0) nextPresent=pacing->AfterPresent(nextPresent,std::chrono::steady_clock::now(),paceFps);
            else if (paceFps>0) nextPresent=std::max(nextPresent+std::chrono::microseconds(1000000/paceFps),std::chrono::steady_clock::now());
            {
                std::lock_guard guard(mutex_);
                // Preserve the old received/superseded counters as WGC only.
                if(fresh && !directFresh) { stats_.received+=1+drained;stats_.superseded+=drained; }
                if (present == S_OK && (!root || (active_ && observedRoot==rootRevision_))) {
                    if(visualOnly) {
                        auto& d=directFxStats_;
                        ++d.presents;
                        if(directFxDraw && appliedSpriteVersion!=drawnSpriteVersion && (spritesDrawn || !fxFrame.count)) {
                            d.coalesced+=appliedSpriteVersion-drawnSpriteVersion-1;
                            drawnSpriteVersion=appliedSpriteVersion;
                            ++d.updates;
                            d.maxChangeMs=std::max(d.maxChangeMs,end-spriteChangedAt);
                        }
                        if(spritesDrawn) {
                            ++d.spriteFrames;d.sprites+=fxFrame.count;d.casings+=fxFrame.casings;
                            d.muzzles+=fxFrame.count-fxFrame.casings-fxFrame.impacts;
                            d.impacts+=fxFrame.impacts-fxFrame.blood;d.blood+=fxFrame.blood;
                            d.proofPixels+=proofPixels;d.invalidPremul+=invalidPremul;
                            if(proofPixels)proofAttempts=3;
                        } else if(presentedSprites) ++d.clears;
                        presentedSprites=spritesDrawn;
                    }
                    const bool isNewWorld = (sourceSerial != lastPresentedSerial);
                    if(pacing)pacing->Present(sourceSerial,isNewWorld,frameQpcMs,end);
                    if(trace)trace->Present(gpu->SelectedSerial(),texturePts,textureMapping,appliedHudVersion,
                        counters.gpuFrames,counters.gpuDiscarded,isNewWorld,directFresh,frameQpcMs,presentStart,end);
                    if(isNewWorld) {
                        ++counters.freshPresents;
                        ++worldGapStats_.freshWorldFrames;
                        if (admittedGapActive && active_.load() && !geometry_.held && admittedGapEpoch == gapEpoch_) {
                            if (activeFreshAnchorQpcMs_ > 0.0) {
                                const double gap = std::max(0.0, end - activeFreshAnchorQpcMs_);
                                windowLongestGapMs_ = std::max(windowLongestGapMs_, gap);
                                worldGapStats_.sessionLongestGapMs = std::max(worldGapStats_.sessionLongestGapMs, gap);
                                if (gap > 66.7) {
                                    ++worldGapStats_.over67Count;
                                    worldGapStats_.excess67MsTotal += gap - 66.7;
                                }
                                if (gap >= 100.0) ++worldGapStats_.over100Count;
                                if (gap >= 250.0) ++worldGapStats_.over250Count;
                            }
                            activeFreshAnchorQpcMs_ = end;
                        }
                    } else {
                        ++counters.repeatPresents;
                        ++worldGapStats_.repeatPresents;
                    }
                    if(gpu && directFresh && stats_.state==0) {
                        stats_.state=1;
                        wcsncpy_s(stats_.message,L"GPU world RGBA8; shared D3D11 source",_TRUNCATE);
                    }
                    if(directFresh && layout.renderHeight==devHeight_) {
                        devShownAt_=frameQpcMs;devShownW_=counters.width;devShownH_=counters.height;
                    }
                    lastPresentedSerial=sourceSerial;
                    captureStatus_.presentedGeneration=textureGeneration;
                    captureStatus_.presentedExtentRevision=textureExtentRevision;
                    captureStatus_.presentedMapping=textureMapping;
                    if(root)rootPresentedPts_=texturePts;
                    captureStatus_.presentedFrameQpcMs=frameQpcMs;
                    captureStatus_.outputWidth=w; captureStatus_.outputHeight=h;
                    ++captureStatus_.presentSerial;
                    shakeEngine_.OnPresented(shakeDx,shakeDy,useShakeStage);
                    ++stats_.presented; presentedOutputW_=w; presentedOutputH_=h;
                    timingSamples_[timingNext_]={previousTimingPresent>0 ? end-previousTimingPresent : -1,
                        submit-start,end-presentStart,fresh ? std::max(0.,start-frameQpcMs) : -1,end};
                    timingNext_=(timingNext_+1)%timingSamples_.size();
                    timingCount_=std::min(timingCount_+1,timingSamples_.size());
                    previousTimingPresent=end;
                    bulletSyncStats_.presentedFlags=(fresh?1u:0u)|(bulletFrame->count()>0?2u:0u);
                    bulletSyncStats_.presentedOrdinaryEpoch=bulletFrame->ordinaryEpoch;
                    bulletSyncStats_.presentedOrdinaryFrame=bulletFrame->ordinaryFrame;
                    bulletSyncStats_.presentedChainEpoch=bulletFrame->chainEpoch;
                    bulletSyncStats_.presentedChainFrame=bulletFrame->chainFrame;
                    bulletSyncStats_.presentedVersion=bulletFrame->version;
                    bulletSyncStats_.presentedSubmittedQpcMs=bulletFrame->submittedQpcMs;
                    bulletSyncStats_.presentedCaptureQpcMs=frameQpcMs;bulletSyncStats_.presentedQpcMs=end;
                    ++bulletSyncStats_.presentedCount;
                } else {
                    if(root)rootPresentedPts_=0;
                    previousTimingPresent=0;
                }
                stats_.width = textureW; stats_.height = textureH;
                if (fresh) {
                    stats_.ageMs = start - frameQpcMs;
                    stats_.maxAgeMs = std::max(stats_.maxAgeMs, stats_.ageMs);
                }
                stats_.submitMs = submit - start; stats_.presentMs = end - presentStart;
                stats_.lastFrameQpcMs = frameQpcMs;
                sourceCounters_=counters;
                ++workStats_.compositions;
                if(measuredHudEpoch && measuredHudEpoch==hudCostEpoch_) {
                    auto& diag=presentationDiagStats_;
                    switch(presentationWake) {
                        case PresentationWakeReason::FreshSource: ++diag.wakeFreshSource; break;
                        case PresentationWakeReason::HudVersion: ++diag.wakeHudVersion; break;
                        case PresentationWakeReason::Shake: ++diag.wakeShake; break;
                        case PresentationWakeReason::FrozenPresenceOnly: ++diag.wakeFrozenPresenceOnly; break;
                        case PresentationWakeReason::Other: ++diag.wakeOther; break;
                    }
                    if(shakeAllocation.result==WorldShakeStage::AllocationResult::Created) {
                        ++diag.shakeStageCreates;
                        diag.shakeStageCreateCpuMsTotal+=shakeAllocation.createCpuMs;
                        diag.shakeStageCreateCpuMaxMs=std::max(diag.shakeStageCreateCpuMaxMs,shakeAllocation.createCpuMs);
                    } else if(shakeAllocation.result==WorldShakeStage::AllocationResult::Failed) ++diag.shakeStageAllocFails;
                    diag.bulletHistoryDraws+=bulletDraws;
                    diag.bulletBatchesUploaded+=bulletUploads;
                    diag.bulletUploadBytes+=bulletUploads*(BulletBatchCap*32);
                    diag.rayDraws+=rayDraws;
                    diag.rayBatchesUploaded+=rayUploads;
                    diag.rayUploadBytes+=rayUploads*(RayBatchCap*128);
                }
                postprocessStats_=postprocessWork;
                casStageStats_=casStageWork;
                workStats_.lightDraws+=lightDrawn?1:0;
                workStats_.lightCacheHits+=lightCacheHit?1:0;
                workStats_.fxUploads+=fxUploads;
            }
            presentation.unlock();
            if (present == DXGI_STATUS_OCCLUDED) std::this_thread::sleep_for(std::chrono::milliseconds(40));
        }
        if(wgc) {
            arrived.revoke();
            if (session) session.Close();
            pool.Close();
        }
        context->ClearState(); context->Flush();
        { std::lock_guard guard(mutex_); if (stats_.state == 1) stats_.state = 2; }
    }
    static void InspectDirectFx(ID3D11Device* device,ID3D11DeviceContext* context,
        ID3D11RenderTargetView* view,uint64_t& pixels,uint64_t& invalid) {
        com_ptr<ID3D11Resource> resource;
        view->GetResource(resource.put());
        auto source=resource.as<ID3D11Texture2D>();
        D3D11_TEXTURE2D_DESC d{};source->GetDesc(&d);
        if(d.Format!=DXGI_FORMAT_B8G8R8A8_UNORM || d.SampleDesc.Count!=1)
            throw hresult_invalid_argument();
        d.Usage=D3D11_USAGE_STAGING;d.BindFlags=0;d.MiscFlags=0;d.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
        com_ptr<ID3D11Texture2D> copy;
        check_hresult(device->CreateTexture2D(&d,nullptr,copy.put()));
        context->CopyResource(copy.get(),source.get());
        D3D11_MAPPED_SUBRESOURCE map{};
        check_hresult(context->Map(copy.get(),0,D3D11_MAP_READ,0,&map));
        for(UINT y=0;y<d.Height;++y) {
            auto p=static_cast<const uint8_t*>(map.pData)+static_cast<size_t>(y)*map.RowPitch;
            for(UINT x=0;x<d.Width;++x,p+=4) {
                if(p[3])++pixels;
                if(p[0]>p[3]+1 || p[1]>p[3]+1 || p[2]>p[3]+1)++invalid;
            }
        }
        context->Unmap(copy.get(),0);
    }
    // The native world pipeline samples typed SRVs directly. Only explicit
    // diagnostic readbacks need the old BGRA byte contract for an RGBA source.
    static void ReadbackFormat(ID3D11Texture2D* source,D3D11_TEXTURE2D_DESC& desc) {
        D3D11_TEXTURE2D_DESC input{};
        source->GetDesc(&input);
        if(input.Format!=DXGI_FORMAT_R8G8B8A8_UNORM && input.Format!=DXGI_FORMAT_B8G8R8A8_UNORM)
            throw hresult_error(E_INVALIDARG,L"Unsupported diagnostic texture format");
        desc.Format=input.Format;
    }
    static uint32_t AsBgra(uint32_t value,DXGI_FORMAT format) {
        return format==DXGI_FORMAT_R8G8B8A8_UNORM ?
            (value&0xff00ff00u) | ((value&0xffu)<<16) | ((value>>16)&0xffu) : value;
    }
    // Explicit diagnostic only: six 1-pixel CPU readbacks per request, never a per-frame path.
    void VerifyPixels(ID3D11Device* device, ID3D11DeviceContext* context, IDXGISwapChain1* swap,
            ID3D11Texture2D* input, D3D11_VIEWPORT vp, int width, int height, int mode, const uint8_t* lut) {
        com_ptr<ID3D11Texture2D> output, staging;
        check_hresult(swap->GetBuffer(0, __uuidof(ID3D11Texture2D), output.put_void()));
        D3D11_TEXTURE2D_DESC td{}; td.Width = td.Height = td.MipLevels = td.ArraySize = td.SampleDesc.Count = 1;
        td.Format = DXGI_FORMAT_B8G8R8A8_UNORM; td.Usage = D3D11_USAGE_STAGING; td.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        com_ptr<ID3D11Texture2D> sourceStaging;
        check_hresult(device->CreateTexture2D(&td,nullptr,staging.put()));
        ReadbackFormat(input,td);
        if(td.Format==DXGI_FORMAT_R8G8B8A8_UNORM)
            check_hresult(device->CreateTexture2D(&td,nullptr,sourceStaging.put()));
        auto read = [&](ID3D11Texture2D* tex, int x, int y) {
            D3D11_BOX box{static_cast<UINT>(x),static_cast<UINT>(y),0,static_cast<UINT>(x+1),static_cast<UINT>(y+1),1};
            auto* dest=tex==input && sourceStaging ? sourceStaging.get() : staging.get();
            context->CopySubresourceRegion(dest,0,0,0,0,tex,0,&box);
            D3D11_MAPPED_SUBRESOURCE mapped{}; check_hresult(context->Map(dest,0,D3D11_MAP_READ,0,&mapped));
            uint32_t value; std::memcpy(&value,mapped.pData,4); context->Unmap(dest,0);
            return tex==input ? AsBgra(value,td.Format) : value;
        };
        uint32_t ins[3]{}, outs[3]{}, error = 0;
        auto settings = ColorMode(mode);
        for (int i = 0; i < 3; ++i) {
            int x = static_cast<int>(vp.TopLeftX + vp.Width * (.2f + .3f * i));
            int y = static_cast<int>(vp.TopLeftY + vp.Height * .3f);
            int sx = std::clamp(static_cast<int>((x+.5f-vp.TopLeftX)/vp.Width*width),0,width-1);
            int sy = std::clamp(static_cast<int>((y+.5f-vp.TopLeftY)/vp.Height*height),0,height-1);
            ins[i] = read(input,sx,sy); outs[i] = read(output.get(),x,y);
            float c[]{static_cast<float>((ins[i]>>16)&255)/255,static_cast<float>((ins[i]>>8)&255)/255,static_cast<float>(ins[i]&255)/255,1};
            const float* rows[]{settings.r,settings.g,settings.b};
            for (int channel = 0; channel < 3; ++channel) {
                float result = 0;
                if (lut) {
                    float fx=c[0]*31.f, fy=c[1]*31.f, fz=c[2]*31.f;
                    int x0=static_cast<int>(fx), y0=static_cast<int>(fy), z0=static_cast<int>(fz);
                    int x1=std::min(x0+1,31), y1=std::min(y0+1,31), z1=std::min(z0+1,31);
                    float wx=fx-x0, wy=fy-y0, wz=fz-z0;
                    for (int bz=0;bz<2;bz++) for (int gy=0;gy<2;gy++) for (int rx=0;rx<2;rx++) {
                        int r=rx?x1:x0, g=gy?y1:y0, b=bz?z1:z0;
                        float weight=(rx?wx:1-wx)*(gy?wy:1-wy)*(bz?wz:1-wz);
                        result += weight * (lut[((b*32+g)*32+r)*4+channel]/255.f);
                    }
                } else {
                    result = settings.offset[channel];
                    for (int j = 0; j < 4; ++j) result += c[j]*rows[channel][j];
                }
                int expected = static_cast<int>(std::round(std::clamp(result,0.f,1.f)*255));
                int actual = (outs[i] >> (16-8*channel)) & 255;
                error = std::max(error,static_cast<uint32_t>(std::abs(expected-actual)));
            }
        }
        std::lock_guard guard(mutex_);
        ++stats_.proofCount; stats_.proofMode = mode; stats_.proofMaxError = error;
        stats_.proofDistinct = ins[0] != ins[1] && ins[1] != ins[2] && ins[0] != ins[2];
        std::copy(std::begin(ins),std::end(ins),stats_.inputPixels);
        std::copy(std::begin(outs),std::end(outs),stats_.outputPixels);
        stats_.cpuReadbacks += 6;
    }
    // Dev-only grab service, always on the worker thread. Answers the pending request once:
    // copies the requested source capture or composed output (BGRA8) into the caller buffer.
    void ServiceGrab(ID3D11Device* device, ID3D11DeviceContext* context, ID3D11Texture2D* texture, int width, int height) {
        std::unique_lock lock(grabMutex_);
        grabRequested_ = false;
        if (!grabPending_) return;
        int result = -1; uint32_t outW = 0, outH = 0;
        uint32_t state;
        { std::lock_guard guard(mutex_); state = stats_.state; }
        if (texture && device && context && width > 0 && height > 0
                && active_.load() && state == 1 && !IsIconic(output_)) {
            outW = static_cast<uint32_t>(width); outH = static_cast<uint32_t>(height);
            uint64_t needed = static_cast<uint64_t>(outW) * outH * 4;
            if (!grabBuffer_ || grabBufferSize_ < needed) {
                result = -2;
            } else {
                try {
                    D3D11_TEXTURE2D_DESC td{}; td.Width = outW; td.Height = outH;
                    td.MipLevels = 1; td.ArraySize = 1; ReadbackFormat(texture,td);
                    td.SampleDesc.Count = 1; td.Usage = D3D11_USAGE_STAGING; td.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
                    com_ptr<ID3D11Texture2D> staging;
                    check_hresult(device->CreateTexture2D(&td, nullptr, staging.put()));
                    context->CopyResource(staging.get(), texture);
                    D3D11_MAPPED_SUBRESOURCE mapped{};
                    check_hresult(context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
                    for (uint32_t row = 0; row < outH; ++row)
                        std::memcpy(grabBuffer_ + static_cast<size_t>(row) * outW * 4,
                            static_cast<const uint8_t*>(mapped.pData) + static_cast<size_t>(row) * mapped.RowPitch,
                            static_cast<size_t>(outW) * 4);
                    context->Unmap(staging.get(), 0);
                    if(td.Format==DXGI_FORMAT_R8G8B8A8_UNORM)
                        for(size_t k=0;k<needed;k+=4)std::swap(grabBuffer_[k],grabBuffer_[k+2]);
                    { std::lock_guard guard(mutex_); ++stats_.cpuReadbacks; }
                    result = 1;
                } catch (...) { result = -5; }
            }
        }
        grabWidth_ = outW; grabHeight_ = outH; grabResult_ = result;
        grabPending_ = false;
        lock.unlock();
        grabDone_.notify_all();
    }
    // Explicit G2 diagnostic only, raw 1:1 mode. Hash every RGB pixel in F and
    // compare that exact ROI to the pre-Present output, not S's chrome/frame rate.
    // Two full-ROI readbacks per request; never called by the game render loop
    // unless this separate diagnostic export is explicitly requested.
    void VerifyContent(ID3D11Device* device, ID3D11DeviceContext* context, IDXGISwapChain1* swap,
            ID3D11Texture2D* input, D3D11_VIEWPORT vp, int width, int height, int mode) {
        if(mode!=0 || static_cast<int>(vp.Width)!=width || static_cast<int>(vp.Height)!=height)
            throw hresult_error(E_INVALIDARG,L"Content proof requires raw 1:1 viewport");
        com_ptr<ID3D11Texture2D> output, staging;
        check_hresult(swap->GetBuffer(0,__uuidof(ID3D11Texture2D),output.put_void()));
        D3D11_TEXTURE2D_DESC td{}; td.Width=width; td.Height=height;
        td.MipLevels=td.ArraySize=td.SampleDesc.Count=1; td.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        td.Usage=D3D11_USAGE_STAGING; td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
        auto read=[&](ID3D11Texture2D* tex,int x,int y) {
            ReadbackFormat(tex,td);
            staging=nullptr;
            check_hresult(device->CreateTexture2D(&td,nullptr,staging.put()));
            D3D11_BOX box{static_cast<UINT>(x),static_cast<UINT>(y),0,static_cast<UINT>(x+width),static_cast<UINT>(y+height),1};
            context->CopySubresourceRegion(staging.get(),0,0,0,0,tex,0,&box);
            D3D11_MAPPED_SUBRESOURCE mapped{}; check_hresult(context->Map(staging.get(),0,D3D11_MAP_READ,0,&mapped));
            std::vector<uint32_t> pixels(static_cast<size_t>(width)*height);
            for(int row=0;row<height;++row)
                std::memcpy(pixels.data()+static_cast<size_t>(row)*width,
                    static_cast<const uint8_t*>(mapped.pData)+static_cast<size_t>(row)*mapped.RowPitch,static_cast<size_t>(width)*4);
            context->Unmap(staging.get(),0);
            if(td.Format==DXGI_FORMAT_R8G8B8A8_UNORM)
                for(auto& pixel:pixels)pixel=AsBgra(pixel,td.Format);
            return pixels;
        };
        auto in=read(input,0,0), out=read(output.get(),static_cast<int>(vp.TopLeftX),static_cast<int>(vp.TopLeftY));
        uint64_t ih=14695981039346656037ull, oh=ih; uint32_t error=0;
        for(size_t i=0;i<in.size();++i) for(int shift=0;shift<24;shift+=8) {
            uint32_t a=(in[i]>>shift)&255, b=(out[i]>>shift)&255;
            ih=(ih^a)*1099511628211ull; oh=(oh^b)*1099511628211ull;
            error=std::max(error,static_cast<uint32_t>(std::abs(static_cast<int>(a)-static_cast<int>(b))));
        }
        std::lock_guard guard(mutex_);
        contentStats_={sizeof(ProbeContentStats),contentStats_.count+1,stats_.proofCount,
            static_cast<uint32_t>(width),static_cast<uint32_t>(height),error,ih,oh};
        stats_.cpuReadbacks+=2;
    }
    static void ValidateSize(int width, int height) {
        if (width <= 0 || height <= 0 || width > 8192 || height > 8192)
            throw hresult_error(E_INVALIDARG, L"Capture/output dimensions outside prototype bounds");
    }
    HWND source_, output_; DWORD pid_; uint32_t vendor_;
    const Route route_;
    winrt::handle producer_;
    uint64_t rootRevision_=1;
    uint64_t rootPresentedPts_=0; // mutex_, committed beside presentedMapping
    double rootFence_=0;
    std::atomic<bool> rootAttached_{false};
    com_ptr<IDCompositionVisual> externalVisual_;
    winrt::handle devHudSurface_;
    std::atomic<bool> stop_{false}; std::atomic<int> mode_{0};
    std::atomic<bool> proofRequested_{false};
    std::atomic<bool> contentRequested_{false};
    ProbeContentStats contentStats_{sizeof(ProbeContentStats)};
    int32_t presentedOutputW_=0,presentedOutputH_=0;
    std::thread worker_; std::mutex mutex_; ProbeStats stats_{};
    std::wstring devTextureName_;
    std::unique_ptr<DevFramePacing> pacingOwner_;
    std::unique_ptr<cf7gpu::RootPacing> gpuPacing_;
    std::atomic<DevFramePacing*> pacing_{nullptr};
    int devHeight_=0,devShownW_=0,devShownH_=0;
    double devShownAt_=0.;
    ProbeSourceCounters sourceCounters_{sizeof(ProbeSourceCounters)};
    bool casEnabled_=false,feedbackEnabled_=false;
    float casSharpness_=0;
    int casStage_=0;
    bool casFixed_=false;
    uint64_t postprocessVersion_=0;
    std::atomic<uint64_t> historyEpoch_{0};
    ProbePostprocessStats postprocessStats_{sizeof(ProbePostprocessStats)};
    ProbeCasStageStats casStageStats_{sizeof(ProbeCasStageStats)};
    ProbeWorkStats workStats_{sizeof(ProbeWorkStats)};
    WorldShakeEngine shakeEngine_;
    bool shakeHealthy_=true;
    uint64_t shakeRtBytes_=0;
    std::atomic<bool> shakeResetRequested_{false};
    std::array<HudRasterFrame,HudPlaneCount> hudFrames_;
    std::array<ProbeHudLayerStats,HudPlaneCount> hudLayerStats_{};
    std::shared_ptr<const FocusFillFrame> pendingFocus_;
    std::shared_ptr<const FocusFillAtlas> focusAtlas_;
    FocusCounts focusCounts_{};
    HudPixelCache hudPixelCache_;
    uint64_t hudVersion_=0;
    uint64_t directSpriteVersion_=0;
    double directSpriteTime_=0;
    ProbeDirectFxStats directFxStats_{sizeof(ProbeDirectFxStats)};
    ProbeHudRasterStats hudStats_{sizeof(ProbeHudRasterStats)};
    std::atomic<bool> hudCostSampling_{false};
    std::atomic<uint64_t> hudCostEpoch_{0};
    ProbeHudCostStats hudCostStats_{sizeof(ProbeHudCostStats)};
    std::array<std::array<double,2>,HudCostSampleCap> hudCostValues_{};
    size_t hudCostNext_=0;
    ProbePresentationDiagStats presentationDiagStats_{sizeof(ProbePresentationDiagStats)};
    std::array<double,HudCostSampleCap> worldPreBlitSamples_{},shakeBlitActiveSamples_{};
    struct TimingSample { double interval,submit,present,age,at; };
    std::array<TimingSample,256> timingSamples_{};
    size_t timingNext_=0,timingCount_=0;
    ProbeWorldGapStats worldGapStats_{sizeof(ProbeWorldGapStats)};
    uint64_t gapEpoch_=0;
    double activeFreshAnchorQpcMs_=0.0;
    double windowLongestGapMs_=0.0;
    SceneLightState sceneLights_{};uint64_t sceneLightVersion_=0;
    ProbeSceneLightStats sceneLightStats_{sizeof(ProbeSceneLightStats)};
    struct ViewportGeometryState {
        RECT crop{};
        int32_t clientOffsetX=0,clientOffsetY=0,clientWidth=0,clientHeight=0;
        int32_t captureWidth=0,captureHeight=0;
        uint64_t mapping=0;
        double notBefore=0;
        bool held=false;
        int CroppedWidth() const noexcept { return crop.right-crop.left; }
        int CroppedHeight() const noexcept { return crop.bottom-crop.top; }
        static bool ValidCrop(int x,int y,int width,int height,double notBefore=0.0) noexcept {
            return x>=0 && y>=0 && width>=1 && height>=1 && width<=8192 && height<=8192 && std::isfinite(notBefore);
        }
        static bool ValidClient(int offsetX,int offsetY,int fullWidth,int fullHeight) noexcept {
            return offsetX>=0 && offsetY>=0 && offsetX<=2 && offsetY<=2
                && fullWidth>=1 && fullHeight>=1 && fullWidth<=8192 && fullHeight<=8192;
        }
        static bool CompatibleCropAndClient(int cropW,int cropH,int offsetX,int offsetY,int fullWidth,int fullHeight) noexcept {
            return ValidClient(offsetX,offsetY,fullWidth,fullHeight)
                && offsetX+cropW<=fullWidth && offsetY+cropH<=fullHeight
                && fullWidth-cropW<=4 && fullHeight-cropH<=4;
        }
        static bool ValidCapture(int x,int y,int width,int height,int captureWidth,int captureHeight) noexcept {
            if(captureWidth<0 || captureHeight<0 || captureWidth>8192 || captureHeight>8192) return false;
            if((captureWidth!=0 || captureHeight!=0) && (x+width>captureWidth || y+height>captureHeight)) return false;
            return true;
        }
        static bool TryBuildTransaction(
            const ViewportGeometryState& current,
            int x,int y,int width,int height,
            int offsetX,int offsetY,int fullWidth,int fullHeight,
            int captureWidth,int captureHeight,double notBefore,
            bool unholdViewport,ViewportGeometryState& next) noexcept {
            if(!ValidCrop(x,y,width,height,notBefore)
                || !CompatibleCropAndClient(width,height,offsetX,offsetY,fullWidth,fullHeight)
                || !ValidCapture(x,y,width,height,captureWidth,captureHeight)) return false;
            next=current;
            next.crop={x,y,x+width,y+height};
            next.clientOffsetX=offsetX; next.clientOffsetY=offsetY;
            next.clientWidth=fullWidth; next.clientHeight=fullHeight;
            next.captureWidth=captureWidth; next.captureHeight=captureHeight;
            next.notBefore=notBefore;
            if(unholdViewport) next.held=false;
            return true;
        }
        void ResolveClientForTexture(int texW,int texH,int& outOffX,int& outOffY,int& outFullW,int& outFullH) const noexcept {
            if(CompatibleCropAndClient(texW,texH,clientOffsetX,clientOffsetY,clientWidth,clientHeight)) {
                outOffX=clientOffsetX;outOffY=clientOffsetY;outFullW=clientWidth;outFullH=clientHeight;
            } else {
                outOffX=0;outOffY=0;outFullW=texW;outFullH=texH;
            }
        }
    };
    ViewportGeometryState geometry_{};
    ProbeCaptureStatus captureStatus_{sizeof(ProbeCaptureStatus),1};
    bool refreshItem_=false;
    std::mutex presentationMutex_;
    std::atomic<float> sharpness_{0};
    int fps_; bool borderless_;
    std::atomic<bool> active_{true};
    std::atomic<uint64_t> wakeVersion_{0};
    std::mutex waitMutex_; std::condition_variable wake_;
    // Dev-only LUT lab grab request state (grabMutex_ guards the whole struct).
    std::mutex grabMutex_; std::condition_variable grabDone_;
    std::atomic<bool> grabRequested_{false},grabComposite_{false};
    bool grabPending_=false;
    uint8_t* grabBuffer_=nullptr; uint32_t grabBufferSize_=0;
    uint32_t grabWidth_=0, grabHeight_=0; int grabResult_=0;
    Settings customSettings_{}; bool custom_=false; uint64_t settingsVersion_=0;
    float nightVisionSettings_[16]{};int64_t nightVisionScene_=0;uint64_t nightVisionVersion_=0;
    std::atomic<uint64_t> nightVisionEpoch_{0};
    // lut-set-v1：宿主线程 SetLut/ClearLut 经 mutex_ 入库，工作线程按 lutVersion_
    // 惰性建/更 Texture3D（变更才上传，不逐帧）；ClearLut 只关断分支，GPU 纹理保留复用。
    static constexpr uint32_t LutSize = 32;
    static constexpr size_t LutBytes = static_cast<size_t>(LutSize)*LutSize*LutSize*4;
    uint8_t lutData_[LutBytes]{};
    bool lutEnabled_=false; uint64_t lutVersion_=0;
    WeatherState weather_{}; WeatherCameraState weatherCamera_{}; uint64_t weatherVersion_=0;
    AtmosphereState atmosphere_{}; uint64_t atmosphereVersion_=0;
    WeatherStyleState weatherStyle_{}; AtmosphereStyleState atmosphereStyle_{};
    BulletStylesState bulletStyles_{}; std::shared_ptr<const BulletFrameSnapshot> bulletLatest_{std::make_shared<const BulletFrameSnapshot>()}; uint64_t bulletVersion_=0;
    uint64_t bulletStylesVersion_=0;
    std::vector<std::shared_ptr<const BulletFrameSnapshot>> bulletHistory_;
    std::shared_ptr<const MapAtlas> mapAtlas_;
    std::shared_ptr<const MapPose> mapPending_;
    uint64_t mapScene_=0;
    MapForegroundStats mapStats_;
    std::shared_ptr<const MapPose> unitPending_;
    float nightVisionUnits_[8]{};
    // nvFrames, syncFrames, armedFrames, unitPasses, attached, identityMiss, latchedFrames, lastUnits.
    std::array<std::atomic<uint64_t>,8> unitStats_{};
    uint64_t bulletSnapshotVersion_=0;ProbeBulletSyncStats bulletSyncStats_{sizeof(ProbeBulletSyncStats)};
    ProbeBulletSourceStats bulletSourceStats_{sizeof(ProbeBulletSourceStats)};
    std::atomic<bool> sourceTagRequested_{false};
    std::shared_ptr<std::vector<uint8_t>> bulletAtlas_;int bulletAtlasW_=0,bulletAtlasH_=0;
    uint64_t bulletAtlasVersion_=0;std::atomic<uint64_t> bulletAtlasReady_{0};
    RayFrameState rayFrame_{};uint64_t rayVersion_=0;
    CombatFxState fxFrame_{};uint64_t fxVersion_=0,fxAtlasVersion_=0;
    int fxAtlasW_=0,fxAtlasH_=0;std::shared_ptr<std::vector<uint8_t>> fxAtlas_;
    std::atomic<uint64_t> fxReadyVersion_{0};
};
}

uint32_t __cdecl ProbeGetAbiVersion() { return 13; }
int __cdecl ProbeSetMapAtlas(void* handle,const uint8_t* pixels,int w,int h,int length) {
    try { return handle && static_cast<Capture*>(handle)->SetMapAtlas(pixels,w,h,length) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeSetMapPose(void* handle,const float* items,int count,uint64_t scene,int epoch,int frame) {
    try { return handle && static_cast<Capture*>(handle)->SetMapPose(items,count,scene,epoch,frame) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeReadMapStats(void* handle,uint64_t* values,int count) {
    if(!handle||!values||count!=6)return 0;
    static_cast<Capture*>(handle)->MapStats(values);return 1;
}
int __cdecl ProbeSetUnitMask(void* handle,const float* items,int count,uint64_t scene,int epoch,int frame) {
    try { return handle && static_cast<Capture*>(handle)->SetUnitMask(items,count,scene,epoch,frame) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeSetNightVisionUnits(void* handle,const float* style,int count) {
    try { return handle && static_cast<Capture*>(handle)->NightVisionUnits(style,count) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeReadUnitMaskStats(void* handle,uint64_t* values,int count) {
    if(!handle||!values||count!=8)return 0;
    static_cast<Capture*>(handle)->UnitMaskStats(values);return 1;
}
int __cdecl ProbeSetWorldShakeProfiles(void* handle,const float* profiles,int32_t count,float maxTotalOffsetStagePx) {
    return handle && static_cast<Capture*>(handle)->SetWorldShakeProfiles(profiles,count,maxTotalOffsetStagePx)?1:0;
}
int __cdecl ProbeSetWorldShakeGrant(void* handle,int32_t grant,int32_t clearState) {
    return handle && static_cast<Capture*>(handle)->SetWorldShakeGrant(grant,clearState!=0)?1:0;
}
int __cdecl ProbeSubmitWorldShake(void* handle,int32_t grant,const float* impulses,int32_t count,
        float cameraX,float cameraY,float cameraScale) {
    return handle && static_cast<Capture*>(handle)->SubmitWorldShake(grant,impulses,count,cameraX,cameraY,cameraScale)?1:0;
}
int __cdecl ProbeGetWorldShakeStats(void* handle,ProbeWorldShakeStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeWorldShakeStats))return 0;
    static_cast<Capture*>(handle)->WorldShakeStats(*stats);
    return 1;
}
int __cdecl ProbeGetOutputSize(void* handle, int32_t* width, int32_t* height) {
    return handle && width && height && static_cast<Capture*>(handle)->OutputSize(*width,*height) ? 1 : 0;
}
void* __cdecl ProbeStartVisual(HWND source, DWORD sourcePid, HWND output, IUnknown* visual) {
    if (!visual) return nullptr;
    try { return new Capture(source, sourcePid, output, 0, 30, false, visual); } catch (...) { return nullptr; }
}
// Development opt-in. Keep every existing caller's pacing and ABI unchanged.
void* __cdecl ProbeStartInterpolatedWorldVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless, IUnknown* visual) {
    if (!visual) return nullptr;
    try { return new Capture(source, sourcePid, output, vendor, 60, borderless != 0, visual); } catch (...) { return nullptr; }
}
void* __cdecl ProbeStartWorldVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless, IUnknown* visual) {
    if (!visual) return nullptr;
    try { return new Capture(source, sourcePid, output, vendor, 30, borderless != 0, visual); } catch (...) { return nullptr; }
}
void* __cdecl ProbeStartGpuRoot(DWORD producerPid, HWND output, IUnknown* worldVisual, const wchar_t* id) {
    if(!output || !worldVisual || !producerPid || !cf7gpu::ValidId(id))return nullptr;
    try {return new Capture(nullptr,producerPid,output,0,30,false,worldVisual,Capture::Route::GpuRoot,nullptr,id);}
    catch(...) {return nullptr;}
}
int __cdecl ProbeGetRootPresentedPts(void* session,uint64_t* mapping,uint64_t* pts) {
    if(mapping)*mapping=0;
    if(pts)*pts=0;
    if(!session || !mapping || !pts || mapping==pts)return 0;
    return static_cast<Capture*>(session)->GetRootPresentedPts(*mapping,*pts) ? 1 : 0;
}
int __cdecl ProbeGpuRootAttached(void* capture) {
    return capture && static_cast<Capture*>(capture)->RootAttached() ? 1 : 0;
}
void* __cdecl ProbeStartGpuWorld(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, IUnknown* worldVisual, const wchar_t* id) {
    wchar_t selected[32]{},compare[2]{},enabled[2]{};
    const DWORD count=GetEnvironmentVariableW(L"CF7_DEV_MAIN_SOURCE",selected,32);
    if(!worldVisual || !sourcePid || !cf7gpu::ValidId(id) || !count || count>=32 || wcscmp(selected,L"gpu-world") ||
        GetEnvironmentVariableW(L"CF7_DEV_COMPARE",compare,2)!=1 || compare[0]!=L'1' ||
        GetEnvironmentVariableW(L"CF7_DEV_GPU_WORLD",enabled,2)!=1 || enabled[0]!=L'1')return nullptr;
    try {return new Capture(source,sourcePid,output,vendor,30,false,worldVisual,Capture::Route::GpuWorld,nullptr,id);}
    catch(...) {return nullptr;}
}
void* __cdecl ProbeStartDevHudVisual(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, HANDLE surface) {
    auto flag=[](const wchar_t* key) {
        wchar_t value[2]{};
        return GetEnvironmentVariableW(key,value,2)==1 && value[0]==L'1';
    };
    wchar_t selected[32]{};
    DWORD count=GetEnvironmentVariableW(L"CF7_DEV_MAIN_SOURCE",selected,32);
    if (!surface || !count || count>=32 || wcscmp(selected,L"texture-only")!=0 ||
        !flag(L"CF7_DEV_COMPARE") || !flag(L"CF7_DEV_VISUAL") || !flag(L"CF7_DEV_VISUAL_HUD")) return nullptr;
    try {
        return new Capture(source, sourcePid, output, vendor, 30, false, nullptr, Capture::Route::DirectVisual, surface);
    } catch (...) { return nullptr; }
}
void* __cdecl ProbeStart(HWND source, DWORD sourcePid, HWND output, uint32_t vendor) {
    try { return new Capture(source, sourcePid, output, vendor); } catch (...) { return nullptr; }
}
int __cdecl ProbeSetCrop(void* handle, int x, int y, int width, int height) {
    return handle && static_cast<Capture*>(handle)->Crop(x,y,width,height) ? 1 : 0;
}
int __cdecl ProbeSetViewport(void* handle, int x, int y, int width, int height, double notBefore) {
    return handle && static_cast<Capture*>(handle)->Viewport(x,y,width,height,notBefore) ? 1 : 0;
}
int __cdecl ProbeSetClientGeometry(void* handle, int offsetX, int offsetY, int fullWidth, int fullHeight) {
    return handle && static_cast<Capture*>(handle)->ClientGeometry(offsetX,offsetY,fullWidth,fullHeight) ? 1 : 0;
}
int __cdecl ProbeSetViewportGeometry(void* handle, int x, int y, int width, int height,
    int offsetX, int offsetY, int fullWidth, int fullHeight, int captureWidth, int captureHeight, double notBefore) {
    return handle && static_cast<Capture*>(handle)->ViewportGeometry(x,y,width,height,
        offsetX,offsetY,fullWidth,fullHeight,captureWidth,captureHeight,notBefore) ? 1 : 0;
}
void __cdecl ProbeHoldViewport(void* handle) { if (handle) static_cast<Capture*>(handle)->HoldViewport(); }
int __cdecl ProbeSetSharpness(void* handle, float value) {
    return handle && static_cast<Capture*>(handle)->Sharpness(value) ? 1 : 0;
}
int __cdecl ProbeSetPostprocess(void* handle,int cas,float sharp,int feedback) {
    return handle && static_cast<Capture*>(handle)->Postprocess(cas,sharp,feedback)?1:0;
}
int __cdecl ProbeSetPostprocessV3(void* handle,int cas,float sharp,int feedback,int stage,int fixedStrength) {
    return handle && (fixedStrength==0 || fixedStrength==1) &&
        static_cast<Capture*>(handle)->Postprocess(cas,sharp,feedback,stage,fixedStrength==1)?1:0;
}
int __cdecl ProbeSetPostprocessV2(void* handle,int cas,float sharp,int feedback,int stage) {
    return handle && static_cast<Capture*>(handle)->Postprocess(cas,sharp,feedback,stage)?1:0;
}
int __cdecl ProbeGetCasStageStats(void* handle,ProbeCasStageStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeCasStageStats))return 0;
    static_cast<Capture*>(handle)->CasStageStats(*stats);return 1;
}
int __cdecl ProbeResetFeedback(void* handle) {
    if(!handle)return 0;static_cast<Capture*>(handle)->ResetFeedback();return 1;
}
extern "C" __declspec(dllexport) const char* __cdecl ProbeGetCasLicense() {return CompositorShaders::CasLicense;}
int __cdecl ProbeGetPostprocessStats(void* handle,ProbePostprocessStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbePostprocessStats))return 0;
    static_cast<Capture*>(handle)->PostprocessStats(*stats);return 1;
}
void __cdecl ProbeSetMode(void* handle, int mode) { if (handle) static_cast<Capture*>(handle)->Mode(mode); }
void __cdecl ProbeRequestProof(void* handle) { if (handle) static_cast<Capture*>(handle)->RequestProof(); }
int __cdecl ProbeGrabLatestFrame(void* handle, uint8_t* buffer, uint32_t bufferSize, uint32_t* outWidth, uint32_t* outHeight) {
    return handle ? static_cast<Capture*>(handle)->GrabLatestFrame(buffer, bufferSize, outWidth, outHeight) : 0;
}
int __cdecl ProbeGrabCompositeFrame(void* handle, uint8_t* buffer, uint32_t bufferSize, uint32_t* outWidth, uint32_t* outHeight) {
    return handle ? static_cast<Capture*>(handle)->GrabLatestFrame(buffer,bufferSize,outWidth,outHeight,true) : 0;
}
void __cdecl ProbeRequestContentProof(void* handle) { if (handle) static_cast<Capture*>(handle)->RequestContentProof(); }
int __cdecl ProbeGetContentStats(void* handle, ProbeContentStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeContentStats)) return 0;
    static_cast<Capture*>(handle)->ContentStats(*stats); return 1;
}
int __cdecl ProbeGetStats(void* handle, ProbeStats* stats) {
    if (!handle || !stats || stats->size != sizeof(ProbeStats)) return 0;
    static_cast<Capture*>(handle)->Stats(*stats); return 1;
}
int __cdecl ProbeGetWorkStats(void* handle, ProbeWorkStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeWorkStats)) return 0;
    static_cast<Capture*>(handle)->WorkStats(*stats);return 1;
}
int __cdecl ProbeGetTimingStats(void* handle, ProbeTimingStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeTimingStats))return 0;
    static_cast<Capture*>(handle)->TimingStats(*stats);return 1;
}
int __cdecl ProbeGetWorldGapStats(void* handle, ProbeWorldGapStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeWorldGapStats))return 0;
    static_cast<Capture*>(handle)->WorldGapStats(*stats);return 1;
}
int __cdecl ProbeSetDevTextureId(void* handle,const wchar_t* id) {
    if(!handle) return 0;
    try {return static_cast<Capture*>(handle)->SetDevTextureId(id)?1:0;} catch(...) {return 0;}
}
int __cdecl ProbeSetDevRenderHeight(void* handle,int height) {
    return handle && static_cast<Capture*>(handle)->SetDevHeight(height);
}
int __cdecl ProbeGetDevPresentedSize(void* handle,int* w,int* h,double* stamp) {
    return handle && w && h && stamp && static_cast<Capture*>(handle)->GetDevShown(*w,*h,*stamp);
}
int __cdecl ProbeGetSourceCounters(void* handle,ProbeSourceCounters* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeSourceCounters))return 0;
    static_cast<Capture*>(handle)->SourceCounters(*stats);return 1;
}
extern "C" __declspec(dllexport) int __cdecl ProbeEnableDevPacing(void* handle,int mode) {
    if(!handle || (mode!=1 && mode!=2))return 0;
    try { return static_cast<Capture*>(handle)->EnablePacing(mode==2)?1:0; } catch(...) { return 0; }
}
extern "C" __declspec(dllexport) int __cdecl ProbeReadGpuPacingV1(void* handle,uint64_t after,GpuPacingRow* rows,int capacity,int stride) {
    if(!handle || !rows || capacity<1 || capacity>1024 || stride!=sizeof(GpuPacingRow))return -1;
    return static_cast<Capture*>(handle)->ReadGpuPacing(after,rows,capacity);
}
extern "C" __declspec(dllexport) int __cdecl ProbeReadDevPacingV1(void* handle,uint64_t after,DevPacingSample* rows,int capacity,int stride) {
    if(!handle || !rows || capacity<1 || capacity>1024 || stride!=sizeof(DevPacingSample))return -1;
    return static_cast<Capture*>(handle)->ReadPacing(after,rows,capacity);
}
int __cdecl ProbeSetHudRaster(void* handle,int layer,const void* pixels,int width,int height,int stride,int x,int y) {
    if(!handle)return 0;
    try {return static_cast<Capture*>(handle)->HudRaster(layer,pixels,width,height,stride,x,y)?1:0;}
    catch (...) {return 0;}
}
uint32_t __cdecl ProbeGetHudRasterRectLayerMask() { return HudPatchMask; }
int __cdecl ProbeSetHudRasterBands(void* handle,const void* pixels,int width,int height,int stride,
    int x,int y,const int* bands,int mask) {
    if(!handle)return 0;
    try {return static_cast<Capture*>(handle)->HudRasterBands(pixels,width,height,stride,x,y,bands,mask)?1:0;}
    catch(...) {return 0;}
}
int __cdecl ProbeGetHudLayerStats(void* handle,int layer,ProbeHudLayerStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeHudLayerStats) || layer<0 || layer>=static_cast<int>(HudPlaneCount))return 0;
    static_cast<Capture*>(handle)->HudLayerStats(layer,*stats);return 1;
}
int __cdecl ProbeSetHudRasterRects(void* handle,int layer,const void* pixels,int width,int height,int stride,
    int x,int y,const int* rectangles,int count) {
    if(!handle)return 0;
    try {return static_cast<Capture*>(handle)->HudRasterRects(layer,pixels,width,height,stride,x,y,rectangles,count);}
    catch(...) {return 0;}
}
extern "C" __declspec(dllexport) int __cdecl ProbeStageFocusFills(void* handle,const uint8_t* atlas,int w,int h,const int* items,int count) {
    if(!handle)return 0;
    try{return static_cast<Capture*>(handle)->StageFocus(atlas,w,h,items,count)?1:0;}catch(...){return 0;}
}
extern "C" __declspec(dllexport) int __cdecl ProbeGetFocusFillStats(void* handle,uint64_t* values,int count) {
    if(!handle || !values || count!=6)return 0;static_cast<Capture*>(handle)->ReadFocus(values);return 1;
}
int __cdecl ProbeGetDirectFxStats(void* handle,ProbeDirectFxStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeDirectFxStats))return 0;
    static_cast<Capture*>(handle)->DirectFxStats(*stats);return 1;
}
int __cdecl ProbeSetDirectFxFrame(void* handle,const float* items,int count,int casings,
    int impacts,int blood,const float* lights,int lightCount,float maximumResponse,float x,float y,float scale) {
    return handle && static_cast<Capture*>(handle)->CombatFxFrame(items,count,casings,lights,
        lightCount,maximumResponse,x,y,scale,impacts,blood) ? 1 : 0;
}
int __cdecl ProbeGetHudRasterStats(void* handle,ProbeHudRasterStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeHudRasterStats))return 0;
    static_cast<Capture*>(handle)->HudRasterStats(*stats);return 1;
}
int __cdecl ProbeSetHudCostSampling(void* handle,int enabled) {
    if(!handle || (enabled!=0 && enabled!=1))return 0;
    static_cast<Capture*>(handle)->HudCostSampling(enabled!=0);return 1;
}
int __cdecl ProbeGetHudCostStats(void* handle,ProbeHudCostStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeHudCostStats))return 0;
    static_cast<Capture*>(handle)->HudCostStats(*stats);return 1;
}
int __cdecl ProbeGetPresentationDiagStats(void* handle,ProbePresentationDiagStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbePresentationDiagStats))return 0;
    static_cast<Capture*>(handle)->PresentationDiagStats(*stats);return 1;
}
int __cdecl ProbeSetSceneLights(void* handle,const float* lights,int count,float response) {
    return handle && static_cast<Capture*>(handle)->SceneLights(lights,count,response)?1:0;
}
int __cdecl ProbeGetSceneLightStats(void* handle,ProbeSceneLightStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeSceneLightStats))return 0;
    static_cast<Capture*>(handle)->SceneLightStats(*stats);return 1;
}
int __cdecl ProbeGetCaptureSize(void* handle,int32_t* width,int32_t* height,uint64_t* generation) {
    if(!handle || !width || !height || !generation)return 0;
    static_cast<Capture*>(handle)->CaptureSize(*width,*height,*generation);return 1;
}
int __cdecl ProbeGetCaptureStatus(void* handle,ProbeCaptureStatus* status) {
    if(!handle || !status || status->size!=sizeof(ProbeCaptureStatus))return 0;
    static_cast<Capture*>(handle)->CaptureStatus(*status); return 1;
}
int __cdecl ProbeCommitCaptureViewport(void* handle,uint64_t generation,uint64_t extentRevision,uint64_t mapping,
    int x,int y,int width,int height,int offsetX,int offsetY,int fullWidth,int fullHeight,
    int captureWidth,int captureHeight,double notBefore) {
    return handle && static_cast<Capture*>(handle)->CommitCaptureViewport(generation,extentRevision,mapping,
        x,y,width,height,offsetX,offsetY,fullWidth,fullHeight,captureWidth,captureHeight,notBefore) ? 1 : 0;
}
int __cdecl ProbeRefreshCaptureItem(void* handle,uint64_t generation,uint64_t extentRevision) {
    return handle && static_cast<Capture*>(handle)->RefreshCaptureItem(generation,extentRevision) ? 1 : 0;
}
void __cdecl ProbeStop(void* handle) { delete static_cast<Capture*>(handle); }

void* __cdecl ProbeStartWorld(HWND source, DWORD sourcePid, HWND output, uint32_t vendor, int borderless) {
    try { return new Capture(source,sourcePid,output,vendor,30,borderless==1); } catch (...) { return nullptr; }
}
int __cdecl ProbeRequestBorderless() {
    try {
        init_apartment(apartment_type::multi_threaded);
        int result=0;
        try {
            auto access=GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless).get();
            result=access==winrt::Windows::Security::Authorization::AppCapabilityAccess::AppCapabilityAccessStatus::Allowed ? 1 : 2;
        } catch (...) { result=-1; }
        uninit_apartment(); return result;
    } catch (...) { return -1; }
}
int __cdecl ProbeSetMatrix(void* handle, const float* settings) {
    return handle && static_cast<Capture*>(handle)->Matrix(settings) ? 1 : 0;
}
int __cdecl ProbeSetNightVision(void* handle,const float* settings,int count,int64_t scene,
        const float* grade,int useLut,const uint8_t* upload,int byteCount) {
    return handle && static_cast<Capture*>(handle)->NightVision(settings,count,scene,grade,useLut,upload,byteCount)?1:0;
}
int __cdecl ProbeSetLut(void* handle, const uint8_t* rgba) {
    return handle && static_cast<Capture*>(handle)->SetLut(rgba) ? 1 : 0;
}
void __cdecl ProbeClearLut(void* handle) { if (handle) static_cast<Capture*>(handle)->ClearLut(); }
void __cdecl ProbeSetActive(void* handle, int active) { if (handle) static_cast<Capture*>(handle)->Active(active!=0); }
int __cdecl ProbeSetWeather(void* handle, int type, float intensity, int quality, uint32_t seed) {
    return handle && static_cast<Capture*>(handle)->Weather(type,intensity,quality,seed) ? 1 : 0;
}
int __cdecl ProbeSetWeatherCamera(void* handle,float x,float y,float scale,float groundMin,float groundMax) {
    return handle && static_cast<Capture*>(handle)->WeatherCamera(x,y,scale,groundMin,groundMax) ? 1 : 0;
}
int __cdecl ProbeSetAtmosphere(void* handle,int preset,const float* params) {
    return handle && static_cast<Capture*>(handle)->Atmosphere(preset,params) ? 1 : 0;
}
int __cdecl ProbeSetAtmosphereStyle(void* handle,int family,const float* params) {
    return handle && static_cast<Capture*>(handle)->AtmosphereStyle(family,params) ? 1 : 0;
}
int __cdecl ProbeSetWeatherStyle(void* handle,int type,int count,const float* params) {
    return handle && static_cast<Capture*>(handle)->WeatherStyle(type,count,params) ? 1 : 0;
}
int __cdecl ProbeSetBulletStyles(void* handle,const float* styles,int count) {
    try { return handle && static_cast<Capture*>(handle)->BulletStyles(styles,count) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeSetBulletAtlas(void* handle,const uint8_t* pixels,int width,int height,int length) {
    try { return handle && static_cast<Capture*>(handle)->BulletAtlas(pixels,width,height,length) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeBulletReady(void* handle) { return handle && static_cast<Capture*>(handle)->BulletReady() ? 1 : 0; }
int __cdecl ProbeSetRayFrame(void* handle,const float* items,int count,float x,float y,float scale) {
    try { return handle && static_cast<Capture*>(handle)->RayFrame(items,count,x,y,scale) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeSetBulletFrame(void* handle,const float* items,int count,float cameraX,float cameraY,float cameraScale) {
    try { return handle && static_cast<Capture*>(handle)->BulletFrame(items,count,cameraX,cameraY,cameraScale) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeSetBulletFrameV2(void* handle,const float* items,int count,float cameraX,float cameraY,float cameraScale,
    int ordinaryEpoch,int ordinaryFrame,int chainEpoch,int chainFrame) {
    try { return handle && static_cast<Capture*>(handle)->BulletFrame(items,count,cameraX,cameraY,cameraScale,
        ordinaryEpoch,ordinaryFrame,chainEpoch,chainFrame) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeGetBulletSyncStats(void* handle,ProbeBulletSyncStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeBulletSyncStats))return 0;
    static_cast<Capture*>(handle)->BulletSyncStats(*stats);return 1;
}
int __cdecl ProbeGetBulletSourceStats(void* handle,ProbeBulletSourceStats* stats) {
    if(!handle || !stats || stats->size!=sizeof(ProbeBulletSourceStats))return 0;
    static_cast<Capture*>(handle)->BulletSourceStats(*stats);return 1;
}
int __cdecl ProbeSetCombatFxAtlas(void* handle,const uint8_t* pixels,int width,int height,int length) {
    try { return handle && static_cast<Capture*>(handle)->CombatFxAtlas(pixels,width,height,length) ? 1 : 0; }
    catch(...) { return 0; }
}
int __cdecl ProbeCombatFxReady(void* handle) { return handle && static_cast<Capture*>(handle)->CombatFxReady() ? 1 : 0; }
int __cdecl ProbeSetCombatFxFrame(void* handle,const float* items,int count,int casings,const float* lights,int lightCount,float maximumResponse,float cameraX,float cameraY,float cameraScale) {
    return handle && static_cast<Capture*>(handle)->CombatFxFrame(items,count,casings,lights,lightCount,maximumResponse,cameraX,cameraY,cameraScale) ? 1 : 0;
}
