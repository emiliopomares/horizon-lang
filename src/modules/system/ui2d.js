export const UI2DModule = {
    name: 'Horizon.UI2D',
    aliases: ['UI2D'],
    cppRoot: 'Horizon::UI',
    cppNamespaces: [
        'Horizon::UI',
    ],
    namespacePrefixes: [
        'UI2D',
        'Horizon.UI2D',
    ],
    symbols: {
        'Sprite': {
            type: 'Unit',
            cppName: 'Sprite',
            properties: {
                'position': { type: 'Vector2' },
                'scale': { type: 'Vector2' },
                'rotation': { type: 'float32' },
                'image': { type: 'Image' },
            },
            methods: {
                'set_position': { kind: 'method', signature: '(x: float32, y: float32) -> void' },
                'setPosition': { kind: 'method', signature: '(x: float32, y: float32) -> void' },
                'set_scale': { kind: 'method', signature: '(x: float32, y: float32) -> void' },
                'setScale': { kind: 'method', signature: '(x: float32, y: float32) -> void' },
                'set_rotation': { kind: 'method', signature: '(r: float32) -> void' },
                'setRotation': { kind: 'method', signature: '(r: float32) -> void' },
                'set_image': { kind: 'method', signature: '(img: Image) -> void' },
                'setImage': { kind: 'method', signature: '(img: Image) -> void' },
                'setVisible': { kind: 'method', signature: '(visible: bool) -> void' },
            }
        },
        'FrameBufferCanvas': {
            type: 'Unit',
            cppName: 'FrameBufferCanvas',
            methods: {
                'add': { kind: 'method', signature: '(sprite: Sprite) -> void' },
                'remove': { kind: 'method', signature: '(sprite: Sprite) -> void' },
                'beginFrame': { kind: 'method', signature: '() -> void', returnType: 'void' },
                'present': { kind: 'method', signature: '() -> void', returnType: 'void' },
                'clear': { kind: 'method', signature: '(color: string) -> void' },
                'drawLine': { kind: 'method', signature: '(x1: float, y1: float, x2: float, y2: float, color: string, thickness: float) -> void' },
                'drawCircle': { kind: 'method', signature: '(cx: float, cy: float, r: float, color: string, fill: int) -> void' },
                'drawRect': { kind: 'method', signature: '(x: float32, y: float32, w: float32, h: float32, color: string, fill: int32) -> void', returnType: 'void' },
                'drawPixel': { kind: 'method', signature: '(x: float, y: float, color: string) -> void' },
                'setPixel': { kind: 'method', signature: '(x: int32, y: int32, r: int32, g: int32, b: int32) -> void' },
                'setPixelColor': { kind: 'method', signature: '(x: int32, y: int32, color: ColorRGB) -> void' },
                'blitArgb': { kind: 'method', signature: '(pixels: [uint32], w: int32, h: int32) -> void' }
            }
        },
    },
};
