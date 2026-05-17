#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct SignalLogger : public Horizon::System::Distributed::BaseUnit {
    using _Type_sig = Horizon::System::Dataflow::Inlet<Horizon::System::Signal>;
    _Type_sig sig;
    using _Type_received = bool;
    _Type_received received;
    static SignalLogger* instance() { static SignalLogger* inst = []() { auto u = new SignalLogger(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~SignalLogger() {} 
    SignalLogger(const std::string& _n = "SignalLogger") : BaseUnit(_n) {
        this->received = false;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SignalLogger* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<SignalLogger*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->sig.onUpdate(([=, this](Horizon::System::Signal v) {
        _self_ptr->received = true;
        Horizon::System::IO::Console::Log("Signal received in test script!");
    }));
    try {
        int32_t count = 0;
        while (!_self_ptr->_is_killed && ((!_self_ptr->received && (count < 10)))) {
            Horizon::System::Async::delay(0.1f);
            count = (count + 1);
        }
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct SignalSource : public Horizon::System::Distributed::BaseUnit {
    using _Type_out = Horizon::System::Dataflow::Outlet<Horizon::System::Signal>;
    _Type_out out;
    static SignalSource* instance() { static SignalSource* inst = []() { auto u = new SignalSource(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~SignalSource() {} 
    SignalSource(const std::string& _n = "SignalSource") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SignalSource* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<SignalSource*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::Async::delay(0.5f);
        Horizon::System::IO::Console::Log("Sending signal from source...");
        _self_ptr->out = Horizon::System::Signal{};
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_sl = SignalLogger*;
    _Type_sl sl;
    using _Type_ss = SignalSource*;
    _Type_ss ss;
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
        this->sl = static_cast<SignalLogger*>((new SignalLogger())->_start_behavior());
        this->ss = static_cast<SignalSource*>((new SignalSource())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->ss->out.connect(_self_ptr->sl->sig);
    // Wait for top-level instantiated units to finish
    if (_self_ptr->sl) _self_ptr->sl->wait();
    if (_self_ptr->ss) _self_ptr->ss->wait();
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
