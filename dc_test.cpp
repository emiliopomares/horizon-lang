#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class ClientUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static ClientUnit* instance() { static ClientUnit* inst = []() { auto u = new ClientUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~ClientUnit() { kill(); }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    ClientUnit() : BaseUnit("ClientUnit") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    ClientUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
Horizon::System::IO::Console::Log("Client started, waiting for discovery...");
(Horizon::System::Async::delay(2.0f)).get();
Horizon::System::IO::Console::Log("Attempting to find server and send signal...");
{ auto _nt = Horizon::System::Distributed::Node::get().findInstances("com.axioma.server.MyServer"); if (_nt) std::thread([=]() mutable { _nt->dispatchNotify("signal", "I see you"); }).detach(); }
Horizon::System::IO::Console::Log("Signal sent. Waiting 2s before exit.");
(Horizon::System::Async::delay(2.0f)).get();
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~Main() { kill(); }
ClientUnit* c;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
/* Unknown node type: ModuleDeclaration */;
this->c = static_cast<ClientUnit*>((new ClientUnit())->_start_behavior());
if (this->c) { this->c->wait(); this->c->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
