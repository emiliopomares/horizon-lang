#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Source : public Horizon::System::Distributed::BaseUnit {
    using _Type_a = Horizon::System::Dataflow::Outlet<int32_t>;
    _Type_a a;
    static Source* instance() { static Source* inst = []() { auto u = new Source(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~Source() {} 
    Source(const std::string& _n = "Source") : BaseUnit(_n) {
        this->a = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Source* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Source*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        _self_ptr->a = 10;
        Horizon::System::await_future(Horizon::System::Async::delay(2), _self_ptr, std::string(""));
        _self_ptr->a = 20;
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct Consumer : public Horizon::System::Distributed::BaseUnit {
    using _Type_a = Horizon::System::Dataflow::Inlet<int32_t>;
    _Type_a a;
    static Consumer* instance() { static Consumer* inst = []() { auto u = new Consumer(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~Consumer() {} 
    Consumer(const std::string& _n = "Consumer") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Consumer* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Consumer*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::await_future(Horizon::System::Async::delay(1), _self_ptr, std::string(""));
        int32_t val1 = _self_ptr->a;
        Horizon::System::IO::Console::Log(std::string("Pulled value 1: ") + Horizon::horizon_to_string(val1));
        Horizon::System::await_future(Horizon::System::Async::delay(2), _self_ptr, std::string(""));
        int32_t val2 = _self_ptr->a;
        Horizon::System::IO::Console::Log(std::string("Pulled value 2: ") + Horizon::horizon_to_string(val2));
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_source = Source*;
    _Type_source source;
    using _Type_consumer = Consumer*;
    _Type_consumer consumer;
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
        this->source = static_cast<Source*>((new Source())->_start_behavior());
        this->consumer = static_cast<Consumer*>((new Consumer())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->source->a.connect(_self_ptr->consumer->a);
    Horizon::System::await_future(Horizon::System::Async::delay(5), _self_ptr, std::string(""));
    Horizon::System::IO::Console::Log("Lazy test finished");
    // Wait for top-level instantiated units to finish
    if (_self_ptr->source) _self_ptr->source->wait();
    if (_self_ptr->consumer) _self_ptr->consumer->wait();
    if (_self_ptr->source) _self_ptr->source->wait();
    if (_self_ptr->consumer) _self_ptr->consumer->wait();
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
