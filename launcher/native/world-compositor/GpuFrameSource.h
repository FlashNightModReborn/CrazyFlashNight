#pragma once
#include "GpuFrameIpc.h"
#include "DevVisualSource.h"
#include <d3d11_1.h>
#include <winrt/base.h>
#include <array>
#include <cmath>
#include <utility>

// Worker-thread only. An epoch publishes three named shared textures. The page
// is read-only here; a slot's metadata belongs to the holder of its keyed mutex.
// Keep a private SRV so a HUD-only redraw never holds up the producer.
class GpuFrameSource final {
    using Texture=winrt::com_ptr<ID3D11Texture2D>;
    using View=winrt::com_ptr<ID3D11ShaderResourceView>;
    struct Shared {
        Texture texture;
        winrt::com_ptr<IDXGIKeyedMutex> mutex;
    };
    struct Lease {
        IDXGIKeyedMutex* mutex=nullptr;
        Lease()=default;
        Lease(const Lease&)=delete;
        Lease& operator=(const Lease&)=delete;
        void Release() {
            if(auto* owned=std::exchange(mutex,nullptr)) winrt::check_hresult(owned->ReleaseSync(0));
        }
        ~Lease() { if(mutex)mutex->ReleaseSync(0); }
    };
    struct Layout {
        LONG epoch;
        LUID adapter;
        uint32_t width,height;
    };
    const std::wstring id_;
    const DWORD pid_;
    winrt::handle mapping_;
    const volatile cf7gpu::Page* page_=nullptr;
    std::array<Shared,3> slots_{};
    Layout bound_{};
    LARGE_INTEGER frequency_{};
    uint64_t serial_=0,pts_=0;
    double progress_=0;
    static bool SameAdapter(const LUID& a,const LUID& b) {
        return a.LowPart==b.LowPart && a.HighPart==b.HighPart;
    }
    bool Read(Layout& result) const {
        if(const LONG fault=page_->fault)
            throw winrt::hresult_error(FAILED(fault)?fault:E_FAIL,L"GPU frame producer reported a fault");
        const LONG epoch=page_->epoch;
        if(!epoch)return false; // initial startup or resize in progress
        MemoryBarrier();
        const DWORD magic=page_->magic,producer=page_->pid,parent=page_->parent;
        result={epoch,{page_->adapter.LowPart,page_->adapter.HighPart},page_->width,page_->height};
        MemoryBarrier();
        if(epoch!=page_->epoch)return false;
        if(magic!=cf7gpu::Magic || producer!=pid_ || parent!=GetCurrentProcessId())
            throw winrt::hresult_error(E_ACCESSDENIED,L"GPU source identity mismatch");
        if(epoch<0 || epoch<bound_.epoch || !result.width || !result.height ||
            result.width>8192 || result.height>8192 || std::abs(9.*result.width-16.*result.height)>16)
            throw winrt::hresult_error(E_INVALIDARG,L"Invalid GPU source epoch or extent");
        return true;
    }
    bool Bind(ID3D11Device* device,const Layout& next) {
        if(!SameAdapter(next.adapter,bound_.adapter))
            throw winrt::hresult_error(DXGI_ERROR_UNSUPPORTED,L"GPU producer adapter changed");
        if(next.epoch==bound_.epoch) {
            if(next.width!=bound_.width || next.height!=bound_.height)
                throw winrt::hresult_error(E_INVALIDARG,L"GPU source resized without a new epoch");
            return true;
        }
        winrt::com_ptr<ID3D11Device1> device1;
        winrt::check_hresult(device->QueryInterface(__uuidof(ID3D11Device1),device1.put_void()));
        std::array<Shared,3> fresh;
        for(int i=0;i<3;++i) {
            auto& entry=fresh[i];
            const auto name=cf7gpu::Texture(id_,next.epoch,i);
            HRESULT hr=device1->OpenSharedResourceByName(name.c_str(),DXGI_SHARED_RESOURCE_READ|DXGI_SHARED_RESOURCE_WRITE,
                __uuidof(ID3D11Texture2D),entry.texture.put_void());
            if(page_->epoch!=next.epoch)return false; // producer retired these names
            if(FAILED(hr))throw winrt::hresult_error(hr,L"Cannot open a published GPU frame surface");
            D3D11_TEXTURE2D_DESC d{};entry.texture->GetDesc(&d);
            if(d.Width!=next.width || d.Height!=next.height || d.Format!=DXGI_FORMAT_R8G8B8A8_UNORM ||
                d.SampleDesc.Count!=1 || d.SampleDesc.Quality || d.MipLevels!=1 || d.ArraySize!=1)
                throw winrt::hresult_error(E_INVALIDARG,L"Expected a resolved RGBA8 GPU frame");
            entry.mutex=entry.texture.as<IDXGIKeyedMutex>();
        }
        if(page_->epoch!=next.epoch)return false;
        slots_=std::move(fresh);
        bound_=next;
        return true;
    }
public:
    GpuFrameSource(const std::wstring& id,DWORD pid):id_(id),pid_(pid) {
        winrt::check_bool(QueryPerformanceFrequency(&frequency_));
    }
    GpuFrameSource(const GpuFrameSource&)=delete;
    GpuFrameSource& operator=(const GpuFrameSource&)=delete;
    ~GpuFrameSource() { if(page_)UnmapViewOfFile(const_cast<const cf7gpu::Page*>(page_)); }
    bool TryAdapter(LUID& luid) {
        if(!page_) {
            mapping_.attach(OpenFileMappingW(FILE_MAP_READ,FALSE,cf7gpu::Mapping(id_).c_str()));
            if(!mapping_) {
                if(GetLastError()==ERROR_FILE_NOT_FOUND)return false;
                winrt::throw_last_error();
            }
            page_=static_cast<const volatile cf7gpu::Page*>(MapViewOfFile(mapping_.get(),FILE_MAP_READ,0,0,4096));
            if(!page_)winrt::throw_last_error();
        }
        Layout layout{};
        if(!Read(layout))return false;
        bound_.adapter=luid=layout.adapter;
        return true;
    }
    // Worker only. This is the winning slot *after* a successful private copy.
    uint64_t SelectedPts() const noexcept { return pts_; }
    uint64_t SelectedSerial() const noexcept { return serial_; }
    void ResetDeadline() { progress_=0; }
    bool Take(ID3D11Device* device,ID3D11DeviceContext* context,DevVisualSource::Layout& layout,
              double now,double previous,double& stamp,ProbeSourceCounters& counters,Texture& texture,View& view,bool recoveryOwner=false) {
        if(!layout.admitted || layout.renderHeight<1) {
            progress_=0;counters.reason=DevVisualSource::Geometry;return false;
        }
        if(!progress_)progress_=now;
        // A live root that has presented at least one frame freezes input at
        // 2s and bounds the entire release + tagged repaint in the Core. Keep
        // the same private SRV and slot leases available during that recovery.
        // Device errors, process exit and publisher faults still fail immediately.
        const bool recovering=recoveryOwner && serial_!=0;
        if(now-progress_>=(recovering?24000.:10000.)) {
            winrt::check_hresult(device->GetDeviceRemovedReason());
            throw winrt::hresult_error(HRESULT_FROM_WIN32(ERROR_TIMEOUT),recovering?L"GPU root stalled beyond recovery deadline":L"No eligible GPU world frame for 10 seconds");
        }
        counters.reason=DevVisualSource::Waiting;
        Layout next{};
        if(!Read(next))return false;
        if(!layout.Fits(next.width,next.height)) {counters.reason=DevVisualSource::Mismatched;return false;}
        if(!Bind(device,next))return false;
        Lease best;
        cf7gpu::Slot winner{};
        int index=-1;
        for(int i=0;i<3;++i) {
            auto* mutex=slots_[i].mutex.get();
            const HRESULT hr=mutex->AcquireSync(1,0);
            if(hr==WAIT_TIMEOUT)continue;
            if(hr!=S_OK)throw winrt::hresult_error(FAILED(hr)?hr:E_FAIL,L"GPU frame mutex lost");
            Lease candidate;candidate.mutex=mutex;
            MemoryBarrier();
            const auto& shared=page_->slots[i];
            cf7gpu::Slot slot{shared.serial,shared.qpc,shared.pts};
            MemoryBarrier();
            if(page_->epoch!=next.epoch)return false;
            ++counters.gpuFrames;
            const double at=static_cast<double>(slot.qpc)*1000./static_cast<double>(frequency_.QuadPart);
            if(!slot.serial || !slot.pts || slot.qpc<=0 || slot.serial<=serial_ || slot.pts<=pts_ ||
                at<layout.fence || at<=previous || at<now-500 || at>now+5 || slot.serial<=winner.serial) {
                candidate.Release();++counters.gpuDiscarded;counters.reason=DevVisualSource::Stale;
                continue;
            }
            if(best.mutex){best.Release();++counters.gpuDiscarded;}
            best.mutex=std::exchange(candidate.mutex,nullptr);
            index=i;winner=slot;stamp=at;
        }
        if(index<0 || page_->epoch!=next.epoch)return false;
        if(!texture || counters.width!=next.width || counters.height!=next.height) {
            D3D11_TEXTURE2D_DESC d{};
            d.Width=next.width;d.Height=next.height;d.Format=DXGI_FORMAT_R8G8B8A8_UNORM;
            d.MipLevels=d.ArraySize=d.SampleDesc.Count=1;d.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            view=nullptr;texture=nullptr;
            winrt::check_hresult(device->CreateTexture2D(&d,nullptr,texture.put()));
            winrt::check_hresult(device->CreateShaderResourceView(texture.get(),nullptr,view.put()));
        }
        context->CopyResource(texture.get(),slots_[index].texture.get());
        best.Release();
        if(page_->epoch!=next.epoch) {
            view=nullptr;texture=nullptr;++counters.gpuDiscarded;return false;
        }
        serial_=winner.serial;pts_=winner.pts;progress_=now;
        counters.width=next.width;counters.height=next.height;
        layout.w=static_cast<int>(next.width);layout.h=static_cast<int>(next.height);
        counters.sequence=static_cast<uint32_t>(serial_);counters.generation=static_cast<uint32_t>(next.epoch);
        counters.reason=DevVisualSource::Ready;++counters.gpuConsumed;
        return true;
    }
};
