/**
 * Horizon AST Node Definitions
 * 
 * All AST nodes are plain objects with a `type` discriminator field.
 * Factory functions below ensure consistent shape.
 */

// ─── Program ────────────────────────────────────────────────────────

function Program(statements, metadata = null) {
    return { type: 'Program', statements, metadata };
}

function MetaDeclaration(entries) {
    return { type: 'MetaDeclaration', entries };
}

// ─── Declarations ───────────────────────────────────────────────────

function VariableDeclaration(name, varType, value, mutable = false, constant = false, visibility = 'public') {
    return { type: 'VariableDeclaration', name, varType, value, mutable, constant, visibility };
}

const InletDeclaration = (name, varType, visibility = 'public') => ({
    type: 'InletDeclaration',
    name,
    varType,
    visibility
});

const OutletDeclaration = (name, varType, value = null, visibility = 'public') => ({
    type: 'OutletDeclaration',
    name,
    varType,
    value,
    visibility
});

// ─── Assignment ─────────────────────────────────────────────────────

function Assignment(target, operator, value) {
    return { type: 'Assignment', target, operator, value };
}

// ─── Expressions ────────────────────────────────────────────────────

function BinaryExpression(operator, left, right) {
    return { type: 'BinaryExpression', operator, left, right };
}

function UnaryExpression(operator, operand) {
    return { type: 'UnaryExpression', operator, operand };
}

const UpdateExpression = (argument, operator) => ({
    type: 'UpdateExpression',
    argument,
    operator
});

function IntegerLiteral(value) {
    return { type: 'IntegerLiteral', value };
}

function FloatLiteral(value) {
    return { type: 'FloatLiteral', value };
}

function StringLiteral(value) {
    return { type: 'StringLiteral', value };
}

const VoidLiteral = () => ({ type: 'VoidLiteral' });

function BooleanLiteral(value) {
    return { type: 'BooleanLiteral', value };
}

function NullLiteral() {
    return { type: 'NullLiteral' };
}

function Identifier(name) {
    return { type: 'Identifier', name };
}

function MemberAccess(object, member) {
    return { type: 'MemberAccess', object, member };
}

function FunctionCall(callee, args) {
    return { type: 'FunctionCall', callee, args };
}

function AwaitExpression(expression) {
    return { type: 'AwaitExpression', expression };
}

function AwaitParallelExpression(expressions) {
    return { type: 'AwaitParallelExpression', expressions };
}

function InterpolatedStringLiteral(parts) {
    return { type: 'InterpolatedStringLiteral', parts };
}

function ListLiteral(elements) {
    return { type: 'ListLiteral', elements };
}

function DictLiteral(pairs) {
    return { type: 'DictLiteral', pairs };
}

function IndexAccess(object, index) {
    return { type: 'IndexAccess', object, index };
}

// ─── Modules ────────────────────────────────────────────────────────

function ModuleDeclaration(name) {
    return { type: 'ModuleDeclaration', name };
}

function ImportDeclaration(moduleName, imports = null) {
    // imports: null = import whole module, array = destructured imports
    // each import item: { name, alias }
    return { type: 'ImportDeclaration', moduleName, imports };
}

// ─── Units ──────────────────────────────────────────────────────────

const UnitDeclaration = (name, body, baseTypes = [], genericParams = []) => ({
    type: 'UnitDeclaration',
    name,
    body,
    baseTypes,
    genericParams
});

const StructDeclaration = (name, members) => ({
    type: 'StructDeclaration',
    name,
    members
});

const InterfaceDeclaration = (name, methods) => ({
    type: 'InterfaceDeclaration',
    name,
    methods
});

const MethodDeclaration = (name, parameters, returnType, body, visibility = 'public', isOverride = false) => ({
    type: 'MethodDeclaration',
    name,
    parameters,
    returnType,
    body,
    visibility,
    isOverride
});

const ConstructorDeclaration = (parameters, body) => ({
    type: 'ConstructorDeclaration',
    parameters,
    body
});

const BehaviorDeclaration = (behaviorType, body) => ({
    type: 'BehaviorDeclaration',
    behaviorType, // 'exclusive' or 'parallel'
    body
});

const NamedBlockDeclaration = (name, isExclusive, body) => ({
    type: 'NamedBlockDeclaration',
    name,
    isExclusive,
    body
});

// ─── Control Flow ───────────────────────────────────────────────────

const GotoStatement = (target) => ({
    type: 'GotoStatement',
    target
});

const LoopStatement = (body) => ({
    type: 'LoopStatement',
    body
});

const ConnectionStatement = (left, operator, right) => ({
    type: 'ConnectionStatement',
    left,
    operator,
    right
});

const OnUpdateStatement = (object, parameter, body) => ({
    type: 'OnUpdateStatement',
    object,
    parameter,
    body
});

const NotifyStatement = (object, method, args) => ({
    type: 'NotifyStatement',
    object,
    method,
    args
});

const BroadcastStatement = (unitName, method, args) => ({
    type: 'BroadcastStatement',
    unitName,
    method,
    args
});

const RequestStatement = (object, method, args) => ({
    type: 'RequestStatement',
    object,
    method,
    args
});

function ReturnStatement(argument) {
    return { type: 'ReturnStatement', argument };
}

const IfStatement = (test, consequent, alternate) => ({
    type: 'IfStatement',
    test,
    consequent,
    alternate
});

const WhileStatement = (test, body) => ({
    type: 'WhileStatement',
    test,
    body
});

const ForStatement = (init, test, update, body, isParallelRequested = false) => ({
    type: 'ForStatement',
    init,
    test,
    update,
    body,
    isParallelRequested,
    isDataIndependent: null // To be filled by SemanticAnalyzer
});

function NewExpression(callee, args, genericArgs = []) {
    return { type: 'NewExpression', callee, args, genericArgs };
}

const StateAccessExpression = () => ({
    type: 'StateAccessExpression'
});

const GuardGotoStatement = (condition, target) => ({
    type: 'GuardGotoStatement',
    condition,
    target
});

const BreakStatement = () => ({ type: 'BreakStatement' });
const ContinueStatement = () => ({ type: 'ContinueStatement' });

// ─── Export ─────────────────────────────────────────────────────────
function ForInStatement(id, iterable, body, isParallel = false) {
    return { type: 'ForInStatement', id, iterable, body, isParallel };
}

function CharacterLiteral(value) {
    return { type: 'CharacterLiteral', value };
}

const LambdaExpression = (parameters, body, returnType = null) => ({
    type: 'LambdaExpression',
    parameters,
    body,
    returnType
});

const FunctionType = (paramTypes, returnType) => ({
    type: 'FunctionType',
    paramTypes,
    returnType
});

// ─── Tuples ──────────────────────────────────────────────────────────

// Tuple type: (int32, string, bool)
const TupleType = (elements) => ({ type: 'TupleType', elements });

// Tuple literal: (a, b, c)
const TupleLiteral = (elements) => ({ type: 'TupleLiteral', elements });

// Destructuring declaration: let (a, b) = expr
const DestructuringDeclaration = (names, value, mutable = false) => ({ type: 'DestructuringDeclaration', names, value, mutable });

// ─── Async Composition ───────────────────────────────────────────────

// Async join: .= f1 && f2  →  resolves when ALL complete, returns tuple
const AsyncJoinExpression = (operands) => ({ type: 'AsyncJoinExpression', operands });

// Async race: .= f1 || f2  →  resolves when ANY completes, returns first result
const AsyncRaceExpression = (operands) => ({ type: 'AsyncRaceExpression', operands });


export {
    Program,
    VariableDeclaration,
    Assignment,
    BinaryExpression,
    UnaryExpression,
    IntegerLiteral,
    FloatLiteral,
    StringLiteral,
    BooleanLiteral,
    NullLiteral,
    Identifier,
    MemberAccess,
    FunctionCall,
    AwaitExpression,
    AwaitParallelExpression,
    InterpolatedStringLiteral,
    ModuleDeclaration,
    ImportDeclaration,
    UnitDeclaration,
    InterfaceDeclaration,
    MethodDeclaration,
    ConstructorDeclaration,
    BehaviorDeclaration,
    NamedBlockDeclaration,
    IfStatement,
    WhileStatement,
    ForStatement,
    LoopStatement,
    GotoStatement,
    ReturnStatement,
    UpdateExpression,
    NewExpression,
    StateAccessExpression,
    GuardGotoStatement,
    BreakStatement,
    ContinueStatement,
    ListLiteral,
    DictLiteral,
    IndexAccess,
    InletDeclaration,
    OutletDeclaration,
    ConnectionStatement,
    OnUpdateStatement,
    NotifyStatement,
    BroadcastStatement,
    RequestStatement,
    MetaDeclaration,
    ForInStatement,
    CharacterLiteral,
    VoidLiteral,
    LambdaExpression,
    FunctionType,
    StructDeclaration,
    TupleType,
    TupleLiteral,
    DestructuringDeclaration,
    AsyncJoinExpression,
    AsyncRaceExpression
};
