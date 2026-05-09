#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct VisionSystem : public Horizon::System::Distributed::BaseUnit {
    using _Type_cams = Horizon::HorizonList<std::string>;
    _Type_cams cams;
    using _Type_cam = Horizon::System::Devices::Camera*;
    _Type_cam cam;
    using _Type_win = Horizon::UI::AppWindow*;
    _Type_win win;
    using _Type_root = Horizon::UI::StackLayout*;
    _Type_root root;
    using _Type_video = Horizon::UI::Video*;
    _Type_video video;
    using _Type_bboxes = Horizon::HorizonList<Horizon::UI::BoundingBox*>;
    _Type_bboxes bboxes;
    using _Type_ml = Horizon::System::ML::Model*;
    _Type_ml ml;
    using _Type_decoder = Horizon::System::ML::YoloDecoder*;
    _Type_decoder decoder;
    using _Type_proc = Horizon::Image::Resize*;
    _Type_proc proc;
    static VisionSystem* instance() { static VisionSystem* inst = []() { auto u = new VisionSystem(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~VisionSystem() {} 
    VisionSystem() : BaseUnit("VisionSystem") {
        this->cams = {};
        this->cam = nullptr;
        this->win = nullptr;
        this->root = nullptr;
        this->video = nullptr;
        this->bboxes = {};
        this->ml = nullptr;
        this->decoder = nullptr;
        this->proc = nullptr;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    VisionSystem* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<VisionSystem*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _state_init: { if (_self_ptr->_is_killed) return; 
        Horizon::System::IO::Console::Log("Initializing Multi-Object Vision System...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        _self_ptr->cams = Horizon::System::Devices::FindDevices();
        std::string path = "/dev/video0";
        if ((_self_ptr->cams.size() > 0)) {
            path = _self_ptr->cams[0];
        };
        _self_ptr->cam = Horizon::System::Devices::GetCamera(path);
        _self_ptr->win = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Horizon AI Multi-Vision"))->_start_behavior());
        _self_ptr->root = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        Horizon::UI::FillLayout* videoLayer = static_cast<Horizon::UI::FillLayout*>((new Horizon::UI::FillLayout())->_start_behavior());
        _self_ptr->video = static_cast<Horizon::UI::Video*>((new Horizon::UI::Video())->_start_behavior());
        videoLayer->set_child(_self_ptr->video);
        Horizon::UI::StackLayout* overlayLayer = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        for (int32_t i = 0; (i < 20); i++) {
            Horizon::UI::BoundingBox* box = static_cast<Horizon::UI::BoundingBox*>((new Horizon::UI::BoundingBox("Target"))->_start_behavior());
            _self_ptr->bboxes.push_back(box);
            overlayLayer->add(box);
        };
        _self_ptr->root->add(videoLayer);
        _self_ptr->root->add(overlayLayer);
        _self_ptr->win->root = _self_ptr->root;
        _self_ptr->ml = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolo.onnx"))->_start_behavior());
        _self_ptr->decoder = static_cast<Horizon::System::ML::YoloDecoder*>((new Horizon::System::ML::YoloDecoder())->_start_behavior());
        _self_ptr->proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(416, 416))->_start_behavior());
        _self_ptr->cam->stream.connect(_self_ptr->video->input);
        _self_ptr->cam->stream.connect(_self_ptr->proc->input);
        _self_ptr->ml->mapInput("image", _self_ptr->proc->output);
        _self_ptr->ml->mapOutput("grid", _self_ptr->decoder->input);
        _self_ptr->decoder->outputs.onUpdate(([=](Horizon::HorizonList<Horizon::System::ML::VisionDetection> results) -> Horizon::System::Signal {
            float threshold = 0.4f;
            int32_t boxIdx = 0;
            for (auto& det : results) {
                if (((det.confidence > threshold) && (boxIdx < 20))) {
                    Horizon::UI::BoundingBox* box = _self_ptr->bboxes[boxIdx];
                    box->update(det.x, det.y, det.width, det.height);
                    box->set_label(Horizon::horizon_to_string(det.label) + std::string(" (") + Horizon::horizon_to_string(det.confidence) + std::string(")"));
                    box->show();
                    boxIdx = (boxIdx + 1);
                };
            };
            for (int32_t i = boxIdx; (i < 20); i++) {
                _self_ptr->bboxes[i]->hide();
            };
            return {};
        }));
        Horizon::System::IO::Console::Log("Multi-Vision System Active. Press any key to exit.", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
        goto _state_running;
    }
    _state_running: { if (_self_ptr->_is_killed) return; 

    }
        }); return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_system = VisionSystem*;
    _Type_system system;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->system = static_cast<VisionSystem*>((new VisionSystem())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<Main*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    (Horizon::System::Async::delay(10.0f)).get();
    if (_self_ptr->system) { _self_ptr->system->wait(); _self_ptr->system->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
