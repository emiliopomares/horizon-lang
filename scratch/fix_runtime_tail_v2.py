import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Correct the ending of the file
tail_pattern = r'class Window : public Distributed::BaseUnit \{.*$'
new_tail = r"""class Window : public Distributed::BaseUnit {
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
        }
    }
}
"""

content = re.sub(tail_pattern, new_tail, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
