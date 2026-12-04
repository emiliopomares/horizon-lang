export const LLMModule = {
    name: 'Horizon.LLM',
    aliases: ['LLM'],
    cppRoot: 'Horizon::LLM',
    cppHeader: 'src/runtime/cpp/horizon_llm.hpp',
    cppNamespaces: [
        'Horizon::LLM',
    ],
    namespacePrefixes: [
        'LLM',
        'Horizon.LLM',
    ],
    symbols: {
        'LLMTokens': {
            type: 'Struct',
            cppName: 'LLMTokens',
            properties: {
                'input': { type: 'int32' },
                'output': { type: 'int32' },
                'reasoning': { type: 'int32' },
                'total': { type: 'int32' },
            },
        },
        'LLMLatency': {
            type: 'Struct',
            cppName: 'LLMLatency',
            properties: {
                'ttft': { type: 'float64' },
                'total': { type: 'float64' },
            },
        },
        'LLMInferenceResult': {
            type: 'Struct',
            cppName: 'LLMInferenceResult',
            properties: {
                'text': { type: 'string' },
                'reasoning': { type: 'string' },
                'finishReason': { type: 'string' },
                'tokens': { type: 'LLMTokens' },
                'latency': { type: 'LLMLatency' },
            },
            methods: {
                'toString': { kind: 'method', signature: '() -> string', returnType: 'string' },
            },
        },
        'LLMStreamResult': {
            type: 'Struct',
            cppName: 'LLMStreamResult',
            properties: {
                'delta': { type: 'string' },
                'done': { type: 'bool' },
                'finishReason': { type: 'string' },
            },
        },
        'ChatHistory': {
            type: 'Unit',
            cppName: 'ChatHistory',
            constructorParams: [
                { name: 'systemPrompt', varType: 'string', defaultValue: { type: 'StringLiteral', value: '' } },
            ],
            methods: {
                'addSystem': { kind: 'method', signature: '(content: string) -> ChatHistory' },
                'addUser': { kind: 'method', signature: '(content: string) -> ChatHistory' },
                'addAssistant': { kind: 'method', signature: '(content: string) -> ChatHistory' },
                'clear': { kind: 'method', signature: '() -> ChatHistory' },
                'size': { kind: 'method', signature: '() -> int32' },
                'toTurns': {
                    kind: 'method',
                    signature: '(userPrefix: string = "user", agentPrefix: string = "assistant") -> string',
                    parameters: [
                        { name: 'userPrefix', varType: 'string', defaultValue: { type: 'StringLiteral', value: 'user' } },
                        { name: 'agentPrefix', varType: 'string', defaultValue: { type: 'StringLiteral', value: 'assistant' } },
                    ],
                },
            },
        },
        'LLMAsyncClient': {
            type: 'Unit',
            cppName: 'LLMAsyncClient',
            methods: {
                'onStream': { kind: 'method', signature: '(onChunk: function<LLMStreamResult>->void) -> LLMAsyncClient' },
                'infer': { kind: 'method', signature: '(prompt: string) -> Future<LLMInferenceResult>', returnType: 'Future<LLMInferenceResult>' },
                'stream': { kind: 'method', signature: '(prompt: string, onChunk: function<LLMStreamResult>->void) -> Future<LLMInferenceResult>', returnType: 'Future<LLMInferenceResult>' },
            },
        },
        'LLMClient': {
            type: 'Unit',
            cppName: 'LLMClient',
            constructorParams: [
                { name: 'baseUrl', varType: 'string', defaultValue: { type: 'StringLiteral', value: 'https://api.openai.com/v1' } },
                { name: 'apiKey', varType: 'string', defaultValue: { type: 'StringLiteral', value: '' } },
                { name: 'model', varType: 'string', defaultValue: { type: 'StringLiteral', value: 'gpt-4o-mini' } },
                { name: 'memory', varType: 'ChatHistory', defaultValue: { type: 'NullLiteral' } },
                { name: 'temperature', varType: 'float32', defaultValue: { type: 'FloatLiteral', value: 0.7 } },
            ],
            properties: {
                'async': { type: 'LLMAsyncClient' },
            },
            outlets: {
                'streamOut': { type: 'LLMStreamResult' },
            },
            methods: {
                'setModel': { kind: 'method', signature: '(model: string) -> LLMClient' },
                'setTemperature': { kind: 'method', signature: '(temperature: float32) -> LLMClient' },
                'onStream': { kind: 'method', signature: '(onChunk: function<LLMStreamResult>->void) -> LLMClient' },
                'infer': { kind: 'method', signature: '(prompt: string) -> LLMInferenceResult', returnType: 'LLMInferenceResult' },
                'stream': { kind: 'method', signature: '(prompt: string, onChunk: function<LLMStreamResult>->void) -> LLMInferenceResult', returnType: 'LLMInferenceResult' },
            },
        },
    },
};
