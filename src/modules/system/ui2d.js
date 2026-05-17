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
                'set_scale': { kind: 'method', signature: '(x: float32, y: float32) -> void' },
                'set_rotation': { kind: 'method', signature: '(r: float32) -> void' },
                'set_image': { kind: 'method', signature: '(img: Image) -> void' },
            }
        },
    },
};
