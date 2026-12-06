import { api, button, card, display, download, empty, flex, label, menu, note, pane, statement, table, tag,
  textInput } from './workshop.js';

const outcomes = {
  'wrong-door': '错门', conflict: '同一来路有冲突', unmarked: '起点缺少方向', broken: '中途缺牌', loop: '形成循环',
};
const dimensions = { 'zh-width': '中文超宽', 'en-width': '英文超宽', 'bottom-margin': '底部边距不足' };

function showCard(data, jump, host) {
  const overview = card();
  const totals = flex(statement('安装位置', data.label), statement('经过这块牌的待核路线', data.routes.length),
    statement('版面提示', data.pressure));
  const geometry = table(['印面', '宽 × 高 mm', '文字栏 mm', '指示行和版面建议'], data.plates.map(face => {
    const icons = tag('div');
    if (face.warnings.length) {
      const list = tag('ul');
      for (const item of face.warnings) {
        const choice = tag('li');
        choice.append(button(item.name + ' · ' + dimensions[item.issue], () => jump(data.id, face.side, item.row)));
        list.append(choice);
      }
      icons.append(list);
    } else {
      icons.append(tag('span', face.rows + ' 行通过估宽与边距检查'));
    }
    return [button(face.side + ' 面', () => jump(data.id, face.side)),
      face.width + ' × ' + face.height, display(face.textRoom), icons];
  }));
  overview.append(tag('h3', data.id), totals, geometry);
  if (data.routes.length) {
    overview.append(table(['待核导向', '结果', '重演止点', '经过指示'], data.routes.map(route => {
      const entries = flex(...route.rows.map(row => button(row.side + ' / ' + row.heading + ' → ' + row.exit,
        () => jump(data.id, row.side, row.row))));
      return [route.route, outcomes[route.status] ?? route.status, route.stop, entries];
    })));
  }
  host.replaceChildren(overview);
}

export function showOverview(dialog, context) {
  const query = textInput('', 'search', { placeholder: '安装位、牌号或房间' });
  const filter = menu([['all', '全部牌位'], ['linked', '经过待核路线'], ['width', '有版面问题'], ['clear', '暂无提示']]);
  const rows = tag('div');
  const view = tag('div');
  const remarks = tag('p', null, { role: 'status' });
  const run = button('重读当前稿', fetchReport);
  const save = button('下载复核一览', () => {
    if (results) download(new Blob([JSON.stringify(results, null, 2) + '\n'], { type: 'application/json' }), 'signsplit-plate-review.json');
  });
  save.disabled = true;
  let results;
  let active;
  let reading = 0;
  pane(dialog, '全馆复核一览', '按牌位集中查看版面提醒和经过该牌的待核路线。');
  dialog.append(flex(label('查找', query), label('筛选', filter), run, save), remarks, rows, view);

  const jump = (id, side, row) => { dialog.close(); context.jump(id, side, row); };
  function paint() {
    if (!results) return;
    const text = query.value.trim().toLocaleLowerCase();
    const list = results.filter(row => {
      if (filter.value === 'linked' && !row.visits || filter.value === 'width' && !row.pressure ||
        filter.value === 'clear' && (row.visits || row.pressure)) return false;
      const places = row.routes.map(route => route.route + ' ' + route.stop).join(' ');
      return !text || (row.id + ' ' + row.label + ' ' + places).toLocaleLowerCase().includes(text);
    });
    if (!list.some(row => row.id === active?.id)) {
      active = null;
      view.replaceChildren();
    }
    rows.replaceChildren(list.length ? table(['标牌', '安装位', '经过待核路线', '版面提示'], list.map(row => [
      button(row.id, () => { active = row; showCard(row, jump, view); }), row.label, row.visits, row.pressure,
    ])) : empty('没有符合条件的牌位。'));
  }

  async function fetchReport() {
    const marker = ++reading;
    run.disabled = true;
    try {
      const data = await api('/api/plate-summary', 'POST', { project: context.project });
      if (marker !== reading || !remarks.isConnected || !dialog.open) return;
      results = data;
      active = null;
      view.replaceChildren();
      save.disabled = false;
      paint();
      note(remarks, '已重算 ' + results.length + ' 块牌的复核记录。');
    } catch (error) {
      if (marker === reading) note(remarks, error.message, true);
    } finally {
      run.disabled = false;
    }
  }

  query.addEventListener('input', paint);
  filter.addEventListener('change', paint);
  fetchReport();
}
