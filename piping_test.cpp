#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

template <typename T>
class Conduit : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Conduit* instance() {
        static Conduit* inst = []() {
            auto u = new Conduit();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~Conduit() { kill(); }
    Horizon::System::Dataflow::Inlet<T> input;
    Horizon::System::Dataflow::Outlet<T> output;
    Conduit() : BaseUnit("Conduit") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Conduit* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->input.onUpdate(([=, this](T val) -> Horizon::System::Signal {
                this->output = val;
                return {};
            }));
        });
        return this;
    }
};

template <typename T>
class FanOut : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static FanOut* instance() {
        static FanOut* inst = []() {
            auto u = new FanOut();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~FanOut() { kill(); }
    Horizon::System::Dataflow::Inlet<T> input;
    std::vector<Horizon::System::Dataflow::Outlet<T>> outputs{};
    FanOut(int32_t n = {}) : BaseUnit("FanOut") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
                for (int32_t i = 0; (i < n); i = (i + 1)) {
            Horizon::horizon_list_append(this->outputs, Horizon::System::Dataflow::Outlet<T>());
        };
        this->input.onUpdate(([=, this](T v) -> Horizon::System::Signal {
                        for (int32_t i = 0; (i < this->outputs.size()); i = (i + 1)) {
                this->outputs[i] = v;
            };
            return {};
        }));
    }
public:
    FanOut* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

template <typename T>
class SwitchIn : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SwitchIn* instance() {
        static SwitchIn* inst = []() {
            auto u = new SwitchIn();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~SwitchIn() { kill(); }
    std::vector<Horizon::System::Dataflow::Inlet<T>> inputs{};
    Horizon::System::Dataflow::Outlet<T> output;
    int32_t current = 0;
    SwitchIn(int32_t n = {}) : BaseUnit("SwitchIn") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
                for (int32_t i = 0; (i < n); i = (i + 1)) {
            Horizon::horizon_list_append(this->inputs, Horizon::System::Dataflow::Inlet<T>());
            this->inputs[i].onUpdate(([=, this](T v) -> Horizon::System::Signal {
                if ((this->current == i)) {
                    this->output = v;
                };
                return {};
            }));
        };
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal(int32_t)> setChannel = [=, this](int32_t index) {
        this->current = index;
        return Horizon::System::Signal{};
    };
public:
    SwitchIn* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

template <typename T>
class SwitchOut : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SwitchOut* instance() {
        static SwitchOut* inst = []() {
            auto u = new SwitchOut();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~SwitchOut() { kill(); }
    Horizon::System::Dataflow::Inlet<T> input;
    std::vector<Horizon::System::Dataflow::Outlet<T>> outputs{};
    int32_t current = 0;
    SwitchOut(int32_t n = {}) : BaseUnit("SwitchOut") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
                for (int32_t i = 0; (i < n); i = (i + 1)) {
            Horizon::horizon_list_append(this->outputs, Horizon::System::Dataflow::Outlet<T>());
        };
        this->input.onUpdate(([=, this](T v) -> Horizon::System::Signal {
            this->outputs[this->current] = v;
            return {};
        }));
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal(int32_t)> setChannel = [=, this](int32_t index) {
        this->current = index;
        return Horizon::System::Signal{};
    };
public:
    SwitchOut* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

class Logger : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Logger* instance() {
        static Logger* inst = []() {
            auto u = new Logger();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~Logger() { kill(); }
    Horizon::System::Dataflow::Inlet<std::string> msg;
    Logger() : BaseUnit("Logger") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Logger* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->msg.onUpdate(([=, this](std::string v) -> Horizon::System::Signal {
                Horizon::System::IO::Console::Log(std::string("[LOG] ") + Horizon::horizon_to_string(v));
                return {};
            }));
        });
        return this;
    }
};

class SignalLogger : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static SignalLogger* instance() {
        static SignalLogger* inst = []() {
            auto u = new SignalLogger();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~SignalLogger() { kill(); }
    Horizon::System::Dataflow::Inlet<Horizon::System::Signal> sig;
    SignalLogger() : BaseUnit("SignalLogger") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    SignalLogger* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->sig.onUpdate(([=, this](Horizon::System::Signal v) -> Horizon::System::Signal {
                Horizon::System::IO::Console::Log("Received signal!");
                return {};
            }));
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.piping_test");
    Horizon::System::IO::Console::Log("--- Testing Conduit ---");
    Conduit<std::string>* c = ((new Conduit<std::string>())->_start_behavior());
    Logger* l = ((new Logger())->_start_behavior());
    c->output.connect(&l->msg);
    c->input = "hello conduit";
    Horizon::System::IO::Console::Log("--- Testing Void (Signal) ---");
    Conduit<Horizon::System::Signal>* s = ((new Conduit<Horizon::System::Signal>())->_start_behavior());
    SignalLogger* sl = ((new SignalLogger())->_start_behavior());
    s->output.connect(&sl->sig);
    s->input = Horizon::System::Signal{};
    Horizon::System::IO::Console::Log("--- Testing SwitchIn ---");
    SwitchIn<std::string>* sw = ((new SwitchIn<std::string>(3))->_start_behavior());
    sw->output.connect(&l->msg);
    sw->inputs[0] = "data from in0";
    sw->inputs[1] = "data from in1";
    sw->setChannel(1);
    sw->inputs[1] = "data from in1 (now active)";
    sw->inputs[0] = "data from in0 (now inactive)";
    Horizon::System::IO::Console::Log("--- Testing FanOut ---");
    FanOut<std::string>* fo = ((new FanOut<std::string>(2))->_start_behavior());
    fo->outputs[0].connect(&l->msg);
    fo->outputs[1].connect(&l->msg);
    fo->input = "fanned data";
    Horizon::System::IO::Console::Log("--- Testing SwitchOut ---");
    SwitchOut<std::string>* swo = ((new SwitchOut<std::string>(3))->_start_behavior());
    swo->outputs[0].connect(&l->msg);
    swo->outputs[1].connect(&l->msg);
    swo->outputs[2].connect(&l->msg);
    swo->setChannel(0);
    swo->input = "output to channel 0";
    swo->setChannel(2);
    swo->input = "output to channel 2";
    swo->setChannel(1);
    swo->input = "output to channel 1";
    Horizon::System::IO::Console::Log("--- Testing Void Signal Propagation ---");
    Conduit<Horizon::System::Signal>* vs = ((new Conduit<Horizon::System::Signal>())->_start_behavior());
    SignalLogger* vsl = ((new SignalLogger())->_start_behavior());
    vs->output.connect(&vsl->sig);
    vs->input = Horizon::System::Signal{};
    l->wait();
    vsl->kill();
    sl->kill();
    l->kill();
    delete vsl;
    delete sl;
    delete l;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
