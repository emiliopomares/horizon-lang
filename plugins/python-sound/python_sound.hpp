#pragma once
#include <iostream>
#include <cstdlib>
#include <sstream>
#include <string>
#include <future>
#include <thread>
#include <filesystem>

namespace Horizon::PythonSound {
    inline std::string find_sound_script() {
        namespace fs = std::filesystem;
        
        // Start from the current working directory and search up the directory tree
        fs::path current = fs::current_path();
        for (int i = 0; i < 5; ++i) {
            fs::path candidate = current / "plugins" / "python-sound" / "sound.py";
            if (fs::exists(candidate)) {
                return candidate.string();
            }
            if (current.has_parent_path() && current != current.parent_path()) {
                current = current.parent_path();
            } else {
                break;
            }
        }
        
        // Return default fallback if not found
        return "./plugins/python-sound/sound.py";
    }

    inline std::future<void> Beep(float duration, int frequency) {
        return std::async(std::launch::async, [duration, frequency]() {
            std::string scriptPath = find_sound_script();
            std::stringstream ss;
            ss << "python3 \"" << scriptPath << "\" " << duration << " " << frequency;
            [[maybe_unused]] int status = std::system(ss.str().c_str());
        });
    }
}
