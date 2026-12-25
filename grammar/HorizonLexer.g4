lexer grammar HorizonLexer;

// ─── Keywords ───────────────────────────────────────────────────────
LET         : 'let' ;
CONST       : 'const' ;
MUT         : 'mut' ;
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
EXPORT      : 'export' ;
MODULE      : 'module' ;
AWAIT       : 'await' ;
TRUE        : 'true' ;
FALSE       : 'false' ;
NULL_LIT    : 'null' ;
BEHAVIOR    : 'behavior' ;
EXCLUSIVE   : 'exclusive' ;
PARALLEL    : 'parallel' ;
CONCURRENT  : 'concurrent' ;
CFOR        : 'cfor' ;
CWHILE      : 'cwhile' ;
GOTO        : 'goto' ;
NEW         : 'new' ;
MOVE        : 'move' ;
SINGLETON   : 'singleton' ;
SUPER       : 'super' ;
DO          : 'do' ;
CATCH       : 'catch' ;
DEFER       : 'defer' ;
THROW       : 'throw' ;
ENTRY       : 'entry' ;
EXIT        : 'exit' ;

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
FIXED16     : 'fixed16' ;
FIXED32     : 'fixed32' ;
FIXED64     : 'fixed64' ;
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

// ─── Object / Actor / Dataflow keywords ─────────────────────────────
UNIT        : 'unit' ;
CLASS       : 'class' ;
STRUCT      : 'struct' ;
CONSTRUCTOR : 'constructor' ;
INTERFACE   : 'interface' ;
OVERRIDE    : 'override' ;
INHERIT     : 'inherit' ;
LOOP        : 'loop' ;
FUTURE      : 'Future' ;
STATE       : 'state' ;
ON          : 'on' ;
ENUM        : 'enum' ;
MATCH       : 'match' ;
IN          : 'in' ;
INLET       : 'inlet' ;
OUTLET      : 'outlet' ;
META        : 'meta' ;

// ─── Operators ──────────────────────────────────────────────────────
RANGE_INCL  : '..=' ;
RANGE_EXCL  : '..' ;
DOT_CARET   : '.^' ;
AWAIT_ASSIGN: '.=' ;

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

INCREMENT   : '++' ;
DECREMENT   : '--' ;
EQ          : '==' ;
NEQ         : '!=' ;
LTE         : '<=' ;
GTE         : '>=' ;
LT          : '<' ;
GT          : '>' ;
AND         : '&&' ;
OR          : '||' ;
PIPE        : '|' ;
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
AT          : '@' ;
ARROW_LEFT  : '<-' ;
ARROW_RIGHT : '->' ;
FAT_ARROW   : '=>' ;
CARET       : '^' ;

// ─── Literals ───────────────────────────────────────────────────────
HEX_LIT     : '0' [xX] [0-9a-fA-F]+ ;
FLOAT_LIT   : DIGIT+ '.' DIGIT+ ;
INTEGER_LIT : DIGIT+ ;
STRING_LIT  : '"' (~["\\\r\n] | '\\' .)* '"' ;
CHAR_LIT    : '\'' (~['\\\r\n] | '\\' .) '\'' ;
INTERP_STRING_LIT : '$"' ( ~["{\\\r\n] | '\\' . | '{' ~[}\r\n]* '}' )* '"' ;

// ─── Identifiers ───────────────────────────────────────────────────
IDENT       : LETTER (LETTER | DIGIT)* ;

// ─── Whitespace & newlines ──────────────────────────────────────────
NEWLINE     : ('\r'? '\n' | '\r') ;
LINE_CONT   : '\\' ('\r'? '\n' | '\r') -> skip ;
WS          : [ \t]+ -> skip ;

// ─── Comments ───────────────────────────────────────────────────────
LINE_COMMENT  : '//' ~[\r\n]* -> skip ;
BLOCK_COMMENT : '/*' .*? '*/' -> skip ;

// ─── Fragments ──────────────────────────────────────────────────────
fragment DIGIT  : [0-9] ;
fragment LETTER : [a-zA-Z_] ;
