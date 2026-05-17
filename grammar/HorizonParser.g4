parser grammar HorizonParser;

options { tokenVocab = HorizonLexer; }

// ─── Program ────────────────────────────────────────────────────────
program
    : nl* (metaBlock nl+)? (statement (nl+ statement)*)? nl* EOF
    ;

// Helper: one or more newlines
nl  : NEWLINE ;

// ─── Statements ─────────────────────────────────────────────────────
statement
    : declaration                                   # StmtDeclaration
    | assignment                                    # StmtAssignment
    | moduleDecl                                    # StmtModuleDecl
    | importStmt                                    # StmtImport
    | unitDecl                                      # StmtUnitDecl
    | interfaceDecl                                 # StmtInterfaceDecl
    | returnStmt                                    # StmtReturn
    | GOTO qualifiedName                            # StmtGoto
    | expression QUESTION GOTO qualifiedName        # StmtGuardGoto
    | loopStmt                                      # StmtLoop
    | whileStmt                                     # StmtWhile
    | forStmt                                       # StmtFor
    | ifStmt                                        # StmtIf
    | BREAK                                         # StmtBreak
    | CONTINUE                                      # StmtContinue
    | expression (ARROW_LEFT | ARROW_RIGHT) expression     # StmtConnection
    | expression CARET IDENT LPAREN argumentList? RPAREN           # StmtNotify
    | IDENT DOT STAR CARET IDENT LPAREN argumentList? RPAREN       # StmtBroadcast
    | expression DOT_CARET IDENT LPAREN argumentList? RPAREN       # StmtRequest
    | expression                                           # StmtExpression
    ;

metaBlock
    : HASH META ASSIGN LBRACE nl* metaItem (nl* COMMA nl* metaItem)* nl* RBRACE
    ;

metaItem
    : IDENT ASSIGN expression
    ;

// ─── Declarations ───────────────────────────────────────────────────
declaration
    : LET MUT? IDENT (COLON type)? ASSIGN expression       # LetDeclaration
    | CONST IDENT (COLON type)? ASSIGN expression          # ConstDeclaration
    | (visibility? (INLET | OUTLET)?) IDENT COLON type (ASSIGN | AWAIT_ASSIGN) expression  # TypedDeclaration
    | (visibility? (INLET | OUTLET)?) IDENT COLON type                                     # UninitializedDeclaration
    | IDENT AWAIT_ASSIGN expression                        # UntypedAwaitDeclaration
    ;

// ─── Return Statement ───────────────────────────────────────────────
returnStmt
    : RETURN expression?
    ;

// ─── Unit and Interface Declaration ──────────────────────────────────
unitDecl
    : UNIT IDENT (LT IDENT (COMMA IDENT)* GT)? (COLON IDENT (COMMA IDENT)*)? LBRACE nl* (unitBodyElement nl*)* RBRACE
    ;

interfaceDecl
    : INTERFACE IDENT LBRACE nl* (interfaceMethodDecl nl*)* RBRACE
    ;

interfaceMethodDecl
    : visibility? IDENT LPAREN parameterList? RPAREN (COLON type)?
    ;

unitBodyElement
    : behaviorDecl
    | methodDecl
    | statement
    ;

behaviorDecl
    : BEHAVIOR (COLON (EXCLUSIVE | PARALLEL)?)? LBRACE nl* (behaviorStmt nl*)* RBRACE
    ;

behaviorStmt
    : namedBlockDecl
    | statement
    ;

namedBlockDecl
    : IDENT COLON (EXCLUSIVE | PARALLEL)? LBRACE nl* (behaviorStmt nl*)* RBRACE
    ;

loopStmt
    : LOOP LBRACE nl* (statement nl*)* RBRACE
    ;

ifStmt
    : IF LPAREN expression RPAREN LBRACE nl* (statement nl*)* RBRACE (nl* ELSE (ifStmt | LBRACE nl* (statement nl*)* RBRACE))?
    ;

whileStmt
    : WHILE LPAREN expression RPAREN LBRACE nl* (statement nl*)* RBRACE
    ;

forStmt
    : PARALLEL? FOR LPAREN (declaration | assignment | expression)? SEMI expression? SEMI (assignment | expression)? RPAREN LBRACE nl* (statement nl*)* RBRACE # StmtForC
    | PARALLEL? FOR IDENT IN expression LBRACE nl* (statement nl*)* RBRACE # StmtForIn
    ;

methodDecl
    : visibility? OVERRIDE? IDENT LPAREN parameterList? RPAREN (COLON type)? (LBRACE nl* (statement nl*)* RBRACE | ASSIGN expression)
    | visibility? CONSTRUCTOR LPAREN parameterList? RPAREN LBRACE nl* (statement nl*)* RBRACE
    ;

visibility
    : PLUS
    | MINUS
    ;

parameterList
    : parameter (COMMA parameter)*
    ;

parameter
    : IDENT COLON type
    ;

// ─── Assignment ─────────────────────────────────────────────────────
assignment
    : expression assignOp expression    # AssignExpr
    ;

indexAccess
    : expression LBRACKET expression RBRACKET
    ;

assignOp
    : ASSIGN
    | PLUS_ASSIGN
    | MINUS_ASSIGN
    | STAR_ASSIGN
    | SLASH_ASSIGN
    ;

// ─── Module Declaration ─────────────────────────────────────────────
moduleDecl
    : MODULE qualifiedName                                  # ModuleDeclRule
    ;

// ─── Imports ────────────────────────────────────────────────────────
importStmt
    : IMPORT IDENT                                         # SimpleImport
    | IMPORT LBRACE importList RBRACE FROM IDENT           # DestructuredImport
    | FROM qualifiedName IMPORT importList                 # FromImport
    | FROM qualifiedName IMPORT IDENT                      # FromSimpleImport
    ;

importList
    : importItem (COMMA importItem)*
    ;

importItem
    : IDENT (AS IDENT)?
    ;

// ─── Expressions ────────────────────────────────────────────────────
expression
    : LPAREN expression RPAREN                             # ParenExpr
    | expression DOT IDENT                                 # MemberAccessExpr
    | expression LPAREN argumentList? RPAREN               # FunctionCallExpr
    | qualifiedName (INCREMENT | DECREMENT)                # UpdateExpr
    | AWAIT expression                                     # AwaitExpr
    | AWAIT_ASSIGN expression                              # AwaitAssignExpr
    | AWAIT LBRACE nl* expression (nl+ expression)* nl* RBRACE # AwaitParallelExpr
    | expression LBRACKET expression RBRACKET              # IndexAccessExpr
    | LBRACKET (expression (COMMA expression)*)? RBRACKET   # ListLiteral
    | LBRACE (expression COLON expression (COMMA expression COLON expression)*)? RBRACE # DictLiteral
    | (MINUS | NOT) expression                             # UnaryExpr
    | expression (STAR | SLASH | PERCENT) expression       # MulDivExpr
    | expression (PLUS | MINUS) expression                 # AddSubExpr
    | expression (LT | LTE | GT | GTE) expression          # ComparisonExpr
    | expression (EQ | NEQ) expression                     # EqualityExpr
    | expression AND expression                            # LogicalAndExpr
    | expression OR expression                             # LogicalOrExpr
    | INTEGER_LIT                                          # IntLitExpr
    | FLOAT_LIT                                            # FloatLitExpr
    | STRING_LIT                                           # StringLitExpr
    | INTERP_STRING_LIT                                    # InterpStringLitExpr
    | TRUE                                                 # TrueLitExpr
    | FALSE                                                # FalseLitExpr
    | NULL_LIT                                             # NullLitExpr
    | VOID                                                 # VoidLitExpr
    | CHAR_LIT                                             # CharLitExpr
    | NEW type LPAREN argumentList? RPAREN                                             # NewExpr
    | LPAREN parameterList? RPAREN (ARROW_RIGHT type)? LBRACE nl* (statement nl*)* RBRACE # LambdaExpression
    | LPAREN IDENT (COMMA IDENT)* RPAREN LBRACE nl* (statement nl*)* RBRACE # UntypedLambdaExpression
    | qualifiedName                                        # QualifiedNameExpr
    ;

argumentList
    : argument (COMMA argument)*
    ;

argumentName
    : IDENT
    | FROM
    ;

argument
    : (argumentName ASSIGN)? expression
    ;

// ─── Qualified name (for member access in assignments) ──────────────
qualifiedName
    : IDENT (DOT IDENT)*
    ;

// ─── Types ──────────────────────────────────────────────────────────
type
    : INT8                                                 # Int8Type
    | INT16                                                # Int16Type
    | INT32                                                # Int32Type
    | INT64                                                # Int64Type
    | UINT8                                                # Uint8Type
    | UINT16                                               # Uint16Type
    | UINT32                                               # Uint32Type
    | UINT64                                               # Uint64Type
    | FLOAT32                                              # Float32Type
    | FLOAT64                                              # Float64Type
    | COMPLEX32                                            # Complex32Type
    | COMPLEX64                                            # Complex64Type
    | QUAT32                                               # Quat32Type
    | QUAT64                                               # Quat64Type
    | STRING                                               # StringType
    | BOOL                                                 # BoolType
    | CHAR                                                 # CharType
    | VOID                                                 # VoidType
    | AUTO                                                 # AutoType
    | FUTURE LT type GT                                    # FutureType
    | LBRACKET type RBRACKET                                # ListType
    | LBRACE type COMMA type RBRACE                        # DictType
    | INLET type                                            # InletType
    | OUTLET type                                           # OutletType
    | IDENT (LT type (COMMA type)* GT)?                    # NamedType
    | FUNCTION LT (type (COMMA type)*)? GT (ARROW_RIGHT type)? # TypeFunction
    ;
