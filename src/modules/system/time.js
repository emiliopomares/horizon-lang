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
        'GetTimestamp': { kind: 'function', cppName: 'GetTimestamp', signature: '() -> uint64' },
        'getTimestamp': { kind: 'function', cppName: 'GetTimestamp', signature: '() -> uint64' },
    },
};
