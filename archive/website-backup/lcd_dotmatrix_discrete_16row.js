// Archived 16-row discrete Game Boy DMG-01 LCD dot-matrix marquee canvas renderer.
// Kept for future reuse if a discrete pixel-grid hardware display is desired.
(function initLcdMarquee() {
    const canvas = document.getElementById('lcd-marquee');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const MSG = 'unit · behavior · goto   ■   inlet / outlet ->   ■   + RPC · .= await   ■   @parallel · @gpu · @distributed   ■   inherit · kill()   ■   .{ task.cancel() }   ■   obj^event() · Unit.*^broadcast()   ■   ';

    const ROWS = 16;  // 16 discrete vertical LCD pixels (supports crisp lowercase + descenders)
    const PITCH = 3;  // 2px LCD crystal + 1px inter-pixel gap
    const DOT = 2;
    let msgCols = new Uint16Array(1);
    let COLS = 176;
    let prevGrid = new Float32Array(COLS * ROWS);
    let scrollCol = 0;

    function bakeMessageBitmap() {
        const off = document.createElement('canvas');
        const octx = off.getContext('2d', { willReadFrequently: true });
        const fontSpec = '600 12px "JetBrains Mono", ui-monospace, monospace';
        octx.font = fontSpec;
        const tw = Math.ceil(octx.measureText(MSG).width) + 6;
        off.width = tw;
        off.height = ROWS;

        octx.clearRect(0, 0, tw, ROWS);
        octx.font = fontSpec;
        octx.fillStyle = '#000000';
        octx.textBaseline = 'alphabetic';
        octx.fillText(MSG, 2, 12);

        const img = octx.getImageData(0, 0, tw, ROWS).data;
        const cols = new Uint16Array(tw);
        for (let x = 0; x < tw; x++) {
            let mask = 0;
            for (let y = 0; y < ROWS; y++) {
                const alpha = img[(y * tw + x) * 4 + 3];
                if (alpha >= 115) mask |= (1 << y);
            }
            cols[x] = mask;
        }
        msgCols = cols;
    }

    function resize() {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(200, Math.floor(rect.width || 528));
        const h = ROWS * PITCH;
        COLS = Math.floor(w / PITCH);
        canvas.width = COLS * PITCH * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        prevGrid = new Float32Array(COLS * ROWS);
    }

    function renderFrame(step) {
        const W = COLS * PITCH;
        const H = ROWS * PITCH;
        ctx.clearRect(0, 0, W, H);

        const totalCols = msgCols.length;
        for (let gx = 0; gx < COLS; gx++) {
            const srcCol = msgCols[(gx + scrollCol) % totalCols];
            for (let gy = 0; gy < ROWS; gy++) {
                const on = (srcCol & (1 << gy)) !== 0;
                const idx = gy * COLS + gx;
                const val = on ? 1.0 : (step ? prevGrid[idx] * 0.25 : 0.0);
                prevGrid[idx] = val;

                const px = gx * PITCH;
                const py = gy * PITCH;

                if (val > 0.08) {
                    ctx.fillStyle = `rgba(15, 56, 15, ${(val * 0.16).toFixed(2)})`;
                    ctx.fillRect(px + 1, py + 1, DOT, DOT);
                    ctx.fillStyle = `rgba(18, 44, 14, ${(0.10 + val * 0.88).toFixed(2)})`;
                    ctx.fillRect(px, py, DOT, DOT);
                } else {
                    ctx.fillStyle = 'rgba(20, 48, 16, 0.085)';
                    ctx.fillRect(px, py, DOT, DOT);
                }
            }
        }
    }

    bakeMessageBitmap();
    resize();
    window.addEventListener('resize', () => { resize(); renderFrame(false); });
    renderFrame(false);

    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => { bakeMessageBitmap(); renderFrame(false); });
    }

    if (!reduced) {
        setInterval(() => {
            scrollCol = (scrollCol + 1) % msgCols.length;
            renderFrame(true);
        }, 58);
    }
})();
