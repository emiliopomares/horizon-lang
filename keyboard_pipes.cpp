#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

template<typename T> struct SwitchOut : public Horizon::System::Distributed::BaseUnit {
    using _Type_input = Horizon::System::Dataflow::Inlet<T>;
    _Type_input input;
    using _Type_outputs = Horizon::HorizonList<Horizon::System::Dataflow::Outlet<T>>;
    _Type_outputs outputs;
    using _Type_current = int32_t;
    _Type_current current;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~SwitchOut() {} 
    Horizon::System::Signal setChannel(int32_t index) {
        this->current = index;
        return {};
    }
    SwitchOut(int32_t _n) : BaseUnit("SwitchOut") {
        this->outputs = {};
        this->current = 0;
        for (int32_t i = 0; (i < _n); i = (i + 1)) {
            this->outputs.push_back(Horizon::System::Dataflow::Outlet<T>());
        }
        this->input.onUpdate(([=, this](T v) {
            this->outputs[this->current] = v;
        }));
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SwitchOut* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<SwitchOut*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
        }); } return this; }
};

struct Echoer : public Horizon::System::Distributed::BaseUnit {
    using _Type_name = std::string;
    _Type_name name;
    using _Type_input = Horizon::System::Dataflow::Inlet<Horizon::System::Signal>;
    _Type_input input;
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~Echoer() {} 
    Echoer(std::string _name) : BaseUnit("Echoer") {
        this->name = _name;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Echoer* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Echoer*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->input.onUpdate(([=, this](Horizon::System::Signal v) {
        Horizon::System::IO::Console::Log((_self_ptr->name + " received a key press"));
    }));
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_e1 = Echoer*;
    _Type_e1 e1;
    using _Type_e2 = Echoer*;
    _Type_e2 e2;
    using _Type_e3 = Echoer*;
    _Type_e3 e3;
    using _Type_sw = SwitchOut<Horizon::System::Signal>*;
    _Type_sw sw;
    using _Type_c = int32_t;
    _Type_c c;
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
        this->e1 = static_cast<Echoer*>((new Echoer("e1"))->_start_behavior());
        this->e2 = static_cast<Echoer*>((new Echoer("e2"))->_start_behavior());
        this->e3 = static_cast<Echoer*>((new Echoer("e3"))->_start_behavior());
        this->sw = static_cast<SwitchOut<Horizon::System::Signal>*>((new SwitchOut<Horizon::System::Signal>(3))->_start_behavior());
        this->c = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->sw->outputs[0].connect(_self_ptr->e1->input);
    _self_ptr->sw->outputs[1].connect(_self_ptr->e2->input);
    _self_ptr->sw->outputs[2].connect(_self_ptr->e3->input);
    Horizon::System::IO::Console::Log("Press keys on the keyboard to test the echoers - c to switch channel");
    _self_ptr->sw->setChannel(_self_ptr->c);
    while (!_self_ptr->_is_killed) {
        char k = Horizon::System::await_future(Horizon::System::IO::ReadKey(), _self_ptr, std::string(""));
        if ((k == 'q')) {
            break;
        }
        if ((k == 'c')) {
            _self_ptr->c = (_self_ptr->c + 1);
            if ((_self_ptr->c == 3)) {
                _self_ptr->c = 0;
            };
            _self_ptr->sw->setChannel(_self_ptr->c);
        } else {
            _self_ptr->sw->input = Horizon::System::Signal{};
        };
    };
    // Wait for top-level instantiated units to finish
    if (_self_ptr->e1) _self_ptr->e1->wait();
    if (_self_ptr->e2) _self_ptr->e2->wait();
    if (_self_ptr->e3) _self_ptr->e3->wait();
    if (_self_ptr->e1) _self_ptr->e1->wait();
    if (_self_ptr->e2) _self_ptr->e2->wait();
    if (_self_ptr->e3) _self_ptr->e3->wait();
    if (_self_ptr->sw) _self_ptr->sw->wait();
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
