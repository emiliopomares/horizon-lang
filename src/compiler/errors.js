/**
 * Horizon Compilation Errors
 */

import antlr4 from 'antlr4';

class HorizonError extends Error {
    constructor(message, line, column, file = null, source = null) {
        super(message);
        this.name = 'HorizonError';
        this.line = line;
        this.column = column;
        this.file = file;
        this.source = source;
    }

    toString() {
        const fileLoc = this.file ? `${this.file}:` : '';
        const loc = this.line != null ? `${this.line}:${this.column}` : '';
        return `${fileLoc}${loc} ${this.name}: ${this.message}`;
    }

    prettyPrint() {
        const reset = "\x1b[0m";
        const red = "\x1b[31m";
        const yellow = "\x1b[33m";
        const cyan = "\x1b[36m";
        const gray = "\x1b[90m";
        const bold = "\x1b[1m";

        let output = "";
        const fileLoc = this.file ? `${cyan}${this.file}${reset}:` : '';
        const loc = this.line != null ? `${yellow}${this.line}:${this.column}${reset}` : '';
        
        output += `${fileLoc}${loc} ${red}${bold}${this.name}${reset}: ${this.message}\n`;

        if (this.source && this.line != null) {
            const lines = this.source.split('\n');
            const lineIdx = this.line - 1;
            
            if (lineIdx >= 0 && lineIdx < lines.length) {
                const lineContent = lines[lineIdx];
                const lineNumStr = (this.line).toString().padStart(4, ' ') + " | ";
                output += `${gray}${lineNumStr}${reset}${lineContent}\n`;
                
                const padding = " ".repeat(lineNumStr.length + this.column);
                output += `${padding}${red}${bold}^${reset}\n`;
            }
        }
        
        return output;
    }
}

class SyntaxError extends HorizonError {
    constructor(message, line, column, file = null, source = null) {
        super(message, line, column, file, source);
        this.name = 'HorizonSyntaxError';
    }
}

class TypeError extends HorizonError {
    constructor(message, line, column, file = null, source = null) {
        super(message, line, column, file, source);
        this.name = 'HorizonTypeError';
    }
}

class RuntimeError extends HorizonError {
    constructor(message, line, column, file = null, source = null) {
        super(message, line, column, file, source);
        this.name = 'HorizonRuntimeError';
    }
}

class SemanticError extends HorizonError {
    constructor(message, line, column, file = null, source = null) {
        super(message, line, column, file, source);
        this.name = 'HorizonSemanticError';
    }
}

/**
 * ANTLR error listener that collects errors instead of printing to stderr.
 */
class HorizonErrorListener extends antlr4.error.ErrorListener {
    constructor(file = null, source = null) {
        super();
        this.errors = [];
        this.file = file;
        this.source = source;
    }

    syntaxError(recognizer, offendingSymbol, line, column, msg, e) {
        this.errors.push(new SyntaxError(msg, line, column, this.file, this.source));
    }

    hasErrors() {
        return this.errors.length > 0;
    }

    getErrors() {
        return this.errors;
    }

    formatErrors() {
        return this.errors.map(e => e.prettyPrint()).join('\n');
    }
}

export {
    HorizonError,
    SyntaxError,
    TypeError,
    RuntimeError,
    SemanticError,
    HorizonErrorListener,
};
