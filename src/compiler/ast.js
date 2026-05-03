/**
 * Horizon AST Node Definitions
 * 
 * All AST nodes are plain objects with a `type` discriminator field.
 * Factory functions below ensure consistent shape.
 */

// ─── Program ────────────────────────────────────────────────────────

function Program(statements) {
    return { type: 'Program', statements };
}

// ─── Declarations ───────────────────────────────────────────────────

function VariableDeclaration(name, varType, value, mutable = false, constant = false) {
    return { type: 'VariableDeclaration', name, varType, value, mutable, constant };
}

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

const UnitDeclaration = (name, body) => ({
    type: 'UnitDeclaration',
    name,
    body
});

const MethodDeclaration = (name, parameters, returnType, body) => ({
    type: 'MethodDeclaration',
    name,
    parameters,
    returnType,
    body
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

function ReturnStatement(argument) {
    return { type: 'ReturnStatement', argument };
}

const IfStatement = (test, consequent, alternate) => ({
    type: 'IfStatement',
    test,
    consequent,
    alternate
});

function NewExpression(callee, args) {
    return { type: 'NewExpression', callee, args };
}

const StateAccessExpression = () => ({
    type: 'StateAccessExpression'
});

const GuardGotoStatement = (condition, target) => ({
    type: 'GuardGotoStatement',
    condition,
    target
});

// ─── Export ─────────────────────────────────────────────────────────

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
    MethodDeclaration,
    ConstructorDeclaration,
    BehaviorDeclaration,
    NamedBlockDeclaration,
    GotoStatement,
    LoopStatement,
    ReturnStatement,
    IfStatement,
    UpdateExpression,
    NewExpression,
    StateAccessExpression,
    GuardGotoStatement
};
