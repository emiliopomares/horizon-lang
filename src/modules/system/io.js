/**
 * Horizon.System.IO module definition
 *
 * Provides console output, input, and color constants.
 * Short alias: IO
 */

export const IOModule = {
    // Fully qualified Horizon name
    name: 'Horizon.System.IO',

    // Short aliases that users can use after `from Horizon.System import IO`
    aliases: ['IO'],

    // Root C++ namespace this maps to
    cppRoot: 'Horizon::System::IO',

    // All C++ namespace paths that should use :: resolution (not ->)
    cppNamespaces: [
        'Horizon::System::IO',
        'Horizon::System::IO::Console',
        'Horizon::System::IO::Console::Colors',
        'Horizon::System::IO::Console::Level',
    ],

    // Dotted paths (Horizon-lang side) that are namespace prefixes
    namespacePrefixes: [
        'IO',
        'IO.Console',
        'IO.Console.Colors',
        'IO.Console.Level',
        'Horizon.System.IO',
        'Horizon.System.IO.Console',
        'Horizon.System.IO.Console.Colors',
        'Horizon.System.IO.Console.Level',
    ],

    // Symbols exposed (for future use in validation / autocompletion)
    symbols: {
        'Console.Log':      { kind: 'function', signature: '(text: string, color?: string) -> void' },
        'Console.Colors.Cyan':   { kind: 'constant', type: 'string' },
        'Console.Colors.Red':    { kind: 'constant', type: 'string' },
        'Console.Colors.Purple': { kind: 'constant', type: 'string' },
        'Console.Colors.Orange': { kind: 'constant', type: 'string' },
        'Console.Colors.Grey':   { kind: 'constant', type: 'string' },
        'ReadKey':          { kind: 'function', signature: '() -> char' },
    },
};
