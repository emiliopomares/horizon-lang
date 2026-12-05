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
        'KeyEvent': {
            type: 'Struct',
            cppName: 'KeyEvent',
            properties: {
                'key': { type: 'string' },
                'pressed': { type: 'bool' }
            },
            methods: {
                'toString': { kind: 'method', signature: '() -> string', returnType: 'string' }
            }
        },
        'Window': {
            type: 'Unit',
            cppName: 'AppWindow',
            properties: {
                'root': { type: 'Unit' },
                'frameManager': { type: 'FrameManager' }
            },
            inlets: {
                'input': { type: 'Image' }
            },
            outlets: {
                'onKey': { type: 'KeyEvent' }
            },
            methods: {
                'isKeyDown': { kind: 'method', signature: '(key: string) -> bool' },
                'setBackground': { kind: 'method', signature: '(r: int32, g: int32, b: int32) -> void' },
                'setTitle': { kind: 'method', signature: '(title: string) -> void', returnType: 'void' },
                'mouseX': { kind: 'method', signature: '() -> int32', returnType: 'int32' },
                'mouseY': { kind: 'method', signature: '() -> int32', returnType: 'int32' },
                'isMouseDown': { kind: 'method', signature: '() -> bool', returnType: 'bool' },
                'consumeWheelDelta': { kind: 'method', signature: '() -> int32', returnType: 'int32' }
            }
        },
        'VirtualWindow': {
            type: 'Unit',
            cppName: 'VirtualWindow',
            constructorParams: [
                { name: 'w', type: 'int32', defaultValue: { type: 'IntegerLiteral', value: 800 } },
                { name: 'h', type: 'int32', defaultValue: { type: 'IntegerLiteral', value: 600 } }
            ],
            inlets: {
                'inKey': { type: 'KeyEvent' }
            },
            methods: {
                'setViewport': { kind: 'method', signature: '(x: int32, y: int32, w: int32, h: int32) -> VirtualWindow', returnType: 'VirtualWindow' },
                'setBorder': { kind: 'method', signature: '(r: int32, g: int32, b: int32, width: int32 = 2) -> VirtualWindow', returnType: 'VirtualWindow' },
                'setKey': { kind: 'method', signature: '(key: string, down: bool) -> void', returnType: 'void' },
                'resetKeys': { kind: 'method', signature: '() -> void', returnType: 'void' },
                'kill': { kind: 'method', signature: '() -> void', returnType: 'void' }
            }
        },
        'FrameManager': {
            type: 'Unit',
            cppName: 'FrameManager',
            methods: {
                'waitNextFrame': { kind: 'method', signature: '() -> Future<float32>', returnType: 'Future<float32>' },
                'getFrameCount': { kind: 'method', signature: '() -> int64', returnType: 'int64' },
                'getDeltaTime': { kind: 'method', signature: '() -> float32', returnType: 'float32' }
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
                'setText': { kind: 'method', signature: '(content: string) -> void' },
                'set_text': { kind: 'method', signature: '(content: string) -> void' },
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
        'Label': {
            type: 'Unit',
            cppName: 'Label',
            constructorParams: [
                { name: 'text', type: 'string', defaultValue: { type: 'StringLiteral', value: '' } }
            ],
            methods: {
                'setText': { kind: 'method', signature: '(text: string) -> Label', returnType: 'Label' },
                'setPosition': { kind: 'method', signature: '(x: int32, y: int32) -> Label', returnType: 'Label' },
                'setColor': { kind: 'method', signature: '(r: int32, g: int32, b: int32) -> Label', returnType: 'Label' },
                'setBackground': { kind: 'method', signature: '(r: int32, g: int32, b: int32) -> Label', returnType: 'Label' }
            }
        },
        'Slider': {
            type: 'Unit',
            cppName: 'Slider',
            methods: {
                'setRange': { kind: 'method', signature: '(min: float, max: float) -> void' },
                'setValue': { kind: 'method', signature: '(val: float) -> void' },
                'getValue': { kind: 'method', signature: '() -> float' },
                'setBounds': { kind: 'method', signature: '(x: int32, y: int32, width: int32, height: int32) -> Slider', returnType: 'Slider' }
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
                'setColor': { kind: 'method', signature: '(color: int) -> void' },
                'set_label': { kind: 'method', signature: '(label: string) -> void' },
                'setLabel': { kind: 'method', signature: '(label: string) -> void' },
                'show': { kind: 'method', signature: '() -> void' },
                'hide': { kind: 'method', signature: '() -> void' }
            }
        },
    },
};
