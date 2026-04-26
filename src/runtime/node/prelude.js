/**
 * Horizon Runtime Prelude — Implicit modules available without import
 * 
 * These modules map to built-in functionality and are always in scope.
 */

const console_module = {
    log: (...args) => {
        const output = args.map(a => {
            if (typeof a === 'string') return a;
            return String(a);
        }).join(' ');
        console.log(output);
    },
    err: (...args) => {
        const output = args.map(a => {
            if (typeof a === 'string') return a;
            return String(a);
        }).join(' ');
        console.error(output);
    }
};

const system_module = {
    exit: (code = 0) => process.exit(code),
    env: (key) => process.env[key] || null,
};

const Horizon = {
    System: {
        IO: {
            Console: {
                Log: (text, { color } = {}) => {
                    const c = color || '';
                    console.log(`${c}${text}\x1b[0m`);
                },
                Colors: {
                    Cyan: '\x1b[36m',
                    Red: '\x1b[31m',
                    Purple: '\x1b[35m',
                    Grey: '\x1b[90m'
                }
            }
        },
        Async: {
            delay: (seconds) => new Promise(resolve => setTimeout(resolve, seconds * 1000))
        },
        Random: {
            Uniform: (args) => {
                // primitive named args handling { from: 0, to: 100 } -> passed as single object for MVP if needed
                // actually we passed args as flat in our interpreter: callee(...args)
                // If it receives kwargs from the parser it should be handled
                let min = 0, max = 1;
                if (args && args.from !== undefined) {
                    min = args.from;
                    max = args.to;
                } else if (arguments.length >= 2) {
                    min = arguments[0];
                    max = arguments[1];
                }
                return Math.floor(Math.random() * (max - min)) + min;
            }
        }
    }
};

export {
    console_module as console,
    system_module as system,
    Horizon,
};
