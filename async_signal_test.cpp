#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SlowReceiver : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static SlowReceiver* instance() { static SlowReceiver* inst = []() { auto u = new SlowReceiver(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~SlowReceiver() { kill(); }
    void signal(std::string msg) {
        Horizon::System::IO::Console::Log("Receiver: starting slow work (2s)...");
        (Horizon::System::Async::delay(2.0f)).get();
        Horizon::System::IO::Console::Log(std::string("Receiver: finished work: ") + Horizon::horizon_to_string(msg));
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        if (method == "signal") {
            this->signal(payload);
        }
    }
    SlowReceiver() : BaseUnit("SlowReceiver") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    SlowReceiver* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        }); return this; }
};

class SenderUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static SenderUnit* instance() { static SenderUnit* inst = []() { auto u = new SenderUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~SenderUnit() { kill(); }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    SenderUnit() : BaseUnit("SenderUnit") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    SenderUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
SlowReceiver* r = static_cast<SlowReceiver*>((new SlowReceiver())->_start_behavior());
(Horizon::System::Async::delay(0.5f)).get();
Horizon::System::IO::Console::Log("Sender: sending signal ^");
{ auto _nt = r; if (_nt) std::thread([=]() mutable { _nt->dispatchNotify("signal", "Async Test"); }).detach(); }
Horizon::System::IO::Console::Log("Sender: Signal sent! I should see this immediately.");
(Horizon::System::Async::delay(3.0f)).get();
Horizon::System::IO::Console::Log("Sender: finished behavior.");
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    ~Main() { kill(); }
SenderUnit* s;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->s = static_cast<SenderUnit*>((new SenderUnit())->_start_behavior());
if (this->s) { this->s->wait(); this->s->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
