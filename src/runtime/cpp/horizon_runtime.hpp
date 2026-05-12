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
#include <poll.h>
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
        static HorizonList<T> alloc(size_t size) {
            return HorizonList<T>(size);
        }

        void append(const T& val) { this->push_back(val); }
        void remove(const T& val) { auto it = std::find(this->begin(), this->end(), val); if (it != this->end()) this->erase(it); }
        void removeAt(size_t index) { if (index < this->size()) this->erase(this->begin() + index); }
        bool contains(const T& val) const { return std::find(this->begin(), this->end(), val) != this->end(); }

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
                    std::this_thread::sleep_for(std::chrono::duration<float>(seconds));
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
                if (unit->_is_killed || !requested_state.empty()) {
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
        }

        // ─── Async Composition Helpers ───────────────────────────────────────────
        // Helper: convert any awaitable to a std::future<R>.
        // For std::future<R>, moves it as-is.
        // For DelayFuture and other types with .get(), wraps them in std::async.

        template<typename F>
        auto _to_future(F&& f) {
            if constexpr (std::is_same_v<std::decay_t<F>, Async::DelayFuture>) {
                // Wrap DelayFuture in an async thread
                Async::DelayFuture df = f;
                return std::async(std::launch::async, [df]() mutable { df.get(); });
            } else {
                return std::move(f);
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

        // await_race: start ALL futures concurrently, return the result of whichever finishes first.
        // All futures must yield the same type T.
        template<typename U, typename S, typename F, typename... Rest>
        auto await_race(U* unit, const S& requested_state, F&& first, Rest&&... rest) {
            auto futs = std::make_tuple(_to_future(std::forward<F>(first)), _to_future(std::forward<Rest>(rest))...);
            constexpr auto N = 1 + sizeof...(Rest);
            while (true) {
                if (unit->_is_killed || !requested_state.empty()) throw StateChangeException();
                int idx = _detail::any_ready(futs, std::make_index_sequence<N>{});
                if (idx >= 0) {
                    std::optional<decltype(std::get<0>(futs).get())> result;
                    std::size_t i = 0;
                    auto try_get = [&](auto& f) {
                        if ((int)i == idx) result = f.get();
                        ++i;
                    };
                    std::apply([&](auto&... fs) { (try_get(fs), ...); }, futs);
                    return *result;
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(10));
            }
        }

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
                std::mutex _threads_mtx;

                BaseUnit(std::string name) : unitName(name) { uuid = UUID::generate(); }
                virtual ~BaseUnit() { kill(); }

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
                virtual BaseUnit* _start_behavior() { return this; }
                virtual void draw(Display* d, ::Window w, GC gc) {}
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
    namespace Image {
        struct Image {
            int width = 0, height = 0;
            uint8_t* data = nullptr;
            std::shared_ptr<void> _owner;
            
            Image() {}
            Image(int w, int h, uint8_t* d, std::shared_ptr<void> o = nullptr) : width(w), height(h), data(d), _owner(o) {}
        };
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
                inline void Log(const std::string& text, Level::Type level = Level::Info, const std::string& color = "") {
                    std::cout << color << text << Colors::Reset << std::endl;
                }
                inline void Log(const std::string& text, const std::string& color) {
                    Log(text, Level::Info, color);
                }
            }
            inline std::future<char> ReadKey() {
                auto prom = std::make_shared<std::promise<char>>();
                std::thread([prom]() {
                    struct termios oldt, newt;
                    char ch;
                    tcgetattr(STDIN_FILENO, &oldt);
                    newt = oldt;
                    newt.c_lflag &= ~(ICANON | ECHO);
                    tcsetattr(STDIN_FILENO, TCSANOW, &newt);
                    ch = getchar();
                    tcsetattr(STDIN_FILENO, TCSANOW, &oldt);
                    prom->set_value(ch);
                }).detach();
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

        namespace ML {
            class ITensorBridge {
            public:
                virtual ~ITensorBridge() = default;
                virtual std::vector<float> pack() = 0;
                virtual void unpack(const std::vector<float>& data) = 0;
            };

            class ImageTensorBridge : public ITensorBridge {
            private:
                Image::Image lastImage;
                std::function<void(const Image::Image&)> onUpdate;
                bool rgb = false; float scale = 1.0f; float offset = 0.0f;
            public:
                Dataflow::Inlet<Image::Image> input;
                Dataflow::Outlet<Image::Image> output;

                ImageTensorBridge(bool rgbOrder = true, float s = 1.0f, float o = 0.0f) 
                    : rgb(rgbOrder), scale(s), offset(o) {
                    input.onUpdate([this](const Image::Image& img) {
                        lastImage = img;
                        if (onUpdate) onUpdate(img);
                    });
                }
                
                void setNormalization(float s, float o) { scale = s; offset = o; }

                void setOnUpdate(std::function<void(const Image::Image&)> cb) { onUpdate = cb; }

                std::vector<float> pack() override {
                    if (!lastImage.data) return {};
                    // std::vector<float> tensor(3 * lastImage.height * lastImage.width);
                    int h = lastImage.height, w = lastImage.width;
                    std::vector<float> tensor(3 * h * w);
                    for (int i = 0; i < h * w; ++i) {
                        for (int c = 0; c < 3; ++c) {
                            int srcIdx = i * 3 + (rgb ? c : (2 - c));
                            tensor[c * h * w + i] = (float)lastImage.data[srcIdx] * scale + offset;
                        }
                    }
                    return tensor;
                }

                void unpack(const std::vector<float>& data) override {
                    if (lastImage.width > 0 && lastImage.height > 0) {
                        Image::Image dst;
                        dst.width = lastImage.width; dst.height = lastImage.height;
                        auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[dst.width * dst.height * 3]);
                        dst.data = buf.get();
                        dst._owner = buf;
                        int h = dst.height, w = dst.width;
                        for (int i = 0; i < h * w; ++i) {
                            for (int c = 0; c < 3; ++c) {
                                int dstIdx = i * 3 + (rgb ? c : (2 - c));
                                float val = (data[c * h * w + i] - offset) * scale;
                                dst.data[dstIdx] = (uint8_t)std::clamp((float)val, 0.0f, 255.0f);
                            }
                        }
                        output = dst;
                    }
                }
            };

            struct VisionDetection {
                std::string label; float confidence; float x, y, width, height;
                HorizonList<float> landmarks;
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

            class FAISS : public Distributed::BaseUnit {
            public:
                FAISS() : BaseUnit("FAISS") {}
                
                void search(HorizonList<float> vector, std::function<void(std::string)> callback) {
                    std::thread([=]() {
                        std::string json = "{\"vector\": [";
                        for (size_t i = 0; i < vector.size(); ++i) {
                            json += std::to_string(vector[i]) + (i == vector.size() - 1 ? "" : ",");
                        }
                        json += "], \"k\": 1}";
                        
                        std::string cmd = "curl -s -X POST http://localhost:5005/search -H \"Content-Type: application/json\" -d '" + json + "'";
                        FILE* pipe = popen(cmd.c_str(), "r");
                        if (!pipe) return;
                        char buffer[128];
                        std::string result = "";
                        while (!feof(pipe)) {
                            if (fgets(buffer, 128, pipe) != NULL) result += buffer;
                        }
                        pclose(pipe);
                        if (callback) callback(result);
                    }).detach();
                }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };

            class Model : public Distributed::BaseUnit {
            private:
                std::string modelPath;
                std::unique_ptr<Ort::Session> session;
                Ort::Env env;
                std::vector<std::string> _inputNameStrings;
                std::vector<std::string> _outputNameStrings;
                std::vector<const char*> inputNames;
                std::vector<const char*> outputNames;
                
                float forcedScale = 1.0f;
                float forcedOffset = 0.0f;
                bool hasForcedNorm = false;
                
                std::map<std::string, std::shared_ptr<ITensorBridge>> inputBridges;
                std::map<std::string, std::shared_ptr<ITensorBridge>> outputBridges;
                std::vector<std::shared_ptr<void>> _mapped_resources;
                
                std::vector<const char*> stableInputNames;
                std::vector<const char*> stableOutputNames;
                std::mutex modelMtx;

            public:
                Model(std::string path = "") : BaseUnit("Model"), env(ORT_LOGGING_LEVEL_WARNING, "HorizonVision"), modelPath(path) {
                    if (!path.empty()) {
                        try {
                            std::string actualPath = path;
                            float customScale = -1.0f;
                            float customOffset = 0.0f;
                            
                            size_t hashPos = path.find('#');
                            if (hashPos != std::string::npos) {
                                actualPath = path.substr(0, hashPos);
                                std::string query = path.substr(hashPos + 1);
                                // Simple parser for scale=X,offset=Y
                                size_t scalePos = query.find("scale=");
                                if (scalePos != std::string::npos) {
                                    customScale = std::stof(query.substr(scalePos + 6));
                                }
                                size_t offsetPos = query.find("offset=");
                                if (offsetPos != std::string::npos) {
                                    customOffset = std::stof(query.substr(offsetPos + 7));
                                }
                            }
                            
                            Ort::SessionOptions sessionOptions;
                            sessionOptions.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
                            session = std::make_unique<Ort::Session>(env, actualPath.c_str(), sessionOptions);
                            
                            printf("ONNX Model Loaded: %s\n", actualPath.c_str());
                            if (customScale >= 0.0f) {
                                printf("  Custom Normalization: scale=%f, offset=%f\n", customScale, customOffset);
                                this->forcedScale = customScale;
                                this->forcedOffset = customOffset;
                                this->hasForcedNorm = true;
                            }
                            Ort::AllocatorWithDefaultOptions allocator;
                            printf("  Total Inputs: %zu\n", session->GetInputCount());
                            for (size_t i = 0; i < session->GetInputCount(); i++) {
                                auto name = session->GetInputNameAllocated(i, allocator);
                                auto typeInfo = session->GetInputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                printf("  Input [%zu]: %s, type=%d, shape=[", i, name.get(), (int)tensorInfo.GetElementType());
                                for (auto s : shape) printf("%ld,", (long)s);
                                printf("]\n");
                                inputNames.push_back(strdup(name.get()));
                            }
                            
                            for (size_t i = 0; i < session->GetOutputCount(); i++) {
                                auto name = session->GetOutputNameAllocated(i, allocator);
                                auto typeInfo = session->GetOutputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                printf("  Output [%zu]: %s, shape=[", i, name.get());
                                for (auto s : shape) printf("%ld,", (long)s);
                                printf("]\n");
                                outputNames.push_back(strdup(name.get()));
                            }
                            auto metadata = session->GetModelMetadata();
                            auto producer = metadata.GetProducerNameAllocated(allocator);
                            if (producer) printf("  Producer: %s\n", producer.get());
                        } catch (const std::exception& e) {
                            printf("Error loading ONNX model: %s\n", e.what());
                        }
                    }
                }

                void mapInput(std::string name, Dataflow::Outlet<Horizon::Image::Image>& outlet) {
                    float defaultScale = 1.0f / 255.0f;
                    float defaultOffset = 0.0f;
                    
                    if (hasForcedNorm) {
                        defaultScale = forcedScale;
                        defaultOffset = forcedOffset;
                    } else if (modelPath == "./onnx/yolo.onnx" || modelPath == "onnx/yolo.onnx" || modelPath.find("yolov2") != std::string::npos) {
                        defaultScale = 1.0f;
                    }
                    
                    auto bridge = std::make_shared<ImageTensorBridge>(true, defaultScale, defaultOffset); // RGB
                    bridge->setOnUpdate([this](const Horizon::Image::Image& img) { this->runInference(); });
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

                void setNormalization(std::string name, float scale, float offset) {
                    if (inputBridges.count(name)) {
                        auto imgBridge = std::dynamic_pointer_cast<ImageTensorBridge>(inputBridges[name]);
                        if (imgBridge) imgBridge->setNormalization(scale, offset);
                    }
                }

                void runInference() {
                    std::lock_guard<std::mutex> lock(modelMtx);
                    if (!session || inputBridges.empty()) return;
                    
                    if (stableInputNames.empty()) {
                        for (auto n : inputNames) stableInputNames.push_back(n);
                        for (auto n : outputNames) stableOutputNames.push_back(n);
                    }
                    try {
                        std::vector<Ort::Value> inputTensors;
                        std::vector<const char*> activeInputNames;
                        
                        for (size_t i = 0; i < stableInputNames.size(); i++) {
                            std::string name = stableInputNames[i];
                            if (inputBridges.count(name)) {
                                auto buf = inputBridges[name]->pack();
                                if (buf.empty()) return;
                                
                                auto typeInfo = session->GetInputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                std::vector<int64_t> dims;
                                for (auto s : shape) dims.push_back(s < 0 ? 1 : s);
                                if (dims.size() >= 4 && dims[2] == 0) { dims[2] = 416; dims[3] = 416; }
                                
                                Ort::AllocatorWithDefaultOptions allocator;
                                auto inputTensor = Ort::Value::CreateTensor<float>(allocator, dims.data(), dims.size());
                                memcpy(inputTensor.GetTensorMutableData<float>(), buf.data(), buf.size() * sizeof(float));
                                
                                inputTensors.push_back(std::move(inputTensor));
                                activeInputNames.push_back(stableInputNames[i]);
                            }
                        }

                        if (inputTensors.empty()) return;

                        auto outputTensors = session->Run(Ort::RunOptions{nullptr}, activeInputNames.data(), inputTensors.data(), inputTensors.size(), stableOutputNames.data(), stableOutputNames.size());
                        
                        for (size_t i = 0; i < outputTensors.size(); i++) {
                            std::string outName = outputNames[i];
                            float* floatData = outputTensors[i].GetTensorMutableData<float>();
                            size_t count = outputTensors[i].GetTensorTypeAndShapeInfo().GetElementCount();
                            
                            
                            std::vector<float> data(floatData, floatData + count);
                            if (outputBridges.count(outName)) {
                                outputBridges[outName]->unpack(data);
                            }
                        }
                    } catch (...) {}
                }

                ~Model() { for (auto n : inputNames) free((void*)n); for (auto n : outputNames) free((void*)n); }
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
                Dataflow::Outlet<Image::Image> stream;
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
                x11_window = XCreateSimpleWindow(display, RootWindow(display, s), 10, 10, 640, 480, 1, BlackPixel(display, s), WhitePixel(display, s));
                XStoreName(display, x11_window, title.c_str());
                XSelectInput(display, x11_window, ExposureMask | KeyPressMask);
                XMapWindow(display, x11_window);
                gc = DefaultGC(display, s);
                XFlush(display);

                ui_thread = std::thread([this]() {
                    while (ui_active) {
                        root_mtx.lock();
                        auto* r = root;
                        if (display && x11_window && r) {
                            int w = 640, h = 480;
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
                            r->draw(display, pixmap, gc);
                            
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
            void draw(Display* d, ::Window w, GC gc) override {
                std::lock_guard<std::mutex> lock(mtx);
                if (child) child->draw(d, w, gc);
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
    inline std::string horizon_to_string(char v) { return std::string(1, v); }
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
}
