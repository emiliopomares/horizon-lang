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
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~YoloV8FaceDecoder() {} 
    YoloV8FaceDecoder(const std::string& _n = "YoloV8FaceDecoder") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    YoloV8FaceDecoder* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<YoloV8FaceDecoder*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->input.onUpdate(([=, this](Horizon::HorizonList<float> data) {
        if ((data.size() == 0)) {
            return;
        }
        int32_t numBoxes = 8400;
        Horizon::HorizonList<Horizon::System::ML::VisionDetection> candidates = {};
        bool hasLandmarks = (data.size() >= (15 * 8400));
        for (int32_t i = 0; (i < 8400); i++) {
            float score_raw = data[((4 * numBoxes) + i)];
            float score = (1.0f / (1.0f + exp(-score_raw)));
            if ((score > 0.65f)) {
                float cx = data[((0 * numBoxes) + i)];
                float cy = data[((1 * numBoxes) + i)];
                float w = data[((2 * numBoxes) + i)];
                float h = data[((3 * numBoxes) + i)];
                Horizon::System::ML::VisionDetection det = Horizon::System::ML::VisionDetection();
                det.label = "Face";
                det.confidence = score;
                det.width = (w / 640.0f);
                det.height = (h / 640.0f);
                det.x = ((cx / 640.0f) - (det.width / 2.0f));
                det.y = ((cy / 640.0f) - (det.height / 2.0f));
                if (hasLandmarks) {
                    Horizon::HorizonList<float> lms = {};
                    for (int32_t j = 0; (j < 10); j++) {
                        lms.push_back((data[(((5 + j) * numBoxes) + i)] / 640.0f));
                    };
                    det.landmarks = lms;
                };
                candidates.push_back(det);
            };
        };
        Horizon::HorizonList<Horizon::System::ML::VisionDetection> finalResults = {};
        float nmsThreshold = 0.45f;
        while (!_self_ptr->_is_killed && ((candidates.size() > 0))) {
            int32_t bestIdx = 0;
            float bestConf = -1.0f;
            for (int32_t i = 0; (i < candidates.size()); i++) {
                if ((candidates[i].confidence > bestConf)) {
                    bestConf = candidates[i].confidence;
                    bestIdx = i;
                };
            };
            Horizon::System::ML::VisionDetection best = candidates[bestIdx];
            finalResults.push_back(best);
            candidates.removeAt(bestIdx);
            int32_t j = 0;
            while (!_self_ptr->_is_killed && ((j < candidates.size()))) {
                Horizon::System::ML::VisionDetection other = candidates[j];
                float x1 = best.x;
                if ((other.x > x1)) {
                    x1 = other.x;
                };
                float y1 = best.y;
                if ((other.y > y1)) {
                    y1 = other.y;
                };
                float x2 = (best.x + best.width);
                if (((other.x + other.width) < x2)) {
                    x2 = (other.x + other.width);
                };
                float y2 = (best.y + best.height);
                if (((other.y + other.height) < y2)) {
                    y2 = (other.y + other.height);
                };
                float interW = (x2 - x1);
                if ((interW < 0.0f)) {
                    interW = 0.0f;
                };
                float interH = (y2 - y1);
                if ((interH < 0.0f)) {
                    interH = 0.0f;
                };
                float interArea = (interW * interH);
                float areaA = (best.width * best.height);
                float areaB = (other.width * other.height);
                float iou = (interArea / ((areaA + areaB) - interArea));
                if ((iou > nmsThreshold)) {
                    candidates.removeAt(j);
                } else {
                    j = (j + 1);
                };
            };
            if ((finalResults.size() > 20)) {
                break;
            }
        };
        if ((finalResults.size() > 0)) {
            Horizon::System::IO::Console::Log(std::string("[Face] Detected ") + Horizon::horizon_to_string(finalResults.size()) + std::string(" faces"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        }
        _self_ptr->outputs = finalResults;
    }));
        }); } return this; }
};

struct YoloDecoder : public Horizon::System::Distributed::BaseUnit {
    using _Type_input = Horizon::System::Dataflow::Inlet<Horizon::HorizonList<float>>;
    _Type_input input;
    using _Type_outputs = Horizon::System::Dataflow::Outlet<Horizon::HorizonList<Horizon::System::ML::VisionDetection>>;
    _Type_outputs outputs;
    static YoloDecoder* instance() { static YoloDecoder* inst = []() { auto u = new YoloDecoder(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~YoloDecoder() {} 
    YoloDecoder(const std::string& _n = "YoloDecoder") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    YoloDecoder* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<YoloDecoder*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->input.onUpdate(([=, this](Horizon::HorizonList<float> grid) {
        if ((grid.size() == 0)) {
            return;
        }
        Horizon::HorizonList<Horizon::System::ML::VisionDetection> candidates = {};
        int32_t gridH = 13;
        int32_t gridW = 13;
        int32_t numAnchors = 5;
        int32_t numClasses = 20;
        Horizon::HorizonList<std::string> classes = {"aeroplane", "bicycle", "bird", "boat", "bottle", "bus", "car", "cat", "chair", "cow", "diningtable", "dog", "horse", "motorbike", "person", "pottedplant", "sheep", "sofa", "train", "tvmonitor"};
        Horizon::HorizonList<float> anchors = {1.08f, 1.19f, 3.42f, 4.41f, 6.63f, 11.38f, 9.42f, 5.11f, 16.62f, 10.52f};
        for (int32_t y = 0; (y < 13); y++) {
            for (int32_t x = 0; (x < 13); x++) {
                for (int32_t a = 0; (a < 5); a++) {
                    int32_t f_base = (a * 25);
                    int32_t spatial_idx = ((y * 13) + x);
                    float conf_raw = grid[(((f_base + 4) * 169) + spatial_idx)];
                    float confidence = (1.0f / (1.0f + exp(-conf_raw)));
                    if ((confidence > 0.2f)) {
                        float maxProb = 0.0f;
                        int32_t bestClass = -1;
                        for (int32_t c = 0; (c < 20); c++) {
                            float p_raw = grid[((((f_base + 5) + c) * 169) + spatial_idx)];
                            float p = (1.0f / (1.0f + exp(-p_raw)));
                            if ((p > maxProb)) {
                                maxProb = p;
                                bestClass = c;
                            };
                        };
                        float finalScore = (confidence * maxProb);
                        if ((finalScore > 0.15f)) {
                            float tx = grid[(((f_base + 0) * 169) + spatial_idx)];
                            float ty = grid[(((f_base + 1) * 169) + spatial_idx)];
                            float tw = grid[(((f_base + 2) * 169) + spatial_idx)];
                            float th = grid[(((f_base + 3) * 169) + spatial_idx)];
                            float cx = ((x + (1.0f / (1.0f + exp(-tx)))) / 13.0f);
                            float cy = ((y + (1.0f / (1.0f + exp(-ty)))) / 13.0f);
                            float cw = ((exp(tw) * anchors[(a * 2)]) / 13.0f);
                            float ch = ((exp(th) * anchors[((a * 2) + 1)]) / 13.0f);
                            Horizon::System::ML::VisionDetection det = Horizon::System::ML::VisionDetection();
                            det.label = classes[bestClass];
                            det.confidence = finalScore;
                            det.x = (cx - (cw / 2.0f));
                            det.y = (cy - (ch / 2.0f));
                            det.width = cw;
                            det.height = ch;
                            candidates.push_back(det);
                        };
                    };
                };
            };
        };
        Horizon::HorizonList<Horizon::System::ML::VisionDetection> finalResults = {};
        float nmsThreshold = 0.45f;
        while (!_self_ptr->_is_killed && ((candidates.size() > 0))) {
            int32_t bestIdx = 0;
            float bestConf = -1.0f;
            for (int32_t i = 0; (i < candidates.size()); i++) {
                if ((candidates[i].confidence > bestConf)) {
                    bestConf = candidates[i].confidence;
                    bestIdx = i;
                };
            };
            Horizon::System::ML::VisionDetection best = candidates[bestIdx];
            finalResults.push_back(best);
            candidates.removeAt(bestIdx);
            int32_t j = 0;
            while (!_self_ptr->_is_killed && ((j < candidates.size()))) {
                Horizon::System::ML::VisionDetection other = candidates[j];
                float x1 = best.x;
                if ((other.x > x1)) {
                    x1 = other.x;
                };
                float y1 = best.y;
                if ((other.y > y1)) {
                    y1 = other.y;
                };
                float x2 = (best.x + best.width);
                if (((other.x + other.width) < x2)) {
                    x2 = (other.x + other.width);
                };
                float y2 = (best.y + best.height);
                if (((other.y + other.height) < y2)) {
                    y2 = (other.y + other.height);
                };
                float interW = (x2 - x1);
                if ((interW < 0.0f)) {
                    interW = 0.0f;
                };
                float interH = (y2 - y1);
                if ((interH < 0.0f)) {
                    interH = 0.0f;
                };
                float interArea = (interW * interH);
                float areaA = (best.width * best.height);
                float areaB = (other.width * other.height);
                float iou = (interArea / ((areaA + areaB) - interArea));
                if ((iou > nmsThreshold)) {
                    candidates.removeAt(j);
                } else {
                    j = (j + 1);
                };
            };
            if ((finalResults.size() > 20)) {
                break;
            }
        };
        if ((finalResults.size() > 0)) {
            Horizon::System::IO::Console::Log(std::string("[Yolo] Found ") + Horizon::horizon_to_string(finalResults.size()) + std::string(" detections after NMS"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Purple);
        }
        _self_ptr->outputs = finalResults;
    }));
        }); } return this; }
};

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
    using _Type_decoder = YoloDecoder*;
    _Type_decoder decoder;
    using _Type_proc = Horizon::Image::Resize*;
    _Type_proc proc;
    std::string _requested_state_VisionSystem;
    static VisionSystem* instance() { static VisionSystem* inst = []() { auto u = new VisionSystem(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~VisionSystem() {} 
    VisionSystem(const std::string& _n = "VisionSystem") : BaseUnit(_n) {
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
    VisionSystem* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<VisionSystem*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _state_VisionSystem_init: ;
    if (_self_ptr->_is_killed) return;
    {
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
    _self_ptr->ml = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolo.onnx#scale=1.0,offset=0.0"))->_start_behavior());
    _self_ptr->decoder = static_cast<YoloDecoder*>((new YoloDecoder())->_start_behavior());
    _self_ptr->proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(416, 416))->_start_behavior());
    _self_ptr->cam->stream.connect(_self_ptr->video->input);
    _self_ptr->cam->stream.connect(_self_ptr->proc->input);
    _self_ptr->ml->mapInput("image", _self_ptr->proc->output);
    _self_ptr->ml->mapOutput("grid", _self_ptr->decoder->input);
    _self_ptr->decoder->outputs.onUpdate(([=, this](Horizon::HorizonList<Horizon::System::ML::VisionDetection> results) {
        float threshold = 0.2f;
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
    }));
    Horizon::System::IO::Console::Log("Multi-Vision System Active. Press any key to exit.", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Orange);
    _self_ptr->_requested_state_VisionSystem = "VisionSystem_running"; _self_ptr->_interrupt_ctx.interrupt_all(); return;;
    }
    _state_VisionSystem_running: ;
    if (_self_ptr->_is_killed) return;
    {

    }
    // Wait for top-level instantiated units to finish
    if (_self_ptr->cam) _self_ptr->cam->wait();
    if (_self_ptr->win) _self_ptr->win->wait();
    if (_self_ptr->root) _self_ptr->root->wait();
    if (_self_ptr->video) _self_ptr->video->wait();
    if (_self_ptr->ml) _self_ptr->ml->wait();
    if (_self_ptr->decoder) _self_ptr->decoder->wait();
    if (_self_ptr->proc) _self_ptr->proc->wait();
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_system = VisionSystem*;
    _Type_system system;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        this->system = static_cast<VisionSystem*>((new VisionSystem())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::await_future(Horizon::System::Async::delay(10.0f), _self_ptr, std::string(""));
    // Wait for top-level instantiated units to finish
    if (_self_ptr->system) _self_ptr->system->wait();
    if (_self_ptr->system) _self_ptr->system->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "local";
    std::vector<std::string> defaultGroups = { "*" };
    bool groupsOverridden = false;
    std::vector<std::string> cmdGroups;

    auto parseGroups = [&](std::string val) {
        groupsOverridden = true;
        std::string clean = "";
        for (char c : val) {
            if (c != '[' && c != ']' && c != '"' && c != '\'' && c != ' ') clean += c;
        }
        std::stringstream ss(clean);
        std::string segment;
        while (std::getline(ss, segment, ',')) {
            if (!segment.empty()) cmdGroups.push_back(segment);
        }
    };

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if ((arg == "-a" || arg == "--appid") && i + 1 < argc) {
            finalAppId = argv[++i];
        } else if (arg.rfind("--appid=", 0) == 0) {
            finalAppId = arg.substr(8);
        } else if ((arg == "-b" || arg == "--broadcastGroups") && i + 1 < argc) {
            parseGroups(argv[++i]);
        } else if (arg.rfind("--broadcastGroups=", 0) == 0) {
            parseGroups(arg.substr(18));
        } else {
            if (arg.rfind("-", 0) != 0) {
                cmdGroups.push_back(arg);
                groupsOverridden = true;
            }
        }
    }

    dm.localAppId = finalAppId;
    if (groupsOverridden) {
        for (const auto& g : cmdGroups) dm.attachGroup(g);
    } else {
        for (const auto& g : defaultGroups) dm.attachGroup(g);
    }
    __HorizonEntry* app = ((new __HorizonEntry())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
