/**
 * Horizon AST Node Definitions (v0.2)
 *
 * All AST nodes are plain objects with a `type` discriminator field.
 */

// ─── Program & Metadata ─────────────────────────────────────────────

function Program(statements, metadata = null, catchClauses = []) {
    return { type: 'Program', statements, metadata, catchClauses };
}

function MetaDeclaration(entries) {
    return { type: 'MetaDeclaration', entries };
}

// ─── Declarations ───────────────────────────────────────────────────

function VariableDeclaration(name, varType, value, mutable = true, constant = false, visibility = 'public') {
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

const FunctionDeclaration = (name, parameters, returnType, body, catchClauses = [], decorators = [], genericParams = []) => ({
    type: 'FunctionDeclaration',
    name,
    parameters,
    returnType,
    body,
    catchClauses,
    decorators,
    genericParams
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

function CastExpression(expression, targetType) {
    return { type: 'CastExpression', expression, targetType };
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

function RequestExpression(object, method, args) {
    return { type: 'RequestExpression', object, method, args };
}

function CatchFallbackExpression(tryExpr, fallbackExpr) {
    return { type: 'CatchFallbackExpression', tryExpr, fallbackExpr };
}

function AwaitExpression(expression) {
    return { type: 'AwaitExpression', expression };
}

function AwaitParallelExpression(expressions) {
    return { type: 'AwaitParallelExpression', expressions };
}

function AsyncBlockExpression(body) {
    return { type: 'AsyncBlockExpression', body };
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

function AggregateLiteral(items) {
    return { type: 'AggregateLiteral', items };
}

function IndexAccess(object, index, wrap = false, indices = null) {
    return { type: 'IndexAccess', object, index, wrap, indices };
}

function SliceExpression(object, start, stop, step) {
    return { type: 'SliceExpression', object, start, stop, step };
}

function ListAllocExpression(elementType, size, dims = null, initValue = null) {
    return { type: 'ListAllocExpression', elementType, size, dims: dims || [size], initValue };
}

function BufferAllocExpression(elementType, dims, initValue = null, isGpu = false) {
    return { type: 'BufferAllocExpression', elementType, dims, initValue, isGpu };
}

function MoveExpression(expression) {
    return { type: 'MoveExpression', expression };
}

// ─── Modules ────────────────────────────────────────────────────────

function ModuleDeclaration(name) {
    return { type: 'ModuleDeclaration', name };
}

function ImportDeclaration(moduleName, imports = null) {
    return { type: 'ImportDeclaration', moduleName, imports };
}

// ─── Structs, Classes, Units & Interfaces ───────────────────────────

const StructDeclaration = (name, members, genericParams = []) => ({
    type: 'StructDeclaration',
    name,
    members,
    genericParams
});

const ClassDeclaration = (name, body, baseTypes = [], genericParams = []) => ({
    type: 'ClassDeclaration',
    name,
    body,
    baseTypes,
    genericParams
});

const UnitDeclaration = (name, body, baseTypes = [], genericParams = [], isSingleton = false) => ({
    type: 'UnitDeclaration',
    name,
    body,
    baseTypes,
    genericParams,
    isSingleton
});

const InterfaceDeclaration = (name, methods) => ({
    type: 'InterfaceDeclaration',
    name,
    methods
});

const MethodDeclaration = (name, parameters, returnType, body, visibility = 'public', isOverride = false, catchClauses = []) => ({
    type: 'MethodDeclaration',
    name,
    parameters,
    returnType,
    body,
    visibility,
    isOverride,
    catchClauses
});

const ConstructorDeclaration = (parameters, body, catchClauses = []) => ({
    type: 'ConstructorDeclaration',
    parameters,
    body,
    catchClauses
});

const BehaviorDeclaration = (behaviorType, body, catchClauses = []) => ({
    type: 'BehaviorDeclaration',
    behaviorType, // 'exclusive' or 'parallel'
    body,
    catchClauses
});

const NamedBlockDeclaration = (name, isExclusive, body, regionKind = 'leaf', catchClauses = []) => ({
    type: 'NamedBlockDeclaration',
    name,
    isExclusive,
    regionKind, // 'exclusive' | 'parallel' | 'leaf'
    body,
    catchClauses
});

const EntryDeclaration = (body) => ({
    type: 'EntryDeclaration',
    body
});

const ExitDeclaration = (body) => ({
    type: 'ExitDeclaration',
    body
});

// ─── Error Handling & Lifecycle ─────────────────────────────────────

const CatchClause = (paramName = null, errorType = null, body = []) => ({
    type: 'CatchClause',
    paramName,
    errorType,
    body
});

const DoStatement = (body, catchClauses = []) => ({
    type: 'DoStatement',
    body,
    catchClauses
});

const DeferStatement = (body) => ({
    type: 'DeferStatement',
    body // array of statements
});

const ThrowStatement = (argument) => ({
    type: 'ThrowStatement',
    argument
});

const SuperCallStatement = (args) => ({
    type: 'SuperCallStatement',
    args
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

const WhileStatement = (test, body, isConcurrent = false) => ({
    type: 'WhileStatement',
    test,
    body,
    isConcurrent
});

const ForStatement = (init, test, update, body, isParallelRequested = false, decorators = [], isConcurrent = false, affinity = null) => ({
    type: 'ForStatement',
    init,
    test,
    update,
    body,
    isParallelRequested,
    decorators,
    isDataIndependent: null,
    isConcurrent,
    affinity
});

const ForRangeStatement = (id, varType, start, end, inclusive, body, isParallel = false, decorators = [], isConcurrent = false, affinity = null) => ({
    type: 'ForRangeStatement',
    id,
    varType,
    start,
    end,
    inclusive,
    body,
    isParallel,
    decorators,
    isDataIndependent: null,
    isConcurrent,
    affinity
});

function ForInStatement(id, iterable, body, isParallel = false, varType = null, decorators = [], isConcurrent = false, affinity = null) {
    return { type: 'ForInStatement', id, varType, iterable, body, isParallel, decorators, isDataIndependent: null, isConcurrent, affinity };
}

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

const TernaryExpression = (test, consequent, alternate) => ({
    type: 'TernaryExpression',
    test,
    consequent,
    alternate
});

const BreakStatement = () => ({ type: 'BreakStatement' });
const ContinueStatement = () => ({ type: 'ContinueStatement' });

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

// ─── Tuples & Destructuring ─────────────────────────────────────────

const TupleType = (elements) => ({ type: 'TupleType', elements });
const TupleLiteral = (elements) => ({ type: 'TupleLiteral', elements });
const DestructuringDeclaration = (names, value, mutable = true, types = []) => ({
    type: 'DestructuringDeclaration',
    names,
    types,
    value,
    mutable
});

// ─── Async Composition ──────────────────────────────────────────────

const AsyncJoinExpression = (operands) => ({ type: 'AsyncJoinExpression', operands });
const AsyncRaceExpression = (operands) => ({ type: 'AsyncRaceExpression', operands });

export {
    Program,
    MetaDeclaration,
    VariableDeclaration,
    InletDeclaration,
    OutletDeclaration,
    FunctionDeclaration,
    Assignment,
    BinaryExpression,
    UnaryExpression,
    CastExpression,
    UpdateExpression,
    IntegerLiteral,
    FloatLiteral,
    StringLiteral,
    VoidLiteral,
    BooleanLiteral,
    NullLiteral,
    Identifier,
    MemberAccess,
    FunctionCall,
    RequestExpression,
    CatchFallbackExpression,
    AwaitExpression,
    AwaitParallelExpression,
    AsyncBlockExpression,
    InterpolatedStringLiteral,
    ListLiteral,
    DictLiteral,
    AggregateLiteral,
    IndexAccess,
    SliceExpression,
    ListAllocExpression,
    BufferAllocExpression,
    MoveExpression,
    ModuleDeclaration,
    ImportDeclaration,
    StructDeclaration,
    ClassDeclaration,
    UnitDeclaration,
    InterfaceDeclaration,
    MethodDeclaration,
    ConstructorDeclaration,
    BehaviorDeclaration,
    NamedBlockDeclaration,
    EntryDeclaration,
    ExitDeclaration,
    CatchClause,
    DoStatement,
    DeferStatement,
    ThrowStatement,
    SuperCallStatement,
    GotoStatement,
    LoopStatement,
    ConnectionStatement,
    OnUpdateStatement,
    NotifyStatement,
    BroadcastStatement,
    RequestStatement,
    ReturnStatement,
    IfStatement,
    WhileStatement,
    ForStatement,
    ForRangeStatement,
    ForInStatement,
    NewExpression,
    StateAccessExpression,
    GuardGotoStatement,
    TernaryExpression,
    BreakStatement,
    ContinueStatement,
    CharacterLiteral,
    LambdaExpression,
    FunctionType,
    TupleType,
    TupleLiteral,
    DestructuringDeclaration,
    AsyncJoinExpression,
    AsyncRaceExpression
};
