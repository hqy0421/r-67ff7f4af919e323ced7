import { escapeMarkup as markup } from '../proof/layout.js';
import { InvalidProject } from '../venue/model.js';
import { planPatrol } from './patrol.js';

function text(value, name, max, required = true) {
  if (typeof value !== 'string' || required && !value.trim() || value.length > max ||
    /[\u0000-\u001f]/u.test(value)) throw new InvalidProject(name + '填写不正确。');
  return value.trim();
}

function details(input, plan) {
  if (!input || !Array.isArray(input.supplies) || input.supplies.length > 8) {
    throw new InvalidProject('填写本班巡检计划与随身物件。');
  }
  const date = text(input.date, '巡检日期', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new InvalidProject('巡检日期格式无效。');
  const parsed = new Date(date + 'T00:00:00.000Z');
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) throw new InvalidProject('不存在该巡检日期。');
  const lead = text(input.lead, '当班巡检员', 55);
  const notes = text(input.notes, '联络提示', 180, false);
  const validSites = new Set(plan.stations.map(item => item.point));
  const instructions = new Map();
  if (!Array.isArray(input.instructions) || input.instructions.length > validSites.size) {
    throw new InvalidProject('巡检点记录超过计划。');
  }
  for (const row of input.instructions) {
    if (!row || !validSites.has(row.id) || instructions.has(row.id)) throw new InvalidProject('巡检点备注重复或找不到。');
    instructions.set(row.id, text(row.note, '巡检点备注', 140, false));
  }
  const supplies = input.supplies.map(item => text(item, '随身物件', 35)).filter((item, index, values) => values.indexOf(item) === index);
  return { date, lead, notes, instructions, supplies };
}

function line(x1, y1, x2, y2, type) {
  return '<line x1="' + x1 + '" x2="' + x2 + '" y1="' + y1 + '" y2="' + y2 + '" class="' + type + '"/>';
}

function map(plan) {
  const points = new Map(plan.map.vertices.map(point => [point.id, point]));
  const list = [];
  for (const edge of plan.map.edges) {
    const left = points.get(edge.a), right = points.get(edge.b);
    list.push(line(left.x, left.y, right.x, right.y, edge.blocked ? 'blocked' : edge.used ? 'used' : 'spare'));
  }
  const marked = new Map(plan.stations.map(row => [row.point, row.number]));
  for (const point of plan.map.vertices) {
    const emphasis = marked.has(point.id);
    const label = emphasis ? marked.get(point.id) + ' ' + point.zh : point.zh;
    list.push('<g><circle cx="' + point.x + '" cy="' + point.y + '" r="' + (emphasis ? 2 : 1.35) +
      '" class="' + (emphasis ? 'stop' : 'passing') + '"/><text x="' + point.x + '" y="' + (point.y + 5) +
      '" text-anchor="middle">' + markup(label) + '</text></g>');
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -7 110 117" role="img" aria-label="巡检路径">' + list.join('') + '</svg>';
}

function stationCards(stations, instructions) {
  return stations.map(row => {
    const id = row.number + ' · ' + row.name;
    const note = instructions.get(row.point);
    const items = row.signs.length ? '标牌 ' + row.signs.join(' / ') : '现场点位';
    return '<li><strong>' + markup(id) + '</strong><p>' + markup(items) +
      '</p>' + (note ? '<p>' + markup(note) + '</p>' : '') +
      '<div class="pencil">签记与时间</div></li>';
  }).join('');
}

function paths(legs, indexed) {
  return legs.map(row => {
    const path = row.path.map(id => indexed.get(id)?.zh).join(' → ');
    return '<li><strong>' + markup(row.fromName) + ' → ' + markup(row.toName) + '</strong>' +
      '<p>' + markup(path) + ' · ' + row.hops + ' 段通道</p></li>';
  }).join('');
}

export function patrolSheet(project, request, info) {
  const plan = planPatrol(project, request);
  if (plan.blocked.length) throw new InvalidProject('路线仍有不可达路段，不能生成当班巡检单。');
  const report = details(info, plan);
  const sites = new Map(project.points.map(point => [point.id, point]));
  const checklist = report.supplies.map(item => '<li><span class="square"></span>' + markup(item) + '</li>').join('');
  const style = 'body{margin:12mm;color:#21483d;font:11pt system-ui,sans-serif}svg{display:block;width:125mm;max-width:100%;' +
    'background:#f1f2e7}.used{stroke:#356d50;stroke-width:.9}.spare{stroke:#b3beb2;stroke-width:.45}.blocked{' +
    'stroke:#a76435;stroke-width:.8;stroke-dasharray:2 1}.stop{fill:#995d39}.passing{fill:#a1baa9}' +
    'svg text{font-size:2.9px;fill:#294336}.square{display:inline-block;border:1px solid;width:3mm;height:3mm;margin:0 2mm 0 0}' +
    'ul{padding:0;list-style:none}h2,p{margin:2mm 0}.pencil{color:#62756b;border-bottom:1px solid;margin:3mm 0;min-height:8mm}' +
    'li{break-inside:avoid}section{margin-block:5mm}@media print{svg{print-color-adjust:exact;-webkit-print-color-adjust:exact}}';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>SignSplit 当班巡检单</title><style>' +
    style + '</style><h1>' + markup(project.name) + ' · 当班巡检单</h1><p>' +
    markup(report.date + ' · 巡检员 ' + report.lead) + ' · ' + plan.totalHops + ' 段通道</p><p>' +
    markup(report.notes) + '</p><section><h2>路线图</h2>' + map(plan) + '</section><section><h2>本班停靠</h2><ol>' +
    stationCards(plan.stations, report.instructions) + '</ol></section><section><h2>按段经过</h2><ol>' +
    paths(plan.legs, sites) + '</ol></section>' +
    (checklist ? '<section><h2>当班物件</h2><ul>' + checklist + '</ul></section>' : '') + '</html>';
}
