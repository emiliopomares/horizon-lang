#pragma once

#include "horizon_runtime.hpp"

#include <algorithm>
#include <cstdint>
#include <fstream>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#if defined(__APPLE__)
#include <mach/mach.h>
#include <sys/sysctl.h>
#include <unistd.h>
#elif defined(__linux__)
#include <unistd.h>
#elif defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace Horizon {
    namespace System {
        namespace Info {

            // Logical hardware threads reported by the OS/CPU
            inline int32_t cpuThreads() {
                unsigned int n = std::thread::hardware_concurrency();
                return n > 0 ? static_cast<int32_t>(n) : 1;
            }

            // Default worker count used by Horizon's `pfor` / `parallel for`
            inline int32_t parallelWorkers() {
                unsigned int hw = std::thread::hardware_concurrency();
                if (hw == 0) hw = 4;
                return static_cast<int32_t>(hw);
            }

            // Physical CPU core count (falls back to logical threads if unavailable)
            inline int32_t cpuCores() {
#if defined(__APPLE__)
                int32_t phys = 0;
                size_t len = sizeof(phys);
                if (::sysctlbyname("hw.physicalcpu", &phys, &len, nullptr, 0) == 0 && phys > 0) {
                    return phys;
                }
                return cpuThreads();
#elif defined(__linux__)
                std::ifstream f("/proc/cpuinfo");
                if (f.is_open()) {
                    std::set<std::pair<int, int>> uniqueCores;
                    int physId = -1;
                    int coreId = -1;
                    std::string line;
                    auto flush = [&]() {
                        if (physId >= 0 && coreId >= 0) {
                            uniqueCores.emplace(physId, coreId);
                        }
                        physId = -1;
                        coreId = -1;
                    };
                    while (std::getline(f, line)) {
                        if (line.empty()) {
                            flush();
                            continue;
                        }
                        auto colon = line.find(':');
                        if (colon == std::string::npos) continue;
                        std::string key = line.substr(0, colon);
                        std::string val = line.substr(colon + 1);
                        if (key.find("physical id") != std::string::npos) {
                            try { physId = std::stoi(val); } catch (...) {}
                        } else if (key.find("core id") != std::string::npos) {
                            try { coreId = std::stoi(val); } catch (...) {}
                        }
                    }
                    flush();
                    if (!uniqueCores.empty()) {
                        return static_cast<int32_t>(uniqueCores.size());
                    }
                }
                return cpuThreads();
#elif defined(_WIN32)
                DWORD len = 0;
                ::GetLogicalProcessorInformation(nullptr, &len);
                if (len > 0) {
                    std::vector<SYSTEM_LOGICAL_PROCESSOR_INFORMATION> buf(
                        len / sizeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION)
                    );
                    if (::GetLogicalProcessorInformation(buf.data(), &len)) {
                        int32_t cores = 0;
                        for (const auto& entry : buf) {
                            if (entry.Relationship == RelationProcessorCore) {
                                ++cores;
                            }
                        }
                        if (cores > 0) return cores;
                    }
                }
                return cpuThreads();
#else
                return cpuThreads();
#endif
            }

            // Total physical RAM in bytes
            inline uint64_t totalMemoryBytes() {
#if defined(__APPLE__)
                uint64_t mem = 0;
                size_t len = sizeof(mem);
                if (::sysctlbyname("hw.memsize", &mem, &len, nullptr, 0) == 0) {
                    return mem;
                }
                return 0;
#elif defined(__linux__)
                long pages = ::sysconf(_SC_PHYS_PAGES);
                long pageSize = ::sysconf(_SC_PAGESIZE);
                if (pages > 0 && pageSize > 0) {
                    return static_cast<uint64_t>(pages) * static_cast<uint64_t>(pageSize);
                }
                return 0;
#elif defined(_WIN32)
                MEMORYSTATUSEX st{};
                st.dwLength = sizeof(st);
                if (::GlobalMemoryStatusEx(&st)) {
                    return static_cast<uint64_t>(st.ullTotalPhys);
                }
                return 0;
#else
                return 0;
#endif
            }

            // Currently available physical RAM in bytes
            inline uint64_t availableMemoryBytes() {
#if defined(__APPLE__)
                vm_size_t pageSize = 0;
                mach_port_t host = ::mach_host_self();
                if (::host_page_size(host, &pageSize) != KERN_SUCCESS || pageSize == 0) {
                    pageSize = static_cast<vm_size_t>(::sysconf(_SC_PAGESIZE));
                }
                vm_statistics64_data_t vmStats{};
                mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
                if (::host_statistics64(host, HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&vmStats), &count) == KERN_SUCCESS) {
                    uint64_t availPages = static_cast<uint64_t>(vmStats.free_count)
                                        + static_cast<uint64_t>(vmStats.inactive_count)
                                        + static_cast<uint64_t>(vmStats.speculative_count);
                    return availPages * static_cast<uint64_t>(pageSize);
                }
                return 0;
#elif defined(__linux__)
                std::ifstream f("/proc/meminfo");
                if (f.is_open()) {
                    std::string line;
                    while (std::getline(f, line)) {
                        if (line.rfind("MemAvailable:", 0) == 0) {
                            std::istringstream iss(line.substr(13));
                            uint64_t kb = 0;
                            if (iss >> kb) {
                                return kb * 1024ULL;
                            }
                        }
                    }
                }
                long availPages = ::sysconf(_SC_AVPHYS_PAGES);
                long pageSize = ::sysconf(_SC_PAGESIZE);
                if (availPages > 0 && pageSize > 0) {
                    return static_cast<uint64_t>(availPages) * static_cast<uint64_t>(pageSize);
                }
                return 0;
#elif defined(_WIN32)
                MEMORYSTATUSEX st{};
                st.dwLength = sizeof(st);
                if (::GlobalMemoryStatusEx(&st)) {
                    return static_cast<uint64_t>(st.ullAvailPhys);
                }
                return 0;
#else
                return 0;
#endif
            }

            inline uint64_t totalMemoryMB() {
                return totalMemoryBytes() / (1024ULL * 1024ULL);
            }

            inline uint64_t availableMemoryMB() {
                return availableMemoryBytes() / (1024ULL * 1024ULL);
            }

            inline std::string osName() {
#if defined(__APPLE__)
                return "macos";
#elif defined(__linux__)
                return "linux";
#elif defined(_WIN32)
                return "windows";
#else
                return "unknown";
#endif
            }

            inline std::string arch() {
#if defined(__aarch64__) || defined(_M_ARM64)
                return "arm64";
#elif defined(__x86_64__) || defined(_M_X64)
                return "x86_64";
#elif defined(__i386__) || defined(_M_IX86)
                return "x86";
#elif defined(__arm__) || defined(_M_ARM)
                return "arm";
#else
                return "unknown";
#endif
            }

            inline std::string hostname() {
#if defined(_WIN32)
                char buf[256];
                DWORD sz = sizeof(buf);
                if (::GetComputerNameA(buf, &sz)) {
                    return std::string(buf, sz);
                }
                return "unknown";
#else
                char buf[256];
                if (::gethostname(buf, sizeof(buf)) == 0) {
                    buf[sizeof(buf) - 1] = '\0';
                    return std::string(buf);
                }
                return "unknown";
#endif
            }

            inline std::string summary() {
                std::ostringstream oss;
                oss << osName() << "/" << arch()
                    << " | " << cpuCores() << " cores (" << cpuThreads() << " threads)"
                    << " | " << totalMemoryMB() << " MB RAM (" << availableMemoryMB() << " MB avail)";
                return oss.str();
            }

            inline int64_t liveObjects() {
                return Horizon::System::HierarchyNode::liveNodes();
            }

        } // namespace Info
    } // namespace System
} // namespace Horizon
