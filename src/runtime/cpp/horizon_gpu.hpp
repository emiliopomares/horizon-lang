#pragma once

#include "horizon_runtime.hpp"

#include <cstdint>
#include <cstddef>
#include <cstring>
#include <string>
#include <vector>
#include <unordered_map>
#include <mutex>
#include <atomic>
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
    bool isFloat64 = false;
    uint8_t storage[16] = {};

    KernelArg() = default;

    KernelArg(const KernelArg& other)
        : isBuffer(other.isBuffer)
        , data(other.isBuffer ? other.data : (other.data ? storage : nullptr))
        , bytes(other.bytes)
        , readOnly(other.readOnly)
        , writeBack(other.writeBack)
        , isFloat64(other.isFloat64) {
        std::memcpy(storage, other.storage, sizeof(storage));
    }

    KernelArg& operator=(const KernelArg& other) {
        if (this != &other) {
            isBuffer = other.isBuffer;
            bytes = other.bytes;
            readOnly = other.readOnly;
            writeBack = other.writeBack;
            isFloat64 = other.isFloat64;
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
        arg.isFloat64 = std::is_same_v<std::decay_t<T>, double>;
        return arg;
    }

    template<typename T>
    static KernelArg scalar(const T& val) {
        static_assert(sizeof(T) <= sizeof(storage), "KernelArg scalar exceeds 16-byte inline storage");
        KernelArg arg;
        arg.isBuffer = false;
        arg.bytes = sizeof(T);
        arg.isFloat64 = std::is_same_v<std::decay_t<T>, double>;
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

#if defined(__linux__) && defined(HORIZON_HAS_X11)
// ---------------------------------------------------------------------------
// Dynamic GLX / OpenGL loader (zero -lGL link dependency)
// ---------------------------------------------------------------------------

struct GlApi {
    using GLenum = unsigned int;
    using GLuint = unsigned int;
    using GLint = int;
    using GLsizei = int;
    using GLsizeiptr = std::ptrdiff_t;
    using GLfloat = float;
    using GLdouble = double;
    using GLboolean = unsigned char;
    using GLXContext = struct __GLXcontextRec*;
    using GLXDrawable = ::Window;
    using GlProcFn = void (*)(void);

    static constexpr int GLX_RGBA = 4;
    static constexpr int GLX_DOUBLEBUFFER = 5;
    static constexpr int GLX_DEPTH_SIZE = 12;

    static constexpr GLenum GL_TEXTURE_2D = 0x0DE1;
    static constexpr GLenum GL_TEXTURE_MIN_FILTER = 0x2801;
    static constexpr GLenum GL_TEXTURE_MAG_FILTER = 0x2800;
    static constexpr GLenum GL_TEXTURE_WRAP_S = 0x2802;
    static constexpr GLenum GL_TEXTURE_WRAP_T = 0x2803;
    static constexpr GLint GL_NEAREST = 0x2600;
    static constexpr GLint GL_CLAMP_TO_EDGE = 0x812F;
    static constexpr GLenum GL_RGBA8 = 0x8058;
    static constexpr GLenum GL_BGRA = 0x80E1;
    static constexpr GLenum GL_UNSIGNED_BYTE = 0x1401;
    static constexpr GLenum GL_PIXEL_UNPACK_BUFFER = 0x88EC;
    static constexpr GLenum GL_STREAM_DRAW = 0x88E0;
    static constexpr GLenum GL_QUADS = 0x0007;
    static constexpr GLenum GL_PROJECTION = 0x1701;
    static constexpr GLenum GL_MODELVIEW = 0x1700;
    static constexpr GLenum GL_DEPTH_TEST = 0x0B71;

    void* libGl = nullptr;
    bool loaded = false;

    XVisualInfo* (*glXChooseVisual)(Display*, int, int*) = nullptr;
    GLXContext (*glXCreateContext)(Display*, XVisualInfo*, GLXContext, Bool) = nullptr;
    void (*glXDestroyContext)(Display*, GLXContext) = nullptr;
    Bool (*glXMakeCurrent)(Display*, GLXDrawable, GLXContext) = nullptr;
    void (*glXSwapBuffers)(Display*, GLXDrawable) = nullptr;
    GLXContext (*glXGetCurrentContext)(void) = nullptr;
    Display* (*glXGetCurrentDisplay)(void) = nullptr;
    GlProcFn (*glXGetProcAddressARB)(const unsigned char*) = nullptr;

    void (*glGenBuffers)(GLsizei, GLuint*) = nullptr;
    void (*glBindBuffer)(GLenum, GLuint) = nullptr;
    void (*glBufferData)(GLenum, GLsizeiptr, const void*, GLenum) = nullptr;
    void (*glDeleteBuffers)(GLsizei, const GLuint*) = nullptr;

    void (*glGenTextures)(GLsizei, GLuint*) = nullptr;
    void (*glBindTexture)(GLenum, GLuint) = nullptr;
    void (*glDeleteTextures)(GLsizei, const GLuint*) = nullptr;
    void (*glTexParameteri)(GLenum, GLenum, GLint) = nullptr;
    void (*glTexImage2D)(GLenum, GLint, GLint, GLsizei, GLsizei, GLint, GLenum, GLenum, const void*) = nullptr;
    void (*glTexSubImage2D)(GLenum, GLint, GLint, GLint, GLsizei, GLsizei, GLenum, GLenum, const void*) = nullptr;
    void (*glEnable)(GLenum) = nullptr;
    void (*glDisable)(GLenum) = nullptr;
    void (*glViewport)(GLint, GLint, GLsizei, GLsizei) = nullptr;
    void (*glBegin)(GLenum) = nullptr;
    void (*glEnd)(void) = nullptr;
    void (*glTexCoord2f)(GLfloat, GLfloat) = nullptr;
    void (*glVertex2f)(GLfloat, GLfloat) = nullptr;
    void (*glFinish)(void) = nullptr;
    void (*glMatrixMode)(GLenum) = nullptr;
    void (*glLoadIdentity)(void) = nullptr;
    void (*glOrtho)(GLdouble, GLdouble, GLdouble, GLdouble, GLdouble, GLdouble) = nullptr;

    GlApi() = default;
    GlApi(const GlApi&) = delete;
    GlApi& operator=(const GlApi&) = delete;

    ~GlApi() {
        if (libGl) {
            ::dlclose(libGl);
            libGl = nullptr;
        }
    }

    template<typename Fn>
    bool loadCore(const char* name, Fn& out) {
        if (detail::loadSymbol(libGl, name, out)) return true;
        if (glXGetProcAddressARB) {
            GlProcFn p = glXGetProcAddressARB(reinterpret_cast<const unsigned char*>(name));
            if (p) {
                out = reinterpret_cast<Fn>(p);
                return true;
            }
        }
        return false;
    }

    template<typename Fn>
    bool loadExt(const char* name, Fn& out) {
        if (glXGetProcAddressARB) {
            GlProcFn p = glXGetProcAddressARB(reinterpret_cast<const unsigned char*>(name));
            if (p) {
                out = reinterpret_cast<Fn>(p);
                return true;
            }
        }
        return detail::loadSymbol(libGl, name, out);
    }

    bool load() {
        if (loaded) return true;
        libGl = ::dlopen("libGL.so.1", RTLD_LAZY);
        if (!libGl) {
            libGl = ::dlopen("libGL.so", RTLD_LAZY);
        }
        if (!libGl) return false;

        detail::loadSymbol(libGl, "glXGetProcAddressARB", glXGetProcAddressARB);

        bool ok =
            loadCore("glXChooseVisual", glXChooseVisual) &&
            loadCore("glXCreateContext", glXCreateContext) &&
            loadCore("glXMakeCurrent", glXMakeCurrent) &&
            loadCore("glXSwapBuffers", glXSwapBuffers) &&
            loadCore("glXGetCurrentContext", glXGetCurrentContext) &&
            loadCore("glXGetCurrentDisplay", glXGetCurrentDisplay) &&
            (glXGetProcAddressARB != nullptr) &&
            loadExt("glGenBuffers", glGenBuffers) &&
            loadExt("glBindBuffer", glBindBuffer) &&
            loadExt("glBufferData", glBufferData) &&
            loadExt("glDeleteBuffers", glDeleteBuffers) &&
            loadCore("glGenTextures", glGenTextures) &&
            loadCore("glBindTexture", glBindTexture) &&
            loadCore("glTexParameteri", glTexParameteri) &&
            loadCore("glTexImage2D", glTexImage2D) &&
            loadCore("glTexSubImage2D", glTexSubImage2D) &&
            loadCore("glEnable", glEnable) &&
            loadCore("glDisable", glDisable) &&
            loadCore("glViewport", glViewport) &&
            loadCore("glBegin", glBegin) &&
            loadCore("glEnd", glEnd) &&
            loadCore("glTexCoord2f", glTexCoord2f) &&
            loadCore("glVertex2f", glVertex2f) &&
            loadCore("glFinish", glFinish) &&
            loadCore("glMatrixMode", glMatrixMode) &&
            loadCore("glLoadIdentity", glLoadIdentity) &&
            loadCore("glOrtho", glOrtho);

        loadCore("glXDestroyContext", glXDestroyContext);
        loadCore("glDeleteTextures", glDeleteTextures);

        if (!ok) {
            ::dlclose(libGl);
            libGl = nullptr;
            return false;
        }
        loaded = true;
        return true;
    }
};
#endif // __linux__ && HORIZON_HAS_X11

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
    static constexpr cl_device_info CL_DEVICE_MAX_COMPUTE_UNITS = 0x1002;
    static constexpr cl_device_info CL_DEVICE_NAME = 0x102B;
    uint32_t maxComputeUnits = 8;
    static constexpr cl_program_build_info CL_PROGRAM_BUILD_LOG = 0x1183;
    static constexpr cl_context_properties CL_GL_CONTEXT_KHR = 0x2008;
    static constexpr cl_context_properties CL_GLX_DISPLAY_KHR = 0x200A;
    static constexpr cl_context_properties CL_CONTEXT_PLATFORM = 0x1084;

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
    using PfnCreateFromGLBuffer = cl_mem (HZ_CL_API *)(cl_context, cl_mem_flags, unsigned int, cl_int*);
    using PfnEnqueueAcquireGLObjects = cl_int (HZ_CL_API *)(cl_command_queue, cl_uint, const cl_mem*, cl_uint, const cl_event*, cl_event*);
    using PfnEnqueueReleaseGLObjects = cl_int (HZ_CL_API *)(cl_command_queue, cl_uint, const cl_mem*, cl_uint, const cl_event*, cl_event*);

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
        detail::loadSymbol(libHandle, "clCreateFromGLBuffer", fnCreateFromGLBuffer);
        detail::loadSymbol(libHandle, "clEnqueueAcquireGLObjects", fnEnqueueAcquireGLObjects);
        detail::loadSymbol(libHandle, "clEnqueueReleaseGLObjects", fnEnqueueReleaseGLObjects);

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
                        platformId = plat;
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
        cl_uint cuCount = 0;
        if (fnGetDeviceInfo(device, CL_DEVICE_MAX_COMPUTE_UNITS, sizeof(cl_uint), &cuCount, nullptr) == CL_SUCCESS && cuCount > 0) {
            maxComputeUnits = cuCount;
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

    bool initGlSharing(Display* dpy, ::Window xwin, int surfW, int surfH) {
#if defined(__linux__) && defined(HORIZON_HAS_X11)
        if (!available || !dpy || !xwin || surfW <= 0 || surfH <= 0) return false;
        if (!fnCreateFromGLBuffer || !fnEnqueueAcquireGLObjects || !fnEnqueueReleaseGLObjects) return false;
        if (!gl.load()) return false;

        std::scoped_lock lock(mtx, glInteropMtx);

        int attribs[] = { GlApi::GLX_RGBA, GlApi::GLX_DOUBLEBUFFER, GlApi::GLX_DEPTH_SIZE, 0, None };
        XVisualInfo* vi = gl.glXChooseVisual(dpy, DefaultScreen(dpy), attribs);
        if (!vi) return false;

        GlApi::GLXContext newGlCtx = gl.glXCreateContext(dpy, vi, nullptr, True);
        XFree(vi);
        if (!newGlCtx) return false;

        if (!gl.glXMakeCurrent(dpy, xwin, newGlCtx)) {
            if (gl.glXDestroyContext) gl.glXDestroyContext(dpy, newGlCtx);
            return false;
        }

        GlApi::GLuint newPbo = 0;
        GlApi::GLuint newTex = 0;
        gl.glGenBuffers(1, &newPbo);
        gl.glBindBuffer(GlApi::GL_PIXEL_UNPACK_BUFFER, newPbo);
        gl.glBufferData(GlApi::GL_PIXEL_UNPACK_BUFFER,
                        static_cast<GlApi::GLsizeiptr>(surfW) * static_cast<GlApi::GLsizeiptr>(surfH) * 4,
                        nullptr, GlApi::GL_STREAM_DRAW);
        gl.glBindBuffer(GlApi::GL_PIXEL_UNPACK_BUFFER, 0);

        gl.glGenTextures(1, &newTex);
        gl.glBindTexture(GlApi::GL_TEXTURE_2D, newTex);
        gl.glTexParameteri(GlApi::GL_TEXTURE_2D, GlApi::GL_TEXTURE_MIN_FILTER, GlApi::GL_NEAREST);
        gl.glTexParameteri(GlApi::GL_TEXTURE_2D, GlApi::GL_TEXTURE_MAG_FILTER, GlApi::GL_NEAREST);
        gl.glTexParameteri(GlApi::GL_TEXTURE_2D, GlApi::GL_TEXTURE_WRAP_S, GlApi::GL_CLAMP_TO_EDGE);
        gl.glTexParameteri(GlApi::GL_TEXTURE_2D, GlApi::GL_TEXTURE_WRAP_T, GlApi::GL_CLAMP_TO_EDGE);
        gl.glTexImage2D(GlApi::GL_TEXTURE_2D, 0, GlApi::GL_RGBA8, surfW, surfH, 0,
                        GlApi::GL_BGRA, GlApi::GL_UNSIGNED_BYTE, nullptr);
        gl.glBindTexture(GlApi::GL_TEXTURE_2D, 0);
        gl.glFinish();

        auto cleanupNewGl = [&]() {
            if (newTex && gl.glDeleteTextures) gl.glDeleteTextures(1, &newTex);
            if (newPbo) gl.glDeleteBuffers(1, &newPbo);
            gl.glXMakeCurrent(dpy, None, nullptr);
            if (gl.glXDestroyContext) gl.glXDestroyContext(dpy, newGlCtx);
        };

        if (!newPbo || !newTex) {
            cleanupNewGl();
            return false;
        }

        cl_context_properties props[] = {
            CL_GL_CONTEXT_KHR, reinterpret_cast<cl_context_properties>(newGlCtx),
            CL_GLX_DISPLAY_KHR, reinterpret_cast<cl_context_properties>(dpy),
            CL_CONTEXT_PLATFORM, reinterpret_cast<cl_context_properties>(platformId),
            0
        };

        cl_int err = CL_SUCCESS;
        cl_context sharedCtx = fnCreateContext(props, 1, &device, nullptr, nullptr, &err);
        if (!sharedCtx || err != CL_SUCCESS) {
            cleanupNewGl();
            return false;
        }

        cl_command_queue sharedQueue = nullptr;
        if (fnCreateCommandQueue) {
            sharedQueue = fnCreateCommandQueue(sharedCtx, device, 0, &err);
        }
        if ((!sharedQueue || err != CL_SUCCESS) && fnCreateCommandQueueWithProperties) {
            sharedQueue = fnCreateCommandQueueWithProperties(sharedCtx, device, nullptr, &err);
        }
        if (!sharedQueue || err != CL_SUCCESS) {
            if (sharedQueue) fnReleaseCommandQueue(sharedQueue);
            fnReleaseContext(sharedCtx);
            cleanupNewGl();
            return false;
        }

        cl_mem newClPbo = fnCreateFromGLBuffer(sharedCtx, CL_MEM_WRITE_ONLY, newPbo, &err);
        if (!newClPbo || err != CL_SUCCESS) {
            if (newClPbo) fnReleaseMemObject(newClPbo);
            fnReleaseCommandQueue(sharedQueue);
            fnReleaseContext(sharedCtx);
            cleanupNewGl();
            return false;
        }

        if (clPbo) {
            fnReleaseMemObject(clPbo);
            clPbo = nullptr;
        }
        for (auto& kv : kernelCache) {
            if (kv.second.kernel && fnReleaseKernel) fnReleaseKernel(kv.second.kernel);
            if (kv.second.program && fnReleaseProgram) fnReleaseProgram(kv.second.program);
        }
        kernelCache.clear();
        if (queue) fnReleaseCommandQueue(queue);
        if (context) fnReleaseContext(context);

        context = sharedCtx;
        queue = sharedQueue;
        clPbo = newClPbo;
        glCtx = newGlCtx;
        pbo = newPbo;
        tex = newTex;
        this->surfW = surfW;
        this->surfH = surfH;
        zeroCopyEnabled = true;
        glSharingActive.store(true, std::memory_order_release);
        return true;
#else
        (void)dpy; (void)xwin; (void)surfW; (void)surfH;
        return false;
#endif
    }

    void presentGl(Display* dpy, ::Window xwin, int winW, int winH) {
#if defined(__linux__) && defined(HORIZON_HAS_X11)
        if (!glSharingActive.load(std::memory_order_acquire) || !glCtx || !pbo || !tex || !dpy || !xwin || winW <= 0 || winH <= 0) {
            return;
        }

        if (!gl.glXGetCurrentContext || gl.glXGetCurrentContext() != glCtx) {
            gl.glXMakeCurrent(dpy, xwin, glCtx);
        }

        // Hold glInteropMtx ONLY during the VRAM->VRAM PBO-to-texture transfer (<0.1ms),
        // releasing it BEFORE glXSwapBuffers so VSync never blocks OpenCL compute!
        {
            std::lock_guard<std::mutex> lock(glInteropMtx);
            gl.glBindBuffer(GlApi::GL_PIXEL_UNPACK_BUFFER, pbo);
            gl.glBindTexture(GlApi::GL_TEXTURE_2D, tex);
            gl.glTexSubImage2D(GlApi::GL_TEXTURE_2D, 0, 0, 0, surfW, surfH,
                               GlApi::GL_BGRA, GlApi::GL_UNSIGNED_BYTE, nullptr);
            gl.glBindBuffer(GlApi::GL_PIXEL_UNPACK_BUFFER, 0);
            gl.glFinish();
        }

        gl.glViewport(0, 0, winW, winH);
        gl.glMatrixMode(GlApi::GL_PROJECTION);
        gl.glLoadIdentity();
        gl.glOrtho(-1.0, 1.0, -1.0, 1.0, -1.0, 1.0);
        gl.glMatrixMode(GlApi::GL_MODELVIEW);
        gl.glLoadIdentity();
        gl.glDisable(GlApi::GL_DEPTH_TEST);
        gl.glEnable(GlApi::GL_TEXTURE_2D);
        gl.glBindTexture(GlApi::GL_TEXTURE_2D, tex);

        gl.glBegin(GlApi::GL_QUADS);
        gl.glTexCoord2f(0.0f, 1.0f); gl.glVertex2f(-1.0f, -1.0f);
        gl.glTexCoord2f(1.0f, 1.0f); gl.glVertex2f( 1.0f, -1.0f);
        gl.glTexCoord2f(1.0f, 0.0f); gl.glVertex2f( 1.0f,  1.0f);
        gl.glTexCoord2f(0.0f, 0.0f); gl.glVertex2f(-1.0f,  1.0f);
        gl.glEnd();

        gl.glBindTexture(GlApi::GL_TEXTURE_2D, 0);
        gl.glXSwapBuffers(dpy, xwin);
#else
        (void)dpy; (void)xwin; (void)winW; (void)winH;
#endif
    }

    void bindDisplayHostPtr(void* ptr, size_t bytes) {
        std::lock_guard<std::mutex> lock(glInteropMtx);
        boundDisplayPtr = ptr;
        boundDisplayBytes = bytes;
    }

    bool isGlSharingActive() const {
        return glSharingActive.load(std::memory_order_acquire);
    }

    void setZeroCopyEnabled(bool enabled) {
        std::lock_guard<std::mutex> lock(glInteropMtx);
        zeroCopyEnabled = enabled;
    }

    void beginSession() {
        std::lock_guard<std::mutex> lock(mtx);
        sessionDepth++;
    }

    void endSession() {
        std::lock_guard<std::mutex> lock(mtx);
        if (sessionDepth <= 0) return;
        --sessionDepth;
        if (sessionDepth > 0) return;
        if (available && queue && fnFinish) {
            fnFinish(queue);
        }
        for (auto& kv : sessionBufs) {
            void* hostPtr = kv.first;
            SessionBuf& sb = kv.second;
            if (available && queue && fnEnqueueReadBuffer && sb.dirty && sb.mem && hostPtr && sb.bytes > 0) {
                fnEnqueueReadBuffer(queue, sb.mem, CL_TRUE, 0, sb.bytes, hostPtr, 0, nullptr, nullptr);
            }
            if (sb.mem && fnReleaseMemObject) {
                fnReleaseMemObject(sb.mem);
            }
        }
        sessionBufs.clear();
    }

    bool launch(const KernelSources& src, size_t globalSize, std::vector<KernelArg>& args) {
        if (!available || !src.id || !src.openclSrc) return false;
        if (globalSize == 0) return true;

        std::scoped_lock lock(mtx, glInteropMtx);

        cl_kernel kernel = getOrCompileKernel(src.id, src.openclSrc);
        if (!kernel) return false;

        std::vector<std::pair<size_t, cl_mem>> memObjs;
        memObjs.reserve(args.size());
        bool acquiredGl = false;

        auto releaseAllMem = [&]() {
            if (acquiredGl && clPbo && fnEnqueueReleaseGLObjects) {
                fnEnqueueReleaseGLObjects(queue, 1, &clPbo, 0, nullptr, nullptr);
                if (fnFinish) fnFinish(queue);
                acquiredGl = false;
            }
            for (auto& entry : memObjs) {
                if (entry.second) {
                    fnReleaseMemObject(entry.second);
                }
            }
            memObjs.clear();
        };

        const bool canZeroCopy = glSharingActive.load(std::memory_order_acquire) &&
                                 zeroCopyEnabled &&
                                 clPbo != nullptr &&
                                 boundDisplayPtr != nullptr &&
                                 boundDisplayBytes > 0 &&
                                 fnEnqueueAcquireGLObjects != nullptr &&
                                 fnEnqueueReleaseGLObjects != nullptr;

        cl_int err = CL_SUCCESS;
        for (size_t i = 0; i < args.size(); ++i) {
            KernelArg& arg = args[i];
            if (arg.isBuffer) {
                if (canZeroCopy && arg.data == boundDisplayPtr) {
                    if (!acquiredGl) {
                        err = fnEnqueueAcquireGLObjects(queue, 1, &clPbo, 0, nullptr, nullptr);
                        if (err != CL_SUCCESS) {
                            releaseAllMem();
                            return false;
                        }
                        acquiredGl = true;
                    }
                    err = fnSetKernelArg(kernel, static_cast<cl_uint>(i), sizeof(cl_mem), &clPbo);
                    if (err != CL_SUCCESS) {
                        releaseAllMem();
                        return false;
                    }
                    continue;
                }

                if (sessionDepth > 0 && arg.bytes > 0 && arg.data != nullptr) {
                    auto it = sessionBufs.find(arg.data);
                    if (it != sessionBufs.end() && it->second.bytes == arg.bytes && it->second.mem != nullptr) {
                        if (arg.writeBack) {
                            it->second.dirty = true;
                        }
                        err = fnSetKernelArg(kernel, static_cast<cl_uint>(i), sizeof(cl_mem), &it->second.mem);
                        if (err != CL_SUCCESS) {
                            releaseAllMem();
                            return false;
                        }
                    } else {
                        if (it != sessionBufs.end() && it->second.mem) {
                            fnReleaseMemObject(it->second.mem);
                            sessionBufs.erase(it);
                        }
                        cl_mem mem = fnCreateBuffer(context, CL_MEM_READ_WRITE | CL_MEM_COPY_HOST_PTR, arg.bytes, arg.data, &err);
                        if (!mem || err != CL_SUCCESS) {
                            releaseAllMem();
                            return false;
                        }
                        sessionBufs[arg.data] = SessionBuf{ mem, arg.bytes, arg.writeBack };
                        err = fnSetKernelArg(kernel, static_cast<cl_uint>(i), sizeof(cl_mem), &mem);
                        if (err != CL_SUCCESS) {
                            releaseAllMem();
                            return false;
                        }
                    }
                    continue;
                }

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

        const bool hadAcquiredGl = acquiredGl;
        if (acquiredGl) {
            err = fnEnqueueReleaseGLObjects(queue, 1, &clPbo, 0, nullptr, nullptr);
            acquiredGl = false;
            if (err != CL_SUCCESS) {
                releaseAllMem();
                return false;
            }
        }

        if (sessionDepth > 0) {
            if (hadAcquiredGl && fnFinish) {
                err = fnFinish(queue);
                if (err != CL_SUCCESS) {
                    releaseAllMem();
                    return false;
                }
            }
            releaseAllMem();
            return true;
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
        for (auto& kv : sessionBufs) {
            if (kv.second.mem && fnReleaseMemObject) {
                fnReleaseMemObject(kv.second.mem);
            }
        }
        sessionBufs.clear();
        sessionDepth = 0;
        if (clPbo && fnReleaseMemObject) {
            fnReleaseMemObject(clPbo);
            clPbo = nullptr;
        }
        glSharingActive.store(false, std::memory_order_release);
        zeroCopyEnabled = false;
        boundDisplayPtr = nullptr;
        boundDisplayBytes = 0;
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
        platformId = nullptr;
        device = nullptr;
        available = false;
        if (libHandle) {
            detail::closeLibrary(libHandle);
            libHandle = nullptr;
        }
    }

    struct SessionBuf {
        cl_mem mem = nullptr;
        size_t bytes = 0;
        bool dirty = false;
    };
    int sessionDepth = 0;
    std::unordered_map<void*, SessionBuf> sessionBufs;

    void* libHandle = nullptr;
    cl_platform_id platformId = nullptr;
    cl_device_id device = nullptr;
    cl_context context = nullptr;
    cl_command_queue queue = nullptr;
    std::mutex mtx;
    std::unordered_map<std::string, CachedKernel> kernelCache;

    std::mutex glInteropMtx;
    std::atomic<bool> glSharingActive{false};
    bool zeroCopyEnabled = false;
    cl_mem clPbo = nullptr;
    void* boundDisplayPtr = nullptr;
    size_t boundDisplayBytes = 0;
    int surfW = 0;
    int surfH = 0;
#if defined(__linux__) && defined(HORIZON_HAS_X11)
    GlApi gl;
    GlApi::GLXContext glCtx = nullptr;
    GlApi::GLuint pbo = 0;
    GlApi::GLuint tex = 0;
#endif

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
    PfnCreateFromGLBuffer fnCreateFromGLBuffer = nullptr;
    PfnEnqueueAcquireGLObjects fnEnqueueAcquireGLObjects = nullptr;
    PfnEnqueueReleaseGLObjects fnEnqueueReleaseGLObjects = nullptr;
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
                if (arg.isFloat64 && arg.bytes > 0 && arg.data != nullptr) {
                    // Metal MSL does not support native double; marshal float64 <-> float32
                    size_t count = arg.bytes / sizeof(double);
                    unsigned long fBytes = static_cast<unsigned long>(count * sizeof(float));
                    std::vector<float> tmp(count);
                    const double* srcD = static_cast<const double*>(arg.data);
                    for (size_t j = 0; j < count; ++j) tmp[j] = static_cast<float>(srcD[j]);
                    buf = objcSend<id>(device, selNewBufferWithBytes, static_cast<const void*>(tmp.data()),
                                       fBytes, MTLResourceStorageModeShared);
                } else if (arg.bytes > 0 && arg.data != nullptr) {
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
            } else if (arg.isFloat64) {
                double dval = 0.0;
                std::memcpy(&dval, arg.storage, sizeof(double));
                float fval = static_cast<float>(dval);
                objcSend<void>(encoder, selSetBytesLengthAtIndex, static_cast<const void*>(&fval),
                               static_cast<unsigned long>(sizeof(float)), static_cast<unsigned long>(i));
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
                    if (arg.isFloat64) {
                        size_t count = arg.bytes / sizeof(double);
                        const float* srcF = static_cast<const float*>(contents);
                        double* dstD = static_cast<double*>(arg.data);
                        for (size_t j = 0; j < count; ++j) dstD[j] = static_cast<double>(srcF[j]);
                    } else {
                        std::memcpy(arg.data, contents, arg.bytes);
                    }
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

    uint32_t computeUnits() const {
        if (activeBackend == "opencl") return openclBackend.maxComputeUnits > 0 ? openclBackend.maxComputeUnits : 8u;
        return 8u;
    }

    size_t resolveGridSizeFrac(size_t totalWork, double frac) const {
        if (totalWork == 0) return 0;
        if (frac >= 1.0) return totalWork;
        uint32_t cus = computeUnits();
        uint32_t activeCUs = frac <= 0.0 ? 1u : std::max<uint32_t>(1u, static_cast<uint32_t>(std::floor(static_cast<double>(cus) * frac)));
        size_t capped = static_cast<size_t>(activeCUs) * 64u;
        return std::min<size_t>(totalWork, std::max<size_t>(64u, capped));
    }

    size_t resolveGridSizeInt(size_t totalWork, int32_t count) const {
        if (totalWork == 0) return 0;
        uint32_t cus = computeUnits();
        uint32_t activeCUs = cus;
        if (count > 0) activeCUs = static_cast<uint32_t>(count);
        else if (count < 0) activeCUs = (static_cast<int32_t>(cus) + count > 1) ? static_cast<uint32_t>(static_cast<int32_t>(cus) + count) : 1u;
        size_t capped = static_cast<size_t>(activeCUs) * 64u;
        return std::min<size_t>(totalWork, std::max<size_t>(64u, capped));
    }

    void beginSession() {
        if (activeBackend == "opencl") {
            openclBackend.beginSession();
        }
    }

    void endSession() {
        if (activeBackend == "opencl") {
            openclBackend.endSession();
        }
    }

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

    bool attachWindow(Horizon::UI::AppWindow* win, int32_t w, int32_t h) {
        if (!win || w <= 0 || h <= 0) return false;
        attachedWin = win;
        if (activeBackend != "opencl") return false;
        bool ok = win->requestGpuInit(
            [this, w, h](Display* dpy, ::Window xwin, int, int) {
                return openclBackend.initGlSharing(dpy, xwin, static_cast<int>(w), static_cast<int>(h));
            },
            [this](Display* dpy, ::Window xwin, int winW, int winH) {
                openclBackend.presentGl(dpy, xwin, winW, winH);
            }
        );
        if (ok) {
            win->gpuPresentMode.store(true, std::memory_order_release);
        }
        return ok;
    }

    void bindDisplayBuffer(Horizon::HorizonList<uint32_t>& buf) {
        openclBackend.bindDisplayHostPtr(static_cast<void*>(buf.data()), buf.size() * sizeof(uint32_t));
    }

    bool isZeroCopyActive() const {
        return activeBackend == "opencl" &&
               openclBackend.isGlSharingActive() &&
               attachedWin != nullptr &&
               attachedWin->gpuPresentMode.load(std::memory_order_acquire);
    }

    void setZeroCopyEnabled(bool enabled) {
        bool active = (activeBackend == "opencl" && openclBackend.isGlSharingActive());
        openclBackend.setZeroCopyEnabled(enabled && active);
        if (attachedWin) {
            attachedWin->gpuPresentMode.store(enabled && active, std::memory_order_release);
        }
    }

    void present() {
        if (attachedWin && activeBackend == "opencl" && openclBackend.isGlSharingActive()) {
            openclBackend.setZeroCopyEnabled(true);
            attachedWin->gpuPresentMode.store(true, std::memory_order_release);
        }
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
    Horizon::UI::AppWindow* attachedWin = nullptr;
    std::string activeBackend = "cpu";
    std::string activeDeviceName = "CPU";
};

struct SessionScope {
    SessionScope() { Runner::get().beginSession(); }
    ~SessionScope() { Runner::get().endSession(); }
    SessionScope(const SessionScope&) = delete;
    SessionScope& operator=(const SessionScope&) = delete;
};

inline std::string backend() { return Runner::get().backend(); }
inline std::string deviceName() { return Runner::get().deviceName(); }
inline bool isAvailable() { return Runner::get().isAvailable(); }
inline bool attachWindow(Horizon::UI::AppWindow* win, int32_t w, int32_t h) { return Runner::get().attachWindow(win, w, h); }
inline void bindDisplayBuffer(Horizon::HorizonList<uint32_t>& buf) { Runner::get().bindDisplayBuffer(buf); }
inline bool isZeroCopyActive() { return Runner::get().isZeroCopyActive(); }
inline void setZeroCopyEnabled(bool enabled) { Runner::get().setZeroCopyEnabled(enabled); }
inline void present() { Runner::get().present(); }

} // namespace GPU
} // namespace Horizon
