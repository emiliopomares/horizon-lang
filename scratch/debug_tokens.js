import fs from 'fs';
import path from 'path';
import antlr4 from 'antlr4';
import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { preprocess } from '../src/compiler/preprocessor.js';

const filePath = 'scratch/repro.hz';
const raw = fs.readFileSync(filePath, 'utf8');
const input = preprocess(raw);
const chars = new antlr4.InputStream(input);
const lexer = new HorizonLexer(chars);
const tokens = new antlr4.CommonTokenStream(lexer);
tokens.fill();

console.log('Tokens for repro.hz:');
for (const t of tokens.tokens) {
    const typeName = t.type === -1 ? 'EOF' : HorizonLexer.ruleNames[t.type-1];
    console.log(`  [${t.line}:${t.column}] ${t.type} (${typeName}): "${t.text.replace(/\n/g, '\\n')}"`);
}
