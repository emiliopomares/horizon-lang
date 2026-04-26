/**
 * Horizon C++ Runtime Header
 * 
 * Provides runtime support for transpiled Horizon programs.
 * Included automatically by the C++ emitter.
 */

#ifndef HORIZON_RT_H
#define HORIZON_RT_H

#include <cstdio>
#include <cstdlib>
#include <string>
#include <iostream>

namespace horizon {
namespace console {

    template<typename T>
    void log(const T& value) {
        std::cout << value << std::endl;
    }

    template<typename T, typename... Args>
    void log(const T& first, const Args&... rest) {
        std::cout << first;
        log(rest...);
    }

    template<typename T>
    void err(const T& value) {
        std::cerr << value << std::endl;
    }

} // namespace console

namespace system {

    inline void exit(int code = 0) {
        std::exit(code);
    }

    inline const char* env(const char* key) {
        const char* val = std::getenv(key);
        return val ? val : "";
    }

} // namespace system
} // namespace horizon

#endif // HORIZON_RT_H
