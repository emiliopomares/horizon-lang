export const UIModule = {
    name: 'Horizon.System.UI',
    aliases: ['UI'],
    cppRoot: 'Horizon::System::UI',
    cppNamespaces: [
        'Horizon::System::UI',
    ],
    namespacePrefixes: [
        'UI',
        'Horizon.System.UI',
    ],
    symbols: {
        'Window': { type: 'Unit', cppName: 'AppWindow' },
    },
};
