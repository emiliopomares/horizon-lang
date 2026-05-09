#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct RunMe : public Horizon::System::Distributed::BaseUnit {
    static RunMe* instance() { static RunMe* inst = []() { auto u = new RunMe(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~RunMe() {} 
    RunMe() : BaseUnit("RunMe") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    RunMe* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<RunMe*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    goto _state_A;
    _state_A: { if (_self_ptr->_is_killed) return; 
        Horizon::System::IO::Console::Log("State A", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        (Horizon::System::Async::delay(4.0f)).get();
        goto _state_B;
    }
    _state_B: { if (_self_ptr->_is_killed) return; 
        Horizon::System::IO::Console::Log("State B", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Red);
        (Horizon::System::Async::delay(4.0f)).get();
        goto _state_A;
    }
        }); return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_r = RunMe*;
    _Type_r r;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->r = static_cast<RunMe*>((new RunMe())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<Main*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    (Horizon::System::IO::ReadKey()).get();
    Horizon::System::IO::Console::Log("Key pressed", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
    _self_ptr->r->kill();
    Horizon::System::IO::Console::Log("RunMe instance was killed, terminating...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
    if (_self_ptr->r) { _self_ptr->r->wait(); _self_ptr->r->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
