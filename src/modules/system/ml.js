export const module = {
    name: 'Horizon.System.ML',
    cppRoot: 'Horizon::System::ML',
    symbols: {
        'Model': { 
            type: 'Unit', 
            cppName: 'Model',
            methods: {
                'mapInput': { kind: 'method', signature: '(name: string, outlet: any) -> void' },
                'mapOutput': { kind: 'method', signature: '(name: string, inlet: any) -> void' }
            }
        },
        'YoloDecoder': {
            type: 'Unit',
            cppName: 'YoloDecoder'
        },
        'FAISS': {
            type: 'Unit',
            cppName: 'FAISS',
            methods: {
                'search': { kind: 'method', signature: '(vector: [float32], callback: (result: string) -> void) -> void' }
            }
        },
        'VisionDetection': { 
            type: 'Struct', 
            cppName: 'VisionDetection',
            members: [
                { name: 'label', type: 'string' },
                { name: 'confidence', type: 'float' },
                { name: 'x', type: 'float' },
                { name: 'y', type: 'float' },
                { name: 'width', type: 'float' },
                { name: 'height', type: 'float' },
                { name: 'landmarks', type: '[float32]' }
            ]
        }
    }
};
