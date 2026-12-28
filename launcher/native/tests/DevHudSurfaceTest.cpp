// GPU integration test for the optional developer HUD link. Exercises the
// real scene and DXGI/DComp handoff, using only known test pixels.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_3.h>
#include <dcomp.h>
#include <dwmapi.h>
#include <winrt/base.h>
#include <cstdio>
#include <vector>
#include <memory>
#include <cmath>
#include "../world-compositor/CompositionScene.h"

using winrt::check_hresult;
using winrt::com_ptr;
using winrt::check_bool;
namespace {
    const char* step = "startup";
    struct Window {
        HWND window = nullptr;
        Window() {
            // WindowFromPoint looks through static text controls. Use an
            // ordinary test class so the pixel ownership guard can succeed.
            WNDCLASSW wc{};
            wc.lpfnWndProc = DefWindowProcW;
            wc.hInstance = GetModuleHandleW(nullptr);
            wc.lpszClassName = L"CF7DeveloperHudPixelTest";
            check_bool(RegisterClassW(&wc) != 0);
            window = CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
                wc.lpszClassName, L"CF7 developer HUD surface probe", WS_POPUP, 64, 64, 192, 128,
                nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
            check_bool(window != nullptr);
            ShowWindow(window, SW_SHOWNOACTIVATE);
        }
        ~Window() { if (window) DestroyWindow(window); }
    };
    void flush() {
        for (int i=0; i<4; ++i) {
            MSG m{};
            while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
            check_hresult(DwmFlush());
        }
    }
    // Examine only two or three known client pixels. Treat occlusion as a
    // failed precondition, never read or save a frame from another application.
    void pixel(HWND hwnd, int x, int y, COLORREF expected) {
        POINT pt{x,y};
        check_bool(ClientToScreen(hwnd, &pt));
        if (WindowFromPoint(pt) != hwnd) throw winrt::hresult_error(E_ABORT,L"Occluded test window");
        auto dc = GetDC(nullptr);
        check_bool(dc != nullptr);
        auto value = GetPixel(dc, pt.x, pt.y);
        ReleaseDC(nullptr,dc);
        if (value == CLR_INVALID || std::abs(int(GetRValue(value))-int(GetRValue(expected)))>12 ||
            std::abs(int(GetGValue(value))-int(GetGValue(expected)))>12 ||
            std::abs(int(GetBValue(value))-int(GetBValue(expected)))>12) {
            std::printf("pixel mismatch at %d,%d expected=%06lx got=%06lx\n",x,y,expected,value);
            throw winrt::hresult_error(E_FAIL);
        }
    }
    void fill(ID3D11DeviceContext* ctx, IDXGISwapChain1* swap, UINT size, UINT color) {
        com_ptr<ID3D11Texture2D> back;
        check_hresult(swap->GetBuffer(0, __uuidof(ID3D11Texture2D), back.put_void()));
        std::vector<UINT> frame(size*size);
        for (UINT y=0; y<size; ++y)
            for (UINT x=0; x<size; ++x)
                frame[y*size+x] = x<size/2 ? color : 0;
        ctx->UpdateSubresource(back.get(), 0, nullptr, frame.data(), size*4, 0);
        check_hresult(swap->Present(0,0));
    }
    void test() {
        Window window;
        auto hwnd = window.window;
        step = "create production scene";
        std::unique_ptr<void,decltype(&CompositionSceneDestroy)> scene(CompositionSceneCreate(hwnd), CompositionSceneDestroy);
        if (!scene) throw winrt::hresult_error(E_FAIL);
        auto s = scene.get();
        if (CompositionSceneBindDevHud(nullptr,nullptr)!=E_INVALIDARG) throw winrt::hresult_error(E_UNEXPECTED);
        check_hresult(CompositionSceneBindDevHud(s,nullptr));
        auto heartbeat = std::vector<UINT>(32*16,0xff00ffff);
        check_hresult(CompositionSceneUploadHud(s, heartbeat.data(), 32, 16, 128, 8, 8));
        step = "create independent producer";
        com_ptr<ID3D11Device> device;
        com_ptr<ID3D11DeviceContext> ctx;
        check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, device.put(), nullptr, ctx.put()));
        auto dxgi = device.as<IDXGIDevice>();
        com_ptr<IDXGIAdapter> adapter;
        check_hresult(dxgi->GetAdapter(adapter.put()));
        com_ptr<IDXGIFactory2> factory;
        check_hresult(adapter->GetParent(__uuidof(IDXGIFactory2),factory.put_void()));
        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Width=192;desc.Height=128;desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count=1;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount=2;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
        desc.Scaling=DXGI_SCALING_STRETCH;desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
        com_ptr<IDXGISwapChain1> world;
        check_hresult(factory->CreateSwapChainForComposition(device.get(),&desc,nullptr,world.put()));
        {
            com_ptr<IUnknown> ref;
            ref.attach(CompositionSceneVisual(s,0));
            if (!ref) throw winrt::hresult_error(E_FAIL);
            check_hresult(ref.as<IDCompositionVisual>()->SetContent(world.get()));
            com_ptr<ID3D11Texture2D> back;
            check_hresult(world->GetBuffer(0,__uuidof(ID3D11Texture2D),back.put_void()));
            auto blue = std::vector<UINT>(192*128,0xff0000ff);
            ctx->UpdateSubresource(back.get(),0,nullptr,blue.data(),192*4,0);
            check_hresult(world->Present(0,0));
        }
        check_hresult(CompositionSceneCommit(s));
        flush();
        step="world and local HUD";
        pixel(hwnd,56,44,RGB(0,0,255));
        pixel(hwnd,12,12,RGB(0,255,255));
        for (int repeat=0;repeat<3;++repeat) {
            step = "surface access";
            winrt::handle handle, reference;
            check_hresult(DCompositionCreateSurfaceHandle(COMPOSITIONOBJECT_ALL_ACCESS,nullptr,handle.put()));
            check_bool(DuplicateHandle(GetCurrentProcess(),handle.get(),GetCurrentProcess(),reference.put(),COMPOSITIONOBJECT_READ,FALSE,0));
            step = "BGRA premultiplied swap";
            desc.Width=1;desc.Height=1;
            com_ptr<IDXGISwapChain1> swap;
            auto media=factory.as<IDXGIFactoryMedia>();
            check_hresult(media->CreateSwapChainForCompositionSurfaceHandle(device.get(),handle.get(),&desc,nullptr,swap.put()));
            step = "first resize";
            check_hresult(swap->ResizeBuffers(0,128,128,DXGI_FORMAT_UNKNOWN,0));
            fill(ctx.get(),swap.get(),128,0xffff0000);
            step="present then attach";
            check_hresult(CompositionSceneBindDevHud(s,reference.get()));
            flush();
            pixel(hwnd,56,44,RGB(255,0,0));
            pixel(hwnd,90,44,RGB(0,0,255));
            pixel(hwnd,12,12,RGB(0,255,255));
            step = "resize when attached";
            check_hresult(swap->ResizeBuffers(0,160,160,DXGI_FORMAT_UNKNOWN,0));
            fill(ctx.get(),swap.get(),160,0xff00ff00);
            flush();
            pixel(hwnd,72,44,RGB(0,255,0));
            pixel(hwnd,90,44,RGB(0,0,255));
            step = "hide with paused producer";
            check_hresult(CompositionSceneBindDevHud(s,nullptr));
            flush();pixel(hwnd,56,44,RGB(0,0,255));
            step = "resume and half alpha";
            fill(ctx.get(),swap.get(),160,0x80800000);
            check_hresult(CompositionSceneBindDevHud(s,reference.get()));
            flush();pixel(hwnd,56,44,RGB(128,0,127));
            check_hresult(CompositionSceneBindDevHud(s,nullptr));
            check_hresult(CompositionSceneBindDevHud(s,nullptr));
            flush();pixel(hwnd,56,44,RGB(0,0,255));
        }
    }
}

int main() {
    try {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        winrt::init_apartment(winrt::apartment_type::single_threaded);
        test();
        std::puts("PASS real scene: two devices, read-only surface, BGRA, resize, clear, rebind, alpha, z-order x3");
        return 0;
    } catch (winrt::hresult_error const& ex) {
        std::printf("FAIL step=%s hr=%08x %ls\n",step,static_cast<unsigned int>(ex.code().value),ex.message().c_str());
        return 1;
    }
}
