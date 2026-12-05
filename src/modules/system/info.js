export const InfoModule = {
    name: 'Horizon.System.Info',
    aliases: ['Info'],
    cppRoot: 'Horizon::System::Info',
    cppHeader: 'src/runtime/cpp/horizon_sysinfo.hpp',
    cppNamespaces: [
        'Horizon::System::Info',
    ],
    namespacePrefixes: [
        'Info',
        'Horizon.System.Info',
    ],
    symbols: {
        cpuCores:             { kind: 'function', type: 'function', signature: '() -> int32',  cppName: 'cpuCores' },
        cpuThreads:           { kind: 'function', type: 'function', signature: '() -> int32',  cppName: 'cpuThreads' },
        parallelWorkers:      { kind: 'function', type: 'function', signature: '() -> int32',  cppName: 'parallelWorkers' },
        totalMemoryBytes:     { kind: 'function', type: 'function', signature: '() -> uint64', cppName: 'totalMemoryBytes' },
        availableMemoryBytes: { kind: 'function', type: 'function', signature: '() -> uint64', cppName: 'availableMemoryBytes' },
        totalMemoryMB:        { kind: 'function', type: 'function', signature: '() -> uint64', cppName: 'totalMemoryMB' },
        availableMemoryMB:    { kind: 'function', type: 'function', signature: '() -> uint64', cppName: 'availableMemoryMB' },
        osName:               { kind: 'function', type: 'function', signature: '() -> string', cppName: 'osName' },
        arch:                 { kind: 'function', type: 'function', signature: '() -> string', cppName: 'arch' },
        hostname:             { kind: 'function', type: 'function', signature: '() -> string', cppName: 'hostname' },
        summary:              { kind: 'function', type: 'function', signature: '() -> string', cppName: 'summary' },
        liveObjects:          { kind: 'function', type: 'function', signature: '() -> int64',  returnType: 'int64', cppName: 'liveObjects' },
    },
};
