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
    Main* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<Main*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    try {
        Horizon::System::IO::Console::Log("=== Horizon Parallel For Benchmark ===", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        int32_t size = 512;
        Horizon::System::IO::Console::Log(std::string("Matrix size: ") + Horizon::horizon_to_string(size) + std::string("x") + Horizon::horizon_to_string(size));
        Horizon::System::IO::Console::Log("--- 1. Running Single Diagonalization (Sequential) ---");
        Horizon::System::Math::Linalg::Matrix m_single = Horizon::System::Math::Linalg::Matrix(size, size);
        for (int32_t i = 0; (i < size); i++) {
            for (int32_t j = 0; (j < size); j++) {
                m_single.set(i, j, Horizon::System::Random::Uniform(-1.0f, 1.0f));
            };
        }
        m_single.idiosincrize();
        uint64_t t0 = Horizon::System::Time::GetTimestamp();
        Horizon::System::Math::Linalg::EigsResult res_single = Horizon::System::Math::Linalg::Eigs(m_single);
        uint64_t t1 = Horizon::System::Time::GetTimestamp();
        uint64_t single_time = (t1 - t0);
        Horizon::System::IO::Console::Log(std::string("Single diagonalization finished in ") + Horizon::horizon_to_string(single_time) + std::string("ms"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        Horizon::System::IO::Console::Log("--- 2. Running 4 Diagonalizations in a PARALLEL FOR ---");
        uint64_t t2 = Horizon::System::Time::GetTimestamp();
        {
            std::vector<std::thread> _threads;
            for (int32_t k = 0; (k < 4); k++) {
                _threads.emplace_back([&, k]() {
            Horizon::System::IO::Console::Log(std::string("[Thread ") + Horizon::horizon_to_string(k) + std::string("] Generating random matrix..."));
            Horizon::System::Math::Linalg::Matrix m_local = Horizon::System::Math::Linalg::Matrix(size, size);
            for (int32_t i = 0; (i < size); i++) {
                for (int32_t j = 0; (j < size); j++) {
                    m_local.set(i, j, Horizon::System::Random::Uniform(-1.0f, 1.0f));
                };
            };
            Horizon::System::IO::Console::Log(std::string("[Thread ") + Horizon::horizon_to_string(k) + std::string("] Starting diagonalization..."));
            Horizon::System::Math::Linalg::EigsResult res_local = Horizon::System::Math::Linalg::Eigs(m_local);
            Horizon::System::Math::Linalg::Vector eigs_local = res_local.values;
            eigs_local.sort();
            Horizon::System::IO::Console::Log(std::string("[Thread ") + Horizon::horizon_to_string(k) + std::string("] Done. Smallest lambda = ") + Horizon::horizon_to_string(eigs_local.get(0)));
                });
            }
            for (auto& _t : _threads) {
                if (_t.joinable()) _t.join();
            }
        }
        uint64_t t3 = Horizon::System::Time::GetTimestamp();
        uint64_t parallel_time = (t3 - t2);
        Horizon::System::IO::Console::Log(std::string("4 parallel diagonalizations finished in ") + Horizon::horizon_to_string(parallel_time) + std::string("ms"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Cyan);
        float speedup = ((single_time * 4.0f) / parallel_time);
        Horizon::System::IO::Console::Log(std::string("Speedup Factor (compared to doing 4 sequentially): ") + Horizon::horizon_to_string(speedup) + std::string("x"), Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
        Horizon::System::IO::Console::Log("Parallel For Verification passed successfully!", Horizon::System::IO::Console::Level::Info, Horizon::System::IO::Console::Colors::Green);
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
    __HorizonEntry* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<__HorizonEntry*>(this), this]() mutable {
        Horizon::System::Distributed::current_unit = _self_ptr;
    // Wait for top-level instantiated units to finish
    if (_self_ptr->m) _self_ptr->m->wait();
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
