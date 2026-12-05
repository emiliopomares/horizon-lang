export const ExternalModuleDef = {
    name: 'Horizon.System.External',
    aliases: ['External'],
    cppRoot: 'Horizon::System',
    cppNamespace: 'Horizon::System',
    cppHeader: 'src/runtime/cpp/horizon_external.hpp',
    cppNamespaces: [
        'Horizon::System',
        'Horizon::System::External',
    ],
    namespacePrefixes: [
        'External',
        'Horizon.System.External',
    ],
    symbols: {
        ExternalUnit: {
            type: 'Unit',
            cppName: 'ExternalUnit',
            methods: {
                kill: { signature: '() -> void', returnType: 'void' },
                isAlive: { signature: '() -> bool', returnType: 'bool' },
                getType: { signature: '() -> string', returnType: 'string' },
            },
        },
        ExternalModule: {
            type: 'Unit',
            cppName: 'ExternalModule',
            methods: {
                spawn: { signature: '(unitName: string, canvas: FrameBufferCanvas) -> ExternalUnit', returnType: 'ExternalUnit' },
                unmount: { signature: '() -> void', returnType: 'void' },
                getName: { signature: '() -> string', returnType: 'string' },
                getMountPoint: { signature: '() -> string', returnType: 'string' },
                isLoaded: { signature: '() -> bool', returnType: 'bool' },
                resourceCount: { signature: '() -> int32', returnType: 'int32' },
                kill: { signature: '() -> void', returnType: 'void' },
            },
        },
        External: {
            type: 'Namespace',
            cppName: 'External',
            methods: {
                mount: { signature: '(path: string) -> ExternalModule', returnType: 'ExternalModule' },
            },
        },
        mount: {
            kind: 'function',
            cppName: 'External::mount',
            signature: '(path: string) -> ExternalModule',
            returnType: 'ExternalModule',
        },
    },
};
