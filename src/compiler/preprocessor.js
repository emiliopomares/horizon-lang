/**
 * Horizon Source Preprocessor
 * 
 * Transforms syntactic sugar into forms the parser can handle.
 * Applied BEFORE lexing/parsing.
 * 
 * Transforms:
 *   condition ? goto target  →  if (condition) { goto target }
 */

/**
 * Expand guard-goto shorthand:
 *   `this.state != cycles.awake ? goto cycles.awake`
 * becomes:
 *   `if (this.state != cycles.awake) { goto cycles.awake }`
 * 
 * Pattern: <expression> ? goto <qualifiedName>
 * The `?` must be followed by `goto` to distinguish from future ternary use.
 */
function expandGuardGoto(source) {
    // Match lines like:  <expr> ? goto <target>
    // The ? must be preceded by an expression and followed by `goto`
    const guardPattern = /^(\s*)(.+?)\s*\?\s*goto\s+([\w.]+)\s*$/gm;
    return source.replace(guardPattern, (match, indent, condition, target) => {
        return `${indent}if (${condition.trim()}) { goto ${target} }`;
    });
}

/**
 * Apply all preprocessor transforms to source code.
 */
function preprocess(source) {
    let result = source;
    // Strip `export` keyword before `unit` or `struct` since parser doesn't support it yet
    result = result.replace(/^(\s*)export\s+unit\b/gm, '$1unit');
    result = result.replace(/^(\s*)export\s+struct\b/gm, '$1struct');
    
    // Transform struct IDENT { ... } to unit __struct_IDENT { ... }
    result = result.replace(/^(\s*)struct\s+([A-Za-z_][A-Za-z0-9_]*)/gm, '$1unit __struct_$2');
    
    result = expandGuardGoto(result);
    return result;
}

export { preprocess };
