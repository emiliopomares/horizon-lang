#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

int main() {
    Horizon::System::IO::Console::Log("--- Testing Lambda Direct Call ---");
    Horizon::System::IO::Console::Log(std::string("Value is: ") + Horizon::horizon_to_string(([=](int32_t a, int32_t b) -> int32_t {
        return (a + b);
    })(2, 3)));
    Horizon::System::IO::Console::Log("--- Testing Lambda Assignment ---");
    std::function<std::string(int32_t, int32_t)> f = ([=](int32_t a, int32_t b) -> std::string {
        return std::string("Result is ") + Horizon::horizon_to_string((a + b));
    });
    Horizon::System::IO::Console::Log(f(10, 20));
    std::function<Horizon::System::Signal(std::string)> g = ([=](std::string a) -> Horizon::System::Signal {
        Horizon::System::IO::Console::Log(std::string("Lambda said: ") + Horizon::horizon_to_string(a));
        return {};
    });
    g("Hello from variable!");
    ([=](std::string a) -> Horizon::System::Signal {
        Horizon::System::IO::Console::Log(std::string("Immediate: ") + Horizon::horizon_to_string(a));
        return {};
    })("Hello");
    Horizon::System::IO::Console::Log("Lambda test finished");
    return 0;
}
