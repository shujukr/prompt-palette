const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const APP_NAME = 'PromptPalette';
const POINTER_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), APP_NAME);
const POINTER_FILE = path.join(POINTER_DIR, 'location.json');

function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function resolveDataDir(appRoot) {
  if (process.env.PROMPTPALETTE_DATA) return process.env.PROMPTPALETTE_DATA;

  const candidates = [];
  if (process.env.PROMPTPALETTE_ROOT) {
    candidates.push(path.join(process.env.PROMPTPALETTE_ROOT, 'data'));
  }
  candidates.push(path.join('D:\\', APP_NAME, 'data'));
  candidates.push(path.join(appRoot, 'data'));
  candidates.push(path.join(POINTER_DIR, 'data'));

  for (const dir of candidates) {
    if (isWritableDir(dir)) return dir;
  }
  return path.join(POINTER_DIR, 'data');
}

function now() {
  return new Date().toISOString();
}

function makeId() {
  return crypto.randomUUID();
}

function defaultSettings() {
  return {
    hotkey: 'Control+Alt+P',
    saveHotkey: 'Control+Alt+S',
    insertMode: 'paste',
    restoreClipboard: true,
    restoreDelayMs: 400,
    hideOnBlur: true,
    launchAtLogin: false,
    defaultGroupByApp: {},
  };
}

class Store {
  constructor(appRoot) {
    this.dataDir = resolveDataDir(appRoot);
    this.file = path.join(this.dataDir, 'prompts.json');
    this.data = this.load();
    this.writePointer();
  }

  writePointer() {
    try {
      fs.mkdirSync(POINTER_DIR, { recursive: true });
      fs.writeFileSync(
        POINTER_FILE,
        JSON.stringify({ dataDir: this.dataDir, file: this.file }, null, 2),
        'utf8'
      );
    } catch {
      // 指针文件只用于让其它客户端定位数据，失败不影响主程序
    }
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        prompts: Array.isArray(parsed.prompts) ? parsed.prompts.map(normalizePrompt) : [],
        settings: { ...defaultSettings(), ...(parsed.settings || {}) },
      };
    } catch {
      return { version: 1, prompts: [], settings: defaultSettings() };
    }
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  list() {
    return this.data.prompts;
  }

  get(id) {
    return this.data.prompts.find((p) => p.id === id) || null;
  }

  create({ title, body, group = '', tags = [] }) {
    const prompt = normalizePrompt({
      id: makeId(),
      title: (title || '').trim() || firstLine(body),
      body: body || '',
      group,
      tags,
      pinned: false,
      createdAt: now(),
      updatedAt: now(),
      useCount: 0,
      lastUsedAt: null,
    });
    this.data.prompts.unshift(prompt);
    this.save();
    return prompt;
  }

  update(id, patch) {
    const prompt = this.get(id);
    if (!prompt) return null;
    const allowed = ['title', 'body', 'group', 'tags', 'pinned'];
    for (const key of allowed) {
      if (patch[key] !== undefined) prompt[key] = patch[key];
    }
    prompt.title = (prompt.title || '').trim() || firstLine(prompt.body);
    prompt.updatedAt = now();
    this.save();
    return prompt;
  }

  remove(id) {
    const index = this.data.prompts.findIndex((p) => p.id === id);
    if (index === -1) return false;
    this.data.prompts.splice(index, 1);
    this.save();
    return true;
  }

  touch(id) {
    const prompt = this.get(id);
    if (!prompt) return;
    prompt.useCount = (prompt.useCount || 0) + 1;
    prompt.lastUsedAt = now();
    this.save();
  }

  settings() {
    return this.data.settings;
  }

  updateSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }

  replaceAll(prompts) {
    this.data.prompts = prompts.map(normalizePrompt);
    this.save();
  }
}

function firstLine(body = '') {
  const line = String(body).split(/\r?\n/).find((l) => l.trim()) || '未命名提示词';
  return line.trim().slice(0, 40);
}

function normalizePrompt(raw) {
  return {
    id: raw.id || makeId(),
    title: String(raw.title || firstLine(raw.body)),
    body: String(raw.body || ''),
    group: String(raw.group || ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    pinned: Boolean(raw.pinned),
    createdAt: raw.createdAt || now(),
    updatedAt: raw.updatedAt || now(),
    useCount: Number(raw.useCount || 0),
    lastUsedAt: raw.lastUsedAt || null,
  };
}

module.exports = { Store, POINTER_FILE, POINTER_DIR, defaultSettings };
