export const EnvModule = {
    name: 'Horizon.System.Env',
    aliases: ['Env'],
    cppRoot: 'Horizon::System::Env',
    cppNamespaces: [
        'Horizon::System::Env',
    ],
    namespacePrefixes: [
        'Env',
        'Horizon.System.Env',
    ],
    symbols: {
        'get': { kind: 'function', type: 'function', signature: '(name: string, defaultVal: string = "") -> string', cppName: 'Horizon::System::Env::get' },
        'has': { kind: 'function', type: 'function', signature: '(name: string) -> bool', cppName: 'Horizon::System::Env::has' },
        'getEnv': { kind: 'function', type: 'function', signature: '(name: string, defaultVal: string = "") -> string', cppName: 'Horizon::System::Env::get' },
    },
};
