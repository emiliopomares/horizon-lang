import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Add X11 includes
content = content.replace("#include <future>", "#include <future>\n#include <X11/Xlib.h>\n#include <X11/Xutil.h>\n#include <sys/ioctl.h>\n#include <linux/videodev2.h>")

# Update Vision, Devices, and UI namespaces
new_namespaces = r"""
        namespace Vision {
            struct Image {
                int32_t width = 0;
                int32_t height = 0;
                std::vector<uint8_t> data; // RGB24
            };
        }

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

            class Camera : public Distributed::BaseUnit {
            public:
                Dataflow::Outlet<Vision::Image> stream;
                bool _is_singleton = false;
                std::thread pumpThread;
                std::atomic<bool> active{true};
                
                Camera() : BaseUnit("Camera") {
                    pumpThread = std::thread([this]() {
                        int frameCount = 0;
                        while (active) {
                            Vision::Image img;
                            img.width = 320;
                            img.height = 240;
                            img.data.resize(img.width * img.height * 3);
                            
                            // Generate some moving patterns to simulate video
                            for(int y=0; y<img.height; ++y) {
                                for(int x=0; x<img.width; ++x) {
                                    int idx = (y * img.width + x) * 3;
                                    img.data[idx] = (x + frameCount) % 256;     // R
                                    img.data[idx+1] = (y + frameCount) % 256;   // G
                                    img.data[idx+2] = (x + y + frameCount) % 256; // B
                                }
                            }
                            stream.emit(img);
                            frameCount += 5;
                            std::this_thread::sleep_for(std::chrono::milliseconds(33)); // ~30fps
                        }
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
                auto c = new Camera();
                c->unitName = "Camera:" + id;
                return c;
            }
        }

        namespace UI {
            class Window : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                bool _is_singleton = false;
                Display* display = nullptr;
                ::Window window;
                GC gc;
                XImage* ximage = nullptr;
                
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
                        
                        // In a real implementation we'd use XShm or similar
                        // For this demo, we just draw a notification
                        XClearWindow(display, window);
                        std::string msg = "Stream: " + std::to_string(img.width) + "x" + std::to_string(img.height);
                        XDrawString(display, window, gc, 50, 50, msg.c_str(), msg.length());
                        
                        // Draw a small colorful rectangle that moves with the "video"
                        int offset = (int)img.data[0];
                        XSetForeground(display, gc, (offset << 16) | (offset << 8) | offset);
                        XFillRectangle(display, window, gc, 100 + (offset % 100), 100 + (offset % 100), 200, 200);
                        XSetForeground(display, gc, BlackPixel(display, DefaultScreen(display)));
                        
                        XFlush(display);
                    });
                }
                
                ~Window() {
                    if (display) XCloseDisplay(display);
                }
                
                void wait() {}
                void kill() {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };
        }"""

# Replace the previous stubs
pattern = r'\s+namespace System \{\s+namespace Vision \{.*?\}\s+namespace UI \{.*?\}\s+\}'
content = re.sub(pattern, "\n    namespace System {" + new_namespaces + "\n    }", content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
