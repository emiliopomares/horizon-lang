#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SignalLogger : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SignalLogger* instance() {
        static SignalLogger* inst = []() {
            auto u = new SignalLogger();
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
    ~SignalLogger() { kill(); }
    Horizon::System::Dataflow::Inlet<Horizon::System::Signal> sig;
    bool received = false;
    SignalLogger() : BaseUnit("SignalLogger") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    SignalLogger* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            int32_t count = 0;
            while ((!this->received && (count < 10))) {
                Horizon::System::Async::delay(0.1f, &this->_interrupt_ctx);
                count = (count + 1);
            };
        });
        _threads.emplace_back([this]() {
            this->sig.onUpdate(([=, this](Horizon::System::Signal v) -> Horizon::System::Signal {
                this->received = true;
                Horizon::System::IO::Console::Log("Signal received in test script!");
                return {};
            }));
        });
        return this;
    }
};

class SignalSource : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SignalSource* instance() {
        static SignalSource* inst = []() {
            auto u = new SignalSource();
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
    ~SignalSource() { kill(); }
    Horizon::System::Dataflow::Outlet<Horizon::System::Signal> out;
    SignalSource() : BaseUnit("SignalSource") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    SignalSource* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::Async::delay(0.5f, &this->_interrupt_ctx);
            Horizon::System::IO::Console::Log("Sending signal from source...");
            this->out = Horizon::System::Signal{};
        });
        return this;
    }
};

int main() {
    SignalLogger* sl = ((new SignalLogger())->_start_behavior());
    SignalSource* ss = ((new SignalSource())->_start_behavior());
    ss->out.connect(&sl->sig);
    sl->wait();
    ss->kill();
    sl->kill();
    delete ss;
    delete sl;
    return 0;
}
