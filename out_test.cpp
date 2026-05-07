#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Mover {
public:
    virtual bool moveAround(int32_t distance) = 0;
    virtual Horizon::System::Signal speak(std::string msg) = 0;
    virtual ~Mover() = default;
};

class Animal : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    bool _is_singleton = false;
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    static Animal* instance() {
        static Animal* inst = []() {
            auto u = new Animal();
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
    ~Animal() { kill(); }
    std::string name = "Unknown";
    Animal(std::string n = {}) : BaseUnit("Animal") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->name = n;
    }
    // Public & Remote Methods
    std::function<Horizon::System::Signal()> describe = [=, this]() {
        Horizon::System::IO::Console::Log(std::string("I am an Animal called ") + Horizon::horizon_to_string(this->name));
        return Horizon::System::Signal{};
    };
    std::function<Horizon::System::Signal(std::string)> speak = [=, this](std::string msg) {
        Horizon::System::IO::Console::Log(std::string("[") + Horizon::horizon_to_string(this->name) + std::string("] says: ") + Horizon::horizon_to_string(msg));
        return Horizon::System::Signal{};
    };
public:
    Animal* _start_behavior() {
        if (_is_singleton) return this;
        return this;
    }
};

class Mouse : public Animal, public Mover {
public:
    static Mouse* instance() {
        static Mouse* inst = []() {
            auto u = new Mouse();
            u->_is_singleton = true;
            return u;
        }();
        return inst;
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    int32_t speed = 5;
    Mouse(std::string n = {}) : Animal("Mouse") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        this->name = n;
    }
    // Public & Remote Methods
    Horizon::System::Signal describe() override {
        Horizon::System::IO::Console::Log(std::string("I am a Mouse called ") + Horizon::horizon_to_string(this->name) + std::string(", speed=") + Horizon::horizon_to_string(this->speed));
        return Horizon::System::Signal{};
    }
    Horizon::System::Signal speak(std::string msg) override {
        Horizon::System::IO::Console::Log(std::string("[Mouse:") + Horizon::horizon_to_string(this->name) + std::string("] squeaks: ") + Horizon::horizon_to_string(msg));
        return Horizon::System::Signal{};
    }
    bool moveAround(int32_t distance) override {
        Horizon::System::IO::Console::Log(std::string("[Mouse:") + Horizon::horizon_to_string(this->name) + std::string("] scurries ") + Horizon::horizon_to_string(distance) + std::string(" meters"));
        return true;
    }
public:
    Mouse* _start_behavior() {
        if (_is_singleton) return this;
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
    Main() : BaseUnit("Main") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
public:
    Main* _start_behavior() {
        if (_is_singleton) return this;
        _threads.emplace_back([this]() {
            Horizon::System::IO::Console::Log("=== Inheritance Test ===");
            Animal* a = ((new Animal("GenericAnimal"))->_start_behavior());
            a->describe();
            a->speak("Hello!");
            Horizon::System::IO::Console::Log("--- Mouse inherits Animal, implements Mover ---");
            Mouse* m = ((new Mouse("Jerry"))->_start_behavior());
            m->describe();
            m->speak("Squeak!");
            m->moveAround(10);
            Horizon::System::IO::Console::Log("=== Done ===");
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.inheritance");
    Main* main = ((new Main())->_start_behavior());
    main->wait();
    main->kill();
    delete main;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
