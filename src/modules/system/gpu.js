export const GPUModule = {
    name: 'Horizon.System.GPU',
    aliases: ['GPU'],
    cppRoot: 'Horizon',
    cppNamespace: 'Horizon::GPU',
    cppHeader: 'src/runtime/cpp/horizon_gpu.hpp',
    cppNamespaces: [
        'Horizon::GPU',
    ],
    namespacePrefixes: [
        'GPU',
        'Horizon.System.GPU',
    ],
    symbols: {
        backend: { kind: 'function', cppName: 'GPU::backend', signature: '() -> string', returnType: 'string' },
        deviceName: { kind: 'function', cppName: 'GPU::deviceName', signature: '() -> string', returnType: 'string' },
        isAvailable: { kind: 'function', cppName: 'GPU::isAvailable', signature: '() -> bool', returnType: 'bool' },
        GPU: {
            type: 'Namespace',
            cppName: 'GPU',
            methods: {
                backend: { kind: 'function', cppName: 'backend', signature: '() -> string', returnType: 'string' },
                deviceName: { kind: 'function', cppName: 'deviceName', signature: '() -> string', returnType: 'string' },
                isAvailable: { kind: 'function', cppName: 'isAvailable', signature: '() -> bool', returnType: 'bool' },
            },
        },
    },
};
