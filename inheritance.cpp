#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Mover {
public:
    virtual ~Mover() {}
    virtual bool moveAround(int32_t distance) = 0;
    virtual Horizon::System::Signal speak(std::string msg) = 0;
};

class Animal : public Horizon::System::Distributed::BaseUnit {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Animal() {} 
std::string name;
    Horizon::System::Signal describe() {
    Horizon::System::IO::Console::Log(std::string("I am an Animal called ") + Horizon::horizon_to_string(this->name));
    return {};
    }
    Horizon::System::Signal speak(std::string msg) {
    Horizon::System::IO::Console::Log(std::string("[") + Horizon::horizon_to_string(this->name) + std::string("] says: ") + Horizon::horizon_to_string(msg));
    return {};
    }
    Animal(std::string _n) : BaseUnit("Animal") {
        this->name = "Unknown";
    this->name = _n;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Animal() : BaseUnit("Animal") {
        this->name = "Unknown";
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Animal* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        }); return this; }
};

class Mouse : public Animal, public Mover {
public:
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Mouse() {} 
int32_t speed;
    Horizon::System::Signal describe() {
    Horizon::System::IO::Console::Log(std::string("I am a Mouse called ") + Horizon::horizon_to_string(this->name) + std::string(", speed=") + Horizon::horizon_to_string(this->speed));
    return {};
    }
    Horizon::System::Signal speak(std::string msg) {
    Horizon::System::IO::Console::Log(std::string("[Mouse:") + Horizon::horizon_to_string(this->name) + std::string("] squeaks: ") + Horizon::horizon_to_string(msg));
    return {};
    }
    bool moveAround(int32_t distance) {
    Horizon::System::IO::Console::Log(std::string("[Mouse:") + Horizon::horizon_to_string(this->name) + std::string("] scurries ") + Horizon::horizon_to_string(distance) + std::string(" meters"));
    return true;
    }
    Mouse(std::string _n) : Animal(_n) {
        this->speed = 5;
    this->name = _n;
    Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Mouse() : Animal("Unknown") {
        this->speed = 5;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Mouse* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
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
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
Horizon::System::IO::Console::Log("=== Inheritance Test ===");
Animal* a = static_cast<Animal*>((new Animal("GenericAnimal"))->_start_behavior());
a->describe();
a->speak("Hello!");
Horizon::System::IO::Console::Log("--- Mouse inherits Animal, implements Mover ---");
Mouse* m = static_cast<Mouse*>((new Mouse("Jerry"))->_start_behavior());
m->describe();
m->speak("Squeak!");
m->moveAround(10);
Horizon::System::IO::Console::Log("=== Done ===");
        }); return this; }
};


int main() {
    Main* main = static_cast<Main*>((new Main())->_start_behavior());
    if (main) { main->wait(); main->kill(); delete main; }
    return 0;
}
