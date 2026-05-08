#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class DiscoveryHandler : public Horizon::System::Distributed::BaseUnit {
public:
    static DiscoveryHandler* instance() { static DiscoveryHandler* inst = []() { auto u = new DiscoveryHandler(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~DiscoveryHandler() {} 
    Horizon::System::Signal onKey(char k) {
    auto local = Horizon::System::Distributed::getLocalApp();
    Horizon::System::IO::Console::Log(std::string("Instance ") + Horizon::horizon_to_string(local.uuid) + std::string(" saw this key: ") + Horizon::horizon_to_string(k));
    { auto& _reg = Horizon::System::Distributed::Registry::get(); std::lock_guard<std::mutex> _lock(_reg.mtx); for (auto& [_k, _bu] : _reg.instances) { if (_bu && _bu->unitName == "DiscoveryHandler") { auto _bu_copy = _bu; std::thread([=]() mutable { _bu_copy->dispatchNotify("remoteKey", Horizon::horizon_to_string(k)); }).detach(); } } };
    return {};
    }
    Horizon::System::Signal remoteKey(char k, std::string remoteUuid) {
    Horizon::System::IO::Console::Log(std::string("Node ") + Horizon::horizon_to_string(remoteUuid) + std::string(" reported key: ") + Horizon::horizon_to_string(k));
    return {};
    }
    DiscoveryHandler() : BaseUnit("DiscoveryHandler") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    DiscoveryHandler* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
        }); return this; }
};

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
DiscoveryHandler* handler;
    Main() : BaseUnit("Main") {
        this->handler = static_cast<DiscoveryHandler*>((new DiscoveryHandler())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
while (!_is_killed) {
    Horizon::System::IO::Console::Log("Press any key to broadcast (or 'q' to quit)...");
    char key = (Horizon::System::IO::ReadKey()).get();
    if ((key == 'q')) {
        break;
    }
    this->handler->onKey(key);
    auto apps = Horizon::System::Distributed::getNetworkApps();
    Horizon::System::IO::Console::Log(std::string("Network Status: ") + Horizon::horizon_to_string(apps.size()) + std::string(" other apps discovered."));
    for (auto& app : apps) {
        Horizon::System::IO::Console::Log(std::string("  - App: ") + Horizon::horizon_to_string(app.id) + std::string(", UUID: ") + Horizon::horizon_to_string(app.uuid) + std::string(", IPs: ") + Horizon::horizon_to_string(app.ports));
    }
}
Horizon::System::IO::Console::Log("Discovery test finished.");
if (this->handler) { this->handler->wait(); this->handler->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
