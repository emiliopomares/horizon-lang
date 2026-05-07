#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class RunMe : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static RunMe* instance() {
        static RunMe* inst = []() {
            auto u = new RunMe();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~RunMe() { kill(); }
    enum class RunMe_State { INIT, A, B };
    std::atomic<RunMe_State> _RunMe_state{RunMe_State::INIT};
    RunMe() : BaseUnit("RunMe") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    RunMe* _start_behavior() {
        if (_is_singleton) return this;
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
        return this;
    }
};

int main() {
    RunMe* r = ((new RunMe())->_start_behavior());
    Horizon::System::IO::ReadKey();
    Horizon::System::IO::Console::Log("Key pressed", Horizon::System::IO::Console::Colors::Grey);
    r->kill();
    Horizon::System::IO::Console::Log("RunMe instance was killed, terminating...", Horizon::System::IO::Console::Colors::Grey);
    r->wait();
    r->kill();
    delete r;
    return 0;
}
