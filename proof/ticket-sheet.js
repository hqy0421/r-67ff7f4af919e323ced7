import { escapeMarkup as markup } from './layout.js';

function tr(entries, heading = false) {
  const name = heading ? 'th' : 'td';
  return '<tr>' + entries.map(content => '<' + name + '>' + markup(content) + '</' + name + '>').join('') + '</tr>';
}

function grid(heads, rows) {
  return '<table><thead>' + tr(heads, true) + '</thead><tbody>' + rows.map(row => tr(row)).join('') + '</tbody></table>';
}

export function ticketSheet(ticket) {
  const levels = ['待查', '无问题', '需返工'];
  const collected = levels.map(value => [value, ticket.items.filter(item => item.result === value).length]);
  const rows = [];
  for (const row of ticket.items) {
    const spec = row.width + ' × ' + row.height;
    rows.push([row.id, row.side, row.station, spec, row.result, row.finding || '']);
  }
  const stats = grid(['复核结果', '面数'], collected);
  const body = grid(['牌号', '印面', '安装点', '净尺寸 mm', '核对结果', '记录'], rows);
  const style = 'body{margin:11mm;color:#2c4236;font:11pt system-ui,sans-serif}h1{font-size:19pt}' +
    'table{width:100%;border-collapse:collapse;margin:5mm 0;font-variant-numeric:tabular-nums}td,th{' +
    'padding:1.7mm 3mm;border:.3mm solid #9ab0a0;text-align:left}th{background:#dce6db}tr{break-inside:avoid}' +
    '.signatures{margin-top:8mm;display:grid;grid-template-columns:1fr 1fr;gap:8mm}.signatures p{border-bottom:.25mm solid;' +
    'padding-block:4mm}@media print{body{margin:0}}';
  const summary = '现场版 R' + ticket.revision + ' · 工单第 ' + ticket.version + ' 版 · ' + ticket.stage;
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>SignSplit 牌面复核</title><style>' +
    style + '</style><h1>' + markup(ticket.title) + '</h1><p>' + markup(summary) + '</p><p>经手人 ' +
    markup(ticket.owner) + ' · ' + markup(ticket.updated.slice(0, 10)) + '</p><p>' + markup(ticket.note) +
    '</p><h2>进度</h2>' + stats + '<h2>现场复核明细</h2>' + body +
    '<div class="signatures"><p>复核员签字与日期</p><p>接单人签字与日期</p></div></html>';
}
