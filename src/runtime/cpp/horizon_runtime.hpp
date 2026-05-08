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
                void onUpdate(std::function<void(const T&)> cb) { std::lock_guard<std::mutex> lock(_state->mtx); _state->callback = cb; }
                void setValue(const T& val) { _state->setValue(val); }
                Inlet& operator=(const T& val) { setValue(val); return *this; }
                operator T() const { std::lock_guard<std::mutex> lock(_state->mtx); return _state->lastValue; }
            };
            template<typename T> class Outlet {
            public:
                std::shared_ptr<OutletState<T>> _state;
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
                void onUpdate(std::function<void(const T&)> cb) {
                    auto in = new Inlet<T>();
                    in->onUpdate(cb);
                    this->connect(*in);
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
            struct VisionDetection {
                std::string label; float confidence; float x, y, width, height;
                VisionDetection() {}
                VisionDetection(std::string l, float c, float _x, float _y, float _w, float _h)
                    : label(l), confidence(c), x(_x), y(_y), width(_w), height(_h) {}
            };

            class Model : public Distributed::BaseUnit {
            private:
                std::unique_ptr<Ort::Session> session;
                Ort::Env env;
                std::vector<const char*> inputNames;
                std::vector<const char*> outputNames;
                
                // YOLO specific
                const int numClasses = 20; // VOC classes for TinyYOLOv2
                const std::vector<std::string> classNames = {
                    "aeroplane", "bicycle", "bird", "boat", "bottle", "bus", "car", "cat", "chair", "cow",
                    "diningtable", "dog", "horse", "motorbike", "person", "pottedplant", "sheep", "sofa", "train", "tvmonitor"
                };
                const std::vector<float> anchors = {1.08f, 1.19f, 3.42f, 4.41f, 6.63f, 11.38f, 9.42f, 5.11f, 16.62f, 10.52f};

            public:
                Dataflow::Inlet<Vision::Image> input;
                Dataflow::Outlet<std::vector<VisionDetection>> detections;

                Model(std::string path = "") : BaseUnit("Model"), env(ORT_LOGGING_LEVEL_WARNING, "HorizonVision") {
                    if (!path.empty()) {
                        try {
                            Ort::SessionOptions sessionOptions;
                            session = std::make_unique<Ort::Session>(env, path.c_str(), sessionOptions);
                            IO::Console::Log("ONNX Model Loaded: " + path, IO::Console::Colors::Cyan);
                            Ort::AllocatorWithDefaultOptions allocator;
                            for (size_t i = 0; i < session->GetInputCount(); i++) {
                                auto name = session->GetInputNameAllocated(i, allocator);
                                inputNames.push_back(strdup(name.get()));
                            }
                            for (size_t i = 0; i < session->GetOutputCount(); i++) {
                                auto name = session->GetOutputNameAllocated(i, allocator);
                                outputNames.push_back(strdup(name.get()));
                            }
                        } catch (...) {}
                    }
                    input.onUpdate([this](const Vision::Image& img) { this->runInference(img); });
                }
                
                inline float sigmoid(float x) { return 1.0f / (1.0f + exp(-x)); }
                
                void runInference(const Vision::Image& img) {
                    if (!session || img.data.empty()) return;
                    try {
                        int64_t W = img.width, H = img.height;
                        std::vector<int64_t> inputDims = {1, 3, H, W};
                        std::vector<float> inputTensorValues(1 * 3 * H * W);
                        for (int i = 0; i < H * W; ++i) {
                            inputTensorValues[i] = img.data[i * 3] / 255.0f;
                            inputTensorValues[H * W + i] = img.data[i * 3 + 1] / 255.0f;
                            inputTensorValues[2 * H * W + i] = img.data[i * 3 + 2] / 255.0f;
                        }
                        Ort::MemoryInfo memoryInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
                        Ort::Value inputTensor = Ort::Value::CreateTensor<float>(memoryInfo, inputTensorValues.data(), inputTensorValues.size(), inputDims.data(), inputDims.size());
                        auto outputTensors = session->Run(Ort::RunOptions{nullptr}, inputNames.data(), &inputTensor, 1, outputNames.data(), outputNames.size());
                        
                        float* outputData = outputTensors[0].GetTensorMutableData<float>();
                        auto outputShape = outputTensors[0].GetTensorTypeAndShapeInfo().GetShape();
                        
                        // TinyYOLOv2 Output: [1, 125, 13, 13]
                        // 125 = 5 anchors * (5 coords + 20 classes)
                        int gridH = 13, gridW = 13;
                        int numAnchors = 5;
                        std::vector<VisionDetection> res;
                        
                        float maxConfidenceSeen = 0.0f;
                        for (int y = 0; y < gridH; ++y) {
                            for (int x = 0; x < gridW; ++x) {
                                for (int a = 0; a < numAnchors; ++a) {
                                    // Try alternate indexing: [1, 13, 13, 125]
                                    int offset = (y * gridW + x) * numAnchors * (5 + numClasses) + a * (5 + numClasses);
                                    
                                    float confidence = sigmoid(outputData[offset + 4]);
                                    if (confidence > maxConfidenceSeen) maxConfidenceSeen = confidence;
                                    if (confidence < 0.1f) continue;
                                    
                                    float tx = outputData[offset + 0];
                                    float ty = outputData[offset + 1];
                                    float tw = outputData[offset + 2];
                                    float th = outputData[offset + 3];
                                    
                                    // Softmax on classes
                                    int bestClass = -1;
                                    float maxProb = 0.0f;
                                    for (int c = 0; c < numClasses; ++c) {
                                        float prob = outputData[offset + 5 + c];
                                        if (prob > maxProb) { maxProb = prob; bestClass = c; }
                                    }
                                    
                                    float finalScore = confidence * maxProb;
                                    if (finalScore < 0.2f) continue;
                                    
                                    float cx = (x + sigmoid(tx)) / gridW;
                                    float cy = (y + sigmoid(ty)) / gridH;
                                    float cw = (exp(tw) * anchors[a * 2]) / gridW;
                                    float ch = (exp(th) * anchors[a * 2 + 1]) / gridH;
                                    
                                    res.push_back(VisionDetection(
                                        classNames[bestClass], finalScore,
                                        cx - cw/2.0f, cy - ch/2.0f, cw, ch
                                    ));
                                }
                            }
                        }
                        static int frameCount = 0;
                        if (frameCount++ % 30 == 0) {
                            IO::Console::Log("Inference pass. Max confidence: " + std::to_string(maxConfidenceSeen), IO::Console::Colors::Grey);
                        }
                        detections = res;
                    } catch (...) {}
                }
                ~Model() { for (auto n : inputNames) free((void*)n); for (auto n : outputNames) free((void*)n); }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };
        }

        namespace Devices {
            inline std::vector<std::string> FindDevices() {
                std::vector<std::string> devices;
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
                        int fd = open(devicePath.c_str(), O_RDWR);
                        if (fd == -1) { runSimulation(); return; }
                        v4l2_format fmt = {0}; fmt.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                        fmt.fmt.pix.width = 640; fmt.fmt.pix.height = 480; fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_YUYV;
                        if (ioctl(fd, VIDIOC_S_FMT, &fmt) == -1) { close(fd); runSimulation(); return; }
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
                        while (active) {
                            v4l2_buffer buf = {0}; buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE; buf.memory = V4L2_MEMORY_MMAP;
                            if (ioctl(fd, VIDIOC_DQBUF, &buf) != -1) {
                                Vision::Image img; img.width = 640; img.height = 480; img.data.resize(img.width * img.height * 3);
                                unsigned char* src = (unsigned char*)buffers[buf.index].start;
                                unsigned char* dst = img.data.data();
                                for (int i = 0, j = 0; i < img.width * img.height * 2; i += 4, j += 6) {
                                    int y0 = src[i], u = src[i+1] - 128, y1 = src[i+2], v = src[i+3] - 128;
                                    auto clamp = [](double v) { return (unsigned char)(v < 0 ? 0 : (v > 255 ? 255 : v)); };
                                    dst[j] = clamp(y0 + 1.402 * v); dst[j+1] = clamp(y0 - 0.344136 * u - 0.714136 * v); dst[j+2] = clamp(y0 + 1.772 * u);
                                    dst[j+3] = clamp(y1 + 1.402 * v); dst[j+4] = clamp(y1 - 0.344136 * u - 0.714136 * v); dst[j+5] = clamp(y1 + 1.772 * u);
                                }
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
                        Vision::Image img; img.width = 320; img.height = 240; img.data.resize(img.width * img.height * 3);
                        static int f = 0; f += 5;
                        for(int i=0; i<img.data.size(); ++i) img.data[i] = (i + f) % 256;
                        stream = img; std::this_thread::sleep_for(std::chrono::milliseconds(33));
                    }
                }
                ~Camera() { active = false; if (pumpThread.joinable()) pumpThread.join(); }
                void wait() {} void kill() { active = false; }
                void dispatchNotify(const std::string&, const std::string&) override {}
            };
            inline Camera* GetCamera(std::string id) { auto c = new Camera(id); c->unitName = "Camera:" + id; return c; }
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
