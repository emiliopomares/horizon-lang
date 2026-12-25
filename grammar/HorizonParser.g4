parser grammar HorizonParser;

options { tokenVocab = HorizonLexer; }

// ─── Program ────────────────────────────────────────────────────────
program
    : nl* (metaBlock nl+)? (statement (nl+ statement)*)? nl* EOF
    ;

nl  : NEWLINE ;

// ─── Decorators ─────────────────────────────────────────────────────
decoratorName
    : IDENT
    | PARALLEL
    ;

decorator
    : AT decoratorName affinitySpec? (LPAREN argumentList? RPAREN)?
    ;

// ─── Statements ─────────────────────────────────────────────────────
statement
    : declaration                                           # StmtDeclaration
    | assignment                                            # StmtAssignment
    | moduleDecl                                            # StmtModuleDecl
    | importStmt                                            # StmtImport
    | fnDecl                                                # StmtFnDecl
    | structDecl                                            # StmtStructDecl
    | classDecl                                             # StmtClassDecl
    | unitDecl                                              # StmtUnitDecl
    | interfaceDecl                                         # StmtInterfaceDecl
    | doStmt                                                # StmtDo
    | (decorator nl*)+ LBRACE nl* (statement nl*)* RBRACE   # StmtDecoratedBlock
    | catchClause                                           # StmtCatch
    | deferStmt                                             # StmtDefer
    | throwStmt                                             # StmtThrow
    | superCallStmt                                         # StmtSuper
    | returnStmt                                            # StmtReturn
    | GOTO qualifiedName                                    # StmtGoto
    | cond=expression QUESTION thenStmt=statement (COLON elseStmt=statement)? # StmtGuard
    | loopStmt                                              # StmtLoop
    | whileStmt                                             # StmtWhile
    | forStmt                                               # StmtFor
    | ifStmt                                                # StmtIf
    | matchExpr                                             # StmtMatch
    | BREAK                                                 # StmtBreak
    | CONTINUE                                              # StmtContinue
    | pipeNode ((ARROW_LEFT | ARROW_RIGHT) pipeNode)+         # StmtConnection
    | expression CARET IDENT LPAREN argumentList? RPAREN    # StmtNotify
    | IDENT DOT STAR CARET IDENT LPAREN argumentList? RPAREN # StmtBroadcast
    | expression                                            # StmtExpression
    ;

pipeNode
    : expression (COLON pipePort)?
    ;

pipePort
    : IDENT (LBRACKET expression RBRACKET)?
    ;

matchExpr
    : MATCH expression LBRACE nl* (matchArm (COMMA? nl+ | COMMA nl*))* matchArm? nl* RBRACE
    ;

matchArm
    : matchPattern (IF guard=expression)? FAT_ARROW (LBRACE nl* (statement nl*)* RBRACE | armStmt=statement)
    ;

matchPattern
    : matchAtom (PIPE matchAtom)*
    ;

matchAtom
    : IDENT COLON type                                       # MatchTypePattern
    | start=matchLit (RANGE_EXCL | RANGE_INCL) end=matchLit  # MatchRangePattern
    | matchLit                                               # MatchLiteralPattern
    | IDENT                                                  # MatchIdentPattern
    ;

matchLit
    : MINUS? INTEGER_LIT
    | MINUS? FLOAT_LIT
    | HEX_LIT
    | STRING_LIT
    | CHAR_LIT
    | TRUE
    | FALSE
    | NULL_LIT
    ;

metaBlock
    : HASH META ASSIGN LBRACE nl* metaItem (nl* COMMA nl* metaItem)* nl* RBRACE
    ;

metaItem
    : IDENT ASSIGN expression
    ;

// ─── Blocks & Error Catching ────────────────────────────────────────
catchClause
    : CATCH LPAREN (IDENT COLON)? type RPAREN LBRACE nl* (statement nl*)* RBRACE
    ;

blockWithCatch
    : LBRACE nl* (statement nl*)* RBRACE
    ;

doStmt
    : DO blockWithCatch (nl* catchClause)*
    ;

deferStmt
    : DEFER LBRACE nl* (statement nl*)* RBRACE
    | DEFER statement
    ;

throwStmt
    : THROW expression
    ;

superCallStmt
    : SUPER LPAREN argumentList? RPAREN
    ;

// ─── Declarations ───────────────────────────────────────────────────
destructParam
    : IDENT (COLON type)?
    ;

declaration
    : LET MUT? IDENT (COLON type)? (ASSIGN | AWAIT_ASSIGN) expression                      # LetDeclaration
    | CONST IDENT (COLON type)? ASSIGN expression                                          # ConstDeclaration
    | (LET MUT?)? LPAREN destructParam (COMMA destructParam)+ RPAREN (ASSIGN | AWAIT_ASSIGN) expression # DestructuringDecl
    | (decorator nl*)* (visibility? INHERIT? (INLET | OUTLET)?) IDENT COLON type (ASSIGN | AWAIT_ASSIGN) expression  # TypedDeclaration
    | (decorator nl*)* (visibility? INHERIT? (INLET | OUTLET)?) IDENT COLON type                                     # UninitializedDeclaration
    ;

// ─── Return Statement ───────────────────────────────────────────────
returnStmt
    : RETURN expression?
    ;

// ─── Top-Level Functions ────────────────────────────────────────────
genericParams
    : LT genericParam (COMMA genericParam)* GT
    ;

genericParam
    : IDENT (COLON type)?
    ;

baseTypeList
    : type (COMMA type)*
    ;

fnDecl
    : (decorator nl*)* EXPORT? IDENT genericParams? LPAREN parameterList? RPAREN (COLON type)? (LBRACKET guard=expression RBRACKET)? blockWithCatch
    ;

// ─── Struct, Class, Unit, and Interface Declarations ────────────────
structDecl
    : EXPORT? STRUCT IDENT genericParams? LBRACE nl* (structMember nl*)* RBRACE
    ;

structMember
    : IDENT COLON type (ASSIGN expression)? COMMA?
    ;

classDecl
    : EXPORT? CLASS IDENT genericParams? (COLON baseTypeList)? LBRACE nl* (classBodyElement nl*)* RBRACE
    ;

classBodyElement
    : methodDecl
    | statement COMMA?
    ;

unitDecl
    : EXPORT? SINGLETON? UNIT IDENT genericParams? (COLON baseTypeList)? LBRACE nl* (unitBodyElement nl*)* RBRACE
    ;

interfaceDecl
    : EXPORT? INTERFACE IDENT LBRACE nl* (interfaceMethodDecl nl*)* RBRACE
    ;

interfaceMethodDecl
    : visibility? IDENT LPAREN parameterList? RPAREN (COLON type)?
    ;

unitBodyElement
    : behaviorDecl
    | methodDecl
    | statement
    ;

stateTransition
    : condition=expression ARROW_RIGHT target=qualifiedName
    ;

stateTransitions
    : LBRACKET nl* stateTransition (nl* COMMA nl* stateTransition)* nl* RBRACKET
    ;

stateHookPath
    : IDENT (DOT IDENT)+
    ;

stateHookDecl
    : hookPath=stateHookPath LPAREN (paramName=IDENT (COLON paramType=type)?)? RPAREN LBRACE nl* (statement nl*)* RBRACE
    ;

behaviorDecl
    : BEHAVIOR (COLON (EXCLUSIVE | PARALLEL)?)? stateTransitions? LBRACE nl* (behaviorStmt nl*)* (catchClause nl*)* RBRACE (nl* catchClause)*
    ;

behaviorStmt
    : entryDecl
    | exitDecl
    | stateHookDecl
    | namedBlockDecl
    | statement
    ;

entryDecl
    : ENTRY LBRACE nl* (statement nl*)* RBRACE
    ;

exitDecl
    : EXIT LBRACE nl* (statement nl*)* RBRACE
    ;

namedBlockDecl
    : IDENT COLON (EXCLUSIVE | PARALLEL)? stateTransitions? LBRACE nl* (behaviorStmt nl*)* (catchClause nl*)* RBRACE
    ;

// ─── Control Flow ───────────────────────────────────────────────────
loopStmt
    : LOOP LBRACE nl* (statement nl*)* RBRACE
    ;

ifStmt
    : IF LPAREN expression RPAREN LBRACE nl* (statement nl*)* RBRACE (nl* ELSE (ifStmt | LBRACE nl* (statement nl*)* RBRACE))?
    ;

whileStmt
    : (CONCURRENT? WHILE | CWHILE) LPAREN expression RPAREN LBRACE nl* (statement nl*)* RBRACE
    ;

affinitySpec
    : LBRACKET sliceStart=expression? COLON sliceStop=expression? (COLON sliceStep=expression?)? RBRACKET # AffinitySlice
    | LBRACKET expression (COMMA expression)* RBRACKET                                                    # AffinityList
    ;

forStmt
    : (decorator nl*)* (CONCURRENT? FOR | CFOR) LPAREN (declaration | assignment | expression)? SEMI expression? SEMI (assignment | expression)? RPAREN LBRACE nl* (statement nl*)* RBRACE # StmtForC
    | (decorator nl*)* (CONCURRENT? FOR | CFOR) IDENT (COLON type)? IN rangeStart=expression (RANGE_EXCL | RANGE_INCL) rangeEnd=expression LBRACE nl* (statement nl*)* RBRACE # StmtForRange
    | (decorator nl*)* (CONCURRENT? FOR | CFOR) IDENT (COLON type)? IN expression LBRACE nl* (statement nl*)* RBRACE # StmtForIn
    ;

methodDecl
    : visibility? (INHERIT | OVERRIDE)* IDENT LPAREN parameterList? RPAREN (COLON type)? (LBRACKET guard=expression RBRACKET)? (blockWithCatch | ASSIGN bodyExpr=expression)
    | visibility? CONSTRUCTOR LPAREN parameterList? RPAREN (LBRACKET guard=expression RBRACKET)? blockWithCatch
    ;

visibility
    : PLUS
    | MINUS
    ;

parameterList
    : parameter (COMMA parameter)*
    ;

parameter
    : (decorator nl*)* IDENT COLON type (ASSIGN expression)?
    ;

// ─── Assignment ─────────────────────────────────────────────────────
assignment
    : expression assignOp expression    # AssignExpr
    ;

assignOp
    : ASSIGN
    | PLUS_ASSIGN
    | MINUS_ASSIGN
    | STAR_ASSIGN
    | SLASH_ASSIGN
    | AWAIT_ASSIGN
    ;

// ─── Module & Imports ───────────────────────────────────────────────
moduleDecl
    : MODULE qualifiedName                                  # ModuleDeclRule
    ;

importStmt
    : IMPORT IDENT                                          # SimpleImport
    | IMPORT LBRACE importList RBRACE FROM IDENT            # DestructuredImport
    | FROM qualifiedName IMPORT importList                  # FromImport
    | FROM qualifiedName IMPORT IDENT                       # FromSimpleImport
    ;

importList
    : importItem (COMMA importItem)*
    ;

importItem
    : IDENT (AS IDENT)?
    ;

// ─── Expressions ────────────────────────────────────────────────────
expression
    : LPAREN expression RPAREN                                                         # ParenExpr
    | LBRACKET type RBRACKET DOT IDENT LPAREN argumentList? RPAREN                     # ListTypeMethodExpr
    | IDENT LT type (COMMA type)* GT DOT IDENT LPAREN argumentList? RPAREN             # GenericTypeMethodExpr
    | expression nl* DOT (IDENT | AS)                                                  # MemberAccessExpr
    | expression nl* DOT_CARET IDENT LPAREN argumentList? RPAREN                       # RequestExpr
    | expression LT type (COMMA type)* GT LPAREN argumentList? RPAREN                  # GenericCallExpr
    | expression LPAREN argumentList? RPAREN                                           # FunctionCallExpr
    | expression LBRACKET sliceStart=expression? COLON sliceStop=expression? (COLON sliceStep=expression?)? RBRACKET # SliceExpr
    | expression LBRACKET indexArg (COMMA indexArg)* RBRACKET                          # IndexAccessExpr
    | qualifiedName (INCREMENT | DECREMENT)                                            # UpdateExpr
    | AWAIT expression                                                                 # AwaitExpr
    | AWAIT_ASSIGN expression                                                          # AwaitAssignExpr
    | AWAIT LBRACE nl* expression (nl+ expression)* nl* RBRACE                         # AwaitParallelExpr
    | DOT LBRACE nl* (statement nl*)* RBRACE                                           # AsyncBlockExpr
    | LBRACKET nl* (expression (nl* COMMA nl* expression)* (nl* COMMA)?)? nl* RBRACKET # ListLiteral
    | LBRACE nl* (braceItem (nl* COMMA nl* braceItem)* (nl* COMMA)?)? nl* RBRACE       # BraceLiteral
    | (MINUS | NOT) expression                                                         # UnaryExpr
    | expression AS type                                                               # CastExpr
    | expression (STAR | SLASH | PERCENT) expression                                   # MulDivExpr
    | expression (PLUS | MINUS) expression                                             # AddSubExpr
    | expression (LT | LTE | GT | GTE) expression                                      # ComparisonExpr
    | expression (EQ | NEQ) expression                                                 # EqualityExpr
    | expression AND expression                                                        # LogicalAndExpr
    | expression OR expression                                                         # LogicalOrExpr
    | <assoc=right> expression QUESTION expression COLON expression                    # TernaryExpr
    | expression CATCH expression                                                      # CatchFallbackExpr
    | HEX_LIT                                                                          # HexLitExpr
    | INTEGER_LIT                                                                      # IntLitExpr
    | FLOAT_LIT                                                                        # FloatLitExpr
    | STRING_LIT                                                                       # StringLitExpr
    | INTERP_STRING_LIT                                                                # InterpStringLitExpr
    | TRUE                                                                             # TrueLitExpr
    | FALSE                                                                            # FalseLitExpr
    | NULL_LIT                                                                         # NullLitExpr
    | VOID                                                                             # VoidLitExpr
    | CHAR_LIT                                                                         # CharLitExpr
    | NEW type LPAREN argumentList? RPAREN                                             # NewExpr
    | MOVE expression                                                                  # MoveExpr
    | matchExpr                                                                        # MatchExprNode
    | LPAREN parameterList? RPAREN (ARROW_RIGHT type)? (LBRACE nl* (statement nl*)* RBRACE | FAT_ARROW bodyExpr=expression) # LambdaExpression
    | LPAREN IDENT (COMMA IDENT)* RPAREN (LBRACE nl* (statement nl*)* RBRACE | FAT_ARROW bodyExpr=expression)               # UntypedLambdaExpression
    | IDENT FAT_ARROW bodyExpr=expression                                                                                   # SingleParamArrowLambda
    | qualifiedName                                                                    # QualifiedNameExpr
    ;

braceItem
    : IDENT ASSIGN expression                                                          # BraceNamedAssignItem
    | expression COLON expression                                                      # BraceColonItem
    | expression                                                                       # BracePositionalItem
    ;

indexArg
    : expression PERCENT?
    ;

argumentList
    : nl* argument (nl* COMMA nl* argument)* nl*
    ;

argumentName
    : IDENT
    | FROM
    | IN
    | STATE
    | ON
    ;

argument
    : (argumentName ASSIGN)? expression
    ;

qualifiedName
    : IDENT (DOT IDENT)*
    ;

// ─── Types ──────────────────────────────────────────────────────────
type
    : INT8                                                      # Int8Type
    | INT16                                                     # Int16Type
    | INT32                                                     # Int32Type
    | INT64                                                     # Int64Type
    | UINT8                                                     # Uint8Type
    | UINT16                                                    # Uint16Type
    | UINT32                                                    # Uint32Type
    | UINT64                                                    # Uint64Type
    | FLOAT32                                                   # Float32Type
    | FLOAT64                                                   # Float64Type
    | FIXED16                                                   # Fixed16Type
    | FIXED32                                                   # Fixed32Type
    | FIXED64                                                   # Fixed64Type
    | COMPLEX32                                                 # Complex32Type
    | COMPLEX64                                                 # Complex64Type
    | QUAT32                                                    # Quat32Type
    | QUAT64                                                    # Quat64Type
    | STRING                                                    # StringType
    | BOOL                                                      # BoolType
    | CHAR                                                      # CharType
    | VOID                                                      # VoidType
    | AUTO                                                      # AutoType
    | FUTURE LT type GT                                         # FutureType
    | LBRACKET type RBRACKET                                    # ListType
    | LBRACKET type SEMI INTEGER_LIT RBRACKET                   # FixedArrayType
    | LBRACE type (COLON | COMMA) type RBRACE                   # DictType
    | INLET type                                                # InletType
    | OUTLET type                                               # OutletType
    | IDENT (LT type (COMMA type)* GT)?                         # NamedType
    | FUNCTION LT (type (COMMA type)*)? GT (ARROW_RIGHT type)?  # TypeFunction
    ;
