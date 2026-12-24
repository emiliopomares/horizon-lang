import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const cli = path.join(repoRoot, 'src', 'index.js');
const manifestPath = path.join(here, 'manifest.json');
const rtInclude = path.join(repoRoot, 'src', 'targets', 'c', 'runtime');

let passed = 0;
let total = 0;
function test(name, fn) {
    total++;
    try { fn(); passed++; console.log(`  ok   ${name}`); }
    catch (e) { console.log(`  FAIL ${name}: ${e.message}`); }
}

const hasClang = spawnSync('clang', ['--version'], { encoding: 'utf8' }).status === 0;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hz-lowspec-emit-'));

try {
    test('CLI emit-c --profile=lowspec with --header-out on positive_unit.hz', () => {
        const outC = path.join(tmpDir, 'positive_unit.c');
        const outH = path.join(tmpDir, 'positive_unit.h');
        const r = spawnSync('node', [
            cli, 'emit-c', '--profile=lowspec',
            path.join(here, 'positive_unit.hz'),
            '--plugin', manifestPath,
            '-o', outC,
            '--header-out', outH,
        ], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stdout}${r.stderr}`);
        if (!fs.existsSync(outC) || !fs.existsSync(outH)) throw new Error('missing .c or .h output');
        const cText = fs.readFileSync(outC, 'utf8');
        const hText = fs.readFileSync(outH, 'utf8');
        if (!cText.includes('#include "serpent_lowspec_api.h"')) throw new Error('missing api include in .c');
        if (!hText.includes('int8_t cells[16];')) throw new Error('missing fixed array field in .h');
        if (!hText.includes('void Counter_init(Counter* self);')) throw new Error('missing init proto in .h');
        if (!hText.includes('void Counter_run_tick(Counter* self);')) throw new Error('missing run_tick proto in .h');

        if (hasClang) {
            const outO = path.join(tmpDir, 'positive_unit.o');
            const cc = spawnSync('clang', [
                '-std=c99', '-Wall', '-Werror', '-c', outC,
                `-I${tmpDir}`, `-I${here}`, `-I${rtInclude}`,
                '-o', outO,
            ], { encoding: 'utf8' });
            if (cc.status !== 0) throw new Error(`clang failed: ${cc.stderr}`);
        }
    });

    test('end-to-end: 1D/2D fixed arrays, sub-unit, float32 hz_f32, waitForNextFrame & waitSeconds', () => {
        const hzPath = path.join(tmpDir, 'rich_unit.hz');
        const outC = path.join(tmpDir, 'rich_unit.c');
        const outH = path.join(tmpDir, 'rich_unit.h');
        const hzSource = `from Serpent import SerpentContext

unit SubCounter {
    count: int16 = 5

    +step(): int16 {
        count = count + 1
        return count
    }
}

unit RichUnit {
    grid: [[int16; 4]; 3]
    buf: [int8; 8]
    sub: SubCounter
    total: int32 = 0
    accum: float32 = 0.0
    ticks: int32 = 0

    +sumBuf(arr: [int8; 8]): int32 {
        s: int32 = 0
        for i in 0..8 {
            s = s + arr[i]
        }
        return s
    }

    +computeFixed(a: float32, b: float32): float32 {
        c: float32 = (a + b) * 2.0
        return c / 2.5
    }

    +run(ctx: SerpentContext) {
        localArr: [int8; 4]
        for r in 0..3 {
            for c in 0..4 {
                grid[r][c] = r * 10 + c
            }
        }
        for i in 0..8 {
            buf[i] = i + 1
        }
        localArr[0] = 7
        total = sumBuf(buf) + localArr[0] + sub.step() + grid[2][3]

        dt: float32 = ctx.waitForNextFrame()
        accum = accum + dt
        ticks = ticks + 1
        ctx.audio.playNote("lead", 60, 0.5)
        ctx.canvas.fillRect(0, 0, 16, 16, 255)
        ctx.waitSeconds(0.05).get()
        ticks = ticks + 10
        accum = computeFixed(1.5, 2.25)
    }
}
`;
        fs.writeFileSync(hzPath, hzSource);

        const r = spawnSync('node', [
            cli, 'emit-c', '--profile=lowspec', hzPath,
            '--plugin', manifestPath,
            '-o', outC,
            '--header-out', outH,
        ], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`emit-c failed (${r.status}): ${r.stdout}${r.stderr}`);
        if (!r.stderr.includes('LOWSPEC_W_FLOAT_EMULATED')) {
            throw new Error(`expected LOWSPEC_W_FLOAT_EMULATED warning, got: ${r.stderr}`);
        }

        if (hasClang) {
            const harnessC = path.join(tmpDir, 'harness.c');
            const bin = path.join(tmpDir, 'harness_bin');
            fs.writeFileSync(harnessC, `
#include <stdio.h>
#include <stdlib.h>
#include "rich_unit.h"

static int g_notes = 0;
static int g_rects = 0;

void Serpent_Canvas2D_begin(int16_t w, int16_t h) { (void)w; (void)h; }
void Serpent_Canvas2D_clear(int32_t rgba) { (void)rgba; }
void Serpent_Canvas2D_fillRect(int16_t x, int16_t y, int16_t w, int16_t h, int32_t rgba) { (void)x; (void)y; (void)w; (void)h; (void)rgba; g_rects++; }
void Serpent_Canvas2D_drawText(int16_t x, int16_t y, const char *text, int32_t rgba, int16_t scale) { (void)x; (void)y; (void)text; (void)rgba; (void)scale; }
void Serpent_Canvas2D_drawInt(int16_t x, int16_t y, int32_t value, int32_t rgba, int16_t scale) { (void)x; (void)y; (void)value; (void)rgba; (void)scale; }
void Serpent_Canvas2D_present(void) {}
void Serpent_AudioControl_playNote(const char *patch, int32_t midi, hz_f32 vol) { (void)patch; (void)midi; (void)vol; g_notes++; }
bool Serpent_InputControl_rawButton(const char *name) { (void)name; return false; }
bool Serpent_InputControl_action(const char *name) { (void)name; return false; }
hz_f32 Serpent_InputControl_axis(const char *name) { (void)name; return 0; }
int32_t Serpent_Context_randomInt(int32_t lo, int32_t hi) { (void)hi; return lo; }
void Serpent_Context_log(const char *msg) { (void)msg; }
void Serpent_Context_warn(const char *msg) { (void)msg; }
/* 1/60 s in 16.16 fixed point (~1092) */
hz_f32 Serpent_Time_frameDtFixed(void) { return 1092; }

int main(void) {
    RichUnit u;
    RichUnit_init(&u);
    if (u.sub.count != 5) { fprintf(stderr, "sub.count=%d\\n", u.sub.count); return 1; }

    /* Tick 1: initializes arrays, computes total, suspends at waitForNextFrame */
    RichUnit_run_tick(&u);
    /* sumBuf(1..8)=36, localArr[0]=7, sub.step()=6, grid[2][3]=23 => 72 */
    if (u.total != 72) { fprintf(stderr, "total=%d (expected 72)\\n", (int)u.total); return 2; }
    if (u.ticks != 0) { fprintf(stderr, "ticks=%d (expected 0)\\n", (int)u.ticks); return 3; }

    /* Tick 2: resumes after waitForNextFrame, sets waitSeconds(0.05) => ceil(3277 / 1092) = 4 frames */
    RichUnit_run_tick(&u);
    if (u.ticks != 1) { fprintf(stderr, "ticks=%d (expected 1)\\n", (int)u.ticks); return 4; }
    if (u.accum != 1092) { fprintf(stderr, "accum=%d (expected 1092)\\n", (int)u.accum); return 5; }
    if (g_notes != 1 || g_rects != 1) { fprintf(stderr, "notes=%d rects=%d\\n", g_notes, g_rects); return 6; }

    /* Ticks 3, 4, 5: still waiting on waitSeconds countdown (4 frames total) */
    RichUnit_run_tick(&u);
    RichUnit_run_tick(&u);
    RichUnit_run_tick(&u);
    if (u.ticks != 1) { fprintf(stderr, "ticks=%d (expected 1 during wait)\\n", (int)u.ticks); return 7; }

    /* Tick 6: waitSeconds finishes, ticks += 10, accum = ((1.5 + 2.25) * 2.0) / 2.5 = 3.0 */
    RichUnit_run_tick(&u);
    if (u.ticks != 11) { fprintf(stderr, "ticks=%d (expected 11)\\n", (int)u.ticks); return 8; }
    if (hz_f32_to_int(u.accum) != 3) { fprintf(stderr, "accum_int=%d (expected 3)\\n", (int)hz_f32_to_int(u.accum)); return 9; }

    /* Extra tick after completion is a safe no-op */
    RichUnit_run_tick(&u);
    if (u.ticks != 11) { fprintf(stderr, "ticks=%d after completion\\n", (int)u.ticks); return 10; }
    return 0;
}
`);
            const cc = spawnSync('clang', [
                '-std=c99', '-Wall', '-Werror', outC, harnessC,
                `-I${tmpDir}`, `-I${here}`, `-I${rtInclude}`,
                '-o', bin,
            ], { encoding: 'utf8' });
            if (cc.status !== 0) throw new Error(`clang build failed: ${cc.stderr}`);
            const run = spawnSync(bin, [], { encoding: 'utf8' });
            if (run.status !== 0) throw new Error(`harness failed (${run.status}): ${run.stderr}`);
        }
    });
    test('generic manifest handle lowering: getComponent<T>() -> int16_t & Serpent_<T>_<method>(h, ...)', async () => {
        const antlr4 = (await import('antlr4')).default;
        const HorizonLexer = (await import(path.join(repoRoot, 'src', 'parser', 'HorizonLexer.js'))).default;
        const HorizonParser = (await import(path.join(repoRoot, 'src', 'parser', 'HorizonParser.js'))).default;
        const { ASTBuilder } = await import(path.join(repoRoot, 'src', 'compiler', 'ASTBuilder.js'));
        const { preprocess } = await import(path.join(repoRoot, 'src', 'compiler', 'preprocessor.js'));
        const { emitC } = await import(path.join(repoRoot, 'src', 'targets', 'c', 'CEmitter.js'));

        const customManifest = {
            namespace: 'Serpent',
            types: { CustomRig: 'Serpent::CustomRig' },
            symbols: {
                SerpentContext: {
                    type: 'Struct',
                    methods: {
                        getComponent: { returnType: 'T' },
                        setPosition: { returnType: 'void' },
                        waitForNextFrame: { returnType: 'float32' },
                    },
                },
                CustomRig: {
                    type: 'Struct',
                    methods: {
                        setString: { returnType: 'void' },
                        isInState: { returnType: 'bool' },
                    },
                },
            },
        };
        const hzSource = `from Serpent import SerpentContext, CustomRig
unit RigDriver {
    +checkState(r: CustomRig): uint8 {
        if (r.isInState("Active")) {
            return 1
        }
        return 0
    }
    +run(ctx: SerpentContext) {
        rig: CustomRig = ctx.getComponent<CustomRig>()
        rig.setString("dir", "left")
        ctx.setPosition("Actor", 4.0, -8.0)
        flag: uint8 = this.checkState(rig)
        ctx.waitForNextFrame()
    }
}
`;
        const parser = new HorizonParser(new antlr4.CommonTokenStream(new HorizonLexer(new antlr4.InputStream(preprocess(hzSource)))));
        const ast = new ASTBuilder().visit(parser.program());
        const out = emitC(ast, { manifest: customManifest, profile: 'lowspec', headerOut: 'rig_driver.h' });
        if (!out.header.includes('int16_t r_rig;')) throw new Error(`missing int16_t handle field:\n${out.header}`);
        if (!out.header.includes('uint8_t RigDriver_checkState(RigDriver* self, int16_t r);')) {
            throw new Error(`missing int16_t handle param:\n${out.header}`);
        }
        if (!out.source.includes('self->r_rig = Serpent_Context_getComponent_CustomRig();')) {
            throw new Error(`missing generic getComponent lowering:\n${out.source}`);
        }
        if (!out.source.includes('Serpent_CustomRig_setString(self->r_rig, "dir", "left");')) {
            throw new Error(`missing handle method lowering:\n${out.source}`);
        }
        if (!out.source.includes('Serpent_CustomRig_isInState(r, "Active")')) {
            throw new Error(`missing handle param method lowering:\n${out.source}`);
        }
        if (!out.source.includes('Serpent_Context_setPosition("Actor",')) {
            throw new Error(`missing setPosition lowering:\n${out.source}`);
        }
    });
} finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nPassed: ${passed} / ${total}`);
if (passed !== total) process.exit(1);
