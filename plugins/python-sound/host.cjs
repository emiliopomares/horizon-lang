const { spawn } = require('child_process');
const path = require('path');

module.exports = function(plugin) {
    return {
        Beep: function(duration, frequency) {
            const scriptPath = path.join(plugin.pluginDir, 'sound.py');
            // Spawn detached in the background so it is completely non-blocking
            const child = spawn('python3', [scriptPath, duration.toString(), frequency.toString()], {
                detached: true,
                stdio: 'ignore'
            });
            child.unref();
        }
    };
};
