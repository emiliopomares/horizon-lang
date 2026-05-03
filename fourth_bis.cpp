#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Sleeper {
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
    ~Sleeper() { kill(); }
    int32_t noiseCount = 0;
    enum class cycles_State { INIT, sleeping, sleeping_deep_sleep, sleeping_light_sleep, awake };
    std::atomic<cycles_State> _cycles_state{cycles_State::INIT};
    Sleeper() {
        _threads.emplace_back([this]() {
            while (!this->_is_killed) {
                this->_interrupt_ctx.is_interrupted = false;
                switch (this->_cycles_state.load()) {
                    case cycles_State::INIT:
                        this->_cycles_state = cycles_State::sleeping
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    case cycles_State::sleeping: {
                        Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Colors::Cyan);
                        this->_cycles_state = cycles_State::sleeping_deep_sleep
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                    case cycles_State::sleeping_deep_sleep: {
                        noiseCount = 0;
                        break;
                    }
                    case cycles_State::sleeping_light_sleep: {
                        if (Horizon::System::Async::delay(4.0f, &this->_interrupt_ctx)) continue;
                        Horizon::System::IO::Console::Log("Mumble mumble...., was nothing...", Horizon::System::IO::Console::Colors::Grey);
                        this->_cycles_state = cycles_State::sleeping_deep_sleep
                        ;this->_interrupt_ctx.interrupt_all();
                        break;
                    }
                    case cycles_State::awake: {
                        float awakeTime = Horizon::System::Random::Uniform(6.0f, 9.0f);
                        Horizon::System::IO::Console::Log(std::string("I'm awake!! (will sleep in ") + std::to_string(awakeTime) + std::string(" seconds)"), Horizon::System::IO::Console::Colors::Orange);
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
            float totalRunTime = 15.0f;
            if (Horizon::System::Async::delay(totalRunTime, &this->_interrupt_ctx)) return;
            this->kill();
        });
    }
    void noise() {
        if (noiseCount < 4) {
            Horizon::System::IO::Console::Log("    Uhu??? ... what's that?", Horizon::System::IO::Console::Colors::Grey);
            this->_cycles_state = cycles_State::sleeping_light_sleep
            ;this->_interrupt_ctx.interrupt_all();
            noiseCount++;
        } else {
            Horizon::System::IO::Console::Log(" I heard something ... ", Horizon::System::IO::Console::Colors::Grey);
            this->_cycles_state = cycles_State::awake
            ;this->_interrupt_ctx.interrupt_all();
        };
    }
};

class NoisyNeighbor {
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
    ~NoisyNeighbor() { kill(); }
    Sleeper* s;
    NoisyNeighbor(Sleeper* s) {
        this->s = s;
        _threads.emplace_back([this]() {
            while (!this->_is_killed) {
                char key = Horizon::System::IO::ReadKey();
                this->makeNoise();
            };
        });
    }
    void makeNoise() {
        s->noise();
    }
};

int main() {
    Sleeper* s = new Sleeper();
    NoisyNeighbor* n = new NoisyNeighbor(s);
    s->wait();
    n->kill();
    s->kill();
    delete n;
    delete s;
    return 0;
}
