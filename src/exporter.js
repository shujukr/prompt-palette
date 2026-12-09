const fs = require('node:fs');
const path = require('node:path');

function slug(title) {
  return (
    String(title)
      .trim()
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'prompt'
  );
}

function frontmatter(prompt) {
  const description = prompt.body.split(/\r?\n/).find((l) => l.trim()) || prompt.title;
  return [
    '---',
    `description: ${JSON.stringify(description.slice(0, 120))}`,
    prompt.tags && prompt.tags.length ? `tags: ${JSON.stringify(prompt.tags)}` : null,
    '---',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

function writeCommands(dir, prompts) {
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  for (const prompt of prompts) {
    const file = path.join(dir, `${slug(prompt.title)}.md`);
    fs.writeFileSync(file, `${frontmatter(prompt)}${prompt.body.trim()}\n`, 'utf8');
    written.push(file);
  }
  return written;
}

function exportNative(rootDir, prompts, targets) {
  const result = {};
  if (targets.includes('cursor')) {
    result.cursor = writeCommands(path.join(rootDir, '.cursor', 'commands'), prompts);
  }
  if (targets.includes('claude')) {
    result.claude = writeCommands(path.join(rootDir, '.claude', 'commands'), prompts);
  }
  if (targets.includes('cline')) {
    result.cline = writeCommands(path.join(rootDir, '.clinerules', 'workflows'), prompts);
  }
  return result;
}

function exportJson(file, prompts) {
  fs.writeFileSync(file, JSON.stringify({ version: 1, prompts }, null, 2), 'utf8');
}

function exportMarkdown(file, prompts) {
  const lines = ['# 提示词库', ''];
  for (const prompt of prompts) {
    lines.push(`## ${prompt.title}`, '');
    if (prompt.tags && prompt.tags.length) lines.push(`标签: ${prompt.tags.join(', ')}`, '');
    lines.push('```text', prompt.body, '```', '');
  }
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

module.exports = { exportNative, exportJson, exportMarkdown, slug };
