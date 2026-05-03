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
    int32_t uuid = 0;
    enum class cycles_State { INIT, sleeping, awake };
    std::atomic<cycles_State> _cycles_state{cycles_State::INIT};
    TestUnit(int32_t uuid) {
        Horizon::System::IO::Console::Log(std::string("Creating unit ") + std::to_string(this->uuid));
        this->uuid = this->uuid;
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
                        this->saySleeping();
                        if (Horizon::System::Async::delay(sleepTime, &this->_interrupt_ctx)) continue;
                        this->_cycles_state = cycles_State::awake
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                    case cycles_State::awake: {
                        float awakeTime = Horizon::System::Random::Uniform(2, 3);
                        this->sayAwake();
                        if (Horizon::System::Async::delay(awakeTime, &this->_interrupt_ctx)) continue;
                        this->_cycles_state = cycles_State::sleeping
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                }
                Horizon::System::Async::delay(60.0, &this->_interrupt_ctx);
            }
        });
        _threads.emplace_back([this]() {
            float totalRunTime = 30;
            if (Horizon::System::Async::delay(totalRunTime, &this->_interrupt_ctx)) return;
            this->kill();
        });
    }
    void saySleeping() {
        Horizon::System::IO::Console::Log(std::string("I'm sleeping, ZZZZZ ") + std::to_string(this->uuid), Horizon::System::IO::Console::Colors::Cyan);
    }
    void sayAwake() {
        Horizon::System::IO::Console::Log(std::string("I'm awake!! ") + std::to_string(this->uuid), Horizon::System::IO::Console::Colors::Orange);
    }
};

int main() {
    TestUnit* u = new TestUnit(32767);
    TestUnit* a = u;
    Horizon::System::IO::Console::Log(std::string("Press a key..."), Horizon::System::IO::Console::Level::Info);
    char c = Horizon::System::IO::ReadKey();
    Horizon::System::IO::Console::Log(std::string("Read key ") + std::to_string(c) + std::string(", killing unit"));
    a->kill();
    u->wait();
    delete u;
    return 0;
}
