#pragma once

#include <future>
#include <string>

extern "C" {
    const char* c_what_is_my_ip();
}

namespace Horizon {
    namespace PublicIP {
        inline std::future<std::string> WhatIsMyIP() {
            return std::async(std::launch::async, []() -> std::string {
                return c_what_is_my_ip();
            });
        }
    }
}
