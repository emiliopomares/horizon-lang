// ─── Modern Horizon Playground Templates ───────────────────────────
const EXAMPLES = {
    hello: `// Hello World & Math in Horizon (compiled to WASM)
from Horizon.System.IO import Console
from Horizon.Math import sqrt

square(n: int32): int32 {
    return n * n
}

Console.log("Welcome to the Horizon Web Playground!")

x: int32 = 7
sq: int32 = square(x)
r: float32 = sqrt(25.0)
Console.log($"square({x}) = {sq}, sqrt(25.0) = {r}")
`,

    functional: `// Functional Pipelines: Lambdas, Filter, Map, Fold/Reduce & Slices (WASM + C++20)
from Horizon.System.IO import Console

nums: [int32] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
Console.log($"Input ({nums.length()} items): 1..10")

// 1. Arrow lambdas with filter, map, and fold
evens: [int32] = nums.filter(x => x % 2 == 0)
squares: [int32] = evens.map(x => x * x)
sumOfSquares: int32 = squares.fold(0, (acc, x) => acc + x)
Console.log($"Even squares count={evens.length()}, sum={sumOfSquares}")

// 2. Reduce without an explicit initial accumulator
factors: [int32] = [2, 3, 4, 5]
factorial5: int32 = factors.reduce((a, b) => a * b)
Console.log($"reduce(2*3*4*5) = {factorial5}")

// 3. Chained pipeline with multi-statement block lambda + closure capture
threshold: int32 = 5
bonus: int32 = 1
pipelineResult: int32 = nums
    .filter(x => x > threshold)
    .map((x) {
        doubled: int32 = x * 2
        return doubled + bonus
    })
    .fold(0, (acc, x) => acc + x)
Console.log($"Chained (> {threshold} -> 2x+{bonus} -> sum) = {pipelineResult}")

// 4. Local reusable lambda + guarded ternary expression
let clampMax = (v: int32, hi: int32) => v > hi ? hi : v
Console.log($"clampMax(120, 100) = {clampMax(120, 100)}, clampMax(42, 100) = {clampMax(42, 100)}")

// 5. In-place slice broadcasting + indexOf + guarded statement
slots: [int32] = [int32].alloc(6)
slots[:] = 1
slots[3] = 0
freeIdx: int32 = slots.indexOf(0)
freeIdx >= 0 ? slots[freeIdx] = 99
Console.log($"First free slot was {freeIdx} -> slots[{freeIdx}] = {slots[freeIdx]}")
`,

    memory: `// Memory Lifecycle: Flat N-D Buffer<T>, Multi-D List.alloc, move, Shared<T> & @gpu Buffers
from Horizon.System.IO import Console

unit Worker {
    id: int32 = 1
}

// 1. 1D & 2D list alloc with initial value + early .free()
nums: [int32] = [int32].alloc(5, -1)
grid: [[int32]] = [[int32]].alloc(3, 4, 7)
grid[2][3] = 99
Console.log($"1D alloc: nums[0]={nums[0]} | 2D alloc: grid[0][0]={grid[0][0]}, grid[2][3]={grid[2][3]}")
nums.free()
Console.log($"nums.isAlive() after .free() = {nums.isAlive()}")

// 2. Contiguous 2D Buffer<float32> + slice fill + [y, x] indexing + .free()
fb: Buffer<float32> = Buffer<float32>.alloc(4, 3)
fb[:] = 1.5
fb[2, 1] = 42.5
Console.log($"Buffer<float32>: len={fb.length()}, bytes={fb.byteLength()}, shape={fb.dim(0)}x{fb.dim(1)}, fb[2,1]={fb[2, 1]}")
fb.free()
Console.log($"fb.isAlive() after .free() = {fb.isAlive()}")

// 3. Bytes (Buffer<byte>) + @gpu VRAM transfer (.toDevice / .fromDevice)
host: Bytes = Bytes.alloc(16)
host[:] = 55
@gpu dev: Buffer<byte> .= host.toDevice()
back: Bytes .= dev.fromDevice()
Console.log($"@gpu dev.isGpu()={dev.isGpu()} | roundtrip back[0]={back[0]} ({back.byteLength()} bytes)")
dev.free()
back.free()

// 4. Explicit O(1) ownership transfer with move
b1: Buffer<int32> = Buffer<int32>.alloc(4)
b1[:] = 12
b2: Buffer<int32> = move b1
Console.log($"Moved buffer: b2[0]={b2[0]}, alive={b2.isAlive()}")
b2.free()

// 5. Opt-in refcounted Shared<T> + Unit.isAlive()
sharedVal: Shared<int32> = Shared(777)
Console.log($"Shared<int32>: value={sharedVal.get()}, refCount={sharedVal.refCount()}")
sharedVal.free()

w: Worker = new Worker()
Console.log($"Worker alive before kill = {w.isAlive()}")
w.kill()
Console.log($"Worker alive after kill  = {w.isAlive()}")
`,

    bouncer: `// 2D Sprite Bouncer using Cooperative Coroutines (.= Async.delay)
from Horizon.System.IO import Console
from Horizon.System import Async
from Horizon.UI import Window, StackLayout, Label
from Horizon.UI2D import FrameBufferCanvas, Sprite
from Horizon.Image import Image

unit TennisBall {
    canvas: FrameBufferCanvas
    sprite: Sprite = new Sprite()
    posX: float32 = 180.0
    posY: float32 = 160.0
    velX: float32 = 5.5
    velY: float32 = 4.2
    rot: float32 = 0.0

    constructor(canvas: FrameBufferCanvas) {
        this.canvas = canvas
        img: Image = Image.load("tennis-ball.png")
        this.sprite.setImage(img)
        this.sprite.setScale(1.32, 1.32)
        this.canvas.add(this.sprite)
    }

    loop {
        this.posX = this.posX + this.velX
        this.posY = this.posY + this.velY
        this.rot = this.rot + 0.06
        this.sprite.setPosition(this.posX, this.posY)
        this.sprite.setRotation(this.rot)

        if (this.posX > 685.0 || this.posX < 115.0) {
            this.velX = -this.velX
        }
        if (this.posY > 485.0 || this.posY < 115.0) {
            this.velY = -this.velY
        }

        .= Async.delay(0.016)
    }
}

unit Main {
    win: Window = new Window("Horizon 2D Sprite Bouncer")
    root: StackLayout = new StackLayout()
    canvas: FrameBufferCanvas = new FrameBufferCanvas(800, 600)
    hud: Label = new Label("Horizon WASM 2D Sprite Bouncer — 60 FPS Cooperative Behavior")
    ball: TennisBall

    constructor() {
        this.hud.setPosition(16, 20).setColor(251, 191, 36)
        this.ball = new TennisBall(this.canvas)
        this.root.add(this.canvas)
        this.root.add(this.hud)
        this.win.root = this.root
        Console.log("Bouncer started! Upload any PNG sprite to customize.")
    }
}

main: Main = new Main()
`,

    pixels: `// Procedural Plasma on FrameBufferCanvas (setPixel + beginFrame/present)
from Horizon.System.IO import Console
from Horizon.System import Async
from Horizon.UI import Window, StackLayout, Label
from Horizon.UI2D import FrameBufferCanvas
from Horizon.Math import sin, cos

unit PlasmaDemo {
    win: Window = new Window("Horizon Procedural Plasma")
    root: StackLayout = new StackLayout()
    canvas: FrameBufferCanvas = new FrameBufferCanvas(160, 120)
    hud: Label = new Label("160x120 Real-Time Plasma in WebAssembly")
    t: float32 = 0.0

    constructor() {
        this.hud.setPosition(14, 18).setColor(56, 189, 248)
        this.root.add(this.canvas)
        this.root.add(this.hud)
        this.win.root = this.root
        Console.log("Rendering real-time plasma in WASM...")
    }

    loop {
        this.canvas.beginFrame()
        for y: int32 in 0..120 {
            fy: float32 = y * 0.06
            for x: int32 in 0..160 {
                fx: float32 = x * 0.05
                v: float32 = sin(fx + this.t) + cos(fy - this.t * 0.8) + sin((fx + fy) * 0.5 + this.t)
                r: int32 = 128 + sin(v * 1.5) * 127
                g: int32 = 128 + sin(v * 1.5 + 2.1) * 127
                b: int32 = 128 + sin(v * 1.5 + 4.2) * 127
                this.canvas.setPixel(x, y, r, g, b)
            }
        }
        this.canvas.present()
        this.t = this.t + 0.06
        .= Async.delay(0.016)
    }
}

app: PlasmaDemo = new PlasmaDemo()
`,

    hsm: `// Native Hierarchical State Machine (HSM) in Horizon
from Horizon.System.IO import Console
from Horizon.System import Async

unit TrafficLight {
    cycles: int32 = 0

    behavior {
        goto green

        green: {
            Console.log("[HSM] GREEN  — Go!")
            .= Async.delay(0.8)
            goto parent.yellow
        }

        yellow: {
            Console.log("[HSM] YELLOW — Slow down...")
            .= Async.delay(0.4)
            goto parent.red
        }

        red: {
            Console.log("[HSM] RED    — Stop.")
            .= Async.delay(0.8)
            this.cycles = this.cycles + 1
            if (this.cycles >= 3) {
                Console.log("[HSM] Completed 3 cycles. Shutting down.")
                return
            }
            goto parent.green
        }
    }
}

light: TrafficLight = new TrafficLight()
`,

    slider: `// Interactive Slider + Reactive Dataflow Piping (->)
from Horizon.System.IO import Console
from Horizon.System import Async
from Horizon.UI import Window, VerticalLayout, Slider, Text

unit SpeedDisplay {
    speed: inlet float32
    label: Text = new Text("Speed: 0.00", 0.05, 0.35)

    constructor() {
        this.speed.onUpdate = (v: float32) {
            this.label.setValue(v)
        }
    }
}

unit SliderApp {
    win: Window = new Window("Horizon Reactive Slider")
    layout: VerticalLayout = new VerticalLayout()
    slider: Slider = new Slider(0.0, 100.0)
    display: SpeedDisplay = new SpeedDisplay()

    constructor() {
        this.slider.output -> this.display.speed
        this.layout.add(this.display.label)
        this.layout.add(this.slider)
        this.win.root = this.layout
        Console.log("Drag the orange slider on the canvas to pipe values reactively!")
    }

    behavior {
        loop {
            .= Async.delay(0.1)
        }
    }
}

app: SliderApp = new SliderApp()
`,

    custom: `// Blank Horizon template
from Horizon.System.IO import Console

Console.log("Hello from Horizon WASM!")
`
};

// ─── Playgound UI State Management ──────────────────────────────────
class Playground {
    constructor() {
        this.codeEditor = document.getElementById('code-editor');
        this.exampleSelect = document.getElementById('example-select');
        this.runBtn = document.getElementById('run-btn');
        this.stopBtn = document.getElementById('stop-btn');
        this.clearBtn = document.getElementById('clear-btn');
        this.uploadInput = document.getElementById('png-upload');
        this.uploadTrigger = document.getElementById('upload-trigger');
        this.assetsGrid = document.getElementById('assets-grid');
        this.canvas = document.getElementById('playground-canvas');
        this.ctx = this.canvas.getContext('2d');
        this.consoleElement = document.getElementById('playground-console');
        this.canvasStatus = document.getElementById('canvas-status');
        this.wasmMeta = document.getElementById('wasm-meta');
        this.repoExamplesGroup = document.getElementById('repo-examples-group');

        this.uploadedImages = new Map(); // Name -> ImageElement
        this.nextImgId = 100;
        this.imageHandles = new Map(); // ID -> Name

        // Live Keyboard / Mouse / Wheel state for WASM horizon_ui
        this.keysDown = new Set();
        this.mouseX = 0;
        this.mouseY = 0;
        this.mouseDown = false;
        this.wheelDelta = 0;

        this.currentRunner = null;
        this.isCompiled = false;

        this.initEvents();
        this.loadRepoExamplesMenu();
        this.loadExample('hello');

        // Start local browser Web Worker compiler in the background (0 backend CPU load!)
        this._compilerWorker = null;
        this._workerFailed = false;
        this._workerJobId = 1;
        this._workerJobs = new Map();
        this._initCompilerWorker();
    }

    _initCompilerWorker() {
        if (typeof Worker === 'undefined' || this._compilerWorker || this._workerFailed) return;
        try {
            const worker = new Worker('/compiler-worker.bundle.js?v=5', { type: 'module' });
            worker.onmessage = (event) => {
                const msg = event.data || {};
                if (msg.type === 'loaded') {
                    worker.postMessage({ type: 'warmup' });
                    return;
                }
                if (msg.type === 'ready') {
                    return;
                }
                const job = this._workerJobs.get(msg.id);
                if (!job) return;
                if (msg.type === 'progress') {
                    job.onProgress(msg.percent, msg.stage);
                } else if (msg.type === 'result' || msg.type === 'error') {
                    this._workerJobs.delete(msg.id);
                    job.resolve(msg);
                }
            };
            worker.onerror = () => {
                this._workerFailed = true;
                this._compilerWorker = null;
                for (const [, job] of this._workerJobs) {
                    job.reject(new Error('Browser compiler worker failed to load'));
                }
                this._workerJobs.clear();
            };
            this._compilerWorker = worker;
        } catch (_) {
            this._workerFailed = true;
        }
    }

    async _sha256Hex(text) {
        if (!crypto?.subtle) return null;
        try {
            const normalized = String(text).replace(/\r\n/g, '\n');
            const data = new TextEncoder().encode(normalized);
            const hashBuf = await crypto.subtle.digest('SHA-256', data);
            return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
        } catch (_) {
            return null;
        }
    }

    async _tryPrebuiltCache(code) {
        const hash = await this._sha256Hex(code);
        if (!hash) return null;
        try {
            const res = await fetch(`/api/prebuilt/${hash}`, { cache: 'no-store' });
            if (!res.ok) return null;
            const entry = await res.json();
            if (!entry || !entry.wasmHex) return null;
            const bytes = new Uint8Array(entry.wasmHex.match(/.{1,2}/g).map(b => parseInt(b, 16)));
            return {
                success: true,
                wasmBytes: bytes,
                size: bytes.byteLength,
                imports: entry.imports || [],
                cached: true,
            };
        } catch (_) {
            return null;
        }
    }

    _compileInWorker(code, onProgress) {
        return new Promise((resolve, reject) => {
            if (this._workerFailed || !this._compilerWorker) {
                reject(new Error('Worker unavailable'));
                return;
            }
            const id = this._workerJobId++;
            this._workerJobs.set(id, { resolve, reject, onProgress });
            this._compilerWorker.postMessage({ id, type: 'compile', code });
        });
    }

    async loadRepoExamplesMenu() {
        if (!this.repoExamplesGroup) return;
        try {
            const res = await fetch('/api/examples');
            const data = await res.json();
            for (const ex of (data.examples || [])) {
                const opt = document.createElement('option');
                opt.value = ex.id;
                opt.textContent = ex.label;
                this.repoExamplesGroup.appendChild(opt);
            }
        } catch (_) {}
    }

    initEvents() {
        this.exampleSelect.addEventListener('change', (e) => {
            this.stopCode();
            this.loadExample(e.target.value);
        });

        this.clearBtn.addEventListener('click', () => this.clearConsole());
        this.runBtn.addEventListener('click', () => this.runCode());
        this.stopBtn.addEventListener('click', () => this.stopCode());

        // Asset upload trigger
        this.uploadTrigger.addEventListener('click', () => this.uploadInput.click());
        this.uploadInput.addEventListener('change', (e) => this.handleImageUpload(e));

        // Canvas interaction events for interactive UI controls & horizon_ui mouse/touch API
        this.canvas.style.touchAction = 'none';
        this.canvas.addEventListener('mousedown', (e) => { this.unlockAudio(); this.handleMouseDown(e); });
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
        this.canvas.addEventListener('mouseleave', () => { this.mouseDown = false; });
        this.canvas.addEventListener('wheel', (e) => {
            if (!this.currentRunner) return;
            e.preventDefault();
            this.wheelDelta += (e.deltaY < 0 ? 1 : -1);
        }, { passive: false });

        // Touch support: 1-finger tap/drag maps to mouseX/mouseY/mouseDown + sliders;
        // 2-finger pinch maps to wheelDelta; quick double-tap pulses 'Space' (cycle mode!)
        this._pinchDist = 0;
        this._lastTapTime = 0;
        this._lastTapX = 0;
        this._lastTapY = 0;
        this._touchStartTime = 0;
        this._touchStartX = 0;
        this._touchStartY = 0;

        this.canvas.addEventListener('touchstart', (e) => {
            this.unlockAudio();
            if (!this.currentRunner) return;
            e.preventDefault();
            if (e.touches.length === 1) {
                this._pinchDist = 0;
                const t = e.touches[0];
                this._touchStartTime = performance.now();
                this._touchStartX = t.clientX;
                this._touchStartY = t.clientY;
                this.handleMouseDown(t);
            } else if (e.touches.length >= 2) {
                this.mouseDown = false;
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                this._pinchDist = Math.hypot(dx, dy);
            }
        }, { passive: false });

        this.canvas.addEventListener('touchmove', (e) => {
            if (!this.currentRunner) return;
            e.preventDefault();
            if (e.touches.length === 1) {
                this.handleMouseMove(e.touches[0]);
            } else if (e.touches.length >= 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.hypot(dx, dy);
                if (this._pinchDist > 0) {
                    const delta = dist - this._pinchDist;
                    if (Math.abs(delta) > 10) {
                        this.wheelDelta += (delta > 0 ? 1 : -1);
                        this._pinchDist = dist;
                    }
                } else {
                    this._pinchDist = dist;
                }
            }
        }, { passive: false });

        const endTouch = (e) => {
            if (!this.currentRunner) return;
            e.preventDefault();
            if (e.touches.length === 0) {
                this._pinchDist = 0;
                this.handleMouseUp();

                // Detect quick double-tap (not a drag) and pulse Space key
                const ct = e.changedTouches && e.changedTouches[0];
                if (ct) {
                    const now = performance.now();
                    const holdMs = now - this._touchStartTime;
                    const moveDist = Math.hypot(ct.clientX - this._touchStartX, ct.clientY - this._touchStartY);
                    if (holdMs < 260 && moveDist < 24) {
                        const dt = now - this._lastTapTime;
                        const tapDist = Math.hypot(ct.clientX - this._lastTapX, ct.clientY - this._lastTapY);
                        if (dt > 40 && dt < 340 && tapDist < 48) {
                            this._lastTapTime = 0;
                            this.keysDown.add('Space');
                            this.keysDown.add(' ');
                            setTimeout(() => {
                                this.keysDown.delete('Space');
                                this.keysDown.delete(' ');
                            }, 110);
                        } else {
                            this._lastTapTime = now;
                            this._lastTapX = ct.clientX;
                            this._lastTapY = ct.clientY;
                        }
                    }
                }
            } else if (e.touches.length === 1) {
                this._pinchDist = 0;
                this.handleMouseDown(e.touches[0]);
            }
        };
        this.canvas.addEventListener('touchend', endTouch, { passive: false });
        this.canvas.addEventListener('touchcancel', endTouch, { passive: false });

        // Keyboard input when code editor is not focused
        window.addEventListener('keydown', (e) => {
            if (document.activeElement === this.codeEditor) return;
            this.keysDown.add(e.key);
            this.keysDown.add(e.code);
            if (e.key === ' ') this.keysDown.add('Space');
            if (e.key === 'ArrowUp') this.keysDown.add('Up');
            if (e.key === 'ArrowDown') this.keysDown.add('Down');
            if (e.key === 'ArrowLeft') this.keysDown.add('Left');
            if (e.key === 'ArrowRight') this.keysDown.add('Right');
        });
        window.addEventListener('keyup', (e) => {
            this.keysDown.delete(e.key);
            this.keysDown.delete(e.code);
            if (e.key === ' ') this.keysDown.delete('Space');
            if (e.key === 'ArrowUp') this.keysDown.delete('Up');
            if (e.key === 'ArrowDown') this.keysDown.delete('Down');
            if (e.key === 'ArrowLeft') this.keysDown.delete('Left');
            if (e.key === 'ArrowRight') this.keysDown.delete('Right');
        });
    }

    handleMouseDown(e) {
        this.mouseDown = true;
        if (!this.currentRunner) return;
        const rect = this.canvas.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * (this.canvas.width / rect.width);
        const my = (e.clientY - rect.top) * (this.canvas.height / rect.height);
        this.mouseX = Math.round(mx);
        this.mouseY = Math.round(my);

        for (const slider of this.currentRunner.sliders.values()) {
            const trackY = slider.y + slider.h / 2;
            const isInsideSliderX = mx >= slider.x - 15 && mx <= slider.x + slider.w + 15;
            const isNearTrackY = my >= trackY - 30 && my <= trackY + 30;
            const isInsideSliderBox = mx >= slider.x && mx <= slider.x + slider.w && my >= slider.y && my <= slider.y + slider.h;

            if (isInsideSliderX && (isNearTrackY || isInsideSliderBox)) {
                slider.isDragging = true;
                this.updateSliderFromX(slider, mx);
            }
        }
    }

    handleMouseMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * (this.canvas.width / rect.width);
        const my = (e.clientY - rect.top) * (this.canvas.height / rect.height);
        this.mouseX = Math.round(mx);
        this.mouseY = Math.round(my);
        if (!this.currentRunner) return;

        for (const slider of this.currentRunner.sliders.values()) {
            if (slider.isDragging) {
                this.updateSliderFromX(slider, mx);
            }
        }
    }

    handleMouseUp(e) {
        this.mouseDown = false;
        if (!this.currentRunner) return;
        for (const slider of this.currentRunner.sliders.values()) {
            slider.isDragging = false;
        }
    }

    updateSliderFromX(slider, mx) {
        if (slider.w <= 0) return;
        let pct = (mx - slider.x) / slider.w;
        if (pct < 0) pct = 0;
        if (pct > 1) pct = 1;
        const val = slider.min + pct * (slider.max - slider.min);
        slider.value = val;

        // Propagate slider value change if dataflow is active!
        if (this.currentRunner && this.currentRunner.memory) {
            const view = new DataView(this.currentRunner.memory.buffer);
            for (const conn of this.currentRunner.connections) {
                if (conn.srcUnitPtr === slider.id && conn.srcFieldOffset === 0) {
                    // Write to destination inlet's memory (which is f32)
                    view.setFloat32(conn.destUnitPtr + conn.destFieldOffset, val, true);
                    
                    // Trigger onUpdate callback if registered!
                    const callbackKey = `${conn.destUnitPtr}_${conn.destFieldOffset}`;
                    const callbackName = this.currentRunner.onUpdateCallbacks.get(callbackKey);
                    if (callbackName) {
                        const exportedFunc = this.currentRunner.instance.exports[callbackName];
                        if (exportedFunc) {
                            exportedFunc(conn.destUnitPtr, val);
                        }
                    }
                }
            }
        }
    }

    async loadExample(name) {
        if (name && (name.startsWith('repo:') || name.startsWith('web:'))) {
            try {
                const res = await fetch('/api/examples/' + encodeURIComponent(name));
                const data = await res.json();
                if (data.code) {
                    this.codeEditor.value = data.code;
                    this.log(`[system] Loaded ${data.label || data.file}`, 'info');
                }
            } catch (err) {
                this.log(`[system] Failed to load demo: ${err.message}`, 'error');
            }
            return;
        }
        if (EXAMPLES[name]) {
            this.codeEditor.value = EXAMPLES[name];
        }
    }

    log(text, type = 'info') {
        const line = document.createElement('span');
        line.className = `console-line ${type}-line`;
        const str = String(text ?? '');
        if (str.includes('\x1b[')) {
            const ansiColors = {
                31: '#dc2626', // red
                32: '#16a34a', // green
                33: '#b45309', // amber
                34: '#2563eb', // blue
                35: '#9333ea', // magenta
                36: '#0284c7', // cyan
                90: '#64748b', // gray
            };
            let color = null;
            let bold = false;
            const parts = str.split(/(\x1b\[[0-9;]*m)/g);
            for (const part of parts) {
                if (!part) continue;
                const m = part.match(/^\x1b\[([0-9;]*)m$/);
                if (m) {
                    const codes = (m[1] || '0').split(';').map(Number);
                    for (const c of codes) {
                        if (c === 0) { color = null; bold = false; }
                        else if (c === 1) { bold = true; }
                        else if (ansiColors[c]) { color = ansiColors[c]; }
                    }
                    continue;
                }
                const seg = document.createElement('span');
                seg.textContent = part;
                if (color) seg.style.color = color;
                if (bold) seg.style.fontWeight = '700';
                line.appendChild(seg);
            }
        } else {
            line.textContent = str;
        }
        this.consoleElement.appendChild(line);
        this.consoleElement.scrollTop = this.consoleElement.scrollHeight;
    }

    clearConsole() {
        this.consoleElement.innerHTML = '';
        this.log('[system] Console cleared.', 'info');
    }

    handleImageUpload(event) {
        const files = event.target.files;
        for (const file of files) {
            if (file.type !== 'image/png') {
                this.log(`[system] File "${file.name}" must be a PNG image!`, 'error');
                continue;
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const handleId = this.nextImgId++;
                    this.uploadedImages.set(file.name, img);
                    this.imageHandles.set(handleId, file.name);

                    // Add visual thumbnail to playground assets area
                    this.addAssetCard(file.name, e.target.result);
                    this.log(`[system] Uploaded asset "${file.name}" as Image Handle #${handleId}`, 'success');
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        }
    }

    addAssetCard(name, dataUrl) {
        const card = document.createElement('div');
        card.className = 'asset-card';
        card.dataset.name = name;

        const thumb = document.createElement('img');
        thumb.src = dataUrl;
        thumb.className = 'asset-img-thumb';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'asset-name';
        nameSpan.textContent = name;

        card.appendChild(thumb);
        card.appendChild(nameSpan);
        this.assetsGrid.appendChild(card);
    }

    unlockAudio() {
        try {
            if (typeof navigator !== 'undefined' && navigator.audioSession && navigator.audioSession.type !== 'playback') {
                navigator.audioSession.type = 'playback';
            }
        } catch (_) {}
        const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
        if (!AC) return null;
        if (!this.sharedAudioCtx || this.sharedAudioCtx.state === 'closed') {
            this.sharedAudioCtx = new AC();
        }
        if (this.sharedAudioCtx.state === 'suspended') {
            this.sharedAudioCtx.resume().catch(() => {});
        }
        if (!this._audioUnlocked) {
            try {
                const buf = this.sharedAudioCtx.createBuffer(1, 1, 22050);
                const src = this.sharedAudioCtx.createBufferSource();
                src.buffer = buf;
                src.connect(this.sharedAudioCtx.destination);
                src.start(0);
                this._audioUnlocked = true;
            } catch (_) {}
        }
        return this.sharedAudioCtx;
    }

    _updateCompileProgress(percent, stage, state = 'active') {
        const box = document.getElementById('compile-progress');
        const stageEl = document.getElementById('compile-progress-stage');
        const pctEl = document.getElementById('compile-progress-pct');
        const fillEl = document.getElementById('compile-progress-fill');
        if (!box || !fillEl) return;

        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        box.hidden = false;
        box.classList.toggle('is-error', state === 'error');
        box.classList.toggle('is-done', state === 'done');
        if (stageEl && stage) stageEl.textContent = stage;
        if (pctEl) pctEl.textContent = `${clamped}%`;
        fillEl.style.width = `${clamped}%`;
        const track = box.querySelector('.compile-progress-track');
        if (track) track.setAttribute('aria-valuenow', String(clamped));
        if (state === 'active') {
            this.runBtn.textContent = `Compiling ${clamped}%`;
        }
    }

    _hideCompileProgress(delayMs = 0) {
        clearTimeout(this._progressHideTimer);
        const hide = () => {
            const box = document.getElementById('compile-progress');
            if (box) {
                box.hidden = true;
                box.classList.remove('is-error', 'is-done');
            }
        };
        if (delayMs > 0) {
            this._progressHideTimer = setTimeout(hide, delayMs);
        } else {
            hide();
        }
    }

    async runCode() {
        // Synchronously unlock Web Audio inside the click gesture (required on iOS Safari)
        this.unlockAudio();
        const code = this.codeEditor.value;
        this.log('[system] Compiling code...', 'info');
        this.runBtn.disabled = true;
        this.runBtn.textContent = 'Compiling 0%';

        // Smooth visual progress between real server SSE milestones (never exceeds next stage cap)
        clearTimeout(this._progressHideTimer);
        let displayedPct = 3;
        let stageCapPct = 15;
        let currentStage = 'Sending source...';
        this._updateCompileProgress(displayedPct, currentStage, 'active');

        const stageCaps = [16, 41, 57, 73, 90, 97];
        const nextCapFor = (pct) => stageCaps.find(c => c > pct) || 98;
        const creepTimer = setInterval(() => {
            if (displayedPct < stageCapPct) {
                displayedPct += Math.max(0.4, (stageCapPct - displayedPct) * 0.12);
                this._updateCompileProgress(displayedPct, currentStage, 'active');
            }
        }, 120);

        const applyServerProgress = (percent, stage) => {
            if (stage) currentStage = stage;
            if (typeof percent === 'number' && percent >= displayedPct) {
                displayedPct = percent;
            }
            stageCapPct = percent >= 100 ? 100 : nextCapFor(percent);
            this._updateCompileProgress(displayedPct, currentStage, percent >= 100 ? 'done' : 'active');
        };

        try {
            let data = null;
            let bytes = null;

            // 1. Instant path for untouched curated demos (< 5ms static prebuilt JSON, 0 CPU!)
            const prebuilt = await this._tryPrebuiltCache(code);
            if (prebuilt) {
                applyServerProgress(100, 'Loaded prebuilt demo');
                data = prebuilt;
                bytes = prebuilt.wasmBytes;
            }

            // 2. Primary path: compile 100% locally in the browser Web Worker (0 backend load!)
            if (!data && !this._workerFailed && this._compilerWorker) {
                try {
                    const workerRes = await this._compileInWorker(code, applyServerProgress);
                    data = workerRes;
                    if (workerRes.success && workerRes.wasm) {
                        bytes = workerRes.wasm instanceof Uint8Array ? workerRes.wasm : new Uint8Array(workerRes.wasm);
                    }
                } catch (_) {
                    // Worker failed to initialize — fall through to server fallback
                    data = null;
                }
            }

            // 3. Fallback path: backend SSE /api/compile (only if Web Worker is unavailable)
            if (!data) {
                const response = await fetch('/api/compile', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'text/event-stream',
                    },
                    body: JSON.stringify({ code })
                });

                const contentType = response.headers.get('content-type') || '';
                if (contentType.includes('text/event-stream') && response.body) {
                    const reader = response.body.getReader();
                    const decoder = new TextDecoder();
                    let buf = '';

                    while (true) {
                        const { value, done } = await reader.read();
                        if (done) break;
                        buf += decoder.decode(value, { stream: true });

                        let sepIdx;
                        while ((sepIdx = buf.indexOf('\n\n')) !== -1) {
                            const rawEvent = buf.slice(0, sepIdx);
                            buf = buf.slice(sepIdx + 2);
                            for (const line of rawEvent.split('\n')) {
                                if (!line.startsWith('data:')) continue;
                                const payloadStr = line.slice(5).trim();
                                if (!payloadStr) continue;
                                let ev;
                                try { ev = JSON.parse(payloadStr); } catch (_) { continue; }
                                if (ev.type === 'progress') {
                                    applyServerProgress(ev.percent, ev.stage);
                                } else if (ev.type === 'result' || ev.type === 'error') {
                                    data = ev;
                                }
                            }
                        }
                    }
                    if (!data) {
                        throw new Error('Compilation stream ended without a result');
                    }
                } else {
                    const rawText = await response.text();
                    try {
                        data = JSON.parse(rawText);
                    } catch (_) {
                        throw new Error(`HTTP ${response.status} ${response.statusText || 'Server error'} (non-JSON response)`);
                    }
                }
                if (data.success && data.wasm) {
                    bytes = new Uint8Array(data.wasm.match(/.{1,2}/g).map(byte => parseInt(byte, 16)));
                }
            }

            clearInterval(creepTimer);

            if (!data.success) {
                this._updateCompileProgress(displayedPct, 'Compilation failed', 'error');
                this._hideCompileProgress(2200);
                this.log(`[compiler] ${data.error}`, 'error');
                this.runBtn.disabled = false;
                this.runBtn.textContent = 'Run Code';
                return;
            }

            this._updateCompileProgress(100, data.cached ? 'Loaded from cache' : 'Compiled!', 'done');
            this._hideCompileProgress(900);

            const kb = ((data.size || bytes.byteLength || 0) / 1024).toFixed(1);
            const impList = (data.imports || []).length > 0 ? data.imports.join(', ') : 'none (pure compute)';
            this.log(`[system] Compiled to ${kb} KB WASM (.hzc) | Lazy host imports: [${impList}]`, 'success');
            if (this.wasmMeta) {
                this.wasmMeta.textContent = `${kb} KB · ${(data.imports || []).length} host ns`;
                this.wasmMeta.title = `Lazily loaded WASM namespaces: ${impList}`;
            }

            this.stopCode(); // Stop any active runners
            
            this.currentRunner = new WasmRunner(bytes, this);
            await this.currentRunner.init();
            
            this.runBtn.disabled = false;
            this.runBtn.textContent = 'Run Code';
            this.stopBtn.disabled = false;
            this.canvasStatus.className = 'status-indicator status-running';
            this.canvasStatus.textContent = 'Running';

            this.currentRunner.start();
        } catch (err) {
            clearInterval(creepTimer);
            this._updateCompileProgress(displayedPct, 'Network/Server error', 'error');
            this._hideCompileProgress(2500);
            this.log(`[system] Network/Server Error: ${err.message}`, 'error');
            this.runBtn.disabled = false;
            this.runBtn.textContent = 'Run Code';
        }
    }

    stopCode(natural = false) {
        if (this.currentRunner) {
            this.currentRunner.stop();
            this.currentRunner = null;
            if (natural) {
                this.log('[system] Execution completed.', 'info');
            } else {
                this.log('[system] Execution stopped.', 'info');
            }
        }
        this.stopBtn.disabled = true;
        this.canvasStatus.className = 'status-indicator status-idle';
        this.canvasStatus.textContent = 'Idle';
        
        // Reset canvas
        this.ctx.fillStyle = '#0a0e14';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
}

// ─── Browser-Based WASM Co-routine scheduler ────────────────────────
export class WasmRunner {
    constructor(wasmBytes, playground) {
        this.wasmBytes = wasmBytes;
        this.playground = playground;
        this.instance = null;
        this.memory = null;
        this.active = false;
        
        // Task scheduling queue
        this.tasks = []; // array of { unitPtr, funcName, pc, state }
        this.nextTaskId = 1;
        this.activeDelays = new Map(); // id -> { endTime, resolved }
        this.currentDelayTaskId = null;
        this.globalHp = 196608; // Host scratch string heap (192 KB), well above static data & WASM __hp
        
        this.windows = new Map();
        this.sprites = new Map();
        this.layouts = new Map();
        this.fbcs = new Map();
        this.sliders = new Map();
        this.texts = new Map();
        this.labels = new Map();
        this.nextUiId = 1;
        this.activeWindow = null;

        // Horizon Collections mappings
        this.collections = new Map();
        this.nextCollectionId = 1;
        this.printBuffer = '';

        // Horizon Contiguous Buffer mappings
        this.buffers = new Map();
        this.nextBufferId = 1;

        // Horizon Shared<T> mappings
        this.sharedStore = new Map();
        this.nextSharedId = 1;

        // Horizon Linalg mappings
        this.linalgStore = new Map();
        this.nextLinalgId = 1;
        this.printedJ = false;

        // Dataflow mappings
        this.connections = [];
        this.onUpdateCallbacks = new Map();
    }

    async init() {
        const self = this;

        // Probe browser WebGPU for real @gpu WGSL compute shader execution
        this.gpuDevice = null;
        this.gpuAdapterName = 'Browser WebAssembly Sandbox';
        this.gpuPipelines = new Map();
        if (typeof navigator !== 'undefined' && navigator.gpu) {
            try {
                const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
                if (adapter) {
                    this.gpuDevice = await adapter.requestDevice();
                    const info = adapter.info || {};
                    this.gpuAdapterName = info.description || info.device || info.architecture || 'Browser WebGPU';
                }
            } catch (e) {
                this.gpuDevice = null;
            }
        }

        const readStr = (ptr, len) => {
            if (!self.memory || !ptr) return '';
            const mem = new Uint8Array(self.memory.buffer);
            if (len === undefined || len < 0) {
                let end = ptr;
                while (end < mem.length && mem[end] !== 0) end++;
                return new TextDecoder().decode(mem.subarray(ptr, end));
            }
            return new TextDecoder().decode(mem.subarray(ptr, ptr + len));
        };

        const allocStr = (str) => {
            if (!self.memory) return 0;
            const bytes = new TextEncoder().encode(str + '\0');
            const memLen = self.memory.buffer.byteLength;
            const scratchBase = Math.max(196608, memLen - 65536);
            if (self.globalHp < scratchBase || self.globalHp + bytes.length >= memLen - 4096) {
                self.globalHp = scratchBase; // Wrap transient string scratch region safely at top of linear memory
            }
            const ptr = self.globalHp;
            self.globalHp += bytes.length;
            new Uint8Array(self.memory.buffer).set(bytes, ptr);
            return ptr;
        };

        // Compile first so we can introspect WebAssembly.Module.imports(mod)
        // and lazily provide ONLY the host namespaces this .hzc actually imports!
        const wasmModule = await WebAssembly.compile(this.wasmBytes);
        this.wasmModule = wasmModule;
        this._workerPool = null;
        this._workerBlobUrl = null;
        this._workerJobSeq = 1;
        this._parallelLogged = new Set();
        const neededNamespaces = new Set(WebAssembly.Module.imports(wasmModule).map(i => i.module));

        // Custom Host Imports mirroring the C++ & Node runtime bindings
        const allImports = {
            horizon_rt: {
                yield: () => {},
                str_concat: (aPtr, bPtr) => allocStr(readStr(aPtr, -1) + readStr(bPtr, -1)),
                int_to_str: (v) => allocStr(String(v | 0)),
                float_to_str: (v) => {
                    const s = Number.isFinite(v) ? (Math.abs(v - Math.round(v)) < 1e-4 ? String(Math.round(v)) : v.toFixed(2)) : '0';
                    return allocStr(s);
                },
                bool_to_str: (v) => allocStr(v ? 'true' : 'false'),
                schedule_delay: (seconds) => {
                    const id = self.nextTaskId++;
                    // Prevent 16ms delay vs 16.67ms 60Hz tick aliasing (which caused skipped audio frames!)
                    const ms = seconds <= 0.018 ? 6 : (seconds * 1000);
                    const endTime = performance.now() + ms;
                    self.activeDelays.set(id, { endTime, resolved: false });
                    self.currentDelayTaskId = id;
                    return id;
                },
                check_delay: (id) => {
                    const delay = self.activeDelays.get(id);
                    if (!delay) return 1;
                    if (delay.resolved) return 1;
                    if (performance.now() >= delay.endTime) {
                        delay.resolved = true;
                        return 1;
                    }
                    return 0;
                },
                register_behavior: (unitPtr, namePtr, nameLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, namePtr, nameLen);
                    const funcName = new TextDecoder().decode(bytes);
                    
                    // Push task to cooperative task scheduler
                    self.tasks.push({
                        unitPtr,
                        funcName,
                        pc: 0,
                        state: 'active'
                    });
                },
                register_unit: (unitPtr, typePtr, typeLen) => {
                    const typeName = readStr(typePtr, typeLen);
                    if (!self._unitRegistry) self._unitRegistry = new Map();
                    if (!self._killedUnits) self._killedUnits = new Set();
                    self._killedUnits.delete(unitPtr);
                    let list = self._unitRegistry.get(typeName);
                    if (!list) { list = []; self._unitRegistry.set(typeName, list); }
                    if (!list.includes(unitPtr)) list.push(unitPtr);
                },
                bus_get_count: (typePtr, typeLen) => {
                    const typeName = readStr(typePtr, typeLen);
                    if (!self._busSnapshots) self._busSnapshots = new Map();
                    const list = self._unitRegistry ? self._unitRegistry.get(typeName) : null;
                    const snap = list ? list.filter(p => !(self._killedUnits && self._killedUnits.has(p))) : [];
                    self._busSnapshots.set(typeName, snap);
                    return snap.length;
                },
                bus_get_instance: (typePtr, typeLen, idx) => {
                    const typeName = readStr(typePtr, typeLen);
                    const snap = self._busSnapshots ? self._busSnapshots.get(typeName) : null;
                    if (!snap || idx < 0 || idx >= snap.length) return 0;
                    const ptr = snap[idx];
                    return (self._killedUnits && self._killedUnits.has(ptr)) ? 0 : ptr;
                },
                kill_unit: (unitPtr) => {
                    if (!self._killedUnits) self._killedUnits = new Set();
                    self._killedUnits.add(unitPtr);
                    if (self._unitRegistry) {
                        for (const list of self._unitRegistry.values()) {
                            const i = list.indexOf(unitPtr);
                            if (i !== -1) list.splice(i, 1);
                        }
                    }
                    self.tasks = self.tasks.filter(t => t.unitPtr !== unitPtr);
                },
                unit_is_alive: (unitPtr) => {
                    return (unitPtr !== 0 && !(self._killedUnits && self._killedUnits.has(unitPtr))) ? 1 : 0;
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
                await_task: () => {},
                throw_error: (code) => {
                    self.playground.log(`[runtime] Exception thrown (code=${code})`, 'error');
                },
                debug_i32: (val) => {
                    self.playground.log(`[debug] ${val}`, 'info');
                },
                grow_memory: (pages) => {
                    self.memory.grow(pages);
                    return 0;
                },
                parallel_for_async: (start, end, funcIdx, contextPtr) => {
                    const funcName = `_parallel_loop_${funcIdx}`;
                    const numIterations = end - start;
                    if (numIterations < 16 || typeof Worker === 'undefined' || !self.wasmModule) {
                        return 0;
                    }

                    const numCores = Math.max(2, Math.min((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4, 16));
                    const workerCount = Math.min(numCores, numIterations);

                    if (!self._workerPool) {
                        const workerSrc = `
                            let instance = null;
                            let memory = null;
                            let activeListId = -1;
                            let baseIdx = -1;
                            let maxIdx = -1;
                            let outBuf = new Uint32Array(65536);
                            let sparseIdx = null;
                            let sparseVal = null;

                            const resetOut = () => {
                                activeListId = -1;
                                baseIdx = -1;
                                maxIdx = -1;
                                sparseIdx = null;
                                sparseVal = null;
                            };

                            const recordWrite = (listId, idx, val) => {
                                if (activeListId === -1) {
                                    activeListId = listId;
                                    baseIdx = idx;
                                    maxIdx = idx;
                                    outBuf[0] = val >>> 0;
                                    return;
                                }
                                if (listId === activeListId && sparseIdx === null) {
                                    const rel = idx - baseIdx;
                                    if (rel >= 0) {
                                        if (rel >= outBuf.length) {
                                            const next = new Uint32Array(Math.max(outBuf.length * 2, rel + 4096));
                                            next.set(outBuf);
                                            outBuf = next;
                                        }
                                        outBuf[rel] = val >>> 0;
                                        if (idx > maxIdx) maxIdx = idx;
                                        return;
                                    }
                                }
                                if (sparseIdx === null) {
                                    sparseIdx = [];
                                    sparseVal = [];
                                    if (activeListId !== -1 && maxIdx >= baseIdx) {
                                        for (let i = 0; i <= maxIdx - baseIdx; i++) {
                                            sparseIdx.push(baseIdx + i);
                                            sparseVal.push(outBuf[i]);
                                        }
                                    }
                                }
                                sparseIdx.push(idx);
                                sparseVal.push(val >>> 0);
                            };

                            const mathMap = {
                                sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
                                abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round,
                                pow: Math.pow, exp: Math.exp, log: Math.log, atan2: Math.atan2,
                                asin: Math.asin, acos: Math.acos, atan: Math.atan,
                                min: Math.min, max: Math.max, fmod: (a, b) => a % b,
                                random: Math.random, clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v))
                            };

                            self.onmessage = async (ev) => {
                                const msg = ev.data;
                                if (msg.type === 'init') {
                                    const imports = {};
                                    for (const imp of WebAssembly.Module.imports(msg.wasmModule)) {
                                        if (!imports[imp.module]) imports[imp.module] = {};
                                        if (imp.module === 'horizon_math') {
                                            imports[imp.module][imp.name] = mathMap[imp.name] || (() => 0);
                                        } else if (imp.module === 'horizon_collections' && imp.name === 'list_set') {
                                            imports[imp.module][imp.name] = recordWrite;
                                        } else {
                                            imports[imp.module][imp.name] = () => 0;
                                        }
                                    }
                                    instance = await WebAssembly.instantiate(msg.wasmModule, imports);
                                    memory = instance.exports.memory;
                                    self.postMessage({ type: 'ready' });
                                } else if (msg.type === 'run') {
                                    const memBytes = new Uint8Array(msg.memBuf);
                                    if (memory.buffer.byteLength < memBytes.byteLength) {
                                        const pagesNeeded = Math.ceil((memBytes.byteLength - memory.buffer.byteLength) / 65536);
                                        memory.grow(pagesNeeded);
                                    }
                                    new Uint8Array(memory.buffer).set(memBytes);
                                    resetOut();
                                    const fn = instance.exports[msg.funcName];
                                    if (fn) {
                                        for (let i = msg.start; i < msg.end; i++) {
                                            fn(msg.contextPtr, i);
                                        }
                                    }
                                    if (sparseIdx !== null) {
                                        self.postMessage({ type: 'done', jobId: msg.jobId, listId: activeListId, sparseIdx, sparseVal });
                                    } else if (activeListId !== -1 && maxIdx >= baseIdx) {
                                        const count = maxIdx - baseIdx + 1;
                                        const copy = outBuf.slice(0, count);
                                        self.postMessage({ type: 'done', jobId: msg.jobId, listId: activeListId, baseIdx, count, data: copy.buffer }, [copy.buffer]);
                                    } else {
                                        self.postMessage({ type: 'done', jobId: msg.jobId, listId: -1 });
                                    }
                                }
                            };
                        `;
                        const blob = new Blob([workerSrc], { type: 'application/javascript' });
                        self._workerBlobUrl = URL.createObjectURL(blob);
                        self._workerPool = [];
                        for (let w = 0; w < numCores; w++) {
                            const worker = new Worker(self._workerBlobUrl);
                            const readyPromise = new Promise((resolve) => {
                                const onReady = (ev) => {
                                    if (ev.data && ev.data.type === 'ready') {
                                        worker.removeEventListener('message', onReady);
                                        resolve();
                                    }
                                };
                                worker.addEventListener('message', onReady);
                            });
                            worker.postMessage({ type: 'init', wasmModule: self.wasmModule });
                            self._workerPool.push({ worker, readyPromise });
                        }
                    }

                    const taskId = self.nextTaskId++;
                    const delayEntry = { endTime: Infinity, resolved: false };
                    self.activeDelays.set(taskId, delayEntry);
                    self.currentDelayTaskId = taskId;

                    // Snapshot only the active linear memory region needed for contextPtr & heap
                    const memLen = Math.min(self.memory.buffer.byteLength, Math.max(contextPtr + 2048, 65536));
                    const memSnapshot = new Uint8Array(self.memory.buffer, 0, memLen).slice();
                    const jobId = self._workerJobSeq++;

                    const promises = [];
                    for (let w = 0; w < workerCount; w++) {
                        const s = start + Math.floor((w * numIterations) / workerCount);
                        const e = start + Math.floor(((w + 1) * numIterations) / workerCount);
                        if (s >= e) continue;
                        const slot = self._workerPool[w];
                        const p = slot.readyPromise.then(() => new Promise((resolve) => {
                            const onMsg = (ev) => {
                                if (ev.data && ev.data.type === 'done' && ev.data.jobId === jobId) {
                                    slot.worker.removeEventListener('message', onMsg);
                                    resolve(ev.data);
                                }
                            };
                            slot.worker.addEventListener('message', onMsg);
                            const sliceCopy = memSnapshot.slice();
                            slot.worker.postMessage({
                                type: 'run',
                                jobId,
                                funcName,
                                contextPtr,
                                memBuf: sliceCopy.buffer,
                                start: s,
                                end: e
                            }, [sliceCopy.buffer]);
                        }));
                        promises.push(p);
                    }

                    Promise.all(promises).then((results) => {
                        for (const r of results) {
                            if (r.listId === -1) continue;
                            const outEntry = self.collections.get(r.listId);
                            if (!outEntry || !outEntry.data) continue;
                            if (r.data) {
                                const slice = new Uint32Array(r.data);
                                if (!(outEntry.data instanceof Uint32Array) && Array.isArray(outEntry.data)) {
                                    // Convert JS array once to Uint32Array for instant blitARGB & memcpy
                                    const typed = new Uint32Array(Math.max(outEntry.data.length, r.baseIdx + r.count));
                                    for (let k = 0; k < outEntry.data.length; k++) typed[k] = outEntry.data[k] >>> 0;
                                    outEntry.data = typed;
                                }
                                if (outEntry.data.length < r.baseIdx + r.count) {
                                    const grown = new Uint32Array(r.baseIdx + r.count);
                                    grown.set(outEntry.data);
                                    outEntry.data = grown;
                                }
                                outEntry.data.set(slice, r.baseIdx);
                            } else if (r.sparseIdx) {
                                for (let k = 0; k < r.sparseIdx.length; k++) {
                                    outEntry.data[r.sparseIdx[k]] = r.sparseVal[k];
                                }
                            }
                        }
                        delayEntry.resolved = true;
                    }).catch(() => {
                        delayEntry.resolved = true;
                    });

                    return taskId;
                },
                parallel_for: (start, end, funcIdx, contextPtr) => {
                    const funcName = `_parallel_loop_${funcIdx}`;
                    const numIterations = end - start;
                    if (numIterations <= 0) return;

                    const numCores = navigator.hardwareConcurrency || 4;
                    if (!self._parallelLogged.has(funcIdx)) {
                        self._parallelLogged.add(funcIdx);
                        self.playground.log(`[parallel-for] Running ${numIterations} iterations (${numCores} logical CPU cores)...`, 'info');
                    }

                    const func = self.instance.exports[funcName];
                    if (func) {
                        for (let idx = start; idx < end; idx++) {
                            func(contextPtr, idx);
                        }
                    }
                }
            },

            horizon_io: {
                console_log_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const s = new TextDecoder().decode(bytes);
                    self.playground.log(self.printBuffer + s, 'stdout');
                    self.printBuffer = '';
                },
                console_log_int: (val) => {
                    self.playground.log(self.printBuffer + val.toString(), 'stdout');
                    self.printBuffer = '';
                },
                console_log_float: (val) => {
                    self.playground.log(self.printBuffer + val.toFixed(4), 'stdout');
                    self.printBuffer = '';
                },
                console_log_bool: (val) => {
                    self.playground.log(self.printBuffer + (val ? 'true' : 'false'), 'stdout');
                    self.printBuffer = '';
                },
                read_key: () => 0,
                print_str: (ptr, len) => {
                    const bytes = new Uint8Array(self.memory.buffer, ptr, len);
                    const s = new TextDecoder().decode(bytes);
                    self.printBuffer += s;
                },
                print_int: (val) => {
                    self.printBuffer += val.toString();
                },
                print_float: (val) => {
                    self.printBuffer += val.toString();
                },
                print_bool: (val) => {
                    self.printBuffer += (val ? 'true' : 'false');
                },
                print_newline: () => {
                    self.playground.log(self.printBuffer, 'stdout');
                    self.printBuffer = '';
                }
            },

            horizon_async: {
                delay: (seconds) => {
                    // Handled inside coroutine schedule_delay loops
                }
            },

            horizon_time: {
                get_timestamp: () => performance.now()
            },

            horizon_random: {
                uniform_int: (from, to) => Math.floor(Math.random() * (to - from + 1)) + from,
                uniform_float: (from, to) => Math.random() * (to - from) + from
            },

            horizon_math: {
                exp: (x) => Math.exp(x),
                sqrt: (x) => Math.sqrt(x),
                sin: (x) => Math.sin(x),
                cos: (x) => Math.cos(x),
                abs: (x) => Math.abs(x),
                floor: (x) => Math.floor(x),
                ceil: (x) => Math.ceil(x),
                pow: (b, e) => Math.pow(b, e)
            },

            horizon_ui: {
                create_window: (titlePtr, titleLen) => {
                    const bytes = new Uint8Array(self.memory.buffer, titlePtr, titleLen);
                    const title = new TextDecoder().decode(bytes);
                    const id = self.nextUiId++;
                    const win = { id, title: title || 'Horizon Canvas', root: null };
                    self.windows.set(id, win);
                    self.activeWindow = win;
                    return id;
                },
                window_set_root: (winId, childId) => {
                    const win = self.windows.get(winId);
                    if (win) win.root = childId;
                },
                layout_create: (layoutType) => {
                    const id = self.nextUiId++;
                    const layout = { id, type: layoutType, children: [] };
                    self.layouts.set(id, layout);
                    return id;
                },
                layout_add: (layoutId, childId) => {
                    const layout = self.layouts.get(layoutId);
                    if (layout) layout.children.push(childId);
                },
                create_slider: (min, max) => {
                    const id = self.nextUiId++;
                    const slider = { id, min, max, value: min, x: 0, y: 0, w: 0, h: 0, isDragging: false };
                    self.sliders.set(id, slider);
                    return id;
                },
                slider_get_value: (sliderId) => {
                    const slider = self.sliders.get(sliderId);
                    return slider ? slider.value : 0.0;
                },
                slider_set_value: (sliderId, val) => {
                    const slider = self.sliders.get(sliderId);
                    if (slider) {
                        slider.value = val;
                        if (slider.value < slider.min) slider.value = slider.min;
                        if (slider.value > slider.max) slider.value = slider.max;
                    }
                },
                create_text: (contentPtr, contentLen, x, y) => {
                    const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen === -1 ? 100 : contentLen);
                    let content = '';
                    if (contentLen === -1) {
                        let i = contentPtr;
                        while (self.memory.buffer && new Uint8Array(self.memory.buffer)[i] !== 0) {
                            content += String.fromCharCode(new Uint8Array(self.memory.buffer)[i]);
                            i++;
                        }
                    } else {
                        content = new TextDecoder().decode(bytes);
                    }
                    const id = self.nextUiId++;
                    const textNode = { id, content, x, y };
                    self.texts.set(id, textNode);
                    return id;
                },
                text_set_content: (textId, contentPtr, contentLen) => {
                    const textNode = self.texts.get(textId);
                    if (textNode) {
                        const bytes = new Uint8Array(self.memory.buffer, contentPtr, contentLen === -1 ? 100 : contentLen);
                        let content = '';
                        if (contentLen === -1) {
                            let i = contentPtr;
                            while (self.memory.buffer && new Uint8Array(self.memory.buffer)[i] !== 0) {
                                content += String.fromCharCode(new Uint8Array(self.memory.buffer)[i]);
                                i++;
                            }
                        } else {
                            content = new TextDecoder().decode(bytes);
                        }
                        textNode.content = content;
                    }
                },
                text_set_value: (textId, val) => {
                    const textNode = self.texts.get(textId);
                    if (textNode) {
                        const original = textNode.content || "";
                        const colonIdx = original.indexOf(':');
                        if (colonIdx !== -1) {
                            const prefix = original.substring(0, colonIdx + 1);
                            let suffix = "";
                            if (original.endsWith(" ms")) {
                                suffix = " ms";
                            } else if (original.endsWith("s")) {
                                suffix = "s";
                            }
                            const decimals = prefix.includes("Time") ? 0 : 2;
                            textNode.content = prefix + " " + val.toFixed(decimals) + suffix;
                        } else {
                            textNode.content = "Value: " + val.toFixed(2);
                        }
                    }
                },
                window_is_key_down: (_winId, ptr, len) => {
                    const key = readStr(ptr, len);
                    const kd = self.playground.keysDown;
                    if (kd.has(key)) return 1;
                    if (key.length === 1 && (kd.has(key.toLowerCase()) || kd.has(key.toUpperCase()))) return 1;
                    return 0;
                },
                window_set_background: (winId, r, g, b) => {
                    const win = self.windows.get(winId);
                    if (win) win.bg = `rgb(${r}, ${g}, ${b})`;
                },
                window_set_title: (winId, ptr, len) => {
                    const win = self.windows.get(winId);
                    if (win) win.title = readStr(ptr, len);
                },
                window_mouse_x: () => self.playground.mouseX || 0,
                window_mouse_y: () => self.playground.mouseY || 0,
                window_is_mouse_down: () => self.playground.mouseDown ? 1 : 0,
                window_consume_wheel: () => {
                    const d = self.playground.wheelDelta || 0;
                    self.playground.wheelDelta = 0;
                    return d;
                },
                window_wait_next_frame: () => 0.016,
                create_label: (ptr, len) => {
                    const id = self.nextUiId++;
                    self.labels.set(id, { id, text: readStr(ptr, len), x: 14, y: 24, color: '#e2e8f0' });
                    return id;
                },
                label_set_text: (id, ptr, len) => {
                    const lbl = self.labels.get(id);
                    if (lbl) lbl.text = readStr(ptr, len);
                    return id;
                },
                label_set_position: (id, x, y) => {
                    const lbl = self.labels.get(id);
                    if (lbl) { lbl.x = x; lbl.y = y; }
                    return id;
                },
                label_set_color: (id, r, g, b) => {
                    const lbl = self.labels.get(id);
                    if (lbl) lbl.color = `rgb(${r}, ${g}, ${b})`;
                    return id;
                },
                label_set_background: (id, r, g, b, a) => {
                    const lbl = self.labels.get(id);
                    if (lbl) lbl.bg = `rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`;
                    return id;
                },
                layout_set_child: (layoutId, childId) => {
                    const layout = self.layouts.get(layoutId);
                    if (layout) layout.children = [childId];
                },
                create_bbox: () => self.nextUiId++,
                bbox_update: () => {},
                bbox_set_label: () => {},
                bbox_show: () => {},
                bbox_hide: () => {},
                create_virtual_window: (w, h) => {
                    const id = self.nextUiId++;
                    self.windows.set(id, { id, title: 'VirtualWindow', root: null, w, h });
                    return id;
                },
                vwin_set_active: () => {},
                vwin_set_key: () => {},
                vwin_render_to: () => {},
                vwin_set_viewport: () => {},
                vwin_set_border: () => {},
            },

            horizon_ui2d: {
                create_sprite: () => {
                    const id = self.nextUiId++;
                    const sprite = { id, image: null, x: 0, y: 0, sx: 1, sy: 1, r: 0, visible: true };
                    self.sprites.set(id, sprite);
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
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#0f141c';
                    ctx.fillRect(0, 0, w, h);
                    const imgData = ctx.getImageData(0, 0, w, h);
                    self.fbcs.set(id, { id, width: w, height: h, canvas, ctx, imgData, dirty: false, sprites: [] });
                    return id;
                },
                fbc_add: (fbcId, spriteId) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) fbc.sprites.push(spriteId);
                },
                fbc_clear: (fbcId, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#0f141c';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#0f141c';
                        } catch (e) {}



                        fbc.ctx.fillStyle = color;
                        fbc.ctx.fillRect(0, 0, fbc.width, fbc.height);
                    }
                },
                fbc_draw_line: (fbcId, x1, y1, x2, y2, colorPtr, colorLen, thickness) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}



                        fbc.ctx.strokeStyle = color;
                        fbc.ctx.lineWidth = thickness;
                        fbc.ctx.beginPath();
                        fbc.ctx.moveTo(x1, y1);
                        fbc.ctx.lineTo(x2, y2);
                        fbc.ctx.stroke();
                    }
                },
                fbc_draw_circle: (fbcId, cx, cy, r, colorPtr, colorLen, fill) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}
                        fbc.ctx.beginPath();
                        fbc.ctx.arc(cx, cy, r, 0, Math.PI * 2);
                        if (fill) {
                            fbc.ctx.fillStyle = color;
                            fbc.ctx.fill();
                        } else {
                            fbc.ctx.strokeStyle = color;
                            fbc.ctx.lineWidth = 1;
                            fbc.ctx.stroke();
                        }
                    }
                },
                fbc_draw_pixel: (fbcId, x, y, colorPtr, colorLen) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc) {
                        const len = colorLen === -1 ? 10 : colorLen;
                        const bytes = new Uint8Array(self.memory.buffer, colorPtr, len);
                        let color = '#ffffff';
                        try {
                            const str = new TextDecoder().decode(bytes);
                            color = (colorLen === -1 ? str.split('\0')[0] : str).trim() || '#ffffff';
                        } catch (e) {}
                        fbc.ctx.fillStyle = color;
                        fbc.ctx.fillRect(x, y, 1, 1);
                    }
                },
                fbc_begin_frame: (fbcId) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc && !fbc.imgData) {
                        fbc.imgData = fbc.ctx.getImageData(0, 0, fbc.width, fbc.height);
                    }
                },
                fbc_present: (fbcId) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (fbc && fbc.imgData && fbc.dirty) {
                        fbc.ctx.putImageData(fbc.imgData, 0, 0);
                        fbc.dirty = false;
                    }
                },
                fbc_set_pixel: (fbcId, x, y, r, g, b) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (!fbc) return;
                    const ix = x | 0, iy = y | 0;
                    if (ix < 0 || iy < 0 || ix >= fbc.width || iy >= fbc.height) return;
                    const d = fbc.imgData.data;
                    const idx = (iy * fbc.width + ix) * 4;
                    d[idx] = r & 255;
                    d[idx + 1] = g & 255;
                    d[idx + 2] = b & 255;
                    d[idx + 3] = 255;
                    fbc.dirty = true;
                },
                fbc_draw_rect: (fbcId, rx, ry, rw, rh, colorPtr, colorLen, fill) => {
                    const fbc = self.fbcs.get(fbcId);
                    if (!fbc) return;
                    const color = readStr(colorPtr, colorLen).trim() || '#ffffff';
                    if (fill) {
                        fbc.ctx.fillStyle = color;
                        fbc.ctx.fillRect(rx, ry, rw, rh);
                    } else {
                        fbc.ctx.strokeStyle = color;
                        fbc.ctx.lineWidth = 1;
                        fbc.ctx.strokeRect(rx, ry, rw, rh);
                    }
                },
                fbc_blit_argb: (fbcId, listId, w, h) => {
                    const fbc = self.fbcs.get(fbcId);
                    const entry = self.collections.get(listId);
                    if (!fbc || !entry || !entry.data) return;
                    const pixels = entry.data;
                    const dst = fbc.imgData.data;
                    const total = Math.min(w * h, pixels.length, fbc.width * fbc.height);
                    for (let i = 0; i < total; i++) {
                        const c = pixels[i] >>> 0;
                        const o = i << 2;
                        dst[o]     = (c >> 16) & 255;
                        dst[o + 1] = (c >> 8) & 255;
                        dst[o + 2] = c & 255;
                        dst[o + 3] = 255;
                    }
                    fbc.ctx.putImageData(fbc.imgData, 0, 0);
                    fbc.dirty = false;
                },
            },

            horizon_image: {
                load: (ptr, len) => {
                    const imgPath = readStr(ptr, len).trim();
                    if (!imgPath) return 0;

                    // Match already loaded or uploaded assets
                    for (const [handleId, name] of self.playground.imageHandles.entries()) {
                        if (name === imgPath) return handleId;
                    }

                    // Implicit handle for default tennis ball
                    if (imgPath === 'tennis-ball.png') {
                        return 1;
                    }

                    // Auto-load web demo sprites from /assets/...
                    if (typeof Image !== 'undefined') {
                        const handleId = self.playground.nextImgId ? self.playground.nextImgId++ : (200 + self.playground.imageHandles.size);
                        const img = new Image();
                        const url = imgPath.startsWith('/') || imgPath.startsWith('http')
                            ? imgPath
                            : '/' + imgPath.replace(/^\.?\//, '');
                        img.src = url;
                        self.playground.uploadedImages.set(imgPath, img);
                        self.playground.imageHandles.set(handleId, imgPath);
                        return handleId;
                    }

                    return 0;
                }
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
                    self.printBuffer += s;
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
                const uploadToWebGPU = (buf) => {
                    if (!self.gpuDevice || !buf || !buf.data || buf.data.byteLength === 0) return;
                    try {
                        const alignedSize = Math.max(4, (buf.data.byteLength + 3) & ~3);
                        if (!buf.gpuBuf || buf.gpuBuf.size < alignedSize) {
                            if (buf.gpuBuf) {
                                try { buf.gpuBuf.destroy(); } catch (e) {}
                            }
                            const usage = (typeof GPUBufferUsage !== 'undefined')
                                ? (GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST)
                                : (0x0080 | 0x0004 | 0x0008);
                            buf.gpuBuf = self.gpuDevice.createBuffer({
                                size: alignedSize,
                                usage,
                            });
                        }
                        const srcBytes = new Uint8Array(buf.data.buffer, buf.data.byteOffset, buf.data.byteLength);
                        if (srcBytes.byteLength % 4 === 0) {
                            self.gpuDevice.queue.writeBuffer(buf.gpuBuf, 0, srcBytes);
                        } else {
                            const padded = new Uint8Array(alignedSize);
                            padded.set(srcBytes);
                            self.gpuDevice.queue.writeBuffer(buf.gpuBuf, 0, padded);
                        }
                    } catch (e) {
                        // Graceful fallback if WebGPU buffer creation fails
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
                        const entry = {
                            data,
                            elemKind,
                            shape,
                            count,
                            isGpu: Boolean(isGpu),
                            alive: true,
                            generation: 1,
                            gpuBuf: null,
                        };
                        if (entry.isGpu && self.gpuDevice) {
                            uploadToWebGPU(entry);
                        }
                        self.buffers.set(id, entry);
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
                                uploadToWebGPU(dst);
                            }
                            return dstId;
                        }
                        const cloned = makeTypedArray(src.elemKind, src.count);
                        cloned.set(src.data);
                        const newId = self.nextBufferId++;
                        const entry = {
                            data: cloned,
                            elemKind: src.elemKind,
                            shape: src.shape.slice(),
                            count: src.count,
                            isGpu: true,
                            alive: true,
                            generation: 1,
                            gpuBuf: null,
                        };
                        uploadToWebGPU(entry);
                        self.buffers.set(newId, entry);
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

                    const max_sweeps = n > 16 ? 4 : 50;
                    const eps = n > 16 ? 1e-3 : 1e-15;
                    const computeVectors = n <= 16;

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

                                if (computeVectors) {
                                    for (let i = 0; i < n; i++) {
                                        const vip = V[i * n + p];
                                        const viq = V[i * n + q];
                                        V[i * n + p] = vip - s * (viq + tau * vip);
                                        V[i * n + q] = viq + s * (vip - tau * viq);
                                    }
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
                    if (destFieldOffset === -9999) return; // Built-in AudioOut sink handle
                    const view = new DataView(self.memory.buffer);
                    if (self.sliders.has(srcUnitPtr)) {
                        const slider = self.sliders.get(srcUnitPtr);
                        view.setFloat32(destUnitPtr + destFieldOffset, slider.value, true);
                    } else {
                        const val = view.getInt32(srcUnitPtr + srcFieldOffset, true);
                        view.setInt32(destUnitPtr + destFieldOffset, val, true);
                    }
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
                            // Built-in AudioOut sink: forward audio block list directly to Web Audio API!
                            if (conn.destFieldOffset === -9999) {
                                allImports.horizon_sound.audio_out_write(conn.destUnitPtr, val);
                                continue;
                            }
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
                }
            },

            // Real Browser Gamepad API (navigator.getGamepads())
            horizon_gamepad: (() => {
                const pads = new Map();
                const getPad = (id) => {
                    const meta = pads.get(id) || { index: 0, deadzone: 0.12 };
                    if (meta.index < 0) return { pad: null, deadzone: meta.deadzone };
                    const list = (typeof navigator !== 'undefined' && navigator.getGamepads) ? navigator.getGamepads() : [];
                    let pad = list[meta.index] || null;
                    if (!pad && meta.index === 0) {
                        for (let i = 0; i < list.length; i++) {
                            if (list[i] && list[i].connected) { pad = list[i]; break; }
                        }
                    }
                    return { pad, deadzone: meta.deadzone };
                };
                const applyDz = (v, dz) => Math.abs(v) < dz ? 0.0 : v;
                const btn = (id, idx) => {
                    const { pad } = getPad(id);
                    return (pad && pad.buttons[idx] && pad.buttons[idx].pressed) ? 1 : 0;
                };
                const axis = (id, idx) => {
                    const { pad, deadzone } = getPad(id);
                    return (pad && idx < pad.axes.length) ? applyDz(pad.axes[idx], deadzone) : 0.0;
                };
                const isNswRaw = (pad) => pad && pad.mapping !== 'standard' && /nintendo|switch|pro controller|joy-con|057e/i.test(pad.id || '');
                // Unified D-Pad reader: supports W3C buttons[12..15], Linux dual-axis hats (axes[4..5] / axes[6..7]), and HID single-axis hat (axes[9])
                const getDpad = (id) => {
                    const { pad } = getPad(id);
                    if (!pad) return { up: 0, down: 0, left: 0, right: 0 };
                    let up = 0, down = 0, left = 0, right = 0;
                    if (pad.mapping === 'standard') {
                        up    = (pad.buttons[12] && pad.buttons[12].pressed) ? 1 : 0;
                        down  = (pad.buttons[13] && pad.buttons[13].pressed) ? 1 : 0;
                        left  = (pad.buttons[14] && pad.buttons[14].pressed) ? 1 : 0;
                        right = (pad.buttons[15] && pad.buttons[15].pressed) ? 1 : 0;
                    } else {
                        // Raw Linux evdev / hid-nintendo: D-Pad is usually on axes[4]/axes[5] (or axes[6]/axes[7])
                        if (pad.axes.length >= 6) {
                            const hx = pad.axes[4];
                            const hy = pad.axes[5];
                            if (hx < -0.5) left = 1;
                            if (hx >  0.5) right = 1;
                            if (hy < -0.5) up = 1;
                            if (hy >  0.5) down = 1;
                        }
                        if (pad.axes.length >= 8 && !up && !down && !left && !right) {
                            const hx = pad.axes[6];
                            const hy = pad.axes[7];
                            if (hx < -0.5) left = 1;
                            if (hx >  0.5) right = 1;
                            if (hy < -0.5) up = 1;
                            if (hy >  0.5) down = 1;
                        }
                        // Chrome HID single-axis hat at axes[9] (-1.0=U, -0.43=R, 0.14=D, 0.71=L, >1.1=center)
                        if (pad.axes.length >= 10 && !up && !down && !left && !right) {
                            const h = pad.axes[9];
                            if (h <= 1.05 && h >= -1.05) {
                                if (h < -0.85 || h > 0.85) up = 1;
                                if (h > -0.85 && h < 0.0) right = 1;
                                if (h > -0.25 && h < 0.55) down = 1;
                                if (h > 0.30 && h < 1.05) left = 1;
                            }
                        }
                        // Fallback to buttons[12..15] if present on non-NSW pads
                        if (!isNswRaw(pad) && !up && !down && !left && !right) {
                            up    = (pad.buttons[12] && pad.buttons[12].pressed) ? 1 : 0;
                            down  = (pad.buttons[13] && pad.buttons[13].pressed) ? 1 : 0;
                            left  = (pad.buttons[14] && pad.buttons[14].pressed) ? 1 : 0;
                            right = (pad.buttons[15] && pad.buttons[15].pressed) ? 1 : 0;
                        }
                    }
                    return { up, down, left, right };
                };
                return {
                    create: (index) => {
                        const id = self.nextUiId++;
                        pads.set(id, { index: index || 0, deadzone: 0.12 });
                        return id;
                    },
                    create_virtual: () => {
                        const id = self.nextUiId++;
                        pads.set(id, { index: -1, deadzone: 0.12 });
                        return id;
                    },
                    is_connected: (id) => getPad(id).pad ? 1 : 0,
                    set_deadzone: (id, dz) => { const m = pads.get(id); if (m) m.deadzone = dz; },
                    get_name: (id) => allocStr(getPad(id).pad?.id || 'No Browser Gamepad'),
                    get_profile: (id) => allocStr(isNswRaw(getPad(id).pad) ? 'nsw-linux' : (getPad(id).pad?.mapping || 'standard')),
                    get_profile_name: (id) => allocStr(isNswRaw(getPad(id).pad) ? 'NSW-Linux' : (getPad(id).pad?.mapping || 'standard')),
                    set_profile: () => {},
                    axis_count: (id) => getPad(id).pad?.axes?.length || 0,
                    button_count: (id) => getPad(id).pad?.buttons?.length || 0,
                    get_axis: (id, idx) => axis(id, idx),
                    get_button: (id, idx) => btn(id, idx),
                    is_button_down: (id, idx) => btn(id, idx),
                    get_role_axis: (id, roleId) => {
                        // Horizon axisRoles: 0=leftX, 1=leftY, 2=rightX, 3=rightY, 4=leftTrigger, 5=rightTrigger, 6=dpadX, 7=dpadY
                        if (roleId >= 0 && roleId <= 3) return axis(id, roleId);
                        if (roleId === 4) { const { pad } = getPad(id); return (pad && pad.buttons[6]) ? pad.buttons[6].value : 0.0; }
                        if (roleId === 5) { const { pad } = getPad(id); return (pad && pad.buttons[7]) ? pad.buttons[7].value : 0.0; }
                        if (roleId === 6) { const d = getDpad(id); return d.right - d.left; }
                        if (roleId === 7) { const d = getDpad(id); return d.down - d.up; }
                        return 0.0;
                    },
                    get_role_button: (id, roleId) => {
                        // Horizon btnRoles (0..17):
                        // 0=south,1=east,2=west,3=north, 4=l1,5=r1,6=l2,7=r2, 8=l3,9=r3, 10=select,11=start,12=home,13=capture, 14=dpadUp,15=dpadDown,16=dpadLeft,17=dpadRight
                        if (roleId === 14) return getDpad(id).up;
                        if (roleId === 15) return getDpad(id).down;
                        if (roleId === 16) return getDpad(id).left;
                        if (roleId === 17) return getDpad(id).right;
                        const { pad } = getPad(id);
                        if (isNswRaw(pad)) {
                            // Linux hid-nintendo raw evdev: 0=B(south),1=A(east),2=X(north),3=Y(west),4=L,5=R,6=ZL,7=ZR,8=Minus,9=Plus,10=Home,11=L3,12=R3,13=Capture
                            const nswMap = [0, 1, 3, 2, 4, 5, 6, 7, 11, 12, 8, 9, 10, 13];
                            const idx = (roleId >= 0 && roleId < nswMap.length) ? nswMap[roleId] : roleId;
                            return btn(id, idx);
                        }
                        // W3C Standard Gamepad: 0=A,1=B,2=X,3=Y, 4=LB,5=RB,6=LT,7=RT, 8=Back/Select,9=Start, 10=L3,11=R3, 12..15=DPad, 16=Home, 17=Capture
                        const w3cMap = [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 8, 9, 16, 17];
                        const w3cIdx = (roleId >= 0 && roleId < w3cMap.length) ? w3cMap[roleId] : roleId;
                        return btn(id, w3cIdx);
                    },
                    left_x: (id) => axis(id, 0),
                    left_y: (id) => axis(id, 1),
                    right_x: (id) => axis(id, 2),
                    right_y: (id) => axis(id, 3),
                    dpad_x: (id) => { const d = getDpad(id); return d.right - d.left; },
                    dpad_y: (id) => { const d = getDpad(id); return d.down - d.up; },
                    l2: (id) => { const { pad } = getPad(id); return (pad && pad.buttons[6]) ? pad.buttons[6].value : 0.0; },
                    r2: (id) => { const { pad } = getPad(id); return (pad && pad.buttons[7]) ? pad.buttons[7].value : 0.0; },
                    set_rumble: () => {},
                    set_active: () => {},
                    set_axis: () => {},
                    set_button: () => {},
                    kill: () => {},
                };
            })(),

            // Real Web Audio API synthesis backend for Horizon.Sound (Yoi Dubstep Synth, FM, Kick/Snare, Scope!)
            horizon_sound: (() => {
                let audioCtx = null;
                let nextPlayTime = 0;
                const nodes = new Map();
                const scopeBuf = new Float32Array(256);

                const ensureAudio = () => {
                    if (!audioCtx && self.playground && typeof self.playground.unlockAudio === 'function') {
                        audioCtx = self.playground.sharedAudioCtx || self.playground.unlockAudio();
                    }
                    if (!audioCtx && typeof window !== 'undefined') {
                        const AC = window.AudioContext || window.webkitAudioContext;
                        if (AC) audioCtx = new AC();
                    }
                    if (audioCtx && audioCtx.state === 'suspended') {
                        audioCtx.resume().catch(() => {});
                    }
                    return audioCtx;
                };

                // Simple stateful synth engine shared across the graph
                const engine = {
                    voices: Array.from({ length: 6 }, () => ({ freq: 55, gate: 0, phase: 0, modPhase: 0 })),
                    modIndex: 4.5,
                    modRatio: 2.0,
                    cutoff: 900,
                    formant: 650,
                    drive: 2.2,
                    kickEnv: 0,
                    kickPhase: 0,
                    snareEnv: 0,
                    lpState: 0,
                    bpState1: 0,
                    bpState2: 0,
                };

                const renderChunk = (frames) => {
                    const n = Math.min(Math.max(frames | 0, 64), 2048);
                    const sr = audioCtx ? audioCtx.sampleRate : 44100;
                    const out = new Array(n);
                    const lpAlpha = Math.min(0.95, Math.max(0.02, (2 * Math.PI * engine.cutoff) / sr));
                    const fAlpha  = Math.min(0.95, Math.max(0.02, (2 * Math.PI * engine.formant) / sr));

                    for (let i = 0; i < n; i++) {
                        let s = 0.0;
                        // Poly FM voices
                        for (let v = 0; v < engine.voices.length; v++) {
                            const vc = engine.voices[v];
                            if (vc.gate > 0) {
                                vc.phase += (2 * Math.PI * vc.freq) / sr;
                                vc.modPhase += (2 * Math.PI * vc.freq * engine.modRatio) / sr;
                                const fm = Math.sin(vc.phase + Math.sin(vc.modPhase) * engine.modIndex);
                                s += fm * 0.28;
                            }
                        }
                        // Vowel formant + lowpass + soft clip ("YOI" growl)
                        engine.bpState1 += fAlpha * (s - engine.bpState1);
                        engine.bpState2 += fAlpha * (engine.bpState1 - engine.bpState2);
                        const yoi = (engine.bpState1 - engine.bpState2) * 2.4 + s * 0.45;
                        engine.lpState += lpAlpha * (yoi - engine.lpState);
                        let sig = Math.tanh(engine.lpState * engine.drive);

                        // Kick drum (pitch-swept sine)
                        if (engine.kickEnv > 0.001) {
                            const kFreq = 42 + engine.kickEnv * 130;
                            engine.kickPhase += (2 * Math.PI * kFreq) / sr;
                            sig += Math.sin(engine.kickPhase) * engine.kickEnv * 0.7;
                            engine.kickEnv *= 0.9985;
                        }
                        // Snare drum (filtered noise burst)
                        if (engine.snareEnv > 0.001) {
                            sig += (Math.random() * 2 - 1) * engine.snareEnv * 0.45;
                            engine.snareEnv *= 0.9975;
                        }

                        sig = Math.max(-0.95, Math.min(0.95, sig));
                        out[i] = sig;
                        if (i < scopeBuf.length) scopeBuf[i] = sig;
                    }
                    return out;
                };

                // Zero-allocation float32 <-> i32 bitcast helpers
                const bitBuf = new ArrayBuffer(4);
                const bitF32 = new Float32Array(bitBuf);
                const bitI32 = new Int32Array(bitBuf);
                const floatToI32Bits = (f) => { bitF32[0] = f; return bitI32[0]; };
                const i32BitsToFloat = (b) => { bitI32[0] = b; return bitF32[0]; };

                // Continuous Quartz-Locked Ring Buffer for gapless, click-free Web Audio streaming (Safari/macOS safe)
                const RING_SIZE = 32768;
                const RING_MASK = RING_SIZE - 1;
                const ringBuf = new Float32Array(RING_SIZE);
                let writePos = 0;
                let readPos = 0;
                let lastSample = 0.0;
                let scriptNode = null;
                let primed = false;

                const ensureStream = () => {
                    const ac = ensureAudio();
                    if (!ac) return null;
                    if (!scriptNode) {
                        // 2048 samples (~42ms @ 48kHz) avoids WebKit/Safari main-thread ScriptProcessor glitches
                        scriptNode = ac.createScriptProcessor(2048, 0, 1);
                        scriptNode.onaudioprocess = (ev) => {
                            const out = ev.outputBuffer.getChannelData(0);
                            const n = out.length;
                            if (!self.active) {
                                out.fill(0);
                                return;
                            }
                            let avail = writePos - readPos;
                            // Pre-buffer ~95ms (4200 samples @ 44.1kHz) to absorb macOS Safari timer coalescing
                            if (!primed) {
                                if (avail < 4200) {
                                    out.fill(0);
                                    return;
                                }
                                primed = true;
                            }
                            // Quartz-locked constant playback rate (zero wow & flutter!)
                            const step = 44100.0 / ac.sampleRate;

                            let underrun = false;
                            for (let i = 0; i < n; i++) {
                                if (writePos - readPos >= 2) {
                                    const idx = Math.floor(readPos);
                                    const frac = readPos - idx;
                                    const s0 = ringBuf[idx & RING_MASK];
                                    const s1 = ringBuf[(idx + 1) & RING_MASK];
                                    const s = s0 + (s1 - s0) * frac;
                                    out[i] = s;
                                    lastSample = s;
                                    readPos += step;
                                } else {
                                    // Smooth fade to silence on underrun and re-prime cleanly (no edge-stutter!)
                                    lastSample *= 0.94;
                                    out[i] = lastSample;
                                    underrun = true;
                                }
                            }
                            if (underrun) {
                                primed = false;
                            }
                        };
                        scriptNode.connect(ac.destination);
                    }
                    return ac;
                };

                const closeAudio = () => {
                    if (scriptNode) { try { scriptNode.disconnect(); } catch (_) {} scriptNode = null; }
                    // Keep playground.sharedAudioCtx open so iOS Safari stays unlocked for the next run
                    if (audioCtx && (!self.playground || audioCtx !== self.playground.sharedAudioCtx)) {
                        audioCtx.close().catch(() => {});
                    }
                    audioCtx = null;
                    writePos = 0; readPos = 0; primed = false; lastSample = 0;
                };
                self._closeAudio = closeAudio;

                return {
                    audio_out_create: () => {
                        ensureStream();
                        return self.nextUiId++;
                    },
                    audio_out_create_virtual: () => self.nextUiId++,
                    audio_out_is_open: () => (audioCtx ? 1 : 0),
                    audio_out_write: (_id, listId) => {
                        const ac = ensureStream();
                        const list = self.collections.get(listId);
                        if (!ac || !list || !list.data || list.data.length === 0) return 1;
                        const data = list.data;
                        const len = data.length;
                        for (let i = 0; i < len; i++) {
                            ringBuf[writePos & RING_MASK] = i32BitsToFloat(data[i]);
                            writePos++;
                        }
                        // If tab was backgrounded and buffer overfilled, recenter cleanly
                        if (writePos - readPos > 10240) {
                            readPos = writePos - 3072;
                        }

                        // Evict old transient audio block lists so long sessions never leak RAM
                        if (self.collections.size > 256) {
                            const cutoffId = listId - 32;
                            for (const [cid, entry] of self.collections) {
                                if (cid < cutoffId && entry && entry.type === 'list' && entry.data && entry.data.length >= 256) {
                                    self.collections.delete(cid);
                                }
                            }
                        }
                        return 1;
                    },
                    audio_out_close: () => {
                        closeAudio();
                    },
                    node_create: (kind) => {
                        const id = self.nextUiId++;
                        nodes.set(id, { kind });
                        return id;
                    },
                    node_trigger: (id) => {
                        const n = nodes.get(id);
                        if (!n) return;
                        if (n.kind === 6) { engine.kickEnv = 1.0; engine.kickPhase = 0; }
                        if (n.kind === 7) { engine.snareEnv = 1.0; }
                    },
                    node_set_param: (_id, namePtr, nameLen, val) => {
                        const p = readStr(namePtr, nameLen).toLowerCase();
                        if (p.includes('cutoff') || p.includes('freq')) engine.cutoff = Math.max(80, Math.min(8000, val));
                        else if (p.includes('formant') || p.includes('vowel')) engine.formant = Math.max(180, Math.min(2800, val));
                        else if (p.includes('index') || p.includes('mod')) engine.modIndex = Math.max(0, Math.min(18, val));
                        else if (p.includes('ratio')) engine.modRatio = Math.max(0.5, Math.min(8, val));
                        else if (p.includes('drive') || p.includes('gain')) engine.drive = Math.max(0.5, Math.min(8, val));
                    },
                    node_set_voice: (_id, vIdx, freq, gate) => {
                        const vc = engine.voices[vIdx % engine.voices.length];
                        if (vc) { vc.freq = freq > 20 ? freq : vc.freq; vc.gate = gate; }
                    },
                    node_render: (_id, frames) => {
                        const samples = renderChunk(frames);
                        const id = self.nextCollectionId++;
                        self.collections.set(id, { type: 'list', data: samples.map(floatToI32Bits) });
                        return id;
                    },
                    node_get_scope: () => {
                        const id = self.nextCollectionId++;
                        self.collections.set(id, { type: 'list', data: Array.from(scopeBuf, floatToI32Bits) });
                        return id;
                    },
                };
            })(),

            horizon_gpu: {
                dispatch: (kernelId, wgslPtr, wgslLen, dimX, dimY, uListId, outListId) => {
                    if (!self.gpuDevice) return 0; // Graceful CPU WASM fallback
                    const outEntry = self.collections.get(outListId);
                    if (!outEntry || !outEntry.data) return 0;
                    const uEntry = self.collections.get(uListId);
                    const device = self.gpuDevice;

                    try {
                        let pipeline = self.gpuPipelines.get(kernelId);
                        if (!pipeline) {
                            const wgsl = readStr(wgslPtr, wgslLen);
                            const mod = device.createShaderModule({ code: wgsl });
                            if (mod.getCompilationInfo) {
                                mod.getCompilationInfo().then((info) => {
                                    for (const m of info.messages || []) {
                                        if (m.type === 'error') {
                                            self.playground.log(`[WebGPU WGSL error L${m.lineNum}:${m.linePos}] ${m.message}`, 'error');
                                        }
                                    }
                                });
                            }
                            pipeline = device.createComputePipeline({
                                layout: 'auto',
                                compute: { module: mod, entryPoint: 'main' }
                            });
                            self.gpuPipelines.set(kernelId, pipeline);
                        }

                        const uData = new Uint32Array(32); // 8 x vec4<u32> = 128 bytes
                        if (uEntry && uEntry.data) {
                            for (let i = 0; i < Math.min(32, uEntry.data.length); i++) {
                                uData[i] = uEntry.data[i] >>> 0;
                            }
                        }
                        // Free transient uniform list immediately
                        self.collections.delete(uListId);

                        const elemCount = Math.max(1, outEntry.data.length);
                        const byteSize = elemCount * 4;
                        if (!self.gpuBuffers) self.gpuBuffers = new Map();
                        let bufs = self.gpuBuffers.get(kernelId);
                        if (!bufs || bufs.byteSize !== byteSize) {
                            if (bufs) {
                                try { bufs.uBuf.destroy(); bufs.outBuf.destroy(); bufs.readBuf.destroy(); } catch (_) {}
                            }
                            const uBuf = device.createBuffer({
                                size: uData.byteLength,
                                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
                            });
                            const outBuf = device.createBuffer({
                                size: byteSize,
                                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
                            });
                            const readBuf = device.createBuffer({
                                size: byteSize,
                                usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
                            });
                            const bindGroup = device.createBindGroup({
                                layout: pipeline.getBindGroupLayout(0),
                                entries: [
                                    { binding: 0, resource: { buffer: uBuf } },
                                    { binding: 1, resource: { buffer: outBuf } }
                                ]
                            });
                            bufs = { byteSize, uBuf, outBuf, readBuf, bindGroup };
                            self.gpuBuffers.set(kernelId, bufs);
                        }
                        device.queue.writeBuffer(bufs.uBuf, 0, uData);

                        const enc = device.createCommandEncoder();
                        const pass = enc.beginComputePass();
                        pass.setPipeline(pipeline);
                        pass.setBindGroup(0, bufs.bindGroup);
                        if (dimY > 0) {
                            pass.dispatchWorkgroups(Math.ceil(dimX / 8), Math.ceil(dimY / 8), 1);
                        } else {
                            pass.dispatchWorkgroups(Math.ceil(dimX / 64), 1, 1);
                        }
                        pass.end();
                        enc.copyBufferToBuffer(bufs.outBuf, 0, bufs.readBuf, 0, byteSize);
                        device.queue.submit([enc.finish()]);

                        const taskId = self.nextTaskId++;
                        const delayEntry = { endTime: Infinity, resolved: false };
                        self.activeDelays.set(taskId, delayEntry);
                        self.currentDelayTaskId = taskId;

                        bufs.readBuf.mapAsync(GPUMapMode.READ).then(() => {
                            const mapped = new Uint32Array(bufs.readBuf.getMappedRange());
                            if (!(outEntry.data instanceof Uint32Array) || outEntry.data.length !== mapped.length) {
                                outEntry.data = new Uint32Array(mapped.length);
                            }
                            outEntry.data.set(mapped);
                            bufs.readBuf.unmap();
                            delayEntry.resolved = true;
                        }).catch((err) => {
                            self.playground.log(`[WebGPU] Dispatch error: ${err.message || err}`, 'error');
                            try { bufs.readBuf.unmap(); } catch (_) {}
                            delayEntry.resolved = true;
                        });

                        return taskId;
                    } catch (err) {
                        self.playground.log(`[WebGPU] Pipeline error: ${err.message || err}`, 'error');
                        return 0;
                    }
                }
            },

            horizon_sys: {
                info_cores: () => (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4,
                info_parallel_workers: () => (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4,
                info_summary: () => allocStr(`Browser WASM (${(typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4} threads)`),
                gpu_is_available: () => self.gpuDevice ? 1 : 0,
                gpu_backend: () => allocStr(self.gpuDevice ? 'WebGPU (WGSL)' : 'WASM-CPU'),
                gpu_device_name: () => allocStr(self.gpuAdapterName || 'Browser WebAssembly Sandbox'),
                gpu_attach_window: () => 0,
                gpu_is_zero_copy_active: () => 0,
                gpu_set_zero_copy: () => {},
                cluster_discover: () => 0,
                cluster_set_enabled: () => {},
                cluster_set_chunk_size: () => {},
                cluster_bind_owners: () => {},
                cluster_node_count: () => 0,
                cluster_total_cores: () => (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4,
                cluster_total_gpus: () => 0,
                cluster_summary: () => allocStr('Browser Single-Node WASM'),
                cluster_last_stats: () => allocStr('Local WASM CPU'),
                ext_mount: () => self.nextUiId++,
                ext_unmount: () => {},
                ext_spawn: () => self.nextUiId++,
            },

            horizon_devices: {
                find_devices: () => {
                    const id = self.nextCollectionId++;
                    self.collections.set(id, []);
                    return id;
                },
                get_camera: () => self.nextUiId++,
            },
        };

        // Pay-for-what-you-use: only attach host namespaces that this .hzc actually imports
        const imports = {};
        for (const ns of neededNamespaces) {
            if (allImports[ns]) {
                imports[ns] = allImports[ns];
            }
        }

        const instance = await WebAssembly.instantiate(wasmModule, imports);
        this.instance = instance;
        this.memory = this.instance.exports.memory;
    }

    start() {
        this.active = true;
        this.startTime = performance.now();
        this.watchdogTimer = setInterval(() => {
            if (!this.active) {
                clearInterval(this.watchdogTimer);
                return;
            }
            const elapsed = (performance.now() - this.startTime) / 1000;
            // Interactive GUI/audio apps (games, synths) run until the user clicks Stop;
            // only abort headless scripts after 3 minutes to guard against runaway loops.
            const isInteractive = this.windows.size > 0 || this.fbcs.size > 0 || !!this._closeAudio;
            if (!isInteractive && elapsed > 180) {
                this.playground.log(`[watchdog] WARNING: Headless simulation aborted by safety watchdog! Execution exceeded 3 minutes.`, 'error');
                this.playground.stopCode();
                clearInterval(this.watchdogTimer);
            }
        }, 1000);
        
        // Execute constructors (equivalent to _start in WASM)
        if (this.instance.exports._start) {
            this.instance.exports._start();
        }

        // Launch scheduler tick loop and browser canvas drawing loop
        this.tick();
        this.drawLoop();
    }

    stop() {
        this.active = false;
        if (this._closeAudio) { this._closeAudio(); this._closeAudio = null; }
        if (this._workerPool) {
            for (const slot of this._workerPool) {
                try { slot.worker.terminate(); } catch (_) {}
            }
            this._workerPool = null;
        }
        if (this._workerBlobUrl) {
            try { URL.revokeObjectURL(this._workerBlobUrl); } catch (_) {}
            this._workerBlobUrl = null;
        }
        this.tasks = [];
        this.activeDelays.clear();
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
    }

    // Execute one 60Hz cooperative coroutine scheduler step
    stepOnce(now) {
        // 1. Process delayed tasks whose times have elapsed
        for (const task of this.tasks) {
            if (task.state === 'delayed') {
                const delay = this.activeDelays.get(task.delayTaskId);
                if (!delay || delay.resolved || now >= delay.endTime) {
                    if (delay) delay.resolved = true;
                    task.state = 'active';
                    task.delayTaskId = null;
                }
            }
        }

        for (const task of this.tasks) {
            if (task.state === 'active') {
                const wasmFunc = this.instance.exports[task.funcName];
                if (wasmFunc) {
                    try {
                        this.currentDelayTaskId = null;

                        // Invoke behavioral step
                        const nextPc = wasmFunc(task.unitPtr, task.pc);
                        if (nextPc === -1) {
                            task.state = 'done'; // finished
                        } else {
                            task.pc = nextPc; // update state pc
                            if (this.currentDelayTaskId !== null) {
                                task.state = 'delayed';
                                task.delayTaskId = this.currentDelayTaskId;
                            }
                        }
                    } catch (err) {
                        this.playground.log(`[runtime] Crash in ${task.funcName}: ${err.message}`, 'error');
                        task.state = 'crashed';
                    }
                }
            }
        }

        // Clean finished behaviors
        this.tasks = this.tasks.filter(t => t.state === 'active' || t.state === 'delayed');
    }

    // Fixed-timestep 60.000 Hz accumulator driven by rAF (immune to Safari setTimeout throttling & 120Hz ProMotion!)
    tick() {
        if (!this.active) return;

        const now = performance.now();
        if (this._lastTickWall === undefined) {
            this._lastTickWall = now;
            this._tickAccum = 16.6667; // run first step immediately
        } else {
            const elapsed = Math.min(100, Math.max(0, now - this._lastTickWall));
            this._lastTickWall = now;
            this._tickAccum += elapsed;
        }

        let steps = 0;
        while (this._tickAccum >= 16.6667 && steps < 4) {
            this._tickAccum -= 16.6667;
            // Advance virtual wake clock on catch-up steps so single-frame Async.delay tasks keep exact 60Hz audio pace
            this.stepOnce(now + steps * 16.6667);
            steps++;
            if (this.tasks.length === 0) break;
        }

        // Auto-stop when execution completes and no behaviors remain
        if (this.tasks.length === 0) {
            this.playground.stopCode(true);
            return;
        }

        requestAnimationFrame(() => this.tick());
    }

    // High fidelity HTML5 canvas graphics drawing engine
    drawLoop() {
        if (!this.active) return;

        const ctx = this.playground.ctx;
        const width = this.playground.canvas.width;
        const height = this.playground.canvas.height;

        // Clear with background color
        ctx.fillStyle = '#0f141c';
        ctx.fillRect(0, 0, width, height);

        // Grid scan lines for cyber-sunset aesthetic
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.04)';
        ctx.lineWidth = 1;
        for (let i = 0; i < width; i += 40) {
            ctx.beginPath();
            ctx.moveTo(i, 0);
            ctx.lineTo(i, height);
            ctx.stroke();
        }
        for (let i = 0; i < height; i += 40) {
            ctx.beginPath();
            ctx.moveTo(0, i);
            ctx.lineTo(width, i);
            ctx.stroke();
        }

        // Render from window root if set, otherwise fallback to all sprites
        if (this.activeWindow && this.activeWindow.root) {
            this.renderComponent(ctx, this.activeWindow.root, 0, 0, width, height);
        } else {
            // Fallback legacy mode
            for (const sprite of this.sprites.values()) {
                this.drawSprite(ctx, sprite);
            }
        }

        requestAnimationFrame(() => this.drawLoop());
    }

    renderComponent(ctx, componentId, x, y, width, height) {
        if (!componentId) return;

        // 1. Is it a Layout?
        if (this.layouts.has(componentId)) {
            const layout = this.layouts.get(componentId);
            const children = layout.children || [];
            if (children.length === 0) return;

            if (layout.type === 0 || layout.type === 3) { // FillLayout or StackLayout
                for (const childId of children) {
                    this.renderComponent(ctx, childId, x, y, width, height);
                }
            } else if (layout.type === 1) { // HorizontalLayout
                const childWidth = width / children.length;
                for (let i = 0; i < children.length; i++) {
                    const cx = x + i * childWidth;
                    this.renderComponent(ctx, children[i], cx, y, childWidth, height);
                }
            } else if (layout.type === 2) { // VerticalLayout
                const childHeight = height / children.length;
                for (let i = 0; i < children.length; i++) {
                    const cy = y + i * childHeight;
                    this.renderComponent(ctx, children[i], x, cy, width, childHeight);
                }
            }
            return;
        }

        // 2. Is it a FrameBufferCanvas?
        if (this.fbcs.has(componentId)) {
            const fbc = this.fbcs.get(componentId);
            if (fbc.dirty && fbc.imgData) {
                fbc.ctx.putImageData(fbc.imgData, 0, 0);
                fbc.dirty = false;
            }
            // Stretched/fit offscreen canvas into layout slot
            ctx.drawImage(fbc.canvas, x, y, width, height);

            // Draw floating sprites relative to FBC's top-left solved corner
            for (const spriteId of fbc.sprites) {
                const sprite = this.sprites.get(spriteId);
                if (sprite) {
                    ctx.save();
                    ctx.translate(x + sprite.x, y + sprite.y);
                    ctx.rotate(sprite.r);
                    ctx.scale(sprite.sx, sprite.sy);
                    this.drawSpriteAtOrigin(ctx, sprite);
                    ctx.restore();
                }
            }
            return;
        }

        // 3. Is it a direct Sprite?
        if (this.sprites.has(componentId)) {
            const sprite = this.sprites.get(componentId);
            ctx.save();
            ctx.translate(x + sprite.x, y + sprite.y);
            ctx.rotate(sprite.r);
            ctx.scale(sprite.sx, sprite.sy);
            this.drawSpriteAtOrigin(ctx, sprite);
            ctx.restore();
            return;
        }

        // 4. Is it a Slider?
        if (this.sliders.has(componentId)) {
            const slider = this.sliders.get(componentId);
            slider.x = x; slider.y = y; slider.w = width; slider.h = height;

            // Draw background track with rounded corners
            ctx.fillStyle = '#2d3748';
            const trackH = 10;
            const trackY = y + height / 2 - trackH / 2;
            
            ctx.beginPath();
            ctx.roundRect(x, trackY, width, trackH, 5);
            ctx.fill();

            // Draw active track
            let pct = (slider.max > slider.min) ? (slider.value - slider.min) / (slider.max - slider.min) : 0;
            if (pct < 0) pct = 0;
            if (pct > 1) pct = 1;
            const fillW = pct * width;
            ctx.fillStyle = '#f97316'; // Cyber-sunset orange
            
            ctx.beginPath();
            ctx.roundRect(x, trackY, fillW, trackH, 5);
            ctx.fill();

            // Draw thumb handle with modern styling and glow
            const thumbR = 14;
            const thumbX = x + fillW;
            const thumbY = y + height / 2;

            ctx.shadowColor = 'rgba(249, 115, 22, 0.4)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(thumbX, thumbY, thumbR, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0; // Reset shadow

            ctx.strokeStyle = '#f97316';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(thumbX, thumbY, thumbR, 0, Math.PI * 2);
            ctx.stroke();
            return;
        }

        // 5. Is it a Text?
        if (this.texts.has(componentId)) {
            const txt = this.texts.get(componentId);
            ctx.fillStyle = '#e2e8f0';
            ctx.font = 'bold 24px Inter, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            // Solve layout coordinates
            const tx = x + txt.x * width;
            const ty = y + txt.y * height;
            ctx.fillText(txt.content, tx, ty);
            return;
        }

        // 6. Is it a Label (pixel-positioned HUD label)?
        if (this.labels.has(componentId)) {
            const lbl = this.labels.get(componentId);
            ctx.fillStyle = lbl.color || '#e2e8f0';
            ctx.font = '600 14px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(lbl.text, x + lbl.x, y + lbl.y);
            return;
        }
    }

    drawSprite(ctx, sprite) {
        ctx.save();
        ctx.translate(sprite.x, sprite.y);
        ctx.rotate(sprite.r);
        ctx.scale(sprite.sx, sprite.sy);
        this.drawSpriteAtOrigin(ctx, sprite);
        ctx.restore();
    }

    drawSpriteAtOrigin(ctx, sprite) {
        if (sprite.visible === false) return;
        if (sprite.x < -120 || sprite.y < -120 || sprite.x > 1000 || sprite.y > 800) return;

        let imgElement = null;
        if (sprite.image) {
            const name = this.playground.imageHandles.get(sprite.image);
            if (name) {
                imgElement = this.playground.uploadedImages.get(name);
            }
        }

        if (imgElement) {
            if (imgElement.complete && imgElement.naturalWidth > 0) {
                ctx.drawImage(imgElement, -imgElement.naturalWidth / 2, -imgElement.naturalHeight / 2);
            }
        } else if (sprite.image === 1) {
            // Draw a gorgeous tennis ball or fallback
            ctx.shadowBlur = 10;
            ctx.shadowColor = '#ccff00';
            ctx.fillStyle = '#ccff00';
            ctx.beginPath();
            ctx.arc(0, 0, 20, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(-13, 0, 15, -Math.PI / 3, Math.PI / 3);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(13, 0, 15, Math.PI - Math.PI / 3, Math.PI + Math.PI / 3);
            ctx.stroke();
        }
    }
}

// ─── Launch ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('code-editor')) {
        window.playground = new Playground();
    }
});
