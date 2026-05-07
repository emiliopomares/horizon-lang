import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Update Async::delay to return std::future<Horizon::System::Signal> (void in Horizon)
async_delay_void = r"""        namespace Async {
            inline std::future<Horizon::System::Signal> delay(float seconds, InterruptContext* ctx = nullptr) {
                return std::async(std::launch::async, [seconds, ctx]() {
                    if (ctx) {
                        std::unique_lock<std::mutex> lock(ctx->mtx);
                        ctx->cv.wait_for(lock, std::chrono::milliseconds(static_cast<int>(seconds * 1000)), [ctx]() {
                            return ctx->is_interrupted.load();
                        });
                    } else {
                        std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<int>(seconds * 1000)));
                    }
                    return Horizon::System::Signal{};
                });
            }
        }"""

pattern = r'namespace Async\s+\{.*?inline std::future<bool> delay\(float seconds, InterruptContext\* ctx = nullptr\)\s+\{.*?\}\s+\}'
content = re.sub(pattern, async_delay_void, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
