#pragma once

#include <stdint.h>
#include <stdio.h>
#include <string.h>

// #485: bounded observations, not a second startup authority. A fresh random
// attempt plus the actual process PID/creation time rejects old/concurrent logs.
// Missing, truncated or inaccessible diagnostics remain unknown/pending.
namespace CoreStartupHandoff {

struct Identity {
    char attempt[33];
    uint32_t pid;
    uint64_t created;
};

struct Evidence {
    bool logReadable;
    bool managedEntered;
    bool startupFailed;
    bool terminalReport;
};

enum class Wait { NoHandle, Failed, Running, Exited };
enum class Stage { Unknown, Pending, ManagedEntered, StartupFailed, ExitedZero };

inline bool Valid(const Identity& identity)
{
    if (!identity.pid || !identity.created || identity.attempt[32] != '\0') return false;
    for (unsigned i = 0; i < 32; ++i) {
        const char c = identity.attempt[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

inline bool MatchesLine(const char* line, size_t length, const Identity& identity,
                        const char* phase)
{
    // Consume only complete, exactly formatted managed records. In particular,
    // don't accept marker text inside a native command line or exception detail.
    if (!Valid(identity) || length < 26 || line[0] != '[' || line[24] != ']') return false;
    char expected[256];
    const int count = snprintf(expected, sizeof(expected),
        " [core-startup] [INFO] core.handoff v=1 attempt=%s pid=%u created=%016llX phase=%s",
        identity.attempt, (unsigned)identity.pid, (unsigned long long)identity.created, phase);
    return count > 0 && (size_t)count < sizeof(expected) &&
           length == 25 + (size_t)count && memcmp(line + 25, expected, (size_t)count) == 0;
}

inline Evidence Scan(const char* bytes, size_t length, const Identity& identity,
                     bool startsAtLineBoundary)
{
    Evidence evidence = { true, false, false, false };
    if (!bytes || !Valid(identity)) return evidence;
    size_t start = 0;
    // A tail read may start halfway through a record. Never promote that fragment.
    if (!startsAtLineBoundary) {
        while (start < length && bytes[start] != '\n') ++start;
        if (start < length) ++start;
    }
    for (size_t end = start; end < length; ++end) {
        if (bytes[end] != '\n') continue;
        size_t size = end - start;
        if (size && bytes[start + size - 1] == '\r') --size;
        const char* line = bytes + start;
        evidence.managedEntered |= MatchesLine(line, size, identity, "managed-entered");
        evidence.startupFailed |= MatchesLine(line, size, identity, "startup-failed");
        start = end + 1;
    }
    return evidence;
}

inline bool MatchesTerminalReport(const char* bytes, size_t length, const Identity& identity)
{
    if (!bytes || !Valid(identity)) return false;
    // Only the first complete line, before free-form detail, is a receipt. Ordinary
    // / recoverable reports do not carry it. Never infer ownership from mtime.
    size_t start = 0;
    size_t end = start;
    while (end < length && bytes[end] != '\n') ++end;
    if (end == length) return false;
    size_t size = end - start;
    if (size && bytes[start + size - 1] == '\r') --size;
    char expected[192];
    const int count = snprintf(expected, sizeof(expected),
        "core.terminal_report v=1 attempt=%s pid=%u created=%016llX",
        identity.attempt, (unsigned)identity.pid, (unsigned long long)identity.created);
    return count > 0 && (size_t)count < sizeof(expected) && size == (size_t)count &&
           memcmp(bytes + start, expected, size) == 0;
}

inline Stage Classify(bool issued, Wait wait, bool exitKnown, uint32_t exitCode,
                      const Evidence& evidence)
{
    if (!issued || evidence.startupFailed || evidence.terminalReport ||
        (wait == Wait::Exited && (!exitKnown || exitCode != 0))) return Stage::StartupFailed;
    if (wait == Wait::NoHandle || wait == Wait::Failed) return Stage::Unknown;
    if (wait == Wait::Exited) return Stage::ExitedZero;
    return evidence.managedEntered ? Stage::ManagedEntered : Stage::Pending;
}

inline bool PreserveManagedFailure(const Evidence& evidence, bool exited)
{
    // A bare Exit marker can precede report construction while the Core is
    // alive. Once it exits, only an actual terminal report suppresses the native
    // fallback: integrity/audio invocation failures can exit without any UI.
    return evidence.terminalReport || (evidence.startupFailed && !exited);
}

inline const wchar_t* Name(Stage stage)
{
    switch (stage) {
        case Stage::Pending: return L"handoff-pending";
        case Stage::ManagedEntered: return L"managed-entered";
        case Stage::StartupFailed: return L"startup-failed";
        case Stage::ExitedZero: return L"exited-zero";
        default: return L"handoff-unknown";
    }
}

} // namespace CoreStartupHandoff
