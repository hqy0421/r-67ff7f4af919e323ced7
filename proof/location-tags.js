import { escapeMarkup as escape } from './layout.js';
import { InvalidProject, venueIndex } from '../venue/model.js';

const paperSizes = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
};

function selection(project, wanted) {
  const { mounted, points } = venueIndex(project);
  const ids = new Set(project.signs.map(sign => sign.id));
  if (!Array.isArray(wanted) || !wanted.length || wanted.length > ids.size ||
      new Set(wanted).size !== wanted.length || wanted.some(id => !ids.has(id))) {
    throw new InvalidProject('选择至少一个不重复的牌号。');
  }
  const picked = new Set(wanted);
  const result = [];
  for (const [id, plates] of mounted) {
    const location = points.get(id);
    for (const plate of plates) {
      if (!picked.has(plate.id)) continue;
      result.push({ id: plate.id, zh: location.zh, en: location.en, width: plate.width, height: plate.height });
    }
  }
  return result.sort((a, b) => a.zh.localeCompare(b.zh, 'zh-CN') || a.id.localeCompare(b.id));
}

function model(value) {
  if (!value || !Object.hasOwn(paperSizes, value.paper) || typeof value.heading !== 'string' ||
      value.heading.length > 36 || /[\u0000-\u001f]/u.test(value.heading)) {
    throw new InvalidProject('选择支持的标签纸并填写单行批次名。');
  }
  if (![1, 2, 3, 4].includes(value.copies) || !Number.isInteger(value.omit) || value.omit < 0) {
    throw new InvalidProject('每牌可印 1 至 4 份，只能从首页跳过完整空格。');
  }
  return { paper: paperSizes[value.paper], heading: value.heading.trim() || '安装备件',
    copies: value.copies, omit: value.omit };
}

export function arrangeLocationTags(project, options) {
  const settings = model(options);
  const sources = selection(project, options.ids);
  const field = { width: 84, height: 40, margin: 9, gap: 4 };
  const columns = Math.floor((settings.paper.width - field.margin * 2 + field.gap) / (field.width + field.gap));
  const rows = Math.floor((settings.paper.height - field.margin * 2 + field.gap) / (field.height + field.gap));
  const capacity = columns * rows;
  if (settings.omit >= capacity) throw new InvalidProject('首页已用格数不能超过一页的总格数。');
  const pages = [];
  let next = settings.omit;
  for (const plate of sources) {
    for (let copy = 1; copy <= settings.copies; copy++) {
      const sheet = Math.floor(next / capacity);
      const position = next % capacity;
      const x = field.margin + position % columns * (field.width + field.gap);
      const y = field.margin + Math.floor(position / columns) * (field.height + field.gap);
      if (!pages[sheet]) pages[sheet] = [];
      pages[sheet].push({ ...plate, x, y, copy, number: position + 1 });
      next++;
    }
  }
  return { ...settings, field, pages, capacity, columns, rows, count: next - settings.omit };
}

function writeText(content, y, size, weight, room) {
  return '<text x="4" y="' + y + '" font-size="' + size + '" font-weight="' + weight +
    '" clip-path="url(#' + room + ')">' + escape(content) + '</text>';
}

function tag(details, label, format, page) {
  const { width, height } = format.field;
  const clip = 'tag-clip-' + page + '-' + details.number;
  return '<g data-slot="' + details.number + '" transform="translate(' + details.x + ' ' + details.y + ')">' +
    '<clipPath id="' + clip + '"><rect x="3" y="0" width="' + (width - 6) + '" height="' + (height - 2) + '"/></clipPath>' +
    '<rect width="' + width + '" height="' + height + '" rx="1.5" class="frame" fill="#fffef7" stroke="#385e51" stroke-width=".4"/>' +
    writeText(label, 7, 3.2, 600, clip) + writeText(details.id, 16, 7.4, 750, clip) +
    writeText(details.zh + ' / ' + details.en, 23, 3.6, 500, clip) +
    writeText(details.width + ' × ' + details.height + ' mm · 备件 ' + details.copy + '/' + format.copies, 31, 3.6, 500, clip) +
    '</g>';
}

export function locationTagPreview(assignment, page) {
  if (!Number.isSafeInteger(page) || page < 0 || !assignment.pages[page]) throw new InvalidProject('该标签纸页不存在。');
  const { width, height } = assignment.paper;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + 'mm" height="' + height +
    'mm" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="安装备件标签"><g fill="#233b34" font-family="sans-serif">' +
    assignment.pages[page].map(item => tag(item, assignment.heading, assignment, page)).join('') + '</g></svg>';
}

export function locationTags(assignment) {
  const { width, height } = assignment.paper;
  const sections = assignment.pages.map((_, page) => '<section>' + locationTagPreview(assignment, page) + '</section>').join('');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>SignSplit 安装标签</title><style>' +
    '@page{size:' + width + 'mm ' + height + 'mm;margin:0}body{margin:0}section{break-after:page}section:last-child{' +
    'break-after:auto}svg{display:block} @media screen{body{background:#d7e4da}section{' +
    'width:max-content;background:white;margin:8px auto}}</style><body>' + sections + '</body></html>';
}
