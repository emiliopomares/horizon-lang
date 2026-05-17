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
        'pi':  { kind: 'constant', type: 'float64', cppName: 'pi' },
        'e':   { kind: 'constant', type: 'float64', cppName: 'e' },
        'exp': { kind: 'function', signature: '(x: float64) -> float64', cppName: 'exp' },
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
        },
        'Matrix': {
            type: 'Struct',
            cppName: 'Matrix',
        },
        'EigsResult': {
            type: 'Struct',
            cppName: 'EigsResult',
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
    },
};
