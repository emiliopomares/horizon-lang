const koffi = require('koffi');

module.exports = function(plugin) {
    if (!plugin.libraryPath) {
        throw new Error("Library path not defined or not found in plugin.");
    }
    const lib = koffi.load(plugin.libraryPath);
    const c_list_files = lib.func('c_list_files', 'string', []);

    return {
        ListFiles: function() {
            const filesStr = c_list_files();
            const encoder = new TextEncoder();
            const bytes = encoder.encode(filesStr);
            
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
