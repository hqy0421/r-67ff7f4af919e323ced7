import { rowCopy, venueIndex } from '../venue/model.js';
import { composeFace, escapeMarkup, faceSvg } from './layout.js';
import {
  arrangementWindowText, currentWindow, findOverlaps, formatDateTime, parseMoment,
  phaseActive, windowSpan,
} from '../venue/schedule.js';

function dateText(date) {
  return date ? formatDateTime(date) : '—';
}

// 借用排期的服务端报告：给工作台弹窗渲染状态、重叠与具体作业时刻。
export function borrowReport(project, momentInput = null) {
  const timing = parseMoment(momentInput);
  const points = venueIndex(project).points;
  const around = timing?.date ?? new Date();
  const arrangements = (project.borrows ?? []).map(entry => {
    const sign = project.signs.find(item => item.id === entry.signId);
    const window = currentWindow(entry, around);
    const active = timing ? phaseActive(windowSpan(entry), timing.phase) : false;
    return {
      id: entry.id,
      title: entry.title,
      note: entry.note ?? '',
      signId: entry.signId,
      side: entry.side,
      point: sign?.point ?? entry.signId,
      station: sign ? points.get(sign.point)?.zh ?? sign.point : entry.signId,
      windowText: arrangementWindowText(entry),
      active,
      windowActive: window?.active ?? false,
      installAt: window ? dateText(window.start) : null,
      removeAt: window ? dateText(window.end) : null,
      rows: entry.plate.rows.map(row => ({
        zh: rowCopy(row, points).zh,
        en: rowCopy(row, points).en,
        arrow: row.arrow,
        distance: row.distance,
        to: points.get(row.to)?.zh ?? row.to,
      })),
    };
  });
  const overlaps = findOverlaps(project.borrows ?? []);
  const active = arrangements.filter(item => item.active);
  const clashes = [...active.map(item => item.signId + '/' + item.side)]
    .filter((key, index, keys) => keys.indexOf(key) === index)
    .map(key => ({ key, arrangements: active.filter(item => item.signId + '/' + item.side === key) }))
    .filter(group => group.arrangements.length > 1);
  return { moment: timing?.text ?? null, arrangements, overlaps, clashes };
}

function arrowGlyph(arrow) {
  return { left: '←', straight: '↑', right: '→', back: '↓' }[arrow] ?? '·';
}

function arrangementCard(entry, item, project, points) {
  const sign = project.signs.find(signItem => signItem.id === item.signId);
  const layout = composeFace(sign, item.side, points, entry.plate);
  const rows = entry.plate.rows.map(row => {
    const copy = rowCopy(row, points);
    return '<li>' + escapeMarkup(arrowGlyph(row.arrow) + ' ' + copy.zh + ' / ' + copy.en +
      ' · ' + row.distance + ' m → ' + (points.get(row.to)?.zh ?? row.to)) + '</li>';
  }).join('');
  const timingLine = item.removeAt
    ? '<p class="when"><strong>安装启用：</strong>' + escapeMarkup(item.installAt) +
      '　<strong>取下交还（恢复常设版）：</strong><span class="remove-at">' +
      escapeMarkup(item.removeAt) + '</span></p>'
    : '';
  return '<section class="borrow-card" data-borrow="' + escapeMarkup(item.id) + '">' +
    '<h3>' + escapeMarkup(item.signId + ' / ' + item.side + ' 面 · ' + item.station) +
    ' · 《' + escapeMarkup(item.title) + '》</h3>' +
    '<p class="rule">' + escapeMarkup(item.windowText) + '</p>' + timingLine +
    (item.note ? '<p>备注：' + escapeMarkup(item.note) + '</p>' : '') +
    '<div class="plate">' + faceSvg(layout) + '</div>' +
    '<h4>借用版印字与指向</h4><ul class="copy-list">' + rows + '</ul>' +
    '<div class="mount-check"><span class="square"></span>开始时段安装本借用版，核对牌号、面别与印字' +
    '<br><span class="square"></span>结束时刻取下借用版，换回 ' + escapeMarkup(item.signId + '/' + item.side) +
    ' 常设版并复核</div></section>';
}

// 《借用装牌单》：排期总表 + 每条安排的借用版印版与取下时刻 + 重叠并列提示 + 作业签认。
export function borrowSheet(project, momentInput = null) {
  const report = borrowReport(project, momentInput);
  const points = venueIndex(project).points;
  const nowText = formatDateTime(new Date());
  const scheduleRows = report.arrangements.map(item =>
    '<tr><td>' + escapeMarkup(item.signId) + '</td><td>' + item.side + '</td><td>' +
    escapeMarkup(item.station) + '</td><td>' + escapeMarkup(item.title) + '</td><td>' +
    escapeMarkup(item.windowText) + '</td><td class="remove">' +
    escapeMarkup(item.removeAt ?? '按每周时段') + '</td></tr>').join('');
  const overlapBlock = report.overlaps.length
    ? '<section class="overlap"><h2>同一面同时有效的两份安排</h2>' +
      report.overlaps.map(pair =>
        '<div class="overlap-item"><strong>' + escapeMarkup(pair.key) + '</strong>：' +
        '《' + escapeMarkup(pair.first.title) + '》与《' + escapeMarkup(pair.second.title) +
        '》在 <em>' + escapeMarkup(pair.overlapText) + '</em> 同时有效。' +
        '选定该时刻重演与出片时会并列指出这两份安排；装牌前须与活动方确认以哪一版为准。</div>').join('') +
      '</section>'
    : '<section class="overlap clear"><h2>时段重叠核对</h2><p>所有借用安排在同一牌面均无重叠。</p></section>';
  const cards = report.arrangements.length
    ? report.arrangements.map(item => {
        const entry = (project.borrows ?? []).find(borrow => borrow.id === item.id);
        return entry ? arrangementCard(entry, item, project, points) : '';
      }).join('')
    : '<p class="empty">当前工作稿还没有登记任何每周借用时段。</p>';
  const style = 'body{margin:11mm;color:#21403a;font:11pt system-ui,"Noto Sans CJK SC",sans-serif}' +
    'h1{font-size:19pt;margin:0 0 2mm}h2{font-size:13pt;margin:6mm 0 2mm}h3{font-size:12pt;margin:0 0 2mm}' +
    'h4{font-size:10pt;margin:3mm 0 1mm}' +
    'table{width:100%;border-collapse:collapse;margin:3mm 0;font-size:9.4pt}' +
    'th,td{border:.3mm solid #9ab0a0;padding:1.6mm 2.4mm;text-align:left;vertical-align:top}' +
    'th{background:#dce6db}.remove{color:#8a3a24;font-weight:700;white-space:nowrap}' +
    '.meta{color:#526661;font-size:9.5pt;margin-bottom:4mm}' +
    '.borrow-card{border:.4mm solid #b9ccc6;border-radius:2mm;padding:4mm 5mm;margin:4mm 0;break-inside:avoid}' +
    '.rule{background:#eef3ea;border-radius:1.5mm;padding:2mm 3mm}.when{font-size:10pt}' +
    '.remove-at{color:#8a3a24;font-weight:700}' +
    '.plate{overflow:auto;margin:2mm 0}.plate svg{display:block;max-width:100%;height:auto}' +
    '.copy-list{margin:1mm 0;padding-left:5mm;font-size:9.6pt}' +
    '.mount-check{margin-top:3mm;border-top:.2mm dashed #9ab0a0;padding-top:2.5mm;line-height:1.9;font-size:10pt}' +
    '.square{display:inline-block;border:.3mm solid;width:3.2mm;height:3.2mm;margin:0 2mm 0 0;vertical-align:-0.4mm}' +
    '.overlap{border:.4mm solid #cf8572;background:#fbf0ea;border-radius:2mm;padding:3mm 5mm;break-inside:avoid}' +
    '.overlap.clear{border-color:#b9ccc6;background:#f4f7f1}.overlap-item{margin:2mm 0;line-height:1.6}' +
    '.signatures{margin-top:8mm;display:grid;grid-template-columns:1fr 1fr;gap:8mm}' +
    '.signatures p{border-bottom:.25mm solid;padding-block:5mm}' +
    '@media print{body{margin:0}.borrow-card,.overlap{break-inside:avoid}svg{print-color-adjust:exact;-webkit-print-color-adjust:exact}}';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' +
    escapeMarkup(project.name) + ' · 每周借用装牌单</title><style>' + style + '</style><body>' +
    '<h1>' + escapeMarkup(project.name) + ' · 每周借用装牌单</h1>' +
    '<p class="meta">生成于 ' + escapeMarkup(nowText) +
    (report.moment ? ' · 选定核对时刻 ' + escapeMarkup(report.moment) +
      '（表内具体安装/取下时刻按此时刻所在的一周计算）' : ' · 未选定时刻，仅列每周重复时段') +
    ' · 共 ' + report.arrangements.length + ' 条借用安排 · ' + report.overlaps.length + ' 组同面重叠</p>' +
    '<section><h2>借用时段总表（何时启用、何时取下）</h2>' +
    (report.arrangements.length
      ? '<table><thead><tr><th>牌号</th><th>面</th><th>安装点</th><th>借用安排</th><th>每周时段规则</th><th>本次取下时刻</th></tr></thead>' +
        '<tbody>' + scheduleRows + '</tbody></table>'
      : '<p class="empty">暂无借用安排。</p>') + '</section>' +
    overlapBlock +
    '<section><h2>各面借用版与装牌作业</h2>' + cards + '</section>' +
    '<div class="signatures"><p>装牌负责人签字与时间（启用借用版）</p><p>交还负责人签字与时间（恢复常设版）</p></div>' +
    '</body></html>';
}
