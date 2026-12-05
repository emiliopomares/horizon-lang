#pragma once

#include "horizon_runtime.hpp"

#ifdef __linux__
#include <dlfcn.h>
#endif

#include <cstdint>
#include <cmath>
#include <algorithm>
#include <mutex>
#include <atomic>
#include <vector>
#include <string>

namespace Horizon {
    namespace Sound {

        struct _pa_sample_spec {
            int format;        // PA_SAMPLE_FLOAT32LE = 5
            uint32_t rate;
            uint8_t channels;
        };

        struct _pa_buffer_attr {
            uint32_t maxlength;
            uint32_t tlength;
            uint32_t prebuf;
            uint32_t minreq;
            uint32_t fragsize;
        };

        namespace detail {
            struct PulseApi {
                using FnNew = void* (*)(
                    const char* server,
                    const char* name,
                    int dir,
                    const char* dev,
                    const char* stream_name,
                    const _pa_sample_spec* ss,
                    const void* map,
                    const _pa_buffer_attr* attr,
                    int* error
                );
                using FnWrite = int (*)(void* s, const void* data, size_t bytes, int* error);
                using FnDrain = int (*)(void* s, int* error);
                using FnFree = void (*)(void* s);

                void* handle = nullptr;
                FnNew pa_simple_new = nullptr;
                FnWrite pa_simple_write = nullptr;
                FnDrain pa_simple_drain = nullptr;
                FnFree pa_simple_free = nullptr;
                bool valid = false;

                PulseApi() {
#ifdef __linux__
                    handle = ::dlopen("libpulse-simple.so.0", RTLD_LAZY);
                    if (!handle) {
                        return;
                    }
                    pa_simple_new = reinterpret_cast<FnNew>(::dlsym(handle, "pa_simple_new"));
                    pa_simple_write = reinterpret_cast<FnWrite>(::dlsym(handle, "pa_simple_write"));
                    pa_simple_drain = reinterpret_cast<FnDrain>(::dlsym(handle, "pa_simple_drain"));
                    pa_simple_free = reinterpret_cast<FnFree>(::dlsym(handle, "pa_simple_free"));
                    valid = (pa_simple_new != nullptr &&
                             pa_simple_write != nullptr &&
                             pa_simple_drain != nullptr &&
                             pa_simple_free != nullptr);
                    if (!valid) {
                        ::dlclose(handle);
                        handle = nullptr;
                    }
#endif
                }

                static const PulseApi& get() {
                    static PulseApi api;
                    return api;
                }
            };
        } // namespace detail

        class VirtualAudioOut : public Horizon::System::Distributed::BaseUnit {
        public:
            Horizon::System::Dataflow::Outlet<Horizon::HorizonList<float>> output;

            VirtualAudioOut()
                : Horizon::System::Distributed::BaseUnit("VirtualAudioOut") {}

            void pushSamples(const Horizon::HorizonList<float>& samples) {
                output = samples;
            }

            void wait() {}

            void kill() {
                Horizon::System::Distributed::BaseUnit::kill();
            }

            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class AudioOut : public Horizon::System::Distributed::BaseUnit {
        public:
            Horizon::System::Dataflow::Inlet<Horizon::HorizonList<float>> input;

            AudioOut(int32_t sampleRate = 44100, int32_t channels = 1, int32_t bufferFrames = 512)
                : Horizon::System::Distributed::BaseUnit("AudioOut"),
                  rate(std::max<int32_t>(8000, sampleRate)),
                  ch(std::clamp<int32_t>(channels, 1, 2)),
                  bufFrames(std::max<int32_t>(64, bufferFrames)) {
                input.onUpdate([this](const Horizon::HorizonList<float>& blk) {
                    this->write(blk);
                });

                if (auto* vao = this->_resolveInherited<VirtualAudioOut>(false, "VirtualAudioOut", "AudioOut")) {
                    virtualSink = vao;
                    opened.store(true, std::memory_order_release);
                    return;
                }

                const auto& api = detail::PulseApi::get();
                if (!api.valid) {
                    opened.store(false, std::memory_order_release);
                    return;
                }

                _pa_sample_spec ss{};
                ss.format = 5; // PA_SAMPLE_FLOAT32LE
                ss.rate = static_cast<uint32_t>(rate);
                ss.channels = static_cast<uint8_t>(ch);

                _pa_buffer_attr attr{};
                attr.maxlength = static_cast<uint32_t>(-1);
                attr.tlength = static_cast<uint32_t>(
                    static_cast<size_t>(bufFrames) * static_cast<size_t>(ch) * sizeof(float) * 2
                );
                attr.prebuf = static_cast<uint32_t>(-1);
                attr.minreq = static_cast<uint32_t>(-1);
                attr.fragsize = static_cast<uint32_t>(-1);

                int err = 0;
                paHandle = api.pa_simple_new(
                    nullptr,
                    "Horizon",
                    1, // PA_STREAM_PLAYBACK
                    nullptr,
                    "AudioOut",
                    &ss,
                    nullptr,
                    &attr,
                    &err
                );
                opened.store(paHandle != nullptr, std::memory_order_release);
            }

            ~AudioOut() override {
                close();
            }

            bool isOpen() const {
                return opened.load(std::memory_order_acquire);
            }

            int32_t getSampleRate() const {
                return rate;
            }

            int32_t getChannels() const {
                return ch;
            }

            bool write(const Horizon::HorizonList<float>& samples) {
                if (!opened.load(std::memory_order_acquire) ||
                    Horizon::System::g_sigint_received.load(std::memory_order_acquire) ||
                    samples.empty()) {
                    return false;
                }

                std::unique_lock<std::mutex> lock(ioMtx);
                if (!opened.load(std::memory_order_acquire)) {
                    return false;
                }
                if (virtualSink != nullptr) {
                    VirtualAudioOut* sink = virtualSink;
                    lock.unlock();
                    sink->pushSamples(samples);
                    return true;
                }
                if (!paHandle) {
                    return false;
                }

                const auto& api = detail::PulseApi::get();
                if (!api.pa_simple_write) {
                    return false;
                }

                safeBuf.resize(samples.size());
                for (size_t i = 0; i < samples.size(); ++i) {
                    float s = samples[i];
                    if (!std::isfinite(s)) {
                        s = 0.0f;
                    } else {
                        s = std::clamp(s, -0.95f, 0.95f);
                    }
                    safeBuf[i] = s;
                }

                int err = 0;
                int res = api.pa_simple_write(
                    paHandle,
                    safeBuf.data(),
                    safeBuf.size() * sizeof(float),
                    &err
                );
                return res >= 0;
            }

            void close() {
                opened.exchange(false, std::memory_order_acq_rel);
                std::lock_guard<std::mutex> lock(ioMtx);
                virtualSink = nullptr;
                if (paHandle) {
                    const auto& api = detail::PulseApi::get();
                    if (api.pa_simple_free) {
                        api.pa_simple_free(paHandle);
                    }
                    paHandle = nullptr;
                }
            }

            void wait() {}

            void kill() {
                close();
                Horizon::System::Distributed::BaseUnit::kill();
            }

            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            VirtualAudioOut* virtualSink = nullptr;
            int32_t rate = 44100;
            int32_t ch = 1;
            int32_t bufFrames = 512;
            void* paHandle = nullptr;
            std::atomic<bool> opened{false};
            std::mutex ioMtx;
            std::vector<float> safeBuf;
        };

    } // namespace Sound
} // namespace Horizon
