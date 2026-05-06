#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class MyChannel : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static MyChannel* instance() {
        static MyChannel* inst = []() {
            auto u = new MyChannel();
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
    ~MyChannel() { kill(); }
    Horizon::System::Dataflow::Outlet<std::string> data;
    MyChannel() : BaseUnit("MyChannel") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    MyChannel* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

class MyConsumer : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static MyConsumer* instance() {
        static MyConsumer* inst = []() {
            auto u = new MyConsumer();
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
    ~MyConsumer() { kill(); }
    std::string name;
    Horizon::System::Dataflow::Inlet<std::string> data;
    MyConsumer(std::string n = {}) : BaseUnit("MyConsumer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->data.onUpdate([this](std::string val) {
            Horizon::System::IO::Console::Log(std::string("[") + Horizon::horizon_to_string(this->name) + std::string("] Got data from subscription: ") + Horizon::horizon_to_string(val));
        });
        this->name = n;
    }
public:
    MyConsumer* _start_behavior() {
        if (_is_singleton) return this;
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
            Horizon::System::IO::Console::Log("Initializing channel...");
            MyConsumer* c1 = ((new MyConsumer("C1"))->_start_behavior());
            MyConsumer* c2 = ((new MyConsumer("C2"))->_start_behavior());
            Horizon::System::IO::Console::Log("Connecting Singleton Outlet to Instance Inlets...");
            MyChannel::instance()->data.connect(&c1->data);
            MyChannel::instance()->data.connect(&c2->data);
            Horizon::System::IO::Console::Log("Sending 'hello' through channel...");
            MyChannel::instance()->data = "hello";
            if (Horizon::System::Async::delay(0.5f, &this->_interrupt_ctx)) return;
            Horizon::System::IO::Console::Log("Sending 'world' through channel...");
            MyChannel::instance()->data = "world";
            if (Horizon::System::Async::delay(0.1f, &this->_interrupt_ctx)) return;
            Horizon::System::IO::Console::Log("Done.");
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.channels");
    Main* m = ((new Main())->_start_behavior());
    m->wait();
    m->kill();
    delete m;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
