/**
 * Horizon.Math and Horizon.Math.Linalg module definitions
 */

export const MathModule = {
    name: 'Horizon.Math',
    aliases: ['Math'],
    cppRoot: 'Horizon::System::Math',
    cppNamespaces: [
        'Horizon::System::Math',
    ],
    namespacePrefixes: [
        'Math',
        'Horizon.Math',
    ],
    symbols: {
        'pi':   { kind: 'constant', type: 'float64', cppName: 'pi' },
        'PI':   { kind: 'constant', type: 'float64', cppName: 'pi' },
        'e':    { kind: 'constant', type: 'float64', cppName: 'e' },
        'E':    { kind: 'constant', type: 'float64', cppName: 'e' },
        'exp':  { kind: 'function', signature: '(x: float64) -> float64', cppName: 'exp' },
        'sin':  { kind: 'function', signature: '(x: float64) -> float64', cppName: 'sin' },
        'cos':  { kind: 'function', signature: '(x: float64) -> float64', cppName: 'cos' },
        'sqrt': { kind: 'function', signature: '(x: float64) -> float64', cppName: 'sqrt' },
        'abs':  { kind: 'function', signature: '(x: float64) -> float64', cppName: 'abs' },
        'pow':  { kind: 'function', signature: '(x: float64, y: float64) -> float64', cppName: 'pow' },
    },
};

export const LinalgModule = {
    name: 'Horizon.Math.Linalg',
    aliases: ['Linalg'],
    cppRoot: 'Horizon::System::Math::Linalg',
    cppNamespaces: [
        'Horizon::System::Math::Linalg',
    ],
    namespacePrefixes: [
        'Linalg',
        'Math.Linalg',
        'Horizon.Math.Linalg',
    ],
    symbols: {
        'Vector': {
            type: 'Struct',
            cppName: 'Vector',
            methods: {
                'size': { returnType: 'uint64' },
                'get': { returnType: 'float64' },
                'set': { returnType: 'void' },
                'sort': { returnType: 'void' },
                'toString': { returnType: 'string' }
            }
        },
        'Matrix': {
            type: 'Struct',
            cppName: 'Matrix',
            properties: {
                'rows': { type: 'int32' },
                'cols': { type: 'int32' }
            },
            methods: {
                'getRows': { returnType: 'int32' },
                'getCols': { returnType: 'int32' },
                'get': { returnType: 'float64' },
                'set': { returnType: 'void' },
                'toString': { returnType: 'string' }
            }
        },
        'EigsResult': {
            type: 'Struct',
            cppName: 'EigsResult',
            properties: {
                'values': { type: 'Vector' },
                'vectors': { type: 'Matrix' }
            },
            methods: {
                'toString': { returnType: 'string' }
            }
        },
        'Vector2': {
            type: 'Struct',
            cppName: 'Vector2',
            properties: {
                'x': { type: 'float32' },
                'y': { type: 'float32' }
            }
        },
        'Eigs': {
            kind: 'function',
            signature: '(m: Matrix) -> EigsResult',
            cppName: 'Eigs',
        },
        'eigs': {
            kind: 'function',
            signature: '(m: Matrix) -> EigsResult',
            cppName: 'Eigs',
        },
    },
};
