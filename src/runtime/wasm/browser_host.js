/**
 * Portable Browser GUI Host for Horizon WASM (.hzc) binaries.
 *
 * When `hzc run <file.hzc>` detects that a WASM module imports `horizon_ui` or
 * `horizon_ui2d` (via WebAssembly.Module.imports), it launches this lightweight
 * local HTTP host and opens the OS browser so the .hzc renders identically on
 * Linux, macOS, and Windows with zero native GUI dependencies.
 */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..', '..', '..');
const playgroundJsPath = path.join(projectRoot, 'website', 'playground.js');

function openBrowser(url) {
    if (process.env.HORIZON_NO_OPEN === '1') return;
    let cmd, args;
    if (process.platform === 'darwin') {
        cmd = 'open';
        args = [url];
    } else if (process.platform === 'win32') {
        cmd = 'cmd';
        args = ['/c', 'start', '', url];
    } else {
        cmd = 'xdg-open';
        args = [url];
    }
    try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        child.unref();
    } catch (_) {
        // Fallback: user can open the printed URL manually
    }
}

function buildRunnerHtml(title, sizeBytes, importsList) {
    const kb = (sizeBytes / 1024).toFixed(1);
    const impsText = importsList.join(', ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title} — Horizon WASM</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #090d14;
    color: #e2e8f0;
    font-family: system-ui, -apple-system, sans-serif;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    gap: 10px;
    padding: 12px;
  }
  .bar {
    width: 800px;
    max-width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13px;
    color: #94a3b8;
  }
  .bar strong { color: #f8fafc; font-weight: 600; }
  .pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.12);
    color: #38bdf8;
    border: 1px solid rgba(56, 189, 248, 0.25);
  }
  canvas {
    width: 800px;
    height: 600px;
    max-width: 100%;
    background: #0f141c;
    border: 1px solid #1e293b;
    border-radius: 10px;
    box-shadow: 0 20px 50px rgba(0,0,0,0.55);
    outline: none;
  }
  #console {
    width: 800px;
    max-width: 100%;
    max-height: 120px;
    overflow-y: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    background: #0c111b;
    border: 1px solid #1e293b;
    border-radius: 8px;
    padding: 8px 10px;
    color: #cbd5e1;
  }
  .err { color: #f87171; }
</style>
</head>
<body>
  <div class="bar">
    <div>🌅 <strong>${title}</strong> <span id="status">· Running</span></div>
    <div class="pill" title="Lazily loaded WASM imports: ${impsText}">${kb} KB · ${importsList.length} host ns</div>
  </div>
  <canvas id="canvas" width="800" height="600" tabindex="0"></canvas>
  <div id="console"></div>

  <script type="module">
    import { WasmRunner } from '/playground.js';

    const canvas = document.getElementById('canvas');
    const ctx = canvas.getContext('2d');
    const consoleEl = document.getElementById('console');
    const statusEl = document.getElementById('status');

    const host = {
      canvas,
      ctx,
      uploadedImages: new Map(),
      imageHandles: new Map(),
      keysDown: new Set(),
      mouseX: 0,
      mouseY: 0,
      mouseDown: false,
      wheelDelta: 0,
      log(text, type = 'info') {
        const div = document.createElement('div');
        div.textContent = text;
        if (type === 'error') div.className = 'err';
        consoleEl.appendChild(div);
        consoleEl.scrollTop = consoleEl.scrollHeight;
        fetch('/api/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, type })
        }).catch(() => {});
      },
      stopCode(natural) {
        statusEl.textContent = natural ? '· Completed' : '· Stopped';
      }
    };

    // Keyboard, mouse & wheel bindings
    window.addEventListener('keydown', (e) => {
      host.keysDown.add(e.key);
      host.keysDown.add(e.code);
      if (e.key === ' ') host.keysDown.add('Space');
      if (e.key === 'ArrowUp') host.keysDown.add('Up');
      if (e.key === 'ArrowDown') host.keysDown.add('Down');
      if (e.key === 'ArrowLeft') host.keysDown.add('Left');
      if (e.key === 'ArrowRight') host.keysDown.add('Right');
    });
    window.addEventListener('keyup', (e) => {
      host.keysDown.delete(e.key);
      host.keysDown.delete(e.code);
      if (e.key === ' ') host.keysDown.delete('Space');
      if (e.key === 'ArrowUp') host.keysDown.delete('Up');
      if (e.key === 'ArrowDown') host.keysDown.delete('Down');
      if (e.key === 'ArrowLeft') host.keysDown.delete('Left');
      if (e.key === 'ArrowRight') host.keysDown.delete('Right');
    });
    canvas.addEventListener('mousedown', (e) => {
      host.mouseDown = true;
      canvas.focus();
      const r = canvas.getBoundingClientRect();
      host.mouseX = Math.round((e.clientX - r.left) * (canvas.width / r.width));
      host.mouseY = Math.round((e.clientY - r.top) * (canvas.height / r.height));
    });
    canvas.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      host.mouseX = Math.round((e.clientX - r.left) * (canvas.width / r.width));
      host.mouseY = Math.round((e.clientY - r.top) * (canvas.height / r.height));
    });
    canvas.addEventListener('mouseup', () => { host.mouseDown = false; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      host.wheelDelta += (e.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    try {
      const res = await fetch('/program.hzc');
      const bytes = new Uint8Array(await res.arrayBuffer());
      const runner = new WasmRunner(bytes, host);
      await runner.init();
      canvas.focus();
      runner.start();
    } catch (err) {
      host.log('[wasm-host] Error: ' + err.message, 'error');
      statusEl.textContent = '· Error';
    }
  </script>
</body>
</html>`;
}

export function launchBrowserWasmHost(wasmBytes, { title = 'Horizon WASM', imports = [] } = {}) {
    return new Promise((resolve) => {
        const html = buildRunnerHtml(title, wasmBytes.length, imports);
        const playgroundJs = fs.readFileSync(playgroundJsPath, 'utf8');

        const server = http.createServer((req, res) => {
            const url = (req.url || '/').split('?')[0];

            if (req.method === 'GET' && url === '/') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(html);
                return;
            }
            if (req.method === 'GET' && url === '/playground.js') {
                res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(playgroundJs);
                return;
            }
            if (req.method === 'GET' && url === '/program.hzc') {
                res.writeHead(200, { 'Content-Type': 'application/wasm', 'Cache-Control': 'no-store' });
                res.end(Buffer.from(wasmBytes));
                return;
            }
            if (req.method === 'GET' && url.startsWith('/assets/')) {
                const assetPath = path.join(projectRoot, 'website', url);
                const rel = path.relative(path.join(projectRoot, 'website', 'assets'), assetPath);
                if (!rel.startsWith('..') && fs.existsSync(assetPath)) {
                    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
                    res.end(fs.readFileSync(assetPath));
                    return;
                }
            }
            if (req.method === 'POST' && url === '/api/log') {
                let body = '';
                req.on('data', c => { body += c; });
                req.on('end', () => {
                    try {
                        const { text, type } = JSON.parse(body);
                        if (type === 'error') console.error(text);
                        else console.log(text);
                    } catch (_) {}
                    res.writeHead(204);
                    res.end();
                });
                return;
            }

            res.writeHead(404);
            res.end('Not found');
        });

        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            const url = `http://127.0.0.1:${port}/`;
            console.log(`🌅 [hzc] GUI WASM detected (${imports.join(', ')})`);
            console.log(`👉 Opening portable browser canvas at ${url} (Ctrl+C to exit)`);
            openBrowser(url);
        });

        const shutdown = () => {
            server.close(() => resolve());
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    });
}
