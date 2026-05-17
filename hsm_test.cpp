#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Sleeper : public Horizon::System::Distributed::BaseUnit {
    using _Type_noiseCount = int32_t;
    _Type_noiseCount noiseCount;
    std::string _requested_state_cycles;
    std::string _requested_state_counter;
    static Sleeper* instance() { static Sleeper* inst = []() { auto u = new Sleeper(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Sleeper() {} 
    Horizon::System::Signal noise() {
        if ((this->noiseCount < 4)) {
            Horizon::System::IO::Console::Log("    Uhu??? ... what's that?", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
            this->noiseCount++;
            this->_requested_state_cycles = "cycles_sleeping_light_sleep"; this->_interrupt_ctx.interrupt_all(); return {};;
        } else {
            Horizon::System::IO::Console::Log(" I heard something ... ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
            this->_requested_state_cycles = "cycles_awake"; this->_interrupt_ctx.interrupt_all(); return {};;
        };
        return {};
    }
    Sleeper(const std::string& _n = "Sleeper") : BaseUnit(_n) {
        this->noiseCount = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Sleeper* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Sleeper*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    { std::lock_guard<std::mutex> lock(_self_ptr->_threads_mtx); _self_ptr->_threads.emplace_back([_self_ptr, this]() {
        Horizon::System::Distributed::current_unit = _self_ptr;
        _dispatch_cycles:
        if (!_self_ptr->_is_killed) _self_ptr->_interrupt_ctx.reset();
        try {
            if (!_self_ptr->_requested_state_cycles.empty()) {
                std::string _rs = _self_ptr->_requested_state_cycles;
                _self_ptr->_requested_state_cycles = "";
                if (_rs == "cycles") goto _state_cycles;
                if (_rs == "cycles_sleeping") goto _state_cycles_sleeping;
                if (_rs == "cycles_sleeping_deep_sleep") goto _state_cycles_sleeping_deep_sleep;
                if (_rs == "cycles_sleeping_light_sleep") goto _state_cycles_sleeping_light_sleep;
                if (_rs == "cycles_awake") goto _state_cycles_awake;
            }
            _state_cycles: ;
            if (_self_ptr->_is_killed) return;
            goto _state_cycles_sleeping;
            _state_cycles_sleeping: ;
            if (_self_ptr->_is_killed) return;
            {
            Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
            goto _state_cycles_sleeping_deep_sleep;
            _state_cycles_sleeping_deep_sleep: ;
            if (_self_ptr->_is_killed) return;
            {
            _self_ptr->noiseCount = 0;
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_cycles.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_cycles.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); };
            _state_cycles_sleeping_light_sleep: ;
            if (_self_ptr->_is_killed) return;
            {
            Horizon::System::IO::Console::Log("entering light sleep", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
            Horizon::System::await_future(Horizon::System::Async::delay(4.0f), _self_ptr, _self_ptr->_requested_state_cycles);
            Horizon::System::IO::Console::Log("Mumble mumble...., was nothing...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
            goto _state_cycles_sleeping_deep_sleep;
            }
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_cycles.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_cycles.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
            _state_cycles_awake: ;
            if (_self_ptr->_is_killed) return;
            {
            float awakeTime = Horizon::System::Random::Uniform(6.0f, 9.0f);
            Horizon::System::IO::Console::Log(std::string("I'm awake!! (will sleep in ") + Horizon::horizon_to_string(awakeTime) + std::string(" seconds)"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Red);
            Horizon::System::await_future(Horizon::System::Async::delay(awakeTime), _self_ptr, _self_ptr->_requested_state_cycles);
            goto _state_cycles_sleeping;
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_cycles.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_cycles.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
        } catch (const Horizon::System::StateChangeException& e) { goto _dispatch_cycles; }
    }); }
    { std::lock_guard<std::mutex> lock(_self_ptr->_threads_mtx); _self_ptr->_threads.emplace_back([_self_ptr, this]() {
        Horizon::System::Distributed::current_unit = _self_ptr;
        _dispatch_counter:
        if (!_self_ptr->_is_killed) _self_ptr->_interrupt_ctx.reset();
        try {
            if (!_self_ptr->_requested_state_counter.empty()) {
                std::string _rs = _self_ptr->_requested_state_counter;
                _self_ptr->_requested_state_counter = "";
                if (_rs == "counter") goto _state_counter;
            }
            _state_counter: ;
            if (_self_ptr->_is_killed) return;
            {
            float totalRunTime = 8.0f;
            Horizon::System::await_future(Horizon::System::Async::delay(totalRunTime), _self_ptr, _self_ptr->_requested_state_counter);
            Horizon::System::IO::Console::Log(Horizon::horizon_to_string(totalRunTime) + std::string(" seconds have passed..."));
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_counter.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_counter.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
        } catch (const Horizon::System::StateChangeException& e) { goto _dispatch_counter; }
    }); }
        }); } return this; }
};

struct NoisyNeighbor : public Horizon::System::Distributed::BaseUnit {
    using _Type_s = Sleeper*;
    _Type_s s;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~NoisyNeighbor() {} 
    Horizon::System::Signal makeNoise() {
        this->s->noise();
        return {};
    }
    NoisyNeighbor(Sleeper* _s) : BaseUnit("NoisyNeighbor") {
        this->s = _s;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    NoisyNeighbor* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<NoisyNeighbor*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        while (!_self_ptr->_is_killed) {
            char key = Horizon::System::await_future(Horizon::System::IO::ReadKey(), _self_ptr, std::string(""));
            Horizon::System::IO::Console::Log(std::string("Key pressed: '") + Horizon::horizon_to_string(key) + std::string("'"));
            _self_ptr->makeNoise();
        }
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_s = Sleeper*;
    _Type_s s;
    using _Type_n = NoisyNeighbor*;
    _Type_n n;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        this->s = static_cast<Sleeper*>((new Sleeper())->_start_behavior());
        this->n = static_cast<NoisyNeighbor*>((new NoisyNeighbor(this->s))->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::await_future(Horizon::System::Async::delay(20), _self_ptr, std::string(""));
    Horizon::System::IO::Console::Log(std::string("Killing and exiting"));
    _self_ptr->n->kill();
    _self_ptr->s->kill();
    Horizon::System::IO::Console::Log(std::string("All done"));
    // Wait for top-level instantiated units to finish
    if (_self_ptr->s) _self_ptr->s->wait();
    if (_self_ptr->n) _self_ptr->n->wait();
        }); } return this; }
};


int main() {
    __HorizonEntry* app = ((new __HorizonEntry())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
