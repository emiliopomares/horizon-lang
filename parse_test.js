import fs from 'fs';
import path from 'path';
import antlr4 from 'antlr4';
import HorizonLexer from './src/parser/HorizonLexer.js';
import HorizonParser from './src/parser/HorizonParser.js';
import { ASTBuilder } from './src/compiler/ASTBuilder.js';
import { preprocess } from './src/compiler/preprocessor.js';

const raw = fs.readFileSync('./tests/fixtures/broadcast_finder.hz', 'utf8');
const input = preprocess(raw);
const chars = new antlr4.InputStream(input);
const lexer = new HorizonLexer(chars);
const tokens = new antlr4.CommonTokenStream(lexer);
const parser = new HorizonParser(tokens);
const tree = parser.program();
const builder = new ASTBuilder();
const ast = builder.visit(tree);

console.log(JSON.stringify(ast, null, 2));
