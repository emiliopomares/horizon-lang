#pragma once
#include <string>

namespace Horizon::DiskAccess {
    inline std::string ListFiles() {
        return "/mock/etc, /mock/var, /mock/usr";
    }
}

extern "C" {
    const char* c_list_files();
}
