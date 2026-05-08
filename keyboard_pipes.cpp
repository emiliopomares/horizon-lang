#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

template<typename T> class SwitchOut : public Horizon::System::Distributed::BaseUnit {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SwitchOut() {} 
Horizon::System::Dataflow::Inlet<T> input;
Horizon::HorizonList<Horizon::System::Dataflow::Outlet<T>> outputs;
int32_t current;
    Horizon::System::Signal setChannel(int32_t index) {
    this->current = index;
    return {};
    }
    SwitchOut(int32_t _n) : BaseUnit("SwitchOut") {
        this->outputs = {};
        this->current = 0;
    for (int32_t i = 0; (i < _n); i = (i + 1)) {
        this->outputs.append(Horizon::System::Dataflow::Outlet<T>());
    }
    this->input.onUpdate(([=, this](T v) -> Horizon::System::Signal {
        this->outputs[this->current] = v;
        return {};
    }));
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SwitchOut() : BaseUnit("SwitchOut") {
        this->outputs = {};
        this->current = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SwitchOut* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
        }); return this; }
};

class Echoer : public Horizon::System::Distributed::BaseUnit {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Echoer() {} 
std::string name;
Horizon::System::Dataflow::Inlet<Horizon::System::Signal> input;
    Echoer(std::string _name) : BaseUnit("Echoer") {
    this->name = _name;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Echoer() : BaseUnit("Echoer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Echoer* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->input.onUpdate(([=, this](Horizon::System::Signal v) -> Horizon::System::Signal {
    Horizon::System::IO::Console::Log((this->name + " received a key press"));
    return {};
}));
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
Echoer* e1;
Echoer* e2;
Echoer* e3;
SwitchOut<Horizon::System::Signal>* sw;
int32_t c;
    Main() : BaseUnit("Main") {
        this->e1 = static_cast<Echoer*>((new Echoer("e1"))->_start_behavior());
        this->e2 = static_cast<Echoer*>((new Echoer("e2"))->_start_behavior());
        this->e3 = static_cast<Echoer*>((new Echoer("e3"))->_start_behavior());
        this->sw = static_cast<SwitchOut<Horizon::System::Signal>*>((new SwitchOut<Horizon::System::Signal>(3))->_start_behavior());
        this->c = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->sw->outputs[0].connect(this->e1->input);
this->sw->outputs[1].connect(this->e2->input);
this->sw->outputs[2].connect(this->e3->input);
Horizon::System::IO::Console::Log("Press keys on the keyboard to test the echoers - c to switch channel");
this->sw->setChannel(this->c);
while (!_is_killed) {
    char k = (Horizon::System::IO::ReadKey()).get();
    if ((k == 'q')) {
        break;
    }
    if ((k == 'c')) {
        this->c = (this->c + 1);
        if ((this->c == 3)) {
            this->c = 0;
        };
        this->sw->setChannel(this->c);
    } else {
        this->sw->input = Horizon::System::Signal{};
    };
};
if (this->e1) { this->e1->wait(); this->e1->kill(); }
if (this->e2) { this->e2->wait(); this->e2->kill(); }
if (this->e3) { this->e3->wait(); this->e3->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
