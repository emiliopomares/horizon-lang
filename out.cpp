#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class VisionSystem : public Horizon::System::Distributed::BaseUnit {
public:
    static VisionSystem* instance() { static VisionSystem* inst = []() { auto u = new VisionSystem(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~VisionSystem() {} 
Horizon::HorizonList<std::string> cams;
Horizon::System::Devices::Camera* cam;
Horizon::UI::AppWindow* win;
Horizon::System::ML::Model* ml;
Horizon::System::ML::YoloDecoder* decoder;
Horizon::Image::Resize* proc;
    VisionSystem() : BaseUnit("VisionSystem") {
        this->cams = {};
        this->cam = nullptr;
        this->win = nullptr;
        this->ml = nullptr;
        this->decoder = nullptr;
        this->proc = nullptr;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    VisionSystem* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
_state_init: { if (_is_killed) return; 
    Horizon::System::IO::Console::Log("Initializing Vision System...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
    this->cams = Horizon::System::Devices::FindDevices();
    std::string path = "/dev/video0";
    if ((this->cams.size() > 0)) {
        path = this->cams[0];
    };
    this->cam = Horizon::System::Devices::GetCamera(path);
    this->win = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Horizon AI Vision"))->_start_behavior());
    this->ml = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolo.onnx"))->_start_behavior());
    this->decoder = static_cast<Horizon::System::ML::YoloDecoder*>((new Horizon::System::ML::YoloDecoder())->_start_behavior());
    this->proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(416, 416))->_start_behavior());
    this->cam->stream.connect(this->win->input);
    this->cam->stream.connect(this->proc->input);
    this->ml->mapInput("image", this->proc->output);
    this->ml->mapOutput("grid", this->decoder->input);
    this->decoder->outputs.onUpdate(([=, this](Horizon::HorizonList<Horizon::System::ML::VisionDetection> results) -> Horizon::System::Signal {
        for (auto& det : results) {
            Horizon::System::IO::Console::Log(std::string("Detected: ") + Horizon::horizon_to_string(det.label) + std::string(" (") + Horizon::horizon_to_string(det.confidence) + std::string(") at [") + Horizon::horizon_to_string(det.x) + std::string(", ") + Horizon::horizon_to_string(det.y) + std::string(", ") + Horizon::horizon_to_string(det.width) + std::string(", ") + Horizon::horizon_to_string(det.height) + std::string("]"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Purple);
        }
        return {};
    }));
    Horizon::System::IO::Console::Log("Vision System Active. Press any key to exit.", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
    goto _state_running;
}
_state_running: { if (_is_killed) return; 

}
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
VisionSystem* system;
    Main() : BaseUnit("Main") {
        this->system = static_cast<VisionSystem*>((new VisionSystem())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
        Horizon::System::Distributed::current_unit = this;
(Horizon::System::Async::delay(30.0f)).get();
if (this->system) { this->system->wait(); this->system->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
