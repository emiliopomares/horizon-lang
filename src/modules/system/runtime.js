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
        'Find': { kind: 'function', type: 'function', signature: '(appId: string) -> BaseUnit', cppName: 'Node::get().findInstances' },
        'find': { kind: 'function', type: 'function', signature: '(appId: string) -> BaseUnit', cppName: 'Node::get().findInstances' },
    },
};
