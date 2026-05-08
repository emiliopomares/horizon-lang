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
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
Point p = Point(10, 20);
Horizon::System::IO::Console::Log(std::string("Point: ") + Horizon::horizon_to_string(p.x) + std::string(", ") + Horizon::horizon_to_string(p.y));
p.x = 100;
Horizon::System::IO::Console::Log(std::string("Point updated: ") + Horizon::horizon_to_string(p.x) + std::string(", ") + Horizon::horizon_to_string(p.y));
        }); return this; }
};


int main() {
    Main* m = static_cast<Main*>((new Main())->_start_behavior());
    if (m) { m->wait(); m->kill(); delete m; }
    return 0;
}
