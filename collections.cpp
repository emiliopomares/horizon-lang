#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

int main() {
    Horizon::System::IO::Console::Log("--- Testing Lists ---");
    std::vector<int32_t> a = {10, 20, 30};
    Horizon::System::IO::Console::Log(std::string("Initial list: [") + Horizon::horizon_to_string(a[0]) + std::string(", ") + Horizon::horizon_to_string(a[1]) + std::string(", ") + Horizon::horizon_to_string(a[2]) + std::string("]"));
    a[1] = 42;
    Horizon::System::IO::Console::Log(std::string("Modified list: [") + Horizon::horizon_to_string(a[0]) + std::string(", ") + Horizon::horizon_to_string(a[1]) + std::string(", ") + Horizon::horizon_to_string(a[2]) + std::string("]"));
    if (Horizon::horizon_list_contains(a, 42)) {
        Horizon::System::IO::Console::Log("List contains 42");
    } else {
        Horizon::System::IO::Console::Log("List does NOT contain 42");
    };
    if (Horizon::horizon_list_contains(a, 99)) {
        Horizon::System::IO::Console::Log("List contains 99");
    } else {
        Horizon::System::IO::Console::Log("List does NOT contain 99");
    };
    Horizon::System::IO::Console::Log("--- Testing Dictionaries ---");
    std::unordered_map<std::string, int32_t> b = {{"age", 25}, {"score", 100}};
    Horizon::System::IO::Console::Log(std::string("Age: ") + Horizon::horizon_to_string(b["age"]));
    b["age"] = 26;
    Horizon::System::IO::Console::Log(std::string("Modified Age: ") + Horizon::horizon_to_string(b["age"]));
    std::string my_key = "score";
    Horizon::System::IO::Console::Log(std::string("Score via get: ") + Horizon::horizon_to_string(Horizon::horizon_dict_get(b, my_key, 0)));
    Horizon::System::IO::Console::Log(std::string("Missing via get: ") + Horizon::horizon_to_string(Horizon::horizon_dict_get(b, "missing", -1)));
    Horizon::System::IO::Console::Log("Collections test finished");
    return 0;
}
