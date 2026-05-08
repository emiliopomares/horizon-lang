#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class TestUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        if (method == "saySleeping") { this->saySleeping(); return; }
        if (method == "sayAwake") { this->sayAwake(); return; }
    }
    ~TestUnit() { kill(); }
int32_t uuid;
    void saySleeping() {
    Horizon::System::IO::Console::Log(std::string("I'm sleeping, ZZZZZ ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
    }
    void sayAwake() {
    Horizon::System::IO::Console::Log(std::string("I'm awake!! ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
    }
    TestUnit(int32_t _uuid) : BaseUnit("TestUnit") {
    Horizon::System::IO::Console::Log(std::string("Creating unit ") + Horizon::horizon_to_string(this->uuid));
    this->uuid = this->uuid;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
_threads.emplace_back([this]() {
        goto _state_sleeping;
        _state_sleeping: {
            float sleepTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            saySleeping();
            (Horizon::System::Async::delay(sleepTime)).get();
            goto _state_awake;
        }
        _state_awake: {
            float awakeTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            sayAwake();
            (Horizon::System::Async::delay(awakeTime)).get();
            goto _state_sleeping;
        }
});
_threads.emplace_back([this]() {
    float totalRunTime = 30.0f;
    (Horizon::System::Async::delay(totalRunTime)).get();
    this->kill();
});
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
TestUnit* u;
TestUnit* a;
char c;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->u = static_cast<TestUnit*>((new TestUnit(32767))->_start_behavior());
this->a = this->u;
Horizon::System::IO::Console::Log(std::string("Press a key..."), Horizon::System::IO::Console::Level::Info);
this->c = (Horizon::System::IO::ReadKey()).get();
Horizon::System::IO::Console::Log(std::string("Read key ") + Horizon::horizon_to_string(this->c) + std::string(", killing unit"));
this->a->kill();
if (this->u) { this->u->wait(); this->u->kill(); }
if (this->a) { this->a->wait(); this->a->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
