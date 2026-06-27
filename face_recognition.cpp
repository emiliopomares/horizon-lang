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

struct FeatureVector : public Horizon::System::Distributed::BaseUnit {
    using _Type_input = Horizon::System::Dataflow::Inlet<Horizon::HorizonList<float>>;
    _Type_input input;
    using _Type_outputs = Horizon::System::Dataflow::Outlet<Horizon::HorizonList<float>>;
    _Type_outputs outputs;
    static FeatureVector* instance() { static FeatureVector* inst = []() { auto u = new FeatureVector(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~FeatureVector() {} 
    FeatureVector(const std::string& _n = "FeatureVector") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    FeatureVector* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<FeatureVector*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    _self_ptr->input.onUpdate(([=, this](Horizon::HorizonList<float> v) {
        _self_ptr->outputs = v;
    }));
        }); } return this; }
};

struct FaceRecognitionSystem : public Horizon::System::Distributed::BaseUnit {
    using _Type_cam = Horizon::System::Devices::Camera*;
    _Type_cam cam;
    using _Type_win = Horizon::UI::AppWindow*;
    _Type_win win;
    using _Type_root = Horizon::UI::StackLayout*;
    _Type_root root;
    using _Type_video = Horizon::UI::Video*;
    _Type_video video;
    using _Type_detector_model = Horizon::System::ML::Model*;
    _Type_detector_model detector_model;
    using _Type_decoder = YoloV8FaceDecoder*;
    _Type_decoder decoder;
    using _Type_detector_proc = Horizon::Image::Resize*;
    _Type_detector_proc detector_proc;
    using _Type_cropper = Horizon::Image::Crop*;
    _Type_cropper cropper;
    using _Type_extractor_proc = Horizon::Image::Resize*;
    _Type_extractor_proc extractor_proc;
    using _Type_extractor_model = Horizon::System::ML::Model*;
    _Type_extractor_model extractor_model;
    using _Type_features = FeatureVector*;
    _Type_features features;
    using _Type_statusText = Horizon::UI::Text*;
    _Type_statusText statusText;
    using _Type_vectorText = Horizon::UI::Text*;
    _Type_vectorText vectorText;
    using _Type_faceBox = Horizon::UI::BoundingBox*;
    _Type_faceBox faceBox;
    using _Type_faceWin = Horizon::UI::AppWindow*;
    _Type_faceWin faceWin;
    using _Type_faceView = Horizon::UI::Video*;
    _Type_faceView faceView;
    using _Type_markers = Horizon::HorizonList<Horizon::UI::Marker*>;
    _Type_markers markers;
    static FaceRecognitionSystem* instance() { static FaceRecognitionSystem* inst = []() { auto u = new FaceRecognitionSystem(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~FaceRecognitionSystem() {} 
    FaceRecognitionSystem(const std::string& _n = "FaceRecognitionSystem") : BaseUnit(_n) {
        this->cam = nullptr;
        this->win = nullptr;
        this->root = nullptr;
        this->video = nullptr;
        this->detector_model = nullptr;
        this->decoder = nullptr;
        this->detector_proc = nullptr;
        this->cropper = nullptr;
        this->extractor_proc = nullptr;
        this->extractor_model = nullptr;
        this->features = nullptr;
        this->statusText = nullptr;
        this->vectorText = nullptr;
        this->faceBox = nullptr;
        this->faceWin = nullptr;
        this->faceView = nullptr;
        this->markers = {};
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    FaceRecognitionSystem* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<FaceRecognitionSystem*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::IO::Console::Log("Initializing Face Recognition System...", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        auto cams = Horizon::System::Devices::FindDevices();
        std::string path = "/dev/video0";
        if ((cams.size() > 0)) {
            path = cams[0];
        }
        _self_ptr->cam = Horizon::System::Devices::GetCamera(path);
        _self_ptr->win = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Horizon AI Face Recognition"))->_start_behavior());
        _self_ptr->root = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        Horizon::UI::FillLayout* videoLayer = static_cast<Horizon::UI::FillLayout*>((new Horizon::UI::FillLayout())->_start_behavior());
        _self_ptr->video = static_cast<Horizon::UI::Video*>((new Horizon::UI::Video())->_start_behavior());
        videoLayer->set_child(_self_ptr->video);
        Horizon::UI::StackLayout* overlayLayer = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        _self_ptr->faceBox = static_cast<Horizon::UI::BoundingBox*>((new Horizon::UI::BoundingBox("Detected Face"))->_start_behavior());
        overlayLayer->add(_self_ptr->faceBox);
        _self_ptr->statusText = static_cast<Horizon::UI::Text*>((new Horizon::UI::Text("Searching for face..."))->_start_behavior());
        _self_ptr->vectorText = static_cast<Horizon::UI::Text*>((new Horizon::UI::Text("Vector: N/A"))->_start_behavior());
        _self_ptr->root->add(videoLayer);
        _self_ptr->root->add(_self_ptr->statusText);
        _self_ptr->root->add(_self_ptr->vectorText);
        _self_ptr->root->add(overlayLayer);
        _self_ptr->win->root = _self_ptr->root;
        _self_ptr->faceWin = static_cast<Horizon::UI::AppWindow*>((new Horizon::UI::AppWindow("Face View (112x112)"))->_start_behavior());
        _self_ptr->faceView = static_cast<Horizon::UI::Video*>((new Horizon::UI::Video())->_start_behavior());
        Horizon::UI::StackLayout* faceOverlay = static_cast<Horizon::UI::StackLayout*>((new Horizon::UI::StackLayout())->_start_behavior());
        faceOverlay->add(_self_ptr->faceView);
        for (int32_t i = 0; (i < 5); i++) {
            Horizon::UI::Marker* m = static_cast<Horizon::UI::Marker*>((new Horizon::UI::Marker())->_start_behavior());
            m->set_color(65535);
            _self_ptr->markers.push_back(m);
            faceOverlay->add(m);
        }
        _self_ptr->faceWin->root = faceOverlay;
        _self_ptr->detector_model = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/yolov8n-face.onnx"))->_start_behavior());
        _self_ptr->decoder = static_cast<YoloV8FaceDecoder*>((new YoloV8FaceDecoder())->_start_behavior());
        _self_ptr->detector_proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(640, 640))->_start_behavior());
        _self_ptr->cam->stream.connect(_self_ptr->video->input);
        _self_ptr->cam->stream.connect(_self_ptr->detector_proc->input);
        _self_ptr->detector_model->mapInput("images", _self_ptr->detector_proc->output);
        _self_ptr->detector_model->mapOutput("output0", _self_ptr->decoder->input);
        _self_ptr->cropper = static_cast<Horizon::Image::Crop*>((new Horizon::Image::Crop())->_start_behavior());
        _self_ptr->extractor_proc = static_cast<Horizon::Image::Resize*>((new Horizon::Image::Resize(112, 112))->_start_behavior());
        _self_ptr->extractor_model = static_cast<Horizon::System::ML::Model*>((new Horizon::System::ML::Model("./onnx/mobilefacenet.onnx#scale=0.0078125,offset=-0.99609375"))->_start_behavior());
        _self_ptr->features = static_cast<FeatureVector*>((new FeatureVector())->_start_behavior());
        _self_ptr->cam->stream.connect(_self_ptr->cropper->input);
        _self_ptr->cropper->output.connect(_self_ptr->extractor_proc->input);
        _self_ptr->extractor_model->mapInput("input.1", _self_ptr->extractor_proc->output);
        _self_ptr->extractor_model->mapOutput("516", _self_ptr->features->input);
        _self_ptr->extractor_proc->output.connect(_self_ptr->faceView->input);
        _self_ptr->features->outputs.onUpdate(([=, this](Horizon::HorizonList<float> vec) {
            if ((vec.size() >= 16)) {
                _self_ptr->vectorText->set_text(std::string("Vector: [") + Horizon::horizon_to_string(vec[0]) + std::string(", ") + Horizon::horizon_to_string(vec[1]) + std::string(", ") + Horizon::horizon_to_string(vec[2]) + std::string(", ...]"));
                std::string msg = "Feature Vector (first 16): [";
                for (int32_t i = 0; (i < 16); i++) {
                    msg = Horizon::horizon_to_string(msg) + Horizon::horizon_to_string(vec[i]);
                    if ((i < 15)) {
                        msg = Horizon::horizon_to_string(msg) + std::string(", ");
                    };
                };
                msg = Horizon::horizon_to_string(msg) + std::string("]");
                Horizon::System::IO::Console::Log(msg, Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
            };
        }));
        _self_ptr->decoder->outputs.onUpdate(([=, this](Horizon::HorizonList<Horizon::System::ML::VisionDetection> dets) {
            if ((dets.size() > 0)) {
                auto best = dets[0];
                _self_ptr->faceBox->update(best.x, best.y, best.width, best.height);
                _self_ptr->faceBox->show();
                _self_ptr->cropper->x = best.x;
                _self_ptr->cropper->y = best.y;
                _self_ptr->cropper->width = best.width;
                _self_ptr->cropper->height = best.height;
                if ((best.landmarks.size() >= 10)) {
                    for (int32_t i = 0; (i < 5); i++) {
                        float lx = best.landmarks[(i * 2)];
                        float ly = best.landmarks[((i * 2) + 1)];
                        float cx = ((lx - best.x) / best.width);
                        float cy = ((ly - best.y) / best.height);
                        _self_ptr->markers[i]->update(cx, cy);
                        _self_ptr->markers[i]->show();
                    };
                } else {
                    for (int32_t i = 0; (i < 5); i++) {
                        _self_ptr->markers[i]->hide();
                    };
                };
                _self_ptr->statusText->set_text("Face Detected - Extracting Features...");
            } else {
                _self_ptr->faceBox->hide();
                _self_ptr->statusText->set_text("Searching for face...");
            };
        }));
    } catch (const Horizon::System::StateChangeException& e) { }
    // Wait for top-level instantiated units to finish
    if (_self_ptr->cam) _self_ptr->cam->wait();
    if (_self_ptr->win) _self_ptr->win->wait();
    if (_self_ptr->root) _self_ptr->root->wait();
    if (_self_ptr->video) _self_ptr->video->wait();
    if (_self_ptr->detector_model) _self_ptr->detector_model->wait();
    if (_self_ptr->decoder) _self_ptr->decoder->wait();
    if (_self_ptr->detector_proc) _self_ptr->detector_proc->wait();
    if (_self_ptr->cropper) _self_ptr->cropper->wait();
    if (_self_ptr->extractor_proc) _self_ptr->extractor_proc->wait();
    if (_self_ptr->extractor_model) _self_ptr->extractor_model->wait();
    if (_self_ptr->features) _self_ptr->features->wait();
    if (_self_ptr->statusText) _self_ptr->statusText->wait();
    if (_self_ptr->vectorText) _self_ptr->vectorText->wait();
    if (_self_ptr->faceBox) _self_ptr->faceBox->wait();
    if (_self_ptr->faceWin) _self_ptr->faceWin->wait();
    if (_self_ptr->faceView) _self_ptr->faceView->wait();
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_system = FaceRecognitionSystem*;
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
        this->system = static_cast<FaceRecognitionSystem*>((new FaceRecognitionSystem())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    Horizon::System::await_future(Horizon::System::Async::delay(10), _self_ptr, std::string(""));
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
