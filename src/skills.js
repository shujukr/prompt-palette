const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

/**
 * 扫描本机各 Agent 的 skills 目录，解析 SKILL.md 的 frontmatter。
 *
 * 已知的三种布局：
 *   <root>/<name>/SKILL.md              普通 skill
 *   <root>/.system/<name>/SKILL.md      内置 skill
 *   <root>/magpie-skills/.skills/<name>/SKILL.md  聚合包内的真实 skill
 *
 * 顶层还有一类“指针” SKILL.md：正文只有一句
 * "The user called up the skill X. Its instructions are in its SKILL.md at `...`"，
 * 这类条目要用它指向的真实文件覆盖，否则 description 和正文都是错的。
 */

const POINTER_RE = /Its instructions are in its SKILL\.md at `([^`]+)`/;
const MAX_DEPTH = 4;

function homeDir() {
  return process.env.USERPROFILE || os.homedir();
}

/** 候选根目录；不存在的会被跳过 */
function candidateRoots() {
  const home = homeDir();
  const roots = [
    { dir: path.join(home, '.codex', 'skills'), agent: 'Codex' },
    { dir: path.join(home, '.claude', 'skills'), agent: 'Claude Code' },
    { dir: path.join(home, '.cursor', 'skills'), agent: 'Cursor' },
    { dir: path.join(home, '.windsurf', 'skills'), agent: 'Windsurf' },
  ];

  // 插件市场缓存的目录结构带版本号，逐层找 skills 目录
  const cache = path.join(home, '.codex', 'plugins', 'cache');
  for (const dir of safeReaddir(cache)) {
    const full = path.join(cache, dir);
    for (const inner of safeReaddir(full)) {
      for (const version of safeReaddir(path.join(full, inner))) {
        const skillsDir = path.join(full, inner, version, 'skills');
        if (isDir(skillsDir)) roots.push({ dir: skillsDir, agent: 'Plugin' });
      }
    }
  }

  const envRoot = process.env.PROMPTPALETTE_SKILL_ROOTS;
  if (envRoot) {
    for (const dir of envRoot.split(path.delimiter).filter(Boolean)) {
      roots.push({ dir, agent: 'Custom' });
    }
  }

  return roots.filter((root) => isDir(root.dir));
}

function isDir(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** 深度优先找 SKILL.md，跳过明显的非 skill 目录 */
function findSkillFiles(root, depth = 0, acc = []) {
  if (depth > MAX_DEPTH) return acc;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return acc;
  }

  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === 'skill.md') {
      acc.push(path.join(root, entry.name));
      continue;
    }
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__') continue;
    // 注意两点：
    // 1. 不能跳过以点开头的目录，magpie-skills/.skills 里才是真实实现
    // 2. .skills 下是符号链接（指向 ~/.config/magpie/library/skills），必须用 stat 跟随
    const child = path.join(root, entry.name);
    if (!isDir(child)) continue;
    findSkillFiles(child, depth + 1, acc);
  }
  return acc;
}

/** 解析 YAML frontmatter 里我们关心的字段，不引入 yaml 依赖 */
function parseFrontmatter(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return { data: {}, body: text };

  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;

    const key = pair[1];
    let value = pair[2].trim();

    if (value === '' || value === '>' || value === '|') {
      // 多行值：收集后续缩进行
      const parts = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) {
        parts.push(lines[++i].trim());
      }
      value = parts.join(' ');
    } else {
      value = unquote(value);
    }
    data[key] = value;
  }

  return { data, body: text.slice(match[0].length).trim() };
}

function unquote(value) {
  if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value[0] === "'" && value[value.length - 1] === "'") {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

/**
 * 从 description 里抽触发条件。
 * 常见写法：TRIGGER when / Use when / 当用户…时 / Trigger when
 */
function extractTriggers(description) {
  if (!description) return [];

  // "DO NOT TRIGGER ..." 属于排除条件，不能当成触发词
  const usable = description.split(/\bDO NOT TRIGGER\b/i)[0];
  // 把括号内的句号换成占位符，避免 (e.g. v3) 被当成分句点
  const text = usable.replace(/\(([^()]*)\)/g, (_, inner) => `(${inner.replace(/\./g, '\u0000')})`);

  const triggers = [];
  const patterns = [
    /TRIGGER (?:when|for|on)\s*:?\s*(.+?)(?=\.\s|\.$|\s(?:Use|Do not|DO NOT|Keep)\b|$)/gis,
    /Use (?:this skill )?when(?:ever)?\s*:?\s*(.+?)(?=\.\s|\.$|\s(?:Use|Do not|DO NOT|Keep)\b|$)/gis,
    /Trigger(?:s)? (?:when|on)\s*:?\s*(.+?)(?=\.\s|\.$|\s(?:Use|Do not|DO NOT|Keep)\b|$)/gis,
    /当(?:用户)?([^。；]+)/g,
  ];

  for (const re of patterns) {
    let match;
    while ((match = re.exec(text))) {
      for (const part of splitTriggers(match[1])) {
        if (part.length >= 3 && !triggers.includes(part)) triggers.push(part);
      }
    }
  }

  // "Use when" 后面的并列项通常用逗号分隔，单独拆开更有用
  if (!triggers.length) {
    for (const part of splitTriggers(text)) {
      if (part.length >= 3) triggers.push(part);
    }
  }

  return triggers.slice(0, 8);
}

function splitTriggers(text) {
  return text
    .split(/\s*[；]\s*/)
    .map((part) => part.replace(/\u0000/g, '.').replace(/^[,，:：\s]+|[,，\s.]+$/g, '').trim())
    .filter(Boolean)
    .map((part) => (part.length > 130 ? `${part.slice(0, 127)}…` : part));
}

function readSkill(file, agent) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }

  const { data, body } = parseFrontmatter(text);
  const name = (data.name || path.basename(path.dirname(file))).trim();
  const description = (data.description || '').trim();
  const pointer = POINTER_RE.exec(body);

  const record = {
    id: `skill:${name}`,
    name,
    description,
    triggers: extractTriggers(description),
    path: file,
    dir: path.dirname(file),
    agent,
    isPointer: Boolean(pointer),
    target: pointer ? pointer[1] : '',
    body: pointer ? '' : body,
  };
  return record;
}

/** 返回去重后的 skill 列表；指针条目会被真实文件替换 */
function scanSkills() {
  const roots = candidateRoots();
  const byName = new Map();
  let fileCount = 0;

  for (const root of roots) {
    for (const file of findSkillFiles(root.dir)) {
      fileCount++;
      const skill = readSkill(file, root.agent);
      if (!skill) continue;

      const existing = byName.get(skill.name);
      if (!existing) {
        byName.set(skill.name, skill);
        continue;
      }

      // 真实实现优先于指针；同一份实现取路径更短的
      if (existing.isPointer && !skill.isPointer) {
        byName.set(skill.name, skill);
      } else if (existing.isPointer === skill.isPointer && skill.path.length < existing.path.length) {
        byName.set(skill.name, skill);
      }
    }
  }

  const skills = [...byName.values()].map((skill) => {
    if (!skill.isPointer) return skill;
    // 指针指向的文件存在时读它，保证描述与正文准确
    if (skill.target && fs.existsSync(skill.target)) {
      const real = readSkill(skill.target, skill.agent);
      if (real) return { ...real, isPointer: false };
    }
    return skill;
  });

  skills.sort((a, b) => a.name.localeCompare(b.name));
  return { skills, roots: roots.map((root) => root.dir), fileCount };
}

module.exports = { scanSkills, parseFrontmatter, extractTriggers, candidateRoots };






