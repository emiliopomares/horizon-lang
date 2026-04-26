#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>

int main() {
    Horizon::System::IO::Console::Log("Hello there!");
    int32_t a = 6;
    int32_t b = 32;
    int32_t c = a + b;
    Horizon::System::IO::Console::Log(std::to_string(a) + std::string(" plus ") + std::to_string(b) + std::string(" is ") + std::to_string(c), Horizon::System::IO::Console::Colors::Red);
    return 0;
}
