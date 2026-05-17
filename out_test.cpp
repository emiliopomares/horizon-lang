#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct TestUnit : public Horizon::System::Distributed::BaseUnit {
    std::string _requested_state_cycles;
    std::string _requested_state_counter;
    static TestUnit* instance() { static TestUnit* inst = []() { auto u = new TestUnit(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~TestUnit() {} 
    TestUnit(const std::string& _n = "TestUnit") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    TestUnit* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<TestUnit*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    { std::lock_guard<std::mutex> lock(_self_ptr->_threads_mtx); _self_ptr->_threads.emplace_back([_self_ptr, this]() {
        Horizon::System::Distributed::current_unit = _self_ptr;
        _dispatch_cycles:
        if (!_self_ptr->_is_killed) _self_ptr->_interrupt_ctx.reset();
        try {
            if (!_self_ptr->_requested_state_cycles.empty()) {
                std::string _rs = _self_ptr->_requested_state_cycles;
                _self_ptr->_requested_state_cycles = "";
                if (_rs == "cycles") goto _state_cycles;
                if (_rs == "cycles_sleeping") goto _state_cycles_sleeping;
                if (_rs == "cycles_awake") goto _state_cycles_awake;
            }
            _state_cycles: ;
            if (_self_ptr->_is_killed) return;
            goto _state_cycles_sleeping;
            _state_cycles_sleeping: ;
            if (_self_ptr->_is_killed) return;
            {
            float sleepTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            Horizon::System::IO::Console::Log("I'm sleeping, ZZZZZ", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
            Horizon::System::await_future(Horizon::System::Async::delay(sleepTime), _self_ptr, _self_ptr->_requested_state_cycles);
            goto _state_cycles_awake;
            }
            _state_cycles_awake: ;
            if (_self_ptr->_is_killed) return;
            {
            float awakeTime = Horizon::System::Random::Uniform(2.0f, 3.0f);
            Horizon::System::IO::Console::Log("I'm awake!!", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
            Horizon::System::await_future(Horizon::System::Async::delay(awakeTime), _self_ptr, _self_ptr->_requested_state_cycles);
            goto _state_cycles_sleeping;
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_cycles.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_cycles.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
        } catch (const Horizon::System::StateChangeException& e) { goto _dispatch_cycles; }
    }); }
    { std::lock_guard<std::mutex> lock(_self_ptr->_threads_mtx); _self_ptr->_threads.emplace_back([_self_ptr, this]() {
        Horizon::System::Distributed::current_unit = _self_ptr;
        _dispatch_counter:
        if (!_self_ptr->_is_killed) _self_ptr->_interrupt_ctx.reset();
        try {
            if (!_self_ptr->_requested_state_counter.empty()) {
                std::string _rs = _self_ptr->_requested_state_counter;
                _self_ptr->_requested_state_counter = "";
                if (_rs == "counter") goto _state_counter;
            }
            _state_counter: ;
            if (_self_ptr->_is_killed) return;
            {
            float totalRunTime = 30.0f;
            Horizon::System::await_future(Horizon::System::Async::delay(totalRunTime), _self_ptr, _self_ptr->_requested_state_counter);
            _self_ptr->kill();
            }
            while (!_self_ptr->_is_killed && _self_ptr->_requested_state_counter.empty()) {
                std::unique_lock<std::mutex> lock(_self_ptr->_interrupt_ctx.mtx);
                _self_ptr->_interrupt_ctx.cv.wait(lock, [&](){ return _self_ptr->_is_killed || !_self_ptr->_requested_state_counter.empty(); });
            }
            if (!_self_ptr->_is_killed) { throw Horizon::System::StateChangeException(); }
        } catch (const Horizon::System::StateChangeException& e) { goto _dispatch_counter; }
    }); }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_u = TestUnit*;
    _Type_u u;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->u = static_cast<TestUnit*>((new TestUnit())->_start_behavior());
    // Wait for top-level instantiated units to finish
    if (_self_ptr->u) _self_ptr->u->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "local";
    std::vector<std::string> defaultGroups = { "*" };
    bool groupsOverridden = false;
    std::vector<std::string> cmdGroups;

    auto parseGroups = [&](std::string val) {
        groupsOverridden = true;
        std::string clean = "";
        for (char c : val) {
            if (c != '[' && c != ']' && c != '"' && c != '\'' && c != ' ') clean += c;
        }
        std::stringstream ss(clean);
        std::string segment;
        while (std::getline(ss, segment, ',')) {
            if (!segment.empty()) cmdGroups.push_back(segment);
        }
    };

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if ((arg == "-a" || arg == "--appid") && i + 1 < argc) {
            finalAppId = argv[++i];
        } else if (arg.rfind("--appid=", 0) == 0) {
            finalAppId = arg.substr(8);
        } else if ((arg == "-b" || arg == "--broadcastGroups") && i + 1 < argc) {
            parseGroups(argv[++i]);
        } else if (arg.rfind("--broadcastGroups=", 0) == 0) {
            parseGroups(arg.substr(18));
        } else {
            if (arg.rfind("-", 0) != 0) {
                cmdGroups.push_back(arg);
                groupsOverridden = true;
            }
        }
    }

    dm.localAppId = finalAppId;
    if (groupsOverridden) {
        for (const auto& g : cmdGroups) dm.attachGroup(g);
    } else {
        for (const auto& g : defaultGroups) dm.attachGroup(g);
    }
    __HorizonEntry* app = ((new __HorizonEntry())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
