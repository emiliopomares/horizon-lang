#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

template <typename T>
class MySwitch {
public:
    std::atomic<bool> _is_killed{false};
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    ~MySwitch() { kill(); }
    T data;
    MySwitch(T data) {
        this->data = data;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("Generic unit behavior running");
            this->printData();
        });
    }
    void printData() {
        Horizon::System::IO::Console::Log(std::string("Data is ") + Horizon::horizon_to_string(this->data));
    }
};

int main() {
    MySwitch<int32_t>* s1 = new MySwitch<int32_t>(42);
    s1->printData();
    MySwitch<std::string>* s2 = new MySwitch<std::string>("Hello Templates!");
    s2->printData();
    if (Horizon::System::Async::delay(1.0f, nullptr)) return 0;
    Horizon::System::IO::Console::Log("Template test finished");
    return 0;
}
