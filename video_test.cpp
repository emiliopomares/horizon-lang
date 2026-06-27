#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_proc = Horizon::Image::Resize*;
    _Type_proc proc;
    using _Type_sat = Horizon::Image::Saturation*;
    _Type_sat sat;
    using _Type_satvalue = float;
    _Type_satvalue satvalue;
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
    Main(const std::string& _n = "Main") : BaseUnit(_n) {
        this->proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(320, 240))->_start_behavior());
        this->sat = static_cast<Horizon::Image::Saturation*>((new Horizon::Image::Saturation(0.0f))->_start_behavior());
        this->satvalue = 0.0f;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    auto devs = Horizon::System::Devices::FindDevices();
    for (auto& d : devs) {
        Horizon::System::IO::Console::Log(std::string("Found device: ") + Horizon::horizon_to_string(d));
    }
    if ((devs.size() > 0)) {
        auto cam = Horizon::System::Devices::GetCamera(devs[0]);
        auto win = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Webcam Stream"))->_start_behavior());
        cam->stream.connect(_self_ptr->proc->input);
        _self_ptr->proc->output.connect(_self_ptr->sat->input);
        _self_ptr->sat->output.connect(win->input);
        Horizon::System::IO::Console::Log("Piping webcam stream to window...");
    } else {
        Horizon::System::IO::Console::Log("No webcams found!");
    }
    while (!_self_ptr->_is_killed && ((_self_ptr->satvalue < 1.0f))) {
        Horizon::System::await_future(Horizon::System::Async::delay(0.1f), _self_ptr, std::string(""));
        _self_ptr->satvalue += 0.01f;
        Horizon::System::IO::Console::Log(std::string("Setting Saturation to ") + Horizon::horizon_to_string(_self_ptr->satvalue));
        _self_ptr->sat->amount = _self_ptr->satvalue;
    }
    // Wait for top-level instantiated units to finish
    if (_self_ptr->proc) _self_ptr->proc->wait();
    if (_self_ptr->sat) _self_ptr->sat->wait();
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
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::await_future(Horizon::System::Async::delay(10.0f), _self_ptr, std::string(""));
    // Wait for top-level instantiated units to finish
    if (_self_ptr->m) _self_ptr->m->wait();
    if (_self_ptr->m) _self_ptr->m->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "com.axioma.video_test";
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
