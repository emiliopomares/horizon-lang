#pragma once

#include <iostream>
#include <thread>
#include <atomic>
#include <mutex>
#include <condition_variable>
#include <functional>
#include <algorithm>
#include <map>
#include <unordered_map>
#include <random>
#include <sstream>
#include <iomanip>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <fcntl.h>
#include <termios.h>
#include <cstring>
#include <algorithm>
#include <functional>
#include <ifaddrs.h>
#include <net/if.h>
#include <chrono>
#include <sstream>
#include <netdb.h>

namespace Horizon {
    namespace System {
        namespace IO {
            namespace Console {
                namespace Colors {
                    static constexpr const char* Cyan = "\033[36m";
                    static constexpr const char* Red = "\033[31m";
                    static constexpr const char* Purple = "\033[35m";
                    static constexpr const char* Orange = "\033[33m"; // ANSI yellow/orange
                    static constexpr const char* Grey = "\033[90m";
                    static constexpr const char* Reset = "\033[0m";
                }

                namespace Level {
                    static constexpr const char* Info = "[INFO] ";
                    static constexpr const char* Warn = "[WARN] ";
                    static constexpr const char* Error = "[ERROR] ";
                    static constexpr const char* Debug = "[DEBUG] ";
                }

                // Log with optional color
                inline void Log(const std::string& text, const std::string& color = "") {
                    std::cout << color << text << Colors::Reset << std::endl;
                }

                // Log with named-argument style: color + level
                // The emitter flattens named args so we accept positional overloads
                inline void Log(const std::string& text, const std::string& color, const std::string& level) {
                    std::cout << color << level << text << Colors::Reset << std::endl;
                }
            }

            inline char ReadKey() {
                struct termios oldt, newt;
                tcgetattr(STDIN_FILENO, &oldt);
                newt = oldt;
                newt.c_lflag &= ~(ICANON | ECHO);
                tcsetattr(STDIN_FILENO, TCSANOW, &newt);
                char c = getchar();
                tcsetattr(STDIN_FILENO, TCSANOW, &oldt);
                return c;
            }
        }

        class InterruptContext {
        public:
            std::atomic<bool> is_interrupted{false};
            std::mutex mtx;
            std::condition_variable cv;

            void interrupt_all() {
                is_interrupted = true;
                cv.notify_all();
            }

            void reset() {
                is_interrupted = false;
            }
        };

        namespace Async {
            inline bool delay(float seconds, InterruptContext* ctx = nullptr) {
                if (ctx) {
                    std::unique_lock<std::mutex> lock(ctx->mtx);
                    return ctx->cv.wait_for(lock, std::chrono::milliseconds(static_cast<int>(seconds * 1000)), [ctx]() {
                        return ctx->is_interrupted.load();
                    }); // Returns true if interrupted early
                } else {
                    std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<int>(seconds * 1000)));
                    return false;
                }
            }
        }

        namespace Random {
            inline int32_t Uniform(int32_t from, int32_t to) {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                std::uniform_int_distribution<int32_t> dist(from, to);
                return dist(gen);
            }

            inline float Uniform(float from, float to) {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                std::uniform_real_distribution<float> dist(from, to);
                return dist(gen);
            }
        }

        struct Signal {};

        namespace Dataflow {
            template<typename T> class Outlet;

            template<typename T>
            struct InletState {
                std::function<void(const T&)> callback;
                Outlet<T>* connectedOutlet = nullptr;
                T lastValue = T();
                std::mutex mtx;

                void setValue(const T& val) {
                    std::lock_guard<std::mutex> lock(mtx);
                    lastValue = val;
                    if (callback) callback(val);
                }
            };

            template<typename T>
            struct OutletState {
                T value = T();
                std::vector<std::shared_ptr<InletState<T>>> connections;
                std::mutex mtx;
            };

            template<typename T>
            class Inlet {
            public:
                std::shared_ptr<InletState<T>> _state;

                Inlet() : _state(std::make_shared<InletState<T>>()) {}

                void onUpdate(std::function<void(const T&)> cb) {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    _state->callback = cb;
                }

                Inlet& operator=(std::function<void(const T&)> cb) {
                    onUpdate(cb);
                    return *this;
                }

                void setValue(const T& val) {
                    _state->setValue(val);
                }

                Inlet& operator=(const T& val) {
                    setValue(val);
                    return *this;
                }

                operator T() const {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    return _state->lastValue;
                }

                T getValue() const {
                    return (T)*this;
                }
            };

            template<typename T>
            class Outlet {
            public:
                std::shared_ptr<OutletState<T>> _state;

                Outlet() : _state(std::make_shared<OutletState<T>>()) {}
                Outlet(T initial) : _state(std::make_shared<OutletState<T>>()) {
                    _state->value = initial;
                }

                void connect(Inlet<T>& inlet) {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    _state->connections.push_back(inlet._state);
                    std::lock_guard<std::mutex> istate_lock(inlet._state->mtx);
                    inlet._state->connectedOutlet = this;
                }

                void connect(Inlet<T>* inlet) {
                    if (inlet) connect(*inlet);
                }

                Outlet& operator=(const T& newVal) {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    _state->value = newVal;
                    for (auto& s : _state->connections) {
                        s->setValue(newVal);
                    }
                    return *this;
                }

                operator T() const {
                    std::lock_guard<std::mutex> lock(_state->mtx);
                    return _state->value;
                }
            };
        }
    }

    // Generic to_string for interpolated strings
    template<typename T>
    std::string horizon_to_string(const T& val) {
        if constexpr (std::is_arithmetic_v<T>) {
            return std::to_string(val);
        } else {
            return std::string(val);
        }
    }

    inline std::string horizon_to_string(const std::string& val) {
        return val;
    }

    inline std::string horizon_to_string(const char* val) {
        return std::string(val);
    }

    inline std::string horizon_to_string(bool val) {
        return val ? "true" : "false";
    }

    inline std::string horizon_to_string(const System::Signal&) {
        return "signal";
    }

    template<typename T>
    std::string horizon_to_string(const System::Dataflow::Inlet<T>& val) {
        return horizon_to_string((T)val);
    }

    inline std::vector<std::string> horizon_split(const std::string& s, char delimiter) {
        std::vector<std::string> tokens;
        std::string token;
        std::istringstream tokenStream(s);
        while (std::getline(tokenStream, token, delimiter)) {
            tokens.push_back(token);
        }
        return tokens;
    }

    // Collection Helpers
    template<typename T>
    bool horizon_list_contains(const std::vector<T>& list, const T& element) {
        return std::find(list.begin(), list.end(), element) != list.end();
    }

    template<typename T>
    void horizon_list_append(std::vector<T>& list, const T& element) {
        list.push_back(element);
    }

    template<typename T>
    void horizon_remove(std::vector<T>& list, const T& element) {
        auto it = std::find(list.begin(), list.end(), element);
        if (it != list.end()) list.erase(it);
    }

    template<typename T>
    void horizon_remove_at(std::vector<T>& list, int32_t index) {
        if (index >= 0 && index < (int32_t)list.size()) {
            list.erase(list.begin() + index);
        }
    }

    template<typename K, typename V, typename Key, typename DefaultV>
    V horizon_dict_get(const std::unordered_map<K, V>& dict, const Key& key, const DefaultV& defaultValue) {
        auto it = dict.find(key);
        if (it != dict.end()) return it->second;
        return (V)defaultValue;
    }

    template<typename K, typename V, typename KeyT>
    void horizon_remove(std::unordered_map<K, V>& dict, const KeyT& key) {
        dict.erase(key);
    }

    template<typename K, typename V>
    std::string horizon_to_string(const std::unordered_map<K, V>& dict) {
        std::stringstream ss;
        ss << "{";
        size_t i = 0;
        for (const auto& [k, v] : dict) {
            ss << "\"" << k << "\": " << v;
            if (++i < dict.size()) ss << ", ";
        }
        ss << "}";
        return ss.str();
    }

    namespace System {
        class UUID {
        public:
            static std::string generate() {
                static std::random_device rd;
                static std::mt19937 gen(rd());
                static std::uniform_int_distribution<> dis(0, 15);
                static std::uniform_int_distribution<> dis2(8, 11);
                std::stringstream ss;
                ss << std::hex;
                for (int i = 0; i < 8; i++) ss << dis(gen);
                ss << "-";
                for (int i = 0; i < 4; i++) ss << dis(gen);
                ss << "-4";
                for (int i = 0; i < 3; i++) ss << dis(gen);
                ss << "-";
                ss << dis2(gen);
                for (int i = 0; i < 3; i++) ss << dis(gen);
                ss << "-";
                for (int i = 0; i < 12; i++) ss << dis(gen);
                return ss.str();
            }
        };

        namespace Distributed {
            struct AppDescriptor {
                bool isLocal;
                std::string id;
                std::string uuid;
                std::vector<std::string> ports;
            };
            using AppDescriptorPtr = std::shared_ptr<AppDescriptor>;

            struct Message {
                uint8_t type;          // 0:notify, 1:broadcast, 2:heartbeat, 3:goodbye
                char target[64];       // UUID or UnitName or AppID
                char method[64];       // Method name
                char payload[256];     // Serialized args or IP list
                char senderUuid[64];   // UUID of the originating Node (for loop suppression)
            };

            class BaseUnit {
            public:
                std::string uuid;
                std::string unitName;
                BaseUnit(std::string name) : unitName(name) {
                    uuid = UUID::generate();
                }
                virtual ~BaseUnit() {}
                virtual void dispatchNotify(const std::string& method, const std::string& payload) = 0;
            };

            class Registry {
            public:
                std::mutex mtx;
                std::unordered_map<std::string, BaseUnit*> localInstances;
                std::unordered_map<std::string, std::vector<BaseUnit*>> localInstancesByType;

                static Registry& get() {
                    static Registry instance;
                    return instance;
                }

                void registerInstance(BaseUnit* unit) {
                    std::lock_guard<std::mutex> lock(mtx);
                    localInstances[unit->uuid] = unit;
                    localInstancesByType[unit->unitName].push_back(unit);
                }

                void unregisterInstance(BaseUnit* unit) {
                    std::lock_guard<std::mutex> lock(mtx);
                    localInstances.erase(unit->uuid);
                    auto& vec = localInstancesByType[unit->unitName];
                    vec.erase(std::remove(vec.begin(), vec.end(), unit), vec.end());
                }
            };

            class Node {
            public:
                std::string productId;
                std::string nodeUuid;
                int port = 9999;
                int sock;
                std::thread listenThread;
                std::thread heartbeatThread;
                std::atomic<bool> running{false};

                std::mutex discoveryMtx;
                std::map<std::string, AppDescriptor> discoveredApps;
                std::map<std::string, std::chrono::steady_clock::time_point> lastSeen;

                static Node& get() {
                    static Node instance;
                    return instance;
                }

                void start(const std::string& id) {
                    if (running) return;
                    productId = id;
                    nodeUuid = UUID::generate();
                    running = true;

                    sock = socket(AF_INET, SOCK_DGRAM, 0);
                    int opt = 1;
                    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
                    setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, &opt, sizeof(opt));
                    
                    sockaddr_in addr;
                    addr.sin_family = AF_INET;
                    addr.sin_addr.s_addr = INADDR_ANY;
                    addr.sin_port = htons(port);
                    bind(sock, (struct sockaddr*)&addr, sizeof(addr));

                    listenThread = std::thread([this]() {
                        char buffer[1024];
                        sockaddr_in clientAddr;
                        socklen_t clientLen = sizeof(clientAddr);
                        while (running) {
                            int n = recvfrom(sock, buffer, sizeof(buffer), 0, (struct sockaddr*)&clientAddr, &clientLen);
                            if (n > 0) {
                                if (n >= (int)sizeof(Message)) {
                                    Message* msg = (Message*)buffer;
                                    // Drop packets we sent ourselves (network loopback)
                                    if (std::string(msg->senderUuid) == nodeUuid) continue;
                                    handleMessage(*msg);
                                }
                            } else if (n < 0) {
                                // recv error
                            }
                        }
                    });

                    heartbeatThread = std::thread([this]() {
                        while (running) {
                            sendHeartbeat();
                            cleanupStaleNodes();
                            std::this_thread::sleep_for(std::chrono::seconds(1));
                        }
                    });
                }

                void stop() {
                    if (!running) return;
                    sendGoodbye();
                    running = false;
                    shutdown(sock, SHUT_RDWR);
                    close(sock);
                    if (listenThread.joinable()) listenThread.join();
                    if (heartbeatThread.joinable()) heartbeatThread.join();
                }

                void sendGoodbye() {
                    Message msg;
                    msg.type = 3; // goodbye
                    strncpy(msg.target, productId.c_str(), sizeof(msg.target));
                    strncpy(msg.method, nodeUuid.c_str(), sizeof(msg.method));
                    msg.payload[0] = '\0';
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    broadcastMessage(msg);
                }

                void sendHeartbeat() {
                    Message msg;
                    msg.type = 2; // heartbeat
                    strncpy(msg.target, productId.c_str(), sizeof(msg.target));
                    strncpy(msg.method, nodeUuid.c_str(), sizeof(msg.method));
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    
                    std::string ipList;
                    for (const auto& ip : getInterfaceIPs()) {
                        if (!ipList.empty()) ipList += ",";
                        ipList += ip;
                    }
                    strncpy(msg.payload, ipList.c_str(), sizeof(msg.payload));
                    broadcastMessage(msg);
                }

                void cleanupStaleNodes() {
                    std::lock_guard<std::mutex> lock(discoveryMtx);
                    auto now = std::chrono::steady_clock::now();
                    for (auto it = lastSeen.begin(); it != lastSeen.end(); ) {
                        if (std::chrono::duration_cast<std::chrono::seconds>(now - it->second).count() > 5) {
                            discoveredApps.erase(it->first);
                            it = lastSeen.erase(it);
                        } else {
                            ++it;
                        }
                    }
                }

                std::vector<std::string> getInterfaceIPs() {
                    std::vector<std::string> ips;
                    struct ifaddrs *ifaddr, *ifa;
                    if (getifaddrs(&ifaddr) == -1) return ips;
                    for (ifa = ifaddr; ifa != NULL; ifa = ifa->ifa_next) {
                        if (ifa->ifa_addr == NULL || ifa->ifa_addr->sa_family != AF_INET) continue;
                        char host[NI_MAXHOST];
                        if (getnameinfo(ifa->ifa_addr, sizeof(struct sockaddr_in), host, NI_MAXHOST, NULL, 0, NI_NUMERICHOST) != 0) continue;
                        std::string ip(host);
                        // Skip loopback addresses on any platform (lo on Linux, lo0 on macOS)
                        if (ip.substr(0, 4) == "127.") continue;
                        ips.push_back(ip);
                    }
                    freeifaddrs(ifaddr);
                    return ips;
                }

                void handleMessage(const Message& msg) {
                    if (msg.type == 0) { // notify
                        std::lock_guard<std::mutex> lock(Registry::get().mtx);
                        auto it = Registry::get().localInstances.find(msg.target);
                        if (it != Registry::get().localInstances.end()) {
                            it->second->dispatchNotify(msg.method, msg.payload);
                        }
                    } else if (msg.type == 1) { // broadcast
                        std::lock_guard<std::mutex> lock(Registry::get().mtx);
                        auto it = Registry::get().localInstancesByType.find(msg.target);
                        if (it != Registry::get().localInstancesByType.end()) {
                            for (auto* inst : it->second) {
                                inst->dispatchNotify(msg.method, msg.payload);
                            }
                        }
                    } else if (msg.type == 2) { // heartbeat
                        std::lock_guard<std::mutex> lock(discoveryMtx);
                        std::string appUuid = msg.method;
                        if (appUuid == nodeUuid) return; // skip self
                        
                        AppDescriptor desc;
                        desc.isLocal = false;
                        desc.id = msg.target;
                        desc.uuid = appUuid;
                        
                        std::stringstream ss(msg.payload);
                        std::string ip;
                        while (std::getline(ss, ip, ',')) {
                            desc.ports.push_back(ip);
                        }
                        
                        discoveredApps[appUuid] = desc;
                        lastSeen[appUuid] = std::chrono::steady_clock::now();
                    } else if (msg.type == 3) { // goodbye
                        std::lock_guard<std::mutex> lock(discoveryMtx);
                        std::string appUuid = msg.method;
                        discoveredApps.erase(appUuid);
                        lastSeen.erase(appUuid);
                    }
                }

                void sendNotify(const std::string& targetUuid, const std::string& method, const std::string& payload) {
                    Message msg;
                    msg.type = 0;
                    strncpy(msg.target, targetUuid.c_str(), sizeof(msg.target));
                    strncpy(msg.method, method.c_str(), sizeof(msg.method));
                    strncpy(msg.payload, payload.c_str(), sizeof(msg.payload));
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    // Also dispatch to local instances directly
                    handleMessage(msg);
                    broadcastMessage(msg);
                }

                void sendBroadcast(const std::string& unitName, const std::string& method, const std::string& payload) {
                    Message msg;
                    msg.type = 1;
                    strncpy(msg.target, unitName.c_str(), sizeof(msg.target));
                    strncpy(msg.method, method.c_str(), sizeof(msg.method));
                    strncpy(msg.payload, payload.c_str(), sizeof(msg.payload));
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    // Dispatch to local instances directly (not via network)
                    handleMessage(msg);
                    broadcastMessage(msg);
                }

                void broadcastMessage(const Message& msg) {
                    int bsock = socket(AF_INET, SOCK_DGRAM, 0);
                    int opt = 1;
                    setsockopt(bsock, SOL_SOCKET, SO_BROADCAST, &opt, sizeof(opt));
                    
                    sockaddr_in addr;
                    addr.sin_family = AF_INET;
                    addr.sin_port = htons(port);
                    
                    // Broadcast to the subnet — reaches all local processes and remote peers.
                    // We do NOT send to 127.0.0.1 separately; local delivery is handled
                    // by calling handleMessage() directly in sendNotify/sendBroadcast.
                    addr.sin_addr.s_addr = INADDR_BROADCAST;
                    sendto(bsock, &msg, sizeof(msg), 0, (struct sockaddr*)&addr, sizeof(addr));
                    
                    close(bsock);
                }

                ~Node() {
                    running = false;
                    close(sock);
                    if (listenThread.joinable()) listenThread.detach();
                    if (heartbeatThread.joinable()) heartbeatThread.detach();
                }
            };

            template<typename T>
            class RemoteOutlet : public ::Horizon::System::Dataflow::Outlet<T> {
                std::string unitName;
                std::string outletName;
            public:
                RemoteOutlet(std::string u, std::string o) : unitName(u), outletName(o) {}
                RemoteOutlet& operator=(const T& newVal) {
                    ::Horizon::System::Dataflow::Outlet<T>::operator=(newVal);
                    Node::get().sendBroadcast(unitName, outletName, ::Horizon::horizon_to_string(newVal));
                    return *this;
                }
            };

            inline AppDescriptorPtr getLocalApp() {
                auto& node = Node::get();
                auto desc = std::make_shared<AppDescriptor>();
                desc->isLocal = true;
                desc->id = node.productId;
                desc->uuid = node.nodeUuid;
                desc->ports = node.getInterfaceIPs();
                return desc;
            }

            inline std::vector<AppDescriptorPtr> getNetworkApps() {
                auto& node = Node::get();
                std::lock_guard<std::mutex> lock(node.discoveryMtx);
                std::vector<AppDescriptorPtr> apps;
                for (const auto& pair : node.discoveredApps) {
                    apps.push_back(std::make_shared<AppDescriptor>(pair.second));
                }
                return apps;
            }
        }
    }

    template<typename T>
    std::string horizon_to_string(const System::Dataflow::Outlet<T>& val) {
        return horizon_to_string((T)val);
    }

    template<typename T>
    std::string horizon_to_string(const std::vector<T>& val) {
        std::string res = "[";
        for (size_t i = 0; i < (size_t)val.size(); ++i) {
            if (i > 0) res += ", ";
            res += horizon_to_string(val[i]);
        }
        res += "]";
        return res;
    }

    inline std::string horizon_to_string(const System::Distributed::AppDescriptor& val) {
        return "AppDescriptor{id=\"" + val.id + "\", uuid=\"" + val.uuid + "\"}";
    }

    inline std::string horizon_to_string(const System::Distributed::AppDescriptorPtr& val) {
        if (!val) return "null";
        return horizon_to_string(*val);
    }
}
