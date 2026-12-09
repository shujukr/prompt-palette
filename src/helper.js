const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

/**
 * 常驻 helper 子进程：避免每次操作都付一次 .NET 启动开销。
 * 协议是一行一个 JSON 响应，命令与文本文件通过命令行参数传递。
 */
class Helper {
  constructor(exePath) {
    this.exePath = exePath;
    this.child = null;
    this.queue = [];
    this.pending = null;
    this.tempSeq = 0;
  }

  available() {
    return fs.existsSync(this.exePath);
  }

  ensure() {
    if (this.child && !this.child.killed) return this.child;
    if (!this.available()) return null;

    const child = spawn(this.exePath, ['serve'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout.setEncoding('utf8');

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const text = line.trim();
      if (!text) return;
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        return;
      }
      const resolve = this.pending;
      this.pending = null;
      if (resolve) resolve(payload);
      this.drain();
    });

    child.stderr.on('data', () => {});
    child.on('exit', () => {
      if (this.child === child) {
        this.child = null;
        const resolve = this.pending;
        this.pending = null;
        if (resolve) resolve({ ok: false, error: 'helper-exited' });
      }
    });

    this.child = child;
    return child;
  }

  drain() {
    if (this.pending) return;
    const next = this.queue.shift();
    if (!next) return;
    this.pending = next.resolve;
    try {
      this.child.stdin.write(`${next.command}\n`);
    } catch {
      this.pending = null;
      next.resolve({ ok: false, error: 'helper-write-failed' });
      this.drain();
    }
  }

  send(command, timeoutMs = 8000) {
    return new Promise((resolve) => {
      if (!this.ensure()) {
        resolve({ ok: false, error: 'helper-missing' });
        return;
      }
      const timer = setTimeout(() => {
        if (this.pending === wrapped) {
          this.pending = null;
          resolve({ ok: false, error: 'helper-timeout' });
          this.drain();
        }
      }, timeoutMs);
      const wrapped = (payload) => {
        clearTimeout(timer);
        resolve(payload);
      };
      this.queue.push({ command, resolve: wrapped });
      this.drain();
    });
  }

  writeTemp(text) {
    const file = path.join(os.tmpdir(), `prompt-palette-${process.pid}-${++this.tempSeq}.txt`);
    fs.writeFileSync(file, text, 'utf8');
    return file;
  }

  async capture() {
    const res = await this.send('capture', 3000);
    return res && res.ok ? res.target : null;
  }

  async paste(target, text, restoreDelayMs = 400, keepClipboard = false) {
    if (!target || !target.hwnd) return { ok: false, error: 'no-target' };
    const file = this.writeTemp(text);
    try {
      const options = keepClipboard ? `${restoreDelayMs} keep` : String(restoreDelayMs);
      return await this.send(['paste', target.hwnd, file, options].join('\t'), 12000);
    } finally {
      fs.promises.unlink(file).catch(() => {});
    }
  }

  async type(target, text) {
    if (!target || !target.hwnd) return { ok: false, error: 'no-target' };
    const file = this.writeTemp(text);
    try {
      return await this.send(['type', target.hwnd, file].join('\t'), 60000);
    } finally {
      fs.promises.unlink(file).catch(() => {});
    }
  }

  async selection(target) {
    if (!target || !target.hwnd) return { ok: false, error: 'no-target' };
    return this.send(['selection', target.hwnd].join('\t'), 6000);
  }

  async activate(hwnd) {
    if (!hwnd) return { ok: false, error: 'no-target' };
    return this.send(['activate', hwnd].join('\t'), 4000);
  }

  dispose() {
    if (this.child) {
      try {
        this.child.stdin.end();
      } catch {}
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }
  }
}

module.exports = { Helper };
