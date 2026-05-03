/**
 * Horizon Compilation Errors
 */

import antlr4 from 'antlr4';

class HorizonError extends Error {
    constructor(message, line, column) {
        super(message);
        this.name = 'HorizonError';
        this.line = line;
        this.column = column;
    }

    toString() {
        const loc = this.line != null ? ` [${this.line}:${this.column}]` : '';
        return `${this.name}${loc}: ${this.message}`;
    }
}

class SyntaxError extends HorizonError {
    constructor(message, line, column) {
        super(message, line, column);
        this.name = 'HorizonSyntaxError';
    }
}

class TypeError extends HorizonError {
    constructor(message, line, column) {
        super(message, line, column);
        this.name = 'HorizonTypeError';
    }
}

class RuntimeError extends HorizonError {
    constructor(message, line, column) {
        super(message, line, column);
        this.name = 'HorizonRuntimeError';
    }
}

class SemanticError extends HorizonError {
    constructor(message, line, column) {
        super(message, line, column);
        this.name = 'HorizonSemanticError';
    }
}

/**
 * ANTLR error listener that collects errors instead of printing to stderr.
 */
class HorizonErrorListener extends antlr4.error.ErrorListener {
    constructor() {
        super();
        this.errors = [];
    }

    syntaxError(recognizer, offendingSymbol, line, column, msg, e) {
        this.errors.push(new SyntaxError(msg, line, column));
    }

    hasErrors() {
        return this.errors.length > 0;
    }

    getErrors() {
        return this.errors;
    }

    formatErrors() {
        return this.errors.map(e => e.toString()).join('\n');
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
