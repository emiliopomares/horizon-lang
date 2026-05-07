#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class ClientUnit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static ClientUnit* instance() {
        static ClientUnit* inst = []() {
            auto u = new ClientUnit();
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
    ~ClientUnit() { kill(); }
    ClientUnit() : BaseUnit("ClientUnit") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    ClientUnit* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("Client started, waiting for discovery...");
            Horizon::System::Async::delay(2.0f, &this->_interrupt_ctx);
            Horizon::System::IO::Console::Log("Press a key to send...");
            char k = Horizon::System::IO::ReadKey();
            Horizon::System::Distributed::Node::get().sendSignal(Horizon::System::Distributed::Node::get().findInstances("com.axioma.server.MyServer", nullptr), "signal", Horizon::horizon_to_string(std::string("I'm receiving the key: ") + Horizon::horizon_to_string(k)));
            Horizon::System::IO::Console::Log("Signal sent. Waiting 2s before exit.");
            Horizon::System::Async::delay(2.0f, &this->_interrupt_ctx);
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.client");
    ;
    ClientUnit* c = ((new ClientUnit())->_start_behavior());
    c->wait();
    c->kill();
    delete c;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
