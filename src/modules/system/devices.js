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
        'FindDevices': { type: 'function', cppName: 'FindDevices', returnType: '[string]' },
        'GetCamera': { type: 'function', cppName: 'GetCamera', returnType: 'Camera' },
        'Camera': {
            type: 'Unit',
            cppName: 'Camera',
            outlets: {
                'stream': { type: 'Image' }
            }
        },
    },
};
