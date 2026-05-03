#include "src/runtime/cpp/horizon_runtime.hpp"
#include <iostream>
#include <string>
#include <vector>
#include <thread>
#include <atomic>

class Poller : public Horizon::System::Distributed::BaseUnit {
public:
    std::atomic<bool> _is_killed{false};
    Horizon::System::InterruptContext _interrupt_ctx;
    std::vector<std::thread> _threads;
    void wait() {
        for (auto& t : _threads) { if (t.joinable()) t.join(); }
    }
    void kill() {
        if (_is_killed) return;
        _is_killed = true;
        _interrupt_ctx.interrupt_all();
        Horizon::System::Distributed::Registry::get().unregisterInstance(this);
        auto self_id = std::this_thread::get_id();
        for (auto& t : _threads) {
            if (t.joinable() && t.get_id() != self_id) t.join();
            else if (t.joinable()) t.detach();
        }
    }
    void dispatchNotify(const std::string& method, const std::string& payload) override {
        auto args = Horizon::horizon_split(payload, ',');
        }
    ~Poller() { kill(); }
    Poller() : BaseUnit("Poller") {
        Horizon::System::Distributed::Registry::get().registerInstance(this);
        _threads.emplace_back([this]() {
            while (!this->_is_killed) {
                if (Horizon::System::Async::delay(2, &this->_interrupt_ctx)) return;
                auto apps = Horizon::System::Distributed::getNetworkApps();
                Horizon::System::IO::Console::Log(std::string("[Poller] Discovered ") + Horizon::horizon_to_string(apps.size()) + std::string(" other apps:"));
                for (auto& app : apps) {
                    Horizon::System::IO::Console::Log(std::string("  - ") + Horizon::horizon_to_string(app->id) + std::string(" (") + Horizon::horizon_to_string(app->uuid) + std::string(") @ ") + Horizon::horizon_to_string(app->ports));
                };
            };
        });
        _threads.emplace_back([this]() {
            auto this_app = Horizon::System::Distributed::getLocalApp();
            Horizon::System::IO::Console::Log(std::string("[Poller] This app id: ") + Horizon::horizon_to_string(this_app->id) + std::string(" ") + Horizon::horizon_to_string(this_app->uuid));
        });
    }
};

int main() {
    Horizon::System::Distributed::Node::get().start("com.axioma.poller");
    Poller* p = new Poller();
    Horizon::System::IO::Console::Log("Polling unit started. Press any key to stop...");
    char key = Horizon::System::IO::ReadKey();
    Horizon::System::IO::Console::Log(std::string("Stopping... key pressed: ") + Horizon::horizon_to_string(key));
    p->kill();
    Horizon::System::IO::Console::Log("Poller stopped. Test finished.");
    p->wait();
    p->kill();
    delete p;
    Horizon::System::Distributed::Node::get().stop();
    return 0;
}
