import { showPatrol } from './patrol.js';
import { showPrintBatch } from './print-batch.js';
import { showTickets } from './tickets.js';
import { showOverview } from './plate-review.js';
import { showFixtures } from './fixtures.js';
import { showLocationTags } from './location-tags.js';
import { showBorrows } from './borrows.js';

export function tag(name, content = null, attributes = {}) {
  const item = document.createElement(name);
  if (content !== null) item.textContent = content;
  for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
  return item;
}

export function button(text, onClick, css = '') {
  const node = tag('button', text, { type: 'button', class: css });
  node.addEventListener('click', onClick);
  return node;
}

export function note(node, content, error = false) {
  node.textContent = content;
  node.dataset.error = String(error);
}

export function textInput(value, type = 'text', attributes = {}) {
  const element = tag('input', null, { type, ...attributes });
  element.value = value ?? '';
  return element;
}

// datetime-local 使用本地墙上时间，格式 YYYY-MM-DDTHH:mm（与服务端 parseMoment 对齐）。
export function localDateTimeValue(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

export function menu(options, picked) {
  const select = tag('select');
  setOptions(select, options, picked);
  return select;
}

export function setOptions(select, options, picked) {
  select.replaceChildren(...options.map(([id, title]) => new Option(title, id, false, String(id) === String(picked))));
  select.disabled = !options.length;
}

export function label(title, field) {
  const wrap = tag('label', title);
  wrap.append(field);
  return wrap;
}

export function statement(title, content) {
  const node = tag('div', null, { class: 'studio-stat' });
  node.append(tag('span', title), tag('strong', content));
  return node;
}

export function flex(...elements) {
  const node = tag('div', null, { class: 'workshop-controls' });
  node.append(...elements);
  return node;
}

export function table(labels, data) {
  const wrapper = tag('div', null, { class: 'workshop-table' });
  const contents = tag('table');
  const header = contents.createTHead().insertRow();
  for (const title of labels) header.append(tag('th', title, { scope: 'col' }));
  const body = contents.createTBody();
  for (const row of data) {
    const tr = body.insertRow();
    for (const item of row) {
      const field = tr.insertCell();
      if (item instanceof Node) field.append(item);
      else field.textContent = item ?? '—';
    }
  }
  wrapper.append(contents);
  return wrapper;
}

export function pane(dialog, title, description) {
  const heading = tag('div', null, { class: 'workshop-title' });
  const details = tag('div');
  details.append(tag('h2', title), tag('p', description));
  heading.append(details, button('关闭', () => dialog.close()));
  dialog.setAttribute('aria-label', title);
  dialog.replaceChildren(heading);
}

export async function api(path, method = 'GET', body, output = 'json') {
  const args = { method };
  if (body !== undefined) {
    args.body = JSON.stringify(body);
    args.headers = { 'Content-Type': 'application/json' };
  }
  const response = await fetch(path, args);
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const issue = new Error(details.error ?? '请求失败 ' + response.status);
    issue.status = response.status;
    throw issue;
  }
  return response[output]();
}

export function download(data, file) {
  const anchor = tag('a', null, { href: URL.createObjectURL(data), download: file });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1500);
}

export function renderSvg(host, source) {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  host.replaceChildren(document.importNode(parsed.documentElement, true));
}

export function display(value, decimals = 2) {
  return value === null || value === undefined ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: decimals });
}

export function card() {
  return tag('section', null, { class: 'workshop-card' });
}

export function empty(message) {
  return tag('p', message, { class: 'workshop-empty' });
}

export function optionLabel(sign, sites) {
  return sign.id + ' · ' + (sites.get(sign.point)?.zh ?? sign.point);
}

export function openWorkshop(read) {
  const dialog = document.getElementById('workshop');
  const tools = { patrol: showPatrol, batch: showPrintBatch, tickets: showTickets, 'plate-review': showOverview,
    fixture: showFixtures, tags: showLocationTags, borrows: showBorrows };
  for (const control of document.querySelectorAll('[data-tool]')) {
    control.addEventListener('click', () => {
      const context = read();
      if (!context) return;
      tools[control.dataset.tool](dialog, context);
      dialog.showModal();
    });
  }
  return {
    openTool(name) {
      document.querySelector('[data-tool="' + name + '"]')?.click();
    }
  };
}
