const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  prompts: [],
  settings: {},
  info: {},
  view: 'search',
  query: '',
  group: '',
  active: 0,
  filtered: [],
  editing: null,
  dirty: false,
  mode: 'search',
  vars: null,
  skills: [],
  skillRoots: [],
  skillAgent: '',
  skillQuery: '',
  skillActive: 0,
  skillFiltered: [],
};

/* ---------- 工具 ---------- */

function score(text, query) {
  if (!query) return 1;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase().trim();
  if (!needle) return 1;

  let index = haystack.indexOf(needle);
  if (index >= 0) return 100 - index * 0.5 + (index === 0 ? 30 : 0);

  // 顺序匹配：crm -> code review
  let cursor = 0;
  let hits = 0;
  for (const ch of needle) {
    if (ch === ' ') continue;
    const found = haystack.indexOf(ch, cursor);
    if (found === -1) return 0;
    cursor = found + 1;
    hits++;
  }
  return 20 + hits;
}

function groupOf(prompt) {
  return prompt.group && prompt.group.trim() ? prompt.group.trim() : '未分组';
}

function allGroups() {
  const set = new Set();
  for (const prompt of state.prompts) set.add(groupOf(prompt));
  return [...set].sort((a, b) => (a === '未分组' ? 1 : b === '未分组' ? -1 : a.localeCompare(b)));
}

function preview(body) {
  return body.replace(/\s+/g, ' ').trim().slice(0, 110);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function toast(message, ms = 1600) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('is-on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('is-on'), ms);
}

function variableNames(body) {
  const names = [];
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let match;
  while ((match = re.exec(body))) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/* ---------- 数据 ---------- */

async function reload() {
  state.prompts = await window.api.list();
  state.settings = await window.api.settings();
  state.info = await window.api.info();
  render();
}

/* ---------- 渲染 ---------- */

function render() {
  renderFilters();
  renderResults();
  renderGroups();
  renderSettings();
}

/* ---------- 技能 ---------- */

async function loadSkills(force = false) {
  const result = await window.api.skills(force);
  state.skills = result.skills || [];
  state.skillRoots = result.roots || [];
  state.skillError = result.error || '';
  renderSkillFilters();
  renderSkills();
}

function skillAgents() {
  const set = new Set();
  for (const skill of state.skills) set.add(skill.agent || '未知');
  return [...set].sort();
}

function renderSkillFilters() {
  const el = $('#skill-filters');
  el.innerHTML = '';

  const all = document.createElement('button');
  all.className = `chip${state.skillAgent === '' ? ' is-active' : ''}`;
  all.textContent = `全部 ${state.skills.length}`;
  all.onclick = () => {
    state.skillAgent = '';
    state.skillActive = 0;
    renderSkillFilters();
    renderSkills();
  };
  el.appendChild(all);

  for (const agent of skillAgents()) {
    const count = state.skills.filter((skill) => skill.agent === agent).length;
    const chip = document.createElement('button');
    chip.className = `chip${state.skillAgent === agent ? ' is-active' : ''}`;
    chip.textContent = `${agent} ${count}`;
    chip.onclick = () => {
      state.skillAgent = state.skillAgent === agent ? '' : agent;
      state.skillActive = 0;
      renderSkillFilters();
      renderSkills();
    };
    el.appendChild(chip);
  }
}

function filteredSkills() {
  const pool = state.skillAgent ? state.skills.filter((skill) => skill.agent === state.skillAgent) : state.skills;
  const scored = pool
    .map((skill) => {
      const triggers = skill.triggers.join(' ');
      const name = skill.name.toLowerCase();
      const query = state.skillQuery.trim().toLowerCase();
      // 名称完全相等 > 名称前缀 > 其它匹配，避免 airtable-overview 压过 airtable-cli
      const nameBoost = !query ? 0 : name === query ? 500 : name.startsWith(query) ? 220 : 0;
      const s =
        nameBoost +
        score(`${skill.name} ${skill.agent}`, state.skillQuery) * 1.6 +
        score(triggers, state.skillQuery) +
        score(skill.description, state.skillQuery) * 0.4;
      return { skill, s };
    })
    .filter((row) => row.s > 0);

  scored.sort((a, b) => (state.skillQuery ? b.s - a.s : a.skill.name.localeCompare(b.skill.name)));
  return scored.map((row) => row.skill);
}

function renderSkills() {
  state.skillFiltered = filteredSkills();
  state.skillActive = Math.min(state.skillActive, Math.max(0, state.skillFiltered.length - 1));

  const el = $('#skill-results');
  el.innerHTML = '';
  $('#skill-count').textContent = state.skillFiltered.length ? `${state.skillFiltered.length} 个技能` : '';

  if (!state.skillFiltered.length) {
    el.innerHTML = `<div class="empty-state">${
      state.skillQuery ? '没有匹配的技能' : `没有扫描到 skill。检查这些目录是否存在：<br>${state.skillRoots.map(escapeHtml).join('<br>') || '—'}`
    }</div>`;
    return;
  }

  state.skillFiltered.forEach((skill, index) => {
    const item = document.createElement('div');
    item.className = `item skill-item${index === state.skillActive ? ' is-active' : ''}`;

    const triggers = skill.triggers.slice(0, 3);
    item.innerHTML = `
      <div class="main">
        <div class="title">
          <span>${escapeHtml(skill.name)}</span>
          <span class="badge agent">${escapeHtml(skill.agent || '未知')}</span>
          ${skill.triggers.length ? `<span class="badge">${skill.triggers.length} 触发</span>` : ''}
        </div>
        ${triggers.map((trigger) => `<div class="trigger"><span>${escapeHtml(trigger)}</span></div>`).join('')}
        <div class="desc">${escapeHtml(preview(skill.description || ''))}</div>
      </div>
      <div class="skill-actions">
        <button data-act="save" title="存为提示词（Ctrl+Enter）">存为提示词</button>
        <button data-act="open" title="打开 SKILL.md（Ctrl+O）">打开</button>
      </div>
    `;

    item.addEventListener('mousemove', (event) => {
      if (!event.movementX && !event.movementY) return;
      if (state.skillActive === index) return;
      state.skillActive = index;
      markSkillActive();
    });
    item.onclick = (event) => {
      const act = event.target && event.target.dataset && event.target.dataset.act;
      if (act === 'save') {
        event.stopPropagation();
        saveSkillAsPrompt(skill);
        return;
      }
      if (act === 'open') {
        event.stopPropagation();
        window.api.openSkill(skill.path);
        return;
      }
      insertSkillTrigger(index);
    };
    el.appendChild(item);
  });
  scrollSkillActiveIntoView();
}

function markSkillActive() {
  $$('#skill-results .skill-item').forEach((el, i) => el.classList.toggle('is-active', i === state.skillActive));
  scrollSkillActiveIntoView();
}

function scrollSkillActiveIntoView() {
  const active = $('#skill-results .skill-item.is-active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

/** 插入一句话把 skill 叫起来，比整段 description 更适合放进聊天框 */
function skillTriggerText(skill) {
  return `使用 ${skill.name} skill：${skill.triggers[0] || skill.description}`;
}

async function insertSkillTrigger(index) {
  const skill = state.skillFiltered[index];
  if (!skill) return;
  await doInsert(null, skillTriggerText(skill));
}

async function saveSkillAsPrompt(skill) {
  const result = await window.api.skillToPrompt(skill.name);
  if (result.ok) {
    await reload();
    toast('已存为提示词，分组「技能」');
  } else {
    toast('保存失败');
  }
}

function renderFilters() {
  const groups = allGroups();
  const el = $('#filters');
  el.innerHTML = '';

  const all = document.createElement('button');
  all.className = `chip${state.group === '' ? ' is-active' : ''}`;
  all.textContent = `全部 ${state.prompts.length}`;
  all.onclick = () => {
    state.group = '';
    state.active = 0;
    renderFilters();
    renderResults();
  };
  el.appendChild(all);

  for (const group of groups) {
    const count = state.prompts.filter((p) => groupOf(p) === group).length;
    const chip = document.createElement('button');
    chip.className = `chip${state.group === group ? ' is-active' : ''}`;
    chip.textContent = `${group} ${count}`;
    chip.onclick = () => {
      state.group = state.group === group ? '' : group;
      state.active = 0;
      renderFilters();
      renderResults();
    };
    el.appendChild(chip);
  }
}

function filteredPrompts() {
  const pool = state.group ? state.prompts.filter((p) => groupOf(p) === state.group) : state.prompts;
  const scored = pool
    .map((prompt) => ({
      prompt,
      s: score(`${prompt.title} ${prompt.tags.join(' ')} ${prompt.group}`, state.query) + score(prompt.body, state.query) * 0.35,
    }))
    .filter((row) => row.s > 0);

  scored.sort((a, b) => {
    if (a.prompt.pinned !== b.prompt.pinned) return a.prompt.pinned ? -1 : 1;
    if (state.query) return b.s - a.s;
    return (b.prompt.useCount || 0) - (a.prompt.useCount || 0) || String(b.prompt.updatedAt).localeCompare(String(a.prompt.updatedAt));
  });
  return scored.map((row) => row.prompt);
}

function renderResults() {
  state.filtered = filteredPrompts();
  state.active = Math.min(state.active, Math.max(0, state.filtered.length - 1));

  const el = $('#results');
  el.innerHTML = '';
  $('#count').textContent = state.filtered.length ? `${state.filtered.length} 条` : '';

  if (!state.filtered.length) {
    el.innerHTML = `<div class="empty-state">${
      state.query ? '没有匹配的提示词' : '还没有提示词。复制一段文字后按保存热键，或点“存剪贴板”。'
    }</div>`;
    return;
  }

  state.filtered.forEach((prompt, index) => {
    const item = document.createElement('div');
    item.className = `item${index === state.active ? ' is-active' : ''}`;
    const vars = variableNames(prompt.body);
    item.innerHTML = `
      <div class="pin">${prompt.pinned ? '●' : ''}</div>
      <div class="main">
        <div class="title">
          <span>${escapeHtml(prompt.title)}</span>
          ${prompt.group ? `<span class="badge">${escapeHtml(prompt.group)}</span>` : ''}
          ${vars.length ? `<span class="badge">${vars.length} 变量</span>` : ''}
        </div>
        <div class="preview">${escapeHtml(preview(prompt.body))}</div>
      </div>
      <div class="meta">${prompt.useCount ? `用 ${prompt.useCount} 次` : ''}</div>
    `;
    item.addEventListener('mousemove', (event) => {
      if (!event.movementX && !event.movementY) return;
      if (state.active === index) return;
      state.active = index;
      markActive();
    });
    item.onclick = () => insertAt(index);
    el.appendChild(item);
  });
  scrollActiveIntoView();
}

function markActive() {
  $$('#results .item').forEach((el, i) => el.classList.toggle('is-active', i === state.active));
  scrollActiveIntoView();
}

function scrollActiveIntoView() {
  const active = $('#results .item.is-active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function renderGroups() {
  const el = $('#groups');
  const options = $('#group-options');
  const groups = allGroups();
  el.innerHTML = '';
  options.innerHTML = '';

  for (const group of groups) {
    const button = document.createElement('button');
    button.className = `group-item${state.group === group ? ' is-active' : ''}`;
    button.innerHTML = `<span>${escapeHtml(group)}</span><span>${state.prompts.filter((p) => groupOf(p) === group).length}</span>`;
    button.onclick = () => {
      state.group = state.group === group ? '' : group;
      state.active = 0;
      renderFilters();
      renderResults();
      renderGroups();
    };
    el.appendChild(button);
  }

  for (const group of groups.filter((g) => g !== '未分组')) {
    const option = document.createElement('option');
    option.value = group;
    options.appendChild(option);
  }
}

function renderSettings() {
  const s = state.settings;
  $('#s-hotkey').value = s.hotkey || '';
  $('#s-save-hotkey').value = s.saveHotkey || '';
  $('#s-mode').value = s.insertMode || 'paste';
  $('#s-restore').checked = Boolean(s.restoreClipboard);
  $('#s-path').textContent = state.info.dataFile || '';
  $('#s-version').textContent = `v${state.info.version || ''} · helper ${state.info.helper ? '已就绪' : '缺失'}`;
}

/* ---------- 插入 ---------- */

async function insertAt(index) {
  const prompt = state.filtered[index];
  if (!prompt) return;

  const names = variableNames(prompt.body);
  if (names.length) {
    openVars(prompt, names);
    return;
  }
  await doInsert(prompt.id, prompt.body);
}

async function doInsert(id, text) {
  const result = await window.api.insert({ id, text });
  if (result.ok) {
    hidePanelUi();
    return;
  }
  if (result.focusFailed) {
    toast('已写入剪贴板，但没能切回原窗口，请手动 Ctrl+V');
  } else if (result.error === 'no-target') {
    toast('没找到目标窗口');
  } else {
    toast(`插入失败：${result.error || result.stderr || '未知错误'}`);
  }
}

function openVars(prompt, names) {
  state.vars = { prompt, names };
  const fields = $('#vars-fields');
  fields.innerHTML = '';
  $('#vars-hint').textContent = prompt.title;

  for (const name of names) {
    const label = document.createElement('label');
    label.innerHTML = `<span>${escapeHtml(name)}</span>`;
    const input = document.createElement('textarea');
    input.rows = 2;
    input.dataset.name = name;
    input.placeholder = name.includes('选中') ? '可点下方按钮读取当前选中内容' : '';
    label.appendChild(input);
    fields.appendChild(label);

    if (name.includes('选中')) {
      const grab = document.createElement('button');
      grab.type = 'button';
      grab.className = 'ghost';
      grab.textContent = '读取当前选中内容';
      grab.onclick = async () => {
        const res = await window.api.readSelection();
        if (res.copied) input.value = res.text;
        else toast('没有读到选中内容');
      };
      label.appendChild(grab);
    }
  }

  $('#vars-modal').hidden = false;
  fields.querySelector('textarea')?.focus();
}

function applyVars() {
  const { prompt, names } = state.vars || {};
  if (!prompt) return;
  let text = prompt.body;
  for (const name of names) {
    const input = $(`#vars-fields [data-name="${CSS.escape(name)}"]`);
    text = text.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(name)}\\s*\\}\\}`, 'g'), input ? input.value : '');
  }
  $('#vars-modal').hidden = true;
  state.vars = null;
  doInsert(prompt.id, text);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hidePanelUi() {
  window.api.hide();
}

/* ---------- 视图 ---------- */

function setView(view) {
  state.view = view;
  $$('.tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.view === view));
  $$('.view').forEach((el) => el.classList.toggle('is-active', el.id === `view-${view}`));
  if (view === 'search') setTimeout(() => $('#query').focus(), 30);
  if (view === 'skills') {
    if (!state.skills.length) loadSkills();
    setTimeout(() => $('#skill-query').focus(), 30);
  }
  if (view === 'manage' && !state.editing) {
    const first = state.prompts[0];
    if (first) openEditor(first);
  }
}

function openEditor(prompt) {
  state.editing = prompt;
  $('#editor-empty').hidden = true;
  $('#editor-form').hidden = false;
  $('#f-title').value = prompt.title;
  $('#f-group').value = prompt.group;
  $('#f-tags').value = prompt.tags.join(', ');
  $('#f-body').value = prompt.body;
  $('#f-pinned').checked = prompt.pinned;
  state.dirty = false;
}

function blankEditor() {
  state.editing = null;
  $('#editor-empty').hidden = true;
  $('#editor-form').hidden = false;
  $('#f-title').value = '';
  $('#f-group').value = state.group === '未分组' ? '' : state.group;
  $('#f-tags').value = '';
  $('#f-body').value = '';
  $('#f-pinned').checked = false;
  $('#f-title').focus();
}

async function saveEditor(event) {
  event.preventDefault();
  const payload = {
    title: $('#f-title').value,
    group: $('#f-group').value.trim(),
    tags: $('#f-tags').value.split(',').map((t) => t.trim()).filter(Boolean),
    body: $('#f-body').value,
    pinned: $('#f-pinned').checked,
  };
  if (!payload.body.trim()) {
    toast('正文不能为空');
    return;
  }
  if (state.editing) {
    await window.api.update(state.editing.id, payload);
  } else {
    const created = await window.api.create(payload);
    state.editing = created;
  }
  await reload();
  const savedId = state.editing && state.editing.id;
  state.editing = state.prompts.find((p) => p.id === savedId) || null;
  if (state.editing) openEditor(state.editing);
  toast('已保存');
}

/* ---------- 事件 ---------- */

function bind() {
  $('#query').addEventListener('input', (event) => {
    state.query = event.target.value;
    state.active = 0;
    renderResults();
  });

  $('#query').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      state.active = Math.min(state.active + 1, state.filtered.length - 1);
      markActive();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      state.active = Math.max(state.active - 1, 0);
      markActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.ctrlKey) {
        const prompt = state.filtered[state.active];
        if (prompt) {
          setView('manage');
          openEditor(prompt);
        }
        return;
      }
      insertAt(state.active);
    } else if (event.key === 'Escape') {
      hidePanelUi();
    }
  });

  $('#skill-query').addEventListener('input', (event) => {
    state.skillQuery = event.target.value;
    state.skillActive = 0;
    renderSkills();
  });

  $('#skill-query').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      state.skillActive = Math.min(state.skillActive + 1, state.skillFiltered.length - 1);
      markSkillActive();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      state.skillActive = Math.max(state.skillActive - 1, 0);
      markSkillActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const skill = state.skillFiltered[state.skillActive];
      if (!skill) return;
      if (event.ctrlKey) saveSkillAsPrompt(skill);
      else insertSkillTrigger(state.skillActive);
    } else if (event.key.toLowerCase() === 'o' && event.ctrlKey) {
      event.preventDefault();
      const skill = state.skillFiltered[state.skillActive];
      if (skill) window.api.openSkill(skill.path);
    } else if (event.key === 'Escape') {
      hidePanelUi();
    }
  });

  $('#skill-refresh').onclick = async () => {
    toast('正在扫描…', 800);
    await loadSkills(true);
    toast(`已找到 ${state.skills.length} 个技能`);
  };

  $$('.tab').forEach((tab) => {
    tab.onclick = () => setView(tab.dataset.view);
  });

  $('#close').onclick = hidePanelUi;
  $('#new-prompt').onclick = blankEditor;
  $('#editor-form').onsubmit = saveEditor;
  $('#duplicate-prompt').onclick = async () => {
    if (!state.editing) return;
    const created = await window.api.create({
      title: `${state.editing.title} 副本`,
      body: state.editing.body,
      group: state.editing.group,
      tags: state.editing.tags,
    });
    await reload();
    openEditor(created);
  };
  $('#delete-prompt').onclick = async () => {
    if (!state.editing) return;
    if (!confirm(`删除「${state.editing.title}」？`)) return;
    await window.api.remove(state.editing.id);
    state.editing = null;
    $('#editor-form').hidden = true;
    $('#editor-empty').hidden = false;
    await reload();
  };

  $('#new-from-clipboard').onclick = async () => {
    const result = await window.api.saveClipboard();
    if (!result.ok) {
      toast('剪贴板里没有文字');
      return;
    }
    await reload();
    setView('manage');
    openEditor(state.prompts.find((p) => p.id === result.prompt.id));
    toast('已保存，可直接改名');
  };

  $('#vars-cancel').onclick = () => {
    $('#vars-modal').hidden = true;
    state.vars = null;
  };
  $('#vars-insert').onclick = applyVars;

  $('#s-mode').onchange = async (event) => {
    state.settings = await window.api.updateSettings({ insertMode: event.target.value });
  };
  $('#s-restore').onchange = async (event) => {
    state.settings = await window.api.updateSettings({ restoreClipboard: event.target.checked });
  };

  for (const input of [$('#s-hotkey'), $('#s-save-hotkey')]) {
    input.onclick = () => captureHotkey(input, input.id === 's-hotkey' ? 'hotkey' : 'saveHotkey');
  }

  $('#open-data').onclick = () => window.api.open('data');
  $('#open-file').onclick = () => window.api.open('file');

  $$('[data-export-native]').forEach((button) => {
    button.onclick = async () => {
      const targets = button.dataset.exportNative.split(',');
      const result = await window.api.exportNative(targets);
      if (result.ok) toast(`已导出到 ${result.root}`);
    };
  });

  $$('[data-export-file]').forEach((button) => {
    button.onclick = async () => {
      const result = await window.api.exportFile(button.dataset.exportFile);
      if (result.ok) toast('导出完成');
    };
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#vars-modal').hidden) {
      $('#vars-modal').hidden = true;
      state.vars = null;
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape') hidePanelUi();
    if (state.view === 'search' && event.key === 'Tab') event.preventDefault();
  });
}

function captureHotkey(input, key) {
  input.classList.add('is-capturing');
  input.value = '按下组合键…';
  const parts = [];

  const onDown = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      cleanup();
      renderSettings();
      return;
    }
    const mods = [];
    if (event.ctrlKey) mods.push('Control');
    if (event.altKey) mods.push('Alt');
    if (event.shiftKey) mods.push('Shift');
    if (event.metaKey) mods.push('Super');

    const keyName = normalizeKey(event);
    if (!keyName) return;
    const accel = [...mods, keyName].join('+');
    parts[0] = accel;
    input.value = accel;
  };

  const onUp = async (event) => {
    event.preventDefault();
    if (!parts[0]) return;
    const accel = parts[0];
    cleanup();
    state.settings = await window.api.updateSettings({ [key]: accel });
    renderSettings();
    toast('热键已更新');
  };

  const cleanup = () => {
    input.classList.remove('is-capturing');
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp, true);
  };

  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
}

function normalizeKey(event) {
  const key = event.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return '';
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  if (/^F\d{1,2}$/.test(key)) return key;
  return { Escape: '', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }[key] || '';
}

/* ---------- 生命周期 ---------- */

window.api.onShow(async (payload) => {
  state.mode = payload.mode;
  state.query = '';
  state.active = 0;
  state.group = '';
  $('#query').value = '';
  $('#target').textContent = payload.target ? `${payload.target.process} · ${payload.target.title}`.slice(0, 60) : '未识别目标窗口';
  $('#target').title = payload.target ? `${payload.target.title} (${payload.target.class})` : '';

  await reload();

  if (payload.mode === 'save') {
    const text = (payload.clipboardText || '').trim();
    if (!text) {
      toast('剪贴板里没有文字');
      setView('manage');
      blankEditor();
      return;
    }
    const created = await window.api.create({ body: text });
    await reload();
    setView('manage');
    openEditor(state.prompts.find((p) => p.id === created.id));
    $('#f-title').focus();
    $('#f-title').select();
    toast('已保存，改名后按保存');
    return;
  }

  setView(['manage', 'skills', 'settings'].includes(payload.mode) ? payload.mode : 'search');
  setTimeout(() => {
    const input = $('#query');
    input.focus();
    input.select();
  }, 60);
});

window.api.onReset(() => {
  $('#vars-modal').hidden = true;
  state.vars = null;
});

bind();
reload().then(() => setView('search'));
