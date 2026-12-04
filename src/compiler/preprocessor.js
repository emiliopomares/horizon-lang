/**
 * Horizon Source Preprocessor (v0.2)
 *
 * All core language constructs (`struct`, `class`, `fn`, `export`, slices,
 * `[T].alloc`, destructuring, `.^` RPC, `.=` await-assign, `cond ? goto`,
 * `throw`, `defer`, `do ... catch`, and inline `catch`) are now first-class
 * rules in HorizonLexer.g4 and HorizonParser.g4!
 *
 * This file is retained as an identity pass so line and column numbers in
 * syntax/semantic diagnostics match raw `.hz` files 1-to-1.
 */

function preprocess(source) {
    return source;
}

export { preprocess };
