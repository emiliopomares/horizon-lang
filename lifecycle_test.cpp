#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class LifecycleTest : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static LifecycleTest* instance() {
        static LifecycleTest* inst = []() {
            auto u = new LifecycleTest();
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
    ~LifecycleTest() { kill(); }
    LifecycleTest() : BaseUnit("LifecycleTest") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    LifecycleTest* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("start");
            auto f = Horizon::System::Async::delay(2.0f, &this->_interrupt_ctx);
            Horizon::System::IO::Console::Log("prints immediately");
            (f).get();
            Horizon::System::IO::Console::Log("prints after two seconds");
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.lifecycle_test");
    LifecycleTest* t = ((new LifecycleTest())->_start_behavior());
    t->wait();
    t->kill();
    delete t;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
