import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Correct block for Async
async_block = r"""        namespace Async {
            inline std::future<bool> delay(float seconds, InterruptContext* ctx = nullptr) {
                return std::async(std::launch::async, [seconds, ctx]() {
                    if (ctx) {
                        std::unique_lock<std::mutex> lock(ctx->mtx);
                        return ctx->cv.wait_for(lock, std::chrono::milliseconds(static_cast<int>(seconds * 1000)), [ctx]() {
                            return ctx->is_interrupted.load();
                        });
                    } else {
                        std::this_thread::sleep_for(std::chrono::milliseconds(static_cast<int>(seconds * 1000)));
                        return false;
                    }
                });
            }
        }"""

# Search for the mangled block and replace
pattern = r'namespace Async\s+\{.*?\}\s+namespace Random'
# Wait! Random is on the next line.
pattern = r'namespace Async\s+\{.*?\}\s+(?=\s*namespace Random)'
content = re.sub(pattern, async_block + "\n", content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
