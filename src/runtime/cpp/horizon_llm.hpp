#pragma once

#include <string>
#include <vector>
#include <mutex>
#include <future>
#include <functional>
#include <sstream>
#include <cstdlib>
#include <cstdint>
#include <chrono>
#include <algorithm>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace Horizon {
    namespace LLM {

        struct LLMTokens {
            int32_t input = 0;
            int32_t output = 0;
            int32_t reasoning = 0;
            int32_t total = 0;
            std::string toString() const {
                return "LLMTokens(in=" + std::to_string(input) + ", out=" + std::to_string(output) + ", reasoning=" + std::to_string(reasoning) + ")";
            }
        };

        struct LLMLatency {
            double ttft = 0.0;
            double total = 0.0;
            std::string toString() const {
                return "LLMLatency(ttft=" + std::to_string(ttft) + "s, total=" + std::to_string(total) + "s)";
            }
        };

        struct LLMInferenceResult {
            std::string text;
            std::string reasoning;
            std::string finishReason;
            LLMTokens tokens;
            LLMLatency latency;
            std::string toString() const { return text; }
        };

        struct LLMStreamResult {
            std::string delta;
            bool done = false;
            std::string finishReason;
            LLMStreamResult() = default;
            LLMStreamResult(std::string d, bool dn = false, std::string fr = "")
                : delta(std::move(d)), done(dn), finishReason(std::move(fr)) {}
            std::string toString() const { return delta; }
        };

        namespace _detail {
            inline std::string jsonEscape(const std::string& s) {
                std::string out;
                out.reserve(s.size() + 16);
                for (unsigned char c : s) {
                    switch (c) {
                        case '"':  out += "\\\""; break;
                        case '\\': out += "\\\\"; break;
                        case '\b': out += "\\b";  break;
                        case '\f': out += "\\f";  break;
                        case '\n': out += "\\n";  break;
                        case '\r': out += "\\r";  break;
                        case '\t': out += "\\t";  break;
                        default:
                            if (c < 0x20) {
                                char buf[8];
                                snprintf(buf, sizeof(buf), "\\u%04x", c);
                                out += buf;
                            } else {
                                out.push_back(static_cast<char>(c));
                            }
                    }
                }
                return out;
            }

            // Extracts a JSON string value for a given key (e.g. "content") starting at searchPos.
            inline bool extractJsonString(const std::string& json, const std::string& key, std::string& out, size_t searchPos = 0) {
                std::string needle = "\"" + key + "\"";
                size_t pos = json.find(needle, searchPos);
                if (pos == std::string::npos) return false;
                pos += needle.size();
                while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n')) pos++;
                if (pos >= json.size() || json[pos] != ':') return false;
                pos++;
                while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n')) pos++;
                if (pos >= json.size() || json[pos] != '"') return false;
                pos++;
                out.clear();
                while (pos < json.size()) {
                    char c = json[pos++];
                    if (c == '"') return true;
                    if (c == '\\' && pos < json.size()) {
                        char esc = json[pos++];
                        switch (esc) {
                            case '"':  out.push_back('"');  break;
                            case '\\': out.push_back('\\'); break;
                            case '/':  out.push_back('/');  break;
                            case 'b':  out.push_back('\b'); break;
                            case 'f':  out.push_back('\f'); break;
                            case 'n':  out.push_back('\n'); break;
                            case 'r':  out.push_back('\r'); break;
                            case 't':  out.push_back('\t'); break;
                            case 'u': {
                                if (pos + 4 <= json.size()) {
                                    unsigned int cp = std::strtoul(json.substr(pos, 4).c_str(), nullptr, 16);
                                    pos += 4;
                                    if (cp < 0x80) out.push_back(static_cast<char>(cp));
                                    else if (cp < 0x800) {
                                        out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
                                        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
                                    } else {
                                        out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
                                        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
                                        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
                                    }
                                }
                                break;
                            }
                            default: out.push_back(esc); break;
                        }
                    } else {
                        out.push_back(c);
                    }
                }
                return false;
            }

            inline int32_t jsonExtractInt(const std::string& json, const std::string& key, int32_t defaultVal = 0, size_t searchPos = 0) {
                std::string needle = "\"" + key + "\"";
                size_t pos = json.find(needle, searchPos);
                while (pos != std::string::npos) {
                    size_t p = pos + needle.size();
                    while (p < json.size() && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
                    if (p < json.size() && json[p] == ':') {
                        p++;
                        while (p < json.size() && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
                        if (p < json.size() && (json[p] == '-' || (json[p] >= '0' && json[p] <= '9'))) {
                            char* endPtr = nullptr;
                            long val = std::strtol(json.c_str() + p, &endPtr, 10);
                            if (endPtr != json.c_str() + p) {
                                return static_cast<int32_t>(val);
                            }
                        }
                        return defaultVal;
                    }
                    pos = json.find(needle, pos + needle.size());
                }
                return defaultVal;
            }

            inline size_t findJsonObject(const std::string& json, const std::string& key, size_t searchPos = 0) {
                std::string needle = "\"" + key + "\"";
                size_t pos = json.find(needle, searchPos);
                while (pos != std::string::npos) {
                    size_t p = pos + needle.size();
                    while (p < json.size() && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
                    if (p < json.size() && json[p] == ':') {
                        p++;
                        while (p < json.size() && (json[p] == ' ' || json[p] == '\t' || json[p] == '\r' || json[p] == '\n')) p++;
                        if (p < json.size() && json[p] == '{') return p;
                    }
                    pos = json.find(needle, pos + needle.size());
                }
                return std::string::npos;
            }

            inline int32_t estimateTokens(const std::string& s) {
                return s.empty() ? 0 : std::max<int32_t>(1, static_cast<int32_t>((s.size() + 3) / 4));
            }

            struct CurlApi {
                void* handle = nullptr;
                using easy_init_t = void*(*)();
                using easy_setopt_t = int(*)(void*, int, ...);
                using easy_perform_t = int(*)(void*);
                using easy_getinfo_t = int(*)(void*, int, ...);
                using easy_cleanup_t = void(*)(void*);
                using easy_strerror_t = const char*(*)(int);
                using slist_append_t = void*(*)(void*, const char*);
                using slist_free_all_t = void(*)(void*);

                easy_init_t easy_init = nullptr;
                easy_setopt_t easy_setopt = nullptr;
                easy_perform_t easy_perform = nullptr;
                easy_getinfo_t easy_getinfo = nullptr;
                easy_cleanup_t easy_cleanup = nullptr;
                easy_strerror_t easy_strerror = nullptr;
                slist_append_t slist_append = nullptr;
                slist_free_all_t slist_free_all = nullptr;

                static CurlApi& get() {
                    static CurlApi api;
                    return api;
                }

                bool available() const { return easy_init && easy_setopt && easy_perform && easy_cleanup; }

            private:
                CurlApi() {
#ifdef _WIN32
                    const char* candidates[] = { "libcurl.dll", "libcurl-x64.dll", nullptr };
                    for (int i = 0; candidates[i]; ++i) {
                        HMODULE mod = LoadLibraryA(candidates[i]);
                        if (mod) {
                            handle = static_cast<void*>(mod);
                            break;
                        }
                    }
                    if (!handle) return;
                    auto loadSym = [&](const char* name) -> void* {
                        return reinterpret_cast<void*>(GetProcAddress(static_cast<HMODULE>(handle), name));
                    };
#else
#ifdef __APPLE__
                    const char* candidates[] = { "libcurl.4.dylib", "libcurl.dylib", "/usr/lib/libcurl.4.dylib", nullptr };
#else
                    const char* candidates[] = { "libcurl.so.4", "libcurl.so", "libcurl-gnutls.so.4", nullptr };
#endif
                    for (int i = 0; candidates[i]; ++i) {
                        handle = dlopen(candidates[i], RTLD_LAZY);
                        if (handle) break;
                    }
                    if (!handle) return;
                    auto loadSym = [&](const char* name) -> void* {
                        return dlsym(handle, name);
                    };
#endif
                    easy_init = reinterpret_cast<easy_init_t>(loadSym("curl_easy_init"));
                    easy_setopt = reinterpret_cast<easy_setopt_t>(loadSym("curl_easy_setopt"));
                    easy_perform = reinterpret_cast<easy_perform_t>(loadSym("curl_easy_perform"));
                    easy_getinfo = reinterpret_cast<easy_getinfo_t>(loadSym("curl_easy_getinfo"));
                    easy_cleanup = reinterpret_cast<easy_cleanup_t>(loadSym("curl_easy_cleanup"));
                    easy_strerror = reinterpret_cast<easy_strerror_t>(loadSym("curl_easy_strerror"));
                    slist_append = reinterpret_cast<slist_append_t>(loadSym("curl_slist_append"));
                    slist_free_all = reinterpret_cast<slist_free_all_t>(loadSym("curl_slist_free_all"));
                }
            };

            struct StreamWriteCtx {
                std::string rawBody;
                std::string sseLineBuf;
                std::string accumulated;
                std::string accumulatedReasoning;
                std::string finishReason;
                bool isStream = false;
                bool gotFirstToken = false;
                std::chrono::steady_clock::time_point tFirst;
                int32_t promptTokens = 0;
                int32_t completionTokens = 0;
                int32_t reasoningTokens = 0;
                int32_t totalTokens = 0;
                std::function<void(const LLMStreamResult&)> onChunk;
            };

            inline size_t curlWriteCallback(char* ptr, size_t size, size_t nmemb, void* userdata) {
                size_t total = size * nmemb;
                auto* ctx = static_cast<StreamWriteCtx*>(userdata);
                if (!ctx->isStream) {
                    ctx->rawBody.append(ptr, total);
                    return total;
                }
                ctx->sseLineBuf.append(ptr, total);
                size_t nl;
                while ((nl = ctx->sseLineBuf.find('\n')) != std::string::npos) {
                    std::string line = ctx->sseLineBuf.substr(0, nl);
                    ctx->sseLineBuf.erase(0, nl + 1);
                    if (!line.empty() && line.back() == '\r') line.pop_back();
                    if (line.rfind("data:", 0) == 0) {
                        std::string payload = line.substr(5);
                        size_t start = payload.find_first_not_of(" \t");
                        if (start != std::string::npos) payload = payload.substr(start);
                        else payload.clear();

                        if (payload == "[DONE]") {
                            if (ctx->finishReason.empty()) ctx->finishReason = "stop";
                            if (ctx->onChunk) ctx->onChunk(LLMStreamResult("", true, ctx->finishReason));
                        } else if (!payload.empty()) {
                            size_t deltaPos = payload.find("\"delta\"");
                            if (deltaPos != std::string::npos) {
                                std::string deltaReasoning;
                                bool hasReasoning = (extractJsonString(payload, "reasoning_content", deltaReasoning, deltaPos) && !deltaReasoning.empty())
                                                 || (extractJsonString(payload, "reasoning", deltaReasoning, deltaPos) && !deltaReasoning.empty());
                                std::string deltaText;
                                bool hasContent = extractJsonString(payload, "content", deltaText, deltaPos) && !deltaText.empty();

                                if ((hasContent || hasReasoning) && !ctx->gotFirstToken) {
                                    ctx->gotFirstToken = true;
                                    ctx->tFirst = std::chrono::steady_clock::now();
                                }
                                if (hasReasoning) {
                                    ctx->accumulatedReasoning += deltaReasoning;
                                }
                                if (hasContent) {
                                    ctx->accumulated += deltaText;
                                    if (ctx->onChunk) ctx->onChunk(LLMStreamResult(deltaText, false, ""));
                                }
                            }
                            std::string chunkFinish;
                            if (extractJsonString(payload, "finish_reason", chunkFinish) && !chunkFinish.empty()) {
                                ctx->finishReason = chunkFinish;
                            }
                            size_t usagePos = findJsonObject(payload, "usage");
                            if (usagePos != std::string::npos) {
                                int32_t pt = jsonExtractInt(payload, "prompt_tokens", 0, usagePos);
                                int32_t ct = jsonExtractInt(payload, "completion_tokens", 0, usagePos);
                                int32_t rt = jsonExtractInt(payload, "reasoning_tokens", 0, usagePos);
                                int32_t tt = jsonExtractInt(payload, "total_tokens", 0, usagePos);
                                if (pt > 0) ctx->promptTokens = pt;
                                if (ct > 0) ctx->completionTokens = ct;
                                if (rt > 0) ctx->reasoningTokens = rt;
                                if (tt > 0) ctx->totalTokens = tt;
                            }
                        }
                    }
                }
                return total;
            }

            inline int curlProgressCallback(void*, long long, long long, long long, long long) {
                return Horizon::System::g_sigint_received.load(std::memory_order_acquire) ? 1 : 0;
            }
        } // namespace _detail

        class ChatHistory : public System::Distributed::BaseUnit {
        public:
            struct Turn {
                std::string role;
                std::string content;
            };
            std::vector<Turn> turns;
            std::mutex mtx;

            ChatHistory(std::string systemPrompt = "") : BaseUnit("ChatHistory") {
                if (!systemPrompt.empty()) {
                    turns.push_back({"system", std::move(systemPrompt)});
                }
            }

            ChatHistory* addSystem(const std::string& content) {
                std::lock_guard<std::mutex> lock(mtx);
                turns.push_back({"system", content});
                return this;
            }
            ChatHistory* addUser(const std::string& content) {
                std::lock_guard<std::mutex> lock(mtx);
                turns.push_back({"user", content});
                return this;
            }
            ChatHistory* addAssistant(const std::string& content) {
                std::lock_guard<std::mutex> lock(mtx);
                turns.push_back({"assistant", content});
                return this;
            }
            ChatHistory* clear() {
                std::lock_guard<std::mutex> lock(mtx);
                turns.clear();
                return this;
            }
            int32_t size() {
                std::lock_guard<std::mutex> lock(mtx);
                return static_cast<int32_t>(turns.size());
            }

            std::string toTurns(const std::string& userPrefix = "user", const std::string& agentPrefix = "assistant") {
                std::lock_guard<std::mutex> lock(mtx);
                std::ostringstream oss;
                for (size_t i = 0; i < turns.size(); ++i) {
                    const auto& t = turns[i];
                    if (i > 0) oss << "\n";
                    if (t.role == "user") oss << userPrefix << ": " << t.content;
                    else if (t.role == "assistant") oss << agentPrefix << ": " << t.content;
                    else oss << t.role << ": " << t.content;
                }
                return oss.str();
            }

            std::vector<Turn> snapshot() {
                std::lock_guard<std::mutex> lock(mtx);
                return turns;
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class LLMClient;

        class LLMAsyncClient : public System::Distributed::BaseUnit {
        public:
            LLMClient* client = nullptr;
            std::function<void(LLMStreamResult)> pendingStreamCb;
            std::mutex cbMtx;

            explicit LLMAsyncClient(LLMClient* c) : BaseUnit("LLMAsyncClient"), client(c) {}

            LLMAsyncClient* onStream(std::function<void(LLMStreamResult)> cb) {
                std::lock_guard<std::mutex> lock(cbMtx);
                pendingStreamCb = std::move(cb);
                return this;
            }

            inline std::future<LLMInferenceResult> infer(const std::string& prompt);
            inline std::future<LLMInferenceResult> stream(const std::string& prompt, std::function<void(LLMStreamResult)> cb = nullptr);

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}
        };

        class LLMClient : public System::Distributed::BaseUnit {
            friend class LLMAsyncClient;
        public:
            std::string baseUrl;
            std::string apiKey;
            std::string model;
            ChatHistory* memory = nullptr;
            float temperature = 0.7f;
            System::Dataflow::Outlet<LLMStreamResult> streamOut;
            LLMAsyncClient* async = nullptr;

            LLMClient(
                std::string baseUrl = "https://api.openai.com/v1",
                std::string apiKey = "",
                std::string model = "gpt-4o-mini",
                ChatHistory* memory = nullptr,
                float temperature = 0.7f
            ) : BaseUnit("LLMClient"),
                baseUrl(std::move(baseUrl)),
                apiKey(std::move(apiKey)),
                model(std::move(model)),
                memory(memory),
                temperature(temperature)
            {
                if (this->apiKey.empty()) {
                    if (const char* k = std::getenv("OPENAI_API_KEY")) this->apiKey = k;
                    else if (const char* k2 = std::getenv("LLM_API_KEY")) this->apiKey = k2;
                }
                while (!this->baseUrl.empty() && this->baseUrl.back() == '/') {
                    this->baseUrl.pop_back();
                }
                this->async = new LLMAsyncClient(this);
            }

            ~LLMClient() {
                delete async;
                async = nullptr;
            }

            LLMClient* setModel(const std::string& m) { model = m; return this; }
            LLMClient* setTemperature(float t) { temperature = t; return this; }

            LLMClient* onStream(std::function<void(LLMStreamResult)> cb) {
                std::lock_guard<std::mutex> lock(cbMtx);
                pendingStreamCb = std::move(cb);
                return this;
            }

            LLMInferenceResult infer(const std::string& prompt) {
                std::function<void(LLMStreamResult)> cb;
                {
                    std::lock_guard<std::mutex> lock(cbMtx);
                    cb = std::move(pendingStreamCb);
                    pendingStreamCb = nullptr;
                }
                if (cb) {
                    return _executeRequest(prompt, true, std::move(cb));
                }
                return _executeRequest(prompt, false, nullptr);
            }

            LLMInferenceResult stream(const std::string& prompt, std::function<void(LLMStreamResult)> onChunk = nullptr) {
                return _executeRequest(prompt, true, std::move(onChunk));
            }

            void wait() {}
            void kill() {}
            void dispatchNotify(const std::string&, const std::string&) override {}

        private:
            std::function<void(LLMStreamResult)> pendingStreamCb;
            std::mutex cbMtx;

            std::string _buildPayload(const std::vector<ChatHistory::Turn>& msgs, bool doStream) {
                std::ostringstream oss;
                oss << "{\"model\":\"" << _detail::jsonEscape(model) << "\","
                    << "\"temperature\":" << temperature << ","
                    << "\"stream\":" << (doStream ? "true" : "false") << ",";
                if (doStream) {
                    oss << "\"stream_options\":{\"include_usage\":true},";
                }
                oss << "\"messages\":[";

                for (size_t i = 0; i < msgs.size(); ++i) {
                    if (i > 0) oss << ",";
                    oss << "{\"role\":\"" << _detail::jsonEscape(msgs[i].role) << "\","
                        << "\"content\":\"" << _detail::jsonEscape(msgs[i].content) << "\"}";
                }
                oss << "]}";
                return oss.str();
            }

            LLMInferenceResult _executeRequest(const std::string& prompt, bool doStream, std::function<void(LLMStreamResult)> onChunk) {
                if (Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                    throw Horizon::System::KilledException("Process interrupted by Ctrl+C (SIGINT)");
                }

                auto& curl = _detail::CurlApi::get();
                if (!curl.available()) {
                    throw System::NetworkException("libcurl.so.4 is not available on this system");
                }

                void* easy = curl.easy_init();
                if (!easy) {
                    throw System::NetworkException("Failed to initialize libcurl handle");
                }

                std::vector<ChatHistory::Turn> msgs;
                if (memory) msgs = memory->snapshot();
                msgs.push_back({"user", prompt});

                std::string fullInputText;
                for (size_t i = 0; i < msgs.size(); ++i) {
                    if (i > 0) fullInputText += "\n";
                    fullInputText += msgs[i].content;
                }

                std::string url = baseUrl + "/chat/completions";
                std::string body = _buildPayload(msgs, doStream);

                void* headers = nullptr;
                headers = curl.slist_append(headers, "Content-Type: application/json");
                if (!apiKey.empty()) {
                    std::string auth = "Authorization: Bearer " + apiKey;
                    headers = curl.slist_append(headers, auth.c_str());
                }

                _detail::StreamWriteCtx ctx;
                ctx.isStream = doStream;
                ctx.onChunk = [this, &onChunk](const LLMStreamResult& chunk) {
                    this->streamOut = chunk;
                    if (onChunk) onChunk(chunk);
                };

                // Standard libcurl option constants (stable C ABI)
                constexpr int OPT_WRITEDATA             = 10001;
                constexpr int OPT_URL                   = 10002;
                constexpr int OPT_POSTFIELDS            = 10015;
                constexpr int OPT_HTTPHEADER            = 10023;
                constexpr int OPT_WRITEFUNCTION         = 20011;
                constexpr int OPT_TIMEOUT               = 13;
                constexpr int OPT_NOPROGRESS            = 43;
                constexpr int OPT_XFERINFOFUNCTION      = 20219;
                constexpr int CURLE_ABORTED_BY_CALLBACK = 42;
                constexpr int INFO_HTTP_CODE            = 0x200002;

                curl.easy_setopt(easy, OPT_URL, url.c_str());
                curl.easy_setopt(easy, OPT_HTTPHEADER, headers);
                curl.easy_setopt(easy, OPT_POSTFIELDS, body.c_str());
                curl.easy_setopt(easy, OPT_WRITEFUNCTION, reinterpret_cast<void*>(&_detail::curlWriteCallback));
                curl.easy_setopt(easy, OPT_WRITEDATA, static_cast<void*>(&ctx));
                curl.easy_setopt(easy, OPT_TIMEOUT, 60L);
                curl.easy_setopt(easy, OPT_NOPROGRESS, 0L);
                curl.easy_setopt(easy, OPT_XFERINFOFUNCTION, reinterpret_cast<void*>(&_detail::curlProgressCallback));

                auto tStart = std::chrono::steady_clock::now();
                int rc = curl.easy_perform(easy);
                auto tEnd = std::chrono::steady_clock::now();
                long httpCode = 0;
                if (curl.easy_getinfo) {
                    curl.easy_getinfo(easy, INFO_HTTP_CODE, &httpCode);
                }

                if (headers && curl.slist_free_all) curl.slist_free_all(headers);
                curl.easy_cleanup(easy);

                if (rc != 0) {
                    if (rc == CURLE_ABORTED_BY_CALLBACK || Horizon::System::g_sigint_received.load(std::memory_order_acquire)) {
                        throw Horizon::System::KilledException("Process interrupted by Ctrl+C (SIGINT)");
                    }
                    std::string errMsg = curl.easy_strerror ? curl.easy_strerror(rc) : ("curl error " + std::to_string(rc));
                    throw System::NetworkException("LLM request failed (" + url + "): " + errMsg);
                }
                if (httpCode >= 400) {
                    throw System::NetworkException("LLM HTTP " + std::to_string(httpCode) + ": " + ctx.rawBody);
                }

                LLMInferenceResult result;
                int32_t parsedTotal = 0;
                if (doStream) {
                    result.text = ctx.accumulated;
                    result.reasoning = ctx.accumulatedReasoning;
                    result.finishReason = ctx.finishReason;
                    result.tokens.input = ctx.promptTokens;
                    result.tokens.output = ctx.completionTokens;
                    result.tokens.reasoning = ctx.reasoningTokens;
                    parsedTotal = ctx.totalTokens;
                } else {
                    size_t msgPos = ctx.rawBody.find("\"message\"");
                    if (msgPos == std::string::npos) msgPos = 0;
                    if (!_detail::extractJsonString(ctx.rawBody, "content", result.text, msgPos)) {
                        throw System::NetworkException("Failed to parse LLM response JSON: " + ctx.rawBody);
                    }
                    if (!_detail::extractJsonString(ctx.rawBody, "reasoning_content", result.reasoning, msgPos) || result.reasoning.empty()) {
                        _detail::extractJsonString(ctx.rawBody, "reasoning", result.reasoning, msgPos);
                    }
                    if (!_detail::extractJsonString(ctx.rawBody, "finish_reason", result.finishReason, msgPos)) {
                        size_t choicesPos = ctx.rawBody.find("\"choices\"");
                        if (choicesPos != std::string::npos) {
                            _detail::extractJsonString(ctx.rawBody, "finish_reason", result.finishReason, choicesPos);
                        }
                    }
                    size_t usagePos = _detail::findJsonObject(ctx.rawBody, "usage");
                    if (usagePos != std::string::npos) {
                        result.tokens.input = _detail::jsonExtractInt(ctx.rawBody, "prompt_tokens", 0, usagePos);
                        result.tokens.output = _detail::jsonExtractInt(ctx.rawBody, "completion_tokens", 0, usagePos);
                        result.tokens.reasoning = _detail::jsonExtractInt(ctx.rawBody, "reasoning_tokens", 0, usagePos);
                        parsedTotal = _detail::jsonExtractInt(ctx.rawBody, "total_tokens", 0, usagePos);
                    }
                }

                result.latency.total = std::chrono::duration<double>(tEnd - tStart).count();
                result.latency.ttft = (doStream && ctx.gotFirstToken)
                    ? std::chrono::duration<double>(ctx.tFirst - tStart).count()
                    : result.latency.total;

                if (result.tokens.input <= 0) {
                    result.tokens.input = _detail::estimateTokens(fullInputText);
                }
                if (result.tokens.output <= 0 && !result.text.empty()) {
                    result.tokens.output = _detail::estimateTokens(result.text);
                }
                if (result.tokens.reasoning <= 0 && !result.reasoning.empty()) {
                    result.tokens.reasoning = _detail::estimateTokens(result.reasoning);
                }
                result.tokens.total = (parsedTotal > 0)
                    ? parsedTotal
                    : (result.tokens.input + result.tokens.output + result.tokens.reasoning);

                if (memory) {
                    memory->addUser(prompt);
                    memory->addAssistant(result.text);
                }
                return result;
            }
        };

        inline std::future<LLMInferenceResult> LLMAsyncClient::infer(const std::string& prompt) {
            std::function<void(LLMStreamResult)> cb;
            {
                std::lock_guard<std::mutex> lock(cbMtx);
                cb = std::move(pendingStreamCb);
                pendingStreamCb = nullptr;
            }
            return std::async(std::launch::async, [this, prompt, cb = std::move(cb)]() mutable {
                if (cb) {
                    return client->_executeRequest(prompt, true, std::move(cb));
                }
                return client->_executeRequest(prompt, false, nullptr);
            });
        }

        inline std::future<LLMInferenceResult> LLMAsyncClient::stream(const std::string& prompt, std::function<void(LLMStreamResult)> cb) {
            return std::async(std::launch::async, [this, prompt, cb = std::move(cb)]() mutable {
                return client->_executeRequest(prompt, true, std::move(cb));
            });
        }

    } // namespace LLM

    inline std::string horizon_to_string(const LLM::LLMStreamResult& v) { return v.toString(); }
    inline std::string horizon_to_string(const LLM::LLMTokens& v) { return v.toString(); }
    inline std::string horizon_to_string(const LLM::LLMLatency& v) { return v.toString(); }
    inline std::string horizon_to_string(const LLM::LLMInferenceResult& v) { return v.toString(); }
} // namespace Horizon
