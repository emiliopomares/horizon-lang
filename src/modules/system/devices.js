export const DevicesModule = {
    name: 'Horizon.System.Devices',
    aliases: ['Devices'],
    cppRoot: 'Horizon::System::Devices',
    cppNamespaces: [
        'Horizon::System::Devices',
    ],
    namespacePrefixes: [
        'Devices',
        'Horizon.System.Devices',
    ],
    symbols: {
        'FindDevices': { type: 'function', cppName: 'FindDevices' },
        'GetCamera': { type: 'function', cppName: 'GetCamera' },
        'Camera': { type: 'Unit', cppName: 'Camera' },
    },
};
