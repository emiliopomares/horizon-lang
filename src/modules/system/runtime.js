export const RuntimeModule = {
    name: 'Horizon.System.Runtime',
    aliases: ['Runtime'],
    cppRoot: 'Horizon::System::Distributed',
    cppNamespaces: [
        'Horizon::System::Distributed',
    ],
    namespacePrefixes: [
        'Runtime',
        'Horizon.System.Runtime',
    ],
    symbols: {
        'Find': { type: 'function', cppName: 'Node::get().findInstances' },
    },
};
