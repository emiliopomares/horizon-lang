import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# New Node class with asynchronous queue
node_class = r"""            class Node {
            public:
                std::string productId;
                std::string nodeUuid;
                int port = 9999;
                int sock;
                std::thread listenThread;
                std::thread heartbeatThread;
                std::thread workerThread;
                std::atomic<bool> running{false};

                std::mutex discoveryMtx;
                std::map<std::string, AppDescriptor> discoveredApps;
                std::map<std::string, std::chrono::steady_clock::time_point> lastSeen;

                std::mutex queueMtx;
                std::condition_variable queueCv;
                std::queue<Message> messageQueue;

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
                                    if (std::string(msg->senderUuid) == nodeUuid) continue;
                                    enqueueMessage(*msg);
                                }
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

                    workerThread = std::thread([this]() {
                        while (running || !messageQueue.empty()) {
                            std::unique_lock<std::mutex> lock(queueMtx);
                            queueCv.wait(lock, [this]() { return !messageQueue.empty() || !running; });
                            if (messageQueue.empty() && !running) break;
                            
                            Message msg = messageQueue.front();
                            messageQueue.pop();
                            lock.unlock();
                            processMessage(msg);
                        }
                    });
                }

                void stop() {
                    if (!running) return;
                    sendGoodbye();
                    running = false;
                    queueCv.notify_all();
                    shutdown(sock, SHUT_RDWR);
                    close(sock);
                    if (listenThread.joinable()) listenThread.detach();
                    if (heartbeatThread.joinable()) heartbeatThread.detach();
                    if (workerThread.joinable()) workerThread.join();
                }

                void enqueueMessage(const Message& msg) {
                    std::lock_guard<std::mutex> lock(queueMtx);
                    messageQueue.push(msg);
                    queueCv.notify_one();
                }

                void sendGoodbye() {
                    Message msg;
                    msg.type = 3; 
                    strncpy(msg.target, productId.c_str(), sizeof(msg.target));
                    strncpy(msg.method, nodeUuid.c_str(), sizeof(msg.method));
                    msg.payload[0] = ' ';
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    broadcastMessage(msg);
                }

                void sendHeartbeat() {
                    Message msg;
                    msg.type = 2; 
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
                        if (ip.substr(0, 4) == "127.") continue;
                        ips.push_back(ip);
                    }
                    freeifaddrs(ifaddr);
                    return ips;
                }

                void processMessage(const Message& msg) {
                    if (msg.type == 0) { 
                        std::lock_guard<std::mutex> lock(Registry::get().mtx);
                        auto it = Registry::get().localInstances.find(msg.target);
                        if (it != Registry::get().localInstances.end()) {
                            it->second->dispatchNotify(msg.method, msg.payload);
                        }
                    } else if (msg.type == 1) { 
                        std::lock_guard<std::mutex> lock(Registry::get().mtx);
                        auto it = Registry::get().localInstancesByType.find(msg.target);
                        if (it != Registry::get().localInstancesByType.end()) {
                            for (auto* inst : it->second) {
                                inst->dispatchNotify(msg.method, msg.payload);
                            }
                        }
                    } else if (msg.type == 2) { 
                        std::lock_guard<std::mutex> lock(discoveryMtx);
                        std::string appUuid = msg.method;
                        if (appUuid == nodeUuid) return; 
                        AppDescriptor desc;
                        desc.isLocal = false;
                        desc.id = msg.target;
                        desc.uuid = appUuid;
                        std::stringstream ss(msg.payload);
                        std::string ip;
                        while (std::getline(ss, ip, ',')) desc.ports.push_back(ip);
                        discoveredApps[appUuid] = desc;
                        lastSeen[appUuid] = std::chrono::steady_clock::now();
                    } else if (msg.type == 3) { 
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
                    enqueueMessage(msg);
                    broadcastMessage(msg);
                }

                void sendBroadcast(const std::string& unitName, const std::string& method, const std::string& payload) {
                    Message msg;
                    msg.type = 1;
                    strncpy(msg.target, unitName.c_str(), sizeof(msg.target));
                    strncpy(msg.method, method.c_str(), sizeof(msg.method));
                    strncpy(msg.payload, payload.c_str(), sizeof(msg.payload));
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    enqueueMessage(msg);
                    broadcastMessage(msg);
                }

                void sendSignal(BaseUnit* inst, const std::string& method, const std::string& payload) {
                    if (!inst) return;
                    sendSignal(TargetLocator::Instance(inst->uuid), method, payload);
                }

                void sendSignal(const TargetLocator& locator, const std::string& method, const std::string& payload) {
                    Message msg;
                    msg.type = locator.isBroadcast ? 1 : 0;
                    strncpy(msg.target, locator.targetId.c_str(), sizeof(msg.target));
                    strncpy(msg.method, method.c_str(), sizeof(msg.method));
                    strncpy(msg.payload, payload.c_str(), sizeof(msg.payload));
                    strncpy(msg.senderUuid, nodeUuid.c_str(), sizeof(msg.senderUuid));
                    enqueueMessage(msg);
                    broadcastMessage(msg);
                }

                void sendSignal(const std::vector<TargetLocator>& locators, const std::string& method, const std::string& payload) {
                    for (const auto& loc : locators) {
                        sendSignal(loc, method, payload);
                    }
                }

                std::vector<TargetLocator> findInstances(const std::string& unitName, std::function<bool(BaseUnit*)> filter = nullptr) {
                    std::vector<TargetLocator> results;
                    std::lock_guard<std::mutex> lock(Registry::get().mtx);
                    auto it = Registry::get().localInstancesByType.find(unitName);
                    if (it != Registry::get().localInstancesByType.end()) {
                        for (auto* inst : it->second) {
                            if (!filter || filter(inst)) {
                                results.push_back(TargetLocator::Instance(inst->uuid));
                            }
                        }
                    }
                    if (results.empty()) {
                        results.push_back(TargetLocator::Broadcast(unitName));
                    }
                    return results;
                }

                void broadcastMessage(const Message& msg) {
                    int bsock = socket(AF_INET, SOCK_DGRAM, 0);
                    int opt = 1;
                    setsockopt(bsock, SOL_SOCKET, SO_BROADCAST, &opt, sizeof(opt));
                    sockaddr_in addr;
                    addr.sin_family = AF_INET;
                    addr.sin_port = htons(port);
                    addr.sin_addr.s_addr = INADDR_BROADCAST;
                    sendto(bsock, &msg, sizeof(msg), 0, (struct sockaddr*)&addr, sizeof(addr));
                    close(bsock);
                }

                ~Node() {
                    running = false;
                    queueCv.notify_all();
                    close(sock);
                    if (listenThread.joinable()) listenThread.detach();
                    if (heartbeatThread.joinable()) heartbeatThread.detach();
                    if (workerThread.joinable()) workerThread.join();
                }
            };"""

# I also need to ensure #include <queue> is present
if '#include <queue>' not in content:
    content = content.replace('#include <unordered_map>', '#include <unordered_map>\n#include <queue>')

pattern = r'class Node\s+\{.*?~Node\(\)\s+\{.*?\}\s+\};'
new_content = re.sub(pattern, node_class, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(new_content)
print("Success")
