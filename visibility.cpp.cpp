#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Target : public Horizon::System::Distributed::BaseUnit {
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
        if (method == "remoteMethod") {
            if (args.size() != 1) return; // Argument count mismatch
            try {
                this->remoteMethod(std::stoi(args[0]));
                return;
            } catch (...) { return; } // Conversion failure
        }
        if (method == "typedMethod") {
            if (args.size() != 1) return; // Argument count mismatch
            try {
                this->typedMethod(std::stoi(args[0]));
                return;
            } catch (...) { return; } // Conversion failure
        }
        }
    ~Target() { kill(); }
    Target() : BaseUnit("Target") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    // Public & Remote Methods
    void remoteMethod(int32_t val) {
        Horizon::System::IO::Console::Log(std::string("[Target] Remote method called with ") + Horizon::horizon_to_string(val));
    }
    void publicMethod(int32_t val) {
        Horizon::System::IO::Console::Log(std::string("[Target] Public method called with ") + Horizon::horizon_to_string(val));
    }
    void typedMethod(int32_t n) {
        Horizon::System::IO::Console::Log(std::string("[Target] Typed method called with ") + Horizon::horizon_to_string(n));
    }
private:
    // Private Methods
    void privateMethod() {
        Horizon::System::IO::Console::Log("[Target] Private method called");
    }
};

class Main : public Horizon::System::Distributed::BaseUnit {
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
    ~Main() { kill(); }
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        _threads.emplace_back([this]() {
            Target* t = new Target();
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
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.visibility");
    Main* m = new Main();
    m->wait();
    m->kill();
    delete m;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
