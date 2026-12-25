#pragma once

#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_STATIC
#include "stb_image.h"

#if defined(__linux__) && !defined(HORIZON_NO_X11) && !defined(HORIZON_HAS_X11)
#define HORIZON_HAS_X11 1
#endif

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
#include <deque>
#include <queue>
#include <random>
#include <sstream>
#include <iomanip>
#include <cstring>
#include <chrono>
#include <complex>
#include <future>
#include <optional>
#include <any>
#include <cstdint>
#include <csignal>
#include <cmath>
#include <stdexcept>
#include <type_traits>
#include <cctype>
#include <cerrno>
#include <limits>
#include <string>
#include <memory>

#include "horizon_fixed.hpp"

#ifndef _WIN32
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/mman.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <poll.h>
#include <fcntl.h>
#include <termios.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netdb.h>
#include <sys/ioctl.h>
#else
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef _WINSOCK_DEPRECATED_NO_WARNINGS
#define _WINSOCK_DEPRECATED_NO_WARNINGS
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <conio.h>
#endif

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

#ifdef HORIZON_HAS_X11
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#else
struct _HorizonDummyDisplay {};
using Display = _HorizonDummyDisplay;
using Window = uintptr_t;
using GC = void*;
#endif

#ifdef __linux__
#include <linux/videodev2.h>
#include <ucontext.h>
#include <pthread.h>
#include <sched.h>
#elif defined(__APPLE__)
#include <pthread.h>
#include <mach/thread_policy.h>
#include <mach/thread_act.h>
#endif

#if defined(__APPLE__) && defined(__OBJC__)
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
        static HorizonList<T> alloc(size_t size, const T& initVal) {
            return HorizonList<T>(size, initVal);
        }

        void free() {
            this->clear();
            this->shrink_to_fit();
        }
        bool isAlive() const { return true; }

        void append(const T& val) { this->push_back(val); }
        void remove(const T& val) { auto it = std::find(this->begin(), this->end(), val); if (it != this->end()) this->erase(it); }
        void removeAt(size_t index) { if (index < this->size()) this->erase(this->begin() + index); }
        bool contains(const T& val) const { return std::find(this->begin(), this->end(), val) != this->end(); }
        int indexOf(const T& val) const {
            auto it = std::find(this->begin(), this->end(), val);
            return (it != this->end()) ? static_cast<int>(std::distance(this->begin(), it)) : -1;
        }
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

        template<typename Fn>
        HorizonList<T> filter(Fn&& pred) const {
            HorizonList<T> result;
            for (const auto& el : *this) {
                if (pred(el)) {
                    result.push_back(el);
                }
            }
            return result;
        }

        template<typename Fn>
        auto map(Fn&& fn) const {
            using R = std::decay_t<std::invoke_result_t<Fn, const T&>>;
            HorizonList<R> result;
            result.reserve(this->size());
            for (const auto& el : *this) {
                result.push_back(fn(el));
            }
            return result;
        }

        template<typename Acc, typename Fn>
        Acc fold(Acc init, Fn&& fn) const {
            Acc acc = std::move(init);
            for (const auto& el : *this) {
                acc = static_cast<Acc>(fn(acc, el));
            }
            return acc;
        }

        template<typename Fn>
        T reduce(Fn&& fn) const {
            if (this->empty()) return T{};
            T acc = (*this)[0];
            for (size_t i = 1; i < this->size(); ++i) {
                acc = static_cast<T>(fn(acc, (*this)[i]));
            }
            return acc;
        }

        template<typename Acc, typename Fn>
        Acc reduce(Acc init, Fn&& fn) const {
            return this->fold(std::move(init), std::forward<Fn>(fn));
        }

        T sum() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            T acc{};
            for (const auto& el : *this) {
                acc = static_cast<T>(acc + el);
            }
            return acc;
        }

        T product() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) return T{};
            T acc = T{1};
            for (const auto& el : *this) {
                acc = static_cast<T>(acc * el);
            }
            return acc;
        }

        T min() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) throw std::runtime_error("min() on empty list");
            return *std::min_element(this->begin(), this->end());
        }

        T max() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) throw std::runtime_error("max() on empty list");
            return *std::max_element(this->begin(), this->end());
        }

        int32_t argmin() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) throw std::runtime_error("argmin() on empty list");
            auto it = std::min_element(this->begin(), this->end());
            return static_cast<int32_t>(std::distance(this->begin(), it));
        }

        int32_t argmax() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) throw std::runtime_error("argmax() on empty list");
            auto it = std::max_element(this->begin(), this->end());
            return static_cast<int32_t>(std::distance(this->begin(), it));
        }

        double mean() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) return 0.0;
            double acc = 0.0;
            for (const auto& el : *this) {
                acc += static_cast<double>(el);
            }
            return acc / static_cast<double>(this->size());
        }

        double quantile(double q) const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) throw std::runtime_error("quantile() on empty list");
            if (!(q >= 0.0 && q <= 1.0)) throw std::runtime_error("quantile() q must be in [0.0, 1.0]");
            std::vector<T> sorted(this->begin(), this->end());
            std::sort(sorted.begin(), sorted.end());
            const double pos = q * static_cast<double>(sorted.size() - 1);
            const size_t lo = static_cast<size_t>(std::floor(pos));
            const size_t hi = static_cast<size_t>(std::ceil(pos));
            const double frac = pos - static_cast<double>(lo);
            return static_cast<double>(sorted[lo]) * (1.0 - frac) + static_cast<double>(sorted[hi]) * frac;
        }

        double median() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            return quantile(0.5);
        }

        double variance() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->empty()) return 0.0;
            const double m = mean();
            double acc = 0.0;
            for (const auto& el : *this) {
                const double d = static_cast<double>(el) - m;
                acc += d * d;
            }
            return acc / static_cast<double>(this->size());
        }

        double std() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            return std::sqrt(variance());
        }

        HorizonList<T> cumsum() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<T> result;
            result.reserve(this->size());
            T acc{};
            for (const auto& el : *this) {
                acc = static_cast<T>(acc + el);
                result.push_back(acc);
            }
            return result;
        }

        double dot(const HorizonList<T>& other) const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            if (this->size() != other.size()) throw std::runtime_error("dot() size mismatch");
            double acc = 0.0;
            for (size_t i = 0; i < this->size(); ++i) {
                acc += static_cast<double>((*this)[i]) * static_cast<double>(other[i]);
            }
            return acc;
        }

        double norm() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            return std::sqrt(dot(*this));
        }

        HorizonList<double> normalized() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<double> result;
            result.reserve(this->size());
            const double n = norm();
            if (n == 0.0) {
                result.assign(this->size(), 0.0);
                return result;
            }
            for (const auto& el : *this) {
                result.push_back(static_cast<double>(el) / n);
            }
            return result;
        }

        HorizonList<T> scale(double k) const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<T> result;
            result.reserve(this->size());
            for (const auto& el : *this) {
                result.push_back(static_cast<T>(static_cast<double>(el) * k));
            }
            return result;
        }

        HorizonList<T> addScalar(double k) const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<T> result;
            result.reserve(this->size());
            for (const auto& el : *this) {
                result.push_back(static_cast<T>(static_cast<double>(el) + k));
            }
            return result;
        }

        HorizonList<T> clamp(T lo, T hi) const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<T> result;
            result.reserve(this->size());
            for (const auto& el : *this) {
                result.push_back(std::clamp(el, lo, hi));
            }
            return result;
        }

        HorizonList<T> abs() const requires (std::is_arithmetic_v<T> && !std::is_same_v<T, bool>) {
            HorizonList<T> result;
            result.reserve(this->size());
            for (const auto& el : *this) {
                if constexpr (std::is_signed_v<T>) {
                    result.push_back(el < T{0} ? static_cast<T>(-el) : el);
                } else {
                    result.push_back(el);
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

    // Recursive N-D HorizonList allocation helpers
    template<typename ListT>
    inline ListT allocListND(size_t d0) {
        return ListT::alloc(d0);
    }

    template<typename ListT, typename... RestDims>
    requires (sizeof...(RestDims) > 0)
    inline ListT allocListND(size_t d0, RestDims... rest) {
        using InnerT = typename ListT::value_type;
        ListT result;
        result.reserve(d0);
        for (size_t i = 0; i < d0; ++i) {
            result.push_back(allocListND<InnerT>(rest...));
        }
        return result;
    }

    template<typename ListT, typename InitT>
    inline ListT allocListNDInit(size_t d0, const InitT& initVal) {
        using ElemT = typename ListT::value_type;
        return ListT::alloc(d0, static_cast<ElemT>(initVal));
    }

    template<typename ListT, typename... RestArgs>
    requires (sizeof...(RestArgs) > 1)
    inline ListT allocListNDInit(size_t d0, RestArgs&&... rest) {
        using InnerT = typename ListT::value_type;
        ListT result;
        result.reserve(d0);
        for (size_t i = 0; i < d0; ++i) {
            result.push_back(allocListNDInit<InnerT>(std::forward<RestArgs>(rest)...));
        }
        return result;
    }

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
            template <typename Raw, int FracBits>
            inline Fixed<Raw, FracBits> sin(Fixed<Raw, FracBits> x) {
                return Fixed<Raw, FracBits>(std::sin(static_cast<double>(x)));
            }
            inline double cos(double x) {
                return std::cos(x);
            }
            template <typename Raw, int FracBits>
            inline Fixed<Raw, FracBits> cos(Fixed<Raw, FracBits> x) {
                return Fixed<Raw, FracBits>(std::cos(static_cast<double>(x)));
            }
            inline double sqrt(double x) {
                return std::sqrt(x);
            }
            template <typename Raw, int FracBits>
            inline Fixed<Raw, FracBits> sqrt(Fixed<Raw, FracBits> x) {
                return Fixed<Raw, FracBits>(std::sqrt(static_cast<double>(x)));
            }
            inline double abs(double x) {
                return std::abs(x);
            }
            template <typename Raw, int FracBits>
            inline Fixed<Raw, FracBits> abs(Fixed<Raw, FracBits> x) {
                return Fixed<Raw, FracBits>::fromRaw(x.raw < 0 ? static_cast<Raw>(-x.raw) : x.raw);
            }
            inline double pow(double x, double y) {
                return std::pow(x, y);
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

        struct State {
            std::string name;
            std::string path;
            const State* parent_ptr = nullptr;
            std::vector<const State*> child_ptrs;
            std::vector<const State*> sibling_ptrs;

            State() = default;
            State(std::string n, std::string p, const State* par = nullptr)
                : name(std::move(n)), path(std::move(p)), parent_ptr(par) {}

            bool isEmpty() const { return path.empty(); }
            State parent() const { return parent_ptr ? *parent_ptr : State{}; }
            HorizonList<State> children() const {
                HorizonList<State> res;
                res.reserve(child_ptrs.size());
                for (const auto* c : child_ptrs) if (c) res.push_back(*c);
                return res;
            }
            HorizonList<State> siblings() const {
                HorizonList<State> res;
                res.reserve(sibling_ptrs.size());
                for (const auto* s : sibling_ptrs) if (s) res.push_back(*s);
                return res;
            }
            bool operator==(const State& other) const { return path == other.path; }
            bool operator!=(const State& other) const { return path != other.path; }
            bool operator==(const std::string& s) const { return path == s || name == s; }
            bool operator!=(const std::string& s) const { return !(*this == s); }
            std::string toString() const { return path.empty() ? std::string("<none>") : path; }
        };

        class Exception : public std::exception {
        public:
            std::string message;
            Exception(std::string msg = "Horizon System Exception") : message(std::move(msg)) {}
            virtual const char* what() const noexcept override { return message.c_str(); }
            std::string get_message() const { return message; }
            std::string getMessage() const { return message; }
            std::string toString() const { return message; }
            virtual void raise() const { throw *this; }
        };

        class RuntimeException : public Exception {
        public:
            RuntimeException(std::string msg = "Runtime Error") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class ValueError : public Exception {
        public:
            ValueError(std::string msg = "Value Error") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class ValidationError : public ValueError {
        public:
            ValidationError(std::string msg = "Validation Error") : ValueError(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class ParseError : public ValueError {
        public:
            ParseError(std::string msg = "Parse Error") : ValueError(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class KilledException : public Exception {
        public:
            KilledException(std::string msg = "Process interrupted (SIGINT)") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        namespace String {
            inline std::string trim(const std::string& s) {
                size_t start = 0;
                while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) {
                    ++start;
                }
                size_t end = s.size();
                while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) {
                    --end;
                }
                return s.substr(start, end - start);
            }

            inline std::string toLower(const std::string& s) {
                std::string res = s;
                for (char& c : res) {
                    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
                }
                return res;
            }

            inline std::string toUpper(const std::string& s) {
                std::string res = s;
                for (char& c : res) {
                    c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
                }
                return res;
            }

            namespace _detail {
                template<typename T>
                inline T parseSignedInt(const std::string& s, const char* typeName) {
                    std::string trimmed = trim(s);
                    if (trimmed.empty()) {
                        throw ParseError(std::string("Invalid ") + typeName + ": '" + s + "'");
                    }
                    char* endptr = nullptr;
                    errno = 0;
                    long long val = std::strtoll(trimmed.c_str(), &endptr, 10);
                    if (errno == ERANGE || endptr == trimmed.c_str() || static_cast<size_t>(endptr - trimmed.c_str()) != trimmed.size()) {
                        throw ParseError(std::string("Invalid ") + typeName + ": '" + s + "'");
                    }
                    if (val < static_cast<long long>(std::numeric_limits<T>::min()) ||
                        val > static_cast<long long>(std::numeric_limits<T>::max())) {
                        throw ParseError(std::string("Invalid ") + typeName + " (out of range): '" + s + "'");
                    }
                    return static_cast<T>(val);
                }

                template<typename T>
                inline T parseUnsignedInt(const std::string& s, const char* typeName) {
                    std::string trimmed = trim(s);
                    if (trimmed.empty() || trimmed[0] == '-') {
                        throw ParseError(std::string("Invalid ") + typeName + ": '" + s + "'");
                    }
                    char* endptr = nullptr;
                    errno = 0;
                    unsigned long long val = std::strtoull(trimmed.c_str(), &endptr, 10);
                    if (errno == ERANGE || endptr == trimmed.c_str() || static_cast<size_t>(endptr - trimmed.c_str()) != trimmed.size()) {
                        throw ParseError(std::string("Invalid ") + typeName + ": '" + s + "'");
                    }
                    if (val > static_cast<unsigned long long>(std::numeric_limits<T>::max())) {
                        throw ParseError(std::string("Invalid ") + typeName + " (out of range): '" + s + "'");
                    }
                    return static_cast<T>(val);
                }
            }

            inline int8_t parseInt8(const std::string& s) { return _detail::parseSignedInt<int8_t>(s, "int8"); }
            inline int16_t parseInt16(const std::string& s) { return _detail::parseSignedInt<int16_t>(s, "int16"); }
            inline int32_t parseInt32(const std::string& s) { return _detail::parseSignedInt<int32_t>(s, "int32"); }
            inline int64_t parseInt64(const std::string& s) { return _detail::parseSignedInt<int64_t>(s, "int64"); }

            inline uint8_t parseUint8(const std::string& s) { return _detail::parseUnsignedInt<uint8_t>(s, "uint8"); }
            inline uint16_t parseUint16(const std::string& s) { return _detail::parseUnsignedInt<uint16_t>(s, "uint16"); }
            inline uint32_t parseUint32(const std::string& s) { return _detail::parseUnsignedInt<uint32_t>(s, "uint32"); }
            inline uint64_t parseUint64(const std::string& s) { return _detail::parseUnsignedInt<uint64_t>(s, "uint64"); }

            inline float parseFloat32(const std::string& s) {
                std::string trimmed = trim(s);
                if (trimmed.empty()) {
                    throw ParseError("Invalid float32: '" + s + "'");
                }
                char* endptr = nullptr;
                errno = 0;
                float val = std::strtof(trimmed.c_str(), &endptr);
                if (errno == ERANGE || endptr == trimmed.c_str() || static_cast<size_t>(endptr - trimmed.c_str()) != trimmed.size()) {
                    throw ParseError("Invalid float32: '" + s + "'");
                }
                return val;
            }

            inline double parseFloat64(const std::string& s) {
                std::string trimmed = trim(s);
                if (trimmed.empty()) {
                    throw ParseError("Invalid float64: '" + s + "'");
                }
                char* endptr = nullptr;
                errno = 0;
                double val = std::strtod(trimmed.c_str(), &endptr);
                if (errno == ERANGE || endptr == trimmed.c_str() || static_cast<size_t>(endptr - trimmed.c_str()) != trimmed.size()) {
                    throw ParseError("Invalid float64: '" + s + "'");
                }
                return val;
            }

            inline bool parseBool(const std::string& s) {
                std::string lower = toLower(trim(s));
                if (lower == "true" || lower == "1") return true;
                if (lower == "false" || lower == "0") return false;
                throw ParseError("Invalid bool: '" + s + "'");
            }
        }

        inline std::atomic<bool> g_sigint_received{false};
        inline void _horizon_sigint_handler(int) {
            if (g_sigint_received.exchange(true, std::memory_order_acq_rel)) {
                std::_Exit(130);
            }
        }
        inline void install_signal_handlers() {
            std::signal(SIGINT, _horizon_sigint_handler);
        }

        class NetworkException : public Exception {
        public:
            NetworkException(std::string msg = "Network Error") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class PermissionException : public NetworkException {
        public:
            PermissionException(std::string msg = "Permission Denied") : NetworkException(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class RpcTimeoutException : public NetworkException {
        public:
            RpcTimeoutException(std::string msg = "RPC Request Timed Out") : NetworkException(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class BrokerUnavailableException : public NetworkException {
        public:
            BrokerUnavailableException(std::string msg = "Message broker is not running (/tmp/horizon_broker.sock unreachable)") : NetworkException(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class TargetOfflineException : public NetworkException {
        public:
            TargetOfflineException(std::string msg = "Target app is offline or not in a shared broadcastGroup") : NetworkException(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class NullReferenceException : public Exception {
        public:
            NullReferenceException(std::string msg = "Null Reference Access") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        class ArithmeticException : public Exception {
        public:
            ArithmeticException(std::string msg = "Arithmetic Error") : Exception(std::move(msg)) {}
            void raise() const override { throw *this; }
        };

        struct ScopeGuard {
            std::function<void()> fn;
            explicit ScopeGuard(std::function<void()> f) : fn(std::move(f)) {}
            ScopeGuard(const ScopeGuard&) = delete;
            ScopeGuard& operator=(const ScopeGuard&) = delete;
            ~ScopeGuard() { if (fn) fn(); }
        };

        template<typename A, typename B>
        inline auto checked_div(A a, B b) {
            if constexpr (std::is_integral_v<A> && std::is_integral_v<B>) {
                if (b == 0) throw ArithmeticException("Division by zero");
            }
            return a / b;
        }

        inline uint32_t default_parallel_workers() {
            unsigned int hw = std::thread::hardware_concurrency();
            return hw > 0 ? hw : 4U;
        }

        inline void pin_current_thread_to_core(int32_t coreId) {
            if (coreId < 0) return;
#if defined(__linux__)
            cpu_set_t cpuset;
            CPU_ZERO(&cpuset);
            CPU_SET(static_cast<size_t>(coreId), &cpuset);
            ::pthread_setaffinity_np(::pthread_self(), sizeof(cpu_set_t), &cpuset);
#elif defined(_WIN32)
            if (coreId < 64) {
                ::SetThreadAffinityMask(::GetCurrentThread(), static_cast<DWORD_PTR>(1ULL) << coreId);
            }
#elif defined(__APPLE__)
            // Best-effort affinity tag hint on XNU (macOS does not permit strict core pinning)
            thread_affinity_policy_data_t policy = { static_cast<integer_t>(coreId + 1) };
            ::thread_policy_set(
                ::pthread_mach_thread_np(::pthread_self()),
                THREAD_AFFINITY_POLICY,
                reinterpret_cast<thread_policy_t>(&policy),
                THREAD_AFFINITY_POLICY_COUNT
            );
#else
            (void)coreId;
#endif
        }

        inline std::vector<int32_t> resolve_affinity_slice(
            std::optional<int64_t> startOpt,
            std::optional<int64_t> stopOpt,
            std::optional<int64_t> stepOpt
        ) {
            int64_t n = static_cast<int64_t>(default_parallel_workers());
            int64_t step = stepOpt.value_or(1);
            if (step == 0) throw ValueError("Core affinity slice step cannot be 0");

            int64_t start = startOpt.has_value() ? *startOpt : (step > 0 ? 0 : n - 1);
            int64_t stop  = stopOpt.has_value()  ? *stopOpt  : (step > 0 ? n : -n - 1);

            if (start < 0) start += n;
            if (stopOpt.has_value() && stop < 0) stop += n;

            if (step > 0) {
                if (start < 0) start = 0;
                if (start > n) start = n;
                if (stop < 0) stop = 0;
                if (stop > n) stop = n;
            } else {
                if (start < -1) start = -1;
                if (start >= n) start = n - 1;
                if (stop < -1) stop = -1;
                if (stop >= n) stop = n - 1;
            }

            std::vector<int32_t> cores;
            if (step > 0) {
                for (int64_t i = start; i < stop; i += step) {
                    cores.push_back(static_cast<int32_t>(i));
                }
            } else {
                for (int64_t i = start; i > stop; i += step) {
                    cores.push_back(static_cast<int32_t>(i));
                }
            }
            return cores;
        }

        inline std::vector<int32_t> resolve_affinity_list(std::initializer_list<int64_t> rawCores) {
            int64_t n = static_cast<int64_t>(default_parallel_workers());
            std::vector<int32_t> cores;
            cores.reserve(rawCores.size());
            for (int64_t c : rawCores) {
                if (c < 0) c += n;
                if (c >= 0 && c < n) {
                    int32_t id = static_cast<int32_t>(c);
                    if (std::find(cores.begin(), cores.end(), id) == cores.end()) {
                        cores.push_back(id);
                    }
                }
            }
            return cores;
        }

        // Thread-local cooperative cancellation flag (inherited by @parallel / @distributed workers)
        inline thread_local std::atomic<bool>* current_abort_flag = nullptr;

        inline bool is_current_task_aborted() {
            return current_abort_flag && current_abort_flag->load(std::memory_order_relaxed);
        }

        template<typename IndexType, typename BodyFn>
        inline void parallel_for_range(IndexType start, IndexType end, bool inclusive, const std::vector<int32_t>& affinityCores, BodyFn&& body) {
            long long s = static_cast<long long>(start);
            long long e = static_cast<long long>(end) + (inclusive ? 1LL : 0LL);
            long long total = e - s;
            if (total <= 0) return;

            std::atomic<bool>* parentAbort = current_abort_flag;
            long long maxWorkers = affinityCores.empty()
                ? 1LL
                : static_cast<long long>(affinityCores.size());
            long long numWorkers = std::min<long long>(total, maxWorkers);

            if (numWorkers <= 1) {
                if (affinityCores.size() == 1) {
                    std::thread single([&]() {
                        current_abort_flag = parentAbort;
                        pin_current_thread_to_core(affinityCores[0]);
                        for (long long i = s; i < e; ++i) {
                            if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                            body(static_cast<IndexType>(i));
                        }
                        current_abort_flag = nullptr;
                    });
                    single.join();
                } else {
                    for (long long i = s; i < e; ++i) {
                        if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                        body(static_cast<IndexType>(i));
                    }
                }
                return;
            }

            std::atomic<long long> nextIdx{s};
            std::vector<std::thread> workers;
            workers.reserve(static_cast<size_t>(numWorkers));
            for (long long w = 0; w < numWorkers; ++w) {
                int32_t coreId = affinityCores[static_cast<size_t>(w)];
                workers.emplace_back([&, coreId]() {
                    current_abort_flag = parentAbort;
                    pin_current_thread_to_core(coreId);
                    while (true) {
                        if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                        long long idx = nextIdx.fetch_add(1, std::memory_order_relaxed);
                        if (idx >= e) break;
                        body(static_cast<IndexType>(idx));
                    }
                    current_abort_flag = nullptr;
                });
            }
            for (auto& t : workers) {
                if (t.joinable()) t.join();
            }
        }

        template<typename IndexType, typename BodyFn>
        inline void parallel_for_range(IndexType start, IndexType end, bool inclusive, BodyFn&& body) {
            long long s = static_cast<long long>(start);
            long long e = static_cast<long long>(end) + (inclusive ? 1LL : 0LL);
            long long total = e - s;
            if (total <= 0) return;
            std::atomic<bool>* parentAbort = current_abort_flag;
            unsigned int hw = std::thread::hardware_concurrency();
            if (hw == 0) hw = 4;
            long long numWorkers = std::min<long long>(total, static_cast<long long>(hw));
            if (numWorkers <= 1) {
                for (long long i = s; i < e; ++i) {
                    if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                    body(static_cast<IndexType>(i));
                }
                return;
            }
            std::atomic<long long> nextIdx{s};
            std::vector<std::thread> workers;
            workers.reserve(static_cast<size_t>(numWorkers));
            for (long long w = 0; w < numWorkers; ++w) {
                workers.emplace_back([&]() {
                    current_abort_flag = parentAbort;
                    while (true) {
                        if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                        long long idx = nextIdx.fetch_add(1, std::memory_order_relaxed);
                        if (idx >= e) break;
                        body(static_cast<IndexType>(idx));
                    }
                    current_abort_flag = nullptr;
                });
            }
            for (auto& t : workers) {
                if (t.joinable()) t.join();
            }
        }

        inline int32_t resolveCoreCountFrac(double frac) {
            unsigned int hw = std::thread::hardware_concurrency();
            if (hw == 0) hw = 4;
            if (frac <= 0.0) return 1;
            if (frac >= 1.0) return static_cast<int32_t>(hw);
            int32_t n = static_cast<int32_t>(std::floor(static_cast<double>(hw) * frac));
            return n < 1 ? 1 : n;
        }

        inline int32_t resolveCoreCountInt(int32_t count) {
            unsigned int hw = std::thread::hardware_concurrency();
            if (hw == 0) hw = 4;
            if (count > 0) return count;
            if (count < 0) {
                int32_t n = static_cast<int32_t>(hw) + count;
                return n < 1 ? 1 : n;
            }
            return static_cast<int32_t>(hw);
        }

        template<typename IndexType, typename BodyFn>
        inline void parallel_for_range_cores(IndexType start, IndexType end, bool inclusive, int32_t maxThreads, BodyFn&& body) {
            long long s = static_cast<long long>(start);
            long long e = static_cast<long long>(end) + (inclusive ? 1LL : 0LL);
            long long total = e - s;
            if (total <= 0) return;
            std::atomic<bool>* parentAbort = current_abort_flag;
            long long numWorkers = std::min<long long>(total, static_cast<long long>(std::max<int32_t>(1, maxThreads)));
            if (numWorkers <= 1) {
                for (long long i = s; i < e; ++i) {
                    if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                    body(static_cast<IndexType>(i));
                }
                return;
            }
            std::atomic<long long> nextIdx{s};
            std::vector<std::thread> workers;
            workers.reserve(static_cast<size_t>(numWorkers));
            for (long long w = 0; w < numWorkers; ++w) {
                workers.emplace_back([&]() {
                    current_abort_flag = parentAbort;
                    while (true) {
                        if (parentAbort && parentAbort->load(std::memory_order_relaxed)) break;
                        long long idx = nextIdx.fetch_add(1, std::memory_order_relaxed);
                        if (idx >= e) break;
                        body(static_cast<IndexType>(idx));
                    }
                    current_abort_flag = nullptr;
                });
            }
            for (auto& t : workers) {
                if (t.joinable()) t.join();
            }
        }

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
                        else if (targetType == "ValidationError" && dynamic_cast<const ValidationError*>(&e)) match = true;
                        else if (targetType == "ParseError" && dynamic_cast<const ParseError*>(&e)) match = true;
                        else if (targetType == "KilledException" && dynamic_cast<const KilledException*>(&e)) match = true;
                        else if (targetType == "PermissionException" && dynamic_cast<const PermissionException*>(&e)) match = true;
                        else if (targetType == "RpcTimeoutException" && dynamic_cast<const RpcTimeoutException*>(&e)) match = true;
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

        // (current_abort_flag declared above parallel_for_range)

        template<typename T>
        inline T* check_null(T* ptr, const std::string& memberName) {
            if (!ptr) __horizon_exception_engine.raise(NullReferenceException("Accessing member '" + memberName + "' of null"));
            return ptr;
        }

        inline size_t wrap_index(int64_t idx, size_t len) {
            if (len == 0) return 0;
            int64_t n = static_cast<int64_t>(len);
            int64_t r = idx % n;
            return static_cast<size_t>(r < 0 ? r + n : r);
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
            void interrupt_all() {
                std::lock_guard<std::mutex> lock(mtx);
                is_interrupted = true;
                cv.notify_all();
            }
            void reset() { is_interrupted = false; }
        };

        class StateChangeException : public std::exception {
        public:
            const char* what() const noexcept override { return "StateChange"; }
        };

#ifdef __linux__
        struct FiberTask;
        inline thread_local FiberTask* current_fiber = nullptr;
        inline void fiber_yield_until(
            std::chrono::steady_clock::time_point wake_at,
            const std::atomic<bool>* killed_flag,
            const std::string* req_state);
#endif
        inline void fiber_yield_once(
            const std::atomic<bool>* killed_flag = nullptr,
            const std::string* req_state = nullptr);

        template<typename T, typename U, typename S>
        auto await_future(std::future<T>& f, U* unit, const S& requested_state) {
            if constexpr (std::is_void_v<T>) {
#ifdef __linux__
                if (current_fiber) {
                    while (f.wait_for(std::chrono::milliseconds(0)) != std::future_status::ready) {
                        if (g_sigint_received.load(std::memory_order_acquire)) {
                            throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                        }
                        if (unit->_is_killed || !requested_state.empty()) {
                            throw StateChangeException();
                        }
                        fiber_yield_until(std::chrono::steady_clock::now() + std::chrono::milliseconds(2), &unit->_is_killed, &requested_state);
                    }
                    f.get();
                    if (unit->_is_killed || !requested_state.empty()) {
                        throw StateChangeException();
                    }
                    return;
                }
#endif
                while (f.wait_for(std::chrono::milliseconds(50)) != std::future_status::ready) {
                    if (g_sigint_received.load(std::memory_order_acquire)) {
                        throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                    }
                    if (unit->_is_killed || !requested_state.empty()) {
                        throw StateChangeException();
                    }
                }
                f.get();
                if (unit->_is_killed || !requested_state.empty()) {
                    throw StateChangeException();
                }
            } else {
#ifdef __linux__
                if (current_fiber) {
                    while (f.wait_for(std::chrono::milliseconds(0)) != std::future_status::ready) {
                        if (g_sigint_received.load(std::memory_order_acquire)) {
                            throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                        }
                        if (unit->_is_killed || !requested_state.empty()) {
                            throw StateChangeException();
                        }
                        fiber_yield_until(std::chrono::steady_clock::now() + std::chrono::milliseconds(2), &unit->_is_killed, &requested_state);
                    }
                    T res = f.get();
                    if (unit->_is_killed || !requested_state.empty()) {
                        throw StateChangeException();
                    }
                    return res;
                }
#endif
                while (f.wait_for(std::chrono::milliseconds(50)) != std::future_status::ready) {
                    if (g_sigint_received.load(std::memory_order_acquire)) {
                        throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                    }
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
                    auto delta = std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(seconds));
                    auto end = std::chrono::steady_clock::now() + delta;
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
            auto delta = std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(f.seconds));
            auto end = start + delta;
#ifdef __linux__
            if (current_fiber) {
                while (std::chrono::steady_clock::now() < end) {
                    if (g_sigint_received.load(std::memory_order_acquire)) {
                        throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                    }
                    if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                        throw StateChangeException();
                    }
                    fiber_yield_until(end, &unit->_is_killed, &requested_state);
                }
                if (unit->_is_killed || !requested_state.empty()) {
                    throw StateChangeException();
                }
                return;
            }
#endif
            auto& ctx = unit->_interrupt_ctx;
            std::unique_lock<std::mutex> lock(ctx.mtx);
            while (std::chrono::steady_clock::now() < end) {
                if (g_sigint_received.load(std::memory_order_acquire)) {
                    throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                }
                if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                    throw StateChangeException();
                }
                auto now = std::chrono::steady_clock::now();
                if (now >= end) break;
                ctx.cv.wait_until(lock, std::min(end, now + std::chrono::milliseconds(50)));
            }
            if (unit->_is_killed || !requested_state.empty()) {
                throw StateChangeException();
            }
        }

        // ─── Async Join (&&) ────────────────────────────────────────────────────
        // Polls all futures concurrently until ALL are ready, then returns a tuple.
        // Respects unit kill/state-change interrupts.

        // ─── Cancelable TaskFuture<T> (created by `.{ ... }` async blocks) ───────
        template<typename T = void>
        struct TaskFuture {
            std::shared_future<T> fut;
            std::shared_ptr<std::atomic<bool>> abort_flag;

            TaskFuture() = default;
            TaskFuture(std::shared_future<T> f, std::shared_ptr<std::atomic<bool>> af)
                : fut(std::move(f)), abort_flag(std::move(af)) {}
            TaskFuture(std::future<T> f)
                : fut(f.share()), abort_flag(std::make_shared<std::atomic<bool>>(false)) {}

            void cancel() const {
                if (abort_flag) abort_flag->store(true, std::memory_order_relaxed);
            }
            bool isCancelled() const {
                return abort_flag && abort_flag->load(std::memory_order_relaxed);
            }
            bool isDone() const {
                return !fut.valid() || fut.wait_for(std::chrono::seconds(0)) == std::future_status::ready;
            }
            bool valid() const { return fut.valid(); }
            T get() const {
                if (!fut.valid()) {
                    if constexpr (!std::is_void_v<T>) return T{};
                    else return;
                }
                return fut.get();
            }
        };

        template<typename Fn>
        inline auto spawn_task(Fn&& fn) {
            using R = std::invoke_result_t<std::decay_t<Fn>>;
            auto abortFlag = std::make_shared<std::atomic<bool>>(false);
            auto prom = std::make_shared<std::promise<R>>();
            auto sfut = prom->get_future().share();
            std::thread([f = std::forward<Fn>(fn), prom, abortFlag]() mutable {
                current_abort_flag = abortFlag.get();
                try {
                    if constexpr (std::is_void_v<R>) {
                        f();
                        prom->set_value();
                    } else {
                        prom->set_value(f());
                    }
                } catch (...) {
                    try { prom->set_exception(std::current_exception()); } catch (...) {}
                }
                current_abort_flag = nullptr;
            }).detach();
            return TaskFuture<R>(std::move(sfut), std::move(abortFlag));
        }

        template<typename T, typename U, typename S>
        auto await_future(TaskFuture<T> tf, U* unit, const S& requested_state) {
            if (!tf.valid()) {
                if constexpr (!std::is_void_v<T>) return T{};
                else return;
            }
            while (tf.fut.wait_for(std::chrono::milliseconds(5)) != std::future_status::ready) {
                if (unit && (unit->_is_killed || !requested_state.empty())) {
                    tf.cancel();
                    if (unit->_is_killed) throw KilledException();
                    throw StateChangeException();
                }
                if (current_abort_flag && current_abort_flag->load(std::memory_order_relaxed)) {
                    tf.cancel();
                    if constexpr (!std::is_void_v<T>) return T{};
                    else return;
                }
            }
            return tf.get();
        }

        template<typename T>
        auto await_future(TaskFuture<T> tf) {
            if (!tf.valid()) {
                if constexpr (!std::is_void_v<T>) return T{};
                else return;
            }
            while (tf.fut.wait_for(std::chrono::milliseconds(5)) != std::future_status::ready) {
                if (current_abort_flag && current_abort_flag->load(std::memory_order_relaxed)) {
                    tf.cancel();
                    if constexpr (!std::is_void_v<T>) return T{};
                    else return;
                }
            }
            return tf.get();
        }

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

        class HierarchyNode {
        public:
            mutable std::mutex _hierarchy_mtx;
            HierarchyNode* _parent = nullptr;
            std::vector<HierarchyNode*> _children;

            static inline thread_local HierarchyNode* current_owner = nullptr;
            static inline thread_local std::string active_inherit_sig;
            static inline std::atomic<int64_t> _live_nodes{0};
            static int64_t liveNodes() { return _live_nodes.load(std::memory_order_acquire); }

            std::atomic<int32_t> _active_fibers{0};
            std::atomic<bool> _owned_by_parent{false};
            std::atomic<bool> _pending_delete{false};
            std::atomic<bool> _deleted{false};

            struct OwnerScope {
                HierarchyNode* prev;
                explicit OwnerScope(HierarchyNode* node) : prev(current_owner) { current_owner = node; }
                ~OwnerScope() { current_owner = prev; }
            };

            struct InheritSigScope {
                std::string prev;
                explicit InheritSigScope(const std::string& sig) : prev(active_inherit_sig) { active_inherit_sig = sig; }
                ~InheritSigScope() { active_inherit_sig = prev; }
            };

            HierarchyNode() {
                _live_nodes.fetch_add(1, std::memory_order_relaxed);
                if (current_owner && current_owner != this) {
                    _parent = current_owner;
                    _owned_by_parent.store(true, std::memory_order_release);
                    current_owner->_attachChild(this);
                }
            }

            virtual ~HierarchyNode() {
                _live_nodes.fetch_sub(1, std::memory_order_relaxed);
                if (_parent) {
                    _parent->_detachChild(this);
                    _parent = nullptr;
                }
                _releaseOwnedChildren();
            }

            void _attachChild(HierarchyNode* child) {
                if (!child || child == this) return;
                std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                if (std::find(_children.begin(), _children.end(), child) == _children.end()) {
                    _children.push_back(child);
                }
            }

            void _detachChild(HierarchyNode* child) {
                if (!child) return;
                std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                _children.erase(std::remove(_children.begin(), _children.end(), child), _children.end());
            }

            bool _hasChildren() const {
                std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                return !_children.empty();
            }

            virtual bool _isKilledNode() const { return false; }
            virtual void _killIfUnit() {}

            void _killChildren() {
                std::vector<HierarchyNode*> kids;
                {
                    std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                    kids = _children;
                }
                for (auto* c : kids) {
                    if (c && !c->_isKilledNode()) {
                        c->_killIfUnit();
                    }
                }
            }

            void _tryReap() {
                if (!_pending_delete.load(std::memory_order_acquire)) return;
                if (_active_fibers.load(std::memory_order_acquire) != 0) return;
                if (_deleted.exchange(true, std::memory_order_acq_rel)) return;
                delete this;
            }

            void _releaseOwnedChildren() {
                std::vector<HierarchyNode*> kids;
                {
                    std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                    kids.swap(_children);
                }
                for (auto it = kids.rbegin(); it != kids.rend(); ++it) {
                    HierarchyNode* c = *it;
                    if (!c) continue;
                    {
                        std::lock_guard<std::mutex> clock(c->_hierarchy_mtx);
                        if (c->_parent == this) c->_parent = nullptr;
                    }
                    if (c->_owned_by_parent.load(std::memory_order_acquire)) {
                        c->_pending_delete.store(true, std::memory_order_release);
                        c->_tryReap();
                    }
                }
            }

            virtual void _dispatchInherit(const std::string&, const std::vector<std::any>&) {}

            void _propagateInheritSubtree(const std::string& sig, const std::vector<std::any>& args) {
                std::vector<HierarchyNode*> kids;
                {
                    std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                    kids = _children;
                }
                for (auto* c : kids) {
                    if (c && !c->_isKilledNode()) {
                        {
                            InheritSigScope _ig(sig);
                            c->_dispatchInherit(sig, args);
                        }
                        c->_propagateInheritSubtree(sig, args);
                    }
                }
            }

            void _propagateInherit(const std::string& sig, const std::vector<std::any>& args) {
                if (sig == active_inherit_sig) return;
                _propagateInheritSubtree(sig, args);
            }

            template<typename T>
            Horizon::HorizonList<std::remove_pointer_t<T>*> getChildren() const {
                using RawT = std::remove_pointer_t<T>;
                Horizon::HorizonList<RawT*> out;
                std::vector<HierarchyNode*> kids;
                {
                    std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                    kids = _children;
                }
                for (auto* c : kids) {
                    if (c && !c->_isKilledNode()) {
                        if (auto* typed = dynamic_cast<RawT*>(c)) {
                            out.push_back(typed);
                        }
                    }
                }
                return out;
            }

            template<typename RawT>
            void _collectOffspring(Horizon::HorizonList<RawT*>& out) const {
                std::vector<HierarchyNode*> kids;
                {
                    std::lock_guard<std::mutex> lock(_hierarchy_mtx);
                    kids = _children;
                }
                for (auto* c : kids) {
                    if (c && !c->_isKilledNode()) {
                        if (auto* typed = dynamic_cast<RawT*>(c)) {
                            out.push_back(typed);
                        }
                        c->_collectOffspring<RawT>(out);
                    }
                }
            }

            template<typename T>
            Horizon::HorizonList<std::remove_pointer_t<T>*> getOffspring() const {
                using RawT = std::remove_pointer_t<T>;
                Horizon::HorizonList<RawT*> out;
                _collectOffspring<RawT>(out);
                return out;
            }

            template<typename T>
            std::remove_pointer_t<T>* _resolveInherited(bool required, const char* typeName, const char* ownerName) const {
                using RawT = std::remove_pointer_t<T>;
                const HierarchyNode* anc = _parent;
                while (anc) {
                    if (auto* selfTyped = dynamic_cast<RawT*>(const_cast<HierarchyNode*>(anc))) {
                        return selfTyped;
                    }
                    std::vector<HierarchyNode*> kids;
                    {
                        std::lock_guard<std::mutex> lock(anc->_hierarchy_mtx);
                        kids = anc->_children;
                    }
                    for (auto it = kids.rbegin(); it != kids.rend(); ++it) {
                        HierarchyNode* c = *it;
                        if (c && c != this && !c->_isKilledNode()) {
                            if (auto* childTyped = dynamic_cast<RawT*>(c)) {
                                return childTyped;
                            }
                        }
                    }
                    anc = anc->_parent;
                }
                if (required) {
                    throw RuntimeException(std::string("Inherited dependency '") + typeName +
                                           "' not found in ancestor hierarchy of '" + ownerName + "'");
                }
                return nullptr;
            }
        };

        namespace Distributed {
            struct AppDescriptor {
                std::string id;
                std::string uuid;
                HorizonList<std::string> ports;
                std::vector<std::string> groups;
            };

            inline std::vector<std::string> splitCsvGroups(const std::string& csv) {
                std::vector<std::string> res;
                std::stringstream ss(csv);
                std::string g;
                while (std::getline(ss, g, ',')) {
                    if (!g.empty()) res.push_back(g);
                }
                return res;
            }

            inline std::string joinCsvGroups(const std::vector<std::string>& groups) {
                std::string gs;
                for (size_t i = 0; i < groups.size(); ++i) {
                    gs += groups[i] + (i + 1 == groups.size() ? "" : ",");
                }
                return gs;
            }

            inline std::vector<std::string> unpackRpcArgs(const std::string& payload) {
                std::vector<std::string> args;
                if (payload.empty()) return args;
                size_t start = 0;
                while (true) {
                    size_t pos = payload.find('\x1F', start);
                    if (pos == std::string::npos) {
                        args.push_back(payload.substr(start));
                        break;
                    }
                    args.push_back(payload.substr(start, pos - start));
                    start = pos + 1;
                }
                return args;
            }

            struct GroupMatcher {
                static bool match(const std::string& a, const std::string& b) {
                    if (a.empty() || b.empty()) return false;
                    if (a == "*" || b == "*") return true;
                    if (a.back() == '*') {
                        std::string prefix = a.substr(0, a.size() - 1);
                        if (b.compare(0, prefix.size(), prefix) == 0) return true;
                    }
                    if (b.back() == '*') {
                        std::string prefix = b.substr(0, b.size() - 1);
                        if (a.compare(0, prefix.size(), prefix) == 0) return true;
                    }
                    return a == b;
                }

                static bool matchAny(const std::vector<std::string>& g1, const std::vector<std::string>& g2) {
                    for (const auto& p : g1) {
                        for (const auto& g : g2) {
                            if (match(p, g)) return true;
                        }
                    }
                    return false;
                }
            };

            class BaseUnit;
            inline thread_local BaseUnit* current_unit = nullptr;

            class BaseUnit : public Horizon::System::HierarchyNode {
            public:
                std::string uuid; std::string unitName; std::string appId;
                std::atomic<bool> _is_killed{false};
                bool _is_singleton = false;
                int _event_loop_idx = -1;
                Horizon::System::InterruptContext _interrupt_ctx;
                std::vector<std::thread> _threads;
                std::mutex _threads_mtx;
#ifdef __linux__
                std::vector<std::shared_ptr<Horizon::System::FiberTask>> _fibers;
                std::mutex _fibers_mtx;
#endif

                BaseUnit(std::string name) : unitName(name) { uuid = UUID::generate(); }
                virtual ~BaseUnit() { kill(); }
                virtual void _attachCanvas(void*) {}
                virtual Type getType() const { return Type(unitName); }

                static BaseUnit* current() { return current_unit; }

                bool _isKilledNode() const override { return _is_killed.load(std::memory_order_acquire); }
                bool isAlive() const { return !_is_killed.load(std::memory_order_acquire); }
                void _killIfUnit() override { this->kill(); }

                inline void wait();
                void kill();

                std::future<void> waitUntilKilled() {
                    return std::async(std::launch::async, [this]() {
                        std::unique_lock<std::mutex> lock(_interrupt_ctx.mtx);
                        while (!_is_killed.load() && !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                            _interrupt_ctx.cv.wait_for(lock, std::chrono::milliseconds(50));
                        }
                        if (Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                            throw Horizon::System::KilledException("Process interrupted by Ctrl+C (SIGINT)");
                        }
                    });
                }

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

            class DiscoveryManager;

            class Transport {
            public:
                virtual ~Transport() = default;
                virtual void init(DiscoveryManager* dm) = 0;
                virtual void shutdown() = 0;
                virtual bool isConnected() const { return false; }
                virtual void broadcast(const std::string& unitType, const std::string& method,
                                      const std::string& payload, const std::string& group = "") = 0;
                virtual void sendNotify(const std::string& targetAppId, const std::string& method,
                                       const std::string& payload, const std::string& group = "") = 0;
                virtual void sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                         const std::string& payload, const std::string& group = "") = 0;
                virtual void updateGroups() = 0;
            };

            class MulticastTransport : public Transport {
                DiscoveryManager* _dm = nullptr;
                int sock = -1;
                std::thread listenThread;
                std::thread heartbeatThread;
                std::atomic<bool> active{false};

            public:
                void init(DiscoveryManager* dm) override;
                void shutdown() override;
                bool isConnected() const override { return active.load() && sock >= 0; }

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

            class BrokerTransport : public Transport {
                DiscoveryManager* _dm = nullptr;
                int sock = -1;
                std::mutex sendMtx;
                std::thread listenThread;
                std::atomic<bool> active{false};

            public:
                void init(DiscoveryManager* dm) override;
                void shutdown() override;
                bool isConnected() const override { return active.load() && sock >= 0; }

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

                bool isBrokerConnected() const {
                    return _transport && _transport->isConnected();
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
                    // Also dispatch to matching local instances in this process (excluding nothing so local pub/sub works too)
                    std::vector<BaseUnit*> localTargets;
                    {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->unitName == unitType) {
                                localTargets.push_back(bu);
                            }
                        }
                    }
                    for (auto* bu : localTargets) {
                        bu->dispatchNotify(method, payload);
                    }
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
                RemoteLocator(std::string appId) : BaseUnit("RemoteLocator"), targetAppId(std::move(appId)) {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {
                    DiscoveryManager::get().sendNotify(targetAppId, method, payload);
                }
                std::string getTargetAppId() const { return targetAppId; }
            };

            class Node {
            public:
                static Node& get() { static Node inst; return inst; }
                BaseUnit* findInstances(const std::string& queryId) {
                    auto& dm = DiscoveryManager::get();
                    std::lock_guard<std::mutex> lock(dm.mtx);

                    // Check if local app (supports "com.app" or "com.app.UnitName")
                    if (dm.localAppId == queryId || queryId.rfind(dm.localAppId + ".", 0) == 0) {
                        std::string wantedUnit = (queryId.size() > dm.localAppId.size() + 1)
                            ? queryId.substr(dm.localAppId.size() + 1)
                            : "";
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> rlock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (!bu || bu->unitName == "__HorizonEntry" || bu->unitName == "RemoteLocator") continue;
                            if (wantedUnit.empty() || bu->unitName == wantedUnit) return bu;
                        }
                    }

                    // Check remote apps for broadcastGroups permission compatibility
                    for (auto& [uuid, remote] : dm.remoteApps) {
                        if (remote.id == queryId || queryId.rfind(remote.id + ".", 0) == 0) {
                            if (GroupMatcher::matchAny(dm.attachedGroups, remote.groups)) {
                                return new RemoteLocator(remote.id);
                            }
                        }
                    }
                    return nullptr;
                }
            };

            class NullTargetRPC : public Horizon::System::TargetOfflineException {
            public:
                NullTargetRPC(std::string msg = "NullTargetRPC: No permitted or online target found for RPC call.")
                    : Horizon::System::TargetOfflineException(std::move(msg)) {}
                void raise() const override { throw *this; }
            };

            class MultipleTargetRPC : public Horizon::System::NetworkException {
            public:
                MultipleTargetRPC()
                    : Horizon::System::NetworkException("MultipleTargetRPC: Multiple target instances found for RPC call.") {}
                void raise() const override { throw *this; }
            };

            inline std::string checkRpcTarget(BaseUnit* target, BaseUnit*& outLocalUnit) {
                outLocalUnit = nullptr;
                auto& dm = DiscoveryManager::get();
                if (!target) {
                    if (!dm.isBrokerConnected()) {
                        throw Horizon::System::BrokerUnavailableException();
                    }
                    throw NullTargetRPC();
                }
                auto* remote = dynamic_cast<RemoteLocator*>(target);
                if (!remote) {
                    outLocalUnit = target;
                    return target->appId.empty() ? dm.localAppId : target->appId;
                }
                if (!dm.isBrokerConnected()) {
                    throw Horizon::System::BrokerUnavailableException();
                }
                std::string targetAppId = remote->getTargetAppId();
                if (targetAppId.empty()) {
                    throw NullTargetRPC();
                }
                std::lock_guard<std::mutex> lock(dm.mtx);
                int count = 0;
                for (auto& [uuid, remoteApp] : dm.remoteApps) {
                    if (remoteApp.id == targetAppId) {
                        if (GroupMatcher::matchAny(dm.attachedGroups, remoteApp.groups)) {
                            count++;
                        } else {
                            throw Horizon::System::PermissionException("Caller lacks broadcastGroups permission to call '" + targetAppId + "'");
                        }
                    }
                }
                if (count == 0) {
                    throw NullTargetRPC("Remote target '" + targetAppId + "' is offline or not in a shared broadcastGroup.");
                }
                if (count > 1) {
                    throw MultipleTargetRPC();
                }
                return targetAppId;
            }

            template<typename ReturnType>
            inline std::future<ReturnType> makeRpcRequest(BaseUnit* target, const std::string& method, const std::string& payload) {
                return std::async(std::launch::async, [target, method, payload]() -> ReturnType {
                    BaseUnit* localUnit = nullptr;
                    std::string targetAppId = checkRpcTarget(target, localUnit);

                    auto parseResponse = [&](const std::string& resStr) -> ReturnType {
                        if (resStr.rfind("\x01" "ERR:PermissionDenied", 0) == 0) {
                            throw Horizon::System::PermissionException(resStr.substr(5));
                        }
                        if (resStr.rfind("\x01" "ERR:", 0) == 0) {
                            throw Horizon::System::NetworkException(resStr.substr(5));
                        }
                        if (resStr.empty()) {
                            throw Horizon::System::NetworkException("Remote method '" + method + "' is not exposed with '+' or failed.");
                        }
                        std::string body = (resStr.rfind("\x01" "OK:", 0) == 0) ? resStr.substr(4) : resStr;
                        if constexpr (std::is_void_v<ReturnType> || std::is_same_v<ReturnType, Horizon::System::Signal>) {
                            return ReturnType{};
                        } else {
                            return Horizon::horizon_from_string<ReturnType>(body);
                        }
                    };

                    if (localUnit) {
                        std::string resStr = localUnit->dispatchRequest(method, payload);
                        return parseResponse(resStr);
                    }

                    auto& dm = DiscoveryManager::get();
                    std::string reqId = "RPC_" + UUID::generate();
                    auto strPromise = std::make_shared<std::promise<std::string>>();
                    {
                        std::lock_guard<std::mutex> lock(dm.rpcMtx);
                        dm.pendingRpcs[reqId] = strPromise;
                    }
                    dm.sendRequest(reqId, targetAppId, method, payload);
                    auto strFuture = strPromise->get_future();
                    if (strFuture.wait_for(std::chrono::milliseconds(2500)) != std::future_status::ready) {
                        {
                            std::lock_guard<std::mutex> lock(dm.rpcMtx);
                            dm.pendingRpcs.erase(reqId);
                        }
                        throw Horizon::System::RpcTimeoutException("RPC call to '" + targetAppId + "." + method + "' timed out.");
                    }
                    return parseResponse(strFuture.get());
                });
            }

            inline void MulticastTransport::init(DiscoveryManager* dm) {
                _dm = dm;
#ifdef _WIN32
                static std::once_flag wsaFlag;
                std::call_once(wsaFlag, []() {
                    WSADATA wsaData;
                    WSAStartup(MAKEWORD(2, 2), &wsaData);
                });
                SOCKET rawSock = socket(AF_INET, SOCK_DGRAM, 0);
                if (rawSock == INVALID_SOCKET) { perror("Discovery socket"); return; }
                sock = static_cast<int>(rawSock);
#else
                sock = socket(AF_INET, SOCK_DGRAM, 0);
                if (sock < 0) { perror("Discovery socket"); return; }
#endif

                int reuse = 1;
                if (setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&reuse), sizeof(reuse)) < 0) perror("SO_REUSEADDR");
#ifdef SO_REUSEPORT
                if (setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, reinterpret_cast<const char*>(&reuse), sizeof(reuse)) < 0) perror("SO_REUSEPORT");
#endif

                sockaddr_in addr = {0};
                addr.sin_family = AF_INET;
                addr.sin_port = htons(8888);
                addr.sin_addr.s_addr = INADDR_ANY;

                if (bind(sock, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
                    perror("Discovery bind");
                    return;
                }

                int loop = 1;
                if (setsockopt(sock, IPPROTO_IP, IP_MULTICAST_LOOP, reinterpret_cast<const char*>(&loop), sizeof(loop)) < 0) perror("IP_MULTICAST_LOOP");

                struct ip_mreq mreq;
                mreq.imr_multiaddr.s_addr = inet_addr("239.0.0.1");
                mreq.imr_interface.s_addr = htonl(INADDR_ANY);
                if (setsockopt(sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, reinterpret_cast<const char*>(&mreq), sizeof(mreq)) < 0) perror("IP_ADD_MEMBERSHIP");

                active = true;
                listenThread = std::thread(&MulticastTransport::listenLoop, this);
                heartbeatThread = std::thread(&MulticastTransport::heartbeatLoop, this);
            }

            inline void MulticastTransport::shutdown() {
                active = false;
                if (sock >= 0) {
#ifdef _WIN32
                    closesocket(sock);
#else
                    close(sock);
#endif
                    sock = -1;
                }
                if (listenThread.joinable()) listenThread.join();
                if (heartbeatThread.joinable()) heartbeatThread.join();
            }

            inline void MulticastTransport::broadcast(const std::string& unitType, const std::string& method,
                                                      const std::string& payload, const std::string& group) {
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = joinCsvGroups(_dm->attachedGroups);
                }
                if (targetGroup.empty()) return;
                std::string msg = "MSG\v" + unitType + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void MulticastTransport::sendNotify(const std::string& targetAppId, const std::string& method,
                                                       const std::string& payload, const std::string& group) {
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = joinCsvGroups(_dm->attachedGroups);
                }
                if (targetGroup.empty()) return;
                std::string msg = "DIRECT\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void MulticastTransport::sendPacket(const std::string& data) {
                sockaddr_in addr = {0};
                addr.sin_family = AF_INET;
                addr.sin_port = htons(8888);
                addr.sin_addr.s_addr = inet_addr("239.0.0.1");
                sendto(sock, data.c_str(), static_cast<int>(data.size()), 0, (struct sockaddr*)&addr, sizeof(addr));
            }

            inline void MulticastTransport::heartbeatLoop() {
                while (active) {
                    std::string gs;
                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        gs = joinCsvGroups(_dm->attachedGroups);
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
                    int n = recvfrom(sock, buf, static_cast<int>(sizeof(buf) - 1), 0, (struct sockaddr*)&from, &fromlen);
                    if (n <= 0) continue;
                    buf[n] = '\0';
                    std::string pkt(buf, n);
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
                    d.groups = splitCsvGroups(parts[3]);
                    if (GroupMatcher::matchAny(_dm->attachedGroups, d.groups)) {
                        _dm->remoteApps[d.uuid] = d;
                    }
                } else if (parts[0] == "MSG" && parts.size() >= 5) {
                    std::string unitType = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    auto senderGroups = splitCsvGroups(parts[4]);

                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        if (!GroupMatcher::matchAny(senderGroups, _dm->attachedGroups)) return;
                    }

                    std::vector<BaseUnit*> targets;
                    {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->unitName == unitType) targets.push_back(bu);
                        }
                    }
                    for (auto* bu : targets) bu->dispatchNotify(method, payload);
                } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
                    std::string targetAppId = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    auto senderGroups = splitCsvGroups(parts[4]);

                    if (targetAppId != _dm->localAppId && targetAppId != "*") return;

                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        if (!GroupMatcher::matchAny(senderGroups, _dm->attachedGroups)) return;
                    }

                    std::vector<BaseUnit*> targets;
                    {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->unitName != "__HorizonEntry" && bu->unitName != "RemoteLocator") {
                                targets.push_back(bu);
                            }
                        }
                    }
                    for (auto* bu : targets) bu->dispatchNotify(method, payload);
                }
            }

            inline void BrokerTransport::init(DiscoveryManager* dm) {
                _dm = dm;
#ifndef _WIN32
                sock = socket(AF_UNIX, SOCK_STREAM, 0);
                if (sock < 0) {
                    std::cerr << "[Horizon] Error creating broker socket" << std::endl;
                    return;
                }

#ifdef __APPLE__
                int nosigpipe = 1;
                setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &nosigpipe, sizeof(nosigpipe));
#endif

                sockaddr_un addr = {0};
                addr.sun_family = AF_UNIX;
                strncpy(addr.sun_path, "/tmp/horizon_broker.sock", sizeof(addr.sun_path) - 1);

                if (connect(sock, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
                    close(sock);
                    sock = -1;
                    return;
                }

                active = true;
                updateGroups();
                listenThread = std::thread(&BrokerTransport::listenLoop, this);
#else
                sock = -1;
                active = false;
#endif
            }

            inline void BrokerTransport::shutdown() {
                active = false;
#ifndef _WIN32
                if (sock >= 0) {
                    ::shutdown(sock, SHUT_RDWR);
                    close(sock);
                    sock = -1;
                }
#else
                sock = -1;
#endif
                if (listenThread.joinable()) {
                    listenThread.join();
                }
            }

            inline void BrokerTransport::updateGroups() {
                if (sock < 0) return;
                std::string gs;
                {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    gs = joinCsvGroups(_dm->attachedGroups);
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
                    targetGroup = joinCsvGroups(_dm->attachedGroups);
                }
                if (targetGroup.empty()) return;
                std::string msg = "MSG\v" + unitType + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendNotify(const std::string& targetAppId, const std::string& method,
                                                    const std::string& payload, const std::string& group) {
                if (sock < 0) return;
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = joinCsvGroups(_dm->attachedGroups);
                }
                if (targetGroup.empty()) return;
                std::string msg = "DIRECT\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendRequest(const std::string& reqId, const std::string& targetAppId, const std::string& method,
                                                     const std::string& payload, const std::string& group) {
                if (sock < 0) return;
                std::string targetGroup = group;
                if (targetGroup.empty()) {
                    std::lock_guard<std::mutex> lock(_dm->mtx);
                    targetGroup = joinCsvGroups(_dm->attachedGroups);
                }
                if (targetGroup.empty()) return;
                std::string msg = "REQ\v" + reqId + "\v" + _dm->localUuid + "\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + targetGroup;
                sendPacket(msg);
            }

            inline void BrokerTransport::sendPacket(const std::string& data) {
#ifndef _WIN32
                if (sock < 0) return;
                std::lock_guard<std::mutex> lock(sendMtx);
                if (sock < 0) return;
                std::string pkt = data + "\n";
                send(sock, pkt.c_str(), pkt.size(), MSG_NOSIGNAL);
#else
                (void)data;
#endif
            }

            inline void BrokerTransport::listenLoop() {
#ifndef _WIN32
                char buf[8192];
                std::string partial;
                while (active && sock >= 0) {
                    int n = recv(sock, buf, sizeof(buf) - 1, 0);
                    if (n <= 0) break;
                    partial.append(buf, n);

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
#else
                active = false;
#endif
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
                    d.groups = splitCsvGroups(parts[3]);
                    if (GroupMatcher::matchAny(_dm->attachedGroups, d.groups)) {
                        _dm->remoteApps[d.uuid] = d;
                    }
                } else if (parts[0] == "MSG" && parts.size() >= 5) {
                    std::string unitType = parts[1];
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    auto senderGroups = splitCsvGroups(parts[4]);

                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        if (!GroupMatcher::matchAny(senderGroups, _dm->attachedGroups)) return;
                    }

                    std::vector<BaseUnit*> targets;
                    {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->unitName == unitType) targets.push_back(bu);
                        }
                    }
                    for (auto* bu : targets) bu->dispatchNotify(method, payload);
                } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
                    std::string method = parts[2];
                    std::string payload = parts[3];
                    auto senderGroups = splitCsvGroups(parts[4]);

                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        if (!GroupMatcher::matchAny(senderGroups, _dm->attachedGroups)) return;
                    }

                    std::vector<BaseUnit*> targets;
                    {
                        auto& reg = Registry::get();
                        std::lock_guard<std::mutex> regLock(reg.mtx);
                        for (auto& [uuid, bu] : reg.instances) {
                            if (bu && bu->unitName != "__HorizonEntry" && bu->unitName != "RemoteLocator") {
                                targets.push_back(bu);
                            }
                        }
                    }
                    for (auto* bu : targets) bu->dispatchNotify(method, payload);
                } else if (parts[0] == "REQ" && parts.size() >= 7) {
                    std::string reqId = parts[1];
                    std::string senderUuid = parts[2];
                    std::string method = parts[4];
                    std::string payload = parts[5];
                    auto senderGroups = splitCsvGroups(parts[6]);

                    bool permitted = false;
                    {
                        std::lock_guard<std::mutex> lock(_dm->mtx);
                        permitted = GroupMatcher::matchAny(senderGroups, _dm->attachedGroups);
                    }
                    if (!permitted) {
                        sendPacket("RESP\v" + reqId + "\v" + senderUuid + "\v\x01" "ERR:PermissionDenied");
                        return;
                    }

                    std::thread([this, reqId, senderUuid, method, payload]() {
                        std::vector<BaseUnit*> targets;
                        {
                            auto& reg = Registry::get();
                            std::lock_guard<std::mutex> regLock(reg.mtx);
                            for (auto& [uuid, bu] : reg.instances) {
                                if (bu && bu->unitName != "__HorizonEntry" && bu->unitName != "RemoteLocator") {
                                    targets.push_back(bu);
                                }
                            }
                        }
                        std::string response;
                        for (auto* bu : targets) {
                            std::string res = bu->dispatchRequest(method, payload);
                            if (!res.empty()) {
                                response = res;
                                break;
                            }
                        }
                        if (response.empty()) {
                            response = "\x01" "ERR:MethodNotExposed: '" + method + "' is not marked with '+' remote visibility.";
                        }
                        if (active && sock >= 0) {
                            sendPacket("RESP\v" + reqId + "\v" + senderUuid + "\v" + response);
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

        } // close namespace Distributed temporarily for Horizon::System fiber/event-loop definitions

#ifdef __linux__
        struct EventLoop;
        struct FiberTask {
            ucontext_t ctx{};
            std::vector<char> stack;
            std::function<void()> fn;
            Distributed::BaseUnit* unit = nullptr;
            HierarchyNode* saved_owner = nullptr;
            EventLoop* loop = nullptr;
            std::weak_ptr<FiberTask> self_ref;
            std::atomic<bool> finished{false};
            std::atomic<bool> done_atomic{false};
            std::mutex done_mtx;
            std::condition_variable done_cv;
            bool done = false;

            inline void wait();
        };

        inline void fiber_trampoline(uint32_t lo, uint32_t hi) {
            uintptr_t ptr = (static_cast<uintptr_t>(hi) << 32) | static_cast<uintptr_t>(lo);
            FiberTask* task = reinterpret_cast<FiberTask*>(ptr);
            try {
                if (task->fn) task->fn();
            } catch (const std::exception& e) {
                std::cerr << "[horizon-runtime] Uncaught exception: " << e.what() << "\n";
            } catch (...) {
                std::cerr << "[horizon-runtime] Uncaught unknown exception\n";
            }
            task->finished.store(true, std::memory_order_release);
        }

        struct EventLoop {
            struct TimerEntry {
                std::chrono::steady_clock::time_point wake_at;
                std::shared_ptr<FiberTask> task;
                const std::atomic<bool>* killed_flag = nullptr;
                const std::string* req_state = nullptr;
                bool operator>(const TimerEntry& o) const { return wake_at > o.wake_at; }
            };

            ucontext_t loop_ctx{};
            std::mutex mtx;
            std::condition_variable cv;
            std::deque<std::shared_ptr<FiberTask>> ready_queue;
            std::priority_queue<TimerEntry, std::vector<TimerEntry>, std::greater<TimerEntry>> timer_queue;
            bool started = false;
            std::atomic<bool> stopping{false};
            std::thread worker;

            void startIfNeeded() {
                if (!started) {
                    started = true;
                    worker = std::thread([this]() { run(); });
                }
            }

            void enqueue(std::shared_ptr<FiberTask> task) {
                std::lock_guard<std::mutex> lock(mtx);
                startIfNeeded();
                ready_queue.push_back(std::move(task));
                cv.notify_one();
            }

            void notify() {
                std::lock_guard<std::mutex> lock(mtx);
                cv.notify_one();
            }

            void run() {
                while (true) {
                    std::shared_ptr<FiberTask> task;
                    {
                        std::unique_lock<std::mutex> lock(mtx);
                        while (true) {
                            auto now = std::chrono::steady_clock::now();
                            while (!timer_queue.empty()) {
                                const auto& top = timer_queue.top();
                                bool ready = (top.wake_at <= now) ||
                                             stopping.load() ||
                                             g_sigint_received.load(std::memory_order_acquire) ||
                                             (top.killed_flag && top.killed_flag->load()) ||
                                             (top.req_state && !top.req_state->empty());
                                if (!ready) break;
                                ready_queue.push_back(top.task);
                                timer_queue.pop();
                            }

                            if (!ready_queue.empty()) {
                                task = std::move(ready_queue.front());
                                ready_queue.pop_front();
                                break;
                            }

                            if (stopping.load() && timer_queue.empty()) {
                                return;
                            }

                            if (timer_queue.empty()) {
                                cv.wait_for(lock, std::chrono::milliseconds(50));
                            } else {
                                cv.wait_until(lock, std::min(timer_queue.top().wake_at, now + std::chrono::milliseconds(50)));
                            }
                        }
                    }

                    current_fiber = task.get();
                    Distributed::current_unit = task->unit;
                    HierarchyNode::current_owner = task->saved_owner ? task->saved_owner : static_cast<HierarchyNode*>(task->unit);
                    swapcontext(&loop_ctx, &task->ctx);
                    task->saved_owner = HierarchyNode::current_owner;
                    current_fiber = nullptr;
                    Distributed::current_unit = nullptr;
                    HierarchyNode::current_owner = nullptr;

                    if (task->finished.load(std::memory_order_acquire)) {
                        std::vector<char>().swap(task->stack);
                        task->done_atomic.store(true, std::memory_order_release);
                        {
                            std::lock_guard<std::mutex> dl(task->done_mtx);
                            task->done = true;
                        }
                        task->done_cv.notify_all();
                        auto* finishedUnit = task->unit;
                        task->unit = nullptr;
                        if (finishedUnit && finishedUnit->_active_fibers.fetch_sub(1, std::memory_order_acq_rel) == 1) {
                            finishedUnit->_tryReap();
                        }
                    }
                }
            }
        };

        inline void fiber_yield_until(
            std::chrono::steady_clock::time_point wake_at,
            const std::atomic<bool>* killed_flag,
            const std::string* req_state)
        {
            FiberTask* t = current_fiber;
            EventLoop* lp = t->loop;
            {
                std::lock_guard<std::mutex> lock(lp->mtx);
                lp->timer_queue.push(EventLoop::TimerEntry{wake_at, t->self_ref.lock(), killed_flag, req_state});
            }
            swapcontext(&t->ctx, &lp->loop_ctx);
        }

        inline void FiberTask::wait() {
            if (current_fiber) {
                while (!done_atomic.load(std::memory_order_acquire)) {
                    fiber_yield_until(
                        std::chrono::steady_clock::now() + std::chrono::milliseconds(5),
                        unit ? &unit->_is_killed : nullptr,
                        nullptr);
                }
                return;
            }
            std::unique_lock<std::mutex> lock(done_mtx);
            done_cv.wait(lock, [this]() { return done; });
        }
#endif

        inline void fiber_yield_once(
            const std::atomic<bool>* killed_flag,
            const std::string* req_state)
        {
            if (g_sigint_received.load(std::memory_order_acquire)) {
                throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
            }
#ifdef __linux__
            if (current_fiber) {
                if ((killed_flag && killed_flag->load()) || (req_state && !req_state->empty())) {
                    throw StateChangeException();
                }
                FiberTask* t = current_fiber;
                EventLoop* lp = t->loop;
                {
                    std::lock_guard<std::mutex> lock(lp->mtx);
                    lp->ready_queue.push_back(t->self_ref.lock());
                }
                swapcontext(&t->ctx, &lp->loop_ctx);
                if (g_sigint_received.load(std::memory_order_acquire)) {
                    throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                }
                if ((killed_flag && killed_flag->load()) || (req_state && !req_state->empty())) {
                    throw StateChangeException();
                }
                return;
            }
#endif
            std::this_thread::yield();
            if (g_sigint_received.load(std::memory_order_acquire)) {
                throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
            }
            if ((killed_flag && killed_flag->load()) || (req_state && !req_state->empty())) {
                throw StateChangeException();
            }
        }

        class EventLoopPool {
        public:
            static EventLoopPool& get() {
                static EventLoopPool instance;
                return instance;
            }

            size_t loopCount() const {
#ifdef __linux__
                return loops.size();
#else
                return std::max<size_t>(1, std::thread::hardware_concurrency());
#endif
            }

            void spawn(Distributed::BaseUnit* unit, std::function<void()> fn) {
#ifdef __linux__
                if (unit->_event_loop_idx < 0) {
                    unit->_event_loop_idx = static_cast<int>(next_loop.fetch_add(1, std::memory_order_relaxed) % loops.size());
                }
                EventLoop* lp = loops[static_cast<size_t>(unit->_event_loop_idx)].get();
                auto task = std::make_shared<FiberTask>();
                task->self_ref = task;
                task->unit = unit;
                task->loop = lp;
                task->fn = std::move(fn);
                task->stack.resize(262144);
                getcontext(&task->ctx);
                task->ctx.uc_stack.ss_sp = task->stack.data();
                task->ctx.uc_stack.ss_size = task->stack.size();
                task->ctx.uc_link = &lp->loop_ctx;
                uintptr_t ptr = reinterpret_cast<uintptr_t>(task.get());
                uint32_t lo = static_cast<uint32_t>(ptr & 0xFFFFFFFFu);
                uint32_t hi = static_cast<uint32_t>(ptr >> 32);
                makecontext(&task->ctx, reinterpret_cast<void(*)()>(fiber_trampoline), 2, static_cast<int>(lo), static_cast<int>(hi));
                unit->_active_fibers.fetch_add(1, std::memory_order_acq_rel);
                {
                    std::lock_guard<std::mutex> lock(unit->_fibers_mtx);
                    unit->_fibers.push_back(task);
                }
                lp->enqueue(std::move(task));
#else
                unit->_active_fibers.fetch_add(1, std::memory_order_acq_rel);
                std::lock_guard<std::mutex> lock(unit->_threads_mtx);
                unit->_threads.emplace_back([unit, fn = std::move(fn)]() mutable {
                    Distributed::current_unit = unit;
                    HierarchyNode::current_owner = unit;
                    fn();
                    if (unit->_active_fibers.fetch_sub(1, std::memory_order_acq_rel) == 1) {
                        unit->_tryReap();
                    }
                });
#endif
            }

            void notifyLoop(int idx) {
#ifdef __linux__
                if (idx >= 0 && static_cast<size_t>(idx) < loops.size()) {
                    loops[static_cast<size_t>(idx)]->notify();
                }
#endif
            }

            void notifyAll() {
#ifdef __linux__
                for (auto& lp : loops) {
                    lp->notify();
                }
#endif
            }

        private:
            EventLoopPool() {
#ifdef __linux__
                unsigned int k = std::thread::hardware_concurrency();
                if (const char* env_k = std::getenv("HORIZON_THREADS")) {
                    int parsed = std::atoi(env_k);
                    if (parsed > 0) k = static_cast<unsigned int>(parsed);
                }
                if (k == 0) k = 4;
                loops.reserve(k);
                for (unsigned int i = 0; i < k; ++i) {
                    loops.push_back(std::make_unique<EventLoop>());
                }
#endif
            }

            ~EventLoopPool() {
#ifdef __linux__
                for (auto& lp : loops) {
                    std::lock_guard<std::mutex> lock(lp->mtx);
                    lp->stopping.store(true);
                    lp->cv.notify_all();
                }
                for (auto& lp : loops) {
                    if (lp->worker.joinable()) lp->worker.join();
                }
#endif
            }

#ifdef __linux__
            std::vector<std::unique_ptr<EventLoop>> loops;
            std::atomic<size_t> next_loop{0};
#endif
        };

        namespace Distributed {
            inline void BaseUnit::wait() {
#ifdef __linux__
                while (true) {
                    std::shared_ptr<FiberTask> f;
                    {
                        std::lock_guard<std::mutex> lock(_fibers_mtx);
                        if (_fibers.empty()) break;
                        f = std::move(_fibers.back());
                        _fibers.pop_back();
                    }
                    if (f && f.get() != current_fiber) {
                        f->wait();
                    }
                }
#endif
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

            inline void BaseUnit::kill() {
                if (_is_killed.exchange(true, std::memory_order_acq_rel)) return;
                _interrupt_ctx.interrupt_all();
                EventLoopPool::get().notifyLoop(_event_loop_idx);
                Registry::get().unregisterInstance(this);
                this->_killChildren();
                this->_releaseOwnedChildren();
            }
        }

        namespace Async {
            inline DelayFuture::operator std::future<void>() const {
                auto ctx_ptr = Distributed::current_unit ? &Distributed::current_unit->_interrupt_ctx : nullptr;
                auto s = seconds;
                return std::async(std::launch::async, [s, ctx_ptr]() {
                    auto delta = std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::duration<double>(s));
                    if (ctx_ptr) {
                        auto start = std::chrono::steady_clock::now();
                        auto end = start + delta;
                        std::unique_lock<std::mutex> lock(ctx_ptr->mtx);
                        while (std::chrono::steady_clock::now() < end) {
                            if (ctx_ptr->is_interrupted.load()) return;
                            auto now = std::chrono::steady_clock::now();
                            if (now >= end) break;
                            ctx_ptr->cv.wait_until(lock, end);
                        }
                    } else {
                        std::this_thread::sleep_for(delta);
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
                std::deque<T> queue;
                size_t max_queue = 64;
                bool closed = false;
                std::mutex mtx;
                std::condition_variable cv;
                void setValue(const T& val) {
                    {
                        std::lock_guard<std::mutex> lock(mtx);
                        lastValue = val;
                        if (queue.size() >= max_queue) {
                            queue.pop_front();
                        }
                        queue.push_back(val);
                        cv.notify_all();
                        if (callback) callback(val);
                    }
                    EventLoopPool::get().notifyAll();
                }
            };
            template<typename T> struct OutletState {
                T value = T();
                bool has_value = false;
                std::vector<std::shared_ptr<InletState<T>>> connections;
                std::mutex mtx;
            };
            template<typename T> struct InletFuture {
                std::shared_ptr<InletState<T>> state;
                T get() const {
                    if (!state) return T{};
                    std::unique_lock<std::mutex> lock(state->mtx);
                    while (state->queue.empty() && !state->closed &&
                           !g_sigint_received.load(std::memory_order_acquire) &&
                           !(current_abort_flag && current_abort_flag->load())) {
                        state->cv.wait_for(lock, std::chrono::milliseconds(50));
                    }
                    if (!state->queue.empty()) {
                        T val = std::move(state->queue.front());
                        state->queue.pop_front();
                        return val;
                    }
                    return T{};
                }
            };
            template<typename T> class Inlet {
            public:
                using Future = InletFuture<T>;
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
                InletFuture<T> next() { return InletFuture<T>{ _state }; }
                int32_t pending() const {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    return static_cast<int32_t>(_state->queue.size());
                }
                void close() {
                    {
                        std::lock_guard<std::mutex> lock(_state->mtx);
                        _state->closed = true;
                        _state->cv.notify_all();
                    }
                    EventLoopPool::get().notifyAll();
                }
                bool isOpen() const {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    return !_state->closed || !_state->queue.empty();
                }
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
                        if (_state->has_value) {
                            inlet.setValue(_state->value); // Synchronize current value
                        }
                    }
                    std::lock_guard<std::mutex> istate_lock(inlet._state->mtx);
                    inlet._state->connectedOutlet = this;
                }

                // Auto-append overload for `[inlet T]` lists (e.g. N-input mixers: `src -> mixer`)
                void connect(Horizon::HorizonList<Inlet<T>>& inletList) {
                    inletList.emplace_back();
                    connect(inletList.back());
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
                    _state->has_value = true;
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

        template<typename T, typename U, typename S>
        T await_future(Dataflow::InletFuture<T> f, U* unit, const S& requested_state) {
            if (!f.state) return T{};
            while (true) {
                {
                    std::lock_guard<std::mutex> lock(f.state->mtx);
                    if (!f.state->queue.empty()) {
                        T val = std::move(f.state->queue.front());
                        f.state->queue.pop_front();
                        return val;
                    }
                    if (f.state->closed) {
                        return T{};
                    }
                }
                if (g_sigint_received.load(std::memory_order_acquire)) {
                    throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                }
                if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                    throw StateChangeException();
                }
        #ifdef __linux__
                if (current_fiber) {
                    fiber_yield_until(std::chrono::steady_clock::now() + std::chrono::milliseconds(2), &unit->_is_killed, &requested_state);
                    continue;
                }
        #endif
                std::unique_lock<std::mutex> lock(f.state->mtx);
                if (f.state->queue.empty() && !f.state->closed) {
                    f.state->cv.wait_for(lock, std::chrono::milliseconds(5));
                }
            }
        }

        class VFS {
        public:
            static VFS*& activeSlot() {
                static VFS defaultVfs;
                static VFS* active = &defaultVfs;
                return active;
            }
            static VFS& instance() { return *activeSlot(); }
            static void setActiveInstance(VFS* external) {
                if (external) activeSlot() = external;
            }
            static std::string normalizePath(const std::string& p) {
                std::string out;
                out.reserve(p.size());
                for (char ch : p) out.push_back(ch == '\\' ? '/' : ch);
                while (out.size() >= 2 && out[0] == '.' && out[1] == '/') out.erase(0, 2);
                while (!out.empty() && out[0] == '/') out.erase(0, 1);
                return out;
            }
            void mount(const std::string& virtualPath, std::vector<uint8_t> data) {
                std::lock_guard<std::mutex> lock(mtx);
                files[normalizePath(virtualPath)] = std::move(data);
            }
            void unmountPrefix(const std::string& prefix) {
                std::lock_guard<std::mutex> lock(mtx);
                std::string exact = normalizePath(prefix);
                std::string norm = exact;
                if (!norm.empty() && norm.back() != '/') norm.push_back('/');
                for (auto it = files.begin(); it != files.end(); ) {
                    if (it->first == exact || (!norm.empty() && it->first.rfind(norm, 0) == 0)) {
                        it = files.erase(it);
                    } else {
                        ++it;
                    }
                }
            }
            bool exists(const std::string& path) const {
                std::lock_guard<std::mutex> lock(mtx);
                return files.find(normalizePath(path)) != files.end();
            }
            bool readBytes(const std::string& path, std::vector<uint8_t>& out) const {
                std::lock_guard<std::mutex> lock(mtx);
                auto it = files.find(normalizePath(path));
                if (it == files.end()) return false;
                out = it->second;
                return true;
            }
        private:
            mutable std::mutex mtx;
            std::unordered_map<std::string, std::vector<uint8_t>> files;
        };

    }
    
    // ─── HorizonBuffer<T> (contiguous N-D buffer with RAII, .free(), generational counter, @gpu) ───
    template<typename T>
    class HorizonBuffer {
    public:
        struct Impl {
            std::unique_ptr<T[]> data;
            size_t count = 0;
            std::vector<size_t> shape;
            uint32_t generation = 1;
            bool gpuResident = false;
            bool alive = false;
        };

        std::shared_ptr<Impl> impl;

        HorizonBuffer() = default;
        explicit HorizonBuffer(std::shared_ptr<Impl> p) : impl(std::move(p)) {}

        static HorizonBuffer<T> alloc(std::initializer_list<size_t> dims, bool gpu = false) {
            return alloc(std::vector<size_t>(dims.begin(), dims.end()), gpu);
        }

        static HorizonBuffer<T> alloc(const std::vector<size_t>& dims, bool gpu = false) {
            auto blk = std::make_shared<Impl>();
            size_t total = dims.empty() ? 0 : 1;
            for (size_t d : dims) {
                total *= d;
            }
            blk->shape = dims;
            blk->count = total;
            blk->gpuResident = gpu;
            blk->alive = true;
            blk->generation = 1;
            if (total > 0) {
                blk->data = std::make_unique<T[]>(total);
            }
            return HorizonBuffer<T>(std::move(blk));
        }

        size_t length() const { return (impl && impl->alive) ? impl->count : 0; }
        size_t size() const { return length(); }
        size_t byteLength() const { return length() * sizeof(T); }
        size_t dim(size_t axis) const {
            return (impl && impl->alive && axis < impl->shape.size()) ? impl->shape[axis] : 0;
        }
        uint32_t generation() const { return impl ? impl->generation : 0; }

        void free() {
            if (impl && impl->alive) {
                impl->data.reset();
                impl->count = 0;
                impl->shape.clear();
                impl->alive = false;
                impl->generation++;
            }
        }

        bool isAlive() const { return impl && impl->alive; }
        bool isGpu() const { return impl && impl->gpuResident; }

        T* data_ptr() { return (impl && impl->alive) ? impl->data.get() : nullptr; }
        const T* data_ptr() const { return (impl && impl->alive) ? impl->data.get() : nullptr; }

        void _checkAlive() const {
            if (!impl || !impl->alive) {
                throw Horizon::System::KilledException("Buffer use after free or move");
            }
        }

        void fill(const T& val) {
            _checkAlive();
            if (impl->data && impl->count > 0) {
                std::fill(impl->data.get(), impl->data.get() + impl->count, val);
            }
        }

        T& operator[](size_t idx) {
            _checkAlive();
            if (idx >= impl->count) {
                throw Horizon::System::RuntimeException("Buffer index out of bounds: " + std::to_string(idx) + " >= " + std::to_string(impl->count));
            }
            return impl->data[idx];
        }

        const T& operator[](size_t idx) const {
            _checkAlive();
            if (idx >= impl->count) {
                throw Horizon::System::RuntimeException("Buffer index out of bounds: " + std::to_string(idx) + " >= " + std::to_string(impl->count));
            }
            return impl->data[idx];
        }

        T& at(size_t i0) { return (*this)[i0]; }
        const T& at(size_t i0) const { return (*this)[i0]; }

        T& at(size_t i0, size_t i1) {
            _checkAlive();
            if (impl->shape.size() < 2) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 2D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1]) {
                throw Horizon::System::RuntimeException("Buffer 2D index out of bounds");
            }
            return impl->data[i0 * impl->shape[1] + i1];
        }

        const T& at(size_t i0, size_t i1) const {
            _checkAlive();
            if (impl->shape.size() < 2) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 2D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1]) {
                throw Horizon::System::RuntimeException("Buffer 2D index out of bounds");
            }
            return impl->data[i0 * impl->shape[1] + i1];
        }

        T& at(size_t i0, size_t i1, size_t i2) {
            _checkAlive();
            if (impl->shape.size() < 3) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 3D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1] || i2 >= impl->shape[2]) {
                throw Horizon::System::RuntimeException("Buffer 3D index out of bounds");
            }
            return impl->data[(i0 * impl->shape[1] + i1) * impl->shape[2] + i2];
        }

        const T& at(size_t i0, size_t i1, size_t i2) const {
            _checkAlive();
            if (impl->shape.size() < 3) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 3D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1] || i2 >= impl->shape[2]) {
                throw Horizon::System::RuntimeException("Buffer 3D index out of bounds");
            }
            return impl->data[(i0 * impl->shape[1] + i1) * impl->shape[2] + i2];
        }

        T& at(size_t i0, size_t i1, size_t i2, size_t i3) {
            _checkAlive();
            if (impl->shape.size() < 4) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 4D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1] || i2 >= impl->shape[2] || i3 >= impl->shape[3]) {
                throw Horizon::System::RuntimeException("Buffer 4D index out of bounds");
            }
            return impl->data[((i0 * impl->shape[1] + i1) * impl->shape[2] + i2) * impl->shape[3] + i3];
        }

        const T& at(size_t i0, size_t i1, size_t i2, size_t i3) const {
            _checkAlive();
            if (impl->shape.size() < 4) {
                throw Horizon::System::RuntimeException("Buffer rank mismatch for 4D indexing");
            }
            if (i0 >= impl->shape[0] || i1 >= impl->shape[1] || i2 >= impl->shape[2] || i3 >= impl->shape[3]) {
                throw Horizon::System::RuntimeException("Buffer 4D index out of bounds");
            }
            return impl->data[((i0 * impl->shape[1] + i1) * impl->shape[2] + i2) * impl->shape[3] + i3];
        }

        HorizonBuffer<T> _clone(bool targetGpu) const {
            _checkAlive();
            HorizonBuffer<T> out = HorizonBuffer<T>::alloc(impl->shape, targetGpu);
            if (impl->count > 0 && impl->data && out.impl->data) {
                std::copy(impl->data.get(), impl->data.get() + impl->count, out.impl->data.get());
            }
            return out;
        }

        Horizon::System::TaskFuture<HorizonBuffer<T>> toDevice() const {
            HorizonBuffer<T> selfCopy = *this;
            return Horizon::System::spawn_task([selfCopy]() {
                return selfCopy._clone(true);
            });
        }

        Horizon::System::TaskFuture<void> toDevice(HorizonBuffer<T>& dst) const {
            HorizonBuffer<T> selfCopy = *this;
            HorizonBuffer<T> dstCopy = dst;
            return Horizon::System::spawn_task([selfCopy, dstCopy]() mutable {
                selfCopy._checkAlive();
                dstCopy._checkAlive();
                size_t n = std::min(selfCopy.impl->count, dstCopy.impl->count);
                if (n > 0 && selfCopy.impl->data && dstCopy.impl->data) {
                    std::copy(selfCopy.impl->data.get(), selfCopy.impl->data.get() + n, dstCopy.impl->data.get());
                }
                dstCopy.impl->gpuResident = true;
            });
        }

        Horizon::System::TaskFuture<HorizonBuffer<T>> fromDevice() const {
            HorizonBuffer<T> selfCopy = *this;
            return Horizon::System::spawn_task([selfCopy]() {
                return selfCopy._clone(false);
            });
        }

        Horizon::System::TaskFuture<void> fromDevice(HorizonBuffer<T>& dst) const {
            HorizonBuffer<T> selfCopy = *this;
            HorizonBuffer<T> dstCopy = dst;
            return Horizon::System::spawn_task([selfCopy, dstCopy]() mutable {
                selfCopy._checkAlive();
                dstCopy._checkAlive();
                size_t n = std::min(selfCopy.impl->count, dstCopy.impl->count);
                if (n > 0 && selfCopy.impl->data && dstCopy.impl->data) {
                    std::copy(selfCopy.impl->data.get(), selfCopy.impl->data.get() + n, dstCopy.impl->data.get());
                }
                dstCopy.impl->gpuResident = false;
            });
        }

        std::string toString() const {
            if (!impl || !impl->alive) return "Buffer(<freed>)";
            std::stringstream ss;
            ss << "Buffer(";
            for (size_t i = 0; i < impl->shape.size(); ++i) {
                if (i > 0) ss << "x";
                ss << impl->shape[i];
            }
            if (impl->gpuResident) ss << ", @gpu";
            ss << ")";
            return ss.str();
        }
    };

    // ─── HorizonShared<T> (opt-in refcounted wrapper) ───
    template<typename T>
    class HorizonShared {
    public:
        std::shared_ptr<T> ptr;

        HorizonShared() = default;
        explicit HorizonShared(std::shared_ptr<T> p) : ptr(std::move(p)) {}
        explicit HorizonShared(const T& val) : ptr(std::make_shared<T>(val)) {}
        explicit HorizonShared(T&& val) : ptr(std::make_shared<T>(std::move(val))) {}

        T& get() {
            if (!ptr) throw Horizon::System::KilledException("Shared reference has been freed or moved");
            return *ptr;
        }
        const T& get() const {
            if (!ptr) throw Horizon::System::KilledException("Shared reference has been freed or moved");
            return *ptr;
        }
        T* operator->() { return &get(); }
        const T* operator->() const { return &get(); }
        int refCount() const { return ptr ? static_cast<int>(ptr.use_count()) : 0; }
        void free() { ptr.reset(); }
        bool isAlive() const { return static_cast<bool>(ptr); }

        std::string toString() const {
            if (!ptr) return "Shared(<freed>)";
            return "Shared(" + horizon_to_string(*ptr) + ")";
        }
    };

    template<typename T>
    inline HorizonShared<std::decay_t<T>> makeShared(T&& v) {
        return HorizonShared<std::decay_t<T>>(std::make_shared<std::decay_t<T>>(std::forward<T>(v)));
    }

    // Forward declarations of horizon_to_string overloads
    inline std::string horizon_to_string(char v);
    inline std::string horizon_to_string(signed char v);
    inline std::string horizon_to_string(unsigned char v);
    inline std::string horizon_to_string(short v);
    inline std::string horizon_to_string(unsigned short v);
    inline std::string horizon_to_string(bool v);
    template<typename T> inline std::string horizon_to_string(const HorizonList<T>& val);
    template<typename K, typename V> inline std::string horizon_to_string(const HorizonMap<K, V>& val);
    template<typename T> inline std::string horizon_to_string(const HorizonBuffer<T>& val);
    template<typename T> inline std::string horizon_to_string(const HorizonShared<T>& val);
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
            static std::mutex cache_mtx;
            static std::unordered_map<std::string, Image> cache;
            {
                std::lock_guard<std::mutex> lock(cache_mtx);
                auto it = cache.find(path);
                if (it != cache.end()) return it->second;
            }
            int w = 0, h = 0, c = 0;
            std::vector<uint8_t> vfsBytes;
            uint8_t* raw_data = nullptr;
            if (Horizon::System::VFS::instance().readBytes(path, vfsBytes) && !vfsBytes.empty()) {
                raw_data = stbi_load_from_memory(vfsBytes.data(), static_cast<int>(vfsBytes.size()), &w, &h, &c, 0);
            } else {
                raw_data = stbi_load(path.c_str(), &w, &h, &c, 0);
                if (!raw_data) {
                    std::string parentPath = "../" + path;
                    raw_data = stbi_load(parentPath.c_str(), &w, &h, &c, 0);
                }
            }
            if (!raw_data) {
                std::cerr << "WARNING: Failed to load image from path: " << path << " (Reason: " << stbi_failure_reason() << ")\n";
                return Image();
            }
            auto owner = std::shared_ptr<uint8_t>(raw_data, [](uint8_t* p) {
                if (p) stbi_image_free(p);
            });
            Image img(w, h, c, raw_data, owner);
            {
                std::lock_guard<std::mutex> lock(cache_mtx);
                cache[path] = img;
            }
            return img;
        }
        inline Image load(const std::string& path) {
            return Load(path);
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
                static thread_local std::mt19937 gen{std::random_device{}()};
                std::uniform_real_distribution<float> dis(from, to);
                return dis(gen);
            }
            inline int32_t Uniform(int32_t from, int32_t to) {
                static thread_local std::mt19937 gen{std::random_device{}()};
                std::uniform_int_distribution<int32_t> dis(from, to);
                return dis(gen);
            }
            inline float Uniform(double from, double to) {
                return Uniform(static_cast<float>(from), static_cast<float>(to));
            }
            inline float uniform(float from, float to) { return Uniform(from, to); }
            inline int32_t uniform(int32_t from, int32_t to) { return Uniform(from, to); }
            inline int32_t UniformInt(int32_t from, int32_t to) { return Uniform(from, to); }
            inline int32_t uniformInt(int32_t from, int32_t to) { return Uniform(from, to); }
        }

        namespace Time {
            inline uint64_t GetTimestamp() {
                return std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::system_clock::now().time_since_epoch()
                ).count();
            }
            inline uint64_t getTimestamp() { return GetTimestamp(); }
        }

        namespace IO {
            inline std::future<char> ReadKey();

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
                template<typename T>
                inline void log(const T& val, Level::Type level = Level::Info, const std::string& color = "") {
                    Log(val, level, color);
                }
                template<typename T>
                inline void log(const T& val, const std::string& color) {
                    Log(val, Level::Info, color);
                }

                inline std::string readLine(const std::string& prompt = "") {
                    if (!prompt.empty()) {
                        std::cout << prompt << std::flush;
                    }
                    std::string line;
                    if (!std::getline(std::cin, line)) {
                        return "";
                    }
                    if (!line.empty() && line.back() == '\r') {
                        line.pop_back();
                    }
                    return line;
                }

                inline int8_t parseInt8(const std::string& s) { return Horizon::System::String::parseInt8(s); }
                inline int16_t parseInt16(const std::string& s) { return Horizon::System::String::parseInt16(s); }
                inline int32_t parseInt32(const std::string& s) { return Horizon::System::String::parseInt32(s); }
                inline int64_t parseInt64(const std::string& s) { return Horizon::System::String::parseInt64(s); }
                inline uint8_t parseUint8(const std::string& s) { return Horizon::System::String::parseUint8(s); }
                inline uint16_t parseUint16(const std::string& s) { return Horizon::System::String::parseUint16(s); }
                inline uint32_t parseUint32(const std::string& s) { return Horizon::System::String::parseUint32(s); }
                inline uint64_t parseUint64(const std::string& s) { return Horizon::System::String::parseUint64(s); }
                inline float parseFloat32(const std::string& s) { return Horizon::System::String::parseFloat32(s); }
                inline double parseFloat64(const std::string& s) { return Horizon::System::String::parseFloat64(s); }
                inline bool parseBool(const std::string& s) { return Horizon::System::String::parseBool(s); }
                inline std::future<char> readKey() { return ReadKey(); }
            }

#ifndef _WIN32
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
#else
            inline std::future<char> ReadKey() {
                auto prom = std::make_shared<std::promise<char>>();
                std::thread([prom]() {
                    char ch = static_cast<char>(_getch());
                    prom->set_value(ch);
                }).detach();
                return prom->get_future();
            }
#endif
            inline std::future<char> readKey() { return ReadKey(); }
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
#elif defined(__APPLE__) && defined(__OBJC__)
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
#ifdef HORIZON_HAS_X11
                return BlackPixel(d, DefaultScreen(d));
#else
                (void)d;
                return 0UL;
#endif
            }
            
#ifdef HORIZON_HAS_X11
            XColor col;
            col.red = r * 257;   // Scale 0-255 to 0-65535
            col.green = g * 257;
            col.blue = b * 257;
            col.flags = DoRed | DoGreen | DoBlue;
            
            XAllocColor(d, DefaultColormap(d, DefaultScreen(d)), &col);
            return col.pixel;
#else
            (void)d;
            return ((unsigned long)(r & 0xFF) << 16) | ((unsigned long)(g & 0xFF) << 8) | (unsigned long)(b & 0xFF);
#endif
        }

        class FrameManager : public System::Distributed::BaseUnit {
        public:
            struct FrameFuture {
                FrameManager* fm;
                uint64_t target_frame;
                float get() const {
                    if (!fm) return 0.0f;
                    std::unique_lock<std::mutex> lock(fm->cv_mtx);
                    while (fm->frame_count.load(std::memory_order_acquire) < target_frame) {
                        if (fm->_is_killed.load() || fm->closed.load(std::memory_order_acquire) ||
                            System::g_sigint_received.load(std::memory_order_acquire) ||
                            (System::current_abort_flag && System::current_abort_flag->load())) {
                            break;
                        }
                        fm->cv.wait_for(lock, std::chrono::milliseconds(50));
                    }
                    return fm->last_dt.load(std::memory_order_acquire);
                }
            };

            std::atomic<uint64_t> frame_count{0};
            std::atomic<float> last_dt{0.016f};
            std::atomic<bool> closed{false};
            std::mutex cv_mtx;
            std::condition_variable cv;

            FrameManager() : BaseUnit("FrameManager") {}

            void close() {
                closed.store(true, std::memory_order_release);
                {
                    std::lock_guard<std::mutex> lock(cv_mtx);
                    cv.notify_all();
                }
                System::EventLoopPool::get().notifyAll();
            }

            void tick(float dt) {
                last_dt.store(dt, std::memory_order_release);
                frame_count.fetch_add(1, std::memory_order_acq_rel);
                {
                    std::lock_guard<std::mutex> lock(cv_mtx);
                    cv.notify_all();
                }
                System::EventLoopPool::get().notifyAll();
            }

            FrameFuture waitNextFrame() {
                return FrameFuture{ this, frame_count.load(std::memory_order_acquire) + 1 };
            }

            int64_t getFrameCount() const {
                return static_cast<int64_t>(frame_count.load(std::memory_order_acquire));
            }

            float getDeltaTime() const {
                return last_dt.load(std::memory_order_acquire);
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };
    }

    namespace System {
        template<typename U, typename S>
        float await_future(Horizon::UI::FrameManager::FrameFuture f, U* unit, const S& requested_state) {
            if (!f.fm) return 0.0f;
            if (f.fm->closed.load(std::memory_order_acquire)) {
                throw KilledException("Window closed");
            }
            while (f.fm->frame_count.load(std::memory_order_acquire) < f.target_frame) {
                if (f.fm->closed.load(std::memory_order_acquire)) {
                    throw KilledException("Window closed");
                }
                if (g_sigint_received.load(std::memory_order_acquire)) {
                    throw KilledException("Process interrupted by Ctrl+C (SIGINT)");
                }
                if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                    throw StateChangeException();
                }
#ifdef __linux__
                if (current_fiber) {
                    fiber_yield_until(std::chrono::steady_clock::now() + std::chrono::milliseconds(2), &unit->_is_killed, &requested_state);
                    continue;
                }
#endif
                std::unique_lock<std::mutex> lock(f.fm->cv_mtx);
                if (f.fm->frame_count.load(std::memory_order_acquire) < f.target_frame) {
                    f.fm->cv.wait_for(lock, std::chrono::milliseconds(5));
                }
            }
            if (unit->_is_killed || !requested_state.empty() || (current_abort_flag && current_abort_flag->load())) {
                throw StateChangeException();
            }
            return f.fm->last_dt.load(std::memory_order_acquire);
        }
    }

    namespace UI {
        class AppWindow;

        struct KeyEvent {
            std::string key;
            bool pressed = false;
            std::string toString() const {
                return "KeyEvent(" + key + ", " + (pressed ? "true" : "false") + ")";
            }
        };

        class VirtualWindow : public System::Distributed::BaseUnit {
        public:
            System::Dataflow::Inlet<KeyEvent> inKey;
            int vx = 0, vy = 0, vw = 800, vh = 600;
            bool hasViewport = false;
            unsigned long borderColor = 0x334155;
            int borderWidth = 2;
            bool hasBorder = false;
            std::mutex vwMtx;
            AppWindow* attachedApp = nullptr;

            VirtualWindow(int w = 800, int h = 600) : BaseUnit("VirtualWindow"), vw(w), vh(h) {
                inKey.onUpdate([this](const KeyEvent& ev) {
                    this->setKey(ev.key, ev.pressed);
                });
            }

            VirtualWindow* setViewport(int x, int y, int w, int h) {
                std::lock_guard<std::mutex> lock(vwMtx);
                vx = x;
                vy = y;
                vw = w;
                vh = h;
                hasViewport = true;
                return this;
            }

            VirtualWindow* setBorder(int r, int g, int b, int width = 2) {
                std::lock_guard<std::mutex> lock(vwMtx);
                borderColor = ((unsigned long)(r & 0xFF) << 16) | ((unsigned long)(g & 0xFF) << 8) | (unsigned long)(b & 0xFF);
                borderWidth = width;
                hasBorder = true;
                return this;
            }

            void attach(AppWindow* app) {
                std::lock_guard<std::mutex> lock(vwMtx);
                attachedApp = app;
            }

            void detach(AppWindow* app) {
                std::lock_guard<std::mutex> lock(vwMtx);
                if (attachedApp == app) attachedApp = nullptr;
            }

            inline void setKey(const std::string& key, bool down);
            inline void resetKeys();
            inline void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int targetW, int targetH) override;

            void wait() {}
            void kill() { BaseUnit::kill(); }
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class AppWindow : public System::Distributed::BaseUnit {
        public:
            System::Dataflow::Inlet<Image::Image> input;
            System::Dataflow::Outlet<KeyEvent> onKey;
            FrameManager* frameManager = nullptr;
            VirtualWindow* attachedVirtual = nullptr;
            Display* display = nullptr; ::Window x11_window = 0; GC gc = 0;
#ifdef HORIZON_HAS_X11
            XImage* ximage = nullptr;
#endif
            std::vector<uint8_t> buffer;
            int currentW = 0, currentH = 0;
            System::Distributed::BaseUnit* root = nullptr;
            std::mutex root_mtx;

            std::atomic<bool> ui_active{true};
            std::thread ui_thread;
#ifdef HORIZON_HAS_X11
            Pixmap pixmap = 0;
#endif
            int pixW = 0, pixH = 0;
            std::unordered_map<std::string, bool> keys_down;
            std::mutex keys_mtx;
            unsigned long bg_color = 0xFFFFFF;
            bool custom_bg = false;

            std::function<bool(Display*, ::Window, int, int)> gpuInitHook;
            std::function<void(Display*, ::Window, int, int)> gpuPresentHook;
            std::atomic<bool> gpuPresentMode{false};
            std::atomic<bool> gpuInitRequested{false};
            std::mutex gpuHookMtx;
            std::condition_variable gpuInitCv;
            bool gpuInitDone = false;
            bool gpuInitOk = false;
            std::atomic<bool> titleDirty{false};
            std::string pendingTitle;

            std::atomic<int32_t> mouse_x{0};
            std::atomic<int32_t> mouse_y{0};
            std::atomic<bool> mouse_down{false};
            std::atomic<int32_t> mouse_wheel{0};

            int32_t mouseX() const { return mouse_x.load(std::memory_order_acquire); }
            int32_t mouseY() const { return mouse_y.load(std::memory_order_acquire); }
            bool isMouseDown() const { return mouse_down.load(std::memory_order_acquire); }
            int32_t consumeWheelDelta() { return mouse_wheel.exchange(0, std::memory_order_acq_rel); }

            void setTitle(const std::string& t) {
                std::lock_guard<std::mutex> lock(gpuHookMtx);
                pendingTitle = t;
                titleDirty.store(true, std::memory_order_release);
            }

            bool requestGpuInit(std::function<bool(Display*, ::Window, int, int)> initFn,
                                std::function<void(Display*, ::Window, int, int)> presentFn) {
#ifdef HORIZON_HAS_X11
                if (!display || !x11_window || !ui_active.load(std::memory_order_acquire)) {
                    return false;
                }
                std::unique_lock<std::mutex> lock(gpuHookMtx);
                gpuInitHook = std::move(initFn);
                gpuPresentHook = std::move(presentFn);
                gpuInitDone = false;
                gpuInitOk = false;
                gpuInitRequested.store(true, std::memory_order_release);
                gpuInitCv.wait_for(lock, std::chrono::seconds(3), [this]() {
                    return gpuInitDone || !ui_active.load(std::memory_order_acquire);
                });
                return gpuInitDone && gpuInitOk;
#else
                (void)initFn;
                (void)presentFn;
                return false;
#endif
            }

            void setBackground(int r, int g, int b) {
                std::lock_guard<std::mutex> lock(root_mtx);
                bg_color = ((unsigned long)(r & 0xFF) << 16) | ((unsigned long)(g & 0xFF) << 8) | (unsigned long)(b & 0xFF);
                custom_bg = true;
            }

            bool isKeyDown(const std::string& key) {
                std::lock_guard<std::mutex> lock(keys_mtx);
                auto it = keys_down.find(key);
                return it != keys_down.end() && it->second;
            }

#ifdef HORIZON_HAS_X11
            static std::string normalizeKeySym(KeySym ks) {
                if (ks == XK_Left || ks == XK_a || ks == XK_A) return (ks == XK_Left) ? "Left" : "a";
                if (ks == XK_Right || ks == XK_d || ks == XK_D) return (ks == XK_Right) ? "Right" : "d";
                if (ks == XK_Up || ks == XK_w || ks == XK_W) return (ks == XK_Up) ? "Up" : "w";
                if (ks == XK_Down || ks == XK_s || ks == XK_S) return (ks == XK_Down) ? "Down" : "s";
                if (ks == XK_space) return "Space";
                if (ks == XK_Escape) return "Escape";
                const char* s = XKeysymToString(ks);
                return s ? std::string(s) : std::string("");
            }
#endif

            AppWindow(std::string title = "Horizon View") : BaseUnit("Window") {
                frameManager = new FrameManager();
                frameManager->_owned_by_parent.store(false, std::memory_order_release);
                if (auto* vw = this->_resolveInherited<VirtualWindow>(false, "VirtualWindow", "Window")) {
                    attachedVirtual = vw;
                    vw->attach(this);
                    return;
                }
#ifdef HORIZON_HAS_X11
                XInitThreads(); display = XOpenDisplay(NULL);
                if (!display) {
                    printf("CRITICAL: Failed to open X11 display! UI will be disabled.\n");
                    return;
                }
                int s = DefaultScreen(display);
                bg_color = WhitePixel(display, s);
                x11_window = XCreateSimpleWindow(display, RootWindow(display, s), 10, 10, 800, 600, 1, BlackPixel(display, s), WhitePixel(display, s));
                XStoreName(display, x11_window, title.c_str());
                Atom wmDelete = XInternAtom(display, "WM_DELETE_WINDOW", False);
                XSetWMProtocols(display, x11_window, &wmDelete, 1);
                XSelectInput(display, x11_window, ExposureMask | StructureNotifyMask | KeyPressMask | KeyReleaseMask | ButtonPressMask | ButtonReleaseMask | Button1MotionMask | PointerMotionMask);
                XMapWindow(display, x11_window);
                gc = DefaultGC(display, s);
                XFlush(display);

                ui_thread = std::thread([this, wmDelete]() {
                    int w = 800, h = 600;
                    int d_ret = DefaultDepth(display, DefaultScreen(display));
                    auto next_frame = std::chrono::steady_clock::now();
                    auto last_tick = next_frame;
                    while (ui_active && !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        next_frame += std::chrono::milliseconds(16);
                        root_mtx.lock();
                        auto* r = root;
                        if (display && x11_window) {
                            bool closedNow = false;
                            while (XPending(display)) {
                                XEvent ev;
                                XNextEvent(display, &ev);
                                if (ev.type == ClientMessage && static_cast<Atom>(ev.xclient.data.l[0]) == wmDelete) {
                                    {
                                        std::lock_guard<std::mutex> kl(keys_mtx);
                                        keys_down["Escape"] = true;
                                    }
                                    ui_active = false;
                                    gpuInitCv.notify_all();
                                    Horizon::System::g_sigint_received.store(true, std::memory_order_release);
                                    if (frameManager) frameManager->close();
                                    if (x11_window) {
                                        XDestroyWindow(display, x11_window);
                                        x11_window = 0;
                                        XFlush(display);
                                    }
                                    closedNow = true;
                                    break;
                                } else if (ev.type == ConfigureNotify) {
                                    if (ev.xconfigure.width > 0 && ev.xconfigure.height > 0) {
                                        w = ev.xconfigure.width;
                                        h = ev.xconfigure.height;
                                    }
                                } else if (ev.type == KeyPress) {
                                    KeySym ks = XLookupKeysym(&ev.xkey, 0);
                                    std::string k = normalizeKeySym(ks);
                                    if (!k.empty()) {
                                        {
                                            std::lock_guard<std::mutex> kl(keys_mtx);
                                            keys_down[k] = true;
                                        }
                                        onKey = KeyEvent{ k, true };
                                    }
                                } else if (ev.type == KeyRelease) {
                                    bool is_repeat = false;
                                    if (XEventsQueued(display, QueuedAfterReading)) {
                                        XEvent nev;
                                        XPeekEvent(display, &nev);
                                        if (nev.type == KeyPress && nev.xkey.time == ev.xkey.time && nev.xkey.keycode == ev.xkey.keycode) {
                                            is_repeat = true;
                                        }
                                    }
                                    if (!is_repeat) {
                                        KeySym ks = XLookupKeysym(&ev.xkey, 0);
                                        std::string k = normalizeKeySym(ks);
                                        if (!k.empty()) {
                                            {
                                                std::lock_guard<std::mutex> kl(keys_mtx);
                                                keys_down[k] = false;
                                            }
                                            onKey = KeyEvent{ k, false };
                                        }
                                    }
                                } else if (ev.type == ButtonPress) {
                                    mouse_x.store(ev.xbutton.x, std::memory_order_release);
                                    mouse_y.store(ev.xbutton.y, std::memory_order_release);
                                    if (ev.xbutton.button == Button1) {
                                        mouse_down.store(true, std::memory_order_release);
                                    } else if (ev.xbutton.button == Button4) {
                                        mouse_wheel.fetch_add(1, std::memory_order_acq_rel);
                                    } else if (ev.xbutton.button == Button5) {
                                        mouse_wheel.fetch_sub(1, std::memory_order_acq_rel);
                                    }
                                    if (r) r->handleMousePress(ev.xbutton.x, ev.xbutton.y);
                                } else if (ev.type == MotionNotify) {
                                    mouse_x.store(ev.xmotion.x, std::memory_order_release);
                                    mouse_y.store(ev.xmotion.y, std::memory_order_release);
                                    if (r) r->handleMouseDrag(ev.xmotion.x, ev.xmotion.y);
                                } else if (ev.type == ButtonRelease) {
                                    mouse_x.store(ev.xbutton.x, std::memory_order_release);
                                    mouse_y.store(ev.xbutton.y, std::memory_order_release);
                                    if (ev.xbutton.button == Button1) {
                                        mouse_down.store(false, std::memory_order_release);
                                    }
                                    if (r) r->handleMouseRelease(ev.xbutton.x, ev.xbutton.y);
                                }
                            }
                            if (closedNow || !ui_active) {
                                root_mtx.unlock();
                                break;
                            }

                            if (titleDirty.exchange(false, std::memory_order_acq_rel)) {
                                std::string t;
                                {
                                    std::lock_guard<std::mutex> lock(gpuHookMtx);
                                    t = pendingTitle;
                                }
                                XStoreName(display, x11_window, t.c_str());
                                XFlush(display);
                            }

                            if (gpuInitRequested.exchange(false, std::memory_order_acq_rel)) {
                                std::function<bool(Display*, ::Window, int, int)> initFn;
                                {
                                    std::lock_guard<std::mutex> lock(gpuHookMtx);
                                    initFn = gpuInitHook;
                                }
                                bool ok = initFn ? initFn(display, x11_window, w, h) : false;
                                {
                                    std::lock_guard<std::mutex> lock(gpuHookMtx);
                                    gpuInitOk = ok;
                                    gpuInitDone = true;
                                }
                                gpuInitCv.notify_all();
                            }

                            bool presentedGpu = false;
                            if (gpuPresentMode.load(std::memory_order_acquire)) {
                                std::function<void(Display*, ::Window, int, int)> presentFn;
                                {
                                    std::lock_guard<std::mutex> lock(gpuHookMtx);
                                    presentFn = gpuPresentHook;
                                }
                                if (presentFn) {
                                    presentFn(display, x11_window, w, h);
                                    presentedGpu = true;
                                }
                            }

                            if (!presentedGpu && r) {
                                if (!pixmap || pixW != w || pixH != h) {
                                    if (pixmap) XFreePixmap(display, pixmap);
                                    pixmap = XCreatePixmap(display, x11_window, w, h, d_ret);
                                    pixW = w; pixH = h;
                                }

                                // Draw to Pixmap
                                XSetForeground(display, gc, custom_bg ? bg_color : WhitePixel(display, DefaultScreen(display)));
                                XFillRectangle(display, pixmap, gc, 0, 0, w, h);
                                r->drawLayout(display, pixmap, gc, 0, 0, w, h);
                                
                                // Copy to Window and sync to prevent X11 queue backlog
                                XCopyArea(display, pixmap, x11_window, gc, 0, 0, w, h, 0, 0);
                                XSync(display, False);
                            }

                            auto now_tick = std::chrono::steady_clock::now();
                            float dt = std::chrono::duration<float>(now_tick - last_tick).count();
                            last_tick = now_tick;
                            if (frameManager) frameManager->tick(dt);
                        }
                        root_mtx.unlock();
                        auto now = std::chrono::steady_clock::now();
                        if (next_frame < now) next_frame = now;
                        std::this_thread::sleep_until(next_frame);
                    }
                    gpuInitCv.notify_all();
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
#elif defined(_WIN32) && !defined(HORIZON_NO_X11)
                auto mapVkToKey = [](WPARAM vk) -> std::string {
                    if (vk == VK_ESCAPE) return "Escape";
                    if (vk == VK_SPACE) return "Space";
                    if (vk == VK_RETURN) return "Return";
                    if (vk == VK_TAB) return "Tab";
                    if (vk == VK_BACK) return "BackSpace";
                    if (vk == VK_LEFT) return "Left";
                    if (vk == VK_RIGHT) return "Right";
                    if (vk == VK_UP) return "Up";
                    if (vk == VK_DOWN) return "Down";
                    if (vk == VK_OEM_MINUS || vk == VK_SUBTRACT) return "minus";
                    if (vk == VK_OEM_PLUS || vk == VK_ADD) return "equal";
                    if (vk == VK_OEM_COMMA) return "comma";
                    if (vk == VK_OEM_PERIOD) return "period";
                    if (vk >= 'A' && vk <= 'Z') return std::string(1, static_cast<char>('a' + (vk - 'A')));
                    if (vk >= '0' && vk <= '9') return std::string(1, static_cast<char>(vk));
                    return "";
                };
                static auto win32Proc = [](HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) -> LRESULT {
                    AppWindow* self = reinterpret_cast<AppWindow*>(GetWindowLongPtrA(hwnd, GWLP_USERDATA));
                    if (msg == WM_CREATE) {
                        auto* cs = reinterpret_cast<CREATESTRUCTA*>(lParam);
                        SetWindowLongPtrA(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
                        return 0;
                    }
                    if (!self) return DefWindowProcA(hwnd, msg, wParam, lParam);
                    if (msg == WM_CLOSE || msg == WM_DESTROY) {
                        self->ui_active = false;
                        Horizon::System::g_sigint_received.store(true, std::memory_order_release);
                        if (self->frameManager) self->frameManager->close();
                        self->kill();
                        PostQuitMessage(0);
                        return 0;
                    }
                    if (msg == WM_KEYDOWN || msg == WM_KEYUP) {
                        bool down = (msg == WM_KEYDOWN);
                        std::string k;
                        if (wParam == VK_ESCAPE) k = "Escape";
                        else if (wParam == VK_SPACE) k = "Space";
                        else if (wParam == VK_RETURN) k = "Return";
                        else if (wParam == VK_TAB) k = "Tab";
                        else if (wParam == VK_BACK) k = "BackSpace";
                        else if (wParam == VK_LEFT) k = "Left";
                        else if (wParam == VK_RIGHT) k = "Right";
                        else if (wParam == VK_UP) k = "Up";
                        else if (wParam == VK_DOWN) k = "Down";
                        else if (wParam == VK_OEM_MINUS || wParam == VK_SUBTRACT) k = "minus";
                        else if (wParam == VK_OEM_PLUS || wParam == VK_ADD) k = "equal";
                        else if (wParam == VK_OEM_COMMA) k = "comma";
                        else if (wParam == VK_OEM_PERIOD) k = "period";
                        else if (wParam >= 'A' && wParam <= 'Z') k = std::string(1, static_cast<char>('a' + (wParam - 'A')));
                        else if (wParam >= '0' && wParam <= '9') k = std::string(1, static_cast<char>(wParam));
                        if (!k.empty()) {
                            {
                                std::lock_guard<std::mutex> kl(self->keys_mtx);
                                self->keys_down[k] = down;
                            }
                            self->onKey = KeyEvent{ k, down };
                        }
                        return 0;
                    }
                    if (msg == WM_LBUTTONDOWN) {
                        int mx = static_cast<int>(static_cast<short>(LOWORD(lParam)));
                        int my = static_cast<int>(static_cast<short>(HIWORD(lParam)));
                        self->mouse_x.store(mx, std::memory_order_release);
                        self->mouse_y.store(my, std::memory_order_release);
                        self->mouse_down.store(true, std::memory_order_release);
                        SetCapture(hwnd);
                        std::lock_guard<std::mutex> rl(self->root_mtx);
                        if (self->root) self->root->handleMousePress(mx, my);
                        return 0;
                    }
                    if (msg == WM_MOUSEMOVE) {
                        int mx = static_cast<int>(static_cast<short>(LOWORD(lParam)));
                        int my = static_cast<int>(static_cast<short>(HIWORD(lParam)));
                        self->mouse_x.store(mx, std::memory_order_release);
                        self->mouse_y.store(my, std::memory_order_release);
                        if (self->mouse_down.load(std::memory_order_acquire)) {
                            std::lock_guard<std::mutex> rl(self->root_mtx);
                            if (self->root) self->root->handleMouseDrag(mx, my);
                        }
                        return 0;
                    }
                    if (msg == WM_LBUTTONUP) {
                        int mx = static_cast<int>(static_cast<short>(LOWORD(lParam)));
                        int my = static_cast<int>(static_cast<short>(HIWORD(lParam)));
                        self->mouse_x.store(mx, std::memory_order_release);
                        self->mouse_y.store(my, std::memory_order_release);
                        self->mouse_down.store(false, std::memory_order_release);
                        ReleaseCapture();
                        std::lock_guard<std::mutex> rl(self->root_mtx);
                        if (self->root) self->root->handleMouseRelease(mx, my);
                        return 0;
                    }
                    if (msg == WM_MOUSEWHEEL) {
                        int delta = GET_WHEEL_DELTA_WPARAM(wParam);
                        if (delta > 0) self->mouse_wheel.fetch_add(1, std::memory_order_acq_rel);
                        else if (delta < 0) self->mouse_wheel.fetch_sub(1, std::memory_order_acq_rel);
                        return 0;
                    }
                    return DefWindowProcA(hwnd, msg, wParam, lParam);
                };
                (void)mapVkToKey;
                ui_thread = std::thread([this, title]() {
                    // Request 1ms Windows OS timer resolution so 16ms frame sleeps hit true 60 FPS (not ~32 FPS!)
                    static std::once_flag winTimerOnce;
                    std::call_once(winTimerOnce, []() {
                        HMODULE winmm = LoadLibraryA("winmm.dll");
                        if (winmm) {
                            using TimeBeginPeriodFn = UINT(WINAPI*)(UINT);
                            auto fn = reinterpret_cast<TimeBeginPeriodFn>(GetProcAddress(winmm, "timeBeginPeriod"));
                            if (fn) fn(1);
                        }
                    });
                    HINSTANCE hInst = GetModuleHandleA(nullptr);
                    static std::once_flag regOnce;
                    std::call_once(regOnce, [hInst]() {
                        WNDCLASSA wc{};
                        wc.style = CS_HREDRAW | CS_VREDRAW;
                        wc.lpfnWndProc = +win32Proc;
                        wc.hInstance = hInst;
                        wc.hCursor = LoadCursorA(nullptr, IDC_ARROW);
                        wc.lpszClassName = "HorizonWin32Window";
                        RegisterClassA(&wc);
                    });

                    RECT rc = { 0, 0, 800, 600 };
                    AdjustWindowRect(&rc, WS_OVERLAPPEDWINDOW, FALSE);
                    HWND hwnd = CreateWindowExA(
                        0, "HorizonWin32Window", title.c_str(),
                        WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                        CW_USEDEFAULT, CW_USEDEFAULT,
                        rc.right - rc.left, rc.bottom - rc.top,
                        nullptr, nullptr, hInst, this
                    );
                    if (!hwnd) return;
                    ShowWindow(hwnd, SW_SHOW);
                    UpdateWindow(hwnd);

                    HDC memDC = nullptr;
                    HBITMAP memBmp = nullptr;
                    int backW = 0, backH = 0;

                    auto next_frame = std::chrono::steady_clock::now();
                    auto last_tick = next_frame;
                    while (ui_active && !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        next_frame += std::chrono::milliseconds(16);
                        MSG msg;
                        while (PeekMessageA(&msg, nullptr, 0, 0, PM_REMOVE)) {
                            if (msg.message == WM_QUIT) {
                                ui_active = false;
                                break;
                            }
                            TranslateMessage(&msg);
                            DispatchMessageA(&msg);
                        }
                        if (!ui_active) break;

                        if (titleDirty.exchange(false, std::memory_order_acq_rel)) {
                            std::string t;
                            {
                                std::lock_guard<std::mutex> lock(gpuHookMtx);
                                t = pendingTitle;
                            }
                            SetWindowTextA(hwnd, t.c_str());
                        }

                        RECT crect{};
                        GetClientRect(hwnd, &crect);
                        int w = std::max(1, static_cast<int>(crect.right - crect.left));
                        int h = std::max(1, static_cast<int>(crect.bottom - crect.top));

                        HDC wndDC = GetDC(hwnd);
                        if (wndDC) {
                            if (!memDC || backW != w || backH != h) {
                                if (memBmp) DeleteObject(memBmp);
                                if (memDC) DeleteDC(memDC);
                                memDC = CreateCompatibleDC(wndDC);
                                memBmp = CreateCompatibleBitmap(wndDC, w, h);
                                SelectObject(memDC, memBmp);
                                backW = w; backH = h;
                            }
                            unsigned long bg = custom_bg ? bg_color : 0xFFFFFFul;
                            COLORREF bgCol = RGB((bg >> 16) & 0xFF, (bg >> 8) & 0xFF, bg & 0xFF);
                            HBRUSH bgBrush = CreateSolidBrush(bgCol);
                            RECT fillRc = { 0, 0, w, h };
                            FillRect(memDC, &fillRc, bgBrush);
                            DeleteObject(bgBrush);

                            {
                                std::lock_guard<std::mutex> rl(root_mtx);
                                if (root) {
                                    root->drawLayout(nullptr, 0, reinterpret_cast<GC>(memDC), 0, 0, w, h);
                                }
                            }
                            BitBlt(wndDC, 0, 0, w, h, memDC, 0, 0, SRCCOPY);
                            ReleaseDC(hwnd, wndDC);
                        }

                        auto now_tick = std::chrono::steady_clock::now();
                        float dt = std::chrono::duration<float>(now_tick - last_tick).count();
                        last_tick = now_tick;
                        if (frameManager) frameManager->tick(dt);

                        auto now = std::chrono::steady_clock::now();
                        if (next_frame < now) next_frame = now;
                        std::this_thread::sleep_until(next_frame);
                    }

                    if (memBmp) DeleteObject(memBmp);
                    if (memDC) DeleteDC(memDC);
                    DestroyWindow(hwnd);
                });
#else
                (void)title;
                static std::once_flag uiNoticeOnce;
                std::call_once(uiNoticeOnce, []() {
                    std::cerr << "UI window requires X11 (on macOS install XQuartz: brew install --cask xquartz)\n";
                });
                ui_thread = std::thread([this]() {
                    auto next_frame = std::chrono::steady_clock::now();
                    auto last_tick = next_frame;
                    while (ui_active && !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        next_frame += std::chrono::milliseconds(16);
                        auto now_tick = std::chrono::steady_clock::now();
                        float dt = std::chrono::duration<float>(now_tick - last_tick).count();
                        last_tick = now_tick;
                        if (frameManager) frameManager->tick(dt);
                        auto now = std::chrono::steady_clock::now();
                        if (next_frame < now) next_frame = now;
                        std::this_thread::sleep_until(next_frame);
                    }
                });
#endif
            }
            ~AppWindow() {
                if (attachedVirtual) {
                    attachedVirtual->detach(this);
                    attachedVirtual = nullptr;
                }
                ui_active = false;
                gpuInitCv.notify_all();
                if (frameManager) frameManager->close();
                if (ui_thread.joinable()) {
                    if (ui_thread.get_id() == std::this_thread::get_id()) ui_thread.detach();
                    else ui_thread.join();
                }
                delete frameManager;
                frameManager = nullptr;
#ifdef HORIZON_HAS_X11
                if (pixmap && display) { XFreePixmap(display, pixmap); pixmap = 0; }
                if (x11_window && display) { XDestroyWindow(display, x11_window); x11_window = 0; }
                if (display) { XCloseDisplay(display); display = nullptr; }
#endif
            }
            void wait() {}
            void kill() {
                if (attachedVirtual) {
                    attachedVirtual->detach(this);
                    attachedVirtual = nullptr;
                }
                ui_active = false;
                gpuInitCv.notify_all();
                {
                    std::lock_guard<std::mutex> lock(root_mtx);
                    root = nullptr;
                }
                if (frameManager) frameManager->close();
                BaseUnit::kill();
            }
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        inline void VirtualWindow::setKey(const std::string& key, bool down) {
            AppWindow* app = nullptr;
            {
                std::lock_guard<std::mutex> lock(vwMtx);
                app = attachedApp;
            }
            if (app) {
                {
                    std::lock_guard<std::mutex> kl(app->keys_mtx);
                    app->keys_down[key] = down;
                }
                app->onKey = KeyEvent{ key, down };
            }
        }

        inline void VirtualWindow::resetKeys() {
            AppWindow* app = nullptr;
            {
                std::lock_guard<std::mutex> lock(vwMtx);
                app = attachedApp;
            }
            if (app) {
                std::lock_guard<std::mutex> kl(app->keys_mtx);
                app->keys_down.clear();
            }
        }

        inline void VirtualWindow::drawLayout(Display* d, ::Window win, GC gc, int x, int y, int targetW, int targetH) {
            int rx, ry, rw, rh;
            bool doBorder;
            int bw;
            unsigned long bc;
            AppWindow* app = nullptr;
            {
                std::lock_guard<std::mutex> lock(vwMtx);
                if (hasViewport) {
                    float sx = (targetW > 0) ? (static_cast<float>(targetW) / 800.0f) : 1.0f;
                    float sy = (targetH > 0) ? (static_cast<float>(targetH) / 600.0f) : 1.0f;
                    rx = x + static_cast<int>(vx * sx);
                    ry = y + static_cast<int>(vy * sy);
                    rw = std::max(1, static_cast<int>(vw * sx));
                    rh = std::max(1, static_cast<int>(vh * sy));
                } else {
                    rx = x;
                    ry = y;
                    rw = targetW;
                    rh = targetH;
                }
                doBorder = hasBorder;
                bw = borderWidth;
                bc = borderColor;
                app = attachedApp;
            }
#ifdef HORIZON_HAS_X11
            if (app) {
                app->root_mtx.lock();
                XSetForeground(d, gc, app->custom_bg ? app->bg_color : 0x0a0f1d);
                XFillRectangle(d, win, gc, rx, ry, rw, rh);
                if (app->root) {
                    app->root->drawLayout(d, win, gc, rx, ry, rw, rh);
                }
                app->root_mtx.unlock();
                if (app->frameManager) {
                    app->frameManager->tick(0.016f);
                }
            }
            if (doBorder && bw > 0) {
                XSetForeground(d, gc, bc);
                XSetLineAttributes(d, gc, bw, LineSolid, CapButt, JoinMiter);
                XDrawRectangle(d, win, gc, rx, ry, rw, rh);
                XSetLineAttributes(d, gc, 1, LineSolid, CapButt, JoinMiter);
            }
#else
            (void)d; (void)win; (void)gc; (void)rx; (void)ry; (void)rw; (void)rh;
            (void)doBorder; (void)bw; (void)bc;
            if (app && app->frameManager) {
                app->frameManager->tick(0.016f);
            }
#endif
        }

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
            std::vector<uint32_t> pixels;
            std::atomic<bool> hasPixelBuffer{false};
#ifdef HORIZON_HAS_X11
            XImage* ximage = nullptr;
#endif
            std::vector<uint32_t> blitBuffer;
            
            struct DrawCommand {
                std::string type;
                float x1 = 0, y1 = 0, x2 = 0, y2 = 0;
                float cx = 0, cy = 0, r = 0;
                float x = 0, y = 0;
                float w = 0, h = 0;
                std::string color;
                float thickness = 0;
                int fill = 0;
            };
            std::vector<DrawCommand> commands;
            bool stagingMode = false;
            std::string stagingClearColor = "#000000";
            std::vector<DrawCommand> stagingCommands;

            FrameBufferCanvas(int w, int h) : BaseUnit("FrameBufferCanvas"), width(w), height(h), pixels(static_cast<size_t>(std::max(1, w)) * static_cast<size_t>(std::max(1, h)), 0x0f141cu) {}
            ~FrameBufferCanvas() override {
                {
                    std::lock_guard<std::mutex> lock(mtx);
                    for (auto* s : sprites) {
                        if (s) s->_attachCanvas(nullptr);
                    }
                    sprites.clear();
                }
#ifdef HORIZON_HAS_X11
                if (ximage) { ximage->data = nullptr; XDestroyImage(ximage); ximage = nullptr; }
#endif
            }

            void beginFrame() {
                std::lock_guard<std::mutex> lock(mtx);
                stagingMode = true;
                stagingCommands.clear();
            }
            void present() {
                std::lock_guard<std::mutex> lock(mtx);
                if (stagingMode) {
                    commands.swap(stagingCommands);
                    clearColor = stagingClearColor;
                    stagingCommands.clear();
                }
            }

            void clear() {
                std::lock_guard<std::mutex> lock(mtx);
                if (stagingMode) {
                    stagingClearColor = "#0f141c";
                    stagingCommands.clear();
                    return;
                }
                commands.clear();
                clearColor = "#0f141c";
                std::fill(pixels.begin(), pixels.end(), 0x0f141cu);
                hasPixelBuffer.store(false, std::memory_order_relaxed);
            }
            void clear(const std::string& color) {
                std::lock_guard<std::mutex> lock(mtx);
                if (stagingMode) {
                    stagingClearColor = color;
                    stagingCommands.clear();
                    return;
                }
                commands.clear();
                clearColor = color;
                uint32_t fillRgb = 0x0f141cu;
                if (color.size() == 7 && color[0] == '#') {
                    try { fillRgb = static_cast<uint32_t>(std::stoul(color.substr(1), nullptr, 16)); } catch (...) {}
                }
                std::fill(pixels.begin(), pixels.end(), fillRgb);
                hasPixelBuffer.store(false, std::memory_order_relaxed);
            }
            // Lock-free pixel write — safe to call concurrently across disjoint (x, y) or rows in parallel for
            void setPixel(int x, int y, int r, int g, int b) {
                if (x < 0 || x >= width || y < 0 || y >= height) return;
                uint32_t cr = static_cast<uint32_t>(std::clamp(r, 0, 255));
                uint32_t cg = static_cast<uint32_t>(std::clamp(g, 0, 255));
                uint32_t cb = static_cast<uint32_t>(std::clamp(b, 0, 255));
                pixels[static_cast<size_t>(y) * static_cast<size_t>(width) + static_cast<size_t>(x)] = (cr << 16) | (cg << 8) | cb;
                hasPixelBuffer.store(true, std::memory_order_relaxed);
            }
            template<typename C>
            void setPixel(int x, int y, const C& c) {
                if constexpr (std::is_pointer_v<std::decay_t<C>>) {
                    if (c) setPixel(x, y, c->r, c->g, c->b);
                } else {
                    setPixel(x, y, c.r, c.g, c.b);
                }
            }
            template<typename C>
            void setPixelColor(int x, int y, const C& c) {
                setPixel(x, y, c);
            }
            void drawLine(float x1, float y1, float x2, float y2, const std::string& color, float thickness) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "line";
                cmd.x1 = x1; cmd.y1 = y1; cmd.x2 = x2; cmd.y2 = y2;
                cmd.color = color;
                cmd.thickness = thickness;
                (stagingMode ? stagingCommands : commands).push_back(cmd);
            }
            void drawCircle(float cx, float cy, float r, const std::string& color, int fill) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "circle";
                cmd.cx = cx; cmd.cy = cy; cmd.r = r;
                cmd.color = color;
                cmd.fill = fill;
                (stagingMode ? stagingCommands : commands).push_back(cmd);
            }
            void drawRect(float x, float y, float w, float h, const std::string& color, int fill) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "rect";
                cmd.x = x; cmd.y = y; cmd.w = w; cmd.h = h;
                cmd.color = color;
                cmd.fill = fill;
                (stagingMode ? stagingCommands : commands).push_back(cmd);
            }
            void drawPixel(float x, float y, const std::string& color) {
                std::lock_guard<std::mutex> lock(mtx);
                DrawCommand cmd;
                cmd.type = "pixel";
                cmd.x = x; cmd.y = y;
                cmd.color = color;
                (stagingMode ? stagingCommands : commands).push_back(cmd);
            }
            void add(System::Distributed::BaseUnit* sprite) {
                std::lock_guard<std::mutex> lock(mtx);
                if (!sprite) return;
                sprites.push_back(sprite);
                sprite->_attachCanvas(this);
            }
            void remove(System::Distributed::BaseUnit* sprite) {
                std::lock_guard<std::mutex> lock(mtx);
                sprites.erase(std::remove(sprites.begin(), sprites.end(), sprite), sprites.end());
                if (sprite) sprite->_attachCanvas(nullptr);
            }

            void draw(Display* d, ::Window win, GC gc) override {}
            
            void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int targetW, int targetH) override {
#ifdef HORIZON_HAS_X11
                std::lock_guard<std::mutex> lock(mtx);
                if (hasPixelBuffer.load(std::memory_order_relaxed) && targetW > 0 && targetH > 0) {
                    int depth = DefaultDepth(d, DefaultScreen(d));
                    if (!ximage || ximage->width != targetW || ximage->height != targetH) {
                        if (ximage) { ximage->data = nullptr; XDestroyImage(ximage); }
                        blitBuffer.resize(static_cast<size_t>(targetW) * static_cast<size_t>(targetH));
                        ximage = XCreateImage(d, DefaultVisual(d, DefaultScreen(d)), depth, ZPixmap, 0,
                                              reinterpret_cast<char*>(blitBuffer.data()), targetW, targetH, 32, 0);
                    }
                    if (targetW == this->width && targetH == this->height) {
                        std::memcpy(blitBuffer.data(), pixels.data(), pixels.size() * sizeof(uint32_t));
                    } else {
                        float scaleX = static_cast<float>(this->width) / static_cast<float>(targetW);
                        float scaleY = static_cast<float>(this->height) / static_cast<float>(targetH);
                        for (int dy = 0; dy < targetH; ++dy) {
                            int sy = std::min(this->height - 1, static_cast<int>(dy * scaleY));
                            const uint32_t* srcRow = &pixels[static_cast<size_t>(sy) * static_cast<size_t>(this->width)];
                            uint32_t* dstRow = &blitBuffer[static_cast<size_t>(dy) * static_cast<size_t>(targetW)];
                            for (int dx = 0; dx < targetW; ++dx) {
                                int sx = std::min(this->width - 1, static_cast<int>(dx * scaleX));
                                dstRow[dx] = srcRow[sx];
                            }
                        }
                    }
                    XPutImage(d, win, gc, ximage, 0, 0, x, y, targetW, targetH);
                } else {
                    unsigned long bg = parseHexColor(d, clearColor);
                    XSetForeground(d, gc, bg);
                    XFillRectangle(d, win, gc, x, y, targetW, targetH);
                }

                for (const auto& cmd : commands) {
                    unsigned long col = parseHexColor(d, cmd.color);
                    XSetForeground(d, gc, col);
                    
                    if (cmd.type == "line") {
                        float scaleX = (float)targetW / this->width;
                        float scaleY = (float)targetH / this->height;
                        int lx1 = x + (int)(cmd.x1 * scaleX);
                        int ly1 = y + (int)(cmd.y1 * scaleY);
                        int lx2 = x + (int)(cmd.x2 * scaleX);
                        int ly2 = y + (int)(cmd.y2 * scaleY);
                        XDrawLine(d, win, gc, lx1, ly1, lx2, ly2);
                    }
                    else if (cmd.type == "circle") {
                        float scaleX = (float)targetW / this->width;
                        float scaleY = (float)targetH / this->height;
                        int cx = x + (int)(cmd.cx * scaleX);
                        int cy = y + (int)(cmd.cy * scaleY);
                        int r = (int)(cmd.r * (scaleX + scaleY) / 2.0f);
                        if (cmd.fill) {
                            XFillArc(d, win, gc, cx - r, cy - r, r * 2, r * 2, 0, 360 * 64);
                        } else {
                            XDrawArc(d, win, gc, cx - r, cy - r, r * 2, r * 2, 0, 360 * 64);
                        }
                    }
                    else if (cmd.type == "rect") {
                        float scaleX = (float)targetW / this->width;
                        float scaleY = (float)targetH / this->height;
                        int rx = x + (int)(cmd.x * scaleX);
                        int ry = y + (int)(cmd.y * scaleY);
                        int rw = std::max(0, (int)(cmd.w * scaleX));
                        int rh = std::max(0, (int)(cmd.h * scaleY));
                        if (rw > 0 && rh > 0) {
                            if (cmd.fill) {
                                XFillRectangle(d, win, gc, rx, ry, static_cast<unsigned int>(rw), static_cast<unsigned int>(rh));
                            } else {
                                XDrawRectangle(d, win, gc, rx, ry, static_cast<unsigned int>(rw), static_cast<unsigned int>(rh));
                            }
                        }
                    }
                    else if (cmd.type == "pixel") {
                        float scaleX = (float)targetW / this->width;
                        float scaleY = (float)targetH / this->height;
                        int px = x + (int)(cmd.x * scaleX);
                        int py = y + (int)(cmd.y * scaleY);
                        XDrawPoint(d, win, gc, px, py);
                    }
                }

                for (auto* s : sprites) {
                    if (s) {
                        float scaleX = (float)targetW / this->width;
                        float scaleY = (float)targetH / this->height;
                        
                        if (s->unitName == "Sprite") {
                            auto pos = s->getPosition();
                            int spx = x + (int)(pos.x * scaleX) - (int)pos.x;
                            int spy = y + (int)(pos.y * scaleY) - (int)pos.y;
                            s->drawLayout(d, win, gc, spx, spy, targetW, targetH);
                        } else {
                            s->drawLayout(d, win, gc, x, y, targetW, targetH);
                        }
                    }
                }
#elif defined(_WIN32) && !defined(HORIZON_NO_X11)
                (void)d; (void)win;
                HDC hdc = reinterpret_cast<HDC>(gc);
                if (!hdc || targetW <= 0 || targetH <= 0) return;
                std::lock_guard<std::mutex> lock(mtx);

                auto parseWinColor = [](const std::string& hex) -> COLORREF {
                    unsigned long rgb = 0x0f141cul;
                    if (hex.size() == 7 && hex[0] == '#') {
                        try { rgb = std::stoul(hex.substr(1), nullptr, 16); } catch (...) {}
                    }
                    return RGB((rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
                };

                if (hasPixelBuffer.load(std::memory_order_relaxed) && !pixels.empty()) {
                    BITMAPINFO bmi{};
                    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
                    bmi.bmiHeader.biWidth = this->width;
                    bmi.bmiHeader.biHeight = -this->height; // top-down
                    bmi.bmiHeader.biPlanes = 1;
                    bmi.bmiHeader.biBitCount = 32;
                    bmi.bmiHeader.biCompression = BI_RGB;
                    SetStretchBltMode(hdc, COLORONCOLOR);
                    StretchDIBits(hdc, x, y, targetW, targetH, 0, 0, this->width, this->height,
                                  pixels.data(), &bmi, DIB_RGB_COLORS, SRCCOPY);
                } else {
                    HBRUSH bgBrush = CreateSolidBrush(parseWinColor(clearColor));
                    RECT rc = { x, y, x + targetW, y + targetH };
                    FillRect(hdc, &rc, bgBrush);
                    DeleteObject(bgBrush);
                }

                float scaleX = static_cast<float>(targetW) / static_cast<float>(std::max(1, this->width));
                float scaleY = static_cast<float>(targetH) / static_cast<float>(std::max(1, this->height));
                for (const auto& cmd : commands) {
                    COLORREF col = parseWinColor(cmd.color);
                    if (cmd.type == "line") {
                        int penW = std::max(1, static_cast<int>(std::round(cmd.thickness)));
                        HPEN pen = CreatePen(PS_SOLID, penW, col);
                        HGDIOBJ oldPen = SelectObject(hdc, pen);
                        MoveToEx(hdc, x + static_cast<int>(cmd.x1 * scaleX), y + static_cast<int>(cmd.y1 * scaleY), nullptr);
                        LineTo(hdc, x + static_cast<int>(cmd.x2 * scaleX), y + static_cast<int>(cmd.y2 * scaleY));
                        SelectObject(hdc, oldPen);
                        DeleteObject(pen);
                    } else if (cmd.type == "circle") {
                        int cx = x + static_cast<int>(cmd.cx * scaleX);
                        int cy = y + static_cast<int>(cmd.cy * scaleY);
                        int r = static_cast<int>(cmd.r * (scaleX + scaleY) * 0.5f);
                        HPEN pen = CreatePen(PS_SOLID, 1, col);
                        HBRUSH brush = cmd.fill ? CreateSolidBrush(col) : static_cast<HBRUSH>(GetStockObject(NULL_BRUSH));
                        HGDIOBJ oldPen = SelectObject(hdc, pen);
                        HGDIOBJ oldBrush = SelectObject(hdc, brush);
                        Ellipse(hdc, cx - r, cy - r, cx + r, cy + r);
                        SelectObject(hdc, oldPen);
                        SelectObject(hdc, oldBrush);
                        DeleteObject(pen);
                        if (cmd.fill) DeleteObject(brush);
                    } else if (cmd.type == "rect") {
                        int rx = x + static_cast<int>(cmd.x * scaleX);
                        int ry = y + static_cast<int>(cmd.y * scaleY);
                        int rw = std::max(0, static_cast<int>(cmd.w * scaleX));
                        int rh = std::max(0, static_cast<int>(cmd.h * scaleY));
                        if (rw > 0 && rh > 0) {
                            if (cmd.fill) {
                                HBRUSH brush = CreateSolidBrush(col);
                                RECT rc = { rx, ry, rx + rw, ry + rh };
                                FillRect(hdc, &rc, brush);
                                DeleteObject(brush);
                            } else {
                                HPEN pen = CreatePen(PS_SOLID, 1, col);
                                HGDIOBJ oldPen = SelectObject(hdc, pen);
                                HGDIOBJ oldBrush = SelectObject(hdc, GetStockObject(NULL_BRUSH));
                                Rectangle(hdc, rx, ry, rx + rw, ry + rh);
                                SelectObject(hdc, oldPen);
                                SelectObject(hdc, oldBrush);
                                DeleteObject(pen);
                            }
                        }
                    } else if (cmd.type == "pixel") {
                        SetPixel(hdc, x + static_cast<int>(cmd.x * scaleX), y + static_cast<int>(cmd.y * scaleY), col);
                    }
                }

                for (auto* s : sprites) {
                    if (s) {
                        if (s->unitName == "Sprite") {
                            auto pos = s->getPosition();
                            int spx = x + static_cast<int>(pos.x * scaleX) - static_cast<int>(pos.x);
                            int spy = y + static_cast<int>(pos.y * scaleY) - static_cast<int>(pos.y);
                            s->drawLayout(d, win, gc, spx, spy, targetW, targetH);
                        } else {
                            s->drawLayout(d, win, gc, x, y, targetW, targetH);
                        }
                    }
                }
#else
                (void)d; (void)win; (void)gc; (void)x; (void)y; (void)targetW; (void)targetH;
#endif
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Video : public System::Distributed::BaseUnit {
        public:
            System::Dataflow::Inlet<Image::Image> input;
            Image::Image lastImg;
            std::mutex mtx;
#ifdef HORIZON_HAS_X11
            XImage* ximage = nullptr;
#endif
            std::vector<uint8_t> buffer;

            Video() : BaseUnit("Video") {
                input.onUpdate([this](const Image::Image& img) {
                    std::lock_guard<std::mutex> lock(mtx);
                    lastImg = img;
                });
            }
            void draw(Display* d, ::Window w, GC gc) override {
#ifdef HORIZON_HAS_X11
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
#else
                (void)d; (void)w; (void)gc;
#endif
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
            void setText(std::string t) { set_text(std::move(t)); }
            void setContent(std::string t) { set_text(std::move(t)); }
            void setValue(float v) { set_text(std::to_string(v)); }
            void update(std::string t) { set_text(std::move(t)); }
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
            void setLabel(std::string l) { set_label(std::move(l)); }
            void show() { std::lock_guard<std::mutex> lock(mtx); visible = true; }
            void hide() { std::lock_guard<std::mutex> lock(mtx); visible = false; }
            void draw(Display* d, ::Window win, GC gc) override {
#ifdef HORIZON_HAS_X11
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
#else
                (void)d; (void)win; (void)gc;
#endif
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
            void setColor(uint32_t c) { set_color(c); }
            void set_label(std::string l) { std::lock_guard<std::mutex> lock(mtx); label = l; }
            void setLabel(std::string l) { set_label(std::move(l)); }
            void show() { std::lock_guard<std::mutex> lock(mtx); visible = true; }
            void hide() { std::lock_guard<std::mutex> lock(mtx); visible = false; }
            
            void draw(Display* d, ::Window win, GC gc) override {
#ifdef HORIZON_HAS_X11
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
#else
                (void)d; (void)win; (void)gc;
#endif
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

            bool visible = true;
            std::vector<uint32_t> local_buffer;
#ifdef HORIZON_HAS_X11
            std::vector<XPoint> opaque_points;
            Pixmap mask_pixmap = 0;
            GC temp_mask_gc = nullptr;
            Pixmap sprite_pixmap = 0;
            GC sprite_gc = nullptr;
            Display* mask_display = nullptr;
            int maskW = 0, maskH = 0;
#elif defined(_WIN32) && !defined(HORIZON_NO_X11)
            HBITMAP winColorBmp = nullptr;
            HBITMAP winMaskBmp = nullptr;
            int winBmpW = 0, winBmpH = 0;
#endif
            bool sprite_dirty = true;
            FrameBufferCanvas* attachedCanvas = nullptr;

            void _attachCanvas(void* c) override {
                attachedCanvas = static_cast<FrameBufferCanvas*>(c);
            }

            Sprite() : BaseUnit("Sprite"), position(0.0f, 0.0f), scale(1.0f, 1.0f), rotation(0.0f) {}
            ~Sprite() {
                if (attachedCanvas) {
                    auto* c = attachedCanvas;
                    attachedCanvas = nullptr;
                    c->remove(this);
                }
#if defined(_WIN32) && !defined(HORIZON_NO_X11)
                if (winColorBmp) { DeleteObject(winColorBmp); winColorBmp = nullptr; }
                if (winMaskBmp)  { DeleteObject(winMaskBmp);  winMaskBmp = nullptr; }
#endif
            }

            void setVisible(bool v) {
                std::lock_guard<std::mutex> lock(mtx);
                visible = v;
            }
            void set_position(float x, float y) {
                std::lock_guard<std::mutex> lock(mtx);
                position.x = x;
                position.y = y;
            }
            void setPosition(float x, float y) { set_position(x, y); }
            void set_scale(float sx, float sy) {
                std::lock_guard<std::mutex> lock(mtx);
                if (scale.x != sx || scale.y != sy) {
                    scale.x = sx;
                    scale.y = sy;
                    sprite_dirty = true;
                }
            }
            void setScale(float sx, float sy) { set_scale(sx, sy); }
            void set_rotation(float r) {
                std::lock_guard<std::mutex> lock(mtx);
                if (rotation != r) {
                    rotation = r;
                    sprite_dirty = true;
                }
            }
            void setRotation(float r) { set_rotation(r); }
            void set_image(const Image::Image& img) {
                std::lock_guard<std::mutex> lock(mtx);
                if (lastImg.data != img.data || lastImg.width != img.width || lastImg.height != img.height || lastImg.channels != img.channels) {
                    lastImg = img;
                    sprite_dirty = true;
                }
            }
            void setImage(const Image::Image& img) { set_image(img); }

            System::Math::Linalg::Vector2 getPosition() const override { return position; }
            void draw(Display* d, ::Window win, GC gc) override {}
            
            void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int width, int height) override {
#ifdef HORIZON_HAS_X11
                std::lock_guard<std::mutex> lock(mtx);
                if (!visible) return;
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

                bool needRebuild = sprite_dirty || !sprite_pixmap || !mask_pixmap || mask_display != d || maskW != dstW || maskH != dstH;
                if (needRebuild) {
                    local_buffer.assign(dstW * dstH, 0);
                    opaque_points.clear();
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
                    if (!mask_pixmap || !sprite_pixmap || mask_display != d || maskW != dstW || maskH != dstH) {
                        if (mask_display) {
                            if (temp_mask_gc) XFreeGC(mask_display, temp_mask_gc);
                            if (mask_pixmap) XFreePixmap(mask_display, mask_pixmap);
                            if (sprite_gc) XFreeGC(mask_display, sprite_gc);
                            if (sprite_pixmap) XFreePixmap(mask_display, sprite_pixmap);
                        }
                        mask_pixmap = XCreatePixmap(d, win, dstW, dstH, 1);
                        temp_mask_gc = XCreateGC(d, mask_pixmap, 0, NULL);
                        sprite_pixmap = XCreatePixmap(d, win, dstW, dstH, depth);
                        sprite_gc = XCreateGC(d, sprite_pixmap, 0, NULL);
                        mask_display = d;
                        maskW = dstW;
                        maskH = dstH;
                    }

                    XImage* ximg = XCreateImage(d, DefaultVisual(d, DefaultScreen(d)), depth, ZPixmap, 0,
                                                (char*)local_buffer.data(), dstW, dstH, 32, 0);
                    XPutImage(d, sprite_pixmap, sprite_gc, ximg, 0, 0, 0, 0, dstW, dstH);
                    ximg->data = nullptr;
                    XDestroyImage(ximg);

                    XSetForeground(d, temp_mask_gc, 0);
                    XFillRectangle(d, mask_pixmap, temp_mask_gc, 0, 0, dstW, dstH);

                    if (!opaque_points.empty()) {
                        XSetForeground(d, temp_mask_gc, 1);
                        XDrawPoints(d, mask_pixmap, temp_mask_gc, opaque_points.data(), opaque_points.size(), CoordModeOrigin);
                    }
                    sprite_dirty = false;
                }

                int ipx = px - dstW / 2;
                int ipy = py - dstH / 2;
                XSetClipMask(d, gc, mask_pixmap);
                XSetClipOrigin(d, gc, ipx, ipy);
                XCopyArea(d, sprite_pixmap, win, gc, 0, 0, dstW, dstH, ipx, ipy);
                XSetClipMask(d, gc, None);
#elif defined(_WIN32) && !defined(HORIZON_NO_X11)
                (void)d; (void)win; (void)width; (void)height;
                HDC hdc = reinterpret_cast<HDC>(gc);
                if (!hdc) return;
                std::lock_guard<std::mutex> lock(mtx);
                if (!visible) return;
                int px = x + static_cast<int>(position.x);
                int py = y + static_cast<int>(position.y);

                if (!lastImg.data || lastImg.width <= 0 || lastImg.height <= 0) {
                    int r = std::max(4, static_cast<int>(16.0f * std::abs(scale.x)));
                    HBRUSH br = CreateSolidBrush(RGB(173, 255, 47));
                    HPEN pn = CreatePen(PS_SOLID, 2, RGB(255, 255, 255));
                    HGDIOBJ oldBr = SelectObject(hdc, br);
                    HGDIOBJ oldPn = SelectObject(hdc, pn);
                    Ellipse(hdc, px - r, py - r, px + r, py + r);
                    SelectObject(hdc, oldBr);
                    SelectObject(hdc, oldPn);
                    DeleteObject(br);
                    DeleteObject(pn);
                    return;
                }

                int srcW = lastImg.width;
                int srcH = lastImg.height;
                int srcC = lastImg.channels;
                int dstW = static_cast<int>(srcW * std::abs(scale.x));
                int dstH = static_cast<int>(srcH * std::abs(scale.y));
                if (dstW <= 0 || dstH <= 0) return;

                if (sprite_dirty || !winColorBmp || !winMaskBmp || winBmpW != dstW || winBmpH != dstH) {
                    std::vector<uint32_t> colorBuf(dstW * dstH, 0x00000000u);
                    std::vector<uint32_t> maskBuf(dstW * dstH, 0x00FFFFFFu);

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
                            int isx = static_cast<int>(std::floor(sx));
                            int isy = static_cast<int>(std::floor(sy));
                            if (isx >= 0 && isx < srcW && isy >= 0 && isy < srcH) {
                                int srcIdx = (isy * srcW + isx) * srcC;
                                uint8_t r_col = lastImg.data[srcIdx];
                                uint8_t g_col = lastImg.data[srcIdx + 1];
                                uint8_t b_col = lastImg.data[srcIdx + 2];
                                uint8_t a_col = (srcC >= 4) ? lastImg.data[srcIdx + 3] : 255;
                                if (a_col > 127) {
                                    colorBuf[dy * dstW + dx] = (static_cast<uint32_t>(r_col) << 16) | (static_cast<uint32_t>(g_col) << 8) | static_cast<uint32_t>(b_col);
                                    maskBuf[dy * dstW + dx] = 0x00000000u;
                                }
                            }
                        }
                    }

                    if (winColorBmp) { DeleteObject(winColorBmp); winColorBmp = nullptr; }
                    if (winMaskBmp)  { DeleteObject(winMaskBmp);  winMaskBmp = nullptr; }

                    BITMAPINFO bmi{};
                    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
                    bmi.bmiHeader.biWidth = dstW;
                    bmi.bmiHeader.biHeight = -dstH;
                    bmi.bmiHeader.biPlanes = 1;
                    bmi.bmiHeader.biBitCount = 32;
                    bmi.bmiHeader.biCompression = BI_RGB;

                    void* pColorBits = nullptr;
                    void* pMaskBits = nullptr;
                    winColorBmp = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &pColorBits, nullptr, 0);
                    winMaskBmp  = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &pMaskBits, nullptr, 0);
                    if (winColorBmp && pColorBits) {
                        std::memcpy(pColorBits, colorBuf.data(), colorBuf.size() * sizeof(uint32_t));
                    }
                    if (winMaskBmp && pMaskBits) {
                        std::memcpy(pMaskBits, maskBuf.data(), maskBuf.size() * sizeof(uint32_t));
                    }
                    winBmpW = dstW;
                    winBmpH = dstH;
                    sprite_dirty = false;
                }

                if (winColorBmp && winMaskBmp) {
                    int ipx = px - dstW / 2;
                    int ipy = py - dstH / 2;
                    HDC memDC = CreateCompatibleDC(hdc);
                    HGDIOBJ oldBmp = SelectObject(memDC, winMaskBmp);
                    BitBlt(hdc, ipx, ipy, dstW, dstH, memDC, 0, 0, SRCAND);
                    SelectObject(memDC, winColorBmp);
                    BitBlt(hdc, ipx, ipy, dstW, dstH, memDC, 0, 0, SRCPAINT);
                    SelectObject(memDC, oldBmp);
                    DeleteDC(memDC);
                }
#else
                (void)d; (void)win; (void)gc; (void)x; (void)y; (void)width; (void)height;
#endif
            }
            void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class Label : public System::Distributed::BaseUnit {
        public:
            std::string text;
            int posX = 16;
            int posY = 24;
            unsigned long fgColor = 0xF0F4FF;
            unsigned long bgColor = 0x161D2F;
            bool drawBg = true;
            std::mutex mtx;

            Label(std::string initialText = "") : BaseUnit("Label"), text(std::move(initialText)) {}

            Label* setText(const std::string& t) {
                std::lock_guard<std::mutex> lock(mtx);
                text = t;
                return this;
            }
            Label* setPosition(int x, int y) {
                std::lock_guard<std::mutex> lock(mtx);
                posX = x;
                posY = y;
                return this;
            }
            Label* setColor(int r, int g, int b) {
                std::lock_guard<std::mutex> lock(mtx);
                fgColor = ((unsigned long)(r & 0xFF) << 16) | ((unsigned long)(g & 0xFF) << 8) | (unsigned long)(b & 0xFF);
                return this;
            }
            Label* setBackground(int r, int g, int b) {
                std::lock_guard<std::mutex> lock(mtx);
                bgColor = ((unsigned long)(r & 0xFF) << 16) | ((unsigned long)(g & 0xFF) << 8) | (unsigned long)(b & 0xFF);
                drawBg = true;
                return this;
            }

            void drawLayout(Display* d, ::Window w, GC gc, int x, int y, int width, int height) override {
#ifdef HORIZON_HAS_X11
                (void)width; (void)height;
                std::lock_guard<std::mutex> lock(mtx);
                if (text.empty()) return;
                int rx = x + posX;
                int ry = y + posY;
                if (drawBg) {
                    int padX = 8;
                    int boxW = static_cast<int>(text.size()) * 6 + padX * 2;
                    int boxH = 22;
                    XSetForeground(d, gc, bgColor);
                    XFillRectangle(d, w, gc, rx - padX, ry - 15, boxW, boxH);
                    XSetForeground(d, gc, 0x3A4A6B);
                    XDrawRectangle(d, w, gc, rx - padX, ry - 15, boxW, boxH);
                }
                XSetForeground(d, gc, fgColor);
                XDrawString(d, w, gc, rx, ry, text.c_str(), static_cast<int>(text.size()));
#elif defined(_WIN32) && !defined(HORIZON_NO_X11)
                (void)d; (void)w; (void)width; (void)height;
                HDC hdc = reinterpret_cast<HDC>(gc);
                if (!hdc) return;
                std::lock_guard<std::mutex> lock(mtx);
                if (text.empty()) return;
                int rx = x + posX;
                int ry = y + posY - 14;
                if (drawBg) {
                    int padX = 8;
                    int boxW = static_cast<int>(text.size()) * 7 + padX * 2;
                    int boxH = 22;
                    COLORREF bgCol = RGB((bgColor >> 16) & 0xFF, (bgColor >> 8) & 0xFF, bgColor & 0xFF);
                    HBRUSH bgBrush = CreateSolidBrush(bgCol);
                    RECT rc = { rx - padX, ry - 2, rx - padX + boxW, ry - 2 + boxH };
                    FillRect(hdc, &rc, bgBrush);
                    DeleteObject(bgBrush);
                }
                SetBkMode(hdc, TRANSPARENT);
                SetTextColor(hdc, RGB((fgColor >> 16) & 0xFF, (fgColor >> 8) & 0xFF, fgColor & 0xFF));
                TextOutA(hdc, rx, ry, text.c_str(), static_cast<int>(text.size()));
#else
                (void)d; (void)w; (void)gc; (void)x; (void)y; (void)width; (void)height;
#endif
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
            bool customBounds = false;
            int bx = 0, by = 0, bw = 0, bh = 0;
            std::mutex mtx;

            System::Dataflow::Outlet<float> output;

            Slider(float min = 0.0f, float max = 100.0f) 
                : BaseUnit("Slider"), minVal(min), maxVal(max), value(min) {
                output = value;
            }

            Slider* setBounds(int x, int y, int width, int height) {
                std::lock_guard<std::mutex> lock(mtx);
                bx = x; by = y; bw = width; bh = height;
                customBounds = true;
                return this;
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
                if (customBounds) {
                    x += bx;
                    y += by;
                    width = bw;
                    height = bh;
                }
                lastX = x; lastY = y; lastW = width; lastH = height;

#ifdef HORIZON_HAS_X11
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
#else
                (void)d; (void)w; (void)gc;
#endif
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
        else if constexpr (std::is_same_v<T, char>) return s.empty() ? '\0' : s[0];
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

    template<typename T> std::string horizon_to_string(const T& val) {
        if constexpr (std::is_pointer_v<T>) {
            if (!val) return "null";
            if constexpr (requires { val->toString(); }) {
                return val->toString();
            }
        } else if constexpr (requires { val.toString(); }) {
            return val.toString();
        }
        return "obj";
    }
    inline std::string horizon_to_string(char v) { return std::string(1, v); }
    inline std::string horizon_to_string(signed char v) { return std::to_string(static_cast<int>(v)); }
    inline std::string horizon_to_string(unsigned char v) { return std::to_string(static_cast<unsigned int>(v)); }
    inline std::string horizon_to_string(short v) { return std::to_string(static_cast<int>(v)); }
    inline std::string horizon_to_string(unsigned short v) { return std::to_string(static_cast<unsigned int>(v)); }
    inline std::string horizon_to_string(bool v) { return v ? "true" : "false"; }
    template<typename T> inline std::string horizon_to_string(const HorizonList<T>& val) { return val.toString(); }
    template<typename K, typename V> inline std::string horizon_to_string(const HorizonMap<K, V>& val) { return val.toString(); }
    template<typename T> inline std::string horizon_to_string(const HorizonBuffer<T>& val) { return val.toString(); }
    template<typename T> inline std::string horizon_to_string(const HorizonShared<T>& val) { return val.toString(); }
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
    inline std::string horizon_to_string(const System::State& v) { return v.toString(); }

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

    namespace System {
        namespace Env {
            inline std::string get(const std::string& name, const std::string& defaultVal = "") {
                const char* v = std::getenv(name.c_str());
                return v ? std::string(v) : defaultVal;
            }
            inline bool has(const std::string& name) {
                return std::getenv(name.c_str()) != nullptr;
            }
        }
    }
}
