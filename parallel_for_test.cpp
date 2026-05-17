#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_shared_sum = int32_t;
    _Type_shared_sum shared_sum;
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
        this->shared_sum = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::IO::Console::Log("--- Testing Independent Loop ---");
    {
        std::vector<std::thread> _threads;
        for (int32_t i = 0; (i < 5); i++) {
            _threads.emplace_back([&, i]() {
        int32_t local_x = (i * 2);
        Horizon::System::IO::Console::Log(std::string("i is ") + Horizon::horizon_to_string(i) + std::string(", local_x is ") + Horizon::horizon_to_string(local_x));
            });
        }
        for (auto& _t : _threads) {
            if (_t.joinable()) _t.join();
        }
    }
    Horizon::System::IO::Console::Log("--- Testing Dependent Loop ---");
    {
        std::vector<std::thread> _threads;
        for (int32_t j = 0; (j < 5); j++) {
            _threads.emplace_back([&, j]() {
        _self_ptr->shared_sum = (_self_ptr->shared_sum + j);
        Horizon::System::IO::Console::Log(std::string("j is ") + Horizon::horizon_to_string(j) + std::string(", shared_sum is ") + Horizon::horizon_to_string(_self_ptr->shared_sum));
            });
        }
        for (auto& _t : _threads) {
            if (_t.joinable()) _t.join();
        }
    }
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
