lexer grammar HorizonLexer;

// ─── Keywords ───────────────────────────────────────────────────────
LET         : 'let' ;
CONST       : 'const' ;
MUT         : 'mut' ;
FN          : 'fn' ;
RETURN      : 'return' ;
IF          : 'if' ;
ELSE        : 'else' ;
FOR         : 'for' ;
WHILE       : 'while' ;
BREAK       : 'break' ;
CONTINUE    : 'continue' ;
IMPORT      : 'import' ;
FROM        : 'from' ;
AS          : 'as' ;
MODULE      : 'module' ;
AWAIT       : 'await' ;
TRUE        : 'true' ;
FALSE       : 'false' ;
NULL_LIT    : 'null' ;
BEHAVIOR    : 'behavior' ;
EXCLUSIVE   : 'exclusive' ;
PARALLEL    : 'parallel' ;
GOTO        : 'goto' ;
NEW         : 'new' ;

// ─── Type keywords ─────────────────────────────────────────────────
INT8        : 'int8' ;
INT16       : 'int16' ;
INT32       : 'int32' ;
INT64       : 'int64' ;
UINT8       : 'uint8' ;
UINT16      : 'uint16' ;
UINT32      : 'uint32' ;
UINT64      : 'uint64' ;
FLOAT32     : 'float32' ;
FLOAT64     : 'float64' ;
COMPLEX32   : 'complex32' ;
COMPLEX64   : 'complex64' ;
QUAT32      : 'quat32' ;
QUAT64      : 'quat64' ;
STRING      : 'string' ;
BOOL        : 'bool' ;
CHAR        : 'char' ;
VOID        : 'void' ;
AUTO        : 'auto' ;
FUNCTION    : 'function' ;

// ─── Future keywords (reserved) ────────────────────────────────────
UNIT        : 'unit' ;
CONSTRUCTOR : 'constructor' ;
INTERFACE   : 'interface' ;
OVERRIDE    : 'override' ;
LOOP        : 'loop' ;
FUTURE      : 'Future' ;
STATE       : 'state' ;
ON          : 'on' ;
EMIT        : 'emit' ;
CHANNEL     : 'channel' ;
SUBSCRIBE   : 'subscribe' ;
PUBLISH     : 'publish' ;
CLASS       : 'class' ;
STRUCT      : 'struct' ;
ENUM        : 'enum' ;
MATCH       : 'match' ;
IN          : 'in' ;
INLET       : 'inlet' | 'intlet' ;
OUTLET      : 'outlet' ;
META        : 'meta' ;

// ─── Operators ──────────────────────────────────────────────────────
PLUS        : '+' ;
MINUS       : '-' ;
STAR        : '*' ;
SLASH       : '/' ;
PERCENT     : '%' ;
ASSIGN      : '=' ;
PLUS_ASSIGN : '+=' ;
MINUS_ASSIGN: '-=' ;
STAR_ASSIGN : '*=' ;
SLASH_ASSIGN: '/=' ;
AWAIT_ASSIGN: '.=' ;

INCREMENT   : '++' ;
DECREMENT   : '--' ;
EQ          : '==' ;
NEQ         : '!=' ;
LT          : '<' ;
GT          : '>' ;
LTE         : '<=' ;
GTE         : '>=' ;
AND         : '&&' ;
OR          : '||' ;
NOT         : '!' ;

// ─── Delimiters ─────────────────────────────────────────────────────
LPAREN      : '(' ;
RPAREN      : ')' ;
LBRACE      : '{' ;
RBRACE      : '}' ;
LBRACKET    : '[' ;
RBRACKET    : ']' ;
COMMA       : ',' ;
DOT         : '.' ;
COLON       : ':' ;
SEMI        : ';' ;
QUESTION    : '?' ;
HASH        : '#' ;
ARROW_LEFT  : '<-' ;
ARROW_RIGHT : '->' ;
CARET       : '^' ;
DOT_CARET   : '.^' ;

// ─── Literals ───────────────────────────────────────────────────────
INTEGER_LIT : DIGIT+ ;
FLOAT_LIT   : DIGIT+ '.' DIGIT+ ;
STRING_LIT  : '"' (~["\\\r\n] | '\\' .)* '"' ;
CHAR_LIT    : '\'' (~['\\\r\n] | '\\' .) '\'' ;
INTERP_STRING_LIT : '$"' ( ~["{\\\r\n] | '\\' . | '{' ~[}\r\n]* '}' )* '"' ;

// ─── Identifiers ───────────────────────────────────────────────────
IDENT       : LETTER (LETTER | DIGIT)* ;

// ─── Whitespace & newlines ──────────────────────────────────────────
// Newlines are significant (statement terminators)
NEWLINE     : ('\r'? '\n' | '\r') ;

// Line continuation: backslash followed by newline is skipped
LINE_CONT   : '\\' ('\r'? '\n' | '\r') -> skip ;

// Spaces and tabs are skipped (but not newlines)
WS          : [ \t]+ -> skip ;

// ─── Comments ───────────────────────────────────────────────────────
LINE_COMMENT  : '//' ~[\r\n]* -> skip ;
BLOCK_COMMENT : '/*' .*? '*/' -> skip ;

// ─── Fragments ──────────────────────────────────────────────────────
fragment DIGIT  : [0-9] ;
fragment LETTER : [a-zA-Z_] ;
