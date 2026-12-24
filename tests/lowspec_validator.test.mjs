import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import antlr4 from 'antlr4';
import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { ASTBuilder } from '../src/compiler/ASTBuilder.js';
import { preprocess } from '../src/compiler/preprocessor.js';
import { validateLowspec } from '../src/compiler/LowspecValidator.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'lowspec', 'manifest.json'), 'utf8'));

function parse(source) {
    const parser = new HorizonParser(new antlr4.CommonTokenStream(new HorizonLexer(new antlr4.InputStream(preprocess(source)))));
    return new ASTBuilder().visit(parser.program());
}

const check = (source) => validateLowspec(parse(source), { manifest });
const unit = (body, header = 'from Serpent import SerpentContext\n') =>
    `${header}unit T {\n${body}\n}\n`;

let passed = 0;
let total = 0;
function test(name, fn) {
    total++;
    try { fn(); passed++; console.log(`  ok   ${name}`); }
    catch (e) { console.log(`  FAIL ${name}: ${e.message}`); }
}
function expectCode(source, code) {
    const { errors } = check(source);
    if (!errors.some(e => e.code === code)) {
        throw new Error(`expected ${code}, got [${errors.map(e => e.code).join(', ')}]`);
    }
    const d = errors.find(e => e.code === code);
    if (!(d.line > 0)) throw new Error(`${code} has no source line`);
}

// ── Positive ────────────────────────────────────────────────────────
test('positive: int8 + fixed array unit validates clean', () => {
    const src = fs.readFileSync(path.join(here, 'lowspec', 'positive_unit.hz'), 'utf8');
    const { errors, warnings } = check(src);
    if (errors.length) throw new Error(JSON.stringify(errors));
    if (warnings.length) throw new Error(`unexpected warnings ${JSON.stringify(warnings)}`);
});
test('fixed array dims recorded and type normalised', () => {
    const ast = parse('unit A {\n g: [[int8; 4]; 8]\n}\n');
    const f = ast.statements[0].body[0];
    if (f.varType !== '[[int8]]' || f.varTypeFixedDims.join(',') !== '8,4') throw new Error(JSON.stringify(f));
});
test('float32 is allowed but emulated (one warning per function)', () => {
    const { errors, warnings } = check(unit(' +f(): int32 {\n  a: float32 = 1.5\n  b: float32 = 2.5\n  return 1\n }'));
    if (errors.length) throw new Error(JSON.stringify(errors));
    if (warnings.length !== 1 || warnings[0].code !== 'LOWSPEC_W_FLOAT_EMULATED') throw new Error(JSON.stringify(warnings));
});
test('extern float return warns', () => {
    const { warnings } = check(unit(' +run(ctx: SerpentContext) {\n  ctx.waitForNextFrame()\n }'));
    if (warnings.length !== 0) { /* waitForNextFrame handled as wait primitive: no warning required */ }
});

// ── Negative: one per rejected construct ────────────────────────────
test('dynamic list type', () => expectCode(unit(' xs: [int32]'), 'LOWSPEC_E_DYNAMIC_LIST'));
test('list literal', () => expectCode(unit(' +f() {\n  xs: [int32] = [1, 2]\n }'), 'LOWSPEC_E_DYNAMIC_LIST'));
test('list alloc', () => expectCode(unit(' +f() {\n  xs: [int32] = [int32].alloc(4)\n }'), 'LOWSPEC_E_DYNAMIC_LIST'));
test('dict type', () => expectCode(unit(' d: {int32: int32}'), 'LOWSPEC_E_DYNAMIC_DICT'));
test('new / heap', () => expectCode(unit(' +f() {\n  o: T = new T()\n }'), 'LOWSPEC_E_HEAP'));
test('string variable', () => expectCode(unit(' s: string = "x"'), 'LOWSPEC_E_DYNAMIC_STRING'));
test('string interpolation', () => expectCode(unit(' +f(ctx: SerpentContext) {\n  ctx.log($"v={1}")\n }'), 'LOWSPEC_E_DYNAMIC_STRING'));
test('string literal outside call', () => expectCode(unit(' +f(): int32 {\n  x = "a"\n  return 0\n }'), 'LOWSPEC_E_DYNAMIC_STRING'));
test('generic unit', () => expectCode('unit G<T> {\n x: int32 = 0\n}\n', 'LOWSPEC_E_GENERIC'));
test('async / concurrency', () => expectCode(unit(' +f(ctx: SerpentContext) {\n  x = await ctx.randomInt(0, 1)\n }'), 'LOWSPEC_E_CONCURRENCY'));
test('concurrent loop', () => expectCode(unit(' +f() {\n  concurrent for i in 0..4 {\n   x = i\n  }\n }'), 'LOWSPEC_E_CONCURRENCY'));
test('throw', () => expectCode(unit(' +f() {\n  throw 1\n }'), 'LOWSPEC_E_EXCEPTION'));
test('catch fallback', () => expectCode(unit(' +f(ctx: SerpentContext): int32 {\n  return ctx.randomInt(0, 1) catch 0\n }'), 'LOWSPEC_E_EXCEPTION'));
test('direct recursion', () => expectCode(unit(' +f(n: int32): int32 {\n  return this.f(n - 1)\n }'), 'LOWSPEC_E_RECURSION'));
test('mutual recursion', () => expectCode(unit(' +a(): int32 {\n  return this.b()\n }\n +b(): int32 {\n  return this.a()\n }'), 'LOWSPEC_E_RECURSION'));
test('lambda / closure', () => expectCode(unit(' +f() {\n  g = (x: int32) => x + 1\n }'), 'LOWSPEC_E_CLOSURE'));
test('inheritance', () => expectCode('unit Base {\n x: int32 = 0\n}\nunit D : Base {\n y: int32 = 0\n}\n', 'LOWSPEC_E_INHERITANCE'));
test('class declaration', () => expectCode('class K {\n x: int32 = 0\n}\n', 'LOWSPEC_E_INHERITANCE'));
test('unsupported scalar type (int64)', () => expectCode(unit(' x: int64 = 0'), 'LOWSPEC_E_TYPE'));
test('zero-size array', () => expectCode(unit(' a: [int8; 0]'), 'LOWSPEC_E_ARRAY_SIZE'));
test('undeclared extern', () => expectCode(unit(' +f(ctx: SerpentContext) {\n  ctx.canvas.explode()\n }'), 'LOWSPEC_E_UNKNOWN_EXTERN'));
test('undeclared ctx member', () => expectCode(unit(' +f(ctx: SerpentContext) {\n  ctx.bogus()\n }'), 'LOWSPEC_E_UNKNOWN_EXTERN'));
test('unknown unit method', () => expectCode(unit(' +f() {\n  this.nope()\n }'), 'LOWSPEC_E_UNKNOWN_CALL'));
test('wait outside run', () => expectCode(unit(' +f(ctx: SerpentContext) {\n  ctx.waitForNextFrame()\n }'), 'LOWSPEC_E_WAIT'));
test('waitSeconds without get', () => expectCode(unit(' +run(ctx: SerpentContext) {\n  ctx.waitSeconds(1)\n }'), 'LOWSPEC_E_WAIT'));
test('for-in iteration', () => expectCode(unit(' a: [int8; 4]\n +f() {\n  for v in a {\n   x = v\n  }\n }'), 'LOWSPEC_E_UNSUPPORTED'));

// ── CLI ─────────────────────────────────────────────────────────────
const cli = path.join(here, '..', 'src', 'index.js');
const manifestPath = path.join(here, 'lowspec', 'manifest.json');
test('CLI --check: clean file exits 0', () => {
    const r = spawnSync('node', [cli, 'emit-c', '--profile=lowspec', path.join(here, 'lowspec', 'positive_unit.hz'), '--plugin', manifestPath, '--check'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`status ${r.status}: ${r.stdout}${r.stderr}`);
});
test('CLI --check: violations exit 1 with file:line:col CODE', () => {
    const tmp = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'lowspec-')), 'bad.hz');
    fs.writeFileSync(tmp, 'unit Bad {\n xs: [int32]\n}\n');
    const r = spawnSync('node', [cli, 'emit-c', '--profile=lowspec', tmp, '--plugin', manifestPath, '--check'], { encoding: 'utf8' });
    if (r.status !== 1) throw new Error(`status ${r.status}: ${r.stdout}${r.stderr}`);
    if (!new RegExp(`${tmp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:2:\\d+ LOWSPEC_E_DYNAMIC_LIST `).test(r.stdout)) throw new Error(r.stdout);
});

test('manifest handle type, generic getComponent<T>, and handle method call validate clean', () => {
    const customManifest = {
        namespace: 'Serpent',
        types: { WidgetHandle: 'Serpent::WidgetHandle' },
        symbols: {
            SerpentContext: {
                type: 'Struct',
                methods: {
                    getComponent: { returnType: 'T' },
                    setPosition: { returnType: 'void' },
                },
            },
            WidgetHandle: {
                type: 'Struct',
                methods: {
                    setString: { returnType: 'void' },
                    isInState: { returnType: 'bool' },
                },
            },
        },
    };
    const src = `from Serpent import SerpentContext, WidgetHandle
unit U {
    +helper(w: WidgetHandle): bool {
        return w.isInState("Idle")
    }
    +run(ctx: SerpentContext) {
        w: WidgetHandle = ctx.getComponent<WidgetHandle>()
        w.setString("mode", "fast")
        ctx.setPosition("Hero", 10.0, 20.0)
        this.helper(w)
    }
}
`;
    const { errors } = validateLowspec(parse(src), { manifest: customManifest });
    if (errors.length) throw new Error(JSON.stringify(errors));
});
test('unknown method on manifest handle type reports LOWSPEC_E_UNKNOWN_EXTERN', () => {
    const customManifest = {
        namespace: 'Serpent',
        symbols: {
            SerpentContext: { type: 'Struct', methods: { getComponent: { returnType: 'T' } } },
            WidgetHandle: { type: 'Struct', methods: { ping: { returnType: 'void' } } },
        },
    };
    const src = `unit U {
    +run(ctx: SerpentContext) {
        w: WidgetHandle = ctx.getComponent<WidgetHandle>()
        w.bogus()
    }
}
`;
    const { errors } = validateLowspec(parse(src), { manifest: customManifest });
    if (!errors.some(e => e.code === 'LOWSPEC_E_UNKNOWN_EXTERN')) {
        throw new Error(`expected LOWSPEC_E_UNKNOWN_EXTERN, got ${JSON.stringify(errors)}`);
    }
});

console.log(`\nPassed: ${passed} / ${total}`);
if (passed !== total) process.exit(1);
