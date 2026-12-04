export const RandomModule = {
    name: 'Horizon.System.Random',
    aliases: ['Random'],
    cppRoot: 'Horizon::System::Random',
    cppNamespaces: [
        'Horizon::System::Random',
    ],
    namespacePrefixes: [
        'Random',
        'Horizon.System.Random',
    ],
    symbols: {
        'Uniform': {
            kind: 'function',
            cppName: 'Uniform',
            signature: '(from: float32, to: float32) -> float32',
            overloads: [
                '(from: int32, to: int32) -> int32',
                '(from: float32, to: float32) -> float32',
            ]
        },
        'uniform': {
            kind: 'function',
            cppName: 'Uniform',
            signature: '(from: float32, to: float32) -> float32',
            overloads: [
                '(from: int32, to: int32) -> int32',
                '(from: float32, to: float32) -> float32',
            ]
        },
        'uniformInt': {
            kind: 'function',
            cppName: 'UniformInt',
            signature: '(from: int32, to: int32) -> int32',
        },
    },
};
