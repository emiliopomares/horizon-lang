#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Source : public Horizon::System::Distributed::BaseUnit {
public:
    static Source* instance() { static Source* inst = []() { auto u = new Source(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Source() {} 
Horizon::System::Dataflow::Outlet<int32_t> a;
    Source() : BaseUnit("Source") {
        this->a = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Source* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
(Horizon::System::Async::delay(1)).get();
this->a = 32;
(Horizon::System::Async::delay(1)).get();
this->a = 64;
        }); return this; }
};

class SourcePrime : public Horizon::System::Distributed::BaseUnit {
public:
    static SourcePrime* instance() { static SourcePrime* inst = []() { auto u = new SourcePrime(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~SourcePrime() {} 
Horizon::System::Dataflow::Outlet<int32_t> a;
    SourcePrime() : BaseUnit("SourcePrime") {
        this->a = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    SourcePrime* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
(Horizon::System::Async::delay(1)).get();
this->a = 32;
(Horizon::System::Async::delay(1)).get();
this->a = 64;
        }); return this; }
};

class Doubler : public Horizon::System::Distributed::BaseUnit {
public:
    static Doubler* instance() { static Doubler* inst = []() { auto u = new Doubler(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Doubler() {} 
Horizon::System::Dataflow::Inlet<int32_t> in_a;
Horizon::System::Dataflow::Outlet<int32_t> out_a;
    Doubler() : BaseUnit("Doubler") {
        this->out_a = 0;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Doubler* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->in_a.onUpdate(([=, this](int32_t newval) -> Horizon::System::Signal {
    this->out_a = (newval * 2);
    return {};
}));
        }); return this; }
};

class Consumer : public Horizon::System::Distributed::BaseUnit {
public:
    static Consumer* instance() { static Consumer* inst = []() { auto u = new Consumer(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Consumer() {} 
Horizon::System::Dataflow::Inlet<int32_t> a;
    Consumer() : BaseUnit("Consumer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Consumer* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->a.onUpdate(([=, this](int32_t value) -> Horizon::System::Signal {
    Horizon::System::IO::Console::Log(std::string(" I got this value: ") + Horizon::horizon_to_string(value));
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
SourcePrime* source;
Doubler* doubler;
Consumer* consumer;
    Main() : BaseUnit("Main") {
        this->source = static_cast<SourcePrime*>((new SourcePrime())->_start_behavior());
        this->doubler = static_cast<Doubler*>((new Doubler())->_start_behavior());
        this->consumer = static_cast<Consumer*>((new Consumer())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
this->source->a.connect(this->doubler->in_a);
this->doubler->out_a.connect(this->consumer->a);
(Horizon::System::Async::delay(5)).get();
Horizon::System::IO::Console::Log("Test finished");
if (this->source) { this->source->wait(); this->source->kill(); }
if (this->doubler) { this->doubler->wait(); this->doubler->kill(); }
if (this->consumer) { this->consumer->wait(); this->consumer->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
