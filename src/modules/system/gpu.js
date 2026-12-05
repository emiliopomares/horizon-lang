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
        attachWindow: { kind: 'function', cppName: 'GPU::attachWindow', signature: '(win: Window, w: int32, h: int32) -> bool', returnType: 'bool' },
        bindDisplayBuffer: { kind: 'function', cppName: 'GPU::bindDisplayBuffer', signature: '(buf: [uint32]) -> void', returnType: 'void' },
        isZeroCopyActive: { kind: 'function', cppName: 'GPU::isZeroCopyActive', signature: '() -> bool', returnType: 'bool' },
        setZeroCopyEnabled: { kind: 'function', cppName: 'GPU::setZeroCopyEnabled', signature: '(enabled: bool) -> void', returnType: 'void' },
        present: { kind: 'function', cppName: 'GPU::present', signature: '() -> void', returnType: 'void' },
        GPU: {
            type: 'Namespace',
            cppName: 'GPU',
            methods: {
                backend: { kind: 'function', cppName: 'backend', signature: '() -> string', returnType: 'string' },
                deviceName: { kind: 'function', cppName: 'deviceName', signature: '() -> string', returnType: 'string' },
                isAvailable: { kind: 'function', cppName: 'isAvailable', signature: '() -> bool', returnType: 'bool' },
                attachWindow: { kind: 'function', cppName: 'attachWindow', signature: '(win: Window, w: int32, h: int32) -> bool', returnType: 'bool' },
                bindDisplayBuffer: { kind: 'function', cppName: 'bindDisplayBuffer', signature: '(buf: [uint32]) -> void', returnType: 'void' },
                isZeroCopyActive: { kind: 'function', cppName: 'isZeroCopyActive', signature: '() -> bool', returnType: 'bool' },
                setZeroCopyEnabled: { kind: 'function', cppName: 'setZeroCopyEnabled', signature: '(enabled: bool) -> void', returnType: 'void' },
                present: { kind: 'function', cppName: 'present', signature: '() -> void', returnType: 'void' },
            },
        },
    },
};
