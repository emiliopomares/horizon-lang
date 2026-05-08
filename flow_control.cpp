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
int32_t x;
int32_t score;
int32_t count;
    Main() : BaseUnit("Main") {
        this->x = 10;
        this->score = 85;
        this->count = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::IO::Console::Log("--- Testing While ---");
while (!_is_killed && ((this->x > 0))) {
    Horizon::System::IO::Console::Log(std::string("x is ") + Horizon::horizon_to_string(this->x));
    this->x = (this->x - 1);
}
Horizon::System::IO::Console::Log("--- Testing For ---");
for (int32_t i = 0; (i < 5); i++) {
    Horizon::System::IO::Console::Log(std::string("i is ") + Horizon::horizon_to_string(i));
}
Horizon::System::IO::Console::Log("--- Testing If/Else If/Else ---");
if ((this->score >= 90)) {
    Horizon::System::IO::Console::Log("Grade: A");
} else {
    if ((this->score >= 80)) {
        Horizon::System::IO::Console::Log("Grade: B");
    } else {
        if ((this->score >= 70)) {
            Horizon::System::IO::Console::Log("Grade: C");
        } else {
            Horizon::System::IO::Console::Log("Grade: D");
        }
    }
}
Horizon::System::IO::Console::Log("--- Testing Loop with Break ---");
while (!_is_killed) {
    if ((this->count == 3)) {
        Horizon::System::IO::Console::Log("Breaking loop");
        break;
    }
    Horizon::System::IO::Console::Log(std::string("count is ") + Horizon::horizon_to_string(this->count));
    this->count = (this->count + 1);
}
Horizon::System::IO::Console::Log("Flow control test finished");
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
