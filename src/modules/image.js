export const ImageModule = {
    name: 'Horizon.Image',
    cppRoot: 'Horizon::Image',
    symbols: {
        'Image': { type: 'Struct', cppName: 'Image' },
        'Load': {
            kind: 'function',
            signature: '(path: string) -> Image',
            cppName: 'Load'
        },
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
        },
        'Crop': {
            type: 'Unit',
            cppName: 'Crop',
            properties: {
                'x': { type: 'float' },
                'y': { type: 'float' },
                'width': { type: 'float' },
                'height': { type: 'float' }
            },
            inlets: {
                'input': { type: 'Image' }
            },
            outlets: {
                'output': { type: 'Image' }
            }
        },
        'Transform': {
            type: 'Unit',
            cppName: 'Transform',
            properties: {
                'rotation': { type: 'float' },
                'scale': { type: 'float' }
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
