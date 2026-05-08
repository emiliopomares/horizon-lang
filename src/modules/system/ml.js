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
        'VisionDetection': { type: 'Struct', cppName: 'VisionDetection' }
    }
};
