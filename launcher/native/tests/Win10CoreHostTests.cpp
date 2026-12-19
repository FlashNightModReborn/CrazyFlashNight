// Built as a test console only. There is no override switch in the player EXE.
#include "../bootstrap/bootstrap.cpp"

static unsigned checks;
#define EXPECT(test) do { ++checks; if (!(test)) { \
    fprintf(stderr, "FAIL %d: %s\n", __LINE__, #test); return 1; } } while (0)

int wmain(int argc, wchar_t** argv)
{
    using namespace Win10CoreHost;
    if (argc == 2 && wcscmp(argv[1], L"--hold-consumer") == 0) {
        // Test-only owned fixture for the production asLoader idle guard.
        // The runner copies this console under each exact Core image name.
        Sleep(15000);
        return 0;
    }
    const Probe affected = {19045, Evidence::Yes, Evidence::Yes, Evidence::Yes,
                            Apc::Missing, ERROR_PROC_NOT_FOUND, ImagePolicy::Absent, ERROR_SUCCESS};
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
        Probe p = {build, (mask & 1) ? Evidence::Yes : Evidence::No,
                   (mask & 2) ? Evidence::Yes : Evidence::No,
                   (mask & 4) ? Evidence::Yes : Evidence::No, apc, 0, ImagePolicy::Absent, 0};
        const bool compat = mask == 7 && build >= 19041 && build <= 19045 &&
                            (apc == Apc::Missing || apc == Apc::UnsupportedFlags);
        EXPECT(wcscmp(SelectPath(p), compat ? CompatibilityPath : StandardPath) == 0);
    }
    // Each incomplete hardware/OS observation is distinct from a measured No,
    // and must retain the standard protected image even when APC is missing.
    for (int unknownField = 0; unknownField < 3; ++unknownField) {
        Probe p = affected;
        if (unknownField == 0) p.win10Client = Evidence::Unknown;
        if (unknownField == 1) p.nativeAmd64 = Evidence::Unknown;
        if (unknownField == 2) p.shadowStackCpu = Evidence::Unknown;
        EXPECT(!UseCompatibilityHost(p));
    }
    EXPECT(ClassifyPolicyLookup(ERROR_SUCCESS) == ImagePolicy::Present);
    EXPECT(ClassifyPolicyLookup(ERROR_MORE_DATA) == ImagePolicy::Present);
    EXPECT(ClassifyPolicyLookup(ERROR_FILE_NOT_FOUND) == ImagePolicy::Absent);
    EXPECT(ClassifyPolicyLookup(ERROR_PATH_NOT_FOUND) == ImagePolicy::Absent);
    EXPECT(ClassifyPolicyLookup(ERROR_ACCESS_DENIED) == ImagePolicy::Unknown);
    EXPECT(ClassifyPolicyLookup(ERROR_INVALID_PARAMETER) == ImagePolicy::Unknown);
    const ImagePolicy policies[] = {ImagePolicy::Unknown, ImagePolicy::Absent, ImagePolicy::Present};
    for (auto left : policies) for (auto right : policies) {
        const auto combined = CombinePolicyPresence(left, right);
        EXPECT((combined == ImagePolicy::Absent) ==
               (left == ImagePolicy::Absent && right == ImagePolicy::Absent));
        Probe p = affected;
        p.imagePolicy = combined;
        EXPECT(UseCompatibilityHost(p) == (combined == ImagePolicy::Absent));
    }
    Probe configured = affected;
    configured.imagePolicy = ImagePolicy::Present;
    EXPECT(wcscmp(SelectPath(configured), StandardPath) == 0);
    // Stronger image policy keeps normal host; a genuine CET-shaped failure
    // still merits the suspected hint. Selection is not a diagnostic oracle.
    EXPECT(SuspectCet(configured, true, 0x80131506, Evidence::Yes));
    EXPECT(SuspectCet(affected, true, 0x80131506, Evidence::Yes));
    EXPECT(!SuspectCet(affected, true, 0x80131506, Evidence::No));
    EXPECT(!SuspectCet(affected, true, 0x80131506, Evidence::Unknown));
    EXPECT(!SuspectCet(affected, false, 0x80131506, Evidence::Yes));
    EXPECT(!SuspectCet(affected, true, 0xc0000005, Evidence::Yes));
    EXPECT(QueryShadowStack(nullptr).state == Evidence::Unknown);
    EXPECT(QueryShadowStack(nullptr).error == ERROR_INVALID_HANDLE);
    HANDLE notAProcess = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    EXPECT(notAProcess != nullptr);
    const auto notAProcessPolicy = QueryShadowStack(notAProcess);
    CloseHandle(notAProcess);
    EXPECT(notAProcessPolicy.state == Evidence::Unknown && notAProcessPolicy.error != ERROR_SUCCESS);
    Probe good = affected;
    good.apc = Apc::Available;
    EXPECT(!SuspectCet(good, true, 0x80131506, Evidence::Yes));
    const Probe actual = Detect();
    printf("native build=%lu os=%ls nativeAmd64=%ls cpuShadowStack=%ls apc=%ls imagePolicy=%ls selected=%ls\n",
           actual.build, EvidenceName(actual.win10Client), EvidenceName(actual.nativeAmd64),
           EvidenceName(actual.shadowStackCpu), ApcName(actual.apc),
           ImagePolicyName(actual.imagePolicy), SelectPath(actual));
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
            printf("guard probe %ls exit=%lu shadowStack=%ls queryError=%lu stage=%ls\n",
                   SelectPath(p), result.exitCode, EvidenceName(result.shadowStack.state),
                   result.shadowStack.error, CoreStartupHandoff::Name(result.stage));
            EXPECT(result.launchIssued && result.earlyExitObserved && result.exitCodeKnown && result.exitCode == 0);
        }
        // Exercise the production Main handoff without entering game/Steam/save
        // handling. The existing argument validator rejects this unknown option
        // after Main's correlated entry and reverse verifier, before Run.
        EXPECT(SetEnvironmentVariableW(L"CF7_EXITGUARD_PROBE", nullptr));
        for (const Probe& p : cases) {
            wchar_t file[MAX_PATH] = {};
            wchar_t rejectedArgument[] = L"--cfn485-invalid-option";
            EXPECT(BuildRootPath(argv[1], SelectPath(p), file, MAX_PATH));
            const auto result = LaunchCore(argv[1], file, rejectedArgument);
            printf("production Main argument-rejection probe %ls exit=%lu managedEntered=%d terminalFailure=%d terminalReport=%d stage=%ls\n",
                   SelectPath(p), result.exitCode, result.evidence.managedEntered,
                   result.evidence.startupFailed, result.evidence.terminalReport,
                   CoreStartupHandoff::Name(result.stage));
            EXPECT(result.launchIssued && result.earlyExitObserved && result.exitCodeKnown && result.exitCode == 2);
            EXPECT(result.evidence.managedEntered);
            // A reverse-verifier failure also returns 2, but emits startup-failed.
            // Reject that false positive for this successful Main-entry probe.
            EXPECT(!result.evidence.startupFailed && !result.evidence.terminalReport);
            EXPECT(result.stage == CoreStartupHandoff::Stage::StartupFailed);
        }
    } else if (argc != 1) return 2;
    printf("PASS %u checks\n", checks);
    return 0;
}
