#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class SignalLogger : public Horizon::System::Distributed::BaseUnit {
public:
    static SignalLogger* instance() { static SignalLogger* inst = []() { auto u = new SignalLogger(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SignalLogger() {} 
Horizon::System::Dataflow::Inlet<Horizon::System::Signal> sig;
bool received;
    SignalLogger() : BaseUnit("SignalLogger") {
        this->received = false;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SignalLogger* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->sig.onUpdate(([=, this](Horizon::System::Signal v) -> Horizon::System::Signal {
    this->received = true;
    Horizon::System::IO::Console::Log("Signal received in test script!");
    return {};
}));
int32_t count = 0;
while (!_is_killed && ((!this->received && (count < 10)))) {
    Horizon::System::Async::delay(0.1f);
    count = (count + 1);
}
        }); return this; }
};

class SignalSource : public Horizon::System::Distributed::BaseUnit {
public:
    static SignalSource* instance() { static SignalSource* inst = []() { auto u = new SignalSource(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SignalSource() {} 
Horizon::System::Dataflow::Outlet<Horizon::System::Signal> out;
    SignalSource() : BaseUnit("SignalSource") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SignalSource* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Horizon::System::Async::delay(0.5f);
Horizon::System::IO::Console::Log("Sending signal from source...");
this->out = Horizon::System::Signal{};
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
SignalLogger* sl;
SignalSource* ss;
    Main() : BaseUnit("Main") {
        this->sl = static_cast<SignalLogger*>((new SignalLogger())->_start_behavior());
        this->ss = static_cast<SignalSource*>((new SignalSource())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->ss->out.connect(this->sl->sig);
if (this->sl) { this->sl->wait(); this->sl->kill(); }
if (this->ss) { this->ss->wait(); this->ss->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
