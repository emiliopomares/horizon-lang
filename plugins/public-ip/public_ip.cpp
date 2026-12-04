#include <string>
#include <cstring>
#include <sys/socket.h>
#include <netdb.h>
#include <unistd.h>

extern "C" {
    const char* c_what_is_my_ip() {
        static thread_local std::string ip_cache;
        ip_cache = "Error: request failed";
        
        int sock = socket(AF_INET, SOCK_STREAM, 0);
        if (sock < 0) return ip_cache.c_str();
        
        struct addrinfo hints, *res;
        std::memset(&hints, 0, sizeof(hints));
        hints.ai_family = AF_INET;
        hints.ai_socktype = SOCK_STREAM;
        
        if (getaddrinfo("icanhazip.com", "80", &hints, &res) == 0) {
            if (connect(sock, res->ai_addr, res->ai_addrlen) >= 0) {
                std::string req = "GET / HTTP/1.1\r\nHost: icanhazip.com\r\nConnection: close\r\n\r\n";
                send(sock, req.c_str(), req.size(), 0);
                
                std::string resp;
                char buf[512];
                int n;
                while ((n = recv(sock, buf, sizeof(buf) - 1, 0)) > 0) {
                    buf[n] = '\0';
                    resp += buf;
                }
                
                auto pos = resp.find("\r\n\r\n");
                if (pos != std::string::npos) {
                    std::string ip = resp.substr(pos + 4);
                    while (!ip.empty() && (ip.back() == '\n' || ip.back() == '\r' || ip.back() == ' ')) ip.pop_back();
                    if (!ip.empty()) {
                        ip_cache = ip;
                    }
                }
            }
            freeaddrinfo(res);
        }
        close(sock);
        return ip_cache.c_str();
    }
}
