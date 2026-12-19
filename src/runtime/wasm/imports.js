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
        // Global Event Bus / Unit Registry (supports BroadcastStatement & NotifyStatement)
        register_unit:    { params: ['i32', 'i32', 'i32'], result: null,    desc: 'Register live unit instance in global bus (unitPtr, typePtr, typeLen)' },
        bus_get_count:    { params: ['i32', 'i32'],        result: ['i32'], desc: 'Snapshot & return count of live instances for type (typePtr, typeLen)' },
        bus_get_instance: { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Get live unitPtr at snapshot index (typePtr, typeLen, idx) -> unitPtr or 0' },
        // Scheduler: terminate all behaviors for a unit
        kill_unit:      { params: ['i32'],     result: null,    desc: 'Terminate all behaviors for a unit (unitPtr)' },
        // Memory lifecycle: check if unit is alive
        unit_is_alive:  { params: ['i32'],     result: ['i32'], desc: 'Check if unit instance is alive (unitPtr) -> 0/1' },
        // Shared<T> reference-counted box lifecycle
        shared_create:  { params: ['i32'],     result: ['i32'], desc: 'Create refcounted Shared<T> box (val) -> id' },
        shared_get:     { params: ['i32'],     result: ['i32'], desc: 'Get value from Shared<T> (id) -> val' },
        shared_refcount:{ params: ['i32'],     result: ['i32'], desc: 'Get refcount of Shared<T> (id) -> count' },
        shared_free:    { params: ['i32'],     result: null,    desc: 'Release Shared<T> handle (id)' },
        shared_is_alive:{ params: ['i32'],     result: ['i32'], desc: 'Check if Shared<T> is alive (id) -> 0/1' },
        // Print debug (dev-only)
        debug_i32:      { params: ['i32'],     result: null,    desc: 'Debug print an i32 value' },
        // Grow memory — request more pages
        grow_memory:    { params: ['i32'],     result: ['i32'], desc: 'Grow memory by N pages → new page count' },
        // Parallel for loop runner
        parallel_for:   { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Parallel for loop (start, end, funcIdx, contextPtr)' },
        parallel_for_async: { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Async parallel for loop via Web Workers (returns taskId or 0 for sync fallback)' },
        // Throw a runtime/validation error with a UTF-8 message from linear memory
        throw_error:    { params: ['i32', 'i32'], result: null, desc: 'Throw error (msgPtr, msgLen)' },
        // String interpolation helpers (null-terminated UTF-8 pointers in linear memory)
        str_concat:     { params: ['i32', 'i32'], result: ['i32'], desc: 'Concatenate two C-strings → new ptr' },
        int_to_str:     { params: ['i32'],        result: ['i32'], desc: 'Format i32 as decimal C-string → ptr' },
        float_to_str:   { params: ['f32'],        result: ['i32'], desc: 'Format f32 as C-string → ptr' },
        bool_to_str:    { params: ['i32'],        result: ['i32'], desc: 'Format bool (0/1) as C-string → ptr' },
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
        window_is_key_down:     { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Check if key is pressed (win, keyPtr, keyLen) -> 0/1' },
        window_set_background:  { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Set window background RGB (win, r, g, b)' },
        window_set_title:       { params: ['i32', 'i32', 'i32'], result: null, desc: 'Set window title (win, ptr, len)' },
        window_mouse_x:         { params: ['i32'], result: ['i32'], desc: 'Get mouse X coordinate' },
        window_mouse_y:         { params: ['i32'], result: ['i32'], desc: 'Get mouse Y coordinate' },
        window_is_mouse_down:   { params: ['i32'], result: ['i32'], desc: 'Is left mouse button down -> 0/1' },
        window_consume_wheel:   { params: ['i32'], result: ['i32'], desc: 'Consume mouse wheel delta' },
        window_wait_next_frame: { params: ['i32'], result: ['f32'], desc: 'Wait for next UI frame -> dt' },
        create_label:           { params: ['i32', 'i32'], result: ['i32'], desc: 'Create Label (ptr, len) -> label_handle' },
        label_set_text:         { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Set label text -> label_handle' },
        label_set_position:     { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Set label position -> label_handle' },
        label_set_color:        { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Set label RGB color -> label_handle' },
        label_set_background:   { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Set label background RGB -> label_handle' },
        create_virtual_window:  { params: ['i32', 'i32'], result: ['i32'], desc: 'Create VirtualWindow (w, h) -> vw_handle' },
        vwin_set_viewport:      { params: ['i32', 'i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Set VirtualWindow viewport -> vw_handle' },
        vwin_set_border:        { params: ['i32', 'i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Set VirtualWindow border -> vw_handle' },
    },

    // ── UI2D Module (Horizon.UI2D) ───────────────────────────────
    horizon_ui2d: {
        create_sprite:       { params: [],                 result: ['i32'], desc: 'Create sprite → sprite_handle' },
        sprite_set_image:    { params: ['i32', 'i32'],     result: null,    desc: 'Set sprite image (sprite_handle, image_handle)' },
        sprite_set_scale:    { params: ['i32', 'f32', 'f32'], result: null, desc: 'Set sprite scale (sprite_handle, sx, sy)' },
        sprite_set_position: { params: ['i32', 'f32', 'f32'], result: null, desc: 'Set sprite position (sprite_handle, x, y)' },
        sprite_set_rotation: { params: ['i32', 'f32'],     result: null,    desc: 'Set sprite rotation (sprite_handle, r)' },
        sprite_set_visible:  { params: ['i32', 'i32'],     result: null,    desc: 'Set sprite visibility (sprite_handle, visible)' },
        fbc_create:          { params: ['i32', 'i32'],     result: ['i32'], desc: 'Create frame buffer canvas (w, h) -> fbc_handle' },
        fbc_add:             { params: ['i32', 'i32'],     result: null,    desc: 'Add floating sprite to FBC (fbc_handle, sprite_handle)' },
        fbc_clear:           { params: ['i32', 'i32', 'i32'], result: null,    desc: 'Clear FBC pixels (fbc_handle, color_ptr, color_len)' },
        fbc_begin_frame:     { params: ['i32'],            result: null,    desc: 'Begin staged FBC frame' },
        fbc_present:         { params: ['i32'],            result: null,    desc: 'Present staged FBC frame' },
        fbc_set_pixel:       { params: ['i32', 'i32', 'i32', 'i32', 'i32', 'i32'], result: null, desc: 'Set FBC pixel RGB (fbc, x, y, r, g, b)' },
        fbc_draw_rect:       { params: ['i32', 'f32', 'f32', 'f32', 'f32', 'i32', 'i32', 'i32'], result: null, desc: 'Draw rect on FBC' },
        fbc_draw_line:       { params: ['i32', 'f32', 'f32', 'f32', 'f32', 'i32', 'i32', 'f32'], result: null, desc: 'Draw line on FBC' },
        fbc_draw_circle:     { params: ['i32', 'f32', 'f32', 'f32', 'i32', 'i32', 'i32'], result: null, desc: 'Draw circle on FBC' },
        fbc_draw_pixel:      { params: ['i32', 'f32', 'f32', 'i32', 'i32'], result: null, desc: 'Draw pixel on FBC' },
        fbc_blit_argb:       { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Blit [uint32] 0xFFRRGGBB pixel list onto FBC' },
    },

    // ── Gamepad Module (Horizon.System.Devices.Gamepad) ──────────
    horizon_gamepad: {
        create:           { params: ['i32'],               result: ['i32'], desc: 'Open gamepad by index -> handle' },
        create_virtual:   { params: ['i32', 'i32'],        result: ['i32'], desc: 'Create VirtualGamepad (profilePtr, len) -> handle' },
        is_connected:     { params: ['i32'],               result: ['i32'], desc: 'Is gamepad connected -> 0/1' },
        get_name:         { params: ['i32'],               result: ['i32'], desc: 'Get gamepad name -> strPtr' },
        get_profile_name: { params: ['i32'],               result: ['i32'], desc: 'Get profile name -> strPtr' },
        set_deadzone:     { params: ['i32', 'f32'],        result: ['i32'], desc: 'Set deadzone -> handle' },
        set_profile:      { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Set profile -> handle' },
        axis_count:       { params: ['i32'],               result: ['i32'], desc: 'Axis count' },
        button_count:     { params: ['i32'],               result: ['i32'], desc: 'Button count' },
        get_axis:         { params: ['i32', 'i32'],        result: ['f32'], desc: 'Get raw axis value' },
        is_button_down:   { params: ['i32', 'i32'],        result: ['i32'], desc: 'Is raw button pressed -> 0/1' },
        get_role_axis:    { params: ['i32', 'i32'],        result: ['f32'], desc: 'Get semantic axis by role id' },
        get_role_button:  { params: ['i32', 'i32'],        result: ['i32'], desc: 'Get semantic button by role id -> 0/1' },
        kill:             { params: ['i32'],               result: null,    desc: 'Stop gamepad polling' },
    },

    // ── Sound Module (Horizon.Sound) ─────────────────────────────
    horizon_sound: {
        audio_out_create:   { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Create AudioOut (rate, ch, buf) -> handle' },
        audio_out_is_open:  { params: ['i32'],               result: ['i32'], desc: 'Is AudioOut open -> 0/1' },
        audio_out_write:    { params: ['i32', 'i32'],        result: ['i32'], desc: 'Write sample list -> 0/1' },
        audio_out_close:    { params: ['i32'],               result: null,    desc: 'Close AudioOut' },
        node_create:        { params: ['i32', 'f32', 'f32', 'f32'], result: ['i32'], desc: 'Create sound graph node -> handle' },
        node_trigger:       { params: ['i32'],               result: null,    desc: 'Trigger percussive node' },
        node_set_param:     { params: ['i32', 'i32', 'i32', 'f32'], result: null, desc: 'Set float parameter on node' },
        node_set_voice:     { params: ['i32', 'i32', 'f32', 'i32'], result: null, desc: 'Set polyphonic voice (node, idx, freq, gate)' },
        node_render:        { params: ['i32', 'i32'],        result: ['i32'], desc: 'Render N frames -> listHandle' },
        node_get_scope:     { params: ['i32'],               result: ['i32'], desc: 'Get oscilloscope samples -> listHandle' },
    },

    // ── WebGPU WGSL Compute Dispatch ───────────────────────────────
    horizon_gpu: {
        dispatch: { params: ['i32', 'i32', 'i32', 'i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Dispatch WGSL compute kernel (kernelId, wgslPtr, wgslLen, dimX, dimY, uniformsListId, outListId) -> taskId (0 = CPU fallback)' },
    },

    // ── System / GPU / Cluster / External Module ─────────────────
    horizon_sys: {
        info_cores:            { params: [],             result: ['i32'], desc: 'Hardware CPU core count' },
        info_parallel_workers: { params: [],             result: ['i32'], desc: 'Recommended parallel worker count' },
        info_summary:          { params: [],             result: ['i32'], desc: 'System info summary -> strPtr' },
        gpu_is_available:      { params: [],             result: ['i32'], desc: 'Is GPU available -> 0/1' },
        gpu_backend:           { params: [],             result: ['i32'], desc: 'GPU backend name -> strPtr' },
        gpu_device_name:       { params: [],             result: ['i32'], desc: 'GPU device name -> strPtr' },
        gpu_attach_window:     { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Attach GPU interop -> 0/1' },
        gpu_is_zero_copy_active:{ params: [],            result: ['i32'], desc: 'Is GPU zero-copy active -> 0/1' },
        gpu_set_zero_copy:     { params: ['i32'],        result: null,    desc: 'Enable/disable zero copy' },
        cluster_discover:      { params: [],             result: ['i32'], desc: 'Discover cluster nodes -> count' },
        cluster_set_enabled:   { params: ['i32'],        result: null,    desc: 'Enable/disable distributed execution' },
        cluster_set_chunk_size:{ params: ['i32'],        result: null,    desc: 'Set distributed chunk size' },
        cluster_bind_owners:   { params: ['i32'],        result: null,    desc: 'Bind row owners list' },
        cluster_node_count:    { params: [],             result: ['i32'], desc: 'Cluster node count' },
        cluster_total_cores:   { params: [],             result: ['i32'], desc: 'Cluster total cores' },
        cluster_total_gpus:    { params: [],             result: ['i32'], desc: 'Cluster total GPUs' },
        cluster_summary:       { params: [],             result: ['i32'], desc: 'Cluster summary -> strPtr' },
        cluster_last_stats:    { params: [],             result: ['i32'], desc: 'Cluster last stats -> strPtr' },
        ext_mount:             { params: ['i32', 'i32'], result: ['i32'], desc: 'Mount external .hzp -> handle' },
        ext_unmount:           { params: ['i32'],        result: null,    desc: 'Unmount external .hzp' },
        ext_spawn:             { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Spawn unit from .hzp -> ptr' },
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
        list_index_of:               { params: ['i32', 'i32'], result: ['i32'], desc: 'First index of val in list (id, val) -> idx or -1' },
        list_to_string:              { params: ['i32'],     result: ['i32'], desc: 'List to string ptr (id) -> strPtr' },
        list_slice:                  { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Slice a list (id, start, stop, step) -> new_list_id' },
        list_len:                    { params: ['i32'],     result: ['i32'], desc: 'Get list length (id) -> length' },
        list_free:                   { params: ['i32'],     result: null,    desc: 'Free list storage immediately (id)' },
        list_is_alive:               { params: ['i32'],     result: ['i32'], desc: 'Check if list is alive (id) -> 0/1' },
        list_fill:                   { params: ['i32', 'i32'], result: null, desc: 'Fill all elements of list with val (id, val)' },
        dict_create:                 { params: [],          result: ['i32'], desc: 'Create a dict -> handleId' },
        dict_set:                    { params: ['i32', 'i32', 'i32', 'i32'], result: null, desc: 'Set key/val in dict (id, keyPtr, keyLen, val)' },
        dict_get:                    { params: ['i32', 'i32', 'i32'], result: ['i32'], desc: 'Get val from dict (id, keyPtr, keyLen) -> val' },
        dict_get_default:            { params: ['i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Get val from dict with default (id, keyPtr, keyLen, defaultVal) -> val' },
        dict_remove:                 { params: ['i32', 'i32', 'i32'], result: null,    desc: 'Remove key from dict (id, keyPtr, keyLen)' },
        dict_to_string:              { params: ['i32'],     result: ['i32'], desc: 'Dict to string ptr (id) -> strPtr' },
        print_str_null_terminated:   { params: ['i32'],     result: null,    desc: 'Print null terminated string' },
    },

    // ── Contiguous Buffer Module (Buffer<T> / Bytes) ─────────────
    horizon_buffer: {
        buf_alloc:       { params: ['i32', 'i32', 'i32', 'i32', 'i32', 'i32'], result: ['i32'], desc: 'Allocate contiguous typed buffer (elemKind, d0, d1, d2, ndims, isGpu) -> handleId' },
        buf_free:        { params: ['i32'],            result: null,    desc: 'Free contiguous buffer immediately (id)' },
        buf_is_alive:    { params: ['i32'],            result: ['i32'], desc: 'Check if buffer is alive (id) -> 0/1' },
        buf_is_gpu:      { params: ['i32'],            result: ['i32'], desc: 'Check if buffer is GPU-resident (id) -> 0/1' },
        buf_len:         { params: ['i32'],            result: ['i32'], desc: 'Total element count of buffer (id) -> count' },
        buf_byte_len:    { params: ['i32'],            result: ['i32'], desc: 'Total byte length of buffer (id) -> bytes' },
        buf_dim:         { params: ['i32', 'i32'],     result: ['i32'], desc: 'Dimension size along axis (id, axis) -> dim' },
        buf_get_i32:     { params: ['i32', 'i32'],     result: ['i32'], desc: 'Get buffer element as i32 (id, idx) -> val' },
        buf_set_i32:     { params: ['i32', 'i32', 'i32'], result: null, desc: 'Set buffer element as i32 (id, idx, val)' },
        buf_get_f32:     { params: ['i32', 'i32'],     result: ['f32'], desc: 'Get buffer element as f32 (id, idx) -> val' },
        buf_set_f32:     { params: ['i32', 'i32', 'f32'], result: null, desc: 'Set buffer element as f32 (id, idx, val)' },
        buf_get_f64:     { params: ['i32', 'i32'],     result: ['f64'], desc: 'Get buffer element as f64 (id, idx) -> val' },
        buf_set_f64:     { params: ['i32', 'i32', 'f64'], result: null, desc: 'Set buffer element as f64 (id, idx, val)' },
        buf_fill_i32:    { params: ['i32', 'i32'],     result: null,    desc: 'Fill buffer with i32 value (id, val)' },
        buf_fill_f32:    { params: ['i32', 'f32'],     result: null,    desc: 'Fill buffer with f32 value (id, val)' },
        buf_fill_f64:    { params: ['i32', 'f64'],     result: null,    desc: 'Fill buffer with f64 value (id, val)' },
        buf_to_device:   { params: ['i32', 'i32'],     result: ['i32'], desc: 'Transfer buffer to GPU device (srcId, dstIdOr0) -> gpuBufId' },
        buf_from_device: { params: ['i32', 'i32'],     result: ['i32'], desc: 'Transfer buffer from GPU device (srcId, dstIdOr0) -> cpuBufId' },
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

