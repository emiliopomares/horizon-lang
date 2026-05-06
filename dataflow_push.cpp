#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Source : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Source* instance() {
        static Source* inst = []() {
            auto u = new Source();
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
    ~Source() { kill(); }
    Horizon::System::Dataflow::Outlet<int32_t> a{0};
    Source() : BaseUnit("Source") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Source* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 32;
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 64;
        });
        return this;
    }
};

class SourcePrime : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SourcePrime* instance() {
        static SourcePrime* inst = []() {
            auto u = new SourcePrime();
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
    ~SourcePrime() { kill(); }
    Horizon::System::Dataflow::Outlet<int32_t> a{0};
    SourcePrime() : BaseUnit("SourcePrime") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    SourcePrime* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 32;
            if (Horizon::System::Async::delay(1, &this->_interrupt_ctx)) return;
            this->a = 64;
        });
        return this;
    }
};

class Doubler : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Doubler* instance() {
        static Doubler* inst = []() {
            auto u = new Doubler();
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
    ~Doubler() { kill(); }
    Horizon::System::Dataflow::Inlet<int32_t> in_a;
    Horizon::System::Dataflow::Outlet<int32_t> out_a{0};
    Doubler() : BaseUnit("Doubler") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->in_a.onUpdate([this](int32_t newval) {
            this->out_a = newval * 2;
        });
    }
public:
    Doubler* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

class Consumer : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Consumer* instance() {
        static Consumer* inst = []() {
            auto u = new Consumer();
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
    ~Consumer() { kill(); }
    Horizon::System::Dataflow::Inlet<int32_t> a;
    Consumer() : BaseUnit("Consumer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->a.onUpdate([this](int32_t value) {
            Horizon::System::IO::Console::Log(std::string(" I got this value: ") + Horizon::horizon_to_string(value));
        });
    }
public:
    Consumer* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

int main() {
    SourcePrime* source = ((new SourcePrime())->_start_behavior());
    Doubler* doubler = ((new Doubler())->_start_behavior());
    Consumer* consumer = ((new Consumer())->_start_behavior());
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
