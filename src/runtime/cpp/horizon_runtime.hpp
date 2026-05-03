#pragma once

#include <iostream>
#include <string>
#include <thread>
#include <chrono>
#include <random>
#include <atomic>
#include <mutex>
#include <condition_variable>
#include <termios.h>
#include <unistd.h>

namespace Horizon {
    namespace System {
        namespace IO {
            namespace Console {
                namespace Colors {
                    static constexpr const char* Cyan = "\033[36m";
                    static constexpr const char* Red = "\033[31m";
                    static constexpr const char* Purple = "\033[35m";
                    static constexpr const char* Orange = "\033[33m"; // ANSI yellow/orange
                    static constexpr const char* Grey = "\033[90m";
                    static constexpr const char* Reset = "\033[0m";
                }

                namespace Level {
                    static constexpr const char* Info = "[INFO] ";
                    static constexpr const char* Warn = "[WARN] ";
                    static constexpr const char* Error = "[ERROR] ";
                    static constexpr const char* Debug = "[DEBUG] ";
                }

                // Log with optional color
                inline void Log(const std::string& text, const std::string& color = "") {
                    std::cout << color << text << Colors::Reset << std::endl;
                }

                // Log with named-argument style: color + level
                // The emitter flattens named args so we accept positional overloads
                inline void Log(const std::string& text, const std::string& color, const std::string& level) {
                    std::cout << color << level << text << Colors::Reset << std::endl;
                }
            }

            inline char ReadKey() {
                struct termios oldt, newt;
                tcgetattr(STDIN_FILENO, &oldt);
                newt = oldt;
                newt.c_lflag &= ~(ICANON | ECHO);
                tcsetattr(STDIN_FILENO, TCSANOW, &newt);
                char c = getchar();
                tcsetattr(STDIN_FILENO, TCSANOW, &oldt);
                return c;
            }
        }

        class InterruptContext {
        public:
            std::atomic<bool> is_interrupted{false};
            std::mutex mtx;
            std::condition_variable cv;

            void interrupt_all() {
                is_interrupted = true;
                cv.notify_all();
            }

            void reset() {
                is_interrupted = false;
            }
        };

        namespace Async {
            inline bool delay(float seconds, InterruptContext* ctx = nullptr) {
                if (ctx) {
                    std::unique_lock<std::mutex> lock(ctx->mtx);
                    return ctx->cv.wait_for(lock, std::chrono::milliseconds(static_cast<int>(seconds * 1000)), [ctx]() {
                        return ctx->is_interrupted.load();
                    }); // Returns true if interrupted early
                } else {
                    std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<int>(seconds * 1000)));
                    return false;
                }
            }
        }

        namespace Random {
            inline int32_t Uniform(int32_t from, int32_t to) {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                std::uniform_int_distribution<int32_t> dist(from, to);
                return dist(gen);
            }

            inline float Uniform(float from, float to) {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                std::uniform_real_distribution<float> dist(from, to);
                return dist(gen);
            }
        }
    }
}
