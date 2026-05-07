#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Main : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }
    void dispatchNotify(const std::string& method, const std::string& payload) override {}
    ~Main() { kill(); }
std::vector<std::string> cams;
std::string cam_path;
Horizon::System::Devices::Camera* cam;
Horizon::System::UI::AppWindow* win;
Horizon::System::ML::Model* ml;
Horizon::System::Vision::ImageProcessor* proc;
    Main() : BaseUnit("Main") { Horizon::System::Distributed::Registry::get().registerInstance(this); }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {
this->cams = Horizon::System::Devices::FindDevices();
this->cam_path = "/dev/video0";
if ((cams.size() > 0)) {
    cam_path = cams[0];
}
this->cam = Horizon::System::Devices::GetCamera(cam_path);
this->win = static_cast<Horizon::System::UI::AppWindow*>((new Horizon::System::UI::AppWindow("Horizon AI Vision"))->_start_behavior());
this->ml = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolo.onnx"))->_start_behavior());
this->proc = static_cast<Horizon::System::Vision::ImageProcessor*>((new Horizon::System::Vision::ImageProcessor(416, 416))->_start_behavior());
cam->stream.connect(win->input);
cam->stream.connect(proc->input);
proc->output.connect(ml->input);
ml->detections.onUpdate(([=, this](std::vector<Horizon::System::ML::VisionDetection> results) -> Horizon::System::Signal {
    for (auto& det : results) {
        Horizon::System::IO::Console::Log(std::string("Detected: ") + det.label + std::string(" (") + std::to_string(det.confidence) + std::string(") at [") + std::to_string(det.x) + std::string(", ") + std::to_string(det.y) + std::string(", ") + std::to_string(det.width) + std::string(", ") + std::to_string(det.height) + std::string("]"), Horizon::System::IO::Console::Colors::Purple);
    }
    return {};
}));
Horizon::System::IO::Console::Log("Vision System Active (Native ONNX). Press any key to exit.", Horizon::System::IO::Console::Colors::Orange);
(Horizon::System::IO::ReadKey()).get();
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
