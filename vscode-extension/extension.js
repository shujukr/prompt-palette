const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { scanSkills } = require('./skills');

const POINTER = path.join(process.env.APPDATA || '', 'PromptPalette', 'location.json');

function dataFile() {
  const configured = vscode.workspace.getConfiguration('promptPalette').get('dataFile');
  if (configured && configured.trim()) return configured.trim();
  try {
    const pointer = JSON.parse(fs.readFileSync(POINTER, 'utf8'));
    if (pointer.file && fs.existsSync(pointer.file)) return pointer.file;
  } catch {}
  return path.join('D:\\', 'PromptPalette', 'data', 'prompts.json');
}

function read() {
  const file = dataFile();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { file, data: { version: 1, prompts: [], settings: {}, ...parsed } };
  } catch {
    return { file, data: { version: 1, prompts: [], settings: {} } };
  }
}

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function firstLine(body) {
  const line = String(body).split(/\r?\n/).find((l) => l.trim()) || '未命名提示词';
  return line.trim().slice(0, 40);
}

function variables(body) {
  const names = [];
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let match;
  while ((match = re.exec(body))) if (!names.includes(match[1])) names.push(match[1]);
  return names;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function insertText(text) {
  const config = vscode.workspace.getConfiguration('promptPalette');
  const mode = config.get('insertMode') || 'paste';
  if (mode === 'type') {
    await vscode.commands.executeCommand('type', { text });
    return;
  }
  const previous = await vscode.env.clipboard.readText();
  await vscode.env.clipboard.writeText(text);
  await sleep(40);
  await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
  await sleep(400);
  await vscode.env.clipboard.writeText(previous);
}

async function resolveVariables(body) {
  const names = variables(body);
  let text = body;
  for (const name of names) {
    const editor = vscode.window.activeTextEditor;
    const selected = editor ? editor.document.getText(editor.selection) : '';
    const value = await vscode.window.showInputBox({
      title: `变量 ${name}`,
      value: name.includes('选中') ? selected : '',
      prompt: name.includes('选中') ? '默认填入当前编辑器选中的内容' : '',
      ignoreFocusOut: true,
    });
    if (value === undefined) return null;
    text = text.split(`{{${name}}}`).join(value);
  }
  return text;
}

class PromptTree {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.filter = '';
  }

  refresh() {
    this.emitter.fire();
  }

  getChildren() {
    const { data } = read();
    const needle = this.filter.toLowerCase();
    return data.prompts
      .filter((p) => !needle || `${p.title} ${p.body} ${(p.tags || []).join(' ')}`.toLowerCase().includes(needle))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.useCount || 0) - (a.useCount || 0));
  }

  getTreeItem(prompt) {
    const item = new vscode.TreeItem(prompt.title, vscode.TreeItemCollapsibleState.None);
    const vars = variables(prompt.body);
    item.description = [prompt.group, vars.length ? `${vars.length} 变量` : ''].filter(Boolean).join(' · ');
    item.tooltip = new vscode.MarkdownString(`**${prompt.title}**\n\n${prompt.body.slice(0, 600)}`);
    item.contextValue = 'prompt';
    item.iconPath = new vscode.ThemeIcon(prompt.pinned ? 'pin' : 'symbol-string');
    item.command = { command: 'promptPalette.insert', title: '插入', arguments: [prompt] };
    item.prompt = prompt;
    return item;
  }
}

class SkillTree {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.skills = [];
    this.refresh();
  }

  refresh() {
    this.skills = scanSkills().skills;
    this.emitter.fire();
  }

  getChildren() {
    return this.skills;
  }

  getTreeItem(skill) {
    const item = new vscode.TreeItem(skill.name, vscode.TreeItemCollapsibleState.None);
    item.description = [skill.agent, skill.triggers.length ? `${skill.triggers.length} 触发` : ''].filter(Boolean).join(' · ');
    item.tooltip = new vscode.MarkdownString(
      `**${skill.name}**\n\n${skill.triggers.map((t) => `- ${t}`).join('\n')}\n\n---\n\n${skill.description}`
    );
    item.contextValue = 'skill';
    item.iconPath = new vscode.ThemeIcon('symbol-event');
    item.command = { command: 'promptPalette.insertSkill', title: '插入触发句', arguments: [skill] };
    item.skill = skill;
    return item;
  }
}

function activate(context) {
  const tree = new PromptTree();
  const view = vscode.window.createTreeView('promptPalette.list', { treeDataProvider: tree, showCollapseAll: false });
  context.subscriptions.push(view);

  const skillTree = new SkillTree();
  const skillView = vscode.window.createTreeView('promptPalette.skills', { treeDataProvider: skillTree, showCollapseAll: false });
  context.subscriptions.push(skillView);

  const pick = async () => {
    const { data } = read();
    const picked = await vscode.window.showQuickPick(
      data.prompts
        .slice()
        .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.useCount || 0) - (a.useCount || 0))
        .map((prompt) => ({
          label: `${prompt.pinned ? '$(pin) ' : ''}${prompt.title}`,
          description: prompt.group || '',
          detail: prompt.body.replace(/\s+/g, ' ').slice(0, 100),
          prompt,
        })),
      { placeHolder: '选择要插入的提示词', matchOnDetail: true }
    );
    return picked && picked.prompt;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('promptPalette.insert', async (arg) => {
      const prompt = arg && arg.id ? arg : await pick();
      if (!prompt) return;
      const text = await resolveVariables(prompt.body);
      if (text === null) return;
      await insertText(text);
      const { file, data } = read();
      const target = data.prompts.find((p) => p.id === prompt.id);
      if (target) {
        target.useCount = (target.useCount || 0) + 1;
        target.lastUsedAt = new Date().toISOString();
        write(file, data);
        tree.refresh();
      }
    }),

    vscode.commands.registerCommand('promptPalette.saveSelection', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) {
        vscode.window.showWarningMessage('没有选中的内容');
        return;
      }
      await createPrompt(editor.document.getText(editor.selection));
    }),

    vscode.commands.registerCommand('promptPalette.saveClipboard', async () => {
      const text = await vscode.env.clipboard.readText();
      if (!text.trim()) {
        vscode.window.showWarningMessage('剪贴板里没有文字');
        return;
      }
      await createPrompt(text);
    }),

    vscode.commands.registerCommand('promptPalette.newPrompt', async () => {
      await createPrompt('');
    }),

    vscode.commands.registerCommand('promptPalette.editPrompt', async (node) => {
      const prompt = node && node.prompt;
      if (!prompt) return;
      const title = await vscode.window.showInputBox({ title: '名称', value: prompt.title, ignoreFocusOut: true });
      if (title === undefined) return;
      const group = await vscode.window.showInputBox({ title: '分组', value: prompt.group || '', ignoreFocusOut: true });
      if (group === undefined) return;
      const body = await vscode.window.showInputBox({ title: '正文', value: prompt.body, ignoreFocusOut: true });
      if (body === undefined) return;
      const { file, data } = read();
      const target = data.prompts.find((p) => p.id === prompt.id);
      Object.assign(target, { title: title || firstLine(body), group, body, updatedAt: new Date().toISOString() });
      write(file, data);
      tree.refresh();
    }),

    vscode.commands.registerCommand('promptPalette.deletePrompt', async (node) => {
      const prompt = node && node.prompt;
      if (!prompt) return;
      const answer = await vscode.window.showWarningMessage(`删除「${prompt.title}」？`, { modal: true }, '删除');
      if (answer !== '删除') return;
      const { file, data } = read();
      data.prompts = data.prompts.filter((p) => p.id !== prompt.id);
      write(file, data);
      tree.refresh();
    }),

    vscode.commands.registerCommand('promptPalette.togglePin', async (node) => {
      const prompt = node && node.prompt;
      if (!prompt) return;
      const { file, data } = read();
      const target = data.prompts.find((p) => p.id === prompt.id);
      target.pinned = !target.pinned;
      write(file, data);
      tree.refresh();
    }),

    vscode.commands.registerCommand('promptPalette.exportNative', async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || !folders.length) {
        vscode.window.showWarningMessage('请先打开一个项目文件夹');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'Cursor', target: 'cursor' },
          { label: 'Claude Code', target: 'claude' },
          { label: 'Cline', target: 'cline' },
        ],
        { canPickMany: true, placeHolder: '导出为哪些 Agent 的原生命令' }
      );
      if (!picked || !picked.length) return;

      const root = folders[0].uri.fsPath;
      const { data } = read();
      const dirs = { cursor: ['.cursor', 'commands'], claude: ['.claude', 'commands'], cline: ['.clinerules', 'workflows'] };
      let count = 0;
      for (const choice of picked) {
        const dir = path.join(root, ...dirs[choice.target]);
        fs.mkdirSync(dir, { recursive: true });
        for (const prompt of data.prompts) {
          const name = String(prompt.title).replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-').slice(0, 60) || 'prompt';
          fs.writeFileSync(path.join(dir, `${name}.md`), `${prompt.body.trim()}\n`, 'utf8');
          count++;
        }
      }
      vscode.window.showInformationMessage(`已导出 ${count} 个命令文件到 ${root}`);
    }),

    vscode.commands.registerCommand('promptPalette.revealData', async () => {
      const { file } = read();
      if (!fs.existsSync(file)) {
        vscode.window.showWarningMessage(`数据文件不存在：${file}`);
        return;
      }
      const doc = await vscode.workspace.openTextDocument(file);
      await vscode.window.showTextDocument(doc);
    }),

    vscode.commands.registerCommand('promptPalette.refreshSkills', () => {
      skillTree.refresh();
      vscode.window.showInformationMessage(`已扫描到 ${skillTree.skills.length} 个技能`);
    }),

    vscode.commands.registerCommand('promptPalette.insertSkill', async (node) => {
      let skill = node && node.skill;
      if (!skill) {
        const picked = await vscode.window.showQuickPick(
          skillTree.skills.map((item) => ({
            label: item.name,
            description: item.agent,
            detail: item.triggers[0] || item.description.slice(0, 120),
            skill: item,
          })),
          { placeHolder: '选择要插入的技能', matchOnDetail: true }
        );
        skill = picked && picked.skill;
      }
      if (!skill) return;
      await insertText(`使用 ${skill.name} skill：${skill.triggers[0] || skill.description}`);
    }),

    vscode.commands.registerCommand('promptPalette.openSkill', async (node) => {
      const skill = node && node.skill;
      if (!skill) return;
      const doc = await vscode.workspace.openTextDocument(skill.path);
      await vscode.window.showTextDocument(doc, { preview: true });
    }),

    vscode.commands.registerCommand('promptPalette.skillToPrompt', async (node) => {
      const skill = node && node.skill;
      if (!skill) return;
      const { file, data } = read();
      const triggers = skill.triggers.length
        ? skill.triggers.map((trigger) => `- ${trigger}`).join('\n')
        : '- （该 skill 没有写明触发条件）';
      data.prompts.unshift({
        id: crypto.randomUUID(),
        title: skill.name,
        body: [`使用 ${skill.name} skill。触发条件：`, triggers, '', `SKILL.md：${skill.path}`].join('\n'),
        group: '技能',
        tags: ['skill'],
        pinned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        useCount: 0,
        lastUsedAt: null,
      });
      write(file, data);
      tree.refresh();
      vscode.window.showInformationMessage(`已把 ${skill.name} 存为提示词`);
    }),

    vscode.commands.registerCommand('promptPalette.filter', async () => {
      const value = await vscode.window.showInputBox({ title: '筛选提示词', value: tree.filter });
      if (value === undefined) return;
      tree.filter = value;
      tree.refresh();
    })
  );

  async function createPrompt(initialBody) {
    const title = await vscode.window.showInputBox({
      title: '名称',
      value: initialBody ? firstLine(initialBody) : '',
      prompt: '留空则取正文第一行',
      ignoreFocusOut: true,
    });
    if (title === undefined) return;
    const group = await vscode.window.showInputBox({ title: '分组（可留空）', ignoreFocusOut: true });
    if (group === undefined) return;
    const body = await vscode.window.showInputBox({ title: '正文', value: initialBody, ignoreFocusOut: true });
    if (body === undefined) return;

    const { file, data } = read();
    data.prompts.unshift({
      id: crypto.randomUUID(),
      title: title || firstLine(body),
      body,
      group,
      tags: [],
      pinned: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      useCount: 0,
      lastUsedAt: null,
    });
    write(file, data);
    tree.refresh();
  }

  const watcher = fs.existsSync(path.dirname(dataFile()))
    ? fs.watch(path.dirname(dataFile()), { persistent: false }, (_event, name) => {
        if (name === path.basename(dataFile())) tree.refresh();
      })
    : null;
  if (watcher) context.subscriptions.push({ dispose: () => watcher.close() });

  vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('promptPalette.dataFile')) tree.refresh();
  }, null, context.subscriptions);
}

function deactivate() {}

module.exports = { activate, deactivate };
