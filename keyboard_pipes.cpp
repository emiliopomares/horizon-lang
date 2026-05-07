#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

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

class Echoer : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Echoer* instance() {
        static Echoer* inst = []() {
            auto u = new Echoer();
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
    ~Echoer() { kill(); }
    std::string name;
    Horizon::System::Dataflow::Inlet<Horizon::System::Signal> input;
    Echoer(std::string name = {}) : BaseUnit("Echoer") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->name = name;
    }
public:
    Echoer* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            this->input.onUpdate(([=, this](Horizon::System::Signal v) -> Horizon::System::Signal {
                Horizon::System::IO::Console::Log((this->name + " received a key press"));
                return {};
            }));
        });
        return this;
    }
};

int main() {
    Echoer* e1 = ((new Echoer("e1"))->_start_behavior());
    Echoer* e2 = ((new Echoer("e2"))->_start_behavior());
    Echoer* e3 = ((new Echoer("e3"))->_start_behavior());
    SwitchOut<Horizon::System::Signal>* sw = ((new SwitchOut<Horizon::System::Signal>(3))->_start_behavior());
    sw->outputs[0].connect(&e1->input);
    sw->outputs[1].connect(&e2->input);
    sw->outputs[2].connect(&e3->input);
    Horizon::System::IO::Console::Log("Press keys on the keyboard to test the echoers - c to switch channel");
    int32_t c = 0;
    sw->setChannel(c);
    while (true) {
        char k = (Horizon::System::IO::ReadKey()).get();
        if ((k == 'q')) {
            break;
        };
        if ((k == 'c')) {
            c = (c + 1);
            if ((c == 3)) {
                c = 0;
            };
            sw->setChannel(c);
        } else {
            sw->input = Horizon::System::Signal{};
        };
    };
    e1->wait();
    e3->kill();
    e2->kill();
    e1->kill();
    delete e3;
    delete e2;
    delete e1;
    return 0;
}
