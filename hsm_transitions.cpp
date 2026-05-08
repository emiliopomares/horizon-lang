#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Sleeper : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Sleeper* instance() { static Sleeper* inst = []() { auto u = new Sleeper(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        if (method == "noise") { this->noise(); return; }
    }
    ~Sleeper() { kill(); }
int32_t noiseCount;
    void noise() {
    if ((this->noiseCount < 4)) {
        Horizon::System::IO::Console::Log("    Uhu??? ... what's that?", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
        goto _state_sleeping_light_sleep;
        /* Unknown node type: UpdateExpression */;
    } else {
        Horizon::System::IO::Console::Log(" I heard something ... ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
        goto _state_awake;
    }
    }
    Sleeper() : BaseUnit("Sleeper") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Sleeper* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->noiseCount = 0;
_threads.emplace_back([this]() {
        goto _state_sleeping;
        _state_sleeping: {
            Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
            goto _state_sleeping_deep_sleep;
            this->noiseCount = 0;
            (Horizon::System::Async::delay(4.0f)).get();
            Horizon::System::IO::Console::Log("Mumble mumble...., was nothing...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
            goto _state_sleeping_deep_sleep;
        }
        _state_awake: {
            float awakeTime = Horizon::System::Random::Uniform(6.0f, 9.0f);
            Horizon::System::IO::Console::Log(std::string("I'm awake!! (will sleep in ") + Horizon::horizon_to_string(awakeTime) + std::string(" seconds)"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
            (Horizon::System::Async::delay(awakeTime)).get();
            goto _state_sleeping;
        }
});
_threads.emplace_back([this]() {
    float totalRunTime = 15.0f;
    (Horizon::System::Async::delay(totalRunTime)).get();
    this->kill();
});
        }); return this; }
};

class NoisyNeighbor : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        if (method == "makeNoise") { this->makeNoise(); return; }
    }
    ~NoisyNeighbor() { kill(); }
Sleeper* s;
    void makeNoise() {
    this->s->noise();
    }
    NoisyNeighbor(Sleeper* _s) : BaseUnit("NoisyNeighbor") {
    this->s = this->s;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    NoisyNeighbor* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
while (true) {
    char key = (Horizon::System::IO::ReadKey()).get();
    makeNoise();
}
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
Sleeper* s;
NoisyNeighbor* n;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->s = static_cast<Sleeper*>((new Sleeper())->_start_behavior());
this->n = static_cast<NoisyNeighbor*>((new NoisyNeighbor(this->s))->_start_behavior());
if (this->s) { this->s->wait(); this->s->kill(); }
if (this->n) { this->n->wait(); this->n->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
