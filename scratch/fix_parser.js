import fs from 'fs';

function fixFile(path, name) {
    if (!fs.existsSync(path)) return;
    let content = fs.readFileSync(path, 'utf8');
    // Replace require
    content = content.replace("var antlr4 = require('antlr4/index');", "import antlr4 from 'antlr4';");
    content = content.replace("var antlr4 = require('antlr4');", "import antlr4 from 'antlr4';");
    // Replace exports at the end
    const exportRegex = new RegExp(`exports\\.${name}\\s*=\\s*${name};`, 'g');
    content = content.replace(exportRegex, `export default ${name};`);
    fs.writeFileSync(path, content);
    console.log(`Fixed ${path}`);
}

fixFile('src/parser/HorizonLexer.js', 'HorizonLexer');
fixFile('src/parser/HorizonParser.js', 'HorizonParser');
