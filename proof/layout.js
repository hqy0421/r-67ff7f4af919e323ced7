import { ARROWS, SIDES, rowCopy, venueIndex } from '../venue/model.js';
import { arrangementWindowText, editionSummary, resolveFaceAt, scheduleOverview } from '../venue/schedule.js';

const ROW_HEIGHT = 29;
const ARROW_COLUMN = 27;
const NUMBER_COLUMN = 29;
const TEXT_PAD = 5;

export function escapeMarkup(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function measuredWidth(text, fontSize) {
  let units = 0;
  for (const char of text) {
    if (/\p{Mark}/u.test(char)) continue;
    if (/\s/u.test(char)) units += 0.37;
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}]/u.test(char)) units++;
    else if (/[Iilj.,']/u.test(char)) units += 0.32;
    else if (/[MW@%]/u.test(char)) units += 0.9;
    else units += 0.62;
  }
  return Math.ceil(units * fontSize * 10) / 10;
}

export function composeFace(sign, side, points, face = sign.faces[side]) {
  const usableWidth = sign.width - 2 * sign.margin;
  const copyWidth = usableWidth - ARROW_COLUMN - NUMBER_COLUMN - 2 * TEXT_PAD;
  const rows = face.rows.map((row, index) => {
    const copy = rowCopy(row, points);
    const y = sign.margin + index * (ROW_HEIGHT + sign.gap);
    const zhWidth = measuredWidth(copy.zh, 10.5);
    const enWidth = measuredWidth(copy.en, 7.4);
    const bottom = y + ROW_HEIGHT;
    return {
      id: row.id, copy, y, bottom, zhWidth, enWidth, arrow: row.arrow, distance: row.distance,
      violations: [
        ...(zhWidth > copyWidth ? ['zh-width'] : []),
        ...(enWidth > copyWidth ? ['en-width'] : []),
        ...(bottom > sign.height - sign.margin ? ['bottom-margin'] : [])
      ]
    };
  });
  return { signId: sign.id, side, width: sign.width, height: sign.height, margin: sign.margin,
    gap: sign.gap, copyWidth, rows };
}

export function faceSvg(layout) {
  const { signId, side, width, height, margin, rows } = layout;
  const x = margin + ARROW_COLUMN + TEXT_PAD;
  const rowSvg = rows.map(row => {
    const { y, bottom, copy } = row;
    const fill = row.violations.length ? '#9b392a' : '#c8e1da';
    return [
      '<g data-row="' + escapeMarkup(row.id) + '">',
      '<path d="M ' + margin + ' ' + bottom + ' H ' + (width - margin) + '" stroke="#45706d" stroke-width=".45"/>',
      '<text x="' + (margin + 3) + '" y="' + (y + 20) + '" font-size="17">' + ARROWS[row.arrow] + '</text>',
      '<text x="' + x + '" y="' + (y + 12) + '" font-size="10.5">' + escapeMarkup(copy.zh) + '</text>',
      '<text x="' + x + '" y="' + (y + 23) + '" font-size="7.4" fill="' + fill + '">' + escapeMarkup(copy.en) + '</text>',
      '<text x="' + (width - margin - 2) + '" y="' + (y + 16) + '" text-anchor="end" font-size="8">' +
        row.distance + ' m</text>',
      '</g>'
    ].join('');
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + 'mm" height="' + height +
    'mm" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeMarkup(signId + ' ' + side) +
    ' 面"><rect width="' + width + '" height="' + height + '" fill="#183e3e"/>' +
    '<g font-family="system-ui, Noto Sans CJK SC, sans-serif" fill="#f9f4e9">' + rowSvg.join('') + '</g></svg>';
}

export function clashFaceSvg(sign, side, arrangements) {
  const lines = arrangements.slice(0, 4).map((item, index) =>
    '<text x="' + sign.margin + '" y="' + (sign.margin + 26 + index * 19) +
    '" font-size="10">' + escapeMarkup('《' + item.title + '》') + '</text>').join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + sign.width + 'mm" height="' + sign.height +
    'mm" viewBox="0 0 ' + sign.width + ' ' + sign.height + '" role="img" aria-label="' +
    escapeMarkup(sign.id + ' ' + side + ' 面借用安排重叠') + '">' +
    '<rect width="' + sign.width + '" height="' + sign.height + '" fill="#5d2a20"/>' +
    '<g font-family="system-ui, Noto Sans CJK SC, sans-serif" fill="#ffe7d2">' +
    '<text x="' + sign.margin + '" y="' + (sign.margin + 12) + '" font-size="11" font-weight="700">' +
    escapeMarkup('该时刻两份借用安排同时有效') + '</text>' + lines + '</g></svg>';
}

export function signProofs(project, moment = null) {
  const { points } = venueIndex(project);
  return project.signs.flatMap(sign => SIDES.map(side => {
    const resolved = resolveFaceAt(project, sign.id, side, moment);
    const edition = editionSummary(resolved);
    if (resolved.kind === 'clash') {
      return { signId: sign.id, side, width: sign.width, height: sign.height, margin: sign.margin,
        gap: sign.gap, copyWidth: 0, rows: [], clash: true, edition,
        svg: clashFaceSvg(sign, side, resolved.arrangements) };
    }
    const layout = composeFace(sign, side, points, resolved.face);
    return { ...layout, svg: faceSvg(layout), edition };
  }));
}

const labels = {
  'zh-width': '中文超出文字栏', 'en-width': '英文超出文字栏', 'bottom-margin': '侵入底部边距'
};

function scheduleBlock(project, overview, points) {
  const borrows = project.borrows ?? [];
  if (!borrows.length) return '';
  const rows = borrows.map(item => {
    const sign = project.signs.find(sign => sign.id === item.signId);
    const station = sign ? points.get(sign.point).zh : item.signId;
    return '<li><strong>' + escapeMarkup(item.signId + ' / ' + item.side + ' · ' + station) +
      ' · 《' + escapeMarkup(item.title) + '》</strong><br>' +
      escapeMarkup(arrangementWindowText(item)) +
      (item.note ? '<br>备注：' + escapeMarkup(item.note) : '') + '</li>';
  }).join('');
  const overlaps = overview.overlaps.map(pair =>
    '<li>' + escapeMarkup(pair.key) + ' 同一面两份安排同时有效：《' + escapeMarkup(pair.first.title) +
    '》与《' + escapeMarkup(pair.second.title) + '》（重叠 ' + escapeMarkup(pair.overlapText) + '）</li>').join('');
  return '<section class="schedule"><h2>每周借用时段与装牌提示</h2><ul class="borrow-list">' + rows + '</ul>' +
    (overlaps ? '<p class="overlap-title">重叠安排（出片与重演在重叠时刻会并列两份）：</p><ul class="overlap-list">' +
      overlaps + '</ul>' : '<p>各牌面的每周借用时段互不重叠。</p>') +
    '<p>借用开始时安装借用版印面；结束时刻取下借用版并恢复常设版。具体作业时刻见随附《借用装牌单》。</p></section>';
}

export function printSheet(project, revision, proofs, audit, moment = null) {
  const { points } = venueIndex(project);
  const overview = scheduleOverview(project, moment);
  const timingText = overview.moment;
  const signs = new Map(project.signs.map(sign => [sign.id, sign]));
  const issues = new Map();
  for (const finding of audit.findings) {
    const sources = new Set([...finding.steps, ...finding.alternatives].map(item => item.signId + '/' + item.side));
    for (const key of sources) issues.set(key, (issues.get(key) ?? 0) + 1);
  }
  const sections = proofs.map(face => {
    const sign = signs.get(face.signId);
    const sourceFace = face.clash ? sign.faces[face.side] :
      (face.edition?.kind === 'borrow' ? project.borrows.find(item => item.id === face.edition.arrangementId).plate
        : sign.faces[face.side]);
    const approaches = sourceFace.approaches.map(id => points.get(id).zh).join('、');
    const fit = (face.rows ?? []).flatMap(row => row.violations.map(code =>
      '<li>' + escapeMarkup(row.copy.zh) + ' · ' + labels[code] + '</li>')).join('');
    const traces = issues.get(face.signId + '/' + face.side) ?? 0;
    let editionTag = '';
    let mountNote = '';
    if (face.edition?.kind === 'borrow') {
      editionTag = ' <span class="edition-tag borrow">时刻有效版 · 借用版《' +
        escapeMarkup(face.edition.title) + '》</span>';
      mountNote = '<p class="mount-note">装牌提示：' + escapeMarkup(face.edition.windowText) +
        '。开始时启用本借用版，交还时取下并恢复常设版。</p>';
    } else if (face.edition?.kind === 'clash') {
      editionTag = ' <span class="edition-tag clash">两份借用安排重叠</span>';
      mountNote = '<p class="mount-note clash-note">该时刻同一面有两份安排同时有效：' +
        face.edition.arrangements.map(item => '《' + escapeMarkup(item.title) + '》').join('、') +
        '，请先核对借用时段。</p>';
    }
    return '<section data-sign="' + escapeMarkup(face.signId) + '" data-side="' + face.side + '">' +
      '<h2>' + escapeMarkup(face.signId) + ' / ' + face.side + ' 面' + editionTag + '</h2><p>' +
      escapeMarkup(points.get(sign.point).zh + ' · 来路 ' + approaches) + ' · ' + face.width + ' × ' +
      face.height + ' mm · 行距 ' + face.gap + ' mm · 边距 ' + face.margin + ' mm</p>' +
      mountNote +
      (traces ? '<p>涉及 ' + traces + ' 条待复核导向</p>' : '') + (fit ? '<ul>' + fit + '</ul>' : '') +
      '<div class="plate">' + face.svg + '</div></section>';
  }).join('');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escapeMarkup(project.name) + ' · 整套校样</title><style>' +
    'body{margin:10mm;font:12pt system-ui,sans-serif}section{margin:8mm 0;border-top:1px solid #bbb}' +
    '.plate{overflow:auto}svg{display:block}p,li{font-size:10pt}@media print{' +
    'body{margin:0}section{break-before:page;print-color-adjust:exact;-webkit-print-color-adjust:exact}.plate{overflow:visible}}' +
    '.edition-tag{font-size:.72em;padding:1px 7px;border-radius:9px;vertical-align:middle}' +
    '.edition-tag.borrow{background:#f6e3c2;color:#7a4a12;border:1px solid #d9ac62}' +
    '.edition-tag.clash{background:#f3d2c8;color:#7c2d1d;border:1px solid #cf8572}' +
    '.mount-note{background:#fbf1dd;border:1px solid #e3c58c;padding:5px 8px;border-radius:6px}' +
    '.clash-note{background:#f8e2da;border-color:#d39a88}' +
    '.schedule{border:1px solid #b9ccc6;border-radius:8px;padding:8px 12px;break-inside:avoid}' +
    '.borrow-list,.overlap-list{padding-left:1.2em}.overlap-title{color:#8a3a24;font-weight:700}' +
    '</style><h1>' + escapeMarkup(project.name) + '</h1><p>校样版本 ' + revision + ' · ' +
    proofs.length + ' 面 · ' + audit.findings.length + ' 条导向待复核' +
    (timingText ? ' · 选定时刻 ' + escapeMarkup(timingText) + '（沿途各牌均为该时刻有效版）' : ' · 未选时刻，按常设版') +
    '</p>' +
    '<p>按 100% 比例打印。纸张需容纳整面及页边距；可先打印下方标尺并用实物复核。</p>' +
    '<div aria-label="50 毫米标尺" style="box-sizing:border-box;width:50mm;height:4mm;border:1px solid">50 mm</div>' +
    scheduleBlock(project, overview, points) + sections + '</html>';
}
