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
    enum class TestUnit_State { INIT, sleeping, awake };
    std::atomic<TestUnit_State> _TestUnit_state{TestUnit_State::INIT};
    TestUnit() {
        while (!this->_is_killed) {
            this->_interrupt_ctx.is_interrupted = false;
            switch (this->_TestUnit_state.load()) {
                case TestUnit_State::INIT:
                    this->_TestUnit_state = TestUnit_State::sleeping
                    ;this->_interrupt_ctx.interrupt_all();
                    break;
                case TestUnit_State::sleeping: {
                    float sleepTime = Horizon::System::Random::Uniform(1, 3);
                    Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Colors::Cyan);
                    if (Horizon::System::Async::delay(sleepTime, &this->_interrupt_ctx)) continue;
                    this->_TestUnit_state = TestUnit_State::awake
                    ;this->_interrupt_ctx.interrupt_all();
                    break;
                }
                case TestUnit_State::awake: {
                    float awakeTime = Horizon::System::Random::Uniform(1, 3);
                    Horizon::System::IO::Console::Log("I'm awake!!", Horizon::System::IO::Console::Colors::Orange);
                    if (Horizon::System::Async::delay(awakeTime, &this->_interrupt_ctx)) continue;
                    this->_TestUnit_state = TestUnit_State::sleeping
                    ;this->_interrupt_ctx.interrupt_all();
                    break;
                }
            }
        }
    }
};

int main() {
    auto u = TestUnit();
    return 0;
}
