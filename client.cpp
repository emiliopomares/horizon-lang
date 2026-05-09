#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct ClientUnit : public Horizon::System::Distributed::BaseUnit {
    static ClientUnit* instance() { static ClientUnit* inst = []() { auto u = new ClientUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~ClientUnit() {} 
    ClientUnit() : BaseUnit("ClientUnit") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    ClientUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<ClientUnit*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::IO::Console::Log("Client started, waiting for discovery...");
    (Horizon::System::Async::delay(2.0f)).get();
    Horizon::System::IO::Console::Log("Attempting to find server and send signal...");
    { auto _nt = Horizon::System::Distributed::Node::get().findInstances("com.axioma.server.MyServer"); if (_nt) std::thread([=]() mutable { _nt->dispatchNotify("signal", "I see you"); }).detach(); }
    Horizon::System::IO::Console::Log("Signal sent. Waiting 2s before exit.");
    (Horizon::System::Async::delay(2.0f)).get();
        }); return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_c = ClientUnit*;
    _Type_c c;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->c = static_cast<ClientUnit*>((new ClientUnit())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<Main*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    /* Unknown node type: ModuleDeclaration */;
    if (_self_ptr->c) { _self_ptr->c->wait(); _self_ptr->c->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
