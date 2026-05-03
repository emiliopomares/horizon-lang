#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Source {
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
    ~Source() { kill(); }
    Horizon::System::Dataflow::Outlet<int32_t> a{0};
    Source() {
        _threads.emplace_back([this]() {
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 32;
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 64;
        });
    }
};

class SourcePrime {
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
    ~SourcePrime() { kill(); }
    Horizon::System::Dataflow::Outlet<int32_t> a{0};
    SourcePrime() {
        _threads.emplace_back([this]() {
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 32;
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 64;
        });
    }
};

class Doubler {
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
    ~Doubler() { kill(); }
    Horizon::System::Dataflow::Inlet<int32_t> in_a;
    Horizon::System::Dataflow::Outlet<int32_t> out_a{0};
    Doubler() {
        this->in_a.onUpdate([this](int32_t newval) {
            this->out_a = newval * 2;
        });
    }
};

class Consumer {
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
    ~Consumer() { kill(); }
    Horizon::System::Dataflow::Inlet<int32_t> a;
    Consumer() {
        this->a.onUpdate([this](int32_t value) {
            Horizon::System::IO::Console::Log(std::string(" I got this value: ") + Horizon::horizon_to_string(value));
        });
    }
};

int main() {
    SourcePrime* source = new SourcePrime();
    Doubler* doubler = new Doubler();
    Consumer* consumer = new Consumer();
    source->a.connect(&doubler->in_a);
    doubler->out_a.connect(&consumer->a);
    if (Horizon::System::Async::delay(5, nullptr)) return 0;
    Horizon::System::IO::Console::Log("Test finished");
    source->wait();
    consumer->kill();
    doubler->kill();
    source->kill();
    delete consumer;
    delete doubler;
    delete source;
    return 0;
}
