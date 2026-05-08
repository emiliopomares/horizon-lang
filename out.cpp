#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
Horizon::System::Vision::ImageProcessor* proc;
    Main() : BaseUnit("Main") {
        this->proc = static_cast<Horizon::System::Vision::ImageProcessor*>((new Horizon::System::Vision::ImageProcessor(320, 240))->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
auto devs = Horizon::System::Devices::FindDevices();
for (auto& d : devs) {
    Horizon::System::IO::Console::Log(std::string("Found device: ") + Horizon::horizon_to_string(d));
}
if ((devs.size() > 0)) {
    auto cam = Horizon::System::Devices::GetCamera(devs[0]);
    auto win = static_cast<Horizon::System::UI::AppWindow*>((new Horizon::System::UI::AppWindow("Webcam Stream"))->_start_behavior());
    cam->stream.connect(this->proc->input);
    this->proc->output.connect(win->input);
    Horizon::System::IO::Console::Log("Piping webcam stream to window...");
} else {
    Horizon::System::IO::Console::Log("No webcams found!");
}
        }); return this; }
};


int main() {
    Main* m = static_cast<Main*>((new Main())->_start_behavior());
    (Horizon::System::Async::delay(10.0f)).get();
    if (m) { m->wait(); m->kill(); delete m; }
    return 0;
}
