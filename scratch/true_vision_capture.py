import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Add necessary includes for mmap
if "#include <sys/mman.h>" not in content:
    content = content.replace("#include <sys/socket.h>", "#include <sys/socket.h>\n#include <sys/mman.h>")

# Update Camera with real V4L2 capture
camera_implementation = r"""
        namespace Devices {
            inline std::vector<std::string> FindDevices() {
                std::vector<std::string> devices;
                for (int i = 0; i < 16; ++i) {
                    std::string path = "/dev/video" + std::to_string(i);
                    int fd = open(path.c_str(), O_RDWR);
                    if (fd != -1) {
                        v4l2_capability cap;
                        if (ioctl(fd, VIDIOC_QUERYCAP, &cap) == 0) {
                            if (cap.capabilities & V4L2_CAP_VIDEO_CAPTURE) {
                                devices.push_back(path);
                            }
                        }
                        close(fd);
                    }
                }
                return devices;
            }

            struct V4L2Buffer {
                void* start;
                size_t length;
            };

            class Camera : public Distributed::BaseUnit {
            public:
                Dataflow::Outlet<Vision::Image> stream;
                bool _is_singleton = false;
                std::thread pumpThread;
                std::atomic<bool> active{true};
                std::string devicePath;
                
                Camera(std::string path = "/dev/video0") : BaseUnit("Camera"), devicePath(path) {
                    pumpThread = std::thread([this]() {
                        int fd = open(devicePath.c_str(), O_RDWR);
                        if (fd == -1) {
                            std::cerr << "Failed to open camera: " << devicePath << std::endl;
                            return;
                        }

                        v4l2_format fmt = {0};
                        fmt.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                        fmt.fmt.pix.width = 640;
                        fmt.fmt.pix.height = 480;
                        fmt.fmt.pix.pixelformat = V4L2_PIX_FMT_YUYV;
                        fmt.fmt.pix.field = V4L2_FIELD_NONE;
                        
                        if (ioctl(fd, VIDIOC_S_FMT, &fmt) == -1) {
                            std::cerr << "Failed to set V4L2 format" << std::endl;
                            close(fd);
                            return;
                        }

                        v4l2_requestbuffers req = {0};
                        req.count = 4;
                        req.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                        req.memory = V4L2_MEMORY_MMAP;
                        ioctl(fd, VIDIOC_REQBUFS, &req);

                        std::vector<V4L2Buffer> buffers(req.count);
                        for (int i = 0; i < req.count; ++i) {
                            v4l2_buffer buf = {0};
                            buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                            buf.memory = V4L2_MEMORY_MMAP;
                            buf.index = i;
                            ioctl(fd, VIDIOC_QUERYBUF, &buf);
                            buffers[i].length = buf.length;
                            buffers[i].start = mmap(NULL, buf.length, PROT_READ | PROT_WRITE, MAP_SHARED, fd, buf.m.offset);
                            ioctl(fd, VIDIOC_QBUF, &buf);
                        }

                        v4l2_buf_type type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                        ioctl(fd, VIDIOC_STREAMON, &type);

                        while (active) {
                            v4l2_buffer buf = {0};
                            buf.type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
                            buf.memory = V4L2_MEMORY_MMAP;
                            if (ioctl(fd, VIDIOC_DQBUF, &buf) != -1) {
                                Vision::Image img;
                                img.width = 640;
                                img.height = 480;
                                img.data.resize(img.width * img.height * 3);
                                
                                // YUYV to RGB conversion
                                unsigned char* src = (unsigned char*)buffers[buf.index].start;
                                unsigned char* dst = img.data.data();
                                for (int i = 0, j = 0; i < img.width * img.height * 2; i += 4, j += 6) {
                                    int y0 = src[i];
                                    int u  = src[i+1] - 128;
                                    int y1 = src[i+2];
                                    int v  = src[i+3] - 128;

                                    auto clamp = [](double v) { return (unsigned char)(v < 0 ? 0 : (v > 255 ? 255 : v)); };
                                    dst[j]   = clamp(y0 + 1.402 * v);
                                    dst[j+1] = clamp(y0 - 0.344136 * u - 0.714136 * v);
                                    dst[j+2] = clamp(y0 + 1.772 * u);
                                    dst[j+3] = clamp(y1 + 1.402 * v);
                                    dst[j+4] = clamp(y1 - 0.344136 * u - 0.714136 * v);
                                    dst[j+5] = clamp(y1 + 1.772 * u);
                                }
                                
                                stream = img;
                                ioctl(fd, VIDIOC_QBUF, &buf);
                            }
                            std::this_thread::sleep_for(std::chrono::milliseconds(10));
                        }

                        ioctl(fd, VIDIOC_STREAMOFF, &type);
                        for (auto& b : buffers) munmap(b.start, b.length);
                        close(fd);
                    });
                }
                
                ~Camera() {
                    active = false;
                    if (pumpThread.joinable()) pumpThread.join();
                }
                
                void wait() {}
                void kill() { active = false; }
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };

            inline Camera* GetCamera(std::string id) {
                auto c = new Camera(id);
                c->unitName = "Camera:" + id;
                return c;
            }
        }
"""

# Update Window with XPutImage for real display
window_implementation = r"""
        namespace UI {
            class Window : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                bool _is_singleton = false;
                Display* display = nullptr;
                ::Window window;
                GC gc;
                XImage* ximage = nullptr;
                std::vector<uint8_t> buffer;
                
                Window(std::string title = "Horizon View") : BaseUnit("Window") {
                    display = XOpenDisplay(NULL);
                    if (!display) {
                        std::cerr << "Failed to open X display" << std::endl;
                        return;
                    }
                    int screen = DefaultScreen(display);
                    window = XCreateSimpleWindow(display, RootWindow(display, screen), 10, 10, 640, 480, 1,
                                               BlackPixel(display, screen), WhitePixel(display, screen));
                    XStoreName(display, window, title.c_str());
                    XSelectInput(display, window, ExposureMask | KeyPressMask);
                    XMapWindow(display, window);
                    gc = DefaultGC(display, screen);
                    XFlush(display);

                    input.onUpdate([this](const Vision::Image& img) {
                        if (!display) return;
                        
                        // Convert RGB24 to X11 format (usually BGRx or similar)
                        // For simplicity, we'll try to match the screen depth
                        int depth = DefaultDepth(display, DefaultScreen(display));
                        if (depth != 24 && depth != 32) {
                            // Fallback to simple draw if depth is unusual
                            XClearWindow(display, window);
                            XDrawString(display, window, gc, 50, 50, "Unsupported Depth", 17);
                            XFlush(display);
                            return;
                        }

                        if (!ximage || ximage->width != img.width || ximage->height != img.height) {
                            if (ximage) XDestroyImage(ximage);
                            buffer.resize(img.width * img.height * 4);
                            ximage = XCreateImage(display, DefaultVisual(display, DefaultScreen(display)),
                                                depth, ZPixmap, 0, (char*)buffer.data(), img.width, img.height, 32, 0);
                        }

                        // Copy RGB to BGRx
                        for (int i = 0, j = 0; i < img.width * img.height * 3; i += 3, j += 4) {
                            buffer[j]   = img.data[i+2]; // B
                            buffer[j+1] = img.data[i+1]; // G
                            buffer[j+2] = img.data[i];   // R
                            buffer[j+3] = 0;             // x
                        }

                        XPutImage(display, window, gc, ximage, 0, 0, 0, 0, img.width, img.height);
                        XFlush(display);
                    });
                }
                
                ~Window() {
                    if (display) {
                        if (ximage) {
                            ximage->data = nullptr; // Buffer is owned by us
                            XDestroyImage(ximage);
                        }
                        XCloseDisplay(display);
                    }
                }
                
                void wait() {}
                void kill() {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };
        }
"""

# Replace the previous namespaces
pattern_devices = r'namespace Devices \{.*?\}'
content = re.sub(pattern_devices, camera_implementation, content, flags=re.DOTALL)

pattern_ui = r'namespace UI \{.*?\}'
content = re.sub(pattern_ui, window_implementation, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
