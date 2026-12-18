#pragma once

#include <windows.h>
#include <intrin.h>

// #485: the SDK generates both apphosts for the same Core.dll. We only
// select a verified file. Never write an exploit-protection override, change
// an installed image or retry a launch which may have touched player state.
namespace Win10CoreHost {

enum class Apc { NotProbed, Available, Missing, UnsupportedFlags, Unknown };
struct Probe {
    DWORD build;
    bool win10Client;
    bool nativeAmd64;
    bool shadowStackCpu;
    Apc apc;
    DWORD error;
};

inline bool IsTarget(const Probe& p)
{
    // User-mode hardware-enforced stack protection starts with 2004.
    return p.win10Client && p.build >= 19041 && p.build <= 19045 &&
           p.nativeAmd64 && p.shadowStackCpu;
}

inline bool UseCompatibilityHost(const Probe& p)
{
    return IsTarget(p) && (p.apc == Apc::Missing || p.apc == Apc::UnsupportedFlags);
}

constexpr wchar_t StandardPath[] = L"\\runtime\\CRAZYFLASHER7MercenaryEmpire.Core.exe";
constexpr wchar_t CompatibilityPath[] = L"\\runtime\\CRAZYFLASHER7MercenaryEmpire.Core.Win10.exe";

inline const wchar_t* SelectPath(const Probe& p)
{
    return UseCompatibilityHost(p) ? CompatibilityPath : StandardPath;
}

inline const wchar_t* ApcName(Apc value)
{
    switch (value) {
        case Apc::NotProbed: return L"not-probed";
        case Apc::Available: return L"available";
        case Apc::Missing: return L"missing-export";
        case Apc::UnsupportedFlags: return L"unsupported-context";
        default: return L"unknown";
    }
}

inline Apc ClassifyApc(bool exported, bool accepted, DWORD error)
{
    if (!exported) return error == ERROR_PROC_NOT_FOUND ? Apc::Missing : Apc::Unknown;
    if (accepted) return Apc::Available;
    if (error == ERROR_INVALID_PARAMETER || error == ERROR_NOT_SUPPORTED ||
        error == ERROR_CALL_NOT_IMPLEMENTED) return Apc::UnsupportedFlags;
    return Apc::Unknown;
}

// Match CoreCLR Thread::InitializeSpecialUserModeApc. This no-op runs
// exclusively on the calling bootstrap thread. Never target another thread.
inline void CALLBACK EmptyCallback(ULONG_PTR) {}

inline Probe Detect()
{
    Probe p = {};
    HMODULE nt = GetModuleHandleW(L"ntdll.dll");
    HMODULE kernel = GetModuleHandleW(L"kernel32.dll");
    if (!nt || !kernel) return p;
    // GetVersionEx can report an emulated version for an unmanifested EXE.
    using ReadVersion = LONG (WINAPI*)(OSVERSIONINFOW*);
    auto version = reinterpret_cast<ReadVersion>(GetProcAddress(nt, "RtlGetVersion"));
    OSVERSIONINFOEXW os = {};
    os.dwOSVersionInfoSize = sizeof(os);
    if (!version || version(reinterpret_cast<OSVERSIONINFOW*>(&os)) != 0) return p;
    p.build = os.dwBuildNumber;
    p.win10Client = os.wProductType == VER_NT_WORKSTATION &&
                    os.dwMajorVersion == 10 && os.dwMinorVersion == 0 && p.build < 22000;
    if (!p.win10Client) return p;
    using MachineQuery = BOOL (WINAPI*)(HANDLE, USHORT*, USHORT*);
    auto machine = reinterpret_cast<MachineQuery>(GetProcAddress(kernel, "IsWow64Process2"));
    USHORT process = 0, native = 0;
    if (!machine || !machine(GetCurrentProcess(), &process, &native)) return p;
    p.nativeAmd64 = native == IMAGE_FILE_MACHINE_AMD64 && process == IMAGE_FILE_MACHINE_UNKNOWN;
    if (!p.nativeAmd64) return p;
    int regs[4] = {};
    __cpuid(regs, 0);
    if (regs[0] < 7) return p;
    __cpuidex(regs, 7, 0);
    p.shadowStackCpu = (regs[2] & (1 << 7)) != 0; // CPUID.07H.0H:ECX.CET_SS
    if (!IsTarget(p)) return p;

    // Resolve dynamically so a missing export cannot prevent bootstrap startup.
    using QueueSpecial = BOOL (WINAPI*)(PAPCFUNC, HANDLE, ULONG_PTR, DWORD);
    auto queue = reinterpret_cast<QueueSpecial>(GetProcAddress(kernel, "QueueUserAPC2"));
    // QUEUE_USER_APC_FLAGS_SPECIAL_USER_APC | QUEUE_USER_APC_CALLBACK_DATA_CONTEXT
    constexpr DWORD flags = 0x00000001 | 0x00010000;
    bool accepted = queue && queue(EmptyCallback, GetCurrentThread(), 0, flags);
    p.error = accepted ? ERROR_SUCCESS : GetLastError();
    p.apc = ClassifyApc(queue != nullptr, accepted, p.error);
    return p;
}

// A generic execution-engine failure alone is not evidence of CET. Even
// the compatibility host may have shadow stacks enabled by explicit policy.
inline bool SuspectCet(const Probe& p, bool known, DWORD exitCode, bool shadowStackActive)
{
    return UseCompatibilityHost(p) && known && exitCode == 0x80131506UL && shadowStackActive;
}

} // namespace Win10CoreHost
