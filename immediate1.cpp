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
    ~TestUnit() { kill(); }
    int32_t a = Horizon::System::Random::Uniform(0, 100);
    float delay = 2.0f;
    int32_t b = a + 1;
    TestUnit() {
        Horizon::System::IO::Console::Log("Hello there", Horizon::System::IO::Console::Colors::Cyan);
        Horizon::System::IO::Console::Log(std::string("My random integer is ") + Horizon::horizon_to_string(a) + std::string(" -- delaying for ") + Horizon::horizon_to_string(delay) + std::string(" seconds"), Horizon::System::IO::Console::Colors::Red);
        if (Horizon::System::Async::delay(delay, &this->_interrupt_ctx)) return;
        Horizon::System::IO::Console::Log(std::string("The next integer is ") + Horizon::horizon_to_string(b), Horizon::System::IO::Console::Colors::Purple);
    }
};

int main() {
    auto u = new TestUnit();
    u->wait();
    u->kill();
    delete u;
    return 0;
}
