#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Main : public Horizon::System::Distributed::BaseUnit {
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main(const std::string& _n = "Main") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        uint64_t t = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("Timestamp: ") + Horizon::horizon_to_string(t));
        Horizon::System::await_future(Horizon::System::Async::delay(0.1f), _self_ptr, std::string(""));
        uint64_t t2 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("New Timestamp: ") + Horizon::horizon_to_string(t2));
        Horizon::System::IO::Console::Log(std::string("Diff: ") + Horizon::horizon_to_string((t2 - t)) + std::string(" ms"));
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_m = Main*;
    _Type_m m;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        this->m = static_cast<Main*>((new Main())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    // Wait for top-level instantiated units to finish
    if (_self_ptr->m) _self_ptr->m->wait();
        }); } return this; }
};


int main() {
    __HorizonEntry* app = ((new __HorizonEntry())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
