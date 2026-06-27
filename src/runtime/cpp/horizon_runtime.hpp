#pragma once

#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_STATIC
#include "stb_image.h"

#include <iostream>
#include <cstdlib>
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
#include <sys/un.h>
#include <sys/mman.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <poll.h>
#include <fcntl.h>
#include <termios.h>
#include <cstring>
#include <ifaddrs.h>
#include <net/if.h>
#include <chrono>
#include <netdb.h>
#include <complex>
#include <future>
#include <optional>
#include <cstdint>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <sys/ioctl.h>
#ifdef __linux__
#include <linux/videodev2.h>
#endif
#include <cmath>

#ifdef __APPLE__
#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>

@interface MacCameraGrabber : NSObject<AVCaptureVideoDataOutputSampleBufferDelegate> {
    AVCaptureSession* _session;
    uint8_t* _rgbBuffer;
    std::mutex _mutex;
    std::atomic<bool> _newFrame;
    int _width;
    int _height;
    BOOL _hasCamera;
}
- (BOOL)hasCamera;
- (void)start;
- (void)stop;
- (bool)getFrame:(uint8_t*)dest;
@end

@implementation MacCameraGrabber
- (instancetype)init {
    self = [super init];
    if (self) {
        _width = 640;
        _height = 480;
        _rgbBuffer = (uint8_t*)malloc(_width * _height * 3);
        _newFrame = false;
        _hasCamera = NO;
        [self setupSession];
    }
    return self;
}

- (BOOL)hasCamera {
    return _hasCamera;
}

- (void)setupSession {
    _session = [[AVCaptureSession alloc] init];
    _session.sessionPreset = AVCaptureSessionPreset640x480;
    
    AVCaptureDevice* device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
    if (!device) return;
    
    NSError* error = nil;
    AVCaptureDeviceInput* input = [AVCaptureDeviceInput deviceInputWithDevice:device error:&error];
    if (!input) return;
    
    [_session addInput:input];
    
    AVCaptureVideoDataOutput* output = [[AVCaptureVideoDataOutput alloc] init];
    [output setSampleBufferDelegate:self queue:dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_HIGH, 0)];
    output.videoSettings = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA)};
    [_session addOutput:output];
    _hasCamera = YES;
}

- (void)start {
    [_session startRunning];
}

- (void)stop {
    [_session stopRunning];
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer fromConnection:(AVCaptureConnection *)connection {
    CVImageBufferRef imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer);
    CVPixelBufferLockBaseAddress(imageBuffer, 0);
    
    uint8_t* baseAddress = (uint8_t*)CVPixelBufferGetBaseAddress(imageBuffer);
    int bytesPerRow = CVPixelBufferGetBytesPerRow(imageBuffer);
    int width = CVPixelBufferGetWidth(imageBuffer);
    int height = CVPixelBufferGetHeight(imageBuffer);
    
    {
        std::lock_guard<std::mutex> lock(_mutex);
        for (int y = 0; y < height; ++y) {
            uint8_t* srcRow = baseAddress + y * bytesPerRow;
            uint8_t* dstRow = _rgbBuffer + y * width * 3;
            for (int x = 0; x < width; ++x) {
                dstRow[x * 3] = srcRow[x * 4 + 2];     // R
                dstRow[x * 3 + 1] = srcRow[x * 4 + 1]; // G
                dstRow[x * 3 + 2] = srcRow[x * 4];     // B
            }
        }
        _newFrame = true;
    }
    
    CVPixelBufferUnlockBaseAddress(imageBuffer, 0);
}

- (bool)getFrame:(uint8_t*)dest {
    std::lock_guard<std::mutex> lock(_mutex);
    if (_newFrame) {
        memcpy(dest, _rgbBuffer, _width * _height * 3);
        _newFrame = false;
        return true;
    }
    return false;
}

- (void)dealloc {
    [_session stopRunning];
    free(_rgbBuffer);
    [super dealloc];
}
@end
#endif

namespace Horizon {
    template<typename T> inline T horizon_from_string(const std::string& s);
    template<typename T> std::string horizon_to_string(const T& val);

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
        static HorizonList<T> alloc(size_t size) {
            return HorizonList<T>(size);
        }

        void append(const T& val) { this->push_back(val); }
        void remove(const T& val) { auto it = std::find(this->begin(), this->end(), val); if (it != this->end()) this->erase(it); }
        void removeAt(size_t index) { if (index < this->size()) this->erase(this->begin() + index); }
        bool contains(const T& val) const { return std::find(this->begin(), this->end(), val) != this->end(); }
        void sort() { std::sort(this->begin(), this->end()); }

        HorizonList<T> slice(int _start = -1000000, int _stop = -1000000, int step = 1) const {
            HorizonList<T> result;
            int n = (int)this->size();
            if (n == 0) return result;

            int start = _start;
            int stop = _stop;

            if (step > 0) {
                if (start == -1000000) start = 0;
                else if (start < 0) start += n;
                if (stop == -1000000 || stop == 2147483647) stop = n;
                else if (stop < 0) stop += n;
                
                if (start < 0) start = 0;
                for (int i = start; i < stop; i += step) {
                    if (i >= 0 && i < n) result.push_back((*this)[i]);
                }
            } else if (step < 0) {
                if (start == -1000000) start = n - 1;
                else if (start < 0) start += n;
                if (stop == -1000000 || stop == 2147483647) stop = -1;
                else if (stop < 0) stop += n;
                
                if (start >= n) start = n - 1;
                for (int i = start; i > stop; i += step) {
                    if (i >= 0 && i < n) result.push_back((*this)[i]);
                }
            }
            return result;
        }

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
        namespace Math {
            static constexpr double pi = 3.14159265358979323846;
            static constexpr double e = 2.71828182845904523536;

            inline double exp(double x) {
                return std::exp(x);
            }
            inline double sin(double x) {
                return std::sin(x);
            }
            inline double cos(double x) {
                return std::cos(x);
            }
            inline double sqrt(double x) {
                return std::sqrt(x);
            }

            template<typename T>
            struct Quaternion {
                T w, x, y, z;
                Quaternion(T w=1, T x=0, T y=0, T z=0) : w(w), x(x), y(y), z(z) {}
                std::string toString() const {
                    std::stringstream ss;
                    ss << "quat(" << w << ", " << x << ", " << y << ", " << z << ")";
                    return ss.str();
                }
            };

            namespace Linalg {
                struct Vector2 {
                    float x = 0.0f;
                    float y = 0.0f;

                    Vector2() = default;
                    Vector2(float x, float y) : x(x), y(y) {}

                    std::string toString() const {
                        std::stringstream ss;
                        ss << "Vector2(" << x << ", " << y << ")";
                        return ss.str();
                    }
                };

                struct Vector {
                    std::vector<double> data;

                    Vector() = default;
                    Vector(size_t size) : data(size, 0.0) {}
                    Vector(std::initializer_list<double> list) : data(list) {}
                    Vector(const std::vector<double>& v) : data(v) {}

                    size_t size() const { return data.size(); }
                    double get(size_t i) const { return data.at(i); }
                    void set(size_t i, double val) { data.at(i) = val; }

                    double& operator[](size_t i) { return data[i]; }
                    const double& operator[](size_t i) const { return data[i]; }

                    void sort() {
                        std::sort(data.begin(), data.end());
                    }

                    std::string toString() const {
                        std::stringstream ss;
                        ss << "Vector[";
                        for (size_t i = 0; i < data.size(); ++i) {
                            ss << data[i] << (i + 1 == data.size() ? "" : ", ");
                        }
                        ss << "]";
                        return ss.str();
                    }
                };

                struct Matrix {
                    size_t rows = 0;
                    size_t cols = 0;
                    std::vector<double> data;

                    Matrix() = default;
                    Matrix(size_t r, size_t c) : rows(r), cols(c), data(r * c, 0.0) {}
                    Matrix(size_t r, size_t c, const std::vector<double>& d) : rows(r), cols(c), data(d) {}

                    size_t getRows() const { return rows; }
                    size_t getCols() const { return cols; }
                    double get(size_t r, size_t c) const { return data.at(r * cols + c); }
                    void set(size_t r, size_t c, double val) { data.at(r * cols + c) = val; }

                    double& operator()(size_t r, size_t c) { return data[r * cols + c]; }
                    const double& operator()(size_t r, size_t c) const { return data[r * cols + c]; }

                    std::string toString() const {
                        std::stringstream ss;
                        ss << "Matrix(" << rows << "x" << cols << ")[\n";
                        for (size_t i = 0; i < rows; ++i) {
                            ss << "  [";
                            for (size_t j = 0; j < cols; ++j) {
                                ss << get(i, j) << (j + 1 == cols ? "" : ", ");
                            }
                            ss << "]" << (i + 1 == rows ? "" : ",\n");
                        }
                        ss << "\n]";
                        return ss.str();
                    }
                };

                struct EigsResult {
                    Vector values;
                    Matrix vectors;

                    std::string toString() const {
                        return "EigsResult(values=" + values.toString() + ")";
                    }
                };

                inline EigsResult Eigs(const Matrix& A_in) {
                    size_t n = A_in.rows;
                    Matrix A = A_in;
                    // Symmetrize
                    for (size_t i = 0; i < n; ++i) {
                        for (size_t j = i + 1; j < n; ++j) {
                            double val = 0.5 * (A(i, j) + A(j, i));
                            A(i, j) = val;
                            A(j, i) = val;
                        }
                    }

                    Matrix V(n, n);
                    for (size_t i = 0; i < n; ++i) {
                        V(i, i) = 1.0;
                    }

                    int max_sweeps = 50;
                    double eps = 1e-15;

                    for (int sweep = 0; sweep < max_sweeps; ++sweep) {
                        double sum = 0.0;
                        for (size_t i = 0; i < n; ++i) {
                            for (size_t j = i + 1; j < n; ++j) {
                                sum += std::abs(A(i, j));
                            }
                        }
                        if (sum < eps) {
                            break; // Converged!
                        }

                        double thresh = (sweep < 3) ? 0.2 * sum / (n * n) : 0.0;

                        for (size_t p = 0; p < n; ++p) {
                            for (size_t q = p + 1; q < n; ++q) {
                                double apq = A(p, q);
                                double abs_apq = std::abs(apq);
                                if (sweep > 3 && abs_apq < eps) {
                                    A(p, q) = 0.0;
                                    A(q, p) = 0.0;
                                    continue;
                                }
                                if (abs_apq < thresh) {
                                    continue;
                                }

                                double app = A(p, p);
                                double aqq = A(q, q);
                                double diff = aqq - app;
                                double t;
                                if (std::abs(diff) < eps) {
                                    t = (apq > 0) ? 1.0 : -1.0;
                                } else {
                                    double phi = 0.5 * diff / apq;
                                    t = 1.0 / (std::abs(phi) + std::sqrt(1.0 + phi * phi));
                                    if (phi < 0.0) t = -t;
                                }

                                double c = 1.0 / std::sqrt(1.0 + t * t);
                                double s = t * c;
                                double tau = s / (1.0 + c);

                                A(p, p) = app - t * apq;
                                A(q, q) = aqq + t * apq;
                                A(p, q) = 0.0;
                                A(q, p) = 0.0;

                                for (size_t i = 0; i < n; ++i) {
                                    if (i != p && i != q) {
                                        double aip = A(i, p);
                                        double aiq = A(i, q);
                                        A(i, p) = aip - s * (aiq + tau * aip);
                                        A(p, i) = A(i, p);
                                        A(i, q) = aiq + s * (aip - tau * aiq);
                                        A(q, i) = A(i, q);
                                    }
                                }

                                for (size_t i = 0; i < n; ++i) {
                                    double vip = V(i, p);
                                    double viq = V(i, q);
                                    V(i, p) = vip - s * (viq + tau * vip);
                                    V(i, q) = viq + s * (vip - tau * viq);
                                }
                            }
                        }
                    }

                    Vector eigenvalues(n);
                    for (size_t i = 0; i < n; ++i) {
                        eigenvalues[i] = A(i, i);
                    }

                    return { eigenvalues, V };
                }
            }
        }

        struct Type {
            std::string name;
            Type(std::string n = "unknown") : name(n) {}
            bool operator==(const Type& other) const { return name == other.name; }
            bool operator!=(const Type& other) const { return name != other.name; }
            std::string toString() const { return name; }
        };

        class Exception : public std::exception {
        protected:
            std::string message;
        public:
            Exception(std::string msg = "Horizon System Exception") : message(msg) {}
            virtual const char* what() const noexcept override { return message.c_str(); }
            std::string get_message() const { return message; }
            virtual void raise() const { throw *this; }
        };

        class RuntimeException : public Exception {
        public:
            RuntimeException(std::string msg = "Runtime Error") : Exception(msg) {}
            void raise() const override { throw *this; }
        };

        class ValueError : public Exception {
        public:
            ValueError(std::string msg = "Value Error") : Exception(msg) {}
            void raise() const override { throw *this; }
        };

        class NetworkException : public Exception {
        public:
            NetworkException(std::string msg = "Network Error") : Exception(msg) {}
            void raise() const override { throw *this; }
        };

        class NullReferenceException : public Exception {
        public:
            NullReferenceException(std::string msg = "Null Reference Access") : Exception(msg) {}
            void raise() const override { throw *this; }
        };

        class ArithmeticException : public Exception {
        public:
            ArithmeticException(std::string msg = "Arithmetic Error") : Exception(msg) {}
            void raise() const override { throw *this; }
        };

        class ExceptionEngine {
        public:
            struct Handler {
                std::string typeName;
                std::function<void(const Exception&)> func;
            };

            static void raise(const Exception& e) {
                e.raise();
            }

            static void run(std::function<void()> body, HorizonList<std::string> typeNames, HorizonList<std::function<void(const Exception&)>> handlers, std::function<void()> final_block = nullptr) {
                struct FinallyRunner {
                    std::function<void()> f;
                    FinallyRunner(std::function<void()> f) : f(f) {}
                    ~FinallyRunner() { if (f) f(); }
                } runner(final_block);

                try {
                    body();
                } catch (const Exception& e) {
                    bool handled = false;
                    for (size_t i = 0; i < handlers.size(); ++i) {
                        std::string targetType = typeNames[i];
                        bool match = false;
                        
                        if (targetType == "Exception") match = true;
                        else if (targetType == "RuntimeException" && dynamic_cast<const RuntimeException*>(&e)) match = true;
                        else if (targetType == "ValueError" && dynamic_cast<const ValueError*>(&e)) match = true;
                        else if (targetType == "NetworkException" && dynamic_cast<const NetworkException*>(&e)) match = true;
                        else if (targetType == "NullReferenceException" && dynamic_cast<const NullReferenceException*>(&e)) match = true;
                        else if (targetType == "ArithmeticException" && dynamic_cast<const ArithmeticException*>(&e)) match = true;
                        
                        if (match) {
                            handlers[i](e);
                            handled = true;
                            break;
                        }
                    }
                    if (!handled) throw;
                } catch (const std::exception& e) {
                    throw RuntimeException(e.what());
                } catch (...) {
                    throw;
                }
            }
        };

        static ExceptionEngine __horizon_exception_engine;

        struct Signal {};

        inline thread_local std::atomic<bool>* current_abort_flag = nullptr;


        template<typename T>
        inline T* check_null(T* ptr, const std::string& memberName) {
            if (!ptr) __horizon_exception_engine.raise(NullReferenceException("Accessing member '" + memberName + "' of null"));
            return ptr;
        }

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

        class StateChangeException : public std::exception {
        public:
            const char* what() const noexcept override { return "StateChange"; }
        };

        template<typename T, typename U, typename S>
        auto await_future(std::future<T>& f, U* unit, const S& requested_state) {
            if constexpr (std::is_void_v<T>) {
                while (f.wait_for(std::chrono::milliseconds(50)) != std::future_status::ready) {
                    if (unit->_is_killed || !requested_state.empty()) {
                        throw StateChangeException();
                    }
                }
                f.get();
                if (unit->_is_killed || !requested_state.empty()) {
                    throw StateChangeException();
                }
            } else {
                while (f.wait_for(std::chrono::milliseconds(50)) != std::future_status::ready) {
                    if (unit->_is_killed || !requested_state.empty()) {
                        throw StateChangeException();
                    }
                }
                T res = f.get();
                if (unit->_is_killed || !requested_state.empty()) {
                    throw StateChangeException();
                }
                return res;
            }
        }

        template<typename T, typename U, typename S>
        auto await_future(std::future<T>&& f, U* unit, const S& requested_state) {
            return await_future(f, unit, requested_state);
        }

        namespace Async {
            struct DelayFuture { 
                float seconds; 
                operator std::future<void>() const;
                void get() const {
                    auto end = std::chrono::steady_clock::now() + std::chrono::duration<float>(seconds);
                    while (std::chrono::steady_clock::now() < end) {
                        if (current_abort_flag && current_abort_flag->load()) return;
                        std::this_thread::sleep_for(std::chrono::milliseconds(10));
                    }
                }
            };
        }

        template<typename T, typename U, typename S>
        T await_future(T&& val, U* unit, const S& requested_state) {
            if (unit->_is_killed || !requested_state.empty()) {
                throw StateChangeException();
            }
            return std::forward<T>(val);
        }

        template<typename U, typename S>
        void await_future(Async::DelayFuture f, U* unit, const S& requested_state) {
            auto start = std::chrono::steady_clock::now();
            auto end = start + std::chrono::duration<float>(f.seconds);
            auto& ctx = unit->_interrupt_ctx;
            std::unique_lock<std::mutex> lock(ctx.mtx);
            while (std::chrono::steady_clock::now() < end) {
                if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                    throw StateChangeException();
                }
                auto now = std::chrono::steady_clock::now();
                if (now >= end) break;
                ctx.cv.wait_until(lock, end);
            }
            if (unit->_is_killed || !requested_state.empty()) {
                throw StateChangeException();
            }
        }

        // ─── Async Join (&&) ────────────────────────────────────────────────────
        // Polls all futures concurrently until ALL are ready, then returns a tuple.
        // Respects unit kill/state-change interrupts.

        namespace _detail {
            // Check if all futures in a tuple are ready
            template<typename Tuple, std::size_t... I>
            bool all_ready(Tuple& futs, std::index_sequence<I...>) {
                return (... && (std::get<I>(futs).wait_for(std::chrono::milliseconds(0)) == std::future_status::ready));
            }

            // Collect results from all futures into a tuple.
            // Void futures become VoidResult{} in the tuple.
            struct VoidResult {};

            template<typename F>
            auto get_one(F& f) {
                using T = decltype(f.get());
                if constexpr (std::is_void_v<T>) {
                    f.get();
                    return VoidResult{};
                } else {
                    return f.get();
                }
            }

            template<typename Tuple, std::size_t... I>
            auto collect_results(Tuple& futs, std::index_sequence<I...>) {
                return std::make_tuple(get_one(std::get<I>(futs))...);
            }

            // Check if any future in a tuple is ready, return its index (-1 if none)
            template<typename Tuple, std::size_t... I>
            int any_ready(Tuple& futs, std::index_sequence<I...>) {
                int idx = -1;
                bool found = false;
                (((!found && std::get<I>(futs).wait_for(std::chrono::milliseconds(0)) == std::future_status::ready)
                    ? (idx = (int)I, found = true, true) : false), ...);
                return idx;
            }

            template<typename T> struct is_future : std::false_type {};
            template<typename T> struct is_future<std::future<T>> : std::true_type {};
            template<typename T> constexpr bool is_future_v = is_future<T>::value;

            template<typename T, typename = void> struct is_waitable : std::false_type {};
            template<typename T> struct is_waitable<T, std::void_t<decltype(std::declval<T>().get())>> : std::true_type {};
            template<typename T> constexpr bool is_waitable_v = is_waitable<T>::value;
        }

        // ─── Async Composition Helpers ───────────────────────────────────────────
        // Helper: convert any awaitable to a std::future<R>.
        // For std::future<R>, moves it as-is.
        // For DelayFuture and other types with .get(), wraps them in std::async.

        template<typename F>
        auto _to_future(F&& f, std::shared_ptr<std::atomic<bool>> abort_flag = nullptr) {
            using T = std::decay_t<F>;
            
            // Case 1: Already a std::future
            if constexpr (_detail::is_future_v<T>) {
                return std::forward<F>(f);
            }
            // Case 2: DelayFuture
            else if constexpr (std::is_same_v<T, Async::DelayFuture>) {
                Async::DelayFuture df = f;
                std::promise<void> prom;
                auto fut = prom.get_future();
                std::thread([df, prom = std::move(prom), abort_flag]() mutable {
                    if (abort_flag) current_abort_flag = abort_flag.get();
                    try { df.get(); prom.set_value(); } catch (...) { prom.set_exception(std::current_exception()); }
                    current_abort_flag = nullptr;
                }).detach();
                return fut;
            }
            // Case 3: Signal (already ready)
            else if constexpr (std::is_same_v<T, Signal>) {
                std::promise<void> prom;
                prom.set_value();
                return prom.get_future();
            }
            // Case 4: Invocable (lambda/function)
            else if constexpr (std::is_invocable_v<T>) {
                using R = std::invoke_result_t<T>;
                if constexpr (_detail::is_waitable_v<R>) {
                    using UR = decltype(std::declval<R>().get());
                    if constexpr (std::is_void_v<UR>) {
                        std::promise<void> prom;
                        auto fut = prom.get_future();
                        std::thread([f = std::forward<F>(f), prom = std::move(prom), abort_flag]() mutable {
                            if (abort_flag) current_abort_flag = abort_flag.get();
                            try { f().get(); prom.set_value(); } catch (...) { prom.set_exception(std::current_exception()); }
                            current_abort_flag = nullptr;
                        }).detach();
                        return fut;
                    } else {
                        std::promise<UR> prom;
                        auto fut = prom.get_future();
                        std::thread([f = std::forward<F>(f), prom = std::move(prom), abort_flag]() mutable {
                            if (abort_flag) current_abort_flag = abort_flag.get();
                            try { prom.set_value(f().get()); } catch (...) { prom.set_exception(std::current_exception()); }
                            current_abort_flag = nullptr;
                        }).detach();
                        return fut;
                    }
                } else if constexpr (std::is_void_v<R> || std::is_same_v<R, Signal>) {
                    std::promise<void> prom;
                    auto fut = prom.get_future();
                    std::thread([f = std::forward<F>(f), prom = std::move(prom), abort_flag]() mutable {
                        if (abort_flag) current_abort_flag = abort_flag.get();
                        try { f(); prom.set_value(); } catch (...) { prom.set_exception(std::current_exception()); }
                        current_abort_flag = nullptr;
                    }).detach();
                    return fut;
                } else {
                    std::promise<R> prom;
                    auto fut = prom.get_future();
                    std::thread([f = std::forward<F>(f), prom = std::move(prom), abort_flag]() mutable {
                        if (abort_flag) current_abort_flag = abort_flag.get();
                        try { prom.set_value(f()); } catch (...) { prom.set_exception(std::current_exception()); }
                        current_abort_flag = nullptr;
                    }).detach();
                    return fut;
                }
            }
            // Case 5: Direct value (already ready)
            else {
                std::promise<T> prom;
                prom.set_value(std::forward<F>(f));
                return prom.get_future();
            }
        }

        // await_join: start ALL futures concurrently, wait until ALL complete, return std::tuple of results.
        template<typename U, typename S, typename... Futures>
        auto await_join(U* unit, const S& requested_state, Futures&&... futures) {
            // Convert all operands to std::future
            auto futs = std::make_tuple(_to_future(std::forward<Futures>(futures))...);
            constexpr auto N = sizeof...(Futures);
            while (true) {
                if (unit->_is_killed || !requested_state.empty()) throw StateChangeException();
                if (_detail::all_ready(futs, std::make_index_sequence<N>{})) {
                    return _detail::collect_results(futs, std::make_index_sequence<N>{});
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
            }
        }

        // await_race: start ALL futures concurrently, wait until FIRST completes, return its result.
        template<typename U, typename S, typename F, typename... Rest>
        auto await_race(U* unit, const S& requested_state, F&& first, Rest&&... rest) {
            auto abort_flag = std::make_shared<std::atomic<bool>>(false);
            auto futs = std::make_tuple(_to_future(std::forward<F>(first), abort_flag), _to_future(std::forward<Rest>(rest), abort_flag)...);
            constexpr auto N = 1 + sizeof...(Rest);
            using ReturnType = decltype(std::get<0>(futs).get());

            while (true) {
                if (unit->_is_killed || !requested_state.empty()) {
                    abort_flag->store(true);
                    throw StateChangeException();
                }
                int idx = _detail::any_ready(futs, std::make_index_sequence<N>{});
                if (idx >= 0) {
                    abort_flag->store(true);
                    if constexpr (std::is_void_v<ReturnType>) {
                        std::size_t i = 0;
                        auto try_get = [&](auto& f) {
                            if ((int)i == idx) f.get();
                            ++i;
                        };
                        std::apply([&](auto&... fs) { (try_get(fs), ...); }, futs);
                        return;
                    } else {
                        std::optional<ReturnType> result;
                        std::size_t i = 0;
                        auto try_get = [&](auto& f) {
                            if ((int)i == idx) {
                                if constexpr (std::is_convertible_v<decltype(f.get()), ReturnType>) {
                                    result = f.get();
                                } else {
                                    f.get();
                                }
                            }
                            ++i;
                        };
                        std::apply([&](auto&... fs) { (try_get(fs), ...); }, futs);
                        if (result) return *result;
                        return ReturnType{};
                    }
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
            }
        }

        namespace Distributed {
            struct AppDescriptor {
                std::string id;
                std::string uuid;
                HorizonList<std::string> ports;
                std::vector<std::string> groups;
            };

            struct GroupMatcher {
                static bool match(const std::string& pattern, const std::string& group) {
                    if (pattern == "*" || group == "*") return true;
                    if (pattern.back() == '*') {
                        std::string prefix = pattern.substr(0, pattern.size() - 1);
                        return group.compare(0, prefix.size(), prefix) == 0;
                    }
                    return pattern == group;
                }

                static bool matchAny(const std::vector<std::string>& patterns, const std::vector<std::string>& groups) {
                    for (auto& p : patterns) {
                        for (auto& g : groups) {
                            if (match(p, g)) return true;
                        }
                    }
                    return false;
                }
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
                std::mutex _threads_mtx;

                BaseUnit(std::string name) : unitName(name) { uuid = UUID::generate(); }
                virtual ~BaseUnit() { kill(); }
                virtual Type getType() const { return Type(unitName); }

                static BaseUnit* current() { return current_unit; }

                void wait() {
                    while (true) {
                        std::thread t;
                        {
                            std::lock_guard<std::mutex> lock(_threads_mtx);
                            auto it = std::find_if(_threads.begin(), _threads.end(), [](auto& thread){ return thread.joinable(); });
                            if (it == _threads.end()) break;
                            t = std::move(*it);
                            _threads.erase(it);
                        }
                        if (t.joinable()) t.join();
                    }
                }
                void kill();

                virtual void dispatchNotify(const std::string& method, const std::string& payload) = 0;
                virtual std::string dispatchRequest(const std::string& method, const std::string& payload) { return ""; }
                virtual BaseUnit* _start_behavior() { return this; }
                virtual void draw(Display* d, ::Window w, GC gc) {}
                virtual void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) { draw(d, w, gc); }
                virtual void handleMousePress(int mx, int my) {}
                virtual void handleMouseDrag(int mx, int my) {}
                virtual void handleMouseRelease(int mx, int my) {}
                virtual System::Math::Linalg::Vector2 getPosition() const { return System::Math::Linalg::Vector2(0.0f, 0.0f); }
            };

            class Registry {
            public:
                static Registry& get() { static Registry r; return r; }
                std::unordered_map<std::string, BaseUnit*> instances;
                std::mutex mtx;
                void registerInstance(BaseUnit* u) { std::lock_guard<std::mutex> lock(mtx); instances[u->uuid] = u; }
                void unregisterInstance(BaseUnit* u) { std::lock_guard<std::mutex> lock(mtx); instances.erase(u->uuid); }
            };

            // ─── Transport Interface ─────────────────────────────────────────
            // Abstract interface for message-passing backends.
            // Swappable backend (UDP Multicast vs Secure Local Broker).

            class DiscoveryManager; // forward declaration

            class Transport {
            public:
                virtual ~Transport() = default;

                // Initialize the transport with a back-pointer to the DiscoveryManager
                // that owns the shared state (appId, groups, remoteApps).
                virtual void init(DiscoveryManager* dm) = 0;

                // Shut down the transport (stop threads, close sockets, etc.)
                virtual void shutdown() = 0;

                // Send a broadcast message to all compatible apps on the network.
                virtual void broadcast(const std::string& unitType, const std::string& method,
                                      const std::string& payload, const std::string& group = "") = 0;

                // Send a direct message to a specific app.
                virtual void sendNotify(const std::string& targetAppId, const std::string& method,
                                       const std::string& payload, const std::string& group = "") = 0;

                // Send an RPC request.
                virtual void sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                         const std::string& payload, const std::string& group = "") = 0;

                // Notify transport that dynamic groups have changed (e.g. CLI attach).
                virtual void updateGroups() = 0;
            };

            // ─── MulticastTransport ──────────────────────────────────────────
            // UDP multicast transport (the original DiscoveryManager I/O logic).
            // Reads/writes shared state via a back-pointer to DiscoveryManager.

            class MulticastTransport : public Transport {
                DiscoveryManager* _dm = nullptr;
                int sock = -1;
                std::thread listenThread;
                std::thread heartbeatThread;
                std::atomic<bool> active{false};

            public:
                void init(DiscoveryManager* dm) override;
                void shutdown() override;

                void broadcast(const std::string& unitType, const std::string& method,
                              const std::string& payload, const std::string& group = "") override;
                void sendNotify(const std::string& targetAppId, const std::string& method,
                               const std::string& payload, const std::string& group = "") override;
                void sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                 const std::string& payload, const std::string& group = "") override {}
                void updateGroups() override {}

            private:
                void sendPacket(const std::string& data);
                void heartbeatLoop();
                void listenLoop();
                void handlePacket(const std::string& pkt);
            };

            // ─── BrokerTransport ─────────────────────────────────────────────
            // Secure Local Broker client (Unix Domain Sockets).
            // Connects to /tmp/horizon_broker.sock. If broker is missing, logs warning and disables communication.

            class BrokerTransport : public Transport {
                DiscoveryManager* _dm = nullptr;
                int sock = -1;
                std::thread listenThread;
                std::atomic<bool> active{false};

            public:
                void init(DiscoveryManager* dm) override;
                void shutdown() override;

                void broadcast(const std::string& unitType, const std::string& method,
                              const std::string& payload, const std::string& group = "") override;
                void sendNotify(const std::string& targetAppId, const std::string& method,
                               const std::string& payload, const std::string& group = "") override;
                void sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                 const std::string& payload, const std::string& group = "") override;
                void updateGroups() override;

            private:
                void sendPacket(const std::string& data);
                void listenLoop();
                void handlePacket(const std::string& pkt);
            };

            class DiscoveryManager {
            public:
                static DiscoveryManager& get() { static DiscoveryManager dm; return dm; }

                std::mutex mtx;
                std::string localAppId = "local";
                std::string localUuid = UUID::generate();
                std::vector<std::string> attachedGroups;
                std::map<std::string, AppDescriptor> remoteApps;

                std::mutex rpcMtx;
                std::unordered_map<std::string, std::shared_ptr<std::promise<std::string>>> pendingRpcs;

                DiscoveryManager() {
                    _transport = std::make_unique<BrokerTransport>();
                    _transport->init(this);
                }

                ~DiscoveryManager() {
                    if (_transport) _transport->shutdown();
                }

                void attachGroup(const std::string& g) {
                    {
                        std::lock_guard<std::mutex> lock(mtx);
                        std::stringstream ss(g);
                        std::string segment;
                        while (std::getline(ss, segment, ',')) {
                            if (!segment.empty() && std::find(attachedGroups.begin(), attachedGroups.end(), segment) == attachedGroups.end()) {
                                attachedGroups.push_back(segment);
                            }
                        }
                    }
                    if (_transport) _transport->updateGroups();
                }

                void broadcast(const std::string& unitType, const std::string& method, const std::string& payload, const std::string& group = "") {
                    _transport->broadcast(unitType, method, payload, group);
                }

                void sendNotify(const std::string& targetAppId, const std::string& method, const std::string& payload, const std::string& group = "") {
                    _transport->sendNotify(targetAppId, method, payload, group);
                }

                void sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method, const std::string& payload, const std::string& group = "") {
                    _transport->sendRequest(reqId, targetAppId, method, payload, group);
                }

                void setTransport(std::unique_ptr<Transport> t) {
                    if (_transport) _transport->shutdown();
                    _transport = std::move(t);
                    _transport->init(this);
                }

            private:
                std::unique_ptr<Transport> _transport;
            };

            class RemoteLocator : public BaseUnit {
            public:
                std::string targetAppId;
                RemoteLocator(std::string appId) : BaseUnit("RemoteLocator"), targetAppId(appId) {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {
                    DiscoveryManager::get().sendNotify(targetAppId, method, payload);
                }
                std::string getTargetAppId() const { return targetAppId; }
            };

            class Node {
            public:
                static Node& get() { static Node inst; return inst; }
                BaseUnit* findInstances(const std::string& appId) { 
                    auto& dm = DiscoveryManager::get();
                    std::lock_guard<std::mutex> lock(dm.mtx);

                    // Check if local
                    if (dm.localAppId == appId) {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> rlock(reg.mtx);
                        if (!reg.instances.empty()) return reg.instances.begin()->second;
                    }

                    // Check remote apps for compatibility
                    for (auto& [uuid, remote] : dm.remoteApps) {
                        if (remote.id == appId) {
                            if (GroupMatcher::matchAny(dm.attachedGroups, remote.groups)) {
                                return new RemoteLocator(appId);
                            }
                        }
                    }
                    return nullptr;
                }
            };

            class NullTargetRPC : public std::runtime_error {
            public:
                NullTargetRPC() : std::runtime_error("NullTargetRPC: No target found for RPC call.") {}
            };

            class MultipleTargetRPC : public std::runtime_error {
            public:
                MultipleTargetRPC() : std::runtime_error("MultipleTargetRPC: Multiple target instances found for RPC call.") {}
            };

            inline std::string checkRpcTarget(BaseUnit* target) {
                if (!target) {
                    throw NullTargetRPC();
                }
                std::string targetAppId = "";
                auto* remote = dynamic_cast<RemoteLocator*>(target);
                if (remote) {
                    targetAppId = remote->getTargetAppId();
                } else {
                    targetAppId = target->appId;
                }
                if (targetAppId.empty()) {
                    throw NullTargetRPC();
                }
                auto& dm = DiscoveryManager::get();
                std::lock_guard<std::mutex> lock(dm.mtx);
                int count = 0;
                if (dm.localAppId == targetAppId) {
                    auto& reg = Registry::get();
                    std::lock_guard<std::mutex> regLock(reg.mtx);
                    for (auto& [uuid, bu] : reg.instances) {
                        if (bu && bu->appId == targetAppId) {
                            count++;
                        }
                    }
                }
                for (auto& [uuid, remoteApp] : dm.remoteApps) {
                    if (remoteApp.id == targetAppId) {
                        if (GroupMatcher::matchAny(dm.attachedGroups, remoteApp.groups)) {
                            count++;
                        }
                    }
                }
                if (count == 0) {
                    throw NullTargetRPC();
                }
                if (count > 1) {
                    throw MultipleTargetRPC();
                }
                return targetAppId;
            }

            template<typename ReturnType>
            inline std::future<ReturnType> makeRpcRequest(BaseUnit* target, const std::string& method, const std::string& payload) {
                std::string targetAppId = checkRpcTarget(target);
                auto& dm = DiscoveryManager::get();
                bool isLocal = false;
                BaseUnit* localUnit = nullptr;
                {
                    std::lock_guard<std::mutex> lock(dm.mtx);
                    if (dm.localAppId == targetAppId) {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->appId == targetAppId) {
                                localUnit = bu;
                                isLocal = true;
                                break;
                            }
                        }
                    }
                }
                auto promise = std::make_shared<std::promise<ReturnType>>();
                if (isLocal && localUnit) {
                    std::thread([promise, localUnit, method, payload]() {
                        try {
                            std::string resStr = localUnit->dispatchRequest(method, payload);
                            promise->set_value(Horizon::horizon_from_string<ReturnType>(resStr));
                        } catch (...) {
                            promise->set_exception(std::current_exception());
                        }
                    }).detach();
                    return promise->get_future();
                }
                std::string reqId = "RPC_" + UUID::generate();
                auto strPromise = std::make_shared<std::promise<std::string>>();
                {
                    std::lock_guard<std::mutex> lock(dm.rpcMtx);
                    dm.pendingRpcs[reqId] = strPromise;
                }
                dm.sendRequest(reqId, targetAppId, method, payload);
                auto strFuture = strPromise->get_future();
                std::thread([promise, strFuture = std::move(strFuture)]() mutable {
                    try {
                        std::string resStr = strFuture.get();
                        promise->set_value(Horizon::horizon_from_string<ReturnType>(resStr));
                    } catch (...) {
                        promise->set_exception(std::current_exception());
                    }
                }).detach();
                return promise->get_future();
            }

            inline void MulticastTransport::init(DiscoveryManager* dm) {
                _dm = dm;
                sock = socket(AF_INET, SOCK_DGRAM, 0);
                if (sock < 0) { perror("Discovery socket"); return; }

                int reuse = 1;
                if (setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse)) < 0) perror("SO_REUSEADDR");
                if (setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, &reuse, sizeof(reuse)) < 0) perror("SO_REUSEPORT");

                sockaddr_in addr = {0};
                addr.sin_family = AF_INET;
                addr.sin_port = htons(8888);
                addr.sin_addr.s_addr = INADDR_ANY;

                if (bind(sock, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
                    perror("Discovery bind");
                    return;
                }

                int loop = 1;
                if (setsockopt(sock, IPPROTO_IP, IP_MULTICAST_LOOP, &loop, sizeof(loop)) < 0) perror("IP_MULTICAST_LOOP");

                struct ip_mreq mreq;
                mreq.imr_multiaddr.s_addr = inet_addr("239.0.0.1");
                mreq.imr_interface.s_addr = htonl(INADDR_ANY);
                if (setsockopt(sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq)) < 0) perror("IP_ADD_MEMBERSHIP");

                active = true;
                listenThread = std::thread(&MulticastTransport::listenLoop, this);
                heartbeatThread = std::thread(&MulticastTransport::heartbeatLoop, this);
            }

            inline void MulticastTransport::shutdown() {
                active = false;
                if (sock >= 0) { close(sock); sock = -1; }
                if (listenThread.joinable()) listenThread.join();
                if (heartbeatThread.joinable()) heartbeatThread.join();
            }

            inline void MulticastTransport::broadcast(const std::string& unitType, const std::string& method,
                                                      const std::string& payload, const std::string& group) {
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = "*";
                    for (auto& g : _dm->attachedGroups) {
                        if (g != "*") { targetGroup = g; break; }
                    }
                }
                std::string msg = "MSG\v" + unitType + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void MulticastTransport::sendNotify(const std::string& targetAppId, const std::string& method,
                                                       const std::string& payload, const std::string& group) {
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = "*";
                    for (auto& g : _dm->attachedGroups) {
                        if (g != "*") { targetGroup = g; break; }
                    }
                }
                std::string msg = "DIRECT\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void MulticastTransport::sendPacket(const std::string& data) {
                sockaddr_in addr = {0};
                addr.sin_family = AF_INET;
                addr.sin_port = htons(8888);
                addr.sin_addr.s_addr = inet_addr("239.0.0.1");
                sendto(sock, data.c_str(), data.size(), 0, (struct sockaddr*)&addr, sizeof(addr));
            }

            inline void MulticastTransport::heartbeatLoop() {
                while (active) {
                    std::string gs = "";
                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        for (size_t i = 0; i < _dm->attachedGroups.size(); ++i) {
                            gs += _dm->attachedGroups[i] + (i == _dm->attachedGroups.size() - 1 ? "" : ",");
                        }
                    }
                    std::string pkt = "HEART\v" + _dm->localUuid + "\v" + _dm->localAppId + "\v" + gs;
                    sendPacket(pkt);
                    std::this_thread::sleep_for(std::chrono::seconds(1));
                }
            }

            inline void MulticastTransport::listenLoop() {
                char buf[4096];
                while (active) {
                    struct sockaddr_in from;
                    socklen_t fromlen = sizeof(from);
                    int n = recvfrom(sock, buf, sizeof(buf) - 1, 0, (struct sockaddr*)&from, &fromlen);
                    if (n <= 0) continue;
                    buf[n] = '\0';
                    std::string pkt(buf);
                    handlePacket(pkt);
                }
            }

            inline void MulticastTransport::handlePacket(const std::string& pkt) {
                std::vector<std::string> parts;
                std::stringstream ss(pkt);
                std::string item;
                while (std::getline(ss, item, '\v')) parts.push_back(item);

                if (parts.empty()) return;

                if (parts[0] == "HEART" && parts.size() >= 4) {
                    if (parts[1] == _dm->localUuid) return;
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    AppDescriptor d;
                    d.uuid = parts[1];
                    d.id = parts[2];
                    std::stringstream gss(parts[3]);
                    std::string g;
                    while (std::getline(gss, g, ',')) d.groups.push_back(g);
                    _dm->remoteApps[d.uuid] = d;
                } else if (parts[0] == "MSG" && parts.size() >= 5) {
                    std::string unitType = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    std::string group = parts[4];
                    
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    bool match = false;
                    for (auto& myG : _dm->attachedGroups) {
                        if (GroupMatcher::match(group, myG)) { match = true; break; }
                    }
                    if (!match) return;

                    auto& reg = Registry::get();
                    std::lock_guard<std::mutex> regLock(reg.mtx);
                    for (auto& [uuid, bu] : reg.instances) {
                        if (bu && bu->unitName == unitType) {
                            bu->dispatchNotify(method, payload);
                        }
                    }
                } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
                    std::string targetAppId = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    std::string group = parts[4];

                    if (targetAppId != _dm->localAppId && targetAppId != "*") return;

                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    bool match = false;
                    for (auto& myG : _dm->attachedGroups) {
                        if (GroupMatcher::match(group, myG)) { match = true; break; }
                    }
                    if (!match) return;

                    auto& reg = Registry::get();
                    std::lock_guard<std::mutex> regLock(reg.mtx);
                    for (auto& [uuid, bu] : reg.instances) {
                        bu->dispatchNotify(method, payload);
                    }
                }
            }

            inline void BrokerTransport::init(DiscoveryManager* dm) {
                _dm = dm;
                sock = socket(AF_UNIX, SOCK_STREAM, 0);
                if (sock < 0) {
                    std::cerr << "[Horizon] Error creating broker socket" << std::endl;
                    return;
                }

                sockaddr_un addr = {0};
                addr.sun_family = AF_UNIX;
                strncpy(addr.sun_path, "/tmp/horizon_broker.sock", sizeof(addr.sun_path) - 1);

                if (connect(sock, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
                    std::cerr << "\n\033[1;33m[Horizon] Warning: Secure Message Broker is not running at /tmp/horizon_broker.sock.\033[0m" << std::endl;
                    std::cerr << "\033[1;33m          Inter-app messaging, discovery, and broadcast are disabled.\033[0m\n" << std::endl;
                    close(sock);
                    sock = -1;
                    return;
                }

                active = true;
                updateGroups();
                listenThread = std::thread(&BrokerTransport::listenLoop, this);
            }

            inline void BrokerTransport::shutdown() {
                active = false;
                if (sock >= 0) {
                    ::shutdown(sock, SHUT_RDWR);
                    close(sock);
                    sock = -1;
                }
                if (listenThread.joinable()) {
                    listenThread.join();
                }
            }

            inline void BrokerTransport::updateGroups() {
                if (sock < 0) return;
                std::string gs = "";
                {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    for (size_t i = 0; i < _dm->attachedGroups.size(); ++i) {
                        gs += _dm->attachedGroups[i] + (i == _dm->attachedGroups.size() - 1 ? "" : ",");
                    }
                }
                std::string reg = "REG\v" + _dm->localUuid + "\v" + _dm->localAppId + "\v" + gs;
                sendPacket(reg);
            }

            inline void BrokerTransport::broadcast(const std::string& unitType, const std::string& method,
                                                   const std::string& payload, const std::string& group) {
                if (sock < 0) return;
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = "*";
                    for (auto& g : _dm->attachedGroups) {
                        if (g != "*") { targetGroup = g; break; }
                    }
                }
                std::string msg = "MSG\v" + unitType + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendNotify(const std::string& targetAppId, const std::string& method,
                                                    const std::string& payload, const std::string& group) {
                if (sock < 0) return;
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = "*";
                    for (auto& g : _dm->attachedGroups) {
                        if (g != "*") { targetGroup = g; break; }
                    }
                }
                std::string msg = "DIRECT\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                                     const std::string& payload, const std::string& group) {
                if (sock < 0) return;
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = "*";
                    for (auto& g : _dm->attachedGroups) {
                        if (g != "*") { targetGroup = g; break; }
                    }
                }
                std::string msg = "REQ\v" + reqId + "\v" + _dm->localUuid + "\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendPacket(const std::string& data) {
                if (sock < 0) return;
                std::string pkt = data + "\n";
                send(sock, pkt.c_str(), pkt.size(), MSG_NOSIGNAL);
            }

            inline void BrokerTransport::listenLoop() {
                char buf[4096];
                std::string partial;
                while (active && sock >= 0) {
                    int n = recv(sock, buf, sizeof(buf) - 1, 0);
                    if (n <= 0) {
                        if (active) {
                            std::cerr << "\n\033[1;31m[Horizon] Secure Broker disconnected. Messaging disabled.\033[0m\n" << std::endl;
                        }
                        break;
                    }
                    buf[n] = '\0';
                    partial += buf;

                    size_t pos;
                    while ((pos = partial.find('\n')) != std::string::npos) {
                        std::string pkt = partial.substr(0, pos);
                        partial = partial.substr(pos + 1);
                        handlePacket(pkt);
                    }
                }
                active = false;
                if (sock >= 0) {
                    close(sock);
                    sock = -1;
                }
            }

            inline void BrokerTransport::handlePacket(const std::string& pkt) {
                std::vector<std::string> parts;
                std::stringstream ss(pkt);
                std::string item;
                while (std::getline(ss, item, '\v')) parts.push_back(item);

                if (parts.empty()) return;

                if (parts[0] == "HEART" && parts.size() >= 4) {
                    if (parts[1] == _dm->localUuid) return;
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    AppDescriptor d;
                    d.uuid = parts[1];
                    d.id = parts[2];
                    std::stringstream gss(parts[3]);
                    std::string g;
                    while (std::getline(gss, g, ',')) d.groups.push_back(g);
                    _dm->remoteApps[d.uuid] = d;
                } else if (parts[0] == "MSG" && parts.size() >= 5) {
                    std::string unitType = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];

                    // Dispatch to all local instances matching unitType
                    auto& reg = Registry::get();
                    std::lock_guard<std::mutex> regLock(reg.mtx);
                    for (auto& [uuid, bu] : reg.instances) {
                        if (bu && bu->unitName == unitType) {
                            bu->dispatchNotify(method, payload);
                        }
                    }
                } else if (parts[0] == "DIRECT" && parts.size() >= 4) {
                    std::string targetAppId = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];

                    // Dispatch to all local instances
                    auto& reg = Registry::get();
                    std::lock_guard<std::mutex> regLock(reg.mtx);
                    for (auto& [uuid, bu] : reg.instances) {
                        bu->dispatchNotify(method, payload);
                    }
                } else if (parts[0] == "REQ" && parts.size() >= 7) {
                    std::string reqId = parts[1];
                    std::string senderUuid = parts[2];
                    std::string targetAppId = parts[3];
                    std::string method = parts[4];
                    std::string payload = parts[5];
                    std::string targetGroup = parts[6];

                    std::thread([this, reqId, senderUuid, method, payload, targetGroup]() {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        std::string response = "";
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu) {
                                std::string res = bu->dispatchRequest(method, payload);
                                if (!res.empty()) {
                                    response = res;
                                    break;
                                }
                            }
                        }
                        if (sock >= 0) {
                            std::string msg = "RESP\v" + reqId + "\v" + senderUuid + "\v" + response;
                            sendPacket(msg);
                        }
                    }).detach();
                } else if (parts[0] == "RESP" && parts.size() >= 3) {
                    std::string reqId = parts[1];
                    std::string response = (parts.size() >= 4) ? parts[3] : parts[2];

                    std::lock_guard<std::mutex> lock(_dm->rpcMtx);
                    auto it = _dm->pendingRpcs.find(reqId);
                    if (it != _dm->pendingRpcs.end()) {
                        it->second->set_value(response);
                        _dm->pendingRpcs.erase(it);
                    }
                }
            }

            inline AppDescriptor getLocalApp() {
                AppDescriptor d;
                d.id = DiscoveryManager::get().localAppId;
                d.uuid = DiscoveryManager::get().localUuid;
                d.groups = DiscoveryManager::get().attachedGroups;
                return d;
            }

            inline HorizonList<AppDescriptor> getNetworkApps() {
                std::lock_guard<std::mutex> lock(DiscoveryManager::get().mtx);
                HorizonList<AppDescriptor> apps;
                for (auto& [uuid, d] : DiscoveryManager::get().remoteApps) {
                    apps.push_back(d);
                }
                return apps;
            }

            inline void BaseUnit::kill() { 
                if (_is_killed) return; 
                _is_killed = true; 
                _interrupt_ctx.interrupt_all(); 
                Registry::get().unregisterInstance(this); 
            }
        }

        namespace Async {
            inline DelayFuture::operator std::future<void>() const {
                auto ctx_ptr = Distributed::current_unit ? &Distributed::current_unit->_interrupt_ctx : nullptr;
                auto s = seconds;
                return std::async(std::launch::async, [s, ctx_ptr]() {
                    if (ctx_ptr) {
                        auto start = std::chrono::steady_clock::now();
                        auto end = start + std::chrono::duration<float>(s);
                        std::unique_lock<std::mutex> lock(ctx_ptr->mtx);
                        while (std::chrono::steady_clock::now() < end) {
                            if (ctx_ptr->is_interrupted.load()) return;
                            auto now = std::chrono::steady_clock::now();
                            if (now >= end) break;
                            ctx_ptr->cv.wait_until(lock, end);
                        }
                    } else {
                        std::this_thread::sleep_for(std::chrono::duration<float>(s));
                    }
                });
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
                    for (auto& s : _state->connections) {
                        s->setValue(newVal);
                    }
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

    }
    
    // Forward declarations of horizon_to_string overloads
    inline std::string horizon_to_string(char v);
    inline std::string horizon_to_string(bool v);
    template<typename T> inline std::string horizon_to_string(const HorizonList<T>& val);
    template<typename K, typename V> inline std::string horizon_to_string(const HorizonMap<K, V>& val);
    inline std::string horizon_to_string(const std::string& v);
    inline std::string horizon_to_string(int v);
    inline std::string horizon_to_string(unsigned int v);
    inline std::string horizon_to_string(long v);
    inline std::string horizon_to_string(unsigned long v);
    inline std::string horizon_to_string(long long v);
    inline std::string horizon_to_string(unsigned long long v);
    inline std::string horizon_to_string(float v);
    inline std::string horizon_to_string(double v);

    namespace Image {
        struct Image {
            int width = 0, height = 0;
            int channels = 3;
            uint8_t* data = nullptr;
            std::shared_ptr<void> _owner;
            
            Image() {}
            Image(int w, int h, int c, uint8_t* d, std::shared_ptr<void> o = nullptr) : width(w), height(h), channels(c), data(d), _owner(o) {}
        };

        inline Image Load(const std::string& path) {
            int w = 0, h = 0, c = 0;
            uint8_t* raw_data = stbi_load(path.c_str(), &w, &h, &c, 0);
            if (!raw_data) {
                std::cerr << "WARNING: Failed to load image from path: " << path << " (Reason: " << stbi_failure_reason() << ")\n";
                return Image();
            }
            auto owner = std::shared_ptr<uint8_t>(raw_data, [](uint8_t* p) {
                if (p) stbi_image_free(p);
            });
            return Image(w, h, c, raw_data, owner);
        }
    }
    namespace System {

        namespace Async {
            inline DelayFuture delay(float seconds) {
                return DelayFuture{seconds};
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

        namespace Time {
            inline uint64_t GetTimestamp() {
                return std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::system_clock::now().time_since_epoch()
                ).count();
            }
        }

        namespace IO {


            namespace Console {
                namespace Colors {
                    static constexpr const char* Cyan = "\033[36m";
                    static constexpr const char* Red = "\033[31m";
                    static constexpr const char* Green = "\033[32m";
                    static constexpr const char* Purple = "\033[35m";
                    static constexpr const char* Orange = "\033[33m";
                    static constexpr const char* Grey = "\033[90m";
                    static constexpr const char* Reset = "\033[0m";
                }
                namespace Level {
                    enum Type { Info, Warning, Error };
                }
                template<typename T>
                inline void Log(const T& val, Level::Type level = Level::Info, const std::string& color = "") {
                    if constexpr (std::is_convertible_v<T, std::string>) {
                        std::cout << color << val << Colors::Reset << std::endl;
                    } else {
                        std::cout << color << horizon_to_string(val) << Colors::Reset << std::endl;
                    }
                }
                template<typename T>
                inline void Log(const T& val, const std::string& color) {
                    Log(val, Level::Info, color);
                }
            }

            struct TermiosRestorer {
                struct termios oldt;
                std::atomic<bool> needs_restore{false};

                TermiosRestorer() {
                    std::atexit([]() {
                        get().restore();
                    });
                }

                static TermiosRestorer& get() {
                    static TermiosRestorer instance;
                    return instance;
                }

                void backup() {
                    bool expected = false;
                    if (needs_restore.compare_exchange_strong(expected, true)) {
                        tcgetattr(STDIN_FILENO, &oldt);
                    }
                }

                void restore() {
                    bool expected = true;
                    if (needs_restore.compare_exchange_strong(expected, false)) {
                        tcsetattr(STDIN_FILENO, TCSANOW, &oldt);
                    }
                }
            };

            inline std::future<char> ReadKey() {
                auto prom = std::make_shared<std::promise<char>>();
                // Use a pipe to interrupt the blocking read if needed
                int pipefds[2];
                if (pipe(pipefds) == -1) { prom->set_value('\0'); return prom->get_future(); }

                TermiosRestorer::get().backup();

                std::thread([prom, p0 = pipefds[0], p1 = pipefds[1]]() {
                    struct termios newt = TermiosRestorer::get().oldt;
                    char ch = '\0';
                    newt.c_lflag &= ~(ICANON | ECHO);
                    tcsetattr(STDIN_FILENO, TCSANOW, &newt);

                    struct pollfd fds[2];
                    fds[0].fd = STDIN_FILENO;
                    fds[0].events = POLLIN;
                    fds[1].fd = p0;
                    fds[1].events = POLLIN;

                    // Also check global/unit kill flag? ReadKey is global here, so maybe just a timeout or external signal.
                    // For now, we use the pipe to allow the process to exit or race to finish.
                    while (true) {
                        int ret = poll(fds, 2, 100);
                        if (ret > 0) {
                            if (fds[0].revents & POLLIN) {
                                ch = getchar();
                                break;
                            }
                            if (fds[1].revents & POLLIN) {
                                break; // interrupted
                            }
                        }
                        if (current_abort_flag && current_abort_flag->load()) break;
                    }

                    TermiosRestorer::get().restore();
                    close(p0);
                    close(p1);
                    prom->set_value(ch);
                }).detach();
                
                // We should probably store p1 somewhere to interrupt it if the race ends...
                // But for now, just making it not block the terminal restoration is a big win.
                return prom->get_future();
            }
        }

    }
    namespace Image {
        class Resize : public System::Distributed::BaseUnit {
        public:
            int32_t width = 640;
            int32_t height = 640;
            System::Dataflow::Inlet<Image> input;
            System::Dataflow::Outlet<Image> output;

            Resize(int32_t w = 640, int32_t h = 640) 
                : BaseUnit("Resize"), width(w), height(h) {
                input.onUpdate([this](const Image& img) {
                    this->process(img);
                });
            }

            void process(const Image& src) {
                if (!src.data) return;
                Image dst; dst.width = width; dst.height = height;
                auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[width * height * 3]);
                dst.data = buf.get();
                dst._owner = buf;
                int w = width, h = height;
                for (int y = 0; y < h; ++y) {
                    for (int x = 0; x < w; ++x) {
                        int sx = x * src.width / w;
                        int sy = y * src.height / h;
                        dst.data[(y * w + x) * 3 + 0] = src.data[(sy * src.width + sx) * 3 + 0];
                        dst.data[(y * w + x) * 3 + 1] = src.data[(sy * src.width + sx) * 3 + 1];
                        dst.data[(y * w + x) * 3 + 2] = src.data[(sy * src.width + sx) * 3 + 2];
                    }
                }
                output = dst;
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Saturation : public System::Distributed::BaseUnit {
        public:
            float amount = 1.0f;
            System::Dataflow::Inlet<Image> input;
            System::Dataflow::Inlet<float> level;
            System::Dataflow::Outlet<Image> output;

            Saturation(float a = 1.0f) : BaseUnit("Saturation"), amount(a) {
                level.onUpdate([this](float v) { this->amount = v; });
                input.onUpdate([this](const Image& img) {
                    if (!img.data) return;
                    Image dst; dst.width = img.width; dst.height = img.height;
                    auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[dst.width * dst.height * 3]);
                    dst.data = buf.get();
                    dst._owner = buf;
                    for (size_t i = 0; i < (size_t)dst.width * dst.height * 3; i += 3) {
                        float r = img.data[i], g = img.data[i+1], b = img.data[i+2];
                        float gray = 0.299f * r + 0.587f * g + 0.114f * b;
                        dst.data[i] = (uint8_t)std::clamp(gray + (r - gray) * amount, 0.0f, 255.0f);
                        dst.data[i+1] = (uint8_t)std::clamp(gray + (g - gray) * amount, 0.0f, 255.0f);
                        dst.data[i+2] = (uint8_t)std::clamp(gray + (b - gray) * amount, 0.0f, 255.0f);
                    }
                    output = dst;
                });
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Crop : public System::Distributed::BaseUnit {
        public:
            float x = 0.0f, y = 0.0f, width = 1.0f, height = 1.0f;
            System::Dataflow::Inlet<Image> input;
            System::Dataflow::Outlet<Image> output;

            Crop(float _x = 0.0f, float _y = 0.0f, float _w = 1.0f, float _h = 1.0f)
                : BaseUnit("Crop"), x(_x), y(_y), width(_w), height(_h) {
                input.onUpdate([this](const Image& img) {
                    if (!img.data) return;
                    int sx = (int)(x * img.width);
                    int sy = (int)(y * img.height);
                    int sw = (int)(width * img.width);
                    int sh = (int)(height * img.height);
                    
                    if (sx < 0) sx = 0; if (sy < 0) sy = 0;
                    if (sx + sw > img.width) sw = img.width - sx;
                    if (sy + sh > img.height) sh = img.height - sy;
                    if (sw <= 0 || sh <= 0) return;

                    Image dst; dst.width = sw; dst.height = sh;
                    auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[sw * sh * 3]);
                    dst.data = buf.get();
                    dst._owner = buf;
                    for (int i = 0; i < sh; ++i) {
                        memcpy(dst.data + (i * sw * 3), img.data + ((sy + i) * img.width + sx) * 3, sw * 3);
                    }
                    output = dst;
                });
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Transform : public System::Distributed::BaseUnit {
        public:
            float rotation = 0.0f;
            float scale = 1.0f;
            System::Dataflow::Inlet<Image> input;
            System::Dataflow::Outlet<Image> output;

            Transform(float r = 0.0f, float s = 1.0f) : BaseUnit("Transform"), rotation(r), scale(s) {
                input.onUpdate([this](const Image& img) {
                    if (!img.data) return;
                    float rad = rotation * 3.14159265f / 180.0f;
                    float cos_a = cos(rad);
                    float sin_a = sin(rad);
                    
                    int w = img.width, h = img.height;
                    Image dst; dst.width = w; dst.height = h;
                    auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[w * h * 3]);
                    dst.data = buf.get();
                    dst._owner = buf;
                    
                    float cx = w / 2.0f, cy = h / 2.0f;
                    for (int y = 0; y < h; ++y) {
                        for (int x = 0; x < w; ++x) {
                            float nx = (x - cx) / scale;
                            float ny = (y - cy) / scale;
                            float sx = nx * cos_a + ny * sin_a + cx;
                            float sy = -nx * sin_a + ny * cos_a + cy;
                            
                            if (sx >= 0 && sx < w - 1 && sy >= 0 && sy < h - 1) {
                                int x0 = (int)sx, y0 = (int)sy;
                                float dx = sx - x0, dy = sy - y0;
                                for (int c = 0; c < 3; ++c) {
                                    float p00 = (float)img.data[(y0 * w + x0) * 3 + c];
                                    float p01 = (float)img.data[(y0 * w + (x0 + 1)) * 3 + c];
                                    float p10 = (float)img.data[((y0 + 1) * w + x0) * 3 + c];
                                    float p11 = (float)img.data[((y0 + 1) * w + (x0 + 1)) * 3 + c];
                                    dst.data[(y * w + x) * 3 + c] = (uint8_t)std::clamp(
                                        p00 * (1 - dx) * (1 - dy) +
                                        p01 * dx * (1 - dy) +
                                        p10 * (1 - dx) * dy +
                                        p11 * dx * dy,
                                        0.0f, 255.0f
                                    );
                                }
                            } else {
                                memset(dst.data + (y * w + x) * 3, 0, 3);
                            }
                        }
                    }
                    output = dst;
                });
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };
    }
    namespace System {

        // namespace ML was moved to plugins/horizon-ml/horizon_ml.hpp


        namespace Devices {
            inline HorizonList<std::string> FindDevices() {
                HorizonList<std::string> devices;
#ifdef __linux__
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
#endif
                return devices;
            }


#ifdef __linux__
            struct V4L2Buffer { void* start; size_t length; };
#endif
            class Camera : public Distributed::BaseUnit {
            public:
                Dataflow::Outlet<Image::Image> stream;
                std::thread pumpThread; std::atomic<bool> active{true}; std::string devicePath;
                Camera(std::string path = "/dev/video0") : BaseUnit("Camera"), devicePath(path) {
                    pumpThread = std::thread([this]() {
                        IO::Console::Log("Camera thread started for " + devicePath, IO::Console::Colors::Grey);
#ifdef __linux__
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
                                    Image::Image img; img.width = 640; img.height = 480;
                                    auto imgBuf = std::shared_ptr<uint8_t[]>(new uint8_t[img.width * img.height * 3]);
                                    img.data = imgBuf.get();
                                    img._owner = imgBuf;
                                    unsigned char* src = (unsigned char*)buffers[buf.index].start;
                                    unsigned char* dst = img.data;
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
#elif defined(__APPLE__)
                        MacCameraGrabber* grabber = [[MacCameraGrabber alloc] init];
                        if ([grabber hasCamera]) {
                            [grabber start];
                            IO::Console::Log("macOS AVCapture session started successfully.", IO::Console::Colors::Cyan);
                            while (active) {
                                Image::Image img; img.width = 640; img.height = 480;
                                auto imgBuf = std::shared_ptr<uint8_t[]>(new uint8_t[img.width * img.height * 3]);
                                img.data = imgBuf.get();
                                img._owner = imgBuf;
                                if ([grabber getFrame:img.data]) {
                                    stream = img;
                                }
                                std::this_thread::sleep_for(std::chrono::milliseconds(10));
                            }
                            [grabber stop];
                        } else {
                            IO::Console::Log("No physical camera detected on macOS. Starting simulator...", IO::Console::Colors::Orange);
                            runSimulation();
                        }
                        [grabber release];
#else
                        IO::Console::Log("Direct V4L2 camera capture is unsupported on this OS. Starting simulator...", IO::Console::Colors::Orange);
                        runSimulation();
#endif
                    });
                }
                void runSimulation() {
                    while (active) {
                        Image::Image img; img.width = 640; img.height = 480;
                        auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[img.width * img.height * 3]);
                        img.data = buf.get();
                        img._owner = buf;
                        for (int i = 0; i < img.width * img.height * 3; ++i) img.data[i] = (uint8_t)Horizon::System::Random::Uniform(0, 255);
                        stream = img;
                        std::this_thread::sleep_for(std::chrono::milliseconds(33));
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

    }
    namespace UI {
        inline unsigned long parseHexColor(Display* d, const std::string& hex) {
            unsigned int r = 0, g = 0, b = 0;
            if (hex.length() >= 7 && hex[0] == '#') {
                sscanf(hex.c_str(), "#%02x%02x%02x", &r, &g, &b);
            } else if (hex.rfind("rgba", 0) == 0 || hex.rfind("rgb", 0) == 0) {
                if (sscanf(hex.c_str(), "rgba(%u,%u,%u", &r, &g, &b) != 3) {
                    sscanf(hex.c_str(), "rgb(%u,%u,%u", &r, &g, &b);
                }
            } else {
                return BlackPixel(d, DefaultScreen(d));
            }
            
            XColor col;
            col.red = r * 257;   // Scale 0-255 to 0-65535
            col.green = g * 257;
            col.blue = b * 257;
            col.flags = DoRed | DoGreen | DoBlue;
            
            XAllocColor(d, DefaultColormap(d, DefaultScreen(d)), &col);
            return col.pixel;
        }

        class AppWindow : public System::Distributed::BaseUnit {
        public:
            System::Dataflow::Inlet<Image::Image> input;
            Display* display = nullptr; ::Window x11_window; GC gc; XImage* ximage = nullptr; std::vector<uint8_t> buffer;
            int currentW = 0, currentH = 0;
            System::Distributed::BaseUnit* root = nullptr;
            std::mutex root_mtx;

            std::atomic<bool> ui_active{true};
            std::thread ui_thread;
            Pixmap pixmap = 0;
            int pixW = 0, pixH = 0;

            AppWindow(std::string title = "Horizon View") : BaseUnit("Window") {
                XInitThreads(); display = XOpenDisplay(NULL);
                if (!display) {
                    printf("CRITICAL: Failed to open X11 display! UI will be disabled.\n");
                    return;
                }
                int s = DefaultScreen(display);
                x11_window = XCreateSimpleWindow(display, RootWindow(display, s), 10, 10, 800, 600, 1, BlackPixel(display, s), WhitePixel(display, s));
                XStoreName(display, x11_window, title.c_str());
                XSelectInput(display, x11_window, ExposureMask | KeyPressMask | ButtonPressMask | ButtonReleaseMask | Button1MotionMask);
                XMapWindow(display, x11_window);
                gc = DefaultGC(display, s);
                XFlush(display);

                ui_thread = std::thread([this]() {
                    while (ui_active) {
                        root_mtx.lock();
                        auto* r = root;
                        if (display && x11_window && r) {
                            while (XPending(display)) {
                                XEvent ev;
                                XNextEvent(display, &ev);
                                if (ev.type == ButtonPress) {
                                    r->handleMousePress(ev.xbutton.x, ev.xbutton.y);
                                } else if (ev.type == MotionNotify) {
                                    r->handleMouseDrag(ev.xmotion.x, ev.xmotion.y);
                                } else if (ev.type == ButtonRelease) {
                                    r->handleMouseRelease(ev.xbutton.x, ev.xbutton.y);
                                }
                            }

                            int w = 800, h = 600;
                            ::Window root_ret; int x_ret, y_ret; unsigned int w_ret, h_ret, b_ret, d_ret;
                            XGetGeometry(display, x11_window, &root_ret, &x_ret, &y_ret, &w_ret, &h_ret, &b_ret, &d_ret);
                            w = w_ret; h = h_ret;

                            if (!pixmap || pixW != w || pixH != h) {
                                if (pixmap) XFreePixmap(display, pixmap);
                                pixmap = XCreatePixmap(display, x11_window, w, h, d_ret);
                                pixW = w; pixH = h;
                            }

                            // Draw to Pixmap
                            XSetForeground(display, gc, WhitePixel(display, DefaultScreen(display)));
                            XFillRectangle(display, pixmap, gc, 0, 0, w, h);
                            r->drawLayout(display, pixmap, gc, 0, 0, w, h);
                            
                            // Copy to Window
                            XCopyArea(display, pixmap, x11_window, gc, 0, 0, w, h, 0, 0);
                            XFlush(display);
                        }
                        root_mtx.unlock();
                        std::this_thread::sleep_for(std::chrono::milliseconds(33));
                    }
                });

                input.onUpdate([this](const Image::Image& img) {
                    if (root) return;
                    if (!display || !img.data) return;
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
            ~AppWindow() { ui_active = false; if (ui_thread.joinable()) ui_thread.join(); if (pixmap) XFreePixmap(display, pixmap); if (display) XCloseDisplay(display); }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class StackLayout : public System::Distributed::BaseUnit {
        public:
            std::vector<System::Distributed::BaseUnit*> children;
            std::mutex mtx;
            StackLayout() : BaseUnit("StackLayout") {}
            void add(System::Distributed::BaseUnit* child) { 
                std::lock_guard<std::mutex> lock(mtx);
                children.push_back(child); 
            }
            void draw(Display* d, ::Window w, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                for (auto* c : children) if (c) c->draw(d, w, gc);
            }
            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                for (auto* c : children) if (c) c->drawLayout(d, w, gc, x, y, width, height);
            }
            void handleMousePress(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                for (auto* c : children) if (c) c->handleMousePress(mx, my);
            }
            void handleMouseDrag(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                for (auto* c : children) if (c) c->handleMouseDrag(mx, my);
            }
            void handleMouseRelease(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                for (auto* c : children) if (c) c->handleMouseRelease(mx, my);
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class FillLayout : public System::Distributed::BaseUnit {
        public:
            System::Distributed::BaseUnit* child = nullptr;
            std::mutex mtx;
            FillLayout() : BaseUnit("FillLayout") {}
            void set_child(System::Distributed::BaseUnit* c) { 
                std::lock_guard<std::mutex> lock(mtx);
                child = c; 
            }
            void setChild(System::Distributed::BaseUnit* c) { set_child(c); }
            void draw(Display* d, ::Window w, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->draw(d, w, gc);
            }
            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->drawLayout(d, w, gc, x, y, width, height);
            }
            void handleMousePress(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->handleMousePress(mx, my);
            }
            void handleMouseDrag(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->handleMouseDrag(mx, my);
            }
            void handleMouseRelease(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->handleMouseRelease(mx, my);
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class HorizontalLayout : public StackLayout {
        public:
            HorizontalLayout() : StackLayout() { unitName = "HorizontalLayout"; }
            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (children.empty()) return;
                int count = children.size();
                int sliceW = width / count;
                for (int i = 0; i < count; ++i) {
                    if (children[i]) {
                        children[i]->drawLayout(d, w, gc, x + i * sliceW, y, sliceW, height);
                    }
                }
            }
        };

        class VerticalLayout : public StackLayout {
        public:
            VerticalLayout() : StackLayout() { unitName = "VerticalLayout"; }
            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (children.empty()) return;
                int count = children.size();
                int sliceH = height / count;
                for (int i = 0; i < count; ++i) {
                    if (children[i]) {
                        children[i]->drawLayout(d, w, gc, x, y + i * sliceH, width, sliceH);
                    }
                }
            }
        };

        class FrameBufferCanvas : public System::Distributed::BaseUnit {
        public:
            int width;
            int height;
            std::string clearColor = "#0f141c";
            std::mutex mtx;
            std::vector<System::Distributed::BaseUnit*> sprites;
            
            struct DrawCommand {
                std::string type;
                float x1, y1, x2, y2;
                float cx, cy, r;
                float x, y;
                std::string color;
                float thickness;
                int fill;
            };
            std::vector<DrawCommand> commands;

            FrameBufferCanvas(int w, int h) : BaseUnit("FrameBufferCanvas"), width(w), height(h) {}

            void clear() {
                std::lock_guard<std::mutex> lock(mtx);
                commands.clear();
                clearColor = "#0f141c";
            }
            void clear(const std::string& color) {
                std::lock_guard<std::mutex> lock(mtx);
                commands.clear();
                clearColor = color;
            }
            void drawLine(float x1, float y1, float x2, float y2, const std::string& color, float thickness) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "line";
                cmd.x1 = x1; cmd.y1 = y1; cmd.x2 = x2; cmd.y2 = y2;
                cmd.color = color;
                cmd.thickness = thickness;
                commands.push_back(cmd);
            }
            void drawCircle(float cx, float cy, float r, const std::string& color, int fill) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "circle";
                cmd.cx = cx; cmd.cy = cy; cmd.r = r;
                cmd.color = color;
                cmd.fill = fill;
                commands.push_back(cmd);
            }
            void drawPixel(float x, float y, const std::string& color) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "pixel";
                cmd.x = x; cmd.y = y;
                cmd.color = color;
                commands.push_back(cmd);
            }
            void add(System::Distributed::BaseUnit* sprite) {
                std::lock_guard<std::mutex> lock(mtx);
                sprites.push_back(sprite);
            }

            void draw(Display* d, ::Window win, GC gc) override {}
            
            void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                unsigned long bg = parseHexColor(d, clearColor);
                XSetForeground(d, gc, bg);
                XFillRectangle(d, win, gc, x, y, width, height);

                for (const auto& cmd : commands) {
                    unsigned long col = parseHexColor(d, cmd.color);
                    XSetForeground(d, gc, col);
                    
                    if (cmd.type == "line") {
                        float scaleX = (float)width / this->width;
                        float scaleY = (float)height / this->height;
                        int lx1 = x + (int)(cmd.x1 * scaleX);
                        int ly1 = y + (int)(cmd.y1 * scaleY);
                        int lx2 = x + (int)(cmd.x2 * scaleX);
                        int ly2 = y + (int)(cmd.y2 * scaleY);
                        XDrawLine(d, win, gc, lx1, ly1, lx2, ly2);
                    }
                    else if (cmd.type == "circle") {
                        float scaleX = (float)width / this->width;
                        float scaleY = (float)height / this->height;
                        int cx = x + (int)(cmd.cx * scaleX);
                        int cy = y + (int)(cmd.cy * scaleY);
                        int r = (int)(cmd.r * (scaleX + scaleY) / 2.0f);
                        if (cmd.fill) {
                            XFillArc(d, win, gc, cx - r, cy - r, r * 2, r * 2, 0, 360 * 64);
                        } else {
                            XDrawArc(d, win, gc, cx - r, cy - r, r * 2, r * 2, 0, 360 * 64);
                        }
                    }
                    else if (cmd.type == "pixel") {
                        float scaleX = (float)width / this->width;
                        float scaleY = (float)height / this->height;
                        int px = x + (int)(cmd.x * scaleX);
                        int py = y + (int)(cmd.y * scaleY);
                        XDrawPoint(d, win, gc, px, py);
                    }
                }

                for (auto* s : sprites) {
                    if (s) {
                        float scaleX = (float)width / this->width;
                        float scaleY = (float)height / this->height;
                        
                        if (s->unitName == "Sprite") {
                            auto pos = s->getPosition();
                            int spx = x + (int)(pos.x * scaleX);
                            int spy = y + (int)(pos.y * scaleY);
                            s->drawLayout(d, win, gc, spx, spy, width, height);
                        } else {
                            s->drawLayout(d, win, gc, x, y, width, height);
                        }
                    }
                }
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Video : public System::Distributed::BaseUnit {
        public:
            System::Dataflow::Inlet<Image::Image> input;
            Image::Image lastImg;
            std::mutex mtx;
            XImage* ximage = nullptr;
            std::vector<uint8_t> buffer;

            Video() : BaseUnit("Video") {
                input.onUpdate([this](const Image::Image& img) {
                    std::lock_guard<std::mutex> lock(mtx);
                    lastImg = img;
                });
            }
            void draw(Display* d, ::Window w, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (lastImg.width <= 0 || !lastImg.data) return;
                
                ::Window root_ret; int x_ret, y_ret; unsigned int w_ret, h_ret, b_ret, d_ret;
                XGetGeometry(d, w, &root_ret, &x_ret, &y_ret, &w_ret, &h_ret, &b_ret, &d_ret);
                int targetW = w_ret, targetH = h_ret;

                int depth = DefaultDepth(d, DefaultScreen(d));
                if (!ximage || ximage->width != targetW || ximage->height != targetH) {
                    if (ximage) { ximage->data = nullptr; XDestroyImage(ximage); }
                    buffer.resize(targetW * targetH * 4);
                    ximage = XCreateImage(d, DefaultVisual(d, DefaultScreen(d)), depth, ZPixmap, 0, (char*)buffer.data(), targetW, targetH, 32, 0);
                }
                
                // Software Scaling (Nearest Neighbor)
                float scaleX = (float)lastImg.width / targetW;
                float scaleY = (float)lastImg.height / targetH;

                for (int y = 0; y < targetH; ++y) {
                    int srcY = (int)(y * scaleY);
                    for (int x = 0; x < targetW; ++x) {
                        int srcX = (int)(x * scaleX);
                        int srcIdx = (srcY * lastImg.width + srcX) * 3;
                        int dstIdx = (y * targetW + x) * 4;
                        buffer[dstIdx] = lastImg.data[srcIdx + 2];   // B
                        buffer[dstIdx + 1] = lastImg.data[srcIdx + 1]; // G
                        buffer[dstIdx + 2] = lastImg.data[srcIdx];     // R
                        buffer[dstIdx + 3] = 0;
                    }
                }
                XPutImage(d, w, gc, ximage, 0, 0, 0, 0, targetW, targetH);
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Text : public System::Distributed::BaseUnit {
        public:
            std::string text;
            bool visible = true;
            std::mutex mtx;
            Text(std::string t = "", float x = 0, float y = 0) : System::Distributed::BaseUnit("Text"), text(t) {}
            void set_text(std::string t) { std::lock_guard<std::mutex> lock(mtx); text = t; }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class BoundingBox : public System::Distributed::BaseUnit {
        public:
            float x = 0, y = 0, w = 0, h = 0;
            std::string label;
            bool visible = false;
            std::mutex mtx;

            BoundingBox(std::string l = "") : BaseUnit("BoundingBox"), label(l) {}
            void update(float _x, float _y, float _w, float _h) { 
                std::lock_guard<std::mutex> lock(mtx);
                x = _x; y = _y; w = _w; h = _h; 
            }
            void set_label(std::string l) { 
                std::lock_guard<std::mutex> lock(mtx);
                label = l; 
            }
            void show() { std::lock_guard<std::mutex> lock(mtx); visible = true; }
            void hide() { std::lock_guard<std::mutex> lock(mtx); visible = false; }
            void draw(Display* d, ::Window win, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (!visible) return;
                // Get window size for scaling
                ::Window root_ret; int x_ret, y_ret; unsigned int w_ret, h_ret, b_ret, d_ret;
                XGetGeometry(d, win, &root_ret, &x_ret, &y_ret, &w_ret, &h_ret, &b_ret, &d_ret);
                
                int px = (int)(x * w_ret);
                int py = (int)(y * h_ret);
                int pw = (int)(w * w_ret);
                int ph = (int)(h * h_ret);

                XSetForeground(d, gc, 0x00FF00); // Green
                XSetLineAttributes(d, gc, 2, LineSolid, CapButt, JoinMiter);
                XDrawRectangle(d, win, gc, px, py, pw, ph);
                
                XSetForeground(d, gc, 0xFFFFFF); // White
                if (!label.empty()) {
                    XDrawString(d, win, gc, px, py - 5, label.c_str(), label.length());
                }
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Marker : public System::Distributed::BaseUnit {
        public:
            float x = 0.5, y = 0.5;
            uint32_t color = 0x00FF00;
            std::string label = "";
            bool visible = true;
            std::mutex mtx;

            Marker() : BaseUnit("Marker") {}
            
            void update(float _x, float _y) { std::lock_guard<std::mutex> lock(mtx); x = _x; y = _y; }
            void set_color(uint32_t c) { std::lock_guard<std::mutex> lock(mtx); color = c; }
            void set_label(std::string l) { std::lock_guard<std::mutex> lock(mtx); label = l; }
            void show() { std::lock_guard<std::mutex> lock(mtx); visible = true; }
            void hide() { std::lock_guard<std::mutex> lock(mtx); visible = false; }
            
            void draw(Display* d, ::Window win, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (!visible) return;
                
                ::Window root_ret; int x_ret, y_ret; unsigned int w_ret, h_ret, b_ret, d_ret;
                XGetGeometry(d, win, &root_ret, &x_ret, &y_ret, &w_ret, &h_ret, &b_ret, &d_ret);
                
                int px = (int)(x * w_ret);
                int py = (int)(y * h_ret);
                
                XSetForeground(d, gc, color);
                XFillArc(d, win, gc, px - 3, py - 3, 6, 6, 0, 360 * 64);
                
                if (!label.empty()) {
                    XDrawString(d, win, gc, px + 8, py + 5, label.c_str(), label.length());
                }
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Sprite : public System::Distributed::BaseUnit {
        public:
            System::Math::Linalg::Vector2 position;
            System::Math::Linalg::Vector2 scale;
            float rotation = 0.0f;
            Image::Image lastImg;
            std::mutex mtx;

            Sprite() : BaseUnit("Sprite"), position(0.0f, 0.0f), scale(1.0f, 1.0f), rotation(0.0f) {}

            void set_position(float x, float y) {
                std::lock_guard<std::mutex> lock(mtx);
                position.x = x;
                position.y = y;
            }
            void setPosition(float x, float y) { set_position(x, y); }
            void set_scale(float sx, float sy) {
                std::lock_guard<std::mutex> lock(mtx);
                scale.x = sx;
                scale.y = sy;
            }
            void setScale(float sx, float sy) { set_scale(sx, sy); }
            void set_rotation(float r) {
                std::lock_guard<std::mutex> lock(mtx);
                rotation = r;
            }
            void setRotation(float r) { set_rotation(r); }
            void set_image(const Image::Image& img) {
                std::lock_guard<std::mutex> lock(mtx);
                lastImg = img;
            }
            void setImage(const Image::Image& img) { set_image(img); }

            System::Math::Linalg::Vector2 getPosition() const override { return position; }
            void draw(Display* d, ::Window win, GC gc) override {}
            
            void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                int px = x + (int)position.x;
                int py = y + (int)position.y;
                
                if (!lastImg.data || lastImg.width <= 0 || lastImg.height <= 0) {
                    int r = 16 * std::abs(scale.x);
                    XSetForeground(d, gc, 0xadff2f); 
                    XFillArc(d, win, gc, px - r, py - r, r * 2, r * 2, 0, 360 * 64);
                    
                    XSetForeground(d, gc, 0xffffff);
                    XSetLineAttributes(d, gc, 2, LineSolid, CapButt, JoinMiter);
                    int sa = (int)(rotation * 180.0f / 3.14159f) * 64;
                    XDrawArc(d, win, gc, px - r, py - r, r * 2, r * 2, sa + 45 * 64, 90 * 64);
                    XDrawArc(d, win, gc, px - r, py - r, r * 2, r * 2, sa + 225 * 64, 90 * 64);
                    return;
                }

                int srcW = lastImg.width;
                int srcH = lastImg.height;
                int srcC = lastImg.channels;

                int dstW = (int)(srcW * std::abs(scale.x));
                int dstH = (int)(srcH * std::abs(scale.y));
                if (dstW <= 0 || dstH <= 0) return;

                std::vector<uint32_t> local_buffer(dstW * dstH, 0);
                std::vector<XPoint> opaque_points;
                opaque_points.reserve(dstW * dstH);

                float cos_r = std::cos(-rotation);
                float sin_r = std::sin(-rotation);

                float srcCX = srcW / 2.0f;
                float srcCY = srcH / 2.0f;
                float dstCX = dstW / 2.0f;
                float dstCY = dstH / 2.0f;

                float scX = scale.x != 0.0f ? scale.x : 1.0f;
                float scY = scale.y != 0.0f ? scale.y : 1.0f;

                for (int dy = 0; dy < dstH; ++dy) {
                    for (int dx = 0; dx < dstW; ++dx) {
                        float tx = (dx - dstCX) / scX;
                        float ty = (dy - dstCY) / scY;
                        float sx = tx * cos_r - ty * sin_r + srcCX;
                        float sy = tx * sin_r + ty * cos_r + srcCY;

                        int isx = (int)std::round(sx);
                        int isy = (int)std::round(sy);

                        if (isx >= 0 && isx < srcW && isy >= 0 && isy < srcH) {
                            int srcIdx = (isy * srcW + isx) * srcC;
                            uint8_t r_col = lastImg.data[srcIdx];
                            uint8_t g_col = lastImg.data[srcIdx + 1];
                            uint8_t b_col = lastImg.data[srcIdx + 2];
                            uint8_t a_col = (srcC >= 4) ? lastImg.data[srcIdx + 3] : 255;

                            if (a_col > 127) {
                                local_buffer[dy * dstW + dx] = (255 << 24) | (r_col << 16) | (g_col << 8) | b_col;
                                opaque_points.push_back({ (short)dx, (short)dy });
                            }
                        }
                    }
                }

                int depth = DefaultDepth(d, DefaultScreen(d));
                XImage* ximg = XCreateImage(d, DefaultVisual(d, DefaultScreen(d)), depth, ZPixmap, 0,
                                            (char*)local_buffer.data(), dstW, dstH, 32, 0);

                Pixmap mask_pixmap = XCreatePixmap(d, win, dstW, dstH, 1);
                GC temp_mask_gc = XCreateGC(d, mask_pixmap, 0, NULL);

                XSetForeground(d, temp_mask_gc, 0);
                XFillRectangle(d, mask_pixmap, temp_mask_gc, 0, 0, dstW, dstH);

                if (!opaque_points.empty()) {
                    XSetForeground(d, temp_mask_gc, 1);
                    XDrawPoints(d, mask_pixmap, temp_mask_gc, opaque_points.data(), opaque_points.size(), CoordModeOrigin);
                }

                int ipx = px - dstW / 2;
                int ipy = py - dstH / 2;
                XSetClipMask(d, gc, mask_pixmap);
                XSetClipOrigin(d, gc, ipx, ipy);

                XPutImage(d, win, gc, ximg, 0, 0, ipx, ipy, dstW, dstH);

                XSetClipMask(d, gc, None);

                ximg->data = nullptr;
                XDestroyImage(ximg);

                XFreeGC(d, temp_mask_gc);
                XFreePixmap(d, mask_pixmap);
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Slider : public System::Distributed::BaseUnit {
        public:
            float minVal = 0.0f;
            float maxVal = 100.0f;
            float value = 0.0f;
            bool isDragging = false;
            int lastX = 0, lastY = 0, lastW = 0, lastH = 0;
            std::mutex mtx;

            System::Dataflow::Outlet<float> output;

            Slider(float min = 0.0f, float max = 100.0f) 
                : BaseUnit("Slider"), minVal(min), maxVal(max), value(min) {
                output = value;
            }

            void setRange(float min, float max) {
                std::lock_guard<std::mutex> lock(mtx);
                minVal = min;
                maxVal = max;
                if (value < min) value = min;
                if (value > max) value = max;
                output = value;
            }

            void setValue(float val) {
                std::lock_guard<std::mutex> lock(mtx);
                value = val;
                if (value < minVal) value = minVal;
                if (value > maxVal) value = maxVal;
                output = value;
            }

            float getValue() {
                std::lock_guard<std::mutex> lock(mtx);
                return value;
            }

            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);
                lastX = x; lastY = y; lastW = width; lastH = height;

                // Draw background track (light gray)
                XSetForeground(d, gc, 0xdddddd);
                int trackH = 8;
                int trackY = y + height / 2 - trackH / 2;
                XFillRectangle(d, w, gc, x, trackY, width, trackH);

                // Draw active track (sleek primary dodger blue)
                float pct = (maxVal > minVal) ? (value - minVal) / (maxVal - minVal) : 0.0f;
                if (pct < 0.0f) pct = 0.0f;
                if (pct > 1.0f) pct = 1.0f;
                int fillW = (int)(pct * width);
                XSetForeground(d, gc, 0x1e90ff); 
                XFillRectangle(d, w, gc, x, trackY, fillW, trackH);

                // Draw thumb handle (white circle with blue border)
                int thumbR = 12;
                int thumbX = x + fillW;
                int thumbY = y + height / 2;
                
                // Keep thumb inside bounds nicely
                if (thumbX < x) thumbX = x;
                if (thumbX > x + width) thumbX = x + width;

                XSetForeground(d, gc, 0xffffff);
                XFillArc(d, w, gc, thumbX - thumbR, thumbY - thumbR, thumbR * 2, thumbR * 2, 0, 360 * 64);
                XSetForeground(d, gc, 0x1e90ff);
                XSetLineAttributes(d, gc, 2, LineSolid, CapButt, JoinMiter);
                XDrawArc(d, w, gc, thumbX - thumbR, thumbY - thumbR, thumbR * 2, thumbR * 2, 0, 360 * 64);
            }

            void handleMousePress(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (mx >= lastX - 10 && mx <= lastX + lastW + 10 &&
                    my >= lastY && my <= lastY + lastH) {
                    isDragging = true;
                    updateValueFromX(mx);
                }
            }

            void handleMouseDrag(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (isDragging) {
                    updateValueFromX(mx);
                }
            }

            void handleMouseRelease(int mx, int my) override {
                std::lock_guard<std::mutex> lock(mtx);
                isDragging = false;
            }

            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            void updateValueFromX(int mx) {
                if (lastW <= 0) return;
                float pct = (float)(mx - lastX) / lastW;
                if (pct < 0.0f) pct = 0.0f;
                if (pct > 1.0f) pct = 1.0f;
                value = minVal + pct * (maxVal - minVal);
                output = value;
            }
        };
    }

    template<typename T>
    inline T horizon_from_string(const std::string& s) {
        if constexpr (std::is_same_v<T, std::string>) return s;
        else if constexpr (std::is_same_v<T, bool>) return s == "true" || s == "1";
        else if constexpr (std::is_floating_point_v<T>) return s.empty() ? 0.0f : static_cast<T>(std::stof(s));
        else if constexpr (std::is_integral_v<T>) {
            if constexpr (std::is_unsigned_v<T>) {
                return s.empty() ? 0 : static_cast<T>(std::stoul(s));
            } else {
                return s.empty() ? 0 : static_cast<T>(std::stol(s));
            }
        }
        return T();
    }

    template<typename T> std::string horizon_to_string(const T& val) { return "obj"; }
    inline std::string horizon_to_string(char v) { return std::string(1, v); }
    inline std::string horizon_to_string(bool v) { return v ? "true" : "false"; }
    template<typename T> inline std::string horizon_to_string(const HorizonList<T>& val) { return val.toString(); }
    template<typename K, typename V> inline std::string horizon_to_string(const HorizonMap<K, V>& val) { return val.toString(); }
    inline std::string horizon_to_string(const std::string& v) { return v; }
    inline std::string horizon_to_string(int v) { return std::to_string(v); }
    inline std::string horizon_to_string(unsigned int v) { return std::to_string(v); }
    inline std::string horizon_to_string(long v) { return std::to_string(v); }
    inline std::string horizon_to_string(unsigned long v) { return std::to_string(v); }
    inline std::string horizon_to_string(long long v) { return std::to_string(v); }
    inline std::string horizon_to_string(unsigned long long v) { return std::to_string(v); }
    inline std::string horizon_to_string(float v) { return std::to_string(v); }
    inline std::string horizon_to_string(double v) { return std::to_string(v); }
    inline std::string horizon_to_string(const System::Type& v) { return v.toString(); }

    template<typename T>
    inline std::string horizon_to_string(const std::complex<T>& v) {
        std::stringstream ss;
        ss << v.real() << (v.imag() >= 0 ? "+" : "") << v.imag() << "i";
        return ss.str();
    }

    template<typename T>
    inline std::string horizon_to_string(const System::Math::Quaternion<T>& v) {
        return v.toString();
    }

    inline std::string horizon_to_string(const System::Math::Linalg::Vector2& v) { return v.toString(); }
    inline std::string horizon_to_string(const System::Math::Linalg::Vector& v) { return v.toString(); }
    inline std::string horizon_to_string(const System::Math::Linalg::Matrix& v) { return v.toString(); }
    inline std::string horizon_to_string(const System::Math::Linalg::EigsResult& v) { return v.toString(); }

    template<typename T>
    inline System::Type horizon_get_type(const T& val) {
        if constexpr (std::is_pointer_v<T>) {
            if (val) return val->getType();
            return System::Type("null");
        } else {
            if constexpr (std::is_same_v<T, int8_t>) return System::Type("int8");
            else if constexpr (std::is_same_v<T, int16_t>) return System::Type("int16");
            else if constexpr (std::is_same_v<T, int32_t>) return System::Type("int32");
            else if constexpr (std::is_same_v<T, int64_t>) return System::Type("int64");
            else if constexpr (std::is_same_v<T, uint8_t>) return System::Type("uint8");
            else if constexpr (std::is_same_v<T, uint16_t>) return System::Type("uint16");
            else if constexpr (std::is_same_v<T, uint32_t>) return System::Type("uint32");
            else if constexpr (std::is_same_v<T, uint64_t>) return System::Type("uint64");
            else if constexpr (std::is_same_v<T, float>) return System::Type("float32");
            else if constexpr (std::is_same_v<T, double>) return System::Type("float64");
            else if constexpr (std::is_same_v<T, std::string>) return System::Type("string");
            else if constexpr (std::is_same_v<T, bool>) return System::Type("bool");
            else if constexpr (std::is_same_v<T, char>) return System::Type("char");
            else if constexpr (std::is_same_v<T, std::complex<float>>) return System::Type("complex32");
            else if constexpr (std::is_same_v<T, std::complex<double>>) return System::Type("complex64");
            else if constexpr (std::is_same_v<T, System::Math::Quaternion<float>>) return System::Type("quat32");
            else if constexpr (std::is_same_v<T, System::Math::Quaternion<double>>) return System::Type("quat64");
            else if constexpr (std::is_same_v<T, System::Math::Linalg::Vector2>) return System::Type("Vector2");
            else if constexpr (std::is_same_v<T, System::Math::Linalg::Vector>) return System::Type("Vector");
            else if constexpr (std::is_same_v<T, System::Math::Linalg::Matrix>) return System::Type("Matrix");
            else if constexpr (std::is_same_v<T, System::Math::Linalg::EigsResult>) return System::Type("EigsResult");
            else return System::Type("unknown");
        }
    }
}
