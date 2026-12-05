#pragma once

#include "horizon_runtime.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#endif
#include <fstream>
#include <limits>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>

namespace Horizon {
    namespace UI3D {

        // =====================================================================
        // 1. Math Types
        // =====================================================================

        struct Vec3 {
            float x = 0.0f;
            float y = 0.0f;
            float z = 0.0f;

            constexpr Vec3() = default;
            constexpr Vec3(float x_, float y_, float z_) : x(x_), y(y_), z(z_) {}

            Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
            Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
            Vec3 operator-() const { return {-x, -y, -z}; }
            Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
            Vec3 operator/(float s) const {
                return (std::fabs(s) > 1e-12f) ? Vec3{x / s, y / s, z / s} : Vec3{0.0f, 0.0f, 0.0f};
            }

            Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
            Vec3& operator-=(const Vec3& o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
            Vec3& operator*=(float s) { x *= s; y *= s; z *= s; return *this; }

            float dot(const Vec3& o) const { return x * o.x + y * o.y + z * o.z; }
            Vec3 cross(const Vec3& o) const {
                return {
                    y * o.z - z * o.y,
                    z * o.x - x * o.z,
                    x * o.y - y * o.x
                };
            }
            float lengthSq() const { return x * x + y * y + z * z; }
            float length() const { return std::sqrt(x * x + y * y + z * z); }
            Vec3 normalized() const {
                float len = length();
                return (len > 1e-8f) ? Vec3{x / len, y / len, z / len} : Vec3{0.0f, 0.0f, 0.0f};
            }
            std::string toString() const {
                std::ostringstream ss;
                ss << "Vec3(" << x << ", " << y << ", " << z << ")";
                return ss.str();
            }
        };

        inline Vec3 operator*(float s, const Vec3& v) {
            return {s * v.x, s * v.y, s * v.z};
        }

        struct Vec4 {
            float x = 0.0f;
            float y = 0.0f;
            float z = 0.0f;
            float w = 0.0f;

            constexpr Vec4() = default;
            constexpr Vec4(float x_, float y_, float z_, float w_) : x(x_), y(y_), z(z_), w(w_) {}
            constexpr Vec4(const Vec3& v, float w_) : x(v.x), y(v.y), z(v.z), w(w_) {}
        };

        // Column-major 4x4 matrix: m[col * 4 + row]
        struct Mat4 {
            float m[16] = {0.0f};

            static Mat4 identity() {
                Mat4 r{};
                r.m[0] = 1.0f;
                r.m[5] = 1.0f;
                r.m[10] = 1.0f;
                r.m[15] = 1.0f;
                return r;
            }

            static Mat4 perspective(float fovDeg, float aspect, float nearP, float farP) {
                float clampedFov = std::clamp(fovDeg, 1.0f, 179.0f);
                float safeAspect = (aspect > 1e-6f) ? aspect : 1.0f;
                float safeNear = std::max(1e-4f, nearP);
                float safeFar = std::max(safeNear + 1e-3f, farP);
                float rad = clampedFov * (3.14159265358979323846f / 180.0f);
                float f = 1.0f / std::tan(rad * 0.5f);

                Mat4 r{};
                r.m[0] = f / safeAspect;
                r.m[5] = f;
                r.m[10] = (safeFar + safeNear) / (safeNear - safeFar);
                r.m[11] = -1.0f;
                r.m[14] = (2.0f * safeFar * safeNear) / (safeNear - safeFar);
                return r;
            }

            static Mat4 lookAt(const Vec3& eye, const Vec3& target, const Vec3& up) {
                Vec3 f = target - eye;
                if (f.lengthSq() < 1e-12f) {
                    f = Vec3{0.0f, 0.0f, -1.0f};
                } else {
                    f = f.normalized();
                }

                Vec3 uIn = (up.lengthSq() < 1e-12f) ? Vec3{0.0f, 1.0f, 0.0f} : up.normalized();
                Vec3 s = f.cross(uIn);
                if (s.lengthSq() < 1e-12f) {
                    Vec3 fallback = (std::fabs(f.y) < 0.9f) ? Vec3{0.0f, 1.0f, 0.0f} : Vec3{1.0f, 0.0f, 0.0f};
                    s = f.cross(fallback);
                }
                s = s.normalized();
                Vec3 u = s.cross(f);

                Mat4 r = identity();
                r.m[0] = s.x;  r.m[4] = s.y;  r.m[8]  = s.z;  r.m[12] = -s.dot(eye);
                r.m[1] = u.x;  r.m[5] = u.y;  r.m[9]  = u.z;  r.m[13] = -u.dot(eye);
                r.m[2] = -f.x; r.m[6] = -f.y; r.m[10] = -f.z; r.m[14] = f.dot(eye);
                return r;
            }

            static Mat4 trs(const Vec3& pos, const Vec3& rotDeg, const Vec3& scale) {
                constexpr float kDegToRad = 3.14159265358979323846f / 180.0f;
                float rx = rotDeg.x * kDegToRad;
                float ry = rotDeg.y * kDegToRad;
                float rz = rotDeg.z * kDegToRad;

                float cx = std::cos(rx), sx = std::sin(rx);
                float cy = std::cos(ry), sy = std::sin(ry);
                float cz = std::cos(rz), sz = std::sin(rz);

                Mat4 mRx = identity();
                mRx.m[5] = cx;  mRx.m[6] = sx;
                mRx.m[9] = -sx; mRx.m[10] = cx;

                Mat4 mRy = identity();
                mRy.m[0] = cy; mRy.m[2] = -sy;
                mRy.m[8] = sy; mRy.m[10] = cy;

                Mat4 mRz = identity();
                mRz.m[0] = cz;  mRz.m[1] = sz;
                mRz.m[4] = -sz; mRz.m[5] = cz;

                Mat4 mS = identity();
                mS.m[0] = scale.x;
                mS.m[5] = scale.y;
                mS.m[10] = scale.z;

                Mat4 mT = identity();
                mT.m[12] = pos.x;
                mT.m[13] = pos.y;
                mT.m[14] = pos.z;

                return mT.mul(mRz).mul(mRy).mul(mRx).mul(mS);
            }

            Mat4 mul(const Mat4& b) const {
                Mat4 r{};
                for (int col = 0; col < 4; ++col) {
                    for (int row = 0; row < 4; ++row) {
                        float sum = 0.0f;
                        for (int k = 0; k < 4; ++k) {
                            sum += m[k * 4 + row] * b.m[col * 4 + k];
                        }
                        r.m[col * 4 + row] = sum;
                    }
                }
                return r;
            }

            Mat4 operator*(const Mat4& b) const { return mul(b); }

            Vec4 mulVec4(const Vec4& v) const {
                return {
                    m[0] * v.x + m[4] * v.y + m[8]  * v.z + m[12] * v.w,
                    m[1] * v.x + m[5] * v.y + m[9]  * v.z + m[13] * v.w,
                    m[2] * v.x + m[6] * v.y + m[10] * v.z + m[14] * v.w,
                    m[3] * v.x + m[7] * v.y + m[11] * v.z + m[15] * v.w
                };
            }

            Vec3 mulPoint(const Vec3& p) const {
                Vec4 r = mulVec4(Vec4{p.x, p.y, p.z, 1.0f});
                if (std::fabs(r.w) > 1e-8f && r.w != 1.0f) {
                    float invW = 1.0f / r.w;
                    return {r.x * invW, r.y * invW, r.z * invW};
                }
                return {r.x, r.y, r.z};
            }

            Vec3 mulDir(const Vec3& d) const {
                return {
                    m[0] * d.x + m[4] * d.y + m[8]  * d.z,
                    m[1] * d.x + m[5] * d.y + m[9]  * d.z,
                    m[2] * d.x + m[6] * d.y + m[10] * d.z
                };
            }

            Mat4 normalMatrix() const {
                // Upper-left 3x3 cofactor matrix (adjugate transpose) preserves normal
                // directions accurately under non-uniform scaling.
                float a00 = m[0], a01 = m[4], a02 = m[8];
                float a10 = m[1], a11 = m[5], a12 = m[9];
                float a20 = m[2], a21 = m[6], a22 = m[10];

                float c00 = a11 * a22 - a12 * a21;
                float c01 = -(a10 * a22 - a12 * a20);
                float c02 = a10 * a21 - a11 * a20;

                float c10 = -(a01 * a22 - a02 * a21);
                float c11 = a00 * a22 - a02 * a20;
                float c12 = -(a00 * a21 - a01 * a20);

                float c20 = a01 * a12 - a02 * a11;
                float c21 = -(a00 * a12 - a02 * a10);
                float c22 = a00 * a11 - a01 * a10;

                float det = a00 * c00 + a01 * c01 + a02 * c02;
                if (std::fabs(det) < 1e-12f) {
                    return *this;
                }
                float sign = (det < 0.0f) ? -1.0f : 1.0f;

                Mat4 r = identity();
                r.m[0] = c00 * sign; r.m[4] = c01 * sign; r.m[8]  = c02 * sign;
                r.m[1] = c10 * sign; r.m[5] = c11 * sign; r.m[9]  = c12 * sign;
                r.m[2] = c20 * sign; r.m[6] = c21 * sign; r.m[10] = c22 * sign;
                return r;
            }
        };

        // =====================================================================
        // 2. Camera3D
        // =====================================================================

        class Camera3D : public System::Distributed::BaseUnit {
        public:
            Vec3 position{0.0f, 2.0f, 6.0f};
            Vec3 target{0.0f, 0.0f, 0.0f};
            Vec3 up{0.0f, 1.0f, 0.0f};
            float fovDeg = 55.0f;
            float nearPlane = 0.1f;
            float farPlane = 200.0f;
            std::mutex mtx;

            Camera3D() : BaseUnit("Camera3D") {}

            Camera3D* setPosition(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                position = {x, y, z};
                return this;
            }

            Camera3D* lookAt(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                target = {x, y, z};
                return this;
            }

            Camera3D* setFov(float fov) {
                std::lock_guard<std::mutex> lock(mtx);
                fovDeg = fov;
                return this;
            }

            Camera3D* setClip(float n, float f) {
                std::lock_guard<std::mutex> lock(mtx);
                nearPlane = n;
                farPlane = f;
                return this;
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        // =====================================================================
        // 3. Light3D
        // =====================================================================

        class Light3D : public System::Distributed::BaseUnit {
        public:
            Vec3 position{5.0f, 8.0f, 5.0f};
            Vec3 direction{-0.5f, -1.0f, -0.5f};
            Vec3 color{1.0f, 0.98f, 0.92f};
            float intensity = 1.0f;
            bool directional = false;
            std::mutex mtx;

            Light3D() : BaseUnit("Light3D") {}

            Light3D* setPosition(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                position = {x, y, z};
                return this;
            }

            Light3D* setDirection(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                direction = {x, y, z};
                return this;
            }

            Light3D* setColor(float r, float g, float b) {
                std::lock_guard<std::mutex> lock(mtx);
                color = {r, g, b};
                return this;
            }

            Light3D* setIntensity(float v) {
                std::lock_guard<std::mutex> lock(mtx);
                intensity = v;
                return this;
            }

            Light3D* setDirectional(bool d) {
                std::lock_guard<std::mutex> lock(mtx);
                directional = d;
                return this;
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        // =====================================================================
        // 4. Mesh3D
        // =====================================================================

        class Mesh3D : public System::Distributed::BaseUnit {
        public:
            struct Tri {
                int i0 = 0;
                int i1 = 0;
                int i2 = 0;
            };

            std::vector<Vec3> vertices;
            std::vector<Vec3> normals;
            std::vector<Tri> triangles;
            Vec3 position{0.0f, 0.0f, 0.0f};
            Vec3 rotation{0.0f, 0.0f, 0.0f};
            Vec3 scale{1.0f, 1.0f, 1.0f};
            Vec3 color{0.75f, 0.78f, 0.85f};
            bool wireframe = false;
            std::mutex mtx;

            Mesh3D() : BaseUnit("Mesh3D") {}

            void recomputeNormals() {
                std::lock_guard<std::mutex> lock(mtx);
                recomputeNormalsLocked();
            }

            Mesh3D* setPosition(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                position = {x, y, z};
                return this;
            }

            Mesh3D* setRotation(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                rotation = {x, y, z};
                return this;
            }

            Mesh3D* setScale(float x, float y, float z) {
                std::lock_guard<std::mutex> lock(mtx);
                scale = {x, y, z};
                return this;
            }

            Mesh3D* setColor(float r, float g, float b) {
                std::lock_guard<std::mutex> lock(mtx);
                color = {r, g, b};
                return this;
            }

            Mesh3D* setWireframe(bool w) {
                std::lock_guard<std::mutex> lock(mtx);
                wireframe = w;
                return this;
            }

            Mesh3D* normalize(float targetSize = 3.0f) {
                std::lock_guard<std::mutex> lock(mtx);
                if (vertices.empty()) return this;
                Vec3 mn = vertices[0];
                Vec3 mx = vertices[0];
                for (const auto& v : vertices) {
                    if (v.x < mn.x) mn.x = v.x;
                    if (v.y < mn.y) mn.y = v.y;
                    if (v.z < mn.z) mn.z = v.z;
                    if (v.x > mx.x) mx.x = v.x;
                    if (v.y > mx.y) mx.y = v.y;
                    if (v.z > mx.z) mx.z = v.z;
                }
                Vec3 center{ (mn.x + mx.x) * 0.5f, (mn.y + mx.y) * 0.5f, (mn.z + mx.z) * 0.5f };
                float maxExtent = std::max({ mx.x - mn.x, mx.y - mn.y, mx.z - mn.z, 1e-5f });
                float s = targetSize / maxExtent;
                for (auto& v : vertices) {
                    v.x = (v.x - center.x) * s;
                    v.y = (v.y - center.y) * s;
                    v.z = (v.z - center.z) * s;
                }
                recomputeNormalsLocked();
                return this;
            }

            int32_t vertexCount() {
                std::lock_guard<std::mutex> lock(mtx);
                return static_cast<int32_t>(vertices.size());
            }

            int32_t triangleCount() {
                std::lock_guard<std::mutex> lock(mtx);
                return static_cast<int32_t>(triangles.size());
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            void recomputeNormalsLocked() {
                normals.assign(vertices.size(), Vec3{0.0f, 0.0f, 0.0f});
                const int nVerts = static_cast<int>(vertices.size());
                for (const auto& t : triangles) {
                    if (t.i0 < 0 || t.i0 >= nVerts ||
                        t.i1 < 0 || t.i1 >= nVerts ||
                        t.i2 < 0 || t.i2 >= nVerts) {
                        continue;
                    }
                    Vec3 e1 = vertices[t.i1] - vertices[t.i0];
                    Vec3 e2 = vertices[t.i2] - vertices[t.i0];
                    Vec3 fn = e1.cross(e2);
                    normals[t.i0] += fn;
                    normals[t.i1] += fn;
                    normals[t.i2] += fn;
                }
                for (auto& n : normals) {
                    float len = n.length();
                    n = (len > 1e-8f) ? (n / len) : Vec3{0.0f, 1.0f, 0.0f};
                }
            }
        };

        // =====================================================================
        // 5. Primitives
        // =====================================================================

        namespace Primitives {

            inline Mesh3D* cube(float size = 1.0f) {
                auto* mesh = new Mesh3D();
                float h = size * 0.5f;

                auto addFace = [&](const Vec3& v0, const Vec3& v1, const Vec3& v2, const Vec3& v3) {
                    int base = static_cast<int>(mesh->vertices.size());
                    mesh->vertices.push_back(v0);
                    mesh->vertices.push_back(v1);
                    mesh->vertices.push_back(v2);
                    mesh->vertices.push_back(v3);
                    mesh->triangles.push_back({base, base + 1, base + 2});
                    mesh->triangles.push_back({base, base + 2, base + 3});
                };

                // +Z, -Z, +X, -X, +Y, -Y (CCW winding from outside)
                addFace({-h, -h,  h}, { h, -h,  h}, { h,  h,  h}, {-h,  h,  h});
                addFace({ h, -h, -h}, {-h, -h, -h}, {-h,  h, -h}, { h,  h, -h});
                addFace({ h, -h,  h}, { h, -h, -h}, { h,  h, -h}, { h,  h,  h});
                addFace({-h, -h, -h}, {-h, -h,  h}, {-h,  h,  h}, {-h,  h, -h});
                addFace({-h,  h,  h}, { h,  h,  h}, { h,  h, -h}, {-h,  h, -h});
                addFace({-h, -h, -h}, { h, -h, -h}, { h, -h,  h}, {-h, -h,  h});

                mesh->recomputeNormals();
                return mesh;
            }

            inline Mesh3D* sphere(float radius = 1.0f) {
                auto* mesh = new Mesh3D();
                constexpr int stacks = 12;
                constexpr int slices = 16;
                constexpr float kPi = 3.14159265358979323846f;

                mesh->vertices.reserve((stacks + 1) * (slices + 1));
                mesh->normals.reserve((stacks + 1) * (slices + 1));

                for (int i = 0; i <= stacks; ++i) {
                    float phi = kPi * static_cast<float>(i) / static_cast<float>(stacks);
                    float sinPhi = std::sin(phi);
                    float cosPhi = std::cos(phi);
                    for (int j = 0; j <= slices; ++j) {
                        float theta = 2.0f * kPi * static_cast<float>(j) / static_cast<float>(slices);
                        float nx = sinPhi * std::cos(theta);
                        float ny = cosPhi;
                        float nz = sinPhi * std::sin(theta);
                        mesh->vertices.push_back({radius * nx, radius * ny, radius * nz});
                        mesh->normals.push_back(Vec3{nx, ny, nz}.normalized());
                    }
                }

                for (int i = 0; i < stacks; ++i) {
                    for (int j = 0; j < slices; ++j) {
                        int a = i * (slices + 1) + j;
                        int b = (i + 1) * (slices + 1) + j;
                        int c = (i + 1) * (slices + 1) + (j + 1);
                        int d = i * (slices + 1) + (j + 1);

                        if (i != 0) {
                            mesh->triangles.push_back({a, d, b});
                        }
                        if (i != stacks - 1) {
                            mesh->triangles.push_back({d, c, b});
                        }
                    }
                }

                return mesh;
            }

            inline Mesh3D* plane(float size = 6.0f) {
                auto* mesh = new Mesh3D();
                constexpr int segs = 8;
                float half = size * 0.5f;

                mesh->vertices.reserve((segs + 1) * (segs + 1));
                for (int iz = 0; iz <= segs; ++iz) {
                    float z = -half + size * static_cast<float>(iz) / static_cast<float>(segs);
                    for (int ix = 0; ix <= segs; ++ix) {
                        float x = -half + size * static_cast<float>(ix) / static_cast<float>(segs);
                        mesh->vertices.push_back({x, 0.0f, z});
                    }
                }

                for (int iz = 0; iz < segs; ++iz) {
                    for (int ix = 0; ix < segs; ++ix) {
                        int v00 = iz * (segs + 1) + ix;
                        int v10 = v00 + 1;
                        int v01 = (iz + 1) * (segs + 1) + ix;
                        int v11 = v01 + 1;
                        mesh->triangles.push_back({v00, v01, v11});
                        mesh->triangles.push_back({v00, v11, v10});
                    }
                }

                mesh->recomputeNormals();
                return mesh;
            }

        } // namespace Primitives

        // =====================================================================
        // 6. FBX Loader (ASCII & Binary FBX)
        // =====================================================================

        namespace FBX {

            namespace _detail {

                struct ZlibApi {
                    void* handle = nullptr;
                    using uncompress_t = int (*)(unsigned char*, unsigned long*, const unsigned char*, unsigned long);
                    uncompress_t uncompressFn = nullptr;

                    static ZlibApi& get() {
                        static ZlibApi api;
                        return api;
                    }

                    bool available() const { return uncompressFn != nullptr; }

                    bool decompress(const uint8_t* src, size_t srcLen, uint8_t* dst, size_t dstLen) const {
                        if (!uncompressFn) return false;
                        unsigned long outLen = static_cast<unsigned long>(dstLen);
                        int rc = uncompressFn(dst, &outLen, src, static_cast<unsigned long>(srcLen));
                        return rc == 0 && outLen == static_cast<unsigned long>(dstLen);
                    }

                private:
                    ZlibApi() {
#ifdef _WIN32
                        const char* candidates[] = {"zlib1.dll", nullptr};
                        for (int i = 0; candidates[i]; ++i) {
                            HMODULE mod = LoadLibraryA(candidates[i]);
                            if (mod) {
                                handle = static_cast<void*>(mod);
                                break;
                            }
                        }
                        if (handle) {
                            uncompressFn = reinterpret_cast<uncompress_t>(
                                reinterpret_cast<void*>(GetProcAddress(static_cast<HMODULE>(handle), "uncompress")));
                        }
#else
#ifdef __APPLE__
                        const char* candidates[] = {"libz.1.dylib", "libz.dylib", "/usr/lib/libz.1.dylib", nullptr};
#else
                        const char* candidates[] = {"libz.so.1", "libz.so", nullptr};
#endif
                        for (int i = 0; candidates[i]; ++i) {
                            handle = dlopen(candidates[i], RTLD_LAZY);
                            if (handle) break;
                        }
                        if (handle) {
                            uncompressFn = reinterpret_cast<uncompress_t>(dlsym(handle, "uncompress"));
                        }
#endif
                    }
                };

                inline uint32_t readU32LE(const uint8_t* p) {
                    return static_cast<uint32_t>(p[0]) |
                           (static_cast<uint32_t>(p[1]) << 8) |
                           (static_cast<uint32_t>(p[2]) << 16) |
                           (static_cast<uint32_t>(p[3]) << 24);
                }

                inline uint64_t readU64LE(const uint8_t* p) {
                    uint64_t v = 0;
                    for (int i = 7; i >= 0; --i) {
                        v = (v << 8) | static_cast<uint64_t>(p[i]);
                    }
                    return v;
                }

                struct GeomBuffer {
                    std::vector<Vec3> verts;
                    std::vector<int32_t> polyIndices;
                };

                inline void appendGeometryToMesh(Mesh3D* mesh, const GeomBuffer& gb) {
                    if (gb.verts.empty() || gb.polyIndices.empty()) return;
                    const int baseVertex = static_cast<int>(mesh->vertices.size());
                    const int numGeomVerts = static_cast<int>(gb.verts.size());
                    mesh->vertices.insert(mesh->vertices.end(), gb.verts.begin(), gb.verts.end());

                    std::vector<int> poly;
                    poly.reserve(8);
                    for (int32_t rawIdx : gb.polyIndices) {
                        bool endPoly = (rawIdx < 0);
                        int actualIdx = endPoly ? (-rawIdx - 1) : rawIdx;
                        if (actualIdx >= 0 && actualIdx < numGeomVerts) {
                            poly.push_back(actualIdx);
                        }
                        if (endPoly) {
                            if (poly.size() >= 3) {
                                for (size_t k = 1; k + 1 < poly.size(); ++k) {
                                    mesh->triangles.push_back({
                                        baseVertex + poly[0],
                                        baseVertex + poly[k],
                                        baseVertex + poly[k + 1]
                                    });
                                }
                            }
                            poly.clear();
                        }
                    }
                    if (poly.size() >= 3) {
                        for (size_t k = 1; k + 1 < poly.size(); ++k) {
                            mesh->triangles.push_back({
                                baseVertex + poly[0],
                                baseVertex + poly[k],
                                baseVertex + poly[k + 1]
                            });
                        }
                    }
                }

                inline bool readBinaryArrayPayload(const std::vector<uint8_t>& data,
                                                   size_t propPos,
                                                   size_t propEnd,
                                                   char& outType,
                                                   uint32_t& outCount,
                                                   std::vector<uint8_t>& outBytes) {
                    if (propPos >= propEnd) return false;
                    outType = static_cast<char>(data[propPos++]);
                    if (outType != 'd' && outType != 'f' && outType != 'i' && outType != 'l') {
                        return false;
                    }
                    if (propPos + 12 > propEnd) return false;
                    outCount = readU32LE(&data[propPos]);
                    uint32_t encoding = readU32LE(&data[propPos + 4]);
                    uint32_t compLen = readU32LE(&data[propPos + 8]);
                    propPos += 12;
                    if (propPos + compLen > propEnd) return false;

                    const size_t elemSize = (outType == 'd' || outType == 'l') ? 8 : 4;
                    const size_t expectedBytes = static_cast<size_t>(outCount) * elemSize;
                    if (expectedBytes == 0) {
                        outBytes.clear();
                        return true;
                    }

                    if (encoding == 0) {
                        if (compLen < expectedBytes) return false;
                        outBytes.assign(data.begin() + static_cast<std::ptrdiff_t>(propPos),
                                        data.begin() + static_cast<std::ptrdiff_t>(propPos + expectedBytes));
                        return true;
                    }
                    if (encoding == 1) {
                        auto& zlib = ZlibApi::get();
                        if (!zlib.available()) {
                            throw Horizon::System::RuntimeException("FBX contains zlib-compressed arrays, but libz.so.1 could not be loaded");
                        }
                        outBytes.resize(expectedBytes);
                        if (!zlib.decompress(&data[propPos], compLen, outBytes.data(), expectedBytes)) {
                            throw Horizon::System::RuntimeException("Failed to decompress zlib-compressed FBX array");
                        }
                        return true;
                    }
                    return false;
                }

                inline void decodeVerticesProperty(const std::vector<uint8_t>& data,
                                                   size_t propPos,
                                                   size_t propEnd,
                                                   std::vector<Vec3>& outVerts) {
                    char type = 0;
                    uint32_t count = 0;
                    std::vector<uint8_t> bytes;
                    if (!readBinaryArrayPayload(data, propPos, propEnd, type, count, bytes)) return;

                    if (type == 'd') {
                        size_t numTriples = count / 3;
                        outVerts.reserve(outVerts.size() + numTriples);
                        for (size_t i = 0; i + 2 < count; i += 3) {
                            double x = 0.0, y = 0.0, z = 0.0;
                            std::memcpy(&x, &bytes[i * 8], 8);
                            std::memcpy(&y, &bytes[(i + 1) * 8], 8);
                            std::memcpy(&z, &bytes[(i + 2) * 8], 8);
                            outVerts.push_back({static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)});
                        }
                    } else if (type == 'f') {
                        size_t numTriples = count / 3;
                        outVerts.reserve(outVerts.size() + numTriples);
                        for (size_t i = 0; i + 2 < count; i += 3) {
                            float x = 0.0f, y = 0.0f, z = 0.0f;
                            std::memcpy(&x, &bytes[i * 4], 4);
                            std::memcpy(&y, &bytes[(i + 1) * 4], 4);
                            std::memcpy(&z, &bytes[(i + 2) * 4], 4);
                            outVerts.push_back({x, y, z});
                        }
                    }
                }

                inline void decodeIndicesProperty(const std::vector<uint8_t>& data,
                                                  size_t propPos,
                                                  size_t propEnd,
                                                  std::vector<int32_t>& outIndices) {
                    char type = 0;
                    uint32_t count = 0;
                    std::vector<uint8_t> bytes;
                    if (!readBinaryArrayPayload(data, propPos, propEnd, type, count, bytes)) return;

                    if (type == 'i') {
                        outIndices.reserve(outIndices.size() + count);
                        for (uint32_t i = 0; i < count; ++i) {
                            int32_t v = 0;
                            std::memcpy(&v, &bytes[static_cast<size_t>(i) * 4], 4);
                            outIndices.push_back(v);
                        }
                    } else if (type == 'l') {
                        outIndices.reserve(outIndices.size() + count);
                        for (uint32_t i = 0; i < count; ++i) {
                            int64_t v = 0;
                            std::memcpy(&v, &bytes[static_cast<size_t>(i) * 8], 8);
                            outIndices.push_back(static_cast<int32_t>(v));
                        }
                    }
                }

                inline bool parseBinaryNode(const std::vector<uint8_t>& data,
                                            size_t& offset,
                                            bool is64,
                                            Mesh3D* mesh,
                                            GeomBuffer* activeGeom) {
                    const size_t headerSize = is64 ? 25 : 13;
                    if (offset + headerSize > data.size()) return false;

                    uint64_t endOffset = 0;
                    uint64_t numProperties = 0;
                    uint64_t propertyListLen = 0;
                    uint8_t nameLen = 0;

                    if (is64) {
                        endOffset = readU64LE(&data[offset]);
                        numProperties = readU64LE(&data[offset + 8]);
                        propertyListLen = readU64LE(&data[offset + 16]);
                        nameLen = data[offset + 24];
                    } else {
                        endOffset = readU32LE(&data[offset]);
                        numProperties = readU32LE(&data[offset + 4]);
                        propertyListLen = readU32LE(&data[offset + 8]);
                        nameLen = data[offset + 12];
                    }

                    if (endOffset == 0 && numProperties == 0 && propertyListLen == 0 && nameLen == 0) {
                        offset += headerSize;
                        return false;
                    }

                    size_t pos = offset + headerSize;
                    if (endOffset > data.size() || pos + nameLen > endOffset) return false;

                    std::string name(reinterpret_cast<const char*>(&data[pos]), nameLen);
                    pos += nameLen;

                    if (pos + propertyListLen > endOffset) return false;
                    size_t propEnd = pos + static_cast<size_t>(propertyListLen);

                    if (name == "Geometry") {
                        GeomBuffer geom;
                        size_t childPos = propEnd;
                        while (childPos < static_cast<size_t>(endOffset)) {
                            if (!parseBinaryNode(data, childPos, is64, mesh, &geom)) break;
                        }
                        appendGeometryToMesh(mesh, geom);
                    } else {
                        if (activeGeom && numProperties >= 1) {
                            if (name == "Vertices") {
                                decodeVerticesProperty(data, pos, propEnd, activeGeom->verts);
                            } else if (name == "PolygonVertexIndex") {
                                decodeIndicesProperty(data, pos, propEnd, activeGeom->polyIndices);
                            }
                        }
                        size_t childPos = propEnd;
                        while (childPos < static_cast<size_t>(endOffset)) {
                            if (!parseBinaryNode(data, childPos, is64, mesh, activeGeom)) break;
                        }
                    }

                    offset = static_cast<size_t>(endOffset);
                    return true;
                }

                inline void parseBinaryFBX(const std::vector<uint8_t>& data, Mesh3D* mesh) {
                    if (data.size() < 27) return;
                    uint32_t version = readU32LE(&data[23]);
                    bool is64 = (version >= 7500);
                    size_t offset = 27;
                    GeomBuffer fallbackGeom;
                    while (offset < data.size()) {
                        if (!parseBinaryNode(data, offset, is64, mesh, &fallbackGeom)) break;
                    }
                    if (mesh->triangles.empty()) {
                        appendGeometryToMesh(mesh, fallbackGeom);
                    }
                }

                inline bool isIdentChar(char c) {
                    unsigned char uc = static_cast<unsigned char>(c);
                    return std::isalnum(uc) || c == '_';
                }

                inline size_t skipAsciiCommentAndSpace(const std::string& text, size_t pos) {
                    while (pos < text.size()) {
                        unsigned char c = static_cast<unsigned char>(text[pos]);
                        if (std::isspace(c)) {
                            ++pos;
                        } else if (text[pos] == ';') {
                            while (pos < text.size() && text[pos] != '\n') ++pos;
                        } else {
                            break;
                        }
                    }
                    return pos;
                }

                inline size_t findAsciiArrayBlock(const std::string& text,
                                                  size_t pos,
                                                  std::string& outBlock) {
                    // Skip optional '*<count>' and whitespace/comments to '{'
                    while (pos < text.size()) {
                        pos = skipAsciiCommentAndSpace(text, pos);
                        if (pos >= text.size()) return std::string::npos;
                        if (text[pos] == '{') {
                            ++pos;
                            break;
                        }
                        if (text[pos] == '*') {
                            ++pos;
                            while (pos < text.size() && std::isdigit(static_cast<unsigned char>(text[pos]))) ++pos;
                            continue;
                        }
                        // Unexpected token before '{'
                        return std::string::npos;
                    }
                    size_t start = pos;
                    int depth = 1;
                    while (pos < text.size() && depth > 0) {
                        if (text[pos] == '"') {
                            ++pos;
                            while (pos < text.size()) {
                                if (text[pos] == '\\' && pos + 1 < text.size()) {
                                    pos += 2;
                                    continue;
                                }
                                if (text[pos] == '"') {
                                    ++pos;
                                    break;
                                }
                                ++pos;
                            }
                            continue;
                        }
                        if (text[pos] == ';') {
                            while (pos < text.size() && text[pos] != '\n') ++pos;
                            continue;
                        }
                        if (text[pos] == '{') {
                            ++depth;
                        } else if (text[pos] == '}') {
                            --depth;
                            if (depth == 0) {
                                outBlock.assign(text, start, pos - start);
                                return pos + 1;
                            }
                        }
                        ++pos;
                    }
                    return std::string::npos;
                }

                template <typename T, typename ParseFn>
                inline void parseAsciiNumberList(const std::string& block, std::vector<T>& out, ParseFn&& parseFn) {
                    size_t i = 0;
                    const size_t n = block.size();
                    while (i < n) {
                        i = skipAsciiCommentAndSpace(block, i);
                        if (i >= n) break;
                        if (block[i] == 'a' && i + 1 < n && block[i + 1] == ':') {
                            i += 2;
                            continue;
                        }
                        if (block[i] == ',') {
                            ++i;
                            continue;
                        }
                        if (block[i] == '-' || block[i] == '+' || block[i] == '.' ||
                            std::isdigit(static_cast<unsigned char>(block[i]))) {
                            const char* startPtr = block.c_str() + i;
                            char* endPtr = nullptr;
                            T val = parseFn(startPtr, &endPtr);
                            if (endPtr && endPtr != startPtr) {
                                out.push_back(val);
                                i = static_cast<size_t>(endPtr - block.c_str());
                                continue;
                            }
                        }
                        ++i;
                    }
                }

                inline void parseAsciiFBX(const std::vector<uint8_t>& data, Mesh3D* mesh) {
                    std::string text(reinterpret_cast<const char*>(data.data()), data.size());
                    GeomBuffer pending;

                    size_t pos = 0;
                    while (pos < text.size()) {
                        pos = skipAsciiCommentAndSpace(text, pos);
                        if (pos >= text.size()) break;

                        if (text[pos] == '"') {
                            ++pos;
                            while (pos < text.size()) {
                                if (text[pos] == '\\' && pos + 1 < text.size()) {
                                    pos += 2;
                                    continue;
                                }
                                if (text[pos] == '"') {
                                    ++pos;
                                    break;
                                }
                                ++pos;
                            }
                            continue;
                        }

                        bool atBoundary = (pos == 0) || !isIdentChar(text[pos - 1]);
                        if (atBoundary && text.compare(pos, 9, "Vertices:") == 0) {
                            std::string block;
                            size_t nextPos = findAsciiArrayBlock(text, pos + 9, block);
                            if (nextPos != std::string::npos) {
                                if (!pending.verts.empty() && !pending.polyIndices.empty()) {
                                    appendGeometryToMesh(mesh, pending);
                                    pending.verts.clear();
                                    pending.polyIndices.clear();
                                }
                                std::vector<float> coords;
                                parseAsciiNumberList<float>(block, coords, [](const char* s, char** e) {
                                    return static_cast<float>(std::strtod(s, e));
                                });
                                for (size_t k = 0; k + 2 < coords.size(); k += 3) {
                                    pending.verts.push_back({coords[k], coords[k + 1], coords[k + 2]});
                                }
                                pos = nextPos;
                                continue;
                            }
                        } else if (atBoundary && text.compare(pos, 19, "PolygonVertexIndex:") == 0) {
                            std::string block;
                            size_t nextPos = findAsciiArrayBlock(text, pos + 19, block);
                            if (nextPos != std::string::npos) {
                                parseAsciiNumberList<int32_t>(block, pending.polyIndices, [](const char* s, char** e) {
                                    return static_cast<int32_t>(std::strtol(s, e, 10));
                                });
                                if (!pending.verts.empty() && !pending.polyIndices.empty()) {
                                    appendGeometryToMesh(mesh, pending);
                                    pending.verts.clear();
                                    pending.polyIndices.clear();
                                }
                                pos = nextPos;
                                continue;
                            }
                        }
                        ++pos;
                    }

                    if (!pending.verts.empty() && !pending.polyIndices.empty()) {
                        appendGeometryToMesh(mesh, pending);
                    }
                }

            } // namespace _detail

            inline Mesh3D* load(const std::string& path) {
                std::ifstream ifs(path, std::ios::binary | std::ios::ate);
                if (!ifs.is_open()) {
                    throw Horizon::System::RuntimeException("FBX file not found: " + path);
                }

                std::ifstream::pos_type endPos = ifs.tellg();
                if (endPos < 0) {
                    throw Horizon::System::RuntimeException("Failed to read FBX file size: " + path);
                }
                size_t fileSize = static_cast<size_t>(endPos);
                std::vector<uint8_t> data(fileSize);
                ifs.seekg(0, std::ios::beg);
                if (fileSize > 0 && !ifs.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(fileSize))) {
                    throw Horizon::System::RuntimeException("Failed to read FBX file: " + path);
                }

                auto mesh = std::make_unique<Mesh3D>();
                constexpr const char kBinaryMagic[21] = "Kaydara FBX Binary  ";
                if (data.size() >= 27 && std::memcmp(data.data(), kBinaryMagic, 21) == 0) {
                    _detail::parseBinaryFBX(data, mesh.get());
                } else {
                    _detail::parseAsciiFBX(data, mesh.get());
                }

                if (mesh->triangles.empty()) {
                    throw Horizon::System::RuntimeException("FBX file contains no triangles: " + path);
                }

                mesh->recomputeNormals();
                return mesh.release();
            }

        } // namespace FBX

        // =====================================================================
        // 7. Scene3D
        // =====================================================================

        class Scene3D : public System::Distributed::BaseUnit {
        public:
            Camera3D* camera = nullptr;
            std::vector<Light3D*> lights;
            std::vector<Mesh3D*> meshes;
            float ambient = 0.22f;
            uint32_t bgColor = 0xFF101624;
            std::mutex mtx;

            Scene3D() : BaseUnit("Scene3D") {}

            Scene3D* setCamera(Camera3D* c) {
                std::lock_guard<std::mutex> lock(mtx);
                camera = c;
                return this;
            }

            Scene3D* addLight(Light3D* l) {
                std::lock_guard<std::mutex> lock(mtx);
                if (l) lights.push_back(l);
                return this;
            }

            Scene3D* addMesh(Mesh3D* m) {
                std::lock_guard<std::mutex> lock(mtx);
                if (m) meshes.push_back(m);
                return this;
            }

            Scene3D* setAmbient(float a) {
                std::lock_guard<std::mutex> lock(mtx);
                ambient = a;
                return this;
            }

            Scene3D* setBackground(int r, int g, int b) {
                std::lock_guard<std::mutex> lock(mtx);
                uint32_t cr = static_cast<uint32_t>(std::clamp(r, 0, 255));
                uint32_t cg = static_cast<uint32_t>(std::clamp(g, 0, 255));
                uint32_t cb = static_cast<uint32_t>(std::clamp(b, 0, 255));
                bgColor = (0xFFu << 24) | (cr << 16) | (cg << 8) | cb;
                return this;
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        // =====================================================================
        // 8. Viewport3D (Software Z-Buffer Blinn-Phong Renderer)
        // =====================================================================

        class Viewport3D : public System::Distributed::BaseUnit {
        public:
            Scene3D* scene = nullptr;
            bool customBounds = false;
            int bx = 0, by = 0, bw = 0, bh = 0;
            bool forceWireframe = false;
            std::vector<uint32_t> colorBuf;
            std::vector<float> depthBuf;
            std::mutex mtx;

            Viewport3D(Scene3D* s = nullptr) : BaseUnit("Viewport3D"), scene(s) {}

            Viewport3D* setScene(Scene3D* s) {
                std::lock_guard<std::mutex> lock(mtx);
                scene = s;
                return this;
            }

            Viewport3D* setBounds(int x, int y, int w, int h) {
                std::lock_guard<std::mutex> lock(mtx);
                customBounds = true;
                bx = x;
                by = y;
                bw = w;
                bh = h;
                return this;
            }

            Viewport3D* setWireframe(bool w) {
                std::lock_guard<std::mutex> lock(mtx);
                forceWireframe = w;
                return this;
            }

            void draw(Display* d, ::Window win, GC gc) override {
#ifdef HORIZON_HAS_X11
                if (!d || !win) return;
                ::Window rootRet = 0;
                int xRet = 0, yRet = 0;
                unsigned int wRet = 1, hRet = 1, bRet = 0, dRet = 0;
                if (XGetGeometry(d, win, &rootRet, &xRet, &yRet, &wRet, &hRet, &bRet, &dRet)) {
                    drawLayout(d, win, gc, 0, 0, static_cast<int>(wRet), static_cast<int>(hRet));
                }
#else
                (void)d; (void)win; (void)gc;
#endif
            }

            void drawLayout(Display* d, ::Window win, GC gc, int x, int y, int width, int height) override {
                std::lock_guard<std::mutex> lock(mtx);

                int rx = customBounds ? (x + bx) : x;
                int ry = customBounds ? (y + by) : y;
                int rw = customBounds ? bw : width;
                int rh = customBounds ? bh : height;
                if (rw < 1) rw = 1;
                if (rh < 1) rh = 1;

                const size_t pixelCount = static_cast<size_t>(rw) * static_cast<size_t>(rh);

                Camera3D* cam = nullptr;
                std::vector<Light3D*> sceneLights;
                std::vector<Mesh3D*> sceneMeshes;
                float ambient = 0.22f;
                uint32_t bgColor = 0xFF101624;

                if (scene) {
                    std::lock_guard<std::mutex> sLock(scene->mtx);
                    cam = scene->camera;
                    sceneLights = scene->lights;
                    sceneMeshes = scene->meshes;
                    ambient = scene->ambient;
                    bgColor = scene->bgColor;
                }

                colorBuf.assign(pixelCount, bgColor);
                depthBuf.assign(pixelCount, 1e30f);

                if (scene) {
                    Vec3 camPos{0.0f, 2.0f, 6.0f};
                    Vec3 camTarget{0.0f, 0.0f, 0.0f};
                    Vec3 camUp{0.0f, 1.0f, 0.0f};
                    float fovDeg = 55.0f;
                    float nearPlane = 0.1f;
                    float farPlane = 200.0f;

                    if (cam) {
                        std::lock_guard<std::mutex> cLock(cam->mtx);
                        camPos = cam->position;
                        camTarget = cam->target;
                        camUp = cam->up;
                        fovDeg = cam->fovDeg;
                        nearPlane = cam->nearPlane;
                        farPlane = cam->farPlane;
                    }

                    struct LightSnap {
                        Vec3 pos;
                        Vec3 dir;
                        Vec3 color;
                        float intensity;
                        bool directional;
                    };
                    std::vector<LightSnap> lightSnaps;
                    lightSnaps.reserve(sceneLights.size());
                    for (Light3D* l : sceneLights) {
                        if (!l) continue;
                        std::lock_guard<std::mutex> lLock(l->mtx);
                        lightSnaps.push_back({l->position, l->direction, l->color, l->intensity, l->directional});
                    }
                    if (lightSnaps.empty()) {
                        lightSnaps.push_back({
                            {5.0f, 8.0f, 5.0f},
                            {-0.5f, -1.0f, -0.5f},
                            {1.0f, 0.98f, 0.92f},
                            1.0f,
                            true
                        });
                    }

                    Mat4 view = Mat4::lookAt(camPos, camTarget, camUp);
                    Mat4 proj = Mat4::perspective(fovDeg, static_cast<float>(rw) / static_cast<float>(rh), nearPlane, farPlane);
                    Mat4 vp = proj.mul(view);

                    struct CachedVert {
                        Vec3 wp;
                        Vec4 clip;
                        Vec3 wn;
                        Vec3 col;
                    };
                    std::vector<CachedVert> vcache;

                    for (Mesh3D* mesh : sceneMeshes) {
                        if (!mesh) continue;
                        std::lock_guard<std::mutex> mLock(mesh->mtx);
                        if (mesh->vertices.empty() || mesh->triangles.empty()) continue;

                        Mat4 model = Mat4::trs(mesh->position, mesh->rotation, mesh->scale);
                        Mat4 mvp = vp.mul(model);
                        Mat4 normMat = model.normalMatrix();
                        bool wire = mesh->wireframe || forceWireframe;
                        Vec3 baseCol = mesh->color;

                        auto shadeVertex = [&](const Vec3& wp, const Vec3& wn) -> Vec3 {
                            Vec3 N = wn.normalized();
                            Vec3 V = (camPos - wp).normalized();
                            Vec3 accum = baseCol * ambient;
                            for (const auto& lt : lightSnaps) {
                                Vec3 L = lt.directional ? (-lt.dir).normalized() : (lt.pos - wp).normalized();
                                float diff = std::max(0.0f, N.dot(L));
                                Vec3 H = (L + V).normalized();
                                float spec = (diff > 0.0f) ? std::pow(std::max(0.0f, N.dot(H)), 32.0f) : 0.0f;
                                float atten = 1.0f;
                                if (!lt.directional) {
                                    float dist = (lt.pos - wp).length();
                                    atten = 1.0f / (1.0f + 0.02f * dist + 0.002f * dist * dist);
                                }
                                float factor = lt.intensity * atten;
                                accum.x += (baseCol.x * diff + 0.35f * spec) * lt.color.x * factor;
                                accum.y += (baseCol.y * diff + 0.35f * spec) * lt.color.y * factor;
                                accum.z += (baseCol.z * diff + 0.35f * spec) * lt.color.z * factor;
                            }
                            accum.x = std::clamp(accum.x, 0.0f, 1.0f);
                            accum.y = std::clamp(accum.y, 0.0f, 1.0f);
                            accum.z = std::clamp(accum.z, 0.0f, 1.0f);
                            return accum;
                        };

                        const int nVerts = static_cast<int>(mesh->vertices.size());
                        const bool hasNormals = (mesh->normals.size() == mesh->vertices.size());

                        if (hasNormals) {
                            vcache.resize(static_cast<size_t>(nVerts));
                            for (int i = 0; i < nVerts; ++i) {
                                Vec3 p = mesh->vertices[static_cast<size_t>(i)];
                                Vec3 wp = model.mulPoint(p);
                                Vec4 cp = mvp.mulVec4(Vec4{p.x, p.y, p.z, 1.0f});
                                Vec3 wn = normMat.mulDir(mesh->normals[static_cast<size_t>(i)]).normalized();
                                Vec3 vc = (cp.w > 0.05f) ? shadeVertex(wp, wn) : baseCol;
                                vcache[static_cast<size_t>(i)] = {wp, cp, wn, vc};
                            }
                        }

                        const float halfW = static_cast<float>(rw) * 0.5f;
                        const float halfH = static_cast<float>(rh) * 0.5f;

                        for (const auto& t : mesh->triangles) {
                            if (t.i0 < 0 || t.i0 >= nVerts ||
                                t.i1 < 0 || t.i1 >= nVerts ||
                                t.i2 < 0 || t.i2 >= nVerts) {
                                continue;
                            }

                            Vec4 c0, c1, c2;
                            Vec3 col0, col1, col2;

                            if (hasNormals) {
                                const auto& cv0 = vcache[static_cast<size_t>(t.i0)];
                                const auto& cv1 = vcache[static_cast<size_t>(t.i1)];
                                const auto& cv2 = vcache[static_cast<size_t>(t.i2)];
                                c0 = cv0.clip; c1 = cv1.clip; c2 = cv2.clip;
                                if (c0.w <= 0.05f || c1.w <= 0.05f || c2.w <= 0.05f) continue;
                                col0 = cv0.col; col1 = cv1.col; col2 = cv2.col;
                            } else {
                                const Vec3& p0 = mesh->vertices[static_cast<size_t>(t.i0)];
                                const Vec3& p1 = mesh->vertices[static_cast<size_t>(t.i1)];
                                const Vec3& p2 = mesh->vertices[static_cast<size_t>(t.i2)];
                                c0 = mvp.mulVec4(Vec4{p0.x, p0.y, p0.z, 1.0f});
                                c1 = mvp.mulVec4(Vec4{p1.x, p1.y, p1.z, 1.0f});
                                c2 = mvp.mulVec4(Vec4{p2.x, p2.y, p2.z, 1.0f});
                                if (c0.w <= 0.05f || c1.w <= 0.05f || c2.w <= 0.05f) continue;
                                Vec3 wp0 = model.mulPoint(p0);
                                Vec3 wp1 = model.mulPoint(p1);
                                Vec3 wp2 = model.mulPoint(p2);
                                Vec3 fn = (wp1 - wp0).cross(wp2 - wp0).normalized();
                                col0 = shadeVertex(wp0, fn);
                                col1 = shadeVertex(wp1, fn);
                                col2 = shadeVertex(wp2, fn);
                            }

                            float invW0 = 1.0f / c0.w;
                            float invW1 = 1.0f / c1.w;
                            float invW2 = 1.0f / c2.w;

                            float sx0 = (c0.x * invW0 + 1.0f) * halfW;
                            float sy0 = (1.0f - c0.y * invW0) * halfH;
                            float sz0 = c0.z * invW0;

                            float sx1 = (c1.x * invW1 + 1.0f) * halfW;
                            float sy1 = (1.0f - c1.y * invW1) * halfH;
                            float sz1 = c1.z * invW1;

                            float sx2 = (c2.x * invW2 + 1.0f) * halfW;
                            float sy2 = (1.0f - c2.y * invW2) * halfH;
                            float sz2 = c2.z * invW2;

                            // Screen Y points downward, so front-facing CCW triangles have negative signed area.
                            float area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
                            if (!wire && area >= -1e-6f) continue;

                            if (wire) {
                                uint32_t wireCol = packRGB(baseCol);
                                drawClippedLine(sx0, sy0, sz0, sx1, sy1, sz1, rw, rh, wireCol);
                                drawClippedLine(sx1, sy1, sz1, sx2, sy2, sz2, rw, rh, wireCol);
                                drawClippedLine(sx2, sy2, sz2, sx0, sy0, sz0, rw, rh, wireCol);
                                continue;
                            }

                            int minX = std::max(0, static_cast<int>(std::floor(std::min({sx0, sx1, sx2}))));
                            int maxX = std::min(rw - 1, static_cast<int>(std::ceil(std::max({sx0, sx1, sx2}))));
                            int minY = std::max(0, static_cast<int>(std::floor(std::min({sy0, sy1, sy2}))));
                            int maxY = std::min(rh - 1, static_cast<int>(std::ceil(std::max({sy0, sy1, sy2}))));
                            if (minX > maxX || minY > maxY) continue;

                            const float invArea = 1.0f / area;

                            for (int py = minY; py <= maxY; ++py) {
                                float fy = static_cast<float>(py) + 0.5f;
                                size_t rowOffset = static_cast<size_t>(py) * static_cast<size_t>(rw);
                                for (int px = minX; px <= maxX; ++px) {
                                    float fx = static_cast<float>(px) + 0.5f;

                                    float w0 = ((sx2 - sx1) * (fy - sy1) - (sy2 - sy1) * (fx - sx1)) * invArea;
                                    if (w0 < 0.0f) continue;
                                    float w1 = ((sx0 - sx2) * (fy - sy2) - (sy0 - sy2) * (fx - sx2)) * invArea;
                                    if (w1 < 0.0f) continue;
                                    float w2 = 1.0f - w0 - w1;
                                    if (w2 < 0.0f) continue;

                                    float z = w0 * sz0 + w1 * sz1 + w2 * sz2;
                                    if (z < -1.0f || z > 1.0f) continue;

                                    size_t idx = rowOffset + static_cast<size_t>(px);
                                    if (z < depthBuf[idx]) {
                                        depthBuf[idx] = z;
                                        float r = w0 * col0.x + w1 * col1.x + w2 * col2.x;
                                        float g = w0 * col0.y + w1 * col1.y + w2 * col2.y;
                                        float b = w0 * col0.z + w1 * col1.z + w2 * col2.z;
                                        colorBuf[idx] = packRGB({r, g, b});
                                    }
                                }
                            }
                        }
                    }
                }

#ifdef HORIZON_HAS_X11
                if (d && win) {
                    int depth = DefaultDepth(d, DefaultScreen(d));
                    XImage* ximg = XCreateImage(
                        d, DefaultVisual(d, DefaultScreen(d)), depth, ZPixmap, 0,
                        reinterpret_cast<char*>(colorBuf.data()),
                        static_cast<unsigned int>(rw), static_cast<unsigned int>(rh),
                        32, 0);
                    if (ximg) {
                        XPutImage(d, win, gc, ximg, 0, 0, rx, ry,
                                  static_cast<unsigned int>(rw), static_cast<unsigned int>(rh));
                        ximg->data = nullptr;
                        XDestroyImage(ximg);
                    }
                }
#else
                (void)d; (void)win; (void)gc;
#endif
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            static uint32_t packRGB(const Vec3& c) {
                uint32_t r = static_cast<uint32_t>(std::clamp(c.x * 255.0f, 0.0f, 255.0f));
                uint32_t g = static_cast<uint32_t>(std::clamp(c.y * 255.0f, 0.0f, 255.0f));
                uint32_t b = static_cast<uint32_t>(std::clamp(c.z * 255.0f, 0.0f, 255.0f));
                return (0xFFu << 24) | (r << 16) | (g << 8) | b;
            }

            void drawClippedLine(float x0, float y0, float z0,
                                 float x1, float y1, float z1,
                                 int rw, int rh, uint32_t col) {
                // Liang-Barsky clip to [0, rw - 1] x [0, rh - 1] so offscreen projections
                // never trigger huge Bresenham loops.
                float t0 = 0.0f;
                float t1 = 1.0f;
                float dx = x1 - x0;
                float dy = y1 - y0;
                float maxX = static_cast<float>(rw - 1);
                float maxY = static_cast<float>(rh - 1);

                auto clipEdge = [&](float p, float q) -> bool {
                    if (std::fabs(p) < 1e-8f) {
                        return q >= 0.0f;
                    }
                    float r = q / p;
                    if (p < 0.0f) {
                        if (r > t1) return false;
                        if (r > t0) t0 = r;
                    } else {
                        if (r < t0) return false;
                        if (r < t1) t1 = r;
                    }
                    return true;
                };

                if (!clipEdge(-dx, x0)) return;
                if (!clipEdge(dx, maxX - x0)) return;
                if (!clipEdge(-dy, y0)) return;
                if (!clipEdge(dy, maxY - y0)) return;

                float cx0 = x0 + t0 * dx;
                float cy0 = y0 + t0 * dy;
                float cz0 = z0 + t0 * (z1 - z0);
                float cx1 = x0 + t1 * dx;
                float cy1 = y0 + t1 * dy;
                float cz1 = z0 + t1 * (z1 - z0);

                int ix0 = std::clamp(static_cast<int>(std::lround(cx0)), 0, rw - 1);
                int iy0 = std::clamp(static_cast<int>(std::lround(cy0)), 0, rh - 1);
                int ix1 = std::clamp(static_cast<int>(std::lround(cx1)), 0, rw - 1);
                int iy1 = std::clamp(static_cast<int>(std::lround(cy1)), 0, rh - 1);

                int adx = std::abs(ix1 - ix0);
                int ady = std::abs(iy1 - iy0);
                int sx = (ix0 < ix1) ? 1 : -1;
                int sy = (iy0 < iy1) ? 1 : -1;
                int err = adx - ady;
                int totalSteps = std::max(adx, ady);
                int step = 0;

                int cx = ix0;
                int cy = iy0;
                while (true) {
                    float t = (totalSteps > 0) ? (static_cast<float>(step) / static_cast<float>(totalSteps)) : 0.0f;
                    float z = cz0 + t * (cz1 - cz0);
                    if (z >= -1.0f && z <= 1.0f) {
                        size_t idx = static_cast<size_t>(cy) * static_cast<size_t>(rw) + static_cast<size_t>(cx);
                        if (z <= depthBuf[idx] + 1e-4f) {
                            depthBuf[idx] = z;
                            colorBuf[idx] = col;
                        }
                    }
                    if (cx == ix1 && cy == iy1) break;
                    int e2 = 2 * err;
                    if (e2 > -ady) {
                        err -= ady;
                        cx += sx;
                    }
                    if (e2 < adx) {
                        err += adx;
                        cy += sy;
                    }
                    ++step;
                }
            }
        };

    } // namespace UI3D

    inline std::string horizon_to_string(const Horizon::UI3D::Vec3& v) {
        return v.toString();
    }
} // namespace Horizon
