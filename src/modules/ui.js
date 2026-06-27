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
        'Window': {
            type: 'Unit',
            cppName: 'AppWindow',
            properties: {
                'root': { type: 'Unit' }
            }
        },
        'StackLayout': {
            type: 'Unit',
            cppName: 'StackLayout',
            methods: {
                'add': { kind: 'method', signature: '(child: Unit) -> void' }
            }
        },
        'Video': {
            type: 'Unit',
            cppName: 'Video',
            inlets: {
                'input': { type: 'Image' }
            }
        },
        'Text': {
            type: 'Unit',
            cppName: 'Text',
            methods: {
                'setContent': { kind: 'method', signature: '(content: string) -> void' },
                'setValue': { kind: 'method', signature: '(val: float) -> void' },
                'update': { kind: 'method', signature: '(content: string) -> void' }
            }
        },
        'BoundingBox': {
            type: 'Unit',
            cppName: 'BoundingBox',
            methods: {
                'update': { kind: 'method', signature: '(x: float, y: float, w: float, h: float) -> void' },
                'set_label': { kind: 'method', signature: '(label: string) -> void' },
                'setLabel': { kind: 'method', signature: '(label: string) -> void' },
                'show': { kind: 'method', signature: '() -> void' },
                'hide': { kind: 'method', signature: '() -> void' }
            }
        },
        'FillLayout': {
            type: 'Unit',
            cppName: 'FillLayout',
            methods: {
                'add': { kind: 'method', signature: '(child: Unit) -> void' },
                'set_child': { kind: 'method', signature: '(child: Unit) -> void' },
                'setChild': { kind: 'method', signature: '(child: Unit) -> void' }
            }
        },
        'VerticalLayout': {
            type: 'Unit',
            cppName: 'VerticalLayout',
            methods: {
                'add': { kind: 'method', signature: '(child: Unit) -> void' }
            }
        },
        'HorizontalLayout': {
            type: 'Unit',
            cppName: 'HorizontalLayout',
            methods: {
                'add': { kind: 'method', signature: '(child: Unit) -> void' }
            }
        },
        'Slider': {
            type: 'Unit',
            cppName: 'Slider',
            methods: {
                'setRange': { kind: 'method', signature: '(min: float, max: float) -> void' },
                'setValue': { kind: 'method', signature: '(val: float) -> void' },
                'getValue': { kind: 'method', signature: '() -> float' }
            },
            outlets: {
                'output': { type: 'float' }
            }
        },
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
