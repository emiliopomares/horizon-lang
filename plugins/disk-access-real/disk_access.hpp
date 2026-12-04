#pragma once
#include <string>
#include <filesystem>
#include <sstream>

namespace Horizon::DiskAccess {
    inline std::string ListFiles() {
        std::stringstream ss;
        bool first = true;
        for (const auto& entry : std::filesystem::directory_iterator(".")) {
            if (!first) ss << ", ";
            ss << entry.path().filename().string();
            first = false;
        }
        return ss.str();
    }
}

extern "C" {
    const char* c_list_files();
}
