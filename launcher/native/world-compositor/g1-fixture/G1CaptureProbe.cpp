// Isolated #353 measurement. Reads WGC before any production viewport or Present.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cwchar>
#include <thread>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;

namespace {
constexpr uint32_t SourceA=0xdf3d6b, SourceB=0x25bfe3, OutputColor=0xf9b111;
struct Hit {
    int x=0, y=0;
    uint32_t pixels=0;
    void Add(int left,int top) {
        if(pixels++==0) { x=left; y=top; }
    }
};

uint32_t Pixel(const D3D11_MAPPED_SUBRESOURCE& map,int x,int y) {
    const auto* row=reinterpret_cast<const uint32_t*>(static_cast<const uint8_t*>(map.pData)
        +static_cast<size_t>(y)*map.RowPitch);
    return row[x]&0xffffff;
}

int Observe(HWND target,DWORD expectedPid,bool output) {
    const char* stage="identity";
    try {
        DWORD pid=0;
        if(!GetWindowThreadProcessId(target,&pid) || pid!=expectedPid) throw hresult_invalid_argument();
        init_apartment();
        stage="device";
        com_ptr<ID3D11Device> device;
        com_ptr<ID3D11DeviceContext> context;
        check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            nullptr,0,D3D11_SDK_VERSION,device.put(),nullptr,context.put()));
        com_ptr<IInspectable> inspectable;
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(),inspectable.put()));
        auto runtimeDevice=inspectable.as<IDirect3DDevice>();
        stage="create_item";
        auto interop=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
        GraphicsCaptureItem item{nullptr};
        check_hresult(interop->CreateForWindow(target,guid_of<GraphicsCaptureItem>(),put_abi(item)));
        const auto seed=item.Size();
        auto poolSize=seed;
        std::printf("created target=%p pid=%lu item=%dx%d\n",static_cast<void*>(target),expectedPid,seed.Width,seed.Height);
        stage="capture";
        constexpr auto format=DirectXPixelFormat::B8G8R8A8UIntNormalized;
        auto pool=Direct3D11CaptureFramePool::CreateFreeThreaded(runtimeDevice,format,2,seed);
        auto session=pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled(false);
        session.StartCapture();

        const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(5);
        int received=0, lastWidth=0, lastHeight=0;
        int64_t firstTime=0;
        uint32_t firstPaint=0;
        bool firstFound=false;
        com_ptr<ID3D11Texture2D> staging;
        while(std::chrono::steady_clock::now()<deadline) {
            auto frame=pool.TryGetNextFrame();
            if(!frame) { std::this_thread::sleep_for(std::chrono::milliseconds(10)); continue; }
            ++received;
            const auto content=frame.ContentSize();
            lastWidth=content.Width;
            lastHeight=content.Height;
            if(content.Width<1 || content.Height<1 || content.Width>8192 || content.Height>8192) continue;
            if(content.Width!=poolSize.Width || content.Height!=poolSize.Height) {
                frame.Close();
                pool.Recreate(runtimeDevice,format,2,content);
                poolSize=content;
                staging=nullptr;
                firstFound=false;
                continue;
            }
            auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
            com_ptr<ID3D11Texture2D> texture;
            check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),texture.put_void()));
            D3D11_TEXTURE2D_DESC desc{};
            texture->GetDesc(&desc);
            const auto width=static_cast<UINT>(content.Width), height=static_cast<UINT>(content.Height);
            if(desc.Width<width || desc.Height<height || desc.Format!=DXGI_FORMAT_B8G8R8A8_UNORM || desc.SampleDesc.Count!=1)
                throw hresult_invalid_argument(L"Unexpected WGC texture extent or format");
            if(!staging) {
                D3D11_TEXTURE2D_DESC td{};
                td.Width=width;
                td.Height=height;
                td.Format=desc.Format;
                td.MipLevels=td.ArraySize=td.SampleDesc.Count=1;
                td.Usage=D3D11_USAGE_STAGING;
                td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
                check_hresult(device->CreateTexture2D(&td,nullptr,staging.put()));
            }
            D3D11_BOX box{0,0,0,width,height,1};
            context->CopySubresourceRegion(staging.get(),0,0,0,0,texture.get(),0,&box);
            const auto qpc=frame.SystemRelativeTime().count();
            texture=nullptr;
            access=nullptr;
            frame.Close();
            D3D11_MAPPED_SUBRESOURCE map{};
            check_hresult(context->Map(staging.get(),0,D3D11_MAP_READ,0,&map));
            Hit a,b,p;
            for(int y=0;y<content.Height;++y) for(int x=0;x<content.Width;++x) {
                switch(Pixel(map,x,y)) {
                    case SourceA: a.Add(x,y); break;
                    case SourceB: b.Add(x,y); break;
                    case OutputColor: p.Add(x,y); break;
                }
            }
            const bool source=a.pixels==16 && b.pixels==16 && b.x-a.x==46 && b.y-a.y==18 && a.x>=25 && a.y>=37;
            const uint32_t paint=source ? Pixel(map,a.x-25,a.y-37) : 0;
            // A small visible center area at a fixed physical screen location is not assumed.
            // The source marker pair independently establishes the raw coordinates first.
            context->Unmap(staging.get(),0);
            if(received<=3 || (source && (!firstFound || paint!=firstPaint)) || p.pixels>0) {
                std::printf("raw qpc100ns=%lld actual=%dx%d pool=%dx%d texture=%ux%u A=%d,%d,%u B=%d,%d,%u P=%u paint=%06X\n",
                    static_cast<long long>(qpc),content.Width,content.Height,poolSize.Width,poolSize.Height,
                    desc.Width,desc.Height,a.x,a.y,a.pixels,b.x,b.y,b.pixels,p.pixels,paint);
            }
            if(output && p.pixels>0 && !source) { std::puts("result=output_negative_control_detected"); return 0; }
            if(!output && p.pixels>0) { std::puts("result=output_leaked_into_source"); return 5; }
            if(!output && source && qpc>0) {
                if(!firstFound) { firstFound=true; firstPaint=paint; firstTime=qpc; }
                else if(paint!=firstPaint && qpc>firstTime) {
                    std::printf("result=two_fresh_source_frames rawA=%d,%d rawB=%d,%d first=%lld second=%lld\n",
                        a.x,a.y,b.x,b.y,static_cast<long long>(firstTime),static_cast<long long>(qpc));
                    return 0;
                }
            }
        }
        std::printf("result=timeout observed=%d lastActual=%dx%d sourceSeen=%d\n",received,lastWidth,lastHeight,firstFound?1:0);
        return 4;
    } catch(const hresult_error& error) {
        std::printf("result=error stage=%s hr=0x%08lX\n",stage,static_cast<unsigned long>(error.code().value));
        return 3;
    }
}
}

int wmain(int argc,wchar_t** argv) {
    if(argc!=4 || (std::wcscmp(argv[3],L"source")!=0 && std::wcscmp(argv[3],L"output")!=0)) return 2;
    const auto target=reinterpret_cast<HWND>(_wcstoui64(argv[1],nullptr,10));
    const auto pid=wcstoul(argv[2],nullptr,10);
    if(!target || !pid) return 2;
    return Observe(target,pid,std::wcscmp(argv[3],L"output")==0);
}
