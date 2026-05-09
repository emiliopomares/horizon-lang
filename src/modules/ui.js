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
        'StackLayout': { type: 'Unit', cppName: 'StackLayout' },
        'Video': { type: 'Unit', cppName: 'Video' },
        'Text': { type: 'Unit', cppName: 'Text' },
        'BoundingBox': { type: 'Unit', cppName: 'BoundingBox' },
        'FillLayout': { type: 'Unit', cppName: 'FillLayout' },
    },
};
