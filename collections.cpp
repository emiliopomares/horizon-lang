#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
    }
    ~Main() { kill(); }
Horizon::HorizonList<int32_t> a;
Horizon::HorizonMap<std::string, int32_t> b;
std::string my_key;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
Horizon::System::IO::Console::Log("--- Testing Lists ---");
this->a = {10, 20, 30};
Horizon::System::IO::Console::Log(std::string("Initial list: ") + Horizon::horizon_to_string(this->a.toString()));
this->a[1] = 42;
Horizon::System::IO::Console::Log(std::string("Modified list: ") + Horizon::horizon_to_string(this->a.toString()));
this->a.append(40);
Horizon::System::IO::Console::Log(std::string("After append: ") + Horizon::horizon_to_string(this->a.toString()));
this->a.remove(20);
Horizon::System::IO::Console::Log(std::string("After remove(20) [no change]: ") + Horizon::horizon_to_string(this->a.toString()));
this->a.remove(10);
Horizon::System::IO::Console::Log(std::string("After remove(10): ") + Horizon::horizon_to_string(this->a.toString()));
this->a.removeAt(1);
Horizon::System::IO::Console::Log(std::string("After removeAt(1): ") + Horizon::horizon_to_string(this->a.toString()));
if (this->a.contains(42)) {
    Horizon::System::IO::Console::Log("List contains 42");
} else {
    Horizon::System::IO::Console::Log("List does NOT contain 42");
}
Horizon::System::IO::Console::Log("--- Testing Dictionaries ---");
this->b = {{"age", 25}, {"score", 100}};
Horizon::System::IO::Console::Log(std::string("Initial dict: ") + Horizon::horizon_to_string(this->b.toString()));
this->b["age"] = 26;
Horizon::System::IO::Console::Log(std::string("Modified Age: ") + Horizon::horizon_to_string(this->b["age"]));
this->my_key = "score";
Horizon::System::IO::Console::Log(std::string("Score via get: ") + Horizon::horizon_to_string(this->b.get(this->my_key, 0)));
this->b.remove("score");
Horizon::System::IO::Console::Log(std::string("After remove('score'): ") + Horizon::horizon_to_string(this->b.toString()));
Horizon::System::IO::Console::Log("Collections test finished");
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
