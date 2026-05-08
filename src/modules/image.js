export const ImageModule = {
    name: 'Horizon.Image',
    cppRoot: 'Horizon::Image',
    symbols: {
        'Image': { type: 'Struct', cppName: 'Image' },
        'Resize': {
            type: 'Unit',
            cppName: 'Resize',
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
        },
        'Saturation': {
            type: 'Unit',
            cppName: 'Saturation',
            properties: {
                'amount': { type: 'float' }
            },
            inlets: {
                'input': { type: 'Image' },
                'level': { type: 'float' }
            },
            outlets: {
                'output': { type: 'Image' }
            }
        }
    }
};
