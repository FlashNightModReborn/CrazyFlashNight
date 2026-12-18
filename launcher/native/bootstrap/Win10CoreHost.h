#pragma once

#include <windows.h>
#include <intrin.h>

// #485: the SDK generates both apphosts for the same Core.dll. We only
// select a verified file. Never write an exploit-protection override, change
// an installed image or retry a launch which may have touched player state.
namespace Win10CoreHost {

enum class Evidence { Unknown, No, Yes };
enum class ImagePolicy { Unknown, Absent, Present };
enum class Apc { NotProbed, Available, Missing, UnsupportedFlags, Unknown };
struct Probe {
    DWORD build;
    Evidence win10Client;
    Evidence nativeAmd64;
    Evidence shadowStackCpu;
    Apc apc;
    DWORD error;
    ImagePolicy imagePolicy;
    DWORD policyError;
};

inline bool IsTarget(const Probe& p)
{
    // User-mode hardware-enforced stack protection starts with 2004.
    return p.win10Client == Evidence::Yes && p.build >= 19041 && p.build <= 19045 &&
           p.nativeAmd64 == Evidence::Yes && p.shadowStackCpu == Evidence::Yes;
}

inline bool UseCompatibilityHost(const Probe& p)
{
    return IsTarget(p) && (p.apc == Apc::Missing || p.apc == Apc::UnsupportedFlags) &&
           p.imagePolicy == ImagePolicy::Absent;
}

constexpr wchar_t StandardPath[] = L"\\runtime\\CRAZYFLASHER7MercenaryEmpire.Core.exe";
constexpr wchar_t CompatibilityPath[] = L"\\runtime\\CRAZYFLASHER7MercenaryEmpire.Core.Win10.exe";

inline const wchar_t* SelectPath(const Probe& p)
{
    return UseCompatibilityHost(p) ? CompatibilityPath : StandardPath;
}

inline const wchar_t* EvidenceName(Evidence value)
{
    return value == Evidence::Yes ? L"yes" : value == Evidence::No ? L"no" : L"unknown";
}

inline const wchar_t* ImagePolicyName(ImagePolicy value)
{
    return value == ImagePolicy::Present ? L"present" :
           value == ImagePolicy::Absent ? L"absent" : L"unknown";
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

inline ImagePolicy ClassifyPolicyLookup(LSTATUS status)
{
    if (status == ERROR_SUCCESS || status == ERROR_MORE_DATA) return ImagePolicy::Present;
    if (status == ERROR_FILE_NOT_FOUND || status == ERROR_PATH_NOT_FOUND) return ImagePolicy::Absent;
    return ImagePolicy::Unknown;
}

inline ImagePolicy CombinePolicyPresence(ImagePolicy left, ImagePolicy right)
{
    if (left == ImagePolicy::Present || right == ImagePolicy::Present) return ImagePolicy::Present;
    if (left == ImagePolicy::Unknown || right == ImagePolicy::Unknown) return ImagePolicy::Unknown;
    return ImagePolicy::Absent;
}

// Image-name / exact-path policies do not transfer to a differently named EXE.
// Refuse automatic alias selection if the original image has any IFEO key
// (including FilterFullPath children), or an explicit machine/user GPO value.
// Read only existence, never parse, copy, weaken, or remove mitigation settings.
// An empty key or a filter for another installation can conservatively keep the
// standard host. Unknown access is also standard; compatibility is not authority.
inline ImagePolicy DetectStandardImagePolicy(DWORD& error)
{
    constexpr wchar_t ifeo[] =
        L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\"
        L"CRAZYFLASHER7MercenaryEmpire.Core.exe";
    constexpr wchar_t groupPolicy[] =
        L"SOFTWARE\\Policies\\Microsoft\\Windows NT\\MitigationOptions\\ProcessMitigationOptions";
    constexpr wchar_t imageName[] = L"CRAZYFLASHER7MercenaryEmpire.Core.exe";
    const REGSAM views[] = { KEY_WOW64_64KEY, KEY_WOW64_32KEY };
    const HKEY roots[] = { HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER };
    ImagePolicy observed = ImagePolicy::Absent;
    error = ERROR_SUCCESS;
    for (REGSAM view : views) {
        HKEY key = nullptr;
        LSTATUS status = RegOpenKeyExW(HKEY_LOCAL_MACHINE, ifeo, 0, KEY_QUERY_VALUE | view, &key);
        if (status == ERROR_SUCCESS) RegCloseKey(key);
        ImagePolicy next = ClassifyPolicyLookup(status);
        if (next == ImagePolicy::Unknown && error == ERROR_SUCCESS) error = static_cast<DWORD>(status);
        observed = CombinePolicyPresence(observed, next);
        for (HKEY root : roots) {
            key = nullptr;
            status = RegOpenKeyExW(root, groupPolicy, 0, KEY_QUERY_VALUE | view, &key);
            if (status == ERROR_SUCCESS) {
                DWORD size = 0;
                status = RegQueryValueExW(key, imageName, nullptr, nullptr, nullptr, &size);
                RegCloseKey(key);
            }
            next = ClassifyPolicyLookup(status);
            if (next == ImagePolicy::Unknown && error == ERROR_SUCCESS) error = static_cast<DWORD>(status);
            observed = CombinePolicyPresence(observed, next);
        }
    }
    return observed;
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
                    os.dwMajorVersion == 10 && os.dwMinorVersion == 0 && p.build < 22000
                    ? Evidence::Yes : Evidence::No;
    if (p.win10Client != Evidence::Yes) return p;
    using MachineQuery = BOOL (WINAPI*)(HANDLE, USHORT*, USHORT*);
    auto machine = reinterpret_cast<MachineQuery>(GetProcAddress(kernel, "IsWow64Process2"));
    USHORT process = 0, native = 0;
    if (!machine || !machine(GetCurrentProcess(), &process, &native)) return p;
    p.nativeAmd64 = native == IMAGE_FILE_MACHINE_AMD64 && process == IMAGE_FILE_MACHINE_UNKNOWN
                    ? Evidence::Yes : Evidence::No;
    if (p.nativeAmd64 != Evidence::Yes) return p;
    int regs[4] = {};
    __cpuid(regs, 0);
    if (regs[0] < 7) {
        p.shadowStackCpu = Evidence::No;
        return p;
    }
    __cpuidex(regs, 7, 0);
    p.shadowStackCpu = (regs[2] & (1 << 7)) != 0 ? Evidence::Yes : Evidence::No; // CPUID.07H.0H:ECX.CET_SS
    if (!IsTarget(p)) return p;

    // Resolve dynamically so a missing export cannot prevent bootstrap startup.
    using QueueSpecial = BOOL (WINAPI*)(PAPCFUNC, HANDLE, ULONG_PTR, DWORD);
    auto queue = reinterpret_cast<QueueSpecial>(GetProcAddress(kernel, "QueueUserAPC2"));
    // QUEUE_USER_APC_FLAGS_SPECIAL_USER_APC | QUEUE_USER_APC_CALLBACK_DATA_CONTEXT
    constexpr DWORD flags = 0x00000001 | 0x00010000;
    bool accepted = queue && queue(EmptyCallback, GetCurrentThread(), 0, flags);
    p.error = accepted ? ERROR_SUCCESS : GetLastError();
    p.apc = ClassifyApc(queue != nullptr, accepted, p.error);
    if (p.apc == Apc::Missing || p.apc == Apc::UnsupportedFlags) {
        p.imagePolicy = DetectStandardImagePolicy(p.policyError);
    }
    return p;
}

struct ShadowStackObservation {
    Evidence state;
    DWORD error;
};

inline ShadowStackObservation QueryShadowStack(HANDLE process)
{
    if (!process || process == INVALID_HANDLE_VALUE) return { Evidence::Unknown, ERROR_INVALID_HANDLE };
    // A process which already exited is not evidence that the protection was off.
    DWORD wait = WaitForSingleObject(process, 0);
    if (wait != WAIT_TIMEOUT) {
        return { Evidence::Unknown, wait == WAIT_OBJECT_0 ? ERROR_PROCESS_ABORTED : GetLastError() };
    }
    HMODULE kernel = GetModuleHandleW(L"kernel32.dll");
    if (!kernel) return { Evidence::Unknown, ERROR_MOD_NOT_FOUND };
    using QueryPolicy = BOOL (WINAPI*)(HANDLE, PROCESS_MITIGATION_POLICY, PVOID, SIZE_T);
    auto query = reinterpret_cast<QueryPolicy>(GetProcAddress(kernel, "GetProcessMitigationPolicy"));
    if (!query) return { Evidence::Unknown, ERROR_PROC_NOT_FOUND };
    PROCESS_MITIGATION_USER_SHADOW_STACK_POLICY policy = {};
    if (!query(process, ProcessUserShadowStackPolicy, &policy, sizeof(policy))) {
        return { Evidence::Unknown, GetLastError() };
    }
    wait = WaitForSingleObject(process, 0);
    if (wait != WAIT_TIMEOUT) {
        return { Evidence::Unknown, wait == WAIT_OBJECT_0 ? ERROR_PROCESS_ABORTED : GetLastError() };
    }
    return { policy.EnableUserShadowStack ? Evidence::Yes : Evidence::No, ERROR_SUCCESS };
}

// A generic execution-engine failure alone is not evidence of CET. Even
// the compatibility host may have shadow stacks enabled by explicit policy.
inline bool SuspectCet(const Probe& p, bool known, DWORD exitCode, Evidence shadowStackActive)
{
    return IsTarget(p) && (p.apc == Apc::Missing || p.apc == Apc::UnsupportedFlags) &&
           known && exitCode == 0x80131506UL && shadowStackActive == Evidence::Yes;
}

} // namespace Win10CoreHost
