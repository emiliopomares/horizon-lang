#pragma once
#include <cstdint>

namespace Horizon {
namespace Hardware {
namespace DeviceInfo {
    inline int32_t get_uptime() { return 1337; }
    inline int32_t getUptime() { return 1337; }
    inline float get_cpu_temp() { return 42.13f; }
    inline float getCpuTemp() { return 42.13f; }
}
}
}
