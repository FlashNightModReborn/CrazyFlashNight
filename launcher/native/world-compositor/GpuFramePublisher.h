#pragma once
#ifndef CF7_C1_SCENE_COMPAT
#include "GpuFrameIpc.h"
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <wrl.h>
#include <winrt/base.h>
#include <array>
#include <memory>
#include <cstring>

// Producer lives in the development projector on its WebView2 STA. These are
// the COM vtable prefixes of WebView2.Experimental 1.0.4255-prerelease. Keep
// the released SDK on both hosts. Missing interfaces/slots fail this route.
namespace cf7gpu::producer {
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using winrt::check_hresult;
struct Stream;
struct NativeTexture;
struct Env;
struct StreamError;
struct Token { INT64 value; };
struct WebTexture : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE get_Handle(HANDLE*) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Resource(IUnknown**) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Timestamp(UINT64*) = 0;
};
struct FrameArgs : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE get_WebTexture(WebTexture**) = 0;
};
struct __declspec(uuid("9ea4228c-295a-11ed-a261-0242ac120002")) FrameHandler : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Invoke(Stream*,FrameArgs*) = 0;
};
struct __declspec(uuid("77eb4638-2f05-11ed-a261-0242ac120002")) StoppedHandler : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Invoke(Stream*,IUnknown*) = 0;
};
struct __declspec(uuid("52cb8898-c711-401a-8f97-3646831ba72d")) ErrorHandler : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Invoke(Stream*,StreamError*) = 0;
};
struct __declspec(uuid("431721e0-0f18-4d7b-bd4d-e5b1522bb110")) AdapterHandler : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Invoke(Env*,IUnknown*) = 0;
};
struct StartHandler;
struct StopHandler;
struct __declspec(uuid("afca8431-633f-4528-abfe-7fc3bedd8962")) Stream : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE get_Id(LPWSTR*) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddAllowedOrigin(LPCWSTR,BOOL) = 0;
    virtual HRESULT STDMETHODCALLTYPE RemoveAllowedOrigin(LPCWSTR) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_StartRequested(StartHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_StartRequested(Token) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_Stopped(StopHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_Stopped(Token) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateTexture(UINT32,UINT32,NativeTexture**) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetAvailableTexture(NativeTexture**) = 0;
    virtual HRESULT STDMETHODCALLTYPE CloseTexture(NativeTexture*) = 0;
    virtual HRESULT STDMETHODCALLTYPE PresentTexture(NativeTexture*) = 0;
    virtual HRESULT STDMETHODCALLTYPE Stop() = 0;
    virtual HRESULT STDMETHODCALLTYPE add_ErrorReceived(ErrorHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_ErrorReceived(Token) = 0;
    virtual HRESULT STDMETHODCALLTYPE SetD3DDevice(IUnknown*) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_WebTextureReceived(FrameHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_WebTextureReceived(Token) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_WebTextureStreamStopped(StoppedHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_WebTextureStreamStopped(Token) = 0;
};
struct __declspec(uuid("96c27a45-f142-4873-80ad-9d0cd899b2b9")) Env : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE CreateTextureStream(LPCWSTR,IUnknown*,Stream**) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_RenderAdapterLUID(UINT64*) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_RenderAdapterLUIDChanged(AdapterHandler*,Token*) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_RenderAdapterLUIDChanged(Token) = 0;
};

struct Stats {
    UINT64 adapter=0, received=0, published=0, dropped=0, replaced=0, pts=0;
    LONG epoch=0;
    UINT width=0,height=0,format=0;
    HRESULT fault=S_OK;
    UINT stage=0;
};
static_assert(sizeof(Stats)==72);

struct Target {
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<IDXGIKeyedMutex> gate;
    winrt::handle name;
};
struct Publisher : std::enable_shared_from_this<Publisher> {
    Stats stats;
    std::wstring id;
    winrt::handle mapping;
    winrt::handle arrival;
    Page* page=nullptr;
    ComPtr<Env> env;
    ComPtr<Stream> stream;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    std::array<Target,3> targets;
    Token onFrame{},onError{},onStop{},onAdapter{};
    bool frames=false,errors=false,stopped=false,adapterChanges=false,ending=false;
    static constexpr LPCWSTR Origin=L"https://cf7-dev.local";

    ~Publisher() {
        ending=true;
        if(page) InterlockedExchange(&page->epoch,0);
        if(arrival)SetEvent(arrival.get());
        if(frames) stream->remove_WebTextureReceived(onFrame);
        if(errors) stream->remove_ErrorReceived(onError);
        if(stopped) stream->remove_WebTextureStreamStopped(onStop);
        if(adapterChanges) env->remove_RenderAdapterLUIDChanged(onAdapter);
        if(stream) stream->RemoveAllowedOrigin(Origin);
        if(page) UnmapViewOfFile(page);
    }
    void Fail(HRESULT hr,UINT stage) noexcept {
        if(ending || stats.fault!=S_OK) return;
        stats.stage=stage;
        stats.fault=FAILED(hr) ? hr : E_FAIL;
        if(page) {
            InterlockedExchange(&page->fault,stats.fault);
            InterlockedExchange(&page->epoch,0);
            if(arrival)SetEvent(arrival.get());
        }
    }
    void VerifyAdapter() {
        UINT64 current=0;
        check_hresult(env->get_RenderAdapterLUID(&current));
        // Never publish across adapters. Retire this session on a GPU change.
        if(!current || current!=stats.adapter) throw winrt::hresult_error(DXGI_ERROR_DEVICE_RESET);
    }
    void Open(IUnknown* raw,LPCWSTR session,DWORD parent) {
        stats.stage=1;
        id=session;
        check_hresult(raw->QueryInterface(IID_PPV_ARGS(&env)));
        UINT64 preferred=0;
        // Initial startup can report ERROR_NOT_FOUND until ANGLE starts.
        // In that case provision the first hardware adapter, but require a
        // positive match on the actual stream before publishing anything.
        HRESULT hr=env->get_RenderAdapterLUID(&preferred);
        if(hr!=HRESULT_FROM_WIN32(ERROR_NOT_FOUND)) check_hresult(hr);
        ComPtr<IDXGIFactory1> factory;
        check_hresult(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
        stats.stage=2;
        for(UINT i=0;;++i) {
            ComPtr<IDXGIAdapter1> adapter;
            check_hresult(factory->EnumAdapters1(i,&adapter));
            DXGI_ADAPTER_DESC1 desc{};
            check_hresult(adapter->GetDesc1(&desc));
            UINT64 luid;
            std::memcpy(&luid,&desc.AdapterLuid,sizeof(luid));
            if((desc.Flags&DXGI_ADAPTER_FLAG_SOFTWARE) || !luid || (preferred && preferred!=luid)) continue;
            check_hresult(D3D11CreateDevice(adapter.Get(),D3D_DRIVER_TYPE_UNKNOWN,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                nullptr,0,D3D11_SDK_VERSION,&device,nullptr,&context));
            stats.adapter=luid;
            break;
        }
        stats.stage=3;
        wchar_t root[2]{};
        if(Pacing()==PacingMode::Arrival &&
           GetEnvironmentVariableW(L"CF7_DEV_GPU_ROOT",root,2)==1 && root[0]==L'1') {
            // Construct before advertising the page. A session has exactly
            // one root consumer. Never wait for it on the WebView thread.
            const auto eventName=ArrivalName(id);
            HANDLE ready=CreateEventW(nullptr,FALSE,FALSE,eventName.c_str());
            const DWORD error=GetLastError();
            if(!ready)throw winrt::hresult_error(HRESULT_FROM_WIN32(error));
            if(error==ERROR_ALREADY_EXISTS) {
                CloseHandle(ready);
                throw winrt::hresult_error(HRESULT_FROM_WIN32(error));
            }
            arrival.attach(ready);
        }
        HANDLE file=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,4096,Mapping(id).c_str());
        const DWORD status=GetLastError();
        if(!file) throw winrt::hresult_error(HRESULT_FROM_WIN32(status));
        mapping.attach(file);
        if(status==ERROR_ALREADY_EXISTS) throw winrt::hresult_error(HRESULT_FROM_WIN32(status));
        page=static_cast<Page*>(MapViewOfFile(file,FILE_MAP_WRITE,0,0,4096));
        if(!page) winrt::throw_last_error();
        page->pid=GetCurrentProcessId(); page->parent=parent;
        std::memcpy(&page->adapter,&stats.adapter,sizeof(LUID));
        MemoryBarrier(); page->magic=Magic;
        stats.stage=4;
        check_hresult(env->CreateTextureStream(L"cf7world",device.Get(),&stream));
        check_hresult(stream->AddAllowedOrigin(Origin,TRUE));
        stats.stage=5;
        const auto weak=weak_from_this();
        check_hresult(stream->add_ErrorReceived(Callback<ErrorHandler>([weak](Stream*,StreamError*)->HRESULT {
            if(auto self=weak.lock()) self->Fail(E_FAIL,21);
            return S_OK;
        }).Get(),&onError));
        errors=true;
        check_hresult(stream->add_WebTextureStreamStopped(Callback<StoppedHandler>([weak](Stream*,IUnknown*)->HRESULT {
            if(auto self=weak.lock()) self->Fail(HRESULT_FROM_WIN32(ERROR_BROKEN_PIPE),22);
            return S_OK;
        }).Get(),&onStop));
        stopped=true;
        check_hresult(env->add_RenderAdapterLUIDChanged(Callback<AdapterHandler>([weak](Env*,IUnknown*)->HRESULT {
            if(auto self=weak.lock()) {
                try { self->VerifyAdapter(); }
                catch(...) { self->Fail(winrt::to_hresult(),23); }
            }
            return S_OK;
        }).Get(),&onAdapter));
        adapterChanges=true;
        check_hresult(stream->add_WebTextureReceived(Callback<FrameHandler>([weak](Stream*,FrameArgs* args)->HRESULT {
            if(auto self=weak.lock(); self && !self->ending && self->stats.fault==S_OK) {
                try { self->Receive(args); }
                catch(...) { self->Fail(winrt::to_hresult(),self->stats.stage); }
            }
            return S_OK;
        }).Get(),&onFrame));
        frames=true;
        if(stats.fault!=S_OK) check_hresult(stats.fault);
        stats.stage=0;
    }
    void Resize(UINT width,UINT height) {
        stats.stage=12;
        InterlockedExchange(&page->epoch,0);
        if(stats.epoch==LONG_MAX) throw winrt::hresult_error(E_UNEXPECTED);
        const LONG epoch=stats.epoch+1;
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width=width;desc.Height=height;desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.MipLevels=1;desc.ArraySize=1;desc.SampleDesc.Count=1;
        desc.BindFlags=D3D11_BIND_SHADER_RESOURCE|D3D11_BIND_RENDER_TARGET;
        desc.MiscFlags=D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX|D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
        for(int i=0;i<3;++i) {
            auto& slot=targets[i];
            slot=Target{};
            check_hresult(device->CreateTexture2D(&desc,nullptr,&slot.texture));
            check_hresult(slot.texture.As(&slot.gate));
            ComPtr<IDXGIResource1> resource;
            check_hresult(slot.texture.As(&resource));
            check_hresult(resource->CreateSharedHandle(nullptr,DXGI_SHARED_RESOURCE_READ|DXGI_SHARED_RESOURCE_WRITE,
                Texture(id,epoch,i).c_str(),slot.name.put()));
            page->slots[i]={};
        }
        stats.width=page->width=width;stats.height=page->height=height;
        stats.epoch=epoch;
        InterlockedExchange(&page->epoch,epoch);
    }
    static bool Lock(IDXGIKeyedMutex* gate,UINT64 key) {
        const HRESULT hr=gate->AcquireSync(key,0);
        if(hr==S_OK) return true;
        if(hr==WAIT_TIMEOUT) return false;
        throw winrt::hresult_error(FAILED(hr) ? hr : HRESULT_FROM_WIN32(hr));
    }
    int Claim() {
        // Prefer fully consumed slots. A stopped consumer may leave all
        // three slots in state 1. Reclaim only the oldest available frame.
        int order[]={0,1,2};
        for(int n=0;n<3;++n) {
            const int i=static_cast<int>((stats.published+n)%3);
            if(Lock(targets[i].gate.Get(),0)) return i;
        }
        for(int a=0;a<3;++a)
            for(int b=a+1;b<3;++b)
                if(page->slots[order[b]].serial<page->slots[order[a]].serial) std::swap(order[b],order[a]);
        for(const int i:order) if(Lock(targets[i].gate.Get(),1)) { ++stats.replaced; return i; }
        return -1;
    }
    void Receive(FrameArgs* args) {
        LARGE_INTEGER now{};
        QueryPerformanceCounter(&now);
        ++stats.received;
        stats.stage=10;
        ComPtr<WebTexture> frame;
        check_hresult(args->get_WebTexture(&frame));
        UINT64 pts=0;
        check_hresult(frame->get_Timestamp(&pts));
        if(!pts || pts<=stats.pts) { ++stats.dropped; return; }
        ComPtr<IUnknown> obj;
        check_hresult(frame->get_Resource(&obj));
        ComPtr<ID3D11Texture2D> input;
        check_hresult(obj.As(&input));
        D3D11_TEXTURE2D_DESC d{};
        input->GetDesc(&d);
        stats.format=static_cast<UINT>(d.Format);
        stats.stage=11;
        if(!d.Width || !d.Height || d.Width>8192 || d.Height>8192 || d.SampleDesc.Count!=1 ||
           d.Format!=DXGI_FORMAT_R8G8B8A8_UNORM || d.MipLevels!=1 || d.ArraySize!=1)
            throw winrt::hresult_error(DXGI_ERROR_UNSUPPORTED);
        ComPtr<ID3D11Device> producer;
        input->GetDevice(&producer);
        if(producer.Get()!=device.Get()) throw winrt::hresult_error(DXGI_ERROR_INVALID_CALL);
        if(d.Width!=stats.width || d.Height!=stats.height) {
            VerifyAdapter();
            Resize(d.Width,d.Height);
        }
        stats.stage=13;
        ComPtr<IDXGIKeyedMutex> source;
        check_hresult(input.As(&source));
        if(!Lock(source.Get(),0)) { ++stats.dropped; return; }
        int i=-1;
        try { i=Claim(); }
        catch(...) { source->ReleaseSync(0); throw; }
        if(i<0) { check_hresult(source->ReleaseSync(0)); ++stats.dropped; return; }
        stats.stage=14;
        context->CopyResource(targets[i].texture.Get(),input.Get());
        page->slots[i]={stats.published+1,now.QuadPart,pts};
        MemoryBarrier();
        const HRESULT released=targets[i].gate->ReleaseSync(1);
        check_hresult(source->ReleaseSync(0));
        check_hresult(released);
        check_hresult(device->GetDeviceRemovedReason());
        stats.pts=pts;
        ++stats.published;
        // Publish only after both keyed mutexes are released and the
        // publisher's counters are committed. This is a coalescing hint.
        if(arrival)winrt::check_bool(SetEvent(arrival.get()));
        stats.stage=0;
    }
};
using State=std::shared_ptr<Publisher>;
} // namespace cf7gpu::producer

extern "C" __declspec(dllexport) HRESULT __cdecl Cf7GpuWorldOpen(IUnknown* raw,LPCWSTR id,DWORD parent,
    void** out,cf7gpu::producer::Stats* stats) noexcept {
    if(!raw || !out || !stats || !cf7gpu::ValidId(id) || !parent) return E_INVALIDARG;
    *out=nullptr;
    cf7gpu::producer::State state;
    try {
        state=std::make_shared<cf7gpu::producer::Publisher>();
        state->Open(raw,id,parent);
        *stats=state->stats;
        *out=new cf7gpu::producer::State(state);
        return S_OK;
    } catch(...) {
        const HRESULT hr=winrt::to_hresult();
        if(state) { state->Fail(hr,state->stats.stage); *stats=state->stats; }
        return hr;
    }
}
extern "C" __declspec(dllexport) void __cdecl Cf7GpuWorldRead(void* publisher,cf7gpu::producer::Stats* stats) noexcept {
    if(publisher && stats) *stats=(*static_cast<cf7gpu::producer::State*>(publisher))->stats;
}
extern "C" __declspec(dllexport) void __cdecl Cf7GpuWorldClose(void* publisher) noexcept {
    delete static_cast<cf7gpu::producer::State*>(publisher);
}
#endif
