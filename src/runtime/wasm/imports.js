/**
 * Horizon WASM Import Contract
 * 
 * Defines the host functions that a compiled .hzc module expects
 * from its runtime environment. Any runtime (Node.js CLI, browser, etc.)
 * must provide implementations for these imports.
 * 
 * Import namespaces mirror the Horizon module system:
 *   horizon_io    → Horizon.System.IO
 *   horizon_async → Horizon.System.Async
 *   horizon_time  → Horizon.System.Time
 *   horizon_math  → Horizon.System.Math
 *   horizon_random → Horizon.System.Random
 *   horizon_rt    → Internal runtime support (memory, scheduler)
 */

// ─── Import Signatures ──────────────────────────────────────────────

export const WASM_IMPORTS = {
    // ── Internal Runtime ─────────────────────────────────────────
    // These are always required — they support the scheduler and memory
    horizon_rt: {
        // Scheduler yield — returns control to the runtime event loop
        yield:          { params: [],          result: null,    desc: 'Yield to scheduler' },
        // Scheduler: register a delayed wakeup
        schedule_delay: { params: ['f32'],     result: ['i32'], desc: 'Schedule delay (seconds) → task_id' },
        // Scheduler: check if a delay has elapsed
        check_delay:    { params: ['i32'],     result: ['i32'], desc: 'Check delay task_id → 0/1' },
        // Scheduler: await an existing task id (re-register as the current delay gate)
        await_task:     { params: ['i32'],     result: null,    desc: 'Await existing task id (sets current delay gate)' },
        // Scheduler: register a unit behavior
        register_behavior:{ params: ['i32', 'i32', 'i32'], result: null, desc: 'Register a unit behavior (unitPtr, namePtr, nameLen)' },
        // Scheduler: terminate all behaviors for a unit
        kill_unit:      { params: ['i32'],     result: null,    desc: 'Terminate all behaviors for a unit (unitPtr)' },
        // Print debug (dev-only)
        debug_i32:      { params: ['i32'],     result: null,    desc: 'Debug print an i32 value' },
        // Grow memory — request more pages
        grow_memory:    { params: ['i32'],     result: ['i32'], desc: 'Grow memory by N pages → new page count' },
        // Parallel for loop runner
        parallel_for:   { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Parallel for loop (start, end, funcIdx, contextPtr)' },
        // Throw a runtime/validation error with a UTF-8 message from linear memory
        throw_error:    { params: ['i32', 'i32'], result: null, desc: 'Throw error (msgPtr, msgLen)' },
    },

    // ── IO Module (Horizon.System.IO) ────────────────────────────
    horizon_io: {
        // Print a string from linear memory (ptr, len)
        console_log_str:   { params: ['i32', 'i32'], result: null,    desc: 'Log string (ptr, len)' },
        // Print an integer
        console_log_int:   { params: ['i32'],        result: null,    desc: 'Log int32' },
        // Print a float
        console_log_float: { params: ['f64'],        result: null,    desc: 'Log float64' },
        // Print a bool
        console_log_bool:  { params: ['i32'],        result: null,    desc: 'Log bool (0/1)' },
        // Read a single keypress (blocking in CLI, event-based in browser)
        read_key:          { params: [],             result: ['i32'], desc: 'Read key → char code' },
        // Non-newline print functions
        print_str:         { params: ['i32', 'i32'], result: null,    desc: 'Print string (ptr, len)' },
        print_int:         { params: ['i32'],        result: null,    desc: 'Print int32' },
        print_float:       { params: ['f64'],        result: null,    desc: 'Print float64' },
        print_bool:        { params: ['i32'],        result: null,    desc: 'Print bool (0/1)' },
    },

    // ── Async Module (Horizon.System.Async) ──────────────────────
    horizon_async: {
        // Delay — suspends current coroutine for N seconds
        delay: { params: ['f32'], result: null, desc: 'Async delay (seconds)' },
    },

    // ── Time Module (Horizon.System.Time) ────────────────────────
    horizon_time: {
        // Unix timestamp in milliseconds
        get_timestamp: { params: [],      result: ['f64'], desc: 'Get timestamp (ms)' },
    },

    // ── Random Module (Horizon.System.Random) ────────────────────
    horizon_random: {
        uniform_int:   { params: ['i32', 'i32'], result: ['i32'], desc: 'Random int in [from, to]' },
        uniform_float: { params: ['f64', 'f64'], result: ['f64'], desc: 'Random float in [from, to)' },
    },

    // ── Math Module (Horizon.System.Math) ────────────────────────
    horizon_math: {
        exp:  { params: ['f64'],        result: ['f64'], desc: 'e^x' },
        sqrt: { params: ['f64'],        result: ['f64'], desc: 'sqrt(x)' },
        sin:  { params: ['f64'],        result: ['f64'], desc: 'sin(x)' },
        cos:  { params: ['f64'],        result: ['f64'], desc: 'cos(x)' },
        abs:  { params: ['f64'],        result: ['f64'], desc: 'abs(x)' },
        floor:{ params: ['f64'],        result: ['f64'], desc: 'floor(x)' },
        ceil: { params: ['f64'],        result: ['f64'], desc: 'ceil(x)' },
        pow:  { params: ['f64', 'f64'], result: ['f64'], desc: 'pow(base, exp)' },
    },

    // ── UI Module (Horizon.UI) ───────────────────────────────────
    horizon_ui: {
        create_window:   { params: ['i32', 'i32'], result: ['i32'], desc: 'Create window with title (ptr, len) → window_handle' },
        window_set_root: { params: ['i32', 'i32'], result: null,    desc: 'Set window root layout (window_handle, sprite_handle)' },
        layout_create:   { params: ['i32'],        result: ['i32'], desc: 'Create layout (0=Fill, 1=Horizontal, 2=Vertical) -> layout_handle' },
        layout_add:      { params: ['i32', 'i32'], result: null,    desc: 'Add child component to layout (layout_handle, child_handle)' },
        layout_set_child:{ params: ['i32', 'i32'], result: null,    desc: 'Set layout single child (layout_handle, child_handle)' },
        create_slider:   { params: ['f32', 'f32'], result: ['i32'], desc: 'Create slider (min, max) -> slider_handle' },
        slider_get_value:{ params: ['i32'],        result: ['f32'], desc: 'Get slider value (slider_handle) -> float' },
        slider_set_value:{ params: ['i32', 'f32'], result: null,    desc: 'Set slider value (slider_handle, val)' },
        create_text:     { params: ['i32', 'i32', 'f32', 'f32'], result: ['i32'], desc: 'Create text (content_ptr, content_len, x, y) -> text_handle' },
        text_set_content:{ params: ['i32', 'i32', 'i32'], result: null, desc: 'Set text content (text_handle, content_ptr, content_len)' },
        text_set_value:  { params: ['i32', 'f32'], result: null,    desc: 'Update text with a float value (text_handle, val)' },
        create_bbox:     { params: ['i32', 'i32'], result: ['i32'], desc: 'Create bounding box (label_ptr, label_len) -> bbox_handle' },
        bbox_update:     { params: ['i32', 'f32', 'f32', 'f32', 'f32'], result: null, desc: 'Update bounding box (bbox_handle, x, y, w, h)' },
        bbox_set_label:  { params: ['i32', 'i32', 'i32'], result: null, desc: 'Set bounding box label (bbox_handle, label_ptr, label_len)' },
        bbox_show:       { params: ['i32'],        result: null,    desc: 'Show bounding box (bbox_handle)' },
        bbox_hide:       { params: ['i32'],        result: null,    desc: 'Hide bounding box (bbox_handle)' },
    },

    // ── UI2D Module (Horizon.UI2D) ───────────────────────────────
    horizon_ui2d: {
        create_sprite:       { params: [],                 result: ['i32'], desc: 'Create sprite → sprite_handle' },
        sprite_set_image:    { params: ['i32', 'i32'],     result: null,    desc: 'Set sprite image (sprite_handle, image_handle)' },
        sprite_set_scale:    { params: ['i32', 'f32', 'f32'], result: null, desc: 'Set sprite scale (sprite_handle, sx, sy)' },
        sprite_set_position: { params: ['i32', 'f32', 'f32'], result: null, desc: 'Set sprite position (sprite_handle, x, y)' },
        sprite_set_rotation: { params: ['i32', 'f32'],     result: null,    desc: 'Set sprite rotation (sprite_handle, r)' },
        fbc_create:          { params: ['i32', 'i32'],     result: ['i32'], desc: 'Create frame buffer canvas (w, h) -> fbc_handle' },
        fbc_add:             { params: ['i32', 'i32'],     result: null,    desc: 'Add floating sprite to FBC (fbc_handle, sprite_handle)' },
        fbc_clear:           { params: ['i32', 'i32', 'i32'], result: null,    desc: 'Clear FBC pixels (fbc_handle, color_ptr, color_len)' },
        fbc_draw_line:       { params: ['i32', 'f32', 'f32', 'f32', 'f32', 'i32', 'i32', 'f32'], result: null, desc: 'Draw line on FBC' },
        fbc_draw_circle:     { params: ['i32', 'f32', 'f32', 'f32', 'i32', 'i32', 'i32'], result: null, desc: 'Draw circle on FBC' },
        fbc_draw_pixel:      { params: ['i32', 'f32', 'f32', 'i32', 'i32'], result: null, desc: 'Draw pixel on FBC' },
    },

    // ── Image Module (Horizon.Image) ─────────────────────────────
    horizon_image: {
        load: { params: ['i32', 'i32'], result: ['i32'], desc: 'Load image from path (ptr, len) → image_handle' },
    },

    // ── Devices Module (Horizon.System.Devices) ────────────────────
    horizon_devices: {
        find_devices: { params: [], result: ['i32'], desc: 'Find system video devices -> list_handle' },
        get_camera:   { params: ['i32'], result: ['i32'], desc: 'Get camera by path (ptr) -> camera_handle' },
    },

    // ── Collections Module ───────────────────────────────────────
    horizon_collections: {
        list_create:                 { params: ['i32'],     result: ['i32'], desc: 'Create list (size) -> handleId' },
        list_append:                 { params: ['i32', 'i32'], result: null,    desc: 'Append val to list (id, val)' },
        list_get:                    { params: ['i32', 'i32'], result: ['i32'], desc: 'Get val from list (id, idx)' },
        list_set:                    { params: ['i32', 'i32', 'i32'], result: null, desc: 'Set val in list (id, idx, val)' },
        list_remove_at:              { params: ['i32', 'i32'], result: null,    desc: 'Remove at idx in list (id, idx)' },
        list_remove:                 { params: ['i32', 'i32'], result: null,    desc: 'Remove val from list (id, val)' },
        list_contains:               { params: ['i32', 'i32'], result: ['i32'], desc: 'List contains val? (id, val) -> 0/1' },
        list_to_string:              { params: ['i32'],     result: ['i32'], desc: 'List to string ptr (id) -> strPtr' },
        list_slice:                  { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Slice a list (id, start, stop, step) -> new_list_id' },
        list_len:                    { params: ['i32'],     result: ['i32'], desc: 'Get list length (id) -> length' },
        dict_create:                 { params: [],          result: ['i32'], desc: 'Create a dict -> handleId' },
        dict_set:                    { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Set key/val in dict (id, keyPtr, keyLen, val)' },
        dict_get:                    { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Get val from dict (id, keyPtr, keyLen) -> val' },
        dict_get_default:            { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Get val from dict with default (id, keyPtr, keyLen, defaultVal) -> val' },
        dict_remove:                 { params: ['i32', 'i32', 'i32'], result: null,    desc: 'Remove key from dict (id, keyPtr, keyLen)' },
        dict_to_string:              { params: ['i32'],     result: ['i32'], desc: 'Dict to string ptr (id) -> strPtr' },
        print_str_null_terminated:   { params: ['i32'],     result: null,    desc: 'Print null terminated string' },
    },

    // ── Linear Algebra Module ────────────────────────────────────
    horizon_linalg: {
        matrix_create:        { params: ['i32', 'i32'], result: ['i32'], desc: 'Create matrix (rows, cols) -> id' },
        matrix_set:           { params: ['i32', 'i32', 'i32', 'f64'], result: null, desc: 'Set matrix element (id, r, c, val)' },
        matrix_get:           { params: ['i32', 'i32', 'i32'], result: ['f64'], desc: 'Get matrix element (id, r, c) -> val' },
        vector_create:        { params: ['i32'],     result: ['i32'], desc: 'Create vector (size) -> id' },
        vector_set:           { params: ['i32', 'i32', 'f64'], result: null, desc: 'Set vector element (id, idx, val)' },
        vector_get:           { params: ['i32', 'i32'], result: ['f64'], desc: 'Get vector element (id, idx) -> val' },
        vector_sort:          { params: ['i32'],     result: null,    desc: 'Sort vector in-place (id)' },
        vector_size:          { params: ['i32'],     result: ['i32'], desc: 'Get vector size (id)' },
        eigs:                 { params: ['i32'],     result: ['i32'], desc: 'Jacobi diagonalization (matrixId) -> eigsResultId' },
        eigs_res_get_values:  { params: ['i32'],     result: ['i32'], desc: 'Get values vector from EigsResult (id) -> vectorId' },
        eigs_res_get_vectors: { params: ['i32'],     result: ['i32'], desc: 'Get vectors matrix from EigsResult (id) -> matrixId' },
    },

    // ── Dataflow Module ──────────────────────────────────────────
    horizon_dataflow: {
        connect:              { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Connect outlet to inlet (srcUnit, srcOffset, destUnit, destOffset)' },
        register_on_update:   { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Register update callback (unitPtr, offset, callbackNamePtr, callbackNameLen)' },
        set_outlet_value_i32: { params: ['i32', 'i32', 'i32'],        result: null, desc: 'Set outlet value i32 (unitPtr, offset, value)' },
        set_outlet_value_f32: { params: ['i32', 'i32', 'f32'],        result: null, desc: 'Set outlet value f32 (unitPtr, offset, value)' },
    },
};


// ─── Helpers ─────────────────────────────────────────────────────────

/**
 * Get the Binaryen type constant for a WASM type string.
 * Used during WASM module construction.
 */
export function wasmTypeFromString(binaryen, typeStr) {
    switch (typeStr) {
        case 'i32': return binaryen.i32;
        case 'i64': return binaryen.i64;
        case 'f32': return binaryen.f32;
        case 'f64': return binaryen.f64;
        default: throw new Error(`Unknown WASM type: ${typeStr}`);
    }
}

/**
 * Build the full list of import declarations for a Binaryen module.
 * Returns an array of { namespace, name, params, result } objects.
 */
export function getAllImports() {
    const result = [];
    for (const [namespace, funcs] of Object.entries(WASM_IMPORTS)) {
        for (const [name, sig] of Object.entries(funcs)) {
            result.push({
                namespace,
                name,
                params: sig.params || [],
                result: sig.result,
                desc: sig.desc || '',
            });
        }
    }
    return result;
}

/**
 * Lookup an import signature by namespace and function name.
 */
export function getImportSignature(namespace, name) {
    const ns = WASM_IMPORTS[namespace];
    if (!ns) return null;
    return ns[name] || null;
}

/**
 * Dynamically register plugin-provided import signatures.
 */
export function registerPluginImports(pluginImports) {
    for (const [namespace, funcs] of Object.entries(pluginImports)) {
        if (!WASM_IMPORTS[namespace]) {
            WASM_IMPORTS[namespace] = {};
        }
        Object.assign(WASM_IMPORTS[namespace], funcs);
    }
}

