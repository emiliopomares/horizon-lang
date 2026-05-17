#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <mutex>
#include <map>
#include <algorithm>
#include <sstream>
#include <random>
#include <iomanip>
#include <chrono>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <poll.h>

#define SOCKET_PATH "/tmp/horizon_broker.sock"

struct Client {
    int fd; // -1 indicates a remote client discovered via network!
    std::string appId;
    std::string uuid;
    std::vector<std::string> groups;
    std::chrono::steady_clock::time_point lastSeen; // For remote clients pruning!
};

std::vector<Client> clients;
std::mutex clientsMutex;

std::string brokerUuid;
int netSock = -1;
sockaddr_in multicastAddr = {0};

std::string generateUuid() {
    static std::random_device rd;
    static std::mt19937 gen(rd());
    static std::uniform_int_distribution<> dis(0, 15);
    static std::uniform_int_distribution<> dis2(8, 11);

    std::stringstream ss;
    ss << std::hex;
    for (int i = 0; i < 8; ++i) ss << dis(gen);
    ss << "-";
    for (int i = 0; i < 4; ++i) ss << dis(gen);
    ss << "-4";
    for (int i = 0; i < 3; ++i) ss << dis(gen);
    ss << "-";
    ss << dis2(gen);
    for (int i = 0; i < 3; ++i) ss << dis(gen);
    ss << "-";
    for (int i = 0; i < 12; ++i) ss << dis(gen);
    return ss.str();
}

struct GroupMatcher {
    static bool match(const std::string& pattern, const std::string& group) {
        if (pattern == "*" || group == "*") return true;
        if (pattern.back() == '*') {
            std::string prefix = pattern.substr(0, pattern.size() - 1);
            return group.compare(0, prefix.size(), prefix) == 0;
        }
        return pattern == group;
    }

    static bool matchAny(const std::vector<std::string>& patterns, const std::vector<std::string>& groups) {
        for (const auto& p : patterns) {
            for (const auto& g : groups) {
                if (match(p, g)) return true;
            }
        }
        return false;
    }
};

void sendPacket(int fd, const std::string& data) {
    if (fd < 0) return;
    std::string pkt = data + "\n";
    send(fd, pkt.c_str(), pkt.size(), MSG_NOSIGNAL);
}

void broadcastNetwork(const std::string& data) {
    if (netSock < 0) return;
    std::string pkt = brokerUuid + "\v" + data;
    sendto(netSock, pkt.c_str(), pkt.size(), 0, (struct sockaddr*)&multicastAddr, sizeof(multicastAddr));
}

void initNetwork() {
    netSock = socket(AF_INET, SOCK_DGRAM, 0);
    if (netSock < 0) {
        perror("[HMB] Network socket creation failed");
        return;
    }

    int reuse = 1;
    if (setsockopt(netSock, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse)) < 0) perror("SO_REUSEADDR");
#ifdef SO_REUSEPORT
    if (setsockopt(netSock, SOL_SOCKET, SO_REUSEPORT, &reuse, sizeof(reuse)) < 0) perror("SO_REUSEPORT");
#endif

    sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(8888);
    addr.sin_addr.s_addr = INADDR_ANY;

    if (bind(netSock, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
        perror("[HMB] Network bind failed");
        return;
    }

    struct ip_mreq mreq;
    mreq.imr_multiaddr.s_addr = inet_addr("239.0.0.1");
    mreq.imr_interface.s_addr = htonl(INADDR_ANY);
    if (setsockopt(netSock, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq)) < 0) {
        perror("[HMB] IP_ADD_MEMBERSHIP failed");
    }

    multicastAddr.sin_family = AF_INET;
    multicastAddr.sin_port = htons(8888);
    multicastAddr.sin_addr.s_addr = inet_addr("239.0.0.1");

    std::cout << "[HMB] Federated network listener running on UDP port 8888 (Multicast 239.0.0.1)" << std::endl;
}

void listenNetworkLoop() {
    char buf[4096];
    while (true) {
        struct sockaddr_in from;
        socklen_t fromlen = sizeof(from);
        int n = recvfrom(netSock, buf, sizeof(buf) - 1, 0, (struct sockaddr*)&from, &fromlen);
        if (n <= 0) continue;
        buf[n] = '\0';

        std::string pkt(buf);
        size_t pos = pkt.find('\v');
        if (pos == std::string::npos) continue;

        std::string senderBrokerUuid = pkt.substr(0, pos);
        if (senderBrokerUuid == brokerUuid) continue; // Ignore our own loopback packets!

        std::string line = pkt.substr(pos + 1);
        if (line.empty()) continue;

        std::vector<std::string> parts;
        std::stringstream ss(line);
        std::string item;
        while (std::getline(ss, item, '\v')) {
            parts.push_back(item);
        }

        if (parts.empty()) continue;

        if (parts[0] == "HEART" && parts.size() >= 4) {
            std::lock_guard<std::mutex> lock(clientsMutex);
            std::string remoteUuid = parts[1];
            std::string remoteAppId = parts[2];
            std::vector<std::string> remoteGroups;
            std::stringstream gss(parts[3]);
            std::string g;
            while (std::getline(gss, g, ',')) {
                remoteGroups.push_back(g);
            }

            auto it = std::find_if(clients.begin(), clients.end(), [remoteUuid](const Client& c) {
                return c.uuid == remoteUuid;
            });

            if (it != clients.end()) {
                it->groups = remoteGroups;
                it->lastSeen = std::chrono::steady_clock::now();
            } else {
                Client rc;
                rc.fd = -1;
                rc.uuid = remoteUuid;
                rc.appId = remoteAppId;
                rc.groups = remoteGroups;
                rc.lastSeen = std::chrono::steady_clock::now();
                clients.push_back(rc);
                std::cout << "[HMB] Discovered Remote App: " << rc.appId << " (" << rc.uuid << ") via network." << std::endl;
            }

            // Forward remote HEART to local matching Unix clients
            for (const auto& localClient : clients) {
                if (localClient.fd != -1) {
                    if (GroupMatcher::matchAny(localClient.groups, remoteGroups)) {
                        sendPacket(localClient.fd, line);
                    }
                }
            }
        } else if (parts[0] == "MSG" && parts.size() >= 5) {
            std::string unitType = parts[1];
            std::string method = parts[2];
            std::string payload = parts[3];
            std::string group = parts[4];

            std::lock_guard<std::mutex> lock(clientsMutex);
            for (const auto& target : clients) {
                if (target.fd == -1) continue;

                bool match = false;
                for (const auto& targetGroup : target.groups) {
                    if (GroupMatcher::match(group, targetGroup)) {
                        match = true;
                        break;
                    }
                }
                if (match) {
                    sendPacket(target.fd, line);
                }
            }
        } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
            std::string targetAppId = parts[1];
            std::string method = parts[2];
            std::string payload = parts[3];
            std::string group = parts[4];

            std::lock_guard<std::mutex> lock(clientsMutex);
            for (const auto& target : clients) {
                if (target.fd == -1) continue;

                if (target.appId == targetAppId || targetAppId == "*") {
                    bool match = false;
                    for (const auto& targetGroup : target.groups) {
                        if (GroupMatcher::match(group, targetGroup)) {
                            match = true;
                            break;
                        }
                    }
                    if (match) {
                        sendPacket(target.fd, line);
                    }
                }
            }
        } else if (parts[0] == "REQ" && parts.size() >= 7) {
            std::string reqId = parts[1];
            std::string senderUuid = parts[2];
            std::string targetAppId = parts[3];
            std::string method = parts[4];
            std::string payload = parts[5];
            std::string group = parts[6];

            std::lock_guard<std::mutex> lock(clientsMutex);
            for (const auto& target : clients) {
                if (target.fd == -1) continue;

                if (target.appId == targetAppId) {
                    bool match = false;
                    for (const auto& targetGroup : target.groups) {
                        if (GroupMatcher::match(group, targetGroup)) {
                            match = true;
                            break;
                        }
                    }
                    if (match) {
                        sendPacket(target.fd, line);
                    }
                }
            }
        } else if (parts[0] == "RESP" && parts.size() >= 4) {
            std::string senderUuid = parts[2];
            std::lock_guard<std::mutex> lock(clientsMutex);
            for (const auto& target : clients) {
                if (target.fd == -1) continue;

                if (target.uuid == senderUuid) {
                    sendPacket(target.fd, line);
                    break;
                }
            }
        }
    }
}

void networkHeartbeatLoop() {
    while (true) {
        std::this_thread::sleep_for(std::chrono::seconds(2));
        {
            std::lock_guard<std::mutex> lock(clientsMutex);
            auto now = std::chrono::steady_clock::now();

            // 1. Prune expired remote clients
            clients.erase(
                std::remove_if(clients.begin(), clients.end(), [now](const Client& c) {
                    if (c.fd == -1) {
                        bool expired = std::chrono::duration_cast<std::chrono::seconds>(now - c.lastSeen).count() > 6;
                        if (expired) {
                            std::cout << "[HMB] Remote App timed out: " << c.appId << " (" << c.uuid << ")" << std::endl;
                        }
                        return expired;
                    }
                    return false;
                }),
                clients.end()
            );

            // 2. Broadcast local client heartbeats
            for (const auto& client : clients) {
                if (client.fd != -1) {
                    std::string gs = "";
                    for (size_t i = 0; i < client.groups.size(); ++i) {
                        gs += client.groups[i] + (i == client.groups.size() - 1 ? "" : ",");
                    }
                    broadcastNetwork("HEART\v" + client.uuid + "\v" + client.appId + "\v" + gs);
                }
            }
        }
    }
}

void handleClient(int clientFd) {
    char buffer[4096];
    std::string partial;
    
    std::cout << "[HMB] New client connected on fd " << clientFd << std::endl;

    while (true) {
        int n = recv(clientFd, buffer, sizeof(buffer) - 1, 0);
        if (n <= 0) {
            std::cout << "[HMB] Client disconnected on fd " << clientFd << std::endl;
            break;
        }
        buffer[n] = '\0';
        partial += buffer;

        size_t pos;
        while ((pos = partial.find('\n')) != std::string::npos) {
            std::string line = partial.substr(0, pos);
            partial = partial.substr(pos + 1);

            if (line.empty()) continue;

            std::vector<std::string> parts;
            std::stringstream ss(line);
            std::string item;
            while (std::getline(ss, item, '\v')) {
                parts.push_back(item);
            }

            if (parts.empty()) continue;

            if (parts[0] == "REG" && parts.size() >= 4) {
                std::lock_guard<std::mutex> lock(clientsMutex);
                std::string uuid = parts[1];
                std::string appId = parts[2];
                std::vector<std::string> newGroups;
                std::stringstream gss(parts[3]);
                std::string g;
                while (std::getline(gss, g, ',')) {
                    newGroups.push_back(g);
                }

                auto it = std::find_if(clients.begin(), clients.end(), [clientFd](const Client& c) {
                    return c.fd == clientFd;
                });

                if (it != clients.end()) {
                    it->groups = newGroups;
                    std::cout << "[HMB] Updated App: " << it->appId << " (" << it->uuid << ") now with " << it->groups.size() << " groups." << std::endl;
                } else {
                    Client c;
                    c.fd = clientFd;
                    c.uuid = uuid;
                    c.appId = appId;
                    c.groups = newGroups;
                    c.lastSeen = std::chrono::steady_clock::now();
                    clients.push_back(c);
                    std::cout << "[HMB] Registered App: " << c.appId << " (" << c.uuid << ") with " << c.groups.size() << " groups." << std::endl;
                }

                // Notify peers (local + network)
                std::string gs = "";
                for (size_t i = 0; i < newGroups.size(); ++i) {
                    gs += newGroups[i] + (i == newGroups.size() - 1 ? "" : ",");
                }
                
                // Forward HEART locally
                for (const auto& other : clients) {
                    if (other.uuid != uuid && other.fd != -1) {
                        if (GroupMatcher::matchAny(newGroups, other.groups)) {
                            std::string otherGs = "";
                            for (size_t i = 0; i < other.groups.size(); ++i) {
                                otherGs += other.groups[i] + (i == other.groups.size() - 1 ? "" : ",");
                            }
                            sendPacket(clientFd, "HEART\v" + other.uuid + "\v" + other.appId + "\v" + otherGs);
                            sendPacket(other.fd, "HEART\v" + uuid + "\v" + appId + "\v" + gs);
                        }
                    }
                }

                // Forward HEART to network
                broadcastNetwork("HEART\v" + uuid + "\v" + appId + "\v" + gs);

            } else if (parts[0] == "MSG" && parts.size() >= 5) {
                std::string unitType = parts[1];
                std::string method = parts[2];
                std::string payload = parts[3];
                std::string group = parts[4];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd || target.fd == -1) continue;

                    bool match = false;
                    for (const auto& targetGroup : target.groups) {
                        if (GroupMatcher::match(group, targetGroup)) {
                            match = true;
                            break;
                        }
                    }
                    if (match) {
                        sendPacket(target.fd, line);
                    }
                }
                broadcastNetwork(line);

            } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
                std::string targetAppId = parts[1];
                std::string method = parts[2];
                std::string payload = parts[3];
                std::string group = parts[4];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd || target.fd == -1) continue;

                    if (target.appId == targetAppId || targetAppId == "*") {
                        bool match = false;
                        for (const auto& targetGroup : target.groups) {
                            if (GroupMatcher::match(group, targetGroup)) {
                                match = true;
                                break;
                            }
                        }
                        if (match) {
                            sendPacket(target.fd, line);
                        }
                    }
                }
                broadcastNetwork(line);

            } else if (parts[0] == "REQ" && parts.size() >= 7) {
                std::string reqId = parts[1];
                std::string senderUuid = parts[2];
                std::string targetAppId = parts[3];
                std::string method = parts[4];
                std::string payload = parts[5];
                std::string group = parts[6];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd || target.fd == -1) continue;

                    if (target.appId == targetAppId) {
                        bool match = false;
                        for (const auto& targetGroup : target.groups) {
                            if (GroupMatcher::match(group, targetGroup)) {
                                match = true;
                                break;
                            }
                        }
                        if (match) {
                            sendPacket(target.fd, line);
                        }
                    }
                }
                broadcastNetwork(line);

            } else if (parts[0] == "RESP" && parts.size() >= 4) {
                std::string reqId = parts[1];
                std::string senderUuid = parts[2];
                std::string response = parts[3];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd || target.fd == -1) continue;

                    if (target.uuid == senderUuid) {
                        sendPacket(target.fd, line);
                        break;
                    }
                }
                broadcastNetwork(line);
            }
        }
    }

    close(clientFd);
    std::lock_guard<std::mutex> lock(clientsMutex);
    clients.erase(
        std::remove_if(clients.begin(), clients.end(), [clientFd](const Client& c) { return c.fd == clientFd; }),
        clients.end()
    );
}

int main() {
    brokerUuid = generateUuid();
    std::cout << "[HMB] Starting Horizon Message Broker. Instance UUID: " << brokerUuid << std::endl;

    initNetwork();

    int serverFd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (serverFd < 0) {
        perror("[HMB] Socket creation failed");
        return 1;
    }

    unlink(SOCKET_PATH);

    sockaddr_un addr = {0};
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, SOCKET_PATH, sizeof(addr.sun_path) - 1);

    if (bind(serverFd, (struct sockaddr*)&addr, sizeof(addr)) < 0) {
        perror("[HMB] Socket bind failed");
        return 1;
    }

    if (listen(serverFd, 10) < 0) {
        perror("[HMB] Socket listen failed");
        return 1;
    }

    chmod(SOCKET_PATH, 0777);

    std::cout << "[HMB] Horizon Message Broker local listener running at " << SOCKET_PATH << std::endl;

    // Start background federated threads
    std::thread(listenNetworkLoop).detach();
    std::thread(networkHeartbeatLoop).detach();

    while (true) {
        int clientFd = accept(serverFd, nullptr, nullptr);
        if (clientFd < 0) {
            perror("[HMB] Accept connection failed");
            continue;
        }
        std::thread(handleClient, clientFd).detach();
    }

    close(serverFd);
    unlink(SOCKET_PATH);
    return 0;
}
