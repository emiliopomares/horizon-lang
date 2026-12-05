#pragma once

#include "horizon_runtime.hpp"
#include <fstream>
#include <filesystem>
#include <sstream>
#include <vector>
#include <string>
#include <cstdint>
#include <mutex>
#include <atomic>
#include <cstdio>

#ifndef _WIN32
#include <dlfcn.h>
#include <unistd.h>
#else
#include <windows.h>
#endif

namespace Horizon {
    namespace System {

        class ExternalUnit : public Distributed::BaseUnit {
        public:
            Distributed::BaseUnit* target = nullptr;

            ExternalUnit(Distributed::BaseUnit* t = nullptr)
                : BaseUnit(t ? t->unitName : "ExternalUnit"), target(t) {}

            void kill() {
                if (target) target->kill();
                BaseUnit::kill();
            }

            bool isAlive() const {
                return target && !target->_is_killed.load(std::memory_order_acquire);
            }

            Type getType() const override {
                return Type(target ? target->unitName : "ExternalUnit");
            }

            void wait() {
                if (target) target->waitUntilKilled().wait();
            }

            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class ExternalModule : public Distributed::BaseUnit {
        public:
            using SpawnFn = Distributed::BaseUnit* (*)(const char*, void*, void*);

            explicit ExternalModule(const std::string& hzpPath)
                : BaseUnit("ExternalModule") {
                loadArchive(hzpPath);
            }

            ~ExternalModule() override {
                unmount();
            }

            ExternalUnit* spawn(const std::string& unitName, Horizon::UI::FrameBufferCanvas* canvas = nullptr) {
                std::lock_guard<std::mutex> lock(mtx);
                if (!loaded) {
                    throw RuntimeException("ExternalModule '" + name + "' is not loaded");
                }
                if (!spawnFn) {
                    throw RuntimeException("ExternalModule '" + name + "' has no native entry point");
                }
                Distributed::BaseUnit* raw = spawnFn(
                    unitName.c_str(),
                    static_cast<void*>(canvas),
                    static_cast<void*>(&VFS::instance())
                );
                if (!raw) {
                    throw RuntimeException("Unit '" + unitName + "' not found in ExternalModule '" + name + "'");
                }
                raw->_owned_by_parent.store(false, std::memory_order_release);
                auto* wrapper = new ExternalUnit(raw);
                wrapper->_owned_by_parent.store(false, std::memory_order_release);
                spawned.push_back(wrapper);
                return wrapper;
            }

            std::string getName() const {
                std::lock_guard<std::mutex> lock(mtx);
                return name;
            }

            std::string getMountPoint() const {
                std::lock_guard<std::mutex> lock(mtx);
                return mountPoint;
            }

            bool isLoaded() const {
                std::lock_guard<std::mutex> lock(mtx);
                return loaded;
            }

            int32_t resourceCount() const {
                std::lock_guard<std::mutex> lock(mtx);
                return mountedResources;
            }

            std::string getError() const {
                std::lock_guard<std::mutex> lock(mtx);
                return errorMsg;
            }

            void unmount() {
                std::vector<ExternalUnit*> toKill;
                void* handleToClose = nullptr;
                std::string libToRemove;
                std::string mpToUnmount;
                {
                    std::lock_guard<std::mutex> lock(mtx);
                    if (!loaded && !dlHandle && tempLibPath.empty() && spawned.empty()) {
                        return;
                    }
                    loaded = false;
                    spawnFn = nullptr;
                    toKill.swap(spawned);
                    handleToClose = dlHandle;
                    dlHandle = nullptr;
                    libToRemove = std::move(tempLibPath);
                    tempLibPath.clear();
                    mpToUnmount = mountPoint;
                }
                for (auto* u : toKill) {
                    if (u) {
                        u->kill();
                        if (u->target) {
                            u->target->waitUntilKilled().wait();
                            delete u->target;
                            u->target = nullptr;
                        }
                    }
                }
                if (!mpToUnmount.empty()) {
                    VFS::instance().unmountPrefix(mpToUnmount);
                }
                if (handleToClose) {
#ifndef _WIN32
                    dlclose(handleToClose);
#else
                    FreeLibrary(static_cast<HMODULE>(handleToClose));
#endif
                }
                if (!libToRemove.empty()) {
                    std::error_code ec;
                    std::filesystem::remove(libToRemove, ec);
                }
            }

            void wait() {}
            void kill() {
                unmount();
                BaseUnit::kill();
            }
            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            mutable std::mutex mtx;
            std::string name;
            std::string mountPoint;
            std::string tempLibPath;
            std::string errorMsg;
            void* dlHandle = nullptr;
            SpawnFn spawnFn = nullptr;
            int32_t mountedResources = 0;
            bool loaded = false;
            std::vector<ExternalUnit*> spawned;

            static uint32_t readU32LE(const uint8_t* p) {
                return static_cast<uint32_t>(p[0]) |
                       (static_cast<uint32_t>(p[1]) << 8) |
                       (static_cast<uint32_t>(p[2]) << 16) |
                       (static_cast<uint32_t>(p[3]) << 24);
            }

            static uint64_t readU64LE(const uint8_t* p) {
                uint64_t v = 0;
                for (int i = 0; i < 8; ++i) {
                    v |= static_cast<uint64_t>(p[i]) << (8 * i);
                }
                return v;
            }

            static bool startsWith(const std::string& s, const std::string& prefix) {
                return s.size() >= prefix.size() && s.compare(0, prefix.size(), prefix) == 0;
            }

            static bool endsWith(const std::string& s, const std::string& suffix) {
                return s.size() >= suffix.size() &&
                       s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
            }

            static std::string extractJsonString(const std::string& json, const std::string& key) {
                const std::string needle = "\"" + key + "\"";
                size_t pos = 0;
                while (pos < json.size()) {
                    if (json[pos] == '"') {
                        if (json.compare(pos, needle.size(), needle) == 0) {
                            size_t after = pos + needle.size();
                            while (after < json.size() && std::isspace(static_cast<unsigned char>(json[after]))) {
                                ++after;
                            }
                            if (after < json.size() && json[after] == ':') {
                                ++after;
                                while (after < json.size() && std::isspace(static_cast<unsigned char>(json[after]))) {
                                    ++after;
                                }
                                if (after < json.size() && json[after] == '"') {
                                    ++after;
                                    std::string val;
                                    while (after < json.size()) {
                                        char c = json[after++];
                                        if (c == '\\' && after < json.size()) {
                                            char esc = json[after++];
                                            if (esc == 'n') val.push_back('\n');
                                            else if (esc == 'r') val.push_back('\r');
                                            else if (esc == 't') val.push_back('\t');
                                            else val.push_back(esc);
                                        } else if (c == '"') {
                                            return val;
                                        } else {
                                            val.push_back(c);
                                        }
                                    }
                                }
                            }
                        }
                        ++pos;
                        while (pos < json.size()) {
                            if (json[pos] == '\\' && pos + 1 < json.size()) {
                                pos += 2;
                            } else if (json[pos] == '"') {
                                ++pos;
                                break;
                            } else {
                                ++pos;
                            }
                        }
                    } else {
                        ++pos;
                    }
                }
                return "";
            }

            void loadArchive(const std::string& hzpPath) {
                std::ifstream in(hzpPath, std::ios::binary | std::ios::ate);
                if (!in) {
                    errorMsg = "Cannot open HZP file: " + hzpPath;
                    return;
                }
                std::streamsize sz = in.tellg();
                if (sz < 8) {
                    errorMsg = "Invalid HZP file (too small): " + hzpPath;
                    return;
                }
                in.seekg(0, std::ios::beg);
                std::vector<uint8_t> raw(static_cast<size_t>(sz));
                if (!in.read(reinterpret_cast<char*>(raw.data()), sz)) {
                    errorMsg = "Failed to read HZP file: " + hzpPath;
                    return;
                }

                if (raw.size() < 8 || std::memcmp(raw.data(), "HZP1", 4) != 0) {
                    errorMsg = "Invalid HZP1 magic header in: " + hzpPath;
                    return;
                }

                size_t off = 4;
                uint32_t count = readU32LE(raw.data() + off);
                off += 4;

                struct Entry {
                    std::string path;
                    std::vector<uint8_t> data;
                };
                std::vector<Entry> entries;
                entries.reserve(count);

                for (uint32_t i = 0; i < count; ++i) {
                    if (off + 4 > raw.size()) {
                        errorMsg = "Truncated HZP1 entry pathLen in: " + hzpPath;
                        return;
                    }
                    uint32_t pathLen = readU32LE(raw.data() + off);
                    off += 4;
                    if (pathLen > raw.size() - off || raw.size() - off - pathLen < 8) {
                        errorMsg = "Truncated HZP1 entry header in: " + hzpPath;
                        return;
                    }
                    std::string epath(reinterpret_cast<const char*>(raw.data() + off), pathLen);
                    off += pathLen;
                    uint64_t dataLen = readU64LE(raw.data() + off);
                    off += 8;
                    if (dataLen > raw.size() - off) {
                        errorMsg = "Truncated HZP1 entry data in: " + hzpPath;
                        return;
                    }
                    std::vector<uint8_t> edata(
                        raw.begin() + static_cast<std::ptrdiff_t>(off),
                        raw.begin() + static_cast<std::ptrdiff_t>(off + dataLen)
                    );
                    off += static_cast<size_t>(dataLen);
                    entries.push_back(Entry{VFS::normalizePath(epath), std::move(edata)});
                }

                for (const auto& e : entries) {
                    if (e.path == "manifest.json") {
                        std::string json(e.data.begin(), e.data.end());
                        name = extractJsonString(json, "name");
                        mountPoint = extractJsonString(json, "mount");
                        break;
                    }
                }

                if (name.empty()) {
                    name = std::filesystem::path(hzpPath).stem().string();
                    if (name.empty()) name = "external";
                }

                mountPoint = VFS::normalizePath(mountPoint);
                while (!mountPoint.empty() && mountPoint.back() == '/') mountPoint.pop_back();
                if (mountPoint.empty()) {
                    mountPoint = VFS::normalizePath(name);
                    while (!mountPoint.empty() && mountPoint.back() == '/') mountPoint.pop_back();
                    if (mountPoint.empty()) mountPoint = "external";
                }

                const std::string resPrefix = "resources/";
                for (const auto& e : entries) {
                    if (startsWith(e.path, resPrefix)) {
                        std::string relPath = e.path.substr(resPrefix.size());
                        if (!relPath.empty()) {
                            VFS::instance().mount(mountPoint + "/" + relPath, e.data);
                            ++mountedResources;
                        }
                    }
                }

                bool hasAnyCode = false;
                for (const auto& e : entries) {
                    if (startsWith(e.path, "code/")) {
                        hasAnyCode = true;
                        break;
                    }
                }

#if defined(_WIN32)
                const std::string preferred = "code/win32-x64.dll";
                const std::string ext = ".dll";
#elif defined(__APPLE__)
    #if defined(__arm64__) || defined(__aarch64__)
                const std::string preferred = "code/darwin-arm64.dylib";
                const std::string altPreferred = "code/darwin-x86_64.dylib";
    #else
                const std::string preferred = "code/darwin-x86_64.dylib";
                const std::string altPreferred = "code/darwin-arm64.dylib";
    #endif
                const std::string ext = ".dylib";
#else
    #if defined(__aarch64__)
                const std::string preferred = "code/linux-arm64.so";
    #else
                const std::string preferred = "code/linux-x86_64.so";
    #endif
                const std::string ext = ".so";
#endif

                const Entry* binEntry = nullptr;
                for (const auto& e : entries) {
                    if (e.path == preferred) {
                        binEntry = &e;
                        break;
                    }
                }
#if defined(__APPLE__)
                if (!binEntry) {
                    for (const auto& e : entries) {
                        if (e.path == altPreferred) {
                            binEntry = &e;
                            break;
                        }
                    }
                }
#endif
                if (!binEntry) {
                    for (const auto& e : entries) {
                        if (startsWith(e.path, "code/") && endsWith(e.path, ext)) {
                            binEntry = &e;
                            break;
                        }
                    }
                }

                if (!binEntry && hasAnyCode) {
                    errorMsg = "No compatible native binary found in HZP archive: " + hzpPath;
                    VFS::instance().unmountPrefix(mountPoint);
                    return;
                }

                if (binEntry) {
                    static std::atomic<uint64_t> seqCounter{0};
                    uint64_t seq = seqCounter.fetch_add(1, std::memory_order_relaxed);
#ifndef _WIN32
                    unsigned long pid = static_cast<unsigned long>(::getpid());
#else
                    unsigned long pid = static_cast<unsigned long>(::GetCurrentProcessId());
#endif
                    std::error_code ec;
                    std::filesystem::path tmpDir = std::filesystem::temp_directory_path(ec);
                    if (ec || tmpDir.empty()) tmpDir = std::filesystem::current_path();
                    std::filesystem::path tmpFile = tmpDir / ("hzp_" + std::to_string(pid) + "_" + std::to_string(seq) + ext);
                    tempLibPath = tmpFile.string();

                    {
                        std::ofstream out(tempLibPath, std::ios::binary | std::ios::trunc);
                        if (!out || (!binEntry->data.empty() &&
                            !out.write(reinterpret_cast<const char*>(binEntry->data.data()),
                                       static_cast<std::streamsize>(binEntry->data.size())))) {
                            errorMsg = "Failed to extract native library to: " + tempLibPath;
                            std::filesystem::remove(tempLibPath, ec);
                            tempLibPath.clear();
                            VFS::instance().unmountPrefix(mountPoint);
                            return;
                        }
                        out.flush();
                    }

#ifndef _WIN32
                    dlHandle = dlopen(tempLibPath.c_str(), RTLD_NOW | RTLD_LOCAL);
                    if (!dlHandle) {
                        const char* err = dlerror();
                        errorMsg = std::string("dlopen failed for ") + tempLibPath + ": " + (err ? err : "unknown error");
                        std::filesystem::remove(tempLibPath, ec);
                        tempLibPath.clear();
                        VFS::instance().unmountPrefix(mountPoint);
                        return;
                    }
                    dlerror();
                    void* sym = dlsym(dlHandle, "horizon_hzp_spawn");
                    if (!sym) {
                        const char* err = dlerror();
                        errorMsg = std::string("dlsym(horizon_hzp_spawn) failed: ") + (err ? err : "symbol not found");
                        dlclose(dlHandle);
                        dlHandle = nullptr;
                        std::filesystem::remove(tempLibPath, ec);
                        tempLibPath.clear();
                        VFS::instance().unmountPrefix(mountPoint);
                        return;
                    }
                    spawnFn = reinterpret_cast<SpawnFn>(sym);
#else
                    HMODULE h = LoadLibraryA(tempLibPath.c_str());
                    if (!h) {
                        errorMsg = "LoadLibraryA failed for " + tempLibPath;
                        std::filesystem::remove(tempLibPath, ec);
                        tempLibPath.clear();
                        VFS::instance().unmountPrefix(mountPoint);
                        return;
                    }
                    dlHandle = static_cast<void*>(h);
                    FARPROC sym = GetProcAddress(h, "horizon_hzp_spawn");
                    if (!sym) {
                        errorMsg = "GetProcAddress(horizon_hzp_spawn) failed";
                        FreeLibrary(h);
                        dlHandle = nullptr;
                        std::filesystem::remove(tempLibPath, ec);
                        tempLibPath.clear();
                        VFS::instance().unmountPrefix(mountPoint);
                        return;
                    }
                    spawnFn = reinterpret_cast<SpawnFn>(sym);
#endif
                }

                loaded = true;
            }
        };

        namespace External {
            inline ExternalModule* mount(const std::string& hzpPath) {
                auto* mod = new ExternalModule(hzpPath);
                if (!mod->isLoaded()) {
                    std::string err = mod->getError();
                    delete mod;
                    throw RuntimeException(err.empty() ? ("Failed to mount HZP module: " + hzpPath) : err);
                }
                return mod;
            }
        }

    }
}
