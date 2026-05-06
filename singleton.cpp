#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SingletonTest : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SingletonTest* instance() {
        static SingletonTest* inst = []() {
            auto u = new SingletonTest();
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
    ~SingletonTest() { kill(); }
    int32_t counter = 0;
    SingletonTest() : BaseUnit("SingletonTest") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    // Public & Remote Methods
    virtual void publicMethod() {
        Horizon::System::IO::Console::Log(std::string("[SingletonTest] Current counter value: ") + Horizon::horizon_to_string(this->counter));
    }
public:
    SingletonTest* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("[SingletonTest] Behavior running...");
            while (!this->_is_killed) {
                this->counter = this->counter + 1;
                if (Horizon::System::Async::delay(1.0f, &this->_interrupt_ctx)) return;
                Horizon::System::IO::Console::Log(std::string("[SingletonTest] Auto-incremented counter to ") + Horizon::horizon_to_string(this->counter));
            };
        });
        return this;
    }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Main* instance() {
        static Main* inst = []() {
            auto u = new Main();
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
    ~Main() { kill(); }
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Main* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("1. Creating instance manually");
            SingletonTest* t = ((new SingletonTest())->_start_behavior());
            if (Horizon::System::Async::delay(2.5f, &this->_interrupt_ctx)) return;
            Horizon::System::IO::Console::Log("2. Instance counter should be > 0:");
            t->publicMethod();
            Horizon::System::IO::Console::Log("3. Modifying singleton access (should have counter 0 since behavior is disabled)");
            SingletonTest::instance()->counter = 99;
            SingletonTest::instance()->publicMethod();
            Horizon::System::IO::Console::Log("4. Verifying instance counter is untouched by singleton modification");
            t->publicMethod();
            Horizon::System::IO::Console::Log("Done.");
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.singleton");
    Main* m = ((new Main())->_start_behavior());
    m->wait();
    m->kill();
    delete m;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
