// Built as a test console only. There is no override switch in the player EXE.
#include "../bootstrap/bootstrap.cpp"

static unsigned checks;
#define EXPECT(test) do { ++checks; if (!(test)) { \
    fprintf(stderr, "FAIL %d: %s\n", __LINE__, #test); return 1; } } while (0)

int wmain(int argc, wchar_t** argv)
{
    using namespace Win10CoreHost;
    const Probe affected = {19045, true, true, true, Apc::Missing, ERROR_PROC_NOT_FOUND};
    EXPECT(ClassifyApc(false, false, ERROR_PROC_NOT_FOUND) == Apc::Missing);
    EXPECT(ClassifyApc(false, false, ERROR_ACCESS_DENIED) == Apc::Unknown);
    EXPECT(ClassifyApc(true, false, ERROR_INVALID_PARAMETER) == Apc::UnsupportedFlags);
    EXPECT(ClassifyApc(true, false, ERROR_NOT_SUPPORTED) == Apc::UnsupportedFlags);
    EXPECT(ClassifyApc(true, false, ERROR_CALL_NOT_IMPLEMENTED) == Apc::UnsupportedFlags);
    EXPECT(ClassifyApc(true, false, ERROR_ACCESS_DENIED) == Apc::Unknown);
    EXPECT(ClassifyApc(true, false, ERROR_NOT_ENOUGH_MEMORY) == Apc::Unknown);
    EXPECT(ClassifyApc(true, true, ERROR_SUCCESS) == Apc::Available);
    const DWORD builds[] = {17763, 19040, 19041, 19042, 19043, 19044, 19045, 20348, 22000, 26200};
    const Apc capabilities[] = {Apc::NotProbed, Apc::Available, Apc::Missing, Apc::UnsupportedFlags, Apc::Unknown};
    for (DWORD build : builds) for (int mask = 0; mask < 8; ++mask) for (auto apc : capabilities) {
        Probe p = {build, (mask & 1) != 0, (mask & 2) != 0, (mask & 4) != 0, apc, 0};
        const bool compat = mask == 7 && build >= 19041 && build <= 19045 &&
                            (apc == Apc::Missing || apc == Apc::UnsupportedFlags);
        EXPECT(wcscmp(SelectPath(p), compat ? CompatibilityPath : StandardPath) == 0);
    }
    EXPECT(SuspectCet(affected, true, 0x80131506, true));
    EXPECT(!SuspectCet(affected, true, 0x80131506, false));
    EXPECT(!SuspectCet(affected, false, 0x80131506, true));
    EXPECT(!SuspectCet(affected, true, 0xc0000005, true));
    Probe good = affected;
    good.apc = Apc::Available;
    EXPECT(!SuspectCet(good, true, 0x80131506, true));
    const Probe actual = Detect();
    printf("native build=%lu apc=%ls selected=%ls\n", actual.build, ApcName(actual.apc), SelectPath(actual));
    if (argc == 2) {
        // Exercise both paths in a disposable, fully verified copy. The existing
        // Guardian shutdown probe exits before profile, game, or save handling.
        IntegrityFailures failures = {};
        EXPECT(PreflightCriticalFiles(argv[1], failures));
        EXPECT(SetEnvironmentVariableW(L"CF7_EXITGUARD_PROBE", L"0"));
        Probe cases[] = {good, affected};
        for (const Probe& p : cases) {
            wchar_t file[MAX_PATH] = {};
            EXPECT(BuildRootPath(argv[1], SelectPath(p), file, MAX_PATH));
            const auto result = LaunchCore(argv[1], file, nullptr);
            printf("guard probe %ls exit=%lu\n", SelectPath(p), result.exitCode);
            EXPECT(result.launchIssued && result.earlyExitObserved && result.exitCodeKnown && result.exitCode == 0);
        }
    } else if (argc != 1) return 2;
    printf("PASS %u checks\n", checks);
    return 0;
}
