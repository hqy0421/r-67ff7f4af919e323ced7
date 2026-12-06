import { api, button, card, display, download, empty, flex, label, menu, note, optionLabel, pane, statement,
  table, tag, textInput } from './workshop.js';

const materialItems = [['pvc', '发泡 PVC · 550 kg/m³'], ['aluminium', '铝板 · 2,700 kg/m³'],
  ['acrylic', '亚克力 · 1,190 kg/m³'], ['manual', '自行输入板密度']];

function number(value, min, max, step = .1) {
  return textInput(value, 'number', { min, max, step, required: true });
}

function totals(report) {
  const values = report.totals;
  return flex(statement('实体牌板数量', values.boards), statement('备料面积 m²', display(values.areaWithReserve, 3)),
    statement('板的净重 kg', display(values.mass, 3)), statement('含余量封边 m', display(values.edgeWithReserve, 3)),
    statement('含余量涂材 kg', display(values.coatingWithReserve, 3)), statement('备料估价', display(values.budgetPrice)));
}

function showRows(report, jump) {
  return table(['实体牌', '安装点', '净尺寸 mm', '数量', '板重 kg', '封边 m', '估价'], report.rows.map(item => [
    button(item.id, () => jump(item.id)), item.station, item.width + ' × ' + item.height, item.quantity,
    display(item.mass, 3), display(item.edge, 3), display(item.price),
  ]));
}

function showSites(report) {
  const sections = card();
  sections.append(tag('h3', '按安装点集货'), table(['安装点', '实体牌', '件数', '板重 kg', '封边 m'],
    report.sites.map(row => [row.label, row.boards.join('、'), row.pieces, display(row.mass, 3), display(row.edge, 3)])));
  return sections;
}

export function showFixtures(dialog, context) {
  const project = context.project;
  const points = new Map(project.points.map(point => [point.id, point]));
  const material = menu(materialItems);
  const density = number(550, 40, 20000, 1);
  const thickness = number(3, .3, 45);
  const coatingPerM2 = number(.18, 0, 3, .01);
  const coatedSides = menu([[0, '不涂覆'], [1, '单面'], [2, '双面']], 2);
  const reserve = number(5, 0, 100, .5);
  const spareCord = number(10, 0, 1000, 1);
  const priceArea = number(50, 0, 9000);
  const priceEdge = number(2, 0, 2000);
  const priceCoat = number(25, 0, 2000);
  const search = textInput('', 'search', { placeholder: '搜索牌号或安装点' });
  const nodes = tag('div');
  const form = tag('form');
  const notice = tag('p', null, { role: 'status' });
  const summary = tag('div');
  const run = tag('button', '估算备件', { type: 'submit', class: 'primary' });
  const print = button('下载备料单', makeFile);
  const materialFields = [['板材', material], ['自填密度 kg/m³', density], ['板厚 mm', thickness],
    ['面涂布量 kg/m²', coatingPerM2], ['覆盖', coatedSides], ['备料余量 %', reserve], ['每块封边余长 mm', spareCord],
    ['板材单价 / m²', priceArea], ['封边单价 / m', priceEdge], ['涂材单价 / kg', priceCoat]];
  const settings = flex(...materialFields.map(([name, element]) => label(name, element)));
  density.disabled = true;
  let published;
  let sequence = 0;
  const options = project.signs.map(sign => {
    const count = number(1, 1, 40, 1);
    count.setAttribute('aria-label', sign.id + ' 实体牌数量');
    const chosen = textInput(sign.id, 'checkbox', { 'aria-label': '备料 ' + sign.id });
    count.disabled = true;
    chosen.addEventListener('input', () => { count.disabled = !chosen.checked; });
    return { id: sign.id, title: optionLabel(sign, points), count, chosen };
  });
  const all = button('全部勾选', () => choose(true));
  const none = button('清空勾选', () => choose(false));
  form.append(settings, flex(label('过滤实体牌', search), all, none), nodes, flex(run, print));
  pane(dialog, '安装备件估算', '按实体牌计算板材、封边、涂布和集货重量，双面共用同一块板。');
  dialog.append(form, notice, summary);

  function invalidate() {
    sequence++;
    if (published) note(notice, '设置有变化，重新估算后可以下载。');
    published = null;
    print.disabled = true;
  }

  function choose(on) {
    for (const row of options) {
      row.chosen.checked = on;
      row.count.disabled = !on;
    }
    invalidate();
  }

  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    const values = options.filter(option => option.title.toLocaleLowerCase().includes(query));
    nodes.replaceChildren(values.length ? table(['实体牌与安装位置', '估算', '数量'],
      values.map(option => [option.title, option.chosen, option.count])) : empty('没有符合条件的实体牌。'));
  }

  function payload() {
    const picks = options.filter(row => row.chosen.checked).map(row => ({ id: row.id, quantity: row.count.valueAsNumber }));
    return { project, fixtures: { picks, material: material.value, density: density.valueAsNumber,
      thickness: thickness.valueAsNumber, coatingPerM2: coatingPerM2.valueAsNumber, coatedSides: Number(coatedSides.value),
      reserve: reserve.valueAsNumber, spareCord: spareCord.valueAsNumber, priceArea: priceArea.valueAsNumber,
      priceEdge: priceEdge.valueAsNumber, priceCoat: priceCoat.valueAsNumber } };
  }

  async function makeFile() {
    if (!published) return;
    const pending = sequence;
    try {
      const content = await api('/api/fixtures/file', 'POST', published, 'blob');
      if (pending === sequence && notice.isConnected && dialog.open) download(content, 'signsplit-fixtures.html');
    } catch (error) {
      if (pending === sequence) note(notice, error.message, true);
    }
  }

  search.addEventListener('input', filter);
  material.addEventListener('change', () => { density.disabled = material.value !== 'manual'; });
  form.addEventListener('input', event => { if (event.target !== search) invalidate(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const pending = ++sequence;
    const snapshot = payload();
    run.disabled = true;
    try {
      const result = await api('/api/fixtures', 'POST', snapshot);
      if (pending !== sequence || !notice.isConnected || !dialog.open) return;
      published = snapshot;
      print.disabled = false;
      summary.replaceChildren(totals(result), showRows(result, id => { dialog.close(); context.jump(id, 'A'); }),
        showSites(result));
      note(notice, '已计算 ' + result.sites.length + ' 个安装点的备料量。');
    } catch (error) {
      if (pending === sequence) note(notice, error.message, true);
    } finally {
      run.disabled = false;
    }
  });
  filter();
  invalidate();
}
