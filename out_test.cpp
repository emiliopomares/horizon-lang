#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct SlowReceiver : public Horizon::System::Distributed::BaseUnit {
    static SlowReceiver* instance() { static SlowReceiver* inst = []() { auto u = new SlowReceiver(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
            if (method == "signal") { this->signal(Horizon::horizon_from_string<std::string>(payload)); return; }
        } catch (...) {}
    }
    virtual ~SlowReceiver() {} 
    Horizon::System::Signal signal(std::string msg) {
        Horizon::System::IO::Console::Log("Receiver: starting slow work (2s)...");
        (Horizon::System::Async::delay(2.0f)).get();
        Horizon::System::IO::Console::Log(std::string("Receiver: finished work: ") + Horizon::horizon_to_string(msg));
        return {};
    }
    SlowReceiver() : BaseUnit("SlowReceiver") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SlowReceiver* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<SlowReceiver*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
        }); return this; }
};

struct SenderUnit : public Horizon::System::Distributed::BaseUnit {
    static SenderUnit* instance() { static SenderUnit* inst = []() { auto u = new SenderUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SenderUnit() {} 
    SenderUnit() : BaseUnit("SenderUnit") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SenderUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<SenderUnit*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    SlowReceiver* r = static_cast<SlowReceiver*>((new SlowReceiver())->_start_behavior());
    (Horizon::System::Async::delay(0.5f)).get();
    Horizon::System::IO::Console::Log("Sender: sending signal ^");
    { auto _nt = r; if (_nt) std::thread([=]() mutable { _nt->dispatchNotify("signal", "Async Test"); }).detach(); }
    Horizon::System::IO::Console::Log("Sender: Signal sent! I should see this immediately.");
    (Horizon::System::Async::delay(3.0f)).get();
    Horizon::System::IO::Console::Log("Sender: finished behavior.");
        }); return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_s = SenderUnit*;
    _Type_s s;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->s = static_cast<SenderUnit*>((new SenderUnit())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<Main*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    if (_self_ptr->s) { _self_ptr->s->wait(); _self_ptr->s->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
