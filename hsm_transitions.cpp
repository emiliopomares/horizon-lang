#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Sleeper : public Horizon::System::Distributed::BaseUnit {
public:
    static Sleeper* instance() { static Sleeper* inst = []() { auto u = new Sleeper(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Sleeper() {} 
int32_t noiseCount;
    Horizon::System::Signal noise() {
    if ((this->noiseCount < 4)) {
        Horizon::System::IO::Console::Log("    Uhu??? ... what's that?", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
        goto _state_sleeping_light_sleep;
        this->noiseCount++;
    } else {
        Horizon::System::IO::Console::Log(" I heard something ... ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
        goto _state_awake;
    }
    return {};
    }
    Sleeper() : BaseUnit("Sleeper") {
        this->noiseCount = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Sleeper* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
_threads.emplace_back([this]() {
        goto _state_sleeping;
        _state_sleeping: { if (_is_killed) return; 
            Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
            goto _state_sleeping_deep_sleep;
            this->noiseCount = 0;;
            (Horizon::System::Async::delay(4.0f)).get();
            Horizon::System::IO::Console::Log("Mumble mumble...., was nothing...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
            goto _state_sleeping_deep_sleep;
        }
        _state_awake: { if (_is_killed) return; 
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
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~NoisyNeighbor() {} 
Sleeper* s;
    Horizon::System::Signal makeNoise() {
    this->s->noise();
    return {};
    }
    NoisyNeighbor(Sleeper* _s) : BaseUnit("NoisyNeighbor") {
    this->s = _s;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    NoisyNeighbor() : BaseUnit("NoisyNeighbor") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    NoisyNeighbor* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
while (!_is_killed) {
    char key = (Horizon::System::IO::ReadKey()).get();
    makeNoise();
}
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
Sleeper* s;
NoisyNeighbor* n;
    Main() : BaseUnit("Main") {
        this->s = static_cast<Sleeper*>((new Sleeper())->_start_behavior());
        this->n = static_cast<NoisyNeighbor*>((new NoisyNeighbor(this->s))->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
if (this->s) { this->s->wait(); this->s->kill(); }
if (this->n) { this->n->wait(); this->n->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
