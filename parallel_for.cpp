#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

int main() {
    Horizon::System::IO::Console::Log("--- Testing Independent Loop ---");
        // Requested PARALLEL (Independent: true)
    for (int32_t i = 0; i < 5; i++) {
        int32_t local_x = i * 2;
        Horizon::System::IO::Console::Log(std::string("i is ") + Horizon::horizon_to_string(i) + std::string(", local_x is ") + Horizon::horizon_to_string(local_x));
    };
    Horizon::System::IO::Console::Log("--- Testing Dependent Loop ---");
    int32_t shared_sum = 0;
        // Requested PARALLEL (Independent: false)
    for (int32_t j = 0; j < 5; j++) {
        shared_sum = shared_sum + j;
        Horizon::System::IO::Console::Log(std::string("j is ") + Horizon::horizon_to_string(j) + std::string(", shared_sum is ") + Horizon::horizon_to_string(shared_sum));
    };
    return 0;
}
