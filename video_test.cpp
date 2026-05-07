#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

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
            auto devs = Horizon::System::Devices::FindDevices();
            for (auto& d : devs) {
                Horizon::System::IO::Console::Log(std::string("Found device: ") + Horizon::horizon_to_string(d));
            };
            if ((devs.size() > 0)) {
                auto cam = Horizon::System::Devices::GetCamera(devs[0]);
                auto win = (new Horizon::System::UI::Window("Webcam Stream"));
                cam->stream.connect(&win->input);
                Horizon::System::IO::Console::Log("Piping webcam stream to window...");
            } else {
                Horizon::System::IO::Console::Log("No webcams found!");
            };
        });
        return this;
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.video_test");
    Main* m = ((new Main())->_start_behavior());
    (Horizon::System::Async::delay(10.0f, nullptr)).get();
    m->wait();
    m->kill();
    delete m;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
