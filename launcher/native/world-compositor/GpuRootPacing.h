#pragma once
#include "GpuFrameIpc.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <winrt/base.h>

// ProbeReadGpuPacingV1: x64, cdecl, Pack=8, stride=128. One row per S_OK
// Present committed under Capture::mutex_ for the still-current root mapping.
// Timestamps and elapsed times are QPC milliseconds on the CPU. Neither PTS
// nor Present return measures scanout. No GPU query or readback is added.
struct GpuPacingRow {
    uint64_t sequence;       // session ordinal, starts at 1. A gap on read = ring overrun
    uint64_t slotSerial;     // publisher serial of the private SRV, retained for redraw
    uint64_t pts;            // VideoFrame timestamp (us) of that SRV, NOT a QPC sample
    uint64_t flags;          // bit definitions below, no mutually exclusive categories
    uint64_t received;       // cumulative gpuFrames (acquired slots), not JS frame count
    uint64_t discarded;      // cumulative gpuDiscarded. Producer reclaims are separate
    uint64_t arrivalWakes;   // cumulative observed auto-reset hints (coalescing allowed)
    uint64_t idleVisits;     // cumulative held, clean or suppressed no-draw attempts
    double presentQpcMs;     // QPC after Present(1,0) returned
    double freshIntervalMs;  // successive fresh Present returns in this mapping, else -1
    double gateMs;           // pacing + idle waits since last row. Reset on worker suspend
    double acquireCopyMs;    // last Take call incl. bind/keyed mutex/copy submission
    double submitMs;         // Take return to pre-Present, incl. HUD and explicit diagnostics
    double presentMs;        // pre-Present root checks + Present(1,0) to return
    double receiveAgeMs;     // final Take start - producer callback entry for NEW copy, else -1
    double totalAgeMs;       // Present return - producer callback entry, including redraws
};
static_assert(sizeof(GpuPacingRow)==128 && offsetof(GpuPacingRow,presentQpcMs)==64);

namespace cf7gpu {
// Absolute QPC-ms arithmetic, independently exercisable with a synthetic clock.
// Publishing three textures does not grant three renders. Borrow at most a
// half tick, then repay it on the same presentation budget. Late frames do
// not accumulate tokens. Only the existing visible-HUD override charges 60 Hz.
class RootBudget {
    double last_=-1, due_=0, poll_=0, backoff_=0, retry_=0;
    bool grace_=false;
public:
    static constexpr double Period=1000./30., Half=Period/2;
    double Regular() const noexcept {
        return std::max(poll_,due_+(grace_?4.:0.));
    }
    double Target(bool hint) const noexcept {
        const double ordinary=Regular();
        if(!hint && !retry_)return ordinary;
        const double floor=last_<0 ? 0. : std::max(last_+Half,due_-Half);
        return std::min(ordinary,std::max({floor,backoff_,hint?0.:retry_}));
    }
    // An idle visit never charges a render. The publisher can signal before
    // GPU completion makes AcquireSync(1,0) succeed. Permit ONE short retry
    // per actual hint, still under the same floor and never holding a lease.
    void Skip(double now,bool early,bool retry,bool held) noexcept {
        backoff_=now+2.;
        retry_=retry ? backoff_ : 0.;
        poll_=early ? 0. : now+(retry?2.:(held?Period:Half));
        // A hint can interrupt an idle poll after the old regular deadline.
        // In that case Target's ordinary branch must not erase the backoff.
        if(early && retry && Regular()<=now)poll_=backoff_;
    }
    void Charge(double grant,bool fresh,bool boosted) noexcept {
        last_=grant;
        // A capture or control wake can interrupt the normal floor. It
        // cannot run up unbounded future debt against the next real frame.
        due_=std::clamp(due_,grant,grant+Half)+(boosted?Half:Period);
        poll_=backoff_=retry_=0.;
        // A small late-arrival window only after a fresh world, never on
        // successive repeats. Expired animation deadlines still get serviced.
        grace_=fresh && !boosted;
    }
};

class RootPacing final {
    std::array<GpuPacingRow,1024> ring_{};
    uint64_t sequence_=0, hints_=0, idle_=0, mapping_=0, hud_=0;
    double gateMs_=0, takeStart_=0, taken_=0, lastFresh_=0, grant_=0;
    bool hinted_=false, early_=false, boosted_=false;
    RootBudget budget_;
    winrt::handle control_, published_, timer_;
public:
    enum : uint64_t {
        Fresh=1,         // first successful Present of a new private texture
        Hint=2,          // observed publisher signal during final scheduling pass
        Hud=4,           // HUD version changed since the previous successful Present
        Early=8,         // passed before regular gate on a hint or one deferred retry
        First=16,        // first successful Present of initial/resumed/changed mapping
        Arrival=32       // arrival scheduler enabled (clear = instrumented baseline)
    };
    explicit RootPacing(bool arrival) {
        if(!arrival)return;
        control_.attach(CreateEventW(nullptr,FALSE,FALSE,nullptr));
        if(!control_)winrt::throw_last_error();
        timer_.attach(CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
            TIMER_MODIFY_STATE|SYNCHRONIZE));
        if(!timer_)timer_.attach(CreateWaitableTimerW(nullptr,FALSE,nullptr));
        if(!timer_)winrt::throw_last_error();
    }
    bool Enabled() const noexcept { return static_cast<bool>(control_); }
    void Open(const std::wstring& id) {
        published_.attach(OpenEventW(SYNCHRONIZE,FALSE,ArrivalName(id).c_str()));
        if(!published_)throw winrt::hresult_error(HRESULT_FROM_WIN32(GetLastError()),
            L"GPU arrival event missing. Check producer DLL and pacing environment");
    }
    // Called by the UI/control threads. No mutex or wait. Immutable until join.
    void Interrupt() const noexcept { if(control_)SetEvent(control_.get()); }
    // From here on, worker-owned except ring reads serialized by Capture::mutex_.
    void Suspend() noexcept {
        budget_={};
        gateMs_=0;
        lastFresh_=0;
        hinted_=early_=boosted_=false;
    }
    void Waited(double elapsed) noexcept { gateMs_+=elapsed; }
    template<class Stop,class Clock>
    void Wait(HANDLE producer,bool boosted,Stop interrupted,Clock now) {
        boosted_=boosted;
        hinted_=early_=false;
        const double begin=now();
        // A control event can interrupt every blocked wait, even after a hint.
        // Coalesce later publications without spinning on a signaled handle.
        const HANDLE waits[]={control_.get(),producer,timer_.get(),published_.get()};
        for(;;) {
            const double delay=budget_.Target(hinted_)-now();
            if(delay<=0 || interrupted()) break;
            LARGE_INTEGER relative{};
            relative.QuadPart=-static_cast<LONGLONG>(std::ceil(std::min(50.,delay)*10000.));
            winrt::check_bool(SetWaitableTimer(timer_.get(),&relative,0,nullptr,nullptr,FALSE));
            const DWORD result=WaitForMultipleObjects(hinted_?3:4,waits,FALSE,64);
            if(result==WAIT_FAILED)winrt::throw_last_error();
            if(result==WAIT_OBJECT_0+1)throw winrt::hresult_error(E_ABORT,L"GPU producer ended during pacing");
            if(result==WAIT_OBJECT_0+3){hinted_=true;++hints_;}
        }
        // If the floor was already due, drain the pending hint before taking
        // the slots. Never reset it after Take (that could lose a later frame).
        const DWORD pending=WaitForSingleObject(published_.get(),0);
        if(pending==WAIT_FAILED)winrt::throw_last_error();
        if(pending==WAIT_OBJECT_0){hinted_=true;++hints_;}
        grant_=now();
        early_=!interrupted() && grant_<budget_.Regular();
        Waited(grant_-begin);
    }
    void Taken(double start,double end) noexcept { takeStart_=start;taken_=end; }
    bool EarlyAttempt() const noexcept { return early_; }
    void Idle(double now,bool held,bool waiting) noexcept {
        ++idle_;
        if(Enabled())budget_.Skip(now,early_,hinted_ && waiting,held);
    }
    void Charged(bool fresh) noexcept {
        if(Enabled())budget_.Charge(grant_,fresh,boosted_);
    }
    void Present(uint64_t serial,uint64_t pts,uint64_t mapping,uint64_t hud,
                 uint64_t received,uint64_t discarded,bool fresh,bool copied,
                 double stamp,double presentStart,double end) noexcept {
        uint64_t flags=0;
        if(Enabled())flags|=Arrival;
        if(hinted_)flags|=Hint;
        if(early_)flags|=Early;
        if(hud!=hud_)flags|=Hud;
        if(mapping_!=mapping) {flags|=First;lastFresh_=0;}
        const double interval=fresh && lastFresh_>0 ? end-lastFresh_ : -1.;
        if(fresh){flags|=Fresh;lastFresh_=end;}
        mapping_=mapping;
        hud_=hud;
        ++sequence_;
        ring_[(sequence_-1)%ring_.size()]={sequence_,serial,pts,flags,received,discarded,hints_,idle_,
            end,interval,gateMs_,taken_-takeStart_,presentStart-taken_,end-presentStart,
            copied && stamp>0 ? std::max(0.,takeStart_-stamp) : -1.,stamp>0 ? end-stamp : -1.};
        gateMs_=0;
    }
    int Read(uint64_t after,GpuPacingRow* rows,int capacity) const noexcept {
        if(after>=sequence_)return 0;
        const auto available=std::min<uint64_t>(sequence_-after,ring_.size());
        const auto count=static_cast<int>(std::min<uint64_t>(available,static_cast<uint64_t>(capacity)));
        for(int i=0;i<count;++i)rows[i]=ring_[(sequence_-available+static_cast<uint64_t>(i))%ring_.size()];
        return count;
    }
};
} // namespace cf7gpu
