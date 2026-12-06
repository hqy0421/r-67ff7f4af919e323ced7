import { InvalidProject, venueIndex } from '../venue/model.js';
import { escapeMarkup } from './layout.js';

const defaults = {
  pvc: { title: '发泡 PVC', density: 550 },
  aluminium: { title: '铝板', density: 2700 },
  acrylic: { title: '亚克力', density: 1190 },
  manual: { title: '自定义板材' },
};

function valid(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) throw new InvalidProject(label + '超出可填写范围。');
  return value;
}

function read(input) {
  if (!input || !Object.hasOwn(defaults, input.material)) throw new InvalidProject('请选择板材。');
  const material = defaults[input.material];
  return {
    title: material.title,
    density: material.density ?? valid(input.density, 40, 20000, '板材密度'),
    thickness: valid(input.thickness, .3, 45, '板厚'),
    coatingPerM2: valid(input.coatingPerM2, 0, 3, '面涂布量'),
    coatedSides: [0, 1, 2].includes(input.coatedSides) ? input.coatedSides : 0,
    reserve: valid(input.reserve, 0, 100, '备用比例'),
    spareCord: valid(input.spareCord, 0, 1000, '每块封边加工余长'),
    priceArea: valid(input.priceArea, 0, 9000, '板材每平方米单价'),
    priceEdge: valid(input.priceEdge, 0, 2000, '封边每米单价'),
    priceCoat: valid(input.priceCoat, 0, 2000, '涂布每千克单价'),
  };
}

function checkQuantities(project, requested) {
  const signs = new Map(project.signs.map(sign => [sign.id, sign]));
  if (!Array.isArray(requested) || !requested.length || requested.length > signs.size) {
    throw new InvalidProject('请选择要估算的物理牌。');
  }
  const seen = new Set();
  return requested.map(item => {
    if (!item || !signs.has(item.id) || seen.has(item.id) || !Number.isInteger(item.quantity) ||
      item.quantity < 1 || item.quantity > 40) throw new InvalidProject('物理牌号无效、重复或数量超出 1–40。');
    seen.add(item.id);
    return { sign: signs.get(item.id), quantity: item.quantity };
  });
}

export function estimateFixtures(project, input) {
  const model = read(input);
  const picks = checkQuantities(project, input.picks);
  const { points } = venueIndex(project);
  const bySite = new Map();
  const sums = { area: 0, mass: 0, edge: 0, coating: 0, boards: 0, price: 0 };
  const number = 1 + model.reserve / 100;
  const rows = picks.map(({ sign, quantity }) => {
    const area = quantity * sign.width * sign.height / 1e6;
    const edge = quantity * (2 * (sign.width + sign.height) + model.spareCord) / 1000;
    const mass = area * model.thickness * model.density / 1000;
    const coating = area * model.coatingPerM2 * model.coatedSides;
    const price = area * model.priceArea + edge * model.priceEdge + coating * model.priceCoat;
    const site = points.get(sign.point);
    const group = bySite.get(sign.point) ?? { id: site.id, label: site.zh, pieces: 0, mass: 0, edge: 0, boards: [] };
    group.pieces += quantity;
    group.mass += mass;
    group.edge += edge;
    group.boards.push(sign.id);
    bySite.set(site.id, group);
    sums.area += area;
    sums.mass += mass;
    sums.edge += edge;
    sums.coating += coating;
    sums.boards += quantity;
    sums.price += price;
    return { id: sign.id, station: site.zh, width: sign.width, height: sign.height, quantity,
      area, edge, mass, coating, price };
  });
  const totals = { ...sums, budgetPrice: sums.price * number, areaWithReserve: sums.area * number,
    edgeWithReserve: sums.edge * number, coatingWithReserve: sums.coating * number };
  return { project: project.name, material: model, rows, totals, sites: [...bySite.values()] };
}

function scalar(value, digits = 3) {
  return (Number(value.toFixed(digits))).toString();
}

function row(items, header = false) {
  const key = header ? 'th' : 'td';
  return '<tr>' + items.map(item => '<' + key + '>' + escapeMarkup(item) + '</' + key + '>').join('') + '</tr>';
}

function reportTable(names, values) {
  return '<table><thead>' + row(names, true) + '</thead><tbody>' + values.map(items => row(items)).join('') + '</tbody></table>';
}

export function fixturesSheet(result) {
  const counts = result.totals;
  const facts = reportTable(['实板数', '原料面积 m²', '封边 m', '涂材 kg', '含备用估价'], [[
    counts.boards, scalar(counts.areaWithReserve), scalar(counts.edgeWithReserve),
    scalar(counts.coatingWithReserve), scalar(counts.budgetPrice, 2),
  ]]);
  const values = reportTable(['物理牌', '安装点', '宽 × 高 mm', '数量', '重量 kg', '封边 m', '原料估价'],
    result.rows.map(item => [item.id, item.station, item.width + ' × ' + item.height, item.quantity, scalar(item.mass),
      scalar(item.edge), scalar(item.price, 2)]));
  const groups = reportTable(['安装点', '牌', '件数', '重量 kg'], result.sites.map(item => [
    item.label, item.boards.join('、'), item.pieces, scalar(item.mass),
  ]));
  const style = 'body{margin:12mm;color:#153c3b;font:11pt system-ui,sans-serif}table{border-collapse:collapse;width:100%;' +
    'margin:5mm 0}td,th{border:1px solid #94aca7;padding:1.5mm 3mm;text-align:left}td{font-variant-numeric:tabular-nums}' +
    'thead{background:#d8e5dc}@media print{tr{break-inside:avoid}thead{display:table-header-group}}';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>SignSplit 备件估算</title><style>' +
    style + '</style><h1>' + escapeMarkup(result.project) + '</h1><p>' +
    escapeMarkup(result.material.title) + ' · 板厚 ' + scalar(result.material.thickness) + ' mm · ' +
    scalar(result.material.reserve) + '% 备用量</p><h2>用料与估价</h2>' + facts +
    '<h2>按牌号</h2>' + values + '<h2>按安装点集货</h2>' + groups + '</html>';
}
