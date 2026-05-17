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
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~Main() {} 
    std::future<void> waitForKey() {
        return std::async(std::launch::async, [=, this]() mutable {
        (Horizon::System::IO::ReadKey()).get();
            return;
        });
    }
    Main(const std::string& _n = "Main") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        uint64_t s1 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log("=== Test 1: Async Join (&&) ===", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::IO::Console::Log("Starting 2s and 5s delays simultaneously...");
        const auto [d1, d2] = Horizon::System::await_join(_self_ptr, std::string(""), [&](){ return Horizon::System::Async::delay(2.0f); }, [&](){ return Horizon::System::Async::delay(5.0f); });
        uint64_t s2 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("Both delays finished! (should have taken ~5s) elapsed = ") + Horizon::horizon_to_string((s2 - s1)) + std::string("ms"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Red);
        Horizon::System::await_race(_self_ptr, std::string(""), [&](){ return Horizon::System::Async::delay(2.0f); }, [&](){ return Horizon::System::Async::delay(5.0f); });
        uint64_t s3 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("One delay finished! (should have taken ~2s) elapsed = ") + Horizon::horizon_to_string((s3 - s2)) + std::string("ms"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::IO::Console::Log("Void join finished!", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        Horizon::System::IO::Console::Log("All async composition tests passed! Wait or press a key", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::await_race(_self_ptr, std::string(""), [&](){ return Horizon::System::Async::delay(8.0f); }, [&](){ return _self_ptr->waitForKey(); });
        uint64_t s4 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("Wait finished! (should have taken ~8s) elapsed = ") + Horizon::horizon_to_string((s4 - s3)) + std::string("ms"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Grey);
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
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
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
