/**
 * Horizon.System.Async module definition
 *
 * Provides async utilities: delay, scheduling, etc.
 * Short alias: Async
 */

export const AsyncModule = {
    name: 'Horizon.System.Async',

    aliases: ['Async'],

    cppRoot: 'Horizon::System::Async',

    cppNamespaces: [
        'Horizon::System::Async',
    ],

    namespacePrefixes: [
        'Async',
        'Horizon.System.Async',
    ],

    symbols: {
        'delay': { kind: 'function', signature: '(seconds: float32) -> void' },
    },
};
