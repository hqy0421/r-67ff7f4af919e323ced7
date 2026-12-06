import { InvalidProject, venueIndex } from '../venue/model.js';
import { composeFace, clashFaceSvg, escapeMarkup, faceSvg } from './layout.js';
import { editionSummary, parseMoment, resolveFaceAt } from '../venue/schedule.js';

export const formats = Object.freeze({
  a4: { name: 'A4', width: 210, height: 297 },
  a3: { name: 'A3', width: 297, height: 420 },
  a2: { name: 'A2', width: 420, height: 594 },
  a1: { name: 'A1', width: 594, height: 841 },
  a0: { name: 'A0', width: 841, height: 1189 },
});

function paper(model) {
  const { format, orientation, offset } = model;
  if (!Object.hasOwn(formats, format) || !['portrait', 'landscape'].includes(orientation) ||
      !Number.isFinite(offset) || offset < 4 || offset > 45) {
    throw new InvalidProject('选择支持的用纸尺寸、方向及 4–45 mm 的安全留白。');
  }
  const sheet = formats[format];
  const { width, height } = orientation === 'portrait' ? sheet : { width: sheet.height, height: sheet.width };
  return { name: sheet.name, width, height, offset, innerW: width - 2 * offset, innerH: height - 2 * offset - 18 };
}

function selections(project, items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw new InvalidProject('请选择需要出片的标牌面。');
  const signs = new Map(project.signs.map(sign => [sign.id, sign]));
  const added = new Set();
  return items.map(item => {
    if (!item || !signs.has(item.id) || !['A', 'B'].includes(item.side) ||
        !Number.isInteger(item.copies) || item.copies < 1 || item.copies > 3) {
      throw new InvalidProject('每条出片请求必须是有效牌面，份数限于 1–3。');
    }
    const key = item.id + '/' + item.side;
    if (added.has(key)) throw new InvalidProject(key + ' 被重复选入出片单。');
    added.add(key);
    return { sign: signs.get(item.id), side: item.side, copies: item.copies };
  });
}

function assess(layout, sheet) {
  const problems = [];
  if (layout.width > sheet.innerW) problems.push('整面宽度超出纸张的可印宽度。');
  if (layout.height > sheet.innerH) problems.push('整面高度超出纸张的可印高度。');
  for (const row of layout.rows) {
    if (row.violations.length) {
      const labels = { 'zh-width': '中文超宽', 'en-width': '英文超宽', 'bottom-margin': '侵入底部边距' };
      problems.push(row.copy.zh + '：' + row.violations.map(key => labels[key]).join('、'));
    }
  }
  return problems;
}

export function arrangePlateBatch(project, model) {
  if (!model || typeof model !== 'object') throw new InvalidProject('缺少用纸与牌面选择。');
  const sheet = paper(model);
  const momentInput = model.moment ?? model.time ?? null;
  const timing = parseMoment(momentInput);
  const points = venueIndex(project).points;
  const plates = selections(project, model.items);
  let pages = 0;
  const checked = plates.map(entry => {
    const resolved = resolveFaceAt(project, entry.sign.id, entry.side, momentInput);
    const edition = editionSummary(resolved);
    let layout;
    let warnings;
    const notes = [];
    let svg;
    if (resolved.kind === 'clash') {
      // 同一时刻两份借用安排都有效：无法决定出哪一版，按未通过处理并并列两份安排。
      layout = composeFace(entry.sign, entry.side, points);
      warnings = resolved.arrangements.map(item =>
        '该时刻同一面有两份借用安排同时有效：《' + item.title + '》（' + item.windowText + '），请先确认出片版本。');
      svg = clashFaceSvg(entry.sign, entry.side, resolved.arrangements);
    } else {
      layout = composeFace(entry.sign, entry.side, points, resolved.face);
      warnings = assess(layout, sheet);
      if (edition.kind === 'borrow') {
        notes.push('按选定时刻出片：借用版《' + edition.title + '》；' + edition.windowText +
          '。装牌单请同时注明取下时间。');
      }
      svg = faceSvg(layout);
    }
    const start = warnings.length ? null : pages + 1;
    if (start !== null) pages += entry.copies;
    return { id: entry.sign.id, station: points.get(entry.sign.point).zh, side: entry.side,
      width: layout.width, height: layout.height, area: layout.width * layout.height / 1_000_000,
      copies: entry.copies, warnings, notes, edition, clash: resolved.kind === 'clash', svg,
      firstPage: start, lastPage: start === null ? null : pages };
  });
  return { project: project.name, sheet, pages, plates: checked,
    moment: timing ? timing.text : null,
    blocked: checked.filter(row => row.warnings.length).length,
    area: checked.filter(row => row.firstPage !== null).reduce((space, row) => space + row.area * row.copies, 0) };
}

function page(row, copy, number) {
  const heading = escapeMarkup(row.id + ' / ' + row.side + ' 面 · ' + row.station);
  const details = '第 ' + number + ' 页 · 第 ' + copy + '/' + row.copies + ' 份 · ' +
    row.width + ' × ' + row.height + ' mm';
  let editionNote = '';
  if (row.edition?.kind === 'borrow') {
    editionNote = '<p class="edition-note">时刻有效版 · 借用版《' + escapeMarkup(row.edition.title) +
      '》。' + escapeMarkup(row.edition.windowText) + '；装牌单请同时注明取下时间。</p>';
  } else if (row.edition?.kind === 'clash') {
    editionNote = '<p class="edition-note clash">同一时刻两份借用安排重叠：' +
      row.edition.arrangements.map(item => '《' + escapeMarkup(item.title) + '》').join('、') + '</p>';
  }
  return '<section data-page="' + number + '"><header><h2>' + heading + '</h2><p>' + details +
    '</p>' + editionNote + '</header><div class="plate">' + row.svg + '</div></section>';
}

export function batchSheet(result, revision) {
  if (result.blocked || !result.pages) throw new InvalidProject('出片单尚有未通过的牌面。');
  const { sheet } = result;
  const pages = [];
  for (const row of result.plates) {
    for (let count = 1; count <= row.copies; count++) pages.push(page(row, count, row.firstPage + count - 1));
  }
  const size = sheet.width + 'mm ' + sheet.height + 'mm';
  const momentLine = result.moment
    ? '<p class="moment-line">出片时刻：' + escapeMarkup(result.moment) + ' · 各面按该时刻的有效版放样</p>'
    : '<p class="moment-line">未选定时刻 · 按常设版放样</p>';
  const style = '@page{size:' + size + ';margin:0}body{margin:0;color:#183e3e;font:12px system-ui,sans-serif}' +
    'section{box-sizing:border-box;width:' + sheet.width + 'mm;height:' + sheet.height + 'mm;padding:' + sheet.offset +
    'mm;break-after:page}section:last-child{break-after:auto}header{min-height:18mm}h2,p{margin:0 0 2mm}' +
    'svg{display:block}.plate{print-color-adjust:exact;-webkit-print-color-adjust:exact}' +
    '.edition-note{font-size:9.5px;color:#7a4a12;background:#f6e3c2;border-radius:3px;padding:2px 5px}' +
    '.edition-note.clash{color:#7c2d1d;background:#f3d2c8}' +
    '.moment-line{font-weight:700;margin:2mm 0}' +
    '@media screen{body{background:#e6ebe5}section{margin:8px auto;background:white}}';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' +
    escapeMarkup(result.project + ' · R' + revision + ' 车间出片单') + '</title><style>' + style + '</style><body>' +
    momentLine + pages.join('') + '</body></html>';
}
