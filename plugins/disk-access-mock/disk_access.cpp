#include <string>

extern "C" {
    const char* c_list_files() {
        static thread_local std::string file_list;
        file_list = "/mock/etc, /mock/var, /mock/usr";
        return file_list.c_str();
    }
}
