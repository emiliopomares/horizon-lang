#pragma once

#include "horizon_runtime.hpp"

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
#include <unordered_map>
#include <mutex>
#include <iostream>
#include <cstdlib>
#include <algorithm>
#include <cctype>
#include <utility>

#ifdef _WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#endif

#ifdef __APPLE__
#include <objc/runtime.h>
#include <objc/message.h>
#endif

namespace Horizon {
namespace GPU {

struct KernelArg {
    bool isBuffer = false;
    void* data = nullptr;
    size_t bytes = 0;
    bool readOnly = true;
    bool writeBack = false;
    uint8_t storage[16] = {};

    KernelArg() = default;

    KernelArg(const KernelArg& other)
        : isBuffer(other.isBuffer)
        , data(other.isBuffer ? other.data : (other.data ? storage : nullptr))
        , bytes(other.bytes)
        , readOnly(other.readOnly)
        , writeBack(other.writeBack) {
        std::memcpy(storage, other.storage, sizeof(storage));
    }

    KernelArg& operator=(const KernelArg& other) {
        if (this != &other) {
            isBuffer = other.isBuffer;
            bytes = other.bytes;
            readOnly = other.readOnly;
            writeBack = other.writeBack;
            std::memcpy(storage, other.storage, sizeof(storage));
            data = other.isBuffer ? other.data : (other.data ? storage : nullptr);
        }
        return *this;
    }

    KernelArg(KernelArg&& other) noexcept
        : KernelArg(static_cast<const KernelArg&>(other)) {}

    KernelArg& operator=(KernelArg&& other) noexcept {
        return (*this = static_cast<const KernelArg&>(other));
    }

    template<typename T>
    static KernelArg buffer(Horizon::HorizonList<T>& list, bool readOnly, bool writeBack) {
        KernelArg arg;
        arg.isBuffer = true;
        arg.data = static_cast<void*>(list.data());
        arg.bytes = list.size() * sizeof(T);
        arg.readOnly = readOnly;
        arg.writeBack = writeBack;
        return arg;
    }

    template<typename T>
    static KernelArg scalar(const T& val) {
        static_assert(sizeof(T) <= sizeof(storage), "KernelArg scalar exceeds 16-byte inline storage");
        KernelArg arg;
        arg.isBuffer = false;
        arg.bytes = sizeof(T);
        std::memcpy(arg.storage, &val, sizeof(T));
        arg.data = arg.storage;
        return arg;
    }
};

struct KernelSources {
    const char* id;
    const char* openclSrc;
    const char* cudaSrc;
    const char* metalSrc;
};

namespace detail {

inline void* loadLibrary(const char* const* names, size_t count) {
    for (size_t i = 0; i < count; ++i) {
        if (!names[i]) continue;
#ifdef _WIN32
        HMODULE h = ::LoadLibraryA(names[i]);
        if (h) return reinterpret_cast<void*>(h);
#else
        void* h = ::dlopen(names[i], RTLD_NOW | RTLD_LOCAL);
        if (h) return h;
#endif
    }
    return nullptr;
}

inline void closeLibrary(void* handle) {
    if (!handle) return;
#ifdef _WIN32
    ::FreeLibrary(reinterpret_cast<HMODULE>(handle));
#else
    ::dlclose(handle);
#endif
}

template<typename Fn>
inline bool loadSymbol(void* handle, const char* name, Fn& out) {
    if (!handle || !name) return false;
#ifdef _WIN32
    FARPROC sym = ::GetProcAddress(reinterpret_cast<HMODULE>(handle), name);
#else
    void* sym = ::dlsym(handle, name);
#endif
    if (!sym) return false;
    out = reinterpret_cast<Fn>(sym);
    return true;
}

inline std::string toLowerAscii(std::string s) {
    for (char& c : s) {
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return s;
}

inline std::string trimNulls(const char* buf, size_t maxLen) {
    if (!buf || maxLen == 0) return {};
    size_t len = 0;
    while (len < maxLen && buf[len] != '\0') ++len;
    return std::string(buf, len);
}

} // namespace detail

// ---------------------------------------------------------------------------
// OpenCL dynamic C ABI backend
// ---------------------------------------------------------------------------

class OpenCLBackend {
public:
    using cl_int = int32_t;
    using cl_uint = uint32_t;
    using cl_ulong = uint64_t;
    using cl_bool = cl_uint;
    using cl_bitfield = cl_ulong;
    using cl_device_type = cl_bitfield;
    using cl_mem_flags = cl_bitfield;
    using cl_platform_id = struct _cl_platform_id*;
    using cl_device_id = struct _cl_device_id*;
    using cl_context = struct _cl_context*;
    using cl_command_queue = struct _cl_command_queue*;
    using cl_program = struct _cl_program*;
    using cl_kernel = struct _cl_kernel*;
    using cl_mem = struct _cl_mem*;
    using cl_event = struct _cl_event*;
    using cl_context_properties = intptr_t;
    using cl_command_queue_properties = cl_bitfield;
    using cl_queue_properties = cl_ulong;
    using cl_device_info = cl_uint;
    using cl_program_build_info = cl_uint;

    static constexpr cl_int CL_SUCCESS = 0;
    static constexpr cl_bool CL_FALSE = 0;
    static constexpr cl_bool CL_TRUE = 1;
    static constexpr cl_mem_flags CL_MEM_READ_WRITE = (1ULL << 0);
    static constexpr cl_mem_flags CL_MEM_WRITE_ONLY = (1ULL << 1);
    static constexpr cl_mem_flags CL_MEM_READ_ONLY = (1ULL << 2);
    static constexpr cl_mem_flags CL_MEM_COPY_HOST_PTR = (1ULL << 5);
    static constexpr cl_device_type CL_DEVICE_TYPE_GPU = (1ULL << 2);
    static constexpr cl_device_type CL_DEVICE_TYPE_ALL = 0xFFFFFFFFULL;
    static constexpr cl_device_info CL_DEVICE_NAME = 0x102B;
    static constexpr cl_program_build_info CL_PROGRAM_BUILD_LOG = 0x1183;

#ifdef _WIN32
#define HZ_CL_API __stdcall
#else
#define HZ_CL_API
#endif

    using PfnGetPlatformIDs = cl_int (HZ_CL_API *)(cl_uint, cl_platform_id*, cl_uint*);
    using PfnGetDeviceIDs = cl_int (HZ_CL_API *)(cl_platform_id, cl_device_type, cl_uint, cl_device_id*, cl_uint*);
    using PfnGetDeviceInfo = cl_int (HZ_CL_API *)(cl_device_id, cl_device_info, size_t, void*, size_t*);
    using PfnCreateContext = cl_context (HZ_CL_API *)(const cl_context_properties*, cl_uint, const cl_device_id*, void (HZ_CL_API *)(const char*, const void*, size_t, void*), void*, cl_int*);
    using PfnCreateCommandQueue = cl_command_queue (HZ_CL_API *)(cl_context, cl_device_id, cl_command_queue_properties, cl_int*);
    using PfnCreateCommandQueueWithProperties = cl_command_queue (HZ_CL_API *)(cl_context, cl_device_id, const cl_queue_properties*, cl_int*);
    using PfnCreateProgramWithSource = cl_program (HZ_CL_API *)(cl_context, cl_uint, const char**, const size_t*, cl_int*);
    using PfnBuildProgram = cl_int (HZ_CL_API *)(cl_program, cl_uint, const cl_device_id*, const char*, void (HZ_CL_API *)(cl_program, void*), void*);
    using PfnGetProgramBuildInfo = cl_int (HZ_CL_API *)(cl_program, cl_device_id, cl_program_build_info, size_t, void*, size_t*);
    using PfnCreateKernel = cl_kernel (HZ_CL_API *)(cl_program, const char*, cl_int*);
    using PfnCreateBuffer = cl_mem (HZ_CL_API *)(cl_context, cl_mem_flags, size_t, void*, cl_int*);
    using PfnSetKernelArg = cl_int (HZ_CL_API *)(cl_kernel, cl_uint, size_t, const void*);
    using PfnEnqueueNDRangeKernel = cl_int (HZ_CL_API *)(cl_command_queue, cl_kernel, cl_uint, const size_t*, const size_t*, const size_t*, cl_uint, const cl_event*, cl_event*);
    using PfnEnqueueReadBuffer = cl_int (HZ_CL_API *)(cl_command_queue, cl_mem, cl_bool, size_t, size_t, void*, cl_uint, const cl_event*, cl_event*);
    using PfnFinish = cl_int (HZ_CL_API *)(cl_command_queue);
    using PfnReleaseMemObject = cl_int (HZ_CL_API *)(cl_mem);
    using PfnReleaseKernel = cl_int (HZ_CL_API *)(cl_kernel);
    using PfnReleaseProgram = cl_int (HZ_CL_API *)(cl_program);
    using PfnReleaseCommandQueue = cl_int (HZ_CL_API *)(cl_command_queue);
    using PfnReleaseContext = cl_int (HZ_CL_API *)(cl_context);

#undef HZ_CL_API

    bool available = false;
    std::string deviceName;

    OpenCLBackend() = default;
    OpenCLBackend(const OpenCLBackend&) = delete;
    OpenCLBackend& operator=(const OpenCLBackend&) = delete;

    ~OpenCLBackend() {
        cleanup();
    }

    bool init() {
        if (available) return true;

#ifdef _WIN32
        const char* libs[] = { "OpenCL.dll" };
#elif defined(__APPLE__)
        const char* libs[] = { "/System/Library/Frameworks/OpenCL.framework/OpenCL" };
#else
        const char* libs[] = { "libOpenCL.so.1", "libOpenCL.so" };
#endif
        libHandle = detail::loadLibrary(libs, sizeof(libs) / sizeof(libs[0]));
        if (!libHandle) return false;

        bool ok =
            detail::loadSymbol(libHandle, "clGetPlatformIDs", fnGetPlatformIDs) &&
            detail::loadSymbol(libHandle, "clGetDeviceIDs", fnGetDeviceIDs) &&
            detail::loadSymbol(libHandle, "clGetDeviceInfo", fnGetDeviceInfo) &&
            detail::loadSymbol(libHandle, "clCreateContext", fnCreateContext) &&
            detail::loadSymbol(libHandle, "clCreateProgramWithSource", fnCreateProgramWithSource) &&
            detail::loadSymbol(libHandle, "clBuildProgram", fnBuildProgram) &&
            detail::loadSymbol(libHandle, "clGetProgramBuildInfo", fnGetProgramBuildInfo) &&
            detail::loadSymbol(libHandle, "clCreateKernel", fnCreateKernel) &&
            detail::loadSymbol(libHandle, "clCreateBuffer", fnCreateBuffer) &&
            detail::loadSymbol(libHandle, "clSetKernelArg", fnSetKernelArg) &&
            detail::loadSymbol(libHandle, "clEnqueueNDRangeKernel", fnEnqueueNDRangeKernel) &&
            detail::loadSymbol(libHandle, "clEnqueueReadBuffer", fnEnqueueReadBuffer) &&
            detail::loadSymbol(libHandle, "clFinish", fnFinish) &&
            detail::loadSymbol(libHandle, "clReleaseMemObject", fnReleaseMemObject) &&
            detail::loadSymbol(libHandle, "clReleaseKernel", fnReleaseKernel) &&
            detail::loadSymbol(libHandle, "clReleaseProgram", fnReleaseProgram) &&
            detail::loadSymbol(libHandle, "clReleaseCommandQueue", fnReleaseCommandQueue) &&
            detail::loadSymbol(libHandle, "clReleaseContext", fnReleaseContext);

        detail::loadSymbol(libHandle, "clCreateCommandQueue", fnCreateCommandQueue);
        detail::loadSymbol(libHandle, "clCreateCommandQueueWithProperties", fnCreateCommandQueueWithProperties);

        if (!ok || (!fnCreateCommandQueue && !fnCreateCommandQueueWithProperties)) {
            cleanup();
            return false;
        }

        cl_uint numPlatforms = 0;
        if (fnGetPlatformIDs(0, nullptr, &numPlatforms) != CL_SUCCESS || numPlatforms == 0) {
            cleanup();
            return false;
        }

        std::vector<cl_platform_id> platforms(numPlatforms);
        if (fnGetPlatformIDs(numPlatforms, platforms.data(), nullptr) != CL_SUCCESS) {
            cleanup();
            return false;
        }

        auto pickDevice = [&](cl_device_type type) -> cl_device_id {
            for (cl_platform_id plat : platforms) {
                cl_uint numDevs = 0;
                if (fnGetDeviceIDs(plat, type, 0, nullptr, &numDevs) == CL_SUCCESS && numDevs > 0) {
                    cl_device_id dev = nullptr;
                    if (fnGetDeviceIDs(plat, type, 1, &dev, nullptr) == CL_SUCCESS && dev) {
                        return dev;
                    }
                }
            }
            return nullptr;
        };

        device = pickDevice(CL_DEVICE_TYPE_GPU);
        if (!device) {
            device = pickDevice(CL_DEVICE_TYPE_ALL);
        }
        if (!device) {
            cleanup();
            return false;
        }

        size_t nameLen = 0;
        if (fnGetDeviceInfo(device, CL_DEVICE_NAME, 0, nullptr, &nameLen) == CL_SUCCESS && nameLen > 0) {
            std::vector<char> buf(nameLen, '\0');
            if (fnGetDeviceInfo(device, CL_DEVICE_NAME, nameLen, buf.data(), nullptr) == CL_SUCCESS) {
                deviceName = detail::trimNulls(buf.data(), buf.size());
            }
        }
        if (deviceName.empty()) {
            deviceName = "OpenCL Device";
        }

        cl_int err = CL_SUCCESS;
        context = fnCreateContext(nullptr, 1, &device, nullptr, nullptr, &err);
        if (!context || err != CL_SUCCESS) {
            cleanup();
            return false;
        }

        if (fnCreateCommandQueue) {
            queue = fnCreateCommandQueue(context, device, 0, &err);
        }
        if ((!queue || err != CL_SUCCESS) && fnCreateCommandQueueWithProperties) {
            queue = fnCreateCommandQueueWithProperties(context, device, nullptr, &err);
        }
        if (!queue || err != CL_SUCCESS) {
            cleanup();
            return false;
        }

        available = true;
        return true;
    }

    bool launch(const KernelSources& src, size_t globalSize, std::vector<KernelArg>& args) {
        if (!available || !src.id || !src.openclSrc) return false;
        if (globalSize == 0) return true;

        std::lock_guard<std::mutex> lock(mtx);

        cl_kernel kernel = getOrCompileKernel(src.id, src.openclSrc);
        if (!kernel) return false;

        std::vector<std::pair<size_t, cl_mem>> memObjs;
        memObjs.reserve(args.size());

        auto releaseAllMem = [&]() {
            for (auto& entry : memObjs) {
                if (entry.second) {
                    fnReleaseMemObject(entry.second);
                }
            }
            memObjs.clear();
        };

        cl_int err = CL_SUCCESS;
        for (size_t i = 0; i < args.size(); ++i) {
            KernelArg& arg = args[i];
            if (arg.isBuffer) {
                cl_mem mem = nullptr;
                if (arg.bytes > 0 && arg.data != nullptr) {
                    cl_mem_flags flags = (arg.readOnly && !arg.writeBack)
                        ? (CL_MEM_READ_ONLY | CL_MEM_COPY_HOST_PTR)
                        : (CL_MEM_READ_WRITE | CL_MEM_COPY_HOST_PTR);
                    mem = fnCreateBuffer(context, flags, arg.bytes, arg.data, &err);
                } else {
                    size_t allocBytes = arg.bytes > 0 ? arg.bytes : 1;
                    cl_mem_flags flags = (arg.readOnly && !arg.writeBack) ? CL_MEM_READ_ONLY : CL_MEM_READ_WRITE;
                    mem = fnCreateBuffer(context, flags, allocBytes, nullptr, &err);
                }
                if (!mem || err != CL_SUCCESS) {
                    releaseAllMem();
                    return false;
                }
                memObjs.emplace_back(i, mem);
                err = fnSetKernelArg(kernel, static_cast<cl_uint>(i), sizeof(cl_mem), &mem);
                if (err != CL_SUCCESS) {
                    releaseAllMem();
                    return false;
                }
            } else {
                err = fnSetKernelArg(kernel, static_cast<cl_uint>(i), arg.bytes, arg.storage);
                if (err != CL_SUCCESS) {
                    releaseAllMem();
                    return false;
                }
            }
        }

        err = fnEnqueueNDRangeKernel(queue, kernel, 1, nullptr, &globalSize, nullptr, 0, nullptr, nullptr);
        if (err != CL_SUCCESS) {
            releaseAllMem();
            return false;
        }

        err = fnFinish(queue);
        if (err != CL_SUCCESS) {
            releaseAllMem();
            return false;
        }

        for (const auto& entry : memObjs) {
            KernelArg& arg = args[entry.first];
            if (arg.writeBack && arg.bytes > 0 && arg.data != nullptr) {
                err = fnEnqueueReadBuffer(queue, entry.second, CL_TRUE, 0, arg.bytes, arg.data, 0, nullptr, nullptr);
                if (err != CL_SUCCESS) {
                    releaseAllMem();
                    return false;
                }
            }
        }

        releaseAllMem();
        return true;
    }

private:
    struct CachedKernel {
        cl_program program = nullptr;
        cl_kernel kernel = nullptr;
    };

    cl_kernel getOrCompileKernel(const char* id, const char* source) {
        auto it = kernelCache.find(id);
        if (it != kernelCache.end()) {
            return it->second.kernel;
        }

        cl_int err = CL_SUCCESS;
        const char* sources[] = { source };
        cl_program prog = fnCreateProgramWithSource(context, 1, sources, nullptr, &err);
        if (!prog || err != CL_SUCCESS) {
            return nullptr;
        }

        err = fnBuildProgram(prog, 1, &device, nullptr, nullptr, nullptr);
        if (err != CL_SUCCESS) {
            size_t logSize = 0;
            if (fnGetProgramBuildInfo(prog, device, CL_PROGRAM_BUILD_LOG, 0, nullptr, &logSize) == CL_SUCCESS && logSize > 1) {
                std::vector<char> log(logSize, '\0');
                if (fnGetProgramBuildInfo(prog, device, CL_PROGRAM_BUILD_LOG, logSize, log.data(), nullptr) == CL_SUCCESS) {
                    std::cerr << "[Horizon::GPU OpenCL] Build error for '" << id << "':\n" << log.data() << "\n";
                }
            }
            fnReleaseProgram(prog);
            return nullptr;
        }

        cl_kernel kernel = fnCreateKernel(prog, id, &err);
        if (!kernel || err != CL_SUCCESS) {
            fnReleaseProgram(prog);
            return nullptr;
        }

        kernelCache.emplace(id, CachedKernel{ prog, kernel });
        return kernel;
    }

    void cleanup() {
        for (auto& kv : kernelCache) {
            if (kv.second.kernel && fnReleaseKernel) fnReleaseKernel(kv.second.kernel);
            if (kv.second.program && fnReleaseProgram) fnReleaseProgram(kv.second.program);
        }
        kernelCache.clear();
        if (queue && fnReleaseCommandQueue) {
            fnReleaseCommandQueue(queue);
            queue = nullptr;
        }
        if (context && fnReleaseContext) {
            fnReleaseContext(context);
            context = nullptr;
        }
        device = nullptr;
        available = false;
        if (libHandle) {
            detail::closeLibrary(libHandle);
            libHandle = nullptr;
        }
    }

    void* libHandle = nullptr;
    cl_device_id device = nullptr;
    cl_context context = nullptr;
    cl_command_queue queue = nullptr;
    std::mutex mtx;
    std::unordered_map<std::string, CachedKernel> kernelCache;

    PfnGetPlatformIDs fnGetPlatformIDs = nullptr;
    PfnGetDeviceIDs fnGetDeviceIDs = nullptr;
    PfnGetDeviceInfo fnGetDeviceInfo = nullptr;
    PfnCreateContext fnCreateContext = nullptr;
    PfnCreateCommandQueue fnCreateCommandQueue = nullptr;
    PfnCreateCommandQueueWithProperties fnCreateCommandQueueWithProperties = nullptr;
    PfnCreateProgramWithSource fnCreateProgramWithSource = nullptr;
    PfnBuildProgram fnBuildProgram = nullptr;
    PfnGetProgramBuildInfo fnGetProgramBuildInfo = nullptr;
    PfnCreateKernel fnCreateKernel = nullptr;
    PfnCreateBuffer fnCreateBuffer = nullptr;
    PfnSetKernelArg fnSetKernelArg = nullptr;
    PfnEnqueueNDRangeKernel fnEnqueueNDRangeKernel = nullptr;
    PfnEnqueueReadBuffer fnEnqueueReadBuffer = nullptr;
    PfnFinish fnFinish = nullptr;
    PfnReleaseMemObject fnReleaseMemObject = nullptr;
    PfnReleaseKernel fnReleaseKernel = nullptr;
    PfnReleaseProgram fnReleaseProgram = nullptr;
    PfnReleaseCommandQueue fnReleaseCommandQueue = nullptr;
    PfnReleaseContext fnReleaseContext = nullptr;
};

// ---------------------------------------------------------------------------
// CUDA dynamic C ABI backend (Driver API + NVRTC)
// ---------------------------------------------------------------------------

class CudaBackend {
public:
    using CUresult = int;
    using CUdevice = int;
    using CUcontext = struct CUctx_st*;
    using CUmodule = struct CUmod_st*;
    using CUfunction = struct CUfunc_st*;
    using CUstream = struct CUstream_st*;
    using CUdeviceptr = uintptr_t;

    using nvrtcResult = int;
    using nvrtcProgram = struct _nvrtcProgram*;

    static constexpr CUresult CUDA_SUCCESS = 0;
    static constexpr nvrtcResult NVRTC_SUCCESS = 0;

#ifdef _WIN32
#define HZ_CU_API __stdcall
#else
#define HZ_CU_API
#endif

    using PfnCuInit = CUresult (HZ_CU_API *)(unsigned int);
    using PfnCuDeviceGet = CUresult (HZ_CU_API *)(CUdevice*, int);
    using PfnCuDeviceGetName = CUresult (HZ_CU_API *)(char*, int, CUdevice);
    using PfnCuCtxCreate = CUresult (HZ_CU_API *)(CUcontext*, unsigned int, CUdevice);
    using PfnCuCtxDestroy = CUresult (HZ_CU_API *)(CUcontext);
    using PfnCuCtxSetCurrent = CUresult (HZ_CU_API *)(CUcontext);
    using PfnCuModuleLoadData = CUresult (HZ_CU_API *)(CUmodule*, const void*);
    using PfnCuModuleUnload = CUresult (HZ_CU_API *)(CUmodule);
    using PfnCuModuleGetFunction = CUresult (HZ_CU_API *)(CUfunction*, CUmodule, const char*);
    using PfnCuMemAlloc = CUresult (HZ_CU_API *)(CUdeviceptr*, size_t);
    using PfnCuMemcpyHtoD = CUresult (HZ_CU_API *)(CUdeviceptr, const void*, size_t);
    using PfnCuMemcpyDtoH = CUresult (HZ_CU_API *)(void*, CUdeviceptr, size_t);
    using PfnCuLaunchKernel = CUresult (HZ_CU_API *)(CUfunction, unsigned int, unsigned int, unsigned int, unsigned int, unsigned int, unsigned int, unsigned int, CUstream, void**, void**);
    using PfnCuCtxSynchronize = CUresult (HZ_CU_API *)(void);
    using PfnCuMemFree = CUresult (HZ_CU_API *)(CUdeviceptr);

#undef HZ_CU_API

    using PfnNvrtcCreateProgram = nvrtcResult (*)(nvrtcProgram*, const char*, const char*, int, const char* const*, const char* const*);
    using PfnNvrtcCompileProgram = nvrtcResult (*)(nvrtcProgram, int, const char* const*);
    using PfnNvrtcGetPTXSize = nvrtcResult (*)(nvrtcProgram, size_t*);
    using PfnNvrtcGetPTX = nvrtcResult (*)(nvrtcProgram, char*);
    using PfnNvrtcGetProgramLogSize = nvrtcResult (*)(nvrtcProgram, size_t*);
    using PfnNvrtcGetProgramLog = nvrtcResult (*)(nvrtcProgram, char*);
    using PfnNvrtcDestroyProgram = nvrtcResult (*)(nvrtcProgram*);

    bool available = false;
    std::string deviceName;

    CudaBackend() = default;
    CudaBackend(const CudaBackend&) = delete;
    CudaBackend& operator=(const CudaBackend&) = delete;

    ~CudaBackend() {
        cleanup();
    }

    bool init() {
        if (available) return true;

#ifdef _WIN32
        const char* cudaLibs[] = { "nvcuda.dll" };
        const char* nvrtcLibs[] = { "nvrtc64_120_0.dll", "nvrtc64_112_0.dll", "nvrtc.dll" };
#else
        const char* cudaLibs[] = { "libcuda.so.1", "libcuda.so" };
        const char* nvrtcLibs[] = { "libnvrtc.so", "libnvrtc.so.12", "libnvrtc.so.11.2" };
#endif

        cudaLib = detail::loadLibrary(cudaLibs, sizeof(cudaLibs) / sizeof(cudaLibs[0]));
        nvrtcLib = detail::loadLibrary(nvrtcLibs, sizeof(nvrtcLibs) / sizeof(nvrtcLibs[0]));
        if (!cudaLib || !nvrtcLib) {
            cleanup();
            return false;
        }

        bool ok =
            detail::loadSymbol(cudaLib, "cuInit", fnCuInit) &&
            detail::loadSymbol(cudaLib, "cuDeviceGet", fnCuDeviceGet) &&
            detail::loadSymbol(cudaLib, "cuDeviceGetName", fnCuDeviceGetName) &&
            detail::loadSymbol(cudaLib, "cuCtxCreate_v2", fnCuCtxCreate) &&
            detail::loadSymbol(cudaLib, "cuModuleLoadData", fnCuModuleLoadData) &&
            detail::loadSymbol(cudaLib, "cuModuleGetFunction", fnCuModuleGetFunction) &&
            detail::loadSymbol(cudaLib, "cuMemAlloc_v2", fnCuMemAlloc) &&
            detail::loadSymbol(cudaLib, "cuMemcpyHtoD_v2", fnCuMemcpyHtoD) &&
            detail::loadSymbol(cudaLib, "cuMemcpyDtoH_v2", fnCuMemcpyDtoH) &&
            detail::loadSymbol(cudaLib, "cuLaunchKernel", fnCuLaunchKernel) &&
            detail::loadSymbol(cudaLib, "cuCtxSynchronize", fnCuCtxSynchronize) &&
            detail::loadSymbol(cudaLib, "cuMemFree_v2", fnCuMemFree) &&
            detail::loadSymbol(nvrtcLib, "nvrtcCreateProgram", fnNvrtcCreateProgram) &&
            detail::loadSymbol(nvrtcLib, "nvrtcCompileProgram", fnNvrtcCompileProgram) &&
            detail::loadSymbol(nvrtcLib, "nvrtcGetPTXSize", fnNvrtcGetPTXSize) &&
            detail::loadSymbol(nvrtcLib, "nvrtcGetPTX", fnNvrtcGetPTX) &&
            detail::loadSymbol(nvrtcLib, "nvrtcDestroyProgram", fnNvrtcDestroyProgram);

        detail::loadSymbol(cudaLib, "cuCtxDestroy_v2", fnCuCtxDestroy);
        detail::loadSymbol(cudaLib, "cuCtxSetCurrent", fnCuCtxSetCurrent);
        detail::loadSymbol(cudaLib, "cuModuleUnload", fnCuModuleUnload);
        detail::loadSymbol(nvrtcLib, "nvrtcGetProgramLogSize", fnNvrtcGetProgramLogSize);
        detail::loadSymbol(nvrtcLib, "nvrtcGetProgramLog", fnNvrtcGetProgramLog);

        if (!ok) {
            cleanup();
            return false;
        }

        if (fnCuInit(0) != CUDA_SUCCESS) {
            cleanup();
            return false;
        }

        if (fnCuDeviceGet(&device, 0) != CUDA_SUCCESS) {
            cleanup();
            return false;
        }

        char nameBuf[256] = {};
        if (fnCuDeviceGetName(nameBuf, sizeof(nameBuf), device) == CUDA_SUCCESS) {
            deviceName = detail::trimNulls(nameBuf, sizeof(nameBuf));
        }
        if (deviceName.empty()) {
            deviceName = "CUDA Device";
        }

        if (fnCuCtxCreate(&context, 0, device) != CUDA_SUCCESS || !context) {
            cleanup();
            return false;
        }

        available = true;
        return true;
    }

    bool launch(const KernelSources& src, size_t globalSize, std::vector<KernelArg>& args) {
        if (!available || !src.id || !src.cudaSrc) return false;
        if (globalSize == 0) return true;

        std::lock_guard<std::mutex> lock(mtx);
        if (fnCuCtxSetCurrent) {
            fnCuCtxSetCurrent(context);
        }

        CUfunction fn = getOrCompileKernel(src.id, src.cudaSrc);
        if (!fn) return false;

        std::vector<CUdeviceptr> devPtrs(args.size(), 0);
        std::vector<void*> kernelParams(args.size(), nullptr);

        auto freeAllDev = [&]() {
            for (CUdeviceptr ptr : devPtrs) {
                if (ptr != 0) {
                    fnCuMemFree(ptr);
                }
            }
        };

        for (size_t i = 0; i < args.size(); ++i) {
            KernelArg& arg = args[i];
            if (arg.isBuffer) {
                size_t allocBytes = arg.bytes > 0 ? arg.bytes : 1;
                if (fnCuMemAlloc(&devPtrs[i], allocBytes) != CUDA_SUCCESS) {
                    freeAllDev();
                    return false;
                }
                if (arg.bytes > 0 && arg.data != nullptr) {
                    if (fnCuMemcpyHtoD(devPtrs[i], arg.data, arg.bytes) != CUDA_SUCCESS) {
                        freeAllDev();
                        return false;
                    }
                }
                kernelParams[i] = &devPtrs[i];
            } else {
                kernelParams[i] = arg.storage;
            }
        }

        const unsigned int blockDim = 256;
        const unsigned int gridDim = static_cast<unsigned int>((globalSize + blockDim - 1) / blockDim);

        if (fnCuLaunchKernel(fn, gridDim, 1, 1, blockDim, 1, 1, 0, nullptr, kernelParams.data(), nullptr) != CUDA_SUCCESS) {
            freeAllDev();
            return false;
        }

        if (fnCuCtxSynchronize() != CUDA_SUCCESS) {
            freeAllDev();
            return false;
        }

        for (size_t i = 0; i < args.size(); ++i) {
            KernelArg& arg = args[i];
            if (arg.isBuffer && arg.writeBack && arg.bytes > 0 && arg.data != nullptr) {
                if (fnCuMemcpyDtoH(arg.data, devPtrs[i], arg.bytes) != CUDA_SUCCESS) {
                    freeAllDev();
                    return false;
                }
            }
        }

        freeAllDev();
        return true;
    }

private:
    struct CachedKernel {
        CUmodule module = nullptr;
        CUfunction function = nullptr;
    };

    CUfunction getOrCompileKernel(const char* id, const char* source) {
        auto it = kernelCache.find(id);
        if (it != kernelCache.end()) {
            return it->second.function;
        }

        nvrtcProgram prog = nullptr;
        if (fnNvrtcCreateProgram(&prog, source, id, 0, nullptr, nullptr) != NVRTC_SUCCESS || !prog) {
            return nullptr;
        }

        if (fnNvrtcCompileProgram(prog, 0, nullptr) != NVRTC_SUCCESS) {
            if (fnNvrtcGetProgramLogSize && fnNvrtcGetProgramLog) {
                size_t logSize = 0;
                if (fnNvrtcGetProgramLogSize(prog, &logSize) == NVRTC_SUCCESS && logSize > 1) {
                    std::vector<char> log(logSize, '\0');
                    if (fnNvrtcGetProgramLog(prog, log.data()) == NVRTC_SUCCESS) {
                        std::cerr << "[Horizon::GPU CUDA] NVRTC compile error for '" << id << "':\n" << log.data() << "\n";
                    }
                }
            }
            fnNvrtcDestroyProgram(&prog);
            return nullptr;
        }

        size_t ptxSize = 0;
        if (fnNvrtcGetPTXSize(prog, &ptxSize) != NVRTC_SUCCESS || ptxSize == 0) {
            fnNvrtcDestroyProgram(&prog);
            return nullptr;
        }

        std::vector<char> ptx(ptxSize, '\0');
        if (fnNvrtcGetPTX(prog, ptx.data()) != NVRTC_SUCCESS) {
            fnNvrtcDestroyProgram(&prog);
            return nullptr;
        }
        fnNvrtcDestroyProgram(&prog);

        CUmodule mod = nullptr;
        if (fnCuModuleLoadData(&mod, ptx.data()) != CUDA_SUCCESS || !mod) {
            return nullptr;
        }

        CUfunction fn = nullptr;
        if (fnCuModuleGetFunction(&fn, mod, id) != CUDA_SUCCESS || !fn) {
            if (fnCuModuleUnload) fnCuModuleUnload(mod);
            return nullptr;
        }

        kernelCache.emplace(id, CachedKernel{ mod, fn });
        return fn;
    }

    void cleanup() {
        if (context && fnCuCtxSetCurrent) {
            fnCuCtxSetCurrent(context);
        }
        for (auto& kv : kernelCache) {
            if (kv.second.module && fnCuModuleUnload) {
                fnCuModuleUnload(kv.second.module);
            }
        }
        kernelCache.clear();
        if (context && fnCuCtxDestroy) {
            fnCuCtxDestroy(context);
            context = nullptr;
        }
        available = false;
        if (nvrtcLib) {
            detail::closeLibrary(nvrtcLib);
            nvrtcLib = nullptr;
        }
        if (cudaLib) {
            detail::closeLibrary(cudaLib);
            cudaLib = nullptr;
        }
    }

    void* cudaLib = nullptr;
    void* nvrtcLib = nullptr;
    CUdevice device = 0;
    CUcontext context = nullptr;
    std::mutex mtx;
    std::unordered_map<std::string, CachedKernel> kernelCache;

    PfnCuInit fnCuInit = nullptr;
    PfnCuDeviceGet fnCuDeviceGet = nullptr;
    PfnCuDeviceGetName fnCuDeviceGetName = nullptr;
    PfnCuCtxCreate fnCuCtxCreate = nullptr;
    PfnCuCtxDestroy fnCuCtxDestroy = nullptr;
    PfnCuCtxSetCurrent fnCuCtxSetCurrent = nullptr;
    PfnCuModuleLoadData fnCuModuleLoadData = nullptr;
    PfnCuModuleUnload fnCuModuleUnload = nullptr;
    PfnCuModuleGetFunction fnCuModuleGetFunction = nullptr;
    PfnCuMemAlloc fnCuMemAlloc = nullptr;
    PfnCuMemcpyHtoD fnCuMemcpyHtoD = nullptr;
    PfnCuMemcpyDtoH fnCuMemcpyDtoH = nullptr;
    PfnCuLaunchKernel fnCuLaunchKernel = nullptr;
    PfnCuCtxSynchronize fnCuCtxSynchronize = nullptr;
    PfnCuMemFree fnCuMemFree = nullptr;

    PfnNvrtcCreateProgram fnNvrtcCreateProgram = nullptr;
    PfnNvrtcCompileProgram fnNvrtcCompileProgram = nullptr;
    PfnNvrtcGetPTXSize fnNvrtcGetPTXSize = nullptr;
    PfnNvrtcGetPTX fnNvrtcGetPTX = nullptr;
    PfnNvrtcGetProgramLogSize fnNvrtcGetProgramLogSize = nullptr;
    PfnNvrtcGetProgramLog fnNvrtcGetProgramLog = nullptr;
    PfnNvrtcDestroyProgram fnNvrtcDestroyProgram = nullptr;
};

// ---------------------------------------------------------------------------
// Metal dynamic Objective-C runtime backend (macOS)
// ---------------------------------------------------------------------------

#ifdef __APPLE__
class MetalBackend {
public:
    struct MTLSize {
        unsigned long width;
        unsigned long height;
        unsigned long depth;
    };

    static constexpr unsigned long MTLResourceStorageModeShared = 0UL;

    bool available = false;
    std::string deviceName;

    MetalBackend() = default;
    MetalBackend(const MetalBackend&) = delete;
    MetalBackend& operator=(const MetalBackend&) = delete;

    ~MetalBackend() {
        cleanup();
    }

    bool init() {
        if (available) return true;

        const char* libs[] = { "/System/Library/Frameworks/Metal.framework/Metal" };
        metalLib = detail::loadLibrary(libs, 1);
        if (!metalLib) return false;

        using PfnCreateSystemDefaultDevice = id (*)();
        PfnCreateSystemDefaultDevice fnCreateDevice = nullptr;
        if (!detail::loadSymbol(metalLib, "MTLCreateSystemDefaultDevice", fnCreateDevice) || !fnCreateDevice) {
            cleanup();
            return false;
        }

        device = fnCreateDevice();
        if (!device) {
            cleanup();
            return false;
        }

        initSelectors();
        if (!nsStringClass) {
            cleanup();
            return false;
        }

        id nsDevName = objcSend<id>(device, selName);
        if (nsDevName) {
            const char* cstr = objcSend<const char*>(nsDevName, selUTF8String);
            if (cstr) deviceName = cstr;
        }
        if (deviceName.empty()) {
            deviceName = "Apple Metal Device";
        }

        commandQueue = objcSend<id>(device, selNewCommandQueue);
        if (!commandQueue) {
            cleanup();
            return false;
        }

        available = true;
        return true;
    }

    bool launch(const KernelSources& src, size_t globalSize, std::vector<KernelArg>& args) {
        if (!available || !src.id || !src.metalSrc) return false;
        if (globalSize == 0) return true;

        std::lock_guard<std::mutex> lock(mtx);

        id pso = getOrCompilePipeline(src.id, src.metalSrc);
        if (!pso) return false;

        id cmdBuf = objcSend<id>(commandQueue, selCommandBuffer);
        if (!cmdBuf) return false;

        id encoder = objcSend<id>(cmdBuf, selComputeCommandEncoder);
        if (!encoder) return false;

        objcSend<void>(encoder, selSetComputePipelineState, pso);

        std::vector<std::pair<size_t, id>> buffers;
        buffers.reserve(args.size());

        auto releaseBuffers = [&]() {
            for (auto& entry : buffers) {
                if (entry.second) {
                    objcSend<void>(entry.second, selRelease);
                }
            }
            buffers.clear();
        };

        for (size_t i = 0; i < args.size(); ++i) {
            KernelArg& arg = args[i];
            if (arg.isBuffer) {
                id buf = nullptr;
                if (arg.bytes > 0 && arg.data != nullptr) {
                    buf = objcSend<id>(device, selNewBufferWithBytes, static_cast<const void*>(arg.data),
                                       static_cast<unsigned long>(arg.bytes), MTLResourceStorageModeShared);
                } else {
                    unsigned long allocBytes = arg.bytes > 0 ? static_cast<unsigned long>(arg.bytes) : 1UL;
                    buf = objcSend<id>(device, selNewBufferWithLength, allocBytes, MTLResourceStorageModeShared);
                }
                if (!buf) {
                    objcSend<void>(encoder, selEndEncoding);
                    releaseBuffers();
                    return false;
                }
                buffers.emplace_back(i, buf);
                objcSend<void>(encoder, selSetBufferOffsetAtIndex, buf, 0UL, static_cast<unsigned long>(i));
            } else {
                objcSend<void>(encoder, selSetBytesLengthAtIndex, static_cast<const void*>(arg.storage),
                               static_cast<unsigned long>(arg.bytes), static_cast<unsigned long>(i));
            }
        }

        unsigned long maxThreads = objcSend<unsigned long>(pso, selMaxTotalThreadsPerThreadgroup);
        if (maxThreads == 0) maxThreads = 256UL;
        unsigned long tgWidth = std::min<unsigned long>(maxThreads, std::min<unsigned long>(256UL, static_cast<unsigned long>(globalSize)));
        if (tgWidth == 0) tgWidth = 1UL;

        MTLSize gridSize{ static_cast<unsigned long>(globalSize), 1UL, 1UL };
        MTLSize tgSize{ tgWidth, 1UL, 1UL };
        objcSend<void>(encoder, selDispatchThreads, gridSize, tgSize);
        objcSend<void>(encoder, selEndEncoding);

        objcSend<void>(cmdBuf, selCommit);
        objcSend<void>(cmdBuf, selWaitUntilCompleted);

        for (const auto& entry : buffers) {
            KernelArg& arg = args[entry.first];
            if (arg.writeBack && arg.bytes > 0 && arg.data != nullptr) {
                void* contents = objcSend<void*>(entry.second, selContents);
                if (contents) {
                    std::memcpy(arg.data, contents, arg.bytes);
                }
            }
        }

        releaseBuffers();
        return true;
    }

private:
    template<typename Ret, typename Target, typename... Args>
    static inline Ret objcSend(Target target, SEL sel, Args... args) {
        using Fn = Ret (*)(Target, SEL, Args...);
        return reinterpret_cast<Fn>(objc_msgSend)(target, sel, args...);
    }

    id makeNSString(const char* cstr) {
        id allocObj = objcSend<id>(reinterpret_cast<id>(nsStringClass), selAlloc);
        return objcSend<id>(allocObj, selInitWithUTF8String, cstr);
    }

    id getOrCompilePipeline(const char* idStr, const char* source) {
        auto it = pipelineCache.find(idStr);
        if (it != pipelineCache.end()) {
            return it->second;
        }

        id nsSrc = makeNSString(source);
        id err = nullptr;
        id library = objcSend<id>(device, selNewLibraryWithSource, nsSrc, static_cast<id>(nullptr), &err);
        objcSend<void>(nsSrc, selRelease);

        if (!library) {
            if (err) {
                id desc = objcSend<id>(err, selLocalizedDescription);
                const char* msg = desc ? objcSend<const char*>(desc, selUTF8String) : nullptr;
                if (msg) {
                    std::cerr << "[Horizon::GPU Metal] Shader compile error for '" << idStr << "':\n" << msg << "\n";
                }
            }
            return nullptr;
        }

        id nsName = makeNSString(idStr);
        id fn = objcSend<id>(library, selNewFunctionWithName, nsName);
        objcSend<void>(nsName, selRelease);
        objcSend<void>(library, selRelease);
        if (!fn) {
            return nullptr;
        }

        id psoErr = nullptr;
        id pso = objcSend<id>(device, selNewComputePipelineStateWithFunction, fn, &psoErr);
        objcSend<void>(fn, selRelease);
        if (!pso) {
            if (psoErr) {
                id desc = objcSend<id>(psoErr, selLocalizedDescription);
                const char* msg = desc ? objcSend<const char*>(desc, selUTF8String) : nullptr;
                if (msg) {
                    std::cerr << "[Horizon::GPU Metal] Pipeline error for '" << idStr << "':\n" << msg << "\n";
                }
            }
            return nullptr;
        }

        pipelineCache.emplace(idStr, pso);
        return pso;
    }

    void initSelectors() {
        nsStringClass = objc_getClass("NSString");
        selAlloc = sel_registerName("alloc");
        selRelease = sel_registerName("release");
        selInitWithUTF8String = sel_registerName("initWithUTF8String:");
        selUTF8String = sel_registerName("UTF8String");
        selLocalizedDescription = sel_registerName("localizedDescription");
        selName = sel_registerName("name");
        selNewCommandQueue = sel_registerName("newCommandQueue");
        selNewLibraryWithSource = sel_registerName("newLibraryWithSource:options:error:");
        selNewFunctionWithName = sel_registerName("newFunctionWithName:");
        selNewComputePipelineStateWithFunction = sel_registerName("newComputePipelineStateWithFunction:error:");
        selNewBufferWithBytes = sel_registerName("newBufferWithBytes:length:options:");
        selNewBufferWithLength = sel_registerName("newBufferWithLength:options:");
        selContents = sel_registerName("contents");
        selCommandBuffer = sel_registerName("commandBuffer");
        selComputeCommandEncoder = sel_registerName("computeCommandEncoder");
        selSetComputePipelineState = sel_registerName("setComputePipelineState:");
        selSetBufferOffsetAtIndex = sel_registerName("setBuffer:offset:atIndex:");
        selSetBytesLengthAtIndex = sel_registerName("setBytes:length:atIndex:");
        selMaxTotalThreadsPerThreadgroup = sel_registerName("maxTotalThreadsPerThreadgroup");
        selDispatchThreads = sel_registerName("dispatchThreads:threadsPerThreadgroup:");
        selEndEncoding = sel_registerName("endEncoding");
        selCommit = sel_registerName("commit");
        selWaitUntilCompleted = sel_registerName("waitUntilCompleted");
    }

    void cleanup() {
        for (auto& kv : pipelineCache) {
            if (kv.second && selRelease) {
                objcSend<void>(kv.second, selRelease);
            }
        }
        pipelineCache.clear();
        if (commandQueue && selRelease) {
            objcSend<void>(commandQueue, selRelease);
            commandQueue = nullptr;
        }
        if (device && selRelease) {
            objcSend<void>(device, selRelease);
            device = nullptr;
        }
        available = false;
        if (metalLib) {
            detail::closeLibrary(metalLib);
            metalLib = nullptr;
        }
    }

    void* metalLib = nullptr;
    id device = nullptr;
    id commandQueue = nullptr;
    Class nsStringClass = nullptr;
    std::mutex mtx;
    std::unordered_map<std::string, id> pipelineCache;

    SEL selAlloc = nullptr;
    SEL selRelease = nullptr;
    SEL selInitWithUTF8String = nullptr;
    SEL selUTF8String = nullptr;
    SEL selLocalizedDescription = nullptr;
    SEL selName = nullptr;
    SEL selNewCommandQueue = nullptr;
    SEL selNewLibraryWithSource = nullptr;
    SEL selNewFunctionWithName = nullptr;
    SEL selNewComputePipelineStateWithFunction = nullptr;
    SEL selNewBufferWithBytes = nullptr;
    SEL selNewBufferWithLength = nullptr;
    SEL selContents = nullptr;
    SEL selCommandBuffer = nullptr;
    SEL selComputeCommandEncoder = nullptr;
    SEL selSetComputePipelineState = nullptr;
    SEL selSetBufferOffsetAtIndex = nullptr;
    SEL selSetBytesLengthAtIndex = nullptr;
    SEL selMaxTotalThreadsPerThreadgroup = nullptr;
    SEL selDispatchThreads = nullptr;
    SEL selEndEncoding = nullptr;
    SEL selCommit = nullptr;
    SEL selWaitUntilCompleted = nullptr;
};
#endif // __APPLE__

// ---------------------------------------------------------------------------
// Runner singleton
// ---------------------------------------------------------------------------

class Runner {
public:
    static Runner& get() {
        static Runner instance;
        return instance;
    }

    std::string backend() const { return activeBackend; }
    std::string deviceName() const { return activeDeviceName; }
    bool isAvailable() const { return activeBackend != "cpu"; }

    bool launch(const KernelSources& src, size_t globalSize, std::vector<KernelArg> args) {
        if (activeBackend == "cuda") {
            return cudaBackend.launch(src, globalSize, args);
        }
#ifdef __APPLE__
        if (activeBackend == "metal") {
            return metalBackend.launch(src, globalSize, args);
        }
#endif
        if (activeBackend == "opencl") {
            return openclBackend.launch(src, globalSize, args);
        }
        return false;
    }

private:
    Runner() {
        const char* envRaw = std::getenv("HZ_GPU_BACKEND");
        std::string requested = envRaw ? detail::toLowerAscii(envRaw) : "";

        auto tryCuda = [&]() -> bool {
            if (cudaBackend.init()) {
                activeBackend = "cuda";
                activeDeviceName = cudaBackend.deviceName;
                return true;
            }
            return false;
        };

        auto tryOpenCL = [&]() -> bool {
            if (openclBackend.init()) {
                activeBackend = "opencl";
                activeDeviceName = openclBackend.deviceName;
                return true;
            }
            return false;
        };

        auto tryMetal = [&]() -> bool {
#ifdef __APPLE__
            if (metalBackend.init()) {
                activeBackend = "metal";
                activeDeviceName = metalBackend.deviceName;
                return true;
            }
#endif
            return false;
        };

        if (requested == "cpu") {
            activeBackend = "cpu";
            activeDeviceName = "CPU";
            return;
        }
        if (requested == "cuda") {
            if (tryCuda()) return;
            activeBackend = "cpu";
            activeDeviceName = "CPU";
            return;
        }
        if (requested == "metal") {
            if (tryMetal()) return;
            activeBackend = "cpu";
            activeDeviceName = "CPU";
            return;
        }
        if (requested == "opencl") {
            if (tryOpenCL()) return;
            activeBackend = "cpu";
            activeDeviceName = "CPU";
            return;
        }

#ifdef __APPLE__
        if (tryMetal()) return;
        if (tryOpenCL()) return;
#else
        if (tryCuda()) return;
        if (tryOpenCL()) return;
#endif
        activeBackend = "cpu";
        activeDeviceName = "CPU";
    }

    Runner(const Runner&) = delete;
    Runner& operator=(const Runner&) = delete;

    CudaBackend cudaBackend;
    OpenCLBackend openclBackend;
#ifdef __APPLE__
    MetalBackend metalBackend;
#endif
    std::string activeBackend = "cpu";
    std::string activeDeviceName = "CPU";
};

inline std::string backend() { return Runner::get().backend(); }
inline std::string deviceName() { return Runner::get().deviceName(); }
inline bool isAvailable() { return Runner::get().isAvailable(); }

} // namespace GPU
} // namespace Horizon
