#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Source : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Source* instance() { static Source* inst = []() { auto u = new Source(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    ~Source() { kill(); }
Horizon::System::Dataflow::Outlet<int32_t> a;
    Source() : BaseUnit("Source") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Source* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->a = 0;
this->a = 10;
(Horizon::System::Async::delay(2)).get();
this->a = 20;
        }); return this; }
};

class Consumer : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Consumer* instance() { static Consumer* inst = []() { auto u = new Consumer(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    ~Consumer() { kill(); }
Horizon::System::Dataflow::Inlet<int32_t> a;
    Consumer() : BaseUnit("Consumer") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Consumer* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
(Horizon::System::Async::delay(1)).get();
int32_t val1 = this->a;
Horizon::System::IO::Console::Log(std::string("Pulled value 1: ") + Horizon::horizon_to_string(val1));
(Horizon::System::Async::delay(2)).get();
int32_t val2 = this->a;
Horizon::System::IO::Console::Log(std::string("Pulled value 2: ") + Horizon::horizon_to_string(val2));
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    ~Main() { kill(); }
Source* source;
Consumer* consumer;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->source = static_cast<Source*>((new Source())->_start_behavior());
this->consumer = static_cast<Consumer*>((new Consumer())->_start_behavior());
this->source->a.connect(this->consumer->a);
(Horizon::System::Async::delay(5)).get();
Horizon::System::IO::Console::Log("Lazy test finished");
if (this->source) { this->source->wait(); this->source->kill(); }
if (this->consumer) { this->consumer->wait(); this->consumer->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
