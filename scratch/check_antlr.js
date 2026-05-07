import antlr4 from 'antlr4';
console.log('antlr4 keys:', Object.keys(antlr4));
if (antlr4.atn) console.log('antlr4.atn keys:', Object.keys(antlr4.atn));
else console.log('antlr4.atn is undefined');
