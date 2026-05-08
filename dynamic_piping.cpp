#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

template<typename T> class SwitchIn : public Horizon::System::Distributed::BaseUnit {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SwitchIn() {} 
Horizon::HorizonList<Horizon::System::Dataflow::Inlet<T>> inputs;
Horizon::System::Dataflow::Outlet<T> output;
int32_t current;
    Horizon::System::Signal setChannel(int32_t index) {
    this->current = index;
    return {};
    }
    SwitchIn(int32_t _n) : BaseUnit("SwitchIn") {
        this->inputs = {};
        this->current = 0;
    for (int32_t i = 0; (i < _n); i = (i + 1)) {
        this->inputs.append(Horizon::System::Dataflow::Inlet<T>());
        this->inputs[i].onUpdate(([=, this](T v) -> Horizon::System::Signal {
            if ((this->current == i)) {
                this->output = v;
            };
            return {};
        }));
    }
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SwitchIn() : BaseUnit("SwitchIn") {
        this->inputs = {};
        this->current = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SwitchIn* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
        }); return this; }
};

class Logger : public Horizon::System::Distributed::BaseUnit {
public:
    static Logger* instance() { static Logger* inst = []() { auto u = new Logger(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Logger() {} 
Horizon::System::Dataflow::Inlet<std::string> msg;
    Logger() : BaseUnit("Logger") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Logger* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->msg.onUpdate(([=, this](std::string v) -> Horizon::System::Signal {
    Horizon::System::IO::Console::Log(std::string("[LOG] ") + Horizon::horizon_to_string(v));
    return {};
}));
        }); return this; }
};

class Controller : public Horizon::System::Distributed::BaseUnit {
public:
    static Controller* instance() { static Controller* inst = []() { auto u = new Controller(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Controller() {} 
SwitchIn<std::string>* sw;
Logger* l;
    Controller() : BaseUnit("Controller") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Controller* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->sw = static_cast<SwitchIn<std::string>*>((new SwitchIn<std::string>(2))->_start_behavior());
this->l = static_cast<Logger*>((new Logger())->_start_behavior());
this->sw->output.connect(this->l->msg);
Horizon::System::IO::Console::Log("Setting channel 0");
this->sw->setChannel(0);
this->sw->inputs[0] = "A";
this->sw->inputs[1] = "B";
(Horizon::System::Async::delay(1.0f)).get();
Horizon::System::IO::Console::Log("Setting channel 1");
this->sw->setChannel(1);
this->sw->inputs[1] = "C";
this->sw->inputs[0] = "D";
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
Controller* c;
    Main() : BaseUnit("Main") {
        this->c = static_cast<Controller*>((new Controller())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
if (this->c) { this->c->wait(); this->c->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
