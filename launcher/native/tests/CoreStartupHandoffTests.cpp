#include "../bootstrap/CoreStartupHandoff.h"
#include <string>

static unsigned checks;
#define EXPECT(test) do { ++checks; if (!(test)) { \
    fprintf(stderr, "FAIL %d: %s\n", __LINE__, #test); return 1; } } while (0)

static std::string Record(const CoreStartupHandoff::Identity& id, const char* phase)
{
    char line[384];
    snprintf(line, sizeof(line),
        "[2026-12-19 00:09:59.201] [core-startup] [INFO] core.handoff v=1 attempt=%s pid=%u created=%016llX phase=%s\r\n",
        id.attempt, (unsigned)id.pid, (unsigned long long)id.created, phase);
    return line;
}

int main()
{
    using namespace CoreStartupHandoff;
    const Identity own = { "0123456789abcdef0123456789abcdef", 31, 0x01DC000012345678ULL };
    Identity other = own;
    const Evidence none = {};
    const std::string entered = Record(own, "managed-entered");
    auto scan = [&](const std::string& value, bool boundary = true) {
        return Scan(value.data(), value.size(), own, boundary);
    };
    EXPECT(Valid(own));
    EXPECT(scan(entered).managedEntered);
    EXPECT(!scan(entered).startupFailed);
    other.pid++;
    EXPECT(!scan(Record(other, "managed-entered")).managedEntered);
    other = own; other.created++;
    EXPECT(!scan(Record(other, "managed-entered")).managedEntered);
    other = own; other.attempt[0] = 'f';
    EXPECT(!scan(Record(other, "managed-entered")).managedEntered);
    EXPECT(!scan(entered.substr(0, entered.size() - 1)).managedEntered);
    EXPECT(!scan(entered, false).managedEntered);
    EXPECT(scan("partial prior line\n" + entered, false).managedEntered);
    EXPECT(!scan("[2026-12-19 00:09:59.201] [bootstrap] [INFO] args=" + entered).managedEntered);
    EXPECT(!scan(entered.substr(0, entered.size() - 2) + " extra\n").managedEntered);
    EXPECT(!scan(Record(own, "ready")).managedEntered);
    const auto failed = scan(entered + Record(own, "startup-failed") + Record(own, "report-written"));
    EXPECT(failed.managedEntered && failed.startupFailed);
    EXPECT(Classify(true, Wait::Running, false, 0, none) == Stage::Pending); // fatal dialog OR slow startup
    EXPECT(Classify(true, Wait::Running, false, 0, scan(entered)) == Stage::ManagedEntered);
    EXPECT(Classify(true, Wait::Running, false, 0, failed) == Stage::StartupFailed); // Steam dialog still alive
    EXPECT(Classify(true, Wait::Running, false, 0, scan(Record(own, "report-written"))) == Stage::Pending);
    EXPECT(Classify(true, Wait::NoHandle, false, 0, scan(entered)) == Stage::Unknown);
    EXPECT(Classify(true, Wait::Failed, false, 0, scan(entered)) == Stage::Unknown);
    EXPECT(Classify(true, Wait::Exited, true, 0, none) == Stage::ExitedZero);
    EXPECT(Classify(true, Wait::Exited, true, 0x80131506, none) == Stage::StartupFailed);
    EXPECT(Classify(true, Wait::Exited, true, 0xc0000005, none) == Stage::StartupFailed);
    EXPECT(Classify(true, Wait::Exited, false, 0, none) == Stage::StartupFailed);
    EXPECT(Classify(false, Wait::NoHandle, false, 0, none) == Stage::StartupFailed);
    const std::string report = "core.terminal_report v=1 attempt=0123456789abcdef0123456789abcdef pid=31 created=01DC000012345678\r\n";
    EXPECT(MatchesTerminalReport(report.data(), report.size(), own));
    other = own; other.pid++;
    EXPECT(!MatchesTerminalReport(report.data(), report.size(), other));
    other = own; other.created++;
    EXPECT(!MatchesTerminalReport(report.data(), report.size(), other));
    other = own; other.attempt[0] = 'f';
    EXPECT(!MatchesTerminalReport(report.data(), report.size(), other));
    EXPECT(!MatchesTerminalReport(report.data(), report.size() - 1, own));
    const auto misplaced = std::string("free-form detail\n") + report;
    EXPECT(!MatchesTerminalReport(misplaced.data(), misplaced.size(), own));
    Evidence summaryOnly = {}; summaryOnly.terminalReport = true;
    EXPECT(Classify(true, Wait::Running, false, 0, summaryOnly) == Stage::StartupFailed);
    EXPECT(PreserveManagedFailure(summaryOnly, true));
    EXPECT(PreserveManagedFailure(summaryOnly, false));
    EXPECT(PreserveManagedFailure(failed, false));
    EXPECT(!PreserveManagedFailure(failed, true)); // bare Exit without report/UI needs native fallback
    EXPECT(!PreserveManagedFailure(none, false));
    EXPECT(Classify(true, Wait::Exited, true, 0, scan(entered)) == Stage::ExitedZero); // singleton acknowledgement
    other = own; other.attempt[0] = 'G';
    EXPECT(!Valid(other));
    other = own; other.pid = 0;
    EXPECT(!Valid(other));
    printf("PASS %u startup handoff checks\n", checks);
    return 0;
}
