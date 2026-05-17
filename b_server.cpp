#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct MyServer : public Horizon::System::Distributed::BaseUnit {
    static MyServer* instance() { static MyServer* inst = []() { auto u = new MyServer(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
            if (method == "directSignal") { this->directSignal(Horizon::horizon_from_string<std::string>(payload)); return; }
        } catch (...) {}
    }
    virtual ~MyServer() {} 
    Horizon::System::Signal directSignal(std::string msg) {
        Horizon::System::IO::Console::Log(std::string("[Server] Received direct signal: ") + Horizon::horizon_to_string(msg), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        return {};
    }
    MyServer(const std::string& _n = "MyServer") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    MyServer* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<MyServer*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        while (!_self_ptr->_is_killed) {
            Horizon::System::IO::Console::Log("Server broadcasting message...");
            { Horizon::System::Distributed::DiscoveryManager::get().broadcast("MyServer", "signal", "Hello from Server"); }
            Horizon::System::await_future(Horizon::System::Async::delay(2.0f), _self_ptr, std::string(""));
        }
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_s = MyServer*;
    _Type_s s;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        this->s = static_cast<MyServer*>((new MyServer())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::await_future(Horizon::System::Async::delay(10.0f), _self_ptr, std::string(""));
    Horizon::System::IO::Console::Log("Killing and exitting...");
    _self_ptr->s->kill();
    // Wait for top-level instantiated units to finish
    if (_self_ptr->s) _self_ptr->s->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "com.axioma.server";
    std::vector<std::string> defaultGroups = { "com.perplexsoft.ai.models.furniture", "com.axioma.broadcast" };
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
