#pragma once

#include "horizon_runtime.hpp"

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
#include <unordered_map>
#include <unordered_set>
#include <functional>
#include <mutex>
#include <atomic>
#include <thread>
#include <fstream>
#include <sstream>
#include <iomanip>
#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <utility>

#ifndef _WIN32
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <poll.h>
#include <fcntl.h>
#include <sys/time.h>
#include <ifaddrs.h>
#include <net/if.h>
#else
#include <io.h>
#include <fcntl.h>
#ifndef STDIN_FILENO
#define STDIN_FILENO 0
#endif
#ifndef STDOUT_FILENO
#define STDOUT_FILENO 1
#endif
#endif

#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

namespace Horizon {
namespace Distributed {

// ─── Self-contained SHA-256 (zero OpenSSL dependency) ────────────────────────

inline std::string sha256Hex(const uint8_t* data, size_t len) {
    static constexpr uint32_t K[64] = {
        0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
        0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
        0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
        0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
        0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
        0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
        0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
        0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
    };
    auto rotr = [](uint32_t x, uint32_t n) -> uint32_t { return (x >> n) | (x << (32 - n)); };

    uint32_t h[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };

    uint64_t bitLen = static_cast<uint64_t>(len) * 8ULL;
    size_t paddedLen = ((len + 9 + 63) / 64) * 64;
    std::vector<uint8_t> msg(paddedLen, 0);
    if (len > 0 && data != nullptr) {
        std::memcpy(msg.data(), data, len);
    }
    msg[len] = 0x80;
    for (int i = 0; i < 8; ++i) {
        msg[paddedLen - 1 - i] = static_cast<uint8_t>((bitLen >> (i * 8)) & 0xffu);
    }

    uint32_t w[64];
    for (size_t off = 0; off < paddedLen; off += 64) {
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(msg[off + i * 4]) << 24) |
                   (static_cast<uint32_t>(msg[off + i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(msg[off + i * 4 + 2]) << 8) |
                   (static_cast<uint32_t>(msg[off + i * 4 + 3]));
        }
        for (int i = 16; i < 64; ++i) {
            uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
        uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            uint32_t ch = (e & f) ^ ((~e) & g);
            uint32_t t1 = hh + S1 + ch + K[i] + w[i];
            uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t t2 = S0 + maj;
            hh = g; g = f; f = e; e = d + t1;
            d = c; c = b; b = a; a = t1 + t2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d;
        h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }

    std::ostringstream oss;
    oss << std::hex << std::setfill('0');
    for (int i = 0; i < 8; ++i) {
        oss << std::setw(8) << h[i];
    }
    return oss.str();
}

inline bool readSelfBinary(std::vector<uint8_t>& out) {
    out.clear();
#if defined(__linux__)
    std::ifstream ifs("/proc/self/exe", std::ios::binary | std::ios::ate);
    if (!ifs.is_open()) return false;
    std::streamsize sz = ifs.tellg();
    if (sz <= 0) return false;
    ifs.seekg(0, std::ios::beg);
    out.resize(static_cast<size_t>(sz));
    return static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
#elif defined(__APPLE__)
    uint32_t bufSize = 0;
    _NSGetExecutablePath(nullptr, &bufSize);
    if (bufSize == 0) return false;
    std::string path(bufSize, '\0');
    if (_NSGetExecutablePath(&path[0], &bufSize) != 0) return false;
    std::ifstream ifs(path.c_str(), std::ios::binary | std::ios::ate);
    if (!ifs.is_open()) return false;
    std::streamsize sz = ifs.tellg();
    if (sz <= 0) return false;
    ifs.seekg(0, std::ios::beg);
    out.resize(static_cast<size_t>(sz));
    return static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
#else
    return false;
#endif
}

inline bool detectLocalGpu() {
#if defined(__linux__)
    return ::access("/dev/dri/renderD128", F_OK) == 0;
#elif defined(__APPLE__)
    return true;
#else
    return false;
#endif
}

// ─── DforArg & Kernel Registry ───────────────────────────────────────────────

struct DforArg {
    uint8_t kind = 0;       // 0 = scalar, 1 = buffer, 2 = string
    bool readOnly = true;
    bool writeBack = false;
    uint32_t elemSize = 0;
    void* data = nullptr;
    size_t bytes = 0;
    uint8_t storage[16] = {};
    std::string strVal;
    std::vector<uint8_t> ownedBuf; // used inside worker

    template<typename T>
    static DforArg buffer(Horizon::HorizonList<T>& list, bool readOnly, bool writeBack) {
        DforArg a;
        a.kind = 1;
        a.readOnly = readOnly;
        a.writeBack = writeBack;
        a.elemSize = static_cast<uint32_t>(sizeof(T));
        a.data = static_cast<void*>(list.data());
        a.bytes = list.size() * sizeof(T);
        return a;
    }

    template<typename T>
    static DforArg scalar(const T& val) {
        static_assert(sizeof(T) <= sizeof(storage), "DforArg scalar exceeds 16 bytes");
        DforArg a;
        a.kind = 0;
        a.readOnly = true;
        a.writeBack = false;
        a.elemSize = static_cast<uint32_t>(sizeof(T));
        a.bytes = sizeof(T);
        std::memcpy(a.storage, &val, sizeof(T));
        a.data = a.storage;
        return a;
    }

    static DforArg str(const std::string& s) {
        DforArg a;
        a.kind = 2;
        a.readOnly = true;
        a.writeBack = false;
        a.elemSize = 1;
        a.strVal = s;
        a.bytes = s.size();
        return a;
    }

    template<typename T>
    T asScalar() const {
        static_assert(sizeof(T) <= sizeof(storage), "DforArg scalar exceeds 16 bytes");
        T val{};
        std::memcpy(&val, storage, sizeof(T));
        return val;
    }

    const std::string& asString() const {
        return strVal;
    }

    template<typename T>
    Horizon::HorizonList<T> toList() const {
        Horizon::HorizonList<T> list;
        size_t count = (sizeof(T) > 0) ? (ownedBuf.size() / sizeof(T)) : 0;
        list.resize(count);
        if (count > 0) {
            std::memcpy(list.data(), ownedBuf.data(), count * sizeof(T));
        }
        return list;
    }

    template<typename T>
    void fromList(const Horizon::HorizonList<T>& list) {
        size_t total = list.size() * sizeof(T);
        ownedBuf.resize(total);
        if (total > 0) {
            std::memcpy(ownedBuf.data(), list.data(), total);
        }
    }
};

using DforKernelFn = std::function<void(int32_t, int32_t, std::vector<DforArg>&)>;

inline std::unordered_map<std::string, DforKernelFn>& kernelRegistry() {
    static std::unordered_map<std::string, DforKernelFn> reg;
    return reg;
}

inline void registerKernel(const std::string& id, DforKernelFn fn) {
    kernelRegistry()[id] = std::move(fn);
}

// ─── Little-Endian Wire Helpers ──────────────────────────────────────────────

inline void writeU8(std::vector<uint8_t>& buf, uint8_t v) {
    buf.push_back(v);
}

inline void writeU16(std::vector<uint8_t>& buf, uint16_t v) {
    buf.push_back(static_cast<uint8_t>(v & 0xffu));
    buf.push_back(static_cast<uint8_t>((v >> 8) & 0xffu));
}

inline void writeU32(std::vector<uint8_t>& buf, uint32_t v) {
    buf.push_back(static_cast<uint8_t>(v & 0xffu));
    buf.push_back(static_cast<uint8_t>((v >> 8) & 0xffu));
    buf.push_back(static_cast<uint8_t>((v >> 16) & 0xffu));
    buf.push_back(static_cast<uint8_t>((v >> 24) & 0xffu));
}

inline void writeI32(std::vector<uint8_t>& buf, int32_t v) {
    writeU32(buf, static_cast<uint32_t>(v));
}

inline void writeU64(std::vector<uint8_t>& buf, uint64_t v) {
    for (int i = 0; i < 8; ++i) {
        buf.push_back(static_cast<uint8_t>((v >> (i * 8)) & 0xffu));
    }
}

inline bool readU8(const uint8_t* data, size_t len, size_t& off, uint8_t& out) {
    if (off + 1 > len) return false;
    out = data[off++];
    return true;
}

inline bool readU16(const uint8_t* data, size_t len, size_t& off, uint16_t& out) {
    if (off + 2 > len) return false;
    out = static_cast<uint16_t>(data[off]) |
          (static_cast<uint16_t>(data[off + 1]) << 8);
    off += 2;
    return true;
}

inline bool readU32(const uint8_t* data, size_t len, size_t& off, uint32_t& out) {
    if (off + 4 > len) return false;
    out = static_cast<uint32_t>(data[off]) |
          (static_cast<uint32_t>(data[off + 1]) << 8) |
          (static_cast<uint32_t>(data[off + 2]) << 16) |
          (static_cast<uint32_t>(data[off + 3]) << 24);
    off += 4;
    return true;
}

inline bool readI32(const uint8_t* data, size_t len, size_t& off, int32_t& out) {
    uint32_t u = 0;
    if (!readU32(data, len, off, u)) return false;
    out = static_cast<int32_t>(u);
    return true;
}

inline bool readU64(const uint8_t* data, size_t len, size_t& off, uint64_t& out) {
    if (off + 8 > len) return false;
    out = 0;
    for (int i = 0; i < 8; ++i) {
        out |= (static_cast<uint64_t>(data[off + i]) << (i * 8));
    }
    off += 8;
    return true;
}

#ifndef _WIN32

inline bool writeAllFd(int fd, const void* buf, size_t n) {
    const uint8_t* p = static_cast<const uint8_t*>(buf);
    size_t written = 0;
    while (written < n) {
        ssize_t r = ::write(fd, p + written, n - written);
        if (r < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (r == 0) return false;
        written += static_cast<size_t>(r);
    }
    return true;
}

inline bool readAllFd(int fd, void* buf, size_t n) {
    uint8_t* p = static_cast<uint8_t*>(buf);
    size_t got = 0;
    while (got < n) {
        ssize_t r = ::read(fd, p + got, n - got);
        if (r < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (r == 0) return false;
        got += static_cast<size_t>(r);
    }
    return true;
}

inline bool writeAllSock(int fd, const void* buf, size_t n) {
    const uint8_t* p = static_cast<const uint8_t*>(buf);
    size_t written = 0;
    while (written < n) {
        ssize_t r = ::send(fd, p + written, n - written, MSG_NOSIGNAL);
        if (r < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (r == 0) return false;
        written += static_cast<size_t>(r);
    }
    return true;
}

inline bool readAllSock(int fd, void* buf, size_t n) {
    uint8_t* p = static_cast<uint8_t*>(buf);
    size_t got = 0;
    while (got < n) {
        ssize_t r = ::recv(fd, p + got, n - got, 0);
        if (r < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (r == 0) return false;
        got += static_cast<size_t>(r);
    }
    return true;
}

inline bool sendFrameSock(int fd, const std::vector<uint8_t>& body) {
    uint32_t len = static_cast<uint32_t>(body.size());
    uint8_t hdr[4] = {
        static_cast<uint8_t>(len & 0xffu),
        static_cast<uint8_t>((len >> 8) & 0xffu),
        static_cast<uint8_t>((len >> 16) & 0xffu),
        static_cast<uint8_t>((len >> 24) & 0xffu)
    };
    if (!writeAllSock(fd, hdr, 4)) return false;
    if (len > 0 && !writeAllSock(fd, body.data(), len)) return false;
    return true;
}

inline bool recvFrameSock(int fd, std::vector<uint8_t>& body) {
    uint8_t hdr[4] = {};
    if (!readAllSock(fd, hdr, 4)) return false;
    uint32_t len = static_cast<uint32_t>(hdr[0]) |
                   (static_cast<uint32_t>(hdr[1]) << 8) |
                   (static_cast<uint32_t>(hdr[2]) << 16) |
                   (static_cast<uint32_t>(hdr[3]) << 24);
    body.resize(len);
    if (len > 0 && !readAllSock(fd, body.data(), len)) return false;
    return true;
}

inline int connectTcpWithTimeout(const std::string& host, int port, int connectTimeoutMs, int ioTimeoutMs) {
    int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;

    int flags = ::fcntl(fd, F_GETFL, 0);
    if (flags >= 0) ::fcntl(fd, F_SETFL, flags | O_NONBLOCK);

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(static_cast<uint16_t>(port));
    if (::inet_pton(AF_INET, host.c_str(), &addr.sin_addr) != 1) {
        ::close(fd);
        return -1;
    }

    int rc = ::connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    if (rc < 0) {
        if (errno != EINPROGRESS) {
            ::close(fd);
            return -1;
        }
        pollfd pfd{};
        pfd.fd = fd;
        pfd.events = POLLOUT;
        int pr = 0;
        do {
            pr = ::poll(&pfd, 1, connectTimeoutMs);
        } while (pr < 0 && errno == EINTR);
        if (pr <= 0) {
            ::close(fd);
            return -1;
        }
        int soErr = 0;
        socklen_t soLen = sizeof(soErr);
        if (::getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) < 0 || soErr != 0) {
            ::close(fd);
            return -1;
        }
    }

    if (flags >= 0) ::fcntl(fd, F_SETFL, flags);

    int one = 1;
    ::setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
#ifdef SO_NOSIGPIPE
    ::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
#endif

    timeval tv{};
    tv.tv_sec = ioTimeoutMs / 1000;
    tv.tv_usec = (ioTimeoutMs % 1000) * 1000;
    ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    ::setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

    return fd;
}

#else

inline bool writeAllFd(int fd, const void* buf, size_t n) {
    const uint8_t* p = static_cast<const uint8_t*>(buf);
    size_t written = 0;
    while (written < n) {
        int chunk = static_cast<int>(std::min<size_t>(n - written, 1 << 20));
        int r = ::_write(fd, p + written, chunk);
        if (r <= 0) return false;
        written += static_cast<size_t>(r);
    }
    return true;
}

inline bool readAllFd(int fd, void* buf, size_t n) {
    uint8_t* p = static_cast<uint8_t*>(buf);
    size_t got = 0;
    while (got < n) {
        int chunk = static_cast<int>(std::min<size_t>(n - got, 1 << 20));
        int r = ::_read(fd, p + got, chunk);
        if (r <= 0) return false;
        got += static_cast<size_t>(r);
    }
    return true;
}

#endif // !_WIN32

// ─── Worker Mode Loop (--hz-dfor-worker --stdio) ─────────────────────────────

inline int runWorkerLoop(int /*argc*/, char** /*argv*/) {
#ifdef _WIN32
    ::_setmode(STDIN_FILENO, _O_BINARY);
    ::_setmode(STDOUT_FILENO, _O_BINARY);
#endif
    std::vector<uint8_t> reqBody;
    std::vector<uint8_t> replyBody;

    while (true) {
        uint8_t lenHdr[4] = {};
        if (!readAllFd(STDIN_FILENO, lenHdr, 4)) {
            break; // EOF on stdin
        }
        uint32_t reqLen = static_cast<uint32_t>(lenHdr[0]) |
                          (static_cast<uint32_t>(lenHdr[1]) << 8) |
                          (static_cast<uint32_t>(lenHdr[2]) << 16) |
                          (static_cast<uint32_t>(lenHdr[3]) << 24);
        reqBody.resize(reqLen);
        if (reqLen > 0 && !readAllFd(STDIN_FILENO, reqBody.data(), reqLen)) {
            break;
        }

        size_t off = 0;
        uint16_t kidLen = 0;
        if (!readU16(reqBody.data(), reqBody.size(), off, kidLen) || off + kidLen > reqBody.size()) {
            break;
        }
        std::string kernelId(reinterpret_cast<const char*>(reqBody.data() + off), kidLen);
        off += kidLen;

        int32_t start = 0, end = 0;
        uint32_t numArgs = 0;
        if (!readI32(reqBody.data(), reqBody.size(), off, start) ||
            !readI32(reqBody.data(), reqBody.size(), off, end) ||
            !readU32(reqBody.data(), reqBody.size(), off, numArgs)) {
            break;
        }

        std::vector<DforArg> args(numArgs);
        std::vector<std::vector<uint8_t>> origSnapshots(numArgs);
        bool parseOk = true;

        for (uint32_t i = 0; i < numArgs; ++i) {
            uint8_t kind = 0, flags = 0, hasData = 0;
            uint32_t elemSize = 0;
            uint64_t totalBytes = 0;
            if (!readU8(reqBody.data(), reqBody.size(), off, kind) ||
                !readU8(reqBody.data(), reqBody.size(), off, flags) ||
                !readU32(reqBody.data(), reqBody.size(), off, elemSize) ||
                !readU8(reqBody.data(), reqBody.size(), off, hasData) ||
                !readU64(reqBody.data(), reqBody.size(), off, totalBytes)) {
                parseOk = false;
                break;
            }

            DforArg& a = args[i];
            a.kind = kind;
            a.writeBack = (flags & 0x01u) != 0;
            a.readOnly = (flags & 0x02u) != 0;
            a.elemSize = elemSize;
            a.bytes = static_cast<size_t>(totalBytes);

            if (hasData == 1 && off + totalBytes > reqBody.size()) {
                parseOk = false;
                break;
            }

            if (kind == 0) {
                if (hasData == 1 && totalBytes > 0) {
                    size_t cp = std::min<size_t>(static_cast<size_t>(totalBytes), sizeof(a.storage));
                    std::memcpy(a.storage, reqBody.data() + off, cp);
                    off += static_cast<size_t>(totalBytes);
                }
                a.data = a.storage;
            } else if (kind == 2) {
                if (hasData == 1 && totalBytes > 0) {
                    a.strVal.assign(reinterpret_cast<const char*>(reqBody.data() + off), static_cast<size_t>(totalBytes));
                    off += static_cast<size_t>(totalBytes);
                }
            } else if (kind == 1) {
                a.ownedBuf.assign(static_cast<size_t>(totalBytes), 0);
                if (hasData == 1 && totalBytes > 0) {
                    std::memcpy(a.ownedBuf.data(), reqBody.data() + off, static_cast<size_t>(totalBytes));
                    off += static_cast<size_t>(totalBytes);
                }
                a.data = a.ownedBuf.data();
                if (a.writeBack) {
                    origSnapshots[i] = a.ownedBuf;
                }
            }
        }

        replyBody.clear();
        auto& reg = kernelRegistry();
        auto it = reg.find(kernelId);
        if (!parseOk || it == reg.end()) {
            writeU8(replyBody, 0);
        } else {
            it->second(start, end, args);

            uint32_t numWriteBacks = 0;
            for (uint32_t i = 0; i < numArgs; ++i) {
                if (args[i].kind == 1 && args[i].writeBack) {
                    ++numWriteBacks;
                }
            }

            writeU8(replyBody, 1);
            writeU32(replyBody, numWriteBacks);

            for (uint32_t i = 0; i < numArgs; ++i) {
                if (args[i].kind != 1 || !args[i].writeBack) continue;
                const auto& cur = args[i].ownedBuf;
                const auto& orig = origSnapshots[i];

                size_t firstDirty = cur.size();
                size_t lastDirty = 0;
                size_t commonLen = std::min(cur.size(), orig.size());
                for (size_t b = 0; b < commonLen; ++b) {
                    if (cur[b] != orig[b]) {
                        if (firstDirty == cur.size()) firstDirty = b;
                        lastDirty = b + 1;
                    }
                }
                if (cur.size() > orig.size()) {
                    if (firstDirty == cur.size()) firstDirty = orig.size();
                    lastDirty = cur.size();
                }

                uint64_t byteOffset = 0;
                uint64_t dirtyLen = 0;
                if (lastDirty > firstDirty) {
                    byteOffset = static_cast<uint64_t>(firstDirty);
                    dirtyLen = static_cast<uint64_t>(lastDirty - firstDirty);
                }

                writeU32(replyBody, i);
                writeU64(replyBody, byteOffset);
                writeU64(replyBody, dirtyLen);
                if (dirtyLen > 0) {
                    size_t oldSz = replyBody.size();
                    replyBody.resize(oldSz + static_cast<size_t>(dirtyLen));
                    std::memcpy(replyBody.data() + oldSz, cur.data() + byteOffset, static_cast<size_t>(dirtyLen));
                }
            }
        }

        uint32_t repLen = static_cast<uint32_t>(replyBody.size());
        uint8_t repHdr[4] = {
            static_cast<uint8_t>(repLen & 0xffu),
            static_cast<uint8_t>((repLen >> 8) & 0xffu),
            static_cast<uint8_t>((repLen >> 16) & 0xffu),
            static_cast<uint8_t>((repLen >> 24) & 0xffu)
        };
        if (!writeAllFd(STDOUT_FILENO, repHdr, 4)) break;
        if (repLen > 0 && !writeAllFd(STDOUT_FILENO, replyBody.data(), repLen)) break;
    }

    return 0;
}

// ─── RemoteNode & DforRunner ─────────────────────────────────────────────────

struct RemoteNode {
    std::string host;
    int port = 0;
    std::string name;
    std::string arch;
    int cores = 1;
    bool hasGpu = false;
    std::string gpuName;
    bool binSynced = false;
    std::string activeHash;
};

class DforRunner {
public:
    static constexpr uint8_t CMD_PING       = 0x01;
    static constexpr uint8_t CMD_HAS_BIN    = 0x02;
    static constexpr uint8_t CMD_PUT_BIN    = 0x03;
    static constexpr uint8_t CMD_EXEC_CHUNK = 0x04;
    static constexpr uint8_t CMD_PUT_SRC    = 0x05;

    std::mutex mtx;
    std::mutex dispatchMergeMtx;

    template<typename T>
    void mergeDirtyList(Horizon::HorizonList<T>& dst, const Horizon::HorizonList<T>& local, const std::vector<uint8_t>& baseline) {
        size_t nBytes = std::min(dst.size(), local.size()) * sizeof(T);
        if (nBytes == 0) return;
        const uint8_t* cur = reinterpret_cast<const uint8_t*>(local.data());
        size_t firstDirty = nBytes;
        size_t lastDirty = 0;
        if (baseline.size() == nBytes) {
            for (size_t i = 0; i < nBytes; ++i) {
                if (cur[i] != baseline[i]) {
                    if (firstDirty == nBytes) firstDirty = i;
                    lastDirty = i + 1;
                }
            }
        } else {
            for (size_t i = 0; i < nBytes; ++i) {
                if (cur[i] != 0) {
                    if (firstDirty == nBytes) firstDirty = i;
                    lastDirty = i + 1;
                }
            }
        }
        if (firstDirty < lastDirty) {
            std::lock_guard<std::mutex> lock(dispatchMergeMtx);
            std::memcpy(reinterpret_cast<uint8_t*>(dst.data()) + firstDirty, cur + firstDirty, lastDirty - firstDirty);
        }
    }
    std::vector<RemoteNode> remotes;
    bool discovered = false;
    int32_t chunkSize = 0;
    bool localEnabled = true;
    bool distributedEnabled = true;
    Horizon::HorizonList<int32_t>* boundOwners = nullptr;
    std::string lastStatsStr;
    std::string selfHash;
    std::vector<uint8_t> selfBin;
    std::string workerSrc;
    std::string workerSrcHash;

    static DforRunner& instance() {
        static DforRunner inst;
        return inst;
    }
    static DforRunner& get() { return instance(); }

    void setWorkerSource(const char* src) {
        if (src && src[0] != '\0') {
            workerSrc = src;
            workerSrcHash = sha256Hex(reinterpret_cast<const uint8_t*>(workerSrc.data()), workerSrc.size());
        }
    }

    std::string hostArch() const {
#if defined(__linux__) && defined(__x86_64__)
        return "linux-x86_64";
#elif defined(__linux__) && (defined(__aarch64__) || defined(__arm64__))
        return "linux-aarch64";
#elif defined(__APPLE__) && (defined(__aarch64__) || defined(__arm64__))
        return "darwin-arm64";
#elif defined(__APPLE__) && defined(__x86_64__)
        return "darwin-x86_64";
#elif defined(_WIN32) && (defined(_M_X64) || defined(__x86_64__))
        return "win32-x86_64";
#else
        return "unknown";
#endif
    }

    int32_t discover(int timeoutMs = 550) {
        if (const char* envMs = std::getenv("HZ_DFOR_DISCOVER_MS")) {
            int parsed = std::atoi(envMs);
            if (parsed > 0) timeoutMs = parsed;
        }

        std::vector<std::pair<std::string, int>> candidates;
        std::unordered_set<std::string> seen;

        auto addCandidate = [&](const std::string& host, int port) {
            if (host.empty() || port <= 0 || port > 65535) return;
            std::string key = host + ":" + std::to_string(port);
            if (seen.insert(key).second) {
                candidates.emplace_back(host, port);
            }
        };

        // 1) Parse HZ_DFOR_NODES env var (comma-separated host:port)
        if (const char* envNodes = std::getenv("HZ_DFOR_NODES")) {
            std::stringstream ss(envNodes);
            std::string item;
            while (std::getline(ss, item, ',')) {
                size_t a = item.find_first_not_of(" \t\r\n");
                size_t b = item.find_last_not_of(" \t\r\n");
                if (a == std::string::npos) continue;
                std::string trimmed = item.substr(a, b - a + 1);
                size_t colon = trimmed.rfind(':');
                if (colon != std::string::npos) {
                    std::string h = trimmed.substr(0, colon);
                    int p = std::atoi(trimmed.substr(colon + 1).c_str());
                    addCandidate(h, p);
                }
            }
        }

        // 1.5) Load recently seen LAN peers from ~/.cache/hzd/known_peers.txt as fast priority hints
        auto getPeersFilePath = []() -> std::string {
            const char* home = std::getenv("HOME");
            if (!home || !home[0]) return "";
            return std::string(home) + "/.cache/hzd/known_peers.txt";
        };
        {
            std::string peersPath = getPeersFilePath();
            if (!peersPath.empty()) {
                std::ifstream pf(peersPath);
                std::string line;
                while (std::getline(pf, line)) {
                    size_t colon = line.rfind(':');
                    if (colon != std::string::npos) {
                        std::string h = line.substr(0, colon);
                        int p = std::atoi(line.substr(colon + 1).c_str());
                        addCandidate(h, p);
                    }
                }
            }
        }

        // 2) UDP multicast + broadcast discovery on port 42990
#ifndef _WIN32
        {
            int sock = ::socket(AF_INET, SOCK_DGRAM, 0);
            if (sock >= 0) {
                int reuse = 1;
                ::setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
                ::setsockopt(sock, SOL_SOCKET, SO_BROADCAST, &reuse, sizeof(reuse));
#ifdef SO_REUSEPORT
                ::setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, &reuse, sizeof(reuse));
#endif
                sockaddr_in bindAddr{};
                bindAddr.sin_family = AF_INET;
                bindAddr.sin_port = htons(42990);
                bindAddr.sin_addr.s_addr = htonl(INADDR_ANY);
                if (::bind(sock, reinterpret_cast<sockaddr*>(&bindAddr), sizeof(bindAddr)) == 0) {
                    ip_mreq mreq{};
                    ::inet_pton(AF_INET, "239.255.42.99", &mreq.imr_multiaddr);
                    mreq.imr_interface.s_addr = htonl(INADDR_ANY);
                    ::setsockopt(sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq));

                    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
                    while (true) {
                        auto now = std::chrono::steady_clock::now();
                        if (now >= deadline) break;
                        int remMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count());
                        if (remMs <= 0) break;

                        pollfd pfd{};
                        pfd.fd = sock;
                        pfd.events = POLLIN;
                        int pr = ::poll(&pfd, 1, remMs);
                        if (pr < 0 && errno == EINTR) continue;
                        if (pr <= 0) break;

                        char buf[1024];
                        sockaddr_in sender{};
                        socklen_t senderLen = sizeof(sender);
                        ssize_t n = ::recvfrom(sock, buf, sizeof(buf) - 1, 0, reinterpret_cast<sockaddr*>(&sender), &senderLen);
                        if (n <= 0) continue;
                        buf[n] = '\0';
                        std::string payload(buf, static_cast<size_t>(n));
                        if (payload.find("\"HZN1\"") == std::string::npos) continue;

                        // Extract "port":<N>
                        int port = 0;
                        size_t pPos = payload.find("\"port\"");
                        if (pPos != std::string::npos) {
                            size_t cPos = payload.find(':', pPos + 6);
                            if (cPos != std::string::npos) {
                                port = std::atoi(payload.c_str() + cPos + 1);
                            }
                        }
                        char ipStr[INET_ADDRSTRLEN] = {};
                        ::inet_ntop(AF_INET, &sender.sin_addr, ipStr, sizeof(ipStr));
                        addCandidate(ipStr, port);
                    }
                }
                ::close(sock);
            }
        }

        // 2.5) Fast parallel non-blocking TCP /24 LAN scan on port 43001 if UDP found nothing
        //      (handles WiFi routers / firewalls that block UDP multicast & broadcast)
        if (candidates.empty()) {
            const int defaultPort = 43001;
            struct ifaddrs* ifa = nullptr;
            if (::getifaddrs(&ifa) == 0 && ifa != nullptr) {
                std::vector<std::string> scanIps;
                for (struct ifaddrs* p = ifa; p != nullptr; p = p->ifa_next) {
                    if (!p->ifa_addr || p->ifa_addr->sa_family != AF_INET) continue;
                    if ((p->ifa_flags & IFF_LOOPBACK) != 0) continue;
                    if ((p->ifa_flags & IFF_UP) == 0 || (p->ifa_flags & IFF_RUNNING) == 0) continue;
                    uint32_t ipHost = ntohl(reinterpret_cast<sockaddr_in*>(p->ifa_addr)->sin_addr.s_addr);
                    uint32_t base = ipHost & 0xFFFFFF00u;
                    uint32_t selfLast = ipHost & 0xFFu;
                    for (uint32_t h = 1; h <= 254; ++h) {
                        if (h == selfLast) continue;
                        in_addr a{};
                        a.s_addr = htonl(base | h);
                        char buf[INET_ADDRSTRLEN] = {};
                        ::inet_ntop(AF_INET, &a, buf, sizeof(buf));
                        scanIps.emplace_back(buf);
                    }
                    break; // scan primary active LAN /24
                }
                ::freeifaddrs(ifa);

                const size_t batchSz = 32;
                for (size_t off = 0; off < scanIps.size(); off += batchSz) {
                    size_t endIdx = std::min(scanIps.size(), off + batchSz);
                    std::vector<pollfd> pfds;
                    std::vector<std::string> batchIps;
                    pfds.reserve(endIdx - off);
                    batchIps.reserve(endIdx - off);

                    for (size_t i = off; i < endIdx; ++i) {
                        int s = ::socket(AF_INET, SOCK_STREAM, 0);
                        if (s < 0) continue;
                        int fl = ::fcntl(s, F_GETFL, 0);
                        ::fcntl(s, F_SETFL, fl | O_NONBLOCK);

                        sockaddr_in dst{};
                        dst.sin_family = AF_INET;
                        dst.sin_port = htons(static_cast<uint16_t>(defaultPort));
                        ::inet_pton(AF_INET, scanIps[i].c_str(), &dst.sin_addr);

                        int rc = ::connect(s, reinterpret_cast<sockaddr*>(&dst), sizeof(dst));
                        if (rc == 0) {
                            addCandidate(scanIps[i], defaultPort);
                            ::close(s);
                        } else if (errno == EINPROGRESS) {
                            pfds.push_back(pollfd{ s, POLLOUT, 0 });
                            batchIps.push_back(scanIps[i]);
                        } else {
                            ::close(s);
                        }
                    }

                    if (!pfds.empty()) {
                        auto batchDeadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(350);
                        while (!pfds.empty()) {
                            auto now = std::chrono::steady_clock::now();
                            if (now >= batchDeadline) break;
                            int remMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(batchDeadline - now).count());
                            if (remMs <= 0) break;

                            int pr = ::poll(pfds.data(), static_cast<nfds_t>(pfds.size()), remMs);
                            if (pr < 0 && errno == EINTR) continue;
                            if (pr <= 0) break;

                            for (size_t i = pfds.size(); i-- > 0; ) {
                                if (pfds[i].revents == 0) continue;
                                if ((pfds[i].revents & POLLOUT) != 0) {
                                    int err = 0;
                                    socklen_t len = sizeof(err);
                                    if (::getsockopt(pfds[i].fd, SOL_SOCKET, SO_ERROR, &err, &len) == 0 && err == 0) {
                                        addCandidate(batchIps[i], defaultPort);
                                    }
                                }
                                ::close(pfds[i].fd);
                                pfds.erase(pfds.begin() + static_cast<ptrdiff_t>(i));
                                batchIps.erase(batchIps.begin() + static_cast<ptrdiff_t>(i));
                            }
                        }
                        for (const auto& pfd : pfds) {
                            ::close(pfd.fd);
                        }
                    }
                }
            }
        }
#endif

        // Also re-probe any previously known remotes so transient WiFi hiccups don't drop them
        {
            std::lock_guard<std::mutex> lock(mtx);
            for (const auto& prev : remotes) {
                addCandidate(prev.host, prev.port);
            }
        }

        // 3) TCP ping each candidate; accept matching hostArch() or any arch when workerSrc is embedded
        std::string myArch = hostArch();
        std::vector<RemoteNode> found;

#ifndef _WIN32
        for (const auto& cand : candidates) {
            int fd = connectTcpWithTimeout(cand.first, cand.second, 1200, 1500);
            if (fd < 0) continue;

            std::vector<uint8_t> req;
            writeU8(req, CMD_PING);
            std::vector<uint8_t> rep;
            bool ok = sendFrameSock(fd, req) && recvFrameSock(fd, rep);
            ::close(fd);
            if (!ok || rep.empty() || rep[0] != 1) continue;

            size_t off = 1;
            uint16_t nameLen = 0, archLen = 0;
            uint32_t cores = 1;
            uint8_t hasGpu = 0;
            if (!readU16(rep.data(), rep.size(), off, nameLen) || off + nameLen > rep.size()) continue;
            std::string name(reinterpret_cast<const char*>(rep.data() + off), nameLen);
            off += nameLen;
            if (!readU16(rep.data(), rep.size(), off, archLen) || off + archLen > rep.size()) continue;
            std::string arch(reinterpret_cast<const char*>(rep.data() + off), archLen);
            off += archLen;
            if (!readU32(rep.data(), rep.size(), off, cores)) continue;
            if (!readU8(rep.data(), rep.size(), off, hasGpu)) continue;
            std::string gpuName;
            uint16_t gpuNameLen = 0;
            if (off + 2 <= rep.size() && readU16(rep.data(), rep.size(), off, gpuNameLen) && off + gpuNameLen <= rep.size()) {
                gpuName.assign(reinterpret_cast<const char*>(rep.data() + off), gpuNameLen);
                off += gpuNameLen;
            }

            if (arch != myArch && workerSrc.empty()) continue;

            RemoteNode node;
            node.host = cand.first;
            node.port = cand.second;
            node.name = name;
            node.arch = arch;
            node.cores = static_cast<int>(cores);
            node.hasGpu = (hasGpu != 0);
            node.gpuName = gpuName;
            node.binSynced = false;
            found.push_back(std::move(node));
        }
#endif

        // Persist discovered LAN peers for instant reconnection on future runs
        if (!found.empty()) {
            std::string peersPath = getPeersFilePath();
            if (!peersPath.empty()) {
                std::ofstream pf(peersPath, std::ios::trunc);
                for (const auto& n : found) {
                    if (n.host != "127.0.0.1") {
                        pf << n.host << ":" << n.port << "\n";
                    }
                }
            }
        }

        std::lock_guard<std::mutex> lock(mtx);
        remotes = std::move(found);
        discovered = true;
        if (std::getenv("HZ_DFOR_DEBUG")) {
            std::cerr << "[dfor] discover: candidates=" << candidates.size()
                      << " remotes=" << remotes.size() << "\n";
        }
        return static_cast<int32_t>(remotes.size()) + (localEnabled ? 1 : 0);
    }

    bool ensureSelfBinaryLoaded() {
        if (!selfHash.empty() && !selfBin.empty()) return true;
        if (!readSelfBinary(selfBin) || selfBin.empty()) return false;
        selfHash = sha256Hex(selfBin.data(), selfBin.size());
        return true;
    }

    bool ensureBinarySynced(RemoteNode& node) {
#ifdef _WIN32
        (void)node;
        return false;
#else
        const char* forceSrc = std::getenv("HZ_DFOR_FORCE_SRC");
        bool useSrc = (node.arch != hostArch()) || (forceSrc && std::string(forceSrc) == "1");

        if (useSrc) {
            if (workerSrc.empty() || workerSrcHash.empty()) return false;
            node.activeHash = workerSrcHash;
            if (node.binSynced) return true;

            int fd = connectTcpWithTimeout(node.host, node.port, 1500, 60000);
            if (fd < 0) return false;

            // CMD_HAS_BIN(workerSrcHash)
            std::vector<uint8_t> req;
            writeU8(req, CMD_HAS_BIN);
            writeU16(req, static_cast<uint16_t>(workerSrcHash.size()));
            req.insert(req.end(), workerSrcHash.begin(), workerSrcHash.end());

            std::vector<uint8_t> rep;
            if (!sendFrameSock(fd, req) || !recvFrameSock(fd, rep) || rep.empty()) {
                ::close(fd);
                return false;
            }

            if (rep[0] == 1) {
                ::close(fd);
                node.binSynced = true;
                return true;
            }

            // CMD_PUT_SRC: [uint16 hashLen][workerSrcHash][uint64 srcLen][workerSrc bytes]
            std::vector<uint8_t> putReq;
            putReq.reserve(1 + 2 + workerSrcHash.size() + 8 + workerSrc.size());
            writeU8(putReq, CMD_PUT_SRC);
            writeU16(putReq, static_cast<uint16_t>(workerSrcHash.size()));
            putReq.insert(putReq.end(), workerSrcHash.begin(), workerSrcHash.end());
            writeU64(putReq, static_cast<uint64_t>(workerSrc.size()));
            putReq.insert(putReq.end(), workerSrc.begin(), workerSrc.end());

            rep.clear();
            bool ok = sendFrameSock(fd, putReq) && recvFrameSock(fd, rep) && !rep.empty() && rep[0] == 1;
            ::close(fd);
            if (ok) node.binSynced = true;
            return ok;
        }

        if (!ensureSelfBinaryLoaded()) return false;
        node.activeHash = selfHash;
        if (node.binSynced) return true;

        int fd = connectTcpWithTimeout(node.host, node.port, 1000, 15000);
        if (fd < 0) return false;

        // CMD_HAS_BIN
        std::vector<uint8_t> req;
        writeU8(req, CMD_HAS_BIN);
        writeU16(req, static_cast<uint16_t>(selfHash.size()));
        req.insert(req.end(), selfHash.begin(), selfHash.end());

        std::vector<uint8_t> rep;
        if (!sendFrameSock(fd, req) || !recvFrameSock(fd, rep) || rep.empty()) {
            ::close(fd);
            return false;
        }

        if (rep[0] == 1) {
            ::close(fd);
            node.binSynced = true;
            return true;
        }

        // CMD_PUT_BIN
        std::vector<uint8_t> putReq;
        putReq.reserve(1 + 2 + selfHash.size() + 8 + selfBin.size());
        writeU8(putReq, CMD_PUT_BIN);
        writeU16(putReq, static_cast<uint16_t>(selfHash.size()));
        putReq.insert(putReq.end(), selfHash.begin(), selfHash.end());
        writeU64(putReq, static_cast<uint64_t>(selfBin.size()));
        putReq.insert(putReq.end(), selfBin.begin(), selfBin.end());

        rep.clear();
        bool ok = sendFrameSock(fd, putReq) && recvFrameSock(fd, rep) && !rep.empty() && rep[0] == 1;
        ::close(fd);
        if (ok) node.binSynced = true;
        return ok;
#endif
    }

    bool execRemoteChunkOnSock(int fd, const std::string& binHash, const std::string& kernelId, int32_t cStart, int32_t cEnd,
                               std::vector<DforArg>& args, std::mutex& mergeMtx,
                               std::atomic<int>* chunkState = nullptr, bool* didMerge = nullptr) {
        if (didMerge) *didMerge = false;
#ifdef _WIN32
        (void)fd; (void)binHash; (void)kernelId; (void)cStart; (void)cEnd; (void)args; (void)mergeMtx; (void)chunkState;
        return false;
#else
        std::vector<uint8_t> req;
        req.reserve(64 + kernelId.size() + binHash.size());
        writeU8(req, CMD_EXEC_CHUNK);
        writeU16(req, static_cast<uint16_t>(binHash.size()));
        req.insert(req.end(), binHash.begin(), binHash.end());

        // Worker payload: [uint16 kernelIdLen][kernelId][int32 start][int32 end][uint32 numArgs]
        writeU16(req, static_cast<uint16_t>(kernelId.size()));
        req.insert(req.end(), kernelId.begin(), kernelId.end());
        writeI32(req, cStart);
        writeI32(req, cEnd);
        writeU32(req, static_cast<uint32_t>(args.size()));

        for (const auto& a : args) {
            uint8_t flags = (a.writeBack ? 0x01u : 0x00u) | (a.readOnly ? 0x02u : 0x00u);
            writeU8(req, a.kind);
            writeU8(req, flags);
            writeU32(req, a.elemSize);

            if (a.kind == 0) {
                writeU8(req, 1);
                writeU64(req, static_cast<uint64_t>(a.bytes));
                req.insert(req.end(), a.storage, a.storage + a.bytes);
            } else if (a.kind == 2) {
                writeU8(req, 1);
                writeU64(req, static_cast<uint64_t>(a.strVal.size()));
                req.insert(req.end(), a.strVal.begin(), a.strVal.end());
            } else {
                // kind == 1 (buffer): skip uploading write-only buffers
                bool sendBytes = !(a.writeBack && !a.readOnly) && a.bytes > 0 && a.data != nullptr;
                writeU8(req, sendBytes ? 1 : 0);
                writeU64(req, static_cast<uint64_t>(a.bytes));
                if (sendBytes) {
                    const uint8_t* ptr = static_cast<const uint8_t*>(a.data);
                    size_t oldSz = req.size();
                    req.resize(oldSz + a.bytes);
                    std::memcpy(req.data() + oldSz, ptr, a.bytes);
                }
            }
        }

        std::vector<uint8_t> rep;
        if (!sendFrameSock(fd, req) || !recvFrameSock(fd, rep)) {
            return false;
        }
        if (rep.empty() || rep[0] != 1) {
            return false;
        }

        size_t off = 1;
        uint32_t numWriteBacks = 0;
        if (!readU32(rep.data(), rep.size(), off, numWriteBacks)) {
            return false;
        }

        std::lock_guard<std::mutex> lock(mergeMtx);
        if (chunkState) {
            int expected = 1; // IN_FLIGHT_REMOTE
            if (!chunkState->compare_exchange_strong(expected, 2, std::memory_order_acq_rel)) {
                // Local speculative tail-stealer already claimed or finished this chunk: discard reply safely
                return true;
            }
        }

        for (uint32_t w = 0; w < numWriteBacks; ++w) {
            uint32_t argIdx = 0;
            uint64_t byteOffset = 0;
            uint64_t dirtyLen = 0;
            if (!readU32(rep.data(), rep.size(), off, argIdx) ||
                !readU64(rep.data(), rep.size(), off, byteOffset) ||
                !readU64(rep.data(), rep.size(), off, dirtyLen)) {
                return false;
            }
            if (off + dirtyLen > rep.size()) return false;
            if (dirtyLen > 0 && argIdx < args.size() && args[argIdx].kind == 1 && args[argIdx].data != nullptr) {
                if (byteOffset + dirtyLen <= args[argIdx].bytes) {
                    std::memcpy(static_cast<uint8_t*>(args[argIdx].data) + byteOffset,
                                rep.data() + off,
                                static_cast<size_t>(dirtyLen));
                }
            }
            off += static_cast<size_t>(dirtyLen);
        }

        if (didMerge) *didMerge = true;
        return true;
#endif
    }

    bool execRemoteChunk(const RemoteNode& node, const std::string& kernelId, int32_t cStart, int32_t cEnd,
                         std::vector<DforArg>& args, std::mutex& mergeMtx) {
#ifdef _WIN32
        (void)node; (void)kernelId; (void)cStart; (void)cEnd; (void)args; (void)mergeMtx;
        return false;
#else
        int fd = connectTcpWithTimeout(node.host, node.port, 1000, 30000);
        if (fd < 0) return false;
        const std::string& binHash = node.activeHash.empty() ? selfHash : node.activeHash;
        bool ok = execRemoteChunkOnSock(fd, binHash, kernelId, cStart, cEnd, args, mergeMtx);
        ::close(fd);
        return ok;
#endif
    }

    void dispatch(const std::string& kernelId, int32_t start, int32_t end,
                  std::vector<DforArg> args,
                  std::function<void(int32_t, int32_t)> localRangeFn,
                  int32_t chunkOverride = 0) {
        if (end <= start) return;

        auto fillOwners = [&](int32_t cStart, int32_t cEnd, int32_t ownerId) {
            if (!boundOwners) return;
            for (int32_t r = cStart; r < cEnd; ++r) {
                if (r >= 0 && static_cast<size_t>(r) < boundOwners->size()) {
                    (*boundOwners)[static_cast<size_t>(r)] = ownerId;
                }
            }
        };

        if (!distributedEnabled) {
            localRangeFn(start, end);
            fillOwners(start, end, 0);
            std::lock_guard<std::mutex> lock(mtx);
            lastStatsStr = "local: 1 chunk";
            return;
        }

        if (!discovered) {
            discover();
        }

        bool useLocal = localEnabled;
        if (const char* envLocal = std::getenv("HZ_DFOR_LOCAL")) {
            std::string val(envLocal);
            if (val == "0" || val == "false") {
                useLocal = false;
            }
        }

        if (remotes.empty()) {
            localRangeFn(start, end);
            fillOwners(start, end, 0);
            std::lock_guard<std::mutex> lock(mtx);
            lastStatsStr = "local: 1 chunk";
            return;
        }

        // Cache self binary + SHA-256 once per process (fast in-memory read on subsequent dfor calls)
        if (selfHash.empty()) {
            if (readSelfBinary(selfBin) && !selfBin.empty()) {
                selfHash = sha256Hex(selfBin.data(), selfBin.size());
            } else if (workerSrc.empty()) {
                localRangeFn(start, end);
                fillOwners(start, end, 0);
                std::lock_guard<std::mutex> lock(mtx);
                lastStatsStr = "local: 1 chunk";
                return;
            }
        }

        std::vector<RemoteNode> activeRemotes = remotes;
        int32_t totalWorkers = static_cast<int32_t>(activeRemotes.size()) + (useLocal ? 1 : 0);
        int32_t effChunk = chunkOverride > 0 ? chunkOverride : chunkSize;
        int32_t step = effChunk > 0
            ? effChunk
            : std::max<int32_t>(1, (end - start) / std::max<int32_t>(1, totalWorkers * 4));

        std::vector<std::pair<int32_t, int32_t>> chunks;
        for (int32_t c = start; c < end; c += step) {
            int32_t cEnd = std::min<int32_t>(end, c + step);
            chunks.emplace_back(c, cEnd);
        }
        const size_t totalChunks = chunks.size();
        // Chunk states: 0 = PENDING, 1 = IN_FLIGHT_REMOTE, 2 = DONE, 3 = STOLEN_LOCAL
        std::vector<std::atomic<int>> chunkStates(totalChunks);
        for (size_t i = 0; i < totalChunks; ++i) {
            chunkStates[i].store(0, std::memory_order_relaxed);
        }

        std::atomic<size_t> completedChunks{0};
        std::atomic<bool> allDone{false};
        std::mutex& mergeMtx = dispatchMergeMtx;
        std::mutex sockMtx;
        std::vector<int> activeFds(activeRemotes.size(), -1);
        std::vector<int32_t> chunksDone(activeRemotes.size() + 1, 0);
        std::vector<int32_t> stolenCount(1, 0);

        auto cancelAllRemoteSockets = [&]() {
            allDone.store(true, std::memory_order_release);
#ifndef _WIN32
            std::lock_guard<std::mutex> sl(sockMtx);
            for (int fd : activeFds) {
                if (fd >= 0) {
                    ::shutdown(fd, SHUT_RDWR);
                }
            }
#endif
        };

        auto markCompleted = [&]() {
            if (completedChunks.fetch_add(1, std::memory_order_acq_rel) + 1 >= totalChunks) {
                cancelAllRemoteSockets();
            }
        };

        std::atomic<bool>* parentAbort = Horizon::System::current_abort_flag;
        auto isAborted = [&]() -> bool {
            return allDone.load(std::memory_order_acquire) ||
                   (parentAbort && parentAbort->load(std::memory_order_relaxed));
        };

        std::vector<std::thread> threads;

        // Remote worker threads (nodeIdx = 1..R): sync binary in parallel & steal PENDING chunks
        for (size_t idx = 0; idx < activeRemotes.size(); ++idx) {
            const int32_t nodeIdx = static_cast<int32_t>(idx + 1);
            threads.emplace_back([&, idx, nodeIdx]() {
#ifndef _WIN32
                if (isAborted()) return;
                if (!ensureBinarySynced(activeRemotes[idx])) return;
                if (isAborted()) return;

                int fd = connectTcpWithTimeout(activeRemotes[idx].host, activeRemotes[idx].port, 1500, 30000);
                if (fd < 0) return;
                {
                    std::lock_guard<std::mutex> sl(sockMtx);
                    if (isAborted()) {
                        ::close(fd);
                        return;
                    }
                    activeFds[idx] = fd;
                }

                while (!isAborted()) {
                    size_t claimed = totalChunks;
                    for (size_t i = 0; i < totalChunks; ++i) {
                        int expected = 0; // PENDING
                        if (chunkStates[i].compare_exchange_strong(expected, 1, std::memory_order_acq_rel)) {
                            claimed = i;
                            break;
                        }
                    }
                    if (claimed == totalChunks) break;

                    bool didMerge = false;
                    bool ok = execRemoteChunkOnSock(
                        fd, activeRemotes[idx].activeHash, kernelId, chunks[claimed].first, chunks[claimed].second,
                        args, mergeMtx, &chunkStates[claimed], &didMerge);
                    if (!ok) {
                        // Fault tolerance: revert IN_FLIGHT_REMOTE -> PENDING if not already stolen/done
                        int expected = 1;
                        chunkStates[claimed].compare_exchange_strong(expected, 0, std::memory_order_acq_rel);
                        break;
                    }

                    if (didMerge) {
                        {
                            std::lock_guard<std::mutex> ml(mergeMtx);
                            chunksDone[static_cast<size_t>(nodeIdx)]++;
                            fillOwners(chunks[claimed].first, chunks[claimed].second, nodeIdx);
                        }
                        markCompleted();
                    }
                }

                {
                    std::lock_guard<std::mutex> sl(sockMtx);
                    activeFds[idx] = -1;
                }
                ::close(fd);
#endif
            });
        }

        // Local worker thread (nodeIdx = 0): runs PENDING chunks first, then speculatively steals IN_FLIGHT_REMOTE tails!
        if (useLocal) {
            threads.emplace_back([&]() {
                Horizon::System::current_abort_flag = parentAbort;
                while (!isAborted()) {
                    size_t claimed = totalChunks;
                    bool wasSpeculative = false;

                    // 1) Prefer unclaimed PENDING chunks
                    for (size_t i = 0; i < totalChunks; ++i) {
                        int expected = 0;
                        if (chunkStates[i].compare_exchange_strong(expected, 3, std::memory_order_acq_rel)) {
                            claimed = i;
                            break;
                        }
                    }

                    // 2) Speculative Tail-Stealing: if queue is empty, steal any slow IN_FLIGHT_REMOTE chunk!
                    if (claimed == totalChunks) {
                        for (size_t i = 0; i < totalChunks; ++i) {
                            int expected = 1;
                            if (chunkStates[i].compare_exchange_strong(expected, 3, std::memory_order_acq_rel)) {
                                claimed = i;
                                wasSpeculative = true;
                                break;
                            }
                        }
                    }

                    if (claimed == totalChunks) break;

                    localRangeFn(chunks[claimed].first, chunks[claimed].second);
                    chunkStates[claimed].store(2, std::memory_order_release);
                    {
                        std::lock_guard<std::mutex> ml(mergeMtx);
                        chunksDone[0]++;
                        if (wasSpeculative) stolenCount[0]++;
                        fillOwners(chunks[claimed].first, chunks[claimed].second, 0);
                    }
                    markCompleted();
                }
                Horizon::System::current_abort_flag = nullptr;
            });
        }

        for (auto& t : threads) {
            if (t.joinable()) t.join();
        }

        // Persist updated binSynced flags and activeHash back to remotes
        for (size_t i = 0; i < activeRemotes.size() && i < remotes.size(); ++i) {
            if (activeRemotes[i].binSynced) {
                remotes[i].binSynced = true;
                remotes[i].activeHash = activeRemotes[i].activeHash;
            }
        }

        // Drain any remaining unfinished chunks locally (e.g. if local was disabled and all remotes failed),
        // unless the parent async task was cancelled.
        if (!isAborted()) {
            for (size_t i = 0; i < totalChunks; ++i) {
                if (isAborted()) break;
                if (chunkStates[i].load(std::memory_order_acquire) != 2) {
                    localRangeFn(chunks[i].first, chunks[i].second);
                    chunkStates[i].store(2, std::memory_order_release);
                    chunksDone[0]++;
                    fillOwners(chunks[i].first, chunks[i].second, 0);
                }
            }
        }

        std::ostringstream stats;
        bool first = true;
        if (chunksDone[0] > 0 || useLocal) {
            stats << "local: " << chunksDone[0] << " chunks";
            if (stolenCount[0] > 0) {
                stats << " (" << stolenCount[0] << " stolen)";
            }
            first = false;
        }
        for (size_t idx = 0; idx < activeRemotes.size(); ++idx) {
            if (!first) stats << " | ";
            stats << activeRemotes[idx].name << ": " << chunksDone[idx + 1] << " chunks";
            first = false;
        }

        std::lock_guard<std::mutex> lock(mtx);
        lastStatsStr = stats.str();
    }

    int32_t localCores() const {
        unsigned int c = std::thread::hardware_concurrency();
        return c > 0 ? static_cast<int32_t>(c) : 1;
    }

    int32_t totalCores() {
        std::lock_guard<std::mutex> lock(mtx);
        int32_t total = localEnabled ? localCores() : 0;
        for (const auto& r : remotes) {
            total += std::max(1, r.cores);
        }
        return total;
    }

    int32_t totalGpus() {
        std::lock_guard<std::mutex> lock(mtx);
        int32_t total = (localEnabled && detectLocalGpu()) ? 1 : 0;
        for (const auto& r : remotes) {
            if (r.hasGpu) total += 1;
        }
        return total;
    }

    int32_t nodeCount() {
        std::lock_guard<std::mutex> lock(mtx);
        return static_cast<int32_t>(remotes.size()) + (localEnabled ? 1 : 0);
    }

    int32_t remoteCount() {
        std::lock_guard<std::mutex> lock(mtx);
        return static_cast<int32_t>(remotes.size());
    }

    std::string summary() {
        std::lock_guard<std::mutex> lock(mtx);
        int32_t nodes = static_cast<int32_t>(remotes.size()) + (localEnabled ? 1 : 0);
        int32_t cores = localEnabled ? localCores() : 0;
        int32_t gpus = (localEnabled && detectLocalGpu()) ? 1 : 0;
        for (const auto& r : remotes) {
            cores += std::max(1, r.cores);
            if (r.hasGpu) gpus += 1;
        }

        std::ostringstream oss;
        oss << nodes << (nodes == 1 ? " node" : " nodes")
            << " | " << cores << (cores == 1 ? " core" : " cores")
            << " | " << gpus << (gpus == 1 ? " GPU" : " GPUs")
            << " (";
        const std::string myArch = hostArch();
        bool first = true;
        if (localEnabled) {
            oss << "local " << localCores() << "c";
            first = false;
        }
        for (const auto& r : remotes) {
            if (!first) oss << " + ";
            oss << r.name << " " << std::max(1, r.cores) << "c";
            if (!r.arch.empty() && r.arch != myArch) {
                size_t dash = r.arch.find('-');
                size_t myDash = myArch.find('-');
                bool sameOs = (dash != std::string::npos && myDash != std::string::npos &&
                               r.arch.compare(0, dash, myArch, 0, myDash) == 0);
                oss << "/" << (sameOs ? r.arch.substr(dash + 1) : r.arch);
            }
            if (!r.gpuName.empty()) {
                oss << " [" << r.gpuName << "]";
            }
            first = false;
        }
        oss << ")";
        return oss.str();
    }
};

} // namespace Distributed

// ─── Horizon::Cluster Public API ─────────────────────────────────────────────

namespace Cluster {

inline int32_t discover(int32_t timeoutMs = 550) {
    return Distributed::DforRunner::instance().discover(timeoutMs);
}

inline int32_t nodeCount() {
    return Distributed::DforRunner::instance().nodeCount();
}

inline int32_t remoteCount() {
    return Distributed::DforRunner::instance().remoteCount();
}

inline int32_t totalCores() {
    return Distributed::DforRunner::instance().totalCores();
}

inline int32_t totalGpus() {
    return Distributed::DforRunner::instance().totalGpus();
}

inline std::string summary() {
    return Distributed::DforRunner::instance().summary();
}

inline void setChunkSize(int32_t size) {
    auto& r = Distributed::DforRunner::instance();
    std::lock_guard<std::mutex> lock(r.mtx);
    r.chunkSize = size;
}

inline void setLocalEnabled(bool enabled) {
    auto& r = Distributed::DforRunner::instance();
    std::lock_guard<std::mutex> lock(r.mtx);
    r.localEnabled = enabled;
}

inline void setDistributedEnabled(bool enabled) {
    auto& r = Distributed::DforRunner::instance();
    std::lock_guard<std::mutex> lock(r.mtx);
    r.distributedEnabled = enabled;
}

inline void bindRowOwners(Horizon::HorizonList<int32_t>& owners) {
    auto& r = Distributed::DforRunner::instance();
    std::lock_guard<std::mutex> lock(r.mtx);
    r.boundOwners = &owners;
}

inline std::string lastStats() {
    auto& r = Distributed::DforRunner::instance();
    std::lock_guard<std::mutex> lock(r.mtx);
    return r.lastStatsStr;
}

} // namespace Cluster
} // namespace Horizon
