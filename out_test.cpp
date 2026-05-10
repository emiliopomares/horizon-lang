#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct TestUnit : public Horizon::System::Distributed::BaseUnit {
    using _Type_uuid = int32_t;
    _Type_uuid uuid;
    std::string _requested_state_cycles;
    std::string _requested_state_counter;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~TestUnit() {} 
    Horizon::System::Signal saySleeping() {
        Horizon::System::IO::Console::Log(std::string("I'm sleeping, ZZZZZ ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        return {};
    }
    Horizon::System::Signal sayAwake() {
        Horizon::System::IO::Console::Log(std::string("I'm awake!! ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
        return {};
    }
    TestUnit(int32_t _uuid) : BaseUnit("TestUnit") {
        this->uuid = 0;
        Horizon::System::IO::Console::Log(std::string("Creating unit ") + Horizon::horizon_to_string(_uuid));
        this->uuid = _uuid;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit() : BaseUnit("TestUnit") {
        this->uuid = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<TestUnit*>(this), this]() mutable {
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
                if (_rs == "cycles_awake") goto _state_cycles_awake;
            }
            _state_cycles: ;
            if (_self_ptr->_is_killed) return;
            goto _state_cycles_sleeping;
            _state_cycles_sleeping: ;
            if (_self_ptr->_is_killed) return;
            float sleepTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            _self_ptr->saySleeping();
            Horizon::System::await_future(Horizon::System::Async::delay(sleepTime), _self_ptr, _self_ptr->_requested_state_cycles);
            goto _state_cycles_awake;
            _state_cycles_awake: ;
            if (_self_ptr->_is_killed) return;
            float awakeTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            _self_ptr->sayAwake();
            Horizon::System::await_future(Horizon::System::Async::delay(awakeTime), _self_ptr, _self_ptr->_requested_state_cycles);
            goto _state_cycles_sleeping;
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
            float totalRunTime = 30.0f;
            Horizon::System::await_future(Horizon::System::Async::delay(totalRunTime), _self_ptr, _self_ptr->_requested_state_counter);
            _self_ptr->kill();
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_counter.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_counter.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
        } catch (const Horizon::System::StateChangeException& e) { goto _dispatch_counter; }
    }); }
        }); } return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_u = TestUnit*;
    _Type_u u;
    using _Type_a = TestUnit*;
    _Type_a a;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->u = static_cast<TestUnit*>((new TestUnit(32767))->_start_behavior());
        this->a = this->u;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::IO::Console::Log(std::string("Waiting for 8 seconds..."), Horizon::System::IO::Console::Level::Info);
    Horizon::System::await_future(Horizon::System::Async::delay(8.0f), _self_ptr, std::string(""));
    Horizon::System::IO::Console::Log(std::string("killing unit"));
    _self_ptr->a->kill();
    if (_self_ptr->u) { _self_ptr->u->wait(); _self_ptr->u->kill(); }
    if (_self_ptr->a) { _self_ptr->a->wait(); _self_ptr->a->kill(); }
        }); } return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
