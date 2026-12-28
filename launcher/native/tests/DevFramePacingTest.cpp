// CPU-only by default. --desktop captures only windows owned by this test.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dcomp.h>
#include <winrt/base.h>
#include <bit>
#include <cstdio>
#include <string>
#include <stdexcept>
#include <vector>
#include "../world-compositor/Compositor.h"
#include "../world-compositor/DevFramePacing.h"

namespace {
void check(bool b,const char* name) { if(!b) throw std::runtime_error(name); }
double ms() {
    LARGE_INTEGER now,frequency;
    QueryPerformanceCounter(&now);QueryPerformanceFrequency(&frequency);
    return 1000.*static_cast<double>(now.QuadPart)/static_cast<double>(frequency.QuadPart);
}

void unit() {
    using namespace std::chrono;
    using P=DevFramePacing;
    auto start=steady_clock::now();
    const auto due=start+microseconds(33333);
    check(P::Earliest(due,start)==start+microseconds(16667),"60Hz floor");
    check(P::Earliest(start,start)==start,"no extra wait");
    check(P::Next(due,start+milliseconds(19),start+milliseconds(22),30,true)==
        start+microseconds(52333),"reset on early grant");
    check(P::Next(due,start,start,30,false)==due+microseconds(33333),"baseline unchanged");
    check(P::Next(due,start,start+milliseconds(80),30,true)==start+milliseconds(80),"late grant");
    P p(true),normal(false);
    p.NotifyArrival();normal.NotifyArrival();
    check(p.Pending()&&!normal.Pending(),"dedicated arrival");
    p.BeforeTake();check(!p.Pending(),"arrival consumed");
    p.Accepted(10);p.Present(1,true,9,12);
    p.Idle(150,false);p.Drained(3);p.Present(1,false,9,22);
    p.Idle(20,true);p.Accepted(201);p.Present(2,true,200,202);
    p.Suspend();p.Accepted(302);p.Present(3,true,311,303);
    DevPacingSample s[5]{};
    check(p.Read(0,s,5)==4 && s[0].freshIntervalMs<0 && s[1].takeToPresentMs<0,"no repeat credit");
    check(s[2].freshIntervalMs==190 && s[2].takeToPresentMs==1 && s[2].sourceAgeMs==2,"stall retained");
    check(s[2].drained==3 && s[2].idleVisits==1 && s[2].heldVisits==1 && s[2].idleMs==170,"idle and drop");
    check(s[3].sourceAgeMs<0 && s[3].freshIntervalMs<0 && (s[3].flags&P::Resumed),"inactive reset");
    for(int i=0;i<1024;++i)p.Present(3,false,0,304+i);
    check(p.Read(0,s,5)==5 && s[0].sequence==5 && p.Read(1027,s,5)==1 && s[0].sequence==1028,"wrap cursor");
    std::puts("PASS pacing clock, baseline, early rebase, repeat, pause, ring loss");
}

using Enable=int(__cdecl*)(void*,int);
using Read=int(__cdecl*)(void*,uint64_t,DevPacingSample*,int,int);
constexpr int W=320,H=180;
void run(HMODULE module,int trial,int mode,int frames,bool visible) {
    using winrt::com_ptr;
    using winrt::check_hresult;
#define LINK(name) auto name##Fn=std::bit_cast<decltype(&name)>(GetProcAddress(module,#name)); check(name##Fn!=nullptr,#name)
    LINK(ProbeStartWorldVisual);LINK(ProbeGetCaptureStatus);LINK(ProbeCommitCaptureViewport);
    LINK(ProbeGetStats);LINK(ProbeGrabLatestFrame);LINK(ProbeStop);
#undef LINK
    auto enable=std::bit_cast<Enable>(GetProcAddress(module,"ProbeEnableDevPacing"));
    auto read=std::bit_cast<Read>(GetProcAddress(module,"ProbeReadDevPacingV1"));
    check(enable && read,"pacing exports");
    auto window=[](DWORD extra,int x,int y) {
        auto h=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|extra,L"STATIC",L"",
            WS_POPUP,x,y,W,H,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
        check(h!=nullptr,"test window");ShowWindow(h,SW_SHOWNOACTIVATE);return h;
    };
    HWND source=window(0,visible?8:-4000,visible?8:-4000);
    HWND output=window(WS_EX_NOREDIRECTIONBITMAP,-4000,-4000);
    com_ptr<IDCompositionDevice> device;
    check_hresult(DCompositionCreateDevice(nullptr,__uuidof(IDCompositionDevice),device.put_void()));
    com_ptr<IDCompositionTarget> target;com_ptr<IDCompositionVisual> visual;
    check_hresult(device->CreateTargetForHwnd(output,TRUE,target.put()));check_hresult(device->CreateVisual(visual.put()));
    check_hresult(target->SetRoot(visual.get()));check_hresult(device->Commit());
    void* handle=ProbeStartWorldVisualFn(source,GetCurrentProcessId(),output,0,0,visual.get());
    check(handle!=nullptr,"start real compositor");
    std::unique_ptr<void,decltype(ProbeStopFn)> release(handle,ProbeStopFn);
    check(!enable(handle,3) && enable(handle,mode) && !enable(handle,mode),"one-shot mode");
    auto paint=[&](int id) {
        MSG message;while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){TranslateMessage(&message);DispatchMessageW(&message);}
        RECT area{0,0,W,H};HDC dc=GetDC(source);
        SetDCBrushColor(dc,RGB((id>>8)&255,id&255,101));
        FillRect(dc,&area,static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
        ReleaseDC(source,dc);GdiFlush();
    };
    ProbeCaptureStatus state{sizeof(ProbeCaptureStatus)};
    auto by=ms()+4500;bool committed=false;
    do {
        paint(60001);Sleep(20);
        ProbeGetCaptureStatusFn(handle,&state);
        if(!committed && state.width==W && state.height==H)
            committed=ProbeCommitCaptureViewportFn(handle,state.generation,state.extentRevision,1,0,0,W,H,0,0,W,H,W,H,ms())==1;
    } while(!state.presentedMapping && ms()<by);
    check(committed && state.presentedMapping==1,"WGC geometry and first presentation");
    check_hresult(device->Commit());
    winrt::handle timer{CreateWaitableTimerExW(nullptr,nullptr,2,TIMER_ALL_ACCESS)};
    check(static_cast<bool>(timer),"high-resolution timer");
    auto wait=[&](double until) {
        auto remain=until-ms();
        if(remain<=0)return;
        LARGE_INTEGER delay{};delay.QuadPart=-std::max<int64_t>(1,static_cast<int64_t>(remain*10000));
        check(SetWaitableTimer(timer.get(),&delay,0,nullptr,nullptr,FALSE)!=FALSE,"arm timer");
        check(WaitForSingleObject(timer.get(),500)==WAIT_OBJECT_0,"timer deadline");
    };
    std::vector<double> submitted(static_cast<size_t>(frames));
    constexpr double period=1000./30.;
    auto first=ms()+30;
    for(int i=-30;i<frames;++i) {
        wait(first+(i+30)*period);paint(i+31);
        if(i>=0)submitted[i]=ms();
    }
    const auto start=first+30*period,finish=start+frames*period;
    wait(finish+120);
    std::vector<DevPacingSample> rows(1024);
    int count=read(handle,0,rows.data(),1024,sizeof(DevPacingSample));
    check(count>0 && rows.front().sequence==1,"valid complete ring");
    ProbeStats stats{sizeof(ProbeStats)};
    check(ProbeGetStatsFn(handle,&stats)==1 && !stats.cpuReadbacks,"no timed readback");
    // One independent readback after the measured interval checks the numbered source.
    std::vector<uint32_t> image(W*H);uint32_t width=0,height=0;
    check(ProbeGrabLatestFrameFn(handle,reinterpret_cast<uint8_t*>(image.data()),W*H*4,&width,&height)==1 &&
        width==W && height==H,"post-run diagnostic");
    uint32_t pixel=image[W*H/2+W/2];
    int observed=static_cast<int>((pixel>>8)&65535);
    check((pixel&255)==101 && observed>=frames+25 && observed<=frames+30,"numbered source end marker");
    std::printf("run,%d,%d,%.4f,%.4f,%d,%d\n",trial,mode,start,finish,frames,observed);
    for(int i=0;i<frames;++i)std::printf("paint,%d,%d,%.4f\n",trial,i+31,submitted[i]);
    for(int i=0;i<count;++i) {
        const auto& s=rows[i];
        std::printf("present,%d,%llu,%llu,%llu,%llu,%llu,%llu,%llu,%llu,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f\n",
            trial,s.sequence,s.source,s.arrivals,s.drained,s.idleVisits,s.heldVisits,s.early,s.flags,
            s.presentQpcMs,s.freshIntervalMs,s.takeToPresentMs,s.sourceAgeMs,s.idleMs,s.gateMs);
    }
    release.reset();DestroyWindow(source);DestroyWindow(output);
}
}
int wmain(int argc,wchar_t** argv) {
    try {
        unit();
        if(argc<=1)return 0;
        check(std::wstring(argv[1])==L"--desktop","bad mode");
        const int frames=argc>2?_wtoi(argv[2]):240;
        check(frames>=60 && frames<=360,"frames out of range");
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        winrt::init_apartment(winrt::apartment_type::single_threaded);
        HMODULE module=LoadLibraryExW(L"FlashCompositorNative.dll",nullptr,LOAD_LIBRARY_SEARCH_APPLICATION_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
        check(module!=nullptr,"local compositor");
        for(int trial=1;trial<=4;++trial)run(module,trial,trial==1||trial==4?1:2,frames,argc>3&&std::wstring(argv[3])==L"--visible");
        return 0;
    } catch(const std::exception& e) {std::printf("FAIL %s\n",e.what());return 1;}
    catch(...) {std::puts("FAIL unexpected error");return 1;}
}
