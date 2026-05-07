#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SlowReceiver : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SlowReceiver* instance() {
        static SlowReceiver* inst = []() {
            auto u = new SlowReceiver();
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
        if (method == "signal") {
            if (args.size() != 1) return; // Argument count mismatch
            try {
                this->signal(args[0]);
                return;
            } catch (...) { return; } // Conversion failure
        }
        }
    ~SlowReceiver() { kill(); }
    SlowReceiver() : BaseUnit("SlowReceiver") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal(std::string)> signal = [=, this](std::string msg) {
        Horizon::System::IO::Console::Log("Receiver: starting slow work (2s)...");
        (Horizon::System::Async::delay(2.0f, &this->_interrupt_ctx)).get();
        Horizon::System::IO::Console::Log(std::string("Receiver: finished work: ") + Horizon::horizon_to_string(msg));
        return Horizon::System::Signal{};
    };
public:
    SlowReceiver* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

class SenderUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SenderUnit* instance() {
        static SenderUnit* inst = []() {
            auto u = new SenderUnit();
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
    ~SenderUnit() { kill(); }
    SenderUnit() : BaseUnit("SenderUnit") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    SenderUnit* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            SlowReceiver* r = ((new SlowReceiver())->_start_behavior());
            (Horizon::System::Async::delay(0.5f, &this->_interrupt_ctx)).get();
            Horizon::System::IO::Console::Log("Sender: sending signal ^");
            Horizon::System::Distributed::Node::get().sendSignal(r, "signal", Horizon::horizon_to_string("Async Test"));
            Horizon::System::IO::Console::Log("Sender: Signal sent! I should see this immediately.");
            (Horizon::System::Async::delay(3.0f, &this->_interrupt_ctx)).get();
            Horizon::System::IO::Console::Log("Sender: finished behavior.");
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.async_test");
    SenderUnit* s = ((new SenderUnit())->_start_behavior());
    s->wait();
    s->kill();
    delete s;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
