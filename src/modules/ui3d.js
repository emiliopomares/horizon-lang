export const ui3dModule = {
    name: 'Horizon.UI3D',
    aliases: ['UI3D'],
    cppRoot: 'Horizon::UI3D',
    cppNamespace: 'Horizon::UI3D',
    cppHeader: 'src/runtime/cpp/horizon_3d.hpp',
    cppNamespaces: [
        'Horizon::UI3D',
        'Horizon::UI3D::FBX',
        'Horizon::UI3D::Primitives',
    ],
    namespacePrefixes: [
        'UI3D',
        'Horizon.UI3D',
        'UI3D.FBX',
        'Horizon.UI3D.FBX',
        'UI3D.Primitives',
        'Horizon.UI3D.Primitives',
    ],
    symbols: {
        Vec3: {
            type: 'Struct',
            cppName: 'Vec3',
            properties: {
                x: { type: 'float32' },
                y: { type: 'float32' },
                z: { type: 'float32' },
            },
        },
        Camera3D: {
            type: 'Unit',
            cppName: 'Camera3D',
            constructorParams: [],
            methods: {
                setPosition: { signature: '(x: float32, y: float32, z: float32) -> Camera3D', returnType: 'Camera3D' },
                lookAt: { signature: '(x: float32, y: float32, z: float32) -> Camera3D', returnType: 'Camera3D' },
                setFov: { signature: '(fovDeg: float32) -> Camera3D', returnType: 'Camera3D' },
                setClip: { signature: '(nearPlane: float32, farPlane: float32) -> Camera3D', returnType: 'Camera3D' },
            },
        },
        Light3D: {
            type: 'Unit',
            cppName: 'Light3D',
            constructorParams: [],
            methods: {
                setPosition: { signature: '(x: float32, y: float32, z: float32) -> Light3D', returnType: 'Light3D' },
                setDirection: { signature: '(x: float32, y: float32, z: float32) -> Light3D', returnType: 'Light3D' },
                setColor: { signature: '(r: float32, g: float32, b: float32) -> Light3D', returnType: 'Light3D' },
                setIntensity: { signature: '(intensity: float32) -> Light3D', returnType: 'Light3D' },
                setDirectional: { signature: '(isDirectional: bool) -> Light3D', returnType: 'Light3D' },
            },
        },
        Mesh3D: {
            type: 'Unit',
            cppName: 'Mesh3D',
            constructorParams: [],
            methods: {
                setPosition: { signature: '(x: float32, y: float32, z: float32) -> Mesh3D', returnType: 'Mesh3D' },
                setRotation: { signature: '(rx: float32, ry: float32, rz: float32) -> Mesh3D', returnType: 'Mesh3D' },
                setScale: { signature: '(sx: float32, sy: float32, sz: float32) -> Mesh3D', returnType: 'Mesh3D' },
                normalize: { signature: '(targetSize: float32) -> Mesh3D', returnType: 'Mesh3D' },
                setColor: { signature: '(r: float32, g: float32, b: float32) -> Mesh3D', returnType: 'Mesh3D' },
                setWireframe: { signature: '(enabled: bool) -> Mesh3D', returnType: 'Mesh3D' },
                vertexCount: { signature: '() -> int32', returnType: 'int32' },
                triangleCount: { signature: '() -> int32', returnType: 'int32' },
            },
        },
        Scene3D: {
            type: 'Unit',
            cppName: 'Scene3D',
            constructorParams: [],
            methods: {
                setCamera: { signature: '(camera: Camera3D) -> Scene3D', returnType: 'Scene3D' },
                addLight: { signature: '(light: Light3D) -> Scene3D', returnType: 'Scene3D' },
                addMesh: { signature: '(mesh: Mesh3D) -> Scene3D', returnType: 'Scene3D' },
                setAmbient: { signature: '(ambient: float32) -> Scene3D', returnType: 'Scene3D' },
                setBackground: { signature: '(r: int32, g: int32, b: int32) -> Scene3D', returnType: 'Scene3D' },
            },
        },
        Viewport3D: {
            type: 'Unit',
            cppName: 'Viewport3D',
            constructorParams: [
                { name: 'scene', type: 'Scene3D', defaultValue: { type: 'NullLiteral' } },
            ],
            methods: {
                setScene: { signature: '(scene: Scene3D) -> Viewport3D', returnType: 'Viewport3D' },
                setBounds: { signature: '(x: int32, y: int32, width: int32, height: int32) -> Viewport3D', returnType: 'Viewport3D' },
                setWireframe: { signature: '(enabled: bool) -> Viewport3D', returnType: 'Viewport3D' },
            },
        },
        FBX: {
            type: 'Namespace',
            cppName: 'FBX',
            methods: {
                load: { signature: '(path: string) -> Mesh3D', returnType: 'Mesh3D' },
            },
        },
        Primitives: {
            type: 'Namespace',
            cppName: 'Primitives',
            methods: {
                cube: { signature: '(size: float32) -> Mesh3D', returnType: 'Mesh3D' },
                sphere: { signature: '(radius: float32) -> Mesh3D', returnType: 'Mesh3D' },
                plane: { signature: '(size: float32) -> Mesh3D', returnType: 'Mesh3D' },
            },
        },
    },
};
