#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Blinker : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Blinker* instance() { static Blinker* inst = []() { auto u = new Blinker(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~Blinker() { kill(); }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    Blinker() : BaseUnit("Blinker") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Blinker* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
goto _state_lit;
_state_lit: {
    Horizon::System::IO::Console::Log("LIT");
    (Horizon::System::Async::delay(1.0f)).get();
    goto _state_dark;
}
_state_dark: {
    Horizon::System::IO::Console::Log("DARK");
    (Horizon::System::Async::delay(1.0f)).get();
    goto _state_lit;
}
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~Main() { kill(); }
Blinker* b;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->b = static_cast<Blinker*>((new Blinker())->_start_behavior());
if (this->b) { this->b->wait(); this->b->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
