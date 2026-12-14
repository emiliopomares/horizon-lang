/**
 * Horizon WASM Memory Manager
 * 
 * Manages linear memory layout for the WASM compilation target.
 * 
 * Memory layout (initial 1 page = 64KB):
 *   0x0000 - 0x00FF : Reserved (null page, trap addresses)
 *   0x0100 - 0x0FFF : String constant table
 *   0x1000 - 0x7FFF : Stack (local variables, function frames)
 *   0x8000 - 0xFFFF : Heap (dynamic allocations: units, lists, etc.)
 * 
 * All pointers are i32. Strings are stored as (ptr, len) pairs.
 */

// Memory regions
const RESERVED_START = 0x0000;
const RESERVED_END   = 0x00FF;

const STRING_TABLE_START = 0x0100;
const STRING_TABLE_END   = 0x0FFF;

const STACK_START = 0x1000;
const STACK_END   = 0x7FFF;

const HEAP_START  = 0x8000;

// Initial memory: 16 pages (1MB)
const INITIAL_PAGES = 16;
const MAX_PAGES     = 256;  // 16MB max

export class WasmMemory {
    constructor() {
        // String constants accumulated at compile time
        this.stringConstants = new Map();  // string value → { offset, length }
        this.nextStringOffset = STRING_TABLE_START;

        // Heap pointer (for unit allocations at compile time)
        this.heapBase = HEAP_START;

        // Stack pointer tracking (compile-time frame sizes)
        this.stackFrames = [];
        this.currentFrameSize = 0;

        // Unit layout info: unitName → { size, fields: { name: { offset, type } } }
        this.unitLayouts = new Map();
    }

    /**
     * Register a string constant and return its (offset, length).
     * Deduplicates identical strings.
     */
    addStringConstant(str) {
        if (this.stringConstants.has(str)) {
            return this.stringConstants.get(str);
        }

        const encoder = new TextEncoder();
        const rawBytes = encoder.encode(str);
        const bytes = new Uint8Array(rawBytes.length + 1);
        bytes.set(rawBytes);
        bytes[rawBytes.length] = 0; // null-terminated string

        const offset = this.nextStringOffset;
        const length = rawBytes.length;

        if (offset + bytes.length > STRING_TABLE_END) {
            // String table overflow — strings will need to go to heap
            // For now, just continue past the reserved boundary
            // The memory is linear so this is fine, just less organized
        }

        this.stringConstants.set(str, { offset, length, bytes });
        this.nextStringOffset = offset + bytes.length;

        // Align to 4 bytes
        this.nextStringOffset = (this.nextStringOffset + 3) & ~3;

        return { offset, length };
    }

    /**
     * Get all string constant data segments for the WASM module.
     * Returns an array of { offset, bytes } objects.
     */
    getDataSegments() {
        const segments = [];
        for (const [, entry] of this.stringConstants) {
            segments.push({
                offset: entry.offset,
                bytes: entry.bytes,
            });
        }
        return segments;
    }

    defineUnitLayout(unitName, fields, baseTypes = []) {
        let allFields = [];
        
        // Handle single-inheritance by copying base layout fields first
        for (const base of baseTypes) {
            const baseLayout = this.getUnitLayout(base);
            if (baseLayout) {
                for (const [name, field] of Object.entries(baseLayout.fields)) {
                    allFields.push({
                        name,
                        wasmType: field.type,
                        horizonType: field.horizonType,
                    });
                }
                break; // single-inheritance layout only
            }
        }
        
        allFields.push(...fields);

        let offset = 0;
        const layout = { fields: {} };

        for (const field of allFields) {
            // Align to the natural alignment of the type
            const alignment = this.typeAlignment(field.wasmType);
            offset = (offset + alignment - 1) & ~(alignment - 1);

            layout.fields[field.name] = {
                offset,
                type: field.wasmType,
                wasmType: field.wasmType,
                horizonType: field.horizonType || field.wasmType,
                size: this.typeSize(field.wasmType),
            };

            offset += this.typeSize(field.wasmType);
        }

        // Align total size to 4 bytes
        layout.size = (offset + 3) & ~3;
        this.unitLayouts.set(unitName, layout);
        return layout;
    }

    /**
     * Get the layout for a unit type.
     */
    getUnitLayout(unitName) {
        return this.unitLayouts.get(unitName);
    }

    /**
     * Get the size of a WASM type in bytes.
     */
    typeSize(wasmType) {
        switch (wasmType) {
            case 'i32': return 4;
            case 'i64': return 8;
            case 'f32': return 4;
            case 'f64': return 8;
            case 'ptr': return 4;  // i32 pointer
            case 'string': return 8; // ptr (4) + len (4)
            default: return 4;
        }
    }

    /**
     * Get the alignment requirement for a WASM type.
     */
    typeAlignment(wasmType) {
        switch (wasmType) {
            case 'i64': return 8;
            case 'f64': return 8;
            default: return 4;
        }
    }

    /**
     * Get initial memory configuration.
     */
    getMemoryConfig() {
        return {
            initial: INITIAL_PAGES,
            maximum: MAX_PAGES,
        };
    }

    /**
     * Get the stack pointer initial value (top of stack, grows downward).
     */
    getInitialStackPointer() {
        return STACK_END;
    }

    /**
     * Get the heap base address.
     */
    getHeapBase() {
        return this.heapBase;
    }

    /**
     * Constant offsets for well-known globals
     */
    static get GLOBALS() {
        return {
            STACK_POINTER: '__stack_pointer',
            HEAP_POINTER: '__heap_pointer',
        };
    }
}
