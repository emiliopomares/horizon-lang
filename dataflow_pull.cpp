#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Source : public Horizon::System::Distributed::BaseUnit {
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
    ~Source() { kill(); }
    Horizon::System::Dataflow::Outlet<int32_t> a{0};
    Source() : BaseUnit("Source") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        _threads.emplace_back([this]() {
            this->a = 10;
            if (Horizon::System::Async::delay(2, &this->_interrupt_ctx)) return;
            this->a = 20;
        });
    }
};

class Consumer : public Horizon::System::Distributed::BaseUnit {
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
    ~Consumer() { kill(); }
    Horizon::System::Dataflow::Inlet<int32_t> a;
    Consumer() : BaseUnit("Consumer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        _threads.emplace_back([this]() {
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            int32_t val1 = this->a;
            Horizon::System::IO::Console::Log(std::string("Pulled value 1: ") + Horizon::horizon_to_string(val1));
            if (Horizon::System::Async::delay(2, &this->_interrupt_ctx)) return;
            int32_t val2 = this->a;
            Horizon::System::IO::Console::Log(std::string("Pulled value 2: ") + Horizon::horizon_to_string(val2));
        });
    }
};

int main() {
    Source* source = new Source();
    Consumer* consumer = new Consumer();
    source->a.connect(&consumer->a);
    if (Horizon::System::Async::delay(5, nullptr)) return 0;
    Horizon::System::IO::Console::Log("Lazy test finished");
    source->wait();
    consumer->kill();
    source->kill();
    delete consumer;
    delete source;
    return 0;
}
