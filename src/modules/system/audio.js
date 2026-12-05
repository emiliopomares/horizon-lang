export const AudioOutModule = {
    name: 'Horizon.Sound.AudioOut',
    aliases: [],
    cppRoot: 'Horizon::Sound',
    cppNamespace: 'Horizon::Sound',
    cppHeader: 'src/runtime/cpp/horizon_audio.hpp',
    cppNamespaces: [
        'Horizon::Sound',
    ],
    namespacePrefixes: [
        'Horizon.Sound.AudioOut',
    ],
    symbols: {
        AudioOut: {
            type: 'Unit',
            cppName: 'AudioOut',
            constructorParams: [
                { name: 'sampleRate', type: 'int32', defaultValue: { type: 'IntegerLiteral', value: 44100 } },
                { name: 'channels', type: 'int32', defaultValue: { type: 'IntegerLiteral', value: 1 } },
                { name: 'bufferFrames', type: 'int32', defaultValue: { type: 'IntegerLiteral', value: 512 } },
            ],
            inlets: {
                input: { type: '[float32]' },
            },
            methods: {
                write: { kind: 'method', signature: '(samples: [float32]) -> bool', returnType: 'bool' },
                isOpen: { kind: 'method', signature: '() -> bool', returnType: 'bool' },
                getSampleRate: { kind: 'method', signature: '() -> int32', returnType: 'int32' },
                getChannels: { kind: 'method', signature: '() -> int32', returnType: 'int32' },
                close: { kind: 'method', signature: '() -> void', returnType: 'void' },
                kill: { kind: 'method', signature: '() -> void', returnType: 'void' },
            },
        },
        VirtualAudioOut: {
            type: 'Unit',
            cppName: 'VirtualAudioOut',
            outlets: {
                output: { type: '[float32]' },
            },
            methods: {
                kill: { kind: 'method', signature: '() -> void', returnType: 'void' },
            },
        },
    },
};
