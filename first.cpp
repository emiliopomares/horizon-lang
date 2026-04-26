#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class TestUnit {
public:
    std::atomic<bool> _is_killed{false};
    Horizon::System::InterruptContext _interrupt_ctx;
    void kill() { _is_killed = true; _interrupt_ctx.interrupt_all(); }
    int32_t a = Horizon::System::Random::Uniform(0, 100);
    float delay = 2;
    int32_t b = a + 1;
    TestUnit() {
        Horizon::System::IO::Console::Log("Hello there", Horizon::System::IO::Console::Colors::Cyan);
        Horizon::System::IO::Console::Log(std::string("My random integer is ") + std::to_string(a) + std::string(" -- delaying for ") + std::to_string(delay) + std::string(" seconds"), Horizon::System::IO::Console::Colors::Red);
        Horizon::System::IO::Console::Log(std::string("The next integer is ") + std::to_string(b), Horizon::System::IO::Console::Colors::Purple);
    }
};

int main() {
    auto u = TestUnit();
    return 0;
}
