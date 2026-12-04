#include <string>
#include <filesystem>
#include <sstream>

extern "C" {
    const char* c_list_files() {
        static thread_local std::string file_list;
        file_list.clear();
        try {
            std::stringstream ss;
            bool first = true;
            for (const auto& entry : std::filesystem::directory_iterator(".")) {
                if (!first) ss << ", ";
                ss << entry.path().filename().string();
                first = false;
            }
            file_list = ss.str();
        } catch (...) {
            file_list = "Error reading directory";
        }
        return file_list.c_str();
    }
}
