#include <onnxruntime_cxx_api.h>
#include <vector>
#include <string>
#include <map>
#include <memory>
#include <cstring>
#include <cstdio>
#include <algorithm>

struct SessionState {
    Ort::Env env;
    std::unique_ptr<Ort::Session> session;
    std::map<std::string, std::vector<float>> inputs;
    std::map<std::string, std::vector<float>> outputs;

    std::vector<std::string> inputNames;
    std::vector<std::string> outputNames;
    std::vector<const char*> inputNamesChar;
    std::vector<const char*> outputNamesChar;

    SessionState(const char* path) : env(ORT_LOGGING_LEVEL_WARNING, "HorizonFFI") {
        Ort::SessionOptions opts;
        opts.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
        
        // Handle normalizations or hash pos if present in path
        std::string actualPath = path;
        size_t hashPos = actualPath.find('#');
        if (hashPos != std::string::npos) {
            actualPath = actualPath.substr(0, hashPos);
        }

        try {
            session = std::make_unique<Ort::Session>(env, actualPath.c_str(), opts);
            Ort::AllocatorWithDefaultOptions allocator;

            for (size_t i = 0; i < session->GetInputCount(); i++) {
                auto name = session->GetInputNameAllocated(i, allocator);
                inputNames.push_back(name.get());
            }
            for (size_t i = 0; i < session->GetOutputCount(); i++) {
                auto name = session->GetOutputNameAllocated(i, allocator);
                outputNames.push_back(name.get());
            }

            for (const auto& name : inputNames) inputNamesChar.push_back(name.c_str());
            for (const auto& name : outputNames) outputNamesChar.push_back(name.c_str());
        } catch (const std::exception& e) {
            printf("[onnx-wrapper] Error loading model: %s\n", e.what());
        }
    }
};

extern "C" {

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#endif

EXPORT void* onnx_create_session(const char* path) {
    auto state = new SessionState(path);
    if (!state->session) {
        delete state;
        return nullptr;
    }
    return state;
}

EXPORT void onnx_set_input(void* state_ptr, const char* name, float* data, int32_t len) {
    if (!state_ptr) return;
    auto state = static_cast<SessionState*>(state_ptr);
    state->inputs[name] = std::vector<float>(data, data + len);
}

EXPORT void onnx_run(void* state_ptr) {
    if (!state_ptr) return;
    auto state = static_cast<SessionState*>(state_ptr);
    if (!state->session) return;

    try {
        std::vector<Ort::Value> inputTensors;
        std::vector<const char*> activeInputNames;

        for (size_t i = 0; i < state->inputNamesChar.size(); i++) {
            std::string name = state->inputNamesChar[i];
            if (state->inputs.count(name)) {
                auto& buf = state->inputs[name];
                auto typeInfo = state->session->GetInputTypeInfo(i);
                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                auto shape = tensorInfo.GetShape();
                std::vector<int64_t> dims;
                for (auto s : shape) dims.push_back(s < 0 ? 1 : s);
                if (dims.size() >= 4 && dims[2] == 0) { dims[2] = 416; dims[3] = 416; }

                Ort::AllocatorWithDefaultOptions allocator;
                auto inputTensor = Ort::Value::CreateTensor<float>(allocator, dims.data(), dims.size());
                memcpy(inputTensor.GetTensorMutableData<float>(), buf.data(), buf.size() * sizeof(float));

                inputTensors.push_back(std::move(inputTensor));
                activeInputNames.push_back(state->inputNamesChar[i]);
            }
        }

        if (inputTensors.empty()) return;

        auto outputTensors = state->session->Run(
            Ort::RunOptions{nullptr},
            activeInputNames.data(),
            inputTensors.data(),
            inputTensors.size(),
            state->outputNamesChar.data(),
            state->outputNamesChar.size()
        );

        for (size_t i = 0; i < outputTensors.size(); i++) {
            std::string outName = state->outputNames[i];
            float* floatData = outputTensors[i].GetTensorMutableData<float>();
            size_t count = outputTensors[i].GetTensorTypeAndShapeInfo().GetElementCount();
            state->outputs[outName] = std::vector<float>(floatData, floatData + count);
        }
    } catch (const std::exception& e) {
        printf("[onnx-wrapper] Error during inference: %s\n", e.what());
    } catch (...) {
        printf("[onnx-wrapper] Unknown error during inference\n");
    }
}

EXPORT int32_t onnx_get_output_len(void* state_ptr, const char* name) {
    if (!state_ptr) return 0;
    auto state = static_cast<SessionState*>(state_ptr);
    if (state->outputs.count(name)) {
        return static_cast<int32_t>(state->outputs[name].size());
    }
    return 0;
}

EXPORT void onnx_get_output_data(void* state_ptr, const char* name, float* out_data) {
    if (!state_ptr) return;
    auto state = static_cast<SessionState*>(state_ptr);
    if (state->outputs.count(name)) {
        auto& data = state->outputs[name];
        memcpy(out_data, data.data(), data.size() * sizeof(float));
    }
}

EXPORT void onnx_free_session(void* state_ptr) {
    if (!state_ptr) return;
    auto state = static_cast<SessionState*>(state_ptr);
    delete state;
}

}
