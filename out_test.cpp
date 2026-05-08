#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class TestUnit : public Horizon::System::Distributed::BaseUnit {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~TestUnit() {} 
int32_t uuid;
    Horizon::System::Signal saySleeping() {
    Horizon::System::IO::Console::Log(std::string("I'm sleeping, ZZZZZ ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
    return {};
    }
    Horizon::System::Signal sayAwake() {
    Horizon::System::IO::Console::Log(std::string("I'm awake!! ") + Horizon::horizon_to_string(this->uuid), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
    return {};
    }
    TestUnit(int32_t _uuid) : BaseUnit("TestUnit") {
        this->uuid = 0;
    Horizon::System::IO::Console::Log(std::string("Creating unit ") + Horizon::horizon_to_string(_uuid));
    this->uuid = _uuid;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit() : BaseUnit("TestUnit") {
        this->uuid = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
_threads.emplace_back([this]() {
        goto _state_sleeping;
        _state_sleeping: { if (_is_killed) return; 
            float sleepTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            saySleeping();
            (Horizon::System::Async::delay(sleepTime)).get();
            goto _state_awake;
        }
        _state_awake: { if (_is_killed) return; 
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
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
TestUnit* u;
TestUnit* a;
char c;
    Main() : BaseUnit("Main") {
        this->u = static_cast<TestUnit*>((new TestUnit(32767))->_start_behavior());
        this->a = this->u;
        this->c = (Horizon::System::IO::ReadKey()).get();
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log(std::string("Press a key..."), Horizon::System::IO::Console::Level::Info);
Horizon::System::IO::Console::Log(std::string("Read key ") + Horizon::horizon_to_string(this->c) + std::string(", killing unit"));
this->a->kill();
if (this->u) { this->u->wait(); this->u->kill(); }
if (this->a) { this->a->wait(); this->a->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
