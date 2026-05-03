import { parse } from '../src/compiler/index.js';
import fs from 'fs';
const code = fs.readFileSync('../tests/fixtures/poll_network.hz', 'utf8');
const ast = parse(code);
console.log(JSON.stringify(ast, null, 2));
