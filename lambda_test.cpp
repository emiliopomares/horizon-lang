#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
std::function<std::string(int32_t, int32_t)> f;
std::function<void(std::string)> g;
    Main() : BaseUnit("Main") {
        this->f = ([=, this](int32_t a, int32_t b) -> std::string {
    return std::string("Result is ") + Horizon::horizon_to_string((a + b));
    return {};
});
        this->g = ([=, this](std::string a) -> Horizon::System::Signal {
    Horizon::System::IO::Console::Log(std::string("Lambda said: ") + Horizon::horizon_to_string(a));
    return {};
});
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log("--- Testing Lambda Direct Call ---");
Horizon::System::IO::Console::Log(std::string("Value is: ") + Horizon::horizon_to_string(([=, this](int32_t a, int32_t b) -> int32_t {
    return (a + b);
    return {};
})(2, 3)));
Horizon::System::IO::Console::Log("--- Testing Lambda Assignment ---");
Horizon::System::IO::Console::Log(this->f(10, 20));
this->g("Hello from variable!");
([=, this](std::string a) -> Horizon::System::Signal {
    Horizon::System::IO::Console::Log(std::string("Immediate: ") + Horizon::horizon_to_string(a));
    return {};
})("Hello");
Horizon::System::IO::Console::Log("Lambda test finished");
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
