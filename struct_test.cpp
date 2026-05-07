#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Point {
    int32_t x;
    int32_t y;
    Point() {}
    Point(int32_t _x, int32_t _y) : x(_x), y(_y) {}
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
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Main* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Point p = Point(10, 20);
            Horizon::System::IO::Console::Log(std::string("Point: ") + Horizon::horizon_to_string(p.x) + std::string(", ") + Horizon::horizon_to_string(p.y));
            p.x = 100;
            Horizon::System::IO::Console::Log(std::string("Point updated: ") + Horizon::horizon_to_string(p.x) + std::string(", ") + Horizon::horizon_to_string(p.y));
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
