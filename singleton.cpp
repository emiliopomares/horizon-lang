#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SingletonTest : public Horizon::System::Distributed::BaseUnit {
public:
    static SingletonTest* instance() { static SingletonTest* inst = []() { auto u = new SingletonTest(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SingletonTest() {} 
int32_t counter;
    Horizon::System::Signal publicMethod() {
    Horizon::System::IO::Console::Log(std::string("[SingletonTest] Current counter value: ") + Horizon::horizon_to_string(this->counter));
    return {};
    }
    SingletonTest() : BaseUnit("SingletonTest") {
        this->counter = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SingletonTest* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log("[SingletonTest] Behavior running...");
while (!_is_killed) {
    this->counter = (this->counter + 1);
    (Horizon::System::Async::delay(1.0f)).get();
    Horizon::System::IO::Console::Log(std::string("[SingletonTest] Auto-incremented counter to ") + Horizon::horizon_to_string(this->counter));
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
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log("1. Creating instance manually");
SingletonTest* t = static_cast<SingletonTest*>((new SingletonTest())->_start_behavior());
(Horizon::System::Async::delay(2.5f)).get();
Horizon::System::IO::Console::Log("2. Instance counter should be > 0:");
t->publicMethod();
Horizon::System::IO::Console::Log("3. Modifying singleton access (should have counter 0 since behavior is disabled)");
SingletonTest::instance()->counter = 99;
SingletonTest::instance()->publicMethod();
Horizon::System::IO::Console::Log("4. Verifying instance counter is untouched by singleton modification");
t->publicMethod();
Horizon::System::IO::Console::Log("Done.");
        }); return this; }
};


int main() {
    Main* m = static_cast<Main*>((new Main())->_start_behavior());
    if (m) { m->wait(); m->kill(); delete m; }
    return 0;
}
