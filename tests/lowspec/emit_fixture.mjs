// Usage: node tests/lowspec/emit_fixture.mjs <file.hz> <manifest.json> <out.c>
import fs from 'fs';
import antlr4 from 'antlr4';
import HorizonLexer from '../../src/parser/HorizonLexer.js';
import HorizonParser from '../../src/parser/HorizonParser.js';
import { ASTBuilder } from '../../src/compiler/ASTBuilder.js';
import { preprocess } from '../../src/compiler/preprocessor.js';
import { emitC } from '../../src/targets/c/CEmitter.js';

const [file, manifestPath, out] = process.argv.slice(2);
const parser = new HorizonParser(new antlr4.CommonTokenStream(new HorizonLexer(
    new antlr4.InputStream(preprocess(fs.readFileSync(file, 'utf8'))))));
const ast = new ASTBuilder().visit(parser.program());
const c = emitC(ast, { manifest: JSON.parse(fs.readFileSync(manifestPath, 'utf8')), profile: 'lowspec' });
fs.writeFileSync(out, c);
for (const w of emitC.lastWarnings || []) console.error('warning:', w);
