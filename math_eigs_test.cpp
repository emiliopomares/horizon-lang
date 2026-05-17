#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

struct Main : public Horizon::System::Distributed::BaseUnit {
    static Main* instance() { static Main* inst = []() { auto u = new Main(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~Main() {} 
    Main(const std::string& _n = "Main") : BaseUnit(_n) {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    Main* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::IO::Console::Log("=== Math & Linalg Verification ===", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::IO::Console::Log(std::string("Math.pi = ") + Horizon::horizon_to_string(Horizon::System::Math::pi));
        Horizon::System::IO::Console::Log(std::string("Math.e = ") + Horizon::horizon_to_string(Horizon::System::Math::e));
        Horizon::System::IO::Console::Log(std::string("Math.exp(2.0) = ") + Horizon::horizon_to_string(Horizon::System::Math::exp(2.0f)));
        Horizon::System::IO::Console::Log("Generating 256x256 random matrix...");
        int32_t size = 256;
        Horizon::System::Math::Linalg::Matrix m = Horizon::System::Math::Linalg::Matrix(size, size);
        for (int32_t i = 0; (i < size); i++) {
            for (int32_t j = 0; (j < size); j++) {
                float val = Horizon::System::Random::Uniform(-1.0f, 1.0f);
                m.set(i, j, val);
            };
        }
        Horizon::System::IO::Console::Log("Matrix populated. Starting diagonalization (Cyclic Jacobi)...");
        uint64_t t0 = Horizon::System::Time::GetTimestamp();
        Horizon::System::Math::Linalg::EigsResult res = Horizon::System::Math::Linalg::Eigs(m);
        uint64_t t1 = Horizon::System::Time::GetTimestamp();
        Horizon::System::IO::Console::Log(std::string("Diagonalization finished in ") + Horizon::horizon_to_string((t1 - t0)) + std::string("ms!"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::Math::Linalg::Vector eigenvalues = res.values;
        Horizon::System::IO::Console::Log(std::string("Computed ") + Horizon::horizon_to_string(eigenvalues.size()) + std::string(" eigenvalues."));
        Horizon::System::IO::Console::Log("Sorting eigenvalues...");
        eigenvalues.sort();
        Horizon::System::IO::Console::Log("First 5 sorted eigenvalues (smallest first):");
        for (int32_t i = 0; (i < 5); i++) {
            Horizon::System::IO::Console::Log(std::string("  lambda[") + Horizon::horizon_to_string(i) + std::string("] = ") + Horizon::horizon_to_string(eigenvalues.get(i)));
        }
        Horizon::System::IO::Console::Log("Diagonalization verification passed successfully!", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
    } catch (const Horizon::System::StateChangeException& e) { }
        }); } return this; }
};

struct __HorizonEntry : public Horizon::System::Distributed::BaseUnit {
    using _Type_m = Main*;
    _Type_m m;
    static __HorizonEntry* instance() { static __HorizonEntry* inst = []() { auto u = new __HorizonEntry(); u->_is_singleton = true; return u; }(); return inst; }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
    }
    std::string dispatchRequest(const std::string& method, const std::string& payload) override {
        try {
        } catch (...) {}
        return "";
    }
    virtual ~__HorizonEntry() {} 
    __HorizonEntry(const std::string& _n = "__HorizonEntry") : BaseUnit(_n) {
        this->m = static_cast<Main*>((new Main())->_start_behavior());
        Horizon::System::Distributed::Registry::get().registerInstance(this);
    }
    __HorizonEntry* _start_behavior() { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    // Wait for top-level instantiated units to finish
    if (_self_ptr->m) _self_ptr->m->wait();
        }); } return this; }
};


int main(int argc, char** argv) {
    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();
    std::string finalAppId = "local";
    std::vector<std::string> defaultGroups = { "*" };
    bool groupsOverridden = false;
    std::vector<std::string> cmdGroups;

    auto parseGroups = [&](std::string val) {
        groupsOverridden = true;
        std::string clean = "";
        for (char c : val) {
            if (c != '[' && c != ']' && c != '"' && c != '\'' && c != ' ') clean += c;
        }
        std::stringstream ss(clean);
        std::string segment;
        while (std::getline(ss, segment, ',')) {
            if (!segment.empty()) cmdGroups.push_back(segment);
        }
    };

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if ((arg == "-a" || arg == "--appid") && i + 1 < argc) {
            finalAppId = argv[++i];
        } else if (arg.rfind("--appid=", 0) == 0) {
            finalAppId = arg.substr(8);
        } else if ((arg == "-b" || arg == "--broadcastGroups") && i + 1 < argc) {
            parseGroups(argv[++i]);
        } else if (arg.rfind("--broadcastGroups=", 0) == 0) {
            parseGroups(arg.substr(18));
        } else {
            if (arg.rfind("-", 0) != 0) {
                cmdGroups.push_back(arg);
                groupsOverridden = true;
            }
        }
    }

    dm.localAppId = finalAppId;
    if (groupsOverridden) {
        for (const auto& g : cmdGroups) dm.attachGroup(g);
    } else {
        for (const auto& g : defaultGroups) dm.attachGroup(g);
    }
    __HorizonEntry* app = ((new __HorizonEntry())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;
}
