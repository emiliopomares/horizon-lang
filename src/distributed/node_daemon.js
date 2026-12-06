import dgram from 'dgram';
import net from 'net';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { spawn, execSync } from 'child_process';
import { fileURLToPath } from 'url';

const runtimeCppDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../runtime/cpp');

const MULTICAST_ADDR = '239.255.42.99';
const MULTICAST_PORT = 42990;

const CMD_PING       = 0x01;
const CMD_HAS_BIN    = 0x02;
const CMD_PUT_BIN    = 0x03;
const CMD_EXEC_CHUNK = 0x04;
const CMD_PUT_SRC    = 0x05;

function isValidHash(hash) {
    return typeof hash === 'string' && /^[0-9a-fA-F]{16,128}$/.test(hash);
}

function encodeFrame(body) {
    const hdr = Buffer.allocUnsafe(4);
    hdr.writeUInt32LE(body.length, 0);
    return Buffer.concat([hdr, body]);
}

class WorkerHandle {
    constructor(binPath, onDead) {
        this.binPath = binPath;
        this.onDead = onDead;
        this.dead = false;
        this.queue = [];
        this.inFlight = null;
        this.stdoutBuf = Buffer.alloc(0);

        this.proc = spawn(binPath, ['--hz-dfor-worker', '--stdio'], {
            stdio: ['pipe', 'pipe', 'inherit'],
        });

        this.proc.stdout.on('data', (chunk) => this._onStdout(chunk));
        this.proc.on('error', (err) => this._failAll(err));
        this.proc.on('exit', (code, signal) => {
            this._failAll(new Error(`Worker exited (code=${code}, signal=${signal})`));
        });
    }

    exec(payloadBuf) {
        if (this.dead) {
            return Promise.reject(new Error('Worker is dead'));
        }
        return new Promise((resolve, reject) => {
            this.queue.push({ payloadBuf, resolve, reject });
            this._pump();
        });
    }

    _pump() {
        if (this.dead || this.inFlight || this.queue.length === 0) return;
        this.inFlight = this.queue.shift();
        const frame = encodeFrame(this.inFlight.payloadBuf);
        try {
            this.proc.stdin.write(frame);
        } catch (err) {
            this._failAll(err);
        }
    }

    _onStdout(chunk) {
        this.stdoutBuf = this.stdoutBuf.length === 0 ? chunk : Buffer.concat([this.stdoutBuf, chunk]);

        while (this.stdoutBuf.length >= 4) {
            const len = this.stdoutBuf.readUInt32LE(0);
            if (this.stdoutBuf.length < 4 + len) break;
            const body = Buffer.from(this.stdoutBuf.subarray(4, 4 + len));
            this.stdoutBuf = this.stdoutBuf.subarray(4 + len);

            if (this.inFlight) {
                const cur = this.inFlight;
                this.inFlight = null;
                cur.resolve(body);
                this._pump();
            }
        }
    }

    _failAll(err) {
        if (this.dead) return;
        this.dead = true;
        if (this.inFlight) {
            const cur = this.inFlight;
            this.inFlight = null;
            cur.reject(err);
        }
        while (this.queue.length > 0) {
            const item = this.queue.shift();
            item.reject(err);
        }
        if (this.onDead) this.onDead();
    }

    kill() {
        this.dead = true;
        try {
            this.proc.stdin.end();
        } catch (_) {}
        try {
            this.proc.kill('SIGTERM');
        } catch (_) {}
    }
}

function detectGpuInfo() {
    let gpuName = '';
    let hasGpu = false;
    try {
        if (process.platform === 'linux') {
            const out = execSync("lspci 2>/dev/null | grep -iE 'vga|3d|display' | head -n 1", { encoding: 'utf8', timeout: 1500 }).trim();
            if (out) {
                const colonIdx = out.indexOf(': ');
                let desc = colonIdx >= 0 ? out.slice(colonIdx + 2) : out;
                // Extract concise bracketed model name if present, e.g. [GeForce GTX 960]
                const m = desc.match(/\[([^\]]+)\]/);
                gpuName = m ? m[1] : desc.replace(/\s*\(rev [^)]+\)\s*$/, '').trim();
            }
            let hasOpenClIcd = false;
            try {
                if (fs.existsSync('/etc/OpenCL/vendors')) {
                    hasOpenClIcd = fs.readdirSync('/etc/OpenCL/vendors').some(f => f.endsWith('.icd'));
                }
            } catch (_) {}
            hasGpu = fs.existsSync('/dev/dri/renderD128') && hasOpenClIcd;
            if (gpuName && !hasOpenClIcd) {
                gpuName = `${gpuName} (no OpenCL)`;
            }
        } else if (process.platform === 'darwin') {
            hasGpu = true;
            const out = execSync("system_profiler SPDisplaysDataType 2>/dev/null | grep -i 'Chipset Model' | head -n 1", { encoding: 'utf8', timeout: 2000 }).trim();
            const colonIdx = out.indexOf(':');
            gpuName = colonIdx >= 0 ? out.slice(colonIdx + 1).trim() : 'Apple Metal';
        } else if (process.platform === 'win32') {
            const out = execSync('wmic path win32_VideoController get name', { encoding: 'utf8', timeout: 2000 });
            const lines = out.split(/\r?\n/).map(s => s.trim()).filter(s => s && s.toLowerCase() !== 'name');
            if (lines.length > 0) {
                gpuName = lines[0];
                hasGpu = true;
            }
        }
    } catch (_) {
        hasGpu = (process.platform === 'linux' && fs.existsSync('/dev/dri/renderD128')) || process.platform === 'darwin';
    }
    return { hasGpu, gpuName: gpuName || (hasGpu ? 'GPU' : 'CPU only') };
}

export function startNodeDaemon({ port = 43001, name = os.hostname() } = {}) {
    const normArch = process.arch === 'x64'
        ? 'x86_64'
        : (process.arch === 'arm64' && process.platform === 'linux' ? 'aarch64' : process.arch);
    const arch = `${process.platform}-${normArch}`;
    const cores = Math.max(1, os.cpus().length || 1);
    const { hasGpu, gpuName } = detectGpuInfo();

    const cacheDir = path.join(os.homedir(), '.cache', 'hzd');
    fs.mkdirSync(cacheDir, { recursive: true });

    const workers = new Map(); // sha256 -> WorkerHandle

    function getBinPath(hash) {
        const ext = process.platform === 'win32' ? '.exe' : '.bin';
        return path.join(cacheDir, `${hash}${ext}`);
    }

    function getOrSpawnWorker(hash) {
        const binPath = getBinPath(hash);
        if (!fs.existsSync(binPath)) return null;
        let handle = workers.get(hash);
        if (handle && !handle.dead) return handle;
        handle = new WorkerHandle(binPath, () => {
            if (workers.get(hash) === handle) {
                workers.delete(hash);
            }
        });
        workers.set(hash, handle);
        return handle;
    }

    async function handleCommand(body) {
        if (body.length < 1) return Buffer.from([0]);
        const cmd = body[0];

        if (cmd === CMD_PING) {
            const nameBuf = Buffer.from(name, 'utf8');
            const archBuf = Buffer.from(arch, 'utf8');
            const gpuBuf = Buffer.from(gpuName, 'utf8');
            const rep = Buffer.allocUnsafe(1 + 2 + nameBuf.length + 2 + archBuf.length + 4 + 1 + 2 + gpuBuf.length);
            let off = 0;
            rep.writeUInt8(1, off); off += 1;
            rep.writeUInt16LE(nameBuf.length, off); off += 2;
            nameBuf.copy(rep, off); off += nameBuf.length;
            rep.writeUInt16LE(archBuf.length, off); off += 2;
            archBuf.copy(rep, off); off += archBuf.length;
            rep.writeUInt32LE(cores, off); off += 4;
            rep.writeUInt8(hasGpu ? 1 : 0, off); off += 1;
            rep.writeUInt16LE(gpuBuf.length, off); off += 2;
            gpuBuf.copy(rep, off);
            return rep;
        }

        if (cmd === CMD_HAS_BIN) {
            if (body.length < 3) return Buffer.from([0]);
            const hashLen = body.readUInt16LE(1);
            if (body.length < 3 + hashLen) return Buffer.from([0]);
            const hash = body.subarray(3, 3 + hashLen).toString('utf8');
            if (!isValidHash(hash)) return Buffer.from([0]);
            const exists = fs.existsSync(getBinPath(hash));
            return Buffer.from([exists ? 1 : 0]);
        }

        if (cmd === CMD_PUT_BIN) {
            if (body.length < 3) return Buffer.from([0]);
            const hashLen = body.readUInt16LE(1);
            if (body.length < 3 + hashLen + 8) return Buffer.from([0]);
            const hash = body.subarray(3, 3 + hashLen).toString('utf8');
            if (!isValidHash(hash)) return Buffer.from([0]);
            const binLen = Number(body.readBigUInt64LE(3 + hashLen));
            const dataStart = 3 + hashLen + 8;
            if (body.length < dataStart + binLen) return Buffer.from([0]);
            const binBytes = body.subarray(dataStart, dataStart + binLen);

            const binPath = getBinPath(hash);
            const tmpPath = `${binPath}.tmp.${process.pid}.${Date.now()}`;
            try {
                fs.writeFileSync(tmpPath, binBytes);
                fs.chmodSync(tmpPath, 0o755);
                fs.renameSync(tmpPath, binPath);
                const old = workers.get(hash);
                if (old) {
                    old.kill();
                    workers.delete(hash);
                }
                return Buffer.from([1]);
            } catch (err) {
                try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
                console.error(`[hzd] Failed to store binary ${hash}:`, err.message);
                return Buffer.from([0]);
            }
        }

        if (cmd === CMD_PUT_SRC) {
            if (body.length < 3) return Buffer.from([0]);
            const hashLen = body.readUInt16LE(1);
            if (body.length < 3 + hashLen + 8) return Buffer.from([0]);
            const hash = body.subarray(3, 3 + hashLen).toString('utf8');
            if (!isValidHash(hash)) return Buffer.from([0]);
            const srcLen = Number(body.readBigUInt64LE(3 + hashLen));
            const dataStart = 3 + hashLen + 8;
            if (body.length < dataStart + srcLen) return Buffer.from([0]);
            const srcBytes = body.subarray(dataStart, dataStart + srcLen);

            const binPath = getBinPath(hash);
            const tmpCpp = path.join(cacheDir, `${hash}.cpp`);
            const tmpBin = `${binPath}.tmp.${process.pid}.${Date.now()}`;
            const compiler = process.platform === 'darwin' ? 'clang++' : 'g++';
            const startMs = Date.now();

            try {
                fs.writeFileSync(tmpCpp, srcBytes);
            } catch (err) {
                console.error(`[hzd] Failed to write source ${hash.slice(0, 12)}:`, err.message);
                return Buffer.from([0]);
            }

            console.log(`[hzd] Compiling remote worker ${hash.slice(0, 12)} for ${arch}...`);

            const compilerArgs = [
                '-std=c++20', '-O3', '-DHORIZON_NO_X11',
                `-I${runtimeCppDir}`, tmpCpp, '-o', tmpBin, '-lpthread',
            ];
            if (process.platform === 'win32') {
                compilerArgs.push('-lws2_32');
            } else if (process.platform === 'darwin') {
                compilerArgs.push('-lobjc');
            }

            const ok = await new Promise((resolve) => {
                let stderr = '';
                const proc = spawn(
                    compiler,
                    compilerArgs,
                    { stdio: ['ignore', 'pipe', 'pipe'] }
                );
                proc.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
                proc.on('error', (err) => {
                    console.error(`[hzd] Compiler spawn error for ${hash.slice(0, 12)}:`, err.message);
                    resolve(false);
                });
                proc.on('close', (code) => {
                    if (code === 0) {
                        resolve(true);
                    } else {
                        console.error(`[hzd] Compilation failed for ${hash.slice(0, 12)} (exit ${code}):\n${stderr}`);
                        resolve(false);
                    }
                });
            });

            try { if (fs.existsSync(tmpCpp)) fs.unlinkSync(tmpCpp); } catch (_) {}

            if (!ok) {
                try { if (fs.existsSync(tmpBin)) fs.unlinkSync(tmpBin); } catch (_) {}
                return Buffer.from([0]);
            }

            try {
                fs.chmodSync(tmpBin, 0o755);
                fs.renameSync(tmpBin, binPath);
                const old = workers.get(hash);
                if (old) {
                    old.kill();
                    workers.delete(hash);
                }
                const elapsedMs = Date.now() - startMs;
                console.log(`[hzd] Compiled & cached ${hash.slice(0, 12)} (${elapsedMs} ms)`);
                return Buffer.from([1]);
            } catch (err) {
                try { if (fs.existsSync(tmpBin)) fs.unlinkSync(tmpBin); } catch (_) {}
                console.error(`[hzd] Failed to finalize compiled binary ${hash.slice(0, 12)}:`, err.message);
                return Buffer.from([0]);
            }
        }

        if (cmd === CMD_EXEC_CHUNK) {
            if (body.length < 3) return Buffer.from([0]);
            const hashLen = body.readUInt16LE(1);
            if (body.length < 3 + hashLen) return Buffer.from([0]);
            const hash = body.subarray(3, 3 + hashLen).toString('utf8');
            if (!isValidHash(hash)) return Buffer.from([0]);
            const workerPayload = body.subarray(3 + hashLen);

            try {
                let worker = getOrSpawnWorker(hash);
                if (!worker) return Buffer.from([0]);
                try {
                    return await worker.exec(workerPayload);
                } catch (_) {
                    // Retry once with a fresh worker respawn
                    worker = getOrSpawnWorker(hash);
                    if (!worker) return Buffer.from([0]);
                    return await worker.exec(workerPayload);
                }
            } catch (err) {
                console.error(`[hzd] Worker exec error (${hash.slice(0, 8)}):`, err.message);
                return Buffer.from([0]);
            }
        }

        return Buffer.from([0]);
    }

    // ─── TCP Server ──────────────────────────────────────────────────────────
    const tcpServer = net.createServer((socket) => {
        socket.setNoDelay(true);
        let recvBuf = Buffer.alloc(0);
        let chain = Promise.resolve();

        socket.on('data', (chunk) => {
            recvBuf = recvBuf.length === 0 ? chunk : Buffer.concat([recvBuf, chunk]);

            while (recvBuf.length >= 4) {
                const frameLen = recvBuf.readUInt32LE(0);
                if (recvBuf.length < 4 + frameLen) break;
                const body = Buffer.from(recvBuf.subarray(4, 4 + frameLen));
                recvBuf = recvBuf.subarray(4 + frameLen);

                chain = chain.then(async () => {
                    const reply = await handleCommand(body);
                    if (!socket.destroyed) {
                        socket.write(encodeFrame(reply));
                    }
                }).catch(() => {
                    if (!socket.destroyed) socket.destroy();
                });
            }
        });

        socket.on('error', () => {
            // Client disconnected cleanly or reset
        });
    });

    // ─── UDP Multicast + Broadcast Announcer (macOS / Linux / WiFi friendly) ─
    function getLanTargets() {
        const ifaces = os.networkInterfaces();
        const ips = [];
        const broadcasts = new Set(['255.255.255.255']);
        for (const entries of Object.values(ifaces)) {
            if (!entries) continue;
            for (const info of entries) {
                if (info.family !== 'IPv4' || info.internal) continue;
                ips.push(info.address);
                if (info.netmask) {
                    const ipParts = info.address.split('.').map(Number);
                    const maskParts = info.netmask.split('.').map(Number);
                    if (ipParts.length === 4 && maskParts.length === 4) {
                        const bcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255))).join('.');
                        broadcasts.add(bcast);
                    }
                }
            }
        }
        return { ips, broadcasts: Array.from(broadcasts) };
    }

    const udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const announcement = Buffer.from(JSON.stringify({
        magic: 'HZN1',
        name,
        port,
        arch,
        cores,
        gpu: hasGpu,
    }));

    let announceTimer = null;
    udpSocket.on('error', (err) => {
        console.error('[hzd] UDP announcer warning:', err.message);
    });

    udpSocket.bind(0, () => {
        try {
            udpSocket.setBroadcast(true);
            udpSocket.setMulticastTTL(1);
            udpSocket.setMulticastLoopback(true);
        } catch (_) {}

        const sendBeacon = () => {
            const { ips, broadcasts } = getLanTargets();
            // 1) Multicast on default interface (works for localhost + default LAN)
            udpSocket.send(announcement, 0, announcement.length, MULTICAST_PORT, MULTICAST_ADDR, () => {});
            // 2) Multicast explicitly on each LAN IPv4 interface (fixes macOS utun/lo0 default)
            for (const ip of ips) {
                try {
                    udpSocket.setMulticastInterface(ip);
                    udpSocket.send(announcement, 0, announcement.length, MULTICAST_PORT, MULTICAST_ADDR, () => {});
                } catch (_) {}
            }
            // 3) Subnet + global UDP broadcast (traverses WiFi routers that drop multicast)
            for (const bcast of broadcasts) {
                udpSocket.send(announcement, 0, announcement.length, MULTICAST_PORT, bcast, () => {});
            }
        };
        sendBeacon();
        announceTimer = setInterval(sendBeacon, 400);
    });

    tcpServer.listen(port, '0.0.0.0', () => {
        const { ips } = getLanTargets();
        const ipHint = ips.length > 0 ? ips.join(', ') : '0.0.0.0';
        console.log(`[hzd] Node "${name}" listening on tcp://${ipHint}:${port} (${arch}, ${cores} cores, GPU: ${gpuName}, discovery udp:${MULTICAST_PORT})`);
    });

    const shutdown = () => {
        if (announceTimer) clearInterval(announceTimer);
        try { udpSocket.close(); } catch (_) {}
        try { tcpServer.close(); } catch (_) {}
        for (const w of workers.values()) w.kill();
        workers.clear();
        process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    return { tcpServer, udpSocket, shutdown };
}
