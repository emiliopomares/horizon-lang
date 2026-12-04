#pragma once

#include "horizon_runtime.hpp"
#ifdef Status
#undef Status
#endif
#include <onnxruntime_cxx_api.h>
#include <vector>
#include <string>
#include <map>
#include <mutex>
#include <memory>
#include <algorithm>
#include <functional>
#include <cstring>
#include <cstdio>

namespace Horizon {
    namespace System {
        namespace ML {

            class ITensorBridge {
            public:
                virtual ~ITensorBridge() = default;
                virtual std::vector<float> pack() = 0;
                virtual void unpack(const std::vector<float>& data) = 0;
            };

            class ImageTensorBridge : public ITensorBridge {
            private:
                Image::Image lastImage;
                std::function<void(const Image::Image&)> onUpdate;
                bool rgb = false; float scale = 1.0f; float offset = 0.0f;
            public:
                Dataflow::Inlet<Image::Image> input;
                Dataflow::Outlet<Image::Image> output;

                ImageTensorBridge(bool rgbOrder = true, float s = 1.0f, float o = 0.0f) 
                    : rgb(rgbOrder), scale(s), offset(o) {
                    input.onUpdate([this](const Image::Image& img) {
                        lastImage = img;
                        if (onUpdate) onUpdate(img);
                    });
                }
                
                void setNormalization(float s, float o) { scale = s; offset = o; }

                void setOnUpdate(std::function<void(const Image::Image&)> cb) { onUpdate = cb; }

                std::vector<float> pack() override {
                    if (!lastImage.data) return {};
                    int h = lastImage.height, w = lastImage.width;
                    std::vector<float> tensor(3 * h * w);
                    for (int i = 0; i < h * w; ++i) {
                        for (int c = 0; c < 3; ++c) {
                            int srcIdx = i * 3 + (rgb ? c : (2 - c));
                            tensor[c * h * w + i] = (float)lastImage.data[srcIdx] * scale + offset;
                        }
                    }
                    return tensor;
                }

                void unpack(const std::vector<float>& data) override {
                    if (lastImage.width > 0 && lastImage.height > 0) {
                        Image::Image dst;
                        dst.width = lastImage.width; dst.height = lastImage.height;
                        auto buf = std::shared_ptr<uint8_t[]>(new uint8_t[dst.width * dst.height * 3]);
                        dst.data = buf.get();
                        dst._owner = buf;
                        int h = dst.height, w = dst.width;
                        for (int i = 0; i < h * w; ++i) {
                            for (int c = 0; c < 3; ++c) {
                                int dstIdx = i * 3 + (rgb ? c : (2 - c));
                                float val = (data[c * h * w + i] - offset) * scale;
                                dst.data[dstIdx] = (uint8_t)std::clamp((float)val, 0.0f, 255.0f);
                            }
                        }
                        output = dst;
                    }
                }
            };

            struct VisionDetection {
                std::string label; float confidence; float x, y, width, height;
                HorizonList<float> landmarks;
                VisionDetection() {}
                VisionDetection(std::string l, float c, float _x, float _y, float _w, float _h)
                    : label(l), confidence(c), x(_x), y(_y), width(_w), height(_h) {}
            };

            class GenericTensorBridge : public ITensorBridge {
            private:
                HorizonList<float> lastList;
                std::function<void()> onUpdate;
            public:
                Dataflow::Inlet<HorizonList<float>> input;
                Dataflow::Outlet<HorizonList<float>> output;

                GenericTensorBridge() {
                    input.onUpdate([this](const HorizonList<float>& list) {
                        lastList = list;
                        if (onUpdate) onUpdate();
                    });
                }

                void setOnUpdate(std::function<void()> cb) { onUpdate = cb; }

                std::vector<float> pack() override {
                    return std::vector<float>(lastList.begin(), lastList.end());
                }

                void unpack(const std::vector<float>& data) override {
                    HorizonList<float> hl;
                    hl.assign(data.begin(), data.end());
                    output = hl;
                }
            };

            class FAISS : public Distributed::BaseUnit {
            public:
                FAISS() : BaseUnit("FAISS") {}
                
                void search(HorizonList<float> vector, std::function<void(std::string)> callback) {
                    std::thread([=]() {
                        std::string json = "{\"vector\": [";
                        for (size_t i = 0; i < vector.size(); ++i) {
                            json += std::to_string(vector[i]) + (i == vector.size() - 1 ? "" : ",");
                        }
                        json += "], \"k\": 1}";
                        
                        std::string cmd = "curl -s -X POST http://localhost:5005/search -H \"Content-Type: application/json\" -d '" + json + "'";
                        FILE* pipe = popen(cmd.c_str(), "r");
                        if (!pipe) return;
                        char buffer[128];
                        std::string result = "";
                        while (!feof(pipe)) {
                            if (fgets(buffer, 128, pipe) != NULL) result += buffer;
                        }
                        pclose(pipe);
                        if (callback) callback(result);
                    }).detach();
                }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };

            class Model : public Distributed::BaseUnit {
            private:
                std::string modelPath;
                std::unique_ptr<Ort::Session> session;
                Ort::Env env;
                std::vector<std::string> _inputNameStrings;
                std::vector<std::string> _outputNameStrings;
                std::vector<const char*> inputNames;
                std::vector<const char*> outputNames;
                
                float forcedScale = 1.0f;
                float forcedOffset = 0.0f;
                bool hasForcedNorm = false;
                
                std::map<std::string, std::shared_ptr<ITensorBridge>> inputBridges;
                std::map<std::string, std::shared_ptr<ITensorBridge>> outputBridges;
                std::vector<std::shared_ptr<void>> _mapped_resources;
                
                std::vector<const char*> stableInputNames;
                std::vector<const char*> stableOutputNames;
                std::mutex modelMtx;

            public:
                Model(std::string path = "") : BaseUnit("Model"), env(ORT_LOGGING_LEVEL_WARNING, "HorizonVision"), modelPath(path) {
                    if (!path.empty()) {
                        try {
                            std::string actualPath = path;
                            float customScale = -1.0f;
                            float customOffset = 0.0f;
                            
                            size_t hashPos = path.find('#');
                            if (hashPos != std::string::npos) {
                                actualPath = path.substr(0, hashPos);
                                std::string query = path.substr(hashPos + 1);
                                size_t scalePos = query.find("scale=");
                                if (scalePos != std::string::npos) {
                                    customScale = std::stof(query.substr(scalePos + 6));
                                }
                                size_t offsetPos = query.find("offset=");
                                if (offsetPos != std::string::npos) {
                                    customOffset = std::stof(query.substr(offsetPos + 7));
                                }
                            }
                            
                            Ort::SessionOptions sessionOptions;
                            sessionOptions.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
                            session = std::make_unique<Ort::Session>(env, actualPath.c_str(), sessionOptions);
                            
                            printf("ONNX Model Loaded: %s\n", actualPath.c_str());
                            if (customScale >= 0.0f) {
                                printf("  Custom Normalization: scale=%f, offset=%f\n", customScale, customOffset);
                                this->forcedScale = customScale;
                                this->forcedOffset = customOffset;
                                this->hasForcedNorm = true;
                            }
                            Ort::AllocatorWithDefaultOptions allocator;
                            printf("  Total Inputs: %zu\n", session->GetInputCount());
                            for (size_t i = 0; i < session->GetInputCount(); i++) {
                                auto name = session->GetInputNameAllocated(i, allocator);
                                auto typeInfo = session->GetInputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                printf("  Input [%zu]: %s, type=%d, shape=[", i, name.get(), (int)tensorInfo.GetElementType());
                                for (auto s : shape) printf("%ld,", (long)s);
                                printf("]\n");
                                inputNames.push_back(strdup(name.get()));
                            }
                            
                            for (size_t i = 0; i < session->GetOutputCount(); i++) {
                                auto name = session->GetOutputNameAllocated(i, allocator);
                                auto typeInfo = session->GetOutputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                printf("  Output [%zu]: %s, shape=[", i, name.get());
                                for (auto s : shape) printf("%ld,", (long)s);
                                printf("]\n");
                                outputNames.push_back(strdup(name.get()));
                            }
                            auto metadata = session->GetModelMetadata();
                            auto producer = metadata.GetProducerNameAllocated(allocator);
                            if (producer) printf("  Producer: %s\n", producer.get());
                        } catch (const std::exception& e) {
                            printf("Error loading ONNX model: %s\n", e.what());
                        }
                    }
                }

                void mapInput(std::string name, Dataflow::Outlet<Horizon::Image::Image>& outlet) {
                    float defaultScale = 1.0f / 255.0f;
                    float defaultOffset = 0.0f;
                    
                    if (hasForcedNorm) {
                        defaultScale = forcedScale;
                        defaultOffset = forcedOffset;
                    } else if (modelPath == "./onnx/yolo.onnx" || modelPath == "onnx/yolo.onnx" || modelPath.find("yolov2") != std::string::npos) {
                        defaultScale = 1.0f;
                    }
                    
                    auto bridge = std::make_shared<ImageTensorBridge>(true, defaultScale, defaultOffset); // RGB
                    bridge->setOnUpdate([this](const Horizon::Image::Image& img) { this->runInference(); });
                    outlet.connect(bridge->input);
                    inputBridges[name] = bridge;
                }

                void mapInput(std::string name, Dataflow::Outlet<HorizonList<float>>& outlet) {
                    auto bridge = std::make_shared<GenericTensorBridge>();
                    bridge->setOnUpdate([this]() { this->runInference(); });
                    outlet.connect(bridge->input);
                    inputBridges[name] = bridge;
                }

                void mapOutput(std::string name, Dataflow::Inlet<HorizonList<float>>& inlet) {
                    auto bridge = std::make_shared<GenericTensorBridge>();
                    bridge->output.connect(inlet);
                    outputBridges[name] = bridge;
                }

                void setNormalization(std::string name, float scale, float offset) {
                    if (inputBridges.count(name)) {
                        auto imgBridge = std::dynamic_pointer_cast<ImageTensorBridge>(inputBridges[name]);
                        if (imgBridge) imgBridge->setNormalization(scale, offset);
                    }
                }

                void runInference() {
                    std::lock_guard<std::mutex> lock(modelMtx);
                    if (!session || inputBridges.empty()) return;
                    
                    if (stableInputNames.empty()) {
                        for (auto n : inputNames) stableInputNames.push_back(n);
                        for (auto n : outputNames) stableOutputNames.push_back(n);
                    }
                    try {
                        std::vector<Ort::Value> inputTensors;
                        std::vector<const char*> activeInputNames;
                        
                        for (size_t i = 0; i < stableInputNames.size(); i++) {
                            std::string name = stableInputNames[i];
                            if (inputBridges.count(name)) {
                                auto buf = inputBridges[name]->pack();
                                if (buf.empty()) return;
                                
                                auto typeInfo = session->GetInputTypeInfo(i);
                                auto tensorInfo = typeInfo.GetTensorTypeAndShapeInfo();
                                auto shape = tensorInfo.GetShape();
                                std::vector<int64_t> dims;
                                for (auto s : shape) dims.push_back(s < 0 ? 1 : s);
                                if (dims.size() >= 4 && dims[2] == 0) { dims[2] = 416; dims[3] = 416; }
                                
                                Ort::AllocatorWithDefaultOptions allocator;
                                auto inputTensor = Ort::Value::CreateTensor<float>(allocator, dims.data(), dims.size());
                                memcpy(inputTensor.GetTensorMutableData<float>(), buf.data(), buf.size() * sizeof(float));
                                
                                inputTensors.push_back(std::move(inputTensor));
                                activeInputNames.push_back(stableInputNames[i]);
                            }
                        }

                        if (inputTensors.empty()) return;

                        auto outputTensors = session->Run(Ort::RunOptions{nullptr}, activeInputNames.data(), inputTensors.data(), inputTensors.size(), stableOutputNames.data(), stableOutputNames.size());
                        
                        for (size_t i = 0; i < outputTensors.size(); i++) {
                            std::string outName = outputNames[i];
                            float* floatData = outputTensors[i].GetTensorMutableData<float>();
                            size_t count = outputTensors[i].GetTensorTypeAndShapeInfo().GetElementCount();
                            
                            std::vector<float> data(floatData, floatData + count);
                            if (outputBridges.count(outName)) {
                                outputBridges[outName]->unpack(data);
                            }
                        }
                    } catch (...) {}
                }

                ~Model() { for (auto n : inputNames) free((void*)n); for (auto n : outputNames) free((void*)n); }
                void wait() {} void kill() {} void dispatchNotify(const std::string&, const std::string&) override {}
            };

        }
    }
}
