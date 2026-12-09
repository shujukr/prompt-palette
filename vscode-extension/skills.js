const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

/**
 * 与桌面版 src/skills.js 保持同一套扫描规则：
 * 支持 <root>/<name>/SKILL.md、<root>/.system/<name>/SKILL.md、
 * 以及 magpie-skills/.skills 下的符号链接。
 */

const POINTER_RE = /Its instructions are in its SKILL\.md at `([^`]+)`/;
const MAX_DEPTH = 4;

function isDir(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

function candidateRoots() {
  const home = process.env.USERPROFILE || os.homedir();
  const roots = [
    { dir: path.join(home, '.codex', 'skills'), agent: 'Codex' },
    { dir: path.join(home, '.claude', 'skills'), agent: 'Claude Code' },
    { dir: path.join(home, '.cursor', 'skills'), agent: 'Cursor' },
    { dir: path.join(home, '.windsurf', 'skills'), agent: 'Windsurf' },
  ];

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
  return roots.filter((root) => isDir(root.dir));
}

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
    const child = path.join(root, entry.name);
    if (!isDir(child)) continue;
    findSkillFiles(child, depth + 1, acc);
  }
  return acc;
}

function parseFrontmatter(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return { data: {}, body: text };

  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!pair) continue;
    const key = pair[1];
    let value = pair[2].trim();
    if (value === '' || value === '>' || value === '|') {
      const parts = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim());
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

function extractTriggers(description) {
  if (!description) return [];
  const usable = description.split(/\bDO NOT TRIGGER\b/i)[0];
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
  return {
    name,
    description,
    triggers: extractTriggers(description),
    path: file,
    agent,
    isPointer: Boolean(pointer),
    target: pointer ? pointer[1] : '',
  };
}

function scanSkills() {
  const roots = candidateRoots();
  const byName = new Map();

  for (const root of roots) {
    for (const file of findSkillFiles(root.dir)) {
      const skill = readSkill(file, root.agent);
      if (!skill) continue;
      const existing = byName.get(skill.name);
      if (!existing || (existing.isPointer && !skill.isPointer)) byName.set(skill.name, skill);
    }
  }

  const skills = [...byName.values()].map((skill) => {
    if (skill.isPointer && skill.target && fs.existsSync(skill.target)) {
      const real = readSkill(skill.target, skill.agent);
      if (real) return { ...real, isPointer: false };
    }
    return skill;
  });

  skills.sort((a, b) => a.name.localeCompare(b.name));
  return { skills, roots: roots.map((root) => root.dir) };
}

module.exports = { scanSkills, extractTriggers };






