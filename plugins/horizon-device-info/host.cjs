const koffi = require('koffi');

module.exports = function(plugin) {
    if (!plugin.libraryPath) {
        throw new Error("Library path not defined or not found in plugin.");
    }
    const lib = koffi.load(plugin.libraryPath);

    const get_uptime = lib.func('get_uptime', 'int', []);
    const get_cpu_temp = lib.func('get_cpu_temp', 'float', []);

    return {
        get_uptime: () => {
            return get_uptime();
        },
        get_cpu_temp: () => {
            return get_cpu_temp();
        }
    };
};
