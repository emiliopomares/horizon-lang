#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class MyServer : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static MyServer* instance() {
        static MyServer* inst = []() {
            auto u = new MyServer();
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
    ~MyServer() { kill(); }
    MyServer() : BaseUnit("MyServer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal(std::string)> signal = [=, this](std::string msg) {
        Horizon::System::IO::Console::Log(std::string("Received msg: ") + Horizon::horizon_to_string(msg));
        return Horizon::System::Signal{};
    };
public:
    MyServer* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("Server started, waiting for signals...");
            while (true) {
                (Horizon::System::Async::delay(1.0f, &this->_interrupt_ctx)).get();
            };
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.server");
    MyServer* s = ((new MyServer())->_start_behavior());
    s->wait();
    s->kill();
    delete s;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
