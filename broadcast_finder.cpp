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
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~MyServer() {} 
    Horizon::System::Signal directSignal(std::string msg) {

        return {};
    }
    MyServer(const std::string& _n = "MyServer") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    MyServer* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<MyServer*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
        }); } return this; }
};

struct FinderApp : public Horizon::System::Distributed::BaseUnit {
    using _Type_f = Horizon::System::Distributed::BaseUnit*;
    _Type_f f;
    static FinderApp* instance() { static FinderApp* inst = []() { auto u = new FinderApp(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~FinderApp() {} 
    FinderApp(const std::string& _n = "FinderApp") : BaseUnit(_n) {
        this->f = nullptr;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    FinderApp* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<FinderApp*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::IO::Console::Log("Finder started. Waiting 2s for discovery...");
        Horizon::System::await_future(Horizon::System::Async::delay(2.0f), _self_ptr, std::string(""));
        _self_ptr->f = Horizon::System::Distributed::Node::get().findInstances("com.axioma.server");
        if ((_self_ptr->f == nullptr)) {
            Horizon::System::IO::Console::Log("Finder: Could not locate server (group mismatch or not found).", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Red);
        } else {
            Horizon::System::IO::Console::Log("Finder: Server located! Sending signal...");
            { auto _nt = _self_ptr->f; if (_nt) std::thread([=, this]() mutable { _nt->dispatchNotify("directSignal", "I found you!"); }).detach(); };
            std::string result;
            uint32_t code = 31416;
            result = Horizon::System::await_future(Horizon::System::Distributed::makeRpcRequest<std::string>(_self_ptr->f, "checkCode", Horizon::horizon_to_string(code)), _self_ptr, std::string(""));
            Horizon::System::IO::Console::Log(std::string("The code ") + Horizon::horizon_to_string(code) + std::string(" is ") + Horizon::horizon_to_string(result));
        }
        Horizon::System::IO::Console::Log("Finder finished.");
    } catch (const Horizon::System::StateChangeException& e) { }
    // Wait for top-level instantiated units to finish
    if (_self_ptr->f) _self_ptr->f->wait();
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_app = FinderApp*;
    _Type_app app;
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
        this->app = static_cast<FinderApp*>((new FinderApp())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    /* Unknown node type: ModuleDeclaration */;
    // Wait for top-level instantiated units to finish
    if (_self_ptr->app) _self_ptr->app->wait();
    if (_self_ptr->app) _self_ptr->app->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "com.axioma.finder";
    std::vector<std::string> defaultGroups = { "com.axioma.broadcast" };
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
