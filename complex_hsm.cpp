#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class TestUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static TestUnit* instance() { static TestUnit* inst = []() { auto u = new TestUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {}
    ~TestUnit() { kill(); }
int32_t uuid;
    TestUnit() : BaseUnit("TestUnit") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    TestUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->uuid = 0;
/* Unknown node type: ConstructorDeclaration */;
/* Unknown node type: MethodDeclaration */;
/* Unknown node type: MethodDeclaration */;
/* Unknown node type: NamedBlockDeclaration */;
/* Unknown node type: NamedBlockDeclaration */;
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {}
    ~Main() { kill(); }
TestUnit* u;
TestUnit* a;
char c;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->u = static_cast<TestUnit*>((new TestUnit(32767))->_start_behavior());
this->a = u;
Horizon::System::IO::Console::Log(/* Unknown node type: InterpolatedStringLiteral */, Horizon::System::IO::Console::Level::Info);
this->c = /* Unknown node type: AwaitExpression */;
Horizon::System::IO::Console::Log(/* Unknown node type: InterpolatedStringLiteral */);
a->kill();
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
