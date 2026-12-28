#pragma once
#include "Compositor.h"
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <string>

// Read-only DComp submission metadata. No media surface or capture fallback.
class DevVisualSource final {
    struct Header {
        uint32_t magic,generation,width,height,latest,seq;
        int64_t qpc[2];
        uint32_t frame[2];
    };
    static_assert(offsetof(Header,qpc)==24 && offsetof(Header,frame)==40 && sizeof(Header)==48);
    HANDLE file_=nullptr;
    const volatile Header* header_=nullptr;
    LARGE_INTEGER frequency_{};
    void Disconnect() noexcept {
        if(header_) UnmapViewOfFile(const_cast<const Header*>(header_));
        if(file_) CloseHandle(file_);
        header_=nullptr; file_=nullptr;
    }
    bool Open(const std::wstring& name) {
        if(header_) return true;
        file_=OpenFileMappingW(FILE_MAP_READ,FALSE,name.c_str());
        if(!file_) return false;
        header_=static_cast<const Header*>(MapViewOfFile(file_,FILE_MAP_READ,0,0,4096));
        if(!header_) { Disconnect(); return false; }
        return true;
    }
public:
    enum Reason : uint32_t { Ready, Missing, Waiting, Invalid, Mismatched, Stale, Failed, Geometry };
    struct Layout {
        int w,h,clientW,clientH,offsetX,offsetY;
        double fence;
        bool admitted;
        int renderHeight=0;
        double Scale() const {return std::min(clientW/1024.,clientH/576.);}
        bool Fits(uint32_t wTex,uint32_t hTex) const {
            // Chromium's DPI rounding can differ from the integer HWND by 1px.
            if(renderHeight>0 && clientH>0) {
                const double scale=Scale()*std::min(1.,double(renderHeight)/clientH);
                return std::abs(1024*scale-wTex)<=3. && std::abs(576*scale-hTex)<=3.;
            }
            return std::abs(1024*Scale()-wTex)<=2. && std::abs(576*Scale()-hTex)<=2.;
        }
    };
    static bool ValidId(const wchar_t* id) noexcept {
        if(!id) return false;
        for(int i=0;i<32;++i) {
            wchar_t c=id[i];
            if(!((c>=L'0' && c<=L'9') || (c>=L'A' && c<=L'F') || (c>=L'a' && c<=L'f')))return false;
        }
        return id[32]==0;
    }
    DevVisualSource() { QueryPerformanceFrequency(&frequency_); }
    DevVisualSource(const DevVisualSource&)=delete;
    DevVisualSource& operator=(const DevVisualSource&)=delete;
    ~DevVisualSource(){Disconnect();}
    // Visual-host mode has no media stream or texture. The producer reports
    // a real submitted draw. Do not mix it with GPU slot reception metrics.
    bool ObserveVisual(const std::wstring& name,const Layout& layout,double now,double previous,
                       double& stamp,ProbeSourceCounters& counters) noexcept {
        if(!layout.admitted) {counters.reason=Geometry;return false;}
        if(!Open(name)) {counters.reason=Missing;return false;}
        uint32_t serial=header_->seq;
        if(!serial || serial==counters.sequence)return false;
        MemoryBarrier();
        uint32_t magic=header_->magic,generation=header_->generation,w=header_->width,h=header_->height;
        double at=static_cast<double>(header_->qpc[0])*1000./frequency_.QuadPart;
        MemoryBarrier();
        if(serial!=header_->seq || magic!=0x37465653 || !generation || !w || !h || w>8192 || h>8192
            || std::abs(9.*w-16.*h)>16) { counters.reason=Invalid;return false; }
        if(!layout.Fits(w,h)) {counters.reason=Mismatched;return false;}
        if(at<layout.fence || at<=previous || at<now-500 || at>now+5) {counters.reason=Stale;return false;}
        counters.width=w;counters.height=h;counters.generation=generation;counters.sequence=serial;
        stamp=at;counters.reason=Ready;return true;
    }
};
