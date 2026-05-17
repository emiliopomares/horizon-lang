#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <mutex>
#include <map>
#include <algorithm>
#include <sstream>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <unistd.h>
#include <poll.h>

#define SOCKET_PATH "/tmp/horizon_broker.sock"

struct Client {
    int fd;
    std::string appId;
    std::string uuid;
    std::vector<std::string> groups;
};

std::vector<Client> clients;
std::mutex clientsMutex;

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
    std::string pkt = data + "\n";
    send(fd, pkt.c_str(), pkt.size(), MSG_NOSIGNAL);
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
                // REG\v<uuid>\v<appId>\v<groups>
                std::lock_guard<std::mutex> lock(clientsMutex);
                std::string uuid = parts[1];
                std::string appId = parts[2];
                std::vector<std::string> newGroups;
                std::stringstream gss(parts[3]);
                std::string g;
                while (std::getline(gss, g, ',')) {
                    newGroups.push_back(g);
                }

                // Check if client already exists (dynamic groups update case)
                auto it = std::find_if(clients.begin(), clients.end(), [clientFd](const Client& c) {
                    return c.fd == clientFd;
                });

                if (it != clients.end()) {
                    it->groups = newGroups;
                    std::cout << "[HMB] Updated App: " << it->appId << " (" << it->uuid << ") now with " << it->groups.size() << " groups." << std::endl;

                    // Re-notify about newly compatible peer apps
                    for (const auto& other : clients) {
                        if (other.uuid != it->uuid) {
                            if (GroupMatcher::matchAny(it->groups, other.groups)) {
                                std::string gs = "";
                                for (size_t i = 0; i < other.groups.size(); ++i) {
                                    gs += other.groups[i] + (i == other.groups.size() - 1 ? "" : ",");
                                }
                                sendPacket(it->fd, "HEART\v" + other.uuid + "\v" + other.appId + "\v" + gs);

                                std::string myGs = "";
                                for (size_t i = 0; i < it->groups.size(); ++i) {
                                    myGs += it->groups[i] + (i == it->groups.size() - 1 ? "" : ",");
                                }
                                sendPacket(other.fd, "HEART\v" + it->uuid + "\v" + it->appId + "\v" + myGs);
                            }
                        }
                    }
                } else {
                    Client c;
                    c.fd = clientFd;
                    c.uuid = uuid;
                    c.appId = appId;
                    c.groups = newGroups;
                    clients.push_back(c);
                    std::cout << "[HMB] Registered App: " << c.appId << " (" << c.uuid << ") with " << c.groups.size() << " groups." << std::endl;

                    // Send back currently connected remote apps ONLY if they share at least one common group
                    for (const auto& other : clients) {
                        if (other.uuid != c.uuid) {
                            if (GroupMatcher::matchAny(c.groups, other.groups)) {
                                std::string gs = "";
                                for (size_t i = 0; i < other.groups.size(); ++i) {
                                    gs += other.groups[i] + (i == other.groups.size() - 1 ? "" : ",");
                                }
                                // Send existing app heartbeats to the new app
                                sendPacket(c.fd, "HEART\v" + other.uuid + "\v" + other.appId + "\v" + gs);
                                
                                // Also notify the existing app about the new app
                                std::string myGs = "";
                                for (size_t i = 0; i < c.groups.size(); ++i) {
                                    myGs += c.groups[i] + (i == c.groups.size() - 1 ? "" : ",");
                                }
                                sendPacket(other.fd, "HEART\v" + c.uuid + "\v" + c.appId + "\v" + myGs);
                            }
                        }
                    }
                }
            } else if (parts[0] == "MSG" && parts.size() >= 5) {
                // MSG\v<unitType>\v<method>\v<payload>\v<group>
                std::string unitType = parts[1];
                std::string method = parts[2];
                std::string payload = parts[3];
                std::string group = parts[4];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd) continue; // Don't bounce back

                    // Server-side Group Access Control!
                    bool match = false;
                    for (const auto& targetGroup : target.groups) {
                        if (GroupMatcher::match(group, targetGroup)) {
                            match = true;
                            break;
                        }
                    }
                    if (match) {
                        sendPacket(target.fd, "MSG\v" + unitType + "\v" + method + "\v" + payload + "\v" + group);
                    }
                }
            } else if (parts[0] == "DIRECT" && parts.size() >= 5) {
                // DIRECT\v<targetAppId>\v<method>\v<payload>\v<group>
                std::string targetAppId = parts[1];
                std::string method = parts[2];
                std::string payload = parts[3];
                std::string group = parts[4];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd) continue;

                    if (target.appId == targetAppId || targetAppId == "*") {
                        // Server-side Group Access Control!
                        bool match = false;
                        for (const auto& targetGroup : target.groups) {
                            if (GroupMatcher::match(group, targetGroup)) {
                                match = true;
                                break;
                            }
                        }
                        if (match) {
                            sendPacket(target.fd, "DIRECT\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + group);
                        }
                    }
                }
            } else if (parts[0] == "REQ" && parts.size() >= 7) {
                // REQ\v<reqId>\v<senderUuid>\v<targetAppId>\v<method>\v<payload>\v<group>
                std::string reqId = parts[1];
                std::string senderUuid = parts[2];
                std::string targetAppId = parts[3];
                std::string method = parts[4];
                std::string payload = parts[5];
                std::string group = parts[6];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.fd == clientFd) continue;

                    if (target.appId == targetAppId) {
                        bool match = false;
                        for (const auto& targetGroup : target.groups) {
                            if (GroupMatcher::match(group, targetGroup)) {
                                match = true;
                                break;
                            }
                        }
                        if (match) {
                            sendPacket(target.fd, "REQ\v" + reqId + "\v" + senderUuid + "\v" + targetAppId + "\v" + method + "\v" + payload + "\v" + group);
                        }
                    }
                }
            } else if (parts[0] == "RESP" && parts.size() >= 4) {
                // RESP\v<reqId>\v<senderUuid>\v<response>
                std::string reqId = parts[1];
                std::string senderUuid = parts[2];
                std::string response = parts[3];

                std::lock_guard<std::mutex> lock(clientsMutex);
                for (const auto& target : clients) {
                    if (target.uuid == senderUuid) {
                        sendPacket(target.fd, "RESP\v" + reqId + "\v" + response);
                        break;
                    }
                }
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

    // Set socket permissions so any app can connect locally
    chmod(SOCKET_PATH, 0777);

    std::cout << "[HMB] Horizon Message Broker running at " << SOCKET_PATH << std::endl;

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
