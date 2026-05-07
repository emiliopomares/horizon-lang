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
    std::vector<Horizon::System::Dataflow::Inlet<T>> inlets{};
    Horizon::System::Dataflow::Outlet<T> output;
    int32_t current = 0;
    SwitchIn(int32_t n = {}) : BaseUnit("SwitchIn") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
                for (int32_t i = 0; (i < n); i = (i + 1)) {
            Horizon::horizon_list_append(this->inlets, Horizon::System::Dataflow::Inlet<T>());
            this->inlets[i].onUpdate(([=, this](T v) -> Horizon::System::Signal {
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
    std::vector<Horizon::System::Dataflow::Outlet<T>> outlets{};
    FanOut(int32_t n = {}) : BaseUnit("FanOut") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
                for (int32_t i = 0; (i < n); i = (i + 1)) {
            Horizon::horizon_list_append(this->outlets, Horizon::System::Dataflow::Outlet<T>());
        };
        this->input.onUpdate(([=, this](T v) -> Horizon::System::Signal {
                        for (int32_t i = 0; (i < this->outlets.size()); i = (i + 1)) {
                this->outlets[i] = v;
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

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Main* instance() {
        static Main* inst = []() {
            auto u = new Main();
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
    ~Main() { kill(); }
    SwitchIn<std::string>* sw = ((new SwitchIn<std::string>(3))->_start_behavior());
    Horizon::System::Dataflow::Outlet<std::string> out1{""};
    Horizon::System::Dataflow::Outlet<std::string> out2{""};
    Horizon::System::Dataflow::Outlet<std::string> out3{""};
    Horizon::System::Dataflow::Inlet<std::string> observe;
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Main* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->sw->output.connect(&this->observe);
            Horizon::System::IO::Console::Log("Setting channel 0");
            this->sw->setChannel(0);
            this->sw->inlets[0] = "A";
            this->sw->inlets[1] = "B";
            Horizon::System::IO::Console::Log("Setting channel 1");
            this->sw->setChannel(1);
            this->sw->inlets[1] = "C";
            this->sw->inlets[0] = "D";
        });
        _threads.emplace_back([this]() {
            this->observe.onUpdate(([=, this](std::string v) -> Horizon::System::Signal {
                Horizon::System::IO::Console::Log(std::string("Main observed: ") + Horizon::horizon_to_string(v));
                return {};
            }));
        });
        return this;
    }
};

int main() {
    Main* m = ((new Main())->_start_behavior());
    m->wait();
    m->kill();
    delete m;
    return 0;
}
