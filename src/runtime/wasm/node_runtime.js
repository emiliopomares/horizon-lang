import { Worker, isMainThread, parentPort } from 'worker_threads';
import { fileURLToPath } from 'url';
import { pluginRegistry } from '../../plugins/registry.js';

export class NodeWasmRuntime {
    constructor() {
        this.memory = null;       // Set after instantiation
        this.output = [];         // Captured output lines
        this.delayTasks = new Map();
        this.nextTaskId = 1;
        this.tasks = [];          // Cooperative tasks list
        this.killedUnits = new Set(); // List of killed unit pointers
        this.currentDelayTaskId = null; // Associated delay task ID for the current execution
        this.instance = null;
        this.windows = new Map();
        this.sprites = new Map();
        this.images = new Map();
        this.layouts = new Map();
        this.fbcs = new Map();
        this.nextUiId = 1;
        this.isPumping = false;
        
        // Horizon Collections mappings
        this.collections = new Map();
        this.nextCollectionId = 1;
        this.globalHp = 0x10000;

        // Horizon Contiguous Buffer mappings
        this.buffers = new Map();
        this.nextBufferId = 1;

        // Horizon Shared<T> mappings
        this.sharedStore = new Map();
        this.nextSharedId = 1;

        // Linalg mappings
        this.linalgStore = new Map();
        this.nextLinalgId = 1;
        this.workers = null;
        this.wasmModule = null;
        this.wasmBytes = null;

        // Dataflow mappings
        this.connections = [];
        this.onUpdateCallbacks = new Map();
        this.outletListeners = new Map();
    }

    registerOutletListener(unitPtr, fieldOffset, callback) {
        const key = `${unitPtr}_${fieldOffset}`;
        if (!this.outletListeners.has(key)) {
            this.outletListeners.set(key, []);
        }
        this.outletListeners.get(key).push(callback);
    }

    setInletValue(inletUnitPtr, inletOffset, val) {
        const view = new DataView(this.memory.buffer);
        view.setInt32(inletUnitPtr + inletOffset, val, true);

        // Run the onUpdate callback if registered!
        const callbackKey = `${inletUnitPtr}_${inletOffset}`;
        const callbackName = this.onUpdateCallbacks.get(callbackKey);
        if (callbackName) {
            const exportedFunc = this.instance.exports[callbackName];
            if (exportedFunc) {
                exportedFunc(inletUnitPtr, val);
            }
        }
    }

    allocString(str) {
        if (!this.memory) return 0;
        const bytes = new TextEncoder().encode(String(str) + '\0');
        const ptr = this.globalHp || 196608;
        this.globalHp = ptr + bytes.length;
        new Uint8Array(this.memory.buffer).set(bytes, ptr);
        return ptr;
    }

    readString(ptr, len = -1) {
        if (!this.memory || !ptr) return '';
        const mem = new Uint8Array(this.memory.buffer);
        if (len !== undefined && len >= 0) {
            return new TextDecoder().decode(mem.subarray(ptr, ptr + len));
        }
        let end = ptr;
        while (end < mem.length && mem[end] !== 0) end++;
        return new TextDecoder().decode(mem.subarray(ptr, end));
    }

    /**
     * Build the importObject for WebAssembly.instantiate().
     * Must be called before instantiation.
     */
    getImportObject(neededNamespaces = null) {
        const self = this;

        const baseImports = {
            horizon_rt: {
                throw_error:    (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    throw new Error(new TextDecoder().decode(bytes));
                },
                yield:          () => { /* no-op in sync mode */ },
                schedule_delay: (seconds) => {
                    const id = self.nextTaskId++;
                    self.delayTasks.set(id, {
                        start: Date.now(),
                        durationMs: seconds * 1000,
                    });
                    self.currentDelayTaskId = id;
                    return id;
                },
                check_delay: (taskId) => {
                    const task = self.delayTasks.get(taskId);
                    if (!task) return 1;
                    return (Date.now() - task.start >= task.durationMs) ? 1 : 0;
                },
                str_concat: (aPtr, bPtr) => self.allocString(self.readString(aPtr, -1) + self.readString(bPtr, -1)),
                int_to_str: (v) => self.allocString(String(v | 0)),
                float_to_str: (v) => self.allocString(Number.isFinite(v) ? (Math.abs(v - Math.round(v)) < 1e-4 ? String(Math.round(v)) : v.toFixed(2)) : '0'),
                bool_to_str: (v) => self.allocString(v ? 'true' : 'false'),
                await_task: (taskId) => {
                    // Re-register an existing task id as the current delay gate so the
                    // scheduler parks this behavior until the original delay expires.
                    self.currentDelayTaskId = taskId;
                },
                register_behavior: (unitPtr, namePtr, nameLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, namePtr, nameLen);
                    const behaviorName = new TextDecoder().decode(bytes);
                    console.log(`[runtime-debug] register_behavior: unitPtr=${unitPtr}, name=${behaviorName}`);
                    if (self.memory && self.memory.buffer) {
                        const view = new DataView(self.memory.buffer);
                        console.log(`  [heap-inspection] unitPtr: ${unitPtr}`);
                        for (let offset = 0; offset < 24; offset += 4) {
                            try {
                                const valI32 = view.getInt32(unitPtr + offset, true);
                                const valF32 = view.getFloat32(unitPtr + offset, true);
                                console.log(`    offset ${offset}: i32=${valI32}, f32=${valF32.toFixed(4)}`);
                            } catch (e) {
                                console.log(`    offset ${offset}: error ${e.message}`);
                            }
                        }
                    }
                    self.tasks.push({
                        id: self.nextTaskId++,
                        unitPtr: unitPtr,
                        funcName: behaviorName,
                        pc: 0,
                        state: 'ready',
                        delayTaskId: null,
                    });
                },
                register_unit: (unitPtr, typePtr, typeLen) => {
                    const typeName = self.readString(typePtr, typeLen);
                    if (!self._unitRegistry) self._unitRegistry = new Map();
                    let list = self._unitRegistry.get(typeName);
                    if (!list) { list = []; self._unitRegistry.set(typeName, list); }
                    if (!list.includes(unitPtr)) list.push(unitPtr);
                },
                bus_get_count: (typePtr, typeLen) => {
                    const typeName = self.readString(typePtr, typeLen);
                    if (!self._busSnapshots) self._busSnapshots = new Map();
                    const list = self._unitRegistry ? self._unitRegistry.get(typeName) : null;
                    const snap = list ? list.filter(p => !self.killedUnits.has(p)) : [];
                    self._busSnapshots.set(typeName, snap);
                    return snap.length;
                },
                bus_get_instance: (typePtr, typeLen, idx) => {
                    const typeName = self.readString(typePtr, typeLen);
                    const snap = self._busSnapshots ? self._busSnapshots.get(typeName) : null;
                    if (!snap || idx < 0 || idx >= snap.length) return 0;
                    const ptr = snap[idx];
                    return self.killedUnits.has(ptr) ? 0 : ptr;
                },
                kill_unit: (unitPtr) => {
                    self.killedUnits.add(unitPtr);
                    if (self._unitRegistry) {
                        for (const list of self._unitRegistry.values()) {
                            const i = list.indexOf(unitPtr);
                            if (i !== -1) list.splice(i, 1);
                        }
                    }
                },
                unit_is_alive: (unitPtr) => {
                    return (unitPtr !== 0 && !self.killedUnits.has(unitPtr)) ? 1 : 0;
                },
                shared_create: (val) => {
                    const id = self.nextSharedId++;
                    self.sharedStore.set(id, { val, refCount: 1, alive: true });
                    return id;
                },
                shared_get: (id) => {
                    const box = self.sharedStore.get(id);
                    return (box && box.alive) ? box.val : 0;
                },
                shared_refcount: (id) => {
                    const box = self.sharedStore.get(id);
                    return (box && box.alive) ? box.refCount : 0;
                },
                shared_free: (id) => {
                    const box = self.sharedStore.get(id);
                    if (box && box.alive) {
                        box.refCount = Math.max(0, box.refCount - 1);
                        if (box.refCount === 0) {
                            box.alive = false;
                            box.val = 0;
                            self.sharedStore.delete(id);
                        }
                    }
                },
                shared_is_alive: (id) => {
                    const box = self.sharedStore.get(id);
                    return (box && box.alive) ? 1 : 0;
                },
                debug_i32: (val) => {
                    process.stderr.write(`[debug] i32: ${val}\n`);
                },
                grow_memory: (pages) => {
                    // Memory growth handled by WASM runtime
                    return -1;
                },
                parallel_for_async: () => 0,
                parallel_for: (start, end, funcIdx, contextPtr) => {
                    const funcName = `_parallel_loop_${funcIdx}`;
                    const numIterations = end - start;
                    if (numIterations <= 0) return;

                    if (!self.wasmModule) {
                        self.wasmModule = new WebAssembly.Module(self.wasmBytes);
                    }

                    if (!self.workers) {
                        self.workers = [];
                        const filename = fileURLToPath(import.meta.url);

                        self.syncBuf = new SharedArrayBuffer(64);
                        self.syncArr = new Int32Array(self.syncBuf);
                        self.contextBuf = new SharedArrayBuffer(4096);

                        const numWorkers = 4;
                        for (let i = 0; i < numWorkers; i++) {
                            const worker = new Worker(filename);
                            worker.on('message', (msg) => {
                                if (msg.type === 'stdout') {
                                    process.stdout.write(msg.data);
                                    if (self.output.length === 0) self.output.push('');
                                    self.output[self.output.length - 1] += msg.data;
                                }
                            });
                            worker.on('error', (err) => {
                                console.error(`[worker-error]`, err);
                            });
                            self.workers.push(worker);
                        }

                        for (const worker of self.workers) {
                            worker.postMessage({
                                type: 'init',
                                wasmModule: self.wasmModule,
                                syncBuf: self.syncBuf,
                                contextBuf: self.contextBuf
                            });
                        }
                    }

                    const contextSize = 1024;
                    const mainMem = new Uint8Array(self.memory.buffer);
                    const contextShared = new Uint8Array(self.contextBuf);
                    contextShared.set(mainMem.subarray(contextPtr, contextPtr + contextSize));

                    const sync = self.syncArr;
                    Atomics.store(sync, 0, start);
                    Atomics.store(sync, 1, 0);
                    Atomics.store(sync, 2, end);
                    Atomics.store(sync, 3, funcIdx);
                    Atomics.store(sync, 4, contextPtr);
                    Atomics.store(sync, 5, 1);

                    Atomics.notify(sync, 5, -1);



                    while (Atomics.load(sync, 1) < numIterations) {
                        Atomics.wait(sync, 1, Atomics.load(sync, 1), 5);
                    }

                    Atomics.store(sync, 5, 0);
                },
            },

            horizon_io: {
                console_log_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const str = new TextDecoder().decode(bytes);
                    process.stdout.write(str + '\n');
                    self.output.push(str);
                },
                console_log_int: (val) => {
                    process.stdout.write(val.toString() + '\n');
                    self.output.push(val.toString());
                },
                console_log_float: (val) => {
                    process.stdout.write(val.toString() + '\n');
                    self.output.push(val.toString());
                },
                console_log_bool: (val) => {
                    const s = val ? 'true' : 'false';
                    process.stdout.write(s + '\n');
                    self.output.push(s);
                },
                read_key: () => {
                    // Blocking read not easily done in WASM
                    // Return 0 for now
                    return 0;
                },
                print_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const str = new TextDecoder().decode(bytes);
                    process.stdout.write(str);
                    if (self.output.length === 0) self.output.push('');
                    self.output[self.output.length - 1] += str;
                },
                print_int: (val) => {
                    process.stdout.write(val.toString());
                    if (self.output.length === 0) self.output.push('');
                    self.output[self.output.length - 1] += val.toString();
                },
                print_float: (val) => {
                    process.stdout.write(val.toString());
                    if (self.output.length === 0) self.output.push('');
                    self.output[self.output.length - 1] += val.toString();
                },
                print_bool: (val) => {
                    const s = val ? 'true' : 'false';
                    process.stdout.write(s);
                    if (self.output.length === 0) self.output.push('');
                    self.output[self.output.length - 1] += s;
                },
                print_newline: () => {
                    process.stdout.write('\n');
                    self.output.push('');
                },
            },

            horizon_ui: {
                create_window: (titlePtr, titleLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, titlePtr, titleLen);
                    const title = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    self.windows.set(id, { title: title || 'Horizon Window', root: null });
                    return id;
                },
                window_set_root: (winId, childId) => {
                    const win = self.windows.get(winId);
                    if (win) win.root = childId;
                },
                layout_create: (layoutType) => {
                    const id = self.nextUiId++;
                    self.layouts.set(id, { type: layoutType, children: [] });
                    return id;
                },
                layout_add: (layoutId, childId) => {
                    const layout = self.layouts.get(layoutId);
                    if (layout) layout.children.push(childId);
                },
                layout_set_child: (layoutId, childId) => {
                    const layout = self.layouts.get(layoutId);
                    if (layout) layout.children = [childId];
                },
                create_slider: (min, max) => {
                    const id = self.nextUiId++;
                    self.sliders = self.sliders || new Map();
                    self.sliders.set(id, { min, max, value: 0 });
                    return id;
                },
                slider_get_value: (id) => {
                    return self.sliders?.get(id)?.value || 0;
                },
                slider_set_value: (id, val) => {
                    if (self.sliders?.has(id)) self.sliders.get(id).value = val;
                },
                create_text: (contentPtr, contentLen, x, y) => {
                    const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen);
                    const content = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    self.texts = self.texts || new Map();
                    self.texts.set(id, { content, x, y });
                    return id;
                },
                text_set_content: (id, contentPtr, contentLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen);
                    const content = new TextDecoder().decode(bytes);
                    if (self.texts?.has(id)) self.texts.get(id).content = content;
                },
                text_set_value: (id, val) => {
                    if (self.texts?.has(id)) self.texts.get(id).content = val.toString();
                },
                create_bbox: (labelPtr, labelLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, labelPtr, labelLen);
                    const label = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    self.bboxes = self.bboxes || new Map();
                    self.bboxes.set(id, { label, x: 0, y: 0, w: 0, h: 0, visible: false });
                    return id;
                },
                bbox_update: (id, x, y, w, h) => {
                    const box = self.bboxes?.get(id);
                    if (box) { box.x = x; box.y = y; box.w = w; box.h = h; }
                },
                bbox_set_label: (id, labelPtr, labelLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, labelPtr, labelLen);
                    const label = new TextDecoder().decode(bytes);
                    const box = self.bboxes?.get(id);
                    if (box) box.label = label;
                },
                bbox_show: (id) => {
                    const box = self.bboxes?.get(id);
                    if (box) box.visible = true;
                },
                bbox_hide: (id) => {
                    const box = self.bboxes?.get(id);
                    if (box) box.visible = false;
                },
                window_is_key_down: () => 0,
                window_set_background: () => {},
                window_set_title: () => {},
                window_mouse_x: () => 0,
                window_mouse_y: () => 0,
                window_is_mouse_down: () => 0,
                window_consume_wheel: () => 0,
                window_wait_next_frame: () => 0.016,
                create_label: () => self.nextUiId++,
                label_set_text: (id) => id,
                label_set_position: (id) => id,
                label_set_color: (id) => id,
                label_set_background: (id) => id,
                create_virtual_window: () => self.nextUiId++,
                vwin_set_viewport: (id) => id,
                vwin_set_border: (id) => id,
            },

            horizon_ui2d: {
                create_sprite: () => {
                    const id = self.nextUiId++;
                    self.sprites.set(id, { image: null, x: 0, y: 0, sx: 1, sy: 1, r: 0 });
                    return id;
                },
                sprite_set_image: (spriteId, imageId) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) sprite.image = imageId;
                },
                sprite_set_scale: (spriteId, sx, sy) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) { sprite.sx = sx; sprite.sy = sy; }
                },
                sprite_set_position: (spriteId, x, y) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) { sprite.x = x; sprite.y = y; }
                },
                sprite_set_rotation: (spriteId, r) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) sprite.r = r;
                },
                sprite_set_visible: (spriteId, v) => {
                    const sprite = self.sprites.get(spriteId);
                    if (sprite) sprite.visible = Boolean(v);
                },
                fbc_create: (w, h) => {
                    const id = self.nextUiId++;
                    self.fbcs.set(id, { width: w, height: h, sprites: [], commands: [] });
                    return id;
                },
                fbc_add: (fbcId, spriteId) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) fbc.sprites.push(spriteId);
                },
                fbc_begin_frame: () => {},
                fbc_present: () => {},
                fbc_set_pixel: () => {},
                fbc_draw_rect: () => {},
                fbc_clear: (fbcId, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    const colorBytes = new Uint8Array(self.memory.buffer, colorPtr, colorLen === -1 ? 10 : colorLen);
                    let color = '#0f141c';
                    try {
                        color = new TextDecoder().decode(colorBytes).trim() || '#0f141c';
                    } catch (e) {}
                    if (fbc) {
                        fbc.commands = [];
                        fbc.clearColor = color;
                    }
                },
                fbc_draw_line: (fbcId, x1, y1, x2, y2, colorPtr, colorLen, thickness) => {
                    const fbc = self.fbcs.get(fbcId);
                    const colorBytes = new Uint8Array(self.memory.buffer, colorPtr, colorLen === -1 ? 10 : colorLen);
                    let color = 'default';
                    try {
                        color = new TextDecoder().decode(colorBytes);
                    } catch (e) {}
                    if (fbc) fbc.commands.push({ type: 'line', x1, y1, x2, y2, color, thickness });
                },
                fbc_draw_circle: (fbcId, cx, cy, r, colorPtr, colorLen, fill) => {
                    const fbc = self.fbcs.get(fbcId);
                    const colorBytes = new Uint8Array(self.memory.buffer, colorPtr, colorLen === -1 ? 10 : colorLen);
                    let color = 'default';
                    try {
                        color = new TextDecoder().decode(colorBytes);
                    } catch (e) {}
                    if (fbc) fbc.commands.push({ type: 'circle', cx, cy, r, color, fill });
                },
                fbc_draw_pixel: (fbcId, x, y, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    const colorBytes = new Uint8Array(self.memory.buffer, colorPtr, colorLen === -1 ? 10 : colorLen);
                    let color = 'default';
                    try {
                        color = new TextDecoder().decode(colorBytes);
                    } catch (e) {}
                    if (fbc) fbc.commands.push({ type: 'pixel', x, y, color });
                },
            },

            horizon_image: {
                load: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const path = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    self.images.set(id, path);
                    return id;
                },
            },

            horizon_devices: {
                find_devices: () => {
                    const id = self.nextCollectionId++;
                    const devPath = "/dev/video0";
                    const bytes = new TextEncoder().encode(devPath);
                    const ptr = self.globalHp;
                    const bufferBytes = new Uint8Array(self.memory.buffer);
                    bufferBytes.set(bytes, ptr);
                    bufferBytes[ptr + bytes.length] = 0;
                    self.globalHp += (bytes.length + 1);
                    self.globalHp = (self.globalHp + 3) & ~3;
                    
                    self.collections.set(id, { type: 'list', data: [ptr] });
                    return id;
                },
                get_camera: (pathPtr) => {
                    let path = '';
                    const bytes = new Uint8Array(self.memory.buffer);
                    let i = pathPtr;
                    while (bytes[i] !== 0) {
                        path += String.fromCharCode(bytes[i]);
                        i++;
                    }
                    const cameraHandle = self.nextUiId++;
                    return cameraHandle;
                },
            },

            horizon_collections: {
                list_create: (size = 0) => {
                    const id = self.nextCollectionId++;
                    const arr = size > 0 ? Array(size).fill(0) : [];
                    self.collections.set(id, { type: 'list', data: arr });
                    return id;
                },
                list_append: (id, val) => {
                    const list = self.collections.get(id);
                    if (list) list.data.push(val);
                },
                list_get: (id, index) => {
                    const list = self.collections.get(id);
                    return list ? list.data[index] : 0;
                },
                list_set: (id, index, val) => {
                    const list = self.collections.get(id);
                    if (list) list.data[index] = val;
                },
                list_remove_at: (id, index) => {
                    const list = self.collections.get(id);
                    if (list) list.data.splice(index, 1);
                },
                list_remove: (id, val) => {
                    const list = self.collections.get(id);
                    if (list) {
                        const idx = list.data.indexOf(val);
                        if (idx !== -1) list.data.splice(idx, 1);
                    }
                },
                list_contains: (id, val) => {
                    const list = self.collections.get(id);
                    return list ? (list.data.includes(val) ? 1 : 0) : 0;
                },
                list_index_of: (id, val) => {
                    const list = self.collections.get(id);
                    return list ? list.data.indexOf(val) : -1;
                },
                list_len: (id) => {
                    const list = self.collections.get(id);
                    return (list && !list.freed) ? list.data.length : 0;
                },
                list_free: (id) => {
                    const list = self.collections.get(id);
                    if (list && list.type === 'list') {
                        list.data.length = 0;
                        list.freed = true;
                        self.collections.delete(id);
                    }
                },
                list_is_alive: (id) => {
                    const list = self.collections.get(id);
                    return (list && !list.freed) ? 1 : 0;
                },
                list_fill: (id, val) => {
                    const list = self.collections.get(id);
                    if (list && !list.freed && Array.isArray(list.data)) {
                        list.data.fill(val);
                    }
                },
                list_slice: (id, start, stop, step) => {
                    const list = self.collections.get(id);
                    if (!list) return 0;
                    const n = list.data.length;
                    const res = [];
                    if (step > 0) {
                        if (start === -1000000) start = 0;
                        else if (start < 0) start += n;
                        if (stop === -1000000 || stop === 2147483647) stop = n;
                        else if (stop < 0) stop += n;
                        
                        if (start < 0) start = 0;
                        for (let i = start; i < stop; i += step) {
                            if (i >= 0 && i < n) res.push(list.data[i]);
                        }
                    } else if (step < 0) {
                        if (start === -1000000) start = n - 1;
                        else if (start < 0) start += n;
                        if (stop === -1000000 || stop === 2147483647) stop = -1;
                        else if (stop < 0) stop += n;
                        
                        if (start >= n) start = n - 1;
                        for (let i = start; i > stop; i += step) {
                            if (i >= 0 && i < n) res.push(list.data[i]);
                        }
                    }
                    const newId = self.nextCollectionId++;
                    self.collections.set(newId, { type: 'list', data: res });
                    return newId;
                },
                list_to_string: (id) => {
                    const list = self.collections.get(id);
                    const s = list ? ("[" + list.data.join(", ") + "]") : "[]";
                    const encoder = new TextEncoder();
                    const bytes = encoder.encode(s);
                    const ptr = self.globalHp;
                    const bufferBytes = new Uint8Array(self.memory.buffer);
                    bufferBytes.set(bytes, ptr);
                    bufferBytes[ptr + bytes.length] = 0;
                    self.globalHp += (bytes.length + 1);
                    self.globalHp = (self.globalHp + 3) & ~3;
                    return ptr;
                },
                dict_create: () => {
                    const id = self.nextCollectionId++;
                    self.collections.set(id, { type: 'dict', data: new Map() });
                    return id;
                },
                dict_set: (id, keyPtr, keyLen, val) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    if (dict) dict.data.set(key, val);
                },
                dict_get: (id, keyPtr, keyLen) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    return dict && dict.data.has(key) ? dict.data.get(key) : 0;
                },
                dict_get_default: (id, keyPtr, keyLen, defaultVal) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    return dict && dict.data.has(key) ? dict.data.get(key) : defaultVal;
                },
                dict_remove: (id, keyPtr, keyLen) => {
                    const dict = self.collections.get(id);
                    const key = keyLen === -1 ? (() => {
                        let s = '';
                        const view = new Uint8Array(self.memory.buffer);
                        let i = keyPtr;
                        while (view[i] !== 0) {
                            s += String.fromCharCode(view[i]);
                            i++;
                        }
                        return s;
                    })() : new TextDecoder().decode(new Uint8Array(self.memory.buffer, keyPtr, keyLen));
                    if (dict) dict.data.delete(key);
                },
                dict_to_string: (id) => {
                    const dict = self.collections.get(id);
                    const pairsStr = [];
                    if (dict) {
                        for (const [k, v] of dict.data.entries()) {
                            pairsStr.push(`"${k}": ${v}`);
                        }
                    }
                    const s = "{" + pairsStr.join(", ") + "}";
                    const encoder = new TextEncoder();
                    const bytes = encoder.encode(s);
                    const ptr = self.globalHp;
                    const bufferBytes = new Uint8Array(self.memory.buffer);
                    bufferBytes.set(bytes, ptr);
                    bufferBytes[ptr + bytes.length] = 0;
                    self.globalHp += (bytes.length + 1);
                    self.globalHp = (self.globalHp + 3) & ~3;
                    return ptr;
                },
                print_str_null_terminated: (ptr) => {
                    let s = '';
                    const bytes = new Uint8Array(self.memory.buffer);
                    let i = ptr;
                    while (bytes[i] !== 0) {
                        s += String.fromCharCode(bytes[i]);
                        i++;
                    }
                    process.stdout.write(s);
                    if (self.output.length === 0) self.output.push('');
                    self.output[self.output.length - 1] += s;
                }
            },

            horizon_buffer: (() => {
                const makeTypedArray = (elemKind, count) => {
                    switch (elemKind) {
                        case 0: return new Uint8Array(count);
                        case 1: return new Int32Array(count);
                        case 2: return new Uint32Array(count);
                        case 3: return new Float32Array(count);
                        case 4: return new Float64Array(count);
                        default: return new Int32Array(count);
                    }
                };
                return {
                    buf_alloc: (elemKind, d0, d1, d2, ndims, isGpu) => {
                        const n = Math.max(1, Math.min(3, ndims | 0));
                        const s0 = Math.max(0, d0 | 0);
                        const s1 = n >= 2 ? Math.max(0, d1 | 0) : 1;
                        const s2 = n >= 3 ? Math.max(0, d2 | 0) : 1;
                        const shape = n === 3 ? [s0, s1, s2] : (n === 2 ? [s0, s1] : [s0]);
                        const count = s0 * s1 * s2;
                        const data = makeTypedArray(elemKind, count);
                        const id = self.nextBufferId++;
                        self.buffers.set(id, {
                            data,
                            elemKind,
                            shape,
                            count,
                            isGpu: Boolean(isGpu),
                            alive: true,
                            generation: 1,
                            gpuBuf: null,
                        });
                        return id;
                    },
                    buf_free: (id) => {
                        const buf = self.buffers.get(id);
                        if (!buf) return;
                        buf.data = null;
                        buf.alive = false;
                        buf.count = 0;
                        buf.generation++;
                        if (buf.gpuBuf) {
                            try { buf.gpuBuf.destroy(); } catch (e) {}
                            buf.gpuBuf = null;
                        }
                    },
                    buf_is_alive: (id) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive) ? 1 : 0;
                    },
                    buf_is_gpu: (id) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && buf.isGpu) ? 1 : 0;
                    },
                    buf_len: (id) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive) ? buf.count : 0;
                    },
                    buf_byte_len: (id) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && buf.data) ? buf.data.byteLength : 0;
                    },
                    buf_dim: (id, axis) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && axis >= 0 && axis < buf.shape.length) ? buf.shape[axis] : 0;
                    },
                    buf_get_i32: (id, idx) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) ? (buf.data[idx] | 0) : 0;
                    },
                    buf_set_i32: (id, idx, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) buf.data[idx] = val;
                    },
                    buf_get_f32: (id, idx) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) ? Math.fround(buf.data[idx]) : 0.0;
                    },
                    buf_set_f32: (id, idx, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) buf.data[idx] = val;
                    },
                    buf_get_f64: (id, idx) => {
                        const buf = self.buffers.get(id);
                        return (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) ? Number(buf.data[idx]) : 0.0;
                    },
                    buf_set_f64: (id, idx, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data && idx >= 0 && idx < buf.count) buf.data[idx] = val;
                    },
                    buf_fill_i32: (id, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data) buf.data.fill(val);
                    },
                    buf_fill_f32: (id, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data) buf.data.fill(val);
                    },
                    buf_fill_f64: (id, val) => {
                        const buf = self.buffers.get(id);
                        if (buf && buf.alive && buf.data) buf.data.fill(val);
                    },
                    buf_to_device: (srcId, dstId) => {
                        const src = self.buffers.get(srcId);
                        if (!src || !src.alive || !src.data) return 0;
                        if (dstId > 0) {
                            const dst = self.buffers.get(dstId);
                            if (dst && dst.alive && dst.data) {
                                dst.data.set(src.data.subarray(0, Math.min(src.data.length, dst.data.length)));
                                dst.isGpu = true;
                            }
                            return dstId;
                        }
                        const cloned = makeTypedArray(src.elemKind, src.count);
                        cloned.set(src.data);
                        const newId = self.nextBufferId++;
                        self.buffers.set(newId, {
                            data: cloned,
                            elemKind: src.elemKind,
                            shape: src.shape.slice(),
                            count: src.count,
                            isGpu: true,
                            alive: true,
                            generation: 1,
                            gpuBuf: null,
                        });
                        return newId;
                    },
                    buf_from_device: (srcId, dstId) => {
                        const src = self.buffers.get(srcId);
                        if (!src || !src.alive || !src.data) return 0;
                        if (dstId > 0) {
                            const dst = self.buffers.get(dstId);
                            if (dst && dst.alive && dst.data) {
                                dst.data.set(src.data.subarray(0, Math.min(src.data.length, dst.data.length)));
                            }
                            return dstId;
                        }
                        const cloned = makeTypedArray(src.elemKind, src.count);
                        cloned.set(src.data);
                        const newId = self.nextBufferId++;
                        self.buffers.set(newId, {
                            data: cloned,
                            elemKind: src.elemKind,
                            shape: src.shape.slice(),
                            count: src.count,
                            isGpu: false,
                            alive: true,
                            generation: 1,
                            gpuBuf: null,
                        });
                        return newId;
                    },
                };
            })(),

            horizon_async: {
                delay: (seconds) => {
                    const end = Date.now() + seconds * 1000;
                    while (Date.now() < end) {
                        self.pumpScheduler();
                    }
                },
            },

            horizon_time: {
                get_timestamp: () => {
                    return Date.now();
                },
            },

            horizon_random: {
                uniform_int: (from, to) => {
                    return from + Math.floor(Math.random() * (to - from + 1));
                },
                uniform_float: (from, to) => {
                    return from + Math.random() * (to - from);
                },
            },

            horizon_math: {
                exp:   (x) => Math.exp(x),
                sqrt:  (x) => Math.sqrt(x),
                sin:   (x) => Math.sin(x),
                cos:   (x) => Math.cos(x),
                abs:   (x) => Math.abs(x),
                floor: (x) => Math.floor(x),
                ceil:  (x) => Math.ceil(x),
                pow:   (base, exp) => Math.pow(base, exp),
            },

            horizon_linalg: {
                matrix_create: (rows, cols) => {
                    const id = self.nextLinalgId++;
                    self.linalgStore.set(id, { type: 'matrix', rows, cols, data: Array(rows * cols).fill(0.0) });
                    return id;
                },
                matrix_set: (id, r, c, val) => {
                    const mat = self.linalgStore.get(id);
                    if (mat) mat.data[r * mat.cols + c] = val;
                },
                matrix_get: (id, r, c) => {
                    const mat = self.linalgStore.get(id);
                    return mat ? mat.data[r * mat.cols + c] : 0.0;
                },
                vector_create: (size) => {
                    const id = self.nextLinalgId++;
                    self.linalgStore.set(id, { type: 'vector', size, data: Array(size).fill(0.0) });
                    return id;
                },
                vector_set: (id, idx, val) => {
                    const vec = self.linalgStore.get(id);
                    if (vec) vec.data[idx] = val;
                },
                vector_get: (id, idx) => {
                    const vec = self.linalgStore.get(id);
                    return vec ? vec.data[idx] : 0.0;
                },
                vector_sort: (id) => {
                    const vec = self.linalgStore.get(id);
                    if (vec) vec.data.sort((a, b) => a - b);
                },
                vector_size: (id) => {
                    const vec = self.linalgStore.get(id);
                    return vec ? vec.size : 0;
                },
                eigs: (matrixId) => {
                    const mat = self.linalgStore.get(matrixId);
                    if (!mat) return 0;
                    const n = mat.rows;
                    const A = mat.data.slice();
                    const V = Array(n * n).fill(0.0);
                    for (let i = 0; i < n; i++) V[i * n + i] = 1.0;

                    // Symmetrize A
                    for (let i = 0; i < n; i++) {
                        for (let j = i + 1; j < n; j++) {
                            const val = 0.5 * (A[i * n + j] + A[j * n + i]);
                            A[i * n + j] = val;
                            A[j * n + i] = val;
                        }
                    }

                    const max_sweeps = 50;
                    const eps = 1e-15;

                    for (let sweep = 0; sweep < max_sweeps; sweep++) {
                        let sum = 0.0;
                        for (let i = 0; i < n - 1; i++) {
                            for (let j = i + 1; j < n; j++) {
                                sum += Math.abs(A[i * n + j]);
                            }
                        }
                        if (sum < eps) {
                            break; // Converged!
                        }

                        const thresh = (sweep < 3) ? (0.2 * sum / (n * n)) : 0.0;

                        for (let p = 0; p < n; p++) {
                            for (let q = p + 1; q < n; q++) {
                                const apq = A[p * n + q];
                                const abs_apq = Math.abs(apq);
                                if (sweep > 3 && abs_apq < eps) {
                                    A[p * n + q] = 0.0;
                                    A[q * n + p] = 0.0;
                                    continue;
                                }
                                if (abs_apq < thresh) {
                                    continue;
                                }

                                const app = A[p * n + p];
                                const aqq = A[q * n + q];
                                const diff = aqq - app;
                                let t;
                                if (Math.abs(diff) < eps) {
                                    t = (apq > 0) ? 1.0 : -1.0;
                                } else {
                                    const phi = 0.5 * diff / apq;
                                    t = 1.0 / (Math.abs(phi) + Math.sqrt(1.0 + phi * phi));
                                    if (phi < 0.0) t = -t;
                                }

                                const c = 1.0 / Math.sqrt(1.0 + t * t);
                                const s = t * c;
                                const tau = s / (1.0 + c);

                                A[p * n + p] = app - t * apq;
                                A[q * n + q] = aqq + t * apq;
                                A[p * n + q] = 0.0;
                                A[q * n + p] = 0.0;

                                for (let i = 0; i < n; i++) {
                                    if (i !== p && i !== q) {
                                        const aip = A[i * n + p];
                                        const aiq = A[i * n + q];
                                        A[i * n + p] = aip - s * (aiq + tau * aip);
                                        A[p * n + i] = A[i * n + p];
                                        A[i * n + q] = aiq + s * (aip - tau * aiq);
                                        A[q * n + i] = A[i * n + q];
                                    }
                                }

                                for (let i = 0; i < n; i++) {
                                    const vip = V[i * n + p];
                                    const viq = V[i * n + q];
                                    V[i * n + p] = vip - s * (viq + tau * vip);
                                    V[i * n + q] = viq + s * (vip - tau * viq);
                                }
                            }
                        }
                    }

                    const eigs_vals = Array(n);
                    for (let i = 0; i < n; i++) eigs_vals[i] = A[i * n + i];
                    const valsId = self.nextLinalgId++;
                    self.linalgStore.set(valsId, { type: 'vector', size: n, data: eigs_vals });
                    const vectorsId = self.nextLinalgId++;
                    self.linalgStore.set(vectorsId, { type: 'matrix', rows: n, cols: n, data: V });
                    const eigsResId = self.nextLinalgId++;
                    self.linalgStore.set(eigsResId, { type: 'eigs_result', values: valsId, vectors: vectorsId });
                    return eigsResId;
                },
                eigs_res_get_values: (id) => {
                    const res = self.linalgStore.get(id);
                    return res ? res.values : 0;
                },
                eigs_res_get_vectors: (id) => {
                    const res = self.linalgStore.get(id);
                    return res ? res.vectors : 0;
                },
            },

            horizon_dataflow: {
                connect: (srcUnitPtr, srcFieldOffset, destUnitPtr, destFieldOffset) => {
                    self.connections.push({
                        srcUnitPtr,
                        srcFieldOffset,
                        destUnitPtr,
                        destFieldOffset
                    });
                    
                    // Synchronize initial value from source outlet to destination inlet!
                    const view = new DataView(self.memory.buffer);
                    const val = view.getInt32(srcUnitPtr + srcFieldOffset, true);
                    view.setInt32(destUnitPtr + destFieldOffset, val, true);
                },
                register_on_update: (unitPtr, fieldOffset, callbackNamePtr, callbackNameLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, callbackNamePtr, callbackNameLen);
                    const callbackName = new TextDecoder().decode(bytes);
                    const key = `${unitPtr}_${fieldOffset}`;
                    self.onUpdateCallbacks.set(key, callbackName);
                },
                set_outlet_value_i32: (unitPtr, fieldOffset, val) => {
                    const view = new DataView(self.memory.buffer);
                    view.setInt32(unitPtr + fieldOffset, val, true);
                    
                    // Propagate to all connected inlets!
                    for (const conn of self.connections) {
                        if (conn.srcUnitPtr === unitPtr && conn.srcFieldOffset === fieldOffset) {
                            // Write to destination inlet's memory!
                            view.setInt32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                            
                            // Trigger onUpdate callback if registered!
                            const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                            const callbackName = self.onUpdateCallbacks.get(callbackKey);
                            if (callbackName) {
                                const exportedFunc = self.instance.exports[callbackName];
                                if (exportedFunc) {
                                    exportedFunc(conn.destUnitPtr, val);
                                } else {
                                    console.warn(`[dataflow-warning] Callback exported function '${callbackName}' not found on WASM exports`);
                                }
                            }
                        }
                    }

                    // Trigger registered outlet listeners!
                    const listenerKey = `${unitPtr}_${fieldOffset}`;
                    if (self.outletListeners.has(listenerKey)) {
                        for (const cb of self.outletListeners.get(listenerKey)) {
                            cb(val);
                        }
                    }
                },
                set_outlet_value_f32: (unitPtr, fieldOffset, val) => {
                    const view = new DataView(self.memory.buffer);
                    view.setFloat32(unitPtr + fieldOffset, val, true);
                    
                    // Propagate to all connected inlets!
                    for (const conn of self.connections) {
                        if (conn.srcUnitPtr === unitPtr && conn.srcFieldOffset === fieldOffset) {
                            // Write to destination inlet's memory!
                            view.setFloat32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                            
                            // Trigger onUpdate callback if registered!
                            const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                            const callbackName = self.onUpdateCallbacks.get(callbackKey);
                            if (callbackName) {
                                const exportedFunc = self.instance.exports[callbackName];
                                if (exportedFunc) {
                                    exportedFunc(conn.destUnitPtr, val);
                                } else {
                                    console.warn(`[dataflow-warning] Callback exported function '${callbackName}' not found on WASM exports`);
                                }
                            }
                        }
                    }

                    // Trigger registered outlet listeners!
                    const listenerKey = `${unitPtr}_${fieldOffset}`;
                    if (self.outletListeners.has(listenerKey)) {
                        for (const cb of self.outletListeners.get(listenerKey)) {
                            cb(val);
                        }
                    }
                }
            },
            horizon_gamepad: {
                create: () => self.nextUiId++,
                create_virtual: () => self.nextUiId++,
                is_connected: () => 0,
                get_name: () => self.allocString('None'),
                get_profile_name: () => self.allocString('none'),
                set_deadzone: (id) => id,
                set_profile: (id) => id,
                axis_count: () => 0,
                button_count: () => 0,
                get_axis: () => 0.0,
                is_button_down: () => 0,
                get_role_axis: () => 0.0,
                get_role_button: () => 0,
                kill: () => {},
            },

            horizon_sound: {
                audio_out_create: () => self.nextUiId++,
                audio_out_is_open: () => 0,
                audio_out_write: () => 0,
                audio_out_close: () => {},
                node_create: () => self.nextUiId++,
                node_trigger: () => {},
                node_set_param: () => {},
                node_set_voice: () => {},
                node_render: () => {
                    const id = self.nextCollectionId++;
                    self.collections.set(id, []);
                    return id;
                },
                node_get_scope: () => {
                    const id = self.nextCollectionId++;
                    self.collections.set(id, []);
                    return id;
                },
            },

            horizon_sys: {
                info_cores: () => 4,
                info_parallel_workers: () => 4,
                info_summary: () => self.allocString('wasm/node'),
                gpu_is_available: () => 0,
                gpu_backend: () => self.allocString('cpu'),
                gpu_device_name: () => self.allocString('WASM CPU Fallback'),
                gpu_attach_window: () => 0,
                gpu_is_zero_copy_active: () => 0,
                gpu_set_zero_copy: () => {},
                cluster_discover: () => 0,
                cluster_set_enabled: () => {},
                cluster_set_chunk_size: () => {},
                cluster_bind_owners: () => {},
                cluster_node_count: () => 1,
                cluster_total_cores: () => 4,
                cluster_total_gpus: () => 0,
                cluster_summary: () => self.allocString('1 node (wasm local)'),
                cluster_last_stats: () => self.allocString('local: 1 chunk'),
                ext_mount: () => self.nextUiId++,
                ext_unmount: () => {},
                ext_spawn: () => 0,
            }
        };

        // Pay-for-what-you-use: if neededNamespaces is provided, only expose namespaces
        // actually declared in the .hzc module's WASM Import Section.
        if (neededNamespaces) {
            const filtered = {};
            for (const ns of neededNamespaces) {
                if (baseImports[ns]) {
                    filtered[ns] = baseImports[ns];
                }
            }
            const needsPlugin = [...neededNamespaces].some(ns => !filtered[ns]);
            if (needsPlugin) {
                const pluginImports = pluginRegistry.getHostImplementations(self);
                for (const ns of neededNamespaces) {
                    if (!filtered[ns] && pluginImports[ns]) {
                        filtered[ns] = pluginImports[ns];
                    }
                }
            }
            return filtered;
        }

        const pluginImports = pluginRegistry.getHostImplementations(self);
        return Object.assign(baseImports, pluginImports);
    }

    /**
     * Load and execute a .hzc (WASM) file.
     * Returns the captured output.
     */
    async run(wasmBytes, options = {}) {
        this.wasmBytes = wasmBytes;
        const wasmModule = await WebAssembly.compile(wasmBytes);
        this.wasmModule = wasmModule;
        const neededNamespaces = new Set(WebAssembly.Module.imports(wasmModule).map(i => i.module));

        // Pay-for-what-you-use portable GUI host: only load browser_host.js when
        // the .hzc binary actually imports horizon_ui or horizon_ui2d.
        const needsGui = neededNamespaces.has('horizon_ui') || neededNamespaces.has('horizon_ui2d');
        const headless = Boolean(options.headless || process.env.HORIZON_HEADLESS === '1' || process.argv.includes('--headless'));
        if (needsGui && !headless) {
            const { launchBrowserWasmHost } = await import('./browser_host.js');
            await launchBrowserWasmHost(wasmBytes, {
                title: options.title || 'Horizon WASM',
                imports: [...neededNamespaces],
            });
            return this.output;
        }

        const importObject = this.getImportObject(neededNamespaces);
        const instance = await WebAssembly.instantiate(wasmModule, importObject);

        // Capture the memory and instance reference
        this.instance = instance;
        this.memory = instance.exports.memory;

        // Run the entry point
        if (instance.exports._start) {
            instance.exports._start();
        } else {
            throw new Error('No _start export found in .hzc module');
        }

        // Cooperative Event Loop Scheduler
        while (this.tasks.length > 0) {
            this.pumpScheduler();
            if (this.tasks.some(t => t.state === 'delayed')) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
        }

        if (this.workers) {
            for (const worker of this.workers) {
                worker.terminate();
            }
            this.workers = null;
        }

        return this.output;
    }

    pumpScheduler() {
        if (!this.instance || this.isPumping) return;
        this.isPumping = true;
        try {
            // Filter out tasks for killed units
            this.tasks = this.tasks.filter(t => !this.killedUnits.has(t.unitPtr));
            if (this.tasks.length === 0) return;

            let processedAny = false;

            for (let i = 0; i < this.tasks.length; i++) {
                const task = this.tasks[i];

                // Filter out tasks if they belong to a killed unit
                if (this.killedUnits.has(task.unitPtr)) {
                    task.state = 'completed';
                    continue;
                }
                
                // Check if task is delayed
                if (task.state === 'delayed') {
                    const delayTask = this.delayTasks.get(task.delayTaskId);
                    if (delayTask && Date.now() - delayTask.start >= delayTask.durationMs) {
                        task.state = 'ready';
                        task.delayTaskId = null;
                    }
                }

                if (task.state === 'ready') {
                    const func = this.instance.exports[task.funcName];
                    if (!func) {
                        console.error(`[runtime] Exported behavior function ${task.funcName} not found!`);
                        task.state = 'completed';
                        continue;
                    }

                    this.currentDelayTaskId = null;
                    const nextPc = func(task.unitPtr, task.pc);

                    if (nextPc === -1 || nextPc === 0) {
                        task.state = 'completed';
                    } else {
                        task.pc = nextPc;
                        if (this.currentDelayTaskId !== null) {
                            task.state = 'delayed';
                            task.delayTaskId = this.currentDelayTaskId;
                        }
                    }
                    processedAny = true;
                }
            }

            // Remove completed tasks
            this.tasks = this.tasks.filter(t => t.state !== 'completed');

            if (processedAny) {
                this.renderScreen();
            }
        } finally {
            this.isPumping = false;
        }
    }

    renderScreen() {
        let activeWindow = null;
        let rootSprite = null;

        for (const win of this.windows.values()) {
            activeWindow = win;
            if (win.root) {
                rootSprite = this.sprites.get(win.root);
            }
            break;
        }

        if (!activeWindow || !rootSprite) return;

        const width = 80;
        const height = 20;

        // Map ball coordinates (0..800, 0..600) to grid
        const ballX = Math.round((rootSprite.x / 800) * (width - 3)) + 1;
        const ballY = Math.round((rootSprite.y / 600) * (height - 3)) + 1;

        const emptyChar = ' ';
        const ballChar = '●'; // Clean standard circular dot

        // Clear console and cursor home
        // process.stdout.write('\x1B[2J\x1B[H');

        // Draw top border
        process.stdout.write('╔' + '═'.repeat(width - 2) + '╗\n');

        for (let y = 1; y < height - 1; y++) {
            process.stdout.write('║');
            for (let x = 1; x < width - 1; x++) {
                if (x === ballX && y === ballY) {
                    process.stdout.write(ballChar);
                } else {
                    process.stdout.write(emptyChar);
                }
            }
            process.stdout.write('║\n');
        }

        // Draw bottom border
        process.stdout.write('╚' + '═'.repeat(width - 2) + '╝\n');

        // Draw HUD stats
        const imgPath = rootSprite.image ? (this.images.get(rootSprite.image) || 'None') : 'None';
        console.log(`🌅  Horizon WASM Rendering Engine — Window: "${activeWindow.title}"`);
        console.log(`    Sprite: ${imgPath} | Scale: (${rootSprite.sx}, ${rootSprite.sy})`);
        console.log(`    Position: (${rootSprite.x.toFixed(2)}, ${rootSprite.y.toFixed(2)})`);
    }
}

// ─── Worker Thread Execution ──────────────────────────────────
if (!isMainThread) {
    let instance = null;
    let memory = null;
    const linalgStore = new Map();
    let nextLinalgId = 1;
    let syncArr = null;
    let contextBuf = null;

    parentPort.on('message', async (msg) => {
        if (msg.type === 'init') {
            const wasmModule = msg.wasmModule;
            syncArr = new Int32Array(msg.syncBuf);
            contextBuf = msg.contextBuf;

            const importObject = {
                horizon_rt: {
                    yield: () => {},
                    schedule_delay: () => 0,
                    check_delay: () => 1,
                    register_behavior: () => {},
                    kill_unit: () => {},
                    unit_is_alive: () => 0,
                    shared_create: () => 0,
                    shared_get: () => 0,
                    shared_refcount: () => 0,
                    shared_free: () => {},
                    shared_is_alive: () => 0,
                    debug_i32: (val) => process.stderr.write(`[worker-debug] i32: ${val}\n`),
                    grow_memory: () => -1,
                    parallel_for: () => {},
                    parallel_for_async: () => 0,
                    throw_error: (ptr, len) => {
                        const bytes = new Uint8Array(memory.buffer, ptr, len);
                        throw new Error(new TextDecoder().decode(bytes));
                    },
                },
                horizon_io: {
                    console_log_str: (ptr, len) => {
                        const bytes = new Uint8Array(memory.buffer, ptr, len);
                        const str = new TextDecoder().decode(bytes);
                        parentPort.postMessage({ type: 'stdout', data: str + '\n' });
                    },
                    console_log_int: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: val.toString() + '\n' });
                    },
                    console_log_float: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: val.toString() + '\n' });
                    },
                    console_log_bool: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: (val ? 'true' : 'false') + '\n' });
                    },
                    read_key: () => 0,
                    print_str: (ptr, len) => {
                        const bytes = new Uint8Array(memory.buffer, ptr, len);
                        const str = new TextDecoder().decode(bytes);
                        parentPort.postMessage({ type: 'stdout', data: str });
                    },
                    print_int: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: val.toString() });
                    },
                    print_float: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: val.toString() });
                    },
                    print_bool: (val) => {
                        parentPort.postMessage({ type: 'stdout', data: (val ? 'true' : 'false') });
                    },
                    print_newline: () => {
                        parentPort.postMessage({ type: 'stdout', data: '\n' });
                    },
                },
                horizon_collections: {
                    list_create: () => 0,
                    list_append: () => {},
                    list_get: () => 0,
                    list_set: () => {},
                    list_len: () => 0,
                    list_free: () => {},
                    list_is_alive: () => 0,
                    list_fill: () => {},
                    list_to_string: () => 0,
                },
                horizon_buffer: {
                    buf_alloc: () => 0,
                    buf_free: () => {},
                    buf_is_alive: () => 0,
                    buf_is_gpu: () => 0,
                    buf_len: () => 0,
                    buf_byte_len: () => 0,
                    buf_dim: () => 0,
                    buf_get_i32: () => 0,
                    buf_set_i32: () => {},
                    buf_get_f32: () => 0.0,
                    buf_set_f32: () => {},
                    buf_get_f64: () => 0.0,
                    buf_set_f64: () => {},
                    buf_fill_i32: () => {},
                    buf_fill_f32: () => {},
                    buf_fill_f64: () => {},
                    buf_to_device: () => 0,
                    buf_from_device: () => 0,
                },
                horizon_linalg: {
                    matrix_create: (rows, cols) => {
                        const id = nextLinalgId++;
                        linalgStore.set(id, { type: 'matrix', rows, cols, data: Array(rows * cols).fill(0.0) });
                        return id;
                    },
                    matrix_set: (id, r, c, val) => {
                        const mat = linalgStore.get(id);
                        if (mat) mat.data[r * mat.cols + c] = val;
                    },
                    matrix_get: (id, r, c) => {
                        const mat = linalgStore.get(id);
                        return mat ? mat.data[r * mat.cols + c] : 0.0;
                    },
                    vector_create: (size) => {
                        const id = nextLinalgId++;
                        linalgStore.set(id, { type: 'vector', size, data: Array(size).fill(0.0) });
                        return id;
                    },
                    vector_set: (id, idx, val) => {
                        const vec = linalgStore.get(id);
                        if (vec) vec.data[idx] = val;
                    },
                    vector_get: (id, idx) => {
                        const vec = linalgStore.get(id);
                        return vec ? vec.data[idx] : 0.0;
                    },
                    vector_sort: (id) => {
                        const vec = linalgStore.get(id);
                        if (vec) vec.data.sort((a, b) => a - b);
                    },
                    vector_size: (id) => {
                        const vec = linalgStore.get(id);
                        return vec ? vec.size : 0;
                    },
                    eigs: (matrixId) => {
                        const mat = linalgStore.get(matrixId);
                        if (!mat) return 0;
                        const n = mat.rows;
                        const A = mat.data.slice();
                        const V = Array(n * n).fill(0.0);
                        for (let i = 0; i < n; i++) V[i * n + i] = 1.0;

                        // Symmetrize A
                        for (let i = 0; i < n; i++) {
                            for (let j = i + 1; j < n; j++) {
                                const val = 0.5 * (A[i * n + j] + A[j * n + i]);
                                A[i * n + j] = val;
                                A[j * n + i] = val;
                            }
                        }

                        const max_sweeps = 50;
                        const eps = 1e-15;

                        for (let sweep = 0; sweep < max_sweeps; sweep++) {
                            let sum = 0.0;
                            for (let i = 0; i < n - 1; i++) {
                                for (let j = i + 1; j < n; j++) {
                                    sum += Math.abs(A[i * n + j]);
                                }
                            }
                            if (sum < eps) {
                                break; // Converged!
                            }

                            const thresh = (sweep < 3) ? (0.2 * sum / (n * n)) : 0.0;

                            for (let p = 0; p < n; p++) {
                                for (let q = p + 1; q < n; q++) {
                                    const apq = A[p * n + q];
                                    const abs_apq = Math.abs(apq);
                                    if (sweep > 3 && abs_apq < eps) {
                                        A[p * n + q] = 0.0;
                                        A[q * n + p] = 0.0;
                                        continue;
                                    }
                                    if (abs_apq < thresh) {
                                        continue;
                                    }

                                    const app = A[p * n + p];
                                    const aqq = A[q * n + q];
                                    const diff = aqq - app;
                                    let t;
                                    if (Math.abs(diff) < eps) {
                                        t = (apq > 0) ? 1.0 : -1.0;
                                    } else {
                                        const phi = 0.5 * diff / apq;
                                        t = 1.0 / (Math.abs(phi) + Math.sqrt(1.0 + phi * phi));
                                        if (phi < 0.0) t = -t;
                                    }

                                    const c = 1.0 / Math.sqrt(1.0 + t * t);
                                    const s = t * c;
                                    const tau = s / (1.0 + c);

                                    A[p * n + p] = app - t * apq;
                                    A[q * n + q] = aqq + t * apq;
                                    A[p * n + q] = 0.0;
                                    A[q * n + p] = 0.0;

                                    for (let i = 0; i < n; i++) {
                                        if (i !== p && i !== q) {
                                            const aip = A[i * n + p];
                                            const aiq = A[i * n + q];
                                            A[i * n + p] = aip - s * (aiq + tau * aip);
                                            A[p * n + i] = A[i * n + p];
                                            A[i * n + q] = aiq + s * (aip - tau * aiq);
                                            A[q * n + i] = A[i * n + q];
                                        }
                                    }

                                    for (let i = 0; i < n; i++) {
                                        const vip = V[i * n + p];
                                        const viq = V[i * n + q];
                                        V[i * n + p] = vip - s * (viq + tau * vip);
                                        V[i * n + q] = viq + s * (vip - tau * viq);
                                    }
                                }
                            }
                        }

                        const eigs_vals = Array(n);
                        for (let i = 0; i < n; i++) eigs_vals[i] = A[i * n + i];
                        const valsId = nextLinalgId++;
                        linalgStore.set(valsId, { type: 'vector', size: n, data: eigs_vals });
                        const vectorsId = nextLinalgId++;
                        linalgStore.set(vectorsId, { type: 'matrix', rows: n, cols: n, data: V });
                        const eigsResId = nextLinalgId++;
                        linalgStore.set(eigsResId, { type: 'eigs_result', values: valsId, vectors: vectorsId });
                        return eigsResId;
                    },
                    eigs_res_get_values: (id) => {
                        const res = linalgStore.get(id);
                        return res ? res.values : 0;
                    },
                    eigs_res_get_vectors: (id) => {
                        const res = linalgStore.get(id);
                        return res ? res.vectors : 0;
                    },
                },
                horizon_dataflow: {
                    connect: () => {},
                    register_on_update: () => {},
                    set_outlet_value_i32: () => {},
                    set_outlet_value_f32: () => {},
                },
                horizon_random: {
                    uniform_int: (from, to) => from + Math.floor(Math.random() * (to - from + 1)),
                    uniform_float: (from, to) => from + Math.random() * (to - from),
                },
                horizon_math: {
                    exp:   (x) => Math.exp(x),
                    sqrt:  (x) => Math.sqrt(x),
                    sin:   (x) => Math.sin(x),
                    cos:   (x) => Math.cos(x),
                    abs:   (x) => Math.abs(x),
                    floor: (x) => Math.floor(x),
                    ceil:  (x) => Math.ceil(x),
                    pow:   (base, exp) => Math.pow(base, exp),
                },
                horizon_time: {
                    get_timestamp: () => Date.now(),
                },
                horizon_async: {
                    delay: () => {},
                },
                horizon_ui: {
                    create_window: () => 0,
                    window_set_root: () => {},
                    layout_create: () => 0,
                    layout_add: () => {},
                    layout_set_child: () => {},
                    create_slider: () => 0,
                    slider_get_value: () => 0.0,
                    slider_set_value: () => {},
                    create_text: () => 0,
                    text_set_content: () => {},
                    text_set_value: () => {},
                    create_bbox: () => 0,
                    bbox_update: () => {},
                    bbox_set_label: () => {},
                    bbox_show: () => {},
                    bbox_hide: () => {},
                },
                horizon_ui2d: {
                    create_sprite: () => 0,
                    sprite_set_image: () => {},
                    sprite_set_scale: () => {},
                    sprite_set_position: () => {},
                    sprite_set_rotation: () => {},
                sprite_set_visible: () => {},
                },
                horizon_image: {
                    load: () => 0,
                },
                horizon_devices: {
                    find_devices: () => 0,
                    get_camera: () => 0,
                },
            };

            const instantiated = await WebAssembly.instantiate(wasmModule, importObject);
            instance = instantiated;
            memory = instance.exports.memory;

            startWorkerLoop();
        }
    });

    function startWorkerLoop() {
        const sync = syncArr;
        const contextShared = new Uint8Array(contextBuf);

        while (true) {
            while (Atomics.load(sync, 5) !== 1) {
                Atomics.wait(sync, 5, 0, 100);
            }

            while (Atomics.load(sync, 5) === 1) {
                const idx = Atomics.add(sync, 0, 1);
                const end = Atomics.load(sync, 2);
                if (idx < end) {
                    const funcIdx = Atomics.load(sync, 3);
                    const contextPtr = Atomics.load(sync, 4);
                    const funcName = `_parallel_loop_${funcIdx}`;

                    const contextSize = 1024;
                    const localMem = new Uint8Array(memory.buffer);
                    localMem.set(contextShared.subarray(0, contextSize), contextPtr);

                    const func = instance.exports[funcName];
                    if (func) {
                        func(contextPtr, idx);
                    }

                    Atomics.add(sync, 1, 1);
                    Atomics.notify(sync, 1, 1);
                } else {
                    break;
                }
            }

            Atomics.wait(sync, 5, 1, 5);
        }
    }
}
