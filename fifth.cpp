#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class RunMe {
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
    ~RunMe() { kill(); }
    enum class RunMe_State { INIT, A, B };
    std::atomic<RunMe_State> _RunMe_state{RunMe_State::INIT};
    RunMe() {
        _threads.emplace_back([this]() {
            while (!this->_is_killed) {
                this->_interrupt_ctx.is_interrupted = false;
                switch (this->_RunMe_state.load()) {
                    case RunMe_State::INIT:
                        this->_RunMe_state = RunMe_State::A
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    case RunMe_State::A: {
                        Horizon::System::IO::Console::Log("State A", Horizon::System::IO::Console::Colors::Cyan);
                        if (Horizon::System::Async::delay(4.0f, &this->_interrupt_ctx)) continue;
                        this->_RunMe_state = RunMe_State::B
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                    case RunMe_State::B: {
                        Horizon::System::IO::Console::Log("State B", Horizon::System::IO::Console::Colors::Red);
                        if (Horizon::System::Async::delay(4.0f, &this->_interrupt_ctx)) continue;
                        this->_RunMe_state = RunMe_State::A
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                }
                Horizon::System::Async::delay(60.0, &this->_interrupt_ctx);
            }
        });
    }
};

int main() {
    RunMe* r = new RunMe();
    Horizon::System::IO::ReadKey();
    Horizon::System::IO::Console::Log("Key pressed", Horizon::System::IO::Console::Colors::Grey);
    r->kill();
    Horizon::System::IO::Console::Log("RunMe instance was killed, terminating...", Horizon::System::IO::Console::Colors::Grey);
    r->wait();
    r->kill();
    delete r;
    return 0;
}
