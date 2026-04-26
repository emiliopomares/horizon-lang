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
    enum class cycles_State { INIT, sleeping, awake };
    std::atomic<cycles_State> _cycles_state{cycles_State::INIT};
    TestUnit(int32_t uuid) {
        Horizon::System::IO::Console::Log(std::string("Creating unit ") + std::to_string(uuid));
        _threads.emplace_back([this]() {
            while (!this->_is_killed) {
                this->_interrupt_ctx.is_interrupted = false;
                switch (this->_cycles_state.load()) {
                    case cycles_State::INIT:
                        this->_cycles_state = cycles_State::sleeping
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    case cycles_State::sleeping: {
                        float sleepTime = Horizon::System::Random::Uniform(2, 3);
                        Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Colors::Cyan);
                        if (Horizon::System::Async::delay(sleepTime, &this->_interrupt_ctx)) continue;
                        this->_cycles_state = cycles_State::awake
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                    case cycles_State::awake: {
                        float awakeTime = Horizon::System::Random::Uniform(2, 3);
                        Horizon::System::IO::Console::Log("I'm awake!!", Horizon::System::IO::Console::Colors::Orange);
                        if (Horizon::System::Async::delay(awakeTime, &this->_interrupt_ctx)) continue;
                        this->_cycles_state = cycles_State::sleeping
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                }
            }
        });
        _threads.emplace_back([this]() {
            float totalRunTime = 30;
            if (Horizon::System::Async::delay(totalRunTime, &this->_interrupt_ctx)) return;
            this->kill();
        });
    }
};

int main() {
    TestUnit* u = new TestUnit(32767);
    u->wait();
    delete u;
    return 0;
}
