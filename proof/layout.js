import { ARROWS, SIDES, rowCopy, venueIndex } from '../venue/model.js';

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

export function composeFace(sign, side, points) {
  const usableWidth = sign.width - 2 * sign.margin;
  const copyWidth = usableWidth - ARROW_COLUMN - NUMBER_COLUMN - 2 * TEXT_PAD;
  const rows = sign.faces[side].rows.map((row, index) => {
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

export function signProofs(project) {
  const { points } = venueIndex(project);
  return project.signs.flatMap(sign => SIDES.map(side => {
    const layout = composeFace(sign, side, points);
    return { ...layout, svg: faceSvg(layout) };
  }));
}

const labels = {
  'zh-width': '中文超出文字栏', 'en-width': '英文超出文字栏', 'bottom-margin': '侵入底部边距'
};

export function printSheet(project, revision, proofs, audit) {
  const { points } = venueIndex(project);
  const signs = new Map(project.signs.map(sign => [sign.id, sign]));
  const issues = new Map();
  for (const finding of audit.findings) {
    const sources = new Set([...finding.steps, ...finding.alternatives].map(item => item.signId + '/' + item.side));
    for (const key of sources) issues.set(key, (issues.get(key) ?? 0) + 1);
  }
  const sections = proofs.map(face => {
    const sign = signs.get(face.signId);
    const approaches = sign.faces[face.side].approaches.map(id => points.get(id).zh).join('、');
    const fit = face.rows.flatMap(row => row.violations.map(code =>
      '<li>' + escapeMarkup(row.copy.zh) + ' · ' + labels[code] + '</li>')).join('');
    const traces = issues.get(face.signId + '/' + face.side) ?? 0;
    return '<section data-sign="' + escapeMarkup(face.signId) + '" data-side="' + face.side + '">' +
      '<h2>' + escapeMarkup(face.signId) + ' / ' + face.side + ' 面</h2><p>' +
      escapeMarkup(points.get(sign.point).zh + ' · 来路 ' + approaches) + ' · ' + face.width + ' × ' +
      face.height + ' mm · 行距 ' + face.gap + ' mm · 边距 ' + face.margin + ' mm</p>' +
      (traces ? '<p>涉及 ' + traces + ' 条待复核导向</p>' : '') + (fit ? '<ul>' + fit + '</ul>' : '') +
      '<div class="plate">' + face.svg + '</div></section>';
  }).join('');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escapeMarkup(project.name) + ' · 整套校样</title><style>' +
    'body{margin:10mm;font:12pt system-ui,sans-serif}section{margin:8mm 0;border-top:1px solid #bbb}' +
    '.plate{overflow:auto}svg{display:block}p,li{font-size:10pt}@media print{' +
    'body{margin:0}section{break-before:page;print-color-adjust:exact;-webkit-print-color-adjust:exact}.plate{overflow:visible}}' +
    '</style><h1>' + escapeMarkup(project.name) + '</h1><p>校样版本 ' + revision + ' · ' +
    proofs.length + ' 面 · ' + audit.findings.length + ' 条导向待复核</p>' +
    '<p>按 100% 比例打印。纸张需容纳整面及页边距；可先打印下方标尺并用实物复核。</p>' +
    '<div aria-label="50 毫米标尺" style="box-sizing:border-box;width:50mm;height:4mm;border:1px solid">50 mm</div>' +
    sections + '</html>';
}
