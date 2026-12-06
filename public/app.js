import { openWorkshop } from './workshop.js';

const byId = id => document.getElementById(id);
const atlas = 'http://www.w3.org/2000/svg';
const sides = ['A', 'B'];
const arrows = { left: '←', straight: '↑', right: '→', back: '↓' };
const outcomes = {
  arrived: '到达目标', unmarked: '起读点没有这条指示', broken: '缺少下一段指示',
  'wrong-door': '指到别的房间', loop: '形成循环', conflict: '同一来路得到不同指向'
};
const issueText = {
  'zh-width': '中文超宽', 'en-width': '英文超宽', 'bottom-margin': '行侵入底部边距'
};

const state = {
  revision: 0, project: null, sign: null, side: 'A', checked: null, trace: null, focus: null,
  changes: 0, savedChanges: 0, busy: false
};

function node(tag, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function svgNode(tag, attrs, contents = '') {
  const element = document.createElementNS(atlas, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  element.textContent = contents;
  return element;
}

function button(text, action) {
  const element = node('button', text);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function control(label, field) {
  const wrapper = node('label', label);
  wrapper.append(field);
  return wrapper;
}

function menu(entries, selected) {
  const select = node('select');
  setOptions(select, entries, selected);
  return select;
}

function setOptions(select, entries, selected) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
  if (entries.some(([value]) => value === selected)) select.value = selected;
}

function input(type, value, options, action) {
  const field = node('input');
  field.type = type;
  field.value = value;
  Object.assign(field, options);
  field.addEventListener('input', () => action(type === 'number' ? field.valueAsNumber : field.value));
  return field;
}

function pointList() {
  return state.project.points.map(point => [point.id, point.zh]);
}

function pointName(id) {
  return state.project.points.find(point => point.id === id)?.zh ?? id;
}

function neighborsOf(at) {
  return state.project.edges.filter(edge => edge.includes(at)).map(edge => edge.find(id => id !== at));
}

function activeSign() {
  return state.project.signs.find(sign => sign.id === state.sign);
}

function notify(message = '', problem = false) {
  byId('notice').textContent = message;
  byId('notice').dataset.error = problem;
}

async function request(url, method = 'GET', payload) {
  const settings = { method };
  if (payload !== undefined) {
    settings.body = JSON.stringify(payload);
    settings.headers = { 'content-type': 'application/json' };
  }
  const response = await fetch(url, settings);
  if (!response.ok) {
    const result = await response.json();
    throw new Error(result.error);
  }
  return response;
}

function updateControls() {
  const dirty = state.changes !== state.savedChanges;
  if (state.project) byId('revision').textContent = '现场版 R' + state.revision + (dirty ? ' · 工作稿有修改' : ' · 已同步');
  for (const id of ['save', 'download', 'inspect', 'trace-button', 'reload']) {
    byId(id).disabled = state.busy || (!state.project && id !== 'reload') || (id === 'download' && dirty);
  }
}

async function action(work) {
  if (state.busy) return;
  state.busy = true;
  notify();
  updateControls();
  try {
    await work();
  } catch (error) {
    notify(error.message, true);
  } finally {
    state.busy = false;
    updateControls();
  }
}

function edited() {
  state.changes++;
  state.checked = null;
  state.trace = null;
  state.focus = null;
  updateControls();
  renderResults();
}

function renderMap() {
  const svg = svgNode('svg', { viewBox: '0 0 640 320', role: 'img', 'aria-label': '场馆通道与标牌位置' });
  const pointMap = new Map(state.project.points.map(point => [point.id, point]));
  const x = point => 30 + point.x * 5.8;
  const y = point => 18 + point.y * 2.8;
  for (const [a, b] of state.project.edges) {
    const start = pointMap.get(a);
    const end = pointMap.get(b);
    svg.append(svgNode('line', { x1: x(start), x2: x(end), y1: y(start), y2: y(end) }));
  }
  for (const point of state.project.points) {
    const mounted = state.project.signs.find(sign => sign.point === point.id);
    const selected = activeSign().point === point.id;
    const group = svgNode('g', { class: (mounted ? 'mounted' : '') + (selected ? ' selected' : '') });
    group.append(svgNode('circle', { cx: x(point), cy: y(point), r: mounted ? 8 : 5 }),
      svgNode('text', { x: x(point), y: y(point) + 25 }, point.zh));
    if (mounted) {
      group.style.cursor = 'pointer';
      group.append(svgNode('title', {}, mounted.id));
      group.addEventListener('click', () => selectSign(mounted.id));
    }
    svg.append(group);
  }
  byId('floor-count').textContent = state.project.signs.length + ' 块标牌';
  byId('floor-map').replaceChildren(svg);
  byId('choices').replaceChildren(...state.project.signs.map(sign => {
    const tab = button(sign.id, () => selectSign(sign.id));
    tab.setAttribute('aria-pressed', String(sign.id === state.sign));
    return tab;
  }));
}

function selectSign(id, side = 'A', focus = null) {
  state.sign = id;
  state.side = side;
  state.focus = focus;
  renderMap();
  renderEditor();
  renderProofs();
}

function renderLine(sign, side, row, index) {
  const face = sign.faces[side];
  const line = node('li');
  line.className = 'line';
  line.dataset.row = row.id;
  line.dataset.focus = String(state.focus === row.id);
  const first = node('div');
  first.className = 'line-grid';
  const second = node('div');
  second.className = 'copy-grid';
  const to = menu(pointList(), row.to);
  const exits = Object.entries(face.exits).map(([arrow, next]) => [arrow, arrows[arrow] + ' ' + pointName(next)]);
  if (!Object.hasOwn(face.exits, row.arrow)) exits.unshift([row.arrow, arrows[row.arrow] + ' 未配置出口']);
  const direction = menu(exits, row.arrow);
  const point = () => state.project.points.find(item => item.id === row.to);
  const cn = input('text', row.copyZh, { maxLength: 96, placeholder: point().zh }, value => {
    row.copyZh = value;
    edited();
  });
  const en = input('text', row.copyEn, { maxLength: 96, placeholder: point().en }, value => {
    row.copyEn = value;
    edited();
  });
  to.addEventListener('change', () => {
    row.to = to.value;
    cn.placeholder = point().zh;
    en.placeholder = point().en;
    edited();
  });
  direction.addEventListener('change', () => {
    row.arrow = direction.value;
    edited();
  });
  const meters = input('number', row.distance, { min: 0, max: 9999, step: 1 }, value => {
    row.distance = value;
    edited();
  });
  const remove = button('移除', () => {
    face.rows.splice(index, 1);
    edited();
    renderEditor();
  });
  remove.setAttribute('aria-label', '移除第 ' + (index + 1) + ' 行');
  first.append(control('目标房间', to), control('箭头与出口', direction), control('标示距离 (m)', meters), remove);
  second.append(control('中文印字', cn), control('English copy', en));
  line.append(first, second);
  return line;
}

function renderMounting(sign, side) {
  const face = sign.faces[side];
  const channels = neighborsOf(sign.point);
  const details = node('details');
  details.className = 'mounting';
  details.append(node('summary', '调整来路和箭头出口'));
  const approaches = node('div');
  approaches.className = 'dimensions';
  for (const from of channels) {
    const current = sides.find(item => sign.faces[item].approaches.includes(from)) ?? '';
    const field = menu([['', '不读这块牌'], ['A', '读 A 面'], ['B', '读 B 面']], current);
    field.addEventListener('change', () => {
      for (const item of sides) {
        const values = sign.faces[item].approaches.filter(id => id !== from);
        if (field.value === item) values.push(from);
        sign.faces[item].approaches = values;
      }
      byId('readers').textContent = describeApproaches(face);
      edited();
    });
    approaches.append(control(pointName(from) + '来', field));
  }
  const exits = node('div');
  exits.className = 'dimensions';
  for (const [arrow, glyph] of Object.entries(arrows)) {
    const field = menu([['', '不使用'], ...channels.map(next => [next, pointName(next)])], face.exits[arrow] ?? '');
    field.addEventListener('change', () => {
      if (field.value) face.exits[arrow] = field.value;
      else delete face.exits[arrow];
      edited();
      renderEditor(true);
      byId('exit-' + arrow).focus();
    });
    field.id = 'exit-' + arrow;
    exits.append(control(side + ' 面 ' + glyph + ' 出口', field));
  }
  details.append(approaches, exits);
  return details;
}

function describeApproaches(face) {
  return '读牌来路 · ' + (face.approaches.map(pointName).join('、') || '尚无来路');
}

function renderEditor(mountingOpen = false) {
  const sign = activeSign();
  const side = state.side;
  const face = sign.faces[side];
  byId('editor-point').textContent = sign.id + ' · ' + pointName(sign.point);

  const dimensions = node('div');
  dimensions.className = 'dimensions';
  for (const [key, label, min, max] of [
    ['width', '牌宽 (mm)', 120, 1500], ['height', '牌高 (mm)', 48, 900],
    ['gap', '行间净距 (mm)', 0, 40], ['margin', '外边距 (mm)', 4, 60]
  ]) {
    dimensions.append(control(label, input('number', sign[key], { min, max, step: 'any' }, value => {
      sign[key] = value;
      edited();
    })));
  }

  const faces = node('div');
  faces.className = 'faces';
  for (const item of sides) {
    const tab = button(item + ' 面', () => {
      state.side = item;
      state.focus = null;
      renderEditor();
    });
    tab.setAttribute('aria-pressed', String(item === side));
    faces.append(tab);
  }
  const approaches = node('p', describeApproaches(face));
  approaches.id = 'readers';
  approaches.className = 'link-path';
  const mounting = renderMounting(sign, side);
  mounting.open = mountingOpen;
  const rows = node('ol');
  rows.className = 'lines';
  rows.append(...face.rows.map((row, index) => renderLine(sign, side, row, index)));
  const add = button('添加指示行', () => {
    let number = 1;
    while (face.rows.some(row => row.id === 'row-' + number)) number++;
    face.rows.push({ id: 'row-' + number, to: state.project.points[0].id,
      arrow: Object.keys(face.exits)[0], distance: 0, copyZh: '', copyEn: '' });
    edited();
    renderEditor();
  });
  add.disabled = face.rows.length >= 16 || !Object.keys(face.exits).length;
  byId('editor').replaceChildren(dimensions, faces, approaches, mounting, rows, add);
}

function renderProofs() {
  byId('proof-status').textContent = state.checked ? '当前工作稿 · 版面单位 mm' : '重算工作稿后可查看两面印版与导向结果。';
  byId('proofs').replaceChildren();
  for (const face of state.checked?.proofs.filter(item => item.signId === state.sign) ?? []) {
    const figure = node('figure');
    figure.className = 'proof';
    figure.append(node('figcaption', face.signId + ' / ' + face.side + ' 面 · ' + face.width + ' × ' + face.height + ' mm'));
    // The server renders this SVG with all project text XML-escaped.
    figure.insertAdjacentHTML('beforeend', face.svg);
    for (const row of face.rows) {
      if (row.violations.length) {
        const error = node('p', row.copy.zh + ' · ' + row.violations.map(code => issueText[code]).join('、'));
        error.className = 'issue';
        figure.append(error);
      }
    }
    byId('proofs').append(figure);
  }
}

function traceLabel(trace) {
  return (outcomes[trace.status] ?? trace.status) + ' · ' + pointName(trace.stop.at);
}

function renderTrace() {
  const host = byId('trace');
  host.replaceChildren();
  if (!state.trace) return;
  host.append(node('strong', traceLabel(state.trace)));
  const steps = node('ol');
  for (const step of [...state.trace.steps, ...state.trace.alternatives]) {
    const fragment = step.signId + ' / ' + step.side + ' 面 · ' + pointName(step.from) + ' 来 · ' +
      step.copy.zh + ' / ' + step.copy.en + ' ' + arrows[step.arrow] + ' ' + step.distance + ' m → ' + pointName(step.next);
    steps.append(node('li', fragment));
  }
  host.append(steps);
}

function renderResults() {
  if (state.focus === null) {
    for (const row of byId('editor').querySelectorAll('[data-focus="true"]')) row.dataset.focus = 'false';
  }
  renderProofs();
  renderTrace();
  const audit = state.checked?.audit;
  byId('audit-count').textContent = audit ? audit.complete + ' / ' + audit.inspected + ' 条到达' : '';
  byId('findings').replaceChildren();
  for (const finding of audit?.findings ?? []) {
    const item = node('li');
    item.append(button(pointName(finding.start.from) + ' → ' + pointName(finding.start.to) + ' · ' +
      traceLabel(finding), () => {
      const { at, from, to } = finding.start;
      byId('trace-at').value = at;
      setApproaches(from);
      byId('trace-to').value = to;
      state.trace = finding;
      renderTrace();
      if (finding.focus) {
        selectSign(finding.focus.signId, finding.focus.side, finding.focus.rowId);
        byId('editor').querySelector('[data-focus="true"] select')?.focus();
      }
    }));
    byId('findings').append(item);
  }
}

function setApproaches(selected) {
  const at = byId('trace-at').value;
  const neighbors = neighborsOf(at);
  setOptions(byId('trace-from'), neighbors.map(id => [id, pointName(id)]), selected);
}

async function inspect(start = null) {
  const version = state.changes;
  const response = await request('/api/inspect', 'POST', { project: state.project, start });
  const result = await response.json();
  if (version !== state.changes) {
    notify('工作稿在核对期间有变化，请重新计算。');
    return;
  }
  state.checked = result;
  state.trace = result.trace;
  renderResults();
}

async function openProject() {
  const response = await request('/api/project');
  const snapshot = await response.json();
  state.project = snapshot.project;
  state.revision = snapshot.revision;
  state.changes = 0;
  state.savedChanges = 0;
  state.checked = null;
  state.trace = null;
  state.focus = null;
  byId('project-title').textContent = state.project.name;
  const first = state.project.signs[0];
  setOptions(byId('trace-at'), pointList().filter(([id]) => state.project.edges.some(edge => edge.includes(id))), first.point);
  setApproaches(first.faces.A.approaches[0]);
  setOptions(byId('trace-to'), pointList(), first.faces.A.rows[0]?.to);
  selectSign(first.id);
  renderResults();
  await inspect();
}

byId('trace-at').addEventListener('change', () => setApproaches());
byId('trace-form').addEventListener('submit', event => {
  event.preventDefault();
  action(() => inspect({ at: byId('trace-at').value, from: byId('trace-from').value, to: byId('trace-to').value }));
});
byId('inspect').addEventListener('click', () => action(() => inspect()));
byId('reload').addEventListener('click', () => {
  if (state.changes !== state.savedChanges && !window.confirm('重新打开会丢弃未保存的工作稿。继续吗？')) return;
  action(openProject);
});
byId('save').addEventListener('click', () => action(async () => {
  const version = state.changes;
  const response = await request('/api/project', 'PUT', { revision: state.revision, project: state.project });
  const snapshot = await response.json();
  state.revision = snapshot.revision;
  state.savedChanges = version;
  notify('已保存现场版 R' + state.revision + (state.changes === version ? '。' : '。稍后编辑的内容仍在工作稿中。'));
  if (version === state.changes) await inspect();
}));
byId('download').addEventListener('click', () => action(async () => {
  const response = await request('/proof.html?revision=' + state.revision);
  const file = URL.createObjectURL(await response.blob());
  const anchor = node('a');
  anchor.href = file;
  anchor.download = 'signsplit-r' + state.revision + '.html';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(file), 1000);
}));
openWorkshop(() => state.project ? {
  project: state.project, revision: state.revision, dirty: state.changes !== state.savedChanges,
  jump(sign, side, row = null) {
    selectSign(sign, side, row);
    byId('editor-heading').scrollIntoView({ block: 'center' });
  },
} : null);
action(openProject);

