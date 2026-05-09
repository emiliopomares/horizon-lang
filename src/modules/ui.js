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
        'Marker': { 
            type: 'Unit', 
            cppName: 'Marker',
            methods: {
                'update': { kind: 'method', signature: '(x: float, y: float) -> void' },
                'set_color': { kind: 'method', signature: '(color: int) -> void' },
                'set_label': { kind: 'method', signature: '(label: string) -> void' }
            }
        },
    },
};
