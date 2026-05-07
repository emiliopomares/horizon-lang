#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Target : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Target* instance() {
        static Target* inst = []() {
            auto u = new Target();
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
        if (method == "remoteMethod") {
            if (args.size() != 1) return; // Argument count mismatch
            try {
                this->remoteMethod(args[0]);
                return;
            } catch (...) { return; } // Conversion failure
        }
        if (method == "typedMethod") {
            if (args.size() != 1) return; // Argument count mismatch
            try {
                this->typedMethod(args[0]);
                return;
            } catch (...) { return; } // Conversion failure
        }
        }
    ~Target() { kill(); }
    Target() : BaseUnit("Target") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal(int32_t)> remoteMethod = [=, this](int32_t val) {
        Horizon::System::IO::Console::Log(std::string("[Target] Remote method called with ") + Horizon::horizon_to_string(val));
        return Horizon::System::Signal{};
    };
    std::function<Horizon::System::Signal(int32_t)> publicMethod = [=, this](int32_t val) {
        Horizon::System::IO::Console::Log(std::string("[Target] Public method called with ") + Horizon::horizon_to_string(val));
        return Horizon::System::Signal{};
    };
    std::function<Horizon::System::Signal(int32_t)> typedMethod = [=, this](int32_t n) {
        Horizon::System::IO::Console::Log(std::string("[Target] Typed method called with ") + Horizon::horizon_to_string(n));
        return Horizon::System::Signal{};
    };
private:
    // Private Methods
    std::function<Horizon::System::Signal()> privateMethod = [=, this]() {
        Horizon::System::IO::Console::Log("[Target] Private method called");
        return Horizon::System::Signal{};
    };
public:
    Target* _start_behavior() {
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
            Target* t = ((new Target())->_start_behavior());
            Horizon::System::IO::Console::Log("Broadcasting to remoteMethod (should succeed)...");
            Horizon::System::Distributed::Node::get().sendBroadcast("Target", "remoteMethod", Horizon::horizon_to_string(123));
            Horizon::System::IO::Console::Log("Broadcasting to publicMethod (should be ignored)...");
            Horizon::System::Distributed::Node::get().sendBroadcast("Target", "publicMethod", Horizon::horizon_to_string(456));
            Horizon::System::IO::Console::Log("Broadcasting to privateMethod (should be ignored)...");
            Horizon::System::Distributed::Node::get().sendBroadcast("Target", "privateMethod", "");
            Horizon::System::IO::Console::Log("Broadcasting to typedMethod with string (should be ignored due to conversion fail)...");
            Horizon::System::Distributed::Node::get().sendBroadcast("Target", "typedMethod", Horizon::horizon_to_string("hello"));
            Horizon::System::IO::Console::Log("Broadcasting to typedMethod with wrong arg count (should be ignored)...");
            Horizon::System::Distributed::Node::get().sendBroadcast("Target", "typedMethod", Horizon::horizon_to_string(1) + "," + Horizon::horizon_to_string(2));
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.visibility");
    Main* m = ((new Main())->_start_behavior());
    m->wait();
    m->kill();
    delete m;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
