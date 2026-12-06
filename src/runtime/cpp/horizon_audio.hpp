#pragma once

#include "horizon_runtime.hpp"

#if defined(__linux__) || defined(__APPLE__)
#include <dlfcn.h>
#endif

#include <cstdint>
#include <cstring>
#include <cmath>
#include <algorithm>
#include <mutex>
#include <condition_variable>
#include <atomic>
#include <vector>
#include <string>
#include <chrono>
#include <thread>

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

#ifdef __APPLE__
            // Minimal CoreAudio AudioQueue C ABI (loaded via dlopen — zero -framework link flags!)
            struct AudioStreamBasicDescription {
                double mSampleRate;
                uint32_t mFormatID;
                uint32_t mFormatFlags;
                uint32_t mBytesPerPacket;
                uint32_t mFramesPerPacket;
                uint32_t mBytesPerFrame;
                uint32_t mChannelsPerFrame;
                uint32_t mBitsPerChannel;
                uint32_t mReserved;
            };

            struct AudioQueueBuffer {
                const uint32_t mAudioDataBytesCapacity;
                void* const mAudioData;
                uint32_t mAudioDataByteSize;
                void* mUserData;
                const uint32_t mPacketDescriptionCapacity;
                void* const mPacketDescriptions;
                uint32_t mPacketDescriptionCount;
            };

            using AudioQueueRef = void*;
            using AudioQueueBufferRef = AudioQueueBuffer*;
            using AudioQueueOutputCallback = void (*)(void* inUserData, AudioQueueRef inAQ, AudioQueueBufferRef inBuffer);

            struct CoreAudioApi {
                using FnNewOutput = int32_t (*)(const AudioStreamBasicDescription*, AudioQueueOutputCallback, void*, void*, void*, uint32_t, AudioQueueRef*);
                using FnAllocBuf = int32_t (*)(AudioQueueRef, uint32_t, AudioQueueBufferRef*);
                using FnEnqueueBuf = int32_t (*)(AudioQueueRef, AudioQueueBufferRef, uint32_t, const void*);
                using FnStart = int32_t (*)(AudioQueueRef, const void*);
                using FnStop = int32_t (*)(AudioQueueRef, uint8_t);
                using FnDispose = int32_t (*)(AudioQueueRef, uint8_t);

                void* handle = nullptr;
                FnNewOutput newOutput = nullptr;
                FnAllocBuf allocBuf = nullptr;
                FnEnqueueBuf enqueueBuf = nullptr;
                FnStart start = nullptr;
                FnStop stop = nullptr;
                FnDispose dispose = nullptr;
                bool valid = false;

                CoreAudioApi() {
                    handle = ::dlopen("/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox", RTLD_LAZY);
                    if (!handle) return;
                    newOutput = reinterpret_cast<FnNewOutput>(::dlsym(handle, "AudioQueueNewOutput"));
                    allocBuf = reinterpret_cast<FnAllocBuf>(::dlsym(handle, "AudioQueueAllocateBuffer"));
                    enqueueBuf = reinterpret_cast<FnEnqueueBuf>(::dlsym(handle, "AudioQueueEnqueueBuffer"));
                    start = reinterpret_cast<FnStart>(::dlsym(handle, "AudioQueueStart"));
                    stop = reinterpret_cast<FnStop>(::dlsym(handle, "AudioQueueStop"));
                    dispose = reinterpret_cast<FnDispose>(::dlsym(handle, "AudioQueueDispose"));
                    valid = (newOutput && allocBuf && enqueueBuf && start && stop && dispose);
                }

                static const CoreAudioApi& get() {
                    static CoreAudioApi api;
                    return api;
                }
            };
#endif

#ifdef _WIN32
            // Minimal WinMM waveOut C ABI (loaded via LoadLibraryA("winmm.dll") — zero -lwinmm link flag!)
            struct HzWaveFormatEx {
                uint16_t wFormatTag;
                uint16_t nChannels;
                uint32_t nSamplesPerSec;
                uint32_t nAvgBytesPerSec;
                uint16_t nBlockAlign;
                uint16_t wBitsPerSample;
                uint16_t cbSize;
            };

            struct HzWaveHdr {
                char* lpData;
                uint32_t dwBufferLength;
                uint32_t dwBytesRecorded;
                uintptr_t dwUser;
                uint32_t dwFlags;
                uint32_t dwLoops;
                HzWaveHdr* lpNext;
                uintptr_t reserved;
            };

            struct WinMMApi {
                using FnOpen = uint32_t (__stdcall *)(void**, uint32_t, const HzWaveFormatEx*, uintptr_t, uintptr_t, uint32_t);
                using FnPrepare = uint32_t (__stdcall *)(void*, HzWaveHdr*, uint32_t);
                using FnUnprepare = uint32_t (__stdcall *)(void*, HzWaveHdr*, uint32_t);
                using FnWrite = uint32_t (__stdcall *)(void*, HzWaveHdr*, uint32_t);
                using FnReset = uint32_t (__stdcall *)(void*);
                using FnClose = uint32_t (__stdcall *)(void*);

                HMODULE handle = nullptr;
                FnOpen waveOutOpen = nullptr;
                FnPrepare waveOutPrepareHeader = nullptr;
                FnUnprepare waveOutUnprepareHeader = nullptr;
                FnWrite waveOutWrite = nullptr;
                FnReset waveOutReset = nullptr;
                FnClose waveOutClose = nullptr;
                bool valid = false;

                WinMMApi() {
                    handle = LoadLibraryA("winmm.dll");
                    if (!handle) return;
                    waveOutOpen = reinterpret_cast<FnOpen>(GetProcAddress(handle, "waveOutOpen"));
                    waveOutPrepareHeader = reinterpret_cast<FnPrepare>(GetProcAddress(handle, "waveOutPrepareHeader"));
                    waveOutUnprepareHeader = reinterpret_cast<FnUnprepare>(GetProcAddress(handle, "waveOutUnprepareHeader"));
                    waveOutWrite = reinterpret_cast<FnWrite>(GetProcAddress(handle, "waveOutWrite"));
                    waveOutReset = reinterpret_cast<FnReset>(GetProcAddress(handle, "waveOutReset"));
                    waveOutClose = reinterpret_cast<FnClose>(GetProcAddress(handle, "waveOutClose"));
                    valid = (waveOutOpen && waveOutPrepareHeader && waveOutUnprepareHeader &&
                             waveOutWrite && waveOutReset && waveOutClose);
                }

                static const WinMMApi& get() {
                    static WinMMApi api;
                    return api;
                }
            };
#endif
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

#ifdef __linux__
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

#elif defined(__APPLE__)
                const auto& api = detail::CoreAudioApi::get();
                if (!api.valid) {
                    opened.store(false, std::memory_order_release);
                    return;
                }
                detail::AudioStreamBasicDescription fmt{};
                fmt.mSampleRate = static_cast<double>(rate);
                fmt.mFormatID = 0x6C70636Du; // 'lpcm'
                fmt.mFormatFlags = 1u | 4u;  // kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked
                fmt.mBytesPerPacket = static_cast<uint32_t>(ch * sizeof(float));
                fmt.mFramesPerPacket = 1;
                fmt.mBytesPerFrame = static_cast<uint32_t>(ch * sizeof(float));
                fmt.mChannelsPerFrame = static_cast<uint32_t>(ch);
                fmt.mBitsPerChannel = 32;
                fmt.mReserved = 0;

                if (api.newOutput(&fmt, &AudioOut::macAudioCallback, this, nullptr, nullptr, 0, &macQueue) != 0 || !macQueue) {
                    macQueue = nullptr;
                    opened.store(false, std::memory_order_release);
                    return;
                }
                const uint32_t bufCap = static_cast<uint32_t>(std::max<int32_t>(bufFrames, 2048) * ch * static_cast<int32_t>(sizeof(float)));
                macFreeBufs.reserve(4);
                for (int i = 0; i < 4; ++i) {
                    detail::AudioQueueBufferRef b = nullptr;
                    if (api.allocBuf(macQueue, bufCap, &b) == 0 && b) {
                        macAllBufs.push_back(b);
                        macFreeBufs.push_back(b);
                    }
                }
                if (macFreeBufs.empty() || api.start(macQueue, nullptr) != 0) {
                    api.dispose(macQueue, 1);
                    macQueue = nullptr;
                    macFreeBufs.clear();
                    macAllBufs.clear();
                    opened.store(false, std::memory_order_release);
                    return;
                }
                opened.store(true, std::memory_order_release);

#elif defined(_WIN32)
                const auto& api = detail::WinMMApi::get();
                if (!api.valid) {
                    opened.store(false, std::memory_order_release);
                    return;
                }
                detail::HzWaveFormatEx wfx{};
                wfx.wFormatTag = 1; // WAVE_FORMAT_PCM
                wfx.nChannels = static_cast<uint16_t>(ch);
                wfx.nSamplesPerSec = static_cast<uint32_t>(rate);
                wfx.wBitsPerSample = 16;
                wfx.nBlockAlign = static_cast<uint16_t>(ch * 2);
                wfx.nAvgBytesPerSec = static_cast<uint32_t>(rate) * wfx.nBlockAlign;
                wfx.cbSize = 0;

                if (api.waveOutOpen(&winWaveOut, 0xFFFFFFFFu /* WAVE_MAPPER */, &wfx, 0, 0, 0) != 0 || !winWaveOut) {
                    winWaveOut = nullptr;
                    opened.store(false, std::memory_order_release);
                    return;
                }
                winSlots.resize(4);
                opened.store(true, std::memory_order_release);
#else
                opened.store(false, std::memory_order_release);
#endif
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

#ifdef __linux__
                if (!paHandle) return false;
                const auto& api = detail::PulseApi::get();
                if (!api.pa_simple_write) return false;
                int err = 0;
                int res = api.pa_simple_write(
                    paHandle,
                    safeBuf.data(),
                    safeBuf.size() * sizeof(float),
                    &err
                );
                return res >= 0;

#elif defined(__APPLE__)
                if (!macQueue) return false;
                const auto& api = detail::CoreAudioApi::get();
                detail::AudioQueueBufferRef buf = nullptr;
                {
                    std::unique_lock<std::mutex> ml(macBufMtx);
                    macBufCv.wait_for(ml, std::chrono::milliseconds(120), [&]() {
                        return !macFreeBufs.empty() || !opened.load(std::memory_order_acquire);
                    });
                    if (macFreeBufs.empty() || !opened.load(std::memory_order_acquire)) return false;
                    buf = macFreeBufs.back();
                    macFreeBufs.pop_back();
                }
                uint32_t copyBytes = static_cast<uint32_t>(std::min<size_t>(
                    safeBuf.size() * sizeof(float),
                    static_cast<size_t>(buf->mAudioDataBytesCapacity)
                ));
                std::memcpy(buf->mAudioData, safeBuf.data(), copyBytes);
                buf->mAudioDataByteSize = copyBytes;
                return api.enqueueBuf(macQueue, buf, 0, nullptr) == 0;

#elif defined(_WIN32)
                if (!winWaveOut || winSlots.empty()) return false;
                const auto& api = detail::WinMMApi::get();
                WinSlot& slot = winSlots[winSlotIdx];
                winSlotIdx = (winSlotIdx + 1) % winSlots.size();

                // Wait for previous playback in this ring slot to finish (WHDR_DONE = 0x01)
                if (slot.inUse) {
                    int spins = 0;
                    while ((slot.hdr.dwFlags & 0x00000001u) == 0 && opened.load(std::memory_order_acquire) && spins < 200) {
                        std::this_thread::sleep_for(std::chrono::milliseconds(1));
                        spins++;
                    }
                    api.waveOutUnprepareHeader(winWaveOut, &slot.hdr, sizeof(detail::HzWaveHdr));
                    slot.inUse = false;
                }

                slot.pcm.resize(safeBuf.size());
                for (size_t i = 0; i < safeBuf.size(); ++i) {
                    slot.pcm[i] = static_cast<int16_t>(safeBuf[i] * 32767.0f);
                }
                std::memset(&slot.hdr, 0, sizeof(detail::HzWaveHdr));
                slot.hdr.lpData = reinterpret_cast<char*>(slot.pcm.data());
                slot.hdr.dwBufferLength = static_cast<uint32_t>(slot.pcm.size() * sizeof(int16_t));
                if (api.waveOutPrepareHeader(winWaveOut, &slot.hdr, sizeof(detail::HzWaveHdr)) != 0) {
                    return false;
                }
                if (api.waveOutWrite(winWaveOut, &slot.hdr, sizeof(detail::HzWaveHdr)) != 0) {
                    api.waveOutUnprepareHeader(winWaveOut, &slot.hdr, sizeof(detail::HzWaveHdr));
                    return false;
                }
                slot.inUse = true;
                return true;
#else
                return false;
#endif
            }

            void close() {
                opened.exchange(false, std::memory_order_acq_rel);
#ifdef __APPLE__
                macBufCv.notify_all();
#endif
                std::lock_guard<std::mutex> lock(ioMtx);
                virtualSink = nullptr;
#ifdef __linux__
                if (paHandle) {
                    const auto& api = detail::PulseApi::get();
                    if (api.pa_simple_free) {
                        api.pa_simple_free(paHandle);
                    }
                    paHandle = nullptr;
                }
#elif defined(__APPLE__)
                if (macQueue) {
                    const auto& api = detail::CoreAudioApi::get();
                    api.stop(macQueue, 1);
                    api.dispose(macQueue, 1);
                    macQueue = nullptr;
                    std::lock_guard<std::mutex> ml(macBufMtx);
                    macFreeBufs.clear();
                    macAllBufs.clear();
                }
#elif defined(_WIN32)
                if (winWaveOut) {
                    const auto& api = detail::WinMMApi::get();
                    api.waveOutReset(winWaveOut);
                    for (auto& slot : winSlots) {
                        if (slot.inUse) {
                            api.waveOutUnprepareHeader(winWaveOut, &slot.hdr, sizeof(detail::HzWaveHdr));
                            slot.inUse = false;
                        }
                    }
                    api.waveOutClose(winWaveOut);
                    winWaveOut = nullptr;
                }
#endif
            }

            void wait() {}

            void kill() {
                close();
                Horizon::System::Distributed::BaseUnit::kill();
            }

            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
#ifdef __APPLE__
            static void macAudioCallback(void* userData, detail::AudioQueueRef, detail::AudioQueueBufferRef buf) {
                auto* self = static_cast<AudioOut*>(userData);
                if (!self || !buf) return;
                {
                    std::lock_guard<std::mutex> ml(self->macBufMtx);
                    self->macFreeBufs.push_back(buf);
                }
                self->macBufCv.notify_one();
            }
            detail::AudioQueueRef macQueue = nullptr;
            std::mutex macBufMtx;
            std::condition_variable macBufCv;
            std::vector<detail::AudioQueueBufferRef> macAllBufs;
            std::vector<detail::AudioQueueBufferRef> macFreeBufs;
#endif
#ifdef _WIN32
            struct WinSlot {
                detail::HzWaveHdr hdr{};
                std::vector<int16_t> pcm;
                bool inUse = false;
            };
            void* winWaveOut = nullptr;
            std::vector<WinSlot> winSlots;
            size_t winSlotIdx = 0;
#endif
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
