#pragma once

#include "horizon_runtime.hpp"

#ifdef __linux__
#include <linux/joystick.h>
#include <fcntl.h>
#include <unistd.h>
#include <poll.h>
#include <sys/ioctl.h>
#elif defined(_WIN32)
#include <windows.h>
#include <chrono>
#endif

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <initializer_list>
#include <mutex>
#include <ostream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace Horizon {
    namespace System {
        namespace Devices {

            namespace detail {
                inline std::string toLower(const std::string& s) {
                    std::string out = s;
                    for (char& ch : out) {
                        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
                    }
                    return out;
                }
#ifdef _WIN32
                struct WinXInputGamepad {
                    uint16_t wButtons;
                    uint8_t  bLeftTrigger;
                    uint8_t  bRightTrigger;
                    int16_t  sThumbLX;
                    int16_t  sThumbLY;
                    int16_t  sThumbRX;
                    int16_t  sThumbRY;
                };
                struct WinXInputState {
                    uint32_t dwPacketNumber;
                    WinXInputGamepad Gamepad;
                };
                using WinXInputGetStateFn = uint32_t(WINAPI*)(uint32_t, WinXInputState*);

                inline WinXInputGetStateFn loadXInputGetState() {
                    static std::mutex initMtx;
                    static bool tried = false;
                    static WinXInputGetStateFn fn = nullptr;
                    std::lock_guard<std::mutex> lock(initMtx);
                    if (!tried) {
                        tried = true;
                        const char* dlls[] = { "xinput1_4.dll", "xinput1_3.dll", "xinput9_1_0.dll" };
                        for (const char* name : dlls) {
                            HMODULE mod = LoadLibraryA(name);
                            if (mod) {
                                fn = reinterpret_cast<WinXInputGetStateFn>(GetProcAddress(mod, "XInputGetState"));
                                if (fn) break;
                            }
                        }
                    }
                    return fn;
                }
#endif
            } // namespace detail

            struct GamepadProfile {
                std::string name = "xbox";

                // Axis indices (-1 = unmapped)
                int32_t leftX = 0, leftY = 1;
                int32_t rightX = 3, rightY = 4;
                int32_t dpadX = 6, dpadY = 7;
                int32_t l2Axis = 2, r2Axis = 5;

                // Button indices (-1 = unmapped)
                // Physical diamond: south=bottom, east=right, west=left, north=top
                int32_t south = 0, east = 1, west = 2, north = 3;
                int32_t l1 = 4, r1 = 5;
                int32_t l2Btn = -1, r2Btn = -1;
                int32_t select = 6, start = 7, home = 8, capture = -1;
                int32_t l3 = 9, r3 = 10;

                static GamepadProfile xbox() {
                    return GamepadProfile{};
                }

                static GamepadProfile nsw() {
                    GamepadProfile p;
                    p.name = "nsw";
                    p.leftX = 0; p.leftY = 1;
                    p.rightX = 2; p.rightY = 3;
                    p.dpadX = 4; p.dpadY = 5;
                    p.l2Axis = -1; p.r2Axis = -1;
                    p.west = 0; p.south = 1; p.east = 2; p.north = 3;
                    p.l1 = 4; p.r1 = 5;
                    p.l2Btn = 6; p.r2Btn = 7;
                    p.select = 8; p.start = 9;
                    p.l3 = 10; p.r3 = 11;
                    p.home = 12; p.capture = 13;
                    return p;
                }

                static GamepadProfile playstation() {
                    GamepadProfile p;
                    p.name = "playstation";
                    p.leftX = 0; p.leftY = 1;
                    p.l2Axis = 2;
                    p.rightX = 3; p.rightY = 4;
                    p.r2Axis = 5;
                    p.dpadX = 6; p.dpadY = 7;
                    p.south = 0; p.east = 1; p.north = 2; p.west = 3;
                    p.l1 = 4; p.r1 = 5;
                    p.l2Btn = 6; p.r2Btn = 7;
                    p.select = 8; p.start = 9;
                    p.home = 10;
                    p.l3 = 11; p.r3 = 12;
                    p.capture = -1;
                    return p;
                }

                static GamepadProfile detect(const std::string& devName, int32_t numAxes, int32_t numButtons) {
                    const std::string lower = detail::toLower(devName);
                    auto containsAny = [&](std::initializer_list<const char*> needles) {
                        for (const char* needle : needles) {
                            if (lower.find(needle) != std::string::npos) {
                                return true;
                            }
                        }
                        return false;
                    };

                    if (containsAny({"nsw", "switch", "nintendo", "joy-con", "pro controller", "horipad", "powera", "bda"}) ||
                        (numAxes == 6 && numButtons >= 12)) {
                        return nsw();
                    }
                    if (containsAny({"sony", "dualshock", "dualsense", "playstation", "ps4", "ps5", "wireless controller"})) {
                        return playstation();
                    }
                    return xbox();
                }
            };

            struct GamepadAxisEvent {
                int32_t axis = 0;
                float value = 0.0f;

                std::string toString() const {
                    std::ostringstream ss;
                    ss << "GamepadAxisEvent(axis=" << axis << ", value=" << value << ")";
                    return ss.str();
                }
            };

            inline std::ostream& operator<<(std::ostream& os, const GamepadAxisEvent& e) {
                return os << e.toString();
            }

            struct GamepadButtonEvent {
                int32_t button = 0;
                bool pressed = false;

                std::string toString() const {
                    std::ostringstream ss;
                    ss << "GamepadButtonEvent(button=" << button
                       << ", pressed=" << (pressed ? "true" : "false") << ")";
                    return ss.str();
                }
            };

            inline std::ostream& operator<<(std::ostream& os, const GamepadButtonEvent& e) {
                return os << e.toString();
            }

            inline Horizon::HorizonList<std::string> findGamepads() {
                Horizon::HorizonList<std::string> devices;
#ifdef __linux__
                for (int i = 0; i < 16; ++i) {
                    std::string path = "/dev/input/js" + std::to_string(i);
                    std::error_code ec;
                    if (std::filesystem::exists(path, ec) && ::access(path.c_str(), R_OK) == 0) {
                        devices.push_back(path);
                    }
                }
                std::sort(devices.begin(), devices.end());
#elif defined(_WIN32)
                if (auto fn = detail::loadXInputGetState()) {
                    for (uint32_t i = 0; i < 4; ++i) {
                        detail::WinXInputState st{};
                        if (fn(i, &st) == 0) {
                            devices.push_back("XInput Controller " + std::to_string(i));
                        }
                    }
                }
#endif
                return devices;
            }

            class Gamepad;

            class VirtualGamepad : public Horizon::System::Distributed::BaseUnit {
            public:
                Horizon::System::Dataflow::Inlet<GamepadAxisEvent> inAxis;
                Horizon::System::Dataflow::Inlet<GamepadButtonEvent> inButton;

                inline VirtualGamepad(const std::string& profileName = "nsw");
                inline ~VirtualGamepad() override;

                GamepadProfile getProfile() const {
                    std::lock_guard<std::mutex> lock(vgMtx);
                    return profile;
                }

                inline VirtualGamepad* setProfile(const std::string& profileName);
                inline void reset();
                inline void attach(Gamepad* gp);
                inline void detach(Gamepad* gp);

                void wait() {}

                void kill() {
                    Horizon::System::Distributed::BaseUnit::kill();
                }

                void dispatchNotify(const std::string&, const std::string&) override {}

            private:
                mutable std::mutex vgMtx;
                std::vector<Gamepad*> listeners;
                GamepadProfile profile = GamepadProfile::nsw();
            };

            class Gamepad : public Horizon::System::Distributed::BaseUnit {
            public:
                Horizon::System::Dataflow::Outlet<GamepadAxisEvent> onAxis;
                Horizon::System::Dataflow::Outlet<GamepadButtonEvent> onButton;
                Horizon::System::Dataflow::Outlet<Horizon::System::Signal> onAnyButton;

                Gamepad(int32_t index = 0)
                    : Horizon::System::Distributed::BaseUnit("Gamepad") {
                    if (auto* vgp = this->_resolveInherited<VirtualGamepad>(false, "VirtualGamepad", "Gamepad")) {
                        virtualSource = vgp;
                        connected = true;
                        deviceName = "VirtualGamepad";
                        axes.assign(8, 0.0f);
                        buttons.assign(16, false);
                        profile = vgp->getProfile();
                        vgp->attach(this);
                        return;
                    }

                    axes.assign(8, 0.0f);
                    buttons.assign(16, false);

#ifdef __linux__
                    if (index >= 0) {
                        std::string path = "/dev/input/js" + std::to_string(index);
                        fd = ::open(path.c_str(), O_RDONLY | O_NONBLOCK);
                        if (fd >= 0) {
                            connected.store(true, std::memory_order_release);

                            char nameBuf[256] = {0};
                            if (::ioctl(fd, JSIOCGNAME(sizeof(nameBuf)), nameBuf) >= 0) {
                                deviceName = std::string(nameBuf);
                            } else {
                                deviceName = path;
                            }

                            uint8_t numAxes = 0;
                            if (::ioctl(fd, JSIOCGAXES, &numAxes) >= 0 && numAxes > 0) {
                                axes.assign(numAxes, 0.0f);
                            }

                            uint8_t numButtons = 0;
                            if (::ioctl(fd, JSIOCGBUTTONS, &numButtons) >= 0 && numButtons > 0) {
                                buttons.assign(numButtons, false);
                            }

                            profile = GamepadProfile::detect(
                                deviceName,
                                static_cast<int32_t>(axes.size()),
                                static_cast<int32_t>(buttons.size())
                            );

                            running.store(true, std::memory_order_release);
                            pollThread = std::thread([this]() { pollLoop(); });
                        } else {
                            connected.store(false, std::memory_order_release);
                        }
                    }
#elif defined(_WIN32)
                    requestedIndex = (index >= 0 && index < 4) ? index : 0;
                    winUserIndex = requestedIndex;
                    profile = GamepadProfile::xbox();
                    axes.assign(8, 0.0f);
                    axes[2] = -1.0f; // L2 released
                    axes[5] = -1.0f; // R2 released
                    buttons.assign(16, false);
                    if (auto fn = detail::loadXInputGetState()) {
                        detail::WinXInputState st{};
                        if (fn(static_cast<uint32_t>(winUserIndex), &st) == 0) {
                            connected.store(true, std::memory_order_release);
                            deviceName = "XInput Xbox Controller #" + std::to_string(winUserIndex);
                        } else if (requestedIndex == 0) {
                            // Auto-fallback to first active XInput slot (0..3)
                            for (int slot = 0; slot < 4; ++slot) {
                                if (fn(static_cast<uint32_t>(slot), &st) == 0) {
                                    winUserIndex = slot;
                                    connected.store(true, std::memory_order_release);
                                    deviceName = "XInput Xbox Controller #" + std::to_string(slot);
                                    break;
                                }
                            }
                        }
                        running.store(true, std::memory_order_release);
                        pollThread = std::thread([this]() { pollLoop(); });
                    }
#else
                    (void)index;
#endif
                }

                ~Gamepad() override {
                    if (virtualSource) {
                        virtualSource->detach(this);
                        virtualSource = nullptr;
                    }
                    stopPolling();
                }

                bool isConnected() const {
                    return connected.load(std::memory_order_acquire);
                }

                std::string getName() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return deviceName;
                }

                int32_t axisCount() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return static_cast<int32_t>(axes.size());
                }

                int32_t buttonCount() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return static_cast<int32_t>(buttons.size());
                }

                Gamepad* setDeadzone(float dz) {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    deadzone = std::clamp(dz, 0.0f, 0.95f);
                    return this;
                }

                float getAxis(int32_t axis) const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _getAxisUnlocked(axis);
                }

                bool isButtonDown(int32_t button) const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _isButtonDownUnlocked(button);
                }

                Gamepad* injectAxis(int32_t axis, float value) {
                    if (axis < 0) return this;
                    float v = value;
                    {
                        std::lock_guard<std::mutex> lock(stateMtx);
                        if (std::abs(v) < deadzone) {
                            v = 0.0f;
                        }
                        if (static_cast<size_t>(axis) >= axes.size()) {
                            axes.resize(static_cast<size_t>(axis) + 1, 0.0f);
                        }
                        axes[static_cast<size_t>(axis)] = v;
                    }
                    onAxis = GamepadAxisEvent{ axis, v };
                    return this;
                }

                Gamepad* injectButton(int32_t button, bool pressed) {
                    if (button < 0) return this;
                    {
                        std::lock_guard<std::mutex> lock(stateMtx);
                        if (static_cast<size_t>(button) >= buttons.size()) {
                            buttons.resize(static_cast<size_t>(button) + 1, false);
                        }
                        buttons[static_cast<size_t>(button)] = pressed;
                    }
                    onButton = GamepadButtonEvent{ button, pressed };
                    if (pressed) {
                        onAnyButton = Horizon::System::Signal{};
                    }
                    return this;
                }

                std::string getProfileName() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return profile.name;
                }

                Gamepad* setProfile(const std::string& profileName) {
                    const std::string key = detail::toLower(profileName);
                    std::lock_guard<std::mutex> lock(stateMtx);
                    if (key == "nsw" || key == "switch") {
                        profile = GamepadProfile::nsw();
                    } else if (key == "xbox") {
                        profile = GamepadProfile::xbox();
                    } else if (key == "playstation" || key == "ps" || key == "ps4" || key == "ps5") {
                        profile = GamepadProfile::playstation();
                    }
                    return this;
                }

                Gamepad* mapAxis(const std::string& role, int32_t axisIndex) {
                    const std::string key = detail::toLower(role);
                    std::lock_guard<std::mutex> lock(stateMtx);
                    if (key == "leftx") profile.leftX = axisIndex;
                    else if (key == "lefty") profile.leftY = axisIndex;
                    else if (key == "rightx") profile.rightX = axisIndex;
                    else if (key == "righty") profile.rightY = axisIndex;
                    else if (key == "dpadx") profile.dpadX = axisIndex;
                    else if (key == "dpady") profile.dpadY = axisIndex;
                    else if (key == "l2") profile.l2Axis = axisIndex;
                    else if (key == "r2") profile.r2Axis = axisIndex;
                    return this;
                }

                Gamepad* mapButton(const std::string& role, int32_t buttonIndex) {
                    const std::string key = detail::toLower(role);
                    std::lock_guard<std::mutex> lock(stateMtx);
                    if (key == "south") profile.south = buttonIndex;
                    else if (key == "east") profile.east = buttonIndex;
                    else if (key == "west") profile.west = buttonIndex;
                    else if (key == "north") profile.north = buttonIndex;
                    else if (key == "l1") profile.l1 = buttonIndex;
                    else if (key == "r1") profile.r1 = buttonIndex;
                    else if (key == "l2") profile.l2Btn = buttonIndex;
                    else if (key == "r2") profile.r2Btn = buttonIndex;
                    else if (key == "l3") profile.l3 = buttonIndex;
                    else if (key == "r3") profile.r3 = buttonIndex;
                    else if (key == "select") profile.select = buttonIndex;
                    else if (key == "start") profile.start = buttonIndex;
                    else if (key == "home") profile.home = buttonIndex;
                    else if (key == "capture") profile.capture = buttonIndex;
                    return this;
                }

                float leftX() const { return _readProfileAxis(&GamepadProfile::leftX); }
                float leftY() const { return _readProfileAxis(&GamepadProfile::leftY); }
                float rightX() const { return _readProfileAxis(&GamepadProfile::rightX); }
                float rightY() const { return _readProfileAxis(&GamepadProfile::rightY); }

                float leftTrigger() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _readTriggerUnlocked(profile.l2Axis, profile.l2Btn);
                }

                float rightTrigger() const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _readTriggerUnlocked(profile.r2Axis, profile.r2Btn);
                }

                float dpadX() const { return _readProfileAxis(&GamepadProfile::dpadX); }
                float dpadY() const { return _readProfileAxis(&GamepadProfile::dpadY); }
                bool dpadUp() const { return dpadY() < -0.5f; }
                bool dpadDown() const { return dpadY() > 0.5f; }
                bool dpadLeft() const { return dpadX() < -0.5f; }
                bool dpadRight() const { return dpadX() > 0.5f; }

                bool buttonSouth() const { return _readProfileButton(&GamepadProfile::south); }
                bool buttonEast() const { return _readProfileButton(&GamepadProfile::east); }
                bool buttonWest() const { return _readProfileButton(&GamepadProfile::west); }
                bool buttonNorth() const { return _readProfileButton(&GamepadProfile::north); }
                bool l1() const { return _readProfileButton(&GamepadProfile::l1); }
                bool r1() const { return _readProfileButton(&GamepadProfile::r1); }
                bool l2() const { return leftTrigger() > 0.5f; }
                bool r2() const { return rightTrigger() > 0.5f; }
                bool l3() const { return _readProfileButton(&GamepadProfile::l3); }
                bool r3() const { return _readProfileButton(&GamepadProfile::r3); }
                bool select() const { return _readProfileButton(&GamepadProfile::select); }
                bool start() const { return _readProfileButton(&GamepadProfile::start); }
                bool home() const { return _readProfileButton(&GamepadProfile::home); }
                bool capture() const { return _readProfileButton(&GamepadProfile::capture); }

                void wait() {}

                void kill() {
                    running = false;
                    if (virtualSource) {
                        virtualSource->detach(this);
                        virtualSource = nullptr;
                    }
                    Horizon::System::Distributed::BaseUnit::kill();
                }

                void dispatchNotify(const std::string&, const std::string&) override {}

            private:
                friend class VirtualGamepad;
                VirtualGamepad* virtualSource = nullptr;
                int fd = -1;
#ifdef _WIN32
                int requestedIndex = 0;
                int winUserIndex = 0;
#endif
                std::atomic<bool> connected{false};
                std::atomic<bool> running{false};
                std::string deviceName;
                float deadzone = 0.0f;
                mutable std::mutex stateMtx;
                GamepadProfile profile;
                std::vector<float> axes;
                std::vector<bool> buttons;
                std::thread pollThread;

                float _getAxisUnlocked(int32_t axis) const {
                    if (axis < 0 || static_cast<size_t>(axis) >= axes.size()) return 0.0f;
                    return axes[static_cast<size_t>(axis)];
                }

                bool _isButtonDownUnlocked(int32_t button) const {
                    if (button < 0 || static_cast<size_t>(button) >= buttons.size()) return false;
                    return buttons[static_cast<size_t>(button)];
                }

                float _readTriggerUnlocked(int32_t axisIdx, int32_t btnIdx) const {
                    if (btnIdx >= 0 && _isButtonDownUnlocked(btnIdx)) {
                        return 1.0f;
                    }
                    if (axisIdx >= 0) {
                        return std::clamp((_getAxisUnlocked(axisIdx) + 1.0f) * 0.5f, 0.0f, 1.0f);
                    }
                    return 0.0f;
                }

                float _readProfileAxis(int32_t GamepadProfile::* field) const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _getAxisUnlocked(profile.*field);
                }

                bool _readProfileButton(int32_t GamepadProfile::* field) const {
                    std::lock_guard<std::mutex> lock(stateMtx);
                    return _isButtonDownUnlocked(profile.*field);
                }

                void stopPolling() {
                    running.store(false, std::memory_order_release);
                    if (pollThread.joinable()) {
                        pollThread.join();
                    }
#ifdef __linux__
                    if (fd >= 0) {
                        ::close(fd);
                        fd = -1;
                    }
#endif
                    connected.store(false, std::memory_order_release);
                }

                void pollLoop() {
#ifdef __linux__
                    struct pollfd pfd{};
                    pfd.fd = fd;
                    pfd.events = POLLIN;

                    while (running.load(std::memory_order_acquire) &&
                           !_is_killed.load(std::memory_order_acquire) &&
                           !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        int ret = ::poll(&pfd, 1, 20);
                        if (ret < 0) {
                            if (errno == EINTR) continue;
                            connected.store(false, std::memory_order_release);
                            break;
                        }
                        if (ret == 0) {
                            continue;
                        }
                        if (pfd.revents & (POLLERR | POLLHUP | POLLNVAL)) {
                            connected.store(false, std::memory_order_release);
                            break;
                        }
                        if (pfd.revents & POLLIN) {
                            struct js_event e{};
                            ssize_t n = ::read(fd, &e, sizeof(e));
                            while (n == static_cast<ssize_t>(sizeof(e))) {
                                const bool isInit = (e.type & JS_EVENT_INIT) != 0;
                                const uint8_t evType = static_cast<uint8_t>(e.type & ~JS_EVENT_INIT);

                                if (evType == JS_EVENT_AXIS) {
                                    float v = std::clamp(static_cast<float>(e.value) / 32767.0f, -1.0f, 1.0f);
                                    bool changed = false;
                                    {
                                        std::lock_guard<std::mutex> lock(stateMtx);
                                        if (std::abs(v) < deadzone) {
                                            v = 0.0f;
                                        }
                                        if (static_cast<size_t>(e.number) >= axes.size()) {
                                            axes.resize(static_cast<size_t>(e.number) + 1, 0.0f);
                                        }
                                        if (std::abs(v - axes[static_cast<size_t>(e.number)]) >= 1e-4f) {
                                            axes[static_cast<size_t>(e.number)] = v;
                                            changed = true;
                                        }
                                    }
                                    if (!isInit && changed) {
                                        onAxis = GamepadAxisEvent{ static_cast<int32_t>(e.number), v };
                                    }
                                } else if (evType == JS_EVENT_BUTTON) {
                                    const bool pressed = (e.value != 0);
                                    {
                                        std::lock_guard<std::mutex> lock(stateMtx);
                                        if (static_cast<size_t>(e.number) >= buttons.size()) {
                                            buttons.resize(static_cast<size_t>(e.number) + 1, false);
                                        }
                                        buttons[static_cast<size_t>(e.number)] = pressed;
                                    }
                                    if (!isInit) {
                                        onButton = GamepadButtonEvent{ static_cast<int32_t>(e.number), pressed };
                                        if (pressed) {
                                            onAnyButton = Horizon::System::Signal{};
                                        }
                                    }
                                }

                                if (!running.load(std::memory_order_acquire) ||
                                    _is_killed.load(std::memory_order_acquire) ||
                                    Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                                    break;
                                }
                                n = ::read(fd, &e, sizeof(e));
                            }
                            if (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) {
                                connected.store(false, std::memory_order_release);
                                break;
                            }
                        }
                    }
#elif defined(_WIN32)
                    auto fn = detail::loadXInputGetState();
                    if (!fn) return;
                    bool hadInitialState = false;
                    while (running.load(std::memory_order_acquire) &&
                           !_is_killed.load(std::memory_order_acquire) &&
                           !Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        detail::WinXInputState st{};
                        uint32_t res = fn(static_cast<uint32_t>(winUserIndex), &st);
                        if (res != 0 && requestedIndex == 0) {
                            for (int slot = 0; slot < 4; ++slot) {
                                if (fn(static_cast<uint32_t>(slot), &st) == 0) {
                                    winUserIndex = slot;
                                    res = 0;
                                    break;
                                }
                            }
                        }

                        if (res == 0) {
                            if (!connected.load(std::memory_order_acquire)) {
                                std::lock_guard<std::mutex> lock(stateMtx);
                                deviceName = "XInput Xbox Controller #" + std::to_string(winUserIndex);
                                connected.store(true, std::memory_order_release);
                            }

                            const auto& g = st.Gamepad;
                            auto normStick = [](int16_t raw) -> float {
                                float v = static_cast<float>(raw) / 32767.0f;
                                return std::clamp(v, -1.0f, 1.0f);
                            };

                            float newAxes[8];
                            newAxes[0] = normStick(g.sThumbLX);
                            newAxes[1] = -normStick(g.sThumbLY);
                            newAxes[2] = (static_cast<float>(g.bLeftTrigger) / 255.0f) * 2.0f - 1.0f;
                            newAxes[3] = normStick(g.sThumbRX);
                            newAxes[4] = -normStick(g.sThumbRY);
                            newAxes[5] = (static_cast<float>(g.bRightTrigger) / 255.0f) * 2.0f - 1.0f;
                            newAxes[6] = ((g.wButtons & 0x0008) ? 1.0f : 0.0f) - ((g.wButtons & 0x0004) ? 1.0f : 0.0f);
                            newAxes[7] = ((g.wButtons & 0x0002) ? 1.0f : 0.0f) - ((g.wButtons & 0x0001) ? 1.0f : 0.0f);

                            bool newBtns[11];
                            newBtns[0]  = (g.wButtons & 0x1000) != 0; // A (south)
                            newBtns[1]  = (g.wButtons & 0x2000) != 0; // B (east)
                            newBtns[2]  = (g.wButtons & 0x4000) != 0; // X (west)
                            newBtns[3]  = (g.wButtons & 0x8000) != 0; // Y (north)
                            newBtns[4]  = (g.wButtons & 0x0100) != 0; // LB (l1)
                            newBtns[5]  = (g.wButtons & 0x0200) != 0; // RB (r1)
                            newBtns[6]  = (g.wButtons & 0x0020) != 0; // Back (select)
                            newBtns[7]  = (g.wButtons & 0x0010) != 0; // Start (start)
                            newBtns[8]  = false;                      // Home
                            newBtns[9]  = (g.wButtons & 0x0040) != 0; // L3
                            newBtns[10] = (g.wButtons & 0x0080) != 0; // R3

                            std::vector<GamepadAxisEvent> axisEvents;
                            std::vector<GamepadButtonEvent> btnEvents;
                            {
                                std::lock_guard<std::mutex> lock(stateMtx);
                                float dz = deadzone > 0.0f ? deadzone : 0.12f;
                                for (int i = 0; i < 8; ++i) {
                                    float v = newAxes[i];
                                    if (i != 2 && i != 5 && std::abs(v) < dz) v = 0.0f;
                                    if (std::abs(v - axes[static_cast<size_t>(i)]) >= 1e-4f) {
                                        axes[static_cast<size_t>(i)] = v;
                                        if (hadInitialState) axisEvents.push_back(GamepadAxisEvent{ i, v });
                                    }
                                }
                                for (int i = 0; i < 11; ++i) {
                                    if (newBtns[i] != buttons[static_cast<size_t>(i)]) {
                                        buttons[static_cast<size_t>(i)] = newBtns[i];
                                        if (hadInitialState) btnEvents.push_back(GamepadButtonEvent{ i, newBtns[i] });
                                    }
                                }
                            }
                            hadInitialState = true;
                            for (const auto& ev : axisEvents) onAxis = ev;
                            for (const auto& ev : btnEvents) {
                                onButton = ev;
                                if (ev.pressed) onAnyButton = Horizon::System::Signal{};
                            }
                        } else {
                            connected.store(false, std::memory_order_release);
                        }

                        std::this_thread::sleep_for(std::chrono::milliseconds(8));
                    }
#endif
                }
            };

            inline VirtualGamepad::VirtualGamepad(const std::string& profileName)
                : Horizon::System::Distributed::BaseUnit("VirtualGamepad") {
                setProfile(profileName);
                inAxis.onUpdate([this](const GamepadAxisEvent& ev) {
                    std::vector<Gamepad*> targets;
                    {
                        std::lock_guard<std::mutex> lock(vgMtx);
                        targets = listeners;
                    }
                    for (Gamepad* gp : targets) {
                        if (gp) {
                            gp->injectAxis(ev.axis, ev.value);
                        }
                    }
                });
                inButton.onUpdate([this](const GamepadButtonEvent& ev) {
                    std::vector<Gamepad*> targets;
                    {
                        std::lock_guard<std::mutex> lock(vgMtx);
                        targets = listeners;
                    }
                    for (Gamepad* gp : targets) {
                        if (gp) {
                            gp->injectButton(ev.button, ev.pressed);
                        }
                    }
                });
            }

            inline VirtualGamepad::~VirtualGamepad() {
                std::vector<Gamepad*> remaining;
                {
                    std::lock_guard<std::mutex> lock(vgMtx);
                    remaining.swap(listeners);
                }
                for (Gamepad* gp : remaining) {
                    if (gp && gp->virtualSource == this) {
                        gp->virtualSource = nullptr;
                    }
                }
            }

            inline VirtualGamepad* VirtualGamepad::setProfile(const std::string& profileName) {
                const std::string key = detail::toLower(profileName);
                std::vector<Gamepad*> targets;
                {
                    std::lock_guard<std::mutex> lock(vgMtx);
                    if (key == "nsw" || key == "switch") {
                        profile = GamepadProfile::nsw();
                    } else if (key == "xbox") {
                        profile = GamepadProfile::xbox();
                    } else if (key == "playstation" || key == "ps" || key == "ps4" || key == "ps5") {
                        profile = GamepadProfile::playstation();
                    }
                    targets = listeners;
                }
                for (Gamepad* gp : targets) {
                    if (gp) {
                        gp->setProfile(profileName);
                    }
                }
                return this;
            }

            inline void VirtualGamepad::reset() {
                std::vector<Gamepad*> targets;
                {
                    std::lock_guard<std::mutex> lock(vgMtx);
                    targets = listeners;
                }
                for (Gamepad* gp : targets) {
                    if (!gp) continue;
                    for (int32_t a = 0; a < 8; ++a) {
                        gp->injectAxis(a, 0.0f);
                    }
                    for (int32_t b = 0; b < 16; ++b) {
                        gp->injectButton(b, false);
                    }
                }
            }

            inline void VirtualGamepad::attach(Gamepad* gp) {
                if (!gp) return;
                std::lock_guard<std::mutex> lock(vgMtx);
                if (std::find(listeners.begin(), listeners.end(), gp) == listeners.end()) {
                    listeners.push_back(gp);
                }
            }

            inline void VirtualGamepad::detach(Gamepad* gp) {
                if (!gp) return;
                std::lock_guard<std::mutex> lock(vgMtx);
                listeners.erase(std::remove(listeners.begin(), listeners.end(), gp), listeners.end());
            }

        } // namespace Devices
    } // namespace System

    inline std::string horizon_to_string(const Horizon::System::Devices::GamepadAxisEvent& e) {
        return e.toString();
    }

    inline std::string horizon_to_string(const Horizon::System::Devices::GamepadButtonEvent& e) {
        return e.toString();
    }
} // namespace Horizon
