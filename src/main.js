const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  clipboard,
  shell,
  dialog,
  nativeImage,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { Store, POINTER_FILE } = require('./store');
const { Helper } = require('./helper');
const { exportNative, exportJson, exportMarkdown } = require('./exporter');
const { scanSkills } = require('./skills');

const APP_ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(APP_ROOT, 'assets');
const HELPER_EXE = app.isPackaged
  ? path.join(process.resourcesPath, 'helper', 'PromptPaletteHelper.exe')
  : path.join(APP_ROOT, 'resources', 'helper', 'PromptPaletteHelper.exe');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const store = new Store(APP_ROOT);
const helper = new Helper(HELPER_EXE);

let panel = null;
let tray = null;
let lastTarget = null;
let pendingContext = null;
let quitting = false;
let holdPanel = false;
let panelShownAt = 0;

// 技能扫描结果带缓存：SKILL.md 很少变，避免每次呼出面板都遍历磁盘
let skillsCache = null;
let skillsCacheAt = 0;
const SKILLS_TTL = 30 * 1000;

function getSkills(force = false) {
  const fresh = skillsCache && Date.now() - skillsCacheAt < SKILLS_TTL;
  if (fresh && !force) return skillsCache;
  try {
    skillsCache = scanSkills();
  } catch (error) {
    skillsCache = { skills: [], roots: [], fileCount: 0, error: String(error && error.message) };
  }
  skillsCacheAt = Date.now();
  return skillsCache;
}

const HOTKEY_FALLBACKS = ['Control+Alt+P', 'Control+Shift+Alt+P', 'Control+Alt+Space'];
const DEBUG = process.argv.includes('--pp-debug');
// 截图/文档用途：用中性目标窗口，避免泄露真实前台应用标题
const DEMO_TARGET = { hwnd: '0', process: 'Cursor', title: 'agent.ts', class: 'Chrome_WidgetWin_1' };

function log(...args) {
  if (DEBUG) process.stdout.write(`[pp] ${args.join(' ')}\n`);
}

function createPanel() {
  panel = new BrowserWindow({
    width: 760,
    height: 540,
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: '#00000000',
    icon: path.join(ASSETS, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  panel.loadFile(path.join(APP_ROOT, 'renderer', 'index.html'));
  panel.webContents.on('did-finish-load', () => log('did-finish-load', panel.webContents.getURL()));
  panel.webContents.on('preload-error', (_e, p, error) => log('preload-error', p, error.message));
  panel.webContents.on('unresponsive', () => log('unresponsive'));
  panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  panel.on('blur', () => {
    // 刚弹出时的焦点抖动（启动、切窗口）不应立刻关掉面板
    if (Date.now() - panelShownAt < 900) {
      log('blur-ignored-early');
      return;
    }
    log('blur', store.settings().hideOnBlur ? 'hiding' : 'ignored');
    if (holdPanel) return;
    if (store.settings().hideOnBlur && panel && panel.isVisible()) hidePanel();
  });
  panel.webContents.on('render-process-gone', (_e, details) => log('renderer-gone', JSON.stringify(details)));
  panel.webContents.on('did-fail-load', (_e, code, desc) => log('load-failed', code, desc));
  panel.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      hidePanel();
    }
  });
  return panel;
}

function centerPanel() {
  if (!panel) return;
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { x, y, width, height } = display.workArea;
  const [w, h] = panel.getSize();
  panel.setPosition(Math.round(x + (width - w) / 2), Math.round(y + Math.max(60, (height - h) * 0.28)));
}

async function showPanel(mode = 'search') {
  if (!panel) createPanel();

  if (!panel.isVisible()) {
    lastTarget = await captureTarget();
  }

  pendingContext = mode === 'save' ? { mode: 'save', text: clipboard.readText() } : { mode };

  centerPanel();
  panel.show();
  panelShownAt = Date.now();
  panel.setAlwaysOnTop(true, 'screen-saver');
  focusPanel();
  stealForeground();
  log('show', mode, 'visible=', panel.isVisible(), 'bounds=', JSON.stringify(panel.getBounds()));
  panel.webContents.send('panel:show', {
    mode,
    clipboardText: mode === 'save' ? pendingContext.text : '',
    target: process.argv.includes('--pp-demo') ? DEMO_TARGET : lastTarget,
  });
}

/** 记录前台窗口，跳过自己（面板短暂获得焦点时不能把自己当成插入目标） */
async function captureTarget() {
  const own = panel.getNativeWindowHandle().readBigUInt64LE(0).toString();
  for (let i = 0; i < 10; i++) {
    const target = await helper.capture();
    if (target && target.hwnd !== '0' && target.hwnd !== own && !isSelfProcess(target)) return target;
    await delay(120);
  }
  return null;
}

function isSelfProcess(target) {
  const name = String(target.process || '').toLowerCase();
  // 只排除本应用自身的进程；开发态是 electron.exe，打包后是 PromptPalette.exe
  if (name === 'promptpalette') return true;
  if (name === 'electron' && String(target.title || '') === '提示词速插') return true;
  return false;
}

/**
 * 打包版从后台（托盘/热键）弹出时，Windows 前台锁会让窗口看似置顶却收不到键盘。
 * helper 用「模拟 ALT + AttachThreadInput」解锁后再 SetForegroundWindow 更可靠，
 * 因此面板和 helper 各抢一次，再补一轮 Electron 内部聚焦。
 */
function stealForeground() {
  const hwnd = panel.getNativeWindowHandle().readBigUInt64LE(0).toString();
  helper.activate(hwnd).then((res) => {
    if (res && res.ok) {
      panel.focus();
      panel.webContents.focus();
    }
  });
  setTimeout(() => {
    if (!panel || !panel.isVisible()) return;
    helper.activate(hwnd);
    panel.focus();
    panel.webContents.focus();
  }, 180);
}

/**
 * Windows 前台锁会让 show() 之后窗口看似置顶却收不到键盘。
 * app.focus({steal:true}) 可以绕过，但它可能被后续的窗口切换打断，
 * 因此短时间内多试几次，每次都重新聚焦渲染层。
 */
function focusPanel(attempts = 4) {
  const apply = () => {
    if (!panel || !panel.isVisible()) return;
    app.focus({ steal: true });
    panel.focus();
    panel.webContents.focus();
  };

  apply();
  for (let i = 1; i <= attempts; i++) {
    setTimeout(apply, i * 110);
  }
}

function hidePanel() {
  if (!panel) return;
  log('hide');
  panel.webContents.send('panel:reset');
  panel.hide();
}

function togglePanel() {
  if (panel && panel.isVisible()) hidePanel();
  else showPanel('search');
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const settings = store.settings();
  const tried = [];
  let active = null;

  for (const accel of [settings.hotkey, ...HOTKEY_FALLBACKS]) {
    if (!accel || tried.includes(accel)) continue;
    tried.push(accel);
    try {
      if (globalShortcut.register(accel, togglePanel)) {
        active = accel;
        break;
      }
    } catch {}
  }

  let saveActive = null;
  for (const accel of [settings.saveHotkey, 'Control+Alt+S', 'Control+Shift+Alt+S']) {
    if (!accel) continue;
    try {
      if (globalShortcut.register(accel, () => showPanel('save'))) {
        saveActive = accel;
        break;
      }
    } catch {}
  }

  return { hotkey: active, saveHotkey: saveActive, tried };
}

function rebuildTray() {
  const hotkeys = registerHotkeys();
  const s = store.settings();
  const icon = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  if (!tray) tray = new Tray(icon);

  tray.setToolTip(`提示词速插 · ${hotkeys.hotkey || '热键未注册'}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `搜索插入  ${hotkeys.hotkey || '（热键被占用）'}`, click: () => showPanel('search') },
      { label: `保存剪贴板  ${hotkeys.saveHotkey || ''}`, click: () => showPanel('save') },
      { type: 'separator' },
      { label: '打开提示词管理', click: () => openManager() },
      { label: '导出到当前项目…', click: () => openExportDialog() },
      { type: 'separator' },
      {
        label: '插入方式',
        submenu: [
          {
            label: '剪贴板粘贴（推荐）',
            type: 'radio',
            checked: s.insertMode !== 'type',
            click: () => store.updateSettings({ insertMode: 'paste' }),
          },
          {
            label: '逐字模拟输入（兜底）',
            type: 'radio',
            checked: s.insertMode === 'type',
            click: () => store.updateSettings({ insertMode: 'type' }),
          },
        ],
      },
      {
        label: '还原剪贴板内容',
        type: 'checkbox',
        checked: Boolean(s.restoreClipboard),
        click: (item) => store.updateSettings({ restoreClipboard: item.checked }),
      },
      { type: 'separator' },
      { label: `数据文件：${store.file}`, click: () => shell.showItemInFolder(store.file) },
      { label: '打开数据目录', click: () => shell.openPath(store.dataDir) },
      { type: 'separator' },
      { label: '退出', click: () => quitApp() },
    ])
  );
  tray.on('click', () => togglePanel());
}

function openManager() {
  showPanel('manage');
}

async function openExportDialog() {
  const result = await dialog.showOpenDialog({
    title: '选择要导出到的项目根目录',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return;
  const written = exportNative(result.filePaths[0], store.list(), ['cursor', 'claude', 'cline']);
  const count = Object.values(written).reduce((sum, list) => sum + list.length, 0);
  dialog.showMessageBox({
    type: 'info',
    message: `已导出 ${count} 个命令文件`,
    detail: [
      `Cursor  → .cursor/commands`,
      `Claude  → .claude/commands`,
      `Cline   → .clinerules/workflows`,
      '',
      `目录：${result.filePaths[0]}`,
    ].join('\n'),
  });
}

async function insertPrompt({ id, text }) {
  const prompt = id ? store.get(id) : null;
  const body = text !== undefined ? text : prompt && prompt.body;
  log(
    'insert',
    'id=', id,
    'len=', body ? body.length : 0,
    'target=', lastTarget && lastTarget.hwnd,
    lastTarget && `${lastTarget.process}/${lastTarget.class}/${lastTarget.title}`
  );
  if (!body) {
    log('insert-abort', 'empty body');
    return { ok: false, error: 'empty' };
  }

  const target = lastTarget || (await helper.capture());
  if (!target || !target.hwnd || target.hwnd === '0') {
    log('insert-abort', 'no target captured');
    return { ok: false, error: 'no-target' };
  }
  const settings = store.settings();
  const mode = settings.insertMode === 'type' ? 'type' : 'paste';

    if (panel && panel.isVisible()) panel.hide();
    // 等面板真正退出前台，否则 Ctrl+V 会落回面板自身
    await delay(180);

  let result;
  if (mode === 'type') {
    result = await helper.type(target, body);
  } else {
    result = await helper.paste(
      target,
      body,
      settings.restoreClipboard ? settings.restoreDelayMs : 0,
      !settings.restoreClipboard
    );
  }
  log('insert-raw', JSON.stringify(result));

  if (result.ok && prompt) store.touch(prompt.id);
  log('insert-result', JSON.stringify(result));
  return { ...result, mode, target };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function quitApp() {
  quitting = true;
  helper.dispose();
  globalShortcut.unregisterAll();
  app.quit();
}

ipcMain.handle('prompts:list', () => store.list());
ipcMain.handle('prompts:create', (_event, payload) => store.create(payload));
ipcMain.handle('prompts:update', (_event, id, patch) => store.update(id, patch));
ipcMain.handle('prompts:remove', (_event, id) => store.remove(id));
ipcMain.handle('prompts:touch', (_event, id) => store.touch(id));

ipcMain.handle('settings:get', () => store.settings());
ipcMain.handle('settings:update', (_event, patch) => {
  const next = store.updateSettings(patch);
  rebuildTray();
  return next;
});

ipcMain.handle('app:info', () => ({
  dataFile: store.file,
  dataDir: store.dataDir,
  pointerFile: POINTER_FILE,
  helper: helper.available(),
  version: app.getVersion(),
  hotkey: store.settings().hotkey,
}));

ipcMain.handle('panel:hide', () => hidePanel());
ipcMain.handle('panel:show', (_event, mode) => showPanel(mode));
ipcMain.handle('panel:context', () => pendingContext);

ipcMain.handle('insert', (_event, payload) => insertPrompt(payload));
ipcMain.handle('selection:read', async () => {
  const target = lastTarget || (await helper.capture());
  return helper.selection(target);
});

ipcMain.handle('clipboard:read', () => clipboard.readText());

ipcMain.handle('skills:list', (_event, force) => getSkills(Boolean(force)));
ipcMain.handle('skills:open', async (_event, target) => {
  if (!target) return { ok: false };
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) return shell.openPath(target);
    return shell.showItemInFolder(target);
  } catch {
    return { ok: false, error: 'not-found' };
  }
});

ipcMain.handle('skills:copyToPrompt', (_event, name) => {
  const skill = getSkills().skills.find((item) => item.name === name);
  if (!skill) return { ok: false, error: 'not-found' };

  const triggerLines = skill.triggers.length
    ? skill.triggers.map((trigger) => `- ${trigger}`).join('\n')
    : '- （该 skill 没有写明触发条件）';
  const prompt = store.create({
    title: skill.name,
    group: '技能',
    tags: ['skill'],
    body: [
      `使用 ${skill.name} skill。触发条件：`,
      triggerLines,
      '',
      `SKILL.md：${skill.path}`,
    ].join('\n'),
  });
  return { ok: true, prompt };
});
ipcMain.handle('clipboard:save', () => {
  const text = clipboard.readText();
  if (!text.trim()) return { ok: false, error: 'clipboard-empty' };
  const prompt = store.create({ body: text });
  return { ok: true, prompt };
});

ipcMain.handle('export:native', async (_event, targets) => {
  const result = await dialog.showOpenDialog({
    title: '导出为 Agent 原生命令',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  const written = exportNative(result.filePaths[0], store.list(), targets);
  return { ok: true, written, root: result.filePaths[0] };
});

ipcMain.handle('export:file', async (_event, format) => {
  const ext = format === 'md' ? 'md' : 'json';
  const result = await dialog.showSaveDialog({
    title: '导出提示词库',
    defaultPath: path.join(app.getPath('documents'), `prompts.${ext}`),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  if (ext === 'md') exportMarkdown(result.filePath, store.list());
  else exportJson(result.filePath, store.list());
  return { ok: true, file: result.filePath };
});

ipcMain.handle('shell:open', (_event, target) => {
  if (target === 'data') return shell.openPath(store.dataDir);
  if (target === 'file') return shell.showItemInFolder(store.file);
  return null;
});

app.on('second-instance', () => showPanel('search'));

app.whenReady().then(() => {
  if (!fs.existsSync(store.file)) store.save();
  createPanel();
  rebuildTray();

  if (process.argv.includes('--smoke-test')) {
    setTimeout(async () => {
      const info = {
        dataFile: store.file,
        hotkey: registerHotkeys().hotkey,
        helper: helper.available(),
        capture: await helper.capture(),
      };
      process.stdout.write(`SMOKE ${JSON.stringify(info)}\n`);
      setTimeout(() => quitApp(), 300);
    }, 800);
  } else if (process.argv.some((arg) => arg === '--show' || arg.startsWith('--show='))) {
    const flag = process.argv.find((arg) => arg.startsWith('--show='));
    setTimeout(() => showPanel(flag ? flag.split('=')[1] : 'search'), 600);
  }

  const uiShot = process.argv.find((arg) => arg.startsWith('--pp-shot='));
  if (uiShot) {
    const outFile = uiShot.slice('--pp-shot='.length);
    holdPanel = true;
    setTimeout(async () => {
      const modeFlag = process.argv.find((arg) => arg.startsWith('--show='));
      await showPanel(modeFlag ? modeFlag.split('=')[1] : 'search');
      await delay(700);
      const script = process.argv.find((arg) => arg.startsWith('--pp-js='));
      if (script) {
        const code = Buffer.from(script.slice('--pp-js='.length), 'base64').toString('utf8');
        try {
          await panel.webContents.executeJavaScript(code, true);
        } catch (error) {
          process.stdout.write(`[pp] js-error ${error.message}\n`);
        }
        await delay(600);
      }
      const image = await panel.webContents.capturePage();
      fs.writeFileSync(outFile, image.toPNG());
      process.stdout.write(`[pp] shot ${outFile}\n`);
      setTimeout(() => quitApp(), 200);
    }, 700);
  }
});

app.on('window-all-closed', (event) => {
  event.preventDefault();
});

app.on('before-quit', () => {
  quitting = true;
  helper.dispose();
  globalShortcut.unregisterAll();
});
