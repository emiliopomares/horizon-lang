const koffi = require('koffi');

module.exports = function(plugin) {
    if (!plugin.libraryPath) {
        throw new Error("Library path not defined or not found in plugin.");
    }
    const lib = koffi.load(plugin.libraryPath);
    const c_what_is_my_ip = lib.func('c_what_is_my_ip', 'string', []);

    return {
        WhatIsMyIP: function() {
            // Call the native function from the shared library
            const ipStr = c_what_is_my_ip();
            
            // Encode the string to UTF-8 bytes
            const encoder = new TextEncoder();
            const bytes = encoder.encode(ipStr);
            
            // Allocate in WASM linear memory heap
            const ptr = this.globalHp;
            const bufferBytes = new Uint8Array(this.memory.buffer);
            bufferBytes.set(bytes, ptr);
            bufferBytes[ptr + bytes.length] = 0; // null-terminator
            
            this.globalHp += (bytes.length + 1);
            this.globalHp = (this.globalHp + 3) & ~3; // 4-byte align
            
            return ptr;
        }
    };
};
