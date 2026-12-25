import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import antlr4 from 'antlr4';

import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { ASTBuilder } from '../src/compiler/ASTBuilder.js';
import { preprocess } from '../src/compiler/preprocessor.js';
import { SemanticAnalyzer } from '../src/compiler/SemanticAnalyzer.js';
import { validateLowspec, LOWSPEC_CODES } from '../src/compiler/LowspecValidator.js';
import { emitC } from '../src/targets/c/CEmitter.js';
import { CppEmitter } from '../src/targets/cpp/CppEmitter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const manifestPath = path.join(__dirname, 'lowspec', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

function parse(src) {
    const pre = preprocess(src);
    const chars = new antlr4.InputStream(pre);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);
    const tree = parser.program();
    assert.strictEqual(parser._syntaxErrors, 0, 'expected zero syntax errors');
    return new ASTBuilder().visit(tree);
}

let passed = 0;
let total = 0;
function test(name, fn) {
    total++;
    try {
        fn();
        console.log(`  ok   ${name}`);
        passed++;
    } catch (e) {
        console.error(`  FAIL ${name}:\n    ${e.stack || e.message}`);
    }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hz-fixed-test-'));

try {
    test('lowspec validator: fixed16 and fixed32 validate with 0 errors and 0 float warnings', () => {
        const ast = parse(`
            unit FixedDemo {
                +calc(a: fixed16, b: fixed32): fixed32 {
                    s: fixed16 = a * 0.5 + 1.25
                    w: fixed32 = (s as fixed32) + b - 0.5
                    return w
                }
            }
        `);
        const r = validateLowspec(ast, { manifest });
        assert.strictEqual(r.errors.length, 0, `unexpected errors: ${JSON.stringify(r.errors)}`);
        assert.strictEqual(r.warnings.length, 0, `expected zero float-emulation warnings, got: ${JSON.stringify(r.warnings)}`);
    });

    test('lowspec validator: fixed64 is rejected with LOWSPEC_E_TYPE', () => {
        const ast = parse(`
            unit BigWorld {
                pos: fixed64 = 100000.5
            }
        `);
        const r = validateLowspec(ast, { manifest });
        assert(r.errors.some((e) => e.code === LOWSPEC_CODES.E_TYPE && e.message.includes('fixed64')),
            `expected LOWSPEC_E_TYPE for fixed64, got: ${JSON.stringify(r.errors)}`);
    });

    test('semantic analyzer: fixed16/fixed32/fixed64 declarations, arithmetic and casts pass', () => {
        const ast = parse(`
            testFixed(): int32 {
                a: fixed16 = 0.8
                b: fixed16 = a * 2.5 - 0.5
                c: fixed32 = (b as fixed32) + 1000.25
                d: fixed64 = (c as fixed64) * 1000.0
                return d as int32
            }
        `);
        const sa = new SemanticAnalyzer();
        sa.analyze(ast, '<test>');
    });

    test('lowspec C99 emit + compile + execute (default & HZ_LOWSPEC_8BIT_MUL=1)', () => {
        const hzSrc = `
            unit FixedMath {
                +q8Add(a: fixed16, b: fixed16): fixed16 { return a + b }
                +q8Sub(a: fixed16, b: fixed16): fixed16 { return a - b }
                +q8Mul(a: fixed16, b: fixed16): fixed16 { return a * b }
                +q8Div(a: fixed16, b: fixed16): fixed16 { return a / b }
                +q8Neg(a: fixed16): fixed16 { return -a }
                +q8Widen(a: fixed16): fixed32 { return a as fixed32 }
                +q8FromF32(a: fixed32): fixed16 { return a as fixed16 }
                +q8ToInt(a: fixed16): int32 { return a as int32 }
                +q16Expr(t: fixed32): fixed32 {
                    s: fixed16 = 0.8 + (0.4 as fixed16)
                    return (s as fixed32) * t
                }
            }
        `;
        const ast = parse(hzSrc);
        const out = emitC(ast, { manifest, profile: 'lowspec', headerOut: 'fixed_math.h' });
        assert(out.header.includes('hz_q8 FixedMath_q8Mul(FixedMath* self, hz_q8 a, hz_q8 b);'), out.header);
        assert(out.source.includes('hz_q8_mul(a, b)'), out.source);

        fs.writeFileSync(path.join(tmpDir, 'fixed_math.h'), out.header);
        fs.writeFileSync(path.join(tmpDir, 'fixed_math.c'), out.source);

        const driverC = `
            #include <stdio.h>
            #include <stdlib.h>
            #include "fixed_math.h"
            #define CHECK(cond, msg) do { if (!(cond)) { fprintf(stderr, "FAIL: %s\\n", msg); return 1; } } while (0)
            int main(void) {
                FixedMath m = {0};
                hz_q8 a = 205;   /* ~0.8008 */
                hz_q8 b = 102;   /* ~0.3984 */
                CHECK(FixedMath_q8Add(&m, a, b) == 307, "q8Add 0.8+0.4");
                CHECK(FixedMath_q8Sub(&m, b, a) == -103, "q8Sub 0.4-0.8");
                CHECK(FixedMath_q8Add(&m, 25600, 25600) == HZ_Q8_MAX, "q8Add sat max");
                CHECK(FixedMath_q8Sub(&m, -25600, 25600) == HZ_Q8_MIN, "q8Sub sat min");
                CHECK(FixedMath_q8Mul(&m, (hz_q8)(-896), (hz_q8)512) == -1792, "q8Mul -3.5*2.0 == -7.0");
                CHECK(FixedMath_q8Mul(&m, (hz_q8)5120, (hz_q8)5120) == HZ_Q8_MAX, "q8Mul sat max");
                CHECK(FixedMath_q8Div(&m, (hz_q8)1792, (hz_q8)512) == 896, "q8Div 7.0/2.0 == 3.5");
                CHECK(FixedMath_q8Div(&m, (hz_q8)(-1792), (hz_q8)512) == -896, "q8Div -7.0/2.0 == -3.5");
                CHECK(FixedMath_q8Div(&m, (hz_q8)256, (hz_q8)0) == HZ_Q8_MAX, "q8Div by 0 sat");
                CHECK(FixedMath_q8Neg(&m, HZ_Q8_MIN) == HZ_Q8_MAX, "q8Neg min sat");
                CHECK(FixedMath_q8Widen(&m, (hz_q8)384) == 98304L, "q8Widen 1.5 -> 1.5 Q16.16");
                CHECK(FixedMath_q8FromF32(&m, 98304L) == 384, "q8FromF32 1.5 -> 1.5 Q8.8");
                CHECK(FixedMath_q8ToInt(&m, (hz_q8)(-896)) == -3, "q8ToInt -3.5 -> -3");
                /* 0.8 + 0.4 = 1.1992 (raw 307), * 2.0 = 2.3984 (raw 157184) */
                hz_f32 expr = FixedMath_q16Expr(&m, 131072L);
                CHECK(expr == 157184L, "q16Expr (0.8+0.4)*2.0");
                return 0;
            }
        `;
        fs.writeFileSync(path.join(tmpDir, 'driver.c'), driverC);

        const incLowspec = path.join(__dirname, 'lowspec');
        const incRt = path.join(rootDir, 'src', 'targets', 'c', 'runtime');
        for (const extra of [[], ['-DHZ_LOWSPEC_8BIT_MUL=1']]) {
            const bin = path.join(tmpDir, extra.length ? 'test_c_8bit' : 'test_c_def');
            execFileSync('cc', [
                '-std=c99', '-Wall', '-Wextra', '-Wno-unused-parameter', '-Werror',
                ...extra,
                `-I${tmpDir}`, `-I${incLowspec}`, `-I${incRt}`,
                path.join(tmpDir, 'fixed_math.c'),
                path.join(tmpDir, 'driver.c'),
                '-o', bin,
            ], { stdio: 'pipe' });
            execFileSync(bin, [], { stdio: 'pipe' });
        }
    });

    test('C++20 emit + compile + execute (fixed16, fixed32, fixed64 & parity with C99)', () => {
        const hzSrc = `
            testCppFixed(): int32 {
                a: fixed16 = 0.8
                b: fixed16 = 0.4
                s: fixed16 = a + b
                if ((s as int32) != 1) { return 10 }
                m: fixed16 = (-3.5 as fixed16) * 2.0
                if ((m as int32) != -7) { return 11 }
                d: fixed16 = (7.0 as fixed16) / 2.0
                if (d != (3.5 as fixed16)) { return 12 }

                w: fixed32 = (s as fixed32) * 2.0
                if (w < 2.39 || w > 2.41) { return 13 }

                big: fixed64 = 500000.0
                huge: fixed64 = big * 1000.0 + 0.5
                if ((huge as int32) != 500000000) { return 14 }
                half: fixed64 = huge / 2.0
                if ((half as int32) != 250000000) { return 15 }
                return 0
            }
        `;
        const ast = parse(hzSrc);
        const sa = new SemanticAnalyzer();
        sa.analyze(ast, '<cpp-fixed>');
        const cpp = new CppEmitter().emit(ast);
        assert(cpp.includes('Horizon::Fixed16'), 'missing Horizon::Fixed16');
        assert(cpp.includes('Horizon::Fixed32'), 'missing Horizon::Fixed32');
        assert(cpp.includes('Horizon::Fixed64'), 'missing Horizon::Fixed64');

        const fnStart = cpp.indexOf('int32_t testCppFixed');
        const mainStart = cpp.indexOf('int main()', fnStart);
        assert(fnStart !== -1 && mainStart !== -1, `testCppFixed not found in emitted C++:\n${cpp}`);
        const harness = `
            #include <cstdint>
            #include <cstdio>
            #include "horizon_fixed.hpp"
            namespace Horizon::System {
                template <typename A, typename B>
                inline auto checked_div(A a, B b) { return a / b; }
            }
            ${cpp.slice(fnStart, mainStart)}
            int main() {
                int32_t rc = testCppFixed();
                if (rc != 0) { std::fprintf(stderr, "testCppFixed returned %d\\n", rc); return rc; }
                // Also verify bit-exact parity with C99 hz_q8 / hz_f32
                Horizon::Fixed16 q = Horizon::Fixed16::fromRaw(205) + Horizon::Fixed16::fromRaw(102);
                if (q.raw != 307) return 20;
                Horizon::Fixed32 widened = static_cast<Horizon::Fixed32>(q) * 2;
                if (widened.raw != 157184) return 21;
                Horizon::Fixed16 sat = Horizon::Fixed16(100) + Horizon::Fixed16(100);
                if (sat.raw != 32767) return 22;
                return 0;
            }
        `;
        const cppFile = path.join(tmpDir, 'test_cpp_fixed.cpp');
        const bin = path.join(tmpDir, 'test_cpp_fixed');
        fs.writeFileSync(cppFile, harness);
        const incCpp = path.join(rootDir, 'src', 'runtime', 'cpp');
        execFileSync('c++', ['-std=c++20', '-Wall', '-Wextra', '-Werror', `-I${incCpp}`, cppFile, '-o', bin], { stdio: 'pipe' });
        execFileSync(bin, [], { stdio: 'pipe' });
    });

    test('C++20 .as<T>() single dynamic_cast + array/slice [:] compact filter-cast', () => {
        const hzSrc = `
            class Enemy {
                hp: int32 = 10
            }
            class Bomber : Enemy {
                bombs: int32 = 3
            }
            testAsFilter(enemies: [Enemy]): int32 {
                single: Bomber = enemies[0].as<Bomber>()
                direct: [Bomber] = enemies.as<Bomber>()
                sliced: [Bomber] = enemies[:].as<Bomber>()
                if (single != null) { return 1 }
                return (direct.length() as int32) + (sliced.length() as int32)
            }
        `;
        const ast = parse(hzSrc);
        const sa = new SemanticAnalyzer();
        sa.analyze(ast, '<as-filter>');
        const cpp = new CppEmitter().emit(ast);
        assert(cpp.includes('dynamic_cast<Bomber*>'), `expected dynamic_cast<Bomber*> in:\n${cpp}`);
        assert(cpp.includes('Horizon::HorizonList<Bomber*> _hz_out;'), `expected compact filter lambda in:\n${cpp}`);
    });
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nPassed: ${passed} / ${total}`);
if (passed !== total) process.exit(1);
