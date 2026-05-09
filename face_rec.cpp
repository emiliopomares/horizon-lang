#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct YoloV8FaceDecoder : public Horizon::System::Distributed::BaseUnit {
    using _Type_input = Horizon::System::Dataflow::Inlet<Horizon::HorizonList<float>>;
    _Type_input input;
    using _Type_outputs = Horizon::System::Dataflow::Outlet<Horizon::HorizonList<Horizon::System::ML::VisionDetection>>;
    _Type_outputs outputs;
    static YoloV8FaceDecoder* instance() { static YoloV8FaceDecoder* inst = []() { auto u = new YoloV8FaceDecoder(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~YoloV8FaceDecoder() {} 
    YoloV8FaceDecoder() : BaseUnit("YoloV8FaceDecoder") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    YoloV8FaceDecoder* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<YoloV8FaceDecoder*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->input.onUpdate(([=](Horizon::HorizonList<float> data) -> Horizon::System::Signal {
        if ((data.size() == 0)) {
            return {};
        }
        Horizon::HorizonList<Horizon::System::ML::VisionDetection> results = {};
        int32_t numBoxes = 8400;
        for (int32_t i = 0; (i < 8400); i++) {
            float score = data[((4 * numBoxes) + i)];
            if ((score > 0.45f)) {
                float cx = data[((0 * numBoxes) + i)];
                float cy = data[((1 * numBoxes) + i)];
                float w = data[((2 * numBoxes) + i)];
                float h = data[((3 * numBoxes) + i)];
                Horizon::System::ML::VisionDetection det = Horizon::System::ML::VisionDetection();
                det.label = "face";
                det.confidence = score;
                det.x = (cx - (w / 2.0f));
                det.y = (cy - (h / 2.0f));
                det.width = w;
                det.height = h;
                results.append(det);
            };
        };
        _self_ptr->outputs = results;
        return {};
    }));
        }); return this; }
};

struct FaceSystem : public Horizon::System::Distributed::BaseUnit {
    using _Type_cam = Horizon::System::Devices::Camera*;
    _Type_cam cam;
    using _Type_win = Horizon::UI::AppWindow*;
    _Type_win win;
    using _Type_root = Horizon::UI::StackLayout*;
    _Type_root root;
    using _Type_video = Horizon::UI::Video*;
    _Type_video video;
    using _Type_bbox = Horizon::UI::BoundingBox*;
    _Type_bbox bbox;
    using _Type_ml = Horizon::System::ML::Model*;
    _Type_ml ml;
    using _Type_decoder = YoloV8FaceDecoder*;
    _Type_decoder decoder;
    using _Type_proc = Horizon::Image::Resize*;
    _Type_proc proc;
    static FaceSystem* instance() { static FaceSystem* inst = []() { auto u = new FaceSystem(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~FaceSystem() {} 
    FaceSystem() : BaseUnit("FaceSystem") {
        this->cam = nullptr;
        this->win = nullptr;
        this->root = nullptr;
        this->video = nullptr;
        this->bbox = nullptr;
        this->ml = nullptr;
        this->decoder = nullptr;
        this->proc = nullptr;
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    FaceSystem* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<FaceSystem*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _state_init: { if (_self_ptr->_is_killed) return; 
        Horizon::System::IO::Console::Log("Initializing Face Recognition System...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        Horizon::HorizonList<std::string> cams = Horizon::System::Devices::FindDevices();
        std::string path = "/dev/video0";
        if ((cams.size() > 0)) {
            path = cams[0];
        };
        _self_ptr->cam = Horizon::System::Devices::GetCamera(path);
        _self_ptr->win = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Horizon AI Face Recognition"))->_start_behavior());
        _self_ptr->root = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        Horizon::UI::FillLayout* videoLayer = static_cast<Horizon::UI::FillLayout*>((new Horizon::UI::FillLayout())->_start_behavior());
        _self_ptr->video = static_cast<Horizon::UI::Video*>((new Horizon::UI::Video())->_start_behavior());
        videoLayer->set_child(_self_ptr->video);
        Horizon::UI::FillLayout* overlayLayer = static_cast<Horizon::UI::FillLayout*>((new Horizon::UI::FillLayout())->_start_behavior());
        _self_ptr->bbox = static_cast<Horizon::UI::BoundingBox*>((new Horizon::UI::BoundingBox("Face"))->_start_behavior());
        overlayLayer->set_child(_self_ptr->bbox);
        _self_ptr->root->add(videoLayer);
        _self_ptr->root->add(overlayLayer);
        _self_ptr->win->root = _self_ptr->root;
        _self_ptr->ml = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolov8n-face.onnx"))->_start_behavior());
        _self_ptr->decoder = static_cast<YoloV8FaceDecoder*>((new YoloV8FaceDecoder())->_start_behavior());
        _self_ptr->proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(640, 640))->_start_behavior());
        _self_ptr->cam->stream.connect(_self_ptr->proc->input);
        _self_ptr->proc->output.connect(_self_ptr->video->input);
        _self_ptr->ml->mapInput("images", _self_ptr->proc->output);
        _self_ptr->ml->mapOutput("output0", _self_ptr->decoder->input);
        _self_ptr->decoder->outputs.onUpdate(([=](Horizon::HorizonList<Horizon::System::ML::VisionDetection> results) -> Horizon::System::Signal {
            bool found = false;
            float bestScore = 0.0f;
            for (auto& det : results) {
                if ((det.confidence > bestScore)) {
                    bestScore = det.confidence;
                    _self_ptr->bbox->update(det.x, det.y, det.width, det.height);
                    _self_ptr->bbox->set_label(std::string("Face: ") + Horizon::horizon_to_string(det.confidence));
                    found = true;
                };
            };
            if (found) {
                _self_ptr->bbox->show();
            } else {
                _self_ptr->bbox->hide();
            }
            return {};
        }));
        Horizon::System::IO::Console::Log("Face Recognition Active. Press any key to exit.", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
        goto _state_running;
    }
    _state_running: { if (_self_ptr->_is_killed) return; 

    }
        }); return this; }
};

struct Main : public Horizon::System::Distributed::BaseUnit {
    using _Type_system = FaceSystem*;
    _Type_system system;
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    virtual ~Main() {} 
    Main() : BaseUnit("Main") {
        this->system = static_cast<FaceSystem*>((new FaceSystem())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([_self_ptr = static_cast<Main*>(this)]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    (Horizon::System::Async::delay(60.0f)).get();
    if (_self_ptr->system) { _self_ptr->system->wait(); _self_ptr->system->kill(); }
        }); return this; }
};


int main() {
    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
