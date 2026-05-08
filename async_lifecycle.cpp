#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class LifecycleTest : public Horizon::System::Distributed::BaseUnit {
public:
    static LifecycleTest* instance() { static LifecycleTest* inst = []() { auto u = new LifecycleTest(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~LifecycleTest() {} 
    LifecycleTest() : BaseUnit("LifecycleTest") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    LifecycleTest* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log("start");
std::future<void> f = Horizon::System::Async::delay(2.0f);
Horizon::System::IO::Console::Log("prints immediately");
(f).get();
Horizon::System::IO::Console::Log("prints after two seconds");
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
LifecycleTest* t;
    Main() : BaseUnit("Main") {
        this->t = static_cast<LifecycleTest*>((new LifecycleTest())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
if (this->t) { this->t->wait(); this->t->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
