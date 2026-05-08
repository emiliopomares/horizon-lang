#pragma once

#include <iostream>
#include <thread>
#include <atomic>
#include <mutex>
#include <condition_variable>
#include <functional>
#include <algorithm>
#include <map>
#include <unordered_map>
#include <vector>
#include <queue>
#include <random>
#include <sstream>
#include <iomanip>
#include <sys/socket.h>
#include <sys/mman.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <fcntl.h>
#include <onnxruntime_cxx_api.h>
#include <termios.h>
#include <cstring>
#include <ifaddrs.h>
#include <net/if.h>
#include <chrono>
#include <netdb.h>
#include <future>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <sys/ioctl.h>
#include <linux/videodev2.h>
#include <cmath>

namespace Horizon {
    template<typename T> class HorizonList : public std::vector<T> {
    public:
        using std::vector<T>::vector;
        HorizonList& operator=(const HorizonList& other) {
            std::vector<T>::operator=(other);
            return *this;
        }
        HorizonList& operator=(const std::vector<T>& other) {
            std::vector<T>::operator=(other);
            return *this;
        }
        HorizonList& operator=(std::initializer_list<T> list) {
            std::vector<T>::operator=(list);
            return *this;
        }
        void append(const T& val) { this->push_back(val); }
        void remove(const T& val) { auto it = std::find(this->begin(), this->end(), val); if (it != this->end()) this->erase(it); }
        void removeAt(size_t index) { if (index < this->size()) this->erase(this->begin() + index); }
        bool contains(const T& val) const { return std::find(this->begin(), this->end(), val) != this->end(); }
        std::string toString() const {
            std::stringstream ss; ss << "[";
            for (size_t i = 0; i < this->size(); ++i) {
                ss << (*this)[i] << (i == this->size() - 1 ? "" : ", ");
            }
            ss << "]";
            return ss.str();
        }
    };

    template<typename K, typename V> class HorizonMap : public std::map<K, V> {
    public:
        using std::map<K, V>::map;
        void remove(const K& key) { this->erase(key); }
        bool contains(const K& key) const { return this->find(key) != this->end(); }
        V get(const K& key, const V& defaultVal) const {
            auto it = this->find(key);
            return (it != this->end()) ? it->second : defaultVal;
        }
        std::string toString() const {
            std::stringstream ss; ss << "{";
            for (auto it = this->begin(); it != this->end(); ++it) {
                ss << it->first << ": " << it->second << (std::next(it) == this->end() ? "" : ", ");
            }
            ss << "}";
            return ss.str();
        }
    };


    namespace System {
        struct Signal {};

        class UUID {
        public:
            static std::string generate() {
                static std::mutex mtx;
                std::lock_guard<std::mutex> lock(mtx);
                static std::random_device rd; static std::mt19937 gen(rd());
                static std::uniform_int_distribution<> dis(0, 15);
                std::stringstream ss; ss << std::hex;
                for (int i = 0; i < 8; i++) ss << dis(gen); ss << "-";
                for (int i = 0; i < 4; i++) ss << dis(gen); ss << "-4";
                for (int i = 0; i < 3; i++) ss << dis(gen); ss << "-";
                for (int i = 0; i < 12; i++) ss << dis(gen);
                return ss.str();
            }
        };

        class InterruptContext {
        public:
            std::atomic<bool> is_interrupted{false};
            std::mutex mtx;
            std::condition_variable cv;
            void interrupt_all() { is_interrupted = true; cv.notify_all(); }
            void reset() { is_interrupted = false; }
        };

        namespace Distributed {
            struct AppDescriptor {
                std::string id;
                std::string uuid;
                HorizonList<std::string> ports;
            };

            class BaseUnit;
            inline thread_local BaseUnit* current_unit = nullptr;

            class BaseUnit {
            public:
                std::string uuid; std::string unitName; std::string appId;
                std::atomic<bool> _is_killed{false};
                bool _is_singleton = false;
                Horizon::System::InterruptContext _interrupt_ctx;
                std::vector<std::thread> _threads;

                BaseUnit(std::string name) : unitName(name) { uuid = UUID::generate(); }
                virtual ~BaseUnit() { kill(); }

                static BaseUnit* current() { return current_unit; }

                void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }
                void kill();

                virtual void dispatchNotify(const std::string& method, const std::string& payload) = 0;
                virtual BaseUnit* _start_behavior() { return this; }
            };

            class Node {
            public:
                static Node& get() { static Node inst; return inst; }
                BaseUnit* findInstances(const std::string& appId) { return nullptr; }
            };

            class Registry {
            public:
                static Registry& get() { static Registry r; return r; }
                std::unordered_map<std::string, BaseUnit*> instances;
                std::mutex mtx;
                void registerInstance(BaseUnit* u) { std::lock_guard<std::mutex> lock(mtx); instances[u->uuid] = u; }
                void unregisterInstance(BaseUnit* u) { std::lock_guard<std::mutex> lock(mtx); instances.erase(u->uuid); }
            };

            inline AppDescriptor getLocalApp() {
                AppDescriptor d;
                d.id = "local";
                d.uuid = "0000-0000-0000-0000";
                return d;
            }

            inline HorizonList<AppDescriptor> getNetworkApps() {
                return HorizonList<AppDescriptor>();
            }

            inline void BaseUnit::kill() { 
                if (_is_killed) return; 
                _is_killed = true; 
                _interrupt_ctx.interrupt_all(); 
                Registry::get().unregisterInstance(this); 
                auto self_id = std::this_thread::get_id(); 
                for (auto& t : _threads) { 
                    if (t.joinable() && t.get_id() != self_id) t.join(); 
                    else if (t.joinable()) t.detach(); 
                } 
            }
        }

        namespace Dataflow {
            template<typename T> class Outlet;
            template<typename T> struct InletState {
                std::function<void(const T&)> callback;
                Outlet<T>* connectedOutlet = nullptr;
                T lastValue = T();
                std::mutex mtx;
                void setValue(const T& val) {
                    std::lock_guard<std::mutex> lock(mtx);
                    lastValue = val; if (callback) callback(val);
                }
            };
            template<typename T> struct OutletState {
                T value = T();
                std::vector<std::shared_ptr<InletState<T>>> connections;
                std::mutex mtx;
            };
            template<typename T> class Inlet {
            public:
                std::shared_ptr<InletState<T>> _state;
                Inlet() : _state(std::make_shared<InletState<T>>()) {}
                template<typename F>
                void onUpdate(F cb) { 
                    std::lock_guard<std::mutex> lock(_state->mtx); 
                    _state->callback = [cb](const T& v) { cb(v); }; 
                }
                void setValue(const T& val) { _state->setValue(val); }
                Inlet& operator=(const T& val) { setValue(val); return *this; }
                operator T() const { std::lock_guard<std::mutex> lock(_state->mtx); return _state->lastValue; }
            };
            template<typename T> class Outlet {
            public:
                std::shared_ptr<OutletState<T>> _state;
                std::vector<std::shared_ptr<Inlet<T>>> _internal_inlets;
                Outlet() : _state(std::make_shared<OutletState<T>>()) {}
                void connect(Inlet<T>& inlet) {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    _state->connections.push_back(inlet._state);
                    if constexpr (!std::is_same_v<T, Horizon::System::Signal>) {
                        inlet.setValue(_state->value); // Synchronize current value
                    }
                    std::lock_guard<std::mutex> istate_lock(inlet._state->mtx);
                    inlet._state->connectedOutlet = this;
                }
                template<typename F>
                void onUpdate(F cb) {
                    auto in = std::make_shared<Inlet<T>>();
                    in->onUpdate(cb);
                    this->connect(*in);
                    _internal_inlets.push_back(in);
                }
                Outlet& operator=(const T& newVal) {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    _state->value = newVal;
                    for (auto& s : _state->connections) s->setValue(newVal);
                    return *this;
                }
                operator T() const { std::lock_guard<std::mutex> lock(_state->mtx); return _state->value; }
            };

            template<> class Inlet<void> : public Inlet<Signal> {
            public:
                using Inlet<Signal>::Inlet;
            };
            template<> class Outlet<void> : public Outlet<Signal> {
            public:
                using Outlet<Signal>::Outlet;
            };
        }

        namespace Vision {
            struct Image {
                int32_t width = 0;
                int32_t height = 0;
                std::vector<uint8_t> data;
            };
        }

        namespace Async {
            inline std::future<void> delay(float seconds) {
                auto ctx_ptr = Distributed::current_unit ? &Distributed::current_unit->_interrupt_ctx : nullptr;
                return std::async(std::launch::async, [seconds, ctx_ptr]() {
                    if (ctx_ptr) {
                        std::unique_lock<std::mutex> lock(ctx_ptr->mtx);
                        ctx_ptr->cv.wait_for(lock, std::chrono::duration<float>(seconds), [ctx_ptr]() { return ctx_ptr->is_interrupted.load(); });
                    } else {
                        std::this_thread::sleep_for(std::chrono::duration<float>(seconds));
                    }
                });
            }
        }

        namespace Random {
            inline float Uniform(float from, float to) {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                std::uniform_real_distribution<float> dis(from, to);
                return dis(gen);
            }
        }

        namespace IO {


            namespace Console {
                namespace Colors {
                    static constexpr const char* Cyan = "\033[36m";
                    static constexpr const char* Red = "\033[31m";
                    static constexpr const char* Purple = "\033[35m";
                    static constexpr const char* Orange = "\033[33m";
                    static constexpr const char* Grey = "\033[90m";
                    static constexpr const char* Reset = "\033[0m";
                }
                namespace Level {
                    enum Type { Info, Warning, Error };
                }
                inline void Log(const std::string& text, Level::Type level = Level::Info, const std::string& color = "") {
                    std::cout << color << text << Colors::Reset << std::endl;
                }
                inline void Log(const std::string& text, const std::string& color) {
                    Log(text, Level::Info, color);
                }
            }
            inline std::future<char> ReadKey() {
                return std::async(std::launch::async, []() {
                    struct termios oldt, newt;
                    tcgetattr(STDIN_FILENO, &oldt);
                    newt = oldt;
                    newt.c_lflag &= ~(ICANON | ECHO);
                    tcsetattr(STDIN_FILENO, TCSANOW, &newt);
                    char c = getchar();
                    tcsetattr(STDIN_FILENO, TCSANOW, &oldt);
                    return c;
                });
            }
        }

        namespace Vision {
            class ImageProcessor : public Distributed::BaseUnit {
            public:
                int32_t width = 640;
                int32_t height = 640;
                Dataflow::Inlet<Image> input;
                Dataflow::Outlet<Image> output;

                ImageProcessor(int32_t w = 640, int32_t h = 640) 
                    : BaseUnit("ImageProcessor"), width(w), height(h) {
                    input.onUpdate([this](const Image& img) {
                        this->process(img);
                    });
                }

                void process(const Image& src) {
                    if (src.data.empty()) return;
                    Image dst; dst.width = width; dst.height = height; dst.data.resize(width * height * 3);
                    float scaleX = (float)src.width / width;
                    float scaleY = (float)src.height / height;
                    for (int y = 0; y < height; ++y) {
                        for (int x = 0; x < width; ++x) {
                            int x0 = (int)(x * scaleX); int y0 = (int)(y * scaleY);
                            int srcIdx = (y0 * src.width + x0) * 3;
                            int dstIdx = (y * width + x) * 3;
                            if (srcIdx + 2 < src.data.size()) {
                                dst.data[dstIdx] = src.data[srcIdx];
                                dst.data[dstIdx+1] = src.data[srcIdx+1];
                                dst.data[dstIdx+2] = src.data[srcIdx+2];
                            }
                        }
                    }
                    output = dst;
                }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };
        }

        namespace ML {
            class ITensorBridge {
            public:
                virtual ~ITensorBridge() = default;
                virtual std::vector<float> pack() = 0;
                virtual void unpack(const std::vector<float>& data) = 0;
            };

            class ImageTensorBridge : public ITensorBridge {
            private:
                Vision::Image lastImage;
                std::function<void(const Vision::Image&)> onUpdate;
                bool rgb = false; float scale = 255.0f; float offset = 0.0f;
            public:
                Dataflow::Inlet<Vision::Image> input;
                Dataflow::Outlet<Vision::Image> output;

                ImageTensorBridge(bool rgbOrder = true, float s = 255.0f, float o = 0.0f) 
                    : rgb(rgbOrder), scale(s), offset(o) {
                    input.onUpdate([this](const Vision::Image& img) {
                        lastImage = img;
                        if (onUpdate) onUpdate(img);
                    });
                }

                void setOnUpdate(std::function<void(const Vision::Image&)> cb) { onUpdate = cb; }

                std::vector<float> pack() override {
                    if (lastImage.data.empty()) return {};
                    std::vector<float> tensor(3 * lastImage.height * lastImage.width);
                    int h = lastImage.height, w = lastImage.width;
                    for (int i = 0; i < h * w; ++i) {
                        for (int c = 0; c < 3; ++c) {
                            int srcIdx = i * 3 + (rgb ? c : (2 - c));
                            tensor[c * h * w + i] = (lastImage.data[srcIdx] / scale) + offset;
                        }
                    }
                    return tensor;
                }

                void unpack(const std::vector<float>& data) override {
                    // Vision model output (e.g. segmentation)
                    Vision::Image img; img.width = lastImage.width; img.height = lastImage.height;
                    img.data.resize(img.width * img.height * 3);
                    int h = img.height, w = img.width;
                    for (int i = 0; i < h * w; ++i) {
                        for (int c = 0; c < 3; ++c) {
                            int dstIdx = i * 3 + (rgb ? c : (2 - c));
                            float val = (data[c * h * w + i] - offset) * scale;
                            img.data[dstIdx] = (uint8_t)std::clamp((float)val, 0.0f, 255.0f);
                        }
                    }
                    output = img;
                }
            };

            struct VisionDetection {
                std::string label; float confidence; float x, y, width, height;
                VisionDetection() {}
                VisionDetection(std::string l, float c, float _x, float _y, float _w, float _h)
                    : label(l), confidence(c), x(_x), y(_y), width(_w), height(_h) {}
            };

            class GenericTensorBridge : public ITensorBridge {
            private:
                HorizonList<float> lastList;
                std::function<void()> onUpdate;
            public:
                Dataflow::Inlet<HorizonList<float>> input;
                Dataflow::Outlet<HorizonList<float>> output;

                GenericTensorBridge() {
                    input.onUpdate([this](const HorizonList<float>& list) {
                        lastList = list;
                        if (onUpdate) onUpdate();
                    });
                }

                void setOnUpdate(std::function<void()> cb) { onUpdate = cb; }

                std::vector<float> pack() override {
                    return std::vector<float>(lastList.begin(), lastList.end());
                }

                void unpack(const std::vector<float>& data) override {
                    HorizonList<float> hl;
                    hl.assign(data.begin(), data.end());
                    output = hl;
                }
            };

            class Model : public Distributed::BaseUnit {
            private:
                std::unique_ptr<Ort::Session> session;
                Ort::Env env;
                std::vector<const char*> inputNames;
                std::vector<const char*> outputNames;
                
                std::map<std::string, std::shared_ptr<ITensorBridge>> inputBridges;
                std::map<std::string, std::shared_ptr<ITensorBridge>> outputBridges;
                std::vector<std::shared_ptr<void>> _mapped_resources;

            public:
                Model(std::string path = "") : BaseUnit("Model"), env(ORT_LOGGING_LEVEL_WARNING, "HorizonVision") {
                    if (!path.empty()) {
                        try {
                            Ort::SessionOptions sessionOptions;
                            session = std::make_unique<Ort::Session>(env, path.c_str(), sessionOptions);
                            IO::Console::Log("ONNX Model Loaded: " + path, IO::Console::Colors::Cyan);
                            Ort::AllocatorWithDefaultOptions allocator;
                            for (size_t i = 0; i < session->GetInputCount(); i++) {
                                auto name = session->GetInputNameAllocated(i, allocator);
                                std::string n = name.get();
                                inputNames.push_back(strdup(n.c_str()));
                                auto shape = session->GetInputTypeInfo(i).GetTensorTypeAndShapeInfo().GetShape();
                                std::string sh = "[";
                                for(auto s : shape) sh += std::to_string(s) + ",";
                                sh += "]";
                                IO::Console::Log("  Input [" + std::to_string(i) + "]: " + n + " shape " + sh, IO::Console::Colors::Grey);
                            }
                            for (size_t i = 0; i < session->GetOutputCount(); i++) {
                                auto name = session->GetOutputNameAllocated(i, allocator);
                                std::string n = name.get();
                                outputNames.push_back(strdup(n.c_str()));
                                auto shape = session->GetOutputTypeInfo(i).GetTensorTypeAndShapeInfo().GetShape();
                                std::string sh = "[";
                                for(auto s : shape) sh += std::to_string(s) + ",";
                                sh += "]";
                                IO::Console::Log("  Output [" + std::to_string(i) + "]: " + n + " shape " + sh, IO::Console::Colors::Grey);
                                auto metadata = session->GetModelMetadata();
                                auto producer = metadata.GetProducerNameAllocated(allocator);
                                if (producer) IO::Console::Log("  Producer: " + std::string(producer.get()), IO::Console::Colors::Grey);
                            }
                        } catch (...) {}
                    }
                }

                void mapInput(std::string name, Dataflow::Outlet<Vision::Image>& outlet) {
                    auto bridge = std::make_shared<ImageTensorBridge>();
                    bridge->setOnUpdate([this](const Vision::Image& img) { this->runInference(); });
                    outlet.connect(bridge->input);
                    inputBridges[name] = bridge;
                }

                void mapInput(std::string name, Dataflow::Outlet<HorizonList<float>>& outlet) {
                    auto bridge = std::make_shared<GenericTensorBridge>();
                    bridge->setOnUpdate([this]() { this->runInference(); });
                    outlet.connect(bridge->input);
                    inputBridges[name] = bridge;
                }

                void mapOutput(std::string name, Dataflow::Inlet<HorizonList<float>>& inlet) {
                    auto bridge = std::make_shared<GenericTensorBridge>();
                    bridge->output.connect(inlet);
                    outputBridges[name] = bridge;
                }

                void runInference() {
                    if (!session || inputBridges.empty()) return;
                    try {
                        std::vector<Ort::Value> inputTensors;
                        std::vector<const char*> activeInputNames;
                        Ort::MemoryInfo mem = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

                        for (auto const& [name, bridge] : inputBridges) {
                            auto buf = bridge->pack();
                            if (buf.empty()) return;

                            // Find shape in session
                            std::vector<int64_t> dims;
                            for (size_t i = 0; i < session->GetInputCount(); i++) {
                                auto inName = session->GetInputNameAllocated(i, Ort::AllocatorWithDefaultOptions());
                                if (name == inName.get()) {
                                    auto shape = session->GetInputTypeInfo(i).GetTensorTypeAndShapeInfo().GetShape();
                                    for (auto s : shape) dims.push_back(s < 0 ? 1 : s);
                                    // Hack for YOLO if shape is dynamic
                                    if (dims.size() >= 4 && dims[2] == 0) { dims[2] = 416; dims[3] = 416; }
                                    break;
                                }
                            }
                            if (dims.empty()) continue;

                            inputTensors.push_back(Ort::Value::CreateTensor<float>(mem, (float*)buf.data(), buf.size(), dims.data(), dims.size()));
                            activeInputNames.push_back(name.c_str());
                        }

                        if (inputTensors.size() < inputBridges.size()) return;

                        auto outputTensors = session->Run(Ort::RunOptions{nullptr}, activeInputNames.data(), inputTensors.data(), inputTensors.size(), outputNames.data(), outputNames.size());

                        for (size_t i = 0; i < outputTensors.size(); i++) {
                            std::string name = outputNames[i];
                            if (outputBridges.count(name)) {
                                float* data = outputTensors[i].GetTensorMutableData<float>();
                                size_t count = outputTensors[i].GetTensorTypeAndShapeInfo().GetElementCount();
                                std::vector<float> vec(data, data + count);
                                outputBridges[name]->unpack(vec);
                            }
                        }
                    } catch (...) {}
                }

                ~Model() { for (auto n : inputNames) free((void*)n); for (auto n : outputNames) free((void*)n); }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };

            class YoloDecoder : public Distributed::BaseUnit {
            private:
                const int numClasses = 20;
                const std::vector<std::string> classNames = {
                    "aeroplane", "bicycle", "bird", "boat", "bottle", "bus", "car", "cat", "chair", "cow",
                    "diningtable", "dog", "horse", "motorbike", "person", "pottedplant", "sheep", "sofa", "train", "tvmonitor"
                };
                const std::vector<float> anchors = {1.08f, 1.19f, 3.42f, 4.41f, 6.63f, 11.38f, 9.42f, 5.11f, 16.62f, 10.52f};
                inline float sigmoid(float x) { return 1.0f / (1.0f + exp(-x)); }

            public:
                Dataflow::Inlet<HorizonList<float>> input;
                Dataflow::Outlet<HorizonList<VisionDetection>> outputs;

                YoloDecoder() : BaseUnit("YoloDecoder") {
                    input.onUpdate([this](const HorizonList<float>& data) {
                        static int frameCount = 0;
                        int gridH = 13, gridW = 13, numAnchors = 5;
                        float maxConf = 0;
                        HorizonList<VisionDetection> res;
                        
                        for (int y = 0; y < gridH; ++y) {
                            for (int x = 0; x < gridW; ++x) {
                                for (int a = 0; a < numAnchors; ++a) {
                                    int featureOffset = a * (5 + numClasses);
                                    auto getVal = [&](int f) {
                                        int idx = (featureOffset + f) * gridH * gridW + y * gridW + x;
                                        return (idx < (int)data.size()) ? data[idx] : -10.0f;
                                    };

                                    float confidence = sigmoid(getVal(4));
                                    if (confidence > maxConf) maxConf = confidence;
                                    if (confidence < 0.3f) continue;
                                    
                                    int bestClass = -1; float maxLogit = -1e9;
                                    for (int c = 0; c < numClasses; ++c) {
                                        float p = getVal(5 + c);
                                        if (p > maxLogit) { maxLogit = p; bestClass = c; }
                                    }
                                    
                                    // Softmax for classes
                                    float sum = 0;
                                    for (int c = 0; c < numClasses; ++c) sum += exp(getVal(5 + c) - maxLogit);
                                    float prob = exp(getVal(5 + bestClass) - maxLogit) / sum;
                                    
                                    float finalScore = confidence * prob;
                                    if (finalScore < 0.35f) continue;
                                    
                                    float cx = (x + sigmoid(getVal(0))) / gridW;
                                    float cy = (y + sigmoid(getVal(1))) / gridH;
                                    float cw = (exp(getVal(2)) * anchors[a * 2]) / gridW;
                                    float ch = (exp(getVal(3)) * anchors[a * 2 + 1]) / gridH;
                                    
                                    auto clamp = [](float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); };
                                    res.push_back(VisionDetection(classNames[bestClass], finalScore, clamp(cx-cw/2), clamp(cy-ch/2), clamp(cw), clamp(ch)));
                                }
                            }
                        }
                        outputs = res;
                    });
                }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };
        }

        namespace Devices {
            inline HorizonList<std::string> FindDevices() {
                HorizonList<std::string> devices;
                for (int i = 0; i < 16; ++i) {
                    std::string path = "/dev/video" + std::to_string(i);
                    int fd = open(path.c_str(), O_RDWR);
                    if (fd != -1) {
                        v4l2_capability cap;
                        if (ioctl(fd, VIDIOC_QUERYCAP, &cap) == 0) {
                            if (cap.capabilities & V4L2_CAP_VIDEO_CAPTURE) devices.push_back(path);
                        }
                        close(fd);
                    }
                }
                return devices;
            }

            struct V4L2Buffer { void* start; size_t length; };
            class Camera : public Distributed::BaseUnit {
            public:
                Dataflow::Outlet<Vision::Image> stream;
                std::thread pumpThread; std::atomic<bool> active{true}; std::string devicePath;
                Camera(std::string path = "/dev/video0") : BaseUnit("Camera"), devicePath(path) {
                    pumpThread = std::thread([this]() {
                        IO::Console::Log("Camera thread started for " + devicePath, IO::Console::Colors::Grey);
                        int fd = -1;
                        for (int retry = 0; retry < 5; ++retry) {
                            fd = open(devicePath.c_str(), O_RDWR);
                            if (fd != -1) break;
                            std::this_thread::sleep_for(std::chrono::milliseconds(500));
                        }
                        if (fd == -1) { 
                            IO::Console::Log("Failed to open camera " + devicePath + ": " + strerror(errno), IO::Console::Colors::Red);
                            runSimulation(); return; 
                        }
                        v4l2_format fmt = {0}; fmt.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                        fmt.fmt.pix.width = 640; fmt.fmt.pix.height = 480; fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_YUYV;
                        if (ioctl(fd, VIDIOC_S_FMT, &fmt) == -1) { 
                            // Try MJPEG if YUYV fails
                            fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_MJPEG;
                            if (ioctl(fd, VIDIOC_S_FMT, &fmt) == -1) {
                                IO::Console::Log("Failed to set V4L2 format: " + std::string(strerror(errno)), IO::Console::Colors::Orange);
                                close(fd); runSimulation(); return; 
                            }
                        }
                        // Check if we actually got what we wanted
                        if (fmt.fmt.pix.pixelformat != V4L2_PIX_FMT_YUYV && fmt.fmt.pix.pixelformat != V4L2_PIX_FMT_MJPEG) {
                             IO::Console::Log("Unsupported pixel format", IO::Console::Colors::Orange);
                             close(fd); runSimulation(); return;
                        }
                        v4l2_requestbuffers req = {0}; req.count = 4; req.type = V4L2_BUF_TYPE_VIDEO_CAPTURE; req.memory = V4L2_MEMORY_MMAP;
                        ioctl(fd, VIDIOC_REQBUFS, &req);
                        std::vector<V4L2Buffer> buffers(req.count);
                        for (int i = 0; i < req.count; ++i) {
                            v4l2_buffer buf = {0}; buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE; buf.memory = V4L2_MEMORY_MMAP; buf.index = i;
                            ioctl(fd, VIDIOC_QUERYBUF, &buf);
                            buffers[i].length = buf.length;
                            buffers[i].start = mmap(NULL, buf.length, PROT_READ | PROT_WRITE, MAP_SHARED, fd, buf.m.offset);
                            ioctl(fd, VIDIOC_QBUF, &buf);
                        }
                        v4l2_buf_type type = V4L2_BUF_TYPE_VIDEO_CAPTURE; ioctl(fd, VIDIOC_STREAMON, &type);
                        IO::Console::Log("Camera " + devicePath + " streaming started.", IO::Console::Colors::Cyan);
                        while (active) {
                            v4l2_buffer buf = {0}; buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE; buf.memory = V4L2_MEMORY_MMAP;
                                if (ioctl(fd, VIDIOC_DQBUF, &buf) != -1) {
                                    Vision::Image img; img.width = 640; img.height = 480; img.data.resize(img.width * img.height * 3);
                                    unsigned char* src = (unsigned char*)buffers[buf.index].start;
                                    unsigned char* dst = img.data.data();
                                    int maxVal = 0;
                                    for (int i = 0, j = 0; i < img.width * img.height * 2; i += 4, j += 6) {
                                        int y0 = src[i], u = src[i+1] - 128, y1 = src[i+2], v = src[i+3] - 128;
                                        auto clamp = [](double v) { return (unsigned char)(v < 0 ? 0 : (v > 255 ? 255 : v)); };
                                        dst[j] = clamp(y0 + 1.402 * v); dst[j+1] = clamp(y0 - 0.344136 * u - 0.714136 * v); dst[j+2] = clamp(y0 + 1.772 * u);
                                        dst[j+3] = clamp(y1 + 1.402 * v); dst[j+4] = clamp(y1 - 0.344136 * u - 0.714136 * v); dst[j+5] = clamp(y1 + 1.772 * u);
                                        if (dst[j] > maxVal) maxVal = dst[j];
                                    }
                                    static int frameCount = 0;
                                    if (frameCount++ % 60 == 0) IO::Console::Log("Cam frame: MaxPixel=" + std::to_string(maxVal), IO::Console::Colors::Grey);
                                    stream = img; ioctl(fd, VIDIOC_QBUF, &buf);
                                }
                            std::this_thread::sleep_for(std::chrono::milliseconds(10));
                        }
                        ioctl(fd, VIDIOC_STREAMOFF, &type);
                        for (auto& b : buffers) munmap(b.start, b.length); close(fd);
                    });
                }
                void runSimulation() {
                    while (active) {
                        Vision::Image img; img.width = 640; img.height = 480; img.data.resize(img.width * img.height * 3);
                        static int f = 0; f++;
                        for (int y = 0; y < img.height; ++y) {
                            for (int x = 0; x < img.width; ++x) {
                                int i = (y * img.width + x) * 3;
                                img.data[i] = (x + f) % 256;         // R
                                img.data[i+1] = (y + f) % 256;       // G
                                img.data[i+2] = (x + y + f) % 256;   // B
                            }
                        }
                        stream = img; std::this_thread::sleep_for(std::chrono::milliseconds(33));
                    }
                }
                ~Camera() { active = false; if (pumpThread.joinable()) pumpThread.join(); }
                void wait() {} void kill() { active = false; }
                void dispatchNotify(const std::string&, const std::string&) override {}
            };
            inline Camera* GetCamera(std::string id) { 
                auto c = new Camera(id); 
                c->unitName = "Camera:" + id; 
                c->_start_behavior();
                return c; 
            }
        }

        namespace UI {
            class AppWindow : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                Display* display = nullptr; ::Window x11_window; GC gc; XImage* ximage = nullptr; std::vector<uint8_t> buffer;
                int currentW = 0, currentH = 0;

                AppWindow(std::string title = "Horizon View") : BaseUnit("Window") {
                    XInitThreads(); display = XOpenDisplay(NULL);
                    if (!display) return;
                    int s = DefaultScreen(display);
                    x11_window = XCreateSimpleWindow(display, RootWindow(display, s), 10, 10, 640, 480, 1, BlackPixel(display, s), WhitePixel(display, s));
                    XStoreName(display, x11_window, title.c_str()); XMapWindow(display, x11_window);
                    gc = DefaultGC(display, s);
                    input.onUpdate([this](const Vision::Image& img) {
                        if (!display || img.data.empty()) return;
                        int d = DefaultDepth(display, DefaultScreen(display));
                        if (img.width != currentW || img.height != currentH) {
                            if (ximage) { ximage->data = nullptr; XDestroyImage(ximage); }
                            currentW = img.width; currentH = img.height;
                            buffer.resize(currentW * currentH * 4);
                            ximage = XCreateImage(display, DefaultVisual(display, DefaultScreen(display)), d, ZPixmap, 0, (char*)buffer.data(), currentW, currentH, 32, 0);
                            XResizeWindow(display, x11_window, currentW, currentH);
                        }
                        for (int i = 0, j = 0; i < currentW * currentH * 3; i += 3, j += 4) {
                            buffer[j] = img.data[i+2]; buffer[j+1] = img.data[i+1]; buffer[j+2] = img.data[i]; buffer[j+3] = 0;
                        }
                        XPutImage(display, x11_window, gc, ximage, 0, 0, 0, 0, currentW, currentH); XFlush(display);
                    });
                }
                ~AppWindow() { if (display) XCloseDisplay(display); }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };
        }
    }

    template<typename T>
    inline T horizon_from_string(const std::string& s) {
        if constexpr (std::is_same_v<T, std::string>) return s;
        else if constexpr (std::is_same_v<T, int32_t>) return s.empty() ? 0 : std::stoi(s);
        else if constexpr (std::is_same_v<T, float>) return s.empty() ? 0.0f : std::stof(s);
        else if constexpr (std::is_same_v<T, bool>) return s == "true" || s == "1";
        return T();
    }

    template<typename T> std::string horizon_to_string(const T& val) { return "obj"; }
    inline std::string horizon_to_string(const std::string& v) { return v; }
    inline std::string horizon_to_string(int v) { return std::to_string(v); }
    inline std::string horizon_to_string(float v) { return std::to_string(v); }
}
