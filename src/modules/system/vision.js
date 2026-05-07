export const module = {
    name: 'Horizon.System.Vision',
    cppRoot: 'Horizon::System::Vision',
    symbols: {
        'Image': { type: 'Struct', cppName: 'Image' },
        'ImageProcessor': {
            type: 'Unit',
            cppName: 'ImageProcessor',
            properties: {
                'width': { type: 'int32' },
                'height': { type: 'int32' }
            },
            inlets: {
                'input': { type: 'Image' }
            },
            outlets: {
                'output': { type: 'Image' }
            }
        }
    }
};
