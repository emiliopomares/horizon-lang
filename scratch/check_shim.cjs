const shim = require('../src/parser/antlr4_shim.cjs');
console.log('ATNDeserializer type:', typeof shim.atn.ATNDeserializer);
console.log('ATNDeserializer keys:', Object.keys(shim.atn.ATNDeserializer));
