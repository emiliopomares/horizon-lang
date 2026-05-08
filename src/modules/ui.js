export const UIModule = {
    name: 'Horizon.UI',
    aliases: ['UI'],
    cppRoot: 'Horizon::UI',
    cppNamespaces: [
        'Horizon::UI',
    ],
    namespacePrefixes: [
        'UI',
        'Horizon.UI',
    ],
    symbols: {
        'Window': { type: 'Unit', cppName: 'AppWindow' },
    },
};
