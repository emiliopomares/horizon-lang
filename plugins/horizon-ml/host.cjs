const koffi = require('koffi');
const fs = require('fs');
const path = require('path');

module.exports = function(plugin) {
    if (!plugin.libraryPath) {
        throw new Error("Library path not defined or not found in plugin.");
    }

    const projectRoot = path.resolve(path.dirname(plugin.libraryPath), '..', '..');
    let onnxLibPath = path.join(projectRoot, 'third_party', 'onnxruntime', 'lib', 'libonnxruntime.so');
    if (process.platform === 'darwin') {
        onnxLibPath = path.join(projectRoot, 'third_party', 'onnxruntime', 'lib', 'libonnxruntime.dylib');
    }
    if (fs.existsSync(onnxLibPath)) {
        try {
            koffi.load(onnxLibPath);
        } catch (err) {
            console.warn(`[horizon-ml-host] Warning loading libonnxruntime dependency directly: ${err.message}`);
        }
    }

    const lib = koffi.load(plugin.libraryPath);

    const onnx_create_session = lib.func('onnx_create_session', 'void *', ['string']);
    const onnx_set_input = lib.func('onnx_set_input', 'void', ['void *', 'string', 'float *', 'int']);
    const onnx_run = lib.func('onnx_run', 'void', ['void *']);
    const onnx_get_output_len = lib.func('onnx_get_output_len', 'int', ['void *', 'string']);
    const onnx_get_output_data = lib.func('onnx_get_output_data', 'void', ['void *', 'string', 'float *']);
    const onnx_free_session = lib.func('onnx_free_session', 'void', ['void *']);

    const sessions = new Map();
    let nextModelId = 1;

    function readString(buffer, ptr, len) {
        if (len !== undefined) {
            const bytes = new Uint8Array(buffer, ptr, len);
            return new TextDecoder().decode(bytes);
        }
        const bytes = new Uint8Array(buffer);
        let end = ptr;
        while (bytes[end] !== 0) {
            end++;
        }
        return new TextDecoder().decode(bytes.subarray(ptr, end));
    }

    const impl = {
        model_create: function(pathPtr) {
            const modelPath = readString(this.memory.buffer, pathPtr);
            const id = nextModelId++;

            let scale = -1.0;
            let offset = 0.0;
            const hashPos = modelPath.indexOf('#');
            if (hashPos !== -1) {
                const query = modelPath.substring(hashPos + 1);
                const scaleMatch = query.match(/scale=([0-9.-]+)/);
                if (scaleMatch) scale = parseFloat(scaleMatch[1]);
                const offsetMatch = query.match(/offset=([0-9.-]+)/);
                if (offsetMatch) offset = parseFloat(offsetMatch[1]);
            }

            if (scale < 0) {
                if (modelPath.includes('yolo') || modelPath.includes('yolov2')) {
                    scale = 1.0;
                } else {
                    scale = 1.0 / 255.0;
                }
            }

            const sessionPtr = onnx_create_session(modelPath);
            if (!sessionPtr) {
                console.error(`[horizon-ml-host] Failed to load session for ${modelPath}`);
                return 0;
            }

            sessions.set(id, {
                ptr: sessionPtr,
                modelPath,
                scale,
                offset,
                inputs: new Map(),
                outputs: new Map(),
            });

            console.log(`[horizon-ml-host] Loaded Model ID ${id} -> ${modelPath} (scale=${scale}, offset=${offset})`);
            return id;
        },

        model_map_input: function(modelId, namePtr, nameLen, outletUnitPtr, outletOffset) {
            const name = readString(this.memory.buffer, namePtr, nameLen);
            const session = sessions.get(modelId);
            if (!session) return;

            session.inputs.set(name, { outletUnitPtr, outletOffset });

            this.registerOutletListener(outletUnitPtr, outletOffset, (val) => {
                const view = new DataView(this.memory.buffer);
                const sessionObj = sessions.get(modelId);
                if (!sessionObj) return;

                if (this.collections.has(val)) {
                    const list = this.collections.get(val);
                    if (list && list.type === 'list') {
                        const floatArray = new Float32Array(list.data);
                        onnx_set_input(sessionObj.ptr, name, floatArray, floatArray.length);
                    }
                } else {
                    const width = view.getInt32(val + 0, true);
                    const height = view.getInt32(val + 4, true);
                    const dataPtr = view.getInt32(val + 8, true);

                    if (width > 0 && height > 0 && dataPtr !== 0) {
                        const pixels = new Uint8Array(this.memory.buffer, dataPtr, width * height * 3);
                        const tensor = new Float32Array(3 * width * height);
                        const scale = sessionObj.scale;
                        const offset = sessionObj.offset;

                        for (let i = 0; i < width * height; i++) {
                            for (let c = 0; c < 3; c++) {
                                const srcIdx = i * 3 + c;
                                tensor[c * width * height + i] = pixels[srcIdx] * scale + offset;
                            }
                        }

                        onnx_set_input(sessionObj.ptr, name, tensor, tensor.length);
                    }
                }

                impl.model_run_inference.call(this, modelId);
            });
        },

        model_map_output: function(modelId, namePtr, nameLen, inletUnitPtr, inletOffset) {
            const name = readString(this.memory.buffer, namePtr, nameLen);
            const session = sessions.get(modelId);
            if (!session) return;

            session.outputs.set(name, { inletUnitPtr, inletOffset });
        },

        model_run_inference: function(modelId) {
            const session = sessions.get(modelId);
            if (!session) return;

            onnx_run(session.ptr);

            for (const [outName, mapping] of session.outputs.entries()) {
                const len = onnx_get_output_len(session.ptr, outName);
                if (len > 0) {
                    const outputArray = new Float32Array(len);
                    onnx_get_output_data(session.ptr, outName, outputArray);

                    const listId = this.nextCollectionId++;
                    this.collections.set(listId, {
                        type: 'list',
                        data: Array.from(outputArray)
                    });

                    this.setInletValue(mapping.inletUnitPtr, mapping.inletOffset, listId);
                }
            }
        },

        model_free: function(modelId) {
            const session = sessions.get(modelId);
            if (session) {
                onnx_free_session(session.ptr);
                sessions.delete(modelId);
            }
        }
    };

    return impl;
};
