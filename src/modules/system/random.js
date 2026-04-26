/**
 * Horizon.System.Random module definition
 *
 * Provides random number generation utilities.
 * Short alias: Random
 */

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
        'Uniform': { kind: 'function', signature: '(from: int32, to: int32) -> int32', overloads: [
            '(from: float32, to: float32) -> float32',
        ]},
    },
};
