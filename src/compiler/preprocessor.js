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
 * Expand Python-style slices:
 *   `a[1:5]` -> `a.slice(1, 5, 1)`
 *   `a[:5]`  -> `a.slice(0, 5, 1)`
 *   `a[1:]`  -> `a.slice(1, -1, 1)`
 *   `a[::2]` -> `a.slice(0, -1, 2)`
 */
function expandSlices(source) {
    // Match patterns like object[start:stop] or object[start:stop:step]
    const slicePattern = /([\w.]+)\s*\[\s*([^\]]*?:[^\]]*?)\s*\]/g;
    return source.replace(slicePattern, (match, object, content) => {
        const parts = content.split(':').map(p => p.trim());
        const start = parts[0] || "-1000000";
        const stop = parts[1] || "-1000000";
        const step = parts[2] || "1";
        return `${object}.slice(${start}, ${stop}, ${step})`;
    });
}

/**
 * Expand preallocated array syntax:
 *   `[int32].alloc(100)` -> `new [int32](100)`
 */
function expandAlloc(source) {
    // Match [Type].alloc(size)
    const allocPattern = /\[\s*([\w.]+)\s*\]\s*\.\s*alloc\s*\(\s*([^)]+)\s*\)/g;
    return source.replace(allocPattern, (match, type, size) => {
        return `new [${type.trim()}](${size.trim()})`;
    });
}

/**
 * Expand block-method exception handling:
 *   { ... }.onException(e:T) { ... } -> __horizon_exception_engine.run(() => { ... }, [...], () => { ... })
 */
function expandExceptions(content) {
    let result = content;
    let changed = true;
    
    while (changed) {
        changed = false;
        // Search for the FIRST '{' that is eventually followed by '}.onException' or '}.finally'
        let startSearch = 0;
        while (true) {
            let bodyStart = result.indexOf('{', startSearch);
            if (bodyStart === -1) break;
            
            // Find matching '}'
            let braceCount = 1;
            let bodyEnd = -1;
            for (let i = bodyStart + 1; i < result.length; i++) {
                if (result[i] === '{') braceCount++;
                else if (result[i] === '}') {
                    braceCount--;
                    if (braceCount === 0) {
                        bodyEnd = i;
                        break;
                    }
                }
            }
            
            if (bodyEnd !== -1) {
                let remainingAfter = result.substring(bodyEnd + 1);
                if (remainingAfter.trim().startsWith('.onException') || remainingAfter.trim().startsWith('.finally')) {
                    // Found one!
                    let body = result.substring(bodyStart + 1, bodyEnd);
                    
                    // Extract handlers and finally
                    let remaining = remainingAfter;
                    let handlers = [];
                    let typeNames = [];
                    let finallyBlock = '() { }';
                    let totalConsumed = 0;
                    
                    // Skip whitespace
                    let matchStart = remaining.indexOf('.');
                    totalConsumed += matchStart;
                    remaining = remaining.substring(matchStart);
                    
                    while (true) {
                        let handlerMatch = /^\.onException\s*\(\s*(\w+)\s*:\s*([\w.]+)\s*\)\s*{/.exec(remaining);
                        if (handlerMatch) {
                            let paramName = handlerMatch[1];
                            let typeName = handlerMatch[2];
                            let hStart = handlerMatch.index + handlerMatch[0].length;
                            let hBraceCount = 1;
                            let hEnd = -1;
                            for (let i = hStart; i < remaining.length; i++) {
                                if (remaining[i] === '{') hBraceCount++;
                                else if (remaining[i] === '}') {
                                    hBraceCount--;
                                    if (hBraceCount === 0) { hEnd = i; break; }
                                }
                            }
                            if (hEnd !== -1) {
                                let hBody = remaining.substring(hStart, hEnd);
                                handlers.push(`(${paramName}: Exception) { ${hBody} }`);
                                typeNames.push(`"${typeName}"`);
                                let consumed = hEnd + 1;
                                remaining = remaining.substring(consumed);
                                totalConsumed += consumed;
                                // Skip whitespace
                                let nextDot = remaining.search(/\S/);
                                if (nextDot !== -1) {
                                    totalConsumed += nextDot;
                                    remaining = remaining.substring(nextDot);
                                }
                                continue;
                            }
                        }
                        
                        let finallyMatch = /^\.finally\s*\(\s*\)\s*{/.exec(remaining);
                        if (finallyMatch) {
                            let fStart = finallyMatch.index + finallyMatch[0].length;
                            let fBraceCount = 1;
                            let fEnd = -1;
                            for (let i = fStart; i < remaining.length; i++) {
                                if (remaining[i] === '{') fBraceCount++;
                                else if (remaining[i] === '}') {
                                    fBraceCount--;
                                    if (fBraceCount === 0) { fEnd = i; break; }
                                }
                            }
                            if (fEnd !== -1) {
                                let fBody = remaining.substring(fStart, fEnd);
                                finallyBlock = `() { ${fBody} }`;
                                totalConsumed += fEnd + 1;
                                remaining = remaining.substring(fEnd + 1);
                            }
                        }
                        break;
                    }
                    
                    let replacement = `__horizon_exception_engine.run(() { ${body} }, [${typeNames.join(', ')}], [${handlers.join(', ')}], ${finallyBlock})`;
                    result = result.substring(0, bodyStart) + replacement + remaining;
                    changed = true;
                    break; // Restart loop because indices changed
                }
            }
            startSearch = bodyStart + 1;
        }
    }
    return result;
}

/**
/**
 * Expand tuple destructuring:
 *   `let (a, b) = expr`   →  `let __destruct_mut_0 = (a, b); let __destruct_val_0 = expr`
 * We use a special prefix __horizon_destruct(names)(expr) that ASTBuilder will convert
 * to a DestructuringDeclaration node.
 *
 *   let (a, b, c) = expr   becomes:
 *   __horizon_destruct([a,b,c], expr)
 *
 *   let mut (a, b) = expr  becomes:
 *   __horizon_destruct_mut([a,b], expr)
 */
function expandDestructuring(source) {
    // Match: let [mut] (name, name, ...) [=|.=] rest-of-line
    const pattern = /^(\s*)let\s+(mut\s+)?\(([^)]+)\)\s*(=|\.=)\s*(.+)$/gm;
    return source.replace(pattern, (match, indent, mutKw, nameList, op, rhs) => {
        const names = nameList.split(',').map(n => n.trim()).join(', ');
        const keyword = mutKw ? '__horizon_destruct_mut' : '__horizon_destruct';
        // If op is '.=', we prepend it to the rhs if it's not already there
        let finalRhs = rhs.trim();
        if (op === '.=' && !finalRhs.startsWith('.=')) {
            finalRhs = '.= ' + finalRhs;
        }
        return `${indent}${keyword}([${names}], ${finalRhs})`;
    });
}

function expandRequest(source) {
    let result = '';
    let idx = 0;
    while (idx < source.length) {
        let nextDotCaret = source.indexOf('.^', idx);
        if (nextDotCaret === -1) {
            result += source.substring(idx);
            break;
        }

        let afterDotCaret = nextDotCaret + 2;
        let methodMatch = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/.exec(source.substring(afterDotCaret));
        if (!methodMatch) {
            result += source.substring(idx, afterDotCaret);
            idx = afterDotCaret;
            continue;
        }

        let methodName = methodMatch[1];
        let parenStart = afterDotCaret + methodMatch[0].length - 1; // index of '('

        let parenCount = 1;
        let parenEnd = -1;
        for (let i = parenStart + 1; i < source.length; i++) {
            if (source[i] === '(') parenCount++;
            else if (source[i] === ')') {
                parenCount--;
                if (parenCount === 0) {
                    parenEnd = i;
                    break;
                }
            }
        }

        if (parenEnd === -1) {
            result += source.substring(idx, afterDotCaret);
            idx = afterDotCaret;
            continue;
        }

        let beforeDotCaret = source.substring(idx, nextDotCaret);
        let exprMatch = /([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*)\s*$/.exec(beforeDotCaret);
        if (!exprMatch) {
            result += source.substring(idx, afterDotCaret);
            idx = afterDotCaret;
            continue;
        }

        let expr = exprMatch[1];
        let exprStartIdx = beforeDotCaret.length - exprMatch[0].length;
        
        let args = source.substring(parenStart + 1, parenEnd);
        
        result += beforeDotCaret.substring(0, exprStartIdx);
        result += `__horizon_request(${expr}, "${methodName}"${args.trim() ? ', ' + args.trim() : ''})`;
        
        idx = parenEnd + 1;
    }
    return result;
}

function expandAwaitAssign(source) {
    const assignmentPattern = /^(\s*)([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*)\s*\.=\s*(.+)$/gm;
    return source.replace(assignmentPattern, (match, indent, target, expr) => {
        const trimmedTarget = target.trim();
        if (trimmedTarget === 'let' || trimmedTarget === 'const' || trimmedTarget === 'return') {
            return match;
        }
        return `${indent}${target} = await ${expr}`;
    });
}

function preprocess(source) {
    // Hide strings to avoid accidental transforms inside literals
    const strings = [];
    let result = source.replace(/(\$?"(?:\\.|[^"\\])*")/g, (match) => {
        strings.push(match);
        return `__HORIZON_STR_${strings.length - 1}__`;
    });

    // Strip `export` keyword before `unit` or `struct` since parser doesn't support it yet
    result = result.replace(/^(\s*)export\s+unit\b/gm, '$1unit');
    result = result.replace(/^(\s*)export\s+struct\b/gm, '$1struct');
    
    // Transform struct IDENT { ... } to unit __struct_IDENT { ... }
    result = result.replace(/^(\s*)struct\s+([A-Za-z_][A-Za-z0-9_]*)/gm, '$1unit __struct_$2');
    
    result = expandExceptions(result);
    result = result.replace(/^(\s*)throw\s+(.+)$/gm, '$1__horizon_exception_engine.raise($2)');
    result = expandGuardGoto(result);
    result = expandSlices(result);
    result = expandAlloc(result);
    result = expandDestructuring(result);
    result = expandRequest(result);
    result = expandAwaitAssign(result);
    
    // Restore strings
    result = result.replace(/__HORIZON_STR_(\d+)__/g, (match, index) => {
        return strings[parseInt(index)];
    });

    return result;
}

export { preprocess };

