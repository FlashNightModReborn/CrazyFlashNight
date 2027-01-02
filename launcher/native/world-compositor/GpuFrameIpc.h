#pragma once
#include <windows.h>
#include <cstdint>
#include <string>

// A page belongs to one prewarmed child only. Slot fields are stable while the
// caller owns the corresponding texture mutex. Never treat a page as a frame.
namespace cf7gpu {
inline constexpr uint32_t Magic=0x37475055u;
struct Slot { uint64_t serial; int64_t qpc; uint64_t pts; };
struct Page {
    uint32_t magic,pid,parent;
    volatile LONG epoch;
    LUID adapter;
    uint32_t width,height;
    volatile LONG fault;
    uint32_t reserved;
    Slot slots[3];
};
static_assert(sizeof(Page)==112 && offsetof(Page,slots)==40);
// Startup only. The managed producer writes its HWND in the existing mapping
// at byte 128 before navigating the movie. No additional channel, polling,
// or cross-process window discovery. A texture is never an input grant.
static_assert(sizeof(Page)<=128 && offsetof(Page,parent)==8 && offsetof(Page,pid)==4);
inline bool ValidId(const wchar_t* id) {
    if (!id) return false;
    for (int i=0;i<32;i++) {
        wchar_t c=id[i];
        if (!(c>=L'0' && c<=L'9') && !(c>=L'a' && c<=L'f')) return false;
    }
    return id[32]==0;
}
inline std::wstring Mapping(const std::wstring& id) {
    return L"Local\\CF7GpuWorld1_"+id;
}
// Hints only. Neither transport layout nor synchronization ownership changes.
enum class PacingMode { Off, Baseline, Arrival };
inline PacingMode Pacing() {
    wchar_t value[16]{};
    const DWORD n=GetEnvironmentVariableW(L"CF7_DEV_GPU_PACING",value,16);
    if(!n || n>=16)return PacingMode::Off;
    if(!wcscmp(value,L"baseline"))return PacingMode::Baseline;
    return !wcscmp(value,L"arrival")?PacingMode::Arrival:PacingMode::Off;
}
inline std::wstring ArrivalName(const std::wstring& id) { return Mapping(id)+L"_arrival_v1"; }
inline std::wstring Texture(const std::wstring& id,LONG epoch,int slot) {
    return Mapping(id)+L"_"+std::to_wstring(epoch)+L"_"+std::to_wstring(slot);
}
}
