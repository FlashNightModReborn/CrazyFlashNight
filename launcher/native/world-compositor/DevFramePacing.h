#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <mutex>

// Optional WGC experiment only. No callbacks, allocations or file IO per sample.
// QPC values are milliseconds, negative durations mean no valid measurement.
// The managed reader and the standalone fixture use the same versioned export.
struct DevPacingSample {
    uint64_t sequence, source, arrivals, drained, idleVisits, heldVisits, early, flags;
    double presentQpcMs, freshIntervalMs, takeToPresentMs, sourceAgeMs, idleMs, gateMs;
};
static_assert(sizeof(DevPacingSample)==112);

class DevFramePacing {
    using Clock=std::chrono::steady_clock;
    using Time=Clock::time_point;
    std::array<DevPacingSample,1024> ring_{};
    std::atomic<uint64_t> arrivals_{0};
    const bool allowEarly_;
    uint64_t observed_=0, sequence_=0, drained_=0, idle_=0, held_=0, early_=0;
    Time lastGrant_{}, grant_{};
    double idleMs_=0, gateMs_=0, lastFresh_=0, take_=0;
    bool expedited_=false, resumed_=false;
public:
    enum : uint64_t { Fresh=1, Expedited=2, Resumed=4 };
    explicit DevFramePacing(bool arrival):allowEarly_(arrival) {}
    // FrameArrived is a hint. HUD, configuration and wake-for-shutdown
    // signals may never advance the arrival sequence.
    void NotifyArrival() noexcept { arrivals_.fetch_add(1,std::memory_order_relaxed); }
    bool Pending() const noexcept { return allowEarly_ && arrivals_.load(std::memory_order_relaxed)!=observed_; }
    void BeforeTake() noexcept { observed_=arrivals_.load(std::memory_order_relaxed); }
    void Drained(uint64_t n) noexcept { drained_+=n; }
    void Accepted(double at) noexcept { take_=at; }
    void Idle(double elapsed,bool held) noexcept {
        if(held)++held_;else ++idle_;
        idleMs_+=elapsed;
    }
    void Suspend() noexcept { lastFresh_=0; resumed_=true; BeforeTake(); }
    static Time Earliest(Time deadline,Time prior) noexcept {
        // At most one early grant per 60 Hz slot. Never extend a normal deadline.
        return std::min(deadline,prior+std::chrono::microseconds(16667));
    }
    template<class Stop>
    void Wait(std::condition_variable& wake,std::unique_lock<std::mutex>& lock,Time due,Stop stop) {
        const auto begin=Clock::now();
        wake.wait_until(lock,due,[&]{return stop() || Pending();});
        if(!stop() && Pending()) {
            const auto floor=Earliest(due,lastGrant_);
            if(Clock::now()<floor)wake.wait_until(lock,floor,stop);
        }
        grant_=Clock::now();
        expedited_=!stop() && grant_<due && Pending();
        gateMs_=std::chrono::duration<double,std::milli>(grant_-begin).count();
    }
    static Time Next(Time deadline,Time grant,Time now,int fps,bool early) noexcept {
        return std::max((early?grant:deadline)+std::chrono::microseconds(1000000/fps),now);
    }
    Time AfterPresent(Time deadline,Time now,int fps) noexcept {
        lastGrant_=grant_;
        if(expedited_)++early_;
        // Advancing the old deadline after an early presentation banks
        // future waits and stalls the first frame after a burst.
        return Next(deadline,grant_,now,fps,expedited_);
    }
    // Present and Read are both serialized by Capture::mutex_.
    void Present(uint64_t serial,bool fresh,double sourceQpc,double end) noexcept {
        const double interval=fresh && lastFresh_>0 ? end-lastFresh_ : -1;
        uint64_t flags=0;
        if(fresh) { lastFresh_=end;flags|=Fresh; }
        if(expedited_) flags|=Expedited;
        if(resumed_) flags|=Resumed;
        resumed_=false;
        ++sequence_;
        ring_[(sequence_-1)%ring_.size()]={sequence_,serial,observed_,drained_,idle_,held_,early_,flags,
            end,interval,fresh && take_>0 && take_<=end ? end-take_ : -1,
            fresh && sourceQpc>0 && sourceQpc<=end ? end-sourceQpc : -1,idleMs_,gateMs_};
    }
    int Read(uint64_t after,DevPacingSample* rows,int capacity) const noexcept {
        if(after>=sequence_)return 0;
        const auto available=std::min<uint64_t>(sequence_-after,ring_.size());
        const auto n=static_cast<int>(std::min<uint64_t>(available,static_cast<uint64_t>(capacity)));
        for(int i=0;i<n;++i) rows[i]=ring_[(sequence_-available+static_cast<uint64_t>(i))%ring_.size()];
        return n;
    }
};
