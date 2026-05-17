/**
 * Horizon.System.Time module definition
 *
 * Provides time utilities: GetTimestamp.
 * Short alias: Time
 */

export const TimeModule = {
    name: 'Horizon.System.Time',

    aliases: ['Time'],

    cppRoot: 'Horizon::System::Time',

    cppNamespaces: [
        'Horizon::System::Time',
    ],

    namespacePrefixes: [
        'Time',
        'Horizon.System.Time',
    ],

    symbols: {
        'GetTimestamp': { kind: 'function', signature: '() -> uint64' },
    },
};
