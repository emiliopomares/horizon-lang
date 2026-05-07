#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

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

class Controller : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Controller* instance() {
        static Controller* inst = []() {
            auto u = new Controller();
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
    ~Controller() { kill(); }
    SwitchIn<std::string>* sw;
    Logger* l;
    Controller() : BaseUnit("Controller") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Controller* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->sw = ((new SwitchIn<std::string>(2))->_start_behavior());
            this->l = ((new Logger())->_start_behavior());
            this->sw->output.connect(&this->l->msg);
            Horizon::System::IO::Console::Log("Setting channel 0");
            this->sw->setChannel(0);
            this->sw->inputs[0] = "A";
            this->sw->inputs[1] = "B";
            (Horizon::System::Async::delay(1.0f, &this->_interrupt_ctx)).get();
            Horizon::System::IO::Console::Log("Setting channel 1");
            this->sw->setChannel(1);
            this->sw->inputs[1] = "C";
            this->sw->inputs[0] = "D";
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.dynamic_piping");
    Controller* c = ((new Controller())->_start_behavior());
    c->wait();
    c->kill();
    delete c;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
